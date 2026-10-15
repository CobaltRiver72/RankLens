// The category Google shows the client on each search (src/lib/gbp/categoryBySearch.ts): the shown category per keyword, whether it fits the
// keyword's service, what the top 3 / top 10 show, the gap with counts ("4 of the top 5"), and a keyword with no Google Maps check.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/category_by_search_check.ts
import assert from "node:assert/strict";
import { categoryBySearch, categoryKind } from "../src/lib/gbp/categoryBySearch";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const id = { domain: "nvscustoms.com", names: ["NVS Customs - Window Tinting"], cid: null };
const nvs = (rankGroup: number, category: string, additionalCategories: string[] = ["Auto window tinting service"]) => ({ type: "maps", rankGroup, title: "NVS Customs - Window Tinting", domain: "nvscustoms.com", category, additionalCategories });
const rival = (rankGroup: number, category: string) => ({ type: "maps", rankGroup, title: `Rival ${rankGroup}`, domain: `rival${rankGroup}.com`, category, additionalCategories: [] as string[] });

const checks = [
  // A tint search: NVS 4th, shown as "Window tinting service", rivals the same.
  { keyword: "window tinting wilmington nc", checkedAt: 10, items: [rival(1, "Window tinting service"), rival(2, "Window tinting service"), rival(3, "Auto window tinting service"), nvs(4, "Window tinting service"), rival(5, "Window tinting service"), rival(6, "Window tinting service")] },
  // A PPF search: NVS shown as "Car detailing service"; 4 of the top 5 rivals show "Paint protection film service".
  { keyword: "ppf wilmington nc", checkedAt: 20, items: [rival(1, "Paint protection film service"), rival(2, "Paint protection film service"), nvs(3, "Car detailing service", ["Window tinting service"]), rival(4, "Paint protection film service"), rival(5, "Paint protection film service"), rival(6, "Car detailing service"), rival(7, "Car detailing service")] },
  // An older check of the same PPF search: the newest one wins.
  { keyword: "ppf wilmington nc", checkedAt: 5, items: [rival(1, "Car detailing service"), nvs(2, "Car detailing service")] },
  // A search the client is not in.
  { keyword: "paint protection film", checkedAt: 30, items: [rival(1, "Paint protection film service"), rival(2, "Paint protection film service"), rival(3, "Paint protection film service")] },
];
const keywords = [{ query: "window tinting wilmington nc" }, { query: "ppf wilmington nc" }, { query: "paint protection film" }, { query: "ceramic coating wilmington nc" }, { query: "old keyword", status: "retired" as const }];
const services = [{ name: "Window Tinting" }, { name: "Paint Protection Film (PPF)" }, { name: "Ceramic Coating" }];

const r = categoryBySearch({ checks, keywords, identity: id, services });
const row = (k: string) => r.keywords.find((x) => x.keyword === k)!;

// The shown category per keyword, from the newest check.
assert.equal(row("window tinting wilmington nc").shown, "Window tinting service");
assert.equal(row("window tinting wilmington nc").rank, 4);
assert.equal(row("ppf wilmington nc").shown, "Car detailing service", "the newest check of the keyword, not the older one");
assert.equal(row("ppf wilmington nc").checkedAt, 20);
assert.deepEqual(row("ppf wilmington nc").shownAlso, ["Window tinting service"]);
assert.equal(r.keywords.length, 4, "a retired keyword is left out");
ok("the category Google showed for the client, per keyword, from its newest Google Maps check");

// Matching to the keyword's service.
assert.equal(categoryKind("Window tinting service"), "Window tinting");
assert.equal(categoryKind("Auto window tinting service"), "Window tinting");
assert.equal(categoryKind("Car detailing service"), "Auto detailing");
assert.equal(categoryKind("Paint protection film service"), "PPF");
assert.equal(categoryKind("Auto body shop"), null, "no rule for it: unknown, not a mismatch");
assert.equal(row("window tinting wilmington nc").matches, true, "a tint search shown as Window tinting service");
assert.equal(row("ppf wilmington nc").matches, false, "a PPF search shown as Car detailing service");
assert.equal(row("ppf wilmington nc").serviceKind, "PPF");
assert.equal(row("ppf wilmington nc").service, "Paint Protection Film (PPF)");
ok("fits the service: tint → Window tinting service yes, PPF → Car detailing service no");

// What the top 3 and the top 10 show.
const ppf = row("ppf wilmington nc");
assert.deepEqual(ppf.top3, [{ category: "Paint protection film service", count: 2, of: 3 }, { category: "Car detailing service", count: 1, of: 3 }]);
assert.deepEqual(ppf.top10[0], { category: "Paint protection film service", count: 4, of: 7 });
assert.deepEqual(ppf.top10[1], { category: "Car detailing service", count: 3, of: 7 });
ok("the categories the top 3 and the top 10 showed, with counts");

// The gap, with counts: 4 of the top 5 rivals show it and NVS lists none like it.
assert.equal(ppf.gaps.length, 1);
assert.deepEqual({ ...ppf.gaps[0], rivals: undefined }, { category: "Paint protection film service", count: 4, of: 5, rivals: undefined, fitsService: true });
assert.deepEqual(ppf.gaps[0].rivals, ["Rival 1", "Rival 2", "Rival 4", "Rival 5"]);
assert.deepEqual(row("window tinting wilmington nc").gaps, [], "rivals show what the client lists: no gap");
ok("the gap: Paint protection film service, 4 of the top 5 rivals, not on the client's listing");

// A saved category counts as listed: no gap when the owner already has it on the profile.
const saved = categoryBySearch({ checks, keywords, identity: id, services, saved: { primary: "Window tinting service", additional: ["paint protection film service"] } });
assert.deepEqual(saved.keywords.find((x) => x.keyword === "ppf wilmington nc")!.gaps, [], "listed on the saved profile, whatever case");
ok("a category saved on the Business Profile is listed: no gap");

// A keyword with no Maps check, and one the client is not in.
assert.equal(row("ceramic coating wilmington nc").state, "no-check");
assert.equal(row("ceramic coating wilmington nc").shown, null);
assert.deepEqual(row("ceramic coating wilmington nc").gaps, []);
assert.equal(row("paint protection film").state, "not-in-check");
assert.equal(row("paint protection film").shown, null);
assert.equal(row("paint protection film").top3[0].category, "Paint protection film service");
assert.deepEqual(row("paint protection film").gaps, [], "no gap is claimed where the client is not in the check");
ok("a keyword with no Maps check, and one the client is not in, are said so and claim nothing");

// By service, and the findings.
const ppfSvc = r.services.find((s) => s.service === "Paint Protection Film (PPF)")!;
assert.deepEqual(ppfSvc.shown, [{ category: "Car detailing service", times: 1 }]);
assert.equal(ppfSvc.matching, 0);
assert.equal(ppfSvc.gaps[0].category, "Paint protection film service");
const text = r.findings.join("\n");
assert.match(text, /Google shows you as Car detailing service/);
assert.match(text, /rivals show Paint protection film service \(4 of the top 5/);
assert.match(text, /The top 10 on Paint Protection Film \(PPF\) searches mostly show Paint protection film service \(4 of 7 places\), not what Google shows for you/);
assert.match(text, /\(1 search read\)/, "one search, not '1 searchs'");
assert.match(text, /no Google Maps check yet/);
assert.match(text, /not in the newest Google Maps check of 1 search/);
ok("grouped by service, with plain-words findings that carry their counts");

// The service filter takes the client's service name or Market's label.
assert.deepEqual(categoryBySearch({ checks, keywords, identity: id, services, service: "ppf" }).keywords.map((x) => x.keyword), ["ppf wilmington nc", "paint protection film"]);
assert.deepEqual(categoryBySearch({ checks, keywords, identity: id, services, service: "window tinting" }).keywords.map((x) => x.keyword), ["window tinting wilmington nc"]);
ok("the service filter");

// Too few rivals to call a majority: no gap.
const thin = categoryBySearch({ checks: [{ keyword: "ppf wilmington nc", checkedAt: 1, items: [rival(1, "Paint protection film service"), nvs(2, "Car detailing service")] }], keywords: [{ query: "ppf wilmington nc" }], identity: id, services });
assert.deepEqual(thin.keywords[0].gaps, []);
ok("two rivals are not a majority");
