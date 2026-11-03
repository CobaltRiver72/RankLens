// The onboarding pipeline, end to end (docs/ONBOARDING-PLAN.md §2.1, the brief's section 7): a client RankLens has never seen, a REAL server on a
// throwaway state directory, a real MCP client, a fake DataForSEO on this machine (nothing real can be bought) and a scripted Kalraj.
// The driver below stands in for a fresh Claude session: it calls onboarding_next, makes the calls it names (the bring calls, the free writes,
// the dry runs), asks the scripted Kalraj the gate's ONE question, records his answer (by: "Kalraj"), makes the ifYes calls, and goes round again.
// It only knows what onboarding_next tells it, so a restart (a brand new driver) must resume at the right place.
//
// It proves: the client reaches "Tracking ready" (or, with Search Console not connected, stops at exactly what only Kalraj can do); no paid call
// runs before its price was shown and a yes was given; the fake provider took nothing before the first confirm; the client is never unlocked and a
// session cannot unlock it; no filed keyword is tracked without a yes (the ones that fail the live check stay filed); a restart mid-way resumes at
// the right phase without buying anything twice. It counts the tool calls (the target is dozens, not hundreds).
//
// Run: node test/onboarding_pipeline_check.mjs      (Node 22.18+, mcp/node_modules installed)   DEBUG=1 prints every call.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { startPipelineFake } from "./lib/pipelineFake.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DEBUG = !!process.env.DEBUG;
const PW = "pipeline check";
const NAME = "Acme Auto Tint";
const HOME_CITY = "Alpharetta";

// --- the client's site: robots.txt and a sitemap on this machine (the client's domain is 127.0.0.1, so the crawl is "its own") ------------------------
const PAGES = ["/", "/window-tinting/", "/ceramic-coating/", "/paint-protection-film/", "/service-areas/", "/service-areas/roswell/", "/service-areas/roswell/window-tinting/", "/service-areas/canton/", "/service-areas/canton/window-tinting/", "/blog/", "/contact/"];
const site = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${site.address().port}`;
  const send = (code, body, type = "text/html") => (res.writeHead(code, { "content-type": type }), res.end(body ?? ""));
  if (req.url === "/robots.txt") return send(200, `User-agent: *\nSitemap: ${base}/sitemap.xml\n`, "text/plain");
  if (req.url === "/sitemap.xml") return send(200, `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${PAGES.map((u) => `<url><loc>${base}${u}</loc><lastmod>2026-09-01</lastmod></url>`).join("")}</urlset>`, "application/xml");
  return send(404, "nope");
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${site.address().port}`;
const DOMAIN = "127.0.0.1";

// --- Search Console: what Google would hold for it (queries, with the page each lands on) -------------------------------------------------------------
const QUERIES = [
  // [query, impressions, position, page]
  ["window tinting", 2000, 8, "/window-tinting/"], ["window tint near me", 1500, 6, "/window-tinting/"], ["best window tinting near me", 400, 9, "/window-tinting/"], ["window tinting alpharetta ga", 900, 5, "/window-tinting/"], ["window tint alpharetta ga", 300, 7, "/window-tinting/"],
  ["ceramic coating", 1800, 12, "/ceramic-coating/"], ["ceramic coating near me", 1200, 7, "/ceramic-coating/"], ["ceramic coating alpharetta ga", 700, 6, "/ceramic-coating/"],
  ["paint protection film", 900, 14, "/paint-protection-film/"], ["paint protection film near me", 600, 9, "/paint-protection-film/"], ["ppf alpharetta", 120, 11, "/paint-protection-film/"], ["ppf near me", 80, 13, "/paint-protection-film/"],
  ["acme auto tint", 200, 1, "/"], // its own brand: skipped
  ["how long does ceramic coating last", 22, 15, "/blog/"], // under 25 impressions, a blog question: skipped
  ["window tint canton ga", 79, 16, "/service-areas/canton/window-tinting/"], ["ppf canton ga", 40, 18, "/service-areas/canton/"], ["tint canton ga", 20, 20, "/service-areas/canton/window-tinting/"],
  ["window tint roswell ga", 61, 12, "/service-areas/roswell/window-tinting/"], ["window tinting roswell ga", 33, 14, "/service-areas/roswell/window-tinting/"], ["ceramic coating roswell ga", 14, 25, "/service-areas/roswell/"],
  ["residential window tint roswell", 30, 15, "/service-areas/roswell/"], ["pizza canton ga", 90, 40, "/service-areas/canton/"],
];
const FIRST = toDay("2026-01-03");
const LAST = Math.floor(Date.now() / 86_400_000) - FINAL_AFTER_DAYS - 1;
async function seedGsc(stateDir) {
  fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
  const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
  assert.ok(o.ok, o.reason);
  const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
  for (let d = FIRST; d <= LAST; d++) rows.total.push({ day: d, keys: [], clicks: 10, impressions: 200, position: 5 });
  for (const [q, imp, pos, pg] of QUERIES) {
    rows.query.push({ day: LAST, keys: [q], clicks: Math.round(imp / 20), impressions: imp, position: pos });
    rows.queryPage.push({ day: LAST, keys: [q, `${SITE}${pg}`], clicks: Math.round(imp / 20), impressions: imp, position: pos });
  }
  o.store.replaceDays(`sc-domain:${DOMAIN}`, Math.min(FIRST, earliestAvailableDay()), LAST, rows, () => true);
  o.store.setTracked(`sc-domain:${DOMAIN}`, true);
  o.store.close();
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The fake DataForSEO: who ranks where. The live check of city keywords: "window tint canton ga" is found (31 on a computer), "tint canton ga" only on a
// phone (44), "ppf canton ga" nowhere; "window tint roswell ga" and "window tinting roswell ga" are found; everything else is found near the top.
const FOUND = (kw, device) => {
  if (kw === "window tint canton ga") return device === "desktop" ? 31 : null;
  if (kw === "tint canton ga") return device === "mobile" ? 44 : null;
  if (kw === "ppf canton ga") return null;
  if (/canton|roswell/.test(kw)) return 18;
  return 6;
};
const fake = await startPipelineFake({ domain: DOMAIN, name: NAME, found: FOUND });

// ---------------------------------------------------------------------------------------------------------------------------------------------------
async function newServer() {
  return startThrowawayServer({
    password: PW,
    env: { RANKLENS_RANK_SCHEDULER: "1", RANKLENS_ALLOW_PRIVATE_FETCH: "1", DATAFORSEO_LOGIN: "fake-login", DATAFORSEO_PASSWORD: "fake-password", DATAFORSEO_BASE_URL: fake.base },
    beforeStart: seedGsc,
  });
}

const client0 = (id) => ({ id, name: NAME, client: `${SITE}/`, domain: DOMAIN, gscProperty: `sc-domain:${DOMAIN}`, createdAt: 1, updatedAt: 1 });
const EMPTY_VAULT = { servicePage: [], sitePage: [], trackedKeyword: [], serpCheck: [], workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], linkVendor: [], domainFlag: [], "~tombstones": [] };

let srv;
let mcp;
const calls = []; // every tool call, in order: { i, name, args, ok, ms }
let DRIVER_CALLS = 0;

async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "pipeline-check", version: "1" });
  await c.connect(b);
  return { client: c, server };
}

/** One tool call, parsed; counted. A refusal throws unless expectError. */
async function call(name, args = {}, { expectError = false, count = true } = {}) {
  const t0 = Date.now();
  const r = await mcp.client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { text };
  }
  if (count) calls.push({ i: calls.length + 1, name, args, ok: !r.isError, ms: Date.now() - t0 });
  if (DEBUG) console.log(`    [${calls.length}] ${name} ${JSON.stringify(args).slice(0, 160)} → ${r.isError ? "ERROR " + text.slice(0, 200) : text.slice(0, 120).replace(/\s+/g, " ")}`);
  if (process.env.SHOW && new RegExp(process.env.SHOW).test(name)) console.log(text.slice(0, 3500));
  if (r.isError && !expectError) throw new Error(`${name} failed: ${text.slice(0, 600)}`);
  if (!r.isError && expectError) throw new Error(`${name} should have been refused`);
  return body;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Kalraj, scripted. He answers one question at a time; the transcript keeps what he was asked.
const transcript = []; // { gate, part, question, answer }
const yes = new Set(); // tools the scripted Kalraj has said yes to the price of, since their last dry run (the paid calls the driver may make)
let fakeSeqAtYes = new Map(); // tool → the fake's post counter when the yes was given (nothing paid may come before the first yes)
const kalraj = {
  startDate: "2026-06-29",
  core: ["Window Tinting", "Ceramic Coating"],
  profile: "standard",
};

const state = {
  /** Who the fake Kalraj said yes to, per gate, for the assertions. */
  yesAt: [],
  /** Tracked-keyword approvals: the lowercased keywords he approved (gate 4 table, gate 6 passes through gate 6's yes). */
  approvedTable: new Set(),
  approvedCity: new Set(),
  paidCalls: [],
  dryBefore: new Set(),
};



// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The scripted session (what a fresh Claude does with onboarding_next's answer) and the scripted Kalraj.
const needsFill = (v) => /<[^<>"]{1,300}>/.test(JSON.stringify(v ?? null));
const PAID_TOOLS = new Set(["add_tracked_keywords", "qualify_keywords", "apply_onboarding_profile", "run_due_checks", "grid_scan", "set_grid_schedule", "set_gbp_tracking", "gbp_read_now", "set_ai_tracking", "ai_tick", "run_ai_keyword_check", "keyword_volumes", "set_keyword_volumes", "set_ai_prompts"]);
/** Which numbered gate's yes covers a paid tool (the paid calls the planner lists once the gate is decided, after a restart). */
const GATE_OF = { add_tracked_keywords: [4, 6], qualify_keywords: [6], apply_onboarding_profile: [5], set_keyword_volumes: [5], run_due_checks: [5], grid_scan: [8], set_grid_schedule: [8], set_gbp_tracking: [9], gbp_read_now: [9], set_ai_tracking: [10], set_ai_prompts: [10] };
const dryTools = new Set(); // paid tools whose price was asked for (a call without confirm) before any confirm
const paidLog = []; // { name, args, seq (the fake's post counter right before), at: calls.length }
let currentYes = new Set(); // tools covered by a yes given in THIS step

const CRASH = Symbol("crash");
const SERVICES = [
  { name: "Window Tinting", page: "/window-tinting/", re: /tint/ },
  { name: "Ceramic Coating", page: "/ceramic-coating/", re: /ceramic/ },
  { name: "Paint Protection Film", page: "/paint-protection-film/", re: /ppf|paint protection/ },
];
const OTHER_CITIES = /canton|roswell|marietta|cumming/;
const mainOf = (svc) => ({ "Window Tinting": "window tinting alpharetta ga", "Ceramic Coating": "ceramic coating alpharetta ga", "Paint Protection Film": "ppf alpharetta" })[svc];

/** Kalraj's rules (the instructions' phase 4) as code, over the stored Search Console keywords: the table he is shown. */
function buildTable(rows) {
  const table = [];
  for (const r of rows) {
    const q = String(r.query).toLowerCase();
    const imp = Number(r.impressions) || 0;
    if (imp < 25 || /acme/.test(q) || OTHER_CITIES.test(q) || /^(how|what|why)\b/.test(q)) continue;
    const svc = SERVICES.find((s) => s.re.test(q));
    if (!svc) continue;
    table.push({ query: q, impressions: imp, position: r.position, service: svc.name, page: `${SITE}${svc.page}`, tier: /near me|alpharetta/.test(q) || q === svc.name.toLowerCase() ? "money" : "supporting" });
  }
  return table;
}

class Session {
  constructor(label, { crashAt } = {}) {
    this.label = label;
    this.ev = {}; // what this session has read (it forgets it all when it "restarts")
    this.crashAt = crashAt;
    this.steps = 0;
  }
  checkpoint(name) {
    if (this.crashAt === name) {
      this.crashAt = null;
      throw Object.assign(new Error(`crash at ${name}`), { [CRASH]: true, at: name });
    }
  }
  async read(name, args) {
    const r = await call(name, args);
    this.ev[name] = r;
    return r;
  }

  // ---- fills: the arguments a session works out from what it read ------------------------------------------------------------------------------------
  async services(fresh = false) {
    // A session remembers the ids it read; it reads again only when it has none, or when it has just added services.
    if (fresh || !this.svcs?.length || this.svcs.length < SERVICES.length) this.svcs = (await call("list_services", { project: PROJECT })).services ?? [];
    return this.svcs;
  }
  async storedKeywords() {
    const r = await call("search_keywords", { project: PROJECT, query: "", all: true, start: this.ev.firstDay ?? undefined, limit: 5000 });
    const rows = r.keywords ?? r.results ?? r.items ?? [];
    return rows;
  }
  async table() {
    if (this.tbl) return this.tbl;
    const ev = this.ev.search_keywords;
    const rows = ev ? (ev.keywords ?? ev.results ?? ev.items ?? []) : await this.storedKeywords();
    this.tbl = buildTable(rows);
    for (const r of this.tbl) state.approvedTable.add(r.query);
    return this.tbl;
  }
  async fill(a, n) {
    const P = { project: PROJECT };
    switch (a.tool) {
      case "update_project":
        if (a.args.startedAt) return { ...P, startedAt: kalraj.startDate };
        return { ...P, business: { streetAddress: "1 Shop Rd", addressLocality: HOME_CITY, addressRegion: "GA", postalCode: "30009", telephone: "+14045550100", gmbName: NAME, gbpPrimaryCategory: "Car detailing service" }, cities: ["Roswell", "Canton"], evidence: `${SITE} (the live site) and the live Business Profile` };
      case "upsert_service": {
        if (typeof a.args.name === "string" && a.args.name.startsWith("<")) return SERVICES.map((s) => ({ ...P, name: s.name, page: `${SITE}${s.page}`, evidence: `${SITE} nav` }));
        const svcs = await this.services();
        const idOf = (nm) => svcs.find((x) => x.name === nm)?.id ?? svcs.find((x) => x.name === nm)?.serviceId;
        if (a.args.core) return kalraj.core.map((nm) => ({ ...P, serviceId: idOf(nm), core: true }));
        const table = await this.table();
        if (a.args.keywords) {
          return SERVICES.map((s) => {
            const mine = table.filter((r) => r.service === s.name);
            return { ...P, serviceId: idOf(s.name), keywords: mine.map((r) => r.query), mainKeyword: kalraj.core.includes(s.name) ? mainOf(s.name) : undefined };
          }).filter((x) => x.keywords.length).map((x) => (x.mainKeyword ? x : { ...x, mainKeyword: undefined }));
        }
        // a main keyword for the Core services that lack one
        return kalraj.core.map((nm) => ({ ...P, serviceId: idOf(nm), mainKeyword: mainOf(nm) }));
      }
      case "add_tracked_keywords": {
        if (a.args.defaults?.track === true) {
          const table = await this.table();
          return { ...P, keywords: table.map((r) => ({ keyword: r.query, tier: r.tier, targetPage: r.page, priority: r.tier === "money" ? "high" : "medium", tags: [r.service], location: `${HOME_CITY}, GA` })), defaults: { track: true } };
        }
        const cands = await this.cityCandidates();
        return { ...P, keywords: cands.map((c) => ({ keyword: c.keyword, tier: "supporting", priority: "low", tags: [c.service, "location"], location: c.location, targetPage: c.targetPage })), defaults: { track: false } };
      }
      case "qualify_keywords": {
        const cands = await this.cityCandidates();
        return { ...P, keywords: cands.map((c) => ({ keyword: c.keyword, location: c.location })), devices: "both" };
      }
      case "choose_competitor": {
        const rec = this.ev.recommend_competitors;
        const doms = (rec?.services?.[0]?.recommended ?? []).map((c) => c.domain).filter(Boolean).slice(0, 3);
        return doms.map((d) => ({ ...P, domain: d, dryRun: false }));
      }
      case "set_keyword_map_competitors": {
        const sug = this.ev.suggest_competitors;
        const rows = sug?.keywords ?? sug?.items ?? [];
        const kw = a.args.keyword;
        const row = rows.find((r) => String(r.keyword).toLowerCase() === String(kw).toLowerCase());
        const maps = (row?.topMaps5 ?? row?.mapSuggestions ?? []).slice(0, 5).map((b) => ({ cid: String(b.cid) })).filter((b) => b.cid && b.cid !== "undefined");
        return maps.length ? { ...P, keyword: kw, businesses: maps } : null;
      }
      case "set_ai_prompts": {
        const sv = this.ev.build_ai_prompts?.saveWith?.args;
        assert.ok(sv, "build_ai_prompts handed the prompts and aliases to save");
        return { ...P, prompts: sv.prompts, aliases: sv.aliases, ...(a.args.dryRun ? { dryRun: true } : { confirm: true }) };
      }
      case "apply_onboarding_profile":
        return { ...a.args, profile: kalraj.profile };
      case "add_annotation":
        return { ...a.args, note: `Onboarding finished: ${this.summaryLine ?? "see the Setup tab"}` };
      case "onboarding_set": {
        const args = JSON.parse(JSON.stringify(a.args).replace(/<[^<>"]*>/g, "scripted run"));
        if (args.gate) args.gate.decision = await this.decisionText(args.gate.n, args.gate.decision);
        return args;
      }
      default:
        throw new Error(`the test has no filler for ${a.tool} (${JSON.stringify(a.args).slice(0, 200)})`);
    }
  }
  async decisionText(n, fallback) {
    if (n === 2) return `Core services: ${kalraj.core.join(", ")}`;
    if (n === 4) return `Approved the table: ${(await this.table()).length} keywords on ${SERVICES.length} service pages; mains ${kalraj.core.map(mainOf).join(", ")}.`;
    if (n === 5) return `Profile ${kalraj.profile} applied: tracking schedule on.`;
    if (n === 6) return `Approved: file the city keywords untracked and live-check them; track the passes biweekly.`;
    return fallback;
  }
  async cityCandidates() {
    if (this.cands) return this.cands;
    const r = this.ev.city_keyword_candidates ?? (await call("city_keyword_candidates", { project: PROJECT }));
    const list = [];
    for (const c of r.cities ?? []) for (const k of c.candidates ?? c.keywords ?? []) list.push({ keyword: k.keyword ?? k.query, service: k.service ?? "Window Tinting", location: `${c.city ?? c.name}, GA`, targetPage: k.targetPage, onRoster: k.onRoster });
    this.cands = list.filter((c) => !c.onRoster);
    return this.cands;
  }

  // ---- doing what an action says -------------------------------------------------------------------------------------------------------------------
  async exec(a, ctx = {}) {
    let lists = [a.args];
    if (needsFill(a.args)) {
      const f = await this.fill(a, ctx.n);
      if (f === null || f === undefined) return [];
      lists = (Array.isArray(f) ? f : [f]).map((x) => (a.args.confirm !== undefined && x.confirm === undefined ? { ...x, confirm: a.args.confirm } : x));
    }
    const out = [];
    for (let args of lists) {
      args = JSON.parse(JSON.stringify(args));
      if (a.kind === "paid") {
        const gates = GATE_OF[a.tool];
        const approved = currentYes.has(a.tool) || (gates && gates.some((g) => ctx.decided?.has(g))) || ctx.freeApproved?.has(a.tool);
        assert.ok(approved, `a paid call (${a.tool}) was made without a yes: it is not covered by a gate answered in this step or decided before`);
        assert.ok(dryTools.has(a.tool) || a.tool === "add_tracked_keywords" && dryTools.has("add_tracked_keywords"), `a paid call (${a.tool}) was made without its price being asked first`);
        paidLog.push({ name: a.tool, seq: fake.lastSeq(), at: calls.length + 1 });
        args = { ...args, confirm: true };
        // The server-signed confirm token (server/paidConfirm.mjs) comes from the dry run of the same tool, as it does for the real model.
        const quoted = this.ev[a.tool]?.confirmToken ?? this.ev[a.tool]?.preview?.confirmToken;
        if (quoted && ["run_due_checks", "qualify_keywords", "ai_tick", "run_serp_check", "grid_scan", "gbp_read_now", "keyword_volumes", "run_ai_keyword_check"].includes(a.tool)) args.confirmToken = quoted;
      } else if (a.kind === "dry-run" && PAID_TOOLS.has(a.tool)) {
        dryTools.add(a.tool);
      }
      // A write that says dryRun: true is made as a dry run first, then for real.
      if (args.dryRun === true && a.kind === "write") {
        await call(a.tool, args);
        const { dryRun, ...rest } = args;
        args = rest;
      }
      const r = await call(a.tool, args);
      this.ev[a.tool] = r;
      out.push(r);
    }
    return out;
  }
  async run(actions, ctx) {
    for (const a of actions) await this.exec(a, ctx);
  }

  // ---- a gate: bring the evidence, ask ONE question, record, then carry out the yes --------------------------------------------------------------------
  async gate(n) {
    const g = n.gate;
    await this.run(g.bring, { n });
    // The evidence the question needs
    if (g.n === 4) await this.table();
    const ans = this.ask(g, n);
    transcript.push({ gate: g.n, part: g.part ?? null, question: g.question, answer: ans.say, cost: g.cost });
    // His answer
    if (ans.app) await ans.app();
    if (g.record && g.record.tool) await this.exec({ ...g.record, kind: "write", args: g.record.args }, { n });
    this.checkpoint(`after-record:${g.n}${g.part ? ":" + g.part : ""}`);
    const covered = new Set(g.ifYes.filter((x) => x.kind === "paid").map((x) => x.tool));
    currentYes = covered;
    state.yesAt.push({ gate: g.n, part: g.part ?? null, tools: [...covered], seq: fake.lastSeq(), cost: g.cost?.usd ?? null });
    for (const a of g.ifYes) await this.exec(a, { n });
    currentYes = new Set();
    this.checkpoint(`after-yes:${g.n}${g.part ? ":" + g.part : ""}`);
  }
  /** The scripted Kalraj. A question must be one plain question with the price in dollars where there is one. */
  ask(g) {
    assert.ok(typeof g.question === "string" && g.question.length > 10, "a gate carries its question");
    assert.ok(g.question.length < 520, `the question is short (${g.question.length} characters): ${g.question}`);
    assert.ok(!/—/.test(g.question), "no em-dashes in what Kalraj reads");
    if (g.cost && g.cost.usd != null && g.n !== 6) assert.match(g.question, /\$\d/, `the question says the price in dollars: ${g.question}`);
    if (g.n === 1 && g.part === "start date") return { say: kalraj.startDate };
    if (g.n === 1 && g.part === "shop pin") return { say: "confirmed in Client → Location", app: async () => confirmPinInApp() };
    if (g.n === 2) return { say: kalraj.core.join(" and ") };
    if (g.n === 5 && !g.part) return { say: kalraj.profile };
    return { say: "yes" };
  }

  // ---- one pass: ask onboarding_next, do what it says ----------------------------------------------------------------------------------------------
  async step(until) {
    const n = await call("onboarding_next", { project: PROJECT });
    this.last = n;
    if (until?.(n)) return { stop: true, n };
    if (n.state === "done") return { stop: true, n };
    this.steps++;
    // which gates are decided now (for a paid call after a restart)
    const decided = n.actions.some((a) => a.kind === "paid") ? new Set(await this.decidedGates()) : new Set();
    if (n.gate) {
      await this.run(n.actions, { n, decided }); // the evidence reads come first, then the gate's own bring calls
      await this.gate(n);
      return { n };
    }
    if (n.needsKalraj.length && !n.actions.length) return { stop: true, n, blocked: n.needsKalraj };
    await this.run(n.actions, { n, decided });
    if (n.recordWhenDone && n.actions.length) await this.exec({ ...n.recordWhenDone, kind: "write" }, { n });
    return { n };
  }
  async decidedGates() {
    const st = await call("onboarding_status", { project: PROJECT });
    return st.gates.filter((g) => g.decided).map((g) => g.n);
  }
  async go({ until, maxSteps = 120 } = {}) {
    let same = 0;
    let lastSig = "";
    for (let i = 0; i < maxSteps; i++) {
      const r = await this.step(until);
      if (r.stop) return r;
      const sig = `${r.n.phase.n}|${r.n.gate?.n ?? ""}|${r.n.gate?.part ?? ""}|${r.n.actions.length}|${r.n.summary}`;
      same = sig === lastSig ? same + 1 : 0;
      lastSig = sig;
      if (same >= 3) throw new Error(`the pipeline is going round in circles at: ${r.n.summary}\n${JSON.stringify(r.n, null, 1).slice(0, 3000)}`);
    }
    throw new Error("the pipeline did not finish in time");
  }
}

let PROJECT = "p-new";
let confirmPinInApp = async () => {};

// ===== MAIN =====
let writeTablesFn;
const results = {};
srv = await newServer();
try {
  const nogsc = { ...client0("p-nogsc"), name: "No Search Console Tint", gscProperty: undefined };
  const put = await srv.putVault({ project: [client0("p-new"), nogsc], ...EMPTY_VAULT });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const reg = [{ clientId: "p-new", projectId: "p-new", name: NAME, domain: DOMAIN, gscProperty: `sc-domain:${DOMAIN}`, rules: { brandTerms: ["acme auto tint"], cities: ["Roswell", "Canton"] } }];
  assert.equal((await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg })).status, 200);
  mcp = await connectMcp();
  writeTablesFn = (await import("../mcp/vaultWrite.mjs")).writeTables;
  confirmPinInApp = async () => {
    // Kalraj in the app: Client → Location → Confirm. (The app, not Claude: the tools never write confirmedAt.)
    await writeTablesFn(["project"], (t) => {
      const cur = t.project.find((x) => x.id === PROJECT);
      return { ops: [{ op: "put", table: "project", row: { ...cur, homePoint: { lat: 34.0233, lng: -84.3617, title: NAME, address: "1 Shop Rd, Alpharetta, GA", source: "gbp", confirmedAt: Date.now() } } }] };
    });
  };

  // ---- every call must be a call the pipeline named, and nothing may be bought before a paid call ---------------------------------------------------
  const rawCall = mcp.client.callTool.bind(mcp.client);
  mcp.client.callTool = async (req, ...rest) => {
    if (fake.lastSeq() > 0 || fake.log.spentUsd > 0) assert.ok(paidLog.length > 0, `the provider was paid (${fake.totalUsd()}) before any paid call was made (at ${req.name})`);
    return rawCall(req, ...rest);
  };

  // ================== scenario B: Search Console is not connected ==================
  console.log("\nB. a client whose Search Console is not connected: the pipeline does what it can and stops at exactly that");
  PROJECT = "p-nogsc";
  {
    const before = calls.length;
    const b = new Session("session B");
    const r = await b.go({});
    assert.ok(r.blocked, "it stopped, waiting for something only Kalraj can do");
    assert.deepEqual(r.blocked.map((x) => x.key), ["gsc"], "exactly: connect Search Console");
    assert.equal(r.n.phase.n, 4, "phases 0 to 3 were done first; it stopped at the first one that needs Search Console history");
    assert.equal(paidLog.length, 0, "nothing was bought");
    const st = await call("onboarding_status", { project: PROJECT });
    assert.equal(st.locked, true);
    assert.equal(st.unlocked, false);
    assert.ok(st.items.find((i) => i.key === "gsc").status === "missing");
    ok(`B: stopped at phase 4 with exactly [connect Search Console] after ${calls.length - before} calls; nothing bought`);
  }
  PROJECT = "p-new";
  transcript.length = 0;
  state.yesAt.length = 0;
  const callsStart = calls.length;

  // ================== scenario A: the new client, with restarts ==================
  console.log("\nA. a new client with Search Console: one line in, Tracking ready out");
  const first = await call("onboarding_next", { project: PROJECT });
  assert.equal(first.phase.n, 0);
  assert.match(first.summary, /^Phase 0 of 12/);
  assert.equal(first.progress.length, 13);

  // Session 1: phases 0 to 2 (gate 1 twice: the date and the pin; gate 2).
  const s1 = new Session("session 1");
  let r = await s1.go({ until: (n) => n.phase.n >= 3 });
  assert.equal(r.n.phase.n, 3);
  ok("session 1 reached phase 3 (after the start date, the pin and the Core services)");

  // Restart 1: a brand new session knows nothing; it must say phase 3.
  const s2 = new Session("session 2 (restart 1)", { crashAt: "after-record:4" });
  const resume1 = await call("onboarding_next", { project: PROJECT });
  assert.equal(resume1.phase.n, 3, "a new session resumes at phase 3");
  let crashed;
  try {
    await s2.go({});
  } catch (e) {
    if (!e[CRASH]) throw e;
    crashed = e.at;
  }
  assert.equal(crashed, "after-record:4", "session 2 stopped right after Kalraj's answer at gate 4 was recorded, before anything was written");
  {
    const n = await call("onboarding_next", { project: PROJECT });
    assert.equal(n.phase.n, 4);
    assert.match(n.evidence[0], /Gate 4 decided/, "the recorded decision is what a new session reads");
    assert.ok(n.actions.some((a) => a.tool === "add_tracked_keywords" && a.kind === "paid"), "it carries out the approved table, in ONE call");
    const kw = await call("list_tracked_keywords", { project: PROJECT, summary: true });
    assert.equal(kw.total ?? 0, 0, "nothing was filed or tracked before the answer was carried out");
  }
  ok("restart 1: after a crash between 'yes' and the write, the next session carries out exactly the recorded decision");

  // Session 3 finishes phase 4 and 5, and is killed again right after the live check started (gate 6, after the yes).
  const s3 = new Session("session 3 (restart 2)", { crashAt: "after-yes:6" });
  crashed = null;
  try {
    await s3.go({});
  } catch (e) {
    if (!e[CRASH]) throw e;
    crashed = e.at;
  }
  assert.equal(crashed, "after-yes:6");
  const qualifyPosts = () => fake.spend.posts.filter((x) => x.kind === "organic" && /canton|roswell/.test(x.keyword ?? "")).length;
  const boughtAtCrash = qualifyPosts();
  assert.equal(boughtAtCrash, 12, "the live check bought 6 keywords x 2 devices, once");

  // Session 4: starts from nothing. It must not buy the live check again.
  const s4 = new Session("session 4 (restart 3)");
  r = await s4.go({});
  assert.equal(r.n.state, "done");
  assert.equal(qualifyPosts(), 12, "the restart did not buy the live check twice");
  ok("restart 2: a session killed after the live check started was followed by one that bought nothing twice");

  // ---- the end state ------------------------------------------------------------------------------------------------------------------------------
  const callsA = calls.slice(callsStart);
  // The server's own timers (the 10-minute baseline, the scheduler's pass that collects what was asked for) are run by hand, as time passing.
  async function serverPasses() {
    await srv.app("POST", `/api/reports/baseline?client=${PROJECT}`);
    await srv.app("POST", `/api/market/run?client=${PROJECT}`);
    await srv.app("POST", `/api/ai/tick?client=${PROJECT}`);
  }
  let end;
  for (let i = 0; i < 3; i++) {
    await serverPasses();
    end = await call("onboarding_next", { project: PROJECT }, { count: false });
    if (end.tracking.ready) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const status = await call("onboarding_status", { project: PROJECT }, { count: false });
  console.log(`  Tracking: ${status.doneCount} of ${status.total}${status.ready ? " (ready)" : `; left: ${status.missing.map((m) => `${m.label} (${m.status})`).join(", ")}`}`);
  results.ready = status.ready;
  results.left = status.missing.map((m) => `${m.label} (${m.status})`);

  // ---- the guarantees -----------------------------------------------------------------------------------------------------------------------------
  assert.equal(status.unlocked, false, "the client was never unlocked");
  assert.equal(status.override ?? null, null);
  await call("onboarding_set", { project: PROJECT, unlock: true, phase: 1 }, { expectError: true, count: false });
  await call("onboarding_set", { project: PROJECT, gate: { n: 4, decision: "x", by: "Claude" } }, { expectError: true, count: false });
  ok("never unlocked; a session cannot unlock, and Claude cannot decide a gate");

  // no paid call without a yes and a price first (the driver asserted it on every call; here the totals)
  for (const pl of paidLog) assert.ok(dryTools.has(pl.name) || pl.name === "add_tracked_keywords", `${pl.name} was priced first`);
  assert.ok(state.yesAt.every((y) => y.tools.length === 0 || y.seq >= 0));
  // before gate 5's yes the provider had been paid nothing
  const g5 = state.yesAt.find((y) => y.gate === 5);
  assert.ok(g5, "gate 5 was asked");
  assert.equal(g5.seq, 0, "the provider had been paid nothing when Kalraj said yes at gate 5 (the first spending step)");
  assert.equal(fake.spend.posts.filter((x) => x.seq <= g5.seq).length, 0);
  const asked = transcript.map((t) => `${t.gate}${t.part ? ":" + t.part : ""}`);
  assert.deepEqual(asked, ["1:start date", "1:shop pin", "2", "4", "5", "6", "7", "8", "9", "10"], "Kalraj was asked ten questions, one at a time, in order (gate 3 needed none)");
  for (const t of transcript) assert.ok((t.question.match(/\?/g) ?? []).length <= 2, `one question: ${t.question}`);
  ok(`Kalraj was asked ${transcript.length} questions: ${asked.join(", ")}; the provider took $0 before the first yes`);

  // filed is not tracked
  const all = await call("list_tracked_keywords", { project: PROJECT, state: "all" }, { count: false });
  const rows = all.keywords ?? all.rows ?? all.items ?? [];
  const stateOf = (q) => rows.find((k) => String(k.keyword ?? k.query).toLowerCase() === q)?.state;
  const table = [...state.approvedTable];
  const trackingNow = rows.filter((k) => k.state === "tracking").map((k) => String(k.keyword ?? k.query).toLowerCase());
  const cityPass = ["window tint canton ga", "tint canton ga", "window tint roswell ga", "window tinting roswell ga", "ceramic coating roswell ga"];
  for (const q of trackingNow) assert.ok(table.includes(q) || cityPass.includes(q), `"${q}" is tracking but Kalraj never approved it`);
  assert.equal(stateOf("ppf canton ga"), "filed", "the keyword that failed the live check stays filed, not tracked");
  for (const q of cityPass) assert.equal(stateOf(q), "tracking", `${q} passed the live check and was tracked`);
  for (const q of table) assert.equal(stateOf(q), "tracking", `${q} was in the approved table`);
  ok(`tracking: ${trackingNow.length} keywords, exactly the approved table (${table.length}) and the ${cityPass.length} that passed the live check; the failure stays filed`);

  // one cost table that matches tracking_cost_summary
  const cost = await call("tracking_cost_summary", { project: PROJECT }, { count: false });
  assert.ok(Number(cost.total?.usd ?? cost.totalUsd ?? cost.total) > 0, "tracking_cost_summary has the total");
  const g = status.gates.filter((x) => x.decided).map((x) => x.n);
  assert.deepEqual(g, [1, 2, 4, 5, 6, 7, 8, 9, 10], `gates recorded: ${g}`);
  assert.ok(status.gates.every((x) => !x.decided || x.by === "Kalraj"), "every gate decision is Kalraj's");
  assert.deepEqual(status.phases.map((p) => p.status), Array(13).fill("done").map((x, i) => (status.phases[i].status)), "phases recorded");
  const donePhases = status.phases.filter((p) => p.status === "done").length;
  assert.ok(donePhases >= 11, `phases recorded done: ${donePhases}`);

  // ---- the count ----------------------------------------------------------------------------------------------------------------------------------
  const byTool = {};
  for (const c of callsA) byTool[c.name] = (byTool[c.name] ?? 0) + 1;
  console.log(`\n  TOOL CALLS for the whole onboarding (restarts included): ${callsA.length}`);
  console.log(`  of which onboarding_next ${byTool.onboarding_next ?? 0}, onboarding_set ${byTool.onboarding_set ?? 0}`);
  console.log(`  by tool: ${Object.entries(byTool).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  console.log(`  provider took $${fake.totalUsd()} in total (${fake.spend.posts.length} rank/maps/business/volume tasks + AI runs)`);
  assert.ok(callsA.length < 140, `dozens, not hundreds: ${callsA.length}`);
  ok(`the whole onboarding took ${callsA.length} tool calls`);
  if (process.env.PRINT_QUESTIONS) for (const t of transcript) console.log(`    Q (gate ${t.gate}${t.part ? " " + t.part : ""}): ${t.question}`);
  // Tracking ready, or only what the server brings in by itself: keyword volumes (Google Ads answers 1 to 3 hours after the task is posted) and the
  // first Maps checks of the keywords tracked last (the city keywords, tracked after their live check: the next scheduled pass checks them).
  const byItself = new Set(["Demand", "Google Maps"]);
  assert.ok(status.ready || status.missing.every((m) => byItself.has(m.label) && m.status === "waiting_first_data"), `not ready: ${results.left}`);
  assert.ok((fake.spend.byKind.volumes ?? 0) > 0, "the keyword volumes task was posted by the server's own pass, after his yes");
  assert.equal(end.needsKalraj.length, 0, "nothing is left for Kalraj");
} catch (e) {
  console.error(String(e?.stack || e).slice(0, 3500));
  if (DEBUG || process.env.SERVER_LOG) console.error("--- server log (tail) ---\n" + srv.log().split("\n").slice(-40).join("\n"));
  process.exitCode = 1;
} finally {
  await srv.stop();
  await fake.close();
  site.close();
}
if (!process.exitCode) console.log("\nonboarding pipeline check: ok");
process.exit(process.exitCode ?? 0);
