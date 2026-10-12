// Totals leave out excluded pages, as the lists beside them do (#11): spam pages excluded on a hacked site must not keep the
// Impressions KPI or the report headline at "+300%".
//
// SAFETY: fake-indexeddb, gone when the process exits.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/totals_exclusions_check.ts
import "fake-indexeddb/auto";
import { withoutPages } from "@/lib/gsc/clientSearchData";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}

const site = { clicks: 100, impressions: 10_000, ctr: 0.01, position: 20 };
const spam = [{ page: "https://a.com/commodity/x", clicks: 0, impressions: 8_000, position: 22.5 }];
const out = withoutPages(site, spam);
assert(out.clicks === 100 && out.impressions === 2_000, `the spam page's impressions come off (${out.impressions})`);
assert(Math.abs(out.ctr - 0.05) < 1e-9, "CTR is worked out again from what is left");
assert(Math.abs((out.position ?? 0) - 10) < 1e-9, `position is the rest's weighted average (${out.position})`);
assert(withoutPages(site, []) === site, "nothing excluded: the totals are unchanged");
assert(withoutPages(site, [{ page: "x", clicks: 500, impressions: 20_000, position: 3 }]).impressions === 0, "never below zero");

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\ntotals without excluded pages: all ok");
