// ---------------------------------------------------------------------------
// Keeps the lifetime GA4 store current, from the server, with no browser open (the pattern of gscIngest.mjs).
//
// A pass walks every client whose project carries `ga4.propertyId` (the owner connected it: Imports, or Claude after their yes), one at a
// time, and fetches only the days that need it:
//   - days never fetched: on the first pass, ALL the history the property has (from its creation day), newest first in 30-day chunks so
//     the screens fill fast;
//   - the last three days, which GA4 keeps revising: re-fetched every pass and REPLACED in place;
// a day older than that is marked final (after 4 days) and is never fetched again.
// A day is the PROPERTY's day (its time zone), not Pacific and not UTC.
//
// Four requests per chunk (plan §5.3): traffic by page/source/device, the key events and lead candidates by page/source, cities, and the
// hosts Google saw. Response flags (other-row, sampled, thresholded) are stored on every day of the chunk. After each chunk the property's
// quota is recorded; under 10% left stops that property's pass until the next one.
//
// HARD RULE: nothing is fetched until Google is connected with the Analytics permission. `canSync` says whether it is; a pass that finds it
// is not does nothing at all (no request to Google, no write) and says why in status().
//
// Resumable by construction: progress is the `fetched` table, so a restart mid-backfill picks up at the first day not stored.
// ---------------------------------------------------------------------------

import { toDay, fromDay } from "./gscStore.mjs";
import { chunkDays } from "./gscIngest.mjs";
import { pageJoinKey } from "../src/lib/ga4/pageKey.ts";
import { isLeadCandidate } from "../src/lib/ga4/leads.ts";

/** A day is final once it is this many days old (GA4 revises a day for up to 72 hours). */
export const FINAL_AFTER_DAYS = 4;
/** The oldest a property's data can be: GA4 properties began in October 2020. */
const FLOOR_ISO = "2020-10-01";
/** Stop a property's pass when less than this share of its daily quota is left. */
export const QUOTA_FLOOR = 0.1;

/** The calendar day (days since epoch) it is right now in `timeZone`. */
export function dayInZone(timeZone, now = Date.now()) {
  let tz = timeZone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now));
  const part = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return toDay(`${part("year")}-${part("month")}-${part("day")}`);
}

/**
 * The stored page key of a visit's LANDING page. A visit whose landing page Google Analytics does not know ("(not set)" or empty) is kept apart as
 * "host/(not set)": it is never filed under the home page, so a lead with no known landing page can be shown as "Form sent" instead of crediting the home page
 * (Fix 14 item 8, src/lib/report/leadPages.ts). Everything else is the shared join key (src/lib/ga4/pageKey.ts).
 */
const landingKey = (host, landing) => {
  const l = String(landing ?? "").trim();
  const h = pageJoinKey(host, "/").replace(/\/$/, "");
  return h && (l === "" || l === "(not set)") ? `${h}/(not set)` : pageJoinKey(host, landing);
};
const TRAFFIC_DIMS = ["date", "hostName", "landingPage", "sessionSource", "sessionMedium", "deviceCategory"];
const TRAFFIC_METRICS = ["sessions", "engagedSessions", "userEngagementDuration", "keyEvents"];
const EVENT_DIMS = ["date", "hostName", "landingPage", "sessionSource", "sessionMedium", "eventName"];
const CITY_DIMS = ["date", "hostName", "city", "region", "country", "sessionSource", "sessionMedium"];
const CITY_METRICS = ["sessions", "engagedSessions", "keyEvents"];

const inList = (fieldName, values) => ({ filter: { fieldName, inListFilter: { values } } });
const both = (a, b) => (a && b ? { andGroup: { expressions: [a, b] } } : a || b);

/**
 * @param {{
 *   store: import("./ga4Store.mjs").Ga4Store,
 *   google: ReturnType<typeof import("./ga4Google.mjs").createGa4Google>,
 *   listClients: () => Promise<Array<{ client: string, propertyId: string, name?: string, hosts?: string[], leadEvents?: string[] | null }>>,
 *   write?: (fn: string, ...args: any[]) => Promise<any>,
 *   canSync?: () => Promise<{ ok: boolean, reason?: string }>,
 *   stillWanted?: (client: string) => boolean,
 *   log?: Pick<Console, "log"|"warn">,
 *   chunk?: number, pauseMs?: number, now?: () => number,
 * }} o
 */
export function createGa4Ingest({ store, google, listClients, write = null, canSync = async () => ({ ok: true }), stillWanted = () => true, log = console, chunk = 30, pauseMs = 150, now = Date.now }) {
  const put = write ?? (async (fn, ...args) => store[fn](...args));
  const perClient = new Map();
  const locks = new Map(); // client -> Promise while a pass for it is in flight (the per-client lock)
  let blocked = null;
  let running = null;
  let sweeping = false;
  let sweepWanted = false;
  const priority = [];
  const pause = () => new Promise((r) => setTimeout(r, pauseMs));

  async function allowed() {
    let r;
    try {
      r = await canSync();
    } catch (e) {
      r = { ok: false, reason: String(e?.message || e) };
    }
    if (r.ok) {
      blocked = null;
      return true;
    }
    if (blocked !== r.reason) log.warn(`[ga4] not syncing: ${r.reason}`);
    blocked = r.reason ?? "not allowed";
    return false;
  }

  /** Fetch days [from, to] for one client (all four requests), then write them in one transaction. Returns { days, quotaStop }. */
  async function fetchChunk(entry, ctx, from, to) {
    const { propertyId, client } = entry;
    const start = fromDay(from);
    const end = fromDay(to);
    const hostFilter = ctx.hostValues.length ? inList("hostName", ctx.hostValues) : null;
    const flags = { otherRow: false, sampled: false, thresholded: false };
    let quota = null;
    const run = async (spec) => {
      const r = await google.report(propertyId, { start, end, ...spec });
      flags.otherRow ||= r.flags.otherRow;
      flags.sampled ||= r.flags.sampled;
      flags.thresholded ||= r.flags.thresholded;
      quota = r.quota ?? quota;
      await pause();
      return r.rows;
    };
    const tz = (r) => ({ day: toDay(r.dims.date) });

    const trafficRows = await run({ dimensions: TRAFFIC_DIMS, metrics: TRAFFIC_METRICS, dimensionFilter: hostFilter ?? undefined });
    const traffic = trafficRows.map((r) => ({
      ...tz(r),
      page: landingKey(r.dims.hostName, r.dims.landingPage),
      source: r.dims.sessionSource || "(not set)",
      medium: r.dims.sessionMedium || "(not set)",
      device: r.dims.deviceCategory || "",
      sessions: r.metrics.sessions,
      engaged: r.metrics.engagedSessions,
      engSec: r.metrics.userEngagementDuration,
      keyEvents: r.metrics.keyEvents,
    }));

    // Which events to keep: the property's key events, the owner's chosen lead events and anything that looks like a lead (calls, forms,
    // quotes, bookings), found by listing the event names of this chunk first. Everything else (page_view, scroll, ...) is not stored.
    const seen = await run({ dimensions: ["eventName"], metrics: ["eventCount"], dimensionFilter: hostFilter ?? undefined });
    const wanted = new Set([...ctx.keyEvents, ...(entry.leadEvents ?? [])]);
    for (const r of seen) if (isLeadCandidate(r.dims.eventName)) wanted.add(r.dims.eventName);
    let events = [];
    if (wanted.size) {
      const evRows = await run({ dimensions: EVENT_DIMS, metrics: ["eventCount"], dimensionFilter: both(hostFilter, inList("eventName", [...wanted])) });
      events = evRows.map((r) => ({
        ...tz(r),
        page: landingKey(r.dims.hostName, r.dims.landingPage),
        source: r.dims.sessionSource || "(not set)",
        medium: r.dims.sessionMedium || "(not set)",
        event: r.dims.eventName,
        count: r.metrics.eventCount,
      }));
    }

    const cityRows = await run({ dimensions: CITY_DIMS, metrics: CITY_METRICS, dimensionFilter: hostFilter ?? undefined });
    const cities = cityRows.map((r) => ({
      ...tz(r),
      city: r.dims.city || "(not set)",
      region: r.dims.region || "(not set)",
      country: r.dims.country || "",
      source: r.dims.sessionSource || "(not set)",
      medium: r.dims.sessionMedium || "(not set)",
      sessions: r.metrics.sessions,
      engaged: r.metrics.engagedSessions,
      keyEvents: r.metrics.keyEvents,
    }));

    const hostRows = await run({ dimensions: ["date", "hostName"], metrics: ["sessions"] });
    const hosts = hostRows.map((r) => ({ ...tz(r), host: r.dims.hostName || "(not set)", sessions: r.metrics.sessions }));

    if (!stillWanted(client)) return { days: 0, quotaStop: false };
    await put("replaceDays", client, from, to, { traffic, events, cities, hosts }, flags, ctx.finalUpTo);
    let quotaStop = false;
    if (quota) {
      await put("recordQuota", client, ctx.today, quota.tokensUsed, quota.tokensLeft);
      quotaStop = quota.tokensLeft < (quota.tokensUsed + quota.tokensLeft) * QUOTA_FLOOR;
    }
    return { days: to - from + 1, quotaStop };
  }

  async function runClient(entry) {
    const { client, propertyId } = entry;
    perClient.set(client, { ...(perClient.get(client) ?? {}), running: true, lastError: null });
    let written = 0;
    let quotaStop = false;
    try {
      const known = store.info(client);
      if (known?.propertyId && String(known.propertyId) !== String(propertyId)) {
        throw Object.assign(new Error(`This client's stored Analytics history is from property ${known.propertyId}, and it is now connected to ${propertyId}. A different property would mix two histories: ask the owner (stored history is never removed on its own).`), { code: "property-changed" });
      }
      const prop = await google.property(propertyId);
      const keyEvents = (await google.keyEvents(propertyId)).map((k) => k.eventName);
      const hosts = entry.hosts?.length ? entry.hosts : (await google.dataStreams(propertyId)).map((s) => s.host).filter(Boolean);
      const createdIso = prop.createdAt && prop.createdAt > FLOOR_ISO ? prop.createdAt : FLOOR_ISO;
      await put("upsertClient", client, { propertyId, name: prop.name, timeZone: prop.timeZone, currency: prop.currency, hosts: [...new Set(hosts)], keyEvents, createdDay: toDay(createdIso), tracked: true });
      const today = dayInZone(prop.timeZone, now());
      const finalUpTo = today - FINAL_AFTER_DAYS;
      const ctx = {
        today,
        finalUpTo,
        keyEvents,
        hostValues: [...new Set(hosts.flatMap((h) => [h, `www.${h}`]))],
      };
      const cov = store.coverage(client);
      if (cov.quota && cov.quota.day === fromDay(today) && cov.quota.tokensLeft < (cov.quota.tokensUsed + cov.quota.tokensLeft) * QUOTA_FLOOR) {
        quotaStop = true;
      } else {
        // Up to YESTERDAY: today is partial and would only show a false dip. Days not final are re-fetched (and replaced) every pass.
        const days = store.daysToFetch(client, toDay(createdIso), today - 1);
        // Days that turn final are fetched apart from the days still in progress (newest-first still).
        const runs = [...chunkDays(days.filter((d) => d > finalUpTo), chunk), ...chunkDays(days.filter((d) => d <= finalUpTo), chunk)];
        for (const run of runs) {
          if (!stillWanted(client)) break;
          const r = await fetchChunk(entry, ctx, run.from, run.to);
          written += r.days;
          if (r.quotaStop) {
            quotaStop = true;
            log.warn(`[ga4] ${client}: under ${QUOTA_FLOOR * 100}% of the property's daily quota is left; stopping its pass until the next one`);
            break;
          }
        }
      }
      await put("setPassState", client, { ok: true, daysWritten: written, quotaStop });
      perClient.set(client, { lastRunAt: now(), lastError: null, daysWritten: written, running: false, quotaStop });
    } catch (e) {
      // Stop this client for this pass and move on: a quota error or a missing Viewer on one property must not starve the others. What was
      // written before the error is kept; the next pass resumes after it.
      const msg = String(e?.message || e);
      log.warn(`[ga4] ${client}: ${msg} (after ${written} day(s) written this pass)`);
      perClient.set(client, { lastRunAt: now(), lastError: msg, daysWritten: written, running: false, quotaStop });
      try {
        await put("setPassState", client, { ok: false, error: msg, code: e?.code ?? "failed", daysWritten: written, quotaStop });
      } catch {
        /* the store itself is the problem; the in-memory state still says it */
      }
    }
    return written;
  }

  /** One client's pass, under its own lock: asked twice at once, it runs once. */
  function syncClient(entry) {
    const held = locks.get(entry.client);
    if (held) return held;
    const p = runClient(entry).finally(() => locks.delete(entry.client));
    locks.set(entry.client, p);
    return p;
  }

  async function entries() {
    const deleted = new Set(store.deletedClients?.() ?? []);
    return (await listClients()).filter((e) => e?.client && e.propertyId && !deleted.has(e.client));
  }

  async function runAll() {
    if (running) {
      if (!sweeping) sweepWanted = true;
      return running;
    }
    sweeping = true;
    running = (async () => {
      if (!(await allowed())) return;
      const started = now();
      let list;
      try {
        list = await entries();
      } catch (e) {
        log.warn(`[ga4] could not list clients: ${e?.message || e}`);
        return;
      }
      let total = 0;
      const queue = [...list];
      while (priority.length || queue.length) {
        const wantId = priority.shift();
        const e = wantId ? list.find((x) => x.client === wantId) : queue.shift();
        if (!e) continue;
        const i = queue.indexOf(e);
        if (i >= 0) queue.splice(i, 1);
        total += await syncClient(e);
      }
      log.log(`[ga4] pass finished: ${list.length} client(s), ${total} day(s) written, ${Math.round((now() - started) / 1000)}s`);
    })().finally(() => {
      running = null;
      sweeping = false;
    });
    return running;
  }

  /** Put one client at the front. Starts a pass if none is going. */
  function refresh(clientId) {
    if (!priority.includes(clientId)) priority.push(clientId);
    if (running) return running;
    running = (async () => {
      if (!(await allowed())) {
        priority.length = 0;
        return;
      }
      const list = await entries().catch(() => []);
      while (priority.length) {
        const e = list.find((x) => x.client === priority.shift());
        if (e) await syncClient(e);
      }
    })().finally(() => {
      running = null;
      if (sweepWanted) {
        sweepWanted = false;
        void runAll();
      }
    });
    return running;
  }

  /** A client the owner just connected (it has a property in the vault but nothing in the store yet) starts at once, not in six hours. */
  async function tick() {
    if (running) return { started: [] };
    if (!(await allowed())) return { started: [], blocked };
    // Never tried yet (a client whose pass failed, say for want of Viewer access, is retried by the 6-hourly pass, not every 2 minutes).
    const fresh = (await entries().catch(() => [])).filter((e) => !store.coverage(e.client).lastPass);
    for (const e of fresh) priority.push(e.client);
    if (fresh.length) void refresh(fresh[0].client);
    return { started: fresh.map((e) => e.client) };
  }

  function start({ firstAfterMs = 3 * 60_000, everyMs = 6 * 60 * 60_000, tickEveryMs = 2 * 60_000 } = {}) {
    setTimeout(() => void runAll(), firstAfterMs).unref?.();
    setInterval(() => void runAll(), everyMs).unref?.();
    setInterval(() => void tick().catch((e) => log.warn(`[ga4] connect check: ${e?.message || e}`)), tickEveryMs).unref?.();
  }

  const status = () => ({ running: !!running, blocked, clients: Object.fromEntries(perClient) });

  return { runAll, refresh, syncClient, tick, start, status };
}
