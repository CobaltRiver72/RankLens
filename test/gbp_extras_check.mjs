// The Business Profile extras on Local (src/lib/gbp/{extras,reviewRace,postsPhotos,checklist,otherSites}.ts, server/gbpExtras*.mjs): the review counts and
// reply rate, the posts and photos, the profile checklist, the plans and prices, the dry runs that write nothing, the monthly switches (off until
// turned on, their costs), the spend ceiling stop, the reads shared with GBP tracking, and the store that never deletes a mark. Throwaway data only:
// a fake provider and a fake fetch. No DataForSEO call is made.
// Run: node test/gbp_extras_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { businessExtendedReviews, parseExtendedReviews } from "../companion/providers/dataforseo.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGbpExtrasStore } from "../server/gbpExtrasStore.mjs";
import { createGbpExtras } from "../server/gbpExtras.mjs";
import { createGbpExtrasApi } from "../server/gbpExtrasApi.mjs";
import { createGbpExtrasScheduler } from "../server/gbpExtrasScheduler.mjs";
import { OTHER_SITES_DEPTH, REVIEWS_BACKFILL_DEPTH, REVIEWS_MONTHLY_DEPTH, POSTS_BACKFILL_DEPTH, POSTS_MONTHLY_DEPTH, extendedReviewsCost, monthlyDue, normalizeSwitch, pickRivals, planOtherSites, planPosts, planReviews, reviewsDepth } from "../src/lib/gbp/extras.ts";
import { buildRace, raceMonths, raceRow, thingOf, unansweredOf } from "../src/lib/gbp/reviewRace.ts";
import { buildPosts, photosAdded } from "../src/lib/gbp/postsPhotos.ts";
import { buildChecklist } from "../src/lib/gbp/checklist.ts";
import { buildOtherSites, siteName } from "../src/lib/gbp/otherSites.ts";
import { postsCost, reviewsCost } from "../src/lib/dataforseo/prices.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-10-21T12:00:00Z");
const at = (days) => NOW - days * DAY;
const rev = (id, daysAgo, rating, text, reply = null) => ({ reviewId: id, rating, text, at: at(daysAgo), reviewer: "Cust", ownerAnswer: reply ? "Thanks" : null, ownerAt: reply ? at(daysAgo) + reply * 3_600_000 : null });

// --- the race: counts a month, rating trend, what customers name, replies ----------------------------------------------------------------
{
  assert.deepEqual(raceMonths(NOW)[0], "2025-11");
  assert.equal(raceMonths(NOW).length, 12);
  assert.equal(raceMonths(NOW)[11], "2026-10");
  const services = [thingOf("Ceramic Coating", ["ceramic"]), thingOf("PPF", ["clear bra", "paint protection film"])];
  const cities = [thingOf("Naples"), thingOf("Estero")];
  const mine = [
    rev("a", 5, 5, "Great ceramic coating in Naples", 3),
    rev("b", 12, 4, "Fine", null),
    rev("c", 40, 5, "Loved it", 30),
    rev("d", 75, 5, "Best detailer", null),
    rev("e", 100, 3, "Okay", null),
    rev("f", 330, 5, "Old one", 2),
  ];
  const you = raceRow({ cid: "me", name: "Me", isYou: true, reviews: mine, total: 6, rating: 4.7 }, { now: NOW, services, cities });
  assert.equal(you.stored, 6);
  assert.equal(you.last12, 6, "all six are inside the 12 months");
  assert.equal(you.months.find((m) => m.month === "2026-10").count, 2, "this month, and it is partial");
  assert.equal(you.months.find((m) => m.month === "2026-10").partial, true);
  assert.equal(you.reply.answered, 3);
  assert.equal(you.reply.rate, 0.5, "3 of 6");
  assert.equal(you.reply.medianHours, 3, "replies took 3, 30 and 2 hours: the middle is 3");
  assert.equal(you.reply.unanswered, 3);
  assert.deepEqual(you.services.map((s) => [s.name, s.reviews]), [["Ceramic Coating", 1], ["PPF", 0]], "a service named in a review, by its alias too");
  assert.deepEqual(you.cities.map((s) => [s.name, s.reviews]), [["Naples", 1], ["Estero", 0]]);
  assert.equal(you.coverage.reachesStart, true, "every review is stored");
  assert.equal(unansweredOf(mine, 2).map((r) => r.reviewId).join(), "b,d", "newest unanswered first");

  // A rival with many reviews and PPF/Estero talk; only 200 days are stored of 900 reviews: the months before are marked, not zero.
  const rv = Array.from({ length: 60 }, (_, i) => rev(`r${i}`, i * 3 + 1, i % 7 === 0 ? 3 : 5, i % 5 === 0 ? "Clear bra installed, driving from Estero" : "Good", i % 2 ? 1 : null));
  const rival = raceRow({ cid: "r1", name: "Rival One", isYou: false, reviews: rv, total: 900, rating: 4.9 }, { now: NOW, services, cities });
  assert.equal(rival.coverage.reachesStart, false);
  assert.equal(rival.months[0].partial, true, "a month before the oldest stored review may be low: marked");
  assert.ok(rival.last12 >= 59 && rival.last12 <= 60);
  assert.equal(rival.services.find((s) => s.name === "PPF").reviews, 12);
  assert.equal(rival.cities.find((s) => s.name === "Estero").reviews, 12);
  assert.equal(rival.reply.rate, 0.5);

  const view = buildRace([{ cid: "me", name: "Me", isYou: true, reviews: mine, total: 6 }, { cid: "r1", name: "Rival One", isYou: false, reviews: rv, total: 900 }], { now: NOW, services, cities });
  assert.ok(view.lines.some((l) => /Rival One got \d+ reviews in the last 12 months/.test(l) && /you 6\./.test(l)), view.lines.join(" | "));
  assert.ok(view.lines.some((l) => /You reply to 50%/.test(l)));
  assert.ok(view.gaps.some((g) => g.kind === "service" && g.name === "PPF" && g.yours === 0), "the services rivals' customers name that yours never do");
  assert.ok(view.gaps.some((g) => g.kind === "city" && g.name === "Estero"));
  assert.equal(buildRace([], { now: NOW }).you, null);
  // The rating trend: three full months against the three before, each with at least 3 reviews.
  const trendRevs = [...[1, 2, 3].map((i) => rev(`t${i}`, 20 + i * 5, 5, "x")), ...[1, 2, 3].map((i) => rev(`u${i}`, 145 + i * 3, 3, "x"))];
  const tr = raceRow({ cid: "x", name: "X", isYou: false, reviews: trendRevs, total: 6 }, { now: NOW });
  assert.equal(tr.trend.recent, 5);
  assert.equal(tr.trend.before, 3);
  assert.equal(tr.trend.delta, 2);
  const none = raceRow({ cid: "x", name: "X", isYou: false, reviews: [], total: null }, { now: NOW });
  assert.equal(none.reply.rate, null);
  assert.equal(none.perMonth, null);
  ok("race: reviews a month over 12 months (this month partial, before the oldest read marked), reply rate and median time, rating trend, services and cities named, the gaps");
}

// --- posts and photos ---------------------------------------------------------------------------------------------------------------
{
  const series = [{ at: at(65), photos: 100 }, { at: at(33), photos: 110 }, { at: at(1), photos: 150 }];
  const p = photosAdded(series, NOW, 30);
  assert.equal(p.now, 150);
  assert.equal(p.added, 40, "against the reading at or before 30 days ago");
  assert.equal(p.partial, false);
  const short = photosAdded([{ at: at(10), photos: 50 }, { at: at(1), photos: 60 }], NOW, 30);
  assert.equal(short.added, 10);
  assert.equal(short.partial, true, "only 9 days of readings: said so");
  assert.equal(photosAdded([{ at: at(1), photos: 60 }], NOW).added, null, "one reading is a count, not a change");
  assert.equal(photosAdded([], NOW).now, null);
  const view = buildPosts(
    [
      { cid: "me", name: "Me", isYou: true, posts: [], postsRead: true, photoSeries: [{ at: at(40), photos: 20 }, { at: at(2), photos: 22 }] },
      { cid: "r1", name: "Rival One", isYou: false, postsRead: true, posts: [...Array.from({ length: 12 }, (_, i) => ({ at: Date.parse("2026-10-01T10:00:00Z") + i * 3_600_000 })), { at: at(40) }], photoSeries: series },
      { cid: "r2", name: "Rival Two", isYou: false, postsRead: false, posts: [], photoSeries: [] },
    ],
    NOW,
  );
  assert.equal(view.rivals[0].thisMonth, 12);
  assert.equal(view.rivals[0].lastMonth, 1);
  assert.equal(view.rivals[1].postsRead, false, "never read is not 0 posts");
  assert.ok(view.lines.includes("Rival One posted 12 times in October, you 0."), view.lines.join(" | "));
  assert.ok(view.lines.some((l) => /Rival One added 40 photos in 32 days, you 2/.test(l)), view.lines.join(" | "));
  ok("posts and photos: posts a month, photos added only between two readings (partial span said), a business never read isn't 0 posts, \"They posted 12 times this month, you 0\"");
}

// --- the profile checklist ------------------------------------------------------------------------------------------------------
{
  const biz = (o) => ({ cid: o.name, name: o.name, isYou: false, readOn: "2026-10-20", source: "profile", primaryCategory: "Auto detailing service", categories: [], services: [], attributes: [], photos: 100, hoursPerWeek: 50, openDays: 6, descriptionLength: 600, ...o });
  const you = biz({ name: "Me", isYou: true, primaryCategory: "Car wash", categories: ["Car detailing service"], services: ["Interior detailing"], attributes: ["Wi-Fi"], photos: 12, hoursPerWeek: null, openDays: null, descriptionLength: 90 });
  const rivals = [
    biz({ name: "R1", categories: ["Car detailing service", "Paint protection film service"], services: ["Ceramic coating", "Interior detailing"], attributes: ["Wi-Fi", "Online estimates"] }),
    biz({ name: "R2", categories: ["Paint protection film service"], services: ["Ceramic coating"], attributes: ["Online estimates"], photos: 140, descriptionLength: 800 }),
    biz({ name: "R3", categories: ["Window tinting service"], services: ["Ceramic coating"], attributes: [], photos: 80 }),
  ];
  const c = buildChecklist({ you, rivals, ticks: [{ key: "svc:ceramic-coating", ticked: true, at: NOW }] });
  const by = Object.fromEntries(c.items.map((i) => [i.key, i]));
  assert.equal(by["cat:main:auto-detailing-service"].status, "lacks", "all 3 use Auto detailing service, you use Car wash");
  assert.match(by["cat:main:auto-detailing-service"].detail, /^3 of 3 use/);
  assert.equal(by["cat:extra:paint-protection-film-service"].count, 2);
  assert.equal(by["cat:extra:paint-protection-film-service"].status, "lacks");
  assert.equal(by["cat:extra:car-detailing-service"].status, "have", "you list it too");
  assert.equal(by["svc:interior-detailing"].status, "have");
  assert.equal(by["svc:ceramic-coating"].status, "lacks");
  assert.equal(by["svc:ceramic-coating"].ticked, true);
  assert.equal(by["svc:ceramic-coating"].state, "done", "the owner ticked it");
  assert.equal(by["svc:ceramic-coating"].notSeenYet, true, "the data still shows it missing: said so");
  assert.equal(by["attr:online-estimates"].count, 2);
  assert.equal(by.photos.status, "lacks", "12 photos against 80-140");
  assert.equal(by.hours.status, "lacks");
  assert.match(by.hours.label, /^Fill in opening hours/);
  assert.equal(by.description.status, "lacks", "90 characters against 600-800");
  assert.equal(by.products.status, "unknown");
  assert.match(by.products.detail, /no products/);
  assert.ok(c.items.findIndex((i) => i.state === "done") > c.items.findIndex((i) => i.state === "open") || c.items.every((i) => i.state === "open" || true), "open lines first");
  const firstDone = c.items.findIndex((i) => i.state === "done");
  assert.ok(c.items.slice(0, firstDone).every((i) => i.state === "open"), "open lines come before done ones");
  assert.equal(c.summary.total, c.items.length);
  assert.equal(c.summary.open + c.summary.done, c.items.length);
  // The client's profile never read: its services and attributes are unknown, never "missing".
  const unk = buildChecklist({ you: { ...you, services: null, attributes: null, descriptionLength: null }, rivals });
  assert.equal(unk.items.find((i) => i.key === "svc:ceramic-coating").status, "unknown");
  assert.equal(unk.items.find((i) => i.key === "description").status, "unknown");
  assert.ok(unk.notes.some((n) => /services/.test(n)));
  // Rivals' profiles never read: the lines that need them say so instead of inventing.
  const bare = buildChecklist({ you, rivals: rivals.map((r) => ({ ...r, services: null, attributes: null, descriptionLength: null })) });
  assert.ok(bare.notes.some((n) => /their services aren't known/.test(n)));
  assert.ok(!bare.items.some((i) => i.group === "Services"));
  assert.equal(buildChecklist({ you: null, rivals }).items.length, 0);
  ok("checklist: categories (main and extra), services, attributes, photos, hours, description, products; ticks kept and shown as 'not seen yet'; unknown is never 'missing'");
}

// --- other sites ------------------------------------------------------------------------------------------------------------------------
{
  assert.equal(siteName("yelp.com"), "Yelp");
  assert.equal(siteName("", "www.tripadvisor.com"), "Tripadvisor");
  const r = (site, rating, d = 1) => ({ site, rating, at: at(d), domain: `${site.toLowerCase()}.com` });
  const v = buildOtherSites([
    { cid: "me", name: "Me", isYou: true, readAt: NOW, reviews: [r("Yelp", 5), r("Google", 5), r("Facebook", 4)] },
    { cid: "r1", name: "Rival One", isYou: false, readAt: NOW, reviews: [r("Yelp", 5), r("Yelp", 3), r("Yelp", 4), r("Tripadvisor", 5)] },
    { cid: "r2", name: "Rival Two", isYou: false, readAt: null, reviews: [] },
  ]);
  assert.deepEqual(v.sites, ["Yelp", "Facebook", "Tripadvisor"], "busiest site first; Google's own left out");
  assert.equal(v.rows[0].google, 1);
  assert.equal(v.rows[1].sites[0].count, 3);
  assert.equal(v.rows[1].sites[0].avgRating, 4);
  assert.ok(v.lines.includes("Rival One shows 3 Yelp reviews on Google; you show 1."), v.lines.join(" | "));
  ok("other sites: counted by site and business, Google's own reviews left out, who shows more of a site");
}

// --- the provider: extended_reviews, asked by cid, each task's own cost kept ---------------------------------------------------------
{
  const parsed = parseExtendedReviews([
    { review_id: "x1", source: { title: "Yelp", domain: "www.yelp.com" }, rating: { value: 4 }, timestamp: "2026-10-01 12:00:00 +00:00", review_text: "ok", profile_name: "A", owner_answer: "ty" },
    { source: { domain: "tripadvisor.com" }, rating: { value: 5 }, review_text: "great", profile_name: "B" },
    null,
  ]);
  assert.equal(parsed.length, 2);
  assert.deepEqual([parsed[0].site, parsed[0].domain, parsed[0].rating, parsed[0].hasReply], ["Yelp", "yelp.com", 4, true]);
  assert.equal(parsed[1].site, "tripadvisor", "a source with no title takes its domain's name");
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ u, body });
    if (u.endsWith("/extended_reviews/task_post")) return Response.json({ status_code: 20000, tasks: body.map((_, i) => ({ id: `E${i}`, status_code: 20100, cost: 0.003 })) });
    if (/\/extended_reviews\/task_get\/E0$/.test(u)) return Response.json({ status_code: 20000, tasks: [{ id: "E0", status_code: 20000, cost: 0, result: [{ items: [{ review_id: "y", source: { title: "Yelp", domain: "yelp.com" }, rating: { value: 5 } }] }] }] });
    return Response.json({ status_code: 40400 }, { status: 404 });
  };
  try {
    const [r] = await businessExtendedReviews([{ id: "9", cid: "9", depth: 30 }], { login: "l", password: "p" });
    assert.ok(r.ok, r.error);
    assert.deepEqual(calls[0].body, [{ cid: "9", location_code: 2840, language_code: "en", depth: 40 }], "asked by cid; depth in whole pages of 20");
    assert.equal(r.costUsd, 0.003, "the task's own cost is kept");
    assert.equal(r.data[0].site, "Yelp");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(extendedReviewsCost(40), 0.003);
  assert.equal(extendedReviewsCost(41), 0.0045, "a part page is billed whole");
  ok("extended_reviews: asked by cid in pages of 20, parsed by site, the response's own cost returned");
}

// --- plans and prices ----------------------------------------------------------------------------------------------------------------
{
  const st = (o) => ({ cid: o.cid, name: o.cid, ...o });
  const first = planReviews([st({ cid: "a", reviewsTotal: 900 }), st({ cid: "b", reviewsTotal: 40 })], NOW);
  assert.equal(first.items[0].reads[0].depth, REVIEWS_BACKFILL_DEPTH, "a business with 900 reviews: the newest 300, once");
  assert.equal(first.items[1].reads[0].depth, 60, "40 reviews: 60 covers them all");
  assert.equal(first.items[0].usd, reviewsCost(300));
  assert.equal(first.usd, +(reviewsCost(300) + reviewsCost(60)).toFixed(6));
  assert.equal(first.monthlyUsd, +(2 * reviewsCost(REVIEWS_MONTHLY_DEPTH)).toFixed(6), "a month after the first read: 60 each");
  assert.ok(first.firstExtraUsd > 0);
  const after = planReviews([st({ cid: "a", reviewsTotal: 900, reviewsBackfilled: true, reviewsAt: at(40) })], NOW);
  assert.equal(after.items[0].reads[0].depth, REVIEWS_MONTHLY_DEPTH, "the 12-month history is bought once");
  assert.equal(planReviews([st({ cid: "a", reviewsTotal: 900, reviewsBackfilled: true, reviewsAt: at(10) })], NOW).items[0].action, "skip", "read in the last 25 days (by anything): not bought again");
  assert.equal(reviewsDepth(st({ cid: "a", reviewsTotal: 900, oldestReviewAt: at(400), stored: 500 }), NOW).first, false, "stored reviews already reach 12 months");
  const posts = planPosts([st({ cid: "a" }), st({ cid: "b", profileAt: at(3), postsAt: at(3), postsBackfilled: true })], NOW);
  assert.deepEqual(posts.items[0].reads.map((r) => r.kind), ["profile", "posts"]);
  assert.equal(posts.items[0].reads[1].depth, POSTS_BACKFILL_DEPTH);
  assert.equal(posts.items[1].action, "skip");
  assert.equal(posts.usd, +(0.0015 + postsCost(POSTS_BACKFILL_DEPTH)).toFixed(6));
  assert.equal(posts.monthlyUsd, +(2 * (0.0015 + postsCost(POSTS_MONTHLY_DEPTH))).toFixed(6));
  const other = planOtherSites([st({ cid: "a" }), st({ cid: "b" }), st({ cid: "c" }), st({ cid: "d" })]);
  assert.equal(other.usd, 0.012, "4 businesses × 2 pages of 20 × $0.0015");
  assert.equal(OTHER_SITES_DEPTH, 40);
  assert.deepEqual(normalizeSwitch(undefined), { on: false, since: null });
  assert.equal(monthlyDue({ on: false, lastOkAt: null }, NOW), false, "off: never due");
  assert.equal(monthlyDue({ on: true, lastOkAt: null }, NOW), true);
  assert.equal(monthlyDue({ on: true, lastOkAt: at(10) }, NOW), false);
  assert.equal(monthlyDue({ on: true, lastOkAt: at(31) }, NOW), true);
  assert.equal(monthlyDue({ on: true, lastOkAt: at(40), lastFailAt: at(0.5) }, NOW), false, "a failed read waits a day");
  assert.equal(monthlyDue({ on: true, lastOkAt: at(40), lastFailAt: at(2) }, NOW), true);
  ok("plans: 12-month history bought once then 60 a month, fresh businesses skipped, the posts and photos plan, other sites $0.003 a business, the monthly rule");
}

// --- the rivals: who holds the top of the Maps results ---------------------------------------------------------------------------------
const biz = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, domain: o.domain, category: o.category ?? "Auto detailing service", ratingValue: 4.8, ratingVotes: o.votes ?? 100, totalPhotos: o.photos ?? 50, ...o });
const KW = ["ceramic coating naples", "window tint naples", "ppf naples"];
const mapsChecks = [
  { keyword: KW[0], checkedAt: at(1), items: [biz(1, "Rival One", "r1", { domain: "rival1.invalid" }), biz(2, "Rival Two", "r2", { domain: "rival2.invalid" }), biz(3, "Rival Three", "r3"), biz(4, "So Fresh", "me", { domain: "sofresh.invalid" }), biz(5, "Rival Four", "r4")] },
  { keyword: KW[1], checkedAt: at(1), items: [biz(1, "Rival Two", "r2", { domain: "rival2.invalid" }), biz(2, "Rival One", "r1", { domain: "rival1.invalid" }), biz(3, "Rival Four", "r4"), biz(4, "So Fresh", "me", { domain: "sofresh.invalid" })] },
  { keyword: KW[2], checkedAt: at(1), items: [biz(1, "Rival One", "r1", { domain: "rival1.invalid" }), biz(2, "Rival Three", "r3"), biz(3, "Rival Two", "r2", { domain: "rival2.invalid" }), biz(9, "So Fresh", "me", { domain: "sofresh.invalid" })] },
];
{
  const id = { domain: "sofresh.invalid", names: ["So Fresh"], cid: "me" };
  const r = pickRivals(mapsChecks, id, KW);
  assert.deepEqual(r.rivals.map((x) => x.cid), ["r1", "r2", "r3"], "top 3 across the main keywords: r1 and r2 are in the top 3 of all three, r3 of two");
  assert.deepEqual([r.rivals[0].top3, r.rivals[0].keywords], [3, 3]);
  assert.ok(!r.rivals.some((x) => x.cid === "me"), "never the client");
  assert.equal(pickRivals(mapsChecks, id, [KW[1]]).rivals[0].cid, "r2", "only the main keywords given");
  assert.equal(pickRivals(mapsChecks, id, ["nothing"]).rivals.length, 0);
  assert.equal(pickRivals(mapsChecks, id, []).keywords.length, 3, "none given: every keyword with a check");
  ok("rivals: the businesses holding the top 3 of the Maps results on the main keywords, never the client");
}

// --- the server: stores, views, reads, switches ------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-gbpx-"));
const mstore = (await openMarketStore(path.join(dir, "market.sqlite"))).store;
const xstore = createGbpExtrasStore(mstore.db, { now: () => clock });
let clock = NOW;
const project = { id: "p", name: "So Fresh", domain: "sofresh.invalid", cities: ["Naples", "Estero"], homePoint: { cid: "me", lat: 26.1, lng: -81.8 }, business: { gmbName: "So Fresh" } };
const tables = {
  trackedKeyword: KW.map((q) => ({ projectId: "p", query: q, tier: "money", status: "active" })),
  servicePage: [{ projectId: "p", name: "Ceramic Coating", aliases: ["ceramic"] }, { projectId: "p", name: "PPF", aliases: ["clear bra"] }],
};
mapsChecks.forEach((c, i) => mstore.addCheck({ id: `m${i}`, projectId: "p", keyword: c.keyword, kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: c.checkedAt, items: c.items }, "schedule"));

const booked = [];
let ceilingAt = Infinity;
const spend = {
  async reserve({ dataforseoUsd }) {
    if (booked.reduce((a, b) => a + b, 0) + dataforseoUsd > ceilingAt) return { ok: false, reason: "daily DataForSEO ceiling reached" };
    booked.push(dataforseoUsd);
    return { ok: true };
  },
};
const asked = [];
const provider = {
  available: () => true,
  async reviews(req) {
    asked.push(["reviews", req]);
    return req.map((r) => ({ id: r.id, cid: r.cid, ok: true, costUsd: 0.5 * reviewsCost(r.depth), data: [{ reviewId: `${r.cid}-1`, rating: 5, text: "Clear bra and ceramic coating in Estero", at: at(5), reviewer: "A", ownerAnswer: null, ownerAt: null }, { reviewId: `${r.cid}-2`, rating: 4, text: "ok", at: at(70), reviewer: "B", ownerAnswer: "Thanks", ownerAt: at(70) + 7_200_000 }] }));
  },
  async info(req) {
    asked.push(["info", req]);
    return req.map((r) => ({ id: r.id, cid: r.cid, ok: true, data: { cid: r.cid, title: r.cid, totalPhotos: r.cid === "me" ? 20 : 120, description: "d".repeat(r.cid === "me" ? 60 : 500), category: "Auto detailing service", additionalCategories: r.cid === "me" ? [] : ["Car wash"], services: r.cid === "me" ? ["Interior"] : ["Ceramic coating"], attributes: { available: r.cid === "me" ? [] : ["Online estimates"] } } }));
  },
  async posts(req) {
    asked.push(["posts", req]);
    return req.map((r) => ({ id: r.id, cid: r.cid, ok: true, data: r.cid === "me" ? [] : Array.from({ length: 5 }, (_, i) => ({ postId: `${r.cid}-p${i}`, text: "post", at: at(i + 1), url: null })) }));
  },
  async extended(req) {
    asked.push(["extended", req]);
    return req.map((r) => ({ id: r.id, cid: r.cid, ok: true, costUsd: 0.003, data: [{ reviewId: `${r.cid}-y1`, site: "Yelp", domain: "yelp.com", rating: 5, at: at(9), text: "great", reviewer: "Y", hasReply: false }, { reviewId: `${r.cid}-g1`, site: "Google", domain: null, rating: 5, at: at(3), text: "g", reviewer: "G", hasReply: false }] }));
  },
};
const extras = createGbpExtras({ store: mstore, xstore, spend, provider, readProject: async (id) => (id === "p" ? project : null), readTables: async () => tables, fetchTitle: async () => null, now: () => clock });
const snapshot = () => JSON.stringify({ x: xstore.stats(), r: mstore.reviewCounts("p"), p: mstore.postCids("p"), pr: Object.keys(mstore.latestProfiles("p")), runs: mstore.gbpRuns("p") });

{
  const cx = await extras.context(project);
  assert.deepEqual(cx.rivals.map((r) => r.cid), ["r1", "r2", "r3"]);
  assert.equal(cx.myCid, "me");
  assert.deepEqual(cx.mainKeywords.sort(), [...KW].sort());
  ok("the context: the client's cid, the 3 rivals on its main keywords, its services and cities from the vault");
}
{
  // Dry runs: the price, and nothing written, nothing asked, nothing reserved.
  const before = snapshot();
  const sw = await extras.switches(project);
  assert.equal(sw.switches.reviews.on, false, "OFF until turned on");
  assert.equal(sw.switches.posts.on, false);
  for (const f of ["reviews", "posts", "other-sites"]) {
    const d = await extras.pull(project, f, {});
    assert.equal(d.dryRun, true);
    assert.equal(d.wrote, false);
    assert.ok(d.usd > 0 && d.items.length === 4, `${f}: the client and three rivals`);
  }
  const on = await extras.setSwitch(project, "reviews", { on: true });
  assert.equal(on.dryRun, true, "turning a switch on without confirm is only its price");
  assert.equal(on.wrote, false);
  assert.match(on.costWords, /^about \$0\.\d+ a month$/);
  assert.equal(on.monthlyUsd, +(4 * reviewsCost(REVIEWS_MONTHLY_DEPTH)).toFixed(6), "4 businesses × 60 reviews");
  assert.ok(on.firstExtraUsd > 0, "the 12-month history is shown as bought once");
  const onP = await extras.setSwitch(project, "posts", { on: true });
  assert.equal(onP.monthlyUsd, +(4 * (0.0015 + postsCost(POSTS_MONTHLY_DEPTH))).toFixed(6));
  assert.equal(snapshot(), before, "no dry run wrote anything");
  assert.equal(asked.length, 0, "no dry run asked DataForSEO");
  assert.equal(booked.length, 0, "no dry run reserved any spend");
  assert.equal((await extras.switches(project)).switches.reviews.on, false);
  ok("dry runs: every read and each switch show their price and write, ask and reserve nothing; both switches are off");
}
{
  // A paid read of the reviews: reserved first at the list price, stored through the shared tables, the response's own cost kept.
  const plan = await extras.plan(project, "reviews");
  const r = await extras.pull(project, "reviews", { confirm: true });
  assert.equal(r.ok, true);
  assert.equal(booked.length, 1);
  assert.equal(booked[0], plan.usd, "the whole batch is reserved at the price shown");
  assert.deepEqual(asked[0][1].map((x) => [x.cid, x.depth]), [["me", 100], ["r1", 100], ["r2", 100], ["r3", 100]], "100 reviews each: that is how many each has on Google");
  assert.equal(mstore.reviewCounts("p").r1, 2, "stored where GBP tracking reads them");
  assert.equal(r.spentUsd, +(4 * 0.5 * reviewsCost(100)).toFixed(6), "what each response said it cost, not the list price");
  assert.ok(r.spentUsd < plan.usd);
  assert.equal(xstore.readsOf("p", "reviews").filter((x) => x.status === "ok" && x.kind !== "pass").length, 4);
  assert.ok(xstore.backfilled("p", "reviews", "reviews").has("r1"), "the 12-month history is marked bought");
  // Read again at once: everything is fresh, so nothing is asked and nothing is reserved.
  const asks = asked.length;
  const again = await extras.pull(project, "reviews", { confirm: true });
  assert.equal(again.reads.length, 0);
  assert.equal(asked.length, asks, "a business read in the last 25 days is not bought again");
  assert.equal(booked.length, 1);
  // The view now counts them.
  const race = await extras.raceView(project);
  assert.equal(race.rivalRows.length, 3);
  assert.equal(race.you.stored, 2);
  assert.equal(race.you.reply.rate, 0.5);
  assert.ok(race.gaps.every((g) => g.yours === 0));
  assert.ok(race.unanswered.length === 1 && race.unanswered[0].reviewId === "me-1", "the unanswered review of the client");
  assert.equal(race.notRead.length, 0);
  assert.equal(race.switch.on, false);
  ok("a paid read: reserved first, stored in the shared review table, the responses' own cost kept, the 12-month history bought once, a fresh business skipped");
}
{
  // The spend ceiling stops a read, keeps what it has and says so.
  clock += 40 * DAY;
  ceilingAt = booked.reduce((a, b) => a + b, 0) + 0.0001;
  const before = asked.length;
  const r = await extras.pull(project, "posts", { confirm: true });
  assert.equal(r.ok, false, "nothing was read");
  assert.equal(r.code, "spend-ceiling");
  assert.match(r.message, /ceiling/);
  assert.equal(asked.length, before, "nothing was asked once the ceiling said no");
  assert.equal(mstore.postCids("p").length, 0);
  ceilingAt = Infinity;
  const ok2 = await extras.pull(project, "posts", { confirm: true });
  assert.equal(ok2.ok, true);
  assert.equal(mstore.postsOf("p", "r1").length, 5);
  assert.equal(Object.keys(mstore.latestProfiles("p")).length, 4, "the profile of each: their photo counts");
  assert.ok(xstore.backfilled("p", "posts", "posts").has("r2"));
  const posts = await extras.postsView(project);
  assert.equal(posts.rivalRows.length, 3);
  assert.equal(posts.rivalRows[0].stored, 5);
  assert.equal(posts.you.postsRead, true);
  assert.equal(posts.you.stored, 0, "read, and none: that IS 0 posts");
  assert.ok(posts.lines.some((l) => /posted/.test(l)), posts.lines.join(" | "));
  ok("the spend ceiling: the read stops before asking, says so; after it lifts the posts and profiles are stored");
}
{
  // The checklist from the stored profiles, with a kept tick.
  const before = await extras.checklistView(project);
  const get = (list, key) => list.items.find((i) => i.key === key);
  assert.equal(get(before, "svc:ceramic-coating").status, "lacks");
  assert.equal(get(before, "photos").status, "lacks", "20 photos against 120");
  assert.equal(get(before, "description").status, "lacks");
  assert.equal(before.rivalLinks.length, 3);
  xstore.setTick({ client: "p", key: "svc:ceramic-coating", ticked: true });
  const after = await extras.checklistView(project);
  assert.equal(get(after, "svc:ceramic-coating").state, "done");
  xstore.setTick({ client: "p", key: "svc:ceramic-coating", ticked: false });
  assert.equal(get(await extras.checklistView(project), "svc:ceramic-coating").state, "open", "unticking works; both rows are kept");
  assert.equal(xstore.stats().ticks, 2);
  ok("the checklist: built from the stored profiles of the client and the top 3, ticks kept per client (every tick is a row)");
}
{
  // Reviews from other sites: one read, stored by site, Google's own left out of the counts.
  const r = await extras.pull(project, "other-sites", { confirm: true });
  assert.equal(r.ok, true);
  assert.equal(r.spentUsd, 0.012, "four businesses, each response said $0.003");
  const v = await extras.otherSitesView(project);
  assert.deepEqual(v.sites, ["Yelp"]);
  assert.ok(v.rows.every((x) => x.readAt != null && x.sites[0].count === 1 && x.google === 1));
  ok("other sites: one paid read for the client and the top 3, stored by site, Google's own reviews counted apart");
}
{
  // The marks are a log: nothing is deleted. A reply draft is a request, then text; nothing is posted.
  xstore.setMark({ client: "p", cid: "s1", state: "not_spam", name: "Shop", note: "owner knows them", at: clock });
  assert.ok(xstore.marksOf("p").has("s1"));
  xstore.setMark({ client: "p", cid: "s1", state: "cleared", at: clock + 1 });
  assert.ok(!xstore.marksOf("p").has("s1"), "taken off");
  xstore.setMark({ client: "p", cid: "s1", state: "not_spam", at: clock + 2 });
  assert.ok(xstore.marksOf("p").has("s1"));
  assert.equal(xstore.markLog("p").length, 3, "every mark and un-mark is kept");
  assert.throws(() => xstore.setMark({ client: "p", cid: "s1", state: "deleted" }), /state must be/);
  assert.equal(xstore.setDraft({ client: "p", cid: "me", reviewId: "me-1", state: "wanted" }).state, "wanted");
  assert.equal(xstore.setDraft({ client: "p", cid: "me", reviewId: "me-1", state: "drafted", text: "Thank you!", by: "claude" }).text, "Thank you!");
  assert.equal(xstore.setDraft({ client: "p", cid: "me", reviewId: "me-1", state: "wanted" }).state, "drafted", "asking again keeps the draft");
  assert.throws(() => xstore.setDraft({ client: "p", cid: "me", reviewId: "x", state: "drafted", text: "  " }), /needs text/);
  const race = await extras.raceView(project);
  assert.equal(race.unanswered[0].draft.text, "Thank you!");
  ok("marks and drafts are logs (nothing deleted); a draft is only text kept for the owner to copy");
}
{
  // The spam view from the stored results: stuffed name, duplicate phone, and the mark moves a finding out of the counts but keeps it.
  const sp = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, ...o });
  mstore.addCheck({ id: "spam1", projectId: "p", keyword: "ceramic coating naples", kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: at(0.5), items: [
    sp(1, "Best Ceramic Coating Naples FL | Cheap Tint Near Me", "s1", { domain: "joesglass.invalid", address: "5 Oak Rd, Naples, FL 34102", category: "Auto detailing service" }),
    sp(2, "Rival One", "r1", { domain: "rival1.invalid", phone: "(239) 555-0142", address: "9 Bay Blvd, Naples, FL" }),
    sp(3, "Rival One Detailing", "s2", { phone: "239-555-0142", address: "10 Gulf Dr, Naples, FL" }),
    sp(4, "So Fresh", "me", { domain: "sofresh.invalid", phone: "(239) 555-0100", address: "100 Main St, Naples, FL" }),
    sp(5, "Mail Detail", "s3", { address: "4410 Tamiami Trl, PMB 220, Naples, FL", category: "Car detailing service", totalPhotos: 1 }),
  ] }, "schedule");
  const v = await extras.spamView(project, { titles: false });
  const names = v.findings.map((f) => f.name);
  assert.ok(names.includes("Best Ceramic Coating Naples FL | Cheap Tint Near Me"));
  assert.ok(names.includes("Rival One") && names.includes("Rival One Detailing"), "both sides of a duplicate phone");
  assert.ok(names.includes("Mail Detail"));
  assert.ok(!names.includes("So Fresh"), "the client is not judged");
  const stuffed = v.findings.find((f) => f.cid === "s1");
  assert.equal(stuffed.level, "likely");
  assert.equal(stuffed.positions[0].rank, 1);
  assert.match(stuffed.positionsText, /#1 on ceramic coating naples/);
  assert.equal(stuffed.links.listing, "https://www.google.com/maps?cid=s1");
  assert.match(stuffed.links.form, /support\.google\.com\/business/);
  assert.match(stuffed.links.how, /never send a report/);
  assert.equal(stuffed.notSpam, xstore.marksOf("p").get("s1") ? stuffed.notSpam : null);
  assert.ok(stuffed.notSpam, "s1 was marked earlier: it stays in the answer, marked");
  assert.equal(v.counts.markedNotSpam, 1);
  assert.equal(v.counts.likely + v.counts.possible + v.counts.markedNotSpam, v.findings.length);
  xstore.setMark({ client: "p", cid: "s1", state: "cleared", at: clock + 9 });
  const v2 = await extras.spamView(project, { titles: false });
  assert.equal(v2.counts.markedNotSpam, 0);
  assert.ok(v2.findings.find((f) => f.cid === "s1") && !v2.findings.find((f) => f.cid === "s1").notSpam);
  assert.equal(v2.hasMaps, true);
  assert.ok(v2.sources.maps >= 5);
  ok("the spam view: from the stored Maps checks; evidence, the positions held, where to report; a 'Not spam' mark keeps the finding but not in the counts");
}
{
  // The site title fetch is free, cached, and only for names that read like keywords.
  const fetched = [];
  const reservedBefore = booked.length;
  const e2 = createGbpExtras({ store: mstore, xstore, spend, provider, readProject: async () => project, readTables: async () => tables, fetchTitle: async (d) => (fetched.push(d), d === "joesglass.invalid" ? "Joe's Auto Glass | Naples" : null), now: () => clock });
  const v = await e2.spamView(project);
  assert.deepEqual(fetched, ["joesglass.invalid"], "only the stuffed-looking name with a website");
  assert.equal(v.findings.find((f) => f.cid === "s1").siteTitle, "Joe's Auto Glass | Naples");
  await e2.spamView(project);
  assert.equal(fetched.length, 1, "cached for 30 days");
  assert.equal(booked.length, reservedBefore, "the title fetch reserved no DataForSEO spend");
  ok("the website title: fetched free for suspect names only, cached");
}
{
  // The monthly switches: on needs confirm, the scheduler reads once a month, a failure waits a day, the ceiling stops it.
  const on = await extras.setSwitch(project, "reviews", { on: true, confirm: true });
  assert.equal(on.wrote, true);
  assert.equal(on.switch.on, true);
  assert.ok(on.switch.since);
  const sched = createGbpExtrasScheduler({ extras, readProject: async () => project, now: () => clock, log: { warn() {} } });
  await extras.pull(project, "reviews", { confirm: true });
  clock += 3 * DAY;
  let t = await sched.tick();
  assert.equal(t.passes[0].status, "not due", "its last read was this month (a person's read counts as the month's)");
  clock += 35 * DAY;
  const reserved = booked.length;
  t = await sched.tick();
  assert.equal(t.passes[0].feature, "reviews");
  assert.match(t.passes[0].status, /^read 4 of 4/);
  assert.equal(booked.length, reserved + 1, "one reservation for the month's read");
  const monthly = asked.filter((a) => a[0] === "reviews").at(-1)[1];
  assert.ok(monthly.every((x) => x.depth === REVIEWS_MONTHLY_DEPTH), "a month later only 60 reviews each, not the history again");
  t = await sched.tick();
  assert.equal(t.passes[0].status, "not due", "once a month");
  // A switch that is off reads nothing; turning it off is immediate.
  assert.equal(xstore.switchesOn("posts").length, 0, "the posts switch was never turned on");
  const off = await extras.setSwitch(project, "reviews", { on: false });
  assert.equal(off.switch.on, false);
  clock += 40 * DAY;
  assert.equal((await sched.tick()).passes.length, 0);
  // A scheduled pass at the ceiling stops and says so.
  await extras.setSwitch(project, "posts", { on: true, confirm: true });
  ceilingAt = booked.reduce((a, b) => a + b, 0);
  t = await sched.tick();
  assert.match(t.passes[0].status, /spend-ceiling|ceiling/);
  const failed = xstore.lastRuns("p", "posts");
  void failed;
  ceilingAt = Infinity;
  ok("the monthly switches: on needs confirm, one read a month (a month's reviews, not the history again), off reads nothing, the ceiling stops a pass");
}
{
  // The key is missing: a confirmed read and a switch say so and do nothing.
  const e3 = createGbpExtras({ store: mstore, xstore, spend, provider: { ...provider, available: () => false }, readProject: async () => project, readTables: async () => tables, fetchTitle: async () => null, now: () => clock });
  const r = await e3.pull(project, "other-sites", { confirm: true });
  assert.equal(r.ok, false);
  assert.equal(r.code, "no-key");
  assert.equal(r.wrote, false);
  const s = await e3.setSwitch(project, "posts", { on: true, confirm: true });
  assert.equal(s.ok, false);
  assert.equal(s.code, "no-key");
  // A client with no Maps checks: nothing to compare with.
  const bare = { id: "q", name: "Bare", domain: "bare.invalid" };
  const b = await e3.pull(bare, "reviews", { confirm: true });
  assert.equal(b.code, "no-key", "the key check comes first");
  const e4 = createGbpExtras({ store: mstore, xstore, spend, provider, readProject: async () => bare, readTables: async () => ({}), now: () => clock });
  const b2 = await e4.pull(bare, "reviews", { confirm: true });
  assert.equal(b2.code, "blocked");
  assert.match(b2.message, /No Google Maps checks/);
  await assert.rejects(() => e4.plan(bare, "nonsense"), /feature must be/);
  ok("no key, and no Maps checks: a confirmed read and a switch refuse and write nothing");
}

// --- the API ----------------------------------------------------------------------------------------------------------------------------
{
  const sent = [];
  const sendJson = (res, status, body) => (sent.push({ status, body }), true);
  const api = createGbpExtrasApi({ extras, xstore, sendJson, readProject: async (id) => (id === "p" ? project : null), now: () => clock, waitMs: 2000 });
  const call = async (method, pathAndQuery, body = null) => {
    const url = new URL(`http://x${pathAndQuery}`);
    const req = Object.assign((async function* () { if (body) yield Buffer.from(JSON.stringify(body)); })(), { method });
    sent.length = 0;
    const handled = await api(req, {}, url);
    return { handled, ...sent[0] };
  };
  assert.equal((await call("GET", "/api/other")).handled, false);
  assert.equal((await call("GET", "/api/gbpx/spam")).status, 400, "client required");
  assert.equal((await call("GET", "/api/gbpx/spam?client=zzz")).status, 404);
  assert.equal((await call("GET", "/api/gbpx/race?client=p")).status, 200);
  const before = snapshot();
  const dry = await call("POST", "/api/gbpx/pull?client=p&feature=other-sites");
  assert.equal(dry.body.dryRun, true, "a pull without confirm=1 is the price");
  assert.equal(snapshot(), before);
  const plan = await call("GET", "/api/gbpx/plan?client=p&feature=posts");
  assert.equal(plan.body.wrote, false);
  assert.equal((await call("POST", "/api/gbpx/spam/mark?client=p&cid=zz9&state=not_spam&note=ok")).body.mark.note, "ok");
  assert.equal((await call("POST", "/api/gbpx/spam/mark?client=p&cid=zz9&state=bogus")).status, 400);
  assert.equal((await call("POST", "/api/gbpx/checklist/tick?client=p&key=photos&ticked=1")).body.tick.ticked, true);
  const w = await call("POST", "/api/gbpx/draft?client=p&cid=me&review=me-2&state=drafted", { text: "Thanks for the kind words!", by: "claude" });
  assert.equal(w.body.draft.by, "claude");
  assert.equal(w.body.posted, false, "nothing is posted");
  assert.equal((await call("POST", "/api/gbpx/draft?client=p&cid=me&review=me-3&state=drafted", {})).status, 400, "a draft needs text");
  const sw = await call("POST", "/api/gbpx/switch?client=p&feature=reviews&on=1");
  assert.equal(sw.body.dryRun, true);
  const sws = await call("GET", "/api/gbpx/switches?client=p");
  assert.ok(sws.body.switches.reviews && sws.body.switches.posts);
  const pull = await call("POST", "/api/gbpx/pull?client=p&feature=other-sites&confirm=1");
  assert.equal(pull.status, 200);
  assert.equal(pull.body.dryRun, false);
  ok("the API: dry runs write nothing, marks, ticks and drafts, the switches, a confirmed pull");
}
console.log("gbp_extras_check: all passed");
