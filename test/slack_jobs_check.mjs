// Jobs v1 in Slack (server/slackBot.mjs, server/slackTools.mjs, server/jobs.mjs): a report PDF is a job. Against a FAKE Slack, a FAKE OpenAI and a FAKE
// PDF maker held open by the test (Chrome is never launched, nothing is paid).
// Covers: the reply is at once, with the hold line and "N ahead"; the file is delivered in the same thread when the job ends; the same ask twice makes
// ONE PDF; two threads asking for the same report each get it; the owner/draft rules hold for a joiner; "stop that" (the asker, an owner, not others,
// no AI needed); a restart mid-job re-queues once, tells the thread, and the file is delivered once through the bot after the restart.
// Run: node test/slack_jobs_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot, wantsStop } = await import("../server/slackBot.mjs");
const { createSlackTools } = await import("../server/slackTools.mjs");
const { createJobs } = await import("../server/jobs.mjs");
const { registerPdfJob } = await import("../server/jobKinds.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const NOW = Date.parse("2026-11-12T18:00:00Z"); // the last full month is October 2026
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

const slackCalls = [];
const uploads = [];
let openaiScript = [];
let openaiHang = false;
let hung = 0;
const untilHung = async (n) => { while (hung < n) await new Promise((r) => setTimeout(r, 1)); };
const users = { UCARLOS01: "Carlos Real", UALI00001: "Ali Asghar", UKALRAJ01: "Kalraj Virk", UBOT00001: "RankLens" };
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
    if (method === "files.getUploadURLExternal") return jres({ ok: true, upload_url: "https://files.slack.test/upload/abc", file_id: "F0001" });
    if (method === "files.completeUploadExternal") return jres({ ok: true, files: [{ id: "F0001" }] });
    return jres({ ok: true });
  }
  if (u.hostname === "files.slack.test") { uploads.push(Buffer.from(init.body).toString()); return jres({}); }
  if (u.hostname === "api.openai.com") {
    if (openaiHang) { hung++; return new Promise(() => {}); } // the process dies while the AI is thinking
    const next = openaiScript.shift();
    assert.ok(next, "the AI was called when the test did not expect it (stop that must not need the AI)");
    return jres(next);
  }
  throw new Error(`unexpected call ${url}`);
};
const say = (content) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 50 } });
const callTool = (name, args) => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 600, completion_tokens: 30 } });

const clients = [{ id: "p-suds", name: "SoFlo Suds", domain: "soflosuds.com" }, { id: "p-deco", name: "Deco Tinting", domain: "decotinting.com" }, { id: "p-nvs", name: "NVS Customs", domain: "nvscustoms.com" }];
const stored = {
  "p-suds:2026-10": { status: "approved", builtAt: NOW, approvedAt: NOW, report: { client: { name: "SoFlo Suds" } } },
  "p-deco:2026-10": { status: "approved", builtAt: NOW, approvedAt: NOW, report: { client: { name: "Deco Tinting" } } },
  "p-nvs:2026-10": { status: "draft", builtAt: NOW, report: { client: { name: "NVS Customs" } } },
};
const readReport = async (c, m) => stored[`${c}:${m}`] ?? null;
const gates = new Map(); // client → release()
let held = new Set(); // clients whose PDF the test holds open
const pdfCalls = [];
const makePdf = async (c, m) => {
  pdfCalls.push(c);
  if (held.has(c)) await new Promise((r) => gates.set(c, r));
  return { bytes: Buffer.from(`%PDF fake ${c} ${m}`), stored: stored[`${c}:${m}`] };
};
const release = async (c) => { while (!gates.has(c)) await new Promise((r) => setTimeout(r, 1)); gates.get(c)(); gates.delete(c); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-jobs-"));
const spend = createSpendGuard(dir);
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const handlers = new Map();
const world = async ({ db = new DatabaseSync(":memory:"), instanceId, staleMs, at = NOW } = {}) => {
  const { store } = await openSlackStore(":memory:");
  const jobs = createJobs({ db, now: () => at, log: quiet, instanceId, staleMs });
  registerPdfJob(jobs, { makePdf, waitMs: 1 });
  const tools = createSlackTools({ handlers, store, baseUrl: "https://ranklens.test", listClients: async () => clients, readReport, jobs: () => jobs, now: () => NOW });
  const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: "sk-test-openai-key-abcdefghij" }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW, holdAfterMs: 60_000 });
  return { store, jobs, tools, bot };
};
const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => ({ text: c.params.text, thread: c.params.thread_ts, channel: c.params.channel }));
const files = () => slackCalls.filter((c) => c.method === "files.completeUploadExternal").map((c) => ({ channel: c.params.channel_id, thread: c.params.thread_ts, comment: c.params.initial_comment, name: JSON.parse(c.params.files)[0].title }));
const reset = () => ((slackCalls.length = 0), (uploads.length = 0), (pdfCalls.length = 0), (openaiScript = []), (held = new Set()), gates.clear());
let n = 0;
const ask = async (w, text, { user = "UCARLOS01", channel = "C1", thread, dm = false } = {}) => {
  n++;
  const ts = `1700001${String(n).padStart(2, "0")}.000100`;
  await w.bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: dm ? { type: "message", channel_type: "im", user, channel: "D1", ts, text } : { type: "app_mention", user, channel, ts, ...(thread ? { thread_ts: thread } : {}), text: `<@UBOT00001> ${text}` } });
  return thread ?? ts;
};

// ---- the reply is at once; the file follows in the same thread; N ahead -----------------------------------------------------------------------------
{
  reset();
  const w = await world();
  held = new Set(["p-suds", "p-deco"]);
  openaiScript = [callTool("report_pdf", { project: "soflo" }), say("x"), callTool("report_pdf", { project: "deco" }), say("x")];
  const t1 = await ask(w, "pull the SoFlo Suds report PDF");
  assert.equal(posts().length, 1);
  assert.match(posts()[0].text, /^📄 Pulling the report… SoFlo Suds, October 2026\. \(job [0-9a-f]{8}; the stored report is approved, built .* PT/, "the reply came at once, with nothing ahead, and says which job and which stored report");
  assert.equal(files().length, 0, "the file is not here yet: the maker is still working");
  const t2 = await ask(w, "and the Deco Tinting report pdf", { user: "UALI00001" });
  assert.match(posts().at(-1).text, /^📄 Pulling the report… Deco Tinting, October 2026\. 1 ahead of it\. \(job [0-9a-f]{8}/, "the second report waits for the first: the queue position is said");
  assert.deepEqual(pdfCalls, ["p-suds"], "one PDF at a time: Deco is not started");
  await release("p-suds");
  await release("p-deco");
  await w.jobs.idle();
  assert.deepEqual(pdfCalls, ["p-suds", "p-deco"]);
  const f = files();
  assert.deepEqual(f.map((x) => [x.name, x.thread]), [["SoFlo-Suds-October-2026-SEO-Report.pdf", t1], ["Deco-Tinting-October-2026-SEO-Report.pdf", t2]], "each file lands in the thread that asked, in order");
  assert.equal(f[0].comment, "SoFlo Suds, October 2026 report (approved).");
  ok("the bot answers at once with the hold line (and '1 ahead' when there is a queue); each file follows in its own thread when its job ends");
}

// ---- the same ask twice makes one PDF; two threads get it ------------------------------------------------------------------------------------------
{
  reset();
  const w = await world();
  held = new Set(["p-suds"]);
  openaiScript = [callTool("report_pdf", { project: "soflo" }), say("x"), callTool("report_pdf", { project: "soflo" }), say("x"), callTool("report_pdf", { project: "soflo" }), say("x")];
  const t1 = await ask(w, "pull the soflo report pdf", { channel: "C1" });
  const again = await ask(w, "pull the soflo report pdf", { channel: "C1", thread: t1 });          // the same person, the same thread, again
  const other = await ask(w, "soflo report pdf please", { user: "UALI00001", channel: "C2" });   // someone else, another channel
  assert.match(posts().find((p) => p.thread === t1 && /already on its way/.test(p.text)).text, /SoFlo Suds, October 2026 is already on its way to this thread/);
  assert.match(posts().find((p) => p.channel === "C2").text, /already being made for someone else; it will come to this thread too/);
  assert.equal(w.jobs.list().open.length, 1, "one open job");
  await release("p-suds");
  await w.jobs.idle();
  assert.deepEqual(pdfCalls, ["p-suds"], "ONE PDF was made");
  assert.deepEqual(files().map((x) => `${x.channel}:${x.thread}`).sort(), [`C1:${t1}`, `C2:${other}`].sort(), "the file went once to each thread that asked, none twice");
  assert.equal(uploads.length, 2);
  ok("the same ask twice (or from two threads) makes ONE PDF; each thread that asked gets the file once");
}

// ---- the owner/draft rules hold for a joiner -------------------------------------------------------------------------------------------------------
{
  reset();
  const w = await world();
  held = new Set(["p-nvs"]);
  openaiScript = [callTool("report_pdf", { project: "nvs" }), say("x"), callTool("report_pdf", { project: "nvs" }), say("x")];
  const ownerThread = await ask(w, "send me the nvs report", { user: "UKALRAJ01", channel: "C1" }); // Kalraj (owner): the DRAFT
  const teamThread = await ask(w, "nvs report pdf", { user: "UALI00001", channel: "C2" });        // a team member: held back before any job
  assert.match(posts().find((p) => p.channel === "C2").text, /isn't approved yet, so I can't send it\. I've asked Kalraj to approve it/);
  assert.equal(w.jobs.list().open.length, 1);
  assert.equal(w.jobs.list().open[0].asks.length, 1, "the team member never joined the owner's draft job");
  await release("p-nvs");
  await w.jobs.idle();
  assert.deepEqual(files().map((x) => [x.channel, x.name, x.comment]), [["C1", "DRAFT-NVS-Customs-October-2026-SEO-Report.pdf", "DRAFT, not approved yet. Do not send to the client."]], "only the owner got the DRAFT file");
  ok("the owner/draft rules are unchanged: a draft goes only to the owner, named DRAFT-…; the team's ask is held back and never joins the job");
}

// ---- "stop that" -----------------------------------------------------------------------------------------------------------------------------------
{
  assert.equal(wantsStop("stop that"), true);
  for (const t of ["Stop", "please cancel it", "cancel the report", "okay stop that please!", "stop the pdf"]) assert.equal(wantsStop(t), true, t);
  for (const t of ["don't stop the build of the nvs report", "how do I stop a keyword from tracking", "stop tracking mobile for 407", "cancel the contract with a client, please log it", "what is the stop rate"]) assert.equal(wantsStop(t), false, t);
  reset();
  const w = await world();
  w.store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
  held = new Set(["p-suds", "p-deco"]);
  openaiScript = [callTool("report_pdf", { project: "soflo" }), say("x"), callTool("report_pdf", { project: "deco" }), say("x")];
  const tAli = await ask(w, "soflo report pdf", { user: "UALI00001", channel: "C1" });
  const tBo = await ask(w, "deco report pdf", { user: "UCARLOS01", channel: "C1" }); // queued behind Ali's
  // someone else, in Ali's thread, cannot stop Ali's job
  await ask(w, "stop that", { user: "UCARLOS01", channel: "C1", thread: tAli });
  assert.match(posts().at(-1).text, /was asked by Ali Asghar: only they or Kalraj Virk can stop it/);
  assert.equal(w.jobs.list().open.length, 2, "nothing was stopped");
  // Carlos stops his own queued job (no AI call: openaiScript is empty): at once
  await ask(w, "stop that", { user: "UCARLOS01", channel: "C1", thread: tBo });
  assert.match(posts().at(-1).text, /^Stopped Deco Tinting, October 2026\.$/);
  assert.equal(w.jobs.list().open.length, 1);
  // Ali's job is running: an owner stops it; it ends at the next step boundary and nothing is sent
  await ask(w, "cancel it", { user: "UKALRAJ01", channel: "C1", thread: tAli });
  assert.match(posts().at(-1).text, /^Stopping SoFlo Suds, October 2026 at its next step; it won't be sent\.$/);
  assert.equal(w.jobs.list().open[0].state, "running", "still running until the next step boundary");
  await release("p-suds");
  await w.jobs.idle();
  assert.equal(files().length, 0, "nothing was delivered for a stopped job");
  assert.deepEqual(w.jobs.list({ recent: 5 }).recent.map((j) => j.state).sort(), ["cancelled", "cancelled"]);
  // Ali is told by the notice (an owner stopped her job), Carlos is not told twice
  assert.ok(posts().some((p) => p.channel === "C1" && p.thread === tAli && /^Stopped: SoFlo Suds, October 2026\.$/.test(p.text)), "the asker is told one line when an owner stopped it");
  // nothing running: a plain answer
  await ask(w, "stop that", { user: "UALI00001", channel: "C1", thread: tAli });
  assert.equal(posts().at(-1).text, "I'm not making anything for you right now.");
  ok("'stop that': the asker stops their own job, an owner stops anyone's (at the next step boundary), anyone else is told who can; no AI is used");
}

// ---- a restart mid-job: re-queued once, the thread is told, the file arrives once ------------------------------------------------------------------
{
  reset();
  const file = path.join(dir, "jobs.sqlite");
  held = new Set(["p-suds"]);
  const A = await world({ db: new DatabaseSync(file), instanceId: "process-A", staleMs: 1000 });
  openaiScript = [callTool("report_pdf", { project: "soflo" }), say("x")];
  const t1 = await ask(A, "pull the soflo report pdf");
  assert.deepEqual(files(), []);
  // the process dies (A's PDF is left hanging). The server comes back: a new store, a new bot, the same job list on disk.
  held = new Set();
  const B = await world({ db: new DatabaseSync(file), instanceId: "process-B", staleMs: -1 }); // staleMs -1: this process sees A's heartbeat as already stale
  B.bot.start();
  B.jobs.start();
  await B.jobs.idle();
  assert.deepEqual(files().map((x) => `${x.channel}:${x.thread}:${x.name}`), [`C1:${t1}:SoFlo-Suds-October-2026-SEO-Report.pdf`], "delivered once, into the original thread, by the bot after the restart");
  assert.ok(posts().some((p) => p.thread === t1 && /I restarted while making SoFlo Suds, October 2026\. It's back in the queue/.test(p.text)), "the thread is told");
  assert.equal(B.jobs.list({ recent: 3 }).recent[0].attempts, 1);
  // the old process wakes up: it must not post a second copy
  await release("p-suds");
  await A.jobs.idle();
  assert.equal(files().length, 1, "no second copy from the old process");
  B.bot.stop();
  ok("a restart mid-job: re-queued once, the thread is told, the file is delivered once (through the bot after the restart), no second copy");
}

// ---- a message being answered is a job too (this replaces slack_pending) --------------------------------------------------------------------------------
{
  const SECRET = "s";
  const signed = (world_, payload) => {
    const raw = JSON.stringify(payload);
    const ts = String(Math.floor(NOW / 1000));
    const req = { [Symbol.asyncIterator]: async function* () { yield Buffer.from(raw); }, method: "POST", headers: { "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${crypto.createHmac("sha256", SECRET).update(`v0:${ts}:${raw}`).digest("hex")}` } };
    return world_.bot.handle(req, {});
  };
  const event = (ts, id) => ({ type: "event_callback", event_id: id, authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user: "UCARLOS01", channel: "C7", ts, text: "<@UBOT00001> can you explain what a citation is?" } });
  const answeredFor = (thread) => posts().filter((p) => p.thread === thread && !/^(⏳|📄|🔎|👀)/.test(p.text));

  // restart while the AI is thinking: re-queued, answered once
  reset();
  const file = path.join(dir, "answers.sqlite");
  const A = await world({ db: new DatabaseSync(file), instanceId: "process-A" });
  openaiHang = true;
  hung = 0;
  await signed(A, event("1700009.000100", "Ev1"));
  await untilHung(1);
  assert.equal(A.jobs.list().open.length, 0, "a message being answered is bookkeeping: it is not in the job lists");
  assert.equal(new DatabaseSync(file).prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'slack_answer' AND state = 'running'").get().n, 1, "…but it is a job row, running");
  openaiHang = false;
  openaiScript = [say("Two are approved.")];
  const B = await world({ db: new DatabaseSync(file), instanceId: "process-B", staleMs: -1 });
  B.bot.start(); B.jobs.start();
  await B.bot.idle(); await B.jobs.idle();
  assert.deepEqual(answeredFor("1700009.000100").map((p) => p.text), ["Two are approved."], "answered once, in the thread, after the restart");
  const row = new DatabaseSync(file).prepare("SELECT state, attempts, params FROM jobs WHERE kind = 'slack_answer'").get();
  assert.deepEqual([row.state, row.attempts, row.params], ["done", 1, null], "re-queued once, done, and the message text is not kept");
  // Slack sends the same event again: it joins nothing new and answers nothing twice
  openaiScript = [];
  await signed(B, event("1700009.000100", "Ev1-again"));
  await B.bot.idle();
  assert.equal(answeredFor("1700009.000100").length, 1, "no second answer");

  // too old to resume: the person is told to ask again, nothing is answered
  reset();
  const file2 = path.join(dir, "answers2.sqlite");
  const A2 = await world({ db: new DatabaseSync(file2), instanceId: "process-A2" });
  openaiHang = true;
  hung = 0;
  await signed(A2, event("1700010.000100", "Ev2"));
  await untilHung(1);
  openaiHang = false;
  const B2 = await world({ db: new DatabaseSync(file2), instanceId: "process-B2", staleMs: -1, at: NOW + 16 * 60_000 });
  B2.bot.start(); B2.jobs.start();
  await B2.bot.idle(); await B2.jobs.idle();
  assert.deepEqual(answeredFor("1700010.000100").map((p) => p.text), ["Sorry, I restarted while I was working on this. Please ask me again."]);
  assert.equal(openaiScript.length, 0);
  B.bot.stop(); B2.bot.stop();
  ok("a message being answered is a job (replacing slack_pending): a restart re-queues a recent one once and it is answered once; an old one gets the 'ask me again' line; it is never listed");
}

// ---- the server's real start-up order: the runner starts BEFORE the bot attaches ----------------------------------------------------------------------
// (index.mjs: the job list exists, the runner looks at what a restart left behind, and only then does the bot register its answer kind and listen.)
{
  reset();
  const file = path.join(dir, "order.sqlite");
  const SECRET = "s";
  const signed = (w, payload) => {
    const raw = JSON.stringify(payload);
    const ts = String(Math.floor(NOW / 1000));
    return w.bot.handle({ [Symbol.asyncIterator]: async function* () { yield Buffer.from(raw); }, method: "POST", headers: { "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${crypto.createHmac("sha256", SECRET).update(`v0:${ts}:${raw}`).digest("hex")}` } }, {});
  };
  const event = (ts, id, text) => ({ type: "event_callback", event_id: id, authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user: "UCARLOS01", channel: "C8", ts, text: `<@UBOT00001> ${text}` } });
  // the old process: a recent answer, an old answer (16 minutes before the restart) and a PDF are all cut off
  const old = await world({ db: new DatabaseSync(file), instanceId: "process-old", at: NOW - 16 * 60_000 });
  openaiHang = true; hung = 0;
  await signed(old, event("1700020.000100", "EvOld", "can you explain what a citation is?"));
  await untilHung(1);
  const recent = await world({ db: new DatabaseSync(file), instanceId: "process-recent", staleMs: 10 * 3600_000 }); // (a long stale limit: this world is the process that dies, it must not recover the old one)
  hung = 0;
  await signed(recent, event("1700021.000100", "EvRecent", "can you explain what a backlink is?"));
  await untilHung(1);
  held = new Set(["p-suds"]);
  openaiHang = false;
  openaiScript = [callTool("report_pdf", { project: "soflo" }), say("x")];
  const pdfThread = await ask(recent, "pull the soflo report pdf", { channel: "C8" });
  assert.equal(new DatabaseSync(file).prepare("SELECT COUNT(*) AS n FROM jobs WHERE state = 'running'").get().n, 3, "three jobs were running when the process died");
  // the new process: the runner starts first (the bot is NOT attached yet)…
  held = new Set();
  const fresh = await world({ db: new DatabaseSync(file), instanceId: "process-fresh", staleMs: -1 });
  fresh.jobs.start();
  const rows = () => new DatabaseSync(file).prepare("SELECT kind, state, attempts FROM jobs ORDER BY created_at, rowid").all().map((r) => `${r.kind}:${r.state}:${r.attempts}`);
  assert.ok(!rows().some((r) => r.startsWith("slack_answer:failed")), "an answer whose kind nobody has registered yet is not failed as 'may have cost money'");
  assert.deepEqual(rows().filter((r) => r.startsWith("slack_answer")), ["slack_answer:running:0", "slack_answer:running:0"], "…it waits for its owner");
  // …then the bot attaches (index.mjs calls attachJobs before svc.start(); in this order it is after)
  openaiScript = [say("A backlink is a link from another site.")];
  fresh.bot.attachJobs();
  await fresh.bot.idle(); await fresh.jobs.idle();
  const said = (thread) => posts().filter((p) => p.thread === thread && !/^(⏳|📄|🔎|👀)/.test(p.text)).map((p) => p.text);
  assert.deepEqual(said("1700021.000100"), ["A backlink is a link from another site."], "the recent answer was re-queued and answered once");
  assert.deepEqual(said("1700020.000100"), ["Sorry, I restarted while I was working on this. Please ask me again."], "the old one is told to ask again");
  assert.ok(posts().some((p) => p.thread === pdfThread && /I restarted while making SoFlo Suds, October 2026\. It's back in the queue/.test(p.text)), "the PDF's thread is told (the note was waiting for the bot)");
  assert.deepEqual(files().map((x) => `${x.channel}:${x.thread}`), [`C8:${pdfThread}`], "and gets the file once");
  assert.equal(openaiScript.length, 0, "the old answer was not answered by the AI");
  const final = rows();
  assert.deepEqual(final.filter((r) => r.startsWith("pdf")), ["pdf:done:1"]);
  // attaching again (the first sweep, the next event) changes nothing and says nothing twice
  const before = posts().length;
  fresh.bot.attachJobs(); await fresh.jobs.idle();
  assert.equal(posts().length, before);
  fresh.bot.stop();
  ok("real start-up order (runner first, bot after): a recent answer is re-queued and answered once, an old one gets 'ask me again', the PDF's thread is told and gets the file once");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("slack_jobs_check: all passed");
process.exit(0);
