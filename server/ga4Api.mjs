// ---------------------------------------------------------------------------
// The GA4 routes, /api/ga4/... (signed in; POST rate-limited by server/index.mjs). The appendix of docs/GA4-PLAN.md is the contract the
// screens (GA-2) and the channel views (GA-3) build on: every route, its query and its answer.
//
//   GET  status                      Google permission, and per client: property, stored range, days missing, flags, last pass, quota
//   GET  properties                  what the Google login can see, each matched to a client by domain
//   GET  connect?client=&property=   PREVIEW of connecting a client to a property (changes nothing)
//   POST connect                     {client, property, confirm:true, by?}: checks again and answers the `ga4` object for the CALLER to
//                                    write into the client's project (the app through the vault sync, Claude through the vault patch).
//                                    The server never connects on its own and never writes the project here.
//   GET  key-events?client=          the property's key events + the lead candidates stored over the last 90 days, and what counts now
//   POST lead-events                 {client, leadEvents: [..] | null}: the effect of a change; the caller writes the project
//   GET  summary | pages | channels | events | cities | series | fleet     reads over the report period
//   GET  alerts[?client=&fresh=1]
//   POST refresh                     {client}: fetch that client now
//
// Every read takes client (project id, name or domain), start, end (YYYY-MM-DD, the app's report period) and optional channel
// (google|profile|otherSearch|ai|paid|social|email|referral|direct|other|all), and answers
//   { ok, client, connected, range, timeZone, approx, leadEvents, leadSource, ...payload }
// A client with no GA4 answers { ok: true, client, connected: false } and nothing else: absent, not empty.
//
// Numbers are the shared ones (src/lib/ga4/numbers.ts): visits = GA4 sessions, stayed = engaged / visits, lead rate = leads / visits.
// Leads are COMPUTED on read from the client's chosen lead events (src/lib/ga4/leads.ts); cities use GA4's key events (lead events are
// not stored by city).
// ---------------------------------------------------------------------------

import { toDay, fromDay } from "./gscStore.mjs";
import { dayInZone } from "./ga4Ingest.mjs";
import { readJsonBody } from "./v1Api.mjs";
import { createGa4Alerts } from "./ga4Alerts.mjs";
import { createGa4ApiScreens } from "./ga4ApiScreens.mjs";
import { createGa4ApiChannels } from "./ga4ApiChannels.mjs";
import { withRates, changeRatio } from "../src/lib/ga4/numbers.ts";
import { leadEventsOf, isLeadCandidate } from "../src/lib/ga4/leads.ts";
import { CHANNELS, CHANNEL_LABELS } from "../src/lib/ga4/channels.ts";
import { projectDomain, normalizeDomain } from "../src/lib/projectDomain.ts";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => ISO.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
/** How long the vault's project list is reused: a lead-event or property change written to the vault shows within this. */
const PROJECTS_TTL_MS = 1_500;
const CHANNEL_SET = new Set([...CHANNELS, "all"]);

/**
 * @param {{
 *   store: import("./ga4Store.mjs").Ga4Store | null,
 *   read?: (fn: string, ...args: any[]) => Promise<any>,
 *   ingest?: ReturnType<typeof import("./ga4Ingest.mjs").createGa4Ingest> | null,
 *   google?: ReturnType<typeof import("./ga4Google.mjs").createGa4Google> | null,
 *   googleStatus?: () => { connected: boolean, needsReconnect?: boolean, analytics: { granted: boolean }, scopes?: string[], reason?: string | null },
 *   readProjects: () => Promise<object[]>,
 *   unavailableReason?: string,
 *   sendJson: (res: any, code: number, obj: any) => void,
 *   now?: () => number,
 *   writer?: any, reader?: any, backupDir?: string,
 *   profileWebsite?: (project: object) => string | null | Promise<string | null>,
 * }} deps
 */
export function createGa4Api({ store, read = null, ingest = null, google = null, googleStatus = () => ({ connected: false, analytics: { granted: false } }), readProjects, unavailableReason = "the Analytics store is starting", sendJson, now = Date.now, writer = null, reader = null, profileWebsite = null }) {
  const rd = read ?? (store ? async (fn, ...a) => store[fn](...a) : null);
  const alerts = store ? createGa4Alerts({ read: rd, listClients: async () => (await connected()).map((p) => ({ client: p.id, name: p.name, propertyId: p.ga4.propertyId, project: p })), analyticsGranted: () => !!googleStatus().analytics?.granted, now }) : null;

  // --- projects (the vault, read by the server: Analytics must sync with no browser tab open) ---------------------------------
  let cache = { at: 0, rows: [] };
  async function projects() {
    if (now() - cache.at < PROJECTS_TTL_MS) return cache.rows;
    const rows = ((await readProjects()) ?? []).filter((p) => p && !p.trashedAt && !p.deletedAt);
    cache = { at: now(), rows };
    return rows;
  }
  const connected = async () => (await projects()).filter((p) => p.ga4?.propertyId);
  async function resolveProject(needle) {
    const all = await projects();
    const n = String(needle ?? "").trim();
    if (!n) throw bad(400, "client-required", "Say which client: client=<project id, name or domain>.");
    const lower = n.toLowerCase();
    const p =
      all.find((x) => x.id === n) ||
      all.find((x) => String(x.name ?? "").toLowerCase() === lower) ||
      all.find((x) => projectDomain(x) && projectDomain(x) === normalizeDomain(n)) ||
      all.find((x) => String(x.name ?? "").toLowerCase().includes(lower));
    if (!p) throw bad(404, "no-such-client", `No client matches "${n}".`);
    return p;
  }

  // --- the range and the envelope every read answers with --------------------------------------------------------------------
  function parseRange(url, cov, info) {
    const q = (k) => url.searchParams.get(k);
    const tz = info?.timeZone || "America/Los_Angeles";
    const yesterday = fromDay(dayInZone(tz, now()) - 1);
    const end = q("end") || cov.lastDay || yesterday;
    const start = q("start") || fromDay(toDay(end) - 27);
    if (!isDate(start) || !isDate(end)) throw bad(400, "bad-dates", "start and end are YYYY-MM-DD.");
    if (start > end) throw bad(400, "bad-dates", "start is after end.");
    if (toDay(end) - toDay(start) > 3700) throw bad(400, "range-too-long", "That range is more than ten years.");
    return { start, end };
  }
  const channelParam = (url) => {
    const c = url.searchParams.get("channel") || "all";
    if (!CHANNEL_SET.has(c)) throw bad(400, "bad-channel", `channel is one of ${[...CHANNEL_SET].join(", ")}.`);
    return c === "all" ? undefined : c;
  };
  const num = (url, k, d, max) => Math.max(0, Math.min(max, Number(url.searchParams.get(k)) || d));

  /** The envelope: range (with when Analytics starts/ends inside it), time zone, approximate days, and the lead events in force. */
  async function context(url) {
    const project = await resolveProject(url.searchParams.get("client"));
    if (!project.ga4?.propertyId) return { project, connected: false };
    const [cov, info] = await Promise.all([rd("coverage", project.id), rd("info", project.id)]);
    const { start, end } = parseRange(url, cov, info);
    const leadEvents = leadEventsOf(project, info?.keyEvents ?? []);
    const approx = await rd("approx", project.id, start, end);
    return {
      project,
      connected: true,
      cov,
      info,
      start,
      end,
      leadEvents,
      envelope: {
        ok: true,
        client: project.id,
        connected: true,
        range: {
          start,
          end,
          storedFrom: cov.firstDay,
          storedThrough: cov.lastDay,
          // Analytics starts after the period starts (or stops before it ends): say so, never show a fake zero.
          startsLater: cov.firstDay && cov.firstDay > start ? cov.firstDay : null,
          endsEarlier: cov.lastDay && cov.lastDay < end ? cov.lastDay : null,
        },
        timeZone: info?.timeZone ?? null,
        approx,
        leadEvents,
        leadSource: Array.isArray(project.ga4.leadEvents) ? "owner" : "key-events",
      },
    };
  }
  const notConnected = (project) => ({ ok: true, client: project.id, connected: false });

  const rowOf = (r) => withRates({ sessions: r.sessions, engaged: r.engaged, engSeconds: r.engSeconds, keyEvents: r.keyEvents, leads: r.leads ?? 0 });
  const shareOf = (rows) => {
    const total = rows.reduce((t, r) => t + r.sessions, 0);
    return rows.map((r) => ({ ...r, share: total ? r.sessions / total : 0 }));
  };

  /** The period of equal length right before [start, end]. */
  const previousOf = (start, end) => {
    const days = toDay(end) - toDay(start) + 1;
    return { start: fromDay(toDay(start) - days), end: fromDay(toDay(start) - 1) };
  };

  // --- property matching for Imports ----------------------------------------------------------------------------------------
  let propsCache = { at: 0, value: null };
  async function googleProperties({ fresh = false } = {}) {
    if (!fresh && propsCache.value && now() - propsCache.at < 10 * 60_000) return propsCache.value;
    const list = await google.accountSummaries();
    const out = [];
    for (const p of list) {
      let streams = [];
      try {
        streams = await google.dataStreams(p.propertyId);
      } catch {
        /* a property whose streams cannot be read is still listed, just not matched by domain */
      }
      out.push({ ...p, hosts: [...new Set(streams.map((s) => s.host).filter(Boolean))], streams });
    }
    propsCache = { at: now(), value: out };
    return out;
  }

  /** Everything a connect needs to show before it changes anything (and to check again before it does). */
  async function connectPreview(project, propertyId) {
    const g = googleStatus();
    const base = { client: project.id, clientName: project.name, domain: projectDomain(project) ?? null, current: project.ga4 ?? null };
    const problem = (code, message) => ({ ok: false, ...base, property: { propertyId }, problem: { code, message } });
    if (!g.connected) return problem("google-not-connected", g.needsReconnect ? "Google needs reconnecting in Imports." : "Google is not connected. Connect Google in Imports first.");
    if (!g.analytics?.granted) return problem("analytics-not-granted", "Analytics permission not granted: press Reconnect Google in Imports and leave Analytics ticked.");
    if (!google) return problem("unavailable", unavailableReason);
    const id = String(propertyId ?? "").replace(/^properties\//, "").trim();
    if (!/^\d{3,}$/.test(id)) return problem("bad-property", `"${propertyId}" is not a property number (digits only).`);
    let visible;
    try {
      visible = await googleProperties();
    } catch (e) {
      return problem(e.code ?? "failed", e.message);
    }
    const hit = visible.find((p) => p.propertyId === id);
    if (!hit) return problem("not-visible", "The connected Google login can't see that property. Ask for Viewer access to it on the client's Google Analytics, then try again.");
    const taken = (await connected()).find((p) => p.ga4.propertyId === id && p.id !== project.id);
    if (taken) return problem("in-use", `${taken.name} already uses that property.`);
    let prop;
    let keyEvents = [];
    try {
      prop = await google.property(id);
      keyEvents = (await google.keyEvents(id)).map((k) => k.eventName);
    } catch (e) {
      return problem(e.code ?? "failed", e.message);
    }
    const domain = projectDomain(project);
    const hostsMatch = !!domain && hit.hosts.some((h) => h === domain);
    const known = store ? await rd("info", project.id) : null;
    if (known?.propertyId && known.propertyId !== id) {
      return problem("property-changed", `This client's stored Analytics history is from property ${known.propertyId}. A different property would mix two histories, so it is refused: the owner decides what happens to the stored history.`);
    }
    const createdMs = prop.createdAt ? Date.parse(`${prop.createdAt}T00:00:00Z`) : null;
    return {
      ok: true,
      ...base,
      property: { propertyId: id, name: prop.name, timeZone: prop.timeZone, currency: prop.currency, createdAt: prop.createdAt },
      hosts: hit.hosts,
      hostsMatchDomain: hostsMatch,
      keyEvents,
      leadDefault: keyEvents,
      willFetch: createdMs ? `All of its history since ${prop.createdAt} (about ${Math.max(1, Math.round((now() - createdMs) / 86_400_000))} days), newest first, then daily.` : "All of its history, newest first, then daily.",
      warnings: [
        ...(hostsMatch ? [] : [`The property's website (${hit.hosts.join(", ") || "none listed"}) is not ${domain ?? "this client's domain"}. Check it is the right property.`]),
        ...(keyEvents.length ? [] : ["The property has no key events set, so there will be visits but no leads until calls, forms and bookings are marked as key events in Google Analytics."]),
      ],
    };
  }

  // --- the handler ---------------------------------------------------------------------------------------------------------
  const ctx = {
    get store() {
      return store;
    },
    read: (...a) => rd(...a),
    ingest,
    google,
    googleStatus,
    projects,
    connectedProjects: connected,
    resolveProject,
    context,
    notConnected,
    previousOf,
    rowOf,
    channelParam,
    sendJson,
    readJsonBody,
    now,
    /** The client's own Business Profile website link (from the newest stored profile snapshot), or null: for the "profile link tagged" check. */
    profileWebsite: async (project) => (profileWebsite ? profileWebsite(project) : null),
  };
  const screens = createGa4ApiScreens(ctx);
  const channelsApi = createGa4ApiChannels(ctx);

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/ga4/")) return false;
    if (!store || !rd) return sendJson(res, 503, { ok: false, code: "ga4-store-unavailable", message: unavailableReason }), true;
    const route = p.slice("/api/ga4/".length).replace(/\/+$/, "");
    try {
      // ---- GET status
      if (route === "status" && req.method === "GET") {
        const g = googleStatus();
        const all = await projects();
        const one = url.searchParams.get("client") ? [await resolveProject(url.searchParams.get("client"))] : all;
        const clients = [];
        for (const pr of one) {
          const domain = projectDomain(pr) ?? null;
          const row = { client: pr.id, name: pr.name, domain, ga4: pr.ga4 ?? null, connected: !!pr.ga4?.propertyId };
          if (row.connected) {
            const [cov, info] = await Promise.all([rd("coverage", pr.id), rd("info", pr.id)]);
            const yesterday = dayInZone(info?.timeZone || "America/Los_Angeles", now()) - 1;
            const from = info?.createdDay ?? cov.fetchedFrom;
            Object.assign(row, {
              tracked: !!info?.tracked,
              timeZone: info?.timeZone ?? null,
              hosts: info?.hosts ?? pr.ga4.hosts ?? [],
              keyEvents: info?.keyEvents ?? [],
              leadEvents: leadEventsOf(pr, info?.keyEvents ?? []),
              leadSource: Array.isArray(pr.ga4.leadEvents) ? "owner" : "key-events",
              stored: { firstDay: cov.firstDay, lastDay: cov.lastDay, fetchedFrom: cov.fetchedFrom, fetchedThrough: cov.fetchedThrough, daysFetched: cov.daysFetched, daysWithData: cov.daysWithData, finalThrough: cov.finalThrough, daysFlagged: cov.daysFlagged },
              daysMissing: from ? Math.max(0, yesterday - toDay(from) + 1 - cov.daysFetched) : null,
              lastPass: cov.lastPass,
              quota: cov.quota,
              syncing: !!ingest?.status().clients?.[pr.id]?.running,
            });
          }
          clients.push(row);
        }
        return sendJson(res, 200, {
          ok: true,
          available: true,
          sizeBytes: store.sizeBytes(),
          google: g,
          ingest: ingest?.status() ?? null,
          reader: reader?.status?.() ?? null,
          writer: writer?.status?.() ?? null,
          clients,
        }), true;
      }

      // ---- GET properties
      if (route === "properties" && req.method === "GET") {
        const g = googleStatus();
        if (!g.connected || !g.analytics?.granted) return sendJson(res, 200, { ok: true, google: g, properties: [], problem: !g.connected ? "Google is not connected." : "Analytics permission not granted: Reconnect Google." }), true;
        const list = await googleProperties({ fresh: url.searchParams.get("fresh") === "1" });
        const all = await projects();
        const used = new Map(all.filter((x) => x.ga4?.propertyId).map((x) => [x.ga4.propertyId, x]));
        const properties = list.map((pr) => {
          const match = all.find((x) => projectDomain(x) && pr.hosts.includes(projectDomain(x)));
          const user = used.get(pr.propertyId);
          return { propertyId: pr.propertyId, name: pr.name, account: pr.account, accountName: pr.accountName, hosts: pr.hosts, matchedClient: match ? { client: match.id, name: match.name } : null, matchedBy: match ? "domain" : null, usedBy: user ? { client: user.id, name: user.name } : null };
        });
        return sendJson(res, 200, { ok: true, google: g, properties }), true;
      }

      // ---- GET connect (preview) / POST connect
      if (route === "connect" && req.method === "GET") {
        const project = await resolveProject(url.searchParams.get("client"));
        const pre = await connectPreview(project, url.searchParams.get("property"));
        return sendJson(res, 200, { ...pre, changed: false, note: "Nothing was changed." }), true;
      }
      if (route === "connect" && req.method === "POST") {
        const body = await readJsonBody(req);
        const project = await resolveProject(body.client);
        if (body.confirm !== true) throw bad(400, "confirm-required", "Connecting changes the client. Send confirm: true only after the owner said yes to this client and this property.");
        const pre = await connectPreview(project, body.property);
        if (!pre.ok) return sendJson(res, 409, pre), true;
        const hosts = Array.isArray(body.hosts) && body.hosts.length ? body.hosts.map((h) => normalizeDomain(h)).filter(Boolean) : pre.hosts;
        const ga4 = {
          propertyId: pre.property.propertyId,
          name: pre.property.name,
          timeZone: pre.property.timeZone,
          currency: pre.property.currency,
          hosts,
          leadEvents: null,
          connectedAt: now(),
          connectedBy: body.by === "claude-after-yes" ? "claude-after-yes" : "operator",
        };
        return sendJson(res, 200, { ok: true, connected: true, client: project.id, ga4, preview: pre, note: "Checked. Write this `ga4` object into the client's project: the server syncs it in the background within two minutes (all its history first, then daily)." }), true;
      }

      // ---- GET key-events
      if (route === "key-events" && req.method === "GET") {
        const project = await resolveProject(url.searchParams.get("client"));
        if (!project.ga4?.propertyId) return sendJson(res, 200, notConnected(project)), true;
        const info = await rd("info", project.id);
        let propertyKeyEvents = (info?.keyEvents ?? []).map((e) => ({ eventName: e, custom: null }));
        let live = false;
        try {
          if (google && googleStatus().analytics?.granted) {
            propertyKeyEvents = (await google.keyEvents(project.ga4.propertyId)).map((k) => ({ eventName: k.eventName, custom: k.custom }));
            live = true;
          }
        } catch {
          /* the stored list stands */
        }
        const keySet = new Set(propertyKeyEvents.map((k) => k.eventName));
        const seen = await rd("eventNames", project.id, 90);
        const candidates = seen.map((e) => ({ event: e.event, count: e.count, isKeyEvent: keySet.has(e.event), looksLikeLead: e.candidate }));
        const resolved = leadEventsOf(project, [...keySet]);
        return sendJson(res, 200, { ok: true, client: project.id, connected: true, live, propertyKeyEvents, candidates, leadEvents: Array.isArray(project.ga4.leadEvents) ? project.ga4.leadEvents : null, resolved, from: Array.isArray(project.ga4.leadEvents) ? "owner" : "key-events", days: 90 }), true;
      }

      // ---- POST lead-events (the effect; the caller writes the project)
      if (route === "lead-events" && req.method === "POST") {
        const body = await readJsonBody(req);
        const project = await resolveProject(body.client);
        if (!project.ga4?.propertyId) throw bad(409, "not-connected", `${project.name} is not connected to Google Analytics.`);
        const want = body.leadEvents;
        if (want !== null && !(Array.isArray(want) && want.every((e) => typeof e === "string" && e.trim() && e.length <= 100) && want.length <= 60)) throw bad(400, "bad-lead-events", "leadEvents is a list of GA4 event names, or null for the property's key events.");
        const info = await rd("info", project.id);
        const cov = await rd("coverage", project.id);
        const next = want === null ? null : [...new Set(want.map((e) => e.trim()))];
        const before = leadEventsOf(project, info?.keyEvents ?? []);
        const after = leadEventsOf({ ga4: { leadEvents: next } }, info?.keyEvents ?? []);
        let effect = null;
        if (cov.lastDay) {
          const end = cov.lastDay;
          const start = fromDay(toDay(end) - 89);
          const [b, a] = await Promise.all([rd("summary", project.id, start, end, { leadEvents: before }), rd("summary", project.id, start, end, { leadEvents: after })]);
          effect = { range: { start, end }, leadsBefore: b.leads, leadsAfter: a.leads, visits: a.sessions };
        }
        // Event names the store has never kept (not key events, not lead-like): they would count zero until stored.
        const keptNames = new Set((await rd("eventNames", project.id, 400)).map((e) => e.event));
        const keySet = new Set(info?.keyEvents ?? []);
        const notStored = after.filter((e) => !keptNames.has(e) && !keySet.has(e) && !isLeadCandidate(e));
        return sendJson(res, 200, { ok: true, client: project.id, leadEvents: next, resolved: after, changed: JSON.stringify(before) !== JSON.stringify(after), effect, warnings: notStored.length ? [`${notStored.join(", ")} ${notStored.length === 1 ? "is" : "are"} not a key event or a call/form/booking name, so ${notStored.length === 1 ? "it was" : "they were"} never stored and will count 0. Mark ${notStored.length === 1 ? "it" : "them"} as key events in Google Analytics first.`] : [], note: "Nothing was saved here. Write `leadEvents` into the client's project; every past number then follows it." }), true;
      }

      // ---- POST refresh
      if (route === "refresh" && req.method === "POST") {
        const body = await readJsonBody(req);
        const project = await resolveProject(body.client);
        if (!project.ga4?.propertyId) throw bad(409, "not-connected", `${project.name} is not connected to Google Analytics.`);
        if (!ingest) throw bad(503, "ga4-ingest-off", "The Analytics fetcher is switched off on this server (RANKLENS_GA4_INGEST=0).");
        void ingest.refresh(project.id);
        alerts?.invalidate();
        return sendJson(res, 200, { ok: true, started: true, client: project.id }), true;
      }

      // ---- GET alerts
      if (route === "alerts" && req.method === "GET") {
        const r = await alerts.all({ fresh: url.searchParams.get("fresh") === "1" });
        const one = url.searchParams.get("client") ? await resolveProject(url.searchParams.get("client")) : null;
        return sendJson(res, 200, { ok: true, at: new Date(r.at).toISOString(), alerts: one ? r.alerts.filter((a) => a.client === one.id) : r.alerts }), true;
      }

      // ---- GET fleet
      if (route === "fleet" && req.method === "GET") {
        const list = await connected();
        const end = url.searchParams.get("end");
        const start = url.searchParams.get("start");
        if ((start && !isDate(start)) || (end && !isDate(end))) throw bad(400, "bad-dates", "start and end are YYYY-MM-DD.");
        const compare = url.searchParams.get("compare") === "1";
        const channel = channelParam(url);
        const rows = [];
        for (const pr of list) {
          const [cov, info] = await Promise.all([rd("coverage", pr.id), rd("info", pr.id)]);
          const e = end || cov.lastDay;
          if (!e) {
            rows.push({ client: pr.id, name: pr.name, propertyId: pr.ga4.propertyId, stored: null, totals: null });
            continue;
          }
          const s = start || fromDay(toDay(e) - 27);
          const leadEvents = leadEventsOf(pr, info?.keyEvents ?? []);
          const totals = await rd("summary", pr.id, s, e, { leadEvents, channel });
          const row = { client: pr.id, name: pr.name, propertyId: pr.ga4.propertyId, timeZone: info?.timeZone ?? null, range: { start: s, end: e, startsLater: cov.firstDay && cov.firstDay > s ? cov.firstDay : null }, stored: { firstDay: cov.firstDay, lastDay: cov.lastDay }, leadEvents, totals: rowOf(totals), lastPassOk: cov.lastPass?.ok ?? null };
          if (compare) {
            const prev = previousOf(s, e);
            const pt = await rd("summary", pr.id, prev.start, prev.end, { leadEvents, channel });
            row.previous = { range: prev, totals: rowOf(pt), startsLater: cov.firstDay && cov.firstDay > prev.start ? cov.firstDay : null };
            row.change = { sessions: changeRatio(pt.sessions, totals.sessions), leads: changeRatio(pt.leads, totals.leads) };
          }
          rows.push(row);
        }
        return sendJson(res, 200, { ok: true, rows }), true;
      }

      // ---- the per-client reads
      if (["summary", "pages", "channels", "events", "cities", "series"].includes(route) && req.method === "GET") {
        const c = await context(url);
        if (!c.connected) return sendJson(res, 200, notConnected(c.project)), true;
        const { envelope, project, start, end, leadEvents } = c;
        const channel = channelParam(url);
        const compare = url.searchParams.get("compare") === "1";

        if (route === "summary") {
          const totals = await rd("summary", project.id, start, end, { leadEvents, channel });
          const out = { ...envelope, channel: channel ?? "all", totals: { ...rowOf(totals), days: totals.days } };
          if (compare) {
            const prev = previousOf(start, end);
            const pt = await rd("summary", project.id, prev.start, prev.end, { leadEvents, channel });
            out.previous = { range: prev, startsLater: c.cov.firstDay && c.cov.firstDay > prev.start ? c.cov.firstDay : null, totals: { ...rowOf(pt), days: pt.days } };
            out.change = { sessions: changeRatio(pt.sessions, totals.sessions), leads: changeRatio(pt.leads, totals.leads) };
          }
          return sendJson(res, 200, out), true;
        }
        if (route === "pages") {
          const order = url.searchParams.get("order") === "leads" ? "leads" : "sessions";
          const key = url.searchParams.get("page");
          if (key) {
            const one = await rd("page", project.id, start, end, key, { leadEvents, channel });
            const evs = await rd("pageEvents", project.id, start, end, key, { channel });
            return sendJson(res, 200, { ...envelope, channel: channel ?? "all", total: 1, rows: [{ ...one, ...rowOf(one) }], events: evs }), true;
          }
          const r = await rd("pages", project.id, start, end, { leadEvents, channel, order, limit: num(url, "limit", 500, 5000), offset: num(url, "offset", 0, 1e7), search: url.searchParams.get("search") || undefined });
          return sendJson(res, 200, { ...envelope, channel: channel ?? "all", total: r.total, rows: r.rows.map((x) => ({ ...x, ...rowOf(x) })) }), true;
        }
        if (route === "channels") {
          const rows = shareOf((await rd("channels", project.id, start, end, { leadEvents })).map((x) => ({ ...x, ...rowOf(x) })));
          const out = { ...envelope, rows };
          if (url.searchParams.get("detail") === "1") out.sources = (await rd("sources", project.id, start, end, { leadEvents, channel, limit: num(url, "limit", 200, 2000) })).map((x) => ({ ...x, ...rowOf(x) }));
          if (compare) {
            const prev = previousOf(start, end);
            out.previous = { range: prev, rows: shareOf((await rd("channels", project.id, prev.start, prev.end, { leadEvents })).map((x) => ({ ...x, ...rowOf(x) }))) };
          }
          out.labels = CHANNEL_LABELS;
          return sendJson(res, 200, out), true;
        }
        if (route === "events") {
          const key = url.searchParams.get("page");
          const list = key ? await rd("pageEvents", project.id, start, end, key, { channel }) : await rd("events", project.id, start, end, { channel });
          const lead = new Set(leadEvents);
          const keySet = new Set(c.info?.keyEvents ?? []);
          return sendJson(res, 200, { ...envelope, channel: channel ?? "all", rows: list.map((e) => ({ ...e, isLead: lead.has(e.event), isKeyEvent: keySet.has(e.event) })) }), true;
        }
        if (route === "cities") {
          const r = await rd("cities", project.id, start, end, { channel, limit: num(url, "limit", 200, 2000), offset: num(url, "offset", 0, 1e7) });
          return sendJson(res, 200, { ...envelope, channel: channel ?? "all", leadsMeans: "keyEvents", total: r.total, rows: r.rows.map((x) => ({ ...x, ...withRates({ sessions: x.sessions, engaged: x.engaged, engSeconds: 0, keyEvents: x.keyEvents, leads: x.keyEvents }) })) }), true;
        }
        if (route === "series") {
          const by = url.searchParams.get("by") === "week" ? "week" : url.searchParams.get("by") === "month" ? "month" : "day";
          const rows = await rd("series", project.id, start, end, { by, leadEvents, channel, page: url.searchParams.get("page") || undefined });
          return sendJson(res, 200, { ...envelope, channel: channel ?? "all", by, rows: rows.map((x) => ({ ...x, ...rowOf(x) })) }), true;
        }
      }

      // GA-2's and GA-3's routes
      if (await screens.handle(req, res, url)) return true;
      if (await channelsApi.handle(req, res, url)) return true;
    } catch (e) {
      const status = Number(e?.status) || (e?.code === "ga4-busy" ? 503 : 500);
      return sendJson(res, status, { ok: false, code: e?.code ?? "error", message: String(e?.message || e) }), true;
    }
    return sendJson(res, 404, { ok: false, code: "not-found", message: `No Analytics route ${route}.` }), true;
  }

  return { handle, alerts, ctx };
}
