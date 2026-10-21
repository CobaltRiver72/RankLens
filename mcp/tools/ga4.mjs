// Google Analytics (GA4) for Claude (docs/GA4-PLAN.md §8). Every number comes from the server's lifetime GA4 store through /api/ga4, the same
// rows and the same shared rules (src/lib/ga4/*.ts) the screens use: "Visits" are GA4 sessions, "Stayed" is engaged / visits, "Lead rate" is
// leads / visits, and "leads" are the events the client's lead events name (the owner's ticks, or the property's key events).
//   ga4_status            READ.  Google permission, and per client: connected, property, stored range, days still to fetch, last fetch, errors.
//   ga4_properties        READ.  The properties the Google login can see, each matched to a client by domain.
//   connect_ga4_property  WRITE. Preview unless the owner said yes in this chat (confirm: true). Only the owner connects Analytics.
//   set_lead_events       WRITE. Preview unless the owner said yes (confirm: true): which GA4 events count as leads for a client.
//   ga4_summary           READ.  Visits, stayed, leads, lead rate for a period (and the period before).
//   ga4_pages             READ.  Pages by visits and leads (channel: google for "visits from Google").
//   ga4_channels          READ.  Visits and leads by channel (Google search, Business Profile, AI assistants, ...).
//   ga4_leads             READ.  Where the leads come from: by channel, by page, by event.
//   ga4_cities            READ.  Visits and key events by city.
//   ga4_sync_now          WRITE (dryRun first). Fetch a connected client now.
// Nothing here connects Google, deletes anything, or spends money (Google's Analytics API is free).
import { z } from "zod";
import { DRY_RUN, PROJECT, allProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { CLAUDE, clock, writeTables } from "../vaultWrite.mjs";
import { CHANNELS, CHANNEL_LABELS } from "../../src/lib/ga4/channels.ts";
import { projectDomain } from "../../src/lib/projectDomain.ts";

const DAY = 86_400_000;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

async function api(method, pathAndQuery, body) {
  const res = await authedFetch(`/api/ga4/${pathAndQuery}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  const out = await res.json().catch(() => null);
  // A "cannot connect" preview is an answer (ok:false with a problem), not a failure of the call.
  if (!res.ok && !(out && out.problem)) {
    const e = new Error(out?.message || `Google Analytics: HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
    e.code = out?.code;
    throw e;
  }
  return out;
}

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
  return p.toString();
};

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const RANGE = {
  start: DATE.optional().describe("YYYY-MM-DD, the property's own day. Default: 28 days before end. For first picks or setup pass the first stored day (ga4_status storedFrom) to read ALL stored days."),
  end: DATE.optional().describe("YYYY-MM-DD. Default: the last stored day."),
};
const CHANNEL = z.enum([...CHANNELS, "all"]).optional().describe("google (Google search), profile (Business Profile), otherSearch, ai (AI assistants), paid, social, email, referral, direct, other, all (default).");

/** What a read tells the reader first: client, range, days, time zone, and "approx." where Google folded or withheld rows. */
function head(p, r) {
  if (!r.connected) return { project: projectRef(p), connected: false, note: `${p.name} is not connected to Google Analytics. Only the owner connects it (Imports, or connect_ga4_property after their yes). There is nothing to read: do not report zeros.` };
  const rg = r.range;
  return {
    project: projectRef(p),
    connected: true,
    source: `Google Analytics store, ${rg.start} → ${rg.end} (the property's days, ${r.timeZone ?? "its time zone"}); stored ${rg.storedFrom ?? "nothing"} → ${rg.storedThrough ?? "nothing"}`,
    range: { start: rg.start, end: rg.end },
    ...(rg.startsLater ? { analyticsStartsLater: `Analytics data starts ${rg.startsLater}, after the period starts: say "Analytics from ${rg.startsLater}", never a zero for the days before.` } : {}),
    ...(rg.endsEarlier ? { analyticsEndsEarlier: `Stored through ${rg.endsEarlier}, before the period ends.` } : {}),
    ...(r.approx?.length ? { approx: `${r.approx.length} day(s) in this period are approximate (${[...new Set(r.approx.flatMap((a) => a.reasons))].join(", ")}): Google folded, sampled or withheld some rows. Say "approx." beside the numbers.`, approxDays: r.approx.map((a) => a.day) } : {}),
    leads: { events: r.leadEvents, chosenBy: r.leadSource === "owner" ? "the owner" : "the property's key events", meaning: "lead events counted, not people: a visit that calls and sends a form is two" },
  };
}

const num = (x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x);
/** A numbers block in the words the screens use. */
const words = (t) => ({ visits: t.sessions, stayed: num(t.stayed), stayedPercent: `${Math.round((t.stayed ?? 0) * 100)}%`, leads: t.leads, leadRate: num(t.leadRate), leadRatePercent: `${Math.round((t.leadRate ?? 0) * 1000) / 10}%`, keyEventsInGa4: t.keyEvents, avgSecondsOnSite: Math.round(t.avgSeconds ?? 0) });

async function read(route, p, params) {
  return api("GET", `${route}?${qs({ client: p.id, ...params })}`);
}

export function registerGa4Tools(server) {
  server.registerTool(
    "ga4_status",
    {
      title: "Google Analytics status, every client",
      description:
        "Read-only. Whether Google is connected WITH the Analytics permission, and per client: connected to a GA4 property or not (only the owner connects one), the property and its time zone, the first and last stored day (storedFrom is the start to pass for 'read all stored days'), how many days are still to fetch, when the server last fetched, the last error in plain words, the quota left, and which events count as leads. state: not connected, waiting for first fetch, fetching, error, behind, ok. Worst first. Pass project for one client.",
      inputSchema: { project: PROJECT.optional().describe("One client; omit for all.") },
    },
    guarded(async ({ project }) => {
      const p = project ? await resolveProject(project) : null;
      const s = await api("GET", `status${p ? `?client=${encodeURIComponent(p.id)}` : ""}`);
      const nowMs = Date.now();
      const rows = s.clients.map((c) => {
        let state = "not connected";
        if (c.connected) {
          const through = c.stored?.fetchedThrough ? Date.parse(`${c.stored.fetchedThrough}T00:00:00Z`) : null;
          if (c.syncing) state = "fetching";
          else if (c.lastPass && !c.lastPass.ok) state = "error";
          else if (!c.lastPass) state = "waiting for first fetch";
          else if (through && (nowMs - through) / DAY > 4) state = "behind";
          else state = "ok";
        }
        return {
          project: c.name,
          domain: c.domain,
          state,
          connected: c.connected,
          property: c.ga4 ? { id: c.ga4.propertyId, name: c.ga4.name ?? null, connectedBy: c.ga4.connectedBy ?? null } : null,
          timeZone: c.timeZone ?? null,
          storedFrom: c.stored?.firstDay ?? null,
          storedThrough: c.stored?.lastDay ?? null,
          daysStored: c.stored?.daysFetched ?? 0,
          daysStillToFetch: c.daysMissing ?? null,
          approximateDays: c.stored?.daysFlagged ?? 0,
          lastFetch: iso(c.lastPass?.lastOkAt),
          lastError: c.lastPass && !c.lastPass.ok ? c.lastPass.error : null,
          quota: c.quota ?? null,
          leadEvents: c.leadEvents ?? null,
          leadEventsChosenBy: c.leadSource === "owner" ? "the owner" : c.connected ? "the property's key events" : null,
          propertyHasNoKeyEvents: c.connected && (c.keyEvents ?? []).length === 0 && c.leadSource !== "owner" ? "no key events are set in Google Analytics, so there are visits but no leads" : undefined,
        };
      });
      const ORDER = ["error", "behind", "waiting for first fetch", "fetching", "ok", "not connected"];
      rows.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.project.localeCompare(b.project));
      return json({
        source: "the server's Google Analytics store and fetcher, read now",
        google: { connected: s.google.connected, analyticsPermissionGranted: s.google.analytics.granted, problem: s.google.reason ?? null },
        fetcher: { running: !!s.ingest?.running, blockedBecause: s.ingest?.blocked ?? null },
        counts: rows.reduce((o, r) => ({ ...o, [r.state]: (o[r.state] ?? 0) + 1 }), {}),
        clients: rows,
        ...(s.google.analytics.granted ? {} : { note: "Analytics permission not granted: only the owner can fix that (Imports → Reconnect Google). Nothing is fetched until then." }),
      });
    }),
  );

  server.registerTool(
    "ga4_properties",
    {
      title: "Google Analytics properties the login can see",
      description:
        "Read-only. The GA4 properties the connected Google login can see, each with its website address(es) and, where the address matches a client's domain, that client; and which clients already use it. Use it before connect_ga4_property to suggest a property to the owner. A property missing here means the login has no Viewer access to it: the team adds the connected Google account as Viewer on the client's Google Analytics.",
      inputSchema: {},
    },
    guarded(async () => {
      const r = await api("GET", "properties");
      return json({ google: { connected: r.google.connected, analyticsPermissionGranted: r.google.analytics.granted }, ...(r.problem ? { problem: r.problem } : {}), properties: r.properties });
    }),
  );

  server.registerTool(
    "connect_ga4_property",
    {
      title: "Connect a client to its Google Analytics property",
      description:
        "ONLY when the owner has asked for it, and ONLY with their explicit permission. Without confirm (the default) it changes nothing: it shows the client, its current property, the proposed one (name, time zone, key events, the site on it, how far back its history goes) and any warning, and — with no property given — the properties that match the client's domain. Show that to the owner and ask. Only after they say yes, call again with confirm: true: it connects the client, and the server then fetches ALL the property's history in the background, then daily. Refused while Google is not connected or Analytics is not granted, for a property the login cannot see (it needs Viewer access), one another client uses, or one that would mix a stored history with another property.",
      inputSchema: {
        project: PROJECT,
        property: z.string().min(3).max(40).optional().describe("The GA4 property number (digits), as ga4_properties lists it. Omit to see the candidates."),
        confirm: z.boolean().optional().describe("true only after the owner said yes to this exact client and property. Default false: preview only."),
      },
    },
    guarded(async ({ project, property, confirm }) => {
      const p = await resolveProject(project);
      if (!property) {
        const r = await api("GET", "properties");
        const d = projectDomain(p);
        return json({
          project: projectRef(p),
          current: p.ga4 ?? null,
          domain: d ?? null,
          google: { connected: r.google.connected, analyticsPermissionGranted: r.google.analytics.granted },
          ...(r.problem ? { problem: r.problem } : {}),
          candidates: r.properties.filter((x) => x.matchedClient?.client === p.id),
          note: "Nothing was changed. Pick the property with the owner, then call again with property (and confirm: true only after their yes).",
        });
      }
      const pre = await api("GET", `connect?${qs({ client: p.id, property })}`);
      if (!confirm) {
        return json({ project: projectRef(p), ...pre, changed: false, note: pre.ok ? "Nothing was changed. Ask the owner: connect this client to this property? Only after a yes, call again with confirm: true." : `Cannot connect: ${pre.problem?.message}` });
      }
      if (!pre.ok) throw new Error(pre.problem?.message ?? "Cannot connect.");
      // The server checks once more and answers the object to write; the project row is written here, as Search Console's property is.
      const r = await api("POST", "connect", { client: p.id, property, confirm: true, by: "claude-after-yes" });
      const before = p.ga4 ?? null;
      await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        return { ops: [{ op: "put", table: "project", row: { ...cur, ga4: r.ga4, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      });
      return json({ project: projectRef(p), connected: true, previous: before, ga4: r.ga4, preview: pre, note: "Connected. The server fetches within about two minutes: all of the property's history first (newest days first), then daily. Ask ga4_status in a few minutes." });
    }),
  );

  server.registerTool(
    "set_lead_events",
    {
      title: "Choose which GA4 events count as leads for a client",
      description:
        "ONLY when the owner has asked for it, and ONLY with their explicit permission. A lead is a GA4 event the owner counts as one (click_call, form_submit, generate_lead, a booking). leadEvents: a list of event names, or null for 'the property's key events' (the default). Without confirm (the default) it changes nothing: it shows the effect over the last 90 days (leads now vs after) and any warning. Only after the owner's yes, call again with confirm: true. Every past number follows the change, because leads are worked out when read. Only key events and call/form/quote/booking-like events are stored, so an event the property has not marked as a key event and that does not look like a lead counts 0 (the warning says so).",
      inputSchema: {
        project: PROJECT,
        leadEvents: z.array(z.string().min(1).max(100)).max(60).nullable().describe("GA4 event names, or null for the property's key events."),
        dryRun: DRY_RUN,
        confirm: z.boolean().optional().describe("true only after the owner said yes. Default false: preview only."),
      },
    },
    guarded(async ({ project, leadEvents, dryRun, confirm }) => {
      const p = await resolveProject(project);
      if (!p.ga4?.propertyId) throw new Error(`${p.name} is not connected to Google Analytics, so it has no lead events to set. Only the owner connects it.`);
      const eff = await api("POST", "lead-events", { client: p.id, leadEvents });
      const plan = { leadEventsNow: p.ga4.leadEvents ?? null, leadEventsAfter: eff.leadEvents, countedAfter: eff.resolved, effect: eff.effect, warnings: eff.warnings };
      if (dryRun || !confirm) return json({ project: projectRef(p), ...writeReport(`Would set ${p.name}'s lead events to ${eff.leadEvents === null ? "the property's key events" : eff.leadEvents.join(", ") || "none"}. Nothing was changed: ask the owner, then call again with confirm: true.`, { dryRun: true, wrote: false, changes: [plan] }) });
      if (!eff.changed) return json({ project: projectRef(p), ...writeReport("Nothing to change: those are already the lead events.", { dryRun: false, wrote: false, changes: [] }) });
      await writeTables(["project"], (t) => {
        const cur = (t.project || []).find((x) => x.id === p.id);
        return { ops: [{ op: "put", table: "project", row: { ...cur, ga4: { ...cur.ga4, leadEvents: eff.leadEvents }, updatedAt: clock().now, updatedBy: CLAUDE } }] };
      });
      return json({ project: projectRef(p), ...writeReport(`Lead events set. Every past number now counts ${eff.resolved.join(", ") || "nothing"}.`, { dryRun: false, wrote: true, changes: [plan] }) });
    }),
  );

  server.registerTool(
    "ga4_summary",
    {
      title: "Visits, stayed, leads and lead rate for a period",
      description:
        "Read-only. For one client and period: visits (GA4 sessions), stayed (share that engaged), leads (the client's lead events), lead rate, and the same for the period of equal length before it (compare, default on), with the change. Optional channel (google = visits from Google search, profile = Business Profile, ai, ...). Says when Analytics starts after the period starts, and which days are approximate. A client with no Analytics says so: never a zero.",
      inputSchema: { project: PROJECT, ...RANGE, channel: CHANNEL, compare: z.boolean().optional().describe("Also the period before (default true).") },
    },
    guarded(async ({ project, start, end, channel, compare }) => {
      const p = await resolveProject(project);
      const r = await read("summary", p, { start, end, channel: channel && channel !== "all" ? channel : undefined, compare: compare !== false });
      if (!r.connected) return json(head(p, r));
      return json({
        ...head(p, r),
        channel: r.channel === "all" ? "all channels" : CHANNEL_LABELS[r.channel] ?? r.channel,
        totals: { ...words(r.totals), daysWithVisits: r.totals.days },
        ...(r.previous ? { previousPeriod: { range: r.previous.range, ...(r.previous.startsLater ? { analyticsStartsLater: r.previous.startsLater } : {}), totals: words(r.previous.totals) }, change: { visits: r.change?.sessions ?? null, leads: r.change?.leads ?? null, note: "a fraction (0.25 = up a quarter); null when there was nothing before" } } : {}),
      });
    }),
  );

  server.registerTool(
    "ga4_pages",
    {
      title: "Pages by visits and leads",
      description:
        "Read-only. A client's landing pages for a period with visits, stayed, leads and lead rate, most visits first (order: leads for most leads). channel: google gives 'visits from Google'. page: one page's row and its events (use the page as 'host/path', e.g. precisiontintga.com/ppf). Pages join Search Console pages by the same key (host/path, no www, no trailing slash, query dropped).",
      inputSchema: {
        project: PROJECT,
        ...RANGE,
        channel: CHANNEL,
        order: z.enum(["sessions", "leads"]).optional(),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
        search: z.string().max(200).optional().describe("Only pages whose address contains this."),
        page: z.string().max(500).optional().describe("One page as host/path."),
      },
    },
    guarded(async ({ project, start, end, channel, order, limit, search, page }) => {
      const p = await resolveProject(project);
      const r = await read("pages", p, { start, end, channel: channel && channel !== "all" ? channel : undefined, order, limit: limit ?? 50, search, page });
      if (!r.connected) return json(head(p, r));
      return json({
        ...head(p, r),
        channel: r.channel === "all" ? "all channels" : CHANNEL_LABELS[r.channel] ?? r.channel,
        totalPages: r.total,
        pages: r.rows.map((x) => ({ page: x.page, ...words(x) })),
        ...(r.events ? { events: r.events } : {}),
      });
    }),
  );

  server.registerTool(
    "ga4_channels",
    {
      title: "Visits and leads by channel",
      description:
        "Read-only. Where a client's visits come from, for a period: Google search, Business Profile (a link tagged GBP/GMB), Other search, AI assistants (ChatGPT, Perplexity, Gemini, Copilot, Claude), Ads, Social, Email, Other websites, Direct, Other. Each with visits, share, stayed, leads and lead rate, and the period before (compare). detail: true adds the raw sources behind them (source / medium). Channels are decided from GA4's source and medium by RankLens's own rules.",
      inputSchema: { project: PROJECT, ...RANGE, detail: z.boolean().optional().describe("Add the raw source / medium rows."), compare: z.boolean().optional().describe("Also the period before.") },
    },
    guarded(async ({ project, start, end, detail, compare }) => {
      const p = await resolveProject(project);
      const r = await read("channels", p, { start, end, detail, compare });
      if (!r.connected) return json(head(p, r));
      const row = (x) => ({ channel: x.label, share: num(x.share), ...words(x) });
      return json({
        ...head(p, r),
        channels: r.rows.map(row),
        ...(r.sources ? { sources: r.sources.map((x) => ({ source: x.source, medium: x.medium, channel: CHANNEL_LABELS[x.channel], ...words(x) })) } : {}),
        ...(r.previous ? { previousPeriod: { range: r.previous.range, channels: r.previous.rows.map(row) } } : {}),
      });
    }),
  );

  server.registerTool(
    "ga4_leads",
    {
      title: "Where the leads come from",
      description:
        "Read-only. For one client and period: the leads (the client's lead events) in total and vs the period before, by channel, by landing page (the 10 with most), and by event. 'Leads' are events, not people. If the property has no key events and the owner chose none, leads read 0 and the answer says why.",
      inputSchema: { project: PROJECT, ...RANGE, channel: CHANNEL },
    },
    guarded(async ({ project, start, end, channel }) => {
      const p = await resolveProject(project);
      const ch = channel && channel !== "all" ? channel : undefined;
      const [s, ch2, pg, ev] = await Promise.all([read("summary", p, { start, end, channel: ch, compare: true }), read("channels", p, { start, end }), read("pages", p, { start, end, channel: ch, order: "leads", limit: 10 }), read("events", p, { start, end, channel: ch })]);
      if (!s.connected) return json(head(p, s));
      return json({
        ...head(p, s),
        channel: ch ? CHANNEL_LABELS[ch] : "all channels",
        leads: { total: s.totals.leads, perVisit: num(s.totals.leadRate), previousPeriod: s.previous?.totals.leads ?? null, change: s.change?.leads ?? null },
        ...(s.leadEvents.length === 0 ? { whyZero: "No lead events: the property has no key events set in Google Analytics and the owner has chosen none (set_lead_events). There are visits but no leads." } : {}),
        byChannel: ch2.rows.filter((x) => x.leads > 0 || x.sessions > 0).map((x) => ({ channel: x.label, visits: x.sessions, leads: x.leads, leadRate: num(x.leadRate) })),
        topPagesByLeads: pg.rows.filter((x) => x.leads > 0).map((x) => ({ page: x.page, visits: x.sessions, leads: x.leads, leadRate: num(x.leadRate) })),
        byEvent: ev.rows.map((x) => ({ event: x.event, count: x.count, countsAsLead: x.isLead })),
      });
    }),
  );

  server.registerTool(
    "ga4_cities",
    {
      title: "Visits by city",
      description:
        "Read-only. A client's visits by city (and region, country) for a period: visits, stayed and GA4 key events (lead events are not stored by city, so this is key events, not the client's chosen leads). Optional channel (google for 'visits from Google by city'). '(not set)' is left out.",
      inputSchema: { project: PROJECT, ...RANGE, channel: CHANNEL, limit: z.number().int().min(1).max(200).optional().describe("Default 30.") },
    },
    guarded(async ({ project, start, end, channel, limit }) => {
      const p = await resolveProject(project);
      const r = await read("cities", p, { start, end, channel: channel && channel !== "all" ? channel : undefined, limit: limit ?? 30 });
      if (!r.connected) return json(head(p, r));
      return json({
        ...head(p, r),
        channel: r.channel === "all" ? "all channels" : CHANNEL_LABELS[r.channel] ?? r.channel,
        totalCities: r.total,
        note: "keyEvents here are GA4's own key-event count: city rows do not carry the client's chosen lead events.",
        cities: r.rows.map((x) => ({ city: x.city, region: x.region, country: x.country, visits: x.sessions, stayed: num(x.stayed), keyEvents: x.keyEvents })),
      });
    }),
  );

  server.registerTool(
    "ga4_sync_now",
    {
      title: "Fetch a client's Google Analytics now",
      description:
        "Write (dryRun: true shows what would happen). Starts a fetch for one client that is ALREADY connected (the owner connected its property); the server fetches in the background, so ask ga4_status a minute later. Costs nothing (Google's Analytics API is free; each property has a daily limit the server watches). Refused for a client with no property (only the owner connects it) and when Google is not connected with the Analytics permission.",
      inputSchema: { project: PROJECT, dryRun: DRY_RUN },
    },
    guarded(async ({ project, dryRun }) => {
      const p = await resolveProject(project);
      if (!p.ga4?.propertyId) throw new Error(`${p.name} is not connected to Google Analytics. Only the owner connects it (Imports, or connect_ga4_property after their yes). Nothing was started.`);
      const s = await api("GET", `status?client=${encodeURIComponent(p.id)}`);
      if (!s.google.connected || !s.google.analytics.granted) throw new Error(`Google Analytics is not available (${s.google.reason ?? "not connected"}). Connect Google with the Analytics permission on the Imports page; nothing is fetched without it.`);
      const c = s.clients[0];
      const plan = { property: p.ga4.propertyId, storedThrough: c?.stored?.lastDay ?? null, daysStillToFetch: c?.daysMissing ?? null, cost: "free" };
      if (dryRun) return json({ project: projectRef(p), ...writeReport(`Would fetch property ${p.ga4.propertyId} now.`, { dryRun: true, wrote: false, changes: [plan] }) });
      await api("POST", "refresh", { client: p.id });
      return json({ project: projectRef(p), ...writeReport(`Fetch of property ${p.ga4.propertyId} queued. Ask ga4_status in a minute.`, { dryRun: false, wrote: true, changes: [plan] }) });
    }),
  );
}
