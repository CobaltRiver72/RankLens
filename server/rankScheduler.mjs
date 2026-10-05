// ---------------------------------------------------------------------------
// Scheduled Google checks of every client's tracked keywords
// (docs/COMPETITOR-PLAN.md, Phase 1; the rules are src/lib/rank/schedule.ts).
//
// Runs HERE, on the server, on a timer (the placement monitor's pattern):
//   - a client is checked only when its schedule is switched ON (rankSchedule
//     in the vault); nothing spends on its own;
//   - each keyword is due when its last good check at that location and
//     device (by hand or on schedule) is older than its cadence; a shallower
//     check does not count for a deeper schedule;
//   - every paid call goes through the companion's daily spend ceiling
//     (MAX_DATAFORSEO_USD_PER_DAY) BEFORE it is made; over the ceiling, the
//     run stops and says so, and the rest waits for the next tick;
//   - results go to the market store (server/marketStore.mjs: the history),
//     and the LATEST scheduled check per keyword + location + device is put
//     in the vault as one serpCheck row with a fixed id, so the SERP Tracker
//     shows it and the vault never grows by more than one row per keyword;
//   - checks made by hand or by Claude (serpCheck rows in the vault) are
//     copied into the market store too, so the history has everything.
//
// RANKLENS_RANK_SCHEDULER=0 (or false/off/no) turns the timer off without a
// deploy. Nothing here deletes.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { effectiveSchedule, isDue, unschedulable } from "../src/lib/rank/schedule.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { compactSerpItems, serpCheckCost } from "../src/lib/serp/depth.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { competitorsToPull, isPullDue } from "../src/lib/market/pullSchedule.ts";

/** Competitor backlink pulls one pass makes at most: a month's pulls spread over a few passes, not one burst. */
const PULLS_PER_PASS = 5;

export const SCHEDULE_ACTOR = "rank-schedule";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How often the vault's hand-made checks are copied into the store. */
const MIRROR_EVERY_MS = HOUR;
/** Keywords sent to DataForSEO in one call (its task batch). */
const BATCH = 100;
const PATCH_CHUNK_BYTES = 1024 * 1024;

/** The vault row id for a keyword's latest scheduled check: one row per keyword, location and device. */
export const scheduledRowId = (projectId, keyword, locationName, device) => `sched|${projectId}|${rosterKey(keyword)}|${String(locationName).toLowerCase()}|${device}`;

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: object[], baseMtime: number): Promise<{ ok: boolean, status: number, body: any }> },
 *   store: ReturnType<import("./marketStore.mjs").openMarketStore> extends Promise<infer R> ? any : any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   serp?: (items: object[]) => Promise<object[]>,
 *   stateFile: string,
 *   now?: () => number,
 *   log?: Console,
 *   maxPerRun?: number,
 * }} o
 */
export function createRankScheduler({ vault, store, spend, serp, pullCompetitor = null, stateFile, now = Date.now, log = console, maxPerRun = 2000 }) {
  let state = { version: 1, runs: [] };
  let loaded = false;
  let running = null;
  let timer = null;

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const s = JSON.parse(await fs.readFile(stateFile, "utf8"));
      if (s?.version === 1) state = { runs: [], ...s };
    } catch {
      /* first run */
    }
  }
  async function save() {
    await fs.mkdir(path.dirname(stateFile), { recursive: true });
    const tmp = `${stateFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state), "utf8");
    await fs.rename(tmp, stateFile);
  }

  /** Copy hand-made and Claude's checks from the vault into the store (the scheduled ones are already there). */
  async function mirror() {
    const snap = await vault.read(["serpCheck"]);
    if (!snap) return 0;
    let added = 0;
    for (const c of snap.tables.serpCheck || []) {
      if (!c?.id || String(c.id).startsWith("sched|") || c.error) continue;
      if (store.addCheck(c)) added++;
    }
    state.mirroredAt = now();
    return added;
  }

  /** Every keyword that is due, grouped by what DataForSEO is asked: location, device and depth. */
  function dueOf(tables, { projectId = null, force = false } = {}) {
    const at = now();
    const groups = new Map();
    const skipped = [];
    let due = 0;
    const projects = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && (!projectId || p.id === projectId));
    for (const p of projects) {
      if (!p.rankSchedule || p.rankSchedule.cadence === "off") continue;
      const last = store.lastChecked(p.id);
      for (const k of (tables.trackedKeyword || []).filter((x) => x.projectId === p.id && x.status === "active")) {
        const e = effectiveSchedule(p, k);
        if (!e) continue;
        const why = unschedulable(k);
        if (why) {
          skipped.push({ projectId: p.id, keyword: k.query, reason: why });
          continue;
        }
        const loc = toSerpLocation(k.location);
        const prev = last.get(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${e.device}`);
        if (!force && prev && prev.depth >= e.depth && !isDue(prev.at, e.everyDays, at)) continue;
        const key = `${loc.locationName}|${loc.locationCode ?? ""}|${e.device}|${e.depth}`;
        if (!groups.has(key)) groups.set(key, { loc, device: e.device, depth: e.depth, items: [] });
        groups.get(key).items.push({ project: p, keyword: k.query });
        due++;
      }
    }
    return { groups: [...groups.values()], skipped, due };
  }

  /** Pull the competitors whose monthly refresh is due, a few per pass, each through the spend ceiling. */
  async function duePulls(tables, projectId) {
    const out = { due: 0, done: 0, failed: 0, rows: 0 };
    const at = now();
    for (const p of (tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!projectId || x.id === projectId))) {
      const s = p.competitorPulls;
      if (!s || s.cadence !== "monthly") continue;
      for (const competitor of competitorsToPull(p.id, tables.trackedKeyword || [])) {
        if (!isPullDue(store.lastImportAt(p.id, competitor, s.source), at)) continue;
        // A pull that failed waits a day: a provider error must not re-spend every 15 minutes.
        const failedAt = state.pullFailedAt?.[`${p.id}|${competitor}|${s.source}`];
        if (failedAt && at - failedAt < 86_400_000) continue;
        out.due++;
        if (out.done + out.failed >= PULLS_PER_PASS || out.stopped) continue;
        try {
          const r = await pullCompetitor({ project: p.id, competitor, source: s.source, perDomain: !!s.perDomain, limit: s.limit });
          if (r.ok) {
            out.done++;
            out.rows += r.rows ?? 0;
          } else {
            out.stopped = r.stopped || "refused";
          }
        } catch (e) {
          out.failed++;
          out.error = `${competitor}: ${String(e?.message || e)}`;
          state.pullFailedAt = { ...(state.pullFailedAt ?? {}), [`${p.id}|${competitor}|${s.source}`]: at };
        }
      }
    }
    return out;
  }

  async function writeLatest(rows) {
    if (!rows.length) return { wrote: false };
    let snap = await vault.read(["project"]);
    if (!snap) return { wrote: false, failed: "no vault" };
    const ops = rows.map((row) => ({ op: "put", table: "serpCheck", keyPath: "id", row }));
    const pieces = [];
    let cur = [];
    let bytes = 0;
    for (const o of ops) {
      const n = JSON.stringify(o).length;
      if (cur.length && bytes + n > PATCH_CHUNK_BYTES) {
        pieces.push(cur);
        cur = [];
        bytes = 0;
      }
      cur.push(o);
      bytes += n;
    }
    if (cur.length) pieces.push(cur);
    let wrote = false;
    for (const piece of pieces) {
      let res;
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await vault.patch(piece, snap.mtimeMs);
        if (res.status !== 412) break;
        snap = (await vault.read(["project"])) ?? snap; // someone saved in between: the rows are whole, so put them again
      }
      if (!res.ok) return { wrote, failed: `HTTP ${res.status}${res.body?.code ? ` (${res.body.code})` : ""}` };
      wrote = true;
      snap = { ...snap, mtimeMs: res.body?.mtimeMs ?? snap.mtimeMs };
    }
    return { wrote };
  }

  /**
   * One pass: copy hand-made checks, then check what is due.
   * `projectId` limits it to one client; `force` checks that client's scheduled keywords now, due or not.
   */
  async function runOnce({ projectId = null, force = false } = {}) {
    await load();
    const ranAt = now();
    const run = { ranAt, due: 0, checked: 0, failed: 0, costUsd: 0, skipped: 0, ...(projectId ? { projectId } : {}), ...(force ? { force: true } : {}) };
    try {
      if (!state.mirroredAt || ranAt - state.mirroredAt >= MIRROR_EVERY_MS) run.mirrored = await mirror();
      const snap = await vault.read(["project", "trackedKeyword"]);
      if (!snap) return { ...run, note: "no vault yet" };
      // Monthly competitor backlink pulls, for clients that switched them on (lib/market/pullSchedule.ts).
      if (pullCompetitor && !force) run.pulls = await duePulls(snap.tables, projectId);
      const { groups, skipped, due } = dueOf(snap.tables, { projectId, force });
      run.due = due;
      run.skipped = skipped.length;
      state.skipped = skipped.slice(0, 200);
      if (!due) return run;
      if (!serp || serp.available?.() === false) {
        run.stopped = "no DataForSEO key on this server";
        return run;
      }
      const latestRows = [];
      let budget = maxPerRun;
      outer: for (const g of groups) {
        for (let i = 0; i < g.items.length; i += BATCH) {
          const chunk = g.items.slice(i, Math.min(i + BATCH, i + budget));
          if (!chunk.length) {
            run.stopped = `the most checks one run makes (${maxPerRun}); the rest go next time`;
            break outer;
          }
          const cost = +(chunk.length * serpCheckCost(g.depth)).toFixed(6);
          const verdict = await spend.reserve({ dataforseoUsd: cost });
          if (!verdict.ok) {
            run.stopped = verdict.reason || "the daily DataForSEO spend ceiling";
            break outer;
          }
          run.costUsd = +(run.costUsd + cost).toFixed(6);
          budget -= chunk.length;
          const req = chunk.map((c, n) => ({ id: String(n), keyword: c.keyword, ...(g.loc.locationCode != null ? { locationCode: g.loc.locationCode } : { locationName: g.loc.locationName }), device: g.device, depth: g.depth }));
          let results;
          try {
            results = await serp(req);
          } catch (e) {
            run.failed += chunk.length;
            run.error = String(e?.message || e);
            continue;
          }
          for (const r of results || []) {
            const c = chunk[Number(r.id)];
            if (!c) continue;
            const checkedAt = r.checkedAt || now();
            const row = {
              id: `${scheduledRowId(c.project.id, c.keyword, g.loc.locationName, g.device)}|${checkedAt}`,
              projectId: c.project.id,
              keyword: c.keyword,
              locationScope: g.loc.scope,
              ...(g.loc.locationCode != null ? { locationCode: g.loc.locationCode } : {}),
              locationName: g.loc.locationName,
              device: g.device,
              checkedAt,
              items: r.items ?? [],
              itemTypes: r.itemTypes ?? [],
              depth: g.depth,
              ...(r.error ? { error: String(r.error) } : {}),
            };
            store.addCheck(row, "schedule");
            if (r.error) {
              run.failed++;
              continue;
            }
            run.checked++;
            latestRows.push({ ...row, id: scheduledRowId(c.project.id, c.keyword, g.loc.locationName, g.device), items: compactSerpItems(row.items, projectDomain(c.project)), createdBy: SCHEDULE_ACTOR });
          }
        }
      }
      const w = await writeLatest(latestRows);
      if (w.failed) run.vault = `the latest checks were stored, but not put in the vault: ${w.failed}`;
      return run;
    } catch (e) {
      run.error = String(e?.message || e);
      return run;
    } finally {
      state.lastRunAt = ranAt;
      state.lastRun = run;
      state.lastError = run.error || run.stopped ? { at: ranAt, message: run.error || run.stopped } : (state.lastError ?? null);
      if (!run.error && !run.stopped) state.lastError = null;
      state.runs = [run, ...(state.runs || [])].slice(0, 20);
      await save().catch(() => {});
    }
  }

  function run(opts) {
    running ??= runOnce(opts).finally(() => {
      running = null;
    });
    return running;
  }

  return {
    run,
    /** What is due now, without spending: the counts and the cost. */
    async preview({ projectId = null } = {}) {
      const snap = await vault.read(["project", "trackedKeyword"]);
      if (!snap) return { due: 0, costUsd: 0, skipped: [] };
      const { groups, skipped, due } = dueOf(snap.tables, { projectId });
      return { due, costUsd: +groups.reduce((n, g) => n + g.items.length * serpCheckCost(g.depth), 0).toFixed(4), skipped };
    },
    async status() {
      await load();
      return {
        on: !!timer,
        lastRunAt: state.lastRunAt ?? null,
        lastRun: state.lastRun ?? null,
        lastError: state.lastError ?? null,
        recentRuns: (state.runs || []).slice(0, 10),
        skipped: state.skipped ?? [],
        dataforseo: !!serp && serp.available?.() !== false,
        store: store.stats(),
      };
    },
    /** Every 15 minutes: cheap when nothing is due (two small vault reads). */
    start({ firstAfterMs = 3 * MINUTE, everyMs = 15 * MINUTE } = {}) {
      const tick = () => void run().catch((e) => log.warn(`[rank] schedule: ${e?.message || e}`));
      setTimeout(tick, firstAfterMs).unref?.();
      timer = setInterval(tick, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

/** DataForSEO's SERP call as the scheduler uses it (the standard queue: the cheaper one). The login is read at call time, so a key saved in the app works without a restart. */
export function dataforseoSerp(env = process.env) {
  const fn = async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { serpCheck } = await import("../companion/providers/dataforseo.mjs");
    return serpCheck(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, mode: "standard" });
  };
  fn.available = () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD);
  return fn;
}
