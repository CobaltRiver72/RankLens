// Reports R3: stored drafts, the monthly build (on or after the 4th), edit the headline, Approve locks, a private share link. Nothing is ever sent.
// Run: node test/reports_check.mjs
import assert from "node:assert/strict";
import { openReportStore, Locked } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { reportFileName, withHtmlTitle } from "../src/lib/reports/fileName.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const rejects = async (fn, status, re) => assert.rejects(Promise.resolve().then(fn), (e) => e.status === status && (!re || re.test(e.message)), `expected ${status} ${re ?? ""}`);

// --- the store ----------------------------------------------------------------------------------------------------------
{
  const { store } = await openReportStore(":memory:");
  const rep = (h) => ({ client: { id: "c1", name: "Shop" }, month: "2026-09", monthLabel: "September 2026", headline: h, notes: [] });
  const d1 = store.saveDraft({ client: "c1", month: "2026-09", report: rep(["a"]), html: "<p>1</p>", now: 100 });
  assert.deepEqual([d1.status, d1.builds, d1.hasShare], ["draft", 1, false]);
  const d2 = store.saveDraft({ client: "c1", month: "2026-09", report: rep(["b"]), html: "<p>2</p>", preparedBy: "Acme", headlineEdit: ["mine"], now: 200 });
  assert.deepEqual([d2.builds, d2.builtAt, d2.preparedBy, d2.headlineEdited], [2, 200, "Acme", true], "a draft is rebuilt in place");
  assert.equal(store.get("c1", "2026-09", { body: true }).html, "<p>2</p>");
  assert.equal(store.setShare({ client: "c1", month: "2026-09", on: true }), null, "a draft has no private link");
  assert.equal(store.approve({ client: "nope", month: "2026-09" }), null);
  const ap = store.approve({ client: "c1", month: "2026-09", by: "owner", now: 300 });
  assert.equal(ap.status, "approved");
  assert.equal(ap.approvedAt, 300);
  assert.match(ap.shareToken, /^[A-Za-z0-9_-]{32}$/, "192 bits, URL-safe");
  assert.throws(() => store.saveDraft({ client: "c1", month: "2026-09", report: rep(["c"]), html: "x" }), Locked, "an approved report is never rebuilt");
  assert.throws(() => store.editHeadline({ client: "c1", month: "2026-09", headlineEdit: ["x"], report: rep(["x"]), html: "x" }), Locked);
  assert.equal(store.get("c1", "2026-09", { body: true }).html, "<p>2</p>", "…and stays exactly as it was");
  assert.equal(store.approve({ client: "c1", month: "2026-09", by: "someone else", now: 999 }).approvedAt, 300, "approving twice changes nothing");
  assert.deepEqual(store.byToken(ap.shareToken), { client: "c1", month: "2026-09", html: "<p>2</p>", kind: "monthly", report: rep(["b"]), preparedBy: "Acme" });
  assert.equal(store.byToken("x".repeat(32)), null);
  assert.equal(store.byToken("short"), null);
  const re = store.setShare({ client: "c1", month: "2026-09", on: true });
  assert.notEqual(re.shareToken, ap.shareToken);
  assert.equal(store.byToken(ap.shareToken), null, "a new link ends the old one");
  assert.equal(store.setShare({ client: "c1", month: "2026-09", on: false }).hasShare, false);
  assert.equal(store.byToken(re.shareToken), null, "a revoked link serves nothing");
  store.saveDraft({ client: "c2", month: "2026-09", report: rep(["z"]), html: "d" });
  assert.deepEqual(store.list("2026-09").map((r) => [r.client, r.status]), [["c1", "approved"], ["c2", "draft"]]);
  assert.equal(store.byToken(store.get("c2", "2026-09", { body: true }).shareToken ?? "none".repeat(8)), null, "a draft is never served by a link");
  ok("store: a draft is rebuilt in place; approve locks it for good (rebuild and edit refused, the page unchanged); a 192-bit private link that can be replaced or revoked; a draft is never served");
}

// --- the service: builds, edits, the monthly job; no network at all ------------------------------------------------------
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("the report service must not touch the network");
  };
  try {
    const { store } = await openReportStore(":memory:");
    let clock = Date.UTC(2026, 9, 2, 12); // Oct 2: before the 4th
    const projects = [{ id: "c1", name: "Alpha", createdAt: 1, reportingClassification: {status:"seo"} }, { id: "c2", name: "Beta", createdAt: 1, reportingClassification: {status:"seo"} }, { id: "c3", name: "Gone", trashedAt: 1 }];
    const calls = [];
    const evidenceCalls = [];
    const svc = createReportService({ liveTtlMs: 0,
      store,
      vault: { read: async () => ({ tables: { project: projects } }) },
      buildFor: async (p, month, o) => {
        calls.push([p.id, month, o.preparedBy]);
        if (p.id === "c2" && calls.filter((c) => c[0] === "c2").length === 1) throw new Error("search console is down");
        return { client: { id: p.id, name: p.name }, month, monthLabel: month, sourcePeriod:month<new Date(clock).toISOString().slice(0,7)?"whole month":"so far", headline: [`${p.name} headline`], search: null, work: { total: 0, byArea: [] }, links: null, pr: null, issues: { open: 0, openHighOrCritical: 0 }, ai: null, rankings: null, workGroups: [], didItWork: [], market: [], next: { month: "x", monthLabel: "x", items: [], more: 0 }, notes: [] };
      },
      evidence: { run: async (o) => void evidenceCalls.push(o.clientId) },
      sendJson: () => {},
      now: () => clock,
      log: { warn() {} },
    });
    await rejects(() => svc.build({ clientId: "c1", month: "2026-9" }), 400);
    await rejects(() => svc.build({ clientId: "c1", month: "2026-11" }), 400, /hasn't started/);
    await rejects(() => svc.build({ clientId: "nope", month: "2026-09" }), 404);
    await rejects(() => svc.build({ clientId: "c3", month: "2026-09" }), 404, undefined);
    // before the 4th: nothing is built by itself
    const early = await svc.autoBuild();
    assert.equal(early.built, 0);
    assert.match(early.note, /before the 4th/);
    assert.deepEqual(calls, []);
    // the 4th: every active client gets a draft for the month before; one failing doesn't stop the rest
    clock = Date.UTC(2026, 9, 4, 12);
    const run1 = await svc.autoBuild();
    assert.deepEqual([run1.month, run1.built, run1.failed], ["2026-09", 1, 1], "Alpha built, Beta failed, the trashed client never tried");
    assert.deepEqual(calls.map((c) => c[0]), ["c1", "c2"]);
    assert.deepEqual(evidenceCalls, ["c1", "c2"], "the Work Log is brought up to date before each report is read");
    assert.equal(store.get("c1", "2026-09").status, "draft");
    assert.equal(store.get("c2", "2026-09"), null);
    const run2 = await svc.autoBuild();
    assert.deepEqual([run2.built, run2.skipped], [1, 1], "the failed one is retried; the unchanged existing draft is reconciled without another version");
    assert.equal(calls.filter((c) => c[0] === "c1").length, 2,"existing drafts are re-read for late data");
    // an approved report is never touched by the monthly job or a rebuild
    store.approve({ client: "c1", month: "2026-09" });
    const run3 = await svc.autoBuild();
    assert.equal(run3.built, 0);
    await rejects(() => svc.build({ clientId: "c1", month: "2026-09" }), 409, /approved and locked/);
    // A "so far" preview built while October is running is rebuilt with the whole month on Nov 4; once rebuilt after the month ended it is kept.
    clock = Date.UTC(2026, 9, 22, 12);
    await svc.build({ clientId: "c1", month: "2026-10" });
    const previewAt = store.get("c1", "2026-10").builtAt;
    clock = Date.UTC(2026, 10, 4, 12);
    const octCalls = () => calls.filter((c) => c[0] === "c1" && c[1] === "2026-10").length;
    const beforeAuto = octCalls();
    const run4 = await svc.autoBuild();
    assert.equal(run4.month, "2026-10");
    assert.equal(octCalls(), beforeAuto + 1, "the October preview is rebuilt with the whole month");
    assert.ok(store.get("c1", "2026-10").builtAt > previewAt);
    await svc.autoBuild();
    assert.equal(octCalls(), beforeAuto + 2, "settled drafts are re-read so late source data can refresh them");
    clock = Date.UTC(2026, 9, 4, 12);
    // headline edits: hard rules, length, reset
    await svc.build({ clientId: "c2", month: "2026-09", preparedBy: "  Acme Agency  " });
    assert.equal(store.get("c2", "2026-09").preparedBy, "Acme Agency");
    await rejects(() => svc.editHeadline({ clientId: "c2", month: "2026-09", lines: ["Shop<b></b>Positioner got you 5 calls"] }), 400, /breaks a RankLens rule/);
    await rejects(() => svc.editHeadline({ clientId: "c2", month: "2026-09", lines: ["a", "b", "c", "d", "e", "f"] }), 400, /at most 5/);
    await rejects(() => svc.editHeadline({ clientId: "c2", month: "2026-09", lines: ["  "] }), 400);
    const edited = await svc.editHeadline({ clientId: "c2", month: "2026-09", lines: ["Calls are up this month.", "Two new pages went live."] });
    assert.equal(edited.headlineEdited, true);
    assert.deepEqual(store.get("c2", "2026-09", { body: true }).report.headline, ["Calls are up this month.", "Two new pages went live."]);
    assert.match(store.get("c2", "2026-09", { body: true }).html, /Calls are up this month\./);
    await svc.build({ clientId: "c2", month: "2026-09" });
    assert.deepEqual(store.get("c2", "2026-09", { body: true }).report.headline, ["Calls are up this month.", "Two new pages went live."], "a rebuild keeps the owner's headline");
    assert.equal(store.get("c2", "2026-09").preparedBy, "Acme Agency", "and who it is prepared by");
    const reset = await svc.editHeadline({ clientId: "c2", month: "2026-09", lines: [] });
    assert.equal(reset.headlineEdited, false);
    assert.deepEqual(store.get("c2", "2026-09", { body: true }).report.headline, ["Beta headline"], "empty goes back to the built headline");
    store.approve({ client: "c2", month: "2026-09" });
    await rejects(() => svc.editHeadline({ clientId: "c2", month: "2026-09", lines: ["late edit"] }), 409);
    const l = await svc.list("2026-09");
    assert.deepEqual(l.map((r) => [r.name, r.status]), [["Alpha", "approved"], ["Beta", "approved"]], "the trashed client isn't listed");
    ok("service: no draft before the 4th, then one per active client (a failure doesn't stop the rest, the next pass retries it, unchanged drafts keep their version after a late-data re-read); evidence runs first; headline edits pass the hard rules and survive a rebuild; an approved report refuses everything; no network was touched");
  } finally {
    globalThis.fetch = realFetch;
  }
}

// --- on a real server with the real builder ------------------------------------------------------------------------------
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const now = new Date();
  const lm = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const day = `${lm}-10`;
  const P = { reportingClassification: {status:"seo"}, id: "p-r3", name: "Report Test Shop", client: "https://rep-shop.invalid/", createdAt: 1, updatedAt: 1 };
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [], workItem: [{ id: "w1", projectId: P.id, area: "onpage", kind: "copy", title: "Internal title one", subjectKind: "page", subjectValue: "https://rep-shop.invalid/ceramic-coating/", status: "done", priority: "medium", plannedFor: lm, doneOn: day, doneBy: "owner", clientLine: "Rewrote the introduction on your ceramic coating page.", createdAt: 1, updatedAt: 1 }], linkPlanItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  // not signed in: nothing
  const anon = await fetch(`${srv.base}/api/reports?month=${lm}`, { redirect: "manual" });
  assert.notEqual(anon.status, 200, "the reports API needs a session");
  let list = (await srv.app("GET", `/api/reports?month=${lm}`)).body;
  assert.deepEqual(list.reports.map((r) => [r.name, r.status]), [["Report Test Shop", "none"]]);
  const built = (await srv.app("POST", `/api/reports/build?client=${P.id}&month=${lm}`, {})).body;
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.report.status, "draft");
  assert.match(built.report.html, /Report Test Shop/);
  assert.match(built.report.html, /Rewrote the introduction on your ceramic coating page\./);
  assert.doesNotMatch(built.report.html, /Internal title one/, "the internal title never reaches the client");
  assert.equal(built.report.share, null, "a draft has no link");
  assert.equal((await srv.app("GET", `/api/reports?month=${lm}`)).body.reports[0].status, "draft");
  const ed = (await srv.app("POST", `/api/reports/headline?client=${P.id}&month=${lm}`, { lines: ["A good month for the shop."] })).body;
  assert.equal(ed.report.headlineEdited, true);
  assert.equal((await srv.app("POST", `/api/reports/headline?client=${P.id}&month=${lm}`, { lines: ["Shop Positioner did it"] })).status, 400);
  // approve: an explicit confirm, then locked
  assert.equal((await srv.app("POST", `/api/reports/approve?client=${P.id}&month=${lm}`, {})).status, 409, "approving needs the confirm");
  const approved = (await srv.app("POST", `/api/reports/approve?client=${P.id}&month=${lm}`, { confirm: true })).body.report;
  assert.equal(approved.status, "approved");
  assert.match(approved.share.path, /^\/r\/[A-Za-z0-9_-]{32}$/);
  assert.equal((await srv.app("POST", `/api/reports/build?client=${P.id}&month=${lm}`, {})).status, 409, "locked: no rebuild");
  assert.equal((await srv.app("POST", `/api/reports/headline?client=${P.id}&month=${lm}`, { lines: ["x"] })).status, 409, "locked: no edit");
  const before = (await srv.app("GET", `/api/reports/one?client=${P.id}&month=${lm}`)).body.report.html;
  // the private link: no sign-in, the stored page, never indexed or cached
  const pub = await fetch(`${srv.base}${approved.share.path}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(pub.headers.get("cache-control"), "no-store");
  // The same page, its <title> the PDF's file name (the print dialog proposes it): "Report-Test-Shop-<Month>-<Year>-SEO-Report".
  const fileName = reportFileName({ kind: "monthly", client: "Report Test Shop", month: lm });
  assert.equal(await pub.text(), withHtmlTitle(before, fileName), "the page is the stored, approved one, titled with its file name");
  assert.match(fileName, /^Report-Test-Shop-[A-Z][a-z]+-\d{4}-SEO-Report$/);
  const nope = await fetch(`${srv.base}/r/${"A".repeat(32)}`);
  assert.equal(nope.status, 404);
  assert.equal(nope.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal((await fetch(`${srv.base}/r/%E0%A4%A`)).status, 404, "a malformed escape is a plain 404");
  // a new link ends the old; revoke ends it
  const fresh = (await srv.app("POST", `/api/reports/share?client=${P.id}&month=${lm}`, { action: "new" })).body.report.share.path;
  assert.notEqual(fresh, approved.share.path);
  assert.equal((await fetch(`${srv.base}${approved.share.path}`)).status, 404);
  assert.equal((await fetch(`${srv.base}${fresh}`)).status, 200);
  await srv.app("POST", `/api/reports/share?client=${P.id}&month=${lm}`, { action: "revoke" });
  assert.equal((await fetch(`${srv.base}${fresh}`)).status, 404);
  ok("on a real server: the draft is built from the vault (client lines, never the internal title), the headline edit is guarded, Approve needs a confirm and locks, the private link works without a sign-in (stored page, noindex, no-store), a new link ends the old one, revoke ends it, a bad token is a plain 404");
} finally {
  await srv.stop();
}
// --- #46: a headline saved while a rebuild runs is kept (the build re-reads it when it writes) ------------------------------
{
  const { store } = await openReportStore(":memory:");
  let gate = null;
  let started = null;
  const svc = createReportService({ liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables: { project: [{ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} }] } }) },
    buildFor: async (p, month) => {
      if (gate) {
        started();
        await gate;
      }
      return { client: { id: p.id, name: p.name }, month, monthLabel: month, headline: ["built"], search: null, work: { total: 0, byArea: [] }, links: null, pr: null, issues: { open: 0, openHighOrCritical: 0 }, ai: null, rankings: null, workGroups: [], didItWork: [], market: [], next: { month: "x", monthLabel: "x", items: [], more: 0 }, notes: [] };
    },
    sendJson: () => {},
    now: () => Date.UTC(2026, 9, 5),
    log: { warn() {} },
  });
  await svc.build({ clientId: "c1", month: "2026-09" });
  let open;
  gate = new Promise((r) => (open = r));
  const running = new Promise((r) => (started = r));
  const rebuild = svc.build({ clientId: "c1", month: "2026-09" });
  await running;
  await svc.editHeadline({ clientId: "c1", month: "2026-09", lines: ["the owner's line"] });
  open();
  const after = await rebuild;
  assert.deepEqual(after.report.headline, ["the owner's line"], "the edit saved during the rebuild is on the page");
  assert.deepEqual(after.headlineEdit, ["the owner's line"]);
  ok("#46: a headline saved while a rebuild runs isn't written over by the rebuild");
}

// --- #51: a private link works only while its client exists and isn't trashed ---------------------------------------------------
{
  const { store } = await openReportStore(":memory:");
  const projects = [{ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} }];
  const svc = createReportService({ liveTtlMs: 0, store, vault: { read: async () => ({ tables: { project: projects } }) }, buildFor: async () => ({}), sendJson: () => {}, log: { warn() {} } });
  store.saveDraft({ client: "c1", month: "2026-09", report: { headline: ["x"] }, html: "<p>ok</p>" });
  const token = store.approve({ client: "c1", month: "2026-09" }).shareToken;
  assert.equal((await svc.shared(token))?.html, "<p>ok</p>");
  projects[0] = { ...projects[0], trashedAt: 1 };
  assert.equal(await svc.shared(token), null, "a trashed client's link serves nothing");
  projects.length = 0;
  assert.equal(await svc.shared(token), null, "nor a deleted one's");
  projects.push({ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} });
  assert.equal((await svc.shared(token))?.html, "<p>ok</p>", "restored: the same link works again");
  assert.equal(await svc.shared("x".repeat(32)), null);
  ok("#51: a private link is served only while its client exists and isn't in the trash");
}

console.log("reports_check: all passed");
process.exit(0);
