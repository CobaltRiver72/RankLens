// FIX 17 stage 5: the work list against Next priorities. A priority says what is NEW and still to do (no finished work, no task this month's work list already says); internal
// wording never reaches a client (Rochester's "301 the 100 dead blog URLs to /blog/<slug>/ ... agency email", the shop in the third person); the build refuses a work item with no
// client line; the gate says it for the owner's own lines. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_priority_copy_check.ts
import assert from "node:assert/strict";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { buildReport, renderReportHtml, reportLeftOut, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { cleanPriorities, clientCopyProblem, internalWording, isFinishedWork, sameTask, thirdPerson } from "../src/lib/report/clientCopy.ts";
import { safeLine } from "../src/lib/report/evidence.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));
const ROCHESTER = "301 the 100 dead blog URLs to /blog/<slug>/. Replace the agency email as author in Person schema.";

// --- the words ---
{
  for (const t of ["We cleaned up your Google listing name.", "Updated your categories.", "Built a new page.", "We pointed an old page to your window tinting page.", "Published the post.", "Fixed the redirect."]) assert.ok(isFinishedWork(t), t);
  for (const t of ["Prepare Google listing posts.", "Publish weekly posts about ceramic coating.", "Apply the competitor gaps we found.", "Embed the map on your contact page.", "Weekly updates: Prepare posts.", "Need photos of finished work.", "Review the page titles."]) assert.ok(!isFinishedWork(t), t);
  assert.equal(internalWording(ROCHESTER), "the agency");
  assert.equal(internalWording("301 the 100 dead blog URLs."), "a redirect code");
  assert.equal(internalWording("Replace the agency email as author."), "the agency");
  assert.equal(internalWording("Move the page to /blog/<slug>/."), "a placeholder");
  assert.equal(internalWording("Add Person schema for the owner."), "technical jargon");
  assert.equal(internalWording("Owner: Unassigned."), "an internal marker");
  assert.equal(internalWording("Publish weekly posts on your Google listing."), null);
  assert.equal(internalWording("Updated your website's business details so Google reads your services and locations correctly."), null);
  assert.ok(thirdPerson("Confirm and correct Huncho's Friday closing time.", "Huncho Tints LLC"));
  assert.ok(thirdPerson("Ask Gulf Coast Tint and Detail for new photos.", "Gulf Coast Tint and Detail"));
  assert.ok(!thirdPerson("Confirm your Friday closing time.", "Huncho Tints LLC") && !thirdPerson("Post offers in Buffalo.", "Buffalo Car Care"), "a city that is also the shop's first word is not the shop");
  assert.equal(clientCopyProblem("Confirm Huncho's closing time.", "Huncho Tints"), "it talks about the shop in the third person");
  assert.ok(sameTask("Compare your listing with real competing shops.", "Benchmarked your Google listing against the leading shops near you."), "the same task in other words");
  assert.ok(!sameTask("Weekly updates: Prepare Google listing posts about ceramic coating.", "Published an update on your Google listing."), "a recurring post is new work");
  assert.ok(!sameTask("Prepare posts.", "Prepare posts."), "too short to say");
  assert.equal(safeLine(ROCHESTER, "Redirects and page fixes."), "Redirects and page fixes.", "an item's client line with internal wording falls back to the plain line");
  ok("finished work, internal wording, the shop in the third person and 'the same task' are told apart");
}

// --- cleaning the automatic priorities ---
{
  const done = ["Benchmarked your Google listing against the leading shops near you."];
  const cards = [
    { text: "Google listing and posts. Compare your listing with real competing shops. Use categories and services you really offer. Weekly updates: Prepare Google listing posts about ceramic coating.", date: "In November 2026" },
    { text: "We cleaned up your Google listing name. We pointed an old page to your window tinting page.", date: "In November 2026" },
    { text: ROCHESTER, date: "In November 2026" },
    { text: "Confirm and correct Huncho's Friday closing time.", date: "In November 2026" },
  ];
  const c = cleanPriorities(cards, { done, clientName: "Huncho Tints LLC" });
  assert.deepEqual(c.cards.map((x) => x.text), ["Google listing and posts. Use categories and services you really offer. Weekly updates: Prepare Google listing posts about ceramic coating."], "only what is new and still to do stays");
  assert.ok(c.removed.some((x) => /Compare your listing/.test(x.text) && x.why === "this month's work list already says it"));
  assert.ok(c.removed.some((x) => /cleaned up/.test(x.text) && x.why === "it is written as finished work"));
  assert.ok(c.removed.some((x) => /301/.test(x.text) && x.why === "it has a placeholder") && c.removed.some((x) => /agency email/.test(x.text) && x.why === "it has the agency"));
  assert.ok(c.removed.some((x) => /Huncho/.test(x.text) && /third person/.test(x.why)));
  assert.deepEqual(cleanPriorities(cards, { done, clientName: "Huncho Tints LLC", owner: true }).cards, cards, "the owner's own cards are never rewritten");
  ok("an automatic priority card keeps only what is new and still to do; the owner's cards are untouched");
}

// --- on the page ---
const withNext = (priorities: { text: string; date: string }[], o: { owner?: boolean; work?: string[] } = {}): ClientReport => {
  const r = buildReport(monthlyInput());
  if (o.owner) r.custom = { ...(r.custom ?? { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true } }), priorities } as never;
  else r.next = { ...r.next, items: priorities.map((p, i) => ({ id: `n${i}`, title: p.text, status: "planned", plannedFor: "2026-11" })) } as never;
  return r;
};
{
  const r = withNext([{ text: "Prepare Google Business Profile posts about winter offers.", date: "In November 2026" }, { text: "Compare your Naples page with real competing pages. Replace the agency email as author.", date: "In November 2026" }, { text: "Confirm Gulf Coast Tint and Detail's Friday hours.", date: "In November 2026" }]);
  const html = renderReportHtml(r);
  const L = printedLines(html);
  const nx = L.slice(L.findIndex((l) => /^\d+ · Next$/.test(l)));
  assert.ok(nx.some((l) => /winter offers/.test(l)), "the real priority stays");
  for (const gone of [/agency/, /Friday hours/]) assert.ok(!nx.slice(0, 14).some((l) => gone.test(l)), `${gone} is not printed as a priority`);
  const left = reportLeftOut(r);
  assert.ok(left.some((x) => /third person/.test(x.why)) && left.some((x) => /the agency/.test(x.why)), JSON.stringify(left));
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /Next priorities/.test(f.where)), [], "what is printed passes the gate");
  const done = withNext([{ text: "Prepare Google Business Profile posts about winter offers.", date: "In November 2026" }, { text: "We cleaned up your Google listing name.", date: "In November 2026" }]);
  assert.ok(!printedLines(renderReportHtml(done)).some((l) => /cleaned up/.test(l)));
  assert.ok(reportLeftOut(done).some((x) => /Next priorities: "We cleaned up/.test(x.label) && /finished work/.test(x.why)), "finished work is left out of the priorities, and the Reports screen says why");
  ok("the page leaves out finished work, internal wording and the shop in the third person, and the Reports screen says which");

  // a work list line with internal wording is not printed
  const w = buildReport(monthlyInput());
  w.workGroups = [{ ...w.workGroups![0], items: [{ ...w.workGroups![0].items[0], line: "301 the 100 dead blog URLs to /blog/<slug>/." }, w.workGroups![0].items[0]] }] as never;
  assert.ok(!printedLines(renderReportHtml(w)).some((l) => /dead blog URLs/.test(l)));
  assert.ok(reportLeftOut(w).some((x) => /Progress We Made For You: "301 the 100/.test(x.label)));
  ok("a work list line with internal wording is not printed");

  // the owner's own priority is kept exactly as written; the gate tells the owner when it has any of this
  const mine = withNext([{ text: "Link the new blog post to your ceramic coating page.", date: "In November 2026" }, { text: ROCHESTER, date: "In November 2026" }], { owner: true });
  const mineHtml = renderReportHtml(mine);
  assert.ok(printedLines(mineHtml).some((l) => l.includes("301 the 100 dead blog URLs")), "the owner's line stays as written");
  assert.ok(has(consistencyFindings(mine, mineHtml), /Next priorities.*has the agency, which never reaches a client/), JSON.stringify(consistencyFindings(mine, mineHtml)));
  ok("an owner's own priority stays as written, and the gate tells the owner it has internal wording");
}

// --- the gate, on pages written by hand ---
{
  const sec = (n: number, label: string, body = "") => `<section><div class="ey">${n} · ${label}</div><h2>${label}</h2>${body}</section>`;
  const work = (...ls: string[]) => sec(2, "Our work", `<ul class="check">${ls.map((l) => `<li>${l}<span class="work-date">October 2026</span></li>`).join("")}</ul>`);
  const next = (...ps: string[]) => sec(3, "Next", `<div class="steps">${ps.map((p, i) => `<div class="step"><div class="n">${i + 1}</div><p>${p}</p><span class="d">In November 2026</span></div>`).join("")}</div>`);
  const page = (...p: string[]) => `<html><head><title>x</title></head><body>${p.join("")}</body></html>`;
  const g = (html: string) => consistencyFindings({ headline: [], client: { name: "Huncho Tints LLC" }, month: "2026-10" } as never, html);
  assert.deepEqual(g(page(work("Benchmarked your Google listing against the leading shops near you."), next("Apply the competitor gaps we found to your listing.", "Publish weekly posts."))), []);
  assert.ok(has(g(page(work("Benchmarked your Google listing against the leading shops near you."), next("Compare your listing with real competing shops."))), /says what this month's work list already says/));
  assert.ok(has(g(page(work("Added photos."), next("We cleaned up your Google listing name."))), /is written as finished work/));
  assert.ok(has(g(page(work("Added photos."), next("Confirm and correct Huncho's Friday closing time."))), /third person/));
  assert.ok(has(g(page(work("Added photos."), next(ROCHESTER))), /has the agency/));
  assert.ok(has(g(page(work("Added photos."), next("301 the 100 dead blog URLs."))), /has a redirect code/));
  assert.ok(has(g(page(work("Replace the agency email in the footer."), next("Publish weekly posts."))), /Progress We Made For You.*has the agency/));
  ok("gate: a duplicate of the work list, finished work, the third person and internal wording are findings");
}

// --- the build refuses a work item with no client line ---
{
  const { store } = await openReportStore(":memory:");
  const p = { id: "line-shop", name: "Line Shop", domain: "line-shop.invalid", reportingClassification: { status: "seo" } };
  let table: object[] = [];
  const svc = createReportService({ store, vault: { read: async (names: string[]) => ({ tables: { project: [p], workItem: names.includes("workItem") ? table : [] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04"), buildFor: async (_p: object, month: string) => buildReport(monthlyInput({ client: p as never, month })), log: { warn() {} } } as never);
  const id = { clientId: p.id, month: "2026-10" };
  table = [{ id: "w1", projectId: p.id, title: "Redirect old Estero page", clientLine: "" }, { id: "w2", projectId: p.id, title: "Title and meta", clientLine: "Page titles and search descriptions on your ceramic coating page." }, { id: "w6", projectId: p.id, title: "GBP posts", clientLine: "  " }, { id: "other", projectId: "someone-else", title: "x", clientLine: "" }];
  await assert.rejects(() => svc.build(id), (e: Error & { status?: number; code?: string }) => {
    assert.equal(e.status, 422);
    assert.equal(e.code, "missing-client-line");
    assert.match(e.message, /^This report was not built: 2 work items for Line Shop have no client line, and the client would read it: "Redirect old Estero page" \(Progress We Made For You\); "GBP posts" \(Next priorities\)\. Write the line in the Work Log/);
    return true;
  });
  assert.equal(store.get(p.id, id.month), null, "nothing was saved");
  table = table.map((w: { id?: string; clientLine?: string }) => (w.clientLine?.trim() === "" ? { ...w, clientLine: `A plain line for ${w.id}.` } : w));
  const built = await svc.build(id);
  assert.equal(built.status, "draft");
  table = [];
  await svc.build(id);
  store.close();
  ok("the build refuses, naming the items, when one the client would read has no client line; written lines build");
}
console.log("report priority copy: new work only, no finished work or internal wording, owner lines kept, build refuses a missing client line");
