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
import { kindNextLine, knownKind } from "../src/lib/work/kindLines.ts";
import { consistencyFindings, consistencyNotes, consistencyOf, printedLines } from "../src/lib/report/consistency.ts";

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
  assert.deepEqual(c.cards.map((x) => x.text), ["Google listing and posts. Use what we found about the top shops to close the gaps on your Google listing. Use categories and services you really offer. Publish a new post on your Google listing every week about ceramic coating."], "only what is new and still to do stays, in plain words (FIX 18 R5/R6)");
  assert.ok(!c.removed.some((x) => /Compare your listing|competing shops/.test(x.text)), "the repeated review becomes the NEW step instead of being cut");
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
  // an owner's line that repeats the work list is kept and is a NOTE (it does not stop Approve), not a finding
  const dup = page(work("Reviewed your website for issues that affect how Google reads your pages."), next("Your website, easier for Google to read."));
  // the three repeats story_check.py names (listing services, posts, competitor listing review) DO block
  assert.ok(has(g(page(work("Benchmarked your Google listing against the leading shops near you."), next("Compare your listing with real competing shops."))), /same task, at the same stage, as the finished work "Benchmarked your Google listing/));
  assert.deepEqual(g(dup), [], "a repeated priority does not block");
  assert.ok(has(consistencyNotes({ headline: [], client: { name: "Huncho Tints LLC" }, month: "2026-10" } as never, dup), /repeats what this month's work list already says/));
  assert.deepEqual(consistencyOf({ headline: [], client: { name: "Huncho Tints LLC" }, month: "2026-10" } as never, dup).findings, []);
  assert.equal(consistencyOf({ headline: [], client: { name: "Huncho Tints LLC" }, month: "2026-10" } as never, dup).notes?.length, 1);
  assert.ok(has(g(page(work("Added photos."), next("We cleaned up your Google listing name."))), /is written as finished work/));
  assert.ok(has(g(page(work("Added photos."), next("Confirm and correct Huncho's Friday closing time."))), /third person/));
  assert.ok(has(g(page(work("Added photos."), next(ROCHESTER))), /has the agency/));
  assert.ok(has(g(page(work("Added photos."), next("301 the 100 dead blog URLs."))), /has a redirect code/));
  assert.ok(has(g(page(work("Replace the agency email in the footer."), next("Publish weekly posts."))), /Progress We Made For You.*has the agency/));
  ok("gate: a duplicate of the work list, finished work, the third person and internal wording are findings");
}

// --- an item with no client line says what its KIND says; internal titles are never printed ---
{
  const w = (id: string, kind: string, title: string, o: object = {}) => ({ id, projectId: "c-gct", kind, title, status: "planned", plannedFor: "2026-11", ...o });
  const r = buildReport(monthlyInput({ work: [
    w("p1", "citations-campaign", "Citations campaign"),
    w("p2", "schema-sameas", "Advanced schema (sameAs / socials)"),
    w("p3", "schema", "Replace the agency email as author in Person schema on all 41 posts"),
    w("p4", "monthly-report", "Monthly SEO report"),
    w("p5", "pr", "PR / press release"),
  ] as never }));
  const titles = r.next.items.map((i) => i.title);
  assert.ok(titles.includes("List your business on more trusted local directories."), JSON.stringify(titles));
  assert.ok(titles.includes("Connect your website to your social profiles so Google links them to your business."));
  assert.ok(titles.includes("Add behind-the-scenes business details to your pages so Google reads them correctly."), "Buffalo's schema item says what its kind says");
  assert.ok(titles.includes("Send out a press release about your shop."));
  assert.ok(!titles.some((t) => /agency|Person schema|Monthly SEO report|41 posts/.test(t)), "no internal title is printed, even as a fallback: " + JSON.stringify(titles));
  assert.ok(!r.next.items.some((i) => i.kind === "monthly-report"), "the agency's own report is not a client priority");
  const html = renderReportHtml(r);
  assert.ok(!/agency email|Person schema|Monthly SEO report/.test(html.replace(/<style[\s\S]*?<\/style>/g, "")), "and none reaches the page");
  assert.equal(kindNextLine("citations-campaign"), "List your business on more trusted local directories.");
  assert.equal(kindNextLine("a-custom-kind"), null);
  assert.ok(knownKind("gmb-hours") && knownKind("redirect") && !knownKind("a-custom-kind") && !knownKind(undefined));
  for (const k of ["technical", "entity", "socials", "homepage-fixes", "nap", "gmb-reviews", "gmb-hours", "audit", "sitemap"]) assert.ok(kindNextLine(k) && !/agency|\bthe client\b|\bwe replied\b/i.test(kindNextLine(k)!), k);
  assert.equal(internalWording(Object.values({ x: kindNextLine("technical") })[0]!), null, "no kind line has internal wording");
  ok("an item with no client line says what its kind says, in the future tense; an internal title never prints; the agency's housekeeping is not a priority");
}

// --- the build refuses only a custom item with no client line and no known kind ---
{
  const { store } = await openReportStore(":memory:");
  const p = { id: "line-shop", name: "Line Shop", domain: "line-shop.invalid", reportingClassification: { status: "seo" } };
  let table: object[] = [];
  const svc = createReportService({ store, vault: { read: async (names: string[]) => ({ tables: { project: [p], workItem: names.includes("workItem") ? table : [] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04"), buildFor: async (_p: object, month: string) => buildReport(monthlyInput({ client: p as never, month })), log: { warn() {} } } as never);
  const id = { clientId: p.id, month: "2026-10" };
  // a standard item of a known kind with no line does not stop the build; neither does the agency's own housekeeping
  table = [{ id: "w1", projectId: p.id, kind: "redirect", title: "Redirect old Estero page", clientLine: "" }, { id: "w6", projectId: p.id, kind: "gmb-post", title: "GBP posts", clientLine: "  " }];
  assert.equal((await svc.build(id)).status, "draft");
  // a custom kind with no line stops it, and says which
  table = [{ id: "w1", projectId: p.id, kind: "custom-thing", title: "Redirect old Estero page", clientLine: "" }, { id: "w2", projectId: p.id, kind: "title-meta", title: "Title and meta", clientLine: "Page titles and search descriptions on your ceramic coating page." }, { id: "w6", projectId: p.id, kind: "another-custom", title: "GBP posts", clientLine: "  " }, { id: "other", projectId: "someone-else", kind: "custom-thing", title: "x", clientLine: "" }];
  await assert.rejects(() => svc.build(id), (e: Error & { status?: number; code?: string }) => {
    assert.equal(e.status, 422);
    assert.equal(e.code, "missing-client-line");
    assert.match(e.message, /^This report was not built: 2 custom work items for Line Shop have no client line and no known kind to say it for them, and the client would read them: "Redirect old Estero page" \(Progress We Made For You\); "GBP posts" \(Next priorities\)\. Write the line in the Work Log/);
    return true;
  });
  table = table.map((w: { clientLine?: string }) => (w.clientLine?.trim() === "" ? { ...w, clientLine: "A plain line." } : w));
  assert.equal((await svc.build(id)).status, "draft");
  store.close();
  ok("the build refuses only a custom item with no client line and no known kind, naming it; any other builds");
}

// --- the read-only listing of what still blocks ---
{
  const { store } = await openReportStore(":memory:");
  const projects = [{ id: "a", name: "Alpha Shop", reportingClassification: { status: "seo" } }, { id: "b", name: "Beta Shop", reportingClassification: { status: "seo" } }];
  const items = [
    { id: "a1", projectId: "a", kind: "citations-campaign", title: "Citations campaign", status: "planned", plannedFor: "2026-11" },
    { id: "a2", projectId: "a", kind: "custom-thing", title: "Weekend hours and restore the tint pages", status: "planned", plannedFor: "2026-11", clientLine: "" },
    { id: "a3", projectId: "a", kind: "custom-thing", title: "Done in October", status: "done", doneOn: "2026-10-08" },
    { id: "a4", projectId: "a", kind: "custom-thing", title: "Done in September", status: "done", doneOn: "2026-09-08" },
    { id: "a5", projectId: "a", kind: "custom-thing", title: "Planned for January", status: "planned", plannedFor: "2027-01" },
    { id: "a6", projectId: "a", kind: "custom-thing", title: "Hidden from the report", status: "done", doneOn: "2026-10-09", reportEligible: false },
    { id: "a7", projectId: "a", kind: "custom-thing", title: "Has its line", status: "done", doneOn: "2026-10-09", clientLine: "Did a thing." },
    { id: "b1", projectId: "b", kind: "monthly-report", title: "Monthly SEO report", status: "planned", plannedFor: "2026-11" },
  ];
  const svc = createReportService({ store, vault: { read: async () => ({ tables: { project: projects, workItem: items } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04"), buildFor: async () => ({}), log: { warn() {} } } as never);
  const r = await svc.missingClientLines("2026-10");
  assert.equal(r.total, 2);
  assert.deepEqual(r.clients.map((c: { name: string; items: { id: string; where: string }[] }) => [c.name, c.items.map((i) => `${i.id}:${i.where}`)]), [["Alpha Shop", ["a2:Next priorities", "a3:Progress We Made For You"]]]);
  assert.ok(!r.clients.some((c: { name: string }) => c.name === "Beta Shop"), "a known kind and the agency's own housekeeping never stop a build");
  const { formatMissing, listMissing } = await import("../scripts/missing-client-lines.mjs");
  const text = formatMissing(r);
  assert.match(text, /^2026-10: 2 custom work items with no client line, in 1 client\./);
  assert.match(text, /Alpha Shop \(2\)\n {3}a2 {3}\[custom-thing\] {3}Next priorities {3}"Weekend hours and restore the tint pages"/);
  assert.match(formatMissing({ month: "2026-10", total: 0, clients: [] }), /Nothing stops a build/);
  assert.deepEqual(await listMissing({ read: async (u: string) => ({ asked: u }), month: "2026-10" }), { asked: "/api/reports/missing-lines?month=2026-10" });
  await assert.rejects(() => svc.missingClientLines("nope"));
  store.close();
  ok("the read-only listing names, per client, the custom items still missing a client line (id, kind, where, title)");
}
console.log("report priority copy: new work only, no finished work or internal wording, owner lines kept, build refuses a missing client line");
