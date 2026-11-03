// ---------------------------------------------------------------------------
// Tracking health, the server's half (rules: src/lib/health/trackingHealth.ts): gathers what the stores and the two schedulers hold for a
// client, hands it to the rules and keeps the answer.
//
// NOTHING HERE SPENDS and nothing writes: it reads the vault's projects and tracked keywords, the market store's stored checks (one batch
// read per client and kind, never per keyword), the map grid's recent scans, the Business Profile and volume bookkeeping, and the two
// schedulers' status(). It never calls DataForSEO.
//
// Cached 5 minutes. A daily timer computes the whole fleet and the last answer per client is kept, so the Market page and the Portfolio
// open at once with the last result (marked `stale`) while a fresh one is worked out behind it. ~46 clients and ~2,200 tracked keywords:
// the fleet pass yields between clients so a big one never holds the server's event loop.
// ---------------------------------------------------------------------------

import { gaveUpOf } from "./gridScanner.mjs";
import { failedPasses } from "./volumes.mjs";
import { gridSchedule } from "../src/lib/grid/schedule.ts";
import { fleetCounts, trackingHealth } from "../src/lib/health/trackingHealth.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** How long an answer is served without working it out again. */
export const HEALTH_TTL_MS = 5 * MINUTE;
/** The last answer is served at once (marked stale) while a fresh one is worked out, until it is this old. */
const KEEP_LAST_MS = DAY;

/** The AI scheduler lives in index.mjs's startAi; it registers itself here so the health check can read its status (one line there). */
const aiRef = { current: null };
export const setAiScheduler = (s) => {
  aiRef.current = s ?? null;
};

const live = (p) => p && !p.trashedAt && !p.deletedAt;
const tick = () => new Promise((r) => setImmediate(r));

/**
 * @param {{
 *   store: any,
 *   readTables: (names: string[]) => Promise<Record<string, any[]>>,
 *   scheduler?: any,
 *   ai?: () => any,
 *   now?: () => number,
 *   startedAt?: number,
 *   ttlMs?: number,
 *   log?: { warn?: Function },
 * }} o
 */
export function createTrackingHealth({ store, readTables, scheduler = null, ai = () => aiRef.current, now = Date.now, startedAt = now(), ttlMs = HEALTH_TTL_MS, log = console }) {
  /** client id → { at, value }: the last answer, fresh or not. */
  const last = new Map();
  let lastFleet = null;
  const flight = new Map();
  let timer = null;

  /** Both schedulers as the rules want them. A scheduler that is not on this server is null: that is a choice, not a failure. */
  async function fleetFacts() {
    let rank = null;
    if (scheduler?.status) {
      try {
        const st = await scheduler.status();
        rank = { on: !!st.on, lastAt: st.lastRunAt ?? null, startedAt, running: !!scheduler.progress?.("")?.running, lastRun: st.lastRun ?? null };
      } catch (e) {
        log.warn?.(`[health] rank scheduler status: ${e?.message || e}`);
      }
    }
    let aiFacts = null;
    const a = ai();
    if (a?.status) {
      try {
        const st = a.status();
        aiFacts = { on: !!st.on, lastAt: st.lastTickAt ?? null, startedAt };
      } catch (e) {
        log.warn?.(`[health] AI scheduler status: ${e?.message || e}`);
      }
    }
    return { rank, ai: aiFacts };
  }

  /** What the stores hold for one client: a batch read per kind (lastChecked, failedChecks), never per keyword. */
  function clientFacts(project, trackedKeywords, fleet) {
    const id = project.id;
    const keywords = trackedKeywords.filter((k) => k.projectId === id);
    const hasActive = keywords.some((k) => k.status === "active");
    const kinds = [];
    if (project.rankSchedule && project.rankSchedule.cadence !== "off") kinds.push("organic");
    if (project.mapsSchedule?.on) kinds.push("maps");
    if (project.finderSchedule?.on) kinds.push("finder");
    const lastChecked = {};
    const failed = {};
    if (hasActive) {
      for (const kind of kinds) {
        try {
          lastChecked[kind] = store.lastChecked(id, kind);
          failed[kind] = store.failedChecks(id, kind);
        } catch (e) {
          log.warn?.(`[health] ${id} ${kind}: ${e?.message || e}`);
        }
      }
    }
    // The map grid: each scheduled keyword's newest scans, the same rule the Map grid screen uses (gaveUpOf).
    const gridKeywords = gridSchedule(project.mapGrid);
    const gridGaveUp = [];
    for (const g of gridKeywords) {
      try {
        const gu = gaveUpOf(store, id, project, g.keyword, now());
        if (gu) gridGaveUp.push({ keyword: g.keyword, error: gu.error, at: gu.at });
      } catch (e) {
        log.warn?.(`[health] ${id} grid: ${e?.message || e}`);
      }
    }
    let gbpRuns = [];
    if (project.gbpTracking?.on) {
      try {
        gbpRuns = Object.entries(store.gbpRuns(id)).map(([k, v]) => ({ cid: k.slice(0, k.lastIndexOf("|")), kind: k.slice(k.lastIndexOf("|") + 1), okAt: v.okAt, failAt: v.failAt, failReason: v.failReason }));
      } catch (e) {
        log.warn?.(`[health] ${id} gbp: ${e?.message || e}`);
      }
    }
    let volumes = { failStreak: 0 };
    if (project.keywordVolumes?.on) {
      try {
        const tasks = store.volumeTasks(id, 60);
        const { streak, lastAt } = failedPasses(tasks);
        volumes = { failStreak: streak, lastAt, error: tasks.find((t) => t.status === "failed")?.error ?? null };
      } catch (e) {
        log.warn?.(`[health] ${id} volumes: ${e?.message || e}`);
      }
    }
    let aiFailing = [];
    try {
      aiFailing = (ai()?.failing?.(id) ?? []).map((f) => ({ label: f.label, runs: f.runs, error: f.error, since: f.since }));
    } catch (e) {
      log.warn?.(`[health] ${id} ai: ${e?.message || e}`);
    }
    return { client: id, name: project.name ?? id, now: now(), project, keywords, lastChecked, failed, gridGaveUp, gridScheduled: gridKeywords.length, gbpRuns, volumes, aiFailing, fleet };
  }

  const remember = (h) => {
    last.set(h.client, { at: h.checkedAt, value: h });
    return h;
  };

  /** Work one client out now (no cache). */
  async function computeClient(id) {
    const t = await readTables(["project", "trackedKeyword"]);
    const project = (t.project || []).find((p) => p.id === id && live(p));
    if (!project) return null;
    return remember(trackingHealth(clientFacts(project, t.trackedKeyword || [], await fleetFacts())));
  }

  /** Work every client out now: one read of the vault, the schedulers once, a breath between clients. */
  async function computeFleet() {
    const t = await readTables(["project", "trackedKeyword"]);
    const fleet = await fleetFacts();
    const clients = [];
    for (const p of (t.project || []).filter(live)) {
      try {
        clients.push(remember(trackingHealth(clientFacts(p, t.trackedKeyword || [], fleet))));
      } catch (e) {
        log.warn?.(`[health] ${p.id}: ${e?.message || e}`);
      }
      await tick();
    }
    clients.sort((a, b) => a.name.localeCompare(b.name));
    lastFleet = { at: now(), clients };
    return lastFleet;
  }

  /** One flight at a time per key: two screens opening together share one computation. */
  function once(key, fn) {
    if (!flight.has(key)) flight.set(key, fn().finally(() => flight.delete(key)));
    return flight.get(key);
  }

  const fleetItemsOf = (clients) => {
    const seen = new Set();
    const out = [];
    for (const c of clients) for (const i of c.items) if (i.scope === "fleet" && !seen.has(i.summary)) (seen.add(i.summary), out.push(i));
    return out;
  };

  return {
    /**
     * One client's health: the cached answer when it is under 5 minutes old; otherwise the last answer at once (marked `stale`) while a fresh
     * one is worked out, when there is one under a day old; otherwise it is worked out now. `fresh` always works it out.
     */
    async forClient(id, { fresh = false } = {}) {
      const c = last.get(id);
      const age = c ? now() - c.at : Infinity;
      if (!fresh && age < ttlMs) return c.value;
      if (!fresh && age < KEEP_LAST_MS) {
        void once(`c:${id}`, () => computeClient(id)).catch((e) => log.warn?.(`[health] ${id}: ${e?.message || e}`));
        return { ...c.value, stale: true };
      }
      return once(`c:${id}`, () => computeClient(id));
    },
    /** Every client's health, worked out the same way. `fleetItems` are the scheduler problems, said once. */
    async fleet({ fresh = false } = {}) {
      const age = lastFleet ? now() - lastFleet.at : Infinity;
      let r = lastFleet;
      let stale = false;
      if (fresh || age >= ttlMs) {
        if (!fresh && age < KEEP_LAST_MS) {
          void once("fleet", computeFleet).catch((e) => log.warn?.(`[health] fleet: ${e?.message || e}`));
          stale = true;
        } else r = await once("fleet", computeFleet);
      }
      return { checkedAt: r.at, ...(stale ? { stale: true } : {}), counts: fleetCounts(r.clients), fleetItems: fleetItemsOf(r.clients), clients: r.clients };
    },
    /** The whole fleet once a day, and 5 minutes after start-up, so there is a last answer for every client before anyone asks. */
    startDaily({ firstAfterMs = 5 * MINUTE, everyMs = DAY } = {}) {
      const go = () => void once("fleet", computeFleet).catch((e) => log.warn?.(`[health] daily pass: ${e?.message || e}`));
      setTimeout(go, firstAfterMs).unref?.();
      timer = setInterval(go, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
