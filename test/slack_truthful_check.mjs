// Bot v2: truthful, auditable answers (server/slackTrace.mjs, slackBot.mjs, slackTools.mjs, slackWorkflow.mjs, slackStore.mjs), against a FAKE Slack, a FAKE
// OpenAI and a FAKE report store (Chrome is never launched, nothing is paid).
// Covers: the Fick's case (a refresh with no data change says "nothing changed" and quotes the stored build time; "are you sure" re-reads the stored state
// and does not run the build again); a changed build says before → after; a failed build and an approved report are said plainly; a claimed action with
// no tool result of this turn can never be posted (nudged once, then replaced); a backed claim and a plain data answer are not caught; every message has
// a trace (asker, question, each tool call with its proof, the answer) written as it happens; the owner's "what did you do?" is read from it (no AI), the
// team's is refused; "Checked:" is added in code from the tools that ran; the trace table is insert-only and reads show 90 days.
// Run: node test/slack_truthful_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot } = await import("../server/slackBot.mjs");
const { createSlackTools } = await import("../server/slackTools.mjs");
const { createSlackWorkflow } = await import("../server/slackWorkflow.mjs");
const { createJobs } = await import("../server/jobs.mjs");
const { registerPdfJob } = await import("../server/jobKinds.mjs");
const { findUnbackedClaim, wantsRecheck, wantsTrace, whenPt, NO_ACTION_LINE, checkedLine, withChecked } = await import("../server/slackTrace.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const NOW = Date.parse("2026-11-15T20:00:00Z"); // the last full month is October 2026
const BUILT = Date.parse("2026-11-15T13:11:00Z"); // Sun 15 Nov, 5:11 AM Pacific
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// ---- words ---------------------------------------------------------------------------------------------------------------------------
assert.equal(whenPt(BUILT), "Sun 15 Nov 5:11 AM PT");
assert.equal(whenPt(null), "an unknown time");
for (const t of ["are you sure?", "Okay, but are you sure you have refreshed/rebuilt the report?", "did you really refresh it", "you sure", "Is that really true?"]) assert.equal(wantsRecheck(t), true, t);
for (const t of ["refresh the report", "how is Fick's doing", "double check the rankings for nvs", "which clients do we have"]) assert.equal(wantsRecheck(t), false, t);
for (const t of ["what did you do?", "What did you do in this thread", "which tools did you use", "show me your steps", "give me your trace"]) assert.equal(wantsTrace(t), true, t);
for (const t of ["what should Naveed do?", "what did we finish this month", "how did NVS do", "how did you get that number?"]) assert.equal(wantsTrace(t), false, t);
ok("words: build time in Pacific; 'are you sure' and 'what did you do' are recognised, ordinary questions are not");

// ---- the claim guard (pure) -----------------------------------------------------------------------------------------------------------
{
  const said = ["I've refreshed the report.", "I rebuilt Fick's Detailing for October.", "The refreshed draft report is attached above.", "The PDF is attached.", "The refreshed draft is attached above.", "I sent the PDF to this thread.", "I've logged it for Kalraj.", "I marked it done.", "The report has been rebuilt."];
  for (const t of said) assert.ok(findUnbackedClaim(t, []), `a claim with no proof is caught: ${t}`);
  const benign = ["Fick's is #3 for tint fresno (checked 14 Nov 2026).", "The stored draft was built Sun 15 Nov 5:11 AM PT (61 builds).", "Tracked 12 keywords; 4 moved up.", "The October report is a draft, not approved.", "I don't have a report for that month.", "Kalraj logs requests in RankLens.", "Last refreshed data: Search Console through 13 Nov.", "5 tasks were marked done this month: 3 citations and 2 titles.", "Request #12 was logged on 14 Nov by Ali and is still new.", "The October report was sent to Ali on 3 Nov.", "Checked: the work plan", "Naveed closed 4 tasks last week.", "Your PDF was posted in the thread above by RankLens at 5 AM."];
  for (const t of benign) assert.equal(findUnbackedClaim(t, []), null, `a data answer is not caught: ${t}`);
  assert.equal(findUnbackedClaim("I've refreshed the report.", [{ action: "refresh_report", happened: true }]), null, "backed by a refresh that happened");
  assert.ok(findUnbackedClaim("I've refreshed the report.", [{ action: "refresh_report", happened: false }]), "a refresh that did NOT happen backs nothing");
  assert.ok(findUnbackedClaim("I've refreshed the report.", [{ action: "report_pdf", happened: true }]), "another action does not back it");
  assert.equal(checkedLine(["tracked_keywords", "rank_positions", "tracked_keywords"]), "Checked: tracked keywords, rank positions");
  assert.equal(checkedLine(["log_request"]), null);
  assert.equal(withChecked("NVS is #3.\n\nChecked: my memory", ["rank_positions"]), "NVS is #3.\n\nChecked: rank positions", "the AI's own line is replaced by the real one");
  ok("claim guard: first-person action claims need a proof that happened; data answers, dates and quotes are not caught");
}

// ---- a world: fake Slack, fake OpenAI, a stateful report ------------------------------------------------------------------------------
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
    if (method === "files.getUploadURLExternal") return jres({ ok: true, upload_url: "https://files.slack.test/upload/abc", file_id: "F0001" });
    if (method === "files.completeUploadExternal") return jres({ ok: true, files: [{ id: "F0001" }] });
    return jres({ ok: true });
  }
  if (u.hostname === "files.slack.test") return jres({});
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

const clients = [{ id: "p-ficks", name: "Fick's Detailing", domain: "ficksdetailing.com" }];
let report = { status: "draft", builtAt: BUILT, builds: 61, report: { client: { name: "Fick's Detailing" } } };
let buildCalls = 0;
let nextData = null; // set to make the next build change the draft
let buildFails = null;
const readReport = async (c, m) => (c === "p-ficks" && m === "2026-10" ? report : null);
const buildReport = async () => {
  buildCalls++;
  if (buildFails) throw Object.assign(new Error(buildFails), { status: 422 });
  if (report.status === "approved") throw Object.assign(new Error("locked"), { status: 409 });
  if (nextData) report = { ...report, builtAt: nextData, builds: report.builds + 1 }; // an unchanged build leaves the stored draft exactly as it was
  nextData = null;
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-truth-"));
const spend = createSpendGuard(dir);
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
let clock = NOW;
const { store } = await openSlackStore(":memory:", { now: () => clock });
store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
store.setTeamMember({ slackId: "UALI00001", name: "Ali Asghar", role: "team", does: "clients and team" });
const jobs = createJobs({ db: store.db, now: () => NOW, log: quiet });
registerPdfJob(jobs, { makePdf: async (c, m) => ({ bytes: Buffer.from(`%PDF ${c} ${m}`), stored: await readReport(c, m) }), waitMs: 1 });
const handlers = new Map([["list_tracked_keywords", async () => ({ content: [{ type: "text", text: JSON.stringify({ project: { name: "Fick's Detailing" }, keywords: [{ keyword: "tint fresno", desktop: 3 }] }) }] })]]);
const workflow = createSlackWorkflow({ store, listClients: async () => clients, readClient: async () => ({}), readReport, buildReport, makePdf: async () => Buffer.from("%PDF"), now: () => NOW });
const tools = createSlackTools({ handlers, store, workflow, baseUrl: "https://ranklens.test", listClients: async () => clients, readReport, jobs: () => jobs, now: () => NOW });
const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: "sk-test-openai-key-abcdefghij" }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });

const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text);
const reset = () => ((slackCalls.length = 0), (openaiCalls.length = 0), (openaiScript = []));
let n = 0;
const ask = async (text, { user = "UKALRAJ01", thread } = {}) => {
  n++;
  const ts = `1700002${String(n).padStart(2, "0")}.000100`;
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user, channel: "C1", ts, text: `<@UBOT00001> ${text}`, ...(thread ? { thread_ts: thread } : {}) } });
  await bot.idle();
  return thread ?? ts;
};

// ---- the Fick's case -----------------------------------------------------------------------------------------------------------------
let thread;
{
  reset();
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("Done! I refreshed the report and attached the PDF. It's all fresh.")];
  thread = await ask("OCT, Fick's Detailing Refresh");
  assert.equal(buildCalls, 1, "the build ran");
  assert.equal(report.builtAt, BUILT, "…and the stored draft did not move");
  const text = posts().at(-1);
  assert.match(text, /I rebuilt Fick's Detailing October 2026: nothing in its data changed since Sun 15 Nov 5:11 AM PT, so it's the same draft \(built 61 times\)\./);
  assert.doesNotMatch(text, /refreshed the report and attached/, "the AI's own cheerful claim never went out: the tool's exactReply did");
  assert.match(text, /job [0-9a-f]{8}/, "the PDF is a job with an id, not 'attached'");
  const t = store.traces({ channel: "C1", threadTs: thread }).traces;
  assert.equal(t.length, 1);
  assert.equal(t[0].asker.name, "Kalraj Virk");
  assert.equal(t[0].asker.isOwner, true);
  assert.equal(t[0].question, "OCT, Fick's Detailing Refresh");
  const call = t[0].tools.find((x) => x.name === "refresh_report");
  assert.ok(call, "the refresh_report call is in the trace");
  assert.equal(call.outcome, "done, nothing changed");
  assert.equal(call.proof.changed, false);
  assert.equal(call.proof.before.builtAt, BUILT);
  assert.equal(call.proof.after.builtAt, BUILT);
  assert.equal(call.proof.after.builds, 61);
  assert.match(call.args, /project=/);
  assert.ok(Number.isFinite(call.ms));
  assert.equal(t[0].answer.outcome, "answered");
  assert.match(t[0].answer.text, /^I rebuilt Fick's Detailing October 2026/);
  assert.ok(t[0].tools.some((x) => x.name === "claim_guard") === false);
  ok("Fick's: a refresh with no data change says 'nothing changed' and quotes the stored build time and count; the AI's own claim is not what is posted; the trace has it");
}
{
  // "Okay, but are you sure…?" — the stored state is read again, the build is NOT run again, and the same words are not repeated.
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("Yes sir, I'm sure, it's refreshed.")];
  await ask("Okay, but are you sure you have refreshed/rebuilt the report?", { thread });
  assert.equal(buildCalls, 1, "a re-check never runs the build again");
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "recheck_last_action" } }, "'are you sure' forces the re-read, ahead of the 'refresh … report' rule");
  const text = posts().at(-1);
  assert.match(text, /Checking the stored report now: Fick's Detailing October 2026 is draft, built Sun 15 Nov 5:11 AM PT \(built 61 times\)\./);
  assert.match(text, /rebuilt the draft and nothing in its data had changed, so the draft was the same/);
  assert.doesNotMatch(text, /Yes sir, I'm sure/);
  ok("'are you sure': the stored state is read again (build time and count quoted), the build does not run again, the AI's 'yes' is not posted");
}
{
  // The draft moved (the schedule rebuilt it): the re-check says so.
  report = { ...report, builtAt: BUILT + 3 * 3600_000, builds: 62 };
  reset();
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("x")];
  const t2 = await ask("refresh the October report for Fick's", {});
  assert.match(posts().at(-1), /nothing in its data changed since Sun 15 Nov 8:11 AM PT, so it's the same draft \(built 62 times\)/);
  report = { ...report, builtAt: BUILT + 5 * 3600_000, builds: 63 };
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("x")];
  await ask("are you sure?", { thread: t2 });
  assert.match(posts().at(-1), /built Sun 15 Nov 10:11 AM PT \(built 63 times\)/);
  assert.match(posts().at(-1), /It has been rebuilt again since then/);
  ok("'are you sure' after the draft moved: the NEW stored build time is quoted and the move is said");
}
{
  // Data changed: before → after.
  reset();
  nextData = BUILT + 9 * 3600_000;
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("x")];
  await ask("refresh Fick's October report");
  const text = posts().at(-1);
  assert.match(text, /I rebuilt Fick's Detailing October 2026 just now: its data changed, so this is a new draft, built Sun 15 Nov 2:11 PM PT \(built 64 times\) \(it was built Sun 15 Nov 10:11 AM PT \(built 63 times\)\)\./);
  const row = store.traces({ tool: "refresh_report" }).traces[0].tools.find((x) => x.name === "refresh_report");
  assert.equal(row.proof.changed, true);
  assert.equal(row.outcome, "done, changed");
  ok("a build that changed the draft says before → after (time and count) and the proof says changed: true");
}
{
  // A failed build and an approved (locked) report.
  reset();
  buildFails = "This report was not saved: a line in it names the agency.";
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("Refreshed!")];
  await ask("refresh Fick's October report");
  assert.match(posts().at(-1), /I tried to rebuild Fick's Detailing October 2026 but it did not finish: This report was not saved.* Nothing changed: built Sun 15 Nov 2:11 PM PT \(built 64 times\)\./);
  assert.doesNotMatch(posts().join(" "), /PDF/, "no PDF is queued after a failed build");
  assert.equal(store.traces({ tool: "refresh_report" }).traces[0].tools.find((x) => x.name === "refresh_report").proof.happened, false);
  buildFails = null;
  const draft = report;
  report = { ...report, status: "approved", approvedAt: BUILT };
  reset();
  const calls0 = buildCalls;
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("Refreshed!")];
  await ask("refresh Fick's October report");
  assert.match(posts().at(-1), /I did not rebuild Fick's Detailing October 2026: it is approved and locked \(approved Sun 15 Nov 5:11 AM PT\)/);
  assert.equal(buildCalls, calls0, "an approved report is never built");
  report = draft;
  ok("a failed build and an approved report are said plainly, with what is stored; nothing is queued, nothing is built");
}

{
  // A SECOND "are you sure?" in a row is about the same action, not about the first re-check.
  report = { ...report, builtAt: BUILT, builds: 61 };
  reset();
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("x")];
  const t3 = await ask("refresh the Fick's October report", {});
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("x")];
  await ask("are you sure?", { thread: t3 });
  assert.match(posts().at(-1), /Checking the stored report now/);
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("x")];
  await ask("really sure? are you certain?", { thread: t3 });
  assert.match(posts().at(-1), /Checking the stored report now: Fick's Detailing October 2026 is draft, built Sun 15 Nov 5:11 AM PT \(built 61 times\)/, "the second re-check still finds the action, not 'no action of mine'");
  assert.doesNotMatch(posts().at(-1), /did not run a refresh/);
  ok("a second 'are you sure' in a row re-checks the same action");
}
{
  // A top-level direct message is its own thread: "are you sure?" there looks at the DM's last answer.
  reset();
  const dm = async (text) => {
    n++;
    const ts = `1700003${String(n).padStart(2, "0")}.000100`;
    await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "message", channel_type: "im", user: "UKALRAJ01", channel: "D1", ts, text } });
    await bot.idle();
  };
  openaiScript = [callTool("refresh_report", { project: "Fick's Detailing", month: "2026-10" }), say("x")];
  await dm("refresh the Fick's October report");
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("x")];
  await dm("are you sure you did it?");
  assert.match(posts().at(-1), /Checking the stored report now: Fick's Detailing October 2026 is draft/);
  assert.match(posts().at(-1), /rebuilt the draft and nothing in its data had changed/);
  reset();
  await dm("what did you do?");
  assert.match(posts().at(-1), /refresh_report/, "'what did you do?' in a top-level DM reads the DM's recent answers");
  ok("a top-level DM: 'are you sure' and 'what did you do' read the DM's last answers, not an empty thread");
}

// ---- a claimed action with no tool result cannot be posted -----------------------------------------------------------------------------
{
  reset();
  openaiScript = [say("Yes sir! I've refreshed the report and attached the PDF."), say("Absolutely, I rebuilt it and the PDF is attached above.")];
  await ask("is the Fick's report ready?");
  assert.equal(posts().at(-1), NO_ACTION_LINE, "the second claim is replaced");
  assert.equal(openaiCalls.length, 2, "the AI got one chance to correct itself");
  assert.equal(openaiCalls[1].messages.at(-1).role, "system");
  assert.match(openaiCalls[1].messages.at(-1).content, /no tool result in THIS turn/);
  const tr = store.traces({ limit: 1 }).traces[0];
  assert.equal(tr.answer.outcome, "claim-blocked");
  assert.ok(tr.tools.some((x) => x.name === "claim_guard" && x.outcome === "blocked"));
  assert.doesNotMatch(posts().join(" "), /I've refreshed|attached above/);

  reset();
  openaiScript = [say("I've refreshed the report."), say("Sorry: I haven't run anything. The stored October draft is not approved yet.")];
  await ask("did the Fick's report get refreshed?");
  assert.equal(posts().at(-1), "Sorry: I haven't run anything. The stored October draft is not approved yet.", "an honest second try goes out");

  reset();
  openaiScript = [callTool("tracked_keywords", { project: "Fick's" }), say("Fick's is #3 for tint fresno (desktop).\n\nChecked: my gut")];
  await ask("where does Fick's rank for tint fresno?");
  assert.equal(posts().at(-1), "Fick's is #3 for tint fresno (desktop).\n\nChecked: tracked keywords", "a data answer is not caught, and 'Checked:' is added in code from the tools that ran");
  ok("a claim with no tool result of this turn never goes out (one nudge, then replaced); an honest correction and a data answer do; 'Checked:' comes from the tools that ran");
}

// ---- the trace: "what did you do?" ------------------------------------------------------------------------------------------------------
{
  reset();
  await ask("what did you do?", { thread });
  assert.equal(openaiCalls.length, 0, "the owner's trace answer is written from the log: no AI call");
  const text = posts().at(-1);
  assert.match(text, /This is what I did in this thread, from my log \(2 messages\)/);
  assert.match(text, /Kalraj Virk, Sun 15 Nov 12:00 PM PT: "OCT, Fick's Detailing Refresh"/);
  assert.match(text, /refresh_report \(.*project=.*\) → done, nothing changed: I rebuilt Fick's Detailing October 2026: nothing in its data changed since Sun 15 Nov 5:11 AM PT/);
  assert.match(text, /recheck_last_action → ok/);
  assert.match(text, /↳ answer \(answered\)/);
  assert.doesNotMatch(text, /https?:\/\//, "no link in the trace answer");

  reset();
  await ask("what did you do?", { thread, user: "UALI00001" });
  assert.equal(openaiCalls.length, 0);
  assert.match(posts().at(-1), /I only show my log to Kalraj/, "the team does not get the trace");
  const last = store.traces({ limit: 2 }).traces;
  assert.equal(last[0].answer.outcome, "refused");
  assert.equal(last[1].answer.outcome, "trace");
  ok("owner: 'what did you do?' is answered from the thread's trace (no AI); the team is refused; both are traced");
}

// ---- the trace table: insert-only, 90 days, no secrets -----------------------------------------------------------------------------------
{
  const src = fs.readFileSync(new URL("../server/slackStore.mjs", import.meta.url), "utf8");
  assert.ok(!/DELETE\s+FROM\s+slack_trace/i.test(src) && !/UPDATE\s+slack_trace/i.test(src), "no code deletes or updates a trace row");
  const { store: s2 } = await openSlackStore(":memory:", { now: () => clock });
  clock = NOW - 100 * 86400_000;
  const old = s2.beginTrace({ channel: "C9", threadTs: "1.1", messageTs: "1.1", askerId: "U1", askerName: "Ali", isOwner: false, question: "an old question xox" + "b-secret-token-1234567890 and sk-" + "abcdefghijklmnop" });
  s2.addTraceStep(old, { kind: "answer", detail: "old answer", outcome: "answered" });
  clock = NOW - 80 * 86400_000;
  const recent = s2.beginTrace({ channel: "C9", threadTs: "2.1", messageTs: "2.1", askerId: "U1", askerName: "Ali", isOwner: false, question: "x".repeat(500) });
  clock = NOW;
  const shown = s2.traces({});
  assert.deepEqual(shown.traces.map((t) => t.id), [recent], "reads show the last 90 days: the 100-day-old row is not shown");
  assert.equal(s2.db.prepare("SELECT count(*) AS n FROM slack_trace").get().n, 2, "…and it is still in the table: nothing is deleted");
  assert.equal(shown.traces[0].question.length, 200, "the question is kept to its first 200 characters");
  assert.equal(s2.traces({ days: 365 }).traces.length, 1, "asking for more days cannot go past 90");
  const raw = s2.db.prepare("SELECT question FROM slack_trace WHERE id = ?").get(old).question;
  assert.ok(!/xoxb-secret|sk-abcdefgh/.test(raw), "a key or token in a question is blanked before it is stored");
  assert.throws(() => s2.addTraceStep(recent, { kind: "other" }), /tool call or an answer/);
  ok("trace table: insert-only (no DELETE or UPDATE anywhere), reads show 90 days, the question is cut to 200 characters, secrets are blanked");
}

console.log("slack_truthful_check: all passed");
