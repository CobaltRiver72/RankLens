// ---------------------------------------------------------------------------
// /api/gsc/* — ask the lifetime store about ONE client and ONE date range.
//
// The point is the size of the answer. Before this, anything that wanted a
// client's keywords (the MCP, a second device) had to download the whole
// database — 184 MB of every client — and pick one out. Here the caller names
// the client and the range and gets back just that, summed from stored days:
// a few KB for a summary, a few hundred KB for a full keyword list.
//
//   GET  /api/gsc/status                          store + fetcher state per property
//   GET  /api/gsc/clients                         clients, their property, what is stored
//   GET  /api/gsc/summary?client=&start=&end=     site totals
//   GET  /api/gsc/queries?client=&start=&end=&limit=&offset=&search=&order=
//   GET  /api/gsc/pages?client=&start=&end=&limit=&offset=&search=&order=
//   GET  /api/gsc/query-pages?client=&start=&end=&query=|&page=|&page_exact=
//   GET  /api/gsc/series?client=&start=&end=[&query=|&page=]   day by day
//   GET  /api/gsc/query-urls?client=&start=&end=&query=   which URL ranked, day by day
//   GET  /api/gsc/fleet?start=&end=                       site totals for every client
//   GET  /api/gsc/alerts[?client=&fresh=1]                what needs attention (gscAlerts.mjs)
//   GET  /api/gsc/devices?client=&start=&end=
//   GET  /api/gsc/countries?client=&start=&end=
//   POST /api/gsc/refresh?client=                 start syncing this client and fetch now
//   POST /api/gsc/track?client=&on=0|1            keep this client synced, or stop (data kept)
//   GET  /api/gsc/google-properties               the properties the connected Google login can see (reads only)
//   GET  /api/gsc/connect?client=&property=       what connecting would do (reads only)
//   POST /api/gsc/connect?client=&property=&confirm=<property>  connect it (the MCP, after the user's yes)
//   DELETE /api/gsc/data?client=&confirm=<clientId>  delete this client's stored days
//   GET    /api/gsc/orphans                            stored properties no client uses
//   DELETE /api/gsc/orphans?property=&confirm=<property>  remove one (backup first; refused if a client uses it or it is tracked)
//
// Syncing is opt-in per client: the fetcher only keeps TRACKED properties
// current, so a client's data is fetched because someone asked for it.
//
// `client` accepts the client id, the project id, or the project name (exact,
// then substring). start/end default to the last 28 days that have data.
// Every range answer echoes the range it actually used and what is stored, so
// a caller can tell "no data for these dates" from "nothing fetched yet".
// ---------------------------------------------------------------------------

import zlib from "node:zlib";
import fs from "node:fs/promises";
import path from "node:path";
import { toDay, fromDay } from "./gscStore.mjs";
import { backupPaced } from "./gscBackup.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "./gscIngest.mjs";
import { createGscAlerts } from "./gscAlerts.mjs";
import { gscPropertyLocks as propertyLocks } from "./gscPropertyLocks.mjs";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => ISO.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/**
 * @param {{
 *   store: import("./gscStore.mjs").GscStore | null,
 *   reader?: { read: (fn: string, ...args: any[]) => Promise<any> } | null,
 *   unavailableReason?: string,
 *   ingest: ReturnType<typeof import("./gscIngest.mjs").createGscIngest> | null,
 *   getClients: () => Promise<Array<{clientId:string, projectId:string, name:string, domain?:string, gscProperty?:string, rules?:object}>>,
 *   sendJson: (res:any, code:number, obj:any) => void,
 * }} deps
 */
export function createGscApi({ store, reader, writer, selfTest, unavailableReason, ingest, getClients, sendJson: plainJson, backupDir, canSync = async () => ({ ok: true }), listGoogleProperties = null, setClientProperty = null, now = undefined }) {
  // A shared reservation also blocks the mounted companion registry sync.
  // Range reads go to the read worker (gscReader.mjs) when there is one, so a
  // big read never holds the event loop; else here, as before.
  const read = reader ? reader.read : async (fn, ...args) => store[fn](...args);
  const alerts = store ? createGscAlerts({ store, read, getClients, ingest, ...(now ? { now } : {}) }) : null;
  // A full keyword list for a long range is a few MB of very repetitive JSON;
  // gzipped it is a tenth of that. Small answers go out as they are. Read off
  // this response's own request, never shared state: requests interleave.
  //
  // Compressed on the thread pool, not with gzipSync: that held the event loop
  // — every other request, the sign-in page included — for as long as a
  // multi-megabyte list took to compress. Serialized once either way.
  function sendJson(res, code, obj) {
    const acceptsGzip = /\bgzip\b/.test(String(res.req?.headers?.["accept-encoding"] || ""));
    if (!acceptsGzip) return plainJson(res, code, obj);
    const body = JSON.stringify(obj);
    const head = () => {
      res.statusCode = code;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Vary", "Accept-Encoding");
    };
    if (body.length < 4096) {
      head();
      return void res.end(body);
    }
    zlib.gzip(body, (err, gz) => {
      if (res.writableEnded || res.destroyed) return; // the caller went away meanwhile
      head();
      if (err) return void res.end(body);
      res.setHeader("Content-Encoding", "gzip");
      res.end(gz);
    });
  }

  function resolve(clients, needle) {
    if (!needle) return null;
    const n = needle.toLowerCase();
    return (
      clients.find((c) => c.clientId === needle || c.projectId === needle) ||
      clients.find((c) => c.name.toLowerCase() === n) ||
      clients.find((c) => c.name.toLowerCase().includes(n)) ||
      clients.find((c) => (c.domain || "").toLowerCase().includes(n)) ||
      null
    );
  }

  /**
   * Whether a property's stored history can be read as complete: every day
   * Google still has, up to the last final day, is stored. `from` is the first
   * day that guarantee covers; `through` the last day stored at all. Callers
   * (src/lib/gsc/coverage.ts) only compare windows inside [from, through].
   */
  function historyOf(site) {
    const today = Math.floor(Date.now() / 86_400_000);
    const from = earliestAvailableDay();
    const complete = store.daysToFetch(site, from, today - FINAL_AFTER_DAYS - 1).length === 0;
    return { complete, from: fromDay(from), through: store.coverage(site).fetchedThrough };
  }

  function describe(c) {
    return {
      clientId: c.clientId,
      projectId: c.projectId,
      name: c.name,
      domain: c.domain ?? null,
      gscProperty: c.gscProperty ?? null,
      rules: c.rules ?? null,
      stored: c.gscProperty && store ? store.coverage(c.gscProperty) : null,
      tracked: !!(c.gscProperty && store && store.trackedSites().includes(c.gscProperty)),
      history: c.gscProperty && store ? historyOf(c.gscProperty) : null,
    };
  }

  /** The range to answer for: explicit, else the last 28 days that have data. */
  function rangeFor(url, coverage) {
    let start = url.searchParams.get("start");
    let end = url.searchParams.get("end");
    if (start && !isDate(start)) throw httpError(400, "start must be a real date, YYYY-MM-DD");
    if (end && !isDate(end)) throw httpError(400, "end must be a real date, YYYY-MM-DD");
    if (!end) end = coverage.lastDay ?? fromDay(Math.floor(Date.now() / 86_400_000) - 1);
    if (!start) start = fromDay(toDay(end) - 27);
    if (start > end) throw httpError(400, "start is after end");
    return { start, end };
  }

  // Absent means the default. Number(null) is 0, and a missing ?limit= read as
  // LIMIT 0 answered every unbounded query-pages call with nothing — which also
  // made the MCP's URL exclusions silently match no keywords at all.
  function int(url, name, dflt, max) {
    const raw = url.searchParams.get(name);
    if (raw === null || raw === "") return dflt;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : dflt;
  }

  /** @returns {Promise<boolean>} true when handled */
  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/gsc/")) return false;
    try {
      // Stored history that no client points at (a property that was disconnected or never belonged
      // to a client). The ONLY way to remove it. Plain HTTP and signed-in only, like /api/gsc/data;
      // never register a matching MCP tool: this deletes history for good (past Google's 16-month
      // window), so the confirm value must repeat the property exactly, a whole-store backup is
      // taken first (no backup, no delete), and it refuses anything a client still uses or that is
      // still being synced.
      if (p === "/api/gsc/orphans") {
        if (!store) return sendJson(res, 503, { ok: false, code: "unavailable", message: unavailableReason ?? "The Search Console store isn't available." }), true;
        if (req.method === "GET") {
          const clients = await getClients();
          // No client list on the server (never pushed, missing or unreadable) would make every stored
          // property look orphaned: list nothing rather than offer to delete a real client's history.
          if (!clients.length) return sendJson(res, 200, { ok: true, orphans: [], note: "The server has no client list yet, so nothing is offered for removal." }), true;
          const used = new Set(clients.map((c) => c.gscProperty).filter(Boolean));
          const tracked = new Set(store.trackedSites());
          const orphans = store.storedSites().filter((u) => !used.has(u)).map((u) => ({ property: u, tracked: tracked.has(u), stored: store.coverage(u) }));
          return sendJson(res, 200, { ok: true, orphans }), true;
        }
        if (req.method === "DELETE") {
          const property = url.searchParams.get("property") || "";
          if (!property || url.searchParams.get("confirm") !== property) {
            return sendJson(res, 400, { ok: false, code: "confirm-required", message: "Deleting stored Search Console days needs &property=<the property> and &confirm=<the same property>." }), true;
          }
          if (propertyLocks.has(property)) return sendJson(res, 409, { ok: false, code: "property-busy", message: `${property} is being connected or changed right now. Try again after that finishes.` }), true;
          propertyLocks.add(property);
          try {
            const currentClients = await getClients();
            if (!currentClients.length) return sendJson(res, 409, { ok: false, code: "no-client-list", message: "The server has no client list yet, so it can't tell which history no client uses. Nothing was deleted." }), true;
            const currentUsed = new Set(currentClients.map((c) => c.gscProperty).filter(Boolean));
            const currentTracked = new Set(store.trackedSites());
            if (!store.storedSites().includes(property)) return sendJson(res, 404, { ok: false, code: "not-stored", message: `Nothing is stored for ${property}.` }), true;
            if (currentUsed.has(property)) {
              const names = currentClients.filter((c) => c.gscProperty === property).map((c) => c.name);
              return sendJson(res, 409, { ok: false, code: "in-use", message: `${property} belongs to ${names.join(", ")}: this only removes data no client uses.` }), true;
            }
            if (currentTracked.has(property)) return sendJson(res, 409, { ok: false, code: "tracked", message: `${property} is still being synced: stop that first.` }), true;
            if (!backupDir) return sendJson(res, 500, { ok: false, code: "no-backup-dir", message: "No backup folder is set up, so nothing was deleted." }), true;
            try {
              await fs.mkdir(backupDir, { recursive: true });
              const label = property.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "orphan";
              const dest = path.join(backupDir, `purge-orphan-${label}-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
              await backupPaced(store.file, dest, { targetMBps: Number(process.env.RANKLENS_GSC_BACKUP_MBPS) || 5 });
            } catch (e) {
              return sendJson(res, 500, { ok: false, code: "backup-failed", message: `Could not back up before deleting ${property}: ${e?.message || e}. Nothing was deleted.` }), true;
            }
            // The registry can also be updated by a browser sync, outside this
            // route's lock. Recheck both sources after the backup, immediately
            // before handing the delete to the writer.
            const finalClients = await getClients();
            if (finalClients.some((c) => c.gscProperty === property)) {
              const names = finalClients.filter((c) => c.gscProperty === property).map((c) => c.name);
              return sendJson(res, 409, { ok: false, code: "in-use", message: `${property} was connected to ${names.join(", ")} while the backup was running. Nothing was deleted.` }), true;
            }
            if (store.trackedSites().includes(property)) return sendJson(res, 409, { ok: false, code: "tracked", message: `${property} started syncing while the backup was running. Nothing was deleted.` }), true;
            if (!store.storedSites().includes(property)) return sendJson(res, 404, { ok: false, code: "not-stored", message: `Nothing is stored for ${property}.` }), true;
            const days = await (writer ?? store).deleteSiteInSlices(property);
            setImmediate(() => (writer ?? store).compactInSlices().catch((e) => console.warn(`[gsc] compaction after delete skipped: ${e?.message || e}`)));
            return sendJson(res, 200, { ok: true, property, deletedDays: days }), true;
          } finally {
            propertyLocks.delete(property);
          }
        }
        return sendJson(res, 405, { ok: false, code: "method-not-allowed" }), true;
      }

      if (p === "/api/gsc/status") {
        if (!store) return sendJson(res, 200, { available: false, reason: unavailableReason ?? "not configured" }), true;
        const clients = await getClients();
        const bySite = {};
        const tracked = new Set(store.trackedSites());
        for (const c of clients) {
          if (!c.gscProperty) continue;
          (bySite[c.gscProperty] ??= { clients: [], tracked: tracked.has(c.gscProperty), stored: store.coverage(c.gscProperty) }).clients.push(c.name);
        }
        // Anything stored for a property no client points at any more still
        // takes space and still holds history — list it rather than hide it.
        for (const url of store.storedSites()) {
          bySite[url] ??= { clients: [], tracked: tracked.has(url), stored: store.coverage(url) };
        }
        // How far each tracked property's history is: every day Google still
        // has, up to the last one it will no longer revise.
        const today = Math.floor(Date.now() / 86_400_000);
        const from = earliestAvailableDay();
        const to = today - FINAL_AFTER_DAYS - 1;
        const backfill = { tracked: 0, complete: 0, daysMissing: 0, daysExpected: to - from + 1 };
        for (const [url, v] of Object.entries(bySite)) {
          if (!v.tracked) continue;
          const missing = store.daysToFetch(url, from, to).length;
          v.backfill = { daysMissing: missing, complete: missing === 0 };
          backfill.tracked++;
          if (missing === 0) backfill.complete++;
          backfill.daysMissing += missing;
        }
        return (
          sendJson(res, 200, {
            available: true,
            sizeBytes: store.sizeBytes(),
            fetcher: ingest?.status() ?? null,
            reader: reader?.status?.() ?? null,
            writer: writer?.status?.() ?? null,
            // What this host can do: the paced online backup needs Node 22.16+ (else VACUUM INTO, off the main thread).
            runtime: { node: process.version, pacedBackup: typeof (await import("node:sqlite")).backup === "function", incremental: store.freeState?.().incremental ?? null },
            properties: bySite,
            backfill,
            // Whether anything CAN sync right now (the hard rule): Google connected on Imports.
            google: await canSync().then((g) => ({ connected: !!g.ok, reason: g.ok ? null : (g.reason ?? "not connected") })),
          }),
          true
        );
      }

      // The load-and-crash test (gscSelfTestRunner.mjs): its own folder and file, never the live store.
      if (p === "/api/gsc/selftest" || p === "/api/gsc/selftest/stop") {
        if (!selfTest) return sendJson(res, 503, { ok: false, code: "selftest-unavailable" }), true;
        if (req.method === "GET" && p === "/api/gsc/selftest") return sendJson(res, 200, selfTest.status()), true;
        if (req.method === "POST" && p === "/api/gsc/selftest/stop") return sendJson(res, 200, selfTest.stop()), true;
        if (req.method === "POST") {
          if (url.searchParams.get("confirm") !== "run") {
            return sendJson(res, 400, { ok: false, code: "confirm-required", message: "Starting the self-test needs ?confirm=run. It writes about a gigabyte to this server's disk, paced, and removes it afterwards." }), true;
          }
          const q = (k) => url.searchParams.get(k);
          const r = selfTest.start({ sites: q("sites"), big: q("big"), days: q("days"), writeMBps: q("writeMBps") });
          return sendJson(res, r.ok ? 202 : 409, r), true;
        }
        return sendJson(res, 405, { ok: false }), true;
      }

      if (!store) return sendJson(res, 503, { ok: false, code: "gsc-store-unavailable", reason: unavailableReason }), true;
      const clients = await getClients();

      if (p === "/api/gsc/clients") {
        return sendJson(res, 200, { clients: clients.map(describe) }), true;
      }

      if (p === "/api/gsc/fleet") {
        // Every client with a property, one summed query. Clients that share a
        // property share its numbers.
        let start = url.searchParams.get("start");
        let end = url.searchParams.get("end");
        if (!start || !end || !isDate(start) || !isDate(end) || start > end) {
          return sendJson(res, 400, { ok: false, code: "range-required", message: "Pass start and end, YYYY-MM-DD." }), true;
        }
        const bySite = await read("fleetSummary", start, end);
        const tracked = new Set(store.trackedSites());
        return (
          sendJson(res, 200, {
            range: { start, end },
            clients: clients.map((c) => ({
              clientId: c.clientId,
              projectId: c.projectId,
              name: c.name,
              domain: c.domain ?? null,
              gscProperty: c.gscProperty ?? null,
              tracked: !!(c.gscProperty && tracked.has(c.gscProperty)),
              summary: c.gscProperty ? (bySite[c.gscProperty] ?? null) : null,
            })),
          }),
          true
        );
      }

      if (p === "/api/gsc/alerts" && req.method === "GET") {
        const r = await alerts.all({ fresh: url.searchParams.get("fresh") === "1" });
        const needle = url.searchParams.get("client");
        const one = needle ? resolve(clients, needle) : null;
        if (needle && !one) return sendJson(res, 404, { ok: false, code: "unknown-client", message: `No client matches "${needle}".` }), true;
        const list = one ? r.alerts.filter((a) => a.clientId === one.clientId) : r.alerts;
        return sendJson(res, 200, { ok: true, at: new Date(r.at).toISOString(), windows: r.windows, alerts: list }), true;
      }

      if (p === "/api/gsc/google-properties" && req.method === "GET") {
        const g = await canSync();
        if (!g.ok) return sendJson(res, 409, { ok: false, code: "gsc-not-connected", message: `${g.reason}. Connect Google on the Imports page first.` }), true;
        if (!listGoogleProperties) return sendJson(res, 503, { ok: false, code: "unavailable" }), true;
        const props = await listGoogleProperties();
        const owner = new Map(clients.filter((c) => c.gscProperty).map((c) => [c.gscProperty, c.name]));
        return sendJson(res, 200, { ok: true, properties: props.map((x) => ({ property: x.siteUrl, permission: x.permissionLevel, client: owner.get(x.siteUrl) ?? null })) }), true;
      }

      const needle = url.searchParams.get("client");
      const client = resolve(clients, needle);
      if (!client) {
        return (
          sendJson(res, needle ? 404 : 400, {
            ok: false,
            code: needle ? "unknown-client" : "client-required",
            message: needle ? `No client matches "${needle}".` : "Pass ?client= (name, client id, or project id).",
            available: clients.map((c) => c.name),
          }),
          true
        );
      }
      // Connecting a client to a Search Console property: the user's own step.
      // This route exists for the MCP's connect_gsc_property, which must ask
      // the user first; the POST needs confirm to repeat the property exactly.
      if (p === "/api/gsc/connect" && (req.method === "GET" || req.method === "POST")) {
        const property = (url.searchParams.get("property") || "").trim();
        if (!property) return sendJson(res, 400, { ok: false, code: "property-required", message: "Pass ?property= (e.g. sc-domain:acme.com or https://www.acme.com/)." }), true;
        const g = await canSync();
        const props = g.ok && listGoogleProperties ? await listGoogleProperties().catch(() => null) : null;
        const entry = props?.find((x) => x.siteUrl === property) ?? null;
        const readable = !!entry && entry.permissionLevel !== "siteUnverifiedUser";
        const usedBy = clients.filter((c) => c.gscProperty === property && c.clientId !== client.clientId).map((c) => c.name);
        const preview = {
          client: client.name,
          current: client.gscProperty ?? null,
          property,
          googleConnected: !!g.ok,
          inGoogleAccount: readable,
          permission: entry?.permissionLevel ?? null,
          usedByOtherClients: usedBy,
        };
        const problem = !g.ok
          ? { code: "gsc-not-connected", message: `${g.reason}. Connect Google on the Imports page first.` }
          : !readable
            ? { code: "not-in-google-account", message: `${property} is not a property the connected Google login can read.` }
            : usedBy.length
              ? { code: "property-in-use", message: `${property} is already ${usedBy.join(", ")}'s.` }
              : null;
        if (req.method === "GET") return sendJson(res, 200, { ok: !problem, preview, problem }), true;
        if (url.searchParams.get("confirm") !== property) {
          return sendJson(res, 400, { ok: false, code: "confirm-required", message: "Connecting needs the user's yes: pass confirm= repeating the property exactly.", preview }), true;
        }
        if (problem) return sendJson(res, 409, { ok: false, ...problem, preview }), true;
        if (!setClientProperty) return sendJson(res, 503, { ok: false, code: "connect-unavailable" }), true;
        if (propertyLocks.has(property)) return sendJson(res, 409, { ok: false, code: "property-busy", message: `${property} is being removed or changed right now. Try again when it finishes.`, preview }), true;
        propertyLocks.add(property);
        try {
          await setClientProperty(client.clientId, property);
          // Connected: it syncs in the background from here, like one connected on Imports.
          await (writer ?? store).setDeleted?.(property, false);
          await (writer ?? store).setTracked(property, true);
          if (ingest) void ingest.refresh(property);
          return sendJson(res, 200, { ok: true, connected: true, preview }), true;
        } finally {
          propertyLocks.delete(property);
        }
      }

      if (!client.gscProperty) {
        return sendJson(res, 409, { ok: false, code: "no-gsc-property", message: `${client.name} has no Search Console property set.` }), true;
      }
      const site = client.gscProperty;
      if (propertyLocks.has(site)) return sendJson(res, 409, { ok: false, code: "property-busy", message: `${site} is being removed or changed right now. Try again when it finishes.` }), true;

      // HARD RULE: starting a sync (and so tracking a client) needs Google
      // connected on Imports. Refused before anything is marked or fetched.
      if ((p === "/api/gsc/refresh" || (p === "/api/gsc/track" && url.searchParams.get("on") !== "0")) && req.method === "POST") {
        const g = await canSync();
        // canSync may wait for OAuth state to settle. An orphan removal or
        // connect operation can reserve the property during that await, so
        // check again before this request changes tracking state.
        if (propertyLocks.has(site)) return sendJson(res, 409, { ok: false, code: "property-busy", message: `${site} is being removed or changed right now. Try again when it finishes.` }), true;
        if (!g.ok) return sendJson(res, 409, { ok: false, code: "gsc-not-connected", message: `${g.reason}. Connect it on the Imports page, then sync.` }), true;
      }

      if (p === "/api/gsc/refresh" && req.method === "POST") {
        if (!ingest) return sendJson(res, 503, { ok: false, code: "fetcher-unavailable" }), true;
        // Asking for a fetch is asking for this client to be synced.
        await (writer ?? store).setDeleted?.(site, false);
        await (writer ?? store).setTracked(site, true);
        void ingest.refresh(site);
        return sendJson(res, 202, { ok: true, client: client.name, property: site, tracked: true, queued: true }), true;
      }

      if (p === "/api/gsc/track" && req.method === "POST") {
        const on = url.searchParams.get("on") !== "0";
        if (on) await (writer ?? store).setDeleted?.(site, false);
        await (writer ?? store).setTracked(site, on);
        if (on && ingest) void ingest.refresh(site);
        return sendJson(res, 200, { ok: true, client: client.name, property: site, tracked: on }), true;
      }

      if (p === "/api/gsc/data" && req.method === "DELETE") {
        // Deliberately reachable only over this plain HTTP route — never
        // register a matching MCP tool. This deletes a client's Search
        // Console history for good (past Google's 16-month window); the app
        // is the only caller that should ever be able to reach it, gated by
        // its own trash/restore window (src/lib/projects.ts's trashProject).
        //
        // The confirm value must repeat the resolved client id, so a fuzzy
        // name match can never delete a different client than the one meant.
        if (url.searchParams.get("confirm") !== client.clientId) {
          return (
            sendJson(res, 400, {
              ok: false,
              code: "confirm-required",
              message: `Deleting ${client.name}'s stored Search Console days needs &confirm=${client.clientId}.`,
            }),
            true
          );
        }
        // Several clients can share one property; deleting it removes their history too.
        const sharing = clients.filter((c) => c.gscProperty === site && c.clientId !== client.clientId).map((c) => c.name);
        // A dated copy of the WHOLE store, taken right before this delete runs
        // and kept apart from the daily rotation (backups.mjs's caller only
        // recycles gsc-YYYY-MM-DD.sqlite names, not purge-*). This history
        // can't be re-fetched past Google's 16-month window, so a delete never
        // runs without one: a failed backup here means the delete does not
        // happen either — see the catch below.
        if (backupDir) {
          try {
            await fs.mkdir(backupDir, { recursive: true });
            const dest = path.join(backupDir, `purge-${client.clientId}-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
            await backupPaced(store.file, dest, { targetMBps: Number(process.env.RANKLENS_GSC_BACKUP_MBPS) || 5 });
          } catch (e) {
            return (
              sendJson(res, 500, {
                ok: false,
                code: "backup-failed",
                message: `Could not back up before deleting ${client.name}'s Search Console history: ${e?.message || e}. Nothing was deleted.`,
              }),
              true
            );
          }
        }
        // In slices, so a large property's delete never stalls every other request.
        const days = await (writer ?? store).deleteSiteInSlices(site);
        // Remembered: if a later step of the client's delete fails, the client is still in the list with this property, and background
        // sync would have started it again within two minutes, pulling 16 months back.
        await (writer ?? store).setDeleted?.(site, true, client.clientId);
        // The delete is done either way. Giving the space back is housekeeping:
        // it runs after the answer, a slice at a time (audit item 13), and a
        // failure there must not report a delete that happened as an error.
        setImmediate(() =>
          (writer ?? store).compactInSlices().catch((e) => console.warn(`[gsc] compaction after delete skipped: ${e?.message || e}`)),
        );
        return sendJson(res, 200, { ok: true, client: client.name, property: site, deletedDays: days, sharedWith: sharing }), true;
      }

      const coverage = store.coverage(site);
      const range = rangeFor(url, coverage);
      const head = { client: client.name, clientId: client.clientId, property: site, range, stored: coverage };
      const { start, end } = range;

      switch (p) {
        case "/api/gsc/summary":
          return sendJson(res, 200, { ...head, summary: await read("summary", site, start, end) }), true;
        case "/api/gsc/queries": {
          const r = await read("queries", site, start, end, {
            limit: int(url, "limit", 1000, 500000),
            offset: int(url, "offset", 0, 1e9),
            search: url.searchParams.get("search") || undefined,
            order: url.searchParams.get("order") === "impressions" ? "impressions" : "clicks",
          });
          return sendJson(res, 200, { ...head, total: r.total, rows: r.rows }), true;
        }
        case "/api/gsc/pages": {
          const r = await read("pages", site, start, end, {
            limit: int(url, "limit", 1000, 500000),
            offset: int(url, "offset", 0, 1e9),
            search: url.searchParams.get("search") || undefined,
            order: url.searchParams.get("order") === "impressions" ? "impressions" : "clicks",
          });
          return sendJson(res, 200, { ...head, total: r.total, rows: r.rows }), true;
        }
        case "/api/gsc/query-pages": {
          const query = url.searchParams.get("query") ?? undefined;
          const page = url.searchParams.get("page") ?? undefined;
          const pageExact = url.searchParams.get("page_exact") ?? undefined;
          const rows = await read("queryPages", site, start, end, { query, page, pageExact, limit: int(url, "limit", 50000, 1000000) });
          return sendJson(res, 200, { ...head, rows }), true;
        }
        case "/api/gsc/series": {
          const query = url.searchParams.get("query") ?? undefined;
          const page = url.searchParams.get("page") ?? undefined;
          return sendJson(res, 200, { ...head, rows: await read("series", site, start, end, { query, page }) }), true;
        }
        case "/api/gsc/query-urls": {
          const query = url.searchParams.get("query");
          if (!query) return sendJson(res, 400, { ok: false, code: "query-required" }), true;
          return sendJson(res, 200, { ...head, query, days: await read("rankingUrls", site, start, end, query) }), true;
        }
        case "/api/gsc/devices":
          return sendJson(res, 200, { ...head, rows: await read("devices", site, start, end) }), true;
        case "/api/gsc/countries":
          return sendJson(res, 200, { ...head, rows: await read("countries", site, start, end) }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const code = e?.status ?? 500;
      if (code === 500) console.error("[gsc] api error:", e);
      return sendJson(res, code, { ok: false, error: String(e?.message || e) }), true;
    }
  }

  return { handle };
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
