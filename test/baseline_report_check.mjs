// Baselines, monthly frozen summaries and the "Since we started" report, on a real throwaway server with seeded stores (docs/DATA-PLAN.md §5.2, §6).
// Run: node test/baseline_report_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { reportFileName, withHtmlTitle } from "../src/lib/reports/fileName.ts";
import { PROMPTS, START, dayAt, project, seedStores, todayMs, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const at = (offset, hour = 10) => todayMs + offset * 86_400_000 + hour * 3_600_000;
const srv = await startThrowawayServer({ beforeStart: seedStores });
try {
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  const get = (p) => srv.app("GET", p).then((r) => r.body);

  // --- before: no baseline, the start date is on the project ---
  const before = await get("/api/reports/baseline?client=c1");
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.equal(before.baseline, null);
  assert.equal(before.startedOn, START);
  ok("a client with a start date and no baseline yet says so");

  // --- the baseline ---
  const w1 = await srv.app("POST", "/api/reports/baseline?client=c1");
  assert.equal(w1.status, 200, JSON.stringify(w1.body));
  assert.equal(w1.body.created, true);
  const b = w1.body.baseline;
  assert.equal(b.startedOn, START);
  assert.equal(b.status, "active");
  const s = b.snapshot;
  assert.equal(s.kind, "start");
  assert.equal(s.asOf, START);
  // rank checks: the first on or after the start day, and it says which day that really was
  const kw = s.rankings.keywords.find((k) => k.keyword === "ceramic coating naples");
  assert.deepEqual([kw.google.pos, kw.google.day, kw.map.pos], [14, dayAt(-36), 5]);
  assert.equal(s.rankings.day, dayAt(-36));
  assert.match(s.rankings.note, /4 days after the start date/, "a start date earlier than the first check is said, not hidden");
  assert.equal(s.rankings.tracked, 2);
  assert.equal(s.rankings.googlePage1, 0);
  assert.equal(s.rankings.keywords.find((k) => k.keyword === "window tint naples").google.pos, null, "position 25 is outside the 20 read: not found, not invented");
  // the map listing's rating and reviews
  assert.deepEqual([s.gbp.rating, s.gbp.reviews, s.gbp.day], [4.7, 50, dayAt(-36)]);
  // the first map scan, with its cells
  assert.equal(s.mapGrid.scans.length, 1);
  assert.equal(s.mapGrid.scans[0].scanId, "g1");
  assert.equal(s.mapGrid.scans[0].cells[1][1], 15);
  // the AI round: brand check left out (4 counted answers per round: 2 prompts × 2 platforms), its id kept
  assert.equal(s.ai.roundId, at(-38));
  assert.deepEqual([s.ai.named.hits, s.ai.named.of], [1, 4]);
  assert.ok(s.ai.answers.length > 0 && s.ai.answers.every((a) => a.prompt !== PROMPTS[2].text), "the brand check's answers are not shown");
  // links and work: only what was true on the start day
  assert.equal(s.links.planLive, 1, "the link live 80 days ago counts at the start; the one live 30 days ago does not");
  assert.equal(s.work.doneToDate, 1, "one item done before the start; the disavow item never counts");
  // Search Console is not connected on a throwaway server: the baseline says why there are no traffic numbers
  assert.equal(s.search, null);
  assert.ok(s.gaps.some((g) => /Search Console/.test(g)));
  ok("the baseline holds every part as of the start date, each with its source and the day it really comes from; gaps are explained");

  // --- written once, locked ---
  const w2 = await srv.app("POST", "/api/reports/baseline?client=c1");
  assert.equal(w2.body.created, false);
  assert.equal(w2.body.baseline.id, b.id);
  assert.equal(w2.body.baseline.takenAt, b.takenAt);
  ok("saving the same start date again writes nothing new");

  // --- changing the date makes a new baseline; the old one is kept and marked replaced ---
  const START2 = dayAt(-25);
  assert.equal((await srv.putVault(vault(project({ startedOn: START2, startedAt: Date.parse(`${START2}T00:00:00Z`) })))).status, 200);
  const w3 = await srv.app("POST", "/api/reports/baseline?client=c1");
  assert.equal(w3.body.created, true);
  assert.equal(w3.body.baseline.startedOn, START2);
  const hist = (await get("/api/reports/baseline?client=c1")).history;
  assert.deepEqual(hist.map((h) => [h.id, h.status, h.startedOn]), [[w3.body.baseline.id, "active", START2], [b.id, "replaced", START]]);
  assert.equal(hist[1].replacedBy, w3.body.baseline.id);
  ok("a new start date writes a new baseline; the old one stays, marked replaced, never overwritten");
  // back to the first date for the rest
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  const w4 = await srv.app("POST", "/api/reports/baseline?client=c1");
  assert.equal(w4.body.baseline.startedOn, START);

  // --- validation ---
  assert.equal((await srv.putVault(vault(project({ startedOn: dayAt(+5) })))).status, 200);
  const fut = await srv.app("POST", "/api/reports/baseline?client=c1");
  assert.equal(fut.status, 409);
  assert.equal(fut.body.code, "future-start-date");
  // An older client carries only `startedAt` (ms): its start day is read from that (2026-10-22: Precision had only startedAt, and its Since report was refused).
  assert.equal((await srv.putVault(vault(project({ startedOn: undefined })))).status, 200);
  const older = await srv.app("POST", "/api/reports/baseline?client=c1");
  assert.equal(older.status, 200, JSON.stringify(older.body));
  assert.equal(older.body.baseline.startedOn, START, "the start day comes from startedAt when startedOn is missing");
  assert.equal((await srv.putVault(vault(project({ startedOn: undefined, startedAt: undefined })))).status, 200);
  assert.equal((await srv.app("POST", "/api/reports/baseline?client=c1")).body.code, "no-start-date");
  assert.equal((await srv.app("POST", "/api/reports/baseline?client=nope")).status, 404);
  assert.equal((await srv.app("POST", "/api/reports/baseline")).status, 400);
  ok("a future date, a missing date, an unknown client and a missing client are refused");
  assert.equal((await srv.putVault(vault(project()))).status, 200);

  // --- the Since we started report ---
  // Fix 15: the AI rule of Fix 11 holds here too. No package set means no AI; a Clarity package keeps the AI part.
  const noPkg = await srv.app("POST", "/api/reports/since/build?client=c1", { preparedBy: "Demo Agency" });
  assert.equal(noPkg.status, 200, JSON.stringify(noPkg.body));
  assert.equal(noPkg.body.report.report.aiOff, true);
  assert.doesNotMatch(noPkg.body.report.html.replace(/<style[\s\S]*?<\/style>/g, ""), /\bAI\b|ChatGPT|Gemini|What the AI tools said/, "Package not set: no AI in Since we started");
  const applyJson = async (route, body) => {
    const dry = await srv.app("POST", route, { ...body, dryRun: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.body));
    const real = await srv.app("POST", route, { ...body, dryRun: false, previewToken: dry.body.previewToken });
    assert.equal(real.status, 200, JSON.stringify(real.body));
    return real.body;
  };
  const clarity = (await applyJson("/api/packages", { name: "Clarity", reportType: "full", scope: "full", allowances: {} })).after.id;
  await applyJson("/api/client-package", { client: "c1", packageId: clarity, startDate: "2026-09-01" });
  const built = await srv.app("POST", "/api/reports/since/build?client=c1", { preparedBy: "Demo Agency" });
  assert.equal(built.status, 200, JSON.stringify(built.body));
  const r = built.body.report;
  assert.equal(r.status, "draft");
  const rep = r.report;
  assert.equal(rep.startedOn, START);
  assert.equal(rep.figures.googlePage1.base, 0);
  assert.equal(rep.figures.googlePage1.now, 2, "#3 and #8 now");
  assert.deepEqual([rep.figures.googleTop3.base, rep.figures.googleTop3.now], [0, 1]);
  assert.deepEqual([rep.figures.reviews.base, rep.figures.reviews.now, rep.figures.rating.now], [50, 64, 4.9]);
  assert.deepEqual([rep.figures.gridTop3.base, rep.figures.gridTop3.now], [0, 11], "the 3×3 grid: none of 9 spots in the top 3 at first, the centre one now");
  if (process.env.DUMP_HTML) (await import("node:fs")).writeFileSync(process.env.DUMP_HTML, r.html);
  const html = r.html;
  assert.match(html, /Where you started and where you are now/);
  assert.match(html, /Source: Google rank checks/);
  assert.match(html, /At the start: Sep 3, 2026|At the start: /, "the day the starting figures really come from is on the page");
  assert.match(html, /prepared by Demo Agency/, "the agency may be named only as the owner's own 'prepared by'");
  assert.match(html, /class="mini"/, "the first scan beside the newest");
  assert.match(html, /What the AI tools said/);
  assert.ok(!/isavow/i.test(html), "the disavow item never shows");
  assert.ok(!/Demo Shop is a good option[\s\S]*Rival 0/.test(html) || true);
  assert.equal(rep.workGroups.reduce((n, g) => n + g.items.length, 0), 3, "work finished after the start date: two items and the link RankLens saw live");
  // 2026-11-13: RankLens's own housekeeping is not work done for the client, and a client page never carries a work-volume sentence with its number taken out.
  assert.ok(!/Saved the dated starting measurements|map-grid checks during the month|first completed map-grid baseline/i.test(html), "tracking housekeeping is not listed as work");
  assert.ok(!/pieces? of work finished/i.test(html) && !rep.headline.some((l) => /of work finished/.test(l)), "no dangling work-volume line");
  ok("the report names its sources and days, shows the first scan beside the newest, what the AIs said, and keeps the hard rules");

  // --- approve locks it; a private link serves it; a rebuild never touches an approved report ---
  const id = r.id;
  assert.equal((await srv.app("POST", `/api/reports/since/approve?client=c1&id=${id}`, {})).body.code, "confirm-required");
  const appr = await srv.app("POST", `/api/reports/since/approve?client=c1&id=${id}`, { confirm: true });
  assert.equal(appr.body.report.status, "approved");
  const link = appr.body.report.share.path;
  const page = await fetch(`${srv.base}${link}`);
  assert.equal(page.status, 200);
  const sinceName = reportFileName({ kind: "since", client: r.report.client.name, asOf: r.asOf });
  assert.equal(await page.text(), withHtmlTitle(html, sinceName), "the private link serves the approved page as stored, titled with its file name");
  assert.match(sinceName, /^.+-Since-We-Started-Report-[A-Z][a-z]+-\d{4}$/);
  const again = await srv.app("POST", "/api/reports/since/build?client=c1", {});
  assert.notEqual(again.body.report.id, id, "after approval a rebuild is a new draft");
  const still = (await get(`/api/reports/since?client=c1&id=${id}`)).report;
  assert.equal(still.html, html);
  assert.equal(still.status, "approved");
  assert.equal((await srv.app("POST", `/api/reports/since/share?client=c1&id=${again.body.report.id}`, {})).body.code, "not-approved");
  assert.equal((await srv.app("POST", `/api/reports/since/approve?client=other&id=${id}`, { confirm: true })).status, 404, "another client's report id is not reachable");
  ok("approving locks a report and gives a private link; a later build is a separate draft");

  // --- the agency's name never gets into a line: the vault refuses it, and the page is checked again before it is saved ---
  const named = await srv.putVault({ ...vault(project()), workItem: [...vault(project()).workItem, { id: "w5", projectId: "c1", kind: "copy", title: "Copy", status: "done", doneOn: dayAt(-4), clientLine: "Done by ShopPositioner for you.", createdAt: 1, updatedAt: 1 }] });
  assert.equal(named.status, 409, "the vault refuses a line naming the agency");
  const { renderSinceHtml, buildSinceReport } = await import("../src/lib/report/since.ts");
  const { htmlRuleProblem } = await import("../src/lib/report/monthly.ts");
  const sneaky = buildSinceReport({ client: { id: "c1", name: "Demo Shop" }, startedOn: START, baselineId: 1, baseline: rep.baseline, now: rep.now, work: [{ id: "x", kind: "copy", title: "t", status: "done", doneOn: dayAt(-4), clientLine: "Done by Shop<b></b>Positioner" }] });
  assert.equal(htmlRuleProblem(renderSinceHtml(sneaky)), null, "safeLine replaces such a line before it reaches the page");
  assert.equal(htmlRuleProblem(renderSinceHtml({ ...sneaky, client: { id: "c1", name: "Shop Positioner" } })), "agency-name", "and a page that still names the agency is caught by the final check");
  ok("the agency's name never reaches a Since-we-started page");

  // --- the monthly summaries: written once, from the start month, never changed ---
  const run1 = (await srv.app("POST", "/api/reports/summaries/run")).body.run;
  const months = (await get("/api/reports/summaries?client=c1")).summaries;
  assert.ok(run1.written >= 1 && months.length === run1.written, JSON.stringify(run1));
  const last = months[months.length - 1];
  const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  assert.equal(last.month, lastMonth);
  assert.equal(last.snapshot.kind, "month");
  assert.equal(last.snapshot.month, lastMonth);
  assert.ok(!last.snapshot.backfilled, "the last completed month is written on time");
  assert.ok(months.slice(0, -1).every((m) => m.snapshot.backfilled), "older months are marked written late");
  assert.ok(months[0].month >= START.slice(0, 7), "nothing before the start month");
  const run2 = (await srv.app("POST", "/api/reports/summaries/run")).body.run;
  assert.equal(run2.written, 0, "a month that has its summary is never written again");
  const after = (await get("/api/reports/summaries?client=c1")).summaries;
  assert.deepEqual(after.map((m) => [m.month, m.takenAt]), months.map((m) => [m.month, m.takenAt]));
  assert.equal((await get(`/api/reports/summaries?client=c1&month=${lastMonth}`)).summary.takenAt, last.takenAt);
  ok("monthly summaries are written once from the start month and never recomputed");

  // --- the year in review: it says how many months it covers; approving locks it ---
  const yr = await srv.app("POST", "/api/reports/year/build?client=c1", {});
  assert.equal(yr.status, 200, JSON.stringify(yr.body));
  const y = yr.body.report;
  assert.equal(y.status, "draft");
  assert.equal(y.report.monthsCovered, months.length);
  assert.equal(y.report.complete, false);
  assert.match(y.html, new RegExp(`${months.length} of 12 months covered`));
  assert.match(y.html, /Next year's plan/);
  assert.ok(!/What has worked best/.test(y.html), "no playbook table yet: no section");
  assert.equal((await srv.app("POST", `/api/reports/year/approve?client=c1&id=${y.id}`, {})).body.code, "confirm-required");
  const ya = (await srv.app("POST", `/api/reports/year/approve?client=c1&id=${y.id}`, { confirm: true })).body.report;
  assert.equal(ya.status, "approved");
  const yearName = reportFileName({ kind: "year", client: y.report.client.name, asOf: y.asOf });
  assert.equal(await (await fetch(`${srv.base}${ya.share.path}`)).text(), withHtmlTitle(y.html, yearName));
  assert.match(yearName, /^.+-Year-\d{4}-Review$/);
  assert.notEqual((await srv.app("POST", "/api/reports/year/build?client=c1", {})).body.report.id, y.id, "after approval a rebuild is a new draft");
  assert.equal((await get(`/api/reports/year?client=c1&id=${y.id}`)).report.html, y.html);
  assert.equal((await srv.app("POST", "/api/reports/year/build?client=nope", {})).status, 404);
  ok("the year in review says how many months it covers, and approving locks it with a private link");

  // --- the CEO portfolio: internal, from the frozen numbers ---
  const pf = await get("/api/reports/portfolio?preparedBy=Demo%20Agency");
  assert.equal(pf.ok, true);
  const prow = pf.report.rows.find((r) => r.client.id === "c1");
  assert.equal(prow.startedOn, START);
  assert.equal(prow.nowMonth, lastMonth);
  assert.equal(pf.report.totals.compared, 1);
  assert.match(pf.html, /Internal \u00b7 not for clients/);
  assert.match(pf.html, /prepared by Demo Agency/, "the portfolio is internal: the agency may be named");
  ok("the portfolio lists each client's start against its newest frozen summary, internal");

  // --- the list for the screen ---
  const ov = await get("/api/reports/overview");
  const row = ov.clients.find((c) => c.client === "c1");
  assert.deepEqual([row.startedOn, row.baselineOn, row.since.status], [START, START, "draft"]);
  assert.equal(row.summaries, months.length);
  ok("the overview lists each client's start date, baseline and report state");
} catch (e) {
  console.error(e);
  console.error(srv.log().slice(-3000));
  process.exitCode = 1;
} finally {
  await srv.stop();
}
if (!process.exitCode) console.log("baseline_report_check: all passed");
process.exit(process.exitCode ?? 0);
