// ---------------------------------------------------------------------------
// Truthful answers for the Slack bot (docs/SLACK-BOT.md, "Bot v2"). Pure functions, no imports, no I/O:
//
//   proof words    whenPt / timesWord: how a build time and a build count are said, the same everywhere (tools, trace, recheck).
//   claim guard    findUnbackedClaim: a first-person claim of an action ("I refreshed it", "the PDF is attached") in the AI's own words is allowed
//                  only when a tool result IN THIS TURN says that action happened (proof.happened === true). Otherwise the bot does not post it.
//   detectors      wantsTrace ("what did you do?"), wantsRecheck ("are you sure?"): both are answered from stored facts, not from the AI's memory.
//   trace text     formatTrace: the owner's "what did you do?" answer, written from the trace rows of the thread. checkedLine: "Checked: ...".
// ---------------------------------------------------------------------------

const ZONE = "America/Los_Angeles";

/** "Sun 15 Nov 5:11 AM PT" (Pacific, the owner's clock) from a time in ms; "an unknown time" when there is none. */
export function whenPt(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return "an unknown time";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month} ${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()} PT`;
}
/** "14 Nov" (Pacific) from a time in ms; "" when there is none. */
export function dayPt(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, day: "numeric", month: "short" }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month}`;
}
/** "built 61 times" / "built once". */
export const timesWord = (n) => (Number.isFinite(Number(n)) && n != null ? (Number(n) === 1 ? "built once" : `built ${n} times`) : null);

/** "built Sun 15 Nov 5:11 AM PT (built 61 times)" from a stored report row's { builtAt, builds }. */
export const builtText = (st) => (st ? `${st.builtAt ? `built ${whenPt(st.builtAt)}` : "build time not on record"}${timesWord(st.builds) ? ` (${timesWord(st.builds)})` : ""}` : "no report stored yet");

/** The short form inside a sentence that already has brackets: "built Sun 15 Nov 5:11 AM PT, build 61". */
export const builtShort = (st) => (st ? `${st.builtAt ? `built ${whenPt(st.builtAt)}` : "build time not on record"}${Number.isFinite(Number(st.builds)) && st.builds != null ? `, build ${st.builds}` : ""}` : "no report stored yet");

// ---- the claim guard --------------------------------------------------------------------------------------------------------------
/**
 * What the AI may not say it did unless a tool result of this turn shows it. `actions` are the tools whose proof (happened: true) backs the claim.
 * The patterns are narrow on purpose (a first-person verb, or "the report/PDF is/has been ..."): a data answer that merely mentions a report, a
 * build time or "refreshed" as a date label must not be caught.
 */
export const CLAIMS = [
  // First person only, or "the report/draft/PDF has been refreshed": a read answer says "5 tasks were marked done" or "request #12 was logged on 14 Nov"
  // about the past, and that is data, not a claim that I just did something.
  { kind: "refreshed or rebuilt a report", actions: ["refresh_report"], re: /\b(?:i|we)(?:'ve|\s+have|\s+just|\s+also|\s+did)?\s+(?:just\s+)?(?:refreshed|rebuilt|re-built|rebuild)\b|\b(?:report|draft|pdf)\b[^.\n]{0,50}\b(?:has been|have been|is now|are now)\s+(?:refreshed|rebuilt|re-built)\b/i },
  { kind: "sent or attached a file", actions: ["report_pdf", "client_document", "refresh_report"], re: /\b(?:i|we)(?:'ve|\s+have|\s+just)?\s+(?:sent|attached|posted|uploaded|shared|dropped)\b[^.\n]{0,50}\b(?:pdf|report|file|document|draft|doc)\b|\b(?:pdf|report|file|document|draft|doc)\b[^.\n]{0,50}\b(?:is|are|has been|have been)\s+(?:now\s+)?attached\b|\b(?:pdf|report|file|document|draft|doc)\b[^.\n]{0,30}\b(?:is|are)\s+(?:now\s+)?posted\s+(?:above|here|below|in this thread)\b|\battached above\b|\bhere(?:'s| is) the (?:pdf|report|file|draft)\b/i },
  { kind: "logged a request", actions: ["log_request", "log_done_work"], re: /\b(?:i|we)(?:'ve|\s+have|\s+just)?\s+(?:logged|filed|raised)\b/i },
  { kind: "closed a task", actions: ["close_work"], re: /\b(?:i|we)(?:'ve|\s+have|\s+just)?\s+(?:closed|marked)\b[^.\n]{0,60}\b(?:done|complete|closed)\b/i },
];

/**
 * The first claim in `text` that no proof backs. `proofs` are the proof objects the tools returned in THIS turn.
 * Returns { kind, match } or null.
 */
export function findUnbackedClaim(text, proofs = []) {
  const t = String(text ?? "");
  for (const c of CLAIMS) {
    const m = c.re.exec(t);
    if (!m) continue;
    const backed = proofs.some((p) => p?.happened === true && c.actions.includes(p.action));
    if (!backed) return { kind: c.kind, match: m[0] };
  }
  return null;
}

/** The nudge sent to the AI once when its draft claims something no tool result shows. */
export const claimNudge = (claim) => `STOP: your draft answer says you ${claim.kind} ("${String(claim.match).slice(0, 80)}"), but no tool result in THIS turn shows that happened. Never claim an action without one. Either call the tool that does it (refresh_report, report_pdf, log_request, client_document), or, if you are talking about something done earlier, call monthly_report or recheck_last_action and quote what is stored now (the build time, the state). Then answer again, short.`;
/** What is posted when the AI claims it a second time: the claim never goes out. */
export const NO_ACTION_LINE = "I can't confirm that I did that: no action ran in this reply, so I won't say it happened. Tell me what to do (for example \"refresh Fick's Detailing October\") and I'll run it and show you what changed, or ask me to check what's stored now.";

// ---- detectors --------------------------------------------------------------------------------------------------------------------
/** "what did you do?", "which tools did you use?", "show me your steps": the owner asks for the trace of the thread. ("How did you get that?" is not this: the AI answers it, and its "Checked:" line names the sources.) */
export function wantsTrace(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/<@\w+>/g, " ");
  return /\bwhat (?:did|have|had) you (?:just |actually |really )?(?:do|done|run|call|check|use|look at|touch)\b/.test(t)
    || /\bwhich (?:tools?|steps?|calls?|reads?|data) (?:did|have|were) you\b/.test(t)
    || /\bwhat (?:tools?|steps?|calls?) (?:did|do) you (?:use|run|call|take)\b/.test(t)
    || /\b(?:show|give|tell)(?: me)? (?:me )?(?:your|the) (?:steps|trace|work|log|tool calls?)\b/.test(t)
    || /\bwhat('?s| is| was) your (?:trace|log)\b/.test(t);
}
/** "are you sure?", "did you really refresh it?": the answer is the stored state read again, not the same words repeated. */
export function wantsRecheck(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  return /\b(?:are you|you) (?:really |completely |absolutely )?(?:sure|certain)\b/.test(t)
    || /\bdid you (?:really|actually|truly|even)\b/.test(t)
    || /\bhave you (?:really|actually|truly)\b/.test(t)
    || /\b(?:is that|is it) (?:really |actually )?(?:true|right|correct|accurate)\b/.test(t)
    || /\b(?:double|re)-?check\b/.test(t)
    || /\bcan you (?:confirm|verify|prove)\b/.test(t);
}

/**
 * Which thing a question asks "did you really…?" about: "did you really rebuilt the report?" is about a rebuild, "did you send the PDF?" about a file,
 * "did you log it?" about a request, "did you close it?" about a task. null when it names none ("are you sure?"): then it is the last thing I did.
 */
export function claimKindOf(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (/\b(?:re-?build\w*|re-?built|refresh\w*|re-?generat\w*|re-?made|updat\w*)\b/.test(t)) return "rebuild";
  if (/\b(?:sent|send\w*|attach\w*|upload\w*|post(?:ed)?|pdf|file|document)\b/.test(t)) return "file";
  if (/\b(?:logg?\w*|request\w*|filed)\b/.test(t)) return "request";
  if (/\b(?:clos\w*|marked|mark|done)\b/.test(t)) return "task";
  return null;
}

/**
 * "Give me the Maps rankings of all the keywords", "I need all 44 keywords rankings", "every keyword's rank": the person wants EVERY row. The answer is built in
 * code from the read (keyword_rank_list), never summarised and never "narrow it down".
 */
export function wantsAllRanks(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (/\b(reports?|pdfs?)\b/.test(t)) return false;
  return /\b(all|every|each|entire|complete|full)\b/.test(t) && /\b(keywords?|rank(?:ing)?s?|positions?)\b/.test(t) && /\b(rank(?:ing)?s?|positions?|maps?|google|where)\b/.test(t) && !/\b(what changed|moved|changes?|gains?|losses|drops?)\b/.test(t);
}
/**
 * "Refresh the report", "send me Fick's report 'Refreshed/Rebuilt' one", "rebuild it, then send the PDF", "update the draft": a rebuild is asked for, in
 * either order with the word report, draft or PDF, in any form (refresh, refreshed, rebuild, rebuilt, re-run, update, fresh). NOT a question about a past rebuild
 * ("when was it rebuilt?", "last refreshed"), and not a rankings refresh (wantsRankRefresh) unless the report itself is named.
 */
export function wantsReportRefresh(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/<@\w+>/g, " ").trim();
  if (!/\b(?:reports?|drafts?|pdfs?)\b/.test(t)) return false;
  if (/^(?:when|was|were|has|have|had|how (?:often|many|long)|what time)\b/.test(t) || /\blast (?:refresh\w*|rebuil\w*|rebuilt|updated)\b/.test(t)) return false;
  if (/\b(?:any|an|no|latest|status|quick|new)\s+updates?\b/.test(t)) return false;
  return /\b(?:refresh\w*|re-?build\w*|rebuil\w*|re-?built|re-?run\w*|re-?generat\w*|redo|fresh|updat\w*)\b/.test(t);
}
/**
 * "Log hunchotints.com/window-tinting Schema Update today", "log that we did the title update for Fick's", "record the schema work on <page>": DONE work to record,
 * not a request (log_done_work). Not "log a request ...", and not a bare question about logging ("can you log inside RankLens?": the AI answers that one).
 */
export function wantsLogDone(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/<@\w+>/g, " ").trim();
  if (/\brequests?\b/.test(t) || /\?\s*$/.test(t)) return false;
  if (!/\b(?:log|record)\b/.test(t)) return false;
  const done = /\b(?:today|yesterday|done|did|finished|completed|just)\b|\b\d{4}-\d{2}-\d{2}\b/.test(t);
  const what = /\b[\w-]+\.(?:com|net|org|co|io|us|biz)\b|\b(?:schema|title|meta|copy|heading|redirect|internal links?|sitemap|speed|canonical|indexing|alt text|faq|blog|page)\b/.test(t);
  return done && what;
}
/** "What's missing for Fick's?", "is Buffalo set up?", "what do we need for X?": a plain list of what is not set up yet (client_gaps). */
export function wantsMissing(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  return /\bwhat(?:'s|s| is| are)?\s+(?:still\s+|else\s+)?(?:missing|not set up|left to set up|left to do for|not done)\b/.test(t)
    || /\b(?:anything|something)\s+(?:still\s+)?missing\b/.test(t)
    || /\bis\s+.{1,40}?\s+(?:fully\s+)?set ?up\b/.test(t)
    || /\bwhat do we (?:still )?need\b/.test(t)
    || /\bset ?up (?:status|gaps?)\b/.test(t)
    || /\bwhat(?:'s|s| is)? (?:left|remaining) (?:to set up|for)\b/.test(t);
}

// ---- the trace as text ------------------------------------------------------------------------------------------------------------
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** Short, safe arguments: key=value, strings clipped, nothing long. */
export function shortArgs(args) {
  const parts = [];
  for (const [k, v] of Object.entries(args ?? {})) {
    if (v == null || v === "") continue;
    parts.push(`${k}=${clip(Array.isArray(v) ? v.join(",") : typeof v === "object" ? JSON.stringify(v) : v, 40)}`);
  }
  return clip(parts.join(", "), 160);
}
/** The outcome words of one tool result, for the trace: what the proof says, else ok / error. */
export function toolOutcome(out) {
  const p = out?.proof;
  if (p) {
    const what = p.happened ? (p.changed === false ? "done, nothing changed" : p.changed === true ? "done, changed" : "done") : `not done${p.reason ? ` (${p.reason})` : ""}`;
    return { outcome: what, detail: clip(out.exactReply ?? p.summary ?? "", 300), proof: p };
  }
  if (out?.isError) {
    let msg = "";
    try {
      msg = JSON.parse(out.text)?.error ?? "";
    } catch {
      msg = String(out?.text ?? "");
    }
    return { outcome: "error", detail: clip(msg, 300), proof: null };
  }
  return { outcome: "ok", detail: "", proof: null };
}

/** The read tools' plain names, for the "Checked:" line. */
const SOURCE_LABELS = {
  rank_check_info: "stored rank checks and schedule", keyword_rank_list: "tracked keywords and their stored checks", client_gaps: "setup status and stored client facts", tracked_keywords: "tracked keywords", rank_positions: "rank positions", rank_changes: "rank changes (Search Console)", map_grid: "map grid scan", map_grid_competitors: "map grid competitors",
  monthly_report: "stored monthly report", reports_status: "report status", work_items: "work plan", costs_this_month: "costs", tracking_health: "tracking health",
  all_clients_snapshot: "all-clients snapshot", client_info: "client record", onboarding_status: "setup status", list_clients: "client list", my_requests: "requests",
  rank_history: "rank history", serp_changes: "Google results changes", competitor_positions: "competitor positions", gbp_reviews: "Google reviews", gbp_posts_photos: "Google posts and photos",
  gbp_profile_checklist: "Google profile checklist", gbp_changes: "Google listing changes", ai_visibility: "AI visibility", ai_competitors: "AI competitors",
  search_console_status: "Search Console status", search_opportunities: "Search Console opportunities", monthly_summaries: "monthly summaries", alerts: "alerts", link_plan: "link plan",
  link_results: "link results", issue_summary: "issues", ga4_summary: "Analytics (GA4)", change_log: "change log", recheck_last_action: "stored state of my last action", bot_ai_spend: "bot AI spend",
};
/** "Checked: tracked keywords, rank positions" from the read tools actually called, in order, once each. Null when no read ran. */
export function checkedLine(names) {
  const seen = [];
  for (const n of names) {
    const label = SOURCE_LABELS[n];
    if (label && !seen.includes(label)) seen.push(label);
  }
  return seen.length ? `Checked: ${seen.join(", ")}` : null;
}
/**
 * A block printed twice in one answer (2026-11-15, a Buffalo list: the whole block twice) is printed once: the whole text repeated end to end, or a paragraph
 * of 60+ characters that already appeared above. Short repeated lines ("Yes.") and a list's own rows are left alone.
 */
export function withoutRepeats(text) {
  const t = String(text ?? "").trim();
  const half = Math.floor(t.length / 2);
  for (const cut of [half, half - 1, half + 1, half - 2, half + 2]) {
    const a = t.slice(0, cut).trim();
    const b = t.slice(cut).trim();
    if (a.length >= 60 && a === b) return a;
  }
  const seen = new Set();
  return t
    .split(/\n{2,}/)
    .filter((para) => {
      const key = para.replace(/\s+/g, " ").trim();
      if (key.length < 60) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join("\n\n");
}
/** The answer with every "Checked:" the AI wrote taken out (a whole line, or the end of a line it tacked one onto), then the one real line added at the end when reads ran. */
export function withChecked(text, names) {
  const body = withoutRepeats(String(text ?? "").replace(/^\s*[_*]*Checked[_*]*:[^\n]*$/gim, "").replace(/[ \t]*[_*]*Checked[_*]*:[^\n]*/g, "").replace(/\n{3,}/g, "\n\n").trim());
  const line = checkedLine(names);
  return line ? `${body}\n\n${line}` : body;
}

/**
 * The owner's "what did you do?" answer, from the trace rows of the thread (oldest first). Plain Slack text; nothing is made up: every line is a
 * stored step. `traces` are slackStore.traces() rows.
 */
export function formatTrace(traces, { max = 6 } = {}) {
  if (!traces.length) return "I have no record of doing anything in this thread yet (the log starts with this version).";
  const shown = traces.slice(-max);
  const out = [`This is what I did in this thread, from my log (${traces.length} message${traces.length === 1 ? "" : "s"}${traces.length > shown.length ? `, the last ${shown.length} shown` : ""}):`];
  shown.forEach((t, i) => {
    out.push(`*${i + 1}.* ${t.asker?.name ?? "Someone"}, ${whenPt(t.at)}: "${clip(t.question, 120)}"`);
    if (!t.tools.length) out.push("   • no tools called");
    for (const c of t.tools) out.push(`   • ${c.name}${c.args ? ` (${c.args})` : ""} → ${c.outcome ?? "ok"}${c.detail ? `: ${clip(c.detail, 160)}` : ""}${Number.isFinite(c.ms) ? ` · ${c.ms} ms` : ""}`);
    out.push(`   ↳ answer${t.answer?.outcome ? ` (${t.answer.outcome})` : ""}: ${t.answer?.text ? `"${clip(t.answer.text, 160)}"` : "none recorded"}`);
  });
  return out.join("\n");
}
