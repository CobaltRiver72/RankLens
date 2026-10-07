// Automatic client reports (docs/REPORTS-PLAN.md §3). On the 4th of each month (Search Console has settled) the server builds every active
// client's report for the month before as a DRAFT and stores it (reportStore.mjs). The owner opens it in the Reports screen, edits the headline or
// any line, and approves it: that locks it and gives a private share link. A draft can be rebuilt any time; an approved report stays as it was.
//
// NOTHING is ever sent: no email, no message, no upload. A report reaches a client only when a person copies its link or prints it.
// RANKLENS_REPORTS=0 turns the monthly timer off.

import { lineProblem } from "../src/lib/report/evidence.ts";
import { renderReportHtml, prevMonth, htmlRuleProblem } from "../src/lib/report/monthly.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { readJsonBody } from "./v1Api.mjs";
import { MONTH_RE, Locked } from "./reportStore.mjs";

const HOUR = 3_600_000;
const TABLES = ["project", "workItem", "linkPlanItem", "prRelease", "syndication", "issue", "annotation", "googleUpdate"];
const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
/** The page a report is saved as. It must pass the hard rules (the agency's name, "disavow") whatever text built it; otherwise nothing is saved. */
function guardedHtml(report, preparedBy) {
  const html = renderReportHtml(report);
  const broken = htmlRuleProblem(html, preparedBy);
  if (broken) throw bad(422, "rule-broken", `This report was not saved: a line in it ${broken === "disavow" ? 'mentions "disavow"' : "names the agency"}, which never goes in a client's report. Fix the text in the Work Log (a work item's client line, a link's vendor or anchor, a press headline), then rebuild.`);
  return html;
}

/**
 * @param {{
 *   store: ReturnType<typeof import("./reportStore.mjs").openReportStore> extends Promise<infer R> ? any : any,
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   buildFor?: (project: object, month: string, o: { preparedBy?: string }) => Promise<object>,
 *   evidence?: { run(o: { clientId: string }): Promise<unknown> } | null,
 *   sendJson: Function, now?: () => number, log?: Console,
 * }} o
 */
export function createReportService({ store, vault, buildFor, evidence = null, sendJson, now = Date.now, log = console }) {
  let timer = null;
  const state = { lastRunAt: null, last: null, lastError: null };
  const building = new Map();

  async function project(id) {
    const snap = await vault.read(["project"]);
    const p = snap?.tables.project?.find((x) => x && x.id === id && !x.trashedAt && !x.deletedAt);
    if (!p) throw bad(404, "not-found", "No such client.");
    return p;
  }
  /** The default builder: the same code the MCP's report used, run inside the server on the vault's tables. */
  async function defaultBuild(p, month, { preparedBy } = {}) {
    const { reportFor } = await import("../mcp/tools/clientReport.mjs");
    const { readTables, clearTableCache } = await import("../mcp/vaultWrite.mjs");
    // A report is built from the vault as it is now, not from a table read a moment ago (the Work Log was just written by the evidence run).
    clearTableCache();
    const { tables } = await readTables(TABLES);
    return reportFor({ ...p, domain: projectDomain(p) ?? undefined }, { month, today: new Date(now()).toISOString().slice(0, 10), preparedBy, tables, withResults: true });
  }
  const make = buildFor ?? defaultBuild;
  // The owner's own headline replaces the built one on the page; the built one is kept (`builtHeadline`) so it can come back.
  const withEdit = (report, edit) => (Array.isArray(edit) && edit.length ? { ...report, builtHeadline: report.headline, headline: edit } : report);

  /** Build (or rebuild) a client's draft for a month. An approved report is refused. */
  async function build({ clientId, month, preparedBy }) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    if (month > ym(now())) throw bad(400, "bad-request", "That month hasn't started yet.");
    const key = `${clientId}|${month}`;
    if (building.has(key)) return building.get(key);
    const run = (async () => {
      const p = await project(clientId);
      const cur = store.get(clientId, month, { body: true });
      if (cur?.status === "approved") throw new Locked();
      // The Work Log first: what RankLens can prove is marked done before the report reads it (free).
      try {
        await evidence?.run({ clientId });
      } catch (e) {
        log.warn?.(`[reports] evidence before the report: ${e?.message || e}`);
      }
      const prepared = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) || null : (cur?.preparedBy ?? null);
      const built = await make(p, month, { preparedBy: prepared ?? undefined });
      const edit = cur?.headlineEdit ?? null;
      const report = withEdit(built, edit);
      return store.saveDraft({ client: clientId, month, report, html: guardedHtml(report, prepared), preparedBy: prepared, headlineEdit: edit, now: now() });
    })().finally(() => building.delete(key));
    building.set(key, run);
    return run;
  }

  /** The owner's own headline (1–5 lines, each passing the hard rules); an empty list goes back to the built headline. */
  async function editHeadline({ clientId, month, lines }) {
    const cur = store.get(clientId, month, { body: true });
    if (!cur) throw bad(404, "not-found", "That report hasn't been built yet.");
    if (cur.status === "approved") throw new Locked();
    let edit = null;
    if (Array.isArray(lines) && lines.length) {
      if (lines.length > 5) throw bad(400, "bad-request", "A headline is at most 5 lines.");
      edit = lines.map((l) => String(l ?? "").trim());
      for (const l of edit) {
        const why = lineProblem(l);
        if (why) throw bad(400, "bad-line", why);
      }
    }
    // The built headline is whatever the first build gave; keep it in `builtHeadline` so "back to the built one" works after an edit.
    const base = cur.report.builtHeadline ? { ...cur.report, headline: cur.report.builtHeadline } : cur.report;
    const report = edit ? { ...base, builtHeadline: base.headline, headline: edit } : (({ builtHeadline: _b, ...r }) => r)(base);
    return store.editHeadline({ client: clientId, month, headlineEdit: edit, report, html: guardedHtml(report, cur.preparedBy) });
  }

  /** What a month looks like across the clients: each active client with its report's state (or none). */
  async function list(month) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month=yyyy-mm is required");
    const snap = await vault.read(["project"]);
    const have = new Map(store.list(month).map((r) => [r.client, r]));
    return (snap?.tables.project ?? [])
      .filter((p) => p && !p.trashedAt && !p.deletedAt)
      .map((p) => {
        const r = have.get(p.id);
        return { client: p.id, name: p.name, month, status: r?.status ?? "none", ...(r ? { builtAt: r.builtAt, approvedAt: r.approvedAt, headlineEdited: r.headlineEdited, hasShare: r.hasShare } : {}) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** On or after the 4th: every active client without a report for the previous month gets a draft. Existing reports are never touched. */
  let autoRun = null;
  function autoBuild(o = {}) {
    // One pass at a time: the timer, "build all" and a slow earlier pass must not build the same clients twice.
    if (autoRun) return autoRun;
    autoRun = autoBuildOnce(o).finally(() => {
      autoRun = null;
    });
    return autoRun;
  }
  async function autoBuildOnce({ force = false } = {}) {
    const t = now();
    const day = new Date(t).getUTCDate();
    const month = prevMonth(ym(t));
    const out = { month, built: 0, failed: 0, skipped: 0 };
    if (!force && day < 4) return { ...out, note: "before the 4th: Search Console hasn't settled" };
    const snap = await vault.read(["project"]);
    for (const p of (snap?.tables.project ?? []).filter((x) => x && !x.trashedAt && !x.deletedAt)) {
      if (store.get(p.id, month)) {
        out.skipped++;
        continue;
      }
      try {
        await build({ clientId: p.id, month });
        out.built++;
      } catch (e) {
        out.failed++;
        state.lastError = `${p.name}: ${String(e?.message || e)}`;
        log.warn?.(`[reports] ${state.lastError}`);
      }
    }
    state.lastRunAt = now();
    state.last = out;
    return out;
  }

  const shareOf = (r) => (r?.shareToken ? { token: r.shareToken, path: `/r/${r.shareToken}` } : null);
  const one = (r) => r && { ...r, share: shareOf(r), shareToken: undefined };

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/reports")) return false;
    try {
      const client = url.searchParams.get("client");
      const month = url.searchParams.get("month") ?? "";
      if (req.method === "GET" && p === "/api/reports") return sendJson(res, 200, { ok: true, month, reports: await list(month), months: store.months(), auto: { ...state } }), true;
      if (req.method === "GET" && p === "/api/reports/one") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const r = store.get(client, month, { body: true });
        return sendJson(res, 200, { ok: true, report: one(r) ?? null }), true;
      }
      if (req.method === "POST" && p === "/api/reports/build") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        return sendJson(res, 200, { ok: true, report: one(await build({ clientId: client, month, preparedBy: b.preparedBy })) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/headline") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 20_000);
        return sendJson(res, 200, { ok: true, report: one(await editHeadline({ clientId: client, month, lines: b.lines })) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/approve") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        // Approving locks the report for good: it takes an explicit confirm.
        if (b.confirm !== true) throw bad(409, "confirm-required", "Approving locks this report for good. Send confirm: true to approve it.");
        const r = store.approve({ client, month, by: "owner", now: now() });
        if (!r) throw bad(404, "not-found", "That report hasn't been built yet.");
        return sendJson(res, 200, { ok: true, report: one(r) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/share") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        const r = store.setShare({ client, month, on: b.action !== "revoke" });
        if (!r) throw bad(409, "not-approved", "Only an approved report has a private link.");
        return sendJson(res, 200, { ok: true, report: one(r) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/build-all") {
        return sendJson(res, 200, { ok: true, run: await autoBuild({ force: true }) }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status === 500) console.error("[ranklens] reports api:", e?.stack || e);
      sendJson(res, status, { ok: false, code: e?.code ?? "reports", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }

  return {
    build,
    editHeadline,
    list,
    autoBuild,
    handle,
    status: () => ({ on: !!timer, ...state }),
    start({ firstAfterMs = 5 * 60_000, everyMs = 3 * HOUR } = {}) {
      const go = () => void autoBuild().catch((e) => log.warn?.(`[reports] ${e?.message || e}`));
      setTimeout(go, firstAfterMs).unref?.();
      timer = setInterval(go, everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
