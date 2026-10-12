// Keyword cannibalisation: which keywords two pages fight over, and how badly.
// Run: node test/cannibalisation_check.mjs
import assert from "node:assert/strict";
import { cannibalIssueKey, findCannibalisation, isBusinessProfileUrl } from "../src/lib/rank/cannibalisation.ts";

const S = "https://client.example";
const row = (query, page, impressions, position, clicks = 0) => ({ query, page: `${S}${page}`, impressions, position, clicks });

const rows = [
  // A close split between the service page and a blog post: high.
  row("ceramic coating naples", "/ceramic-coating/", 500, 8, 20),
  row("ceramic coating naples", "/blog/ceramic-guide/", 400, 11, 5),
  row("ceramic coating naples", "/", 30, 40), // position 40: out of the running
  // The same two pages again, lighter: medium (second takes 25%).
  row("ceramic coating cost", "/ceramic-coating/", 300, 12),
  row("ceramic coating cost", "/blog/ceramic-guide/", 100, 14),
  // Spellings of one page are one page: not cannibalised.
  row("window tint", "/window-tint/", 300, 5),
  row("window tint", "/window-tint/#faq", 200, 5),
  row("window tint", "/window-tint?ref=nav", 100, 6),
  // The Business Profile link (map pack) next to the organic page: not cannibalisation.
  row("ppf near me", "/?utm_source=GBP&utm_medium=Click", 600, 1.1),
  row("ppf near me", "/ppf/", 300, 14),
  // A target that is not leading: high, whatever the split.
  row("paint correction", "/blog/paint-correction-worth-it/", 400, 9),
  row("paint correction", "/paint-correction/", 60, 18),
  // A small second page: low.
  row("auto detailing", "/auto-detailing/", 900, 4),
  row("auto detailing", "/area/estero/", 110, 12),
  // Branded: left out by default.
  row("client co reviews", "/", 200, 1),
  row("client co reviews", "/reviews/", 180, 2),
  // Too few impressions to judge.
  row("tiny keyword", "/a/", 6, 5),
  row("tiny keyword", "/b/", 6, 5),
];
const isBranded = (q) => q.includes("client co");
const targetFor = (q) => (q === "paint correction" ? `${S}/paint-correction/` : undefined);

const r = findCannibalisation(rows, { isBranded, targetFor });
const by = (q) => r.keywords.find((k) => k.query === q);

assert.deepEqual(
  r.keywords.map((k) => [k.query, k.severity]),
  [
    ["ceramic coating naples", "high"],
    ["paint correction", "high"],
    ["ceramic coating cost", "medium"],
    ["auto detailing", "low"],
  ],
  "high first, then by impressions split off",
);
const naples = by("ceramic coating naples");
assert.equal(naples.pages.length, 2, "the homepage at #40 is not competing");
assert.equal(naples.minorPages, 1);
assert.equal(naples.splitImpressions, 400);
assert.ok(Math.abs(naples.topShare - 500 / 900) < 1e-9);
assert.match(naples.reason, /close split/);
assert.equal(by("window tint"), undefined, "a #fragment or a query string is the same page");
assert.equal(by("ppf near me"), undefined, "the map-pack listing does not cannibalise the organic page");
const pc = by("paint correction");
assert.equal(pc.targetLeads, false);
assert.ok(pc.pages.find((p) => p.isTarget), "the target is among the competing pages");
assert.match(pc.reason, /meant to win is competing but not leading/);
assert.equal(by("client co reviews"), undefined, "branded left out");
assert.equal(by("tiny keyword"), undefined, "under 20 impressions is not judged");
assert.equal(r.totals.brandedSkipped, 1);
assert.equal(r.totals.keywordsChecked, 6, "every keyword with enough impressions that is not branded");
assert.deepEqual(r.totals.bySeverity, { high: 2, medium: 1, low: 1 });

// The pair that keeps meeting comes first.
assert.equal(r.pairs[0].keywords, 2);
assert.deepEqual([r.pairs[0].a, r.pairs[0].b].map((u) => u.replace(S, "")).sort(), ["/blog/ceramic-guide/", "/ceramic-coating/"]);
assert.deepEqual(r.pairs[0].topKeywords, ["ceramic coating naples", "ceramic coating cost"]);

// Options.
const withBrand = findCannibalisation(rows, { isBranded, includeBranded: true });
assert.ok(withBrand.keywords.some((k) => k.query === "client co reviews"));
const withProfile = findCannibalisation(rows, { includeBusinessProfile: true });
assert.ok(withProfile.keywords.some((k) => k.query === "ppf near me"), "counted when asked");
const noProfile = findCannibalisation(rows, {});
assert.equal(noProfile.keywords.find((k) => k.query === "auto detailing").mapPackShare, undefined);
const ppfOnly = findCannibalisation([...rows, row("ppf near me", "/ppf-guide/", 250, 15)], {});
assert.ok(Math.abs(ppfOnly.keywords.find((k) => k.query === "ppf near me").mapPackShare - 600 / 1150) < 1e-9, "the map pack's share is reported");
const excluded = findCannibalisation(rows, { isExcludedPage: (u) => u.includes("/blog/") });
assert.ok(!excluded.keywords.some((k) => k.query === "ceramic coating naples"), "an excluded page does not compete");
console.log("cannibalisation ok");

// Business Profile links.
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=GBP&utm_medium=Click"), true);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=google&utm_campaign=gmb"), true);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=Google+My+Business"), true);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_campaign=google_business_profile"), true);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=newsletter"), false);
assert.equal(isBusinessProfileUrl("https://x.com/roadmaps/?utm_source=bitmaps"), false);
assert.equal(isBusinessProfileUrl("https://x.com/"), false);
assert.equal(cannibalIssueKey("  Ceramic Coating Naples "), "cannibal:ceramic coating naples");
// The profile link must not dilute the split between two real pages: 900 profile / 80 page A / 20 page B is an 80/20 split of the
// ORGANIC impressions, not 8% / 2%.
{
  const gbp = (query, impressions, position) => ({ query, page: `${S}/?utm_source=GBP&utm_medium=Click`, impressions, position, clicks: 0 });
  const diluted = findCannibalisation(
    [gbp("local tint", 900, 2), row("local tint", "/tint-a/", 80, 6), row("local tint", "/tint-b/", 20, 9)],
    {},
  );
  const k = diluted.keywords.find((x) => x.query === "local tint");
  assert.ok(k, "the split is found even though the profile link takes most of the impressions");
  assert.ok(Math.abs(k.pages[0].share - 0.8) < 1e-9, `page A's share is of the organic impressions (${k?.pages[0].share})`);
  assert.ok(Math.abs(k.mapPackShare - 0.9) < 1e-9, "and the map pack's share is still reported against everything");
}
console.log("business profile links ok");
