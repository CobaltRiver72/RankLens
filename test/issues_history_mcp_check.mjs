// The issue history end to end (docs/ISSUES-HISTORY-PLAN.md): a REAL server on a throwaway state directory, a browser-style whole-vault save,
// the MCP's tools through a real client, and the monthly report. The server writes one event per change when a save lands, for the browser's
// save and for the MCP's patch alike; nothing real is read, nothing is spent.
// Run: node test/issues_history_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => `${n}`.padStart(2, "0");
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; // local, like the MCP's clock
const MONTH = TODAY.slice(0, 7);

const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-hist", name: "History Test Detailing", client: "https://hist.invalid/", createdAt: 1, updatedAt: 1 };
  const A = {
    id: "iss|p-hist|old-canonical",
    projectId: P.id,
    title: "Canonical missing on /ppf/ (LinkMap)",
    category: "technical",
    severity: "high",
    url: "https://hist.invalid/ppf/",
    sourceTool: "linkmap",
    status: "open",
    firstSeen: "2026-08-01",
    linkedWorkItemIds: [],
    createdBy: "claude",
    createdAt: 1,
    updatedAt: 1,
  };
  const tables = (issues) => ({ project: [P], trackedKeyword: [], workItem: [], annotation: [], issue: issues, "~tombstones": [] });
  assert.equal((await srv.putVault(tables([A]))).status, 200);

  // The history store is up; the one-time backfill writes a "created" event for the issue that was there before history began.
  let status;
  for (let i = 0; i < 100; i++) {
    status = (await srv.app("GET", "/api/history/status")).body;
    if (status?.ok) break;
    await sleep(100);
  }
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal((await srv.app("POST", "/api/history/backfill")).status, 400, "needs confirm");
  assert.equal((await srv.app("POST", "/api/history/backfill?confirm=run")).status, 202);
  for (let i = 0; i < 100; i++) {
    status = (await srv.app("GET", "/api/history/status")).body;
    if (status.backfill && !status.backfillRunning) break;
    await sleep(100);
  }
  assert.ok(status.backfill, "the backfill ran once");
  const eventsOf = async (q) => (await srv.app("GET", `/api/history/issue-events?client=${P.id}${q ?? ""}`)).body.events;
  const first = await eventsOf(`&issue=${encodeURIComponent(A.id)}`);
  assert.deepEqual(first.map((e) => [e.kind, e.day, e.source, e.who]), [["created", "2026-08-01", "backfill", "claude"]]);
  ok("the history store is up, and the backfill wrote a created event on the issue's first-seen day, marked as from the backfill");

  // The browser's save: one issue fixed, one new one, as the app writes them (updatedBy "operator", the day on the issue).
  const A2 = { ...A, status: "fixed", fixedOn: TODAY, statusChangedOn: TODAY, updatedBy: "operator", updatedAt: Date.now() };
  const B = { id: "iss|manual-1", projectId: P.id, title: "Hero image 4 MB", category: "speed", severity: "low", sourceTool: "manual", status: "open", firstSeen: TODAY, linkedWorkItemIds: [], createdAt: Date.now(), updatedAt: Date.now() };
  assert.equal((await srv.putVault(tables([A2, B]))).status, 200);
  const afterApp = await eventsOf();
  const appEvents = afterApp.filter((e) => e.source === "app");
  assert.deepEqual(
    appEvents.map((e) => [e.issueId, e.kind, e.who, e.before, e.after]),
    [
      [A.id, "status", "you", "open", "fixed"],
      [B.id, "created", "you", null, "open"],
    ],
    "one event per change, made by you, written by the server when the save landed",
  );
  // A second save that changes nothing records nothing.
  assert.equal((await srv.putVault(tables([A2, B]))).status, 200);
  assert.equal((await eventsOf()).length, afterApp.length, "a save that changed nothing writes nothing");
  ok("a whole-vault save from the browser: a status change and a new issue are recorded by the server, by 'you'; an unchanged save records nothing");

  // The MCP.
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "issues-history-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.ok(!res.isError, `${name}: ${text.slice(0, 600)}`);
    return JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["issue_history", "issues_month", "list_issues", "create_issue", "update_issue", "verify_issue"]) assert.ok(tools.includes(n), n);

  const created = await call("create_issue", {
    project: P.id,
    title: "Alt text missing on the gallery (Ahrefs flagged it)",
    category: "on-page",
    severity: "medium",
    url: "https://hist.invalid/gallery/",
    dedupeKey: "alt-gallery",
    clientLine: "The photos on the gallery page had no descriptions, so Google could not tell what they showed.",
  });
  const id = created.issue.id;
  assert.equal(created.issue.fixedOn, null);
  const upd = await call("update_issue", { id, status: "fixed" });
  assert.equal(upd.issue.fixedOn, TODAY, "fixing it dates it");
  assert.equal(upd.issue.statusChangedOn, TODAY);
  await call("verify_issue", { id, verifiedHow: "live curl 200", status: "fixed" });
  const reopened = await call("update_issue", { id, status: "open" });
  assert.equal(reopened.issue.fixedOn, TODAY, "reopened: the first fixed day stays");
  await call("update_issue", { id, status: "fixed" });
  const hist = await call("issue_history", { issueId: id });
  assert.deepEqual(hist.events.map((e) => e.kind).reverse(), ["created", "status", "verified", "status", "status"], "newest first, every change kept");
  assert.ok(hist.events.every((e) => e.who === "Claude" && e.source === "mcp"));
  assert.match(hist.events.at(-1).what, /Recorded as Open/);
  assert.equal(hist.events.filter((e) => e.kind === "status").length, 3);
  const all = await call("issue_history", { project: P.id });
  assert.ok(all.total >= 8, "the client's whole history: the backfilled and the app's events and Claude's five");
  const none = await call("issue_history", { project: P.id, since: "2099-01-01" });
  assert.equal(none.events.length, 0);
  ok("the MCP's writes are recorded as Claude's (created, fixed, checked, reopened, fixed again), fixing dates the issue, and the first fixed day stays through a reopening");

  const list = await call("list_issues", { project: P.id, status: "all" });
  const row = list.rows.find((r) => r.id === id);
  assert.equal(row.fixedOn, TODAY);
  assert.equal(row.after, null, "no Search Console here: no reading, and it says so");
  assert.match(list.afterNote, /isn't connected to Search Console/);
  assert.equal(list.rows.find((r) => r.id === A.id).fixedOn, TODAY, "the app's fix shows too");
  assert.equal(list.rows.find((r) => r.id === B.id).fixedOn, null);
  const slim = await call("list_issues", { project: P.id, status: "all", after: false });
  assert.equal(slim.afterNote, undefined);
  ok("list_issues carries fixedOn and the 'after' reading (or why there is none)");

  const month = await call("issues_month", { project: P.id, month: MONTH, after: false });
  assert.equal(month.found.length, 2, "found this month: the manual one and Claude's");
  assert.equal(month.fixed.length, 2, "fixed this month: the one fixed in the app and Claude's");
  assert.equal(month.forClient.fixed.total, 2);
  assert.equal(month.forClient.stillOpen.total, 1, "B is still open");
  const clientText = JSON.stringify(month.forClient);
  for (const bad of ["Alt text missing", "Canonical missing", "Ahrefs", "LinkMap", "live curl"]) assert.ok(!clientText.includes(bad), `the client's version does not show "${bad}"`);
  assert.ok(month.forClient.fixed.items.some((x) => /photos on the gallery page/.test(x.line)), "Claude's own client line is used");
  ok("issues_month: found, fixed and still open for the month; the client's version has plain lines only");

  const timeline = (await srv.app("GET", `/api/history/timeline?client=${P.id}`)).body.events;
  assert.ok(timeline.some((e) => e.kind === "issue-fixed" && e.ref.issueId === id));
  assert.ok(timeline.some((e) => e.kind === "issue-found" && e.ref.issueId === A.id));
  ok("the timeline route has found and fixed markers that open their issue");

  // The monthly report.
  await call("build_client_report", { project: P.id, month: MONTH });
  const rep = await call("client_report", { project: P.id, month: MONTH });
  assert.equal(rep.report.issuesMonth.fixed.total, 2);
  assert.equal(rep.report.issuesMonth.found.total, 2);
  assert.match(rep.html, /<h2>Site issues this month<\/h2>/);
  for (const bad of ["Alt text missing", "Canonical missing", "Hero image", "Ahrefs", "LinkMap", "live curl", "disavow"]) assert.ok(!rep.html.includes(bad), `the report page does not show "${bad}"`);
  assert.ok(rep.report.headline.some((h) => /2 site issues were fixed/.test(h)));
  ok("the monthly client report has the month's issues, with no title, tool or method in it");

  // Kept for good: the store is in the daily off-server set (its file exists on disk) and is not editable through the app's routes.
  const final = (await srv.app("GET", "/api/history/status")).body;
  assert.ok(final.bySource.app >= 2 && final.bySource.mcp >= 5 && final.bySource.backfill >= 1, JSON.stringify(final.bySource));
  ok("history status: events kept from the app, from Claude and from the backfill");
  console.log("issues history (server + MCP): all checks passed");
} finally {
  await srv.stop();
}
process.exit(0);
