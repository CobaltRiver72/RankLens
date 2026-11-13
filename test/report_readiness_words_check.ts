// "Report readiness" in plain words (2026-11-13, live on SoFlo Suds October): one run-on paragraph with "Work preparation needs review:" twelve times, raw
// keys ("needs-review", "disconnected:") and copy ids. Now: a short list, grouped, each item said once, and the same count in Slack.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_readiness_words_check.ts
import assert from "node:assert/strict";
import { reportReadiness } from "../src/lib/report/health";
import { READINESS_WORDS, plainCopyName, plainCopyWarning, plainSourceStatus, readinessCount } from "../src/lib/report/readinessWords";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const owner = { owner: "Agency team", planStatus: "confirmed" };
const report = (notes: string[]) => ({ month: "2026-10", notes, work: { total: 0 }, workGroups: [], next: { items: [owner, owner, owner] }, dataStates: {}, gaps: [] }) as never;

{
  const prep = Array.from({ length: 12 }, (_, i) => `Work preparation needs review: Work Plan reconciliation: Tracking isn't ready: item ${i % 4 + 1} is not set.`);
  const r = reportReadiness(report(prep));
  const e = r.exceptions.find((x) => x.id === "next-plan")!;
  assert.equal(e.details?.length, 4, "twelve repeats are four distinct items");
  assert.ok(!/Work preparation needs review/.test(e.message + (e.details ?? []).join(" ")), "no repeated prefix");
  assert.ok(!/Work Plan reconciliation/.test((e.details ?? []).join(" ")), "no internal step name");
  assert.match(e.message, /needs 4 decisions/);
  assert.match(e.action, /Work Plan/);
  assert.equal(r.exceptions.length, 1);
  assert.equal(readinessCount(r), "1 thing to review");
  ok("twelve repeated lines become one grouped item with its four distinct details");
}
{
  const warnings = [
    "search/part.your-services-in-google-s-own-search-data: this item is not present in the current automatic report; its edit is kept.",
    "honest/paragraph.no-confirmed-drop-was-found-in-the-results-for-this-month-2mmqm/raw/text: edited numbers no longer match the automatic copy. Re-sync this item or revise it.",
  ];
  const lines = warnings.map(plainCopyWarning);
  assert.equal(plainCopyName("search/part.your-services-in-google-s-own-search-data"), "Your services in Google's own search data");
  assert.equal(lines[0], "Your edited “Your services in Google's own search data” text no longer matches a part of the report. Check it or remove the edit.");
  assert.match(lines[1], /^The numbers in your edited “No confirmed drop was found in the results for this month” text no longer match the report\./);
  assert.ok(!lines.some((l) => /part\.|\/raw|[a-z]+\/[a-z]/.test(l)), lines.join(" | "));
  const r = reportReadiness(report([]) as never, warnings as never);
  const e = r.exceptions.find((x) => x.id === "owner-copy-conflict")!;
  assert.equal(e.level, "invalid", "edited numbers that no longer match still block approval");
  assert.equal(e.details?.length, 2);
  ok("a saved-copy warning names the section in words and says what to do; no copy id");
}
{
  assert.equal(READINESS_WORDS["needs-review"], "Needs review");
  assert.equal(READINESS_WORDS.invalid, "Cannot be approved yet");
  const gbp = plainSourceStatus("Native Google profile actions", "disconnected", "An authorized Google account/location mapping has not been recorded. The owner must grant business.manage to the Google connection; the Cloud project also needs Business Profile API access approval.");
  assert.equal(gbp, "Not connected yet. Google Business Profile performance needs Google's approval for RankLens; until then this part stays empty.");
  assert.ok(!/disconnected|business\.manage|API/.test(gbp));
  assert.equal(plainSourceStatus("Search Console", "measured", "2026-10-01 to 2026-10-31."), "Read. 2026-10-01 to 2026-10-31.");
  assert.equal(readinessCount({ exceptions: [] }), "");
  assert.equal(readinessCount({ exceptions: [{}, {}, {}] as never }), "3 things to review");
  ok("states and sources in plain words, no API jargon; one count for the screen and Slack");
}
console.log("report_readiness_words_check: all passed");
