// The Keyword page's one-line summary (src/lib/keyword/summary.ts), shared with the MCP's keyword_overview.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/keyword_summary_check.ts
import assert from "node:assert/strict";
import { placeText, summaryLine, summaryParts, type SummaryInput } from "../src/lib/keyword/summary";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const full: SummaryInput = {
  devices: ["desktop", "mobile"],
  google: { desktop: { position: 4, depth: 20 }, mobile: { position: 11, depth: 20 } },
  maps: { position: 3, depth: 100 },
  searchConsole: { position: 34.66, impressions: 120, periodLabel: "in the last 28 days" },
  ai: { named: 2, of: 4 },
};
assert.equal(summaryLine(full), "Google #4 on computer, #11 on phone · Maps #3 · Search Console 34.7 · 120 impressions in the last 28 days · named by 2 of 4 AI tools");
ok("the brief's example line, word for word");

assert.equal(placeText({ position: null, depth: 20 }), "not in the top 20");
assert.equal(summaryParts({ ...full, devices: ["desktop"], google: { desktop: { position: null, depth: 20 }, mobile: null } })[0], "Google not in the top 20", "one device: no 'on computer'");
assert.equal(summaryParts({ ...full, devices: ["mobile"], google: { desktop: null, mobile: { position: 9, depth: 20 } } })[0], "Google #9 on phone", "a phone-only keyword says phone");
assert.equal(summaryParts({ ...full, google: { desktop: { position: 4, depth: 20 }, mobile: null } })[0], "Google #4 on computer, not checked on phone", "a device with no check says so, never a position");
assert.equal(summaryParts({ ...full, google: { desktop: null, mobile: null } })[0], "Google: not checked yet");
ok("a missing device or check is said in words, never a number");

const none: SummaryInput = { devices: [], google: { desktop: null, mobile: null }, maps: null, searchConsole: null, ai: null };
assert.equal(summaryLine(none), "Google: not checked yet · Maps: not checked · Search Console: nothing in this period · AI: not read yet");
assert.equal(summaryParts({ ...none, maps: { position: null, depth: 100 } })[1], "Maps not in the top 100");
assert.equal(summaryParts({ ...full, searchConsole: { position: 2, impressions: 1, periodLabel: "in the last 28 days" } })[3], "1 impression in the last 28 days", "singular");
assert.equal(summaryParts({ ...full, ai: { named: 0, of: 1 } })[4], "named by 0 of 1 AI tool", "never a bare percentage; zero is said");
assert.equal(summaryParts({ ...full, searchConsole: { position: null, impressions: 0, periodLabel: "x" } })[2], "Search Console: nothing in this period");
ok("an untracked keyword with nothing stored still reads plainly; a depth, one impression and zero named are worded right");
const waiting = summaryParts({ ...none, pending: { google: "loading", maps: "loading", ai: "loading" } });
assert.equal(waiting[0], "Google: reading…");
assert.equal(waiting[1], "Maps: reading…");
assert.equal(waiting[3], "AI: reading…", "a read still on its way is not 'not read yet'");
assert.equal(summaryParts({ ...none, pending: { ai: "failed" } })[3], "AI: could not be read");
assert.equal(summaryParts({ ...full, pending: { ai: "loading" } })[4], "named by 2 of 4 AI tools", "an answer already in wins over a pending flag");
ok("a part still reading, or that failed, says so instead of 'not read yet'");
assert.equal(summaryParts({ ...none, pending: { searchConsole: "loading" } })[2], "Search Console: reading…");
assert.equal(summaryParts({ ...none, pending: { searchConsole: "none" } })[2], "Search Console: no period selected", "no period picked is not 'nothing in this period'");
assert.equal(summaryParts({ ...none, pending: {} })[2], "Search Console: nothing in this period");
ok("Search Console still reading, or no period selected, says so");
console.log("keyword summary checks passed");
