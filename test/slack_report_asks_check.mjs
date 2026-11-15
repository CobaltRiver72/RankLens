// The Slack bot's report asks (2026-11-13, a channel thread): "pull any 5 clients' reports" got two refusals for off-boarded clients, the same
// refusal twice, and Kalraj (the owner) was told "I've asked Kalraj to approve it". This file holds the fixes:
//   A  owners get the PDF in a channel or a DM, named DRAFT-… with "DRAFT, not approved yet. Do not send to the client."; no request when an owner asks;
//      the team gets one short line and one request, never a duplicate
//   B  client status is the source of truth: five statuses on project.reportingClassification through reportEligibility(); the dry run is printed and
//      writes nothing; the Client status control's route (preview, then apply) stores the kind and the reason
//   C  the bot obeys the status wherever it picks clients itself (report_pdf, reports_status, refresh_report, watch alerts, digests, all-client work_items)
//      and says how many were left out; a named excluded client gets one line and no request; list_clients keeps every client with its status
//   D  "any N reports": active clients only, approved first, the owner gets drafts to fill the rest, the team is told how many are still drafts
//   E  the same reply is never sent twice in one thread
// Run: node test/slack_report_asks_check.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackTools, BOT_TOOLS } = await import("../server/slackTools.mjs");
const { clientStatus, leftOutLine } = await import("../server/clientStatus.mjs");
const { CLIENT_KINDS, classificationPlan, reportEligibility } = await import("../server/reportEligibility.mjs");
const { wantsReportPdf } = await import("../server/slackBot.mjs");
const { createSlackScheduler } = await import("../server/slackScheduler.mjs");
const { createReportService } = await import("../server/reportService.mjs");
const { openReportStore } = await import("../server/reportStore.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-11-13T18:00:00Z"); // the last full month is October 2026
const OFF1 = "14685b31-1ece-49df-9fbc-4edc679bdba6"; // the hard-coded roster: Offboarded
const OFF2 = "bd5eba18-db28-4f82-905c-c31f13a7d0e2";

// ---- B: the status itself ------------------------------------------------------------------------------------------------------------
{
  assert.equal(Object.keys(CLIENT_KINDS).join(), "active,website-only,offboarded,paused,sample");
  assert.deepEqual(Object.values(CLIENT_KINDS), ["Active SEO", "Website only", "Off-boarded", "Paused", "Sample"]);
  const legacy = { id: "05d94303-55e2-49e8-a003-d9c6ad070c5a", name: "Old client" }; // on the observed roster
  assert.equal(clientStatus(legacy).key, "active");
  assert.equal(clientStatus({ id: OFF1, name: "407 Sunset Customs" }).key, "offboarded", "the roster list still decides until it is moved onto the rows");
  assert.equal(clientStatus({ id: OFF1, name: "407", reportingClassification: { status: "seo", kind: "active" } }).key, "active", "a row the owner set to Active SEO wins over the roster list");
  for (const [kind, label] of [["website-only", "Website only"], ["offboarded", "Off-boarded"], ["paused", "Paused"], ["sample", "Sample"]]) {
    const s = clientStatus({ id: `x-${kind}`, name: "X", createdAt: 1, reportingClassification: { status: "excluded", kind, reason: "because" } });
    assert.equal(s.key, kind);
    assert.equal(s.label, label);
    assert.equal(s.reportable, false);
    assert.equal(s.inScope, false);
  }
  assert.equal(clientStatus({ id: "brand-new", name: "New" }).key, "undecided", "a new client nobody decided about yet");
  assert.equal(clientStatus({ id: "brand-new", name: "New" }).inScope, true, "undecided is not left out of alerts, digests and work lists");
  assert.equal(clientStatus({ id: "brand-new", name: "New" }).reportable, false, "but it is not reported until the owner says so");
  assert.equal(clientStatus({ id: "r", name: "R", reportingClassification: { status: "excluded", reason: "Paused for the winter" } }).key, "paused", "an older row with only a reason reads as one of the five");
  // The hard-coded list moves onto the rows with a kind, so the Client status control shows the right choice.
  const plan = classificationPlan([{ id: OFF1, name: "407 Sunset Customs" }]);
  assert.equal(plan.find((x) => x.id === OFF1).after.kind, "offboarded");
  assert.equal(plan.find((x) => x.id === "cd0dda3b-af91-4268-b7b5-7140fa4f92c4").after.kind, "website-only");
  assert.equal(plan.find((x) => x.id === "777e4e9f-181b-44f3-a6dc-21f9e3f2d209").after.kind, "sample");
  ok("the five client statuses are read from project.reportingClassification through reportEligibility; the roster list is the fallback; undecided is not 'left out'");
}

// ---- B: the dry-run script prints, and writes nothing -------------------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-dryrun-"));
  const file = path.join(dir, "projects.json");
  const projects = [{ id: OFF1, name: "407 Sunset Customs" }, { id: OFF2, name: "NVS Customs" }, { id: "p-1", name: "Active One", createdAt: 1 }];
  fs.writeFileSync(file, JSON.stringify(projects));
  const before = fs.readFileSync(file, "utf8");
  const r = spawnSync(process.execPath, ["scripts/classification-dry-run.mjs", "--file", file], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRY RUN: nothing is written/);
  assert.match(r.stdout, /407 Sunset Customs\s+Off-boarded/);
  assert.match(r.stdout, /2 project rows would change/);
  assert.equal(fs.readFileSync(file, "utf8"), before, "the file it read is unchanged");
  fs.rmSync(dir, { recursive: true, force: true });
  ok("the dry-run script prints what the move would write per client and changes nothing");
}

// ---- B: the Client status control's route: preview, then apply ----------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-status-"));
  const { store } = await openReportStore(path.join(dir, "report.sqlite"));
  const rows = [{ id: "c-1", name: "Client One", reportingClassification: { status: "seo", source: "owner" } }];
  let version = 1;
  const vault = {
    read: async () => ({ mtimeMs: version, tables: { project: rows } }),
    patch: async (ops, base) => { if (base !== version) return { ok: false, status: 412 }; for (const op of ops) rows[rows.findIndex((p) => p.id === op.row.id)] = op.row; version++; return { ok: true }; },
  };
  const svc = createReportService({ store, vault, sendJson(res, status, body) { res.status = status; res.body = body; }, now: () => NOW, packages: { get: async () => ({}) }, buildFor: async () => { throw Error("unexpected build"); }, log: { warn() {} } });
  const send = async (method, query, body) => {
    const res = {};
    const req = { method, [Symbol.asyncIterator]: async function* () { if (body) yield Buffer.from(JSON.stringify(body)); }, headers: {} };
    await svc.handle(req, res, new URL(`http://localhost/api/reports/classification?${query}`));
    return res;
  };
  const now = await send("GET", "client=c-1");
  assert.equal(now.status, 200);
  assert.equal(now.body.included, true);
  assert.equal(now.body.kind, "active");
  const bad = await send("POST", "client=c-1", { kind: "offboarded", reason: "  ", dryRun: true });
  assert.equal(bad.status, 400, "a reason is required for every status but Active SEO");
  const prev = await send("POST", "client=c-1", { kind: "offboarded", reason: "Contract ended Nov 2026", dryRun: true });
  assert.equal(prev.status, 200);
  assert.equal(prev.body.dryRun, true);
  assert.deepEqual(rows[0].reportingClassification, { status: "seo", source: "owner" }, "the preview writes nothing");
  const nope = await send("POST", "client=c-1", { kind: "offboarded", reason: "Contract ended Nov 2026", dryRun: false });
  assert.equal(nope.status, 409, "apply without the preview's token is refused");
  const done = await send("POST", "client=c-1", { kind: "offboarded", reason: "Contract ended Nov 2026", dryRun: false, reviewToken: prev.body.reviewToken });
  assert.equal(done.status, 200);
  assert.deepEqual(rows[0].reportingClassification, { status: "excluded", kind: "offboarded", reason: "Contract ended Nov 2026", source: "owner" });
  assert.equal(rows[0].reportingClassificationHistory.length, 1, "the change is kept in the client's history; nothing is deleted");
  const after = await send("GET", "client=c-1");
  assert.equal(after.body.included, false);
  assert.equal(after.body.kind, "offboarded");
  assert.equal(after.body.label, "Off-boarded");
  assert.equal(reportEligibility(rows[0]).included, false);
  const p2 = await send("POST", "client=c-1", { kind: "active", reason: "", dryRun: true });
  await send("POST", "client=c-1", { kind: "active", reason: "", dryRun: false, reviewToken: p2.body.reviewToken });
  assert.equal(rows[0].reportingClassification.status, "seo");
  assert.equal(rows[0].reportingClassification.kind, "active");
  assert.equal(reportEligibility(rows[0]).included, true);
  assert.equal(rows[0].reportingClassificationHistory.length, 2);
  const legacy = await send("POST", "client=c-1", { status: "seo", dryRun: true });
  assert.equal(legacy.status, 200, "the older status seo / excluded call still works");
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  ok("Client status route: GET one client; POST preview then apply stores the kind and the reason, a reason is required, history kept, Active SEO reports again");
}

// ---- the bot's tools, against fake clients and reports -----------------------------------------------------------------------------
const clients = [
  { id: "p-a", name: "Alpha Tint", domain: "alphatint.com" },
  { id: "p-b", name: "Bravo Detail", domain: "bravodetail.com" },
  { id: "p-c", name: "Charlie PPF", domain: "charlieppf.com" },
  { id: "p-d", name: "Delta Wraps", domain: "deltawraps.com" },
  { id: "p-e", name: "Echo Coatings", domain: "echocoatings.com" },
  { id: "p-f", name: "Foxtrot Auto", domain: "foxtrotauto.com" },
  { id: OFF1, name: "407 Sunset Customs", domain: "407sunset.com", status: { key: "offboarded", label: "Off-boarded", reason: "Offboarded", reportable: false, inScope: false } },
  { id: OFF2, name: "NVS Customs", domain: "nvscustoms.com", status: { key: "offboarded", label: "Off-boarded", reason: "Offboarded", reportable: false, inScope: false } },
  { id: "p-web", name: "Web Only Shop", domain: "webonly.com", status: { key: "website-only", label: "Website only", reason: "Website only", reportable: false, inScope: false } },
];
const mk = (status, builtAt, approvedAt) => ({ status, builtAt, approvedAt, headline: ["x"], share: null, report: { client: { name: "x" } } });
const stored = {
  "p-a:2026-10": mk("approved", NOW - 5000, NOW - 4000),
  "p-b:2026-10": mk("approved", NOW - 9000, NOW - 8000),
  "p-c:2026-10": mk("approved", NOW - 7000, NOW - 6000),
  "p-d:2026-10": mk("draft", NOW - 3000),
  "p-e:2026-10": mk("draft", NOW - 2000),
  // p-f: not built
  [`${OFF1}:2026-10`]: mk("approved", 1, 2),
};
const readReport = async (c, m) => stored[`${c}:${m}`] ?? null;
const listReports = async (month) =>
  clients.map((c) => {
    const r = stored[`${c.id}:${month}`];
    return { client: c.id, name: c.name, month, status: r?.status ?? "none", builtAt: r?.builtAt, approvedAt: r?.approvedAt, eligibility: { included: !c.status || c.status.reportable } };
  });
const pdfCalls = [];
const reportPdf = async (c, m) => {
  pdfCalls.push(c);
  const s = stored[`${c}:${m}`];
  if (!s) throw Object.assign(new Error("none"), { status: 404 });
  return { bytes: Buffer.from(`%PDF ${c}`), stored: { ...s, report: { client: { name: clients.find((x) => x.id === c).name } } } };
};
const { store } = await openSlackStore(":memory:");
let uploads = [];
let nTs = 0;
const ctxFor = ({ owner = false, dm = false, thread } = {}) => ({
  fromName: owner ? "Kalraj Virk" : "Ali Asghar",
  fromSlackId: owner ? "UKALRAJ01" : "UALI00001",
  channel: dm ? "D1" : "C1",
  threadTs: thread ?? `1700000${++nTs}.000100`,
  messageTs: `1700000${nTs}.000200`,
  text: "x",
  isOwner: owner,
  isDm: dm,
  uploadFile: async (f) => uploads.push(f),
  noteError() {},
});
let work = [];
const handlers = new Map([["list_work_items", async ({ project }) => ({ content: [{ text: JSON.stringify({ rows: work.filter((w) => w.projectId === project).map(({ projectId, ...w }) => w) }) }] })]]);
const tools = createSlackTools({ handlers, store, baseUrl: "https://ranklens.test", listClients: async () => clients, listReports, readReport, reportPdf, pdfRetry: { waitMs: 1 }, now: () => NOW });
const settle = () => tools.jobs().idle(); // jobs v1: report_pdf answers at once; the job runner makes the PDF and uploads it
const parse = (r) => JSON.parse(r.text);
const requests = () => store.listRequests({ limit: 500 }).total;
const reset = () => ((uploads = []), (pdfCalls.length = 0));

// ---- A: owners and drafts -----------------------------------------------------------------------------------------------------------
{
  reset();
  const before = requests();
  for (const dm of [false, true]) {
    const r = await tools.run("report_pdf", { project: "delta" }, ctxFor({ owner: true, dm }));
    assert.equal(parse(r).queued, true, `owner, ${dm ? "DM" : "channel"}: the draft is queued as a job`);
    await settle();
  }
  assert.equal(uploads.length, 2);
  for (const u of uploads) {
    assert.match(u.filename, /^DRAFT-Delta-Wraps-October-2026/);
    assert.equal(u.comment, "DRAFT, not approved yet. Do not send to the client.");
  }
  assert.equal(requests(), before, "no request is logged when an owner asks");
  // an owner asking for a month with no report: said plainly, not logged either
  const none = await tools.run("report_pdf", { project: "foxtrot" }, ctxFor({ owner: true }));
  assert.match(parse(none).exactReply, /no October 2026 report for Foxtrot Auto yet/);
  assert.doesNotMatch(parse(none).exactReply, /logged a request|asked Kalraj/);
  assert.equal(requests(), before);
  // an owner telling the bot to approve gets the pointer, and no request to himself
  const ap = await tools.run("log_request", { summary: "Approve the October report for Delta Wraps", client: "delta" }, ctxFor({ owner: true }));
  assert.match(parse(ap).exactReply, /You're the one who approves reports, so I haven't logged a request/);
  assert.equal(requests(), before, "approve… from the owner for the owner is not a request");
  ok("A: owners get the DRAFT-named PDF with the exact comment in a channel and a DM; nothing is logged when an owner asks");
}
{
  reset();
  const before = requests();
  const ctx1 = ctxFor({ owner: false });
  const r1 = parse(await tools.run("report_pdf", { project: "delta" }, ctx1));
  assert.equal(uploads.length, 0, "the team gets no draft PDF");
  assert.match(r1.exactReply, /isn't approved yet.*I've asked Kalraj to approve it \(#\d+\)/);
  assert.equal(r1.exactReply.split("\n").length, 1, "one short line");
  assert.equal(requests(), before + 1, "one request");
  const r2 = parse(await tools.run("report_pdf", { project: "delta" }, ctxFor({ owner: false })));
  assert.equal(requests(), before + 1, "asking again from another thread does not add a duplicate");
  assert.match(r2.exactReply, new RegExp(`#${r1.requestId}\\b`));
  ok("A: the team's draft is held back with one short line and one request, never a duplicate");
}

// ---- C: named excluded clients, list_clients, reports_status, work_items --------------------------------------------------------------
{
  reset();
  const before = requests();
  const ctx = ctxFor({ owner: false });
  const r = await tools.run("report_pdf", { project: "407 sunset" }, ctx);
  assert.equal(parse(r).exactReply, "407 Sunset Customs is off-boarded, so it has no monthly report.");
  assert.equal(r.wrote, false);
  assert.equal(requests(), before, "no request for an excluded client");
  assert.equal(pdfCalls.length, 0, "nothing printed");
  const rf = await tools.run("refresh_report", { project: "nvs" }, ctxFor({ owner: true }));
  assert.equal(parse(rf).exactReply, "NVS Customs is off-boarded, so it has no monthly report.");
  const rw = await tools.run("report_pdf", { project: "web only" }, ctxFor({ owner: false }));
  assert.equal(parse(rw).exactReply, "Web Only Shop is website only, so it has no monthly report.");
  assert.equal(requests(), before);
  assert.equal(leftOutLine({ id: "x", name: "Sam Shop", status: { key: "sample", reportable: false } }), "Sam Shop is a sample client, so it has no monthly report.");
  assert.equal(leftOutLine({ id: "x", name: "Pat Shop", status: { key: "paused", reportable: false } }), "Pat Shop is paused, so it has no monthly report.");
  assert.equal(leftOutLine(clients[0]), null);
  ok("C: a named off-boarded / website-only / paused / sample client gets one line, no request, no PDF (report_pdf and refresh_report)");
}
{
  const list = parse(await tools.run("list_clients", {}, ctxFor()));
  assert.equal(list.clients.length, clients.length, "list_clients keeps every client");
  assert.equal(list.clients.find((c) => c.name === "407 Sunset Customs").status, "Off-boarded");
  assert.equal(list.clients.find((c) => c.name === "Alpha Tint").status, "Active SEO");
  const st = parse(await tools.run("reports_status", {}, ctxFor()));
  assert.equal(st.counts.approved, 3);
  assert.equal(st.counts.draft, 2);
  assert.equal(st.counts.notBuilt, 1);
  assert.equal(st.counts.leftOut, 3, "the three left-out clients are counted, not listed as approved");
  assert.ok(!st.approved.some((x) => x.client === "407 Sunset Customs"), "an off-boarded client with an old approved report is not in the approved list");
  assert.match(st.howToAnswer, /how many clients were left out/);
  work = [{ id: "w1", projectId: "p-a", title: "Fix title", kind: "title-meta", status: "planned", priority: "medium", dueOn: "2026-11-01", plannedFor: "2026-11" }, { id: "w2", projectId: OFF1, title: "Old task", kind: "citation", status: "planned", priority: "medium", dueOn: "2026-10-01", plannedFor: "2026-10" }, { id: "w3", projectId: "p-web", title: "Web task", kind: "title-meta", status: "planned", priority: "medium", dueOn: "2026-10-02", plannedFor: "2026-10" }];
  const wi = parse(await tools.run("work_items", {}, ctxFor()));
  assert.deepEqual(wi.items.map((i) => i.client), ["Alpha Tint"], "an all-client read skips off-boarded and website-only clients");
  assert.equal(wi.leftOut, 3);
  assert.match(wi.leftOutNote, /3 clients are left out/);
  assert.equal(wi.read, "all 6 active clients");
  const named = parse(await tools.run("work_items", { project: "407 sunset" }, ctxFor()));
  assert.deepEqual(named.items.map((i) => i.title), ["Old task"], "a client named on purpose is still read");
  ok("C: list_clients keeps every client with its status; reports_status and all-client work_items skip the left-out ones and say how many");
}
{
  // watch alerts and digests read only the clients the status keeps in
  const { store: s2 } = await openSlackStore(":memory:");
  s2.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj", role: "owner" });
  const read = [];
  const sched = createSlackScheduler({
    store: s2,
    listClients: async () => clients.concat([{ id: "p-new", name: "New Shop", status: { key: "undecided", reportable: false, inScope: true } }]),
    workflow: { snapshot: async (c) => (read.push(c.id), { tasks: [], unavailable: [] }) },
    spend: { status: async () => ({ limits: [] }) },
    now: () => Date.parse("2026-11-16T17:00:00Z"), // Monday 9 AM Pacific: the watch and the owner's digest are due
  });
  await sched.tick({ post: async () => {}, dm: async () => {} });
  assert.ok(read.length >= 7, `read ${read.join()}`);
  for (const gone of [OFF1, OFF2, "p-web"]) assert.ok(!read.includes(gone), `${gone} is not read for alerts or digests`);
  assert.ok(read.includes("p-a") && read.includes("p-new"), "active clients and a new undecided one are read");
  ok("C: watch alerts and digests never read an off-boarded, website-only, paused or sample client (a new undecided one is still watched)");
}

// ---- D: any N reports ----------------------------------------------------------------------------------------------------------------
{
  reset();
  const before = requests();
  const r = parse(await tools.run("report_pdf", { count: 5 }, ctxFor({ owner: true })));
  assert.equal(r.sent, true);
  await settle();
  assert.equal(uploads.length, 5);
  assert.deepEqual(uploads.map((u) => u.filename.startsWith("DRAFT-")), [false, false, false, true, true], "approved first, then drafts");
  assert.deepEqual(pdfCalls.slice(0, 3).sort(), ["p-a", "p-b", "p-c"], "the three approved reports");
  assert.ok(!pdfCalls.includes(OFF1) && !pdfCalls.includes(OFF2) && !pdfCalls.includes("p-web"), "left-out clients are never picked");
  assert.match(r.exactReply, /^📄 Pulling the report… 5 reports, one at a time, each into this thread\./, "the hold line, at once");
  assert.match(r.exactReply, /3 approved October 2026 reports: Alpha Tint, Charlie PPF, Bravo Detail\./, "newest approval first");
  assert.match(r.exactReply, /Also 2 DRAFTS \(not approved yet, do not send to a client\): Echo Coatings, Delta Wraps\./);
  assert.match(r.exactReply, /1 has no October 2026 report built yet\./);
  assert.match(r.exactReply, /3 clients were left out \(off-boarded, website only, paused or a sample\)\./);
  assert.doesNotMatch(r.exactReply, /off-boarded, so it has no|can't send|isn't approved/, "no list of refusals");
  assert.equal(requests(), before, "no request for an owner's ask");
  ok("D: owner, any 5: 3 approved first, then 2 DRAFT-named drafts; left-out clients never picked; the count left out is said once");
}
{
  reset();
  const before = requests();
  const r = parse(await tools.run("report_pdf", { count: 5 }, ctxFor({ owner: false })));
  await settle();
  assert.equal(uploads.length, 3, "the team gets only the approved ones");
  assert.ok(uploads.every((u) => !u.filename.startsWith("DRAFT-")));
  assert.match(r.exactReply, /3 approved October 2026 reports/);
  assert.match(r.exactReply, /2 are still drafts waiting for Kalraj's approval\./);
  assert.match(r.exactReply, /3 clients were left out/);
  assert.equal(requests(), before, "no requests, no refusals");
  const two = parse(await tools.run("report_pdf", { count: 2 }, ctxFor({ owner: false })));
  await settle();
  assert.equal(uploads.length, 5);
  assert.match(two.exactReply, /2 approved October 2026 reports/);
  const lots = parse(await tools.run("report_pdf", { count: 50 }, ctxFor({ owner: true })));
  assert.match(lots.exactReply, /I send at most 8 at a time/);
  const noName = parse(await tools.run("report_pdf", {}, ctxFor({ owner: false })));
  assert.match(noName.exactReply, /Which client\?/);
  const t = BOT_TOOLS.find((x) => x.name === "report_pdf");
  assert.ok(!t.parameters.required, "a client is no longer required: 'any N' has none");
  assert.equal(wantsReportPdf("@RankLens pull any 5 clients' reports"), true, "'pull any 5 clients' reports' forces report_pdf");
  assert.equal(wantsReportPdf("No, I need PDF report"), true);
  ok("D: team, any 5: only the 3 approved are sent and 'N are still drafts' is said; no request, no refusals; capped at 8; no client and no count asks which");
}

// ---- E: never the same reply twice in a thread ---------------------------------------------------------------------------------------------
{
  const thread = "1799999999.000100";
  const a = parse(await tools.run("report_pdf", { project: "407 sunset" }, ctxFor({ owner: false, thread })));
  const b = parse(await tools.run("report_pdf", { project: "nvs" }, ctxFor({ owner: false, thread })));
  assert.equal(a.exactReply, "407 Sunset Customs is off-boarded, so it has no monthly report.");
  assert.equal(b.exactReply, "NVS Customs is off-boarded, so it has no monthly report.", "a different client is a different line");
  const c = parse(await tools.run("report_pdf", { project: "407 sunset" }, ctxFor({ owner: false, thread })));
  assert.notEqual(c.exactReply, a.exactReply, "the same refusal is not sent twice in one thread");
  assert.match(c.exactReply, /Still the same.*Client status.*any 5 reports/s, "it says what to do next");
  const d1 = parse(await tools.run("report_pdf", { project: "delta" }, ctxFor({ owner: false, thread })));
  const d2 = parse(await tools.run("report_pdf", { project: "delta" }, ctxFor({ owner: false, thread })));
  assert.notEqual(d1.exactReply, d2.exactReply);
  assert.match(d2.exactReply, /Still a draft \(I just looked: built /);
  assert.equal(requests() > 0, true);
  const other = parse(await tools.run("report_pdf", { project: "407 sunset" }, ctxFor({ owner: false })));
  assert.equal(other.exactReply, a.exactReply, "another thread gets the plain line again");
  const b1 = parse(await tools.run("report_pdf", { count: 5 }, ctxFor({ owner: false, thread: "1788888888.000100" })));
  const b2 = parse(await tools.run("report_pdf", { count: 5 }, ctxFor({ owner: false, thread: "1788888888.000100" })));
  // Queued jobs are a fact (their ids are in the proof), not "same as above": the second ask says what is queued NOW. A nothing-queued reply is still not repeated.
  assert.equal(b1.proof.happened, true);
  assert.equal(b2.proof.happened, true);
  assert.equal(b2.proof.jobIds.length, b2.proof.sentCount, "every queued report has its job id in the proof");
  ok("E: a refusal is never sent twice in one thread (the second says what to do next); a queued batch is stated from its jobs, never as 'same as above'");
}

console.log("slack_report_asks_check: all passed (owner drafts anywhere, client status, status obeyed, any N reports, no repeats)");
