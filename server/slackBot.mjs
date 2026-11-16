// ---------------------------------------------------------------------------
// The RankLens Slack bot (docs/SLACK-BOT.md). The team tags @RankLens, or writes to it in a direct message, to ask for data. The AI (OpenAI,
// through the Chat Completions API with tool calling) answers from RankLens's own stored data using a few READ-ONLY tools run inside this
// server (slackTools.mjs). When someone asks for a change or an action, nothing is changed: the bot logs a Request for Kalraj
// (slackStore.mjs, the Requests screen) and tells them its number. When Kalraj marks the request done or declined, the bot says so in the
// thread it was asked in.
//
//   POST /api/slack/events   Slack's Events API. PUBLIC (no RankLens sign-in: Slack cannot sign in), so every request is checked against the
//                            app's signing secret over the RAW body and the timestamp (5 minutes), or refused. Slack's url_verification
//                            challenge is answered; every other event is acknowledged at once (Slack gives 3 seconds) and worked on after.
//                            Unseen retries are processed normally; repeated event ids are handled once. Messages
//                            from bots, and the bot's own, are ignored.
//
// HARD RULES (they hold in the code, not only in the prompt):
//   - the AI has no paid, connection, approval, client-delivery or delete tool; only explicit own website/content work may close;
//   - every AI call is reserved against its own daily dollar limit (the spend guard's openaiUsd) BEFORE it is made, and a refused one gets a
//     polite reply in Slack; the cost is then settled from the token counts in OpenAI's answer;
//   - no key, token or secret is logged, returned or put in a Slack message;
//   - the one file it sends is a stored monthly report's PDF (the report_pdf tool), into the thread it was asked in; unapproved reports are held back with readiness blockers.
// ---------------------------------------------------------------------------

import {AsyncLocalStorage} from "node:async_hooks";
import {beforeAbort,deadline} from "./slackDeadline.mjs";
import {settingsFor} from "./slackScheduler.mjs";
import {safeText} from "./slackWorkflow.mjs";
import crypto from "node:crypto";
import { monthContext, REPORT_HOLD } from "./slackTools.mjs";
import { sweetReply, sweetEmoji } from "./slackLove.mjs";
import { NO_ACTION_LINE, claimNudge, findUnbackedClaim, formatTrace, shortArgs, toolOutcome, wantsAllRanks, wantsLogDone, wantsMissing, wantsRecheck, wantsReportRefresh, wantsTrace, withChecked, checkedLine } from "./slackTrace.mjs";

/** Kalraj chose gpt-4.1 (2026-11-15): it follows tool instructions and writes fuller, checked answers. A model saved in Settings still wins over this. */
export const DEFAULT_MODEL = "gpt-4.1";
/** The models the Settings page offers (any other model id can be typed). US dollars per million tokens: input, output. */
export const MODEL_PRICES = {
  "gpt-6-luna": { in: 0.1, out: 0.5, cachedIn: 0.01 },
  "gpt-5-nano": { in: 0.05, out: 0.4, cachedIn: 0.005 },
  "gpt-4.1-mini": { in: 0.4, out: 1.6, cachedIn: 0.1 },
  "gpt-4.1": { in: 2, out: 8, cachedIn: 0.5 },
  "gpt-4.1-nano": { in: 0.1, out: 0.4, cachedIn: 0.025 },
  "gpt-4o-mini": { in: 0.15, out: 0.6, cachedIn: 0.075 },
  "gpt-4o": { in: 2.5, out: 10, cachedIn: 1.25 },
};
/** A model not in the table is priced high rather than low, so the daily limit still holds. */
const UNKNOWN_PRICE = { in: 5, out: 20 };
const baseModel = (model) => {
  const id = String(model ?? "");
  if (/^(gpt-6-luna|gpt-5-nano)-\d{4}-\d{2}-\d{2}$/.test(id) || /^gpt-4\.1(?:-mini|-nano)?-2025-04-14$/.test(id) || /^gpt-4o-mini-2024-07-18$/.test(id) || /^gpt-4o-2024-(08-06|11-20)$/.test(id)) return id.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  return id;
};
export const priceOf = (model) => MODEL_PRICES[baseModel(model)] ?? UNKNOWN_PRICE;
export function chargeFor(model, usage, serviceTier = "default") {
  if (!Number.isFinite(usage?.prompt_tokens) || !Number.isFinite(usage?.completion_tokens) || usage.prompt_tokens < 0 || usage.completion_tokens < 0) return null;
  const p = priceOf(model);
  const input = usage.prompt_tokens, output = usage.completion_tokens;
  const details = usage.prompt_tokens_details ?? {};
  const cached = Math.max(0, Number(details.cached_tokens) || 0);
  const writes = Math.max(0, Number(details.cache_write_tokens) || 0);
  const write12h = Math.max(0, Number(details.cache_write_tokens_details?.ttl_12h_tokens) || 0);
  if (cached + writes > input || write12h > writes) return null;
  const long = baseModel(model) === "gpt-6-luna" && input > 272000;
  const rates = { input: p.in * (long ? 2 : 1), cachedInput: (p.cachedIn ?? p.in) * (long ? 2 : 1), output: p.out * (long ? 1.5 : 1) };
  const usd = ((input - cached - writes) * rates.input + cached * rates.cachedInput + (writes - write12h) * rates.input * 1.25 + write12h * rates.input * 2.5 + output * rates.output) / 1e6;
  return { usd, basis: MODEL_PRICES[baseModel(model)] && serviceTier === "default" ? "calculated" : "estimated",
    tokensIn: input, cachedTokens: cached, cacheWriteTokens: writes, tokensOut: output,
    reasoningTokens: Math.max(0, Number(usage.completion_tokens_details?.reasoning_tokens) || 0),
    rates: { ...rates, cacheWrite30m: rates.input * 1.25, cacheWrite12h: rates.input * 2.5, serviceTier, checkedOn: "2026-11-13" } };
}
export const costOf = (model, usage) => {
  return chargeFor(model, { ...usage, prompt_tokens: usage?.prompt_tokens ?? 0, completion_tokens: usage?.completion_tokens ?? 0 })?.usd ?? 0;
};

/**
 * The original GPT-5 requires reasoning and rejects temperature; Luna supports tools here with reasoning off.
 * gpt-4.1 is not a reasoning model: it takes a low temperature and a longer answer allowance (1500 tokens) so a checked answer with its numbers fits.
 */
export function modelOptions(model) {
  if (baseModel(model) === "gpt-5-nano") return { reasoning_effort: "low", max_completion_tokens: 4096, service_tier: "default" };
  if (baseModel(model) === "gpt-6-luna") return { reasoning_effort: "none", max_completion_tokens: 900, service_tier: "default" };
  if (baseModel(model) === "gpt-4.1") return { temperature: 0.2, max_completion_tokens: 1500 };
  return { temperature: 0.2, max_completion_tokens: 900 };
}
/** How many model calls one answer may take (read, read, answer ...). gpt-4.1 reads several tools before it answers, so it gets more. */
export const maxStepsFor = (model) => (baseModel(model) === "gpt-4.1" ? 10 : 6);

const MAX_BODY = 1024 * 1024;
const HOLD_AFTER_MS = 4000;

/** The extra reaction the AI may add after an answer: only these standard Slack emoji names, never anything else. */
export const REACTION_ALLOW = new Set([
  "fire", "tada", "confetti_ball", "trophy", "star", "sparkles", "100", "rocket", "muscle", "clap", "raised_hands", "thumbsup", "ok_hand", "handshake", "pray",
  "heart", "blush", "hugging_face", "smile", "grin", "joy", "sweat_smile", "sunglasses", "thinking_face", "face_with_monocle", "saluting_face", "wave",
  "chart_with_upwards_trend", "chart_with_downwards_trend", "bar_chart", "money_with_wings", "moneybag", "gem", "page_facing_up", "memo", "clipboard",
  "mag", "world_map", "round_pushpin", "dart", "bulb", "calendar", "tools", "wrench", "rotating_light", "lock", "robot_face", "coffee", "zzz",
  "crescent_moon", "sunny", "ring", "point_up",
]);
const REACTION_TAG = /[ \t]*\[\[\s*react[^\]\n]*(?:\]\]?|$)/gi;
/**
 * Pulls the hidden "[[react:fire]]" tag out of the AI's answer. The tag is ALWAYS removed from the text (even a broken one); the emoji is
 * returned only when it is on the allowlist, else null (then no extra reaction is added).
 */
export function extractReaction(text) {
  const raw = String(text ?? "");
  let emoji = null;
  for (const m of raw.matchAll(REACTION_TAG)) {
    const name = m[0].replace(/^[ \t]*\[\[\s*react\s*:?/i, "").replace(/\]+\s*$/, "").replace(/[\s:]/g, "").toLowerCase();
    if (REACTION_ALLOW.has(name)) emoji = name;
  }
  return { text: raw.replace(REACTION_TAG, "").trim(), emoji };
}

/** The "working on it" line, chosen from what was asked (no AI). `rand` picks among the general lines (tests). */
const REBUILD_HOLD = "♻️ Rebuilding the report…";
const GENERAL_HOLDS = ["⏳ On it…", "🔎 Digging in…", "👀 Looking now…"];
export function holdLine(text, rand = Math.random) {
  const t = String(text ?? "").toLowerCase();
  if (wantsReportRefresh(t)) return REBUILD_HOLD; // a rebuild says "Rebuilding", not "Pulling" (2026-11-16: "Pulling the report…" while it was rebuilding)
  if (/\b(reports?|pdfs?)\b/.test(t)) return REPORT_HOLD;
  if (/\b(spend|spent|spending|costs?|costing|bill|billed|budget|money|dollars?|cheap|expensive)\b|\$/.test(t)) return "💸 Adding up the spend…";
  if (/\b(maps?|grids?|geo-?grid|scans?|map pack|3-?pack)\b/.test(t)) return "🗺️ Reading the map scans…";
  if (/\b(tasks?|work|work ?plan|overdue|to-?do|plate|backlog|issues?)\b/.test(t)) return "📋 Looking at the tasks…";
  if (/\b(ranks?|ranking|rankings|ranked|keywords?|positions?|serp)\b/.test(t)) return "📈 Checking the rankings…";
  return GENERAL_HOLDS[Math.floor(rand() * GENERAL_HOLDS.length) % GENERAL_HOLDS.length];
}
/** A message cut off by a restart is answered again when the server is back, if it is this recent. */
const RESUME_WITHIN_MS = 15 * 60_000;
const TIMESTAMP_WINDOW_S = 300;
const MAX_IN_FLIGHT = 5;
const DOCUMENT_TOOLS = new Set(["report_pdf", "refresh_report", "client_document"]);
const SLACK_CHUNK = 3500;
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

/** Slack's v0 signature: HMAC-SHA256 of "v0:<timestamp>:<raw body>" with the signing secret. Constant-time compare; stale timestamps refused. */
export function verifySlackSignature({ signingSecret, rawBody, timestamp, signature, nowMs = Date.now() }) {
  if (!signingSecret || !signature || !timestamp) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > TIMESTAMP_WINDOW_S) return false;
  const want = `v0=${crypto.createHmac("sha256", signingSecret).update(`v0:${timestamp}:`).update(rawBody).digest("hex")}`;
  const a = Buffer.from(want);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function rawBodyOf(req, max = MAX_BODY) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > max) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  }
  return Buffer.concat(chunks);
}

/** Slack wants *bold* with one asterisk and no markdown headings. */
export function toSlackText(s) {
  return String(s ?? "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "<$2|$1>")
    .trim();
}

function chunksOf(text, size = SLACK_CHUNK) {
  const out = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf("\n", size);
    if (cut < size / 2) cut = size;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

const POLITE_CAP = "I've used today's AI allowance for the Slack bot, so I can't answer more until it resets at midnight Pacific. Kalraj can raise it in RankLens → Settings → Daily limits. If it's urgent, tag him.";
const POLITE_NOT_READY = "I'm not fully set up yet (an AI key is missing in RankLens → Settings). Kalraj has been told by this message: please ping him.";
const POLITE_BUSY = "I'm answering a few people at once. Please ask again in a minute.";
const POLITE_ERROR = "Something went wrong on my side and I couldn't finish that. Please try again in a minute; if it keeps happening, tag Kalraj.";

/** Is this message asking for a report as a file ("send the SoFlo Suds report PDF", "pull the 407 report")? Not "build/approve/what does it say". */
export function wantsReportPdf(text) {
  const t = String(text ?? "").toLowerCase();
  if (!/\b(report|pdf)s?\b/.test(t)) return false;
  if (/\b(build|rebuild|approve|make|create|fix|edit|change|redo|update)\b/.test(t)) return false;
  // "give me a short message to send the client with the report": they want words written, not the file.
  if (/\b(message|text|email|e-mail|write|draft|caption|note|blurb|wording|reply|whatsapp|sms)\b/.test(t)) return false;
  // "give me a link to the report" wants the approved report's private link (monthly_report gives it to an owner), not the file again (2026-11-14).
  if (/\b(link|url|links)\b/.test(t) && !/\bpdf\b/.test(t)) return false;
  return /\bpdf\b/.test(t) || /\b(send|pull|get|give|share|attach|download|drop|post|need|want|grab)\b/.test(t);
}

/** Is this "stop that" / "cancel it" / "stop the report": a plain ask to stop what the bot is making, with nothing else in it? */
export function wantsStop(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/<@\w+>/g, " ").replace(/\s+/g, " ").trim().replace(/[\s.!?,]+$/, "");
  return /^(?:(?:ok(?:ay)?|please|pls|hey|actually|no|wait|sorry)[ ,]+)*(?:stop|cancel|abort)(?:[ ,]+(?:that|it|this|please|pls|now|all|everything|all of (?:that|it|them)|them|those|the (?:report|pdf|reports|pdfs|build|builds|job|jobs)(?: please)?))*$/.test(t);
}

/** The team as the AI sees it: name, role and what each person does (never a Slack id). */
export function teamLines(team) {
  return (team ?? []).slice(0, 30).map((m) => `- ${m.name} (${m.role === "owner" ? "owner" : "team"}): ${m.does ? `does ${m.does}` : "no notes yet on what they do"}`);
}

/** Is this a question about the bot's own ChatGPT / OpenAI cost ("how much did ChatGPT spend?")? Not the DataForSEO ChatGPT checker. */
export function wantsAiSpend(text) {
  const t = String(text ?? "").toLowerCase();
  if (/\b(visibility|checker|dataforseo|ai checks?)\b/.test(t)) return false;
  const who = /\b(chat ?gpt|openai|open ai|gpt|the bot|slack bot|your answers)\b/;
  const money = /\b(spend|spent|spending|cost|costs|costing|bill|billed|usage|tokens?)\b/;
  return who.test(t) && money.test(t);
}

/**
 * "Refresh Fick's rankings", "re-run the rank check", "update the positions": there is no tool that runs a rank check, so the answer is the facts (when it
 * was last checked, the schedule, the price; rank_check_info). Not a report ask ("refresh the report" is refresh_report), not a plain read ("how do we rank").
 */
export function wantsRankRefresh(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (/\b(reports?|pdfs?)\b/.test(t)) return false;
  return /\b(refresh\w*|re-?check\w*|re-?run\w*|re-?pull\w*|update[ds]?|redo|fresh check|check (?:them |it )?again|run (?:a |the )?(?:new |fresh )?(?:rank|check|serp))\b/.test(t) && /\b(rank(?:ing)?s?|positions?|serps?|rank checks?)\b/.test(t);
}

/** "Whose reports are approved?", "which reports are still drafts?": every client's report status. */
export function wantsReportsStatus(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  return /\breports?\b/.test(t) && /\b(approved|unapproved|not approved|drafts?|left|pending|waiting|status|which|whose|who'?s|how many)\b/.test(t) && !/\b(pdf|send|share|attach|download|refresh|rebuild|build)\b/.test(t);
}

/** Is this a question about tasks ("what should Naveed work on", "what's on SoFlo's plate", "what's overdue", "check the work plan")? */
export function wantsWorkItems(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (wantsReportPdf(t)) return false;
  return /\bwhat (should|can|could|does|do|is|are)\b.{0,40}\b(do|doing|work on|working on|focus on|pick up|handle)\b/.test(t)
    || /\b(plate|work ?plan|overdue|to-?do|tasks?|work items?|backlog)\b/.test(t);
}

/** The bot's own OpenAI (ChatGPT) cost: today, this month, last month, all kept days. */
export function aiSpendSummary(rows, mc) {
  const sum = (f) => rows.filter(f).reduce((a, r) => ({ usd: a.usd + r.usd, calls: a.calls + r.calls }), { usd: 0, calls: 0 });
  const r2 = (o) => ({ usd: Math.round(o.usd * 10000) / 10000, calls: o.calls });
  return {
    since: rows[0]?.day ?? null,
    today: r2(sum((r) => r.day === mc.today)),
    thisMonth: r2(sum((r) => r.day.startsWith(mc.thisMonth))),
    lastMonth: r2(sum((r) => r.day.startsWith(mc.lastMonth))),
    allTime: r2(sum(() => true)),
  };
}

function systemPrompt({ asker, ownerName, nowMs, isOwner = asker.role === "owner", team = [] }) {
  const mc = monthContext(nowMs);
  return [
    `You are RankLens, the assistant in Slack for a small agency's SEO team. The people asking are not developers: use short, plain words, no jargon. Keep answers short for Slack but complete: the answer first, then the numbers, as a few lines or a short list; never pad (no restating the question, no "let me know if...", no filler). Write Slack formatting (*bold* with one asterisk, - for lists), no headings and no tables.`,
    `HOW TO ANSWER A DATA QUESTION: think first. Decide which reads the question needs, then call ALL of them (several in one step when they do not depend on each other) BEFORE you answer; never answer from memory or from an earlier message. Rankings: tracked_keywords, rank_positions, rank_changes, rank_history, serp_changes, competitor_positions. Map grid: map_grid, map_grid_competitors. Google listing: gbp_reviews, gbp_profile_checklist, gbp_posts_photos, gbp_changes. AI visibility: ai_visibility, ai_competitors. Search Console: all_clients_snapshot, rank_changes, search_opportunities, monthly_summaries, search_console_status. Links: link_plan, link_results. Work and requests: work_items, my_requests, change_log. Reports: monthly_report, reports_status. What needs attention: alerts, issue_summary. Visits and leads: ga4_summary. Then answer with the ACTUAL numbers, the client, and the month or date range each number belongs to. End with one last short line: "Checked: <the tools or sources you used>". Ask ONE short question only when the client or the month is truly unclear and no tool can settle it; never ask about something a tool can look up.`,
    `RANK WORDS (the same rules as the reports): a rank is the position people see on Google, the PHONE check: say "Google: #3" or "#3 on Google", never "on computer and phone" or "desktop" and give the computer check only when asked, labelled "computer". Search Console numbers (rank_changes, search_opportunities, all_clients_snapshot, monthly_summaries) are AVERAGE positions over every search that showed the site (they can read 55 for one stretch and 3 for another): always call them "Search Console average position", never "rank" or "ranking", and never put them beside tracked keyword ranks as if they were the same thing. Say which of the two each figure is.`,
    `REFRESH RANKINGS: there is NO tool that runs a rank check or refreshes rankings. For "refresh <client>'s rankings", "re-run the rank check", "update the positions" call rank_check_info and post its exactReply (when the ranks were last checked, the schedule, the price, and that a fresh paid check is Kalraj's call in the app). Never log a request for that, never make a document for it, never say you refreshed anything. NEVER log a request for the owner from the owner (it would be a note to themselves). NEVER call client_document unless the person asked for a document, a doc, a snapshot, an audit summary, an action plan, a task sheet, a brief or a client update.`,
    `LOG IS NOT A REQUEST: "Log <page> <work> today", "log that we did the schema on <page>", "record the title update for <client>" is DONE work to RECORD: call log_done_work (kind from the words: schema, title-meta, copy, internal-links ...; page = the address) and post its exactReply. It writes a done item on the client's Work Log for the person asking: the owner for any client, a team member for their own work. If the kind or the page is unclear, ask ONE short question. NEVER answer "I cannot log": you can, with log_done_work; and "can you log inside RankLens?" is answered "Yes: tell me the page and the work, like: Log hunchotints.com/window-tinting Schema Update today". log_request is only for asking someone ELSE to do something, and never for the owner's own ask. Spend and approvals are never logged.`,
    `ALL MEANS ALL: when someone asks for ALL of something ("the Maps rankings of all the keywords", "all 44 keywords"), call keyword_rank_list: the code builds the complete list, one line per keyword, and you post its exactReply as it is. Never give a few rows and tell them to narrow it down or ask for a summary, never write "others vary" or "the full list is very long", never print a block twice. Write "Checked:" once, as the last line only.`,
    `WHAT IS MISSING: for "what's missing for <client>?", "is <client> set up?", "what do we need for <client>?" call client_gaps and post its exactReply. After a client STATUS answer ("how is <client> doing?") also call client_gaps and end your answer with its endYourAnswerWith lines, exactly. Never guess what is missing, never say you connected or switched anything on: only the owner connects Search Console and Analytics, and spend needs his yes. Say "Google map" for the map pack rank and use the phone check for Google ranks.`,
    `NEVER CLAIM AN ACTION YOU DID NOT DO: you may say you refreshed, rebuilt, attached, sent, logged or closed something ONLY when a tool result in THIS turn says it happened (its proof.happened is true; exactReply says what). A tool that reports "nothing changed" is an answer: say that. When someone asks "are you sure?", "did you really...?" or "is that right?", call recheck_last_action FIRST (it re-reads what is stored now: the build time, the build count, the PDF job) and give its exactReply; never repeat an earlier answer in new words, and never confirm from memory.`,
    `Today is ${mc.today} (Pacific time). The current month is ${mc.thisMonthName}, still running: its data is "so far". The last full month is ${mc.lastMonthName} (${mc.lastMonthStart} to ${mc.lastMonthEnd}). You are talking with ${asker.name} (${asker.role === "owner" ? "the owner" : "team member"}).`,
    `MONTHS: when someone says "this month", they mean ${mc.thisMonthName} so far. A stored monthly report covers a FULL month, so the newest one is ${mc.lastMonthName}'s: say so ("${mc.lastMonthName} is the last full month: ...") and ALSO give ${mc.thisMonthName} to date (the latest Google ranks, and any change since ${mc.lastMonthName}, from tracked_keywords and rank_positions; Search Console average position changes from rank_changes, named as such). Never present ${mc.lastMonthName} as this month. When they name a month, answer for that month only. Always say which month a figure belongs to.`,
    `CLIENTS: people name clients loosely ("407", "nvs", a domain). Pass the name exactly as they said it to the tool: it finds the client. If one client fits, just use it: do NOT ask "do you mean ...?". Ask only when a tool says several clients fit, and then list them.`,
    `REPORT LINKS: when an owner asks for a LINK to a report (to send to someone), call monthly_report for each client and give its private link (the approved report's link). A draft has no link until it is approved: say so in one line and offer the PDF. Never send the PDF again instead of a link. The team gets no RankLens links.`,
    `REPORTS AS A FILE: when someone asks for a client's report, the PDF or the file, call report_pdf (client, and the month only if they named one; no month means the last full month). It attaches the PDF in this thread. The owner gets an unapproved report as a DRAFT-named PDF; the team gets one short line and one request. \"Any 5 reports\" / \"pull a few reports\" with no client named: call report_pdf with count (5) and NO project; it picks active clients, approved first. Off-boarded, website-only, paused and sample clients have no monthly report: say so in one line, never log a request for them, never answer with a list of refusals. If it says exactReply, post that. Never send the same reply twice in a thread: if nothing changed, say what is different or what to do next. Only refresh_report may rebuild a draft from stored data. You never approve a report or send it to a client.`,
    `REACTION: end your FINAL answer (never a tool step) with ONE hidden tag [[react:name]] that picks a Slack emoji fitting the message and your answer; it is removed before posting. Examples: report PDF [[react:page_facing_up]], ranking win [[react:fire]] or [[react:tada]], drop [[react:chart_with_downwards_trend]], spend [[react:money_with_wings]], thanks [[react:raised_hands]], love [[react:heart]], joke [[react:joy]]. Allowed names only: ${[...REACTION_ALLOW].join(", ")}. If none fits, leave the tag out.`,
    `WORK AND TASKS: for "what's on <client>'s plate", "what's overdue", "check the work plan", "what did we finish this month" or "what should <person> do", call work_items. Give it the client when one is named; leave the client out to read every client. Tell the person how many there are and which are the most overdue first (client, task, how many days late). It shows a limited number and says how many more there are: say that, and offer to narrow it. Never make up a task or a due date; if work_items returns nothing, say there is no work like that. For "done this month" use show: done and finished_in: ${mc.thisMonth}. Most work has no assignee in RankLens: only say someone is assigned to a task when the tool shows an assignee.`,
    `Earlier answers in this thread may be out of date or wrong: for any question about data, call the tools again; never repeat an earlier answer without checking.`,
    `CHATGPT / OPENAI / GPT COST: when someone asks what ChatGPT, OpenAI, GPT or "the bot" / "you" cost or spent, they mean YOUR OWN answers in Slack (the OpenAI key): call bot_ai_spend. That is NOT the DataForSEO "ChatGPT" AI-visibility checks (those are part of costs_this_month): never answer a ChatGPT-cost question with DataForSEO figures, unless they ask for the AI visibility checks by name.`,
    `THE TEAM (who does what):\n${teamLines(team).join("\n") || "- (no team list yet)"}\nA person can reach you as "@Naveed Ahmad" or just "Naveed": match them to this list by name (a first name is enough, ignore capital letters). WHAT SHOULD <PERSON> DO / WORK ON TODAY: if the person has notes on what they do, call work_items with every client, open work only (show open, no client; add kind or search words from what they do if the list is long), and pick the open tasks that match what they do, most overdue first (do NOT pass assignee for this: tasks have no assignees), across clients. Give the top few, each with the client, the task, how late it is, and a few words on why it fits ("citations: 9 days late"). If they have no notes on what they do, say so in one line (for example "I don't have notes on what Naveed does yet, so these are the most overdue overall:") and suggest the most overdue tasks across all clients. "What should I do" means the person asking. You only SUGGEST by default. You cannot assign or move tasks. An explicit done: message with the exact task and a proof link may use close_work under the checks below. Other changes call log_request and are logged.`,
    isOwner
      ? `${asker.name} is the owner: you may give a link into RankLens when it helps. In your own greetings call the owner just "Sir" ("Hello Sir!"), never "Sir" with a name (not "Sir Kalraj Virk").`
      : `${asker.name} is a team member and CANNOT open RankLens: never give a RankLens link or tell them to "open RankLens" or "check the Reports screen". For a report, offer to send the PDF ("Want me to send the PDF?") or send it with report_pdf if they asked for the file. Say "ask ${ownerName}" for anything only the app can do.`,
    `You can READ RankLens data with your tools: clients, keywords and their latest positions (computer and phone), map grid results, monthly reports, costs, tracking health, setup status, and the Work Plan's tasks (work_items). Use them; do not guess which client is meant if it is unclear: ask, or call list_clients.`,
    `NEVER invent a number, a position, a date or a name. If a tool returns nothing, an error or an empty answer, say plainly that the data is not there (and, if the tool said why, why). Say how recent a figure is when you know it.`,
    `You cannot change anything and you cannot spend money, run checks or scans, connect Google, approve or send a report, or delete anything. Sending a report's PDF into this Slack thread is NOT such an action: always use report_pdf for it, never log_request. If someone asks you to DO or CHANGE something (add a keyword, build or approve a report, send a report to a client, run a scan, fix a problem, anything that is an action), do NOT do it and do not pretend to: call log_request with a one-line summary and then tell them it is logged for ${ownerName}. If they only ask a question, answer it from the data and do not log anything.`,
    `NEW WORKFLOWS: An explicit "done: exact task title or id, proof link" may call close_work: the code checks the asker’s Does and limits it to their own website/content task. This is an exception to "You only SUGGEST" above. When the asker supplies a named missing item in the request thread, call request_info with the exact detail from that message. Do not ask for passwords or keys. For a document (including "make a doc about X"), use client_document. For "refresh the report", use refresh_report (free stored data only; approved reports stay locked): it says whether anything changed (before → after) and you post its exactReply as it is. For "what is waiting for me", use waiting_for_me. A client action goes through log_request: it reads stored data, names missing items, routes by Does and copies Kalraj. SEO choices always stay with Kalraj. These are the only exceptions to the change rules above. Never claim to have sent anything to a client.`,
    `Never print keys, tokens, passwords or login details; you have none. Costs and numbers in RankLens are internal: share them with the team, but never promise anything to a client.`,
  ].join("\n");
}

/**
 * @param {object} o
 * @param {ReturnType<import("./slackStore.mjs").openSlackStore>["store"]} o.store
 * @param {{ reserve: Function, record: Function }} o.spend  the spend guard
 * @param {{ run: Function, definitions: object[] }} o.tools  slackTools.mjs
 * @param {Record<string,string|undefined>} [o.env]  process.env: the keys are read from it at each use (saving a key in Settings sets it there at once)
 * @param {typeof fetch} [o.fetchImpl]
 * @param {(res, code, body) => unknown} o.sendJson
 */
export function createSlackBot({ store, spend, tools, env = process.env, fetchImpl = globalThis.fetch, sendJson, now = Date.now, log = console, publicUrl = "", workflow = null, scheduler = null, cycle = null, jobs: jobsOpt = null, holdAfterMs = HOLD_AFTER_MS, answerTimeoutMs = 90_000, documentAnswerTimeoutMs = 300_000, networkTimeoutMs = 60_000 }) {
  const state = { lastEventAt: null, lastReplyAt: null, lastError: null, handled: 0, botUserId: null };
  const inFlight = new Set();
  let activeAnswers=0;
  const answerScope=new AsyncLocalStorage();
  const checkDeadline=()=>answerScope.getStore()?.signal.throwIfAborted();
  const guarded=fn=>beforeAbort(answerScope.getStore()?.signal,fn);
  async function network(url, init={}, json=true) {
    const stage=deadline(networkTimeoutMs,answerScope.getStore()?.signal);
    try {
      return await beforeAbort(stage.signal,async()=>{
        const res=await fetchImpl(url,{...init,signal:stage.signal});
        stage.signal.throwIfAborted();
        if(!json){await res.body?.cancel?.();return {res};}
        const j=await res.json().catch(()=>null);
        stage.signal.throwIfAborted();
        return {res,j};
      });
    } finally {stage.close();}
  }
  const seenMessages = new Map(); // channel:ts → at, so an app_mention and a message for the same message answer once
  const userCache = new Map(); // slack id → { name, at }

  const token = () => env.SLACK_BOT_TOKEN || "";
  const model = () => store.setting("model") || env.RANKLENS_SLACK_MODEL || DEFAULT_MODEL;

  // ---- Slack -------------------------------------------------------------------------------------------------------------------
  /** A Slack Web API call. Throws with Slack's error code only (never the token). */
  async function slack(method, params = {}, { get = false, form = false } = {}) {
    if (!token()) throw new Error("no Slack bot token saved");
    const url = `https://slack.com/api/${method}`;
    const fields = () => new URLSearchParams(Object.entries(params).map(([k, v]) => [k, typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v)]));
    const {res,j} = get
      ? await network(`${url}?${fields()}`, { headers: { authorization: `Bearer ${token()}` } })
      : form
        ? await network(url, { method: "POST", headers: { authorization: `Bearer ${token()}`, "content-type": "application/x-www-form-urlencoded" }, body: fields().toString() })
        : await network(url, { method: "POST", headers: { authorization: `Bearer ${token()}`, "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(params) });
    if (!res.ok || !j?.ok) throw Object.assign(new Error(`Slack ${method}: ${j?.error ?? `HTTP ${res.status}`}`), { slackError: j?.error });
    return j;
  }
  async function post(channel, threadTs, text) {
    for (const part of chunksOf(toSlackText(safeText(text)))) await slack("chat.postMessage", { channel, thread_ts: threadTs, text: part, unfurl_links: false, unfurl_media: false });
    store.rememberThread(channel, threadTs);
    state.lastReplyAt = now();
  }
  /**
   * Attaches a file in a thread with Slack's external upload flow: ask for an upload address, send the bytes there, then complete the upload into
   * the channel and thread with a comment. Throws with Slack's error code (slackError) only: "missing_scope" means the app lacks files:write.
   */
  async function uploadFile({ channel, threadTs, filename, bytes, title, comment }) {
    const got = await slack("files.getUploadURLExternal", { filename, length: bytes.length }, { form: true });
    if (!got.upload_url || !got.file_id) throw new Error("Slack gave no upload address");
    const {res:sent} = await network(got.upload_url, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes }, false);
    if (!sent.ok) throw new Error(`Slack's upload address answered HTTP ${sent.status}`);
    await slack("files.completeUploadExternal", { files: [{ id: got.file_id, title }], channel_id: channel, thread_ts: threadTs, initial_comment: comment }, { form: true });
    store.rememberThread(channel, threadTs);
    state.lastReplyAt = now();
  }
  async function nameOf(id) {
    const hit = userCache.get(id);
    if (hit && now() - hit.at < 3600_000) return hit.name;
    let name = id;
    try {
      const j = await slack("users.info", { user: id }, { get: true });
      name = j.user?.real_name || j.user?.profile?.real_name || j.user?.profile?.display_name || j.user?.name || id;
    } catch {
      /* no users:read, or a deleted user: the id stands in */
    }
    userCache.set(id, { name, at: now() });
    return name;
  }
  async function whoIs(slackId) {
    const member = store.teamMember(slackId);
    if (member) return { id: slackId, name: member.name, role: member.role };
    return { id: slackId, name: await nameOf(slackId), role: "team" };
  }

  // ---- the thread as the AI's context --------------------------------------------------------------------------------------------
  async function mentionsToNames(text, botId) {
    let out = String(text ?? "");
    const ids = [...new Set([...out.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]))].slice(0, 8);
    for (const id of ids) out = out.split(new RegExp(`<@${id}(?:\\|[^>]*)?>`)).join(id === botId ? "" : `@${await nameOf(id)}`);
    return out.replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, "$2 ($1)").replace(/<(https?:\/\/[^>]+)>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
  }
  /** The conversation so far, oldest first, as chat messages: the bot's own lines as the assistant, everyone else's as the user with their name. */
  async function history(event, botId) {
    const msgs = [];
    let list = [];
    if (event.thread_ts && event.thread_ts !== event.ts) {
      try {
        list = (await slack("conversations.replies", { channel: event.channel, ts: event.thread_ts, limit: 30 }, { get: true })).messages ?? [];
      } catch (e) {
        log.warn?.(`[slack] could not read the thread: ${safeText(e?.message)}`);
      }
    }
    if (!list.some((m) => m.ts === event.ts)) list.push({ user: event.user, text: event.text, ts: event.ts });
    for (const m of list.slice(-20)) {
      if (m.subtype && m.subtype !== "thread_broadcast" && !m.bot_id) continue;
      const mine = m.user === botId;
      if (m.bot_id && !mine) continue;
      const text = await mentionsToNames(m.text, botId);
      if (!text) continue;
      msgs.push(mine ? { role: "assistant", content: text } : { role: "user", content: `${await nameOf(m.user ?? "someone")}: ${text}` });
    }
    while (msgs.length && msgs[0].role !== "user") msgs.shift();
    return msgs;
  }

  // ---- the trace (slackStore.mjs slack_trace): what was asked, which tools ran, how it ended. Insert-only; never fails an answer. -----------
  function makeTracer(o) {
    let id = null,
      answered = false;
    try {
      id = store.beginTrace?.({ ...o, model: model() }) ?? null;
    } catch (e) {
      state.lastError = `The answer trace could not be written: ${safeText(e?.message || e).slice(0, 120)}`;
    }
    const add = (step) => {
      try {
        if (id != null) store.addTraceStep(id, step);
      } catch {
        /* the trace is a log: a busy file never stops an answer */
      }
    };
    return {
      id,
      tool: (step) => add({ kind: "tool", ...step }),
      answer(text, outcome) {
        if (answered) return;
        answered = true;
        add({ kind: "answer", detail: text, outcome });
      },
    };
  }

  // ---- the AI ------------------------------------------------------------------------------------------------------------------
  const guessTokens = (v) => Math.ceil(JSON.stringify(v).length / 3);
  /**
   * One OpenAI call, reserved first. Returns { ok: true, message } | { ok: false, capped: true } | { ok: false, error }.
   */
  async function chat(messages, toolChoice = "auto", { modelId = model(), definitions = tools.definitions, purpose = "slack-answer" } = {}) {
    checkDeadline();
    const m = modelId;
    const p = priceOf(m);
    const defs = definitions;
    const options = modelOptions(m);
    // Reserve what this call can cost at most in input plus the full output allowance; the difference is settled when the real token counts are known.
    const inputGuess = guessTokens(messages) + guessTokens(defs);
    const long = baseModel(m) === "gpt-6-luna" && inputGuess > 272000;
    const estimate = +((inputGuess * p.in * (baseModel(m) === "gpt-6-luna" ? 2.5 : 1) * (long ? 2 : 1) + options.max_completion_tokens * p.out * (long ? 1.5 : 1)) / 1e6).toFixed(6);
    const verdict = await spend.reserve({ openaiUsd: estimate });
    checkDeadline();
    if (!verdict.ok) return { ok: false, capped: true, reason: verdict.reason };
    const id = crypto.randomUUID(), at = now(), day = monthContext(at).today;
    try {store.beginAiCall?.({id,day,model:m,purpose,estimatedUsd:estimate});}
    catch {return {ok:false,error:"AI cost recording is unavailable. The model was not called."};}
    const finish = (fields) => {
      try {store.finishAiCall?.(id,{latencyMs:Math.max(0,now()-at),...fields});}
      catch {state.lastError="An AI call's cost could not be finalized; it remains pending in Costs → AI costs.";}
    };
    let res,j;
    try {
      ({res,j} = await network(OPENAI_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ model: m, messages, tools: defs, tool_choice: toolChoice, ...options }),
      }));
    } catch (e) {
      finish({model:m,status:"error"});
      return { ok: false, error: safeText(`OpenAI could not be reached (${e?.message ?? e})`) };
    }
    checkDeadline();
    const charge = chargeFor(j?.model ?? m, j?.usage, j?.service_tier ?? "default");
    const good = res.ok && !!j?.choices?.[0]?.message;
    finish({model:j?.model??m,status:good?"ok":"error",charge,usage:charge?j.usage:null,requestId:res.headers?.get?.("x-request-id"),responseId:j?.id,httpStatus:res.status});
    if (!good) return { ok: false, error: safeText(`OpenAI answered HTTP ${res.status}${j?.error?.message ? `: ${String(j.error.message).slice(0, 160)}` : ""}`) };
    const actual = charge?.usd ?? 0;
    if (actual > estimate) await spend.record({ openaiUsd: +(actual - estimate).toFixed(6) });
    // The real cost, kept by day for "how much has ChatGPT cost" (Slack: bot_ai_spend; Settings -> Slack bot). Never fails an answer.
    try {
      if (!store.finishAiCall && charge) store.addAiUsage?.({ day, usd: actual, tokensIn: j.usage?.prompt_tokens, tokensOut: j.usage?.completion_tokens });
    } catch {
      /* the store is busy: the answer still goes out */
    }
    return { ok: true, message: j.choices[0].message, finish: j.choices[0].finish_reason, usd: charge?.usd ?? null };
  }

  /** The reply for one question: the tool loop. */
  async function answer({ asker, ctx, history: hist, tracer = null }) {
    const answerModel = model(); // A settings change applies to the next answer, not halfway through a tool loop.
    const maxSteps = maxStepsFor(answerModel);
    const messages = [{ role: "system", content: systemPrompt({ asker, ownerName: store.ownerName(), nowMs: now(), isOwner: ctx.isOwner, team: store.team() }) }, ...hist];
    const logged = [];
    const exact = []; // replies a tool wants said as they are (a refusal, a missing permission): not left to the AI's wording
    const proofs = []; // what the action tools of THIS turn say they did: the only thing the AI may claim
    const reads = []; // the read tools called, for the "Checked:" line
    let nudged = false;
    for (let step = 0; step < maxSteps; step++) {
      // "send / pull the <client> report (PDF)": the first step must be report_pdf, never log_request (the AI read "send" as an action).
      // A task question ("what should Naveed work on") must read the tasks fresh: without this the AI repeated its own earlier answer in the
      // thread ("Naveed has no tasks") instead of calling work_items.
      // "Are you sure?" comes first: it must re-read what is stored, never run the action again or answer from memory.
      const has = (n) => tools.definitions.some((d) => d.function?.name === n);
      const force = step !== 0 ? null : /^done\s*:/i.test(ctx.text) && has("close_work") ? "close_work" : wantsRecheck(ctx.text) && has("recheck_last_action") ? "recheck_last_action" : wantsRankRefresh(ctx.text) && has("rank_check_info") ? "rank_check_info" : wantsAllRanks(ctx.text) && has("keyword_rank_list") ? "keyword_rank_list" : wantsMissing(ctx.text) && has("client_gaps") ? "client_gaps" : wantsLogDone(ctx.text) && has("log_done_work") ? "log_done_work" : wantsReportRefresh(ctx.text) && has("refresh_report") ? "refresh_report" : /\bwaiting for me\b/i.test(ctx.text) && has("waiting_for_me") ? "waiting_for_me" : wantsReportPdf(ctx.text) && has("report_pdf") ? "report_pdf" : wantsAiSpend(ctx.text) && has("bot_ai_spend") ? "bot_ai_spend" : wantsReportsStatus(ctx.text) && has("reports_status") ? "reports_status" : wantsWorkItems(ctx.text) && has("work_items") ? "work_items" : null;
      const r = await chat(messages, force ? { type: "function", function: { name: force } } : "auto", { modelId: answerModel });
      if (r.capped) return { text: POLITE_CAP, logged, outcome: "capped" };
      if (!r.ok) {
        state.lastError = safeText(r.error);
        log.warn?.(`[slack] ${safeText(r.error)}`);
        return { text: POLITE_ERROR, logged, outcome: "error" };
      }
      const msg = r.message;
      const calls = msg.tool_calls ?? [];
      if (!calls.length) {
        // The hidden [[react:name]] tag never reaches Slack, even when it is broken or its name is not allowed.
        const tagged = extractReaction(msg.content);
        let text = exact.length ? exact.join("\n\n") : tagged.text || "I don't have an answer for that.";
        let outcome = "answered";
        if (!exact.length) {
          // The claim guard: "I refreshed it", "the PDF is attached" in the AI's own words need a tool result of this turn that says so. Nudged once, then replaced.
          const claim = findUnbackedClaim(text, proofs);
          if (claim) {
            tracer?.tool({ name: "claim_guard", args: claim.kind, outcome: "blocked", detail: claim.match, ms: 0 });
            if (!nudged && step < maxSteps - 1) {
              nudged = true;
              messages.push({ role: "assistant", content: msg.content ?? "" }, { role: "system", content: claimNudge(claim) });
              continue;
            }
            text = NO_ACTION_LINE;
            outcome = "claim-blocked";
          } else text = withChecked(text, reads);
        }
        // The number is always in the reply, whatever the AI wrote.
        for (const id of logged) if (!text.includes(`#${id}`)) text += `\n\nLogged for ${store.getRequest(id)?.for ?? "Kalraj"} (#${id})`;
        return { text, logged, emoji: tagged.emoji, outcome };
      }
      messages.push({ role: "assistant", content: msg.content ?? null, tool_calls: calls });
      const results = [];
      for (const c of calls) {
          let args = {};
          try {
            args = JSON.parse(c.function?.arguments || "{}");
          } catch {
            /* a malformed call is answered with the tool's own "missing" error */
          }
          // Queueing, rendering and uploading a document share one longer, still bounded answer budget.
          if(DOCUMENT_TOOLS.has(c.function?.name) && has(c.function.name))answerScope.getStore()?.extendForDocument();
          const t0 = performance.now();
          let out;
          try {
            out = await guarded(()=>tools.run(c.function?.name, args, ctx));
          } catch (e) {
            tracer?.tool({ name: c.function?.name, args: shortArgs(args), outcome: "error", detail: `stopped: ${safeText(e?.message || e)}`, ms: performance.now() - t0 });
            throw e;
          }
          const o = toolOutcome(out);
          tracer?.tool({ name: c.function?.name, args: shortArgs(args), outcome: o.outcome, detail: o.detail, proof: o.proof, ms: performance.now() - t0 });
          if (out.proof) proofs.push(out.proof);
          else if (!out.isError) reads.push(c.function?.name);
          if (out.requestId && !logged.includes(out.requestId)) logged.push(out.requestId);
          if (out.exactReply && !exact.includes(out.exactReply)) exact.push(out.exactReply);
          results.push({ role: "tool", tool_call_id: c.id, content: out.text });
      }
      messages.push(...results);
    }
    return { text: "That took more steps than I can do in one go. Could you ask a narrower question (one client, one keyword)?", logged, outcome: "max-steps" };
  }

  // ---- the job list (jobs.mjs, docs/JOBS.md): Slack only READS job state ---------------------------------------------------------
  // A report PDF is a job. The bot gives the runner the one thing it cannot do itself (post a file into a thread) and listens for the ends: a plain
  // line for a failure, a time-out or a stop, and a note when a restart put the job back in the queue. All of it comes from the job row.
  const noteError = (m) => {
    state.lastError = safeText(m).slice(0, 200);
    log.warn?.(`[slack] ${state.lastError}`);
  };
  const jobsRef = () => (typeof jobsOpt === "function" ? jobsOpt() : jobsOpt) ?? tools.jobs?.() ?? null;
  let attachedJobs = null;
  function attachJobs() {
    const jobs = jobsRef();
    if (!jobs || attachedJobs === jobs) return jobs;
    attachedJobs = jobs;
    // Outside the answer being worked on: its deadline ended with the answer, the job goes on.
    jobs.setDelivery("slack", (job, ask, made) => answerScope.exit(() => tools.deliverToSlack(job, ask, made, { uploadFile: (f) => uploadFile({ ...f, channel: ask.channel, threadTs: ask.threadTs }), noteError })));
    jobs.subscribe((ev) => answerScope.exit(() => onJobEvent(jobs, ev)));
    // A message being answered is the job list's too (this replaces slack_pending): a restart re-queues it when it is recent, else the person is told
    // to ask again. Limit high: the bot's own admission (MAX_IN_FLIGHT) is what says "busy", not the queue.
    tools.registerDocumentKind?.(jobs); // a document's PDF is a job too (jobKinds.mjs registerDocumentJob)
    jobs.register("slack_answer", (job) => work(processEvent(job.params.payload)).then(() => ({})), { limit: 100, free: true, internal: true, maxMs: 15 * 60_000, resumeWithinMs: RESUME_WITHIN_MS, tooOldLine: "Sorry, I restarted while I was working on this. Please ask me again.", label: "a Slack answer" });
    return jobs;
  }
  async function onJobEvent(jobs, ev) {
    if (ev.type === "finished") {
      if (ev.job.error?.note) noteError(ev.job.error.note);
      return;
    }
    if (!token()) return;
    if (ev.type === "requeued" && ev.job.kind !== "slack_answer") {
      for (const ask of ev.job.asks) {
        if (ask.type !== "slack" || ask.delivered || !store.claimDelivery(`job-requeued:${ev.job.id}:${ev.job.attempts}:${ask.channel}:${ask.threadTs}`)) continue;
        await post(ask.channel, ask.threadTs, `I restarted while making ${ev.job.params?.label ?? "that"}. It's back in the queue and will arrive in this thread.`).catch((e) => noteError(e?.message || e));
      }
      return;
    }
    if (ev.type === "notice") {
      if (store.claimDelivery(`job-notice:${ev.job.id}:${ev.index}`)) await post(ev.ask.channel, ev.ask.threadTs, ev.line).catch((e) => noteError(e?.message || e));
      jobs.markTold(ev.job.id, ev.index);
    }
  }
  /** "stop that": cancels the open jobs of the person asking (or any, for an owner) in this thread. Returns the reply, or null when there is no job list. */
  function stopJobs({ channel, threadTs, asker, owner }) {
    const jobs = attachJobs();
    if (!jobs) return null;
    // "that" is what is in this thread; when nothing is, it is the person's own open jobs elsewhere.
    const inThread = jobs.openForSlack({ channel, threadTs });
    const open = inThread.length ? inThread : jobs.openForSlack({ slackId: asker.id });
    if (!open.length) return "I'm not making anything for you right now.";
    const lines = [];
    for (const j of open) {
      const what = j.params?.label ?? "that";
      const r = jobs.cancel(j.id, { slackId: asker.id, name: asker.name, isOwner: owner });
      if (r.ok) lines.push(r.effect === "stopping" ? `Stopping ${what} at its next step; it won't be sent.` : r.effect === "cancelled" ? `Stopped ${what}.` : `Okay, ${what} won't come to this thread.`);
      else if (r.reason === "not-yours") lines.push(`${what} was asked by ${r.askedBy ?? "someone else"}: only they or ${store.ownerName()} can stop it.`);
    }
    return lines.join("\n") || "I'm not making anything for you right now.";
  }

  // ---- one Slack event ---------------------------------------------------------------------------------------------------------
  /** Works on one app_mention or direct message. Never throws: a failure becomes a plain reply. */
  async function processEvent(payload) {
    // Reserve synchronously before the first await; other background work does not consume answer slots.
    const admitted=activeAnswers<MAX_IN_FLIGHT;
    if(admitted)activeAnswers++;
    const total=deadline(answerTimeoutMs);
    const workBudget=deadline(answerTimeoutMs-Math.min(5000,answerTimeoutMs/5),total.signal);
    const e=payload.event;
    const scope={signal:workBudget.signal,extendForDocument:()=>{
      total.extendTo(documentAnswerTimeoutMs);
      workBudget.extendTo(documentAnswerTimeoutMs-Math.min(5000,documentAnswerTimeoutMs/5));
    },canReply:e.type==='app_mention'||e.channel_type==='im'||store.inThread(e.channel,e.thread_ts||e.ts)};
    try {
      return await answerScope.run(scope,()=>guarded(()=>admitted?processEventOnce(payload):scope.canReply?post(e.channel,e.thread_ts||e.ts,POLITE_BUSY):undefined));
    } catch(error) {
      state.lastError=safeText(error?.message||error).slice(0,200);
      // Reserve the final part of the same total budget for a visible timeout, including delivery.
      scope.trace?.answer("This answer took too long. Please try again or ask about one client at a time.", "timeout");
      if(workBudget.signal.aborted && scope.canReply && !scope.replied){
        try {await answerScope.run({signal:total.signal},()=>guarded(()=>scope.sendReply
          ? scope.sendReply("This answer took too long. Please try again or ask about one client at a time.")
          : post(e.channel,e.thread_ts||e.ts,"This answer took too long. Please try again or ask about one client at a time.")));}
        catch { /* Slack may itself be unavailable; the slot still ends within the budget. */ }
      }
    } finally {
      workBudget.close();total.close();
      if(admitted)activeAnswers--;
      if (e) store.clearPending?.(`${e.channel}:${e.ts}`);
    }
  }
  async function processEventOnce(payload) {
    const event = payload.event;
    const scope=answerScope.getStore();
    const channel = event.channel;
    const threadTs = event.thread_ts || event.ts;
    // "Got it" and "done" on the person's own message: 👀 while working, ✅ when answered, ⚠️ when it went wrong. Needs reactions:write;
    // without it (or if Slack refuses) the answer still goes out and the problem is kept for Settings, once.
    let seen = false;
    const react = async (name, remove = false) => {
      try {
        await slack(remove ? "reactions.remove" : "reactions.add", { channel, timestamp: event.ts, name });
        return true;
      } catch (e) {
        if (e?.slackError === "missing_scope" && !state.reactionScopeNoted) {
          state.reactionScopeNoted = true;
          state.lastError = "Add the reactions:write permission in the Slack app (OAuth & Permissions), then reinstall, so I can react 👀 / ✅.";
        }
        return false;
      }
    };
    // A short "working on it" line (📄 Pulling the report…, 📈 Checking the rankings…, or a general one) when the answer takes more than a few seconds (2026-11-13, Kalraj: the asker could not tell RankLens was working).
    // The answer then replaces that message, so the thread does not keep a stale "working" line.
    let holdTimer = null, holding = null;
    const startHolding = (asked) => {
      holdTimer = setTimeout(() => {
        holding = slack("chat.postMessage", { channel, thread_ts: threadTs, text: holdLine(asked), unfurl_links: false, unfurl_media: false })
          .then((j) => j?.ts ?? null)
          .catch(() => null);
      }, holdAfterMs);
      holdTimer.unref?.();
    };
    const sendReply = async (text) => {
      clearTimeout(holdTimer);
      const ts = holding ? await holding : null;
      if (!ts) {await post(channel, threadTs, text);if(scope)scope.replied=true;return;}
      const [first, ...rest] = chunksOf(toSlackText(safeText(text)));
      try {
        await slack("chat.update", { channel, ts, text: first });
      } catch {
        await post(channel, threadTs, first);
      }
      for (const part of rest) await slack("chat.postMessage", { channel, thread_ts: threadTs, text: part, unfurl_links: false, unfurl_media: false });
      store.rememberThread(channel, threadTs);
      state.lastReplyAt = now();
      if(scope)scope.replied=true;
    };
    if(answerScope.getStore())answerScope.getStore().sendReply=sendReply;
    const finish = async (name) => {
      if (seen) await react("eyes", true);
      await react(name);
    };
    let tracer = null;
    try {
      const botId = payload.authorizations?.[0]?.user_id || state.botUserId || (state.botUserId = (await slack("auth.test")).user_id);
      state.botUserId = botId;
      // A thread may predate the SQLite membership list. Read it without answering unless this bot actually replied there.
      if (event.type === "message" && event.channel_type !== "im" && !store.inThread(channel,threadTs)) {
        let cursor,joined=false;
        try { do {
          const page=await slack("conversations.replies",{channel,ts:threadTs,limit:100,...(cursor?{cursor}:{})},{get:true});
          joined=(page.messages??[]).some(m=>m.user===botId && m.ts!==event.ts);
          cursor=page.response_metadata?.next_cursor;
        } while(!joined && cursor); } catch(e) {
          state.lastError=safeText(e.message);
          return; // No proof we joined: do not post even an error into someone else’s thread.
        }
        if(!joined)return;
        store.rememberThread(channel,threadTs);
      }
      if(scope)scope.canReply=true;
      const asker = await whoIs(event.user);
      const text = await mentionsToNames(event.text, botId);
      // "Sir" for the owner. Until an owner is set in Settings → Slack bot → Team, the owner's first name (Kalraj) stands in.
      const noOwnerSet = !store.team().some((m) => m.role === "owner");
      const first = (s) => String(s ?? "").trim().split(/\s+/)[0].toLowerCase();
      const ownerLike = asker.role === "owner" || (noOwnerSet && first(asker.name) === first(store.ownerName()));
      // Every message the bot handles gets a trace: who asked, the question, each tool call, how it ended (Settings → Slack bot, MCP slack_trace).
      tracer = makeTracer({ channel, threadTs, messageTs: event.ts, askerId: asker.id, askerName: asker.name, isOwner: ownerLike, question: text });
      if (scope) scope.trace = tracer;
      const sweet = sweetReply(text, ownerLike ? { ...asker, role: "owner" } : asker);
      // Greetings and fun replies are instant: no 👀, but still a ✅ so every message shows it was handled.
      if (sweet) return void (await post(channel, threadTs, sweet), tracer.answer(sweet, "greeting"), await react("white_check_mark"), sweetEmoji(text) && await react(sweetEmoji(text)));
      // "stop that": cancels this person's open report jobs without the AI (it still works with the AI allowance used up).
      if (wantsStop(text)) {
        const said = stopJobs({ channel, threadTs, asker, owner: ownerLike });
        if (said) return void (await post(channel, threadTs, said), tracer.tool({ name: "stop_jobs", outcome: "ok", detail: said, ms: 0 }), tracer.answer(said, "stopped"), await react("white_check_mark"));
      }
      // "What did you do?": the owner reads the trace of this thread. Written from stored steps in code (no AI, so it works with the allowance used up).
      if (wantsTrace(text)) {
        let rows = store.traces?.({ channel, threadTs, limit: 20 })?.traces.filter((t) => t.messageTs !== event.ts) ?? [];
        if (!rows.length && event.channel_type === "im") rows = store.traces({ channel, limit: 6, days: 1 }).traces.filter((t) => t.messageTs !== event.ts);
        const said = ownerLike ? formatTrace(rows.reverse()) : `I only show my log to ${store.ownerName()}. Ask ${store.ownerName()} to ask me.`;
        return void (await post(channel, threadTs, said), tracer.answer(said, ownerLike ? "trace" : "refused"), await react("white_check_mark"));
      }
      if (!env.OPENAI_API_KEY) return void (await post(channel, threadTs, POLITE_NOT_READY), tracer.answer(POLITE_NOT_READY, "not-ready"));
      if (!text) { const hi = "Hi! Ask me about a client's keywords, rankings, map grid, reports, costs or tracking. If you want something done, I'll log it for Kalraj."; return void (await post(channel, threadTs, hi), tracer.answer(hi, "empty")); }
      seen = await react("eyes");
      startHolding(text);
      const hist = await history(event, botId);
      const ctx = {
        signal:answerScope.getStore()?.signal,
        fromName: asker.name,
        fromSlackId: asker.id,
        channel,
        threadTs,
        messageTs: event.ts,
        text,
        isOwner: ownerLike,
        isDm: event.channel_type === "im",
        copyOwner: async (text,requestId) => {
          const owner = store.team().find(m => /^kalraj\b/i.test(m.name));
          if (!owner) return false;
          if (!store.claimDelivery(`request-copy:${requestId}`)) return false;
          const dm = await slack("conversations.open",{users:owner.slackId});
          await post(dm.channel.id,undefined,text);
          return true;
        },
        // What report_pdf needs from the bot: attach a file in this thread, and keep a problem for Settings (never a key).
        uploadFile: (f) => uploadFile({ ...f, channel, threadTs }),
        noteError,
      };
      attachJobs();
      const { text: reply, emoji, outcome } = await answer({ asker: ownerLike ? { ...asker, role: "owner" } : asker, ctx, history: hist.length ? hist : [{ role: "user", content: `${asker.name}: ${text}` }], tracer });
      const replyText = ownerLike ? reply : reply.replace(/https?:\/\/[^\s<>|)]+/g, url => publicUrl && url.startsWith(publicUrl) ? "[ask Kalraj for this item]" : url);
      await sendReply(replyText);
      tracer.answer(replyText, outcome ?? "answered");
      await finish("white_check_mark");
      if (emoji && REACTION_ALLOW.has(emoji)) await react(emoji); // ONE extra reaction that fits; a refused one never breaks the reply
    } catch (e) {
      checkDeadline();
      await finish("warning");
      state.lastError = safeText(e?.message || e).slice(0, 200);
      log.warn?.(`[slack] ${state.lastError}`);
      tracer?.answer(POLITE_ERROR, "error");
      try {
        await sendReply(POLITE_ERROR);
      } catch {
        /* Slack itself is the problem: nothing more to do */
      }
    } finally {clearTimeout(holdTimer);}
  }

  function work(promise) {
    const p = promise.finally(() => inFlight.delete(p));
    inFlight.add(p);
    return p;
  }

  /** Should this event be answered? Mentions and direct messages from people only. */
  function wanted(payload, botIdGuess) {
    const e = payload.event;
    if (!e || !e.user || !e.channel || !e.ts) return false;
    if (e.bot_id || e.subtype) return false;
    if (e.user === (payload.authorizations?.[0]?.user_id || botIdGuess)) return false;
    if (e.type === "app_mention") return true;
    if (e.type === "message" && e.channel_type === "im") return true;
    if (e.type === "message" && ["channel", "group"].includes(e.channel_type) && e.thread_ts && e.thread_ts !== e.ts) return !String(e.text??"").includes(`<@${payload.authorizations?.[0]?.user_id || botIdGuess}>`);
    return false;
  }

  /** POST /api/slack/events */
  async function handle(req, res) {
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, code: "method" }), true;
    let raw;
    try {
      raw = await rawBodyOf(req);
    } catch (e) {
      return sendJson(res, e?.status ?? 400, { ok: false, code: "body" }), true;
    }
    const secret = env.SLACK_SIGNING_SECRET;
    if (!secret) return sendJson(res, 503, { ok: false, code: "slack-not-configured" }), true;
    const good = verifySlackSignature({ signingSecret: secret, rawBody: raw, timestamp: req.headers["x-slack-request-timestamp"], signature: req.headers["x-slack-signature"], nowMs: now() });
    if (!good) return sendJson(res, 401, { ok: false, code: "bad-signature" }), true;
    let payload;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return sendJson(res, 400, { ok: false, code: "not-json" }), true;
    }
    if (payload.type === "url_verification") return sendJson(res, 200, { challenge: String(payload.challenge ?? "") }), true;
    // Acknowledge promptly; event/message deduplication decides whether a retry is unseen.
    sendJson(res, 200, { ok: true });
    state.lastEventAt = now();
    if (payload.type !== "event_callback" || !wanted(payload, state.botUserId)) return true;
    if (payload.event_id && !store.firstSight(payload.event_id)) return true;
    const key = `${payload.event.channel}:${payload.event.ts}`;
    if (seenMessages.has(key)) return true;
    seenMessages.set(key, now());
    for (const [k, at] of seenMessages) if (now() - at > 600_000) seenMessages.delete(k);
    state.handled++;
    const jobs = attachJobs();
    if (jobs) {
      // The message is a job: the same one again (Slack re-sending during a deploy) joins it and is ignored; a restart re-queues it while it is recent.
      const e = payload.event;
      const last = jobs.latestFor("slack_answer", key, "*");
      if (last && last.state !== "queued" && last.state !== "running" && now() - (last.finishedAt ?? 0) < 600_000) return true; // answered a moment ago, before a restart forgot it
      const r = jobs.enqueue({ kind: "slack_answer", client: key, month: "*", who: { slackId: e.user }, where: { type: "slack", channel: e.channel, threadTs: e.thread_ts || e.ts }, params: { payload } });
      if (r.joined) return true;
    } else {
      store.savePending?.(key, payload);
      void work(processEvent(payload));
    }
    return true;
  }

  async function handleInteraction(req,res) {
    if(req.method!=="POST")return sendJson(res,405,{ok:false}),true;
    let raw;
    try {raw=await rawBodyOf(req);} catch {return sendJson(res,400,{ok:false}),true;}
    if(!verifySlackSignature({signingSecret:env.SLACK_SIGNING_SECRET,rawBody:raw,timestamp:req.headers["x-slack-request-timestamp"],signature:req.headers["x-slack-signature"],nowMs:now()}))return sendJson(res,401,{ok:false,code:"bad-signature"}),true;
    let p;
    try {p=JSON.parse(new URLSearchParams(raw.toString()).get('payload'));}catch{return sendJson(res,400,{ok:false}),true;}
    if(p?.type!=="block_actions" || p.actions?.length!==1 || p.actions[0].action_id!=="ranklens_approve")return sendJson(res,400,{ok:false}),true;
    if(p.user?.id!==store.kalrajId() || !store.kalrajId())return sendJson(res,200,{response_type:"ephemeral",text:"Only Kalraj can approve."}),true;
    sendJson(res,200,{ok:true});
    void work((async()=>{
      let result;
      try {result=await cycle?.approve(p.actions[0].value,p.user.id);} catch(e){result={text:"I could not approve it. Please review it in RankLens.",ok:false};state.lastError=safeText(e.message);}
      if(result)await post(p.channel?.id,p.message?.thread_ts||p.message?.ts,result.text);
    })().catch(e=>{state.lastError=safeText(e.message);}));
    return true;
  }

  // ---- telling Slack how a request ended ---------------------------------------------------------------------------------------
  const noticeText = (r) =>
    r.status === "done"
      ? `<@${r.from.slackId}> #${r.id} is done${r.note ? `: ${r.note}` : "."}`
      : `<@${r.from.slackId}> ${r.for} won't be doing #${r.id}${r.note ? `: ${r.note}` : "."}`;
  /** Posts the done / declined notice in the thread the request was made in. Returns true when it was posted (or there is nowhere to post it). */
  // A request someone logged for THEMSELF (Kalraj asking, for Kalraj) is closed quietly: telling him "Kalraj won't be doing #10" in his own thread
  // is noise (2026-11-13: closing 9 self-logged duplicates posted 9 pings).
  const selfAsked = (r) => { const f = (x) => String(x ?? "").trim().split(/\s+/)[0].toLowerCase(); return !!r?.for && f(r.from?.name) === f(r.for); };
  async function notify(r) {
    if (!r?.slack?.channel) return true;
    if (selfAsked(r)) { store.markNotified(r.id, r.status); return true; }
    if (!token()) return false;
    try {
      await post(r.slack.channel, r.slack.threadTs || r.slack.messageTs, noticeText(r));
      store.markNotified(r.id, r.status);
      return true;
    } catch (e) {
      store.noteTry(r.id);
      state.lastError = safeText(e?.message || e).slice(0, 200);
      log.warn?.(`[slack] could not post the notice for #${r.id}: ${state.lastError}`);
      return false;
    }
  }
  async function sweep() {
    attachJobs();
    for (const r of store.pendingNotices()) await notify(r);
    if (token()) {
      const dm = async(user,text)=>{const opened=await slack("conversations.open",{users:user});await post(opened.channel.id,undefined,text);};
      await cycle?.tick({dm,uploadToUser:async(user,file)=>{const opened=await slack("conversations.open",{users:user});await uploadFile({...file,channel:opened.channel.id});},approvalButton:async(user,batch)=>{
        // One message per month: a header, then per draft a line (name + review link) with its own Approve button. Slack allows 50 blocks a
        // message, so a very long month is split into parts of 45.
        const opened=await slack("conversations.open",{users:user});
        const items=batch.items??[];
        for(let i=0;i<items.length;i+=45){
          const part=items.slice(i,i+45);
          const blocks=[{type:"section",text:{type:"mrkdwn",text:i===0?`*${batch.head}*`:`*${batch.monthName}, continued*`}},
            ...part.map(r=>({type:"section",text:{type:"mrkdwn",text:`*${r.name}* · <${publicUrl}/?client=${encodeURIComponent(r.client)}&screen=reports|Review>`},
              accessory:{type:"button",action_id:"ranklens_approve",text:{type:"plain_text",text:"Approve"},value:r.nonce,confirm:{title:{type:"plain_text",text:"Approve this report?"},text:{type:"mrkdwn",text:`${r.name}, ${batch.monthName}. This locks the reviewed draft. Ali gets the approved PDF. Nothing goes to a client.`},confirm:{type:"plain_text",text:"Approve"},deny:{type:"plain_text",text:"Go back"}}}}))];
          await slack("chat.postMessage",{channel:opened.channel.id,text:i===0?batch.head:`${batch.monthName}, continued`,blocks});
        }
      }});
      await workflow?.reminders(post);
      await scheduler?.tick({post,dm:async(user,text)=>{
        const dm=await slack("conversations.open",{users:user});
        await post(dm.channel.id,undefined,text);
      }});
    }
  }
  let timer = null;
  let testingModel = false;

  return {
    /** Two small guarded AI calls prove a tool round trip. No Slack message or RankLens business data is used. */
    async testModel(modelId) {
      if (!env.OPENAI_API_KEY) return {ok:false,error:"Save an OpenAI API key first."};
      if (testingModel) return {ok:false,error:"A model test is already running. Try again shortly."};
      testingModel = true;
      try {
        const proof = String(crypto.randomInt(100,1000));
        const definitions = [{type:"function",function:{name:"ranklens_model_check",description:"Read the saved rank for a synthetic RankLens test keyword.",parameters:{type:"object",properties:{},additionalProperties:false}}}];
        const messages = [{role:"system",content:"For this connection test, call ranklens_model_check once to read a saved rank. After it returns, reply with its value as digits only. Never guess the rank."},{role:"user",content:"What is the saved rank for the test keyword?"}];
        const options = {modelId,definitions,purpose:"model-test"};
        const first = await chat(messages,{type:"function",function:{name:"ranklens_model_check"}},options);
        if(!first.ok)return {ok:false,error:first.error??first.reason??"Daily AI allowance reached."};
        const calls = first.message.tool_calls??[];
        if(calls.length!==1||calls[0].function?.name!=="ranklens_model_check")return {ok:false,error:"The model did not complete the requested tool call."};
        messages.push(first.message,{role:"tool",tool_call_id:calls[0].id,content:JSON.stringify({keyword:"RankLens connection test",value:proof})});
        const second = await chat(messages,"none",options);
        if(!second.ok)return {ok:false,error:second.error??second.reason??"Daily AI allowance reached."};
        if(!String(second.message.content??"").includes(proof))return {ok:false,error:"The model did not read the tool result correctly.",diagnostics:{finishReason:second.finish,reply:safeText(String(second.message.content??"").slice(0,300))}};
        return {ok:true,model:modelId,toolCalling:true,costUsd:first.usd===null||second.usd===null?null:first.usd+second.usd,
          message:`${modelId} passed: it called a tool and read the result. Test usage is recorded in AI costs.`};
      } finally {testingModel=false;}
    },
    handle,
    handleInteraction,
    processEvent,
    /** Attaches the bot to the job list (delivery, notices, the answer kind): the server calls it as soon as the list exists, before the runner starts. */
    attachJobs,
    notify,
    sweep,
    /** Checks every minute for notices that could not be posted yet (Slack was down, or the server restarted first). */
    start() {
      attachJobs();
      // Messages a restart cut off: recent ones are answered now; older ones get a short note to ask again. Never twice.
      const cutOff = store.pending?.() ?? [];
      if (cutOff.length && token()) void (async () => {
        for (const p of cutOff) {
          const e = p.payload?.event;
          if (!e) { store.clearPending(p.key); continue; }
          if (now() - p.at <= RESUME_WITHIN_MS) {
            const k = `${e.channel}:${e.ts}`;
            if (seenMessages.has(k)) continue;
            seenMessages.set(k, now());
            await work(processEvent(p.payload)).catch(() => {});
          } else {
            store.clearPending(p.key);
            await post(e.channel, e.thread_ts || e.ts, "Sorry, I restarted while I was working on this. Please ask me again.").catch(() => {});
          }
        }
      })();
      timer ??= setInterval(() => void sweep().catch(e => {state.lastError=safeText(e.message);}), 60_000);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    /** Everything in flight has finished (tests). */
    idle: async () => {
      while (inFlight.size) await Promise.allSettled([...inFlight]);
    },
    /** For Settings: what is set up. Never a key. */
    status() {
      return {
        configured: { slackToken: !!token(), signingSecret: !!env.SLACK_SIGNING_SECRET, openai: !!env.OPENAI_API_KEY },
        ready: !!token() && !!env.SLACK_SIGNING_SECRET && !!env.OPENAI_API_KEY,
        automation: settingsFor(store),
        model: model(),
        aiSpend: aiSpendSummary(store.aiUsage?.() ?? [], monthContext(now())),
        sendDraftPdfs: false,
        defaultModel: DEFAULT_MODEL,
        models: Object.entries(MODEL_PRICES).filter(([id]) => id !== "gpt-4.1-nano").map(([id, p]) => ({
          id, inPerMillion: p.in, outPerMillion: p.out,
          ...(id === "gpt-5-nano" ? { notice: "GPT-5 nano retires on December 11, 2026. Switch to GPT-6 Luna before then." } : {}),
        })),
        requestUrl: `${publicUrl}/api/slack/events`,
        lastEventAt: state.lastEventAt,
        lastReplyAt: state.lastReplyAt,
        lastError: state.lastError,
        eventsHandled: state.handled,
      };
    },
  };
}
