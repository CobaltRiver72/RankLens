// Phase L1, GBP intelligence (docs/LOCAL-AND-AI-PLAN.md): the free comparison from the map checks, the plain "what to fix" list,
// the paid reads behind a per-client switch that is OFF (cost shown, spend guard first, a failed read waits a day), the changes
// they find. Throwaway data only: a fake DataForSEO (fetch), a fake spend ceiling, a fake provider. No paid call is made.
// Run: node test/gbp_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compactHours, parseBusinessInfo, parseReviews, parsePosts, parseDfsTime, businessReviews, businessInfo, businessUpdates } from "../companion/providers/dataforseo.mjs";
import { buildGbpTable, collectBusinesses, hoursSummary, selectBusinesses, trailing, whatToFix } from "../src/lib/gbp/compare.ts";
import { DEFAULT_TRACKING, diffProfiles, isDue, normalizeTracking, postChange, postSummary, reviewStats, trackingCost } from "../src/lib/gbp/tracking.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGbpTracker, gbpCompare, businessesFor } from "../server/gbpTracker.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-10-06T12:00:00Z");
const NAPLES = "Naples,Florida,United States";

// --- the hours, as Google gives them ----------------------------------------------------------------------------
{
  const wh = compactHours({ timetable: { monday: [{ open: { hour: 8, minute: 0 }, close: { hour: 17, minute: 30 } }], tuesday: [{ open: { hour: 8 }, close: { hour: 17 } }], saturday: [{ open: { hour: 22 }, close: { hour: 2 } }], sunday: null } });
  assert.deepEqual(wh.mon, [[480, 1050]]);
  assert.deepEqual(wh.sat, [[1320, 1440]], "past midnight is cut at midnight");
  assert.deepEqual(wh.sun, [], "closed");
  assert.equal(compactHours(null), null);
  assert.equal(compactHours({}), null);
  assert.deepEqual(hoursSummary({ mon: [[480, 1050]], tue: [[480, 1020]], sun: [] }), { hoursPerWeek: 18.5, openDays: 2 });
  assert.equal(hoursSummary(null), null);
  assert.equal(parseDfsTime("2026-10-01 12:00:00 +00:00"), Date.parse("2026-10-01T12:00:00Z"));
  assert.equal(parseDfsTime("2026-10-01 12:00:00 -04:00"), Date.parse("2026-10-01T16:00:00Z"));
  assert.equal(parseDfsTime("soon"), null);
  ok("opening hours: compacted, weekly hours and days open read back; Google's timestamps parsed");
}

// --- the free comparison: built from the map checks -------------------------------------------------------------
const biz = (rank, title, cid, extra = {}) => ({ type: "maps", rankGroup: rank, title, cid, ...extra });
const FULL = (cats, photos, reviews = 100, rating = 4.8, hours = { mon: [[480, 1020]], tue: [[480, 1020]], wed: [[480, 1020]], thu: [[480, 1020]], fri: [[480, 1020]] }) => ({ additionalCategories: cats, totalPhotos: photos, isClaimed: true, ratingValue: rating, ratingVotes: reviews, workHours: hours, category: "Auto detailing service" });
const checks = [
  {
    keyword: "auto detailing naples",
    checkedAt: NOW - DAY,
    items: [
      biz(1, "Detail Pros", "d1", { domain: "detailpros.invalid", ...FULL(["Paint protection film service", "Car wash"], 120, 210) }),
      biz(2, "Naples Auto Spa", "d2", { domain: "autospa.invalid", ...FULL(["Paint protection film service", "Window tinting service"], 90, 180) }),
      biz(3, "So Fresh Test Detailers", "me", { domain: "sofresh.invalid", ...FULL(["Car wash"], 12, 60, 4.5, { mon: [[600, 840]] }) }),
      biz(4, "Garage Guy", "g1", FULL(["Paint protection film service"], 60, 140)),
      biz(5, "Coast Coatings", "c1", { domain: "coast.invalid", ...FULL(["Paint protection film service", "Car wash"], 80, 150) }),
      biz(6, "Far Away Detail", "f1", { domain: "far.invalid", ...FULL([], 5, 20) }),
    ],
  },
  { keyword: "ceramic coating naples", checkedAt: NOW - 2 * DAY, items: [biz(1, "Detail Pros", "d1", { domain: "detailpros.invalid" }), biz(2, "So Fresh Test Detailers", "me", { domain: "sofresh.invalid" }), biz(3, "Naples Auto Spa", "d2", { domain: "autospa.invalid" })] },
];
const identity = { domain: "sofresh.invalid", names: ["So Fresh Test Detailers"] };
{
  const all = collectBusinesses(checks, identity);
  const me = all.find((b) => b.isYou);
  assert.equal(me.cid, "me");
  assert.equal(me.mapKeywords, 2);
  assert.equal(me.bestMaps, 2, "its best map position across keywords");
  assert.equal(me.photos, 12);
  assert.equal(me.hoursPerWeek, 4);
  assert.equal(all.find((b) => b.cid === "d1").mapKeywords, 2);
  assert.equal(all.filter((b) => b.isYou).length, 1);
  // A listing with no website is the client's only when its name IS the client's.
  const noSite = collectBusinesses([{ keyword: "k", checkedAt: 1, items: [biz(1, "So Fresh Test Detailers Naples", "x1"), biz(2, "So Fresh Test Detailers", "x2")] }], identity);
  assert.deepEqual(noSite.filter((b) => b.isYou).map((b) => b.cid), ["x2"], "a competitor whose name merely contains the client's is not the client");
  assert.equal(collectBusinesses(checks, { cid: "d2" }).find((b) => b.isYou).name, "Naples Auto Spa", "found by cid");
  // A sister branch on the same website is not the client when both listing ids are known and differ.
  const sister = collectBusinesses([{ keyword: "k", checkedAt: 1, items: [biz(1, "So Fresh Bonita", "branch2", { domain: "sofresh.invalid" }), biz(2, "So Fresh Test Detailers", "me", { domain: "sofresh.invalid" })] }], { ...identity, cid: "me" });
  assert.deepEqual(sister.filter((b) => b.isYou).map((b) => b.cid), ["me"], "the sister branch with the same website is not the client");
  // Who is compared: you, the main competitors (both lists), then the map pack's top few.
  const sel = selectBusinesses(all, new Set(["detailpros.invalid", "g1"]), { extra: 1, max: 10 });
  assert.deepEqual(sel.map((b) => b.cid), ["me", "d1", "g1", "d2"], "you; the 'both' ones (a business with no website by its cid); then the busiest map business");
  assert.equal(selectBusinesses(all, new Set(), { extra: 0 }).map((b) => b.cid).join(), "me");
  ok("the free table: who is in the map pack with which categories, rating, photos, hours; you found by cid/website/exact name; main competitors first");
}
{
  const t = buildGbpTable({ checks, identity, bothKeys: new Set(["detailpros.invalid", "autospa.invalid", "coast.invalid"]) });
  assert.equal(t.you.cid, "me");
  assert.equal(t.competitors.length, 5, "the three main competitors, then the map pack's other businesses (up to 5 more)");
  assert.deepEqual(t.competitors.slice(0, 3).map((c) => c.cid).sort(), ["c1", "d1", "d2"], "the main competitors come first");
  assert.equal(t.hasPaid, false);
  assert.equal(t.checkedAt, NOW - DAY);
  assert.ok(t.trails.reviews && t.trails.photos && t.trails.hours && t.trails.categories, "you trail most competitors on reviews, photos, hours and the number of categories");
  assert.ok(!t.trails.claimed);
  assert.equal(trailing(null, []).rating, undefined);
  assert.deepEqual(trailing(t.you, [t.competitors[0]]), { }, "one competitor is not 'most'");
  const fix = whatToFix(t, NOW);
  const ids = fix.map((f) => f.id);
  assert.ok(ids.includes("category:paint protection film service"), "4 of 4 competitors list PPF; you don't");
  assert.match(fix.find((f) => f.id === "category:paint protection film service").text, /^\d+ of \d+ competitors list "Paint protection film service" as a category; you don't\.$/);
  assert.match(fix.find((f) => f.id === "category:paint protection film service").evidence[0], /Listed by Detail Pros/);
  assert.ok(ids.includes("reviews:total") && ids.includes("photos") && ids.includes("rating"), "reviews, photos and rating trail");
  assert.match(fix.find((f) => f.id === "reviews:total").text, /^Competitors have about \d+ reviews; you have 60\.$/);
  assert.ok(ids.includes("hours:short"));
  assert.equal(fix[0].severity, "high", "worst first");
  assert.ok(!ids.includes("reviews:pace") && !ids.includes("posts") && !ids.includes("reviews:unanswered"), "the paid items need tracking: none are made up without it");
  assert.deepEqual(whatToFix({ ...t, competitors: [] }, NOW), [], "nothing to compare with: nothing said");
  ok("what to fix: plain items with their evidence (a category 4 of 4 competitors list, reviews, photos, hours), worst first, none invented without data");
}

// --- the paid part's numbers: cost, due, stats, changes -----------------------------------------------------------
{
  assert.deepEqual(normalizeTracking(undefined), { on: false, reviews: true, posts: true, backfill: false });
  assert.equal(DEFAULT_TRACKING.on, false, "OFF until switched on");
  const c = trackingCost(6, { on: true });
  assert.equal(c.profilesUsd, 0.27, "the plan's $0.27 a month for six businesses, daily");
  assert.ok(c.reviewsUsd >= 0.03 && c.reviewsUsd <= 0.06, `reviews weekly ≈ $0.05 (${c.reviewsUsd})`);
  assert.ok(c.postsUsd >= 0.05 && c.postsUsd <= 0.07, `posts weekly ≈ $0.06 (${c.postsUsd})`);
  assert.equal(c.usd, +(c.profilesUsd + c.reviewsUsd + c.postsUsd).toFixed(6));
  assert.equal(c.backfillUsd, 0, "no backfill unless asked");
  assert.equal(trackingCost(6, { on: true, backfill: true }).backfillUsd, 0.09, "the one-off read of the last 200 reviews of each business, shown separately");
  assert.equal(trackingCost(6, { on: true, reviews: false, posts: false }).usd, 0.27);
  assert.equal(trackingCost(99, { on: true }).businesses, 25, "at most 25 businesses (10 before the map competitors were chosen)");
  assert.equal(trackingCost(0, { on: true }).usd, 0);
  assert.equal(isDue(null, "profile", NOW), true);
  assert.equal(isDue(NOW - 23.5 * 3_600_000, "profile", NOW), true, "a daily read does not drift a day later");
  assert.equal(isDue(NOW - 12 * 3_600_000, "profile", NOW), false);
  assert.equal(isDue(NOW - 3 * DAY, "reviews", NOW), false);
  assert.equal(isDue(NOW - 7 * DAY, "reviews", NOW), true);

  const R = (id, ago, reply = null) => ({ reviewId: id, rating: 5, text: "t", at: NOW - ago * DAY, reviewer: "x", ownerAnswer: reply == null ? null : "thanks", ownerAt: reply == null ? null : NOW - ago * DAY + reply * 3_600_000 });
  const st = reviewStats([R("a", 2, 4), R("b", 10), R("c", 40, 10), R("d", 100, 30)], NOW);
  assert.deepEqual([st.stored, st.last30, st.last90, st.unanswered], [4, 2, 3, 1]);
  assert.equal(st.replyRate, 0.75);
  assert.equal(st.medianReplyHours, 10);
  assert.equal(st.newestAt, NOW - 2 * DAY);
  assert.equal(st.byMonth.length >= 2, true);
  assert.equal(reviewStats([], NOW).replyRate, null);
  assert.deepEqual(postSummary([{ at: NOW - DAY }, { at: NOW - 50 * DAY }, { at: null }], NOW), { last30: 1, newestAt: NOW - DAY, stored: 3 });

  const p0 = { cid: "d1", title: "Detail Pros", category: "Auto detailing service", additionalCategories: ["Car wash"], rating: 4.9, reviews: 200, totalPhotos: 100, isClaimed: true, workHours: { mon: [[480, 1020]] } };
  assert.deepEqual(diffProfiles(null, p0), [], "the first snapshot is a baseline, not a change");
  assert.deepEqual(diffProfiles(p0, { ...p0 }), []);
  const ch = diffProfiles(p0, { ...p0, category: "Car detailer", additionalCategories: ["Window tinting service"], rating: 4.6, reviews: 207, totalPhotos: 125, isClaimed: false, workHours: { mon: [[540, 1020]] }, title: "Detail Pros Naples" }, { you: false });
  const kinds = ch.map((c) => c.kind);
  assert.deepEqual(kinds.sort(), ["gbp_category", "gbp_category", "gbp_category", "gbp_claimed", "gbp_hours", "gbp_name", "gbp_photos", "gbp_rating", "gbp_reviews"].sort());
  assert.ok(ch.some((c) => /changed its main category from "Auto detailing service" to "Car detailer"/.test(c.summary)));
  assert.ok(ch.some((c) => /added a category: "Window tinting service"/.test(c.summary)) && ch.some((c) => /removed a category: "Car wash"/.test(c.summary)));
  assert.equal(ch.find((c) => c.kind === "gbp_rating").severity, "info", "a competitor's rating drop is information");
  assert.equal(diffProfiles(p0, { ...p0, rating: 4.6 }, { you: true })[0].severity, "high", "the client's own drop is not");
  assert.deepEqual(diffProfiles(p0, { ...p0, rating: 4.8, totalPhotos: 104 }), [], "small moves are quiet");
  assert.equal(postChange("X", []), null);
  assert.match(postChange("X", [{ text: "Winter special" }]).summary, /^X posted once: “Winter special”$/);
  ok("tracking numbers: $0.27 + ≈$0.05 + ≈$0.06 a month for six businesses; due times; review velocity and reply rate; what changed between snapshots");
}

// --- the provider: Business Data tasks, and reading what comes back -----------------------------------------------
const realFetch = globalThis.fetch;
function fakeBusinessData() {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, method: init?.method, body });
    if (/\/business_data\/google\/(my_business_info|reviews|my_business_updates)\/task_post$/.test(u)) return Response.json({ status_code: 20000, tasks: body.map((_, i) => ({ id: `B${calls.length}x${i}`, status_code: 20100 })) });
    const m = /\/business_data\/google\/(my_business_info|reviews|my_business_updates)\/task_get\/(B\d+x\d+)$/.exec(u);
    if (m) {
      const fam = m[1];
      const items =
        fam === "my_business_info"
          ? [{ type: "google_business_info", title: "Detail Pros", cid: "d1", category: "Auto detailing service", additional_categories: ["Car wash"], rating: { value: 4.9, votes_count: 207 }, rating_distribution: { 1: 3, 5: 190 }, total_photos: 125, is_claimed: true, work_time: { work_hours: { timetable: { monday: [{ open: { hour: 8 }, close: { hour: 17 } }] } } }, place_topics: { "ceramic coating": 14, wax: 5 }, attributes: { available_attributes: { amenities: ["Wi-Fi"] } } }]
          : fam === "reviews"
            ? [
                { type: "google_reviews_search", review_id: "r1", rating: { value: 5 }, review_text: "Great", timestamp: "2026-10-04 10:00:00 +00:00", profile_name: "Ann", owner_answer: "Thank you", owner_timestamp: "2026-10-04 15:00:00 +00:00", review_highlights: ["ceramic"] },
                { type: "google_reviews_search", review_id: "r2", rating: { value: 3 }, review_text: "Ok", timestamp: "2026-10-01 10:00:00 +00:00", profile_name: "Bob" },
              ]
            : [{ type: "google_business_update", post_text: "Winter special", timestamp: "2026-10-03 09:00:00 +00:00", url: "https://p/1" }];
      return Response.json({ status_code: 20000, tasks: [{ id: m[2], status_code: 20000, data: {}, result: [{ check_url: "https://www.google.com/maps/place/?cid=1", items }] }] });
    }
    return Response.json({ status_code: 40400, status_message: `unexpected ${u}` }, { status: 404 });
  };
  return calls;
}
{
  const calls = fakeBusinessData();
  try {
    const [inf] = await businessInfo([{ id: "d1", cid: "d1" }], { login: "l", password: "p" });
    assert.ok(inf.ok, inf.error);
    assert.equal(calls[0].url, "https://api.dataforseo.com/v3/business_data/google/my_business_info/task_post");
    assert.deepEqual(calls[0].body, [{ keyword: "cid:d1", location_code: 2840, language_code: "en" }], "a business is asked for by its Google cid");
    assert.equal(inf.data.title, "Detail Pros");
    assert.deepEqual(inf.data.additionalCategories, ["Car wash"]);
    assert.deepEqual([inf.data.rating, inf.data.reviews, inf.data.totalPhotos, inf.data.isClaimed], [4.9, 207, 125, true]);
    assert.deepEqual(inf.data.workHours.mon, [[480, 1020]]);
    assert.deepEqual(inf.data.topics, [{ topic: "ceramic coating", count: 14 }, { topic: "wax", count: 5 }]);
    assert.deepEqual(inf.data.attributes.available, ["Wi-Fi"]);
    const [rv] = await businessReviews([{ id: "d1", cid: "d1", depth: 200 }], { login: "l", password: "p" });
    const post = calls.filter((c) => c.url.endsWith("/reviews/task_post"))[0];
    assert.deepEqual(post.body, [{ keyword: "cid:d1", location_code: 2840, language_code: "en", depth: 200, sort_by: "newest" }], "newest first, the depth asked for");
    assert.deepEqual(rv.data.map((r) => [r.reviewId, r.rating, !!r.ownerAnswer]), [["r1", 5, true], ["r2", 3, false]]);
    assert.equal(rv.data[0].ownerAt - rv.data[0].at, 5 * 3_600_000);
    const [up] = await businessUpdates([{ id: "d1", cid: "d1" }], { login: "l", password: "p" });
    assert.equal(up.data[0].text, "Winter special");
    assert.equal(up.data[0].at, Date.parse("2026-10-03T09:00:00Z"));
    assert.equal(parseReviews([{}, null]).length, 0);
    assert.equal(parsePosts([{}]).length, 0);
    assert.equal(parseBusinessInfo(null), null);
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("Business Data: asked by cid, reviews newest first at the depth given; the profile, reviews (with replies) and posts read back; odd rows skipped");
}

// --- the store ---------------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-gbp-"));
const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;
{
  // The free facts survive the store.
  store.addCheck({ id: "m1", projectId: "p", keyword: "auto detailing naples", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: NOW - DAY, items: checks[0].items }, "schedule");
  const back = store.latest("p", { kind: "maps" })[0].items.find((i) => i.cid === "d1");
  assert.deepEqual(back.additionalCategories, ["Paint protection film service", "Car wash"]);
  assert.deepEqual([back.totalPhotos, back.isClaimed, back.category], [120, true, "Auto detailing service"]);
  assert.deepEqual(back.workHours.mon, [[480, 1020]]);
  assert.equal(store.latest("p", { kind: "maps" })[0].items.find((i) => i.cid === "me").totalPhotos, 12);

  // Snapshots: one a day; the one before is handed back for the diff.
  assert.equal(store.putProfile("p", "d1", NOW - 2 * DAY, { cid: "d1", rating: 4.9 }), null);
  const prev = store.putProfile("p", "d1", NOW, { cid: "d1", rating: 4.6 });
  assert.equal(prev.profile.rating, 4.9);
  store.putProfile("p", "d1", NOW + 3600_000, { cid: "d1", rating: 4.5 }); // the same day: replaced
  assert.equal(store.latestProfiles("p").d1.profile.rating, 4.5);
  assert.equal(store.profileHistory("p", "d1").length, 2);

  // Reviews are kept once; a later reply is picked up.
  const rv = [{ reviewId: "a", rating: 5, text: "t", at: NOW - DAY, reviewer: "x", ownerAnswer: null, ownerAt: null }, { reviewId: "b", rating: 4, text: "u", at: NOW - 2 * DAY, reviewer: "y", ownerAnswer: "ty", ownerAt: NOW - DAY }];
  assert.equal(store.addReviews("p", "d1", rv, NOW).added, 2);
  assert.equal(store.addReviews("p", "d1", rv, NOW).added, 0, "reading the newest again adds nothing");
  const re = store.addReviews("p", "d1", [{ ...rv[0], ownerAnswer: "thanks!", ownerAt: NOW }], NOW);
  assert.deepEqual([re.added, re.replied], [0, 1]);
  assert.equal(store.reviewsOf("p", "d1").length, 2);
  assert.equal(store.reviewsOf("p", "d1", { unansweredOnly: true }).length, 0);
  assert.deepEqual(store.reviewCounts("p"), { d1: 2 });
  assert.equal(store.addPosts("p", "d1", [{ postId: "x", at: NOW, text: "hi" }], NOW).added, 1);
  assert.equal(store.addPosts("p", "d1", [{ postId: "x", at: NOW, text: "hi" }], NOW).added, 0);
  assert.deepEqual(store.postCids("p"), ["d1"]);
  store.markGbpRun("p", "d1", "profile", true, NOW);
  store.markGbpRun("p", "d1", "reviews", false, NOW, "boom");
  assert.equal(store.gbpRuns("p")["d1|profile"].okAt, NOW);
  assert.equal(store.gbpRuns("p")["d1|reviews"].failReason, "boom");
  assert.equal(store.reviewsOf("other", "d1").length, 0, "another client's reviews are not read");
  ok("the store: profile facts from the map check kept, one snapshot a day (the one before handed back), reviews and posts kept once, a late reply picked up");
}

// --- the tracker: off until switched on, spend guard first, a failed read waits ------------------------------------
const mapsRows = (n) => Array.from({ length: n }, (_, i) => biz(i + 1, i === 0 ? "So Fresh Test Detailers" : `Rival ${i}`, i === 0 ? "me" : `r${i}`, { domain: i === 0 ? "sofresh.invalid" : `rival${i}.invalid`, ...FULL(["Car wash"], 50, 100) }));
const orgRows = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: d }));
{
  const s2 = (await openMarketStore(path.join(dir, "t.sqlite"))).store;
  let clock = NOW;
  const P = { id: "t", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", business: { gmbName: "So Fresh Test Detailers" } };
  s2.addCheck({ id: "o1", projectId: "t", keyword: "k", locationName: NAPLES, device: "desktop", depth: 20, checkedAt: clock - DAY, items: orgRows(["rival1.invalid", "sofresh.invalid", "rival2.invalid", "yelp.com"]) }, "schedule");
  s2.addCheck({ id: "m1", projectId: "t", keyword: "k", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsRows(7) }, "schedule");
  const reserved = [];
  let ceiling = false;
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return ceiling ? { ok: false, reason: "daily DataForSEO ceiling reached" } : { ok: true }; } };
  const asked = { info: [], reviews: [], posts: [] };
  let failReviews = false;
  let rating = 4.9;
  const provider = {
    available: () => true,
    async info(items) { asked.info.push(...items); return items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: { title: `Biz ${i.cid}`, category: "Auto detailing service", additionalCategories: ["Car wash"], rating, reviews: 100, totalPhotos: 50 } })); },
    async reviews(items) { asked.reviews.push(...items); return items.map((i) => (failReviews ? { id: i.id, cid: i.cid, ok: false, error: "timeout" } : { id: i.id, cid: i.cid, ok: true, data: [{ reviewId: `${i.cid}-1`, rating: 5, text: "x", at: clock - DAY, reviewer: "a", ownerAnswer: null, ownerAt: null }] })); },
    async posts(items) { asked.posts.push(...items); return items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: [{ postId: `${i.cid}-p${clock}`, text: "post", at: clock, url: null }] })); },
  };
  const tracker = createGbpTracker({ store: s2, spend, provider, now: () => clock });
  const proj = (g) => ({ ...P, ...(g ? { gbpTracking: g } : {}) });

  // The businesses it would read: you, the main competitors (rival1 and rival2 are in both lists), the map pack's top few; at most 10.
  const { businesses } = businessesFor(s2, proj());
  assert.equal(businesses[0].cid, "me");
  assert.deepEqual(businesses.slice(1, 3).map((b) => b.cid).sort(), ["r1", "r2"], "the main competitors first");
  assert.ok(businesses.length <= 10 && businesses.length === 7);

  // OFF: nothing is asked, nothing reserved.
  let run = {};
  await tracker.run({ project: [proj()] }, run, {});
  await tracker.run({ project: [proj({ on: false })] }, run, {});
  assert.equal(asked.info.length + asked.reviews.length + asked.posts.length, 0);
  assert.equal(reserved.length, 0, "a client whose switch is off is never read, never priced");
  assert.equal(run.gbp, undefined);

  // The switch shows its cost first, whatever it is today.
  const pv = tracker.preview(proj(), { on: true });
  assert.equal(pv.businesses.length, 7);
  assert.equal(pv.cost.profilesUsd, +(7 * 30 * 0.0015).toFixed(6));
  assert.equal(tracker.preview(proj(), { on: true, backfill: true }).cost.backfillUsd, +(7 * 0.015).toFixed(6));

  // ON: reserved through the spend guard first, then read; snapshots, reviews and posts are stored.
  run = {};
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.deepEqual([run.gbp.profile, run.gbp.reviews, run.gbp.posts, run.gbp.newReviews], [7, 7, 7, 7]);
  assert.equal(reserved.length, 3, "one reservation per kind, before each call");
  assert.equal(+reserved[0].toFixed(6), +(7 * 0.0015).toFixed(6));
  assert.equal(asked.reviews[0].depth, 20, "the newest 20 reviews");
  assert.equal(Object.keys(s2.latestProfiles("t")).length, 7);
  assert.equal(s2.reviewsOf("t", "me").length, 1);
  assert.equal(run.gbp.changes, 0, "the first snapshots are a baseline: no changes");
  assert.equal(run.gbp.costUsd, +reserved.reduce((a, b) => a + b, 0).toFixed(6));

  // Not due again the same day.
  const before = reserved.length;
  clock += 2 * 3_600_000;
  run = {};
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.equal(reserved.length, before, "nothing is due 2 hours later");

  // A day later: profiles again (a rating drop is a dated change-log event), reviews and posts not yet (weekly).
  clock += DAY;
  rating = 4.5;
  run = {};
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.equal(run.gbp.profile, 7);
  assert.equal(run.gbp.reviews, 0);
  assert.ok(run.gbp.changes >= 7, "a rating drop per business");
  const evs = s2.events("t", { from: 0, to: clock + DAY });
  const drop = evs.find((e) => e.kind === "gbp_rating" && e.detail?.cid === "me");
  assert.match(drop.summary, /rating fell from 4\.9 to 4\.5/);
  assert.equal(drop.severity, "high", "the client's own rating drop");
  assert.equal(drop.who, "So Fresh Test Detailers", "named as the map listing names it");
  assert.equal(drop.keyword, "business profile");
  assert.equal(evs.find((e) => e.kind === "gbp_rating" && e.detail?.cid === "r1").severity, "info");

  // A week later: reviews and posts; a failed read waits a day and is not tried again in a loop.
  clock += 7 * DAY;
  failReviews = true;
  run = {};
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.equal(run.gbp.failed, 7);
  assert.equal(run.gbp.reviews, 0);
  const asks = asked.reviews.length;
  clock += 3_600_000;
  run = {};
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.equal(asked.reviews.length, asks, "a failed read waits a day");
  failReviews = false;
  clock += DAY;
  run = {};
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.equal(run.gbp.reviews, 7);

  // The daily ceiling stops it and says so.
  clock += 2 * DAY;
  ceiling = true;
  run = {};
  const askedBefore = asked.info.length;
  await tracker.run({ project: [proj({ on: true })] }, run, {});
  assert.match(run.gbp.stopped, /ceiling/);
  assert.equal(asked.info.length, askedBefore, "nothing was called past the ceiling");
  ceiling = false;

  // The one-off backfill reads 200 reviews, only for a business with none stored.
  const s3 = (await openMarketStore(path.join(dir, "b.sqlite"))).store;
  s3.addCheck({ id: "m1", projectId: "t", keyword: "k", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsRows(3) }, "schedule");
  const t3 = createGbpTracker({ store: s3, spend, provider, now: () => clock });
  asked.reviews.length = 0;
  await t3.run({ project: [proj({ on: true, backfill: true })] }, {}, {});
  assert.deepEqual([...new Set(asked.reviews.map((r) => r.depth))], [200], "the first read of each business goes back 200 reviews");
  clock += 8 * DAY;
  asked.reviews.length = 0;
  await t3.run({ project: [proj({ on: true, backfill: true })] }, {}, {});
  assert.deepEqual([...new Set(asked.reviews.map((r) => r.depth))], [20], "after that, the newest 20");

  // Reviews off in the switch: only profiles are read.
  const s4 = (await openMarketStore(path.join(dir, "c.sqlite"))).store;
  s4.addCheck({ id: "m1", projectId: "t", keyword: "k", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsRows(3) }, "schedule");
  asked.info.length = asked.reviews.length = asked.posts.length = 0;
  await createGbpTracker({ store: s4, spend, provider, now: () => clock }).run({ project: [proj({ on: true, reviews: false, posts: false })] }, {}, {});
  assert.deepEqual([asked.info.length, asked.reviews.length, asked.posts.length], [3, 0, 0]);

  // The comparison with the paid numbers laid over.
  const g = gbpCompare(s2, proj({ on: true }), clock);
  assert.equal(g.hasMaps, true);
  assert.equal(g.table.you.source, "profile");
  assert.equal(g.table.you.reviews30 != null, true);
  assert.ok(g.table.hasPaid);
  assert.equal(g.tracking.on, true);
  assert.equal(g.trackedBusinesses.length, 7);
  const s7 = (await openMarketStore(path.join(dir, "f.sqlite"))).store;
  s7.addCheck({ id: "m1", projectId: "t", keyword: "k", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsRows(3) }, "schedule");
  const free = gbpCompare(s7, proj(), clock);
  assert.equal(free.table.hasPaid, false);
  assert.equal(free.tracking.on, false);
  ok("the tracker: off means untouched; on reads through the spend guard first; snapshots diffed into dated events; weekly reviews and posts; a failure waits a day; the ceiling stops it; backfill once");

  // --- the scheduler runs it after its Google passes, and only for clients whose switch is on ---
  const vault = { tables: { project: [proj({ on: true })], trackedKeyword: [] }, async read(names) { return { mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, this.tables[n] || []])) }; }, async patch() { return { ok: true, status: 200, body: { ok: true, mtimeMs: 2 } }; } };
  const s5 = (await openMarketStore(path.join(dir, "d.sqlite"))).store;
  s5.addCheck({ id: "m1", projectId: "t", keyword: "k", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsRows(3) }, "schedule");
  const calls = [];
  const sched = createRankScheduler({ vault, store: s5, spend, serp: async () => [], gbp: { async run(tables, run, o) { calls.push(o); run.gbp = { clients: 1 }; } }, stateFile: path.join(dir, "sch.json"), now: () => clock });
  const r = await sched.run();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].force, false, "a 'check now' never forces paid profile reads");
  assert.equal(r.gbp.clients, 1);
  ok("the scheduler runs the GBP pass after its Google passes, never forced");
}

// --- the routes -------------------------------------------------------------------------------------------------------
{
  const s6 = (await openMarketStore(path.join(dir, "e.sqlite"))).store;
  let clock = NOW;
  s6.addCheck({ id: "o1", projectId: "t", keyword: "k", locationName: NAPLES, device: "desktop", depth: 20, checkedAt: clock - DAY, items: orgRows(["rival1.invalid", "sofresh.invalid"]) }, "schedule");
  s6.addCheck({ id: "m1", projectId: "t", keyword: "k", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: clock - DAY, items: mapsRows(5) }, "schedule");
  const reserved = [];
  const spend = { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } };
  const provider = { available: () => true, info: async (items) => items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: { title: i.cid, rating: 4.8 } })), reviews: async (items) => items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: [] })), posts: async (items) => items.map((i) => ({ id: i.id, cid: i.cid, ok: true, data: [] })) };
  const tracker = createGbpTracker({ store: s6, spend, provider, now: () => clock });
  let project = { id: "t", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/" };
  const sent = [];
  const api = createMarketApi({ store: s6, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), spend, gbp: tracker, readProject: async (id) => (id === "t" ? project : null), now: () => clock });
  const call = async (method, url) => {
    sent.length = 0;
    await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
    return sent[0];
  };
  const cmp = await call("GET", "/api/market/gbp/compare?client=t");
  assert.equal(cmp.status, 200);
  assert.equal(cmp.body.table.you.cid, "me");
  assert.equal(cmp.body.tracking.on, false);
  assert.equal(cmp.body.cost.businesses, 5);
  assert.equal((await call("GET", "/api/market/gbp/compare?client=nobody")).status, 404);
  assert.equal((await call("GET", "/api/market/gbp/compare")).status, 400);
  const plan = await call("GET", "/api/market/gbp/plan?client=t&reviews=0&backfill=1");
  assert.equal(plan.body.proposed.reviews, false);
  assert.equal(plan.body.cost.reviewsUsd, 0);
  assert.equal(plan.body.cost.backfillUsd, 0, "no backfill without reviews");
  assert.equal(reserved.length, 0, "a plan never spends");
  // run: refused while the switch is off; cost first when on; spends only with confirm.
  assert.equal((await call("POST", "/api/market/gbp/run?client=t&confirm=1")).status, 409);
  project = { ...project, gbpTracking: { on: true } };
  const dry = await call("POST", "/api/market/gbp/run?client=t");
  assert.equal(dry.status, 200);
  assert.equal(dry.body.dryRun, true);
  assert.deepEqual(dry.body.due, { profile: 5, reviews: 5, posts: 5 });
  assert.ok(dry.body.costUsd > 0);
  assert.equal(reserved.length, 0, "without confirm=1 nothing is reserved or read");
  const real = await call("POST", "/api/market/gbp/run?client=t&confirm=1");
  assert.equal(real.status, 200);
  assert.equal(real.body.run.profile, 5);
  assert.equal(reserved.length, 3);
  assert.equal(+reserved.reduce((a, b) => a + b, 0).toFixed(6), dry.body.costUsd, "what it cost is what it said");
  const rev = await call("GET", "/api/market/gbp/reviews?client=t&cid=me");
  assert.deepEqual([rev.body.stats.stored, rev.body.reviews.length], [0, 0]);
  assert.equal((await call("GET", "/api/market/gbp/reviews?client=t")).status, 400);
  assert.equal((await call("GET", "/api/market/gbp/history?client=t&cid=me")).body.snapshots.length, 1);
  ok("routes: compare, plan (spends nothing), reviews, history; run refused while off, cost first, spends only on confirm and what it said");
}

console.log("gbp_check: all passed");
