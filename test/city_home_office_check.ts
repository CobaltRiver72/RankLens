// Home and office city queries (Kalraj 2026-10-23: "we have a wide variety of clients: home, office tints, car tints, wraps"): kept when the client
// offers that service, otherwise held in their own flagged group, never silently dropped; excludeWords still overrides.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/city_home_office_check.ts
import assert from "node:assert/strict";
import { cityCandidates, offersHomeOfficeWork } from "../src/lib/local/cityCandidates.ts";
import type { LocalEnrichment } from "../src/lib/local/enrichLocal.ts";

assert.equal(offersHomeOfficeWork(["Window Tinting", "Paint protection film", "auto"]), false);
for (const t of ["Residential window tint", "Home tinting", "commercial tint", "Office window film", "flat glass", "Flat-glass film", "Architectural film", "window-tint, residential"]) assert.equal(offersHomeOfficeWork([t]), true, t);
assert.equal(offersHomeOfficeWork(["homepage banner"]), false, "a word boundary, not a substring");
assert.equal(offersHomeOfficeWork([null, undefined, ""]), false);

const place = { name: "Canton", region: "GA" };
const SITE = [
  { url: "https://x.invalid/service-areas/", kind: "locindex" },
  { url: "https://x.invalid/service-areas/canton/", kind: "location" },
];
const services = [{ name: "Window Tinting", synonyms: ["window tint"] }];
const queries = [
  { query: "window tint canton ga", clicks: 5, impressions: 80, position: 7 },
  { query: "residential window tint canton ga", clicks: 2, impressions: 30, position: 9 },
  { query: "office window tint canton ga", clicks: 0, impressions: 3, position: 12 }, // under the bar
];
const enrich = (q: string): LocalEnrichment => ({ place: { name: "Canton", region: "GA" } as never, service: /tint/.test(q) ? "Window Tinting" : null, branded: false, competitor: false } as never);
const base = { queries, queryPages: [], sitePages: SITE, places: [place], services, enrich, roster: new Map() };

// A client that does not list home or office work: the query is held in its own group, flagged.
const no = cityCandidates({ ...base, offersHomeOffice: false });
assert.deepEqual(no.cities[0].candidates.map((c) => c.keyword), ["window tint canton ga"]);
assert.deepEqual(no.homeAndOffice.map((g) => [g.city, g.candidates.map((c) => c.keyword)]), [["Canton", ["residential window tint canton ga"]]]);
assert.equal(no.homeAndOffice[0].candidates[0].homeOffice, true);
assert.equal(no.dropped.residentialOrCommercial, 0);
assert.equal(no.dropped.belowMinImpressions, 1, "the bar still applies to the held ones");
assert.equal(no.totals.homeAndOfficeHeld, 1);

// A client that does: kept among the candidates, flagged, no group.
const yes = cityCandidates({ ...base, offersHomeOffice: true });
assert.deepEqual(yes.cities[0].candidates.map((c) => c.keyword), ["window tint canton ga", "residential window tint canton ga"]);
assert.equal(yes.cities[0].candidates[1].homeOffice, true);
assert.equal(yes.cities[0].candidates[0].homeOffice, undefined);
assert.deepEqual(yes.homeAndOffice, []);
assert.equal(yes.totals.homeOffice, 1);

// excludeWords overrides either way: those words drop; [] keeps all with no flag.
const drop = cityCandidates({ ...base, offersHomeOffice: true, excludeWords: ["residential"] });
assert.deepEqual(drop.cities[0].candidates.map((c) => c.keyword), ["window tint canton ga"]);
assert.equal(drop.dropped.residentialOrCommercial, 1);
assert.deepEqual(drop.homeAndOffice, []);
const all = cityCandidates({ ...base, offersHomeOffice: false, excludeWords: [] });
assert.equal(all.cities[0].candidates.length, 2);
assert.equal(all.cities[0].candidates[1].homeOffice, undefined);
assert.deepEqual(all.homeAndOffice, []);
console.log("city home and office check: passed");
