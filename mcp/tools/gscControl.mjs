// Search Console control (docs/MCP-PARITY-PLAN.md §2).
//   gsc_status      READ.  Every client's sync state: connected, tracked, last sync, days missing, last error, history progress.
//   gsc_sync_now    WRITE (dryRun first). Start a sync for a client that is ALREADY connected (POST /api/gsc/refresh).
//   gsc_track       WRITE (dryRun first). Keep a connected client synced, or stop (data kept) (POST /api/gsc/track).
//   gsc_devices     READ.  Clicks/impressions by device for a range.
//   gsc_countries   READ.  Clicks/impressions by country for a range.
// Only the user connects Google and sets a client's property (Imports, or connect_gsc_property after their yes). Nothing here
// connects, and a client with no property is refused. Syncing reads Google's free API: it costs nothing.
import { z } from "zod";
import { DRY_RUN, PROJECT, allProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { gsc, gscClients, gscStoreAvailable } from "../gscSource.mjs";
import { projectDomain } from "../../src/lib/projectDomain.ts";

const DAY = 86_400_000;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const dayOf = (s) => (s ? Math.floor(Date.parse(`${s}T00:00:00Z`) / DAY) : null);
/** Stored data older than this many days behind today reads as "behind" (Google's own data lags 2-3 days). */
const BEHIND_DAYS = 5;

async function api(method, pathAndQuery) {
  const res = await authedFetch(`/api/gsc/${pathAndQuery}`, { method });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new Error(body?.message || body?.reason || body?.error || `Search Console: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
    e.code = body?.code;
    throw e;
  }
  return body;
}

async function requireStore() {
  if (!(await gscStoreAvailable())) throw new Error("The Search Console store is not available on the server.");
}

/** The server's registered client for a project row (the browser pushes the client list), or a clear refusal. */
async function serverClient(p) {
  const { clients } = await api("GET", "clients");
  const c = clients.find((x) => x.projectId === p.id);
  if (!c) throw new Error(`${p.name} is not registered with the Search Console store yet: open RankLens once so the browser sends the client list.`);
  return c;
}

/** One client's row of gsc_status. */
function rowFor(c, status, nowDay) {
  const prop = c.gscProperty;
  const site = prop ? status.properties?.[prop] : null;
  const run = prop ? status.fetcher?.sites?.[prop] : null;
  const through = c.stored?.fetchedThrough ?? null;
  const behind = through ? nowDay - dayOf(through) : null;
  let state;
  if (!prop) state = "not connected";
  else if (!c.tracked) state = "stopped";
  else if (run?.running) state = "syncing";
  else if (run?.lastError) state = "error";
  else if (!through) state = "waiting for first sync";
  else if (behind > BEHIND_DAYS) state = "behind";
  else state = "ok";
  return {
    project: c.name,
    domain: c.domain ?? null,
    property: prop ?? null,
    state,
    tracked: !!c.tracked,
    lastSync: iso(c.stored?.lastFetchAt),
    storedThrough: through,
    daysBehind: behind,
    firstDay: c.stored?.firstDay ?? null,
    daysStored: c.stored?.daysFetched ?? 0,
    daysMissing: site?.backfill?.daysMissing ?? null,
    historyComplete: c.history ? c.history.complete : null,
    lastError: run?.lastError ?? null,
    lastRunAt: iso(run?.lastRunAt),
    syncing: !!run?.running,
  };
}

const ORDER = ["error", "behind", "waiting for first sync", "syncing", "stopped", "ok", "not connected"];

export function registerGscControlTools(server) {
  server.registerTool(
    "gsc_status",
    {
      title: "Search Console sync status, every client",
      description:
        "Read-only. For each client: is Search Console connected (a property set by the user), is it being synced, the last sync time, how far the stored data goes, how many days of history are still missing, the last error and whether a sync is running now. state is worked out here: error, behind (stored data more than 5 days old), waiting for first sync, syncing, stopped (connected but sync switched off, data kept), ok, not connected. Also says whether Google itself is connected (nothing syncs without it) and lists clients the store does not know yet. Source: the server's Search Console store and fetcher, read just now. Worst first. Pass project for one client.",
      inputSchema: { project: PROJECT.optional().describe("One client; omit for all.") },
    },
    guarded(async ({ project }) => {
      await requireStore();
      const [status, { clients }, projects] = await Promise.all([api("GET", "status"), api("GET", "clients"), allProjects()]);
      const p = project ? await resolveProject(project) : null;
      const nowDay = Math.floor(Date.now() / DAY);
      let rows = clients.filter((c) => !p || c.projectId === p.id).map((c) => rowFor(c, status, nowDay));
      rows.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.project.localeCompare(b.project));
      const known = new Set(clients.map((c) => c.projectId));
      const unknown = projects.filter((x) => !x.trashedAt && !known.has(x.id) && (!p || x.id === p.id)).map((x) => ({ name: x.name, domain: projectDomain(x) ?? null }));
      const counts = {};
      for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
      return json({
        source: "the server's Search Console store and fetcher, read now",
        google: status.google,
        fetcher: { running: !!status.fetcher?.running, blockedBecause: status.fetcher?.blocked ?? null },
        history: status.backfill ? { trackedProperties: status.backfill.tracked, complete: status.backfill.complete, daysMissingInAll: status.backfill.daysMissing } : null,
        counts,
        clients: rows,
        ...(unknown.length ? { notRegisteredWithTheStore: unknown, note: "These clients are in RankLens but the store has not been sent them yet: open the app once so the browser pushes the list." } : {}),
      });
    }),
  );

  server.registerTool(
    "gsc_sync_now",
    {
      title: "Sync a client's Search Console data now",
      description:
        "Write (dryRun: true shows what would happen). Starts a Search Console sync for one client that is ALREADY connected (the user set its property); the server fetches in the background, so ask gsc_status a minute later. Costs nothing (Google's API is free). Refused when the client has no property (only the user connects Google), and when Google is not connected on the server. If the client's sync was stopped, syncing switches it back on, so that needs confirm: true. This is different from refresh_data, which only reloads the MCP's own cache.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN, confirm: z.boolean().optional().describe("true: also switch sync back on for a client whose sync is stopped.") },
    },
    guarded(async ({ project, dryRun, confirm }) => {
      await requireStore();
      const p = await resolveProject(project);
      const c = await serverClient(p);
      if (!c.gscProperty) throw new Error(`${p.name} is not connected to Search Console. Only the user connects it (Imports, or connect_gsc_property after their yes). Nothing was started.`);
      const status = await api("GET", "status");
      if (!status.google?.connected) throw new Error(`Google is not connected on the server (${status.google?.reason ?? "not connected"}). Connect it on the Imports page; nothing syncs without it.`);
      const before = rowFor(c, status, Math.floor(Date.now() / DAY));
      const switchesOn = !c.tracked;
      const plan = { property: c.gscProperty, lastSync: before.lastSync, storedThrough: before.storedThrough, state: before.state, switchesSyncOn: switchesOn, cost: "free" };
      if (dryRun) return json({ project: projectRef(p), ...writeReport(`Would start a sync of ${c.gscProperty}${switchesOn ? " and switch the client's sync back on" : ""}.`, { dryRun: true, wrote: false, changes: [plan] }) });
      if (switchesOn && confirm !== true) {
        return json({ project: projectRef(p), needsConfirm: true, ...writeReport("Nothing started: this client's sync is stopped, and syncing now switches it back on. Pass confirm: true after the user's yes.", { dryRun: false, wrote: false, changes: [plan] }) });
      }
      const r = await api("POST", `refresh?client=${encodeURIComponent(c.clientId)}`);
      return json({ project: projectRef(p), ...writeReport(`Sync of ${c.gscProperty} queued. Ask gsc_status in a minute.`, { dryRun: false, wrote: true, changes: [{ ...plan, queued: !!r.queued, tracked: !!r.tracked }] }) });
    }),
  );

  server.registerTool(
    "gsc_track",
    {
      title: "Keep a client's Search Console synced, or stop",
      description:
        "Write (dryRun: true first). on: true keeps a connected client synced in the background (and starts a sync); on: false stops syncing (the stored data is kept, and its numbers stop moving: they will read as a drop against live clients, so the 28-day numbers are not trusted for a stopped client). Only for a client the user has already connected: a client with no property is refused, and nothing here connects one. Turning ON is refused when Google is not connected on the server. Stopping needs confirm: true.",
      inputSchema: { project: PROJECT, on: z.boolean(), dryRun: DRY_RUN, confirm: z.boolean().optional().describe("true: needed to stop a client's sync (after the user's yes).") },
    },
    guarded(async ({ project, on, dryRun, confirm }) => {
      await requireStore();
      const p = await resolveProject(project);
      const c = await serverClient(p);
      if (!c.gscProperty) throw new Error(`${p.name} is not connected to Search Console. Only the user connects it (Imports, or connect_gsc_property after their yes). Nothing was changed.`);
      const status = await api("GET", "status");
      if (on && !status.google?.connected) throw new Error(`Google is not connected on the server (${status.google?.reason ?? "not connected"}), so sync cannot be switched on.`);
      const change = { property: c.gscProperty, trackedBefore: !!c.tracked, trackedAfter: on };
      if (!!c.tracked === on) return json({ project: projectRef(p), ...writeReport(`Nothing to change: sync is already ${on ? "on" : "off"}.`, { dryRun: !!dryRun, wrote: false, changes: [] }) });
      if (dryRun) return json({ project: projectRef(p), ...writeReport(`Would switch sync ${on ? "on (and start a sync)" : "off; the stored data is kept"} for ${c.gscProperty}.`, { dryRun: true, wrote: false, changes: [change] }) });
      if (!on && confirm !== true) return json({ project: projectRef(p), needsConfirm: true, ...writeReport(`Nothing changed: stopping sync needs confirm: true, after the user's yes.`, { dryRun: false, wrote: false, changes: [change] }) });
      await api("POST", `track?client=${encodeURIComponent(c.clientId)}&on=${on ? 1 : 0}`);
      return json({ project: projectRef(p), ...writeReport(`Sync switched ${on ? "on" : "off"} for ${c.gscProperty}.`, { dryRun: false, wrote: true, changes: [change] }) });
    }),
  );

  const RANGE = {
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Default: 28 days before end."),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Default: the last day with data."),
  };
  const breakdown = (name, fn, label, what) =>
    server.registerTool(
      name,
      {
        title: `Search Console by ${label}`,
        description: `Read-only. Clicks, impressions, CTR and average position by ${label} for one client and one date range, from the lifetime Search Console store (the client must be connected and synced). ${what} The range and what is stored are echoed, so 'no data for these dates' reads differently from 'nothing fetched yet'.`,
        inputSchema: { project: PROJECT, ...RANGE },
      },
      guarded(async ({ project, start, end }) => {
        await requireStore();
        const p = await resolveProject(project);
        const c = (await gscClients()).find((x) => x.projectId === p.id);
        if (!c?.gscProperty) throw new Error(`${p.name} has no Search Console property set (only the user connects it).`);
        const r = await fn(c, start, end);
        return json({
          project: projectRef(p),
          source: `Search Console store, property ${c.gscProperty}`,
          range: `${r.range.start} → ${r.range.end}`,
          storedHistory: r.stored?.firstDay ? `${r.stored.firstDay} → ${r.stored.lastDay}` : "nothing fetched yet",
          rows: r.rows,
        });
      }),
    );
  breakdown("gsc_devices", (c, s, e) => gsc.devices(c, s, e), "device", "Mobile, desktop and tablet.");
  breakdown("gsc_countries", (c, s, e) => gsc.countries(c, s, e), "country", "Country codes as Google reports them.");
}
