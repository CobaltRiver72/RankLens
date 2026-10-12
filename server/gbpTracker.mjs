// ---------------------------------------------------------------------------
// GBP tracking (docs/LOCAL-AND-AI-PLAN.md, phase L1, PAID): for a client whose "GBP tracking" switch is ON, read the
// Google Business Profile of the client and its main competitors through DataForSEO's Business Data API:
//   - a profile snapshot daily (categories, rating, reviews, photos, claimed, hours, review topics), diffed against the
//     snapshot before it: what changed becomes a dated change-log event (kind gbp_*), shown beside the rank moves;
//   - the newest reviews weekly (with the owner's replies), kept once each, so velocity and reply rate can be read;
//   - the business's posts weekly.
//
// Nothing here runs for a client whose switch is off. Every read is reserved through the spend guard BEFORE it is made;
// over the daily ceiling the pass stops and says so. A failed read waits a day and is never retried in a loop. Nothing
// here deletes. The scheduler (server/rankScheduler.mjs) calls `run` after its Google passes.
// ---------------------------------------------------------------------------

import { buildCompetitorView } from "../src/lib/market/competitorsView.ts";
import { buildGbpTable, collectBusinesses, selectBusinesses, whatToFix } from "../src/lib/gbp/compare.ts";
import { BUSINESS_DATA, postsCost, reviewsCost, usd } from "../src/lib/dataforseo/prices.ts";
import { DAY_MS, MAX_BUSINESSES, POSTS_PER_RUN, REVIEWS_BACKFILL, REVIEWS_PER_RUN, diffProfiles, isDue, normalizeTracking, postChange, postSummary, reviewStats, trackingCost } from "../src/lib/gbp/tracking.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";

const EVENT_KEYWORD = "business profile";
/** A read that failed waits this long before it is tried again. */
const FAIL_WAIT_MS = DAY_MS;
/** Businesses sent to DataForSEO in one call. */
const BATCH = 100;

const hash = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** Who a client is, for finding its own listing in the map checks. */
export const identityOf = (project) => ({
  domain: projectDomain(project) ?? null,
  names: [project.business?.gmbName, project.business?.legalName, project.name].filter(Boolean),
  cid: project.homePoint?.cid ?? null,
});

function viewOf(store, project) {
  const organic = store.latest(project.id, { items: 100 }).map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items }));
  const maps = store.latest(project.id, { items: 100, kind: "maps" }).map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items }));
  const id = identityOf(project);
  const view = maps.length ? buildCompetitorView({ organic, maps, ownDomain: id.domain, ownNames: id.names }) : null;
  return { organic, maps, id, bothKeys: new Set((view?.both ?? []).flatMap((r) => [r.cid, r.domain].filter(Boolean))) };
}

/**
 * The Business profiles comparison for a client, from the stored map checks (free) with the paid snapshots, reviews and posts
 * laid over when GBP tracking has read them: the table, the "what to fix" list, and the tracking switch's state and cost.
 */
export function gbpCompare(store, project, at = Date.now()) {
  const { maps, id, bothKeys } = viewOf(store, project);
  const profiles = store.latestProfiles(project.id);
  const cids = new Set([...Object.keys(profiles), ...Object.keys(store.reviewCounts(project.id)), ...store.postCids(project.id)]);
  const paid = {};
  for (const cid of cids) {
    paid[cid] = {
      ...(profiles[cid] ? { profile: profiles[cid].profile, profileDay: profiles[cid].day } : {}),
      reviews: reviewStats(store.reviewsOf(project.id, cid, { limit: 1000 }), at),
      posts: postSummary(store.postsOf(project.id, cid, { limit: 200 }), at),
    };
  }
  const table = buildGbpTable({ checks: maps, identity: id, bothKeys, paid });
  const cfg = normalizeTracking(project.gbpTracking);
  const { businesses } = businessesFor(store, project);
  return { asOf: at, hasMaps: maps.length > 0, table, fixes: whatToFix(table, at), tracking: cfg, trackedBusinesses: businesses, cost: trackingCost(businesses.length, cfg), runs: store.gbpRuns(project.id) };
}

/**
 * The businesses a client's tracking reads: the client, its main competitors (in BOTH the organic and the map top 10), and
 * the map pack's top few: at most 10, each with a cid (a listing without one cannot be read).
 */
export function businessesFor(store, project) {
  const { maps, id, bothKeys } = viewOf(store, project);
  if (!maps.length) return { businesses: [], hasMaps: false };
  const chosen = selectBusinesses(collectBusinesses(maps, id), bothKeys, { max: MAX_BUSINESSES }).filter((b) => b.cid);
  return { businesses: chosen.map((b) => ({ cid: b.cid, name: b.name, isYou: b.isYou, domain: b.domain })), hasMaps: true };
}

/**
 * @param {{
 *   store: any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   provider: { available?: () => boolean, info(items: object[]): Promise<object[]>, reviews(items: object[]): Promise<object[]>, posts(items: object[]): Promise<object[]> },
 *   now?: () => number,
 *   log?: Console,
 * }} o
 */
export function createGbpTracker({ store, spend, provider, now = Date.now, log = console }) {
  const reasonOf = (r) => r?.reason || "the daily DataForSEO spend ceiling";

  /** Record changes as dated change-log events. */
  function addEvents(project, biz, changes, at) {
    const day = new Date(at).toISOString().slice(0, 10);
    const events = changes.map((c) => ({
      id: `gbp|${project.id}|${biz.cid}|${day}|${c.kind}|${hash(c.summary)}`,
      project: project.id,
      keyword: EVENT_KEYWORD,
      kind: c.kind,
      severity: c.severity,
      at,
      day,
      who: biz.name,
      summary: c.summary,
      ...(c.detail ? { detail: { ...c.detail, cid: biz.cid, you: !!biz.isYou } } : { detail: { cid: biz.cid, you: !!biz.isYou } }),
    }));
    return events.length ? store.addEvents(events) : 0;
  }

  /** Read one kind for the businesses that are due; returns what it did. */
  async function readKind(kind, project, due, cfg, out) {
    const at = now();
    const counts = kind === "reviews" ? store.reviewCounts(project.id) : {};
    const depthOf = (b) => (cfg.backfill && !counts[b.cid] ? REVIEWS_BACKFILL : REVIEWS_PER_RUN);
    const priceOf = (b) => (kind === "profile" ? BUSINESS_DATA.myBusinessInfo.standard : kind === "reviews" ? reviewsCost(depthOf(b)) : postsCost(POSTS_PER_RUN));
    for (let i = 0; i < due.length; i += BATCH) {
      const chunk = due.slice(i, i + BATCH);
      const cost = usd(chunk.reduce((n, b) => n + priceOf(b), 0));
      const verdict = await spend.reserve({ dataforseoUsd: cost });
      if (!verdict.ok) {
        out.stopped = reasonOf(verdict);
        return;
      }
      out.costUsd = usd(out.costUsd + cost);
      const req = chunk.map((b) => ({ id: b.cid, cid: b.cid, ...(kind === "reviews" ? { depth: depthOf(b) } : kind === "posts" ? { depth: POSTS_PER_RUN } : {}) }));
      let results;
      try {
        results = await (kind === "profile" ? provider.info(req) : kind === "reviews" ? provider.reviews(req) : provider.posts(req));
      } catch (e) {
        for (const b of chunk) store.markGbpRun(project.id, b.cid, kind, false, at, String(e?.message || e));
        out.failed += chunk.length;
        out.error = String(e?.message || e);
        continue;
      }
      for (const r of results) {
        const b = chunk.find((x) => x.cid === r.cid);
        if (!b) continue;
        if (!r.ok) {
          store.markGbpRun(project.id, b.cid, kind, false, at, r.error);
          out.failed++;
          out.error = r.error;
          continue;
        }
        store.markGbpRun(project.id, b.cid, kind, true, at);
        out[kind]++;
        if (kind === "profile") {
          const profile = { ...(r.data ?? {}), cid: b.cid };
          const prev = store.putProfile(project.id, b.cid, at, profile);
          out.changes += addEvents(project, b, diffProfiles(prev?.profile, { ...profile, title: profile.title ?? b.name }, { you: b.isYou }), at);
        } else if (kind === "reviews") {
          const before = counts[b.cid] ?? 0;
          const added = store.addReviews(project.id, b.cid, r.data ?? [], at);
          out.newReviews += added.added;
          // A competitor's burst of new reviews is worth a line (not the very first read: everything is new then).
          if (before > 0 && added.added >= 5) out.changes += addEvents(project, b, [{ kind: "gbp_reviews", severity: "info", summary: `${b.name} got ${added.added} new reviews since the last read.`, detail: { added: added.added } }], at);
        } else {
          const had = store.postsOf(project.id, b.cid, { limit: 1 }).length > 0;
          const added = store.addPosts(project.id, b.cid, r.data ?? [], at);
          const ch = had ? postChange(b.name, added.fresh) : null;
          if (ch) out.changes += addEvents(project, b, [ch], at);
        }
      }
    }
  }

  /** Clients with a read in flight. */
  const reading = new Set();

  /** What is due now for one client, and the cost of the next month. Spends nothing. */
  function plan(project, { force = false } = {}) {
    const cfg = normalizeTracking(project.gbpTracking);
    const { businesses, hasMaps } = businessesFor(store, project);
    const runs = store.gbpRuns(project.id);
    const at = now();
    const dueFor = (kind) =>
      businesses.filter((b) => {
        const r = runs[`${b.cid}|${kind}`];
        if (!force && r?.failAt && at - r.failAt < FAIL_WAIT_MS && (!r.okAt || r.failAt > r.okAt)) return false;
        return force || isDue(r?.okAt, kind, at);
      });
    const due = { profile: dueFor("profile"), reviews: cfg.reviews ? dueFor("reviews") : [], posts: cfg.posts ? dueFor("posts") : [] };
    const counts = store.reviewCounts(project.id);
    const price = (kind, b) => (kind === "profile" ? BUSINESS_DATA.myBusinessInfo.standard : kind === "reviews" ? reviewsCost(cfg.backfill && !counts[b.cid] ? REVIEWS_BACKFILL : REVIEWS_PER_RUN) : postsCost(POSTS_PER_RUN));
    const runUsd = usd(["profile", "reviews", "posts"].reduce((n, k) => n + due[k].reduce((m, b) => m + price(k, b), 0), 0));
    return { cfg, businesses, hasMaps, due, runUsd, cost: trackingCost(businesses.length, cfg) };
  }

  return {
    plan,
    /** The businesses and the monthly cost for a client, as the switch shows them (whether or not it is on). */
    preview(project, tracking = project.gbpTracking) {
      const { businesses, hasMaps } = businessesFor(store, project);
      return { hasMaps, businesses, cost: trackingCost(businesses.length, tracking) };
    },
    /**
     * One pass over the clients whose switch is on. `projectId` limits it to one; `force` reads everything now, due or not.
     * Adds `run.gbp` to the scheduler's run record.
     */
    async run(tables, run, { projectId = null, force = false } = {}) {
      const projects = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && p.gbpTracking?.on && (!projectId || p.id === projectId));
      if (!projects.length) return;
      if (provider.available?.() === false) {
        run.gbp = { stopped: "no DataForSEO key on this server" };
        return;
      }
      const out = { clients: 0, profile: 0, reviews: 0, posts: 0, newReviews: 0, changes: 0, failed: 0, costUsd: 0 };
      for (const p of projects) {
        // A read of this client already running (the scheduler's, or a "read now"): both would see the same businesses due and buy them twice.
        if (reading.has(p.id)) {
          out.busy = (out.busy ?? 0) + 1;
          continue;
        }
        reading.add(p.id);
        try {
          const pl = plan(p, { force });
          if (!pl.hasMaps || !pl.businesses.length) continue;
          out.clients++;
          for (const kind of ["profile", "reviews", "posts"]) {
            if (out.stopped) break;
            if (pl.due[kind].length) await readKind(kind, p, pl.due[kind], pl.cfg, out);
          }
        } finally {
          reading.delete(p.id);
        }
        if (out.stopped) break;
      }
      if (out.clients || out.busy) run.gbp = out;
      if (out.costUsd) run.costUsd = usd((run.costUsd ?? 0) + out.costUsd);
    },
  };
}

/** DataForSEO's Business Data calls as the tracker uses them (the standard queue). The login is read at call time. */
export function dataforseoGbp(env = process.env) {
  const call = (name) => async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const m = await import("../companion/providers/dataforseo.mjs");
    return m[name](items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD });
  };
  return { available: () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD), info: call("businessInfo"), reviews: call("businessReviews"), posts: call("businessUpdates") };
}

