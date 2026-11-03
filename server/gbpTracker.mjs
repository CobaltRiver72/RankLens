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
import { buildGbpTable, collectBusinesses, selectBusinesses, whatToFix, withPaid } from "../src/lib/gbp/compare.ts";
import { buildGap, gapFingerprint, gapJobPayload } from "../src/lib/gbp/gap.ts";
import { chosenForMoney, moneyKeywords } from "../src/lib/rank/mapCompetitors.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { BUSINESS_DATA, postsCost, reviewsCost, usd } from "../src/lib/dataforseo/prices.ts";
import { DAY_MS, MAX_BUSINESSES, POSTS_PER_RUN, readCap, REVIEWS_BACKFILL, REVIEWS_PER_RUN, diffProfiles, hasProfileData, isDue, normalizeTracking, postChange, postSummary, reviewStats, trackingCost } from "../src/lib/gbp/tracking.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { runScope } from "./dfsClient.mjs";
import { clientCid } from "../src/lib/client/listingId.ts";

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
  cid: clientCid(project),
  ...(project.homePoint?.confirmedAt && Number.isFinite(project.homePoint?.lat) ? { lat: project.homePoint.lat, lng: project.homePoint.lng } : {}),
});

/**
 * The stored checks the client's Business Profile views read. `keywords` is the client's tracked keywords, or null / empty when the caller
 * has none to give (a client with no tracked keyword at all can't be told from a caller that never read them, so nothing is filtered):
 * with them only the ACTIVE tracked keywords' map checks count. Without that, a retired keyword's old
 * check, or the one-off brand search that find-listing stores as an ordinary map check (id "maps|find|..."), changed which businesses were
 * picked and paid for ($0.0x a profile each, every day).
 */
function viewOf(store, project, keywords = null) {
  const active = Array.isArray(keywords) && keywords.length ? new Set(keywords.filter((k) => k && k.status !== "retired" && (!k.projectId || k.projectId === project.id)).map((k) => rosterKey(k.query))) : null;
  const keep = (c) => !String(c.id ?? "").startsWith("maps|find|") && (!active || active.has(rosterKey(c.keyword)));
  const organic = store.latest(project.id, { items: 100 }).map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items }));
  const maps = store.latest(project.id, { items: 100, kind: "maps" }).filter(keep).map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items }));
  const id = identityOf(project);
  const view = maps.length ? buildCompetitorView({ organic, maps, ownDomain: id.domain, ownNames: id.names }) : null;
  return { organic, maps, id, bothKeys: new Set((view?.both ?? []).flatMap((r) => [r.cid, r.domain].filter(Boolean))) };
}

/** The paid numbers held for each business the client's tracking has read (profile, reviews, posts), with the days they were read. */
function paidMap(store, project, at) {
  const profiles = store.latestProfiles(project.id);
  const runs = store.gbpRuns(project.id);
  const cids = new Set([...Object.keys(profiles), ...Object.keys(store.reviewCounts(project.id)), ...store.postCids(project.id)]);
  const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : undefined);
  const paid = {};
  for (const cid of cids) {
    paid[cid] = {
      ...(profiles[cid] ? { profile: profiles[cid].profile, profileDay: profiles[cid].day } : {}),
      reviews: reviewStats(store.reviewsOf(project.id, cid, { limit: 1000 }), at),
      // Posts never read for this business are unknown, not "0 posts": only a posts read (or posts stored) says how many.
      ...(runs[`${cid}|posts`]?.okAt || store.postCids(project.id).includes(cid) ? { posts: postSummary(store.postsOf(project.id, cid, { limit: 200 }), at) } : {}),
      reviewsDay: day(runs[`${cid}|reviews`]?.okAt),
      postsDay: day(runs[`${cid}|posts`]?.okAt),
    };
  }
  return paid;
}

/** A client's tracked keywords out of the vault's table (all clients'), or [] when the caller has none. */
export const keywordsOf = (project, all) => (all || []).filter((k) => k && k.projectId === project.id && k.status !== "retired");

/**
 * The Business profiles comparison for a client, from the stored map checks (free) with the paid snapshots, reviews and posts
 * laid over when GBP tracking has read them: the table, the "what to fix" list, and the tracking switch's state and cost.
 * `keywords` (the client's tracked keywords) bring in the map competitors the owner chose for the main keywords.
 */
export function gbpCompare(store, project, at = Date.now(), keywords = null) {
  const { maps, id, bothKeys } = viewOf(store, project, keywords);
  const paid = paidMap(store, project, at);
  const chosen = chosenForMoney(keywords ?? []);
  const table = buildGbpTable({ checks: maps, identity: id, bothKeys, paid, chosen });
  const cfg = normalizeTracking(project.gbpTracking);
  const { businesses } = businessesFor(store, project, keywords);
  // What choosing the map competitors would make it: shown when the switch is on and reads fewer, so the owner can agree the new cost.
  const full = cfg.on ? businessesFor(store, project, keywords, { max: MAX_BUSINESSES }).businesses : businesses;
  return { asOf: at, hasMaps: maps.length > 0, table, fixes: whatToFix(table, at), tracking: cfg, trackedBusinesses: businesses, cost: trackingCost(businesses.length, cfg), runs: store.gbpRuns(project.id), mapCompetitorsChosen: chosen.length, wouldRead: { businesses: full.length, cost: trackingCost(full.length, cfg) } };
}

/**
 * The businesses a client's tracking reads, in this order: the client; the map competitors the owner chose for the main keywords
 * (each business once, however many keywords chose it); the main competitors (in BOTH the organic and the map top 10); the map
 * pack's top few. At most MAX_BUSINESSES (25), each with a cid (a listing without one cannot be read).
 */
export function businessesFor(store, project, keywords = null, { max = readCap(project.gbpTracking), list = project.gbpTracking?.list } = {}) {
  const { maps, id, bothKeys } = viewOf(store, project, keywords);
  if (!maps.length) return { businesses: [], hasMaps: false, chosen: 0, chosenTotal: 0, list: list === "chosen" ? "chosen" : "auto" };
  const chosen = chosenForMoney(keywords ?? []);
  // While the switch is ON the read stops at what the owner agreed at its second click (readCap): choosing more map competitors does
  // not spend more until the owner agrees the new cost. Asking what a switch would cost (preview) uses the full MAX_BUSINESSES.
  const chosenOnly = list === "chosen";
  const picked = selectBusinesses(collectBusinesses(maps, id), bothKeys, { max: Math.min(max, MAX_BUSINESSES), chosen, chosenOnly }).filter((b) => b.cid);
  const chosenCids = new Set(chosen.map((c) => c.cid));
  const chosenRead = picked.filter((b) => chosenCids.has(b.cid)).length;
  return {
    businesses: picked.map((b) => ({ cid: b.cid, name: b.name, isYou: b.isYou, domain: b.domain, ...(chosenCids.has(b.cid) ? { chosen: true } : {}) })),
    hasMaps: true,
    chosen: chosenRead,
    // How many were chosen in all (the ones the cap left out are the difference), and which list this is.
    chosenTotal: chosenCids.size,
    list: chosenOnly ? "chosen" : "auto",
  };
}

/**
 * The profile gap of one keyword against the map competitors the owner chose for it (docs/COMP-GAP-PLAN.md, Part G): the pure
 * `buildGap` over the stored map checks and, where GBP tracking has read them, the daily profiles, reviews and posts. Reads only.
 * Returns the gap with the rows it was built from (the job payload needs them).
 */
export function gapParts(store, project, keywords, keyword, at = Date.now()) {
  const k = (keywords || []).find((x) => x && x.projectId === project.id && x.status !== "retired" && rosterKey(x.query) === rosterKey(keyword));
  if (!k) return null;
  const { maps, id } = viewOf(store, project, keywords);
  const all = collectBusinesses(maps, id);
  const paid = paidMap(store, project, at);
  const row = (b) => withPaid(b, b.cid ? paid[b.cid] : undefined);
  const youB = all.find((b) => b.isYou) ?? null;
  const you = youB ? row(youB) : null;
  const rows = [];
  const notRead = [];
  for (const c of k.mapCompetitors ?? []) {
    const b = all.find((x) => x.cid === c.cid);
    if (b) rows.push(row(b));
    else if (paid[c.cid]?.profile) rows.push(row({ key: `cid:${c.cid}`, cid: c.cid, name: c.name, domain: c.domain ?? null, isYou: false, categories: [], mapKeywords: 0, bestMaps: null, checkedAt: 0 }));
    else notRead.push({ cid: c.cid, name: c.name });
  }
  const gap = buildGap({ keyword: k.query, you, competitors: rows, notRead, now: at });
  return { gap, you, rows, keyword: k, main: k.tier === "money", hasMaps: maps.length > 0 };
}

/** The gap a person or Jev reads, with the keyword's chosen competitors and whether GBP tracking is on. */
export function gbpGap(store, project, keywords, keyword, at = Date.now()) {
  const g = gapParts(store, project, keywords, keyword, at);
  if (!g) return null;
  return { keyword: g.keyword.query, main: g.main, hasMaps: g.hasMaps, gbpTracking: !!normalizeTracking(project.gbpTracking).on, mapCompetitors: (g.keyword.mapCompetitors ?? []).map((c) => ({ cid: c.cid, name: c.name, domain: c.domain ?? null, chosenBy: c.chosenBy, since: c.since })), fingerprint: gapFingerprint(g.gap), gap: g.gap };
}

/**
 * The `gbp_decide` jobs a client's main keywords call for (contract §14.3): one per money keyword that has chosen map competitors
 * and a known client listing, with the payload and a fingerprint that changes only when the gap's content did. Nothing here queues.
 */
export function gapJobs(store, project, keywords, { servicePages = [], at = Date.now() } = {}) {
  const out = [];
  for (const k of moneyKeywords(keywords || []).filter((x) => x.projectId === project.id && (x.mapCompetitors ?? []).length)) {
    const g = gapParts(store, project, keywords, k.query, at);
    if (!g?.you || !g.rows.length) continue;
    out.push({ keyword: k.query, fingerprint: gapFingerprint(g.gap), payload: gapJobPayload(g.gap, g.you, g.rows, servicePages) });
  }
  return out;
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
        results = await runScope({ client: project.id, feature: "gbp-read", action: "Business Profile read", label: `Business Profile ${kind}: ${project.name ?? project.id}`.slice(0, 120), source: "schedule" }, () => (kind === "profile" ? provider.info(req) : kind === "reviews" ? provider.reviews(req) : provider.posts(req)));
      } catch (e) {
        for (const b of chunk) store.markGbpRun(project.id, b.cid, kind, false, at, String(e?.message || e));
        out.failed += chunk.length;
        out.error = String(e?.message || e);
        continue;
      }
      for (const r of results) {
        const b = chunk.find((x) => x.cid === r.cid);
        if (!b) continue;
        // A profile answer with nothing in it is a failed read: stored and diffed it made a false "categories removed" event, then a false "added" one.
        const empty = r.ok && kind === "profile" && !hasProfileData(r.data);
        if (!r.ok || empty) {
          const why = empty ? "DataForSEO had no profile data for this business" : r.error;
          store.markGbpRun(project.id, b.cid, kind, false, at, why);
          out.failed++;
          out.error = why;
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

  /** What is due now for one client, and the cost of the next month. Spends nothing. `keywords`: the client's tracked keywords (the chosen map competitors are read first). */
  function plan(project, { force = false, keywords = null } = {}) {
    const cfg = normalizeTracking(project.gbpTracking);
    const { businesses, hasMaps } = businessesFor(store, project, keywords);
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
    preview(project, tracking = project.gbpTracking, keywords = null) {
      // The proposed switch decides the list and the cap (an explicit list reads at most `businesses`); asking what a switch costs otherwise uses the full 25.
      const cfg = normalizeTracking(tracking);
      const { businesses, hasMaps, chosen, chosenTotal, list } = businessesFor(store, project, keywords, { max: cfg.list === "chosen" && cfg.businesses ? cfg.businesses : MAX_BUSINESSES, list: cfg.list });
      return { hasMaps, businesses, chosen, chosenTotal, list, cost: trackingCost(businesses.length, tracking) };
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
          const pl = plan(p, { force, keywords: keywordsOf(p, tables.trackedKeyword) });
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

