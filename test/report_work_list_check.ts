// "Progress We Made For You": work items carry start/report/finish months, the work list shows the agency's real work, one press release is one
// work item, and sections are numbered and split into parts by their final position. Run: node test/report_work_list_check.ts
import assert from "node:assert/strict";
import { monthlyInput } from "./lib/brandFixture.ts";
import { buildReport, renderReportHtml, type ReportWork } from "../src/lib/report/monthly.ts";
import { V2_ORDER, V2_PART1, TRACKING_LINE, numberSections } from "../src/lib/report/layoutV2.ts";
import { applyPatch, EMPTY_EDITS, normalisePrefs, resolveCustom, type ReportCustom } from "../src/lib/report/custom.ts";
import { reportCopy } from "../src/lib/report/content.ts";
import { workMonthHtml, dedupeWorkList, workDateLabel } from "../src/lib/report/workDate.ts";
import { CLOUD_WORK } from "../src/lib/report/cloudWords.ts";
import { monthSpanLabel, reportMonthOf, showsInReport, finishMonthOf } from "../src/lib/work/months.ts";
import { buildWorkItem, patchWorkItem } from "../src/lib/work/model.ts";
import { reconcileEvidence, type EvidenceInput } from "../src/lib/report/evidence.ts";
import { reportReadiness } from "../src/lib/report/health.ts";
import { pressClientLine, topOutlets } from "../src/lib/pr/pressLine.ts";

const ok = (what: string) => console.log(`  ✓ ${what}`);
const clock = { now: Date.UTC(2026, 10, 12, 12), today: "2026-11-12", month: "2026-11" };
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// --- month helpers ------------------------------------------------------------------------------------------------
{
  assert.equal(monthSpanLabel("2026-10", "2026-11-11"), "October to November 2026");
  assert.equal(monthSpanLabel("2026-10", "2026-10-20"), "October 2026");
  assert.equal(monthSpanLabel(undefined, "2026-10"), "October 2026");
  assert.equal(monthSpanLabel("2026-12", "2027-01"), "December 2026 to January 2027");
  assert.equal(monthSpanLabel("2026-11", "2026-10"), "October 2026", "a start after the finish is never printed");
  assert.equal(workDateLabel({ doneOn: "2026-11-11", startedMonth: "2026-10" }), "October to November 2026");
  assert.equal(reportMonthOf({ doneOn: "2026-11-11" }), "2026-11");
  assert.equal(reportMonthOf({ doneMonth: "2026-10" }), "2026-10");
  assert.equal(reportMonthOf({ doneOn: "2026-11-11", reportMonth: "2026-10" }), "2026-10");
  assert.equal(finishMonthOf({}), undefined);
  assert.equal(showsInReport({}), true);
  assert.equal(showsInReport({ reportEligible: true }), true);
  assert.equal(showsInReport({ reportEligible: false }), false);
  ok("month helpers: range label, report month defaults to the done month, the show-in-report switch");
}

// --- the work item fields round-trip, old rows unchanged ----------------------------------------------------------
{
  const row = buildWorkItem({ projectId: "p", kind: "pr", status: "done", doneOn: "2026-11-11", startedMonth: "2026-10", reportMonth: "2026-10", reportEligible: true, deliveredCount: 1, prReleaseId: "r1", clientLine: "Wrote and sent your press release." }, "wi1", clock);
  assert.deepEqual([row.startedMonth, row.reportMonth, row.reportEligible, row.deliveredCount, row.prReleaseId, row.doneOn], ["2026-10", "2026-10", true, 1, "r1", "2026-11-11"]);
  const day = patchWorkItem(row, { startedOn: "2026-10-09", startedMonth: undefined }, clock);
  assert.equal(day.startedOn, "2026-10-09");
  assert.equal(patchWorkItem(day, { reportEligible: false }, clock).reportEligible, false);
  // a day clears a month; a month with a day already on the item is refused unless the day is cleared in the same patch
  const months = buildWorkItem({ projectId: "p", kind: "cloud-links", status: "done", doneMonth: "2026-10" }, "wi2", clock);
  assert.equal(months.doneMonth, "2026-10");
  assert.equal(months.doneOn, undefined);
  assert.equal(months.doneBy, "owner");
  assert.equal(patchWorkItem(months, { doneOn: "2026-10-21" }, clock).doneMonth, undefined, "doneOn clears doneMonth");
  assert.throws(() => patchWorkItem(row, { doneMonth: "2026-11" }, clock), /exact day/);
  const cleared = patchWorkItem(row, { doneOn: undefined, doneMonth: "2026-11" }, clock);
  assert.deepEqual([cleared.doneOn, cleared.doneMonth], [undefined, "2026-11"]);
  assert.throws(() => patchWorkItem(row, { reportMonth: "2026-13" }, clock), /yyyy-mm/);
  assert.throws(() => patchWorkItem(row, { startedOn: "2026-02-30" }, clock), /real day/);
  assert.throws(() => buildWorkItem({ projectId: "p", kind: "pr", deliveredCount: -1 }, "x", clock), /whole number/);
  // an emptied date field (the Work Plan screen sends "") clears it and the report falls back to the finish month
  const full = buildWorkItem({ projectId: "p", kind: "pr", status: "done", doneOn: "2026-11-11", startedOn: "2026-10-09", reportMonth: "2026-10" }, "wi4", clock);
  const emptied = patchWorkItem(full, { startedOn: "", reportMonth: "", startedMonth: "" }, clock);
  assert.deepEqual([emptied.startedOn, emptied.reportMonth, emptied.startedMonth], [undefined, undefined, undefined]);
  assert.equal(reportMonthOf(emptied), "2026-11", "an emptied report month falls back to the finish month");
  assert.equal(monthSpanLabel(emptied.startedMonth, emptied.doneOn), "November 2026");
  assert.equal(patchWorkItem(full, { doneOn: "" }, clock).doneOn, "2026-11-11", "an emptied done date keeps the day (F14)");
  const old = buildWorkItem({ projectId: "p", kind: "citation", status: "done", doneOn: "2026-10-20" }, "wi3", clock);
  for (const k of ["startedOn", "startedMonth", "reportMonth", "reportEligible", "prReleaseId"]) assert.equal(k in old, false, `an old-style row has no ${k}`);
  ok("new fields round-trip; doneOn clears doneMonth; bad dates refused; rows without the fields are unchanged");
}

// --- one work item per press release ------------------------------------------------------------------------------
{
  const rel = { id: "r1", projectId: "c1", month: "2026-11", headline: "SoFlo Suds ceramic coating", focusService: "Ceramic Coating", focusCity: "Fort Lauderdale", status: "published", version: 1, createdAt: 1, updatedAt: 1, publicationEvidence: { status: "published", campaignMonth: "2026-10" } } as never;
  const live = (id: string, outlet: string, host: string) => ({ id, projectId: "c1", prReleaseId: "r1", url: `https://${host}/${id}`, outletName: outlet, statusCode: 200, linkPresent: true, firstSeenAt: Date.UTC(2026, 10, 11), lastCheckedAt: Date.UTC(2026, 10, 11, 5) }) as never;
  const syndication = [live("a", "AB Newswire", "abnewswire.com"), live("b", "KTVK", "ktvk.com"), live("c", "USA Today", "usatoday.com"), live("d", "AP News", "apnews.com"), live("e", "Local Daily", "localdaily.example")];
  const input = (work: EvidenceInput["work"]): EvidenceInput => ({ projectId: "c1", work, linkPlan: [], prReleases: [rel], syndication, gbp: null, redirects: {}, clock });
  const plan = buildWorkItem({ projectId: "c1", kind: "pr", title: "October press release campaign", status: "doing", plannedFor: "2026-10" }, "plan-pr", clock);
  const r = reconcileEvidence(input([plan]));
  assert.equal(r.puts.length, 1, "the Work Plan item is completed, no second item");
  const put = r.puts[0];
  assert.equal(put.id, "plan-pr");
  assert.deepEqual([put.status, put.doneOn, put.prReleaseId, put.startedMonth, put.reportMonth], ["done", "2026-11-11", "r1", "2026-10", "2026-10"]);
  assert.equal(put.clientLine, "Wrote and sent your press release about ceramic coating in Fort Lauderdale. It went live on AP News, USA Today and KTVK."); // (FIX 17 stage 6: 'local TV news sites' only when two or more stations carried it)
  assert.doesNotMatch(put.clientLine!, /\d/, "no count in the press line");
  assert.equal(reconcileEvidence(input([put])).puts.length, 0, "a second run changes nothing");
  // no plan item: one is created, linked to the release
  const made = reconcileEvidence(input([]));
  assert.equal(made.puts.length, 1);
  assert.deepEqual([made.puts[0].prReleaseId, made.puts[0].reportMonth, made.puts[0].startedMonth, made.puts[0].kind], ["r1", "2026-10", "2026-10", "pr"]);
  assert.equal(reconcileEvidence(input([made.puts[0]])).puts.length, 0);
  // a plan item for another month is left alone
  const other = buildWorkItem({ projectId: "c1", kind: "pr", title: "January campaign", plannedFor: "2027-01" }, "other-pr", clock);
  assert.ok(reconcileEvidence(input([other])).puts.every((p) => p.id !== "other-pr"));
  assert.deepEqual(topOutlets([{ outlet: "Local Daily", url: "https://localdaily.example/x" }, { outlet: "USA Today", url: "https://usatoday.com/x" }, { outlet: "AB Newswire", url: "https://abnewswire.com/x" }], 3), ["USA Today", "Local Daily"]);
  assert.equal(pressClientLine({}, []), "Wrote and sent your press release about your business. It went live on news websites.");
  ok("a Work Plan press item is completed instead of a second one; created only when none; linked to the release; start = campaign month, finish = live day; no count");
}

// --- press items already live are backfilled once, owner choices survive, never a second item ---------------------------
{
  const rel = (campaignMonth?: string) => ({ id: "r1", projectId: "c1", month: "2026-11", headline: "H", focusService: "Tint", status: "published", version: 1, createdAt: 1, updatedAt: 1, ...(campaignMonth ? { publicationEvidence: { status: "published", campaignMonth } } : {}) }) as never;
  const syn = [{ id: "a", projectId: "c1", prReleaseId: "r1", url: "https://apnews.com/a", outletName: "AP News", statusCode: 200, linkPresent: true, firstSeenAt: Date.UTC(2026, 10, 11), lastCheckedAt: Date.UTC(2026, 10, 11, 5) }] as never;
  const run = (work: EvidenceInput["work"], campaignMonth?: string) => reconcileEvidence({ projectId: "c1", work, linkPlan: [], prReleases: [rel(campaignMonth)], syndication: syn, gbp: null, redirects: {}, clock });
  const doneOld = { ...buildWorkItem({ projectId: "c1", kind: "pr", status: "done", doneOn: "2026-11-11", clientLine: "Owner words.", dedupeKey: "ev:pr:r1" }, "old-pr", clock) };
  const first = run([doneOld], "2026-10");
  assert.equal(first.puts.length, 1);
  assert.deepEqual([first.puts[0].id, first.puts[0].prReleaseId, first.puts[0].startedMonth, first.puts[0].reportMonth, first.puts[0].clientLine], ["old-pr", "r1", "2026-10", "2026-10", "Owner words."]);
  assert.equal(run([first.puts[0]], "2026-10").puts.length, 0, "the backfill happens once");
  // no explicit campaign month: only the link is added
  const linkOnly = run([doneOld]);
  assert.deepEqual([linkOnly.puts[0].prReleaseId, linkOnly.puts[0].reportMonth], ["r1", undefined]);
  // the campaign month equals the finish month: nothing to say about months
  assert.equal(run([doneOld], "2026-11").puts[0].reportMonth, undefined);
  // owner choices survive
  const mine = { ...doneOld, prReleaseId: "r1", reportMonth: "2026-12", reportEligible: false as const };
  assert.equal(run([mine], "2026-10").puts.length, 0, "an owner's reportMonth and switch are never overwritten");
  const startedSet = { ...doneOld, prReleaseId: "r1", startedOn: "2026-10-09" };
  assert.equal(run([startedSet], "2026-10").puts.length, 0, "a start the owner set blocks the backfill");
  // never a second item for the same release, whichever route finds it
  assert.equal(run([doneOld, ...run([doneOld], "2026-10").puts]).puts.every((p) => p.id === "old-pr"), true);
  const linkedOnly = { ...doneOld, dedupeKey: undefined, prReleaseId: "r1" };
  assert.equal(run([linkedOnly]).puts.length, 0, "an item linked by prReleaseId counts as the release's item");
  // a completion event never flips the owner's off switch back on (linked path), nor touches an existing event item
  const off = buildWorkItem({ projectId: "c1", kind: "tracking-setup", status: "planned", reportEligible: false }, "off-item", clock);
  const ev = { id: "e1", projectId: "c1", action: "x", at: Date.UTC(2026, 9, 20), source: "activity", actor: "claude", ownership: "agency", stage: "configuration", line: "Saved settings.", evidence: "activity:1", workItemId: "off-item" } as never;
  const withEv = (work: EvidenceInput["work"]) => reconcileEvidence({ projectId: "c1", work, linkPlan: [], prReleases: [], syndication: [], gbp: null, redirects: {}, completions: [ev], clock });
  const done1 = withEv([off]).puts[0];
  assert.equal(done1.status, "done");
  assert.equal(done1.reportEligible, false, "the reconciler keeps reportEligible: false");
  const fresh = withEv([]).puts[0];
  assert.equal(fresh.reportEligible, undefined, "a new evidence item is shown by default (unset), never forced");
  assert.equal(withEv([done1]).puts.length, 0);
  ok("press backfill once and only where unset; owner reportMonth, start and switch survive; no second item; reportEligible false is never flipped");
}

// --- the October report for a shop shaped like SoFlo Suds -----------------------------------------------------------
const w = (o: Partial<ReportWork> & { id: string; kind: string }): ReportWork => ({ projectId: "c1", title: o.id, status: "done", doneBy: "owner", ...o });
const pressLine = "Wrote and sent your press release about ceramic coating in Fort Lauderdale. It went live on AP News, USA Today and local TV news sites.";
const work: ReportWork[] = [
  w({ id: "wi|ev|soflo|completion|baseline:29", kind: "baseline-saved", doneOn: "2026-10-29", clientLine: "Saved the dated starting measurements." }),
  w({ id: "wi|ev|soflo|completion|stored:grid:gs_1", kind: "tracking-first-result", doneOn: "2026-10-29", clientLine: "Received the first completed map-grid baseline." }),
  w({ id: "wi|ev|soflo|completion|stored:organic:job_1|0", kind: "monitoring-summary", doneOn: "2026-10-29", clientLine: "Stored completed monitoring results from saved tracking sources." }),
  w({ id: "wi|ev|soflo|completion|setup", kind: "tracking-setup", doneOn: "2026-10-06", clientLine: "Updated saved tracking settings during the month. Setup is separate from receiving results." }),
  w({ id: "cloud", kind: "cloud-links", doneMonth: "2026-10", deliveredCount: 10, clientLine: "10 cloud links delivered during the month." }),
  w({ id: "citations", kind: "citation", doneOn: "2026-10-20", clientLine: "Listed your shop on well-known business directories." }),
  w({ id: "schema", kind: "schema", doneOn: "2026-10-14", clientLine: "Added schema to your home page so Google understands your business." }),
  w({ id: "gbp", kind: "gmb-categories", doneOn: "2026-10-16", clientLine: "Updated the categories on your Google Business Profile." }),
  // the press release: started in the October campaign month, live on 11 November, shown in October's report
  w({ id: "press", kind: "pr", doneOn: "2026-11-11", startedMonth: "2026-10", reportMonth: "2026-10", prReleaseId: "r1", clientLine: pressLine }),
  w({ id: "hidden", kind: "copy", doneOn: "2026-10-18", reportEligible: false, clientLine: "Rewrote a page nobody should read about." }),
  w({ id: "september", kind: "copy", doneOn: "2026-09-18", clientLine: "Did something in September." }),
  w({ id: "plan-visible", kind: "service-page", status: "planned", plannedFor: "2026-11", title: "Add a ceramic coating page" }),
  w({ id: "plan-off", kind: "service-page", status: "planned", plannedFor: "2026-11", title: "Add an internal-only page", reportEligible: false }),
];
const soflo = (extra: Partial<Parameters<typeof monthlyInput>[0]> = {}) => buildReport(monthlyInput({ startedOn: "2026-10-05", today: "2026-11-12", work, ...extra }));
const workList = (html: string) => [...(/id="onpageWork"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "").matchAll(/<li\b[^>]*>([\s\S]*?)<span class="work-date">([\s\S]*?)<\/span><\/li>/g)].map((m) => `${text(m[1])} [${text(m[2])}]`);
const headings = (html: string) => [...html.matchAll(/<div class="ey">(\d+) · [^<]*<\/div><h2>([^<]*)<\/h2>/g)].map((m) => `${m[1]}. ${m[2].replace(/&amp;/g, "&")}`);
{
  const report = soflo();
  const html = renderReportHtml(report);
  const list = workList(html);
  console.log("\n--- Progress We Made For You (SoFlo-shaped October fixture) ---\n" + list.map((l) => "  • " + l).join("\n"));
  assert.ok(list.includes(`${TRACKING_LINE} [October 2026]`), "ONE tracking line in the starting month");
  assert.equal(list.filter((l) => /starting point|checking where you show up/i.test(l)).length, 1);
  assert.ok(list.includes(`${CLOUD_WORK} [October 2026]`), "cloud links, no count, month only");
  assert.ok(list.includes(`${pressLine} [October to November 2026]`), "the press release, with a start and a finish month");
  for (const part of ["business directories", "schema", "Business Profile"]) assert.ok(list.some((l) => l.includes(part)), part);
  assert.ok(!list.some((l) => /nobody should read|September|Stored completed|saved tracking settings/.test(l)), "switched off, other months and tracking housekeeping stay out");
  assert.ok(!html.includes("OCT, 2026") && !/\bOCT,/.test(html), "dates are readable, never OCT, 2026");
  const prSection = /id="pr"[\s\S]*?<\/section>/.exec(html)![0];
  assert.ok(!prSection.includes(CLOUD_WORK), "the press section does not repeat the cloud line");
  assert.equal(html.split(CLOUD_WORK).length - 1, 1, "the cloud sentence is printed once in the whole report");
  const h = headings(html);
  console.log("\n--- headings ---\n" + h.map((x) => "  " + x).join("\n"));
  assert.deepEqual(h.map((x) => x.replace(/^\d+\. /, "")).slice(0, 7), ["This month at a glance", "Progress We Made For You", "Our next priorities", "Visits and leads from Google", "What Google sent you", "What went down, and what we are doing", "What got better"].map((t, i) => (i === 6 && !h[6].includes("What got better") ? "Where you are winning" : t)));
  assert.deepEqual(h.map((x) => Number(x.split(".")[0])), h.map((_, i) => i + 1), "numbers run 1, 2, 3 with no gap or repeat");
  assert.equal((html.match(/class="part/g) ?? []).length, 2, "one Part 1 band and one Part 2 band");
  const partTwo = html.indexOf('class="part two"');
  // Fix 15: this fixture has no service results, so there is no core services section; the Part 2 band sits between the last Part 1 section and the first detail section.
  assert.ok(html.indexOf("What got better") < partTwo && partTwo < html.indexOf("Where you show up on Google"), "the Part 2 band sits between Part 1 and the first detail section");
  // the plan: next month's list respects the switch
  const nextText = text(/id="next"[\s\S]*?<\/section>/.exec(html)![0]);
  assert.ok(!/internal-only/i.test(nextText));
  assert.ok(!soflo().workGroups.flatMap((g) => g.items).some((i) => i.id === "hidden"));
  const without = soflo({ work: work.filter((x) => x.id !== "hidden") });
  assert.equal(report.work.total, without.work.total, "a switched-off item is not in the Pieces of work finished count");
  assert.ok(!html.includes("nobody should read"));
  ok("October report: real work listed, ONE tracking line, no count on cloud links, range date on the press item, switch honoured, numbers 1..n");
}

// --- readiness, outlet cards, notes, the services part and print (Fix 7B) ----------------------------------------------------
{
  const report = soflo();
  const exceptions = (r: typeof report) => reportReadiness(r).exceptions.filter((e) => ["work-dates", "unsupported-completed-work", "work-total"].includes(e.id)).map((e) => e.id);
  assert.deepEqual(exceptions(report), [], "an October press item finished in November is in period; single tracking line, hidden lines and reportEligible:false do not fire the work checks");
  const lines = report.workGroups.flatMap((g) => g.items);
  assert.ok(lines.some((l) => l.reportMonth === "2026-10" && l.doneOn === "2026-11-11"), "the press line carries its report month");
  const bad = (items: object[], over: object = {}) => ({ ...report, ...over, workGroups: [{ key: "x", label: "x", side: "off", items }], work: { ...report.work, total: items.length } }) as typeof report;
  assert.deepEqual(exceptions(bad([{ id: "a", line: "A.", doneOn: "2026-11-11", reportMonth: "2026-11", proven: false }])), ["work-dates"], "a line whose report month is another month is invalid");
  assert.deepEqual(exceptions(bad([{ id: "a", line: "A.", doneOn: "2026-11-11", proven: false }])), ["work-dates"], "no report month: the finish month must match");
  assert.deepEqual(exceptions(bad([{ id: "a", line: "A.", doneOn: "2026-10-02", proven: false }])), ["work-dates"], "finished before the client start, no report month of its own: invalid");
  assert.deepEqual(exceptions(bad([{ id: "a", line: "A.", doneOn: "2026-10-02", reportMonth: "2026-10", proven: false }])), [], "an explicit report month is in period");
  const html = renderReportHtml(report);
  // print
  assert.match(html, /@media print\{ul\.check li,\.work-date\{break-inside:avoid;page-break-inside:avoid\}/, "a work line and its date stay on one page");
  // the services-in-search-data part is not in the automatic report; an old draft that hides it gets no warning
  assert.ok(!html.includes("Your services in Google's own search data"));
  const partId = "search/part.your-services-in-google-s-own-search-data";
  assert.deepEqual(reportCopy(html, {}, { [partId]: { hidden: true } }).warnings.filter((x) => x.includes("your-services")), []);
  // a section note that repeats the section's own words is printed once
  const aiWords = "We ask AI tools the same sample questions each month. Answers change from one ask to the next, so this is a sample, not a full count.";
  const withNote = renderReportHtml({ ...report, custom: resolveCustom(normalisePrefs({}), applyPatch(EMPTY_EDITS, { notes: { ai: aiWords } }))! });
  assert.equal(withNote.split("this is a sample, not a full count").length - 1, 1, "the AI sentence appears once");
  const other = renderReportHtml({ ...report, custom: resolveCustom(normalisePrefs({}), applyPatch(EMPTY_EDITS, { notes: { ai: "A different note." } }))! });
  assert.ok(other.includes("A different note."), "a note with other words is kept");
  // outlet cards: one date, no campaign label
  const camp = { releaseId: "r1", campaignMonth: "2026-10", headline: "H", publishedOn: "2026-11-11", placements: [{ url: "https://apnews.com/a", outlet: "AP News" }], indexing: [] } as never;
  const cards = renderReportHtml({ ...report, publicationCampaigns: [camp] });
  assert.ok(cards.includes("Published November 2026"), "one Published label");
  assert.equal(cards.split("Published November 2026").length - 1, 1);
  assert.ok(!/campaign ·|October 2026 campaign|November 2026 campaign/.test(cards), "no campaign label on the cards");
  // an older campaign in a later report keeps its campaign month; this month's (or a later stored month) does not
  const older = renderReportHtml({ ...report, publicationCampaigns: [{ ...(camp as object), campaignMonth: "2026-09", publishedOn: "2026-09-15" } as never] });
  assert.ok(older.includes("Published September 2026") && !older.includes("2026 campaign"), "older campaign: month label before the published month");
  const later = renderReportHtml({ ...report, publicationCampaigns: [{ ...(camp as object), campaignMonth: "2026-11" } as never] });
  assert.ok(!/2026 campaign/.test(later) && later.includes("Published November 2026"), "campaign month after the report month: published month only");
  assert.ok(!/October 2026 campaign/.test(cards), "same month: published month only");
  ok("readiness uses the report month (still strict otherwise); one Published label per card; AI note once; services-in-search part gone; print rule present");
}

// --- later months: housekeeping never reaches the client; the press item shows in the results section only -------------
{
  const nov = buildReport(monthlyInput({ month: "2026-11", startedOn: "2026-10-05", today: "2026-11-28", work: [...work, w({ id: "later-tracking", kind: "monitoring-summary", doneOn: "2026-11-03", clientLine: "Stored completed monitoring results from saved tracking sources." }), w({ id: "nov-copy", kind: "copy", doneOn: "2026-11-09", clientLine: "Rewrote your tint page." })] }));
  const list = workList(renderReportHtml(nov));
  assert.ok(!list.some((l) => l.includes(TRACKING_LINE) || /monitoring|starting point/i.test(l)), "no tracking line after the starting month");
  assert.ok(!list.some((l) => l.includes("press release")), "the October press item is not new work in November");
  assert.ok(list.some((l) => l.includes("Rewrote your tint page.")));
  ok("later months: no tracking housekeeping, and an October-month press item is not repeated as new work");
}

// --- doneMonth items count; reportMonth moves an item; an old row behaves as before -------------------------------------
{
  const list = workList(renderReportHtml(soflo({ work: [w({ id: "m", kind: "cloud-links", doneMonth: "2026-10" }), w({ id: "moved", kind: "copy", doneOn: "2026-10-12", reportMonth: "2026-09", clientLine: "Moved to September." }), w({ id: "old", kind: "copy", doneOn: "2026-10-12", clientLine: "Plain old row." })] })));
  assert.deepEqual(list.map((l) => l.replace(/ \[.*\]$/, "")).sort(), [CLOUD_WORK, "Plain old row."].sort());
  ok("a doneMonth item counts; an item whose report month is another month is left out; a row with no new fields behaves as before");
}

// --- editable lines, honoured date overrides, a draft's own line, no duplicate sentence ------------------------------------
{
  const report = soflo();
  const base = renderReportHtml(report, undefined, true, true);
  const items = reportCopy(base).items;
  const dateItem = items.find((i) => /work\.press\/span\.work-date\/raw\/text$/.test(i.id));
  const lineItem = items.find((i) => /work\.cloud\/raw\/text$/.test(i.id));
  assert.ok(dateItem && lineItem, "each work line and its date has a stable editable id");
  const edit = (content: Record<string, { text: string }>) => ({ ...report, custom: resolveCustom(normalisePrefs({}), applyPatch(EMPTY_EDITS, { content }))! });
  const htmlWithDate = renderReportHtml(edit({ [dateItem!.id]: { text: "October to December 2026" } }));
  assert.ok(workList(htmlWithDate).some((l) => l.endsWith("[October to December 2026]")), "a span.work-date override is shown as typed");
  const abbreviated = renderReportHtml(edit({ [dateItem!.id]: { text: "Oct 2026" } }));
  assert.ok(workList(abbreviated).some((l) => l.endsWith("[October 2026]")) && !abbreviated.includes("OCT,"), "an abbreviated override is written in full");
  // an old manual line typed over a tracking row, equal to a sentence that now renders on its own: shown once
  const trackingId = items.find((i) => /work\.tracking-setup\/raw\/text$/.test(i.id))?.id;
  assert.ok(trackingId, "the tracking line has a stable id");
  const twice = renderReportHtml(edit({ [trackingId!]: { text: CLOUD_WORK } }));
  assert.equal(twice.split(CLOUD_WORK).length - 1, 1, "the same sentence never prints twice");
  // a draft adds its own work line
  const withExtra = { ...report, custom: resolveCustom(normalisePrefs({}), applyPatch(EMPTY_EDITS, { extraWork: [{ text: "Fixed your Google listing phone number.", date: "October 2026" }] }))! };
  assert.ok(workList(renderReportHtml(withExtra)).includes("Fixed your Google listing phone number. [October 2026]"));
  assert.throws(() => applyPatch(EMPTY_EDITS, { extraWork: [{ text: "We disavow bad links.", date: "October 2026" }] }));
  assert.equal(applyPatch(applyPatch(EMPTY_EDITS, { extraWork: [{ text: "Fixed it.", date: "October 2026" }] }), { extraWork: null }).extraWork, undefined);
  assert.equal(workMonthHtml('<span class="work-date">OCT, 2026</span>'), '<span class="work-date">October 2026</span>');
  assert.equal(dedupeWorkList('<section id="onpageWork"><ul><li>A.<span class="work-date">x</span></li><li>A.<span class="work-date">y</span></li><li>B.</li></ul></section>'), '<section id="onpageWork"><ul><li>A.<span class="work-date">x</span></li><li>B.</li></ul></section>');
  ok("work lines and dates are editable by stable id; date overrides honoured; a draft adds a line; a duplicate sentence is shown once");
}

// --- numbers and parts follow the final position (custom order, hidden section) -----------------------------------------
{
  const report = soflo();
  const withOrder = (order: string[], hidden: string[] = []) => ({ ...report, custom: resolveCustom(normalisePrefs({ order, hidden }), EMPTY_EDITS)! as ReportCustom });
  const html = renderReportHtml(withOrder(["rankings", "wins", "overview"], ["search"]));
  const h = headings(html);
  console.log("\n--- custom order [rankings, wins, overview], search hidden ---\n" + h.map((x) => "  " + x).join("\n"));
  assert.deepEqual(h.map((x) => Number(x.split(".")[0])), h.map((_, i) => i + 1));
  assert.ok(h[0].endsWith("Where you show up on Google") && h[1].match(/What got better|Where you are winning/) && h[2].endsWith("This month at a glance"));
  assert.ok(!h.some((x) => x.includes("What Google sent you")), "a hidden section leaves no gap");
  assert.equal((html.match(/class="part two"/g) ?? []).length, 1, "the Part 2 band prints once");
  // six core sections remain (search is hidden; this data has no core services, which Fix 15 leaves out): positions 1 to 6 are Part 1, so the band comes right before the 7th numbered section
  const band = html.indexOf('class="part two"');
  assert.equal([...html.slice(band).matchAll(/<div class="ey">(\d+) · /g)][0][1], "7", "Part 2 starts at position 7");
  assert.deepEqual(numberSections([{ html: '<div class="ey">9 · A</div>' }, { html: "<p>block</p>" }, { html: '<div class="ey">4 · B</div>' }]).map((s) => s.html), ['<div class="ey">1 · A</div>', "<p>block</p>", '<div class="ey">2 · B</div>']);
  assert.equal(V2_ORDER.slice(0, 9).join(), V2_PART1.join());
  ok("custom order and a hidden section: numbers 1..n without gaps or repeats, one Part 2 band");
}

console.log("\nreport_work_list_check: all passed");
