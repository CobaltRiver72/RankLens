// ---------------------------------------------------------------------------
// The Business Profile extras behind Local (docs/RANKLENS-BLUEPRINT.md, Local): the five views and the paid reads under them.
//
//   spam        businesses in the client's Maps results that look fake: keyword-stuffed names, duplicates, virtual addresses. FREE: built from the
//               stored Maps checks, map grid scans and area businesses, and (free) each suspect website's page title.
//   race        the client against the top 3 on its main keywords: reviews a month, rating trend, what customers name, replies.
//   posts       the same businesses' posts a month and photos added.
//   checklist   what the top 3 have on their profile and the client's lacks, with the owner's ticks.
//   othersites  the reviews Google shows from other sites (extended_reviews).
//
// Reviews, posts and profile snapshots are the market store's gbp_* tables, shared with GBP tracking: a business either read lately is not bought
// again, and what a read here stores shows on the Business profiles tab too.
//
// MONEY: `plan()` is the price and buys nothing; `pull()` without `confirm` IS `plan()`. With `confirm` each batch is reserved through the daily
// spend ceiling BEFORE it is requested, every request goes through the spend ledger (server/dfsClient.mjs), and what each response says it cost is
// kept on the read. At the ceiling a read stops, keeps what it has and says so. Only the two monthly switches run by themselves, OFF until the owner
// turns them on with the monthly cost shown.
//
// Nothing here posts, reports or deletes anything.
// ---------------------------------------------------------------------------

import { collectBusinesses, ownCid, withPaid } from "../src/lib/gbp/compare.ts";
import { buildChecklist, factsOf } from "../src/lib/gbp/checklist.ts";
import { FEATURE_LABEL, monthlyDue, monthlyWords, normalizeSwitch, pickRivals, planOtherSites, planPosts, planReviews, usdWords, EXTRAS_FEATURES } from "../src/lib/gbp/extras.ts";
import { buildOtherSites } from "../src/lib/gbp/otherSites.ts";
import { hasProfileData } from "../src/lib/gbp/tracking.ts";
import { buildPosts } from "../src/lib/gbp/postsPhotos.ts";
import { buildRace, thingOf, unansweredOf } from "../src/lib/gbp/reviewRace.ts";
import { detectSpam, hostOf, needsSiteTitle, positionsText, reportLinks } from "../src/lib/gbp/spam.ts";
import { moneyKeywords } from "../src/lib/rank/mapCompetitors.ts";
import { runScope } from "./dfsClient.mjs";
import { identityOf, keywordsOf } from "./gbpTracker.mjs";

const DAY = 86_400_000;
const TITLE_TTL = 30 * DAY;
const TITLE_ERR_TTL = 7 * DAY;
const MAX_TITLES_PER_VIEW = 8;
const letters = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/** The page title of a site's home page, free, through the guarded fetch (no private addresses, a byte ceiling, one deadline). */
export function defaultFetchTitle() {
  return async (domain) => {
    const { safeFetch } = await import("../companion/net.mjs");
    const res = await safeFetch(`https://${domain}/`, { timeoutMs: 6000, maxBytes: 200_000, headers: { "user-agent": "Mozilla/5.0 (compatible; RankLens-title-check)", accept: "text/html" } });
    const html = typeof res.text === "function" ? await res.text() : "";
    const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    return m ? m[1].replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim() : null;
  };
}

/** DataForSEO's Business Data calls as these reads use them (the standard queue). The login is read at call time. */
export function dataforseoExtras(env = process.env) {
  const call = (name) => async (items) => {
    if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
    const m = await import("../companion/providers/dataforseo.mjs");
    return m[name](items, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD });
  };
  return { available: () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD), info: call("businessInfo"), reviews: call("businessReviews"), posts: call("businessUpdates"), extended: call("businessExtendedReviews") };
}

/**
 * @param {{
 *   store: any,                       the market store
 *   xstore: ReturnType<import("./gbpExtrasStore.mjs").createGbpExtrasStore>,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   provider: { available?: () => boolean, info(i: object[]): Promise<object[]>, reviews(i: object[]): Promise<object[]>, posts(i: object[]): Promise<object[]>, extended(i: object[]): Promise<object[]> },
 *   readProject: (id: string) => Promise<object | null>,
 *   readTables?: (names: string[]) => Promise<Record<string, object[]>>,
 *   fetchTitle?: (domain: string) => Promise<string | null>,
 *   now?: () => number,
 * }} deps
 */
export function createGbpExtras(deps) {
  const { store, xstore, spend, provider, readProject, readTables = async () => ({}), now = Date.now } = deps;
  const fetchTitle = deps.fetchTitle ?? defaultFetchTitle();
  const iso = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

  /** What every view needs to know about a client: who it is, its Maps checks, its services and cities, the rivals on its main keywords. */
  async function context(project, { cids = null } = {}) {
    const tables = await readTables(["servicePage", "trackedKeyword"]);
    const id = identityOf(project);
    const maps = store.latest(project.id, { items: 100, kind: "maps" }).map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items }));
    const keywords = keywordsOf(project, tables.trackedKeyword);
    const main = moneyKeywords(keywords).map((k) => String(k.query));
    const { rivals: picked, keywords: usedKeywords } = pickRivals(maps, id, main);
    const all = collectBusinesses(maps, id, 100);
    const you = all.find((b) => b.isYou) ?? null;
    const myCid = ownCid(maps, id);
    let rivals = picked;
    if (cids?.length) {
      rivals = cids
        .filter((c) => c && c !== myCid)
        .slice(0, 10)
        .map((cid) => {
          const b = all.find((x) => x.cid === cid);
          const p = picked.find((x) => x.cid === cid);
          return p ?? { cid, name: b?.name ?? store.latestProfiles(project.id)[cid]?.profile?.title ?? cid, domain: b?.domain ?? null, top3: 0, top10: 0, avgRank: 0, keywords: usedKeywords.length };
        });
    }
    const services = (tables.servicePage || []).filter((s) => s && s.projectId === project.id && s.name).map((s) => thingOf(String(s.name), [...(Array.isArray(s.aliases) ? s.aliases : [])]));
    const cityNames = [...new Set([...(project.cities || []), ...((project.localPlaces || []).map((p) => p?.name))].filter(Boolean).map(String))];
    return { project, id, maps, all, you, myCid, rivals, mainKeywords: main, usedKeywords, services, cities: cityNames.map((c) => thingOf(c)), tables };
  }

  /** The client and its rivals as businesses with a cid (a listing without one can't be read). */
  const peopleOf = (cx) => [...(cx.myCid ? [{ cid: cx.myCid, name: cx.you?.name ?? cx.project.business?.gmbName ?? cx.project.name, isYou: true, domain: cx.you?.domain ?? null }] : []), ...cx.rivals.map((r) => ({ cid: r.cid, name: r.name, isYou: false, domain: r.domain }))];

  // --- free views -------------------------------------------------------------------------------------------------------------------

  /** Every business the client's Maps results show, merged from the Maps checks, the map grid scans and the area businesses. */
  function collectListings(cx) {
    const by = new Map();
    const keyOf = (cid, domain, name) => (cid ? `cid:${cid}` : domain ? `d:${domain}` : `n:${letters(name)}`);
    const get = (cid, domain, name) => {
      const k = keyOf(cid, domain, name);
      let l = by.get(k);
      if (!l) by.set(k, (l = { key: k, cid: cid ?? null, name: name ?? domain ?? "", seenIn: [], positions: [] }));
      return l;
    };
    const seen = (l, s) => l.seenIn.includes(s) || l.seenIn.push(s);
    const fill = (l, o) => {
      for (const k of ["address", "phone", "domain", "category", "photos"]) if (l[k] == null && o[k] != null && o[k] !== "") l[k] = o[k];
    };
    // Maps checks: the newest check of each keyword; the place each business holds on it.
    const newest = new Map();
    for (const c of cx.maps) if (!newest.get(c.keyword) || c.checkedAt > newest.get(c.keyword).checkedAt) newest.set(c.keyword, c);
    for (const c of newest.values()) {
      for (const it of c.items) {
        if (it.type !== "maps" || (!it.cid && !it.title)) continue;
        const domain = hostOf(it.domain ?? it.url);
        const l = get(it.cid, domain, it.title);
        seen(l, "maps");
        fill(l, { address: it.address, phone: it.phone, domain, category: it.category, photos: it.totalPhotos });
        if (it.rankGroup != null && it.rankGroup <= 20 && !l.positions.some((p) => p.keyword === c.keyword)) l.positions.push({ keyword: c.keyword, rank: it.rankGroup });
      }
    }
    // Map grid scans: the newest scan of each keyword that worked; a business in the top 3 at how many points.
    const scans = new Map();
    for (const s of store.scansOf(cx.project.id, { limit: 80 })) if (["done", "partial"].includes(s.status) && !scans.has(s.keyword)) scans.set(s.keyword, s);
    for (const s of [...scans.values()].slice(0, 12)) {
      const { points, businesses } = store.scanPoints(s.id);
      const tally = new Map();
      for (const p of points) (p.top || []).slice(0, 3).forEach((k) => k && tally.set(k, (tally.get(k) ?? 0) + 1));
      const seenKeys = new Set(points.flatMap((p) => (p.top || []).filter(Boolean)));
      for (const k of seenKeys) {
        const b = businesses[k] ?? {};
        const cid = /^\d{6,}$/.test(String(k)) ? String(k) : null;
        const domain = hostOf(b.domain);
        const l = get(cid, domain, b.title);
        if (!l.name && b.title) l.name = b.title;
        seen(l, "grid");
        fill(l, { domain });
        (l.grid ||= []).push({ keyword: s.keyword, top3: tally.get(k) ?? 0, points: points.length });
      }
    }
    // Area businesses (the monthly Business Listings search, when it is on).
    for (const a of store.areaShops(cx.project.id)) {
      const l = get(a.cid, hostOf(a.domain), a.title);
      seen(l, "area");
      fill(l, { address: a.address, phone: a.phone, domain: hostOf(a.domain), category: a.category });
    }
    // Profile snapshots (GBP tracking) know a phone, a website and an address for the businesses they read.
    for (const [cid, p] of Object.entries(store.latestProfiles(cx.project.id))) {
      const l = by.get(`cid:${cid}`);
      if (l) fill(l, { address: p.profile.address, phone: p.profile.phone, domain: hostOf(p.profile.website), photos: p.profile.totalPhotos });
    }
    return [...by.values()].filter((l) => l.name);
  }

  /** The pages' titles of suspect-looking names' websites: cached (30 days), the rest fetched now (free), a few at a time. */
  async function withTitles(listings, ctx, { fetch = true } = {}) {
    const t = now();
    const need = [];
    for (const l of listings) {
      if (!l.domain) continue;
      const c = xstore.getSiteTitle(l.domain);
      if (c && t - c.fetchedAt < (c.error ? TITLE_ERR_TTL : TITLE_TTL)) {
        if (c.title) l.siteTitle = c.title;
      } else if (needsSiteTitle(l, ctx, listings)) need.push(l);
    }
    if (!fetch) return { pending: need.length };
    const batch = need.slice(0, MAX_TITLES_PER_VIEW);
    await Promise.all(
      batch.map(async (l) => {
        try {
          const title = await fetchTitle(l.domain);
          xstore.putSiteTitle(l.domain, title, title ? null : "no title");
          if (title) l.siteTitle = title;
        } catch (e) {
          xstore.putSiteTitle(l.domain, null, String(e?.message || e));
        }
      }),
    );
    return { pending: Math.max(0, need.length - batch.length) };
  }

  async function spamView(project, { titles = true } = {}) {
    const cx = await context(project);
    const listings = collectListings(cx);
    const sctx = { ownCid: cx.myCid, ownDomain: cx.id.domain, services: cx.services.map((s) => s.name), cities: cx.cities.map((c) => c.name) };
    const { pending } = await withTitles(listings, sctx, { fetch: titles });
    const r = detectSpam(listings, sctx);
    const marks = xstore.marksOf(project.id);
    const out = r.findings.map((f) => {
      const l = f.listing;
      const m = (l.cid && marks.get(l.cid)) || null;
      return {
        key: l.key,
        cid: l.cid,
        name: l.name,
        address: l.address ?? null,
        phone: l.phone ?? null,
        domain: l.domain ?? null,
        category: l.category ?? null,
        photos: l.photos ?? null,
        siteTitle: l.siteTitle ?? null,
        level: f.level,
        flags: f.flags,
        positions: [...l.positions].sort((a, b) => a.rank - b.rank),
        positionsText: positionsText(l),
        grid: l.grid ?? [],
        seenIn: l.seenIn,
        links: reportLinks(l),
        notSpam: m ? { at: m.at, note: m.note, by: m.by } : null,
      };
    });
    const open = out.filter((f) => !f.notSpam);
    return {
      asOf: now(),
      hasMaps: cx.maps.length > 0,
      checked: r.checked,
      sources: { maps: listings.filter((l) => l.seenIn.includes("maps")).length, grid: listings.filter((l) => l.seenIn.includes("grid")).length, area: listings.filter((l) => l.seenIn.includes("area")).length },
      titlesPending: pending,
      counts: { likely: open.filter((f) => f.level === "likely").length, possible: open.filter((f) => f.level === "possible").length, markedNotSpam: out.length - open.length },
      findings: out,
      markedLog: xstore.markLog(project.id, 50),
    };
  }

  /** What is known about each business before a read: stored counts, last reads (by anything), the 12-month history bought. */
  function readStates(cx, people) {
    const runs = store.gbpRuns(cx.project.id);
    const counts = store.reviewCounts(cx.project.id);
    const profiles = store.latestProfiles(cx.project.id);
    const bfR = xstore.backfilled(cx.project.id, "reviews", "reviews");
    const bfP = xstore.backfilled(cx.project.id, "posts", "posts");
    return people.map((p) => {
      const b = cx.all.find((x) => x.cid === p.cid);
      const stored = counts[p.cid] ?? 0;
      const rv = stored ? store.reviewsOf(cx.project.id, p.cid, { limit: 4000 }) : [];
      const dated = rv.map((r) => r.at).filter((v) => v != null);
      return {
        cid: p.cid,
        name: p.name,
        isYou: p.isYou,
        reviewsTotal: profiles[p.cid]?.profile.reviews ?? b?.reviews ?? null,
        stored,
        oldestReviewAt: dated.length ? Math.min(...dated) : null,
        reviewsAt: runs[`${p.cid}|reviews`]?.okAt ?? null,
        profileAt: runs[`${p.cid}|profile`]?.okAt ?? null,
        postsAt: runs[`${p.cid}|posts`]?.okAt ?? null,
        reviewsBackfilled: bfR.has(p.cid),
        postsBackfilled: bfP.has(p.cid),
      };
    });
  }

  /** The two monthly switches of a client with what each costs a month, when it last read, and what it spent this month. */
  async function switches(project, cx = null) {
    const c = cx ?? (await context(project));
    const people = peopleOf(c);
    const states = readStates(c, people);
    const t = now();
    const out = {};
    for (const f of EXTRAS_FEATURES) {
      const sw = normalizeSwitch({ ...xstore.getSwitch(project.id, f) });
      const pl = f === "reviews" ? planReviews(states, t) : planPosts(states, t);
      const runs = xstore.lastRuns(project.id, f);
      const pass = xstore.lastPass(project.id, f);
      out[f] = { feature: f, label: FEATURE_LABEL[f], ...sw, businesses: people.length, monthlyUsd: pl.monthlyUsd, firstExtraUsd: pl.firstExtraUsd, nextReadUsd: pl.usd, costWords: monthlyWords(pl), lastOkAt: runs.okAt, lastFailAt: runs.failAt, due: monthlyDue({ on: sw.on, lastOkAt: pass.okAt, lastFailAt: pass.failAt, failedInARow: pass.failedInARow }, t) };
    }
    return { switches: out, spentThisMonthUsd: xstore.spentIn(project.id, new Date(t).toISOString().slice(0, 7)) };
  }

  async function raceView(project, { cids = null } = {}) {
    const cx = await context(project, { cids });
    const people = peopleOf(cx);
    const profiles = store.latestProfiles(project.id);
    const runs = store.gbpRuns(project.id);
    const inputs = people.map((p) => {
      const b = cx.all.find((x) => x.cid === p.cid);
      return { cid: p.cid, name: p.name, isYou: p.isYou, reviews: store.reviewsOf(project.id, p.cid, { limit: 4000 }), total: profiles[p.cid]?.profile.reviews ?? b?.reviews ?? null, rating: profiles[p.cid]?.profile.rating ?? b?.rating ?? null, readOn: iso(runs[`${p.cid}|reviews`]?.okAt) };
    });
    const v = buildRace(inputs, { now: now(), services: cx.services, cities: cx.cities });
    const drafts = xstore.draftsOf(project.id);
    const mine = people.find((p) => p.isYou);
    const unanswered = mine ? unansweredOf(store.reviewsOf(project.id, mine.cid, { limit: 4000 }), 10).map((r) => ({ reviewId: r.reviewId, rating: r.rating, text: r.text, at: r.at, reviewer: r.reviewer, draft: drafts.get(r.reviewId) ?? null })) : [];
    const states = readStates(cx, people);
    const plan = planReviews(states, now());
    const sw = await switches(project, cx);
    return {
      asOf: now(),
      hasMaps: cx.maps.length > 0,
      mainKeywords: cx.usedKeywords,
      mainKeywordsSet: cx.mainKeywords.length > 0,
      rivals: cx.rivals.map((r) => ({ cid: r.cid, name: r.name, domain: r.domain, top3: r.top3, top10: r.top10, of: r.keywords, avgRank: r.avgRank })),
      you: v.you,
      rivalRows: v.rivals,
      months: v.months,
      lines: v.lines,
      gaps: v.gaps,
      unanswered,
      servicesChecked: cx.services.map((s) => s.name),
      citiesChecked: cx.cities.map((c) => c.name),
      plan,
      switch: sw.switches.reviews,
      spentThisMonthUsd: sw.spentThisMonthUsd,
      notRead: v.rivals.filter((r) => r.stored === 0).map((r) => ({ cid: r.cid, name: r.name })),
    };
  }

  async function postsView(project) {
    const cx = await context(project);
    const people = peopleOf(cx);
    const runs = store.gbpRuns(project.id);
    const postCids = new Set(store.postCids(project.id));
    const inputs = people.map((p) => {
      const b = cx.all.find((x) => x.cid === p.cid);
      const snaps = store.profileHistory(project.id, p.cid, { limit: 400 });
      const series = snaps.filter((s) => s.profile?.totalPhotos != null).map((s) => ({ at: s.at, photos: s.profile.totalPhotos }));
      // The Google Maps check's own photo count is a reading too, when it is newer than the last snapshot.
      if (b?.photos != null && b.checkedAt && (!series.length || b.checkedAt > series[series.length - 1].at)) series.push({ at: b.checkedAt, photos: b.photos });
      return { cid: p.cid, name: p.name, isYou: p.isYou, posts: store.postsOf(project.id, p.cid, { limit: 200 }), postsRead: !!runs[`${p.cid}|posts`]?.okAt || postCids.has(p.cid), postsReadOn: iso(runs[`${p.cid}|posts`]?.okAt), photoSeries: series };
    });
    const v = buildPosts(inputs, now());
    const states = readStates(cx, people);
    const plan = planPosts(states, now());
    const sw = await switches(project, cx);
    return { asOf: now(), hasMaps: cx.maps.length > 0, mainKeywords: cx.usedKeywords, rivals: cx.rivals.map((r) => ({ cid: r.cid, name: r.name, domain: r.domain, top3: r.top3, of: r.keywords })), you: v.you, rivalRows: v.rivals, months: v.months, lines: v.lines, plan, switch: sw.switches.posts, spentThisMonthUsd: sw.spentThisMonthUsd };
  }

  async function checklistView(project) {
    const cx = await context(project);
    const profiles = store.latestProfiles(project.id);
    const rowOf = (p) => {
      const b = cx.all.find((x) => x.cid === p.cid) ?? { key: `cid:${p.cid}`, cid: p.cid, name: p.name, domain: p.domain ?? null, isYou: !!p.isYou, categories: [], mapKeywords: 0, bestMaps: null, checkedAt: 0 };
      const pr = profiles[p.cid];
      const row = withPaid({ ...b, isYou: !!p.isYou }, pr ? { profile: pr.profile, profileDay: pr.day } : undefined);
      return factsOf(row, pr?.profile ?? null);
    };
    const people = peopleOf(cx);
    const you = people.find((p) => p.isYou);
    const rivals = people.filter((p) => !p.isYou);
    const list = buildChecklist({ you: you ? rowOf(you) : null, rivals: rivals.map(rowOf), ticks: xstore.ticksOf(project.id) });
    // The profiles of the top 3 that were never read: the checklist is thinner for them, and says which.
    const unread = rivals.filter((r) => !profiles[r.cid]).map((r) => ({ cid: r.cid, name: r.name }));
    return { asOf: now(), hasMaps: cx.maps.length > 0, mainKeywords: cx.usedKeywords, ...list, notRead: unread, rivalLinks: rivals.map((r) => ({ cid: r.cid, name: r.name, listing: `https://www.google.com/maps?cid=${encodeURIComponent(r.cid)}` })), plan: planPosts(readStates(cx, people), now()) };
  }

  async function otherSitesView(project) {
    const cx = await context(project);
    const people = peopleOf(cx);
    const at = xstore.extReadAt(project.id);
    const inputs = people.map((p) => ({ cid: p.cid, name: p.name, isYou: p.isYou, readAt: at[p.cid] ?? null, reviews: xstore.extReviewsOf(project.id, p.cid) }));
    const v = buildOtherSites(inputs);
    const plan = planOtherSites(readStates(cx, people));
    return { asOf: now(), hasMaps: cx.maps.length > 0, mainKeywords: cx.usedKeywords, ...v, plan };
  }

  // --- plans and paid reads ---------------------------------------------------------------------------------------------------------

  const FEATURES = ["reviews", "posts", "other-sites"];
  const hasKey = () => provider.available?.() !== false;
  const noKey = "No DataForSEO key on this server (Imports → API connections), so nothing can be read.";

  /** What a read would be and cost. Free: nothing is called, nothing is written. */
  async function plan(project, feature, { cids = null } = {}) {
    if (!FEATURES.includes(feature)) throw Object.assign(new Error(`feature must be one of ${FEATURES.join(", ")}`), { status: 400 });
    const cx = await context(project, { cids });
    const people = peopleOf(cx);
    const states = readStates(cx, people);
    const t = now();
    const p = feature === "reviews" ? planReviews(states, t) : feature === "posts" ? planPosts(states, t) : planOtherSites(states);
    const missing = !cx.maps.length ? "No Google Maps checks are stored for this client yet, so there is nobody to compare it with. Switch on Google Maps rank in SERP Tracker → Tracking setup first." : !cx.myCid ? "The client's own listing isn't in the stored Maps checks yet." : !cx.rivals.length ? "No other business holds the top of the client's Maps results yet." : null;
    return { ...p, client: project.id, clientName: project.name ?? project.id, keyOnServer: hasKey(), blocked: missing, mainKeywords: cx.usedKeywords, businessesList: people.map((x) => ({ cid: x.cid, name: x.name, isYou: x.isYou })), costWords: usdWords(p.usd) };
  }

  /** Reads in flight (client|feature): a person and the monthly pass never buy the same thing twice. */
  const reading = new Set();

  async function pull(project, feature, { confirm = false, trigger = "person", cids = null } = {}) {
    const pl = await plan(project, feature, { cids });
    if (!confirm) return { ok: true, dryRun: true, wrote: false, ...pl };
    if (!pl.keyOnServer) return { ok: false, code: "no-key", message: noKey, dryRun: false, wrote: false, ...pl };
    if (pl.blocked) return { ok: false, code: "blocked", message: pl.blocked, dryRun: false, wrote: false, ...pl };
    const key = `${project.id}|${feature}`;
    if (reading.has(key)) return { ok: false, code: "busy", message: "A read of this for this client is already running.", dryRun: false, wrote: false, ...pl };
    reading.add(key);
    try {
      return await run(project, feature, pl, trigger);
    } finally {
      reading.delete(key);
    }
  }

  async function run(project, feature, pl, trigger) {
    const at = now();
    const label = FEATURE_LABEL[feature];
    const toRead = pl.items.filter((i) => i.action === "read");
    const done = [];
    let stopped = null;
    let spent = 0;
    const batch = async (kind, picks, call, store1) => {
      if (!picks.length || stopped) return;
      const cost = picks.reduce((n, p) => n + p.read.usd, 0);
      const verdict = await spend.reserve({ dataforseoUsd: +cost.toFixed(6) });
      if (!verdict.ok) {
        stopped = verdict.reason || "the daily DataForSEO spend ceiling";
        return;
      }
      const req = picks.map((p) => ({ id: p.item.cid, cid: p.item.cid, ...(p.read.depth ? { depth: p.read.depth } : {}) }));
      let results;
      try {
        results = await runScope({ client: project.id, feature: "gbp-read", action: label, label: `${label}: ${project.name ?? project.id}`.slice(0, 120), source: trigger === "schedule" ? "schedule" : "person" }, () => call(req));
      } catch (e) {
        for (const p of picks) xstore.addRead({ client: project.id, feature, cid: p.item.cid, kind, depth: p.read.depth ?? null, status: "failed", note: String(e?.message || e), trigger, at });
        done.push(...picks.map((p) => ({ cid: p.item.cid, name: p.item.name, kind, ok: false, error: String(e?.message || e) })));
        return;
      }
      for (const p of picks) {
        const r = results.find((x) => x.cid === p.item.cid);
        // An empty profile answer is a failed read, not a profile ({ cid } stored and diffed made false "categories removed" events).
        const empty = !!r?.ok && kind === "profile" && !hasProfileData(r.data);
        if (!r || !r.ok || empty) {
          const why = empty ? "DataForSEO had no profile data for this business" : r?.error || "no answer";
          xstore.addRead({ client: project.id, feature, cid: p.item.cid, kind, depth: p.read.depth ?? null, status: "failed", note: why, trigger, at });
          if (kind !== "other-sites") store.markGbpRun(project.id, p.item.cid, kind === "reviews" ? "reviews" : kind, false, at, why);
          done.push({ cid: p.item.cid, name: p.item.name, kind, ok: false, error: why });
          continue;
        }
        // The response's own cost when DataForSEO gave one, else the list price.
        const usd = typeof r.costUsd === "number" ? r.costUsd : p.read.usd;
        spent += usd;
        const stored = store1(p.item, r.data);
        if (kind !== "other-sites") store.markGbpRun(project.id, p.item.cid, kind, true, at);
        xstore.addRead({ client: project.id, feature, cid: p.item.cid, kind, depth: p.read.depth ?? null, usd, first: !!p.read.first, status: "ok", trigger, at });
        done.push({ cid: p.item.cid, name: p.item.name, kind, ok: true, stored, usd });
      }
    };
    const pick = (kind) => toRead.flatMap((item) => item.reads.filter((r) => r.kind === kind).map((read) => ({ item, read })));
    if (feature === "reviews") {
      await batch("reviews", pick("reviews"), (req) => provider.reviews(req), (item, data) => store.addReviews(project.id, item.cid, data ?? [], at).added);
    } else if (feature === "posts") {
      await batch("profile", pick("profile"), (req) => provider.info(req), (item, data) => (store.putProfile(project.id, item.cid, at, { ...(data ?? {}), cid: item.cid }), 1));
      await batch("posts", pick("posts"), (req) => provider.posts(req), (item, data) => store.addPosts(project.id, item.cid, data ?? [], at).fresh.length);
    } else {
      await batch("other-sites", pick("other-sites"), (req) => provider.extended(req), (item, data) => xstore.addExtReviews(project.id, item.cid, data ?? [], at));
    }
    // The pass itself is written down once, as the whole pass: ok only when every business of every batch was read, failed when any batch failed or was
    // stopped at the spend ceiling or only SOME businesses answered. Whether the month's pass is due reads these (xstore.lastPass), not the per-business
    // rows: the profile batch's ok rows made a pass whose posts batch failed look done, and nothing was tried again for 29 days. A failed pass is tried
    // again after a day, and only the businesses not read lately are bought. A pass that found everything fresh still counts (not tried every hour).
    if (feature !== "other-sites") {
      const bad = done.filter((d) => !d.ok);
      const why = stopped ? `stopped: ${stopped}` : bad.length ? `${bad.length} of ${done.length} reads failed: ${bad[0].error}` : done.length ? null : "everything was read lately";
      xstore.addRead({ client: project.id, feature, cid: "*", kind: "pass", usd: 0, status: stopped || bad.length ? "failed" : "ok", note: why, trigger, at: Math.max(at, now()) });
    }
    const okN = done.filter((d) => d.ok).length;
    return { ok: !stopped || okN > 0, code: stopped ? "spend-ceiling" : undefined, stopped: stopped ?? undefined, message: stopped ? `Stopped: ${stopped}. What was read so far is kept.` : undefined, dryRun: false, wrote: okN > 0, ...pl, reads: done, spentUsd: +spent.toFixed(6) };
  }

  /** Turn a monthly switch on or off. On without `confirm` is only the monthly price: nothing is written. */
  async function setSwitch(project, feature, { on, confirm = false }) {
    if (!EXTRAS_FEATURES.includes(feature)) throw Object.assign(new Error(`feature must be one of ${EXTRAS_FEATURES.join(", ")}`), { status: 400 });
    const sw = await switches(project);
    const cur = sw.switches[feature];
    if (!on) return { ok: true, wrote: true, switch: normalizeSwitch(xstore.setSwitch(project.id, feature, { on: false })), monthlyUsd: cur.monthlyUsd };
    const pl = await plan(project, feature);
    const base = { feature, label: FEATURE_LABEL[feature], businesses: pl.businesses, monthlyUsd: pl.monthlyUsd, firstExtraUsd: pl.firstExtraUsd, nextReadUsd: pl.usd, costWords: monthlyWords(pl), keyOnServer: pl.keyOnServer, blocked: pl.blocked };
    if (!confirm) return { ok: true, dryRun: true, wrote: false, switch: { on: cur.on, since: cur.since }, ...base };
    if (!pl.keyOnServer) return { ok: false, code: "no-key", message: noKey, wrote: false, ...base };
    if (pl.blocked) return { ok: false, code: "blocked", message: pl.blocked, wrote: false, ...base };
    return { ok: true, wrote: true, switch: normalizeSwitch(xstore.setSwitch(project.id, feature, { on: true })), ...base };
  }

  return { context, spamView, raceView, postsView, checklistView, otherSitesView, switches, plan, pull, setSwitch, xstore, readStates, peopleOf, reading };
}
