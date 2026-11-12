// ---------------------------------------------------------------------------
// What the Slack bot's AI can do (docs/SLACK-BOT.md): a SMALL set of tools, almost all of them READS, run inside this server.
//
//   Reads   the same functions the MCP's read tools run (list_tracked_keywords, positions_table, grid_results, cost_report, ...), reached
//           through the in-process transport (mcp/vaultSource.mjs setTransport), never an HTTP call to our own address (Hostinger refuses it).
//           They are looked up BY NAME in a fixed table (BOT_TOOLS): a name that is not in it is refused, so no write tool of the MCP, and no
//           paid one, can be reached from Slack whatever the AI asks for.
//   Writes  exactly one: log_request, which only adds a row to the Requests inbox (slackStore.mjs). It changes nothing about any client.
//
// No tool spends money, connects Google, approves or sends a report, or deletes anything. The Slack user who asked (their name and Slack id)
// comes from Slack's event, never from the AI's arguments.
// ---------------------------------------------------------------------------

/** How much of one tool's answer the AI is shown. */
const MAX_RESULT_CHARS = 14000;

const PROJECT_PROP = { type: "string", description: "The client: its name, its domain or its id (list_clients shows them)." };
const MONTH_PROP = { type: "string", description: "yyyy-mm" };

/**
 * The fixed table. `mcp` names the MCP read tool whose handler runs (null: a custom function below). `pick` lists the arguments passed on;
 * nothing else gets through.
 */
export const BOT_TOOLS = [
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
    name: "monthly_report",
    mcp: null,
    description: "A client's monthly report for a month (default last month): whether it is a draft or approved, its headline, and its link when it has been approved. Never builds, approves or sends one.",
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
      "Use this when someone asks for something to be CHANGED or DONE (add a keyword, build a report, run a scan, fix something, any action). It does not do it: it logs a Request for Kalraj in RankLens and returns its number. Never use it for a question you can answer from the reads.",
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
export const ALLOWED_MCP_READS = new Set(BOT_TOOLS.filter((t) => t.mcp).map((t) => t.mcp));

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
 * @param {(query: string) => Promise<{id:string,name:string}|null>} [o.findClient]
 * @param {string} [o.baseUrl]
 */
export function createSlackTools({ handlers, store, listClients, readReport, findClient, baseUrl = "", now = Date.now }) {
  let loaded = null;
  const mcp = async () => (typeof handlers === "function" ? (loaded ??= await handlers()) : handlers);

  /** @param {{ fromName: string, fromSlackId: string, channel?: string, threadTs?: string, messageTs?: string, text: string }} ctx the Slack message being answered */
  async function run(name, rawArgs, ctx) {
    const def = BOT_TOOLS.find((t) => t.name === name);
    if (!def) return { text: JSON.stringify({ error: `There is no tool called ${clip(name, 60)}. I can only read data and log requests.` }), isError: true, wrote: false };
    const args = picked(def, rawArgs && typeof rawArgs === "object" ? rawArgs : {});
    try {
      if (def.mcp) {
        if (!ALLOWED_MCP_READS.has(def.mcp)) throw new Error("not a read tool");
        const h = (await mcp()).get(def.mcp);
        if (!h) return { text: JSON.stringify({ error: "That read is not available on this server right now." }), isError: true, wrote: false };
        const args2 = def.name === "tracked_keywords" ? { positions: !args.summary, ...args } : args;
        const r = textOf(await h(args2));
        return { text: cap(r.text), isError: r.isError, wrote: false };
      }
      if (name === "list_clients") return { text: cap(JSON.stringify({ clients: await listClients() })), isError: false, wrote: false };
      if (name === "monthly_report") {
        const c = (await findClient?.(args.project ?? "")) ?? null;
        if (!c) return { text: JSON.stringify({ error: `No single client matches "${clip(args.project, 80)}". Use list_clients.` }), isError: true, wrote: false };
        const month = /^\d{4}-\d{2}$/.test(args.month ?? "") ? args.month : lastMonthOf(now);
        const r = await readReport(c.id, month);
        if (!r) return { text: JSON.stringify({ client: c.name, month, stored: false, note: "No report has been built for this client and month yet." }), isError: false, wrote: false };
        const approved = r.status === "approved";
        return {
          text: cap(
            JSON.stringify({
              client: c.name,
              month,
              stored: true,
              status: r.status,
              builtAt: r.builtAt ? new Date(r.builtAt).toISOString() : null,
              approvedAt: r.approvedAt ? new Date(r.approvedAt).toISOString() : null,
              headline: (r.report?.headline ?? []).slice(0, 6),
              link: approved && r.share?.path ? `${baseUrl}${r.share.path}` : null,
              inRankLens: `${baseUrl}/?client=${encodeURIComponent(c.id)}&screen=reports`,
              note: approved ? "Approved by Kalraj. The link is the client's private page." : "A DRAFT: not approved and not sent. Kalraj reviews and approves it in RankLens.",
            }),
          ),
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
        const client = args.client ? ((await findClient?.(args.client)) ?? null) : null;
        // The default is the owner. A name the person gave counts only when it is on the team list.
        const owner = store.ownerName();
        const named = args.for_person ? store.team().find((m) => m.name.toLowerCase() === args.for_person.trim().toLowerCase()) : null;
        const { request, created } = store.addRequest({
          fromName: ctx.fromName,
          fromSlackId: ctx.fromSlackId,
          forName: named?.name ?? owner,
          clientId: client?.id,
          clientName: client?.name ?? (args.client ? clip(args.client, 120) : null),
          what: ctx.text,
          summary,
          channel: ctx.channel,
          threadTs: ctx.threadTs,
          messageTs: ctx.messageTs,
        });
        return {
          text: JSON.stringify({ ok: true, requestId: request.id, alreadyLogged: !created, reply: `Logged for ${request.for} (#${request.id})`, note: "Nothing has been done. Tell the person it is logged; do not say it is done." }),
          isError: false,
          wrote: true,
          requestId: request.id,
        };
      }
      return { text: JSON.stringify({ error: "not available" }), isError: true, wrote: false };
    } catch (e) {
      return { text: JSON.stringify({ error: String(e?.message || e).slice(0, 500) }), isError: true, wrote: false };
    }
  }

  return { run, definitions: openaiToolList() };
}

function cap(text) {
  const t = String(text ?? "");
  return t.length <= MAX_RESULT_CHARS ? t : `${t.slice(0, MAX_RESULT_CHARS)}\n…(cut: ${t.length - MAX_RESULT_CHARS} more characters; ask for a narrower read: one client, one keyword, summary: true)`;
}
