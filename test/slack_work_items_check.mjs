// The Slack bot's real task list (server/slackTools.mjs work_items), who-does-what (slack_team.does) and the removed delete, against a FAKE Slack,
// a FAKE OpenAI and a fake list_work_items whose rows are built by the MCP's own showWork (so the field names are the real ones).
// Covers: work_items filters (one client by loose name, all clients, open, overdue, done this month, kind, assignee, search), sorting (most overdue
// first), the cap and "N more", a client that cannot be read, nothing writable; 'does' saved, kept on update, cleared, shown, old databases upgraded;
// DELETE /api/slack/team is gone (405); the bot is told each person's role and 'does', and a "@Naveed Ahmad" mention reaches it as a name.
// Run: node test/slack_work_items_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot, teamLines } = await import("../server/slackBot.mjs");
const { createSlackTools, BOT_TOOLS, ALLOWED_MCP_READS } = await import("../server/slackTools.mjs");
const { createSlackApi } = await import("../server/slackApi.mjs");
const { showWork } = await import("../mcp/tools/work.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const OPENAI = "sk-test-openai-key-abcdefghij";
const NOW = Date.parse("2026-11-12T18:00:00Z");
const TODAY = "2026-11-12";
const MONTH = "2026-11";

// ---- the data: three clients, work in every state ----------------------------------------------------------------------------------
const clients = [
  { id: "p-suds", name: "SoFlo Suds", domain: "soflosuds.com" },
  { id: "p-nvs", name: "NVS Customs", domain: "nvscustoms.com" },
  { id: "p-fick", name: "Fick's Auto Detailing", domain: "fickspro.com" },
];
let seq = 0;
const raw = (projectId, o) => ({ id: `wi${++seq}`, projectId, area: "offpage", priority: "medium", plannedFor: MONTH, createdAt: 1000 + seq, subjectKind: "domain", ...o });
const items = [
  // SoFlo Suds
  raw("p-suds", { title: "Citation: Yelp", kind: "citation", status: "planned", dueOn: "2026-11-03", subjectValue: "yelp.com" }), // 9 days late
  raw("p-suds", { title: "Guest post for the blog", kind: "guest-post", status: "doing", dueOn: "2026-11-20", owner: "Naveed Ahmad", subjectValue: "carblog.com" }),
  raw("p-suds", { title: "GBP post: winter special", kind: "gmb-post", area: "gmb", status: "planned", dueOn: "2026-11-12", subjectKind: "site" }), // due today
  raw("p-suds", { title: "Old citation: Bing", kind: "citation", status: "planned", plannedFor: "2026-09", dueOn: undefined, subjectValue: "bing.com" }), // planned for September: late by the month
  raw("p-suds", { title: "Finished citation: MapQuest", kind: "citation", status: "done", doneOn: "2026-11-05", subjectValue: "mapquest.com" }),
  raw("p-suds", { title: "Finished last month", kind: "citation", status: "done", doneOn: "2026-10-30", plannedFor: "2026-10", subjectValue: "yp.com" }),
  raw("p-suds", { title: "Dropped idea", kind: "outreach", status: "dropped", dueOn: "2026-11-01" }),
  // NVS Customs
  raw("p-nvs", { title: "Fix redirect /old", kind: "redirect", area: "technical", status: "planned", dueOn: "2026-11-09", subjectKind: "page", subjectValue: "https://nvscustoms.com/old", priority: "high" }), // 3 days late
  raw("p-nvs", { title: "Citation: Foursquare", kind: "citation", status: "planned", dueOn: "2026-11-25", owner: "Ali Asghar", subjectValue: "foursquare.com" }),
  raw("p-nvs", { title: "Month-only finish", kind: "citation", status: "done", doneOn: undefined, doneMonth: MONTH, subjectValue: "x.com" }),
  // Fick's: nothing open, one done long ago
  raw("p-fick", { title: "Old finish", kind: "citation", status: "done", doneOn: "2026-08-02", plannedFor: "2026-08" }),
];
// A busy client for the cap: 30 overdue citations, due Oct 1 .. Oct 30
const busy = { id: "p-busy", name: "Busy Bee Tint", domain: "busybee.com" };
const busyItems = Array.from({ length: 30 }, (_, i) => raw(busy.id, { title: `Citation ${i + 1}`, kind: "citation", status: "planned", plannedFor: "2026-10", dueOn: `2026-10-${String(i + 1).padStart(2, "0")}` }));

// The fake MCP reader: same answer shape as list_work_items (rows built by the real showWork), 20 rows a page so paging is exercised.
const readerCalls = [];
let brokenClient = null;
const listWorkItems = async (a) => {
  readerCalls.push(a);
  if (a.project === brokenClient) return { isError: true, content: [{ type: "text", text: "boom" }] };
  const all = [...items, ...busyItems].filter((w) => w.projectId === a.project && (!a.status || [a.status].flat().includes(w.status)));
  const rows = all.map((w) => showWork(w, MONTH, TODAY)).filter((r) => a.overdue === undefined || r.overdue === a.overdue);
  const offset = a.cursor ? Number(Buffer.from(a.cursor, "base64url").toString()) : 0;
  const page = rows.slice(offset, offset + 20);
  const next = offset + page.length;
  return { content: [{ type: "text", text: JSON.stringify({ total: rows.length, returned: page.length, nextCursor: next < rows.length ? Buffer.from(String(next)).toString("base64url") : null, rows: page }) }] };
};
const writeCalls = [];
const handlers = new Map([
  ["list_work_items", listWorkItems],
  ["update_work_item", async () => (writeCalls.push("update_work_item"), { content: [{ type: "text", text: "changed" }] })],
  ["complete_work_item", async () => (writeCalls.push("complete_work_item"), { content: [{ type: "text", text: "done" }] })],
]);

const { store } = await openSlackStore(":memory:");
const allClients = [...clients, busy];
const tools = createSlackTools({ handlers, store, baseUrl: "https://ranklens.test", listClients: async () => allClients, readReport: async () => null, now: () => NOW });
const ctx = { fromName: "Carlos Real", fromSlackId: "UCARLOS01", text: "t", messageTs: "1.1", channel: "C1", threadTs: "1.1" };
const run = async (args) => {
  readerCalls.length = 0;
  const out = await tools.run("work_items", args, ctx);
  assert.equal(out.isError, false, out.text);
  assert.equal(out.wrote, false, "reading tasks writes nothing");
  return JSON.parse(out.text);
};
const titles = (r) => r.items.map((i) => i.title);

// ---- work_items ----------------------------------------------------------------------------------------------------------------------
{
  const r = await run({ project: "suds" });
  assert.deepEqual(readerCalls.map((c) => c.project), ["p-suds"], "a loose name is one client: one read, with its exact id");
  assert.deepEqual(readerCalls[0].status, ["planned", "doing"], "open work only (dropped and done are never asked for)");
  assert.equal(r.read, "SoFlo Suds");
  assert.deepEqual(titles(r), ["Old citation: Bing", "Citation: Yelp", "GBP post: winter special", "Guest post for the blog"], "most overdue first, then soonest due");
  const yelp = r.items.find((i) => i.title === "Citation: Yelp");
  assert.deepEqual({ client: yelp.client, kind: yelp.kind, status: yelp.status, due: yelp.due, overdue: yelp.overdue, daysOverdue: yelp.daysOverdue, assignee: yelp.assignee, doneOn: yelp.doneOn }, { client: "SoFlo Suds", kind: "Citation / directory", status: "planned", due: "2026-11-03", overdue: true, daysOverdue: 9, assignee: null, doneOn: null });
  const bing = r.items[0];
  assert.equal(bing.overdue, true, "planned for an earlier month and no due day: overdue");
  assert.equal(yelp.about, "domain: yelp.com");
  assert.equal(r.items.find((i) => i.title.startsWith("GBP post")).about, null, "'site' alone says nothing: left out");
  assert.equal(r.items.find((i) => i.title === "GBP post: winter special").overdue, false, "due today is not overdue yet");
  const guest = r.items.find((i) => i.title.startsWith("Guest post"));
  assert.equal(guest.assignee, "Naveed Ahmad");
  assert.equal(guest.status, "in progress", "doing is said the way the app says it");
  assert.deepEqual(r.counts, { open: 4, overdue: 2, done: 0 });
  assert.equal(r.more, 0);
  assert.match(r.assignees, /1 of 4 items read have an assignee/);
  assert.equal(r.byClient, undefined, "one client: no per-client summary");
  ok("one client by a loose name: open work, most overdue first, with kind, due day, days overdue, assignee and 'in progress'");
}
{
  const r = await run({});
  assert.deepEqual(readerCalls.filter((c) => !c.cursor).map((c) => c.project).sort(), ["p-busy", "p-fick", "p-nvs", "p-suds"], "every client is read once (the busy one has a second page)");
  assert.equal(readerCalls.length, 5);
  assert.equal(r.read, "all 4 clients");
  assert.equal(r.total, 4 + 2 + 30, "open work of every client (no done, no dropped)");
  // The busiest first: Busy Bee's 30 are the oldest due days (Oct 1 ..), the cap is 25
  assert.equal(r.shown, 25);
  assert.equal(r.more, 36 - 25);
  assert.match(r.moreNote, /11 more are not shown/);
  assert.equal(r.items[0].title, "Old citation: Bing", "planned for September with no day: due the last day of September, the most overdue of all");
  assert.equal(r.items[0].daysOverdue, 43);
  assert.equal(r.items[1].title, "Citation 1");
  assert.equal(r.items[1].daysOverdue, 42, "Oct 1 to Nov 12");
  assert.ok(r.items.every((i) => i.overdue), "the 25 shown are all overdue: overdue first");
  assert.equal(r.byClient[0].client, "Busy Bee Tint");
  assert.deepEqual(r.byClient[0], { client: "Busy Bee Tint", open: 30, overdue: 30, done: 0 });
  assert.ok(JSON.stringify(r).length < 9000, `a capped answer stays small (${JSON.stringify(r).length} characters)`);
  ok("all clients: every client is read, most overdue first, capped at 25 with '11 more', and a per-client summary");
}
{
  const r = await run({ limit: 100 });
  assert.equal(r.shown, 36, "100 asked: 36 exist, all shown");
  assert.equal(r.more, 0);
  const r5 = await run({ limit: 5 });
  assert.equal(r5.shown, 5);
  assert.equal(r5.more, 31);
  const r0 = await run({ limit: 0 });
  assert.equal(r0.shown, 25, "a nonsense limit falls back to the default");
  const paged = await run({ project: "busy bee" });
  assert.equal(readerCalls.length, 2, "more than a page of one client is read page by page");
  assert.equal(paged.total, 30);
  ok("the limit is held between 1 and 40; a client with more than one page is read in full");
}
{
  const o = await run({ show: "overdue" });
  assert.equal(o.total, 30 + 3, "overdue everywhere: 30 busy + Yelp, Bing, the redirect");
  assert.equal(readerCalls.every((c) => c.overdue === true), true, "the reader is asked for overdue only");
  assert.ok(o.items.every((i) => i.overdue));
  const lone = await run({ show: "overdue", project: "nvs" });
  assert.deepEqual(titles(lone), ["Fix redirect /old"]);
  assert.equal(lone.items[0].daysOverdue, 3);
  ok("only overdue: the reader is asked for overdue work, and a client with one gets just that");
}
{
  const d = await run({ show: "done", finished_in: MONTH });
  assert.deepEqual(readerCalls[0].status, ["done"]);
  assert.deepEqual(titles(d).sort(), ["Finished citation: MapQuest", "Month-only finish"].sort(), "done in November: by day, or by the month when the day is unknown; October and August are out");
  assert.equal(d.items.find((i) => i.title === "Finished citation: MapQuest").doneOn, "2026-11-05");
  assert.equal(d.items.find((i) => i.title === "Month-only finish").doneOn, MONTH, "no exact day: the month is the done date");
  assert.deepEqual(d.counts, { open: 0, overdue: 0, done: 2 });
  assert.equal(d.finishedIn, "November 2026");
  assert.ok(d.items.every((i) => i.overdue === null && i.status === "done"));
  const all = await run({ show: "done" });
  assert.equal(all.total, 4, "done, any month: MapQuest, last month's, the month-only one, Fick's old one");
  assert.deepEqual(titles(all), ["Finished citation: MapQuest", "Month-only finish", "Finished last month", "Old finish"] && ["Finished citation: MapQuest", "Month-only finish", "Finished last month", "Old finish"], "newest finish first (2026-11-05, then the month 2026-11, then October, then August)");
  ok("done this month: by day, or by month when only the month is known; older finishes are left out");
}
{
  const k = await run({ kind: "citations" });
  assert.ok(k.items.every((i) => /Citation/.test(i.kind)), "the kind is matched loosely (plural, label or key)");
  assert.equal(k.total, 3 + 30, "Yelp, Bing, Foursquare and the 30 busy ones are open citations");
  const g = await run({ kind: "gbp post" });
  assert.deepEqual(titles(g), ["GBP post: winter special"]);
  const a = await run({ assignee: "@Naveed Ahmad" });
  assert.deepEqual(titles(a), ["Guest post for the blog"], "a Slack @mention name matches the assignee");
  const first = await run({ assignee: "naveed" });
  assert.deepEqual(titles(first), ["Guest post for the blog"], "a first name is enough, any case");
  const ali = await run({ assignee: "ali" });
  assert.deepEqual(titles(ali), ["Citation: Foursquare"]);
  const nobody = await run({ assignee: "carlos" });
  assert.equal(nobody.total, 0);
  assert.match(nobody.assignees, /2 of 36 items read have an assignee/, "the AI is told how few items have an assignee");
  const s = await run({ search: "redirect" });
  assert.deepEqual(titles(s), ["Fix redirect /old"]);
  const s2 = await run({ search: "NVS Customs" });
  assert.deepEqual(titles(s2).sort(), ["Citation: Foursquare", "Fix redirect /old"].sort(), "the client's name");
  const s3 = await run({ search: "nvscustoms.com/old" });
  assert.deepEqual(titles(s3), ["Fix redirect /old"], "the page it is about");
  ok("kind (loosely), assignee (@name, first name), search: each narrows; with no assignees the AI is told so");
}
{
  const bare = createSlackTools({ handlers: new Map([["list_work_items", async () => ({ content: [{ type: "text", text: JSON.stringify({ rows: [{ title: "t", kind: "citation", status: "planned", client: undefined }], nextCursor: null }) }] })]]), store, listClients: async () => clients, readReport: async () => null, now: () => NOW });
  const r = JSON.parse((await bare.run("work_items", { project: "suds" }, ctx)).text);
  assert.match(r.assignees, /None of these items has an assignee/);
  brokenClient = "p-nvs";
  const broke = await run({});
  assert.deepEqual(broke.couldNotRead, ["NVS Customs"], "a client that cannot be read is named, the rest still answer");
  assert.ok(!broke.items.some((i) => i.client === "NVS Customs"));
  brokenClient = null;
  const none = await tools.run("work_items", { project: "no such client" }, ctx);
  assert.equal(none.isError, true);
  assert.match(none.text, /No client matches/);
  const two = await tools.run("work_items", { project: "bee" }, ctx); // one client: fine
  assert.equal(two.isError, false);
  const many = await tools.run("work_items", { project: "customs tint" }, ctx);
  assert.equal(many.isError, true, "no client has both words");
  ok("no assignees anywhere is said plainly; an unreadable client is named; an unknown client lists the names");
}
{
  const t = BOT_TOOLS.find((x) => x.name === "work_items");
  assert.ok(t && t.mcp === null && t.mcpReads?.join() === "list_work_items");
  assert.ok(ALLOWED_MCP_READS.has("list_work_items") && !ALLOWED_MCP_READS.has("update_work_item") && !ALLOWED_MCP_READS.has("complete_work_item"));
  for (const name of ["update_work_item", "complete_work_item", "create_work_item", "mark_done", "assign_work_item"]) {
    const out = await tools.run(name, { id: "wi1", status: "done" }, ctx);
    assert.equal(out.isError, true);
    assert.match(out.text, /There is no tool called/);
  }
  assert.deepEqual(writeCalls, [], "no task can be changed or marked done from Slack");
  assert.ok(!Object.keys(t.parameters.properties).some((k) => /^(id|status_to|done|mark|owner|set)/.test(k)), "work_items takes filters only");
  ok("work_items is a read: update, complete and create of work items are refused, and nothing was ever called");
}

// ---- Team: does ---------------------------------------------------------------------------------------------------------------------
{
  store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
  store.setTeamMember({ slackId: "UNAVEED01", name: "Naveed Ahmad", role: "team", does: "link building,   citations, GBP posts" });
  store.setTeamMember({ slackId: "UALI000001", name: "Ali Asghar", role: "team" });
  const team = store.team();
  assert.deepEqual(team.map((m) => [m.name, m.role, m.does]), [["Kalraj Virk", "owner", ""], ["Ali Asghar", "team", ""], ["Naveed Ahmad", "team", "link building, citations, GBP posts"]]);
  store.setTeamMember({ slackId: "UNAVEED01", name: "Naveed A.", role: "team" }); // does left out: kept
  assert.equal(store.teamMember("UNAVEED01").does, "link building, citations, GBP posts", "an update that leaves 'does' out keeps it");
  assert.equal(store.teamMember("UNAVEED01").name, "Naveed A.");
  store.setTeamMember({ slackId: "UNAVEED01", name: "Naveed Ahmad", role: "team", does: "citations" });
  assert.equal(store.teamMember("UNAVEED01").does, "citations", "given: replaced");
  store.setTeamMember({ slackId: "UNAVEED01", name: "Naveed Ahmad", role: "team", does: "link building, citations, GBP posts" });
  store.setTeamMember({ slackId: "UALI000001", name: "Ali Asghar", role: "team", does: "x" });
  store.setTeamMember({ slackId: "UALI000001", name: "Ali Asghar", role: "team", does: "" });
  assert.equal(store.teamMember("UALI000001").does, "", "an empty 'does' clears it");
  assert.throws(() => store.setTeamMember({ slackId: "UALI000001", name: "Ali", role: "team", does: 42 }), /does must be text/);
  store.setTeamMember({ slackId: "UALI000001", name: "Ali Asghar", role: "team", does: "y".repeat(500) });
  assert.equal(store.teamMember("UALI000001").does.length, 300, "capped at 300 characters");
  store.setTeamMember({ slackId: "UALI000001", name: "Ali Asghar", role: "team", does: "" });
  assert.equal(typeof store.removeTeamMember, "undefined", "the store has no way to remove a person");
  assert.deepEqual(teamLines(store.team()), ["- Kalraj Virk (owner): no notes yet on what they do", "- Ali Asghar (team): no notes yet on what they do", "- Naveed Ahmad (team): does link building, citations, GBP posts"]);
  ok("'does': saved (whitespace tidied), kept when an update leaves it out, replaced, cleared, capped at 300, and the store cannot remove anyone");
}
{
  // An older database: slack_team without the column, with a person already in it.
  const { DatabaseSync } = await import("node:sqlite");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-old-")), "slack.sqlite");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE slack_team (slack_id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, updated_at INTEGER NOT NULL)");
  old.prepare("INSERT INTO slack_team VALUES ('UOLD000001', 'Old Timer', 'owner', 5)").run();
  old.close();
  for (const pass of [1, 2]) {
    const opened = await openSlackStore(file);
    assert.ok(opened.ok, opened.reason);
    const s = opened.store;
    if (pass === 1) {
      assert.deepEqual(s.team().map((m) => [m.slackId, m.name, m.role, m.does]), [["UOLD000001", "Old Timer", "owner", ""]], "the old row works, with nothing in 'does'");
      s.setTeamMember({ slackId: "UOLD000001", name: "Old Timer", role: "owner", does: "reviews" });
    } else {
      assert.equal(s.teamMember("UOLD000001").does, "reviews", "opened again: no second column, the value is kept");
      assert.equal(s.ownerName(), "Old Timer");
    }
    s.close();
  }
  ok("an old database (no 'does' column) is upgraded on open, keeps its rows, and opening it again changes nothing");
}

// ---- the app's route: PUT with does, no DELETE -------------------------------------------------------------------------------------------
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-work-"));
const spend = createSpendGuard(dir);
const slackCalls = [];
const openaiCalls = [];
let openaiScript = [];
const users = { UCARLOS01: "Carlos Real", UKALRAJ01: "Kalraj Virk", UNAVEED01: "Naveed Ahmad", UBOT00001: "RankLens" };
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "slack.com") {
    const method = u.pathname.replace("/api/", "");
    const params = init.method === "POST" ? JSON.parse(init.body) : Object.fromEntries(u.searchParams);
    slackCalls.push({ method, params });
    if (method === "users.info") return jres({ ok: true, user: { real_name: users[params.user] ?? params.user } });
    if (method === "conversations.replies") return jres({ ok: true, messages: [] });
    if (method === "auth.test") return jres({ ok: true, user_id: "UBOT00001" });
    return jres({ ok: true });
  }
  if (u.hostname === "api.openai.com") {
    openaiCalls.push(JSON.parse(init.body));
    const next = openaiScript.shift();
    assert.ok(next, "the AI was called more often than the test scripted");
    return jres(next);
  }
  throw new Error(`unexpected call ${url}`);
};
const say = (content) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 50 } });
const callTool = (name, args) => ({
  choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }],
  usage: { prompt_tokens: 600, completion_tokens: 30 },
});
const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: OPENAI }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });
const api = createSlackApi({ store, bot, sendJson, log: quiet });
async function apiCall(method, pathname, body) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.method = method;
  req.headers = {};
  const res = {};
  assert.ok(await api(req, res, new URL(pathname, "http://x")));
  return res;
}
{
  const put = await apiCall("PUT", "/api/slack/team", { slackId: "UCARLOS01", name: "Carlos", role: "owner", does: "reports, client calls" });
  assert.equal(put.code, 200);
  assert.equal(put.body.team.find((m) => m.slackId === "UCARLOS01").does, "reports, client calls");
  const keep = await apiCall("PUT", "/api/slack/team", { slackId: "UCARLOS01", name: "Carlos", role: "owner" });
  assert.equal(keep.body.team.find((m) => m.slackId === "UCARLOS01").does, "reports, client calls", "a PUT without does keeps it (older callers)");
  const bad = await apiCall("PUT", "/api/slack/team", { slackId: "UCARLOS01", name: "Carlos", role: "owner", does: ["x"] });
  assert.equal(bad.code, 400);
  const get = await apiCall("GET", "/api/slack/team");
  assert.ok(get.body.team.every((m) => typeof m.does === "string"));
  const status = await apiCall("GET", "/api/slack/status");
  assert.equal(status.body.team.find((m) => m.slackId === "UNAVEED01").does, "link building, citations, GBP posts", "the Team card gets 'does' from the status");
  const before = store.team().length;
  for (const url of ["/api/slack/team?slackId=UNAVEED01", "/api/slack/team"]) {
    const del = await apiCall("DELETE", url);
    assert.equal(del.code, 405, `DELETE ${url} is refused`);
    assert.equal(del.body.ok, false);
  }
  assert.equal(store.team().length, before, "nobody was removed");
  assert.ok(store.teamMember("UNAVEED01"));
  ok("PUT /api/slack/team takes 'does' (kept when left out, 400 when not text); status shows it; DELETE is 405 and removes no one");
}

// ---- the bot: told each person's role and what they do; a mention arrives as a name ------------------------------------------------------
let n = 0;
async function ask(text, { user = "UCARLOS01" } = {}) {
  n++;
  slackCalls.length = 0;
  openaiCalls.length = 0;
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user, channel: "C1", ts: `1700000${n}.000100`, text: `<@UBOT00001> ${text}` } });
}
const reply = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text).join("\n");
{
  openaiScript = [callTool("work_items", { project: "suds", show: "open", kind: "citation" }), say("*Naveed* could start with Citation: Yelp at SoFlo Suds (9 days late).")];
  await ask("what should <@UNAVEED01> work on today?");
  const sys = openaiCalls[0].messages[0].content;
  assert.match(sys, /THE TEAM/);
  assert.match(sys, /- Kalraj Virk \(owner\): no notes yet on what they do/);
  assert.match(sys, /- Carlos \(owner\): does reports, client calls/);
  assert.match(sys, /- Naveed Ahmad \(team\): does link building, citations, GBP posts/);
  assert.match(sys, /- Ali Asghar \(team\): no notes yet on what they do/);
  assert.ok(!/UNAVEED01|UKALRAJ01|UCARLOS01/.test(sys), "Slack ids are not given to the AI");
  assert.match(sys, /work_items/);
  assert.match(sys, /don't have notes on what Naveed does yet/, "the no-'does' wording is in the instructions");
  assert.match(sys, /You only SUGGEST/);
  assert.match(sys, /call log_request/);
  assert.equal(openaiCalls[0].messages.at(-1).content, "Carlos Real: what should @Naveed Ahmad work on today?", "the mention reaches the AI as @name, the same name as the team list");
  assert.ok(openaiCalls[0].tools.some((t) => t.function.name === "work_items"), "the AI is offered work_items");
  const result = openaiCalls[1].messages.findLast((m) => m.role === "tool").content;
  assert.match(result, /Citation: Yelp/);
  assert.match(reply(), /Naveed\* could start with Citation: Yelp/);
  assert.equal(store.listRequests().total, 0, "a question: nothing is logged");
  ok("the bot is told each person's role and 'does' (no Slack ids), gets '@Naveed Ahmad' as a name, runs work_items and nothing is logged");
}
{
  // An asker who has no notes either: the prompt says "you only suggest". An assign request is logged for the owner and nothing is changed.
  openaiScript = [callTool("log_request", { summary: "Assign Citation: Yelp (SoFlo Suds) to Naveed", client: "suds", for_person: "Naveed Ahmad" }), say("Done.")];
  await ask("assign the Yelp citation to Naveed and mark the bing one done");
  const r = store.listRequests().requests[0];
  assert.match(r.summary, /Assign Citation: Yelp/);
  assert.equal(r.status, "new");
  assert.match(reply(), /Logged for/);
  assert.deepEqual(writeCalls, [], "no work item was touched");
  assert.equal(items.find((w) => w.title === "Old citation: Bing").status, "planned", "the data is as it was");
  ok("assign / mark done from Slack: only a Request is logged for the owner; no task is changed");
}
{
  // The team list is read fresh for each question: a change in Settings is the next answer's context.
  store.setTeamMember({ slackId: "UALI000001", name: "Ali Asghar", role: "team", does: "on-page fixes, schema" });
  openaiScript = [say("ok")];
  await ask("hello there");
  assert.match(openaiCalls[0].messages[0].content, /- Ali Asghar \(team\): does on-page fixes, schema/);
  ok("a change to 'does' is in the very next question's context");
}
console.log("slack_work_items_check: all passed");

// ---- requests stay "for" the first owner added, even after that owner's row is edited (2026-11-12: Kalraj, then Carlos, both owners) ----
{
  const { store: s } = await openSlackStore(":memory:");
  s.setTeamMember({ slackId: "U0KAL", name: "Kalraj", role: "owner" });
  s.setTeamMember({ slackId: "U0CAR", name: "Carlos", role: "owner" });
  s.setTeamMember({ slackId: "U0KAL", name: "Kalraj", role: "owner", does: "everything" });
  assert.equal(s.ownerName(), "Kalraj", "editing the first owner's row does not hand requests to the second owner");
  console.log("  ✓ requests stay for the first owner added, after edits");
}

// ---- live-test fix (2026-11-12): "what should Naveed work on?" answered "Naveed has no tasks" because no task has an assignee ----
{
  const r = await run({ project: "Busy Bee", assignee: "naveed" });
  assert.ok(r.total > 0, "with no assignees anywhere, the person filter is ignored and every task is read");
  assert.match(r.personFilterIgnored, /NOT filtered to naveed/);
  const s = await run({ project: "SoFlo Suds", assignee: "naveed" });
  assert.deepEqual(titles(s), ["Guest post for the blog"], "where assignees exist, the filter still works");
  assert.equal(s.personFilterIgnored, undefined);
  console.log("  ✓ no assignees anywhere: the person filter is ignored and said so; with assignees it still filters");
}

// ---- live-test fix (2026-11-12): in a thread, the AI repeated "Naveed has no tasks" without calling work_items: task questions force it ----
{
  const { wantsWorkItems } = await import("../server/slackBot.mjs");
  for (const t of ["what should Naveed work on today?", "What should I do today", "what's on SoFlo's plate this month?", "check the work plan", "what's overdue for fick's", "show me Ali's tasks"])
    assert.equal(wantsWorkItems(t), true, t);
  for (const t of ["send the SoFlo Suds report PDF", "how are NVS rankings?", "I love you RankLens", "what is the map grid for 407?"])
    assert.equal(wantsWorkItems(t), false, t);
  console.log("  ✓ task questions force a fresh work_items read; reports, rankings and chat do not");
}
