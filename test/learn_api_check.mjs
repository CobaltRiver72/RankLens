// /api/learn (events, series) and the MCP client_timeline through a real server on throwaway state. Run: node test/learn_api_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD, env: { RANKLENS_PAGE_WATCH: "0" } });
try {
  const P = { id: "p-learn", name: "Learn Test Detailing", client: "learn-test.invalid", startedOn: "2026-09-01", createdAt: 1, updatedAt: 1 };
  const ann = { id: "a1", projectId: P.id, date: "2026-09-10", kind: "title", label: "Title changed on /x/: new", url: "https://learn-test.invalid/x/", keywords: ["x keyword"], note: "n", source: "log-a-change", createdAt: 1, updatedAt: 1 };
  // Two issues (ISSUES-HISTORY-PLAN §4), found and fixed outside the window checked below.
  const iss = (id, status, extra = {}) => ({ id, projectId: P.id, title: `Issue ${id}`, category: "on-page", severity: "high", url: "https://learn-test.invalid/a/", sourceTool: "manual", status, firstSeen: "2026-09-03", linkedWorkItemIds: [], createdAt: 1, updatedAt: 1, ...extra });
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [ann], issue: [iss("i1", "open"), iss("i2", "fixed", { fixedOn: "2026-09-20" })], googleUpdate: [], "~tombstones": [] })).status, 200);
  assert.equal((await fetch(`${srv.base}/api/learn/events?client=p-learn`)).status, 401, "signed out: 401");
  assert.equal((await srv.app("GET", "/api/learn/events")).status, 400);
  assert.equal((await srv.app("GET", "/api/learn/events?client=nope")).status, 404);
  const ev = await srv.app("GET", "/api/learn/events?client=p-learn");
  assert.equal(ev.status, 200);
  assert.equal(ev.body.startedOn, "2026-09-01");
  const mine = ev.body.events.find((e) => e.id === "an|a1");
  assert.equal(mine.source, "logged");
  assert.deepEqual(mine.keywords, ["x keyword"]);
  assert.ok(ev.body.events.every((e) => e.day >= "0000"), "the built-in Google updates ride along");
  const win = await srv.app("GET", "/api/learn/events?client=p-learn&from=2026-09-05&to=2026-09-15");
  assert.deepEqual(win.body.events.map((e) => e.id), ["an|a1"], "a window");
  assert.equal((await srv.app("GET", "/api/learn/series?client=p-learn&metric=bogus")).status, 400);
  assert.equal((await srv.app("GET", "/api/learn/series?client=p-learn&metric=rank&kind=page")).status, 400, "a page needs its address");
  const s = await srv.app("GET", "/api/learn/series?client=p-learn&metric=rank&kind=site&from=2026-09-01&to=2026-09-30");
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.points, []);
  assert.equal(s.body.better, "lower");
  const c = await srv.app("GET", "/api/learn/series?client=p-learn&metric=clicks");
  assert.match(c.body.note, /not connected/, "without Search Console it says so");
  console.log("  ✓ /api/learn/events and /series: signed in only, validated, a window, the client's start day, and honest when nothing is stored");

  // Issues on the timeline (ISSUES-HISTORY-PLAN §4): "found" on its first-seen day, "fixed" on its fixed day.
  const withIssues = ev.body.events;
  const found = withIssues.filter((e) => e.source === "issue" && e.kind === "issue-found").map((e) => e.ref.issueId).sort();
  assert.deepEqual(found, ["i1", "i2"], "both issues are marked where they were found");
  const fixed = withIssues.find((e) => e.kind === "issue-fixed");
  assert.equal(fixed?.day, "2026-09-20", "the fixed one is marked on its fixed day");
  console.log("  ✓ the timeline marks each issue where it was found and, once fixed, the day it was fixed");

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "learn-check", version: "1" });
  await client.connect(b);
  const call = async (args) => {
    const r = await client.callTool({ name: "client_timeline", arguments: args });
    assert.ok(!r.isError, r.content?.[0]?.text);
    return JSON.parse(r.content[0].text);
  };
  const t = await call({ project: "p-learn", since: "2026-09-05", until: "2026-09-15", metric: "rank" });
  assert.equal(t.startedOn, "2026-09-01");
  assert.equal(t.total, 1);
  assert.equal(t.events[0].title, "Title changed on /x/: new");
  assert.equal(t.series.betterIs, "lower");
  assert.equal((await call({ project: "p-learn", source: "page-watch" })).total, 0);
  const add = await client.callTool({ name: "add_annotation", arguments: { project: "p-learn", date: "2026-09-12", kind: "meta", label: "Meta rewritten", url: "https://learn-test.invalid/x/", keywords: ["x keyword", "y keyword"], note: "shorter", dryRun: true } });
  assert.ok(!add.isError, add.content?.[0]?.text);
  const bad = await client.callTool({ name: "add_annotation", arguments: { project: "p-learn", date: "2026-09-12", kind: "other", label: "Submitted a disavow file" } });
  assert.ok(bad.isError, "no disavow, anywhere");
  const oc = await client.callTool({ name: "change_outcome", arguments: { project: "p-learn", day: "2026-09-10", scope: "page", value: "https://learn-test.invalid/x/" } });
  assert.ok(!oc.isError, oc.content?.[0]?.text);
  const ocj = JSON.parse(oc.content[0].text);
  assert.deepEqual(ocj.results.map((r) => r.measure), ["rank", "coverage", "ai"]);
  assert.ok(ocj.results.every((r) => ["no-history", "too-soon", "too-little-data"].includes(r.verdict)), "nothing stored: no number is made up");
  const ww = await client.callTool({ name: "what_works", arguments: {} });
  assert.ok(!ww.isError, ww.content?.[0]?.text);
  const wwj = JSON.parse(ww.content[0].text);
  assert.ok(wwj.playbook.rows.every((r) => r.measured === 0 && r.tooFew && r.typical === null), "the logged title change is listed, but nothing is measurable so no size is claimed");
  assert.equal(wwj.playbook.rows[0].unreadable, 1);
  assert.equal(wwj.links.groups.length, 4);
  assert.match(wwj.playbook.note, /not proof/);
  assert.equal((await srv.app("GET", "/api/learn/playbook?client=all")).status, 200);
  console.log("  ✓ MCP change_outcome and what_works: with nothing stored they say so instead of making a number; the playbook and dose tables are empty and labelled");
  console.log("  ✓ MCP client_timeline reads events and the series; add_annotation takes the new kinds, keywords and note, and refuses disavow");

  // "What changed after": the route and the MCP's change_results, on a client with a tracked keyword and nothing stored.
  assert.equal((await srv.app("GET", "/api/learn/keyword-outcome")).status, 400);
  assert.equal((await srv.app("GET", "/api/learn/keyword-outcome?client=p-learn")).status, 400, "an id or a day is needed");
  assert.equal((await srv.app("GET", "/api/learn/keyword-outcome?client=p-learn&day=2026-09-10&kind=keywords")).status, 400, "keywords needs keywords");
  assert.equal((await srv.app("GET", "/api/learn/keyword-outcome?client=nope&event=an|a1")).status, 404);
  assert.equal((await srv.app("GET", "/api/learn/keyword-outcome?client=p-learn&event=an|nothing")).status, 404);
  const ko = await srv.app("GET", "/api/learn/keyword-outcome?client=p-learn&event=a1");
  assert.equal(ko.status, 200, JSON.stringify(ko.body));
  assert.equal(ko.body.event.id, "an|a1", "a bare note id finds its event");
  assert.deepEqual(ko.body.scope, { kind: "page", value: "https://learn-test.invalid/x/" });
  assert.deepEqual(ko.body.windows, [28, 56, 90]);
  assert.deepEqual(ko.body.rows.map((r) => r.keyword), ["x keyword"], "the keyword the note names is a row even though nothing is tracked");
  const kd = await srv.app("GET", "/api/learn/keyword-outcome?client=p-learn&day=2026-09-10&kind=keywords&keywords=a|b");
  assert.equal(kd.status, 200);
  assert.deepEqual(kd.body.rows.map((r) => r.keyword), ["a", "b"], "named keywords are rows even when nothing is stored for them");
  assert.ok(kd.body.rows.every((r) => r.google.length === 0 && r.maps === null && r.clicks === null), "nothing stored: no number is made up");
  const cr = await client.callTool({ name: "change_results", arguments: { project: "p-learn", id: "a1", windowDays: 28 } });
  assert.ok(!cr.isError, cr.content?.[0]?.text);
  const crj = JSON.parse(cr.content[0].text);
  assert.equal(crj.change.id, "an|a1");
  assert.match(crj.howToRead, /Correlation, not proof/);
  assert.deepEqual(Object.keys(crj.summary), ["28 days"]);
  const noId = await client.callTool({ name: "change_results", arguments: { project: "p-learn" } });
  assert.ok(noId.isError, "an id, or a day and a scope");
  console.log("  ✓ /api/learn/keyword-outcome and MCP change_results: validated, a note id or a day and scope, honest when nothing is stored");
} finally {
  await srv.stop();
}
console.log("learn_api_check: passed");
process.exit(0);
