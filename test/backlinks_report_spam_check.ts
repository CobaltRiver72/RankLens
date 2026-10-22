// The client report leaves spam out the same way everywhere (src/lib/backlinks/reportSet.ts): the CSV, the link count and the "top
// confirmed" list are all made from the same non-spam links, and "CSV with spam" is those plus the spam rows. The rule is the one
// behind the Spam tab and the tiles (quarantineTest): your override, your verdict, or an API flag on any link from the domain.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlinks_report_spam_check.ts
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { buildReportSet, REPORT_TOP_N } from "../src/lib/backlinks/reportSet";
import { quarantineTest } from "../src/lib/backlinks/quarantine";
import type { LinkEntity } from "../src/lib/backlinks/types";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

let n = 0;
function link(domain: string, o: Partial<LinkEntity> = {}): LinkEntity {
  n += 1;
  return { id: `l${n}`, sourceDomainKey: domain, displayUrl: `https://${domain}/p${n}`, bucket: "confirmed", domainRating: 10, ...o } as unknown as LinkEntity;
}

const links: LinkEntity[] = [
  link("good.com", { domainRating: 60 }),
  link("good.com", { domainRating: 60, bucket: "gsc-only" }),
  link("api-spam.com", { domainRating: 90, isSpam: true }), // the API flagged this link
  link("api-spam.com", { domainRating: 90 }), // ...so the domain's other link goes too
  link("toxic.com", { domainRating: 80 }), // you judged the domain toxic
  link("marked.com", { domainRating: 70 }), // you marked it spam
  link("cleared.com", { domainRating: 50, isSpam: true }), // flagged by the API, but you cleared it
];
const verdicts = new Map([["toxic.com", { verdict: "toxic" }]]);
const flags = new Map<string, { flag: "spam" | "clean" }>([
  ["marked.com", { flag: "spam" }],
  ["cleared.com", { flag: "clean" }],
]);

const set = buildReportSet(links, verdicts, flags);

eq(set.clean.map((l) => l.sourceDomainKey).sort(), ["cleared.com", "good.com", "good.com"], "the CSV set: spam domains left out, a cleared domain kept");
eq(set.spam.map((l) => l.sourceDomainKey).sort(), ["api-spam.com", "api-spam.com", "marked.com", "toxic.com"], "the spam set: API flag (whole domain), your verdict, your mark");
eq(set.clean.length + set.spam.length, links.length, "every link is in exactly one of the two sets");
eq(set.clean.length, 3, "totalLinks on the summary = the rows of the CSV");
eq(set.top.map((l) => l.sourceDomainKey), ["good.com", "cleared.com"], "the top confirmed list has no spam and is by strength (the gsc-only link is not confirmed)");
assert(set.top.every((l) => set.clean.includes(l)), "every top link is a CSV row");
const withSpam = [...set.clean, ...set.spam];
eq(withSpam.length, links.length, "CSV with spam = every link");
eq(links.filter((l) => set.isSpamLink(l)).length, set.spam.length, "the spam column marks exactly the spam rows");
eq(set.clean.map((l) => l.domainRating), [60, 60, 50], "the CSV is by strength, strongest first");

// The tiles and the report share one rule.
{
  const q = quarantineTest(links, verdicts, flags);
  eq(links.filter((l) => !q(l.sourceDomainKey)).length, set.clean.length, "quarantineTest (the tiles' rule) leaves out the same links");
}

// Nothing is spam: both sets agree.
{
  const s = buildReportSet([link("a.com"), link("b.com")]);
  eq([s.clean.length, s.spam.length], [2, 0], "no spam: the same file both ways");
}

// More than the top N.
{
  const many = Array.from({ length: REPORT_TOP_N + 5 }, (_, i) => link(`d${i}.com`, { domainRating: i }));
  const s = buildReportSet(many);
  eq(s.top.length, REPORT_TOP_N, `the top list stops at ${REPORT_TOP_N}`);
  eq(s.top[0].domainRating, REPORT_TOP_N + 4, "...strongest first");
}

// The modal takes its figures from the set (so a number on the summary can not drift from the CSV).
{
  const modal = readFileSync(new URL("../src/views/backlinks/ReportModal.tsx", import.meta.url), "utf8");
  assert(/totalLinks: set\.clean\.length/.test(modal), "the summary's link count is the CSV's row count");
  assert(/top: set\.top\.map/.test(modal), "the summary's top list comes from the set");
  assert(/downloadCsv\(.*CSV_COLUMNS, set\.clean\)/.test(modal), "'Download CSV' writes the non-spam rows");
  assert(/Download CSV with spam/.test(modal) && /Download CSV</.test(modal), "both CSV buttons are offered");
  assert(!/links\.length/.test(modal.replace(/hasLinks = links\.length > 0/, "")), "no figure in the modal counts raw links, spam included");
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall report-spam checks passed");
