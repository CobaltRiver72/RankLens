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
  {name:"close_work",mcp:null,description:"For an explicit done: message with an exact task title or id and proof URL. Only the asker's own website/content work fitting Does may close. SEO, keywords, tracking and reports stay locked.",parameters:{type:"object",properties:{project:PROJECT_PROP,task:{type:"string"},proof:{type:"string"}},required:["project","task","proof"],additionalProperties:false},pick:["project","task","proof"]},
  {name: "waiting_for_me", mcp: null, description: "My own open requests and tasks: use for what is waiting for me.", parameters: {type:"object",properties:{},additionalProperties:false},pick:[]},
  {name: "client_document", mcp: null, description: "Make and attach a document from stored client data. Types: client snapshot, audit summary, action plan, web task sheet, content brief, client update, free-form. Dates and facts come only from stored data. PDF by default; md when asked.", parameters:{type:"object",properties:{project:PROJECT_PROP,type:{type:"string"},topic:{type:"string"},format:{type:"string",enum:["pdf","md"]}},required:["project"],additionalProperties:false},pick:["project","type","topic","format"]},
  {name: "refresh_report", mcp: null, description: "Refresh a monthly DRAFT from stored data using the free app build; attach its DRAFT PDF. Never touches approved reports.", parameters:{type:"object",properties:{project:PROJECT_PROP,month:MONTH_PROP},required:["project"],additionalProperties:false},pick:["project","month"]},
  { name: "list_clients", mcp: null, description: "Every client RankLens tracks: name, domain, id. Start here when someone names a client loosely.", parameters: { type: "object", properties: {}, additionalProperties: false }, pick: [] },
  {
    name: "all_clients_snapshot",
    mcp: "fleet_overview",
    description: "Every client on one page: Search Console clicks, impressions and position for the last 28 days against the 28 before, open issues, open and overdue work, last activity.",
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
    description: "A client's tracked keywords with their latest positions (Google on a computer and on a phone, the map position, the change over 7 days). summary: true gives only counts: use it first for a big client.",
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
    description: "A table of keyword by device (computer and phone) from the newest stored Google checks: position, ranking page, map pack, date. Never runs a check.",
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
      "Search Console position gains and losses of the tracked keywords between two periods. For \"this month so far against last month\": start = the first day of this month, end = yesterday, compareStart and compareEnd = the first and last day of last month (the dates are in your instructions). Leave all dates out for the last 28 days against the 28 before.",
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
      "Sends a client's monthly report as a PDF FILE in this Slack thread. Use it whenever someone asks for the report, the PDF or the file (the team cannot open RankLens, so the PDF is how they get a report). With no month it is the last FULL month. An approved report is sent as it is. An unapproved report is held back with its readiness blockers; draft PDFs are never sent. If no report is built for that month, or a draft is held back, it logs a Request for Kalraj and says so. It never builds, approves or sends a report to a client. When it says exactReply, post exactly that. When someone asks for any/some N clients' reports without naming clients, do NOT guess clients: call reports_status first and call this only for clients it lists as approved (up to N).",
    parameters: { type: "object", properties: { project: PROJECT_PROP, month: MONTH_PROP }, required: ["project"], additionalProperties: false },
    pick: ["project", "month"],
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
      "Every client's monthly report status for one month, in one call: approved (with the day), draft (not approved yet), or not built; clients the report rules leave out are listed apart. Use it for \"whose reports are approved?\", \"which reports are still drafts?\", \"what reports are left to approve?\". No month means the last FULL month. It never builds, approves or sends anything. Also the FIRST step for \"pull any/some N clients' reports\" (no client named): it lists which reports are approved; then call report_pdf for the approved ones (up to N), never for drafts, and say in one line how many were approved and that the rest are drafts.",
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
    registerTool: (name, _config, handler) => void handlers.set(name, handler),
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
  ];
  for (const [file, fn] of mods) (await import(`../mcp/tools/${file}`))[fn](fake);
  // Keep only what the bot may reach: the write tools registered beside them are dropped here, not just left unlisted.
  return new Map([...handlers].filter(([name]) => ALLOWED_MCP_READS.has(name)));
}

/** A tool handler's { content: [{ text }] } as one string. */
function textOf(res) {
  const t = (res?.content ?? []).map((c) => c?.text ?? "").join("\n");
  return { text: t, isError: !!res?.isError };
}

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
/** One PDF at a time, and a short wait (not an error) when the PDF maker is busy with another job. */
export function serialPdf(make, { tries = 6, waitMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let chain = Promise.resolve();
  return (...args) => {
    const run = chain.then(async () => {
      for (let i = 0; ; i++) {
        try {
          return await make(...args);
        } catch (e) {
          if (e?.status !== 429 || i >= tries - 1) throw e;
          await sleep(waitMs);
        }
      }
    });
    chain = run.catch(() => {});
    return run;
  };
}

export function createSlackTools({ listReports = null,  handlers, store, listClients, readReport, reportPdf = null, baseUrl = "", now = Date.now, workflow = null, closeWork = null }) {
  if (reportPdf) reportPdf = serialPdf(reportPdf);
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
    const targets = args.project ? all.filter((c) => c.id === args.project) : all;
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
          read: args.project ? targets[0]?.name : `all ${targets.length} clients`,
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
   * @param {{ fromName: string, fromSlackId: string, channel?: string, threadTs?: string, messageTs?: string, text: string,
   *           isOwner?: boolean,
   *           uploadFile?: (f: { filename: string, bytes: Uint8Array, title: string, comment: string }) => Promise<void>,
   *           noteError?: (message: string) => void }} ctx the Slack message being answered (uploadFile and noteError are the bot's)
   */
  async function run(name, rawArgs, ctx) {
    const def = BOT_TOOLS.find((t) => t.name === name);
    if (!def) return { text: JSON.stringify({ error: `There is no tool called ${clip(name, 60)}. I can only read data and log requests.` }), isError: true, wrote: false };
    const args = picked(def, rawArgs && typeof rawArgs === "object" ? rawArgs : {});
    try {
      // A client named loosely ("407", "nvs") is looked up here, so the tool gets its exact id and the person is not asked to confirm it.
      if (def.parameters.properties.project && args.project && !(def.name === "tracking_health" && args.project.trim().toLowerCase() === "all")) {
        const r = await oneClient(args.project);
        if (r.answer) return r.answer;
        args.project = r.client.id;
      }
      if (name === "close_work" && closeWork) return await closeWork(args,ctx);
      if (workflow && ["request_info", "log_request", "waiting_for_me", "client_document", "refresh_report"].includes(name)) {
        const result = await workflow.run(name,args,ctx);
        if (!result?.reportReady) return result;
        return await run("report_pdf",{project:result.client,month:result.month},ctx);
      }
      if (def.mcp) {
        if (!ALLOWED_MCP_READS.has(def.mcp)) throw new Error("not a read tool");
        const h = (await mcp()).get(def.mcp);
        if (!h) return { text: JSON.stringify({ error: "That read is not available on this server right now." }), isError: true, wrote: false };
        const args2 = { ...def.fixed, ...(def.name === "tracked_keywords" ? { positions: !args.summary } : {}), ...args };
        const r = textOf(await h(args2));
        return { text: cap(r.text), isError: r.isError, wrote: false };
      }
      if (name === "work_items") return await workItems(args);
      if (name === "list_clients") return { text: cap(JSON.stringify({ clients: await listClients() })), isError: false, wrote: false };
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
        const c = (await clients()).find((x) => x.id === args.project);
        const mc = monthContext(now());
        const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(args.month ?? "") ? args.month : mc.lastMonth;
        const label = `${c.name}, ${monthName(month)}`;
        const owner = store.ownerName();
        const reply = (exactReply, extra = {}) => ({ text: JSON.stringify({ sent: false, exactReply, instruction: "Post exactReply as your answer, in your own words only if you must shorten it.", ...extra }), isError: false, wrote: !!extra.requestId, exactReply, ...(extra.requestId ? { requestId: extra.requestId } : {}) });
        // The same ask (approve / build this client's month) is logged once: a second ask points at the open request instead of adding #7, #8…
        const logIt = (summary) => {
          const open = store.listRequests({ status: ["new", "accepted"], limit: 500 }).requests.find((r) => r.summary === summary && (r.client?.id ?? null) === c.id);
          return open ? open.id : addRequestFor(ctx, { summary, client: c }).request.id;
        };
        const noReport = () => {
          const id = logIt(`Build the ${monthName(month)} report for ${c.name}: the team asked for its PDF and none is built yet.`);
          return reply(`There is no ${monthName(month)} report for ${c.name} yet, so there is no PDF to send. I've logged a request for ${owner} to build it (#${id}).`, { requestId: id });
        };
        // A draft is held back from the team in ONE short line (2026-11-13: the whole readiness list was pasted into Slack). The owner, who
        // approves, gets the DRAFT PDF itself (below).
        const draftHeld = (row) => {
          const readiness = row?.report?.readiness ?? row?.readiness;
          // The same count the Reports screen shows ("3 things to review"): one wording for the screen and the bot.
          const n = readinessCount(readiness);
          // Kalraj asking in a channel: no request to himself and no talking about him in the third person. Drafts only go to him in a DM.
          if (ctx?.isOwner && !ctx?.isDm) return reply(`${c.name} (${monthName(month)}) is still a draft${n ? ` (${n})` : ""}. Drafts only go to you in a DM: ask me there and I'll send it.`, { status: "draft", approvedVersions: row?.approvedVersions ?? [] });
          const id = logIt(`Approve the ${monthName(month)} report for ${c.name}: the team asked for its PDF but it is still a draft.`);
          return reply(`The ${monthName(month)} report for ${c.name} isn't approved yet${n ? ` (${n}, for ${owner})` : ""}, so I can't send it. I've asked ${owner} to approve it (#${id}).`, { requestId: id, status: "draft", approvedVersions: row?.approvedVersions ?? [] });
        };
        // Only in Kalraj's direct messages with the bot: a draft PDF never lands in a channel the team (and so a client) could see.
        const ownerGetsDraft = !!ctx?.isOwner && !!ctx?.isDm;
        if (!reportPdf || !ctx?.uploadFile) return { text: JSON.stringify({ error: "Sending a PDF is not available here." }), isError: true, wrote: false };
        // Cheap look first: no report, or a draft the setting holds back, needs no PDF at all.
        const row = await readReport(c.id, month);
        if (!row) return noReport();
        if (row.status !== "approved" && !ownerGetsDraft) return draftHeld(row);

        let made;
        try {
          made = await reportPdf(c.id, month);
        } catch (e) {
          if (e?.status === 404) return noReport();
          ctx.noteError?.(e?.status === 429 ? "The PDF maker was busy when a report PDF was asked for." : `The report PDF could not be made: ${redact(e?.message || e)}`);
          return reply(e?.status === 429 ? "The PDF maker is busy, try again in a minute." : "I couldn't make the PDF just now. Please try again in a minute; if it keeps happening, tag " + owner + ".");
        }
        const approved = made.stored?.status === "approved";
        if (!approved && !ownerGetsDraft) return draftHeld(made.stored);

        const base = reportFileName({ kind: "monthly", client: made.stored?.report?.client?.name || c.name, month });
        const filename = `${approved ? "" : "DRAFT-"}${base}.pdf`;
        const comment = approved ? `${label} report (approved).` : `${label} report (DRAFT).\nThis is a DRAFT, not approved by ${owner} yet. Don't send it to the client.`;
        try {
          await ctx.uploadFile({ filename, bytes: made.bytes, title: filename, comment });
        } catch (e) {
          if (e?.slackError === "missing_scope") {
            ctx.noteError?.("Slack refused the PDF upload: the app is missing the files:write permission.");
            return reply(`I need the files:write permission. ${owner}: add it in the Slack app settings and reinstall.`);
          }
          ctx.noteError?.(`The report PDF could not be uploaded to Slack: ${redact(e?.message || e)}`);
          return reply(`I made the PDF but couldn't attach it in Slack. Please try again in a minute; if it keeps happening, tag ${owner}.`);
        }
        return {
          text: JSON.stringify({ sent: true, filename, status: approved ? "approved" : "draft", approvedVersions: made.stored?.approvedVersions ?? [], note: `The PDF is being attached in this thread with its comment. Slack can show the file a moment AFTER your line, so never say it is attached above or already here. Reply with ONE short line such as "Here's the ${label} report (${approved ? "approved" : "draft"}) 📄" or "Sending it now". Do not repeat the comment and do not give any link.` }),
          isError: false,
          wrote: false,
        };
      }
      if (name === "reports_status") {
        if (!listReports) return { text: JSON.stringify({ error: "Reports are starting up. Try again in a minute." }), isError: true, wrote: false };
        const mc = monthContext(now());
        const month = /^\d{4}-\d{2}$/.test(String(args.month ?? "")) ? String(args.month) : mc.lastMonth;
        const rows = await listReports(month);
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
            howToAnswer: "Give the counts first, then the names (approved, then drafts waiting for Kalraj). Approving is Kalraj's: in RankLens, or the Approve button he gets in Slack.",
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
        return {
          text: JSON.stringify({ ok: true, requestId: request.id, alreadyLogged: !created, reply: `Logged for ${request.for} (#${request.id})`, note: "Nothing has been done. Tell the person it is logged; do not say it is done." }),
          isError: false,
          wrote: true,
          requestId: request.id,
        };
      }
      return { text: JSON.stringify({ error: "not available" }), isError: true, wrote: false };
    } catch (e) {
      return { text: JSON.stringify({ error: redact(e?.message || e) }), isError: true, wrote: false };
    }
  }

  return { run, definitions: openaiToolList() };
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
