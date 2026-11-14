// RankLens's own tracking housekeeping (a baseline saved, a first scan received, monitoring stored, a roster filed) is not work done for the client.
// 2026-11-13 bug hunt: the monthly headline said "4 pieces of work finished ... 2 other" while the page listed 3 lines, and "Since we started" listed the
// housekeeping as work (7 pieces where 3 were real). The headline counts what the page lists; "Since we started" leaves housekeeping out.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_work_count_check.ts
import assert from "node:assert/strict";
import { reportLeftOut } from "../src/lib/report/layoutV2.ts";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly";
import { sinceWork } from "../src/lib/report/since";
import { methodFreeText } from "../src/lib/report/numericResults";
import { CLIENT, monthlyInput, nvsLikeInput, thinInput } from "./lib/brandFixture";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const housekeeping = [
  { id: "h1", kind: "tracking-first-result", title: "x", status: "done", doneOn: "2026-10-07", clientLine: "Received the first completed map-grid baseline.", doneBy: "evidence", proof: { source: "stored-result", at: "2026-10-07" } },
  { id: "h2", kind: "monitoring-summary", title: "x", status: "done", doneOn: "2026-10-20", clientLine: "Stored 1 completed map-grid checks during the month.", doneBy: "evidence", proof: { source: "stored-result", at: "2026-10-20" } },
  { id: "h3", kind: "baseline-saved", title: "x", status: "done", doneOn: "2026-10-08", clientLine: "Saved the dated starting measurements.", doneBy: "evidence", proof: { source: "baseline", at: "2026-10-08" } },
];
// A thin client: few headline lines, so the work line is always in it. Three real items, all in the report month.
const realWork = nvsLikeInput().work.filter((w) => ["w1", "w2", "w4"].includes(w.id));
const input = { ...thinInput(), work: realWork };
const realCount = realWork.length;
const liCount = (html: string) => {
  const section = /<section[^>]*id="onpageWork"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  return (section.match(/<li\b/g) ?? []).length;
};
const piecesOf = (headline: string[]) => Number(/^(\d+) pieces? of work finished/.exec(headline.find((l) => /of work finished/.test(l)) ?? "")?.[1] ?? 0);

{
  // Not the client's starting month: housekeeping never reaches the client, so it is not counted either.
  const later = buildReport({ ...input, startedOn: "2026-03-02", work: [...input.work, ...housekeeping] });
  const html = renderReportHtml(later);
  assert.equal(piecesOf(later.headline), realCount, "the headline counts the real work only");
  assert.equal(liCount(html), realCount, "and the page lists the same number of lines");
  assert.ok(!/tracking setup|other\b.*finished/.test(later.headline.join(" ")), later.headline.join(" | "));
  ok("a later month: housekeeping is neither listed nor counted");
}
{
  // The starting month: the page says the tracking setup in ONE line, so the headline counts it once.
  const first = buildReport({ ...input, startedOn: "2026-10-02", work: [...input.work, ...housekeeping] });
  const html = renderReportHtml(first);
  assert.equal(liCount(html), realCount + 1, "the page: the real work plus one tracking line");
  assert.equal(piecesOf(first.headline), realCount + 1, first.headline.join(" | "));
  assert.match(first.headline.join(" "), /1 tracking setup/);
  ok("the starting month: the headline count equals the lines on the page");
}
{
  // Since we started: the same housekeeping is not work.
  const items = [
    { id: "s1", kind: "title-meta", title: "t", status: "done", doneOn: "2026-10-20", clientLine: "Rewrote the window tint page title." },
    ...housekeeping,
    { id: "s2", kind: "tracking-setup", title: "t", status: "done", doneOn: "2026-10-21", clientLine: "Configured Google search checks." },
    { id: "s3", kind: "keyword-research", title: "t", status: "done", doneOn: "2026-10-22", clientLine: "Filed 12 selected searches in the saved keyword roster. Filing is separate from tracking." },
    { id: "s4", kind: "keyword-research", title: "t", status: "done", doneOn: "2026-10-23", clientLine: "Saved the confirmed service and keyword plan for Window Tint." },
  ];
  const groups = sinceWork(items, "2026-10-01", "2026-11-13");
  const ids = groups.flatMap((g) => g.items.map((i) => i.id)).sort();
  assert.deepEqual(ids, ["s1", "s4"], "only real work: the title rewrite and the confirmed keyword plan");
  ok("Since we started lists real work only");
}
{
  // A part with no numbers says why in the client's words: not the owner's instruction, not a server error.
  const base = { ...thinInput(), work: realWork, gsc: null };
  const connectReport = buildReport({ ...base, dataStates: { search: { state: "disconnected", reason: "This client isn't connected to Search Console (the user connects it on Imports), so the report has no traffic numbers." } } } as never);
  const connect = renderReportHtml(connectReport);
  assert.ok(!/the user connects|on Imports/i.test(connect), "the owner's instruction is not on the client's page");
  // Fix 15: the part is left out of the client's page; the plain reason is kept for the owner's list.
  assert.doesNotMatch(connect, /connected to Google(?:'|&#39;)s search data/);
  assert.ok(reportLeftOut(connectReport).some((x) => x.id === "search" && /isn't connected to Google's search data, so the report has no traffic numbers\./.test(x.why)));
  const brokenReport = buildReport({ ...base, dataStates: { search: { state: "unread", reason: "Google Search Console could not be read (connect ECONNREFUSED 10.0.0.1:443)." } } } as never);
  const broken = renderReportHtml(brokenReport);
  assert.ok(!/ECONNREFUSED|10\.0\.0\.1/.test(broken), "a server error never reaches the client's page");
  assert.doesNotMatch(broken, /could not be read when this report was built/);
  assert.ok(reportLeftOut(brokenReport).some((x) => x.id === "search" && /could not be read when this report was built/.test(x.why) && !/ECONNREFUSED/.test(x.why)));
  ok("the client's page never shows the owner's instruction or a server error");
}
{
  // Two pages whose addresses have no readable name are two pages, not one: a page that lost 90% of its clicks is not hidden by one that doubled.
  const input = monthlyInput();
  input.gsc!.pagesPrev = [{ page: `https://${CLIENT.domain}/p/48213`, clicks: 200, impressions: 3000, position: 5 }, { page: `https://${CLIENT.domain}/p/77001`, clicks: 200, impressions: 3000, position: 5 }];
  input.gsc!.pagesNow = [{ page: `https://${CLIENT.domain}/p/48213`, clicks: 20, impressions: 900, position: 9 }, { page: `https://${CLIENT.domain}/p/77001`, clicks: 400, impressions: 6000, position: 3 }];
  const r = buildReport(input);
  assert.equal(r.search?.watch.pages.length, 1, "the page that lost 90% is listed");
  assert.equal(r.search?.watch.pages[0].changePct, -90);
  assert.equal(r.search?.wins.pages.length, 1, "and the page that doubled");
  ok("pages with no readable name keep their own numbers");
}
{
  // The plain-words filter drops the jargon "measured" but never the sentence: "We measured 40% more calls" must not become "We  40% more calls".
  assert.equal(methodFreeText("We measured 40% more calls from your Google listing."), "We saw 40% more calls from your Google listing.");
  assert.ok(!/\s{2,}/.test(methodFreeText("Both were measured on the same day.")));
  ok("the word measured never leaves a hole in a sentence");
}
{
  // The visibility tile says what changed once there is an earlier score; "Starting point" is only for the first one.
  const r = buildReport(nvsLikeInput());
  const tile = (was: number | null) => /data-visibility-tile[\s\S]*?<\/div><\/div>/.exec(renderReportHtml({ ...r, marketShare: { overall: { share: 41, was, move: "up", markets: 1 }, markets: [], more: 0 } } as never))![0].replace(/<[^>]+>/g, " ");
  // FIX 17 stage 7: the score is the average of the cards beside it, so a market-weighted share handed in is not shown; the tile says what it is made of. (The change from an
  // earlier score is the cards' own earlier numbers: test/report_visibility_score_check.ts.)
  assert.match(tile(38), /The average of /);
  assert.doesNotMatch(tile(38), /\b41\b/, "the market-weighted share is not the score");
  ok("the visibility tile says what the score is made of");
}
console.log("report_work_count_check: all passed");
