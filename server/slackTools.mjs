// ---------------------------------------------------------------------------
// What the Slack bot's AI can do (docs/SLACK-BOT.md): a SMALL set of tools, almost all of them READS, run inside this server.
//
//   Reads   the same functions the MCP's read tools run (list_tracked_keywords, positions_table, grid_results, cost_report, ...), reached
//           through the in-process transport (mcp/vaultSource.mjs setTransport), never an HTTP call to our own address (Hostinger refuses it).
//           They are looked up BY NAME in a fixed table (BOT_TOOLS): a name that is not in it is refused, so no write tool of the MCP, and no
//           paid one, can be reached from Slack whatever the AI asks for.
//           work_items lists the real work items (title, client, kind, due, overdue, assignee, done date) by running the MCP's own list_work_items
//           for one client or for every client, then filtering, sorting (most overdue first) and capping the answer here. It only reads.
//   Writes  scoped workflows only: request intake/supplied details, a free draft refresh, and explicit own website/content task closure.
//           None can reach an arbitrary MCP write. Signed owner approval is separate from the AI tool table.
//
// report_pdf prints a STORED monthly report to PDF (the same function as the app's /api/reports/pdf route) and hands it to the bot to attach in the
// Slack thread; it never builds, rebuilds, approves or sends one to a client.
//
// No AI tool spends money, connects Google, approves or sends a report to a client, or deletes anything. The Slack user who asked (their name and Slack id)
// comes from Slack's event, never from the AI's arguments.
// ---------------------------------------------------------------------------

import { reportFileName } from "../src/lib/reports/fileName.ts";
import { readinessCount } from "../src/lib/report/readinessWords.ts";
import { effectiveDue } from "../src/lib/work/board.ts";
import { inScopeRow, leftOutLine, reportableRow, statusOfRow } from "./clientStatus.mjs";
import { createJobs } from "./jobs.mjs";
import { registerDocumentJob, registerPdfJob } from "./jobKinds.mjs";
import { createHash } from "node:crypto";
import { WORK_KINDS } from "../src/lib/work/types.ts";
import { builtShort, builtText, claimKindOf, dayPt, wantsMissing, whenPt } from "./slackTrace.mjs";

/** The tools that DO something. Each returns a `proof` ({ action, happened, ... }) and an exactReply: the bot may claim an action only from these. */
export const ACTION_TOOLS = new Set(["refresh_report", "report_pdf", "log_request", "log_done_work", "close_work", "client_document", "request_info"]);

/** The "working on it" line for a report ask. The bot's own hold line (slackBot.mjs holdLine) is this too, so the two never drift apart. */
export const REPORT_HOLD = "📄 Pulling the report…";

/** How much of one tool's answer the AI is shown. */
const MAX_RESULT_CHARS = 14000;

// ---- clients, named loosely --------------------------------------------------------------------------------------------------------
const hostOf = (d) => String(d ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
const squash = (v) => hostOf(v).replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Which client does a person mean? By id, name, domain (without www), a number or a nickname, loosely: case does not matter, a word's start is
 * enough ("407", "sunset", "nvs"), and so is a piece of the name or domain ("407sunset"). The first tier that matches anything decides:
 * exact, then the start of a word, then anywhere in the name or domain. One match → that client; two or more → the list to ask about.
 * @returns {{ matches: {id:string,name:string,domain?:string|null}[], how: "exact"|"prefix"|"contains"|null }}
 */
export function matchClients(query, clients) {
  const raw = String(query ?? "").trim();
  const q = squash(raw);
  if (!q) return { matches: [], how: null };
  const byId = clients.filter((c) => c.id === raw);
  if (byId.length === 1) return { matches: byId, how: "exact" };
  const qc = q.replace(/ /g, "");
  const tokens = q.split(" ");
  const rows = clients.map((c) => ({ c, name: squash(c.name), host: squash(c.domain) }));
  const tiers = [
    ["exact", (r) => r.name === q || r.host === q || (!!r.c.domain && hostOf(r.c.domain) === hostOf(raw))],
    ["prefix", (r) => tokens.every((t) => `${r.name} ${r.host}`.split(" ").some((w) => w.startsWith(t)))],
    ["contains", (r) => tokens.every((t) => r.name.includes(t) || r.host.includes(t)) || r.name.replace(/ /g, "").includes(qc) || r.host.replace(/ /g, "").includes(qc)],
  ];
  for (const [how, test] of tiers) {
    const hit = rows.filter(test).map((r) => r.c);
    if (hit.length) return { matches: hit, how };
  }
  return { matches: [], how: null };
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Today and the months around it in Pacific time: what "this month" and "last month" mean right now. */
export function monthContext(nowMs = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(nowMs)).map((p) => [p.type, p.value]));
  const y = Number(parts.year);
  const m = Number(parts.month);
  const ym = (yy, mm) => `${yy}-${String(mm).padStart(2, "0")}`;
  const lastY = m === 1 ? y - 1 : y;
  const lastM = m === 1 ? 12 : m - 1;
  const lastEnd = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return {
    today: `${parts.year}-${parts.month}-${parts.day}`,
    thisMonth: ym(y, m),
    thisMonthName: `${MONTH_NAMES[m - 1]} ${y}`,
    thisMonthStart: `${ym(y, m)}-01`,
    lastMonth: ym(lastY, lastM),
    lastMonthName: `${MONTH_NAMES[lastM - 1]} ${lastY}`,
    lastMonthStart: `${ym(lastY, lastM)}-01`,
    lastMonthEnd: `${ym(lastY, lastM)}-${String(lastEnd).padStart(2, "0")}`,
  };
}
/** "2026-10" → "October 2026". */
export const monthName = (ym) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(ym ?? "") ? `${MONTH_NAMES[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}` : String(ym ?? ""));

const PROJECT_PROP = { type: "string", description: "The client, however the person named it: a name, a number or nickname (\"407\"), a domain or an id. A loose name that fits one client is enough: do not ask the person to confirm it." };
const MONTH_PROP = { type: "string", description: "yyyy-mm" };

/**
 * The fixed table. `mcp` names the MCP read tool whose handler runs (null: a custom function below). `pick` lists the arguments passed on;
 * nothing else gets through.
 */
export const BOT_TOOLS = [
  {name:"request_info",mcp:null,description:"Save missing info supplied by the asker in this thread. item must be a named missing item from their request. detail must be copied exactly from their current message. No client facts or credentials are changed.",parameters:{type:"object",properties:{item:{type:"string"},detail:{type:"string"}},required:["item","detail"],additionalProperties:false},pick:["item","detail"]},
  {name: "log_done_work", mcp: null, description: "Use it for \"Log <page> <work> today\", \"log that we did the schema on <page>\", \"record the title update for <client>\": DONE work to record, NOT a request for anyone. It writes a done item on the client's Work Log (the same record the app and MCP write) for the person asking, and returns the item id and exactReply to post. The owner may log for any client; a team member logs their own website or content work; spend and approvals are never logged here. kind: the work kind from the words (schema, title-meta, copy, internal-links, new-page, redirect, speed ...). page: the page address when there is one. Never use log_request for this.", parameters: { type: "object", properties: { project: PROJECT_PROP, kind: { type: "string", enum: WORK_KINDS.filter((k) => k.key !== "disavow").map((k) => k.key), description: "The kind of work, from the person's words." }, page: { type: "string", description: "The page address, as given (hunchotints.com/window-tinting)." }, work: { type: "string", description: "The work in the person's own short words (Schema Update)." }, done_on: { type: "string", description: "yyyy-mm-dd. Leave out for today." } }, required: ["project", "kind"], additionalProperties: false }, pick: ["project", "kind", "page", "work", "done_on"] },
  {name:"close_work",mcp:null,description:"For an explicit done: message with an exact task title or id and proof URL. Only the asker's own website/content work fitting Does may close. SEO, keywords, tracking and reports stay locked.",parameters:{type:"object",properties:{project:PROJECT_PROP,task:{type:"string"},proof:{type:"string"}},required:["project","task","proof"],additionalProperties:false},pick:["project","task","proof"]},
  {name: "waiting_for_me", mcp: null, description: "My own open requests and tasks: use for what is waiting for me.", parameters: {type:"object",properties:{},additionalProperties:false},pick:[]},
  {name: "client_document", mcp: null, description: "Make and attach a document from stored client data. Types: client snapshot, audit summary, action plan, web task sheet, content brief, client update, free-form. Dates and facts come only from stored data. PDF by default; md when asked.", parameters:{type:"object",properties:{project:PROJECT_PROP,type:{type:"string"},topic:{type:"string"},format:{type:"string",enum:["pdf","md"]}},required:["project"],additionalProperties:false},pick:["project","type","topic","format"]},
  {name: "refresh_report", mcp: null, description: "Refresh a monthly DRAFT from stored data using the free app build; attach its DRAFT PDF. Never touches approved reports.", parameters:{type:"object",properties:{project:PROJECT_PROP,month:MONTH_PROP},required:["project"],additionalProperties:false},pick:["project","month"]},
  {name: "keyword_rank_list", mcp: null, mcpReads: ["list_tracked_keywords"], description: "Use it when someone asks for ALL of a client's keyword ranks (\"the Maps rankings of all the keywords\", \"all 44 keywords\", \"every keyword\"). The code builds the COMPLETE list, one line per tracked keyword (its Google map rank, or its Google rank, and the check date) and returns exactReply: post it as it is, never shorten it, never ask to narrow it down. which: map (map pack rank; also when the earlier messages of the thread asked for Maps), google (the phone rank people see) or both.", parameters: { type: "object", properties: { project: PROJECT_PROP, which: { type: "string", enum: ["map", "google", "both"] } }, required: ["project"], additionalProperties: false }, pick: ["project", "which"] },
  {name: "client_gaps", mcp: null, mcpReads: ["onboarding_status", "get_project", "list_tracked_keywords"], description: "What is NOT set up yet for a client, from the same stored checks the Client page and onboarding use: Search Console, Analytics, Google listing access, Business Profile items, competitors, map grid keywords, AI tracking, services without a target page, keywords filed but not tracked ... each with who fixes it. Use it for \"what's missing for X?\", \"is X set up?\", \"what do we need for X?\", and call it after a client status answer. It only reports: it connects and switches nothing on.", parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false }, pick: ["project"] },
  {name: "rank_check_info", mcp: null, mcpReads: ["rank_schedule", "list_serp_checks"], description: "Use it for \"refresh <client>'s rankings\", \"re-run the rank check\", \"update the rankings\": there is NO tool that runs a rank check. It reads when the client's Google ranks were last checked, whether scheduled checks are on and when the next is due, and the price of a fresh check, and returns exactReply to post. A fresh paid check is Kalraj's call in the app. Never log a request for the owner and never make a document for this.", parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false }, pick: ["project"] },
  {name: "recheck_last_action", mcp: null, description: "Read-only. Use it FIRST when someone asks \"are you sure?\", \"did you really do that?\", \"double check\" or \"can you confirm\": it re-reads the STORED state of the last thing I did in this thread (a report rebuild: its build time and build count; the PDF job's state; a request's status) and returns exactReply to post. Never answer \"are you sure\" from memory.", parameters: { type: "object", properties: {}, additionalProperties: false }, pick: [] },
  { name: "list_clients", mcp: null, description: "Every client RankLens tracks: name, domain, id and status (Active SEO, Website only, Off-boarded, Paused, Sample). Start here when someone names a client loosely.", parameters: { type: "object", properties: {}, additionalProperties: false }, pick: [] },
  {
    name: "all_clients_snapshot",
    mcp: "fleet_overview",
    description: "Every client on one page: Search Console clicks, impressions and average position for the last 28 days against the 28 before, open issues, open and overdue work, last activity.",
    parameters: { type: "object", properties: { sort: { type: "string", enum: ["attention", "clicks", "change", "name"] } }, additionalProperties: false },
    pick: ["sort"],
  },
  {
    name: "client_info",
    mcp: "get_project",
    description: "What RankLens holds about one client: business facts, owner, services terms, cities, competitors, and what is still missing.",
    parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "onboarding_status",
    mcp: "onboarding_status",
    description: "Where a client's setup is: which of the setup items are done, missing or waiting for first data, and whether tracking is ready.",
    parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "tracked_keywords",
    mcp: "list_tracked_keywords",
    description: "A client's tracked keywords with their latest Google ranks (say the phone check as \"Google\"; the computer check only when asked), the map position and the change over 7 days. These are RANKS. summary: true gives only counts: use it first for a big client.",
    parameters: {
      type: "object",
      properties: { project: PROJECT_PROP, state: { type: "string", enum: ["tracking", "filed", "retired", "all"], description: "Default tracking." }, summary: { type: "boolean" } },
      required: ["project"],
      additionalProperties: false,
    },
    pick: ["project", "state", "summary"],
  },
  {
    name: "rank_positions",
    mcp: "positions_table",
    description: "A table of tracked keywords from the newest stored Google checks: the rank (phone = \"Google\", the position people see; computer only when asked), ranking page, map pack, date. Never runs a check.",
    parameters: {
      type: "object",
      properties: { project: PROJECT_PROP, keywords: { type: "array", items: { type: "string" }, description: "Default: every tracked keyword." }, devices: { type: "string", enum: ["desktop", "mobile", "both"], description: "desktop = computer, mobile = phone. Default both." } },
      required: ["project"],
      additionalProperties: false,
    },
    pick: ["project", "keywords", "devices"],
  },
  {
    name: "map_grid",
    mcp: "grid_results",
    description: "The newest finished map grid scan for one keyword: average rank, share of top 3, share found, the change since the scan before, and who owns the map. Never starts a scan.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, keyword: { type: "string" }, date: { type: "string", description: "yyyy-mm-dd: the scan on or before this day." } }, required: ["project", "keyword"], additionalProperties: false },
    pick: ["project", "keyword", "date"],
  },
  {
    name: "rank_changes",
    mcp: "rank_movers",
    fixed: { scope: "tracked", limit: 15 },
    description:
      "Search Console AVERAGE position gains and losses of the tracked keywords between two periods (call them \"Search Console average position\", never \"rank\"). For \"this month so far against last month\": start = the first day of this month, end = yesterday, compareStart and compareEnd = the first and last day of last month (the dates are in your instructions). Leave all dates out for the last 28 days against the 28 before.",
    parameters: {
      type: "object",
      properties: { project: PROJECT_PROP, start: { type: "string", description: "yyyy-mm-dd" }, end: { type: "string", description: "yyyy-mm-dd" }, compareStart: { type: "string", description: "yyyy-mm-dd" }, compareEnd: { type: "string", description: "yyyy-mm-dd" } },
      required: ["project"],
      additionalProperties: false,
    },
    pick: ["project", "start", "end", "compareStart", "compareEnd"],
  },
  {
    name: "monthly_report",
    mcp: null,
    description:
      "A client's monthly report. With no month it gives the last FULL month's report AND says which month that is and which month is the current one (so far): tell the person that, and for \"this month\" also give the current month to date from tracked_keywords / rank_positions / rank_changes. With a month, that month. Shows whether it is a draft or approved, its headline, and its link when approved. Never builds, approves or sends one.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, month: MONTH_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project", "month"],
  },
  {
    name: "report_pdf",
    mcp: null,
    description:
      "Sends a client's monthly report as a PDF FILE in this Slack thread. Use it whenever someone asks for the report, the PDF or the file (the team cannot open RankLens, so the PDF is how they get a report). With no month it is the last FULL month. An approved report is sent as it is. For the OWNER an unapproved report is sent too, named DRAFT-… and marked not approved (in a channel or a DM); for the team it is held back with one short line and one request for Kalraj. A client who is off-boarded, website only, paused or a sample has no monthly report: the answer says so in one line and logs nothing. \"ANY N REPORTS\" (\"pull any 5 clients' reports\"): leave project out and give count; it picks active clients only, approved reports first (the owner gets drafts to fill the rest), and says how many were left out. Never answer with a list of refusals. If no report is built for that month it says so. It never builds, approves or sends a report to a client. When it says exactReply, post exactly that.",
    parameters: { type: "object", properties: { project: { ...PROJECT_PROP, description: "One client, however the person named it. Leave out only for \"any N reports\" (then give count)." }, month: MONTH_PROP, count: { type: "integer", description: "How many clients' reports, 1 to 8, when no client was named (\"any 5 reports\" = 5)." } }, additionalProperties: false },
    pick: ["project", "month", "count"],
  },
  {
    name: "costs_this_month",
    mcp: "cost_report",
    description: "What RankLens cost in a month (default this month): the total, by category, vendor and client. Internal numbers.",
    parameters: { type: "object", properties: { month: MONTH_PROP }, additionalProperties: false },
    pick: ["month"],
  },
  {
    name: "tracking_health",
    mcp: "tracking_health_check",
    description: "Is tracking working: keywords with no recent result, checks that keep failing, a scheduler gone quiet. Leave project out for every client that has a problem.",
    parameters: { type: "object", properties: { project: PROJECT_PROP }, additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "reports_status",
    mcp: null,
    description:
      "Every client's monthly report status for one month, in one call: approved (with the day), draft (not approved yet), or not built; clients the report rules leave out are listed apart. Use it for \"whose reports are approved?\", \"which reports are still drafts?\", \"what reports are left to approve?\". No month means the last FULL month. It never builds, approves or sends anything.",
    parameters: { type: "object", properties: { month: MONTH_PROP }, additionalProperties: false },
    pick: ["month"],
  },
  {
    name: "bot_ai_spend",
    mcp: null,
    description:
      "What the Slack bot's OWN ChatGPT / OpenAI answers have cost (the OpenAI key): today, this month, last month and in total, with the number of AI calls. Use it for \"how much did ChatGPT / OpenAI / GPT / you spend\". It is not DataForSEO's ChatGPT checker (that is in costs_this_month).",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    pick: [],
  },
  // ---- Bot v2 (2026-11-15): more READS for the team's day-to-day questions. Every one is a stored, free MCP read (no confirm, dryRun or price in it). ----
  {
    name: "rank_history",
    mcp: "rank_history",
    fixed: { summary: true },
    description: "How one keyword's Google position moved over time (Search Console and stored checks), by week or month, with the ranking page and the client's map position. Give start and end for a range; day by day only when summary is false.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, keyword: { type: "string" }, start: { type: "string", description: "yyyy-mm-dd" }, end: { type: "string", description: "yyyy-mm-dd" }, device: { type: "string", enum: ["desktop", "mobile"] }, summary: { type: "boolean", description: "Default true: one row per week or month." } }, required: ["project", "keyword"], additionalProperties: false },
    pick: ["project", "keyword", "start", "end", "device", "summary"],
  },
  {
    name: "serp_changes",
    mcp: "serp_changes",
    description: "The dated changes in the stored Google results: who entered or left the top 10 and the map pack, big moves, the client's own moves, features appearing, a Google update day. Newest first.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, from: { type: "string", description: "yyyy-mm-dd" }, to: { type: "string", description: "yyyy-mm-dd" }, keyword: { type: "string" }, onlyImportant: { type: "boolean" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "from", "to", "keyword", "onlyImportant"],
  },
  {
    name: "competitor_positions",
    mcp: "competitor_positions",
    description: "For one keyword: the client's position and each chosen competitor's in every stored check over the last days, and who holds the top 4 in the latest check.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, keyword: { type: "string" }, days: { type: "integer", description: "Default 90." } }, required: ["project", "keyword"], additionalProperties: false },
    pick: ["project", "keyword", "days"],
  },
  {
    name: "map_grid_competitors",
    mcp: "grid_competitors",
    description: "For a keyword's newest map grid scan: each competitor's average rank, share of top 3 and found-at, how many grid points they beat the client on and in which direction. Who owns the map.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, keyword: { type: "string" }, limit: { type: "integer" } }, required: ["project", "keyword"], additionalProperties: false },
    pick: ["project", "keyword", "limit"],
  },
  {
    name: "gbp_reviews",
    mcp: "gbp_reviews",
    description: "The client's stored Google reviews, newest first, with rating, text and the owner's reply; reviews in the last 30 and 90 days, reply rate, median time to reply, how many are unanswered. unansweredOnly lists the ones to reply to.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, unansweredOnly: { type: "boolean" }, limit: { type: "integer" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "unansweredOnly", "limit"],
  },
  {
    name: "gbp_posts_photos",
    mcp: "gbp_posts_photos",
    description: "Google posts a month and photos added: the client against the 3 businesses at the top of its Maps results, with plain headlines (\"Rival posted 12 times in October, you 0\").",
    parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "gbp_profile_checklist",
    mcp: "gbp_profile_checklist",
    description: "What the top Maps rivals have on their Google Business Profile that the client's lacks (categories, services, attributes, photos, hours, description), as a checklist with the owner's ticks. openOnly lists only what is still open.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, openOnly: { type: "boolean" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "openOnly"],
  },
  {
    name: "gbp_changes",
    mcp: "gbp_changes",
    description: "Dated changes found in the client's and its competitors' Google profiles: a category, name or hours changed, a photo jump, a rating drop, a burst of reviews, a new post.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, from: { type: "string", description: "yyyy-mm-dd" }, to: { type: "string", description: "yyyy-mm-dd" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "from", "to"],
  },
  {
    name: "ai_visibility",
    mcp: "ai_visibility",
    description: "AI visibility, newest round: per platform (ChatGPT, Gemini, AI Overview, AI Mode ...) in how many answers the client was named, the share against competitors, the trend, what was lost or gained. Empty until AI tracking is on.",
    parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "ai_competitors",
    mcp: "ai_competitors",
    description: "AI visibility, newest round: each competitor's share of the AI answers per platform, the prompts where a competitor is named and the client is not, and other businesses the AIs named.",
    parameters: { type: "object", properties: { project: PROJECT_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "search_console_status",
    mcp: "gsc_status",
    description: "Is Search Console connected and syncing for a client (or every client): last sync, how far the stored data goes, days missing, last error. Use it before trusting a Search Console figure.",
    parameters: { type: "object", properties: { project: { ...PROJECT_PROP, description: "One client. Leave out for every client." } }, additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "search_opportunities",
    mcp: "opportunities",
    fixed: { limit: 15 },
    description: "Search Console keyword or page opportunities for one client: clicks, impressions, CTR and position, the extra clicks a month from reaching the target (quick wins, low CTR, decaying ...). level keywords or pages.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, level: { type: "string", enum: ["keywords", "pages"] }, preset: { type: "string", enum: ["quickwins", "lowctr", "zeroclick", "branded", "nearme", "decaying", "all"] }, sort: { type: "string", enum: ["score", "ctrgap", "clicks", "impressions", "decline"] }, start: { type: "string", description: "yyyy-mm-dd" }, end: { type: "string", description: "yyyy-mm-dd" }, limit: { type: "integer" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "level", "preset", "sort", "start", "end", "limit"],
  },
  {
    name: "monthly_summaries",
    mcp: "client_monthly_summaries",
    description: "The month-by-month numbers RankLens froze for each completed month since the client's start (Search Console, keyword and map positions, AI visibility, reviews, links, work). Use it for how a client did in a past month, or for a trend.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, month: MONTH_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project", "month"],
  },
  {
    name: "alerts",
    mcp: "alerts",
    description: "What needs attention, across every client or one: clicks or impressions down, top-10 keywords that slipped, pages that lost clicks, wins worth telling the client, failing Search Console syncs, links that went missing.",
    parameters: { type: "object", properties: { project: { ...PROJECT_PROP, description: "One client. Leave out for every client." } }, additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "link_plan",
    mcp: "link_plan",
    description: "A client's planned and bought links for a month (or every month): what each points to, price, status, the month's budget, what is committed and what is left.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, month: MONTH_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project", "month"],
  },
  {
    name: "link_results",
    mcp: "placement_report",
    description: "What a client's links and press releases cost and did, for a month or a range: spend against budget, links verified live, cost per verified link, and the target pages' clicks and position before and after each link went live.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, month: MONTH_PROP, from: { type: "string", description: "yyyy-mm" }, to: { type: "string", description: "yyyy-mm" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "month", "from", "to"],
  },
  {
    name: "issue_summary",
    mcp: "issue_summary",
    description: "Open issues by severity, category and status for one client, or for every client (worst first).",
    parameters: { type: "object", properties: { project: { ...PROJECT_PROP, description: "One client. Leave out for every client." } }, additionalProperties: false },
    pick: ["project"],
  },
  {
    name: "ga4_summary",
    mcp: "ga4_summary",
    description: "Website visits, share that stayed, and leads (the client's lead events) for a period against the period before. channel google = from Google search, profile = from the Business Profile. A client with no Analytics says so.",
    parameters: { type: "object", properties: { project: PROJECT_PROP, start: { type: "string", description: "yyyy-mm-dd" }, end: { type: "string", description: "yyyy-mm-dd" }, channel: { type: "string", enum: ["google", "profile", "otherSearch", "ai", "paid", "social", "email", "referral", "direct", "other", "all"] } }, required: ["project"], additionalProperties: false },
    pick: ["project", "start", "end", "channel"],
  },
  {
    name: "change_log",
    mcp: "change_log",
    fixed: { limit: 25 },
    description: "Everything done and seen on one client, newest first: profile and site changes, links, rankings and checks, map scans, settings, work and notes, with who did it and what changed (before → after). Use it for \"what did we do for X lately\".",
    parameters: { type: "object", properties: { project: PROJECT_PROP, since: { type: "string", description: "yyyy-mm-dd" }, until: { type: "string", description: "yyyy-mm-dd" }, kind: { type: "string", enum: ["gbp", "site", "links", "checks", "imports", "settings", "spend", "notes"] }, limit: { type: "integer" } }, required: ["project"], additionalProperties: false },
    pick: ["project", "since", "until", "kind", "limit"],
  },
  {
    name: "work_items",
    mcp: null,
    mcpReads: ["list_work_items"],
    description:
      "The real work items from the Work Plan and Work Log: title, client, kind, status, due day, whether it is overdue (and by how many days), who it is assigned to when RankLens has that, and the day it was done. Use it for \"what is on <client>'s plate\", \"what is overdue\", \"check the work plan\", \"what did we finish this month\" and \"what should <person> do\". Leave project out to read EVERY client. show: open (default: planned and in progress), overdue, done, or all. Open work comes back most overdue first, then soonest due; done work newest first. It shows a limited number and says how many more there are: narrow it (one client, a kind, a search word) to see the rest. It never changes anything.",
    parameters: {
      type: "object",
      properties: {
        project: { ...PROJECT_PROP, description: "One client, however the person named it. Leave out for all clients." },
        show: { type: "string", enum: ["open", "overdue", "done", "all"], description: "Default open." },
        finished_in: { type: "string", description: "yyyy-mm. Only done work finished in that month (\"done this month\": this month, from your instructions)." },
        kind: { type: "string", description: "A kind of work, loosely (for example \"citation\", \"link\", \"gbp post\", \"page\", \"redirect\")." },
        assignee: { type: "string", description: "A person's name (first name is enough). Only matches work RankLens has assigned to them; most work has no assignee." },
        search: { type: "string", description: "A word in the title, the page or keyword it is about, or the client's name." },
        limit: { type: "integer", description: "How many to show, 1 to 40 (default 25)." },
      },
      additionalProperties: false,
    },
    pick: ["project", "show", "finished_in", "kind", "assignee", "search", "limit"],
  },
  {
    name: "my_requests",
    mcp: null,
    description: "The Requests logged for Kalraj from Slack, with their status (new, accepted, done, declined). Use it when someone asks what happened to a request.",
    parameters: { type: "object", properties: { status: { type: "string", enum: ["new", "accepted", "done", "declined"] }, mine: { type: "boolean", description: "Only the ones the person asking made." } }, additionalProperties: false },
    pick: ["status", "mine"],
  },
  {
    name: "log_request",
    mcp: null,
    description:
      "Use this when someone asks for something to be CHANGED or DONE (add a keyword, build a report, run a scan, fix something, any action). It does not do it: it logs a Request for Kalraj in RankLens and returns its number. Never use it for a question you can answer from the reads, and never for sending a report PDF in Slack (that is report_pdf).",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", description: "One plain line saying what is being asked." },
        client: { type: "string", description: "The client it is about, if any (name or domain)." },
        for_person: { type: "string", description: "Only if the person named someone else to do it; otherwise leave out (it goes to Kalraj)." },
      },
      required: ["summary"],
      additionalProperties: false,
    },
    pick: ["summary", "client", "for_person"],
  },
];

/** The MCP read tools the bot may reach. Anything else is refused. Kept as its own list so a test can hold it to "reads only". */
export const ALLOWED_MCP_READS = new Set(BOT_TOOLS.flatMap((t) => (t.mcp ? [t.mcp] : (t.mcpReads ?? []))));

/** The tool list in the shape OpenAI's Chat Completions takes. */
export const openaiToolList = () => BOT_TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));

const clip = (s, n = 300) => String(s ?? "").slice(0, n);

/** Only the declared arguments, strings capped; a wrong-typed one is dropped (the tool's own check says what is missing). */
function picked(def, args) {
  const out = {};
  for (const k of def.pick) {
    const v = args?.[k];
    if (v === undefined || v === null) continue;
    const t = def.parameters.properties[k];
    if (t.type === "string" && typeof v === "string") out[k] = clip(v);
    else if (t.type === "boolean" && typeof v === "boolean") out[k] = v;
    else if (t.type === "integer" && typeof v === "number" && Number.isFinite(v)) out[k] = Math.round(v);
    else if (t.type === "array" && Array.isArray(v)) out[k] = v.filter((x) => typeof x === "string").slice(0, 100).map((x) => clip(x));
  }
  return out;
}

/** What the MCP's tool modules register, collected by name instead of served: { name → handler }. */
export async function captureMcpReads() {
  const handlers = new Map();
  const fake = {
    registerTool: (name, config, handler) => (handlers.set(name, handler), configs.set(name, config)),
    tool: (name, ...rest) => void handlers.set(name, rest[rest.length - 1]),
  };
  const mods = [
    ["rank.mjs", "registerRankTools"],
    ["onboarding.mjs", "registerOnboardingTools"],
    ["onboardingReads.mjs", "registerOnboardingReadTools"],
    ["clients.mjs", "registerClientTools"],
    ["grid.mjs", "registerGridTools"],
    ["costs.mjs", "registerCostTools"],
    ["site.mjs", "registerSiteTools"],
    ["trackingHealthCheck.mjs", "registerTrackingHealthCheckTools"],
    ["work.mjs", "registerWorkTools"],
    ["serpChanges.mjs", "registerSerpChangeTools"],
    ["competitors.mjs", "registerCompetitorTools"],
    ["gbp.mjs", "registerGbpTools"],
    ["gbpExtras.mjs", "registerGbpExtrasTools"],
    ["ai.mjs", "registerAiTools"],
    ["reportAdmin.mjs", "registerReportAdminTools"],
    ["gscControl.mjs", "registerGscControlTools"],
    ["reportSnapshots.mjs", "registerReportSnapshotTools"],
    ["marketplace.mjs", "registerMarketplaceTools"],
    ["placementReport.mjs", "registerPlacementReportTools"],
    ["issues.mjs", "registerIssueTools"],
    ["ga4.mjs", "registerGa4Tools"],
    ["changeLog.mjs", "registerChangeLogTool"],
    ["smallGaps.mjs", "registerSmallGapTools"],
  ];
  for (const [file, fn] of mods) (await import(`../mcp/tools/${file}`))[fn](fake);
  // Keep only what the bot may reach: the write tools registered beside them are dropped here, not just left unlisted. A tool whose inputs include
  // a switch for doing or paying for something (dryRun, confirm, confirmToken, force) is never kept, even if its name was allowed by mistake.
  return new Map([...handlers].filter(([name]) => ALLOWED_MCP_READS.has(name) && !writeInputsOf(name)));
}
/** Inputs that mark a tool as one that writes, spends or runs something. The captured config of each allowed read is held against this. */
export const WRITE_INPUTS = ["dryRun", "confirm", "confirmToken", "force", "jobId", "outDir", "includeHtml"];
const configs = new Map();
const writeInputsOf = (name) => Object.keys(configs.get(name)?.inputSchema ?? {}).filter((k) => WRITE_INPUTS.includes(k)).length > 0;
/** The inputs each captured read declares (for the test that holds every allowed read to "no write switch"). */
export const capturedInputs = () => new Map([...configs].map(([n, c]) => [n, Object.keys(c?.inputSchema ?? {})]));

/**
 * How a figure is to be SAID (the report rules, 2026-11-15: a Search Console average position was called "rank position" beside tracked keyword ranks, and
 * "on computer and phone"). Added to the read's own answer as one field, so the AI is told where it reads the number.
 */
const HOW_TO_SAY = {
  rank_changes: "These are SEARCH CONSOLE AVERAGE POSITIONS (an average over every search that showed the site: one keyword can read 55 and another 3). Call them \"Search Console average position\", never \"rank\" or \"ranking\", and do not put them beside tracked keyword ranks as the same thing.",
  all_clients_snapshot: "The position here is the Search Console AVERAGE position, not a rank: say \"Search Console average position\".",
  tracked_keywords: "These are RANKS: the position people see is the phone check; say \"Google: #3\". Do not say \"on computer and phone\" or \"desktop\"; give the computer figure only if asked, labelled \"computer\".",
  rank_positions: "These are RANKS: the position people see is the phone check; say \"Google: #3\". Do not say \"on computer and phone\" or \"desktop\"; give the computer figure only if asked, labelled \"computer\".",
};
function withHowToSay(toolName, text) {
  const say = HOW_TO_SAY[toolName];
  if (!say) return text;
  try {
    const j = JSON.parse(text);
    return j && typeof j === "object" && !Array.isArray(j) ? JSON.stringify({ ...j, howToSay: say }) : text;
  } catch {
    return text;
  }
}

/** A tool handler's { content: [{ text }] } as one string. */
function textOf(res) {
  const t = (res?.content ?? []).map((c) => c?.text ?? "").join("\n");
  return { text: t, isError: !!res?.isError };
}

/** A reply the bot must say as it is (a refusal, a one-line answer): the AI is told to post exactReply. */
const exactResult = (exactReply, extra = {}) => ({
  text: JSON.stringify({ sent: false, exactReply, instruction: "Post exactReply as your answer, in your own words only if you must shorten it.", ...extra }),
  isError: false,
  wrote: !!extra.requestId,
  exactReply,
  ...(extra.proof ? { proof: extra.proof } : {}),
  ...(extra.requestId ? { requestId: extra.requestId } : {}),
});
/** The most reports one "any N reports" ask sends: each is a PDF made one at a time. */
const MAX_BATCH = 8;

const lastMonthOf = (now) => {
  const d = new Date(now());
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, "0")}`;
};

/**
 * @param {object} o
 * @param {Map<string, Function>|(() => Promise<Map<string, Function>>)} o.handlers  MCP read handlers by name (captureMcpReads)
 * @param {ReturnType<import("./slackStore.mjs").openSlackStore>["store"]} o.store
 * @param {() => Promise<{id:string,name:string,domain?:string|null}[]>} o.listClients
 * @param {(client: string, month: string) => Promise<object>} o.readReport  the stored report row of a client and month (the app's own route)
 * @param {(client: string, month: string) => Promise<{ bytes: Uint8Array, stored: { status: string, report?: { client?: { name?: string } } } }>} [o.reportPdf]  prints a stored monthly report (reportService.pdfFor); throws with a status (404 no report, 429 busy, 424 Chrome failed)
 * @param {string} [o.baseUrl]
 */
export function createSlackTools({ listReports = null,  handlers, store, listClients, readReport, reportPdf = null, jobs: jobsIn = null, pdfRetry = {}, baseUrl = "", now = Date.now, workflow = null, closeWork = null, logWork = null }) {
  // The job list (jobs.mjs). In the server it is the report service's (a function: the reports start after the bot). Without one, a PDF maker given
  // here gets a list of its own (tests, and any caller that has only a PDF maker): the same runner, the same one-PDF-at-a-time limit.
  let localJobs = null;
  if (!jobsIn && reportPdf && store?.db) {
    localJobs = createJobs({ db: store.db, now, log: { warn() {} } });
    registerPdfJob(localJobs, { makePdf: reportPdf, ...pdfRetry });
  }
  const jobsOf = () => (typeof jobsIn === "function" ? jobsIn() : jobsIn) ?? localJobs;
  // The job kind a document PDF runs as (jobKinds.mjs registerDocumentJob): registered on the job list once (the bot does it when it attaches to the list).
  const docJobs = new WeakSet();
  function registerDocumentKind(jobs) {
    if (!jobs || !workflow?.makePdf || docJobs.has(jobs)) return;
    docJobs.add(jobs);
    registerDocumentJob(jobs, { makePdf: workflow.makePdf, ...pdfRetry });
  }
  if (localJobs) registerDocumentKind(localJobs);
  // The Slack message each open ask came from, kept in memory only: its own uploader and error note. After a restart the bot's own delivery is used.
  const liveCtx = new Map();
  const liveKey = (a) => `${a.channel}|${a.threadTs}`;
  let loaded = null;
  // The client list, kept half a minute: a question can name a client several times.
  let clientsAt = 0;
  let clientsList = [];
  const clients = async () => {
    if (now() - clientsAt > 30_000 || !clientsList.length) {
      clientsList = await listClients();
      clientsAt = now();
    }
    return clientsList;
  };
  /**
   * One client from whatever the person called it. Exactly one match → it, with no question to the person; two or more → the list to ask about;
   * none → the names there are. Returns { client } or { answer } (a tool result to hand back as it is).
   */
  async function oneClient(query) {
    const list = await clients();
    const { matches } = matchClients(query, list);
    if (matches.length === 1) return { client: matches[0] };
    if (matches.length > 1) {
      return { answer: { text: JSON.stringify({ ambiguous: true, query: clip(query, 80), matches: matches.slice(0, 12).map((c) => ({ name: c.name, domain: c.domain ?? null })), instruction: "Several clients fit. Ask the person which one, listing exactly these." }), isError: false, wrote: false } };
    }
    return { answer: { text: JSON.stringify({ error: `No client matches "${clip(query, 80)}".`, clients: list.slice(0, 60).map((c) => c.name) }), isError: true, wrote: false } };
  }
  const mcp = async () => (typeof handlers === "function" ? (loaded ??= await handlers()) : handlers);

  /**
   * The work items, read with the MCP's own list_work_items (one client, or every client in turn), then filtered, sorted and capped here.
   * Open work: most overdue first, then soonest due. Done work: newest first. The answer says how many more there are than it shows.
   */
  async function workItems(args) {
    const h = (await mcp()).get("list_work_items");
    if (!h) return { text: JSON.stringify({ error: "That read is not available on this server right now." }), isError: true, wrote: false };
    const today = monthContext(now()).today;
    const show = ["open", "overdue", "done", "all"].includes(args.show) ? args.show : "open";
    const finishedIn = /^\d{4}-(0[1-9]|1[0-2])$/.test(args.finished_in ?? "") ? args.finished_in : null;
    const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 40);
    const all = await clients();
    // Every client: only the ones the status keeps in (active, or new and undecided). A named client is read whatever its status.
    const targets = args.project ? all.filter((c) => c.id === args.project) : all.filter(inScopeRow);
    const leftOut = args.project ? 0 : all.length - targets.length;
    const status = show === "open" || show === "overdue" ? ["planned", "doing"] : show === "done" ? ["done"] : ["planned", "doing", "done"];
    const rows = [];
    const unread = [];
    const readClient = async (c) => {
      let cursor;
      for (let page = 0; page < 6; page++) {
        const r = textOf(await h({ project: c.id, status, ...(show === "overdue" ? { overdue: true } : {}), pageSize: 500, ...(cursor ? { cursor } : {}) }));
        let j = null;
        try {
          j = JSON.parse(r.text);
        } catch {
          /* not JSON: counted as unread below */
        }
        if (r.isError || !Array.isArray(j?.rows)) return void unread.push(c.name);
        for (const w of j.rows) rows.push({ ...w, client: c.name });
        if (!j.nextCursor) return;
        cursor = j.nextCursor;
      }
    };
    for (let i = 0; i < targets.length; i += 6) await Promise.all(targets.slice(i, i + 6).map(readClient));

    const norm = (v) => String(v ?? "").toLowerCase().replace(/^@/, "").replace(/[^a-z0-9]+/g, " ").trim();
    const kindQ = norm(args.kind).replace(/ /g, "").replace(/s$/, ""); // "citations" finds "Citation / directory"
    const searchQ = norm(args.search);
    const withOwner = rows.filter((w) => w.owner).length;
    // No task has an assignee in RankLens (today none does): a person filter would always answer "nothing for Naveed". Read every task instead
    // and say so, so the AI matches the work to what the person does.
    const askedWho = norm(args.assignee).split(" ").filter(Boolean);
    const whoQ = withOwner ? askedWho : [];
    const whoIgnored = askedWho.length > 0 && !withOwner;
    const isOpen = (w) => w.status === "planned" || w.status === "doing";
    const finishedOf = (w) => w.doneOn || w.doneMonth || null;
    const kept = rows.filter((w) => {
      if (w.status === "dropped") return false;
      if (show === "overdue" && !w.overdue) return false;
      if (finishedIn && w.status === "done" && !String(finishedOf(w) ?? "").startsWith(finishedIn)) return false;
      if (kindQ && !`${norm(w.kind)}${norm(w.kindLabel)}`.replace(/ /g, "").includes(kindQ)) return false;
      if (searchQ && !norm(`${w.title} ${w.subject} ${w.kindLabel} ${w.client}`).includes(searchQ)) return false;
      if (whoQ.length) {
        const owner = norm(w.owner).split(" ").filter(Boolean);
        if (!owner.length || !whoQ.every((t) => owner.some((o) => o.startsWith(t) || (o.length >= 3 && t.startsWith(o))))) return false;
      }
      return true;
    });
    const dueKey = (w) => (w.dueOn || w.plannedFor ? effectiveDue(w) : "9999-99-99");
    const rank = { high: 0, medium: 1, low: 2 };
    kept.sort((a, b) => {
      if (isOpen(a) !== isOpen(b)) return isOpen(a) ? -1 : 1;
      if (!isOpen(a)) return String(finishedOf(b) ?? "").localeCompare(String(finishedOf(a) ?? "")) || a.client.localeCompare(b.client);
      return (b.overdue ? 1 : 0) - (a.overdue ? 1 : 0) || dueKey(a).localeCompare(dueKey(b)) || (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1) || a.client.localeCompare(b.client);
    });
    const daysLate = (w) => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${effectiveDue(w)}T00:00:00Z`)) / 86400_000));
    const out = (w) => ({
      client: w.client,
      title: clip(w.title, 140),
      kind: w.kindLabel || w.kind,
      status: w.status === "doing" ? "in progress" : w.status,
      priority: w.priority ?? null,
      due: w.dueOn ?? null,
      plannedFor: w.plannedFor ?? null,
      overdue: isOpen(w) ? !!w.overdue : null,
      ...(isOpen(w) && w.overdue ? { daysOverdue: daysLate(w) } : {}),
      assignee: w.owner || null,
      doneOn: w.status === "done" ? finishedOf(w) : null,
      about: w.subject?.includes(": ") ? clip(w.subject, 90) : null, // "page: https://…", not just "site"
    });
    const shown = kept.slice(0, limit);
    const byClient = new Map();
    for (const w of kept) {
      const c = byClient.get(w.client) ?? { client: w.client, open: 0, overdue: 0, done: 0 };
      if (isOpen(w)) (c.open++, w.overdue && c.overdue++);
      else c.done++;
      byClient.set(w.client, c);
    }
    return {
      text: cap(
        JSON.stringify({
          today,
          read: args.project ? targets[0]?.name : `all ${targets.length} ${leftOut ? "active " : ""}clients`,
          ...(leftOut ? { leftOut, leftOutNote: `${leftOut} client${leftOut === 1 ? " is" : "s are"} left out (off-boarded, website only, paused or a sample). Say how many.` } : {}),
          show,
          ...(finishedIn ? { finishedIn: monthName(finishedIn) } : {}),
          total: kept.length,
          counts: { open: kept.filter(isOpen).length, overdue: kept.filter((w) => isOpen(w) && w.overdue).length, done: kept.filter((w) => w.status === "done").length },
          shown: shown.length,
          more: kept.length - shown.length,
          ...(kept.length > shown.length ? { moreNote: `${kept.length - shown.length} more are not shown. Say so, and offer to narrow it (one client, a kind of work, or a word).` } : {}),
          ...(!args.project && byClient.size > 1 ? { byClient: [...byClient.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.client.localeCompare(b.client)).slice(0, 12) } : {}),
          assignees: withOwner ? `${withOwner} of ${rows.length} items read have an assignee in RankLens.` : "None of these items has an assignee in RankLens: do not pretend anyone owns them. Match the work to what a person does instead.",
          ...(whoIgnored ? { personFilterIgnored: `No task in RankLens has an assignee, so this list is NOT filtered to ${args.assignee}: it is every task. Never say "${args.assignee} has no tasks". Pick the ones that fit what ${args.assignee} does (THE TEAM list), most overdue first; with no notes on what they do, give the most overdue overall.` } : {}),
          ...(unread.length ? { couldNotRead: unread.slice(0, 10) } : {}),
          items: shown.map(out),
        }),
      ),
      isError: false,
      wrote: false,
    };
  }

  // A thread never gets the same exact reply twice (2026-11-13: the same two refusals, word for word). The second time says what to do next instead.
  const said = new Map();
  function noRepeat(ctx, text, next) {
    const key = `${ctx?.channel ?? ""}:${ctx?.threadTs ?? ""}`;
    if (!ctx?.channel || !ctx?.threadTs) return text;
    const seen = said.get(key) ?? new Set();
    const again = seen.has(text);
    seen.add(text);
    said.set(key, seen);
    if (said.size > 500) said.delete(said.keys().next().value);
    return again ? next : text;
  }

  /**
   * "Are you sure?": the last action of this thread from the trace, and the state stored RIGHT NOW (the report row, the PDF job, the request).
   * The reply says what was done then and what is stored now; it is never the same words again.
   */
  async function recheckLast(ctx) {
    const asked = claimKindOf(ctx?.text);
    const KINDS = { rebuild: ["refresh_report"], file: ["report_pdf", "client_document"], request: ["log_request"], task: ["close_work"] };
    const VERB = { rebuild: "rebuild the report", file: "send or attach a file", request: "log a request", task: "close a task" };
    // The question just asked is about what I said before it. Answers that only re-checked (or were stopped by the claim guard) are stepped over, so a second
    // "are you sure?" in a row asks about the same action. In a direct message each top-level message is its own thread, so the DM's last few messages stand in.
    let list = store.traces?.({ channel: ctx?.channel, threadTs: ctx?.threadTs, limit: 25 })?.traces ?? [];
    if (!list.some((t) => t.messageTs !== ctx?.messageTs) && ctx?.isDm) list = store.traces({ channel: ctx.channel, limit: 8, days: 1 }).traces;
    const earlier = list.filter((t) => t.messageTs !== ctx?.messageTs && !(t.tools.length > 0 && t.tools.every((c) => c.name === "recheck_last_action" || c.name === "claim_guard")));
    const actionsOf = (t) => [...t.tools].reverse().filter((c) => c.proof?.action && ACTION_TOOLS.has(c.proof.action));
    // A named claim ("did you really rebuild it?") looks for THAT action in the last few answers; "are you sure?" looks at the answer just before it.
    const window = asked ? earlier.slice(0, 6) : earlier.slice(0, 1);
    let last = null;
    outer: for (const t of window) for (const c of actionsOf(t)) if (!asked || KINDS[asked].includes(c.proof.action)) { last = c; break outer; }
    const done = (o) => ({ text: JSON.stringify(o), isError: false, wrote: false, ...(o.exactReply ? { exactReply: o.exactReply } : {}) });
    if (!last && !asked) return done({ noAction: true, instruction: "My last answer in this thread did not run a refresh, PDF, request or task change, so there is no action of mine to re-check: say that plainly. If they are asking about figures you gave, call the read tools again now and answer from what they return." });
    if (!last) {
      // The thing asked about never happened: say so, then what I DID do (the latest real actions), with what is stored now.
      const did = [];
      for (const t of window.length ? window : earlier.slice(0, 6)) for (const c of actionsOf(t)) if (c.proof.happened) did.push(c);
      // "Did you rebuild it?" is about the report: the latest thing I did to a report comes first, whatever else I did after it.
      const latest = (asked === "rebuild" ? did.find((c) => ["report_pdf", "refresh_report"].includes(c.proof.action)) : null)?.proof ?? did[0]?.proof ?? null;
      const parts = [`No. I didn't ${VERB[asked]}.`];
      if (latest?.action === "report_pdf") {
        const job = latest.jobId ? jobsOf()?.get?.(latest.jobId) : null;
        parts.push(`I ${job?.state === "done" || !job ? "sent" : "queued"} the stored ${latest.status === "approved" ? "approved report" : "draft"}${latest.builtAt ? `, ${builtShort(latest)}` : ""}${latest.jobId ? ` (job ${String(latest.jobId).slice(0, 8)}${job ? `, ${job.state}` : ""})` : ""}.`);
      } else if (latest?.action === "refresh_report") parts.push(`I rebuilt it ${latest.changed === false ? "but nothing in its data had changed, so it was the same draft" : "and its data changed"} (${builtText(latest.after)}).`);
      else if (latest?.action === "log_request") parts.push(`I logged request #${latest.requestId} for ${latest.for}; that is all I did.`);
      else if (latest?.action === "client_document") parts.push(`I ${latest.state ? "queued" : "attached"} a ${latest.type} document.`);
      else if (latest) parts.push(`What I did was ${latest.action}.`);
      else parts.push("I haven't run any action in this thread.");
      const ctxRep = did.map((c) => c.proof).find((p) => p.client && p.month);
      if (ctxRep) {
        const row = await readReport(ctxRep.client, ctxRep.month);
        parts.push(`Stored now: ${ctxRep.clientName ?? ctxRep.client} ${monthName(ctxRep.month)} is ${row ? `${row.status}, ${builtText(row)}` : "not built yet"}.`);
      }
      return done({ exactReply: parts.join(" "), asked, claimTrue: false });
    }
    const p = last.proof;
    const yes = asked ? (p.happened ? "Yes. " : "No. ") : "";
    const then = `At ${whenPt(last.at)} I ran ${last.name}`;
    if (p.action === "log_request" && p.requestId) {
      const r = store.getRequest(p.requestId);
      return done({ exactReply: r ? `${yes}Checking: request #${r.id} is stored, status ${r.status} (for ${r.for}). ${then}: ${p.created === false ? "it was already logged" : "I logged it"}. Nothing has been done on it by me.` : `Checking: I can't find request #${p.requestId} now.`, stored: { requestId: p.requestId, status: r?.status ?? null } });
    }
    if (p.action === "close_work") {
      return done({ instruction: `${then}: ${p.happened ? `I marked "${p.title}" done` : `it did not close anything (${p.reason})`}. To re-check, call work_items for that client (show: done) and quote the task's status and done date.` });
    }
    if (p.action === "client_document") {
      const job = p.jobId ? jobsOf()?.get?.(p.jobId) : null;
      return done({ exactReply: `${yes}${then}: ${p.happened ? (p.jobId ? `I queued the ${p.type} document as a PDF (job ${String(p.jobId).slice(0, 8)}${job ? `, ${job.state}` : ""})` : `I attached ${p.filename ?? "the draft"} to the thread`) : `it did not attach anything (${p.reason})`}. Slack's own thread shows whether the file is there.`, stored: { filename: p.filename ?? null } });
    }
    if (p.action === "request_info") return done({ exactReply: `${yes}${then}: ${p.happened ? `I saved the detail on #${p.requestId}` : `it saved nothing (${p.reason})`}.` });
    // A report: the stored row and the PDF job, as they are now.
    const label = `${p.clientName ?? p.client} ${monthName(p.month)}`;
    const row = p.client && p.month ? await readReport(p.client, p.month) : null;
    const job = p.client && p.month ? jobsOf()?.latestFor("pdf", p.client, p.month) ?? null : null;
    const stored = { status: row?.status ?? null, builtAt: row?.builtAt ?? null, builds: row?.builds ?? null };
    const lines = [`${yes}Checking the stored report now: ${label} is ${row ? `${row.status}, ${builtText(row)}` : "not built yet"}.`];
    if (p.action === "refresh_report") {
      const afterAt = p.after?.builtAt ?? null;
      const moved = afterAt && row?.builtAt && row.builtAt !== afterAt;
      lines.push(p.happened
        ? `${then}: it rebuilt the draft and ${p.changed === false ? `nothing in its data had changed, so the draft was the same (${builtText(p.after)})` : p.changed === true ? `its data changed (it was ${builtText(p.before)}, then ${builtText(p.after)})` : "I could not tell whether anything changed"}.${moved ? " It has been rebuilt again since then." : ""}`
        : `${then}: it did NOT rebuild (${p.reason}${p.error ? `: ${p.error}` : ""}).`);
    } else lines.push(`${then}: ${p.happened ? `it queued the PDF${p.jobId ? ` (job ${String(p.jobId).slice(0, 8)})` : ""}` : `it sent no PDF (${p.reason})`}.`);
    if (job) lines.push(`The PDF job (${job.id.slice(0, 8)}) is ${job.state === "done" ? "done" : job.state}${job.state === "failed" || job.state === "timed_out" ? `: ${job.error?.plain ?? "it did not finish"}` : ""}.`);
    return done({ exactReply: lines.join("\n"), stored, ...(job ? { job: { id: job.id, state: job.state } } : {}) });
  }

  /**
   * ALL of a client's keyword ranks, built here from the read (never from the AI's summary): one line per tracked keyword with its rank and check date. The
   * AI is told to post exactReply as it is. Slack splits a long reply into several messages (slackBot.mjs chunksOf); nothing is left out or repeated.
   */
  async function keywordRankList(args, ctx) {
    const h = (await mcp()).get("list_tracked_keywords");
    if (!h) return { text: JSON.stringify({ error: "That read is not available on this server right now." }), isError: true, wrote: false };
    const r = textOf(await h({ project: args.project, state: "tracking", positions: true }));
    let j = null;
    try {
      j = JSON.parse(r.text);
    } catch {
      /* not JSON: an error below */
    }
    if (r.isError || !Array.isArray(j?.keywords)) return { text: JSON.stringify({ error: "I couldn't read the tracked keywords right now." }), isError: true, wrote: false };
    const c = (await clients()).find((x) => x.id === args.project);
    const which = ["map", "google", "both"].includes(args.which) ? args.which : /\bmaps?\b/i.test(ctx?.text ?? "") ? "map" : "google";
    const when = (iso) => {
      const d = dayPt(Date.parse(iso));
      return d ? ` · checked ${d}` : "";
    };
    let found = 0, notIn = 0, none = 0;
    const cellMap = (k) => {
      const m = k.mapsPosition;
      if (!m) return (none++, "no map check yet");
      if (m.position != null) return (found++, `Google map #${m.position}${when(m.checkedAt)}`);
      return (notIn++, `not in the top ${m.depth ?? 20}${when(m.checkedAt)}`);
    };
    const cellGoogle = (k) => {
      const g = k.positionByDevice?.mobile;
      if (!g) return (none++, "no Google check yet");
      if (g.position != null) return (found++, `Google #${g.position}${when(g.checkedAt)}`);
      return (notIn++, `${g.depth ? `not in the top ${g.depth}` : "not found"}${when(g.checkedAt)}`);
    };
    const rows = j.keywords;
    const lines = rows.map((k, i) => {
      const name = k.keyword ?? k.query ?? "";
      if (which === "both") {
        const a = cellGoogle(k), b = cellMap(k);
        return `${i + 1}. ${name}: ${a} · ${b}`;
      }
      return `${i + 1}. ${name}: ${which === "map" ? cellMap(k) : cellGoogle(k)}`;
    });
    const what = which === "map" ? "Google map rank" : which === "google" ? "Google rank (phone)" : "Google and Google map rank";
    const head = rows.length ? `${c?.name ?? "The client"}: ${what} of all ${rows.length} tracked keyword${rows.length === 1 ? "" : "s"}, from the newest stored check of each (nothing was run).` : `${c?.name ?? "The client"} has no tracked keywords.`;
    const tail = rows.length ? `${rows.length} of ${rows.length} keywords listed. ${which === "both" ? "" : `${found} ranked, ${notIn} not in the top results, ${none} with no check yet.`}`.trim() : "";
    const notes = Array.isArray(j.notes) && j.notes.length ? `Note: ${j.notes.join(" ")}` : "";
    const sources = which === "map" ? "stored map checks" : which === "google" ? "stored Google checks" : "stored Google and map checks";
    const exactReply = [head, ...lines, tail, notes, `Checked: tracked keywords (${sources}).`].filter(Boolean).join("\n");
    return { text: JSON.stringify({ rows: rows.length, found, notIn, none, instruction: "The complete list is in exactReply and is posted as it is. Do not shorten it or ask the person to narrow it down." }), isError: false, wrote: false, exactReply };
  }

  /**
   * What is NOT set up yet for a client, read from the same checks as the Client page: the onboarding items (onboarding_status), the client record's own
   * missing list (get_project), the Business Profile checklist, and the keyword roster. It reports and says who acts; it connects and switches on nothing.
   */
  async function clientGaps(args, ctx) {
    if (!workflow) return { text: JSON.stringify({ error: "Not available here." }), isError: true, wrote: false };
    const c = (await clients()).find((x) => x.id === args.project);
    const data = await workflow.snapshot(c, !!ctx?.isOwner, { sections: ["client facts", "setup", "GBP"] });
    const owner = store.ownerName();
    const lines = [];
    const seen = new Set();
    const add = (what, who) => {
      const key = what.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      lines.push({ what, who });
    };
    // Who acts: only the owner connects Google and says yes to spend; website work is the web team's, the rest of the setup is the owner's to choose.
    const whoFor = (key, detail) => (/only kalraj|kalraj/i.test(detail ?? "") ? `${owner} acts` : ["gsc", "ga4"].includes(key) ? `${owner} connects it` : `${owner} decides (it may cost money: his yes first)`);
    for (const it of data?.setup?.items ?? []) {
      if (it.status === "done" || it.status === "not_needed") continue;
      const waiting = it.status === "waiting_first_data";
      const detail = String(it.detail ?? "").trim().replace(/[.\s]+$/, "");
      add(`${it.label}${it.required === false ? " (recommended)" : ""}: ${waiting ? `waiting for its first data${detail ? ` (${detail})` : ""}` : detail || "not set up"}`, waiting ? "no one: it fills in by itself" : whoFor(it.key, it.detail));
    }
    for (const m of data?.info?.missing ?? []) {
      const t = typeof m === "string" ? m : m?.label ?? m?.detail ?? m?.name ?? "";
      if (t) add(`Client record: ${t}`, `${owner} (or whoever has the client's details)`);
    }
    if (!data?.gbpLink) add("Google listing link is not saved", `${owner}`);
    if (data?.gbpAccess !== true) add("No Google listing access yet", `${owner}, with the client's say-so`);
    for (const g of (data?.gbp?.items ?? data?.gbp?.rows ?? []).filter((i) => !i.ticked && i.state !== "done" && i.status !== "have" && i.status !== "done")) add(`Business Profile: ${g.label ?? g.name ?? g.key}${g.detail ? ` (${String(g.detail).replace(/[.\s]+$/, "")})` : ""}`, `${owner} (profile work)`);
    // The keyword roster: filed but never tracked, and keywords with no target page.
    try {
      const h = (await mcp()).get("list_tracked_keywords");
      const r = h ? textOf(await h({ project: args.project, state: "all", positions: false })) : null;
      const rows = r && !r.isError ? JSON.parse(r.text)?.keywords ?? [] : [];
      const filed = rows.filter((k) => k.state === "filed").length;
      if (filed) add(`${filed} keyword${filed === 1 ? " is" : "s are"} filed but not tracked yet`, `${owner} switches tracking on (it costs money)`);
      const noPage = rows.filter((k) => k.state !== "retired" && !k.targetPage).length;
      if (noPage) add(`${noPage} keyword${noPage === 1 ? " has" : "s have"} no target page`, `${owner}, or the web team once he picks the page`);
    } catch {
      /* the roster could not be read: the other gaps stand */
    }
    for (const u of data?.unavailable ?? []) add(`I couldn't read ${u} just now, so it may have gaps I can't see`, "no one: ask me again in a minute");
    const checked = whenPt(now());
    const asked = wantsMissing(ctx?.text);
    const out = lines.map((l) => `• ${l.what}. ${l.who.charAt(0).toUpperCase()}${l.who.slice(1)}.`);
    const head = lines.length ? `${c.name}: what is not set up yet (checked ${checked}):` : `${c.name}: Nothing missing (checked ${checked}).`;
    const foot = lines.length ? "I only report this: I can't connect anything or switch anything on." : "";
    const exactReply = [head, ...out, foot].filter(Boolean).join("\n");
    if (asked) return { text: JSON.stringify({ missing: lines.length, instruction: "The complete list is in exactReply and is posted as it is." }), isError: false, wrote: false, exactReply };
    // After a status answer: the AI ends its answer with these lines, as they are.
    return { text: JSON.stringify({ missing: lines.length, endYourAnswerWith: lines.length ? `Missing:\n${out.join("\n")}` : `Nothing missing (checked ${checked}).`, instruction: "End your answer with endYourAnswerWith, exactly. It is read from the stored setup checks: do not add to it or guess others." }), isError: false, wrote: false };
  }

  /**
   * The schedule in words, grouped by how many keywords: "Most keywords every 7 days; 12 every 14 days; 3 every 30 days." (never one phrase per keyword, never
   * "(its own)"). `every` is rank_schedule's keywordSummary.checkedEvery: { "every 7 days": 12, "every 14 days (its own)": 3, "not scheduled": 1 }.
   */
  function cadenceWords(every) {
    const groups = new Map();
    for (const [k, n] of Object.entries(every ?? {})) {
      if (k === "not scheduled" || !Number.isFinite(Number(n))) continue;
      const label = k.replace(/\s*\(its own\)\s*/gi, "").trim();
      groups.set(label, (groups.get(label) ?? 0) + Number(n));
    }
    const sorted = [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }));
    const total = sorted.reduce((a, [, n]) => a + n, 0);
    const up = (x) => x.replace(/^./, (c) => c.toUpperCase());
    if (!sorted.length) return "None of the keywords";
    if (sorted.length === 1) return up(`${total === 1 ? "the keyword" : `all ${total} keywords`} ${sorted[0][0]}`);
    return sorted.map(([label, n], i) => (i === 0 && n * 2 > total ? `most keywords ${label}` : `${n} ${label}`)).join("; ").replace(/^./, (c) => c.toUpperCase());
  }

  /**
   * "Refresh Fick's rankings": there is no such tool. What the owner needs is the facts: when the Google ranks were last checked, whether the schedule is on
   * and when the next check is due, and what a fresh (paid) one would cost: all stored, nothing run, nothing logged, no document.
   */
  async function rankCheckInfo(args, ctx) {
    const h = await mcp();
    const read = async (name, a) => {
      const f = h.get(name);
      if (!f) return null;
      try {
        const r = textOf(await f(a));
        const j = JSON.parse(r.text);
        return r.isError ? null : j;
      } catch {
        return null;
      }
    };
    const c = (await clients()).find((x) => x.id === args.project);
    const [sr, cr] = await Promise.all([read("rank_schedule", { project: args.project, summary: true }), read("list_serp_checks", { project: args.project, days: 30, limit: 300 })]);
    if (!sr && !cr) return { text: JSON.stringify({ error: "I can't read the rank-check schedule or the stored checks right now." }), isError: true, wrote: false };
    const owner = store.ownerName();
    const lines = [];
    const checks = Array.isArray(cr?.checks) ? cr.checks : [];
    const newest = checks.map((k) => Date.parse(k.checkedAt)).filter(Number.isFinite).sort((a, b) => b - a)[0] ?? null;
    lines.push(newest ? `${c.name}'s Google ranks were last checked ${whenPt(newest)} (${cr.total ?? checks.length} checks stored in the last 30 days).` : `No Google check is stored for ${c.name} in the last 30 days.`);
    const cadence = sr?.schedule?.cadence;
    const every = sr?.keywordSummary?.checkedEvery ?? {};
    const scheduled = Object.keys(every).filter((k) => k !== "not scheduled");
    const dueList = sr?.dueNow?.keywords;
    const due = Array.isArray(dueList) ? dueList.length : Number.isFinite(Number(dueList)) && dueList != null ? Number(dueList) : null;
    const dueUsd = Number(sr?.dueNow?.costUsd);
    if (!sr) lines.push("I can't read its schedule right now.");
    else if (!cadence || cadence === "off" || !scheduled.length) lines.push("Scheduled checks are off for this client, so none will run on their own.");
    else {
      const days = scheduled.map((k) => Number(/every (\d+) day/.exec(k)?.[1])).filter(Number.isFinite);
      lines.push(`Scheduled checks are on. ${cadenceWords(every)}.`);
      if (due > 0) lines.push(`${due} keyword${due === 1 ? " is" : "s are"} due now; the scheduler picks them up on its next pass (it runs every 15 minutes).`);
      else if (newest && days.length) lines.push(`Nothing is due right now; the next check is due about ${whenPt(newest + Math.min(...days) * 86400_000).replace(/ \d{1,2}:\d{2} [AP]M PT$/, "")}.`);
    }
    const cost30 = Number(sr?.costOver30Days?.usd);
    if (Number.isFinite(cost30)) lines.push(`The schedule costs about $${cost30.toFixed(2)} over 30 days.`);
    if (ctx?.isOwner) lines.push(`A fresh paid check is your call in the app (it spends DataForSEO money), so I haven't run one${Number.isFinite(dueUsd) && dueUsd > 0 ? `; checking what is due now would cost about $${dueUsd.toFixed(2)}` : ""}.`);
    else lines.push(`A fresh paid check is ${owner}'s call and I can't run one${Number.isFinite(dueUsd) && dueUsd > 0 ? ` (what is due now would cost about $${dueUsd.toFixed(2)})` : ""}. Tell me if you want me to log it for ${owner}.`);
    const exactReply = lines.join("\n");
    return { text: JSON.stringify({ exactReply, lastChecked: newest ? new Date(newest).toISOString() : null, scheduleOn: !!scheduled.length && cadence !== "off", dueNow: due, dueNowUsd: Number.isFinite(dueUsd) ? dueUsd : null }), isError: false, wrote: false, exactReply };
  }

  /** Adds a Request for the owner (the one write there is). Returns the tool result; `client` is a client row or null. */
  function addRequestFor(ctx, { summary, client, clientName = null, forName = null }) {
    const { request, created } = store.addRequest({
      fromName: ctx.fromName,
      fromSlackId: ctx.fromSlackId,
      forName: forName ?? store.ownerName(),
      clientId: client?.id,
      clientName: client?.name ?? clientName,
      what: ctx.text,
      summary,
      channel: ctx.channel,
      threadTs: ctx.threadTs,
      messageTs: ctx.messageTs,
    });
    return { request, created };
  }


  /**
   * Queues ONE report's PDF as a job for this Slack ask (jobs.mjs): an open job for the same client and month is joined, so asking twice, or Slack
   * sending the event again during a deploy, makes one PDF. Returns { ok, job, ahead, line } (line: the hold line and the queue position), or
   * { ok: false, line }. Nothing is made here: the runner makes it and delivers it into this thread.
   */
  function queuePdf(c, month, ctx, asOwner) {
    const label = `${c.name}, ${monthName(month)}`;
    const ask = { type: "slack", channel: ctx.channel, threadTs: ctx.threadTs, isOwner: !!asOwner };
    liveCtx.set(liveKey(ask), ctx);
    if (liveCtx.size > 200) liveCtx.delete(liveCtx.keys().next().value);
    const r = jobsOf().enqueue({ kind: "pdf", client: c.id, month, who: { name: ctx.fromName, slackId: ctx.fromSlackId }, where: ask, origin: "person", params: { label, clientName: c.name, monthName: monthName(month), ownerName: store.ownerName() } });
    if (r.stopping) return { ok: false, line: `I'm still stopping the last ${label} PDF. Ask again in a minute.` };
    const line = r.joined
      ? r.alreadyAsked
        ? `${REPORT_HOLD} ${label} is already on its way to this thread.`
        : `${REPORT_HOLD} ${label} is already being made for someone else; it will come to this thread too.`
      : `${REPORT_HOLD} ${label}.${r.ahead ? ` ${r.ahead} ahead of it.` : ""}`;
    return { ok: true, job: r.job, ahead: r.ahead, line, joined: !!r.joined, alreadyAsked: !!r.alreadyAsked };
  }

  /**
   * Queues a document's PDF as a job (see registerDocumentJob). Returns { ok, job, ahead, joined } or { ok: false, line }, or null when there is no job
   * list (the workflow then makes the file at once, as before).
   */
  function queueDocument(d, ctx) {
    const jobs = jobsOf();
    if (!jobs || !workflow?.makePdf) return null;
    registerDocumentKind(jobs);
    const ask = { type: "slack", channel: ctx.channel, threadTs: ctx.threadTs, isOwner: !!ctx.isOwner };
    liveCtx.set(liveKey(ask), ctx);
    if (liveCtx.size > 200) liveCtx.delete(liveCtx.keys().next().value);
    const key = createHash("sha1").update(`${d.type}|${d.topic}`).digest("hex").slice(0, 10);
    const r = jobs.enqueue({ kind: "document_pdf", client: d.clientId, month: `doc-${key}`, who: { name: ctx.fromName, slackId: ctx.fromSlackId }, where: ask, origin: "person", params: { label: `${d.clientName} ${d.type}`, clientName: d.clientName, document: { md: d.md, filename: d.filename, title: d.title, comment: d.comment } } });
    if (r.stopping) return { ok: false, line: `I'm still stopping the last ${d.clientName} ${d.type} PDF. Ask again in a minute.` };
    return { ok: true, job: r.job, ahead: r.ahead, joined: !!r.joined };
  }

  /**
   * Gives a made PDF to ONE Slack ask, with the owner/draft rules exactly as they were: an approved report goes to anyone; an unapproved one only to
   * an owner, named DRAFT-… with "DRAFT, not approved yet. Do not send to the client.". A file is posted once per job attempt (claimDelivery).
   * Throws an error with { plain } (the one line the asker is told) and { note } (what Settings keeps, never a key).
   */
  async function deliverToSlack(job, ask, made, fallback = {}) {
    const live = liveCtx.get(liveKey(ask));
    const uploadFile = fallback.uploadFile ?? live?.uploadFile;
    const noteError = fallback.noteError ?? live?.noteError;
    const owner = job.params?.ownerName || store.ownerName();
    // A document (client_document) is always a DRAFT for Kalraj: its own file name and comment, no approval rules.
    const doc = job.kind === "document_pdf" ? job.params?.document : null;
    if (doc) {
      if (!uploadFile) throw Object.assign(new Error("Slack was not ready"), { plain: "I made it but Slack was not ready to take it. Please ask again in a minute." });
      if (!store.claimDelivery(`pdf:${job.id}:${job.attempts}:${ask.channel}:${ask.threadTs}`)) return;
      try {
        await uploadFile({ filename: doc.filename, bytes: made.bytes, title: doc.title, comment: doc.comment });
      } catch (e) {
        if (e?.slackError === "missing_scope") { noteError?.("Slack refused the PDF upload: the app is missing the files:write permission."); throw Object.assign(new Error("files:write missing"), { plain: `I need the files:write permission. ${owner}: add it in the Slack app settings and reinstall.`, note: "Slack refused the PDF upload: the app is missing the files:write permission." }); }
        noteError?.(`The document PDF could not be uploaded to Slack: ${redact(e?.message || e)}`);
        throw Object.assign(new Error(redact(e?.message || e)), { plain: `I made the PDF but couldn't attach it in Slack. Please try again in a minute; if it keeps happening, tag ${owner}.`, note: `The document PDF could not be uploaded to Slack: ${redact(e?.message || e)}` });
      }
      return;
    }
    const approved = made.stored?.status === "approved";
    const clientName = made.stored?.report?.client?.name || job.params?.clientName || job.client;
    const fail = (plain, note) => {
      if (note) noteError?.(note);
      throw Object.assign(new Error(note || plain), { plain, note });
    };
    if (!approved && !ask.isOwner) fail(`The ${job.params?.monthName ?? job.month} report for ${job.params?.clientName ?? clientName} isn't approved yet, so I can't send it.`);
    if (!uploadFile) fail("I made it but Slack was not ready to take it. Please ask again in a minute.");
    if (!store.claimDelivery(`pdf:${job.id}:${job.attempts}:${ask.channel}:${ask.threadTs}`)) return; // already posted by an earlier run of this job
    const base = reportFileName({ kind: "monthly", client: clientName, month: job.month });
    const filename = `${approved ? "" : "DRAFT-"}${base}.pdf`;
    const comment = approved ? `${job.params?.label ?? `${clientName}, ${monthName(job.month)}`} report (approved).` : "DRAFT, not approved yet. Do not send to the client.";
    try {
      await uploadFile({ filename, bytes: made.bytes, title: filename, comment });
    } catch (e) {
      if (e?.slackError === "missing_scope") fail(`I need the files:write permission. ${owner}: add it in the Slack app settings and reinstall.`, "Slack refused the PDF upload: the app is missing the files:write permission.");
      fail(`I made the PDF but couldn't attach it in Slack. Please try again in a minute; if it keeps happening, tag ${owner}.`, `The report PDF could not be uploaded to Slack: ${redact(e?.message || e)}`);
    }
  }
  localJobs?.setDelivery("slack", (job, ask, made) => deliverToSlack(job, ask, made));

  /**
   * "Any N reports" (2026-11-13: "pull any 5 clients' reports" answered with two refusals). Active clients only, approved reports first. The owner gets
   * drafts (marked DRAFT) to fill the rest; the team gets the approved ones and is told how many are still drafts. Never a list of refusals, never a request.
   */
  async function reportBatch(args, ctx, month, owner, asOwner) {
    const asked = Math.round(Number(args.count));
    // Said once per thread only when nothing was queued: a "same as above, already on its way" line about jobs would be a claim about state, not a fact.
    const say = (text, again, extra = {}) => exactResult(extra.sentCount > 0 ? text : noRepeat(ctx, text, again), { ...extra, proof: { action: "report_pdf", happened: !!extra.sent, sentCount: extra.sentCount ?? 0, ...(extra.jobIds?.length ? { jobIds: extra.jobIds } : {}), ...(extra.sent ? {} : { reason: "nothing-queued" }) } });
    if (!Number.isFinite(asked) || asked < 1) return say('Which client? Name one, or ask for "any 5 reports" and I\'ll pick active clients.', "Still need a client name, or a number: \"any 5 reports\".");
    const n = Math.min(asked, MAX_BATCH);
    const all = await clients();
    const active = all.filter(reportableRow);
    const leftOut = all.length - active.length;
    const byId = new Map(active.map((c) => [c.id, c]));
    // One state per active client: the report list when there is one (a single read), else each client's stored row.
    let states;
    if (listReports) {
      const have = new Map((await listReports(month)).filter((r) => byId.has(r.client) && r.eligibility?.included !== false).map((r) => [r.client, r]));
      states = active.map((c) => ({ c, status: have.get(c.id)?.status ?? "none", at: have.get(c.id)?.approvedAt ?? have.get(c.id)?.builtAt ?? 0 }));
    } else {
      states = [];
      for (let i = 0; i < active.length; i += 6) states.push(...(await Promise.all(active.slice(i, i + 6).map(async (c) => { const r = await readReport(c.id, month); return { c, status: r?.status ?? "none", at: r?.approvedAt ?? r?.builtAt ?? 0 }; }))));
    }
    const order = (a, b) => (b.at || 0) - (a.at || 0) || a.c.name.localeCompare(b.c.name);
    const approved = states.filter((x) => x.status === "approved").sort(order);
    const drafts = states.filter((x) => x.status === "draft").sort(order);
    const notBuilt = states.filter((x) => x.status !== "approved" && x.status !== "draft").length;
    const picks = approved.slice(0, n).map((x) => ({ ...x, kind: "approved" }));
    if (asOwner) picks.push(...drafts.slice(0, n - picks.length).map((x) => ({ ...x, kind: "draft" })));
    const month_ = monthName(month);
    const sentApproved = [];
    const sentDrafts = [];
    let problem = null;
    let ahead = 0;
    const jobIds = [];
    for (const x of picks) {
      const r = queuePdf(x.c, month, ctx, asOwner);
      if (!r.ok) { problem = r.line; break; }
      jobIds.push(r.job.id);
      ahead = Math.max(ahead, r.ahead);
      (x.kind === "approved" ? sentApproved : sentDrafts).push(x.c.name);
    }
    const names = (l) => l.join(", ");
    const parts = [];
    if (sentApproved.length || sentDrafts.length) parts.push(`${REPORT_HOLD} ${sentApproved.length + sentDrafts.length === 1 ? "1 report" : `${sentApproved.length + sentDrafts.length} reports`}, one at a time, each into this thread.${ahead ? ` ${ahead} job${ahead === 1 ? "" : "s"} ahead of them.` : ""}`);
    if (sentApproved.length) parts.push(`${sentApproved.length} approved ${month_} report${sentApproved.length === 1 ? "" : "s"}: ${names(sentApproved)}.`);
    if (sentDrafts.length) parts.push(`Also ${sentDrafts.length} DRAFT${sentDrafts.length === 1 ? "" : "S"} (not approved yet, do not send to a client): ${names(sentDrafts)}.`);
    const sent = sentApproved.length + sentDrafts.length;
    const draftsLeft = drafts.length - sentDrafts.length;
    if (!problem) {
      if (!sent) parts.push(`There are no approved ${month_} reports to send yet.`);
      if (draftsLeft > 0) parts.push(asOwner ? `${draftsLeft} more ${draftsLeft === 1 ? "is a draft" : "are drafts"} you haven't approved.` : `${draftsLeft} ${draftsLeft === 1 ? "is" : "are"} still ${draftsLeft === 1 ? "a draft" : "drafts"} waiting for ${owner}'s approval.`);
      if (notBuilt) parts.push(`${notBuilt} ${notBuilt === 1 ? "has" : "have"} no ${month_} report built yet.`);
      if (sent && sent < n && !draftsLeft && !notBuilt) parts.push(`That's every active client's report for ${month_}.`);
    } else parts.push(problem);
    if (asked > MAX_BATCH) parts.push(`I send at most ${MAX_BATCH} at a time; ask again for more.`);
    if (leftOut) parts.push(`${leftOut} client${leftOut === 1 ? " was" : "s were"} left out (off-boarded, website only, paused or a sample).`);
    const text = parts.join(" ");
    return say(text, `Same ask as above, so same result: ${sent ? `those ${sent} are already on their way to this thread` : "nothing new is ready"}. ${sent < n ? `What's missing: ${asOwner ? "approve the drafts in RankLens → Reports" : `${owner} has to approve the drafts`}, then ask again.` : "Ask for a different number, or name a client."}`, { sent: sent > 0, sentCount: sent, jobIds });
  }

  /**
   * @param {{ fromName: string, fromSlackId: string, channel?: string, threadTs?: string, messageTs?: string, text: string,
   *           isOwner?: boolean,
   *           uploadFile?: (f: { filename: string, bytes: Uint8Array, title: string, comment: string }) => Promise<void>,
   *           noteError?: (message: string) => void }} ctx the Slack message being answered (uploadFile and noteError are the bot's)
   */
  async function run(name, rawArgs, ctx) {
    const out = await runInner(name, rawArgs, ctx);
    if (ACTION_TOOLS.has(name) && out) {
      // An action tool without a proof did nothing the bot may claim: the default proof says so.
      out.proof ??= { action: name, happened: false, reason: out.isError ? "error" : "no-action" };
      try {
        const o = JSON.parse(out.text);
        if (o && typeof o === "object" && !Array.isArray(o) && !o.proof) out.text = JSON.stringify({ ...o, proof: out.proof });
      } catch {
        /* the text is not JSON: the proof travels beside it */
      }
    }
    return out;
  }
  async function runInner(name, rawArgs, ctx) {
    const def = BOT_TOOLS.find((t) => t.name === name);
    if (!def) return { text: JSON.stringify({ error: `There is no tool called ${clip(name, 60)}. I can only read data and log requests.` }), isError: true, wrote: false };
    const args = picked(def, rawArgs && typeof rawArgs === "object" ? rawArgs : {});
    try {
      if (name === "recheck_last_action") return await recheckLast(ctx);
      if (["keyword_rank_list", "client_gaps"].includes(name) && !args.project) return { text: JSON.stringify({ error: "Which client? Name one." }), isError: true, wrote: false };
      if (name === "rank_check_info" && !args.project) return { text: JSON.stringify({ error: "Which client? Name one." }), isError: true, wrote: false };
      // A client named loosely ("407", "nvs") is looked up here, so the tool gets its exact id and the person is not asked to confirm it.
      if (def.parameters.properties.project && args.project && !(def.name === "tracking_health" && args.project.trim().toLowerCase() === "all")) {
        const r = await oneClient(args.project);
        if (r.answer) return r.answer;
        args.project = r.client.id;
      }
      // A named client the report rules leave out (off-boarded, website only, paused, sample): ONE line, no request, nothing built.
      if ((name === "report_pdf" || name === "refresh_report") && args.project) {
        const named = (await clients()).find((x) => x.id === args.project);
        const line = named && leftOutLine(named);
        if (line) return exactResult(noRepeat(ctx, line, `Still the same: ${named.name} stays out of the monthly reports until its Client status is changed (Client page). Ask for another client, or for "any 5 reports" (active clients only).`));
      }
      // An owner's own ask is never logged for the owner: approving is theirs (2026-11-13: #7 to #13), and so is anything that would only land on their own
      // list (2026-11-15: #14 for Kalraj, from Kalraj). A request the owner makes of ANOTHER person (for_person) is still logged.
      if (name === "log_request" && ctx?.isOwner && (!args.for_person || args.for_person.trim().toLowerCase() === String(ctx.fromName ?? "").trim().toLowerCase() || args.for_person.trim().toLowerCase() === store.ownerName().toLowerCase())) {
        // With the workflow, who it lands on is decided by Does (website work goes to Naveed even when the owner asks): the workflow refuses only a request that would land on the owner.
        const first = (v) => String(v ?? "").trim().split(/\s+/)[0].toLowerCase();
        const target = args.for_person || store.ownerName();
        if (/\bapprov/i.test(args.summary ?? "") || (!workflow && first(target) === first(ctx.fromName))) {
        if (/\bapprov/i.test(args.summary ?? "")) return exactResult(noRepeat(ctx, "You're the one who approves reports, so I haven't logged a request. Approve it in RankLens → Reports.", "Nothing logged: approving is yours. Open RankLens → Reports and press Approve on that client's month."));
        return exactResult(noRepeat(ctx, "I can't do that from Slack (I only read and draft; no checks, scans or changes), and it would only be a note to yourself, so I haven't logged a request. Do it in RankLens, or name who it is for and I'll log it for them.", "Nothing logged, same as above: it would be a note to yourself. Do it in RankLens, or tell me who it is for."), { proof: { action: "log_request", happened: false, reason: "owner-self-request" } });
        }
      }
      if (name === "close_work" && closeWork) return await closeWork(args,ctx);
      if (name === "log_done_work") {
        if (!logWork) return { text: JSON.stringify({ error: "Logging done work is not available here." }), isError: true, wrote: false };
        const c = (await clients()).find((x) => x.id === args.project);
        return await logWork({ ...args, projectName: c?.name ?? args.project }, ctx);
      }
      if (workflow && ["request_info", "log_request", "waiting_for_me", "client_document", "refresh_report"].includes(name)) {
        const result = await workflow.run(name,args,{ ...ctx, queueDocument: (d) => queueDocument(d, ctx) });
        if (!result?.reportReady) return result;
        // The rebuild and its proof first (what changed, before → after), then the PDF job's own line. Both are facts read back, never assumed.
        const pdf = await run("report_pdf",{project:result.client,month:result.month},ctx);
        const exactReply = [result.proofText, pdf?.exactReply ?? (pdf?.isError ? "I couldn't queue the PDF just now." : "")].filter(Boolean).join("\n");
        const proof = { ...result.proof, pdf: pdf?.proof ?? null };
        return { text: JSON.stringify({ exactReply, proof, instruction: "Post exactReply as your answer." }), exactReply, proof, isError: false, wrote: true, ...(pdf?.requestId ? { requestId: pdf.requestId } : {}) };
      }
      if (def.mcp) {
        if (!ALLOWED_MCP_READS.has(def.mcp)) throw new Error("not a read tool");
        const h = (await mcp()).get(def.mcp);
        if (!h) return { text: JSON.stringify({ error: "That read is not available on this server right now." }), isError: true, wrote: false };
        const args2 = { ...def.fixed, ...(def.name === "tracked_keywords" ? { positions: !args.summary } : {}), ...args };
        const r = textOf(await h(args2));
        return { text: cap(r.isError ? r.text : withHowToSay(def.name, r.text)), isError: r.isError, wrote: false };
      }
      if (name === "work_items") return await workItems(args);
      if (name === "rank_check_info") return await rankCheckInfo(args, ctx);
      if (name === "keyword_rank_list") return await keywordRankList(args, ctx);
      if (name === "client_gaps") return await clientGaps(args, ctx);
      if (name === "list_clients") return { text: cap(JSON.stringify({ clients: (await listClients()).map((c) => ({ id: c.id, name: c.name, domain: c.domain ?? null, status: statusOfRow(c).label, ...(reportableRow(c) ? {} : { noMonthlyReport: true }) })) })), isError: false, wrote: false };
      if (name === "monthly_report") {
        // args.project is already the exact client (resolved above).
        const c = (await clients()).find((x) => x.id === args.project);
        const mc = monthContext(now());
        const asked = /^\d{4}-(0[1-9]|1[0-2])$/.test(args.month ?? "") ? args.month : null;
        const one = async (month) => {
          const r = await readReport(c.id, month);
          if (!r) return { month, monthName: monthName(month), stored: false, note: "No report has been built for this month yet." };
          const approved = r.status === "approved";
          return {
            month,
            monthName: monthName(month),
            stored: true,
            status: r.status,
            approvedVersions: (r.approvedVersions ?? []).map(v => ({ ...v, approvedAt: v.approvedAt == null ? null : new Date(v.approvedAt).toISOString(), reopenedAt: new Date(v.reopenedAt).toISOString() })),
            builtAt: r.builtAt ? new Date(r.builtAt).toISOString() : null,
            approvedAt: r.approvedAt ? new Date(r.approvedAt).toISOString() : null,
            headline: (r.report?.headline ?? []).slice(0, 6),
            link: ctx?.isOwner && approved && r.share?.path ? `${baseUrl}${r.share.path}` : null,
            note: approved ? "Approved by Kalraj. The link is the client's private page." : r.approvedVersions?.length ? "A DRAFT again. approvedVersions lists the earlier approval and reopen dates. The client link still shows the last approved version until Kalraj approves again." : "A DRAFT: not approved and not sent. Kalraj reviews and approves it in RankLens.",
          };
        };
        // The team cannot open RankLens: only the owner is given a link into the app. Everyone else is offered the PDF (report_pdf).
        const appLink = ctx?.isOwner ? { inRankLens: `${baseUrl}/?client=${encodeURIComponent(c.id)}&screen=reports` } : { noAppLink: "This person cannot open RankLens: do NOT give any RankLens link. Offer to send the report as a PDF (the report_pdf tool), or send it if they asked for the file." };
        // A month was asked for: that month, and nothing else.
        if (asked) return { text: cap(JSON.stringify({ client: c.name, asked: monthName(asked), report: await one(asked), ...appLink })), isError: false, wrote: false };
        // No month ("this month", "the report"): the last full month's report, said to be that month, and the month running now.
        const last = await one(mc.lastMonth);
        const current = await one(mc.thisMonth);
        return {
          text: cap(
            JSON.stringify({
              client: c.name,
              today: mc.today,
              lastFullMonth: { ...last, label: `${mc.lastMonthName} is the last full month` },
              currentMonthSoFar: { month: mc.thisMonth, monthName: mc.thisMonthName, report: current, note: `${mc.thisMonthName} is still running, so it has no finished report. For the month to date use tracked_keywords or rank_positions (latest positions, computer and phone) and rank_changes (start ${mc.thisMonthStart}, end yesterday, compareStart ${mc.lastMonthStart}, compareEnd ${mc.lastMonthEnd}).` },
              ...appLink,
              howToAnswer: `Say which month the report covers ("${mc.lastMonthName} is the last full month: ..."), then give ${mc.thisMonthName} so far from the live data. Never present ${mc.lastMonthName} as this month.`,
            }),
          ),
          isError: false,
          wrote: false,
        };
      }
      if (name === "report_pdf") {
        const mc = monthContext(now());
        const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(args.month ?? "") ? args.month : mc.lastMonth;
        const owner = store.ownerName();
        // The owner approves, so the owner gets the PDF wherever they ask (channel or DM), a draft marked DRAFT; an owner's ask is never logged as a request.
        const asOwner = !!ctx?.isOwner;
        if (!jobsOf() || !ctx?.uploadFile) return { text: JSON.stringify({ error: "Sending a PDF is not available here." }), isError: true, wrote: false };
        if (!args.project) return await reportBatch(args, ctx, month, owner, asOwner);
        const c = (await clients()).find((x) => x.id === args.project);
        const label = `${c.name}, ${monthName(month)}`;
        // Said once per thread: a repeat gets `again` (what is different or what to do next).
        const pf = (happened, reason, more = {}) => ({ action: "report_pdf", client: c.id, clientName: c.name, month, happened, ...(reason ? { reason } : {}), ...more });
        const reply = (exactReply, extra = {}, again = null) => exactResult(noRepeat(ctx, exactReply, again ?? `Same answer as above (I checked again just now). If it keeps happening, tag ${owner}.`), extra);
        // The same ask (approve / build this client's month) is logged once: a second ask points at the open request instead of adding #7, #8…
        const logIt = (summary) => {
          const open = store.listRequests({ status: ["new", "accepted"], limit: 500 }).requests.find((r) => r.summary === summary && (r.client?.id ?? null) === c.id);
          return open ? open.id : addRequestFor(ctx, { summary, client: c }).request.id;
        };
        const noReport = () => {
          const what = `There is no ${monthName(month)} report for ${c.name} yet, so there is no PDF to send.`;
          if (asOwner || ctx?.quiet) return reply(`${what}${asOwner ? " Build it in RankLens → Reports." : ""}`, { proof: pf(false, "no-report") }, `Still no ${monthName(month)} report for ${c.name} (I just looked): ${asOwner ? "build it in RankLens → Reports, then ask me again." : `${owner}'s request is open.`}`);
          const id = logIt(`Build the ${monthName(month)} report for ${c.name}: the team asked for its PDF and none is built yet.`);
          return reply(`${what} I've logged a request for ${owner} to build it (#${id}).`, { requestId: id, proof: pf(false, "no-report", { requestId: id }) }, `Still no ${monthName(month)} report for ${c.name} (I just looked). ${owner}'s request is open (#${id}); ask me again once it's built.`);
        };
        // A draft is held back from the team in ONE short line (2026-11-13: the whole readiness list was pasted into Slack), with one request, never a
        // duplicate. The owner gets the DRAFT PDF itself (below), and no request.
        const draftHeld = (row) => {
          const readiness = row?.report?.readiness ?? row?.readiness;
          // The same count the Reports screen shows ("3 things to review"): one wording for the screen and the bot.
          const n = readinessCount(readiness);
          if (ctx?.quiet) return reply(`The ${monthName(month)} report for ${c.name} isn't approved yet, so I can't send it.`, { status: "draft", proof: pf(false, "draft-held", { status: "draft", builtAt: row?.builtAt ?? null, builds: row?.builds ?? null }) });
          const id = logIt(`Approve the ${monthName(month)} report for ${c.name}: the team asked for its PDF but it is still a draft.`);
          return reply(`The ${monthName(month)} report for ${c.name} isn't approved yet${n ? ` (${n}, for ${owner})` : ""}, so I can't send it. I've asked ${owner} to approve it (#${id}).`, { requestId: id, status: "draft", approvedVersions: row?.approvedVersions ?? [], proof: pf(false, "draft-held", { status: "draft", requestId: id, builtAt: row?.builtAt ?? null, builds: row?.builds ?? null }) }, `Still a draft (I just looked: ${builtText(row)}). ${owner} has the request open (#${id}); once it's approved, ask me again and I'll send the PDF.`);
        };
        // Cheap look first: no report, or a draft held back from the team, needs no PDF at all.
        const row = await readReport(c.id, month);
        if (!row) return noReport();
        if (row.status !== "approved" && !asOwner) return draftHeld(row);

        // Everything a person is told is checked now; the PDF itself is a job (jobs.mjs): the reply is at once, the file follows in this thread.
        // An owner's ask for a draft is the DRAFT PDF; a draft held back from the team never becomes a job.
        const queued = queuePdf(c, month, ctx, asOwner);
        if (!queued.ok) return reply(queued.line, { proof: pf(false, "previous-still-stopping") }, queued.again ?? `Still the same: ${queued.line}`);
        const approvedNow = row.status === "approved";
        const filename = `${approvedNow ? "" : "DRAFT-"}${reportFileName({ kind: "monthly", client: row.report?.client?.name || c.name, month })}.pdf`;
        // Never "same as above": a queued PDF is a fact about a job (its id and state), said every time with the stored report it is made from.
        const text = `${queued.line} (job ${queued.job.id.slice(0, 8)}${approvedNow ? "" : ", DRAFT"}; ${approvedNow ? "approved report" : "stored draft"} ${builtShort(row)}).`;
        return exactResult(text, { queued: true, jobId: queued.job.id, ahead: queued.ahead, status: approvedNow ? "approved" : "draft", approvedVersions: row.approvedVersions ?? [], filename, proof: pf(true, null, { state: queued.joined ? "joined" : "queued", jobId: queued.job.id, jobState: queued.job.state, ahead: queued.ahead, status: approvedNow ? "approved" : "draft", builtAt: row.builtAt ?? null, builds: row.builds ?? null, filename }) });
      }
      if (name === "reports_status") {
        if (!listReports) return { text: JSON.stringify({ error: "Reports are starting up. Try again in a minute." }), isError: true, wrote: false };
        const mc = monthContext(now());
        const month = /^\d{4}-\d{2}$/.test(String(args.month ?? "")) ? String(args.month) : mc.lastMonth;
        const byId = new Map((await clients()).map((c) => [c.id, c]));
        // Client status is the source of truth: a client the status leaves out is counted as left out, whatever the report list says.
        const rows = (await listReports(month)).map((r) => (byId.has(r.client) && !reportableRow(byId.get(r.client)) && r.eligibility?.included !== false ? { ...r, eligibility: { included: false, reason: statusOfRow(byId.get(r.client)).label } } : r));
        const day = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
        const inc = rows.filter((r) => r.eligibility?.included !== false);
        const pick = (s) => inc.filter((r) => r.status === s);
        return {
          text: cap(JSON.stringify({
            month: monthName(month),
            counts: { approved: pick("approved").length, draft: pick("draft").length, notBuilt: pick("none").length, leftOut: rows.length - inc.length },
            approved: pick("approved").map((r) => ({ client: r.name, approvedOn: day(r.approvedAt) })),
            draftNotApproved: pick("draft").map((r) => ({ client: r.name, builtOn: day(r.builtAt) })),
            notBuilt: pick("none").map((r) => r.name),
            leftOutByReportRules: rows.filter((r) => r.eligibility?.included === false).map((r) => r.name),
            howToAnswer: "Give the counts first, then the names (approved, then drafts waiting for Kalraj), and say how many clients were left out (counts.leftOut) without listing each. Approving is Kalraj's: in RankLens, or the Approve button he gets in Slack.",
          })),
          isError: false,
          wrote: false,
        };
      }
      if (name === "bot_ai_spend") {
        const rows = store.aiUsage?.() ?? [];
        const mc = monthContext(now());
        const sum = (f) => rows.filter(f).reduce((a, r) => ({ usd: a.usd + r.usd, calls: a.calls + r.calls }), { usd: 0, calls: 0 });
        const usd = (o) => ({ dollars: `$${o.usd.toFixed(o.usd < 1 ? 4 : 2)}`, aiCalls: o.calls });
        return {
          text: JSON.stringify({
            what: "The Slack bot's own ChatGPT (OpenAI) cost: every answer it wrote. Not DataForSEO.",
            countedSince: rows[0]?.day ?? null,
            note: rows.length ? `Counted from ${rows[0].day}. Anything earlier is only on platform.openai.com -> Usage.` : "Nothing counted yet: the count started 2026-11-12. Earlier cost is on platform.openai.com -> Usage.",
            today: usd(sum((r) => r.day === mc.today)),
            [mc.thisMonthName]: usd(sum((r) => r.day.startsWith(mc.thisMonth))),
            // Before counting started there is no figure, not $0 ("no spending in October" was wrong).
            [mc.lastMonthName]: !rows.length || rows[0].day > `${mc.lastMonth}-31` ? `not counted (counting started ${rows[0]?.day ?? "2026-11-12"}; see platform.openai.com -> Usage)` : usd(sum((r) => r.day.startsWith(mc.lastMonth))),
            total: usd(sum(() => true)),
            dailyLimitWhere: "RankLens -> Settings -> Daily limits -> Slack bot (OpenAI answers)",
            lastDays: rows.slice(-7).map((r) => ({ day: r.day, dollars: `$${r.usd.toFixed(4)}`, aiCalls: r.calls })),
          }),
          isError: false,
          wrote: false,
        };
      }
      if (name === "my_requests") {
        const r = store.listRequests({ status: args.status, from: args.mine ? ctx.fromSlackId : undefined, limit: 15 });
        return {
          text: JSON.stringify({ total: r.total, requests: r.requests.map((x) => ({ id: x.id, from: x.from.name, for: x.for, client: x.client?.name ?? null, summary: x.summary, status: x.status, note: x.note, asked: new Date(x.createdAt).toISOString().slice(0, 10) })) }),
          isError: false,
          wrote: false,
        };
      }
      if (name === "log_request") {
        const summary = clip(args.summary, 300).trim();
        if (!summary) return { text: JSON.stringify({ error: "Say in one line what is being asked." }), isError: true, wrote: false };
        let client = null;
        if (args.client) {
          const r = await oneClient(args.client);
          if (r.client) client = r.client;
          else if (!r.answer.isError) return r.answer; // several fit: ask which, nothing is logged yet
        }
        // The default is the owner. A name the person gave counts only when it is on the team list.
        const owner = store.ownerName();
        const named = args.for_person ? store.team().find((m) => m.name.toLowerCase() === args.for_person.trim().toLowerCase()) : null;
        const { request, created } = addRequestFor(ctx, { summary, client, clientName: args.client ? clip(args.client, 120) : null, forName: named?.name ?? owner });
        const proof = { action: "log_request", happened: true, created, requestId: request.id, for: request.for, status: request.status, client: client?.id ?? null };
        const exactReply = `${created ? "Logged" : "Already logged"} for ${request.for} (#${request.id})${created ? "" : ": I did not add a second one"}. Nothing has been done yet: it waits for ${request.for}.`;
        return {
          text: JSON.stringify({ ok: true, requestId: request.id, alreadyLogged: !created, reply: `Logged for ${request.for} (#${request.id})`, note: "Nothing has been done. Tell the person it is logged; do not say it is done.", exactReply, proof }),
          isError: false,
          wrote: true,
          requestId: request.id,
          exactReply,
          proof,
        };
      }
      return { text: JSON.stringify({ error: "not available" }), isError: true, wrote: false };
    } catch (e) {
      return { text: JSON.stringify({ error: redact(e?.message || e) }), isError: true, wrote: false };
    }
  }

  return { run, definitions: openaiToolList(), jobs: jobsOf, deliverToSlack, registerDocumentKind };
}

/** An error message safe to keep and show: Slack and OpenAI keys and tokens, and anything after "Bearer", are blanked; short. */
function redact(m) {
  return String(m ?? "")
    .replace(/xox[a-z]-[A-Za-z0-9-]+|sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+/g, "[removed]")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

function cap(text) {
  const t = String(text ?? "");
  return t.length <= MAX_RESULT_CHARS ? t : `${t.slice(0, MAX_RESULT_CHARS)}\n…(cut: ${t.length - MAX_RESULT_CHARS} more characters; ask for a narrower read: one client, one keyword, summary: true)`;
}
