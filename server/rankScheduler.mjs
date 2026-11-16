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
//     in the vault as one serpCheck row with a fixed id, so the SERP Explorer
//     shows it and the vault never grows by more than one row per keyword;
//   - checks made by hand or by Claude (serpCheck rows in the vault) are
//     copied into the market store too, so the history has everything.
//
// RANKLENS_RANK_SCHEDULER=0 (or false/off/no) turns the timer off without a
// deploy. Nothing here deletes.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import { isStrayCheck } from "../src/lib/serp/strayChecks.ts";
import path from "node:path";
import { effectiveSchedule, isDue, keywordDevices, unschedulable } from "../src/lib/rank/schedule.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { compactSerpItems, serpCheckCost } from "../src/lib/serp/depth.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { competitorsOf, isPullDue } from "../src/lib/market/pullSchedule.ts";
import { assessRun, assessMaps, RETRY_AFTER_MS, ACCEPT_AFTER_SUSPECTS } from "../src/lib/serp/suspect.ts";
import { mapsCheckCost } from "../src/lib/serp/depth.ts";
import { effectiveMapsSchedule } from "../src/lib/rank/mapsSchedule.ts";
import { effectiveFinderSchedule } from "../src/lib/rank/finderSchedule.ts";
import { AI_OVERVIEW_EXTRA, localFinderCost } from "../src/lib/dataforseo/prices.ts";
import { asksAiOverview } from "../src/lib/rank/aiBox.ts";
import { syncEvents } from "./serpChanges.mjs";
import { lastApiPull } from "./backlinkPull.mjs";
import { runScope, withDfsContext } from "./dfsClient.mjs";
import { normalizeDomain } from "../src/lib/projectDomain.ts";
import { resolveCheckPoint, organicPlace, placeFrom, cityNameLabel, organicCoordinate, mapsCoordinate, checkedFromLabel, DEFAULT_MAPS_ZOOM } from "../src/lib/serp/point.ts";
import os from "node:os";

/**
 * Runs the user named as bad by hand (2026-10-06): the 06:02 UTC daily run returned non-local results for every
 * SFSC keyword; a re-check minutes later was normal. Flagged once, by the one-time re-read of history below.
 */
export const KNOWN_SUSPECT_RUNS = [
  {
    project: "91d47d31-db5f-4990-a55e-9a94baabcb39",
    from: Date.parse("2026-10-06T06:00:00Z"),
    to: Date.parse("2026-10-06T06:30:00Z"),
    reason: "marked by hand: the 06:02 UTC run on 2026-10-06 returned results from other states and dropped the site and its competitors on every keyword; a re-check minutes later was normal",
  },
];
/** Bump to re-read history again with a better rule set. */
const SUSPECT_BACKFILL_VERSION = 1;
/** Bump to read the whole history into the change log again. */
const EVENTS_VERSION = 2; // 2: the target page is TrackedKeyword.pageUrl (v1 looked for a field that does not exist, so no mismatch notes)
const DAY_MS = 86_400_000;
/** After this many failed checks in a row a map or Local Finder keyword waits a week, not a day. */
const LIST_FAILS_BEFORE_WEEK = 3;
/**
 * How long ONE pass waits for its Google (organic) answers, all groups together. The wait used to be 45 minutes PER group (a place x device x depth),
 * one group after another, so a slow DataForSEO queue held every client's checks behind it (~444 groups a cycle). Each group still posts (the spend is
 * reserved and every task id written down first), but waits only what is left of this; the rest stay pending and a later pass reads them, free.
 */
const ORGANIC_WAIT_MS = 10 * 60_000;
/** A posted, unread organic task keeps its keyword from being bought again for this long; after it DataForSEO has plainly lost it. */
const ORGANIC_HOLD_MS = DAY_MS;
/**
 * Does a failure still hold a keyword back? A keyword that was stopped and then started again (stoppedAt is kept when it is started again) starts
 * clean: the failures from before the stop are not its failures (a retired keyword's old failures held its re-tracked self for up to 7 days).
 */
const failureStands = (bad, tracked) => !tracked?.stoppedAt || bad.at > tracked.stoppedAt;
/** How long a timed-out organic task is asked for again before it is given up on (DataForSEO keeps it 30 days). */
const COLLECT_FOR_MS = 3 * DAY_MS;
/** Scheduled checks closer together than this belong to one run. */
const RUN_GAP_MS = 30 * 60_000;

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

/** The proof fields a vault row keeps (small: a URL, where it was asked and where it ran, a count). */
function proofFields(r) {
  return {
    ...(r.checkUrl ? { checkUrl: r.checkUrl } : {}),
    ...(r.askedLocation ? { askedLocation: r.askedLocation } : {}),
    ...(r.usedLocation ? { usedLocation: r.usedLocation } : {}),
    ...(r.seDomain ? { seDomain: r.seDomain } : {}),
    ...(r.resultsCount != null ? { resultsCount: r.resultsCount } : {}),
    ...(r.checkedFrom ? { checkedFrom: r.checkedFrom } : {}),
  };
}

/** A fresh check's proof (the provider's shape) in the vault row's flat shape. */
function proofRow(proof) {
  return {
    ...(proof.checkUrl ? { checkUrl: proof.checkUrl } : {}),
    ...(proof.sent ? { askedLocation: proof.sent } : {}),
    ...(proof.used ? { usedLocation: proof.used } : {}),
    ...(proof.seDomain ? { seDomain: proof.seDomain } : {}),
    ...(proof.resultsCount != null ? { resultsCount: proof.resultsCount } : {}),
  };
}

/**
 * Where a keyword is checked from, and the "checked from" note stored with the check.
 *   organic: the client's Check location decides (src/lib/serp/point.ts organicPlace): the city name (default), the shop's ZIP, or the shop pin.
 *   maps / Local Finder: the shop pin, whatever that setting says.
 * `pt` is the exact point (or null), `zip` the ZIP place (or null): with neither, the city's code or name is sent.
 */
function originOf(project, tracked, loc, surface = "organic") {
  if (surface === "maps") {
    const pt = resolveCheckPoint(project, tracked, { surface: "maps" });
    const from = pt ? { kind: pt.kind, label: pt.label, lat: pt.lat, lng: pt.lng } : { kind: "city-center", label: checkedFromLabel(null, loc?.locationName) };
    return { pt, zip: null, from };
  }
  const place = organicPlace(project, tracked);
  return { pt: place.point, zip: place.zip, from: placeFrom(place) };
}

/** The "checked from" note a check is stored with: a ZIP check whose ZIP the location list lacked was asked by the city, and says so. */
function fromOf(c, item, g) {
  return c.from?.kind === "zip" && item?.placeFallback ? { kind: "city-name", label: cityNameLabel(g?.loc?.locationName), fellBackFrom: "zip" } : c.from;
}

/** The request items one chunk sends: a point asks by coordinate, otherwise by the city's location code (or name). `maps` is false (organic), true (Google Maps) or "finder" (Local Finder: zoom 4z-18z). */
function requestItems(chunk, g, maps) {
  return chunk.map((c, n) => {
    // Local Finder takes 4z-18z, Maps 3z-21z.
    const zoom = Math.max(maps === "finder" ? 4 : 3, Math.min(maps === "finder" ? 18 : 21, (c.project.mapsSchedule?.zoom && c.project.mapsSchedule.zoom !== 14 ? c.project.mapsSchedule.zoom : DEFAULT_MAPS_ZOOM)));
    // A ZIP check (organic only): asked by the ZIP's location; the location list turns it into its code, or, when it has no such ZIP, back into the city.
    const where = c.pt
      ? { locationCoordinate: maps ? mapsCoordinate(c.pt, zoom) : organicCoordinate(c.pt) }
      : !maps && c.zip
        ? { locationName: c.zip.locationName, zip: c.zip.zip, zipFallback: g.loc.locationCode != null ? { locationCode: g.loc.locationCode, locationName: g.loc.locationName } : { locationName: g.loc.locationName } }
        : g.loc.locationCode != null
        ? { locationCode: g.loc.locationCode }
        : { locationName: g.loc.locationName };
    return {
      id: String(n),
      keyword: c.keyword,
      ...where,
      device: g.device,
      depth: g.depth,
      ...(maps === true && c.project.mapsSchedule?.searchPlaces === false ? { searchPlaces: false } : {}),
      // A scheduled computer check of a keyword that shows a Google AI Overview also asks for its text (+$0.0006; src/lib/rank/aiBox.ts).
      ...(!maps && c.aiOverview ? { aiOverview: true } : {}),
    };
  });
}

/** What one Google check costs DataForSEO: the depth's price, and the AI Overview extra when this check asks for it. */
const serpCostOf = (c, depth) => serpCheckCost(depth) + (c.aiOverview ? AI_OVERVIEW_EXTRA : 0);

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
export function createRankScheduler({ vault, store, spend, serp, maps = null, finder = null, shots = null, gbp = null, grid = null, area = null, volumes = null, pullCompetitor = null, paidChecks = null, adaptDepths = null, stateFile, now = Date.now, log = console, maxPerRun = 2000 }) {
  let state = { version: 1, runs: [] };
  /**
   * The Google checks of the run going on now, per client: how many are due, posted (paid, written down) and answered (stored), so the
   * app can draw a progress bar and fill its table in while the run goes on. Kept for 10 minutes after the run ends ("done").
   */
  const progress = new Map();
  const progressOf = (client, fn) => {
    const pr = progress.get(client);
    if (pr) fn(pr);
  };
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
    const snap = await vault.read(["serpCheck", "project"]);
    if (!snap) return 0;
    let added = 0;
    // The vault's one row per keyword for its latest scheduled check is written once, after the pass. A failed write (the vault down, four refused saves) or a
    // restart in the middle left the store NEWER than the vault, and nothing wrote it again until the keyword's next due date (a week, a month): SERP Explorer
    // and every vault read showed the old check. Put right here, on the hourly read of the same table.
    const projectOf = new Map((snap.tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt).map((p) => [p.id, p]));
    const stale = [];
    for (const c of snap.tables.serpCheck || []) {
      if (!c?.id || !String(c.id).startsWith("sched|") || c.error || !projectOf.has(c.projectId)) continue;
      const g = store.lastGood(c.projectId, c.keyword, c.locationName, c.device);
      if (g && g.checkedAt > (Number(c.checkedAt) || 0) + 1) stale.push({ project: projectOf.get(c.projectId), keyword: c.keyword, loc: { scope: c.locationScope, ...(c.locationCode != null ? { locationCode: c.locationCode } : {}), locationName: c.locationName }, device: c.device });
    }
    if (stale.length) {
      const w = await repairVaultRows(stale);
      if (w.failed) log.warn?.(`[rank] ${stale.length} vault rows are older than the store and could not be put right: ${w.failed}`);
    }
    for (const c of snap.tables.serpCheck || []) {
      if (!c?.id || String(c.id).startsWith("sched|") || c.error) continue;
      // The five checks removed once for being saved under the wrong client: an older vault copy never brings them back.
      if (isStrayCheck(c)) continue;
      // A check the app set aside as wrong (suspect) keeps that flag in the store too, or the store's history would read it as a good
      // check (PM review 2026-10-12: rank_history and serp_snapshot read the store since audit fix #65).
      if (store.addCheck(c, undefined, c.suspect ? { suspect: c.suspect } : {})) added++;
      else if (c.suspect) store.markSuspect(c.id, c.suspect);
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
      const failed = store.failedChecks(p.id);
      // What each keyword's last computer check showed of the AI Overview: a computer check of one that showed a box asks for its text too.
      const boxes = store.lastDesktopBoxes?.(p.id) ?? new Map();
      // Posted and paid for, answer not read yet (a pass that ran out of wait leaves its tasks pending; a restart leaves them too): not due
      // again, or it would be bought twice. Kept even for "check now": the answer is on its way, free.
      const waiting = new Set();
      try {
        for (const t of store.pendingListTasks?.("organic") ?? []) {
          if (t.project !== p.id || !t.request?.keyword || at - t.postedAt > ORGANIC_HOLD_MS) continue;
          waiting.add(`${rosterKey(t.request.keyword)}|${String(t.request.loc?.locationName ?? "").toLowerCase()}|${t.request.device}`);
        }
      } catch {
        /* no task ledger */
      }
      for (const k of (tables.trackedKeyword || []).filter((x) => x.projectId === p.id && x.status === "active")) {
        const e = effectiveSchedule(p, k);
        if (!e) continue;
        const why = unschedulable(k);
        if (why) {
          skipped.push({ projectId: p.id, keyword: k.query, reason: why });
          continue;
        }
        const loc = toSerpLocation(k.location);
        // A keyword on both devices is due once PER device, each with its own last-checked key (the keys carry the device): a fresh computer
        // check never hides a stale phone one.
        for (const device of e.devices) {
          const prev = last.get(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`);
          if (waiting.has(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`)) continue;
          if (!force && prev && prev.depth >= e.depth && !isDue(prev.at, e.everyDays, at)) continue;
          // A check that ERRORED (a refusal, a standard task that timed out after it was already paid for) is kept but is not a check, and
          // `last` only sees good ones — so without this the keyword was due again on EVERY pass and bought again each time, until the
          // daily ceiling stopped everything else too. The same wait the map and Local Finder checks have: a day after a failure, a week
          // after three in a row (until one works, or the owner presses "check now").
          const bad = failed.get(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`);
          if (!force && bad && failureStands(bad, k) && (!prev || bad.at > prev.at) && at - bad.at < (bad.n >= LIST_FAILS_BEFORE_WEEK ? 7 * DAY_MS : DAY_MS)) continue;
          // A check since the last good one looked wrong and was set aside: wait an hour, re-try once; if the re-try was
          // set aside too, wait for the next normal slot (the third is accepted whatever it shows).
          if (!force && prev?.suspectAt && prev.suspectAt > prev.at) {
            if (at - prev.suspectAt < RETRY_AFTER_MS) continue;
            if (prev.suspectCount >= ACCEPT_AFTER_SUSPECTS && !isDue(prev.suspectAt, e.everyDays, at)) continue;
          }
          const key = `${loc.locationName}|${loc.locationCode ?? ""}|${device}|${e.depth}`;
          if (!groups.has(key)) groups.set(key, { loc, device, depth: e.depth, items: [] });
          // Per item, not part of the group's key: the flag only adds a field to the task, so it never splits a batch.
          const aiOverview = device === "desktop" && asksAiOverview(boxes.get(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}`));
          groups.get(key).items.push({ project: p, keyword: k.query, tracked: k, ...originOf(p, k, loc), ...(aiOverview ? { aiOverview: true } : {}) });
          due++;
        }
      }
    }
    return { groups: [...groups.values()], skipped, due };
  }

  /**
   * Every keyword whose map check (Google Maps' businesses) is due, for clients that switched the map pack on. Without a cadence of its
   * own a map / Local Finder check follows the keyword's Google check (nothing when the Google checks are off); with one it runs that
   * often on its own (src/lib/rank/schedule.ts, followSchedule). Either way a keyword needs a readable location.
   */
  function dueMaps(tables, o = {}) {
    return dueList(tables, { ...o, kind: "maps" });
  }

  /** Every keyword whose Local Finder check is due, for clients that switched it on. */
  function dueFinder(tables, o = {}) {
    return dueList(tables, { ...o, kind: "finder" });
  }

  function dueList(tables, { projectId = null, force = false, kind = "maps" } = {}) {
    const at = now();
    const groups = new Map();
    let due = 0;
    const switchOf = kind === "finder" ? (p) => p.finderSchedule?.on : (p) => p.mapsSchedule?.on;
    const scheduleOf = kind === "finder" ? effectiveFinderSchedule : effectiveMapsSchedule;
    for (const p of (tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!projectId || x.id === projectId))) {
      if (!switchOf(p)) continue;
      const last = store.lastChecked(p.id, kind);
      const failed = store.failedChecks(p.id, kind);
      // Posted and paid for, answer not read yet: not due again (it would be bought twice).
      const waiting = new Set();
      try {
        for (const t of store.pendingListTasks?.(kind) ?? []) if (t.project === p.id && t.request?.ask) waiting.add(`${rosterKey(t.request.ask.keyword)}|${String(t.request.ask.locationName ?? "").toLowerCase()}|${t.request.ask.device}`);
      } catch {
        /* no task ledger */
      }
      for (const k of (tables.trackedKeyword || []).filter((x) => x.projectId === p.id && x.status === "active")) {
        const e = scheduleOf(p, k);
        if (!e || unschedulable(k)) continue;
        const loc = toSerpLocation(k.location);
        for (const device of e.devices) {
          const prev = last.get(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`);
          if (waiting.has(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`)) continue;
          if (!force && prev && !isDue(prev.at, e.everyDays, at)) continue;
          // A check that ERRORED (a refusal, a timed-out standard task that was already paid for) is kept but isn't a check: without this it was posted
          // again every pass. Wait a day after a failure, a week after three in a row (until a check works, or the owner presses "check now").
          const bad = failed.get(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`);
          if (!force && bad && failureStands(bad, k) && (!prev || bad.at > prev.at) && at - bad.at < (bad.n >= LIST_FAILS_BEFORE_WEEK ? 7 * DAY_MS : DAY_MS)) continue;
          if (!force && prev?.suspectAt && prev.suspectAt > prev.at) {
            if (at - prev.suspectAt < RETRY_AFTER_MS) continue;
            if (prev.suspectCount >= ACCEPT_AFTER_SUSPECTS && !isDue(prev.suspectAt, e.everyDays, at)) continue;
          }
          const key = `${loc.locationName}|${loc.locationCode ?? ""}|${device}|${e.depth}`;
          if (!groups.has(key)) groups.set(key, { loc, device, depth: e.depth, items: [] });
          groups.get(key).items.push({ project: p, keyword: k.query, tracked: k, ...originOf(p, k, loc, "maps") });
          due++;
        }
      }
    }
    return { groups: [...groups.values()], due };
  }

  /** The map checks that are due: each through the spend ceiling first, stored (never in the vault), judged like the rest. */
  const runMapsPass = (tables, run, o) => runListPass({ kind: "maps", provider: maps, dueFn: dueMaps, costOf: mapsCheckCost, prefix: "maps" }, tables, run, o);
  /** The Local Finder checks that are due: the same, its own kind and its own counts. */
  const runFinderPass = (tables, run, o) => runListPass({ kind: "finder", provider: finder, dueFn: dueFinder, costOf: localFinderCost, prefix: "finder" }, tables, run, o);

  /** The stored check of one list (maps / Local Finder) answer: from what was asked (`ask`, saved with the task) and what came back. */
  function listRow(kind, ask, r) {
    const checkedAt = r.checkedAt || now();
    return {
      // From the task id when there is one: reading the same answer twice (a restart between storing it and writing it down) stores one check.
      id: r.taskId ? `${kind}|${r.taskId}` : `${kind}|${ask.projectId}|${rosterKey(ask.keyword)}|${String(ask.locationName).toLowerCase()}|${ask.device}|${checkedAt}`,
      projectId: ask.projectId,
      keyword: ask.keyword,
      locationScope: ask.locationScope,
      ...(ask.locationCode != null ? { locationCode: ask.locationCode } : {}),
      locationName: ask.locationName,
      device: ask.device,
      checkedAt,
      items: r.items ?? [],
      itemTypes: r.itemTypes ?? [],
      depth: ask.depth,
      kind,
      ...(r.proof ? { proof: r.proof } : {}),
      checkedFrom: ask.from,
      ...(r.taskId ? { taskId: r.taskId } : {}),
      ...(r.error ? { error: String(r.error) } : {}),
    };
  }

  /** Read new list checks against the good one before them: a thin one is kept, flagged, and does not become the latest. Returns how many were set aside. */
  function judgeList(kind, rows) {
    let aside = 0;
    for (const row of rows) {
      const prev = store.lastGood(row.projectId, row.keyword, row.locationName, row.device, row.checkedAt, kind);
      const v = assessMaps({ kind, items: row.items, proof: row.proof ?? null, previous: prev?.items ?? null, earlierSuspects: store.suspectsBefore(row.projectId, row.keyword, row.locationName, row.device, row.checkedAt, kind) });
      if (v.suspect && store.markSuspect(row.id, v.suspect)) aside++;
      if (v.accepted) store.noteCheck(row.id, v.accepted);
    }
    return aside;
  }

  const LIST_DEADLINE_MS = 45 * 60_000;
  /**
   * A pass waits this long IN ALL, per kind, for its map / Local Finder answers (all groups together, not each group), then goes on: the rest stay
   * pending and are read by the next passes (free). Waiting the full 45 minutes held the WHOLE schedule (every client's Google checks, Business
   * Profile reads) while DataForSEO's queue was slow (2026-11-02: no pass finished for over an hour, and 407's new keywords read as "queued"); and
   * 3 minutes per group, group after group, was the same hold in smaller pieces.
   */
  const LIST_WAIT_MS = 3 * 60_000;
  /** A pending map / Local Finder task is given up on (stored as an errored check) only this long after it was posted. */
  const LIST_GIVE_UP_MS = 6 * 3_600_000;
  const stillOpen = (r) => typeof r?.error === "string" && /^Timed out waiting for DataForSEO/.test(r.error);
  const providerOf = (kind) => (kind === "finder" ? finder : maps);

  /**
   * Tasks posted by an earlier run that never had their answers stored (a restart in between): polled again, nothing is bought twice. Free. A task still
   * open LIST_GIVE_UP_MS after it was posted is stored as an errored check (its answer stays retrievable at DataForSEO for 30 days).
   */
  async function resumeLists() {
    const out = { resumed: 0 };
    for (const kind of ["maps", "finder"]) {
      const provider = providerOf(kind);
      const tasks = store.pendingListTasks(kind);
      if (!tasks.length || !provider?.poll || provider.available?.() === false) continue;
      const by = new Map(tasks.map((t) => [t.taskId, t]));
      const rows = [];
      try {
        await provider.poll(tasks.map((t) => ({ id: t.request.item.id, taskId: t.taskId, item: t.request.item })), { deadline: Math.min(Math.min(...tasks.map((t) => t.postedAt)) + LIST_DEADLINE_MS, now() + LIST_WAIT_MS), initialDelayMs: 0 }, (r) => {
          const t = by.get(r.taskId);
          if (!t) return;
          // Not answered yet: stays pending for the next pass, until LIST_GIVE_UP_MS after it was posted.
          if (stillOpen(r) && now() - t.postedAt < LIST_GIVE_UP_MS) return;
          const row = listRow(kind, t.request.ask, r);
          store.addCheck(row, "schedule");
          store.finishListTask(t.taskId);
          if (!r.error) rows.push(row);
          out.resumed++;
        });
      } catch (e) {
        log.warn?.(`[rank] resuming ${kind} tasks: ${e?.message || e}`); // stays pending: tried again next pass
      }
      judgeList(kind, rows);
    }
    return out;
  }

  /** The map checks that are due: each through the spend ceiling first, stored (never in the vault), judged like the rest. */
  async function runListPass({ kind, provider, dueFn, costOf, prefix }, tables, run, { projectId, force }) {
    if (!provider) return;
    const { groups, due } = dueFn(tables, { projectId, force });
    run[`${prefix}Due`] = due;
    if (!due || run.stopped) return;
    if (provider.available?.() === false) {
      run.stopped = "no DataForSEO key on this server";
      return;
    }
    const durable = typeof provider.post === "function" && typeof provider.poll === "function";
    const fresh = [];
    run[`${prefix}Checked`] = 0;
    run[`${prefix}Failed`] = 0;
    run[`${prefix}CostUsd`] = 0;
    let budget = maxPerRun;
    // One wait for the whole pass, shared by its groups: each group posts (paid, written down) and waits only what is left; with none left it asks
    // each task once and moves on. What is still open stays pending for a later pass.
    const waitUntil = now() + LIST_WAIT_MS;
    outer: for (const g of groups) {
      for (let i = 0; i < g.items.length; i += BATCH) {
        const chunk = g.items.slice(i, Math.min(i + BATCH, i + budget));
        if (!chunk.length) {
          run.stopped = `the most checks one run makes (${maxPerRun}); the rest go next time`;
          break outer;
        }
        const cost = +(chunk.length * costOf(g.depth)).toFixed(6);
        const verdict = await spend.reserve({ dataforseoUsd: cost });
        if (!verdict.ok) {
          run.stopped = verdict.reason || "the daily DataForSEO spend ceiling";
          break outer;
        }
        run[`${prefix}CostUsd`] = +(run[`${prefix}CostUsd`] + cost).toFixed(6);
        run.costUsd = +(run.costUsd + cost).toFixed(6);
        budget -= chunk.length;
        const req = requestItems(chunk, g, kind === "finder" ? "finder" : true);
        const askOf = (c) => ({ projectId: c.project.id, keyword: c.keyword, locationScope: g.loc.scope, locationCode: g.loc.locationCode, locationName: g.loc.locationName, device: g.device, depth: g.depth, from: c.from });
        const keep = (c, r) => {
          const row = listRow(kind, askOf(c), r);
          store.addCheck(row, "schedule");
          if (r.taskId) store.finishListTask(r.taskId);
          if (r.error) run[`${prefix}Failed`]++;
          else {
            run[`${prefix}Checked`]++;
            fresh.push(row);
          }
        };
        const failAll = (e) => req.map((q) => ({ id: q.id, keyword: q.keyword, items: [], itemTypes: [], error: String(e?.message || e) }));
        let results;
        if (durable) {
          // Post, write each task id down AT ONCE, then poll: a restart from here on resumes these tasks (resumeLists) instead of losing what was paid for.
          const postedAt = now();
          let posted;
          try {
            posted = await withDfsContext({ tasks: chunk.map((c) => ({ client: c.project.id, what: c.keyword })) }, () => provider.post(req));
          } catch (e) {
            run.error = String(e?.message || e);
            posted = failAll(e).map((r) => ({ id: r.id, error: r.error }));
          }
          const tasks = [];
          results = [];
          for (const r of posted ?? []) {
            const c = chunk[Number(r.id)];
            if (!c) continue;
            if (r.taskId) {
              store.addListTask({ taskId: r.taskId, kind, project: c.project.id, postedAt, request: { ask: askOf(c), item: req[Number(r.id)] } });
              tasks.push({ id: r.id, taskId: r.taskId, item: req[Number(r.id)] });
            } else results.push({ id: r.id, keyword: req[Number(r.id)].keyword, items: [], itemTypes: [], error: r.error || "DataForSEO returned no task id" });
          }
          for (const r of results) keep(chunk[Number(r.id)], r);
          try {
            const left = waitUntil - now();
            await provider.poll(tasks, { deadline: Math.max(now(), waitUntil), ...(left <= 0 ? { initialDelayMs: 0 } : {}) }, (r) => {
              const c = chunk[Number(r.id)];
              // Not answered within the wait: left pending (written down above); resumeLists reads it on a later pass.
              if (stillOpen(r)) {
                run[`${prefix}Pending`] = (run[`${prefix}Pending`] ?? 0) + 1;
                return;
              }
              if (c) keep(c, r);
            });
          } catch (e) {
            run.error = String(e?.message || e); // the tasks stay in the ledger: resumeLists reads them on the next pass
          }
          continue;
        }
        try {
          results = await withDfsContext({ tasks: chunk.map((c) => ({ client: c.project.id, what: c.keyword })) }, () => provider(req));
        } catch (e) {
          // The whole call failed: every keyword of it is written down as an errored check, so the backoff above applies (not posted again next pass).
          run.error = String(e?.message || e);
          results = failAll(e);
        }
        for (const r of results || []) {
          const c = chunk[Number(r.id)];
          if (c) keep(c, r);
        }
      }
    }
    const aside = judgeList(kind, fresh);
    if (aside) run[`${prefix}Suspect`] = aside;
  }

  /**
   * Google Business Profile reads (server/gbpTracker.mjs) for clients whose "GBP tracking" switch is on. Never forced by a
   * "check now": the switch's own run-now route asks for a second click first. A failure here never stops the rest.
   */
  async function runGbpPass(tables, run, projectId) {
    if (run.stopped) return;
    if (gbp) {
      try {
        await gbp.run(tables, run, { projectId, force: false });
      } catch (e) {
        run.gbpError = String(e?.message || e);
        log.warn?.(`[rank] gbp: ${run.gbpError}`);
      }
    }
    // Search volume per city (server/volumes.mjs): answers collected (free), a month posted for clients whose "Keyword volumes" switch is on.
    if (volumes) {
      try {
        await volumes.run(tables, run, { projectId });
      } catch (e) {
        run.volumesError = String(e?.message || e);
        log.warn?.(`[rank] volumes: ${run.volumesError}`);
      }
    }
    // Every shop in the area (server/areaShops.mjs): a monthly pull, only for clients whose "All shops nearby" switch is on.
    if (area) {
      try {
        await area.run(tables, run, { projectId });
      } catch (e) {
        run.areaError = String(e?.message || e);
        log.warn?.(`[rank] area: ${run.areaError}`);
      }
    }
    // The weekly map grid scans (server/gridScanner.mjs): only for keywords the user put on the weekly switch.
    if (grid) {
      try {
        await grid.run(tables, run, { projectId });
      } catch (e) {
        run.gridError = String(e?.message || e);
        log.warn?.(`[rank] grid: ${run.gridError}`);
      }
    }
  }

  /** The monthly report screenshots (server/shots.mjs): only for clients whose "Report screenshots" switch is on. */
  async function runShotsPass(tables, run, projectId) {
    if (run.stopped || !shots) return;
    try {
      await shots.run(tables, run, { projectId });
    } catch (e) {
      run.shotsError = String(e?.message || e);
      log.warn?.(`[rank] shots: ${run.shotsError}`);
    }
  }

  /** Pull the competitors whose monthly refresh is due, a few per pass, each through the spend ceiling. */
  async function duePulls(tables, projectId) {
    const out = { due: 0, done: 0, failed: 0, rows: 0 };
    const at = now();
    for (const p of (tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!projectId || x.id === projectId))) {
      const s = p.competitorPulls;
      if (!s || s.cadence !== "monthly") continue;
      for (const competitor of competitorsOf(p, tables.trackedKeyword || [])) {
        // A pull kept apart as partial (smaller than the import already current) is stored uncommitted, so lastImportAt does not see it: it was paid for,
        // and without counting it here every pass would buy the same competitor again.
        if (!isPullDue(Math.max(store.lastImportAt(p.id, competitor, s.source) ?? 0, lastApiPull(store, p.id, competitor, s.source)?.at ?? 0) || null, at)) continue;
        // A pull that failed waits a day: a provider error must not re-spend every 15 minutes.
        const failedAt = state.pullFailedAt?.[`${p.id}|${competitor}|${s.source}`];
        if (failedAt && at - failedAt < 86_400_000) continue;
        out.due++;
        if (out.done + out.failed + (out.refused ?? 0) + (out.partial ?? 0) >= PULLS_PER_PASS || out.stopped) continue;
        try {
          const r = await pullCompetitor({ project: p.id, competitor, source: s.source, perDomain: !!s.perDomain, limit: s.limit });
          if (r.ok && !r.stopped) {
            out.done++;
            out.rows += r.rows ?? 0;
          } else {
            // Refused (no rows), or stopped part-way (some rows kept, the pull is NOT complete): not done. It waits a day like a failed pull, so
            // a refusal is not asked again every 15 minutes, and one competitor's refusal does not end the pass for the others. Only the spend
            // ceiling ends the pass: every later pull would be refused for the same reason.
            const why = r.stopped || "refused";
            state.pullFailedAt = { ...(state.pullFailedAt ?? {}), [`${p.id}|${competitor}|${s.source}`]: at };
            if (r.ok) {
              out.partial = (out.partial ?? 0) + 1;
              out.rows += r.rows ?? 0;
            } else out.refused = (out.refused ?? 0) + 1;
            out.note = `${competitor}: ${why}`;
            if (/ceiling|spend count|paused/i.test(String(why))) out.stopped = why;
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

  const competitorDomainsOf = (project, tracked) => [...new Set([...(tracked?.competitors ?? []).map((c) => c.domain), ...(project?.competitorDomains ?? [])].map((d) => normalizeDomain(d)).filter(Boolean))];

  /**
   * Read each stored check against the good one before it (src/lib/serp/suspect.ts); flag the broken ones in the
   * store (kept, never deleted) and remark on the unusual ones that held. `entries`: { row (store shape), project, tracked }.
   * Returns the ids set aside.
   */
  function judge(entries) {
    const aside = new Map();
    const byProject = new Map();
    for (const en of entries) {
      if (!byProject.has(en.project.id)) byProject.set(en.project.id, []);
      byProject.get(en.project.id).push(en);
    }
    for (const list of byProject.values()) {
      const inputs = list.map(({ row, project, tracked }) => {
        const prev = store.lastGood(row.projectId, row.keyword, row.locationName, row.device, row.checkedAt);
        return {
          id: row.id,
          locationName: row.locationName,
          depth: row.depth,
          items: row.items ?? [],
          proof: row.proof ?? null,
          clientDomain: projectDomain(project),
          competitors: competitorDomainsOf(project, tracked),
          previous: prev ? prev.items : null,
          earlierSuspects: store.suspectsBefore(row.projectId, row.keyword, row.locationName, row.device, row.checkedAt),
        };
      });
      const v = assessRun(inputs);
      for (const [id, reason] of v.suspect) if (store.markSuspect(id, reason)) aside.set(id, reason);
      for (const [id, note] of v.accepted) store.noteCheck(id, note);
    }
    return aside;
  }

  /** The vault's one row per keyword for its latest scheduled check, put back to the latest GOOD check in the store. */
  async function repairVaultRows(keys) {
    const rows = [];
    for (const k of keys) {
      const g = store.lastGood(k.project.id, k.keyword, k.loc.locationName, k.device);
      if (!g) continue;
      const items = g.items;
      rows.push({
        id: scheduledRowId(k.project.id, k.keyword, k.loc.locationName, k.device),
        projectId: k.project.id,
        keyword: k.keyword,
        locationScope: k.loc.scope,
        ...(k.loc.locationCode != null ? { locationCode: k.loc.locationCode } : {}),
        locationName: k.loc.locationName,
        device: k.device,
        checkedAt: g.checkedAt,
        items: compactSerpItems(items, projectDomain(k.project)),
        itemTypes: [...new Set(items.map((i) => i.type))],
        depth: g.depth,
        ...proofFields(g),
        createdBy: SCHEDULE_ACTOR,
      });
    }
    return rows.length ? writeLatest(rows) : { wrote: false };
  }

  /**
   * One time: read every stored scheduled check again with the rules, flag the broken ones, flag the runs the user
   * named, and put the vault's latest rows back to the last good check.
   */
  async function backfillSuspects() {
    const snap = await vault.read(["project", "trackedKeyword"]);
    if (!snap) return null;
    const out = { at: now(), flagged: 0, known: 0, repaired: 0, version: SUSPECT_BACKFILL_VERSION };
    const touched = new Map();
    const projects = (snap.tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt);
    const kwOf = new Map();
    for (const k of snap.tables.trackedKeyword || []) kwOf.set(`${k.projectId}|${rosterKey(k.query)}`, k);
    const touch = (p, row) => {
      const tracked = kwOf.get(`${p.id}|${row.keyword}`);
      const loc = toSerpLocation(tracked?.location) ?? { scope: row.scope ?? "local", locationName: row.location, ...(row.location_code != null ? { locationCode: row.location_code } : {}) };
      touched.set(`${p.id}|${row.keyword}|${row.location}|${row.device}`, { project: p, keyword: tracked?.query ?? row.keyword, loc, device: row.device });
    };
    for (const p of projects) {
      let checks = store.scheduledChecks(p.id);
      if (!checks.length) continue;
      for (const known of KNOWN_SUSPECT_RUNS.filter((r) => r.project === p.id)) {
        for (const c of checks) {
          if (c.checked_at >= known.from && c.checked_at <= known.to && store.markSuspect(c.id, known.reason)) {
            out.known++;
            touch(p, c);
          }
        }
      }
      checks = store.scheduledChecks(p.id); // again: the runs just flagged are out
      // Runs in time order; each is read against the good checks before it.
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const entries = run.map((c) => ({ project: p, tracked: kwOf.get(`${p.id}|${c.keyword}`), row: { id: c.id, projectId: c.project, keyword: c.keyword, locationName: c.location, device: c.device, depth: c.depth, checkedAt: c.checked_at, items: c.items }, c }));
        const aside = judge(entries);
        for (const en of entries) if (aside.has(en.row.id)) touch(p, en.c);
        out.flagged += aside.size;
        run = [];
      };
      let lastAt = 0;
      for (const c of checks) {
        if (c.suspect) continue;
        if (run.length && c.checked_at - lastAt > RUN_GAP_MS) flush();
        run.push(c);
        lastAt = c.checked_at;
      }
      flush();
    }
    if (touched.size) {
      const w = await repairVaultRows([...touched.values()]);
      out.repaired = w.wrote ? touched.size : 0;
      if (w.failed) out.vault = w.failed;
    }
    return out;
  }

  /** Read new good checks into the change log (all history the first time after a deploy, then the last three days). */
  async function syncChanges(run) {
    try {
      const snap = await vault.read(["project", "trackedKeyword", "sitePage"]);
      if (!snap) return;
      const full = state.events?.version !== EVENTS_VERSION;
      const through = store.stats().last ?? 0;
      if (!full && state.events?.through === through) return; // nothing new since the last read
      const added = syncEvents({ store, tables: snap.tables, since: full ? 0 : now() - 3 * DAY_MS });
      state.events = { version: EVENTS_VERSION, at: now(), through, added: (full ? 0 : (state.events?.added ?? 0)) + added };
      if (added) run.changes = added;
    } catch (e) {
      log.warn?.(`[rank] change log: ${e?.message || e}`);
    }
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

  /** The vault's "latest" rows for fresh organic checks, leaving out the ones set aside as suspect. */
  function latestOf(fresh, aside) {
    return fresh
      .filter((f) => !aside.has(f.row.id))
      .map((f) => {
        const { proof, ...rest } = f.row;
        return { ...rest, id: scheduledRowId(f.c.project.id, f.c.keyword, f.g.loc.locationName, f.g.device), items: compactSerpItems(f.row.items, projectDomain(f.c.project)), ...proofFields(proof ? { ...f.row, ...proofRow(proof) } : f.row), createdBy: SCHEDULE_ACTOR };
      });
  }

  /**
   * Organic checks that timed out after they were posted (paid for): DataForSEO keeps the answer, free, for 30 days. Each pass asks once for the
   * ones written down (no waiting), stores an answer as the check that was bought (at the time its failure was recorded), judges it like any other, and puts it
   * in the vault only when no good check is newer. Given up on after three days. Returns how many were read.
   */
  /**
   * Google checks paid for but never stored (the spend ledger has their task ids): the run was cut off while it waited (2026-10-16: a
   * restart three minutes after 71 checks were posted). Each is written down to be read, free, by the collect below, filed the way its
   * tracked keyword is checked (place, device, point). Only the last COLLECT_FOR_MS (DataForSEO keeps answers 30 days; reading is free).
   * `paidChecks(sinceMs)` → [{ taskId, client, what, depth, at, device }].
   */
  function recoverPaid(tables) {
    if (typeof paidChecks !== "function" || typeof store.taskKnown !== "function") return 0;
    let rows;
    try {
      rows = paidChecks(now() - COLLECT_FOR_MS) || [];
    } catch {
      return 0;
    }
    let n = 0;
    // Old enough that the run that posted it (or the app's own copy, mirrored) has had its chance to store it; LinkMap's own checks are LinkMap's.
    const settled = now() - 20 * 60_000;
    for (const r of rows) {
      if (!r?.taskId || !r.client || !r.what || r.at > settled || r.source === "linkmap-reported" || store.taskKnown(r.taskId)) continue;
      const p = (tables.project || []).find((x) => x?.id === r.client && !x.trashedAt && !x.deletedAt);
      const k = p && (tables.trackedKeyword || []).find((x) => x?.projectId === p.id && rosterKey(x.query) === rosterKey(r.what));
      if (!p || !k) continue;
      const loc = toSerpLocation(k.location);
      if (!loc) continue;
      // Filed on the device it was bought for (the ledger row has it); a row from before that was recorded has none: the keyword's first device.
      const device = r.device === "mobile" || r.device === "desktop" ? r.device : keywordDevices(p, k)[0];
      const depth = Number(r.depth) || p.rankSchedule?.depth || 20;
      const c = { project: p, keyword: k.query, tracked: k, ...originOf(p, k, loc) };
      const g = { loc, device, depth };
      const [item] = requestItems([c], g, false);
      store.addListTask({ taskId: r.taskId, kind: "organic", project: p.id, postedAt: r.at, request: { projectId: p.id, keyword: k.query, trackedId: k.id, loc, device, depth, from: c.from, item } });
      n++;
    }
    return n;
  }

  async function collectOrganic(tables) {
    const tasks = store.pendingListTasks("organic");
    if (!tasks.length || typeof serp?.poll !== "function" || serp.available?.() === false) return 0;
    const at = now();
    const by = new Map(tasks.map((t) => [t.taskId, t]));
    const fresh = [];
    let read = 0;
    try {
      await serp.poll(tasks.map((t) => ({ id: t.taskId, taskId: t.taskId, item: t.request.item })), { deadline: 0, initialDelayMs: 0 }, (r) => {
        const t = by.get(r.taskId);
        if (!t) return;
        if (r.error) {
          // Still not answered: asked again next pass, for three days. Any other answer (not found, refused) is final.
          if (!/timed out/i.test(String(r.error)) || at - t.postedAt > COLLECT_FOR_MS) store.finishListTask(t.taskId);
          return;
        }
        const q = t.request;
        const newer = store.lastGood(q.projectId, q.keyword, q.loc.locationName, q.device);
        const row = {
          id: `${scheduledRowId(q.projectId, q.keyword, q.loc.locationName, q.device)}|${t.postedAt}|collected`,
          projectId: q.projectId,
          keyword: q.keyword,
          locationScope: q.loc.scope,
          ...(q.loc.locationCode != null ? { locationCode: q.loc.locationCode } : {}),
          locationName: q.loc.locationName,
          device: q.device,
          checkedAt: t.postedAt,
          items: r.items ?? [],
          itemTypes: r.itemTypes ?? [],
          depth: q.depth,
          ...(r.proof ? { proof: r.proof } : {}),
          taskId: t.taskId,
          ...(q.from ? { checkedFrom: q.from } : {}),
        };
        store.addCheck(row, "schedule");
        store.finishListTask(t.taskId);
        read++;
        const project = (tables.project || []).find((p) => p?.id === q.projectId && !p.trashedAt && !p.deletedAt);
        const tracked = (tables.trackedKeyword || []).find((k) => k?.id === q.trackedId) ?? null;
        if (project && (!newer || newer.checkedAt < t.postedAt)) fresh.push({ row, project, tracked, g: { loc: q.loc, device: q.device, depth: q.depth }, c: { project, keyword: q.keyword } });
      });
    } catch (e) {
      log.warn?.(`[rank] collecting timed-out checks: ${e?.message || e}`); // they stay written down: asked again next pass
    }
    if (fresh.length) {
      const w = await writeLatest(latestOf(fresh, judge(fresh)));
      if (w.failed) log.warn?.(`[rank] collected checks were stored, but not put in the vault: ${w.failed}`);
    }
    return read;
  }

  /**
   * The passes after the Google checks, each on its own: a throw in the Maps pass or the Local Finder pass is written on the run and the rest still
   * run (Business Profile, volumes, area, map grid and screenshots are separate purchases and used to be skipped whenever an earlier pass threw).
   * runGbpPass and runShotsPass isolate their own parts.
   */
  async function laterPasses(tables, run, { projectId, force }) {
    try {
      await runMapsPass(tables, run, { projectId, force });
    } catch (e) {
      run.mapsError = String(e?.message || e);
      log.warn?.(`[rank] maps: ${run.mapsError}`);
    }
    try {
      await runFinderPass(tables, run, { projectId, force });
    } catch (e) {
      run.finderError = String(e?.message || e);
      log.warn?.(`[rank] finder: ${run.finderError}`);
    }
    await runGbpPass(tables, run, projectId);
    await runShotsPass(tables, run, projectId);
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
      // Map and Local Finder tasks a restart interrupted (posted and paid, answer not yet stored): read now, free.
      const lr = await resumeLists();
      if (lr.resumed) run.listsResumed = lr.resumed;
      if (!state.mirroredAt || ranAt - state.mirroredAt >= MIRROR_EVERY_MS) run.mirrored = await mirror();
      if (state.suspectBackfill?.version !== SUSPECT_BACKFILL_VERSION) {
        const b = await backfillSuspects();
        if (b) {
          state.suspectBackfill = b;
          log.log?.(`[rank] suspect checks: ${b.known} marked by hand, ${b.flagged} more found, ${b.repaired} vault rows put back to the last good check`);
        }
      }
      const snap = await vault.read(["project", "trackedKeyword"]);
      if (!snap) return { ...run, note: "no vault yet" };
      // Checks paid for that a cut-off run never stored: written down from the spend ledger, then read below, free.
      const recovered = recoverPaid(snap.tables);
      if (recovered) run.recovered = recovered;
      // Organic checks that timed out after they were paid for: read by task id, free.
      const collected = await collectOrganic(snap.tables);
      if (collected) run.collected = collected;
      // Monthly competitor backlink pulls, for clients that switched them on (lib/market/pullSchedule.ts).
      if (pullCompetitor && !force) run.pulls = await duePulls(snap.tables, projectId);
      const { groups, skipped, due } = dueOf(snap.tables, { projectId, force });
      run.due = due;
      // Progress, per client, from what this run will check.
      const perClient = new Map();
      for (const g of groups) for (const c of g.items) perClient.set(c.project.id, (perClient.get(c.project.id) ?? 0) + 1);
      for (const [client, total] of perClient) progress.set(client, { client, total, posted: 0, answered: 0, failed: 0, startedAt: ranAt, done: false });
      run.skipped = skipped.length;
      state.skipped = skipped.slice(0, 200);
      if (!due) {
        await laterPasses(snap.tables, run, { projectId, force });
        return run;
      }
      if (!serp || serp.available?.() === false) {
        run.stopped = "no DataForSEO key on this server";
        return run;
      }
      const fresh = [];
      let budget = maxPerRun;
      // One wait for the whole Google pass, shared by every group (see ORGANIC_WAIT_MS).
      const organicUntil = now() + ORGANIC_WAIT_MS;
      // A throw here (storing a check, judging, writing the vault) must not skip the later passes (Maps, Local Finder, Business Profile, volumes,
      // map grid, screenshots, area): they are separate purchases, and a pass that dies in the middle of the Google checks held them all back.
      try {
        outer: for (const g of groups) {
          for (let i = 0; i < g.items.length; i += BATCH) {
            const chunk = g.items.slice(i, Math.min(i + BATCH, i + budget));
            if (!chunk.length) {
              run.stopped = `the most checks one run makes (${maxPerRun}); the rest go next time`;
              break outer;
            }
            const cost = +chunk.reduce((n, c) => n + serpCostOf(c, g.depth), 0).toFixed(6);
            const verdict = await spend.reserve({ dataforseoUsd: cost });
            if (!verdict.ok) {
              run.stopped = verdict.reason || "the daily DataForSEO spend ceiling";
              break outer;
            }
            run.costUsd = +(run.costUsd + cost).toFixed(6);
            budget -= chunk.length;
            const req = requestItems(chunk, g, false);
            // Each answer is stored the moment it arrives (the table fills in while the run goes on), once.
            const taken = new Set();
            const take = (r) => {
              const c = chunk[Number(r?.id)];
              if (!c || taken.has(Number(r.id))) return;
              taken.add(Number(r.id));
              // Still open when this pass's wait ran out, but posted (paid for, its task id written down by onPosted): NOT a failed check. Nothing is
              // stored (an errored row would hold the keyword back a day and count as a failure); collectOrganic reads the answer on a later pass,
              // free, and dueOf will not buy the keyword again while the task is pending.
              if (r.error && r.taskId && /^Timed out waiting for DataForSEO/.test(String(r.error))) {
                run.pending = (run.pending ?? 0) + 1;
                progressOf(c.project.id, (pr) => (pr.answered++, (pr.pending = (pr.pending ?? 0) + 1)));
                return;
              }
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
                ...(r.proof ? { proof: r.proof } : {}),
                ...(r.taskId ? { taskId: r.taskId } : {}),
                checkedFrom: fromOf(c, req[Number(r.id)], g),
                ...(r.error ? { error: String(r.error) } : {}),
              };
              store.addCheck(row, "schedule");
              progressOf(c.project.id, (pr) => (pr.answered++, r.error && pr.failed++));
              if (r.error) {
                run.failed++;
                // A timed-out task is handled above (left pending). Any other error is final.
                if (r.taskId) store.finishListTask(r.taskId);
                return;
              }
              if (r.taskId) store.finishListTask(r.taskId);
              run.checked++;
              fresh.push({ row, project: c.project, tracked: c.tracked, g, c });
            };
            let results;
            try {
              // Each task says whose keyword it is (a batch holds several clients): the spend ledger writes one row per task.
              results = await withDfsContext({ tasks: chunk.map((c) => ({ client: c.project.id, what: c.keyword })) }, () =>
                serp(req, {
                  // What is left of this pass's wait (ORGANIC_WAIT_MS in all, not per group); 0 = ask each task once and move on.
                  deadlineMs: Math.max(0, organicUntil - now()),
                  // Paid when posted: every task id written down at once, so nothing paid for is lost to a timeout or a restart.
                  onPosted: (posted) => {
                    const postedAt = now();
                    for (const t of posted) {
                      const c = chunk[Number(t.id)];
                      if (!c) continue;
                      store.addListTask({ taskId: t.taskId, kind: "organic", project: c.project.id, postedAt, request: { projectId: c.project.id, keyword: c.keyword, trackedId: c.tracked?.id ?? null, loc: g.loc, device: g.device, depth: g.depth, from: fromOf(c, req[Number(t.id)], g), item: req[Number(t.id)] } });
                      progressOf(c.project.id, (pr) => pr.posted++);
                    }
                  },
                  onItem: take,
                }),
              );
            } catch (e) {
              run.failed += chunk.length;
              run.error = String(e?.message || e);
              continue;
            }
            for (const r of results || []) take(r);
          }
        }
        // Read each new check against the good one before it. A broken one is kept, flagged, and does NOT become the
        // latest: the vault row and everything that reads "latest" stay on the previous good check.
        const aside = judge(fresh);
        run.suspect = aside.size;
        if (aside.size) run.suspectWhy = [...new Set(aside.values())].slice(0, 3);
        const w = await writeLatest(latestOf(fresh, aside));
        if (w.failed) run.vault = `the latest checks were stored, but not put in the vault: ${w.failed}`;
      } catch (e) {
        run.googleError = String(e?.message || e);
        run.error = run.googleError;
        log.warn?.(`[rank] google checks: ${run.googleError}`);
      }
      await laterPasses(snap.tables, run, { projectId, force });
      return run;
    } catch (e) {
      run.error = String(e?.message || e);
      return run;
    } finally {
      // Each keyword's depth follows its ranking after the new checks are stored (server/depthAdapter.mjs).
      if (adaptDepths) {
        const d = await adaptDepths.run();
        if (d?.changed) run.depthChanged = d.changed;
      }
      await syncChanges(run);
      state.lastRunAt = ranAt;
      state.lastRun = run;
      state.lastError = run.error || run.stopped ? { at: ranAt, message: run.error || run.stopped } : (state.lastError ?? null);
      if (!run.error && !run.stopped) state.lastError = null;
      state.runs = [run, ...(state.runs || [])].slice(0, 20);
      await save().catch(() => {});
    }
  }

  // "Check now" requests waiting behind the pass in progress, by what they ask for: a second identical click joins the first.
  const asked = new Map();

  function run(opts = {}) {
    // A "check now" (one client, or forced) while a pass was running used to get that pass back, its client and force dropped, and its keywords
    // were not checked. It waits for the pass, then runs as asked.
    if (running && (opts.projectId || opts.force)) {
      const key = JSON.stringify({ projectId: opts.projectId ?? null, force: !!opts.force });
      const joined = asked.get(key);
      if (joined) return joined;
      const mine = (async () => {
        while (running) await running.catch(() => {});
        return run(opts);
      })().finally(() => asked.delete(key));
      asked.set(key, mine);
      return mine;
    }
    // One run for the spend ledger: the account balance is read before the pass's first paid call and after it, and every call is written down.
    // The source is "schedule" unless something asked for it (a button, Claude's MCP): that answer is already in the context and stands.
    const finish = () => {
      for (const pr of progress.values()) if (!pr.done) Object.assign(pr, { done: true, endedAt: now() });
      for (const [k, pr] of progress) if (pr.done && now() - pr.endedAt > 10 * MINUTE) progress.delete(k);
    };
    running ??= runScope({ action: opts.force || opts.projectId ? "Check now" : "Scheduled pass", label: opts.projectId ? "Rank checks for one client" : opts.force ? "Rank checks, forced" : "Scheduled rank checks", client: opts.projectId || undefined, source: "schedule" }, () => runOnce(opts)).finally(() => {
      running = null;
      finish();
    });
    return running;
  }

  return {
    run,
    /** Copy the hand-made checks from the vault into the store now (the app's own checks), instead of at the next hourly pass. */
    async mirrorNow() {
      await load();
      return mirror();
    },
    resumeLists,
    /**
     * After a check was set aside (or brought back): the vault's one row per keyword for its latest scheduled check is put back to the newest check that still
     * counts, so the app does not keep showing a set-aside check as the latest. `list`: [{ projectId, keyword, location, device }]. Writes only the vault's
     * "latest" rows; nothing is asked of Google and nothing is spent. A keyword with no counting check left keeps its row as it is.
     */
    async repairLatest(list) {
      const snap = await vault.read(["project", "trackedKeyword"]);
      if (!snap) return { repaired: 0, note: "no vault yet" };
      const kwOf = new Map();
      for (const k of snap.tables.trackedKeyword || []) kwOf.set(`${k.projectId}|${rosterKey(k.query)}`, k);
      const keys = [];
      for (const e of list) {
        const p = (snap.tables.project || []).find((x) => x && x.id === e.projectId && !x.trashedAt && !x.deletedAt);
        if (!p) continue;
        const tracked = kwOf.get(`${p.id}|${rosterKey(e.keyword)}`);
        const loc = toSerpLocation(tracked?.location) ?? { scope: "local", locationName: e.location };
        keys.push({ project: p, keyword: tracked?.query ?? e.keyword, loc, device: e.device });
      }
      if (!keys.length) return { repaired: 0 };
      const w = await repairVaultRows(keys);
      return { repaired: w.wrote ? keys.length : 0, ...(w.failed ? { failed: w.failed } : {}) };
    },
    /** Is a pass running now, and this client's Google checks in it (or in the last 10 minutes): total, posted, answered, failed, done. */
    progress(client) {
      return { running: !!running, ...(progress.get(client) ?? {}) };
    },
    /** Every client's progress (the top bar's activity circle, server/activityApi.mjs). */
    progressAll() {
      return [...progress.values()].map((e) => ({ running: !!running, ...e }));
    },
    /** What is due now, without spending: the counts and the cost. */
    async preview({ projectId = null, force = false } = {}) {
      const snap = await vault.read(["project", "trackedKeyword"]);
      if (!snap) return { due: 0, costUsd: 0, skipped: [] };
      const { groups, skipped, due } = dueOf(snap.tables, { projectId, force });
      const m = maps ? dueMaps(snap.tables, { projectId, force }) : { groups: [], due: 0 };
      const mapsCostUsd = +m.groups.reduce((n, g) => n + g.items.length * mapsCheckCost(g.depth), 0).toFixed(4);
      const f = finder ? dueFinder(snap.tables, { projectId, force }) : { groups: [], due: 0 };
      const finderCostUsd = +f.groups.reduce((n, g) => n + g.items.length * localFinderCost(g.depth), 0).toFixed(4);
      // Checks that keep failing, which the backoff above holds back (a day after a failure, a week after three): never silent, so a keyword
      // with no Maps result says why instead of looking "queued" (407, 2026-11-02: 9 keywords had no Maps check for 3 days and nothing said so).
      const failing = [];
      for (const p of (snap.tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!projectId || x.id === projectId))) {
        // Only keywords tracked now, at the place they are checked at now: a RETIRED keyword's old failures (all 42 listed on 2026-11-02 were
        // retired keywords) or a failure at a place the keyword has since left say nothing about today's checks and are not held against them.
        const live = new Map();
        for (const k of (snap.tables.trackedKeyword || []).filter((x) => x.projectId === p.id && x.status === "active")) {
          const loc = toSerpLocation(k.location);
          if (!loc) continue;
          for (const device of keywordDevices(p, k)) live.set(`${rosterKey(k.query)}|${loc.locationName.toLowerCase()}|${device}`, k);
        }
        for (const kind of ["organic", "maps", "finder"]) {
          let bad;
          try {
            bad = store.failedChecks(p.id, kind);
          } catch {
            continue;
          }
          for (const [key, b] of bad) {
            const k = live.get(key);
            if (!k || !failureStands(b, k)) continue;
            const wait = b.n >= LIST_FAILS_BEFORE_WEEK ? 7 * DAY_MS : DAY_MS;
            failing.push({ projectId: p.id, kind, keyword: b.keyword, location: b.location, device: b.device, failedTimes: b.n, lastFailedAt: b.at, error: b.error ? String(b.error).slice(0, 300) : null, retryAt: b.at + wait });
          }
        }
      }
      failing.sort((a, b) => b.lastFailedAt - a.lastFailedAt);
      return { due, mapsDue: m.due, ...(f.due ? { finderDue: f.due } : {}), failing: failing.slice(0, 200), costUsd: +(groups.reduce((n, g) => n + g.items.reduce((sum, c) => sum + serpCostOf(c, g.depth), 0), 0) + mapsCostUsd + finderCostUsd).toFixed(4), mapsCostUsd, ...(f.due ? { finderCostUsd } : {}), skipped };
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
        suspectBackfill: state.suspectBackfill ?? null,
        changeLog: state.events ?? null,
        depth: adaptDepths?.status?.() ?? null,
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

/**
 * The free Google locations list for these credentials, cached on disk for a week. One book per login, so a key saved
 * in the app (read at call time, like the rest) works without a restart.
 */
const books = new Map();
function locationBookFor(env) {
  const k = `${env.DATAFORSEO_LOGIN}|${env.RANKLENS_STATE_DIR ?? ""}`;
  let b = books.get(k);
  if (!b) {
    const dir = env.RANKLENS_STATE_DIR || path.join(os.homedir(), "ranklens-data");
    b = import("../companion/providers/dataforseo.mjs").then((m) => m.makeLocationBook({ login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, cacheFile: path.join(dir, "dataforseo", "locations-us.json") }));
    books.set(k, b);
  }
  return b;
}

/** DataForSEO's Google Maps call as the scheduler uses it (standard queue, $0.0006 a check). */
export function dataforseoMaps(env = process.env) {
  const fn = async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { mapsCheck } = await import("../companion/providers/dataforseo.mjs");
    return mapsCheck(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, mode: "standard", locationBook: await locationBookFor(env) });
  };
  // The two halves, for callers that write the task ids down between them (the map grid, the scheduled map checks): post, then poll later, also after a restart.
  fn.post = async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { mapsPost } = await import("../companion/providers/dataforseo.mjs");
    return mapsPost(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, locationBook: await locationBookFor(env) });
  };
  /** Free: each task read ONCE, with DataForSEO's own status kept (recover_lost_checks: why a read fails). Nothing is posted. */
  fn.getOnce = async (tasks, opts, onResult) => {
    const { serpGetOnce } = await import("../companion/providers/dataforseo.mjs");
    return serpGetOnce(tasks, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, ...opts }, onResult);
  };
  /** Free, read only: where one task id is held (every endpoint, tasks_ready, the key's account). */
  fn.probe = async (taskId, opts = {}) => {
    const { taskProbe } = await import("../companion/providers/dataforseo.mjs");
    return taskProbe(taskId, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, ...opts });
  };
  fn.poll = async (tasks, opts, onResult) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { mapsPoll } = await import("../companion/providers/dataforseo.mjs");
    return mapsPoll(tasks, { ...opts, login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD }, onResult);
  };
  fn.available = () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD);
  return fn;
}

/** DataForSEO's Local Finder call as the scheduler uses it (standard queue, $0.0006 per 10 results). */
export function dataforseoFinder(env = process.env) {
  const fn = async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { finderCheck } = await import("../companion/providers/dataforseo.mjs");
    return finderCheck(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, mode: "standard", locationBook: await locationBookFor(env) });
  };
  fn.post = async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { finderPost } = await import("../companion/providers/dataforseo.mjs");
    return finderPost(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, locationBook: await locationBookFor(env) });
  };
  fn.poll = async (tasks, opts, onResult) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { finderPoll } = await import("../companion/providers/dataforseo.mjs");
    return finderPoll(tasks, { ...opts, login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD }, onResult);
  };
  fn.available = () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD);
  return fn;
}

/** DataForSEO's Google Maps call on the LIVE queue ($0.002): one answer in seconds, for the one check a person waits on. */
export function dataforseoMapsLive(env = process.env) {
  const fn = async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { mapsCheck } = await import("../companion/providers/dataforseo.mjs");
    return mapsCheck(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, mode: "live", locationBook: await locationBookFor(env) });
  };
  fn.available = () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD);
  return fn;
}

/** DataForSEO's SERP call as the scheduler uses it (the standard queue: the cheaper one). The login is read at call time, so a key saved in the app works without a restart. */
export function dataforseoSerp(env = process.env) {
  /** hooks: onPosted(tasks) when the batch is posted (write the task ids down), onItem(result) as each answer arrives, deadlineMs how long to wait for the batch (default: 45 minutes). */
  const fn = async (items, hooks = {}) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const { serpCheck } = await import("../companion/providers/dataforseo.mjs");
    return serpCheck(items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, mode: "standard", locationBook: await locationBookFor(env), onPosted: hooks.onPosted, onItem: hooks.onItem, deadlineMs: hooks.deadlineMs });
  };
  fn.available = () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD);
  /** Free: read posted tasks again by id (a check that timed out after it was paid for). */
  fn.poll = async (tasks, opts, onResult) => {
    const { serpPoll } = await import("../companion/providers/dataforseo.mjs");
    return serpPoll(tasks, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD, ...opts }, onResult);
  };
  return fn;
}
