// The business profile gap (docs/COMP-GAP-PLAN.md, Part G), the pure rules: map competitors per keyword (suggest, choose, the main keywords'
// chosen ones), who is read (the client, the chosen, the main competitors, the busiest; at most 25; what the owner agreed), the gap itself
// (counts with evidence, services only when known, attributes the client lacks, numbers against the median) and its fingerprint, and the
// owner-only Decisions cards from Jev's answers (contract §14.3).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/gbp_gap_check.ts
import assert from "node:assert/strict";
import { collectBusinesses, selectBusinesses, type GbpRow } from "../src/lib/gbp/compare.ts";
import { buildGap, gapFingerprint, gapJobPayload } from "../src/lib/gbp/gap.ts";
import { LEGACY_BUSINESSES, MAX_BUSINESSES, normalizeTracking, readCap, trackingCost } from "../src/lib/gbp/tracking.ts";
import type { GbpMapItem } from "../src/lib/gbp/types.ts";
import { MAX_MAP_COMPETITORS, chosenForMoney, moneyKeywords, suggestMapCompetitors, topMapsPick, withMapCompetitors } from "../src/lib/rank/mapCompetitors.ts";
import { decisionsFromResults, gmbKindOf, workInputOf } from "../src/lib/linkmap/decisions.ts";
import { buildWorkItem } from "../src/lib/work/model.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const ID = { domain: "client.invalid", names: ["Client Detailing"], cid: "42" };

// --- map competitors: suggest, choose, the main keywords' chosen ones ---------------------------------------------------------------------
const maps = (rank: number, title: string, cid: string | undefined, extra: Partial<GbpMapItem> = {}): GbpMapItem => ({ type: "maps", rankGroup: rank, title, ...(cid ? { cid } : {}), category: "Car detailing service", ...extra });
const CHECK: GbpMapItem[] = [
  maps(1, "Rival A", "111", { domain: "a.invalid", ratingValue: 4.8, ratingVotes: 100 }),
  maps(2, "Client Detailing", "42", { domain: "client.invalid" }),
  maps(3, "Cash Detail", undefined),
  maps(4, "Rival B", "222"),
  maps(5, "Rival C", "333"),
  maps(6, "Rival D", "444"),
  maps(7, "Rival E", "555"),
  maps(8, "Rival F", "666"),
];
{
  const { suggestions, skippedNoCid } = suggestMapCompetitors(CHECK, ID);
  assert.deepEqual(suggestions.map((s) => s.cid), ["111", "222", "333", "444", "555", "666"], "the map pack in order, the client's own listing and a listing with no Google id left out");
  assert.equal(skippedNoCid, 1);
  assert.deepEqual(suggestions[0], { cid: "111", name: "Rival A", domain: "a.invalid", position: 1, category: "Car detailing service", rating: 4.8, reviews: 100 });
  assert.deepEqual(topMapsPick(suggestions, 5).map((s) => s.cid), ["111", "222", "333", "444", "555"], "the top 5");
  // The client is found by cid, website or exact name, even when its cid isn't known.
  assert.ok(!suggestMapCompetitors(CHECK, { domain: "client.invalid" }).suggestions.some((s) => s.cid === "42"));

  const now = 1_000;
  const picks = withMapCompetitors(undefined, [{ cid: "111", name: "Rival A", domain: "https://www.a.invalid/x" }, { cid: "222" }, { cid: "111" }], "user", now, ID);
  assert.deepEqual(picks, [{ cid: "111", name: "Rival A", domain: "a.invalid", chosenBy: "user", since: now }, { cid: "222", name: "222", chosenBy: "user", since: now }], "each once, the website folded, a bare cid kept");
  const again = withMapCompetitors(picks, [{ cid: "222" }, { cid: "333", name: "Rival C" }], "claude", 2_000, ID);
  assert.deepEqual(again.map((c) => [c.cid, c.chosenBy, c.since]), [["222", "user", now], ["333", "claude", 2_000]], "a kept one keeps its date and who chose it");
  assert.throws(() => withMapCompetitors(undefined, [{ cid: "42", name: "Client Detailing" }], "user", now, ID), /own listing/);
  assert.throws(() => withMapCompetitors(undefined, [{ cid: "a b" }], "user", now, ID), /not a Google listing id/);
  assert.throws(() => withMapCompetitors(undefined, Array.from({ length: MAX_MAP_COMPETITORS + 1 }, (_, i) => ({ cid: `c${i}` })), "user", now, ID), /at most 10/);

  const kw = (query: string, o: object) => ({ projectId: "p1", query, status: "active", ...o });
  const c = (cid: string, since: number, name = cid) => ({ cid, name, chosenBy: "user" as const, since });
  const list = [
    kw("a", { tier: "money", mapCompetitors: [c("111", 5), c("222", 3)] }),
    kw("b", { tier: "money", mapCompetitors: [c("222", 9), c("333", 1)] }),
    kw("c", { tier: "supporting", mapCompetitors: [c("444", 1)] }),
    kw("d", { tier: "money", status: "retired", mapCompetitors: [c("555", 1)] }),
    kw("e", { mapCompetitors: [c("666", 1)] }),
  ];
  assert.deepEqual(moneyKeywords(list).map((k) => k.query), ["a", "b"], "main keyword = tier money, active");
  const chosen = chosenForMoney(list);
  assert.deepEqual(chosen.map((x) => [x.cid, x.keywords]), [["222", ["a", "b"]], ["333", ["b"]], ["111", ["a"]]], "each business once, the one chosen on most keywords first, then the earliest chosen");
  assert.equal(chosen[0].since, 3, "the earliest choice");
  ok("map competitors: the map pack's top businesses (not the client, none without a cid), top 5, choosing keeps date and chooser, own listing / bad id / more than 10 refused, only the main keywords' choices count, each business once");
}

// --- who is read ---------------------------------------------------------------------------------------------------------------------------
{
  const checks = [{ keyword: "k", checkedAt: 1_000, items: CHECK }];
  const all = collectBusinesses(checks, ID);
  const keys = (bs: { cid: string | null }[]) => bs.map((b) => b.cid);
  const plain = selectBusinesses(all, new Set<string>());
  assert.deepEqual(keys(selectBusinesses(all, new Set<string>(), { chosen: [] })), keys(plain), "with nothing chosen it is the old selection");
  const sel = selectBusinesses(all, new Set(["666"]), { max: 25, chosen: [{ cid: "555", name: "Rival E" }, { cid: "999", name: "Gone Shop", domain: "gone.invalid" }, { cid: "42", name: "Client Detailing" }, { cid: "555", name: "again" }] });
  assert.deepEqual(keys(sel).slice(0, 4), ["42", "555", "999", "666"], "the client, then the chosen (in order, once each, the client's own cid ignored), then the main competitors");
  const stub = sel.find((b) => b.cid === "999")!;
  assert.deepEqual([stub.name, stub.domain, stub.checkedAt, stub.isYou], ["Gone Shop", "gone.invalid", 0, false], "a chosen business not in the newest check is read by its cid alone");
  assert.equal(new Set(keys(sel)).size, sel.length, "each business once");
  assert.equal(selectBusinesses(all, new Set<string>(), { max: 3, chosen: [{ cid: "555", name: "E" }, { cid: "666", name: "F" }, { cid: "444", name: "D" }] }).length, 3, "at most max");

  assert.equal(MAX_BUSINESSES, 25);
  assert.equal(LEGACY_BUSINESSES, 10);
  assert.equal(readCap(undefined), 25, "asking what a switch would cost counts every business");
  assert.equal(readCap({ on: true }), 10, "a switch made before the map competitors reads what it was agreed at");
  assert.equal(readCap({ on: true, businesses: 18 }), 18);
  assert.equal(readCap({ on: true, businesses: 99 }), 25);
  assert.equal(normalizeTracking({ on: true, businesses: 12.7 }).businesses, 12);
  assert.equal(normalizeTracking({ on: true }).businesses, undefined);
  const c25 = trackingCost(25, { on: true });
  assert.equal(c25.businesses, 25);
  assert.ok(c25.usd > trackingCost(10, { on: true }).usd * 2, "25 businesses cost more than 2x 10: the switch shows it");
  ok("who is read: the client, the chosen map competitors (once each), the main competitors, the busiest; up to 25; what the owner agreed caps a switch that is on; the cost grows with the count");
}

// --- the gap -------------------------------------------------------------------------------------------------------------------------------
const row = (name: string, cid: string, o: Partial<GbpRow> = {}): GbpRow => ({
  key: `cid:${cid}`, cid, name, domain: `${cid}.invalid`, isYou: false, categories: [], mapKeywords: 1, bestMaps: 1, checkedAt: Date.parse("2026-10-11T10:00:00Z"), source: "profile", asOf: "2026-10-12", ...o,
});
const YOU = row("Client Detailing", "42", {
  isYou: true, primaryCategory: "Auto detailing service", categories: ["Car wash"], services: ["Ceramic coating"], attributes: ["Wi-Fi"], reviews: 40, rating: 4.4, reviews30: 3, replyRate: 0.2, photos: 8, posts30: 0, hoursPerWeek: 45, topics: [{ topic: "ceramic coating", count: 5 }],
});
const RIVALS = [
  row("Rival A", "111", { primaryCategory: "Car detailing service", categories: ["Paint protection film service", "Window tinting service"], services: ["Paint protection film", "Ceramic coating"], attributes: ["Online estimates", "Wi-Fi"], reviews: 120, rating: 4.8, reviews30: 8, replyRate: 0.8, photos: 80, posts30: 6, hoursPerWeek: 55, topics: [{ topic: "ceramic coating", count: 9 }, { topic: "paint correction", count: 7 }] }),
  row("Rival B", "222", { primaryCategory: "Car detailing service", categories: ["Paint protection film service"], services: ["Paint protection film"], attributes: ["Online estimates"], reviews: 140, rating: 4.9, reviews30: 9, replyRate: 0.7, photos: 90, posts30: 4, hoursPerWeek: 50, topics: [{ topic: "paint correction", count: 4 }] }),
  row("Rival C", "333", { primaryCategory: "Car detailing service", categories: ["Paint protection film service", "Window tinting service"], services: ["Paint protection film"], attributes: ["Online estimates"], reviews: 150, rating: 4.7, reviews30: 10, replyRate: 0.9, photos: 100, posts30: 8, hoursPerWeek: 60, topics: [{ topic: "paint correction", count: 6 }] }),
  row("Rival D", "444", { primaryCategory: "Car detailing service", categories: ["Paint protection film service"], services: ["Window tint"], attributes: ["Wi-Fi"], reviews: 180, rating: 4.8, reviews30: 12, replyRate: 0.6, photos: 70, posts30: 5, hoursPerWeek: 52 }),
  row("Rival E", "555", { primaryCategory: "Auto detailing service", categories: [], services: ["Car wash"], attributes: [], reviews: 200, rating: 4.6, reviews30: 6, replyRate: 0.8, photos: 120, posts30: 7, hoursPerWeek: 56 }),
];
{
  const g = buildGap({ keyword: "auto detailing naples", you: YOU, competitors: RIVALS });
  const text = g.lines.map((l) => l.text);
  assert.equal(g.asOf, "2026-10-12");
  assert.deepEqual(g.mainCategory.items.map((i) => [i.label, i.count]), [["Car detailing service", 4], ["Auto detailing service", 1]]);
  assert.ok(text.includes(`4 of 5 use "Car detailing service" as the main category; yours is "Auto detailing service".`), JSON.stringify(text));
  assert.ok(text.includes(`4 of 5 list "Paint protection film service" as an extra category; you don't.`), JSON.stringify(text));
  assert.ok(text.includes(`2 of 5 list "Window tinting service" as an extra category; you don't.`));
  const ppf = g.lines.find((l) => l.id === "category:paint protection film service")!;
  assert.deepEqual(ppf.evidence, ["Rival A, read 2026-10-12", "Rival B, read 2026-10-12", "Rival C, read 2026-10-12", "Rival D, read 2026-10-12"], "which businesses, read on which day");
  assert.equal(ppf.clientHas, false);
  assert.ok(!g.lines.some((l) => l.id === "category:car wash"), "a category the client has is not a gap");
  // Services: only the ones the profile snapshots list; the client's own listed one is not a gap.
  assert.equal(g.services.known, true);
  assert.ok(text.includes(`3 of 5 list the service "Paint protection film"; you don't.`));
  assert.ok(!text.some((t) => t.includes(`"Ceramic coating"`) && /you don't/.test(t)), "the client already lists Ceramic coating");
  // Attributes: the available ones the client lacks (it was read, so "you don't" can be said).
  assert.equal(g.attributes.clientKnown, true);
  assert.ok(text.includes(`3 of 4 have the attribute "Online estimates"; you don't.`), "of = the competitors whose profile listed attributes (4), not all 5");
  assert.ok(!text.some((t) => t.includes(`"Wi-Fi"`)), "the client has Wi-Fi");
  // Review topics: raised by most of them, none of the client's reviews.
  assert.ok(text.includes(`Customers of 3 of 5 competitors mention "paint correction"; none of yours do.`), JSON.stringify(text));
  assert.ok(!text.some((t) => t.includes(`"ceramic coating"`)), "the client's customers do mention ceramic coating");
  // Numbers against the median.
  const M = Object.fromEntries(g.metrics.map((m) => [m.id, m]));
  assert.deepEqual([M.reviews.median, M.reviews.you, M.reviews.behind], [150, 40, true]);
  assert.deepEqual([M.reviews30.median, M.reviews30.you], [9, 3]);
  assert.equal(M.hoursPerWeek.behind, false, "45 h against 55 is not far enough behind to say so");
  assert.ok(text.includes("They get about 9 reviews a month (median); you get 3."));
  assert.ok(text.includes("They reply to 80% of reviews (median); you reply to 20%."));
  assert.ok(text.some((t) => /^They show about 90 photos \(median\); you show 8\.$/.test(t)));
  assert.ok(text.some((t) => /^They post about 6 times a month \(median\); you posted 0 in the last 30 days\.$/.test(t)));
  assert.ok(!text.some((t) => /hours a week/.test(t)));
  // Evidence, never a decision.
  assert.ok(g.lines.every((l) => l.evidence.length > 0 && !/\b(should|must|need to|add this|change your)\b/i.test(l.text)), "every line carries its evidence and none tells the owner what to do");
  ok("the gap: main category counted with the client's, extra categories and services with who lists them and the day each was read, attributes the client lacks, numbers against the median, no line a decision");

  // What the data doesn't have is not made up.
  const bare = buildGap({ keyword: "k", you: null, competitors: RIVALS.map((r) => ({ ...r, services: undefined, attributes: undefined, topics: undefined })), notRead: [{ cid: "777", name: "Not read" }] });
  assert.equal(bare.you, null);
  assert.equal(bare.services.known, false);
  assert.equal(bare.attributes.clientKnown, false);
  assert.ok(bare.extraCategories.every((i) => i.clientHas === null), "no client listing: nobody can say it lacks anything");
  assert.ok(bare.lines.every((l) => l.clientHas === null));
  assert.deepEqual(bare.notRead, [{ cid: "777", name: "Not read" }]);
  assert.ok(bare.metrics.every((m) => m.you === null && m.behind === null));
  const mapOnly = buildGap({ keyword: "k", you: { ...YOU, source: "maps", asOf: undefined, checkedAt: Date.parse("2026-10-09T00:00:00Z"), services: undefined, attributes: undefined }, competitors: RIVALS });
  assert.equal(mapOnly.attributes.clientKnown, false, "the client's profile hasn't been read by tracking: no 'you don't' for attributes");
  assert.equal(mapOnly.you!.readOn, "2026-10-09");
  ok("the gap: nothing invented (no client listing, no services, attributes not read, chosen businesses not read yet)");

  // The fingerprint changes when the gap's content does, not when a profile was re-read.
  const fp = gapFingerprint(g);
  const reread = buildGap({ keyword: "auto detailing naples", you: { ...YOU, asOf: "2026-10-13" }, competitors: RIVALS.map((r) => ({ ...r, asOf: "2026-10-13", reviews: (r.reviews ?? 0) + 1 })) });
  assert.equal(gapFingerprint(reread), fp, "a re-read on another day with a review or two more is the same gap");
  const added = buildGap({ keyword: "auto detailing naples", you: YOU, competitors: RIVALS.map((r) => (r.cid === "555" ? { ...r, categories: ["Paint protection film service"] } : r)) });
  assert.notEqual(gapFingerprint(added), fp, "a competitor adding a category is a new gap");
  assert.notEqual(gapFingerprint(buildGap({ keyword: "auto detailing naples", you: YOU, competitors: RIVALS.slice(0, 4) })), fp, "a different set of competitors is a new gap");
  assert.notEqual(gapFingerprint(buildGap({ keyword: "auto detailing naples", you: { ...YOU, categories: ["Car wash", "Paint protection film service"] }, competitors: RIVALS })), fp, "the client changing its own profile is a new gap");
  ok("fingerprint: stable across re-reads, changes with a new competitor, category or a change on the client's own profile");

  const payload = gapJobPayload(g, YOU, RIVALS, [{ name: "Ceramic coating", url: "https://client.invalid/ceramic/" }]);
  assert.deepEqual([payload.schemaVersion, payload.keyword, payload.competitors.length, payload.label], [1, "auto detailing naples", 5, "evidence-not-a-decision"]);
  assert.deepEqual(payload.client!.extraCategories, ["Car wash"]);
  assert.deepEqual([payload.competitors[0].name, payload.competitors[0].readOn, payload.competitors[0].mainCategory, payload.competitors[0].reviewsLast30, payload.competitors[0].services], ["Rival A", "2026-10-12", "Car detailing service", 8, ["Paint protection film", "Ceramic coating"]]);
  assert.deepEqual(payload.servicePages, [{ name: "Ceramic coating", url: "https://client.invalid/ceramic/" }]);
  ok("the job payload (§14.3): the client's and each competitor's categories, services, attributes and numbers, the read day, the client's service pages");
}

// --- Jev's answers become owner-only Decisions cards -------------------------------------------------------------------------------------------
{
  const result = (answer: string, why = "competitors-list-it") => ({
    kind: "gbp_decide",
    subjectKey: "gbp_decide|p1|auto detailing naples",
    scoredAt: 5,
    stale: null,
    payload: {
      schemaVersion: 1,
      decisions: [
        { type: "category", subject: "Paint protection film service", answer, reason: why, confidence: 0.8, given: ["4 of 5 competitors list it (read 2026-10-12)"] },
        { type: "service-page", subject: "Ceramic coating", answer: "needs-page", reason: "Services need a page", confidence: 1.7, given: "Rival A, Rival B list it" },
        { type: "attribute", subject: "Online estimates", answer: "skip", reason: "" },
        { type: "category", subject: "Window tinting service", answer: "add", reason: "[withheld: x]" },
      ],
    },
  });
  const ds = decisionsFromResults("p1", [result("add")], { domain: "client.invalid" });
  assert.equal(ds.length, 2, "a 'skip' is an answer, not work; a withheld text is never a card");
  const [cat, svc] = ds.sort((a, b) => a.what.localeCompare(b.what));
  assert.deepEqual([cat.kind, cat.ownerOnly, cat.changeType, cat.subject, cat.keyword, cat.answer, cat.confidence, cat.why], ["gbp", true, "category", "Paint protection film service", "auto detailing naples", "add", 0.8, "competitors-list-it"]);
  assert.equal(svc.confidence, 1, "a confidence is held to 0–1");
  assert.match(cat.key, /^lmd:g:auto detailing naples:[0-9a-f]{8}$/);
  assert.deepEqual(cat.evidence, ["4 of 5 competitors list it (read 2026-10-12)"]);
  assert.deepEqual(cat.apply, [], "nothing is applied: RankLens never changes a profile");
  assert.equal(svc.evidence[0], "Rival A, Rival B list it", "given as text is kept as one line");
  // The same subject is the same card, whatever the answer or the wording.
  assert.equal(decisionsFromResults("p1", [result("maybe", "reworded-reason")], {}).find((d) => d.subject === "Paint protection film service")!.key, cat.key);
  // Work items: gmb-* kinds, the owner-only note, no URLs as evidence.
  assert.deepEqual(["category", "service", "post", "photos", "reviews", "hours", "attribute", "other"].map((t) => gmbKindOf(t)), ["gmb-categories", "gmb-services", "gmb-post", "gmb-photos", "gmb-reviews", "gmb-hours", "gmb-hours", "gmb-hours"]);
  assert.equal(gmbKindOf("service-page", "needs-page"), "service-page", "a service with no page that needs one is a page job");
  assert.equal(gmbKindOf("service-page", "gbp-entry-only"), "gmb-services", "a GBP service entry only is a profile job");
  const w = workInputOf(cat);
  assert.deepEqual([w.kind, w.source, w.subjectKind, w.dedupeKey, w.evidenceUrls, w.keyword], ["gmb-categories", "linkmap", "site", cat.key, [], "auto detailing naples"]);
  assert.match(w.notes, /Owner only/);
  assert.match(w.notes, /never changes a Google Business Profile/);
  assert.match(w.notes, /Given: 4 of 5 competitors list it/);
  assert.equal(workInputOf(svc).kind, "service-page");
  assert.match(w.notes, /Answer: add \(confidence 80%, an estimate\)/);
  assert.match(w.clientLine, /^Updated your Google Business Profile/);
  const item = buildWorkItem({ ...w, projectId: "p1" }, "wi-1", { now: 1, today: "2026-10-12", month: "2026-10" });
  assert.deepEqual([item.kind, item.area, item.source, item.dedupeKey], ["gmb-categories", "gmb", "linkmap", cat.key]);
  ok("Decisions: Jev's gbp_decide answers become owner-only cards with a key from the subject, 'no' and withheld text left out, a gmb-* work item with the owner-only note, nothing applied");
}

console.log("gbp gap: all checks passed");
