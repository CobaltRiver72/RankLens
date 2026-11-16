// Bot v2, second live test (2026-11-16): "Give me the Maps rankings of all the keywords" and "what's missing for X?". Against a FAKE Slack, a FAKE OpenAI and
// fake stored data (nothing is run, nothing is paid).
//   A. ALL means all: 44 keywords give 44 rows built in code (rank or "not in the top 20", the check date), a long list is split into several messages with
//      every row once, never "narrow it down", never "others vary", one "Checked:" line and only at the end; a block the AI prints twice is printed once.
//   B. "What's missing?": a real answer from the stored setup checks, each line with who acts; "Nothing missing" with the date when there is none; after a status
//      answer the lines are handed to the AI to end with; nothing is connected or switched on.
// Run: node test/slack_fix2_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot } = await import("../server/slackBot.mjs");
const { createSlackTools } = await import("../server/slackTools.mjs");
const { createSlackWorkflow } = await import("../server/slackWorkflow.mjs");
const { wantsAllRanks, wantsMissing, withChecked, withoutRepeats } = await import("../server/slackTrace.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const NOW = Date.parse("2026-11-16T07:00:00Z");
const CHECKED = Date.parse("2026-11-14T10:00:00Z"); // 14 Nov Pacific
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// ---- words ---------------------------------------------------------------------------------------------------------------------------
for (const t of ["Give me the Maps Rankings of all the keywords", "Nope, I need all 44 keywords rankings", "show every keyword's rank for Buffalo", "list all the keyword positions"]) assert.equal(wantsAllRanks(t), true, t);
for (const t of ["where does nvs rank for ppf fresno?", "how did all the keywords move this month", "send me the report pdf for all clients", "what changed in rankings", "is Buffalo set up?"]) assert.equal(wantsAllRanks(t), false, t);
for (const t of ["what's missing for Fick's?", "is Buffalo set up?", "what do we need for Fick's", "whats missing on the Buffalo page", "is anything still missing for nvs?", "what is not set up yet for 407"]) assert.equal(wantsMissing(t), true, t);
for (const t of ["how is Fick's doing", "what should Naveed do", "who is set up for reports", "send me the report"]) assert.equal(wantsMissing(t), false, t);
ok("words: 'all the keywords' and 'what's missing' are recognised; a plain read, a change question and a report ask are not");

// ---- the repeat and the Checked line (pure) -----------------------------------------------------------------------------------------------
{
  const block = "Buffalo Tint: the Google map ranks I have are 1. tint buffalo #4, 2. ppf buffalo #7, 3. window tint buffalo #12, 4. car wrap buffalo not in the top 20.";
  assert.equal(withoutRepeats(`${block}\n\n${block}`), block, "the block printed twice end to end is printed once");
  assert.equal(withoutRepeats(`${block} ${block}`), block, "…also when it runs on without a blank line");
  assert.equal(withoutRepeats(`Intro line that is long enough to count as a paragraph here, yes.\n\n${block}\n\nMore words.\n\n${block}`), `Intro line that is long enough to count as a paragraph here, yes.\n\n${block}\n\nMore words.`, "a long paragraph that already appeared is dropped");
  assert.equal(withoutRepeats("Yes.\n\nYes."), "Yes.\n\nYes.", "short lines are left alone");
  const rows = "1. a: Google #3\n2. a: Google #3";
  assert.equal(withoutRepeats(rows), rows, "a list's own rows are left alone");
  const out = withChecked(`${block} Checked: tracked_keywords.\n\n${block}\n\nChecked: tracked_keywords`, ["tracked_keywords"]);
  assert.equal(out, `${block}\n\nChecked: tracked keywords`, "one block, the AI's two 'Checked:' (inline and a line) replaced by the one real line at the end");
  assert.equal((out.match(/Checked:/g) ?? []).length, 1);
  assert.equal(out.endsWith("Checked: tracked keywords"), true);
  ok("repeats: a block printed twice is printed once; every 'Checked:' the AI wrote (inline too) is removed and ONE is added, last");
}

// ---- a world -------------------------------------------------------------------------------------------------------------------------
const slackCalls = [];
const openaiCalls = [];
let openaiScript = [];
const users = { UKALRAJ01: "Kalraj Virk", UALI00001: "Ali Asghar", UBOT00001: "RankLens" };
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "slack.com") {
    const method = u.pathname.replace("/api/", "");
    const ct = init.headers?.["content-type"] ?? "";
    const params = init.method === "POST" ? (ct.includes("json") ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body))) : Object.fromEntries(u.searchParams);
    slackCalls.push({ method, params });
    if (method === "users.info") return jres({ ok: true, user: { real_name: users[params.user] ?? params.user } });
    if (method === "conversations.replies") return jres({ ok: true, messages: [] });
    if (method === "auth.test") return jres({ ok: true, user_id: "UBOT00001" });
    return jres({ ok: true });
  }
  if (u.hostname === "api.openai.com") {
    openaiCalls.push(JSON.parse(init.body));
    const next = openaiScript.shift();
    assert.ok(next, "the AI was called when the test did not expect it");
    return jres(next);
  }
  throw new Error(`unexpected call ${url}`);
};
const say = (content) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 50 } });
const callTool = (name, args) => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${name}_${openaiCalls.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 600, completion_tokens: 30 } });

const clients = [{ id: "p-buf", name: "Buffalo Tint", domain: "buffalotint.com" }];
const j = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
const keywordRows = (n) =>
  Array.from({ length: n }, (_, i) => ({
    keyword: `keyword number ${String(i + 1).padStart(3, "0")}`,
    state: "tracking",
    targetPage: "https://buffalotint.com/x",
    mapsPosition: i % 11 === 10 ? null : i % 5 === 4 ? { position: null, depth: 20, checkedAt: new Date(CHECKED).toISOString(), notIn: "not in the top 20" } : { position: (i % 17) + 1, checkedAt: new Date(CHECKED).toISOString(), depth: 20 },
    positionByDevice: { mobile: { position: (i % 9) + 1, checkedAt: new Date(CHECKED).toISOString() }, desktop: null },
  }));
let roster = keywordRows(44);
const handlerCalls = [];
const handlers = new Map([
  ["list_tracked_keywords", async (a) => (handlerCalls.push(a), j({ project: { name: "Buffalo Tint" }, total: roster.length, keywords: roster }))],
  ["tracking_health_check", async () => j({ ok: true })],
]);
let data = null;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-fix2-"));
const spend = createSpendGuard(dir);
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const { store } = await openSlackStore(":memory:");
store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
store.setTeamMember({ slackId: "UALI00001", name: "Ali Asghar", role: "team", does: "clients and team" });
const workflow = createSlackWorkflow({ store, listClients: async () => clients, readClient: async () => structuredClone(data), readReport: async () => null, buildReport: async () => {}, makePdf: async () => Buffer.from("%PDF"), now: () => NOW });
const tools = createSlackTools({ handlers, store, workflow, baseUrl: "https://ranklens.test", listClients: async () => clients, readReport: async () => null, now: () => NOW });
const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: "sk-test-openai-key-abcdefghij" }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });

const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text);
const reset = () => ((slackCalls.length = 0), (openaiCalls.length = 0), (openaiScript = []), (handlerCalls.length = 0));
let n = 0;
const ask = async (text, { user = "UKALRAJ01", thread } = {}) => {
  n++;
  const ts = `1700005${String(n).padStart(2, "0")}.000100`;
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user, channel: "C1", ts, text: `<@UBOT00001> ${text}`, ...(thread ? { thread_ts: thread } : {}) } });
  await bot.idle();
  return thread ?? ts;
};

// ---- A. all the keywords -------------------------------------------------------------------------------------------------------------
{
  reset();
  // The AI's own habit: a few rows, "narrow it down", "others vary", the block twice, two Checked lines. None of it may reach Slack.
  const bad = "Here are 4 of them: 1. keyword number 001 #1, 2. keyword number 002 #2. Others vary from top 1 to 30+ positions. Full detailed list is very long. Please specify a smaller set or a summary. Checked: tracked_keywords.";
  openaiScript = [callTool("keyword_rank_list", { project: "Buffalo", which: "map" }), say(`${bad}\n\n${bad}\n\nChecked: tracked_keywords`)];
  const thread = await ask("Give me the Maps Rankings of all the keywords");
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "keyword_rank_list" } }, "'all the keywords' forces the list built in code");
  const all = posts().join("\n");
  const rows = all.split("\n").filter((l) => /^\d+\. keyword number \d{3}: /.test(l));
  assert.equal(rows.length, 44, "44 keywords give 44 rows");
  assert.deepEqual(rows.map((l) => Number(l.match(/^(\d+)\./)[1])), Array.from({ length: 44 }, (_, i) => i + 1), "in order, none missing, none repeated");
  assert.match(rows[0], /^1\. keyword number 001: Google map #1 · checked 14 Nov$/);
  assert.ok(rows.some((l) => /: not in the top 20 · checked 14 Nov$/.test(l)), "'not in the top 20' with its date");
  assert.ok(rows.some((l) => /: no map check yet$/.test(l)), "a keyword with no map check says so");
  assert.match(all, /Buffalo Tint: Google map rank of all 44 tracked keywords, from the newest stored check of each \(nothing was run\)\./);
  assert.match(all, /44 of 44 keywords listed\. \d+ ranked, \d+ not in the top results, \d+ with no check yet\./);
  assert.doesNotMatch(all, /Others vary|very long|specify a smaller|narrow|summary/i);
  assert.equal((all.match(/Checked:/g) ?? []).length, 1, "ONE Checked line");
  assert.ok(all.trim().endsWith("Checked: tracked keywords (stored map checks)."), "and it is the last line");
  assert.equal(handlerCalls[0].positions, true);

  // The follow-up in the same thread: "Nope, I need all 44": the same full list again, not 4 rows.
  reset();
  openaiScript = [callTool("keyword_rank_list", { project: "Buffalo", which: "map" }), say("Sorry, here are 4. Others vary.")];
  await ask("Nope, I need all 44 keywords rankings", { thread });
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "keyword_rank_list" } });
  const again = posts().join("\n").split("\n").filter((l) => /^\d+\. keyword number/.test(l));
  assert.equal(again.length, 44);
  assert.doesNotMatch(posts().join("\n"), /Others vary/);
  ok("'all the keywords': 44 keywords give 44 rows (rank or 'not in the top 20', the date), built in code; the AI's 'narrow it down', 'others vary', doubled block and extra Checked lines never reach Slack");
}
{
  // A long list is split into several messages: every row once, each message within Slack's size.
  reset();
  roster = keywordRows(200);
  openaiScript = [callTool("keyword_rank_list", { project: "Buffalo", which: "google" }), say("x")];
  await ask("give me every keyword's rank for Buffalo");
  const p = posts();
  assert.ok(p.length >= 2, `a long list is several messages (${p.length})`);
  assert.ok(p.every((t) => t.length <= 4000), "each message is within Slack's size");
  const rows = p.join("\n").split("\n").filter((l) => /^\d+\. keyword number/.test(l));
  assert.equal(rows.length, 200);
  assert.equal(new Set(rows).size, 200, "no row twice");
  assert.match(rows[0], /: Google #1 · checked 14 Nov$/, "Google ranks are the phone check, said 'Google'");
  assert.match(p.join("\n"), /200 of 200 keywords listed/);
  assert.doesNotMatch(p.join("\n"), /computer|desktop/i);
  roster = keywordRows(44);
  ok("a 200-keyword list is split into several messages: 200 rows, each once, 'Google' for the phone rank");
}
{
  // The doubled block, through the bot: a data answer with reads, the AI repeats itself.
  reset();
  const block = "Buffalo Tint has 3 keywords on the first page of Google: tint buffalo #2, ppf buffalo #4 and window tint buffalo #6, and one outside the top 20.";
  openaiScript = [callTool("tracked_keywords", { project: "Buffalo" }), say(`${block}\n\nChecked: tracked_keywords.\n\n${block}`)];
  await ask("how many Buffalo keywords are on page one?");
  assert.equal(posts().at(-1), `${block}\n\nChecked: tracked keywords`, "printed once, one Checked line, last");
  ok("a data answer the AI repeats is printed once, with one Checked line at the end");
}

// ---- B. what is missing ---------------------------------------------------------------------------------------------------------------
const gapsData = () => ({
  info: { missing: ["Business phone number"], gbpLink: null },
  gbpLink: null,
  gbpAccess: false,
  setup: {
    items: [
      { key: "gsc", label: "Search Console", status: "missing", detail: "Search Console is not connected. Only Kalraj connects it (Imports).", required: true },
      { key: "start", label: "Start date and baseline", status: "done", detail: "Start date set.", required: true },
      { key: "competitors", label: "Competitors", status: "missing", detail: "No competitors picked yet.", required: true },
      { key: "grid", label: "Map grid", status: "missing", detail: "No map grid keywords chosen.", required: true },
      { key: "ai", label: "AI visibility", status: "waiting_first_data", detail: "AI tracking is on; the first answers arrive tonight.", required: true },
      { key: "ga4", label: "Google Analytics", status: "missing", detail: "Google Analytics is not connected. Recommended, not required; only Kalraj connects it (Imports).", required: false },
      { key: "maps", label: "Google Maps", status: "not_needed", detail: "n/a", required: true },
    ],
  },
  gbp: { items: [{ label: "Products", status: "lacks", detail: "Rivals list products; the profile has none" }, { label: "Hours", status: "have", ticked: true }] },
});
{
  data = gapsData();
  roster = [...keywordRows(5).map((k, i) => ({ ...k, state: i < 3 ? "filed" : "tracking", targetPage: i < 2 ? null : k.targetPage }))];
  reset();
  openaiScript = [callTool("client_gaps", { project: "Buffalo" }), say("I think Buffalo needs Search Console and I connected Analytics for you.")];
  await ask("what's missing for Buffalo?");
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "client_gaps" } });
  const text = posts().at(-1);
  assert.match(text, /^Buffalo Tint: what is not set up yet \(checked .* PT\):/);
  assert.match(text, /• Search Console: Search Console is not connected\. Only Kalraj connects it \(Imports\)\. Kalraj Virk acts\./);
  assert.match(text, /• Competitors: No competitors picked yet\. Kalraj Virk decides \(it may cost money: his yes first\)\./);
  assert.match(text, /• Map grid: No map grid keywords chosen\./);
  assert.match(text, /• AI visibility: waiting for its first data \(AI tracking is on; the first answers arrive tonight\)\. No one: it fills in by itself\./);
  assert.match(text, /• Google Analytics \(recommended\): Google Analytics is not connected\./);
  assert.match(text, /• Client record: Business phone number\./);
  assert.match(text, /• Google listing link is not saved\./);
  assert.match(text, /• No Google listing access yet\./);
  assert.match(text, /• Business Profile: Products \(Rivals list products; the profile has none\)\./);
  assert.match(text, /• 3 keywords are filed but not tracked yet\. Kalraj Virk switches tracking on \(it costs money\)\./);
  assert.match(text, /• 2 keywords have no target page\./);
  assert.doesNotMatch(text, /Start date|Hours|Google Maps:/, "what is done or not needed is not listed");
  assert.match(text, /I only report this: I can't connect anything or switch anything on\.$/);
  assert.doesNotMatch(text, /I connected/, "the AI's own words are not what is posted");
  assert.deepEqual(handlerCalls.map((c) => c.state), ["all"], "the only call was a read of the roster");
  ok("'what's missing': each gap from the stored checks with who acts (Kalraj connects Search Console and Analytics, his yes for spend); done items are not listed; it only reports");
}
{
  // Nothing missing: said plainly, with the date.
  data = { info: { missing: [] }, gbpLink: "https://maps.google.com/x", gbpAccess: true, setup: { items: [{ key: "gsc", label: "Search Console", status: "done", detail: "ok", required: true }] }, gbp: { items: [] } };
  roster = keywordRows(3);
  reset();
  openaiScript = [callTool("client_gaps", { project: "Buffalo" }), say("x")];
  await ask("is Buffalo set up?");
  assert.match(posts().at(-1), /^Buffalo Tint: Nothing missing \(checked Sun 15 Nov 11:00 PM PT\)\.$/);
  ok("nothing missing: 'Nothing missing' and the date checked");
}
{
  // After a status answer: the lines are handed to the AI to end with; not posted as the whole answer.
  data = gapsData();
  roster = keywordRows(2);
  reset();
  openaiScript = [callTool("tracked_keywords", { project: "Buffalo" }), callTool("client_gaps", { project: "Buffalo" }), say("Buffalo is at Google: #3 for tint buffalo.\n\nMissing:\n• Search Console: Search Console is not connected. Only Kalraj connects it (Imports). Kalraj Virk acts.")];
  await ask("how is Buffalo doing?");
  const toolMsg = openaiCalls.at(-1).messages.filter((m) => m.role === "tool").at(-1).content;
  assert.match(toolMsg, /endYourAnswerWith/);
  assert.match(toolMsg, /Missing:\\n• Search Console/);
  assert.doesNotMatch(toolMsg, /exactReply/, "a status answer is the AI's own, with the lines at its end");
  assert.match(posts().at(-1), /^Buffalo is at Google: #3 for tint buffalo\.\n\nMissing:\n• Search Console/);
  assert.match(openaiCalls[0].messages[0].content, /WHAT IS MISSING/);
  assert.match(openaiCalls[0].messages[0].content, /ALL MEANS ALL/);
  ok("after a client status answer the missing lines are handed over to end the answer with");
}
{
  // The tool never connects or switches anything: only reads were reachable.
  for (const w of ["connect_gsc_property", "connect_ga4_property", "set_ai_tracking", "set_gbp_tracking", "add_tracked_keywords"]) {
    const out = await tools.run(w, { project: "Buffalo", confirm: true }, { fromName: "Kalraj", fromSlackId: "UKALRAJ01", text: "t", isOwner: true });
    assert.equal(out.isError, true, `${w} is refused`);
  }
  assert.deepEqual(handlerCalls.filter((c) => c.confirm || c.dryRun), []);
  ok("nothing can be connected or switched on from Slack");
}
console.log("slack_fix2_check: all passed");
process.exit(0);
