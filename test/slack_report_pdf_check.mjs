// The Slack bot sends a client's monthly report as a PDF file in the thread (server/slackTools.mjs report_pdf, server/slackBot.mjs uploadFile),
// against a FAKE Slack (with the external upload flow), a FAKE OpenAI and a FAKE PDF maker (Chrome is never launched).
// Covers: approved, draft with the setting on and off, no report, PDF busy, Chrome failed, a missing files:write scope, an upload that fails,
// no token in lastError, links into RankLens hidden from the team and shown to the owner, and the Settings route.
// Run: node test/slack_report_pdf_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot } = await import("../server/slackBot.mjs");
const { createSlackTools, BOT_TOOLS } = await import("../server/slackTools.mjs");
const { createSlackApi } = await import("../server/slackApi.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const OPENAI = "sk-test-openai-key-abcdefghij";

// ---- fakes ---------------------------------------------------------------------------------------------------------------------
const slackCalls = []; // { method, params, contentType }
const uploads = []; // { url, bytes }
const openaiCalls = [];
let openaiScript = [];
let scopeMissing = false;
let uploadUrlStatus = 200;
let completeError = null;
const users = { UCARLOS01: "Carlos Real", UKALRAJ01: "Kalraj Virk", UBOT00001: "RankLens" };
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "slack.com") {
    const method = u.pathname.replace("/api/", "");
    const ct = init.headers?.["content-type"] ?? "";
    let params;
    if (init.method === "POST") params = ct.includes("json") ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body));
    else params = Object.fromEntries(u.searchParams);
    assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
    slackCalls.push({ method, params, contentType: ct });
    if (method === "users.info") return jres({ ok: true, user: { real_name: users[params.user] ?? params.user } });
    if (method === "conversations.replies") return jres({ ok: true, messages: [] });
    if (method === "auth.test") return jres({ ok: true, user_id: "UBOT00001" });
    if (method === "files.getUploadURLExternal") {
      if (scopeMissing) return jres({ ok: false, error: "missing_scope", needed: "files:write" });
      return jres({ ok: true, upload_url: "https://files.slack.test/upload/abc", file_id: "F0001" });
    }
    if (method === "files.completeUploadExternal") return completeError ? jres({ ok: false, error: completeError }) : jres({ ok: true, files: [{ id: "F0001" }] });
    return jres({ ok: true });
  }
  if (u.hostname === "files.slack.test") {
    assert.equal(init.method, "POST");
    assert.equal(init.headers?.authorization, undefined, "the bot token is not sent to the upload address");
    uploads.push({ url, bytes: Buffer.from(init.body) });
    return jres({}, uploadUrlStatus);
  }
  if (u.hostname === "api.openai.com") {
    const body = JSON.parse(init.body);
    openaiCalls.push(body);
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

// The stored reports and the fake PDF maker.
const NOW = Date.parse("2026-11-12T18:00:00Z"); // the last full month is October 2026
const clients = [
  { id: "p-suds", name: "SoFlo Suds", domain: "soflosuds.com" },
  { id: "p-nvs", name: "NVS Customs", domain: "nvscustoms.com" },
];
const stored = {
  "p-suds:2026-10": { status: "approved", builtAt: NOW, approvedAt: NOW, headline: ["Calls up"], share: { path: "/r/tok123" }, report: { client: { name: "SoFlo Suds" } } },
  "p-nvs:2026-10": { status: "draft", builtAt: NOW, headline: ["Clicks up"], share: null, report: { client: { name: "NVS Customs" } } },
};
const readReport = async (c, m) => stored[`${c}:${m}`] ?? null;
let pdfMode = "ok"; // ok | busy | chrome | none
const pdfCalls = [];
const reportPdf = async (c, m) => {
  pdfCalls.push([c, m]);
  if (pdfMode === "busy") throw Object.assign(new Error("Another PDF is being prepared. Try again shortly."), { status: 429 });
  if (pdfMode === "chrome") throw Object.assign(new Error(`Chrome stopped (SIGKILL). Authorization: Bearer ${TOKEN} key ${OPENAI}`), { status: 424, code: "pdf-unavailable" });
  const s = stored[`${c}:${m}`];
  if (!s || pdfMode === "none") throw Object.assign(new Error("Build this report draft first."), { status: 404, code: "not-found" });
  return { bytes: Buffer.from(`%PDF-1.4 fake ${c} ${m}`), stored: s };
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-pdf-"));
const spend = createSpendGuard(dir);
const { store } = await openSlackStore(":memory:");
const handlers = new Map();
const tools = createSlackTools({ handlers, store, baseUrl: "https://ranklens.test", listClients: async () => clients, readReport, reportPdf, pdfRetry: { waitMs: 1 }, now: () => NOW });
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: OPENAI }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });
const api = createSlackApi({ store, bot, sendJson, log: quiet });

let n = 0;
async function ask(text, { user = "UCARLOS01", dm = false } = {}) {
  n++;
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: dm ? { type: "message", channel_type: "im", user, channel: "D1", ts: `1700000${n}.000100`, text } : { type: "app_mention", user, channel: "C1", ts: `1700000${n}.000100`, text: `<@UBOT00001> ${text}` } });
  await tools.jobs().idle(); // jobs v1: the reply is at once; the PDF is made, and posted into the thread, by the job runner
}
const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text).filter((t) => !/^(⏳|📄 Pulling|📈 Checking|💸 Adding|📋 Looking|🗺️ Reading|🔎 Digging|👀 Looking)/.test(String(t))); // the "On it…" line is replaced in real Slack
const allPosts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text);
const reset = () => ((slackCalls.length = 0), (uploads.length = 0), (openaiCalls.length = 0), (openaiScript = []), (pdfCalls.length = 0), (pdfMode = "ok"), (scopeMissing = false), (uploadUrlStatus = 200), (completeError = null));
const toolResult = (i = 1) => openaiCalls[i].messages.findLast((m) => m.role === "tool").content;
const flow = () => slackCalls.map((c) => c.method).filter((m) => m.startsWith("files."));

// ---- approved --------------------------------------------------------------------------------------------------------------------------
{
  reset();
  openaiScript = [callTool("report_pdf", { project: "soflo suds" }), say("It's attached above.")];
  await ask("pull the SoFlo Suds SEO report PDF");
  assert.deepEqual(pdfCalls, [["p-suds", "2026-10"]], "no month → the last full month, October 2026");
  assert.deepEqual(flow(), ["files.getUploadURLExternal", "files.completeUploadExternal"], "Slack's external upload flow, in order");
  const [get, done] = slackCalls.filter((c) => c.method.startsWith("files."));
  assert.equal(get.params.filename, "SoFlo-Suds-October-2026-SEO-Report.pdf");
  assert.equal(get.params.length, String(Buffer.byteLength("%PDF-1.4 fake p-suds 2026-10")));
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].url, "https://files.slack.test/upload/abc");
  assert.equal(uploads[0].bytes.toString(), "%PDF-1.4 fake p-suds 2026-10", "the PDF bytes are what is posted to the upload address");
  assert.deepEqual(JSON.parse(done.params.files), [{ id: "F0001", title: "SoFlo-Suds-October-2026-SEO-Report.pdf" }]);
  assert.equal(done.params.channel_id, "C1");
  assert.match(done.params.thread_ts, /^1700000\d+\.000100$/, "in the thread of the message");
  assert.equal(done.params.initial_comment, "SoFlo Suds, October 2026 report (approved).");
  assert.ok(!/DRAFT/.test(JSON.stringify(slackCalls.filter((c) => c.method.startsWith("files.")))), "an approved report is not marked draft");
  assert.equal(allPosts().length, 1);
  assert.match(allPosts()[0], /^📄 Pulling the report… SoFlo Suds, October 2026\. \(job [0-9a-f]{8}; the stored report is approved, built .* PT/, "the reply is at once: the hold line, what is being made (nobody ahead), its job and the stored report it is made from");
  assert.equal(bot.status().lastError, null);
  ok("approved: an at-once hold line, then the PDF is rendered by the job and uploaded in three steps to the same thread as SoFlo-Suds-October-2026-SEO-Report.pdf, with the approved comment");
}
{
  reset();
  openaiScript = [callTool("report_pdf", { project: "suds", month: "2026-09" }), say("ok")];
  await ask("send me the September report for suds");
  assert.equal(pdfCalls.length, 0, "no report for September: no PDF is made");
  const t = posts().join("\n");
  assert.match(t, /no September 2026 report for SoFlo Suds/i);
  assert.match(t, /logged a request for Kalraj to build it \(#\d+\)/);
  assert.equal(flow().length, 0);
  ok("a month with no report: said plainly, nothing built, a Request for Kalraj is logged");
  const r = store.listRequests({ limit: 5 }).requests.at(0);
  assert.equal(r.client.name, "SoFlo Suds");
  assert.match(r.summary, /Build the September 2026 report/);
}
{
  reset();
  pdfMode = "none"; // the row was there when looked at, then gone
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("ok")];
  await ask("report pdf for suds");
  assert.match(posts().join("\n"), /no October 2026 report/i, "a 404 from the PDF maker is also 'no report'");
  ok("a report that disappears between the look and the print: still 'no report', no crash");
}

// ---- draft, setting on and off ---------------------------------------------------------------------------------------------------
{
  reset();
  openaiScript = [callTool("report_pdf", { project: "nvs" }), say("Sent.")];
  assert.equal(bot.status().sendDraftPdfs, false);
  await ask("can I get the nvs report file?");
  assert.equal(slackCalls.filter(c=>c.method.startsWith('files.')).length,0);
  assert.equal(pdfCalls.length,0);
  assert.match(posts().join(' '),/isn't approved yet, so I can't send it\. I've asked Kalraj to approve it \(#\d+\)/);
  assert.ok(!/Readiness:/.test(posts().join(' ')), 'no readiness list pasted into Slack');
  const firstId = posts().join(' ').match(/#(\d+)/)[1];
  reset();
  openaiScript = [callTool("report_pdf", { project: "nvs" }), say("Sent.")];
  await ask("nvs report pdf please");
  assert.equal(posts().join(' ').match(/#(\d+)/)[1], firstId, 'asking again points at the same open request, no new one');
  ok('unapproved report for the team: one short line, neither rendered nor uploaded; the approve request is logged once');
}
{
  // The owner, who approves, gets the DRAFT PDF itself: in a channel and in a DM alike, with no request logged (2026-11-13: it used to be DM only,
  // and a channel ask logged "I've asked Kalraj to approve it" from Kalraj to Kalraj).
  const requestsBefore = store.listRequests({ limit: 500 }).total;
  for (const dm of [false, true]) {
    reset();
    openaiScript = [callTool("report_pdf", { project: "nvs" }), say("Attached.")];
    await ask("send me the nvs report", { user: "UKALRAJ01", dm });
    const get = slackCalls.find((c) => c.method === "files.getUploadURLExternal");
    assert.ok(get, `the draft PDF is uploaded for the owner (${dm ? "DM" : "channel"})`);
    assert.match(String(get.params.filename), /^DRAFT-/);
    const done = slackCalls.find((c) => c.method === "files.completeUploadExternal");
    assert.equal(done.params.initial_comment, "DRAFT, not approved yet. Do not send to the client.");
    assert.ok(!/asked Kalraj to approve/.test(posts().join(" ")), "the owner is never told a request was made to himself");
  }
  assert.equal(store.listRequests({ limit: 500 }).total, requestsBefore, "no request is logged when the owner asks");
  ok('owner asks for an unapproved report: the DRAFT- PDF with "DRAFT, not approved yet. Do not send to the client." in a channel and in a DM; no request logged');
}
{
  reset();
  const res = {};
  const body = { [Symbol.asyncIterator]: async function* () { yield Buffer.from(JSON.stringify({ sendDraftPdfs: false })); } };
  await api(Object.assign(body, { method: "PUT", headers: {} }), res, new URL("https://x/api/slack/settings"));
  assert.equal(res.code, 200);
  assert.equal(res.body.sendDraftPdfs, false);
  assert.equal(store.setting("model"), null, "saving the draft switch does not touch the AI model");
  openaiScript = [callTool("report_pdf", { project: "nvs" }), say("ok")];
  await ask("nvs report pdf please");
  assert.equal(pdfCalls.length, 0, "a held draft is not even printed");
  assert.equal(flow().length, 0, "and nothing is uploaded");
  const t = posts().join("\n");
  assert.match(t, /isn't approved yet, so I can't send it/);
  assert.match(t, /asked Kalraj to approve it \(#\d+\)/);
  const r = store.listRequests({ limit: 1 }).requests[0];
  assert.match(r.summary, /Approve the October 2026 report for NVS Customs/);
  assert.equal(r.for, "Kalraj");
  // an approved report still goes out with the setting off
  reset();
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("ok")];
  await ask("suds report pdf");
  assert.equal(flow().length, 2, "the setting only holds back drafts");
  ok("draft, setting off (saved through the Settings route): not printed, not sent, 'waiting for Kalraj's approval' and a Request is logged; approved still goes");
  const bad = {};
  await api(Object.assign({ [Symbol.asyncIterator]: async function* () { yield Buffer.from('{"sendDraftPdfs":"no"}'); } }, { method: "PUT", headers: {} }), bad, new URL("https://x/api/slack/settings"));
  assert.equal(bad.code, 400, "only true or false is accepted");
  const on = {};
  await api(Object.assign({ [Symbol.asyncIterator]: async function* () { yield Buffer.from('{"sendDraftPdfs":true}'); } }, { method: "PUT", headers: {} }), on, new URL("https://x/api/slack/settings"));
  assert.equal(on.code, 400);
}

// ---- busy, Chrome failed, missing scope, upload failed --------------------------------------------------------------------------
{
  reset();
  pdfMode = "busy";
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("x")];
  await ask("suds pdf");
  assert.equal(posts().join("\n"), "The PDF maker is busy, try again in a minute.");
  assert.match(bot.status().lastError, /PDF maker was busy/);
  ok("PDF busy (429): a polite 'try again in a minute', logged to lastError, no crash");
}
{
  reset();
  pdfMode = "chrome";
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("x")];
  await ask("suds pdf");
  assert.match(posts().join("\n"), /couldn't make the PDF just now/);
  const err = bot.status().lastError;
  assert.match(err, /could not be made/);
  for (const secret of [TOKEN, OPENAI]) assert.ok(!err.includes(secret) && !posts().join("\n").includes(secret), "no key or token in lastError or in Slack");
  assert.ok(!JSON.stringify(openaiCalls).includes(TOKEN), "nor shown to the AI");
  ok("Chrome failed: a polite reply, the problem kept in lastError with the token and key blanked");
}
{
  reset();
  scopeMissing = true;
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("Sorry, can't.")];
  await ask("suds pdf");
  assert.equal(posts().join("\n"), "I need the files:write permission. Kalraj: add it in the Slack app settings and reinstall.");
  assert.match(bot.status().lastError, /files:write/);
  assert.equal(uploads.length, 0);
  ok("missing files:write: the exact permission message, even though the AI wrote something else");
}
{
  reset();
  uploadUrlStatus = 500;
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("x")];
  await ask("suds pdf");
  assert.match(posts().join("\n"), /couldn't attach it in Slack/);
  assert.match(bot.status().lastError, /upload/i);
  reset();
  completeError = "not_in_channel";
  openaiScript = [callTool("report_pdf", { project: "suds" }), say("x")];
  await ask("suds pdf");
  assert.match(posts().join("\n"), /couldn't attach it in Slack/);
  ok("an upload that fails (bad upload address, or Slack refusing the last step): a polite reply, the problem kept");
}

// ---- links: hidden from the team, shown to the owner -----------------------------------------------------------------------------
{
  reset();
  openaiScript = [callTool("monthly_report", { project: "suds" }), say("ok")];
  await ask("how is the suds report?"); // Carlos Real: not on the Team list → team
  assert.match(openaiCalls[0].messages[0].content, /CANNOT open RankLens/);
  assert.match(openaiCalls[0].messages[0].content, /call report_pdf/);
  const forTeam = toolResult();
  assert.ok(!forTeam.includes("inRankLens") && !forTeam.includes("screen=reports") && !forTeam.includes("ranklens.test/?client"), "no link into the app for the team");
  assert.match(forTeam, /noAppLink/);
  assert.match(forTeam, /report_pdf/);

  reset();
  openaiScript = [callTool("monthly_report", { project: "suds" }), say("ok")];
  await ask("how is the suds report?", { user: "UKALRAJ01" }); // not on the Team list, but first name Kalraj and no owner set → the owner
  assert.match(openaiCalls[0].messages[0].content, /is the owner: you may give a link/);
  const forOwner = toolResult();
  assert.match(forOwner, /https:\/\/ranklens\.test\/\?client=p-suds&screen=reports/, "the owner still gets the link");
  assert.ok(!forOwner.includes("noAppLink"));

  reset();
  store.setTeamMember({ slackId: "UCARLOS01", name: "Carlos Real", role: "owner" });
  store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "team" });
  openaiScript = [callTool("monthly_report", { project: "suds", month: "2026-10" }), say("ok")];
  await ask("suds october report", { user: "UKALRAJ01" }); // now listed as team: Kalraj by name is no longer the owner
  assert.ok(!toolResult().includes("inRankLens"), "a month asked for: still no app link for the team");
  assert.match(openaiCalls[0].messages[0].content, /CANNOT open RankLens/);
  reset();
  openaiScript = [callTool("monthly_report", { project: "suds", month: "2026-10" }), say("ok")];
  await ask("suds october report", { user: "UCARLOS01" }); // the Team list says owner
  assert.match(toolResult(), /inRankLens/);
  ok("links: no RankLens link for team (and the AI is told to offer the PDF); the owner (Team role, or Kalraj by name with no owner set) still gets it");
}

// ---- the tool table --------------------------------------------------------------------------------------------------------------
{
  const t = BOT_TOOLS.find((x) => x.name === "report_pdf");
  assert.ok(t && t.mcp === null && t.pick.join() === "project,month,count", "report_pdf takes a client and a month, or a count for \"any N reports\"");
  assert.ok(!BOT_TOOLS.some((x) => /build|approve|send_report/i.test(x.name)), "there is no tool that builds, approves or sends a report");
  const bare = createSlackTools({ handlers, store, listClients: async () => clients, readReport });
  const r = await bare.run("report_pdf", { project: "suds" }, { fromName: "x", fromSlackId: "U1", text: "x" });
  assert.equal(r.isError, true, "without a PDF maker or an upload the tool says so instead of crashing");
  ok("report_pdf: a client and a month only; no tool builds, approves or sends a report; without its parts it errors politely");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("slack report pdf check: ok");

// ---- live-test fix (2026-11-12): "send the SoFlo Suds report PDF" was logged as a Request; asking for the report file now forces report_pdf ----
{
  const { wantsReportPdf } = await import("../server/slackBot.mjs");
  for (const t of ["send the SoFlo Suds report PDF", "pull the 407 report", "can I get the NVS pdf?", "share october's report for fick's", "need the soflo report"])
    assert.equal(wantsReportPdf(t), true, t);
  for (const t of ["build the soflo report", "approve the 407 report", "what does the nvs report say about clicks?", "how are rankings for 407?", "make a new report for nvs", "Okay, good, now I want to send a short message as well, to the client, So I can share the reports, So yeah give me a short message", "write an email to send the 407 report"])
    assert.equal(wantsReportPdf(t), false, t);
  console.log("  ✓ asking for a report file forces report_pdf; build / approve / questions about a report do not");
}
