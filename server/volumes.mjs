// ---------------------------------------------------------------------------
// Search volume per city (docs/LOCAL-AND-AI-PLAN.md, phase D, PAID, per client switch "Keyword volumes", OFF).
//
// For a client whose switch is ON, once a month: one Google Ads search-volume task per PLACE its tracked keywords are checked in
// ($0.06 a task of up to 1,000 keywords), posted to DataForSEO's standard queue. The answer comes 1-3 hours later, so each posted task
// is written down and COLLECTED on a later pass (collecting is free, and continues even if the switch is turned off meanwhile: the
// money is already spent). A keyword a small city has no number for is asked again for the county, then the state; the number always
// says which area it is for. Every task is reserved through the spend guard BEFORE it is posted; a failed task waits a day and the
// client is left alone after two in a row. Nothing here runs for a client whose switch is off; nothing here deletes.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { rosterKey } from "../src/lib/rank/types.ts";
import { EVERY_DAYS, KEYWORDS_PER_TASK, adsKey, adsKeyword, askable, chainFor, groupByPlace, indexLocations, keywordsNotRead, monthlyVolumesCost, normalizeVolumes, volumesCost } from "../src/lib/volumes/volumes.ts";
import { runScope } from "./dfsClient.mjs";

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** A task is not asked for before this long (the answer takes 1-3 hours). */
const FIRST_LOOK_MS = 5 * 60_000;
/** A task still unanswered after this long is given up on (it stays retrievable at DataForSEO for 30 days). */
const GIVE_UP_MS = 24 * HOUR;
const LIST_TTL = 7 * DAY;
const MAX_FAILS_IN_A_ROW = 2;
/** Tasks posted within this long of each other are one pass (a pass posts one task per place, one after the other, in seconds). */
const PASS_GAP_MS = 30 * 60_000;

/**
 * Group a client's tasks (newest first) into passes and say how many of the newest passes in a row failed. A pass failed when it posted tasks and none of
 * them was accepted: a client with several places has several failed rows from ONE outage, which is one failure, not several.
 */
export function failedPasses(tasks) {
  const passes = [];
  for (const t of tasks) {
    const last = passes[passes.length - 1];
    if (last && last.oldest - t.postedAt <= PASS_GAP_MS) {
      last.tasks.push(t);
      last.oldest = t.postedAt;
    } else passes.push({ newest: t.postedAt, oldest: t.postedAt, tasks: [t] });
  }
  let streak = 0;
  for (const p of passes) {
    if (!p.tasks.every((t) => t.status === "failed")) break;
    streak++;
  }
  return { streak, lastAt: passes[0]?.newest ?? null };
}

/**
 * @param {{
 *   store: any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   provider: { available?: () => boolean, locations(): Promise<object[]>, post(o: { keywords: string[], locationCode: number }): Promise<string>, get(id: string): Promise<{ status: string, items?: object[], error?: string }> },
 *   now?: () => number,
 * }} o
 */
export function createVolumeTracker({ store, spend, provider, now = Date.now }) {
  let index = null;
  async function locations() {
    index ??= indexLocations(await provider.locations());
    return index;
  }

  /** What a refresh would be and cost: nothing is posted. */
  async function plan(project, tracked) {
    const cfg = normalizeVolumes(project.keywordVolumes);
    let mine = tracked.filter((k) => k.projectId === project.id && k.status === "active");
    // A switch that reads ONCE asks only the keywords with no stored number yet, and never refreshes them: nothing is due once every keyword has been read.
    if (cfg.once) mine = keywordsNotRead(mine, store.volumesOf(project.id), rosterKey);
    const g = groupByPlace(mine);
    const cost = monthlyVolumesCost(mine);
    // The last real pull: an answered task, or a number that came from one. Rows written for keywords too long to ask (volume null, fetchedAt now) are not a pull.
    const last = Math.max(0, ...store.volumeTasks(project.id, 60).filter((t) => t.status === "done").map((t) => t.collectedAt ?? 0), ...store.volumesOf(project.id).filter((v) => v.volume != null).map((v) => v.fetchedAt)) || null;
    return { cfg, once: !!cfg.once, places: g.groups, noPlace: g.noPlace, cost, lastAt: last, pending: store.pendingVolumeTasks(project.id).length, due: cfg.once ? g.groups.length > 0 : last == null || now() - last >= EVERY_DAYS * DAY - HOUR };
  }

  /** Post one task per place (each reserved first). `keywordsOnly` limits it to some keywords (a fallback for the ones a city had no number for). */
  async function postGroups(project, groups, level, out) {
    const idx = await locations();
    for (const g of groups) {
      const chain = chainFor(idx, g.place);
      // `level` is a level name for the first ask, or a chain step { level, loc } for a fall-back (levels can repeat along a chain).
      const step = typeof level === "object" ? level : chain.find((c) => c.level === level) ?? chain[0];
      if (!step) {
        // Not in Google Ads' list, not even its state: said, and stored as "no data" so the screen says so instead of staying blank.
        out.unknown.push(g.place);
        store.putVolumes(project.id, g.keywords.map((k) => ({ keyword: k, volume: null, cpc: null })), { locationName: g.place, level: "city", at: now(), place: g.place });
        continue;
      }
      // Google Ads refuses a keyword over 80 characters or 10 words (and may fail the whole task): those are left out, listed, and shown as "no data".
      const split = askable(g.keywords);
      if (split.tooLong.length) {
        (out.tooLong ??= []).push(...split.tooLong);
        store.putVolumes(project.id, split.tooLong.map((k) => ({ keyword: k, volume: null, cpc: null })), { locationName: step.loc.name, level: step.level, at: now(), place: g.place });
      }
      for (let i = 0; i < split.ok.length; i += KEYWORDS_PER_TASK) {
        const kws = split.ok.slice(i, i + KEYWORDS_PER_TASK);
        const cost = volumesCost(1);
        const verdict = await spend.reserve({ dataforseoUsd: cost });
        if (!verdict.ok) {
          out.stopped = verdict.reason || "the daily DataForSEO spend ceiling";
          return;
        }
        out.costUsd = +(out.costUsd + cost).toFixed(6);
        try {
          // Sent cleaned (a comma or other symbol fails the whole task), each once; the task keeps the keywords as stored, and collect() matches back.
          const sent = [...new Set(kws.map(adsKeyword).filter(Boolean))];
          const id = await runScope({ client: project.id, feature: "volumes", action: "Keyword volumes pull", label: `Keyword volumes: ${project.name ?? project.id}`.slice(0, 120), source: "schedule" }, () => provider.post({ keywords: sent, locationCode: step.loc.code }));
          store.addVolumeTask({ id, client: project.id, place: g.place, level: step.level, locationCode: step.loc.code, locationName: step.loc.name, keywords: kws, postedAt: now(), cost });
          out.posted++;
        } catch (e) {
          out.error = String(e?.message || e);
          out.failed++;
          // Written down as a FAILED task, so the next pass sees it: wait a day, and stop after two in a row (nothing is bought in a loop).
          store.addVolumeTask({ id: `failed|${project.id}|${g.place}|${now()}|${i}`, client: project.id, place: g.place, level: step.level, locationCode: step.loc.code, locationName: step.loc.name, keywords: kws, postedAt: now(), cost: 0, status: "failed", error: out.error });
        }
      }
    }
  }

  // Clients with a post in flight. The "pending" check below only sees tasks once they are stored, so a manual pull and the scheduler (or two
  // clicks) arriving together both found none pending and both bought the month.
  const posting = new Set();

  /** Post this client's month: one task per place. Returns what it did. */
  async function post(project, tracked) {
    if (posting.has(project.id)) return { ok: true, skipped: "running", posted: 0, costUsd: 0 };
    posting.add(project.id);
    try {
      return await postOnce(project, tracked);
    } finally {
      posting.delete(project.id);
    }
  }

  async function postOnce(project, tracked) {
    const pl = await plan(project, tracked);
    const out = { posted: 0, failed: 0, costUsd: 0, unknown: [], tooLong: [] };
    if (!pl.cfg.on) return { ok: false, code: "off", reason: "Keyword volumes is off for this client." };
    if (provider.available?.() === false) return { ok: false, code: "no-key", reason: "No DataForSEO key on this server." };
    if (!pl.places.length) return { ok: false, code: "no-places", reason: "None of the tracked keywords has a place to look up (add a location to them)." };
    if (pl.pending) return { ok: true, skipped: "pending", pending: pl.pending };
    await postGroups(project, pl.places, "city", out);
    return { ok: !out.stopped && !out.error, ...out, ...(out.stopped ? { code: "spend-ceiling", reason: out.stopped } : {}), ...(out.error ? { code: "failed", reason: out.error } : {}) };
  }

  /**
   * Read the answers of the tasks that are ready (free). A keyword with no number goes up to the county, then the state: a PAID ask, so only
   * for a client whose switch is still on and who isn't in the trash (`canFallback(clientId)`); otherwise "no data" is stored.
   */
  async function collect({ canFallback = () => false } = {}) {
    const out = { collected: 0, pending: 0, failed: 0, fallbacks: 0, costUsd: 0, unknown: [] };
    const at = now();
    for (const t of store.pendingVolumeTasks()) {
      if (at - t.postedAt < FIRST_LOOK_MS) {
        out.pending++;
        continue;
      }
      let r;
      try {
        r = await provider.get(t.id);
      } catch (e) {
        r = { status: "failed", error: String(e?.message || e) };
      }
      if (r.status === "pending") {
        if (at - t.postedAt > GIVE_UP_MS) {
          store.finishVolumeTask(t.id, "failed", at, "no answer in 24 hours (it stays retrievable at DataForSEO for 30 days)");
          out.failed++;
        } else out.pending++;
        continue;
      }
      if (r.status !== "ready") {
        store.finishVolumeTask(t.id, "failed", at, r.error || "the task failed");
        out.failed++;
        continue;
      }
      // Each answer goes back to the keyword(s) as stored: Google answers the cleaned form ("window tinting odessa fl" for "window tinting odessa, fl").
      const byAds = new Map();
      for (const k of t.keywords) (byAds.get(adsKey(k)) ?? byAds.set(adsKey(k), []).get(adsKey(k))).push(k);
      const answered = [];
      for (const i of r.items ?? []) {
        if (i.volume == null) continue;
        for (const k of byAds.get(adsKey(i.keyword)) ?? []) answered.push({ ...i, keyword: k });
      }
      store.putVolumes(t.client, answered, { locationName: t.locationName, level: t.level, at, place: t.place });
      const got = new Set(answered.map((i) => rosterKey(i.keyword)));
      const missing = t.keywords.filter((k) => !got.has(rosterKey(k)));
      store.finishVolumeTask(t.id, "done", at);
      out.collected++;
      if (!missing.length) continue;
      // No number here: the next area up, if there is one; at the state, "no data" is stored so the screen says so.
      const idx = await locations();
      const chain = chainFor(idx, t.place);
      const here = chain.findIndex((c) => c.loc.code === t.locationCode);
      const next = chain[here + 1];
      if (next && canFallback(t.client)) {
        const sub = { posted: 0, failed: 0, costUsd: 0, unknown: [] };
        await postGroups({ id: t.client }, [{ place: t.place, keywords: missing }], next, sub);
        out.fallbacks += sub.posted;
        out.costUsd = +(out.costUsd + sub.costUsd).toFixed(6);
        if (sub.posted) continue;
        // The ask for the county or state did not happen (the spend ceiling stopped it, or the post failed): "no data" is NOT what was found, so
        // nothing is stored. It used to write "no data" at the city level, which replaced last month's number and, for a switch that reads once,
        // counted the keyword as read for good.
        out.fallbackMissed = (out.fallbackMissed ?? 0) + missing.length;
        continue;
      }
      // A fall-back is wanted but the client's switch is off (or the client is gone): not asked, so nothing is stored either. Only when there is no
      // wider area left to ask is "no data" what Google said.
      if (next) continue;
      store.putVolumes(t.client, missing.map((k) => ({ keyword: k, volume: null, cpc: null })), { locationName: t.locationName, level: t.level, at, place: t.place });
    }
    return out;
  }

  return {
    plan,
    post,
    collect,
    /** The scheduler's pass: collect what is ready, and post a month for clients whose switch is on and whose last pull is old. Adds `run.volumes`. */
    async run(tables, run, { projectId = null } = {}) {
      const out = { posted: 0, collected: 0, pending: 0, failed: 0, fallbacks: 0, costUsd: 0 };
      const live = new Set((tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && x.keywordVolumes?.on).map((x) => x.id));
      const c = await collect({ canFallback: (id) => live.has(id) });
      out.collected = c.collected;
      out.pending = c.pending;
      out.failed = c.failed;
      out.fallbacks = c.fallbacks;
      out.costUsd = c.costUsd;
      for (const p of (tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && x.keywordVolumes?.on && (!projectId || x.id === projectId))) {
        const { streak, lastAt } = failedPasses(store.volumeTasks(p.id, 60));
        if (streak >= MAX_FAILS_IN_A_ROW) {
          (out.gaveUp ??= []).push(p.id);
          continue;
        }
        if (streak === 1 && lastAt != null && now() - lastAt < DAY) continue;
        const pl = await plan(p, tables.trackedKeyword || []);
        if (!pl.due || pl.pending) continue;
        const r = await post(p, tables.trackedKeyword || []);
        if (r.posted) out.posted += r.posted;
        out.costUsd = +(out.costUsd + (r.costUsd ?? 0)).toFixed(6);
        if (r.code === "spend-ceiling" || r.code === "no-key") {
          out.stopped = r.reason;
          break;
        }
      }
      if (out.posted || out.collected || out.failed || out.stopped || out.gaveUp) run.volumes = out;
      if (out.costUsd) run.costUsd = +((run.costUsd ?? 0) + out.costUsd).toFixed(6);
    },
  };
}

/** DataForSEO's search-volume calls as the tracker uses them; the login is read at call time and the location list is cached for a week. */
export function dataforseoVolumes(env = process.env) {
  const file = path.join(env.RANKLENS_STATE_DIR || path.join(os.homedir(), "ranklens-data"), "dataforseo", "ads-locations-us.json");
  const creds = () => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    return { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD };
  };
  return {
    available: () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
    async locations() {
      try {
        const c = JSON.parse(await fs.readFile(file, "utf8"));
        if (Array.isArray(c?.rows) && c.rows.length && Date.now() - c.at < LIST_TTL) return c.rows.map(([location_code, location_name, location_code_parent, location_type]) => ({ location_code, location_name, location_code_parent, location_type }));
      } catch {
        /* none yet */
      }
      const m = await import("../companion/providers/dataforseo.mjs");
      const rows = await m.adsLocations(creds());
      if (rows.length) {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, JSON.stringify({ at: Date.now(), rows: rows.map((r) => [r.location_code, r.location_name, r.location_code_parent ?? null, r.location_type ?? ""]) }), "utf8").catch(() => {});
      }
      return rows;
    },
    async post(o) {
      const m = await import("../companion/providers/dataforseo.mjs");
      return m.volumesPost({ ...creds(), ...o });
    },
    async get(id) {
      const m = await import("../companion/providers/dataforseo.mjs");
      return m.volumesGet({ ...creds(), id });
    },
  };
}
