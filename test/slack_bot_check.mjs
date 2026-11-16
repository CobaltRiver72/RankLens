// The Slack bot (server/slackBot.mjs, slackTools.mjs, slackStore.mjs, slackApi.mjs) against a FAKE Slack and a FAKE OpenAI, with the real spend guard.
// Covers: the signature check, Slack's retries, bot messages, event ids handled once, the url_verification challenge, thread replies, the Request
// created from a message (real name from users.info, Slack id, channel, thread), the "Logged for Kalraj (#id)" reply, the done/declined notice in
// the original thread (and its retry), the daily AI limit stopping the bot politely, Team roles, and that no write tool is reachable.
// Run: node test/slack_bot_check.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

process.env.MAX_OPENAI_USD_PER_DAY = "5"; // read when the guard is created (gpt-4.1 is the default model: its reservation per call is larger than Luna's)
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot, verifySlackSignature, costOf, MODEL_PRICES, extractReaction, holdLine, REACTION_ALLOW, wantsReportPdf } = await import("../server/slackBot.mjs");
const { createSlackTools, BOT_TOOLS, ALLOWED_MCP_READS, captureMcpReads } = await import("../server/slackTools.mjs");
const { SWEET_EMOJI } = await import("../server/slackLove.mjs");
const { createSlackApi } = await import("../server/slackApi.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const SECRET = "slack-signing-secret-for-tests";
const TOKEN = "xoxb-test-token-1234567890";
const OPENAI = "sk-test-openai-key-abcdefghij";

// ---- fakes ---------------------------------------------------------------------------------------------------------------------
const slackCalls = []; // { method, params }
const openaiCalls = []; // request bodies
let openaiScript = []; // responses, in order
let slackFails = false;
const users = { UCARLOS01: "Carlos Real", UKALRAJ01: "Kalraj Virk", UBOT00001: "RankLens" };
let threadReplies = [];
let threadReadFails = false;
let switchDuringTool = null;

const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "slack.com") {
    const method = u.pathname.replace("/api/", "");
    const params = init.method === "POST" ? JSON.parse(init.body) : Object.fromEntries(u.searchParams);
    assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
    slackCalls.push({ method, params });
    if (slackFails && method === "chat.postMessage") return jres({ ok: false, error: "ratelimited" });
    if (method === "users.info") return jres(users[params.user] ? { ok: true, user: { real_name: users[params.user] } } : { ok: false, error: "user_not_found" });
    if (method === "conversations.replies" && threadReadFails) return jres({ok:false,error:"missing_scope"});
    if (method === "conversations.replies") return jres({ ok: true, messages: threadReplies });
    if (method === "auth.test") return jres({ ok: true, user_id: "UBOT00001" });
    return jres({ ok: true });
  }
  if (u.hostname === "api.openai.com") {
    assert.equal(init.headers.authorization, `Bearer ${OPENAI}`);
    const body = JSON.parse(init.body);
    openaiCalls.push(body);
    if (switchDuringTool) { const change = switchDuringTool; switchDuringTool = null; change(); }
    const next = openaiScript.shift();
    assert.ok(next, "the AI was called more often than the test scripted");
    return jres(next);
  }
  throw new Error(`unexpected call ${url}`);
};
const say = (content, usage = { prompt_tokens: 500, completion_tokens: 50 }) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage });
const callTool = (name, args, usage = { prompt_tokens: 600, completion_tokens: 30 }) => ({
  choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }],
  usage,
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-"));
const spend = createSpendGuard(dir);
const opened = await openSlackStore(":memory:");
assert.ok(opened.ok, opened.reason);
const store = opened.store;

const mcpCalls = [];
const handlers = new Map([
  ["list_tracked_keywords", async (a) => (mcpCalls.push(["list_tracked_keywords", a]), { content: [{ type: "text", text: JSON.stringify({ project: { name: "NVS Customs" }, total: 2, keywords: [{ keyword: "ppf fresno", desktop: 3, mobile: 4 }] }) }] })],
  // A write tool sitting right beside the reads: it must never be reachable.
  ["add_tracked_keyword", async () => (mcpCalls.push(["add_tracked_keyword"]), { content: [{ type: "text", text: "added" }] })],
  ["grid_scan", async () => (mcpCalls.push(["grid_scan"]), { content: [{ type: "text", text: "spent money" }] })],
]);
const env = { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: SECRET, OPENAI_API_KEY: OPENAI };
const tools = createSlackTools({
  handlers,
  store,
  baseUrl: "https://ranklens.test",
  listClients: async () => [{ id: "p1", name: "NVS Customs", domain: "nvscustoms.com" }],
  readReport: async () => null,
});
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const bot = createSlackBot({ store, spend, tools, env, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test" });
const api = createSlackApi({ store, bot, sendJson, log: quiet });

/** A signed POST to the public endpoint. */
async function slackPost(payload, { headers = {}, secret = SECRET, tsOffset = 0, raw } = {}) {
  const body = raw ?? JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000) + tsOffset);
  const sig = `v0=${crypto.createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex")}`;
  const req = Readable.from([Buffer.from(body)]);
  req.method = "POST";
  req.headers = { "x-slack-request-timestamp": ts, "x-slack-signature": sig, ...headers };
  const res = {};
  await bot.handle(req, res);
  await bot.idle();
  return res;
}
let n = 0;
const mention = (text, extra = {}) => ({
  type: "event_callback",
  event_id: `Ev${++n}`,
  authorizations: [{ user_id: "UBOT00001" }],
  event: { type: "app_mention", user: "UCARLOS01", channel: "C1", ts: `1700000${n}.000100`, text: `<@UBOT00001> ${text}`, ...extra },
});
const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage");
const reset = () => ((slackCalls.length = 0), (openaiCalls.length = 0), (openaiScript = []), (mcpCalls.length = 0), (threadReplies = []));

// ---- the signature ---------------------------------------------------------------------------------------------------------------
{
  const body = '{"a":1}';
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = `v0=${crypto.createHmac("sha256", SECRET).update(`v0:${ts}:${body}`).digest("hex")}`;
  assert.equal(verifySlackSignature({ signingSecret: SECRET, rawBody: Buffer.from(body), timestamp: ts, signature: sig }), true);
  assert.equal(verifySlackSignature({ signingSecret: SECRET, rawBody: Buffer.from(body + " "), timestamp: ts, signature: sig }), false, "a changed body");
  assert.equal(verifySlackSignature({ signingSecret: "other", rawBody: Buffer.from(body), timestamp: ts, signature: sig }), false, "another secret");
  assert.equal(verifySlackSignature({ signingSecret: SECRET, rawBody: Buffer.from(body), timestamp: String(Number(ts) - 400), signature: sig }), false, "a stale timestamp");
  assert.equal(verifySlackSignature({ signingSecret: SECRET, rawBody: Buffer.from(body), timestamp: ts, signature: "v0=abc" }), false, "a short signature");
  assert.equal(verifySlackSignature({ signingSecret: SECRET, rawBody: Buffer.from(body), timestamp: ts, signature: undefined }), false);
  ok("signature: valid accepted; changed body, wrong secret, stale timestamp, missing or short signature refused");
}
{
  reset();
  const res = await slackPost(mention("hi"), { secret: "wrong-secret" });
  assert.equal(res.code, 401);
  assert.equal(slackCalls.length + openaiCalls.length, 0, "nothing runs for an unsigned request");
  const res2 = await slackPost(mention("hi"), { tsOffset: -1000 });
  assert.equal(res2.code, 401, "a replayed old request");
  const res3 = await slackPost(mention("hi"), { raw: "not json {" });
  assert.equal(res3.code, 400, "correctly signed but not JSON");
  assert.equal(slackCalls.length + openaiCalls.length, 0);
  ok("endpoint: a wrong secret and a replay are refused (401), a signed non-JSON body is 400, and nothing runs");
}
{
  const open = createSlackBot({ store, spend, tools, env: {}, fetchImpl, sendJson, log: quiet });
  const req = Readable.from([Buffer.from("{}")]);
  req.method = "POST";
  req.headers = {};
  const res = {};
  await open.handle(req, res);
  assert.equal(res.code, 503, "no signing secret saved: refused, not open");
  ok("endpoint: with no signing secret saved it refuses everything (503)");
}
{
  const res = await slackPost({ type: "url_verification", challenge: "abc123" });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { challenge: "abc123" });
  ok("url_verification: the challenge is answered");
}

// ---- a question, answered from the data ------------------------------------------------------------------------------------------
{
  reset();
  openaiScript = [callTool("tracked_keywords", { project: "NVS", summary: false }), say("NVS Customs: *ppf fresno* is #3 on a computer and #4 on a phone.")];
  const res = await slackPost(mention("where does nvs rank for ppf fresno?"));
  assert.equal(res.code, 200, "acknowledged");
  assert.equal(openaiCalls.length, 2, "one tool round, one answer");
  assert.equal(mcpCalls[0][0], "list_tracked_keywords", "the MCP read ran in-process");
  assert.deepEqual(mcpCalls[0][1], { positions: true, project: "p1", summary: false });
  const p = posts();
  assert.equal(p.length, 1);
  assert.equal(p[0].params.channel, "C1");
  assert.match(p[0].params.thread_ts, /^1700000\d+\.000100$/, "the reply is in the thread of the message");
  assert.match(p[0].params.text, /#3 on a computer/);
  assert.equal(store.pending().length, 0, "an answered message leaves nothing to resume after a restart");
  const first = openaiCalls[0];
  assert.equal(first.model, "gpt-4.1", "gpt-4.1 is the default model (Kalraj, 2026-11-15)");
  assert.ok(!("reasoning_effort" in first), "gpt-4.1 is not a reasoning model");
  assert.equal(first.temperature, 0.2);
  assert.equal(first.max_completion_tokens, 1500, "gpt-4.1 gets room for a checked answer with its numbers");
  assert.ok(first.tools.length === BOT_TOOLS.length);
  assert.match(first.messages[0].content, /NEVER invent a number/);
  assert.match(first.messages[0].content, /Carlos Real \(team member\)/, "an unknown Slack user is treated as team, under the real name from users.info");
  assert.equal(first.messages.at(-1).content, "Carlos Real: where does nvs rank for ppf fresno?", "the bot mention is stripped");
  const toolMsg = openaiCalls[1].messages.find((m) => m.role === "tool");
  assert.match(toolMsg.content, /ppf fresno/);
  const reacts = slackCalls.filter((c) => c.method.startsWith("reactions.")).map((c) => `${c.method}:${c.params.name}`);
  assert.deepEqual(reacts, ["reactions.add:eyes", "reactions.remove:eyes", "reactions.add:white_check_mark"], "👀 while working, then ✅ when answered");
  ok("a question: the tool runs in-process, the answer is posted in the thread, the asker is a team member by default; 👀 then ✅ on the message");
  reset();
  await slackPost(mention("I love you RankLens"));
  assert.equal(openaiCalls.length, 0, "a sweet reply needs no AI");
  assert.deepEqual(slackCalls.filter((c) => c.method.startsWith("reactions.")).map((c) => `${c.method}:${c.params.name}`), ["reactions.add:white_check_mark", "reactions.add:heart"], "a greeting gets ✅ too, plus its own emoji by kind");
  ok("a greeting or fun reply: answered without AI, with a ✅ and a fitting emoji (no AI) on the message");
}
{
  // "⏳ On it…" when an answer is slow, then the answer replaces it (chat.update). A quick answer posts no "On it" line.
  const calls = [];
  const fake = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === "slack.com") {
      const method = u.pathname.replace("/api/", "");
      const params = init.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams);
      calls.push({ method, params });
      if (method === "chat.postMessage") return new Response(JSON.stringify({ ok: true, ts: "9.1" }), { headers: { "content-type": "application/json" } });
      if (method === "conversations.replies") return new Response(JSON.stringify({ ok: true, messages: [] }), { headers: { "content-type": "application/json" } });
      if (method === "users.info") return new Response(JSON.stringify({ ok: true, user: { real_name: "Ali Asghar" } }), { headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
    }
    await new Promise((r) => setTimeout(r, 80)); // a slow AI answer
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Here you go." }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3 } }), { headers: { "content-type": "application/json" } });
  };
  const slow = createSlackBot({ store, spend, tools, env, fetchImpl: fake, sendJson, log: quiet, publicUrl: "https://ranklens.test", holdAfterMs: 20 });
  await slow.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", channel: "C9", user: "UALI00001", ts: "1700000999.000100", text: "<@UBOT00001> how are rankings for nvs?" } });
  const seq = calls.filter((c) => ["chat.postMessage", "chat.update"].includes(c.method)).map((c) => `${c.method}:${c.params.text}`);
  assert.deepEqual(seq, ["chat.postMessage:📈 Checking the rankings…", "chat.update:Here you go."], "the hold line for a rankings question, then the answer in its place");
  ok("a slow answer: a hold line that fits the question is posted after a moment, then replaced by the answer");
}

// ---- the AI picks one extra reaction; the hold line fits the question ---------------------------------------------------------
{
  assert.deepEqual(extractReaction("Nice win! [[react:fire]]"), { text: "Nice win!", emoji: "fire" });
  assert.deepEqual(extractReaction("Done.\n[[react: :tada: ]]"), { text: "Done.", emoji: "tada" });
  assert.deepEqual(extractReaction("Hi [[react:not_a_real_one]] there"), { text: "Hi there", emoji: null }, "a name off the allowlist adds nothing, the tag is still removed");
  assert.deepEqual(extractReaction("Cut off [[react:fi"), { text: "Cut off", emoji: null }, "a broken tag is removed");
  assert.deepEqual(extractReaction("Half [[react:fire]"), { text: "Half", emoji: "fire" });
  assert.deepEqual(extractReaction("No tag at all"), { text: "No tag at all", emoji: null });
  for (const bad of ["white_check_mark", "eyes", "warning"]) assert.ok(!REACTION_ALLOW.has(bad), `${bad} is the bot's own status reaction`);
  assert.ok(REACTION_ALLOW.size >= 45 && REACTION_ALLOW.size <= 60);
  for (const [k, e] of Object.entries(SWEET_EMOJI)) assert.ok(REACTION_ALLOW.has(e), `canned kind ${k} uses an allowed emoji`);
  ok("the hidden react tag: always stripped (even broken), only allowlisted names kept; canned replies' emoji are all allowed");
  assert.equal(holdLine("send me the SoFlo report pdf"), "📄 Pulling the report…");
  assert.equal(holdLine("how are rankings for nvs?"), "📈 Checking the rankings…");
  assert.equal(holdLine("which keywords moved"), "📈 Checking the rankings…");
  assert.equal(holdLine("how much did we spend this month"), "💸 Adding up the spend…");
  assert.equal(holdLine("what's on Naveed's tasks"), "📋 Looking at the tasks…");
  assert.equal(holdLine("show the map grid for 407"), "🗺️ Reading the map scans…");
  const general = [0, 0.4, 0.9].map((r) => holdLine("tell me about nvs", () => r));
  assert.deepEqual(general, ["⏳ On it…", "🔎 Digging in…", "👀 Looking now…"]);
  ok("hold line: report, ranks, spend, tasks, map each get their own short line; anything else a friendly general one");

  reset();
  openaiScript = [say("NVS is up 3 spots! [[react:fire]]")];
  await slackPost(mention("how did nvs do?"));
  assert.equal(posts().at(-1).params.text, "NVS is up 3 spots!", "the tag never reaches Slack");
  assert.deepEqual(slackCalls.filter((c) => c.method.startsWith("reactions.")).map((c) => `${c.method}:${c.params.name}`), ["reactions.add:eyes", "reactions.remove:eyes", "reactions.add:white_check_mark", "reactions.add:fire"], "✅ then ONE fitting extra");
  assert.match(openaiCalls[0].messages[0].content, /\[\[react:name\]\]/, "the model is told about the tag");
  reset();
  openaiScript = [say("Just text. [[react:made_up_emoji]]")];
  await slackPost(mention("anything new?"));
  assert.equal(posts().at(-1).params.text, "Just text.");
  assert.deepEqual(slackCalls.filter((c) => c.method === "reactions.add").map((c) => c.params.name), ["eyes", "white_check_mark"], "a disallowed name adds nothing");
  reset();
  openaiScript = [say("[[react:fire]]")];
  await slackPost(mention("ok?"));
  assert.equal(posts().at(-1).params.text, "I don't have an answer for that.", "a tag-only answer is not posted as empty");
  ok("AI answer: tag stripped, ✅ plus one allowed extra reaction; a disallowed or empty one adds nothing");
}
{
  // A refused extra reaction never breaks the reply.
  const calls = [];
  const jr = (b) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
  const fake = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.hostname === "slack.com") {
      const method = u.pathname.replace("/api/", "");
      const params = init.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams);
      calls.push({ method, params });
      if (method === "reactions.add" && params.name === "tada") return jr({ ok: false, error: "invalid_name" });
      if (method === "conversations.replies") return jr({ ok: true, messages: [] });
      if (method === "users.info") return jr({ ok: true, user: { real_name: "Ali Asghar" } });
      return jr({ ok: true, ts: "9.1" });
    }
    return jr({ choices: [{ message: { role: "assistant", content: "Great news. [[react:tada]]" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3 } });
  };
  const b = createSlackBot({ store, spend, tools, env, fetchImpl: fake, sendJson, log: quiet, publicUrl: "https://ranklens.test" });
  await b.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", channel: "C9", user: "UALI00001", ts: "1700000998.000100", text: "<@UBOT00001> any wins?" } });
  assert.equal(calls.filter((c) => c.method === "chat.postMessage").at(-1).params.text, "Great news.");
  assert.ok(!calls.some((c) => c.method === "chat.postMessage" && /Something went wrong/.test(c.params.text)));
  assert.ok(calls.some((c) => c.method === "reactions.add" && c.params.name === "white_check_mark"));
  ok("a failed extra reaction (Slack refuses it) never breaks the reply or the ✅");
}

// ---- Slack's retries, event ids, bots --------------------------------------------------------------------------------------------
{
  reset();
  openaiScript = [say("One answer.")];
  const ev = mention("hello again");
  await slackPost(ev);
  assert.equal(posts().length, 1);
  const again = await slackPost(ev); // the same event id, sent again
  assert.equal(again.code, 200);
  const retry = await slackPost(ev, { headers: { "x-slack-retry-num": "1" } });
  assert.equal(retry.code, 200, "a retry is acknowledged");
  assert.equal(posts().length, 1, "…and not answered again");
  assert.equal(openaiCalls.length, 1);
  const bots = [{ bot_id: "B1" }, { subtype: "bot_message" }, { user: "UBOT00001" }, { subtype: "message_changed" }];
  for (const extra of bots) await slackPost(mention("ignore me", extra));
  assert.equal(openaiCalls.length, 1, "bot messages, the bot's own and edits are ignored");
  const plain = { ...mention("channel chatter"), event: { type: "message", user: "UCARLOS01", channel: "C1", channel_type: "channel", ts: "1.1", text: "no mention" } };
  await slackPost(plain);
  assert.equal(openaiCalls.length, 1, "a channel message that is not a mention is ignored");
  ok("retries (X-Slack-Retry-Num) and repeated event ids answer once; bot messages, edits and chatter are ignored");
}

// Follow-ups are allowed only after our own reply, including after reopening the store.
{
  reset();
  openaiScript = [say("First reply."), say("Follow-up reply.")];
  await slackPost(mention("hello again", { ts: "thread.1" }));
  await slackPost({ ...mention("x"), event: { type: "message", channel_type: "group", user: "UCARLOS01", channel: "C1", ts: "thread.2", thread_ts: "thread.1", text: "tell me more" } });
  assert.equal(posts().length, 2);
  assert.equal(posts()[1].params.thread_ts, "thread.1");
  for (const extra of [{ thread_ts: "other" }, { subtype: "message_changed" }, { bot_id: "BOTHER" }]) {
    await slackPost({ ...mention("x"), event: { type: "message", channel_type: "channel", user: "UCARLOS01", channel: "C1", ts: `ignore.${++n}`, thread_ts: "thread.1", text: "skip", ...extra } });
  }
  assert.equal(posts().length, 2);
  assert.ok(store.inThread("C1", "thread.1"));
  threadReplies = [{user:"UBOT00001",ts:"old.1",text:"Earlier reply"}];
  openaiScript=[say("Found the old thread.")];
  await slackPost({...mention("x"),event:{type:"message",channel_type:"channel",user:"UCARLOS01",channel:"C1",ts:"old.2",thread_ts:"old",text:"tell me more"}});
  assert.equal(posts().length,3);
  assert.ok(store.inThread("C1","old"));
  threadReadFails=true;
  await slackPost({...mention("x"),event:{type:"message",channel_type:"group",user:"UCARLOS01",channel:"C1",ts:"unread.2",thread_ts:"unread",text:"not ours"}});
  threadReadFails=false;
  assert.equal(posts().length,3,"a failed membership read cannot post into an unrelated thread");
  ok("untagged follow-ups: our threads only, including older replies; other threads, failed reads, bots and edits ignored");
}

// ---- a direct message, with the thread as context --------------------------------------------------------------------------------
{
  reset();
  openaiScript = [say("The setup is 9 of 14 done.")];
  threadReplies = [
    { user: "UCARLOS01", text: "how is NVS set up?", ts: "50.1" },
    { user: "UBOT00001", text: "Which client do you mean?", ts: "50.2" },
    { user: "UCARLOS01", text: "NVS Customs", ts: "50.3" },
  ];
  const ev = { type: "event_callback", event_id: `Ev${++n}`, authorizations: [{ user_id: "UBOT00001" }], event: { type: "message", channel_type: "im", user: "UCARLOS01", channel: "D1", ts: "50.3", thread_ts: "50.1", text: "NVS Customs" } };
  await slackPost(ev);
  const msgs = openaiCalls[0].messages;
  assert.deepEqual(msgs.slice(1).map((m) => m.role), ["user", "assistant", "user"], "the thread: people as user, the bot as assistant");
  assert.equal(msgs[1].content, "Carlos Real: how is NVS set up?");
  assert.equal(posts()[0].params.thread_ts, "50.1");
  assert.equal(posts()[0].params.channel, "D1");
  ok("a direct message: replies in its thread, the earlier messages are the AI's context");
}

// ---- a request: logged, never done --------------------------------------------------------------------------------------------------
let requestId;
{
  reset();
  store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
  openaiScript = [callTool("log_request", { summary: "Add 'ppf fresno near me' to NVS tracking", client: "nvs" }), say("Okay, I have passed that on.")];
  const text = "please add ppf fresno near me to nvs tracking";
  await slackPost(mention(text, { thread_ts: "99.9", ts: "100.1" }));
  const list = store.listRequests();
  assert.equal(list.total, 1);
  const r = list.requests[0];
  requestId = r.id;
  assert.equal(r.from.name, "Carlos Real", "the real name, from users.info");
  assert.equal(r.from.slackId, "UCARLOS01");
  assert.equal(r.for, "Kalraj Virk", "for the owner on the team list");
  assert.equal(r.client.name, "NVS Customs");
  assert.equal(r.status, "new");
  assert.equal(r.what, text, "their own words");
  assert.match(r.summary, /ppf fresno near me/);
  assert.deepEqual(r.slack, { channel: "C1", threadTs: "99.9", messageTs: "100.1" });
  assert.match(posts().at(-1).params.text, /Logged for Kalraj Virk \(#1\)/, "the reply always carries the number, whatever the AI wrote");
  assert.ok(!mcpCalls.some((c) => c[0] === "add_tracked_keyword"), "nothing was changed");
  ok("a request: logged with the real name, Slack id, client, their words, channel and thread; the reply says Logged for Kalraj (#1)");

  // The same message again (a retry after a crash) does not log twice.
  reset();
  openaiScript = [callTool("log_request", { summary: "Add 'ppf fresno near me' to NVS tracking", client: "nvs" }), say("Logged.")];
  await slackPost({ ...mention(text, { thread_ts: "99.9", ts: "100.1" }) });
  assert.equal(store.listRequests().total, 1, "one message, one request");
  ok("the same message does not log a second request");
}

// ---- no write tool is reachable ---------------------------------------------------------------------------------------------------
{
  reset();
  for (const name of ["add_tracked_keyword", "grid_scan", "update_request", "approve_pr_release", "run_serp_check", "connect_gsc_property", "update_work_item"]) {
    const out = await tools.run(name, { project: "x", keyword: "y", id: 1 }, { fromName: "A", fromSlackId: "U1", text: "t" });
    assert.equal(out.isError, true, `${name} is refused`);
    assert.match(out.text, /There is no tool called/);
  }
  assert.equal(mcpCalls.length, 0, "no handler beside the reads was ever invoked");
  const names = openaiCalls.length ? [] : BOT_TOOLS.map((t) => t.name);
  assert.ok(!names.some((x) => /^(add|update|set|create|run|build|approve|connect|delete|upsert|apply|import|queue|grid_scan|send)/.test(x)), `bot tool names are reads: ${names}`);
  const READS = new Set(["fleet_overview", "get_project", "onboarding_status", "list_tracked_keywords", "positions_table", "grid_results", "cost_report", "tracking_health_check", "rank_movers", "list_work_items",
    // Bot v2 (2026-11-15): the stored, free reads added for the team's day-to-day questions (test/slack_reads_check.mjs holds each one to read-only).
    "rank_history", "serp_changes", "competitor_positions", "grid_competitors", "gbp_reviews", "gbp_posts_photos", "gbp_profile_checklist", "gbp_changes", "ai_visibility", "ai_competitors",
    "gsc_status", "opportunities", "client_monthly_summaries", "alerts", "link_plan", "placement_report", "issue_summary", "ga4_summary", "change_log",
    // rank_check_info (what a "refresh the rankings" ask is answered from): the stored schedule and the stored checks, read-only.
    "rank_schedule", "list_serp_checks"]);
  for (const m of ALLOWED_MCP_READS) assert.ok(READS.has(m), `${m} is a known read`);
  // Even a handler map that holds write tools hands the AI only the allowed reads.
  const real = await captureMcpReads();
  for (const name of real.keys()) assert.ok(READS.has(name), `captured ${name} is a known read`);
  assert.equal(real.size, READS.size, `the real MCP reads were captured (${real.size})`);
  ok(`no write tool reachable: write and paid tool names refused; the ${real.size} MCP functions kept are all reads`);
}

// ---- Requests: Kalraj's action, and the notice in the thread -------------------------------------------------------------------------
async function apiCall(method, pathname, body) {
  const url = new URL(pathname, "http://x");
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.method = method;
  req.headers = {};
  const res = {};
  const handled = await api(req, res, url);
  assert.ok(handled);
  return res;
}
{
  reset();
  const listed = await apiCall("GET", "/api/requests?from=Carlos%20Real&status=new");
  assert.equal(listed.body.total, 1);
  assert.equal((await apiCall("GET", "/api/requests?from=Nobody")).body.total, 0);
  assert.equal((await apiCall("GET", "/api/requests?client=nvs")).body.total, 1);
  const acc = await apiCall("POST", `/api/requests/update?id=${requestId}`, { status: "accepted" });
  assert.equal(acc.body.request.status, "accepted");
  assert.equal(posts().length, 0, "accepted is Kalraj's own bookkeeping: Slack is not told");
  const done = await apiCall("POST", `/api/requests/update?id=${requestId}`, { status: "done", note: "Added, tracking from tomorrow" });
  assert.equal(done.body.request.status, "done");
  assert.equal(done.body.slackNotified, true);
  const p = posts();
  assert.equal(p.length, 1);
  assert.equal(p[0].params.channel, "C1");
  assert.equal(p[0].params.thread_ts, "99.9", "in the thread the request was asked in");
  assert.match(p[0].params.text, /<@UCARLOS01> #1 is done: Added, tracking from tomorrow/);
  const same = await apiCall("POST", `/api/requests/update?id=${requestId}`, { note: "Added, tracking from tomorrow" });
  assert.equal(same.body.changed, false);
  assert.equal(posts().length, 1, "not posted twice");
  assert.deepEqual(store.history(requestId).map((h) => h.to), ["new", "accepted", "done"], "every change is kept");
  assert.equal((await apiCall("POST", "/api/requests/update?id=999", { status: "done" })).code, 404);
  assert.equal((await apiCall("POST", `/api/requests/update?id=${requestId}`, { status: "bogus" })).code, 400);
  ok("done: posted in the original thread with the note, once; accepted stays quiet; unknown id 404, bad status 400; history kept");
}
{
  reset();
  openaiScript = [callTool("log_request", { summary: "Build the October report for NVS" }), say("ok")];
  await slackPost(mention("build the october report", { ts: "200.1" }));
  const id2 = store.listRequests().requests[0].id;
  reset();
  slackFails = true;
  const declined = await apiCall("POST", `/api/requests/update?id=${id2}`, { status: "declined", note: "Reports are built on the 4th" });
  assert.equal(declined.body.request.status, "declined");
  assert.equal(declined.body.slackNotified, false, "Slack was down: the change is saved and says so");
  assert.equal(store.pendingNotices().length, 1);
  slackFails = false;
  reset();
  await bot.sweep();
  const p = posts();
  assert.equal(p.length, 1, "the sweep tells Slack once it is back");
  assert.match(p[0].params.text, /won't be doing #2: Reports are built on the 4th/);
  assert.equal(store.pendingNotices().length, 0);
  ok("declined: Slack down → saved and retried by the sweep, then posted once");
}
{
  // A request logged for the asker themself (Kalraj asking, for Kalraj) is closed quietly: no "Kalraj won't be doing #N" ping in his own thread.
  reset();
  const self = store.addRequest({ fromName: "Kalraj Virk", fromSlackId: "UKALRAJ01", forName: "Kalraj", what: "get me the report", summary: "Approve the October report", channel: "C1", threadTs: "300.1", messageTs: "300.1" });
  const id3 = self.request?.id ?? self.id ?? self;
  reset();
  const closed = await apiCall("POST", `/api/requests/update?id=${id3}`, { status: "declined", note: "Duplicate" });
  assert.equal(closed.body.request.status, "declined");
  assert.equal(posts().length, 0, "nothing posted for a self-logged request");
  assert.equal(store.pendingNotices().filter((r) => r.id === id3).length, 0, "and nothing left to retry");
  ok("self-logged request: closed quietly, no Slack ping, nothing pending");
}

{
  // "give me a link to the reports" is not a PDF ask: the owner gets the approved report's private link from monthly_report.
  assert.equal(wantsReportPdf("can you give me a link to the reports you gave me earlier?"), false);
  assert.equal(wantsReportPdf("good but I want Link"), false);
  assert.equal(wantsReportPdf("send me the SoFlo report pdf link"), true, "a PDF named outright is still the file");
  assert.equal(wantsReportPdf("pull the SoFlo report"), true);
  ok("a link ask goes to monthly_report's private link, not the PDF again");
}

// ---- Team ---------------------------------------------------------------------------------------------------------------------------
{
  reset();
  assert.equal((await apiCall("PUT", "/api/slack/team", { slackId: "bad", name: "x", role: "team" })).code, 400);
  assert.equal((await apiCall("PUT", "/api/slack/team", { slackId: "UCARLOS01", name: "Carlos", role: "boss" })).code, 400);
  await apiCall("PUT", "/api/slack/team", { slackId: "UCARLOS01", name: "Carlos (SEO)", role: "team" });
  openaiScript = [say("Hi.")];
  await slackPost(mention("hello, which clients do we have?"));
  assert.match(openaiCalls[0].messages[0].content, /Carlos \(SEO\) \(team member\)/, "the Team name wins over the Slack name");
  reset();
  openaiScript = [say("Hi boss.")];
  const ev = { ...mention("hello, which clients do we have?"), event: { ...mention("x").event, user: "UKALRAJ01", text: "<@UBOT00001> hello, which clients do we have?" } };
  await slackPost(ev);
  assert.match(openaiCalls[0].messages[0].content, /Kalraj Virk \(the owner\)/);
  const st = await apiCall("GET", "/api/slack/status");
  assert.equal(st.body.ready, true);
  assert.equal(st.body.team.length, 2);
  assert.ok(!JSON.stringify(st.body).includes(TOKEN) && !JSON.stringify(st.body).includes(SECRET) && !JSON.stringify(st.body).includes(OPENAI), "status never carries a key");
  ok("team: Slack id ↔ name ↔ role; unknown users are team; the status never shows a key");
}

// ---- model selection and model-specific tool requests -------------------------------------------------------------------------------
{
  reset();
  store.setSetting("model", "gpt-6-luna");
  switchDuringTool = () => store.setSetting("model", "gpt-5-nano");
  openaiScript = [callTool("tracked_keywords", { project: "NVS", summary: false }), say("NVS is #3.")];
  await slackPost(mention("where does NVS rank?"));
  assert.ok(openaiCalls.every(r => r.model === "gpt-6-luna"), "a settings change cannot switch models halfway through an answer");
  reset();
  openaiScript = [say("The next answer uses nano.")];
  await slackPost(mention("hello, which clients do we have?"));
  assert.equal(openaiCalls[0].model, "gpt-5-nano", "the next Slack answer uses the new saved selection");
  store.setSetting("model", null);
  const st = (await apiCall("GET", "/api/slack/status")).body;
  assert.equal(st.defaultModel, "gpt-4.1");
  assert.ok(st.models.some((m) => m.id === "gpt-4.1" && m.inPerMillion === 2 && m.outPerMillion === 8), "the picker still lists gpt-4.1 with its price");
  assert.ok(st.models.some((m) => m.id === "gpt-6-luna" && m.inPerMillion === 0.1 && m.outPerMillion === 0.5));
  assert.match(st.models.find((m) => m.id === "gpt-5-nano").notice, /December 11, 2026/);
  assert.ok(!st.models.some((m) => m.id === "gpt-4.1-nano"), "retired model is not offered");
  for (const id of ["gpt-5-nano", "gpt-5-nano-2025-08-07", "gpt-6-luna", "gpt-4.1", "gpt-4.1-2025-04-14", "gpt-4.1-mini"]) {
    reset();
    assert.equal((await apiCall("PUT", "/api/slack/settings", { model: id })).body.model, id);
    openaiScript = [callTool("tracked_keywords", { project: "NVS", summary: false }), say("NVS is #3.")];
    const before = (await spend.status()).openaiUsd;
    await slackPost(mention("where does NVS rank?"));
    assert.equal(openaiCalls.length, 2, `${id}: tool call followed by answer`);
    assert.match(posts()[0].params.text, /#3/);
    for (const req of openaiCalls) {
      assert.equal(req.model, id);
      if (id.startsWith("gpt-5-nano")) {
        assert.equal(req.reasoning_effort, "low");
        assert.ok(!("temperature" in req), "original GPT-5 rejects temperature");
        assert.equal(req.max_completion_tokens, 4096);
      } else if (id === "gpt-6-luna") {
        assert.equal(req.reasoning_effort, "none");
        assert.equal(req.max_completion_tokens, 900);
      } else {
        assert.equal(req.temperature, 0.2);
        assert.ok(!("reasoning_effort" in req), "legacy model request stays compatible");
        assert.equal(req.max_completion_tokens, id.startsWith("gpt-4.1") && !id.includes("mini") ? 1500 : 900, `${id}: output allowance`);
      }
    }
    if (id.startsWith("gpt-5-nano")) assert.ok((await spend.status()).openaiUsd - before >= 2 * 4096 * 0.4 / 1e6, "reserve includes the reasoning/output allowance for both calls");
  }
  assert.ok(Math.abs(costOf("gpt-5-nano", { prompt_tokens: 10_000, completion_tokens: 1_000 }) * 1000 - 0.9) < 1e-12);
  assert.equal(costOf("gpt-6-luna", { prompt_tokens: 10_000, completion_tokens: 1_000 }) * 1000, 1.5);
  assert.equal(costOf("gpt-5-nano-2025-08-07", { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 }), 0.45);
  assert.equal(costOf("gpt-6-luna", { prompt_tokens: 100_000, prompt_tokens_details: { cached_tokens: 50_000 }, completion_tokens: 10_000 }), 0.0105);
  store.setSetting("model", null);
  ok("both models: saved selection, complete tool loop, compatible parameters, pricing, caching, retirement notice, and full output reservation");
}

// ---- the daily AI limit ---------------------------------------------------------------------------------------------------------------
{
  store.setSetting("model", "gpt-4.1-mini"); // Keep this historical spend-limit fixture on its original rates.
  reset();
  const before = (await spend.status()).openaiUsd;
  // A call that turns out dearer than the estimate is settled afterwards: 13M prompt tokens of gpt-4.1-mini = $5.20, over the $5 day.
  openaiScript = [say("Expensive.", { prompt_tokens: 13_000_000, completion_tokens: 800 })];
  await slackPost(mention("big one"));
  const after = (await spend.status()).openaiUsd;
  assert.ok(after - before >= costOf("gpt-4.1-mini", { prompt_tokens: 13_000_000, completion_tokens: 800 }) - 1e-6, "settled from the token counts in OpenAI's answer");
  reset();
  openaiScript = [say("should never be asked")];
  await slackPost(mention("one more please"));
  assert.equal(openaiCalls.length, 0, "limit reached: OpenAI is not called");
  assert.match(posts()[0].params.text, /today's AI allowance/, "a polite reply in the thread");
  const lim = (await spend.status()).limits.find((l) => l.key === "openaiUsd");
  assert.ok(lim && lim.max === 5 && lim.used > 5, "the guard shows the Slack bot limit and its use");
  ok("daily limit: reserved before the call, settled from the token counts, and at the limit the bot stops with a polite reply");
}

// ---- not set up --------------------------------------------------------------------------------------------------------------------------
{
  reset();
  const noKey = createSlackBot({ store, spend, tools, env: { ...env, OPENAI_API_KEY: "" }, fetchImpl, sendJson, log: quiet });
  const ts = String(Math.floor(Date.now() / 1000));
  const raw = JSON.stringify(mention("how are rankings for 407?"));
  const r2 = Readable.from([Buffer.from(raw)]);
  r2.method = "POST";
  r2.headers = { "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${crypto.createHmac("sha256", SECRET).update(`v0:${ts}:${raw}`).digest("hex")}` };
  await noKey.handle(r2, {});
  await noKey.idle();
  assert.equal(openaiCalls.length, 0);
  assert.match(posts()[0].params.text, /not fully set up/);
  ok("no OpenAI key: a plain 'not set up' reply, no call");
}

// ---- prices ---------------------------------------------------------------------------------------------------------------------------
{
  assert.equal(costOf("gpt-4.1-mini", { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 }), MODEL_PRICES["gpt-4.1-mini"].in + MODEL_PRICES["gpt-4.1-mini"].out);
  assert.ok(costOf("some-new-model", { prompt_tokens: 1_000_000 }) >= 5, "an unknown model is priced high");
  ok("pricing: from the model's token counts; an unknown model is priced high");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("slack bot checks passed");
