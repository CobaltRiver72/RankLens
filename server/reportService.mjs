// Automatic client reports (docs/REPORTS-PLAN.md §3). On the 4th of each month (Search Console has settled) the server builds every active
// client's report for the month before as a DRAFT and stores it (reportStore.mjs). The owner opens it in the Reports screen, edits the headline or
// any line, and approves it: that locks it and gives a private share link. A draft can be rebuilt any time; an approved report stays as it was.
//
// NOTHING is ever sent: no email, no message, no upload. A report reaches a client only when a person copies its link or prints it.
// RANKLENS_REPORTS=0 turns the monthly timer off.

import { lineProblem } from "../src/lib/report/evidence.ts";
import { renderReportHtml, prevMonth, htmlRuleProblem } from "../src/lib/report/monthly.ts";
import { buildSinceReport, renderSinceHtml } from "../src/lib/report/since.ts";
import { buildYearReport, renderYearHtml } from "../src/lib/report/year.ts";
import { buildPortfolio, portfolioRow, renderPortfolioHtml } from "../src/lib/report/portfolio.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { SP_BRAND, brandKey, brandLabel, choiceOf, resolveBrand } from "../src/lib/report/brand/brands.ts";
import { readJsonBody } from "./v1Api.mjs";
import { MONTH_RE, Locked } from "./reportStore.mjs";
import { startedDay } from "../src/lib/report/startDate.ts";

const HOUR = 3_600_000;
const TABLES = ["project", "workItem", "linkPlanItem", "prRelease", "syndication", "issue", "annotation", "googleUpdate", "trackedKeyword"];
const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
/** The page a report is saved as. It must pass the hard rules (the agency's name, "disavow") whatever text built it; otherwise nothing is saved. */
function guardedHtml(report, preparedBy, brand = SP_BRAND) {
  const html = renderReportHtml(report, brand);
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
 *   patterns?: () => Promise<{ label: string, measured: number, gains: number, typical?: string | null }[] | null>,
 *   costs?: (() => Promise<import("../src/lib/costs/report.ts").CostsSection | null>) | null,
 *   snapshotFor?: (project: object, spec: object, o: { tables: object, today: string, takenAt: number, prefer?: object[] }) => Promise<object>,
 *   sendJson: Function, now?: () => number, log?: Console,
 * }} o
 */
export function createReportService({ store, vault, buildFor, evidence = null, snapshotFor, patterns = async () => null, costs = null, sendJson, now = Date.now, log = console }) {
  let timer = null;
  let baselineTimer = null;
  let summaryTimer = null;
  const state = { lastRunAt: null, last: null, lastError: null };
  const building = new Map();

  /**
   * Whose name this client's reports carry (docs/REPORT-BRAND.md): Shop Positioner unless the client record picked one of the agencies (vault table
   * reportAgency). A missing, hidden-and-gone or invalid choice is Shop Positioner.
   */
  async function brandOf(clientId) {
    const snap = await vault.read(["project", "reportAgency"]);
    const p = snap?.tables.project?.find((x) => x && x.id === clientId);
    return resolveBrand(choiceOf(p), snap?.tables.reportAgency ?? []);
  }
  const DRAW = { monthly: renderReportHtml, since: renderSinceHtml, year: renderYearHtml };
  const markOf = (html) => ({ key: /<meta name="report-brand" content="([^"]*)"/.exec(html ?? "")?.[1] ?? null, name: /<meta name="report-brand-name" content="([^"]*)"/.exec(html ?? "")?.[1] ?? null });
  /**
   * A stored report as it is shown now. A page stored before the brands existed has no brand mark: it is drawn again, from the report as stored, in the client's
   * CURRENT brand. A draft drawn in another brand than the client's current one is drawn again too. An approved report that has a brand mark stays exactly as it
   * was (approving locks it). Nothing is written: the stored row is untouched. `brand` says whose name the page carries.
   */
  async function present(kind, r) {
    if (!r) return r;
    const cur = await brandOf(r.client);
    if (!r.html) return { ...r, brand: brandLabel(cur) };
    const mark = markOf(r.html);
    if (r.report && (!mark.key || (mark.key !== brandKey(cur) && r.status !== "approved"))) {
      try {
        const html = DRAW[kind](r.report, cur);
        if (!htmlRuleProblem(html, r.preparedBy)) return { ...r, html, brand: brandLabel(cur) };
      } catch (e) {
        log.warn?.(`[reports] could not draw a stored ${kind} report again: ${e?.message || e}`);
      }
    }
    if (mark.key && mark.key !== brandKey(cur)) return { ...r, brand: mark.key.startsWith("agency:") ? { kind: "agency", agencyId: mark.key.split(":")[1], name: mark.name ?? "an agency" } : { kind: "sp", name: SP_BRAND.name } };
    return { ...r, brand: brandLabel(cur) };
  }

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

  // --- frozen snapshots: the baseline, the monthly summaries, and "Since we started" (docs/DATA-PLAN.md §5.2, §6) ---
  const SNAP_TABLES = ["workItem", "linkPlanItem", "issue"];
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const validDay = (d) => typeof d === "string" && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
  /** The snapshot builder: the same code the server runs for a report, on the vault's tables as they are now. */
  async function snap(p, spec, { prefer = [], fresh = true } = {}) {
    const take = snapshotFor ?? (await import("../mcp/tools/reportSnapshot.mjs")).snapshotFor;
    const { readTables, clearTableCache } = await import("../mcp/vaultWrite.mjs");
    if (fresh) clearTableCache();
    const { tables } = await readTables(SNAP_TABLES);
    return take({ ...p, domain: projectDomain(p) ?? undefined }, spec, { tables, today: today(), takenAt: now(), prefer });
  }
  const locks = new Map();
  /** One job per key at a time: the timer and a button must not write the same baseline twice. */
  const once = (key, fn) => {
    if (locks.has(key)) return locks.get(key);
    const run = Promise.resolve().then(fn).finally(() => locks.delete(key));
    locks.set(key, run);
    return run;
  };

  /**
   * Write a client's baseline for the start date saved on its project. The same date again changes nothing; a different date writes a new baseline and
   * marks the old one replaced. Refuses a missing, malformed or future date.
   */
  function writeBaseline({ clientId }) {
    return once(`baseline|${clientId}`, async () => {
      const p = await project(clientId);
      // The start day from either field: older clients carry only `startedAt` (ms); the app keeps both in step from now on.
      const day = startedDay(p);
      if (!day) throw bad(409, "no-start-date", "This client has no start date yet. Set it in Client → Business.");
      if (!validDay(day)) throw bad(400, "bad-start-date", "The start date isn't a real day (yyyy-mm-dd).");
      if (day > today()) throw bad(409, "future-start-date", "The start date is in the future: the baseline is written on that day, not before.");
      const cur = store.baseline(clientId);
      if (cur && cur.startedOn === day) return { baseline: cur, created: false };
      const snapshot = await snap({ ...p, startedOn: day }, { kind: "start", day });
      return store.saveBaseline({ client: clientId, startedOn: day, snapshot, now: now() });
    });
  }

  /** Every active client whose saved start date has no baseline yet (or a different one): write it. Old baselines are never touched. */
  async function baselineTick() {
    const out = { written: 0, failed: 0 };
    const snapshotOfProjects = await vault.read(["project"]);
    const dates = store.baselineDates();
    for (const p of (snapshotOfProjects?.tables.project ?? []).filter((x) => x && !x.trashedAt && !x.deletedAt && startedDay(x))) {
      const day = startedDay(p);
      if (dates[p.id] === day || !validDay(day) || day > today()) continue;
      try {
        const r = await writeBaseline({ clientId: p.id });
        if (r.created) out.written++;
      } catch (e) {
        out.failed++;
        log.warn?.(`[reports] baseline for ${p.name}: ${e?.message || e}`);
      }
    }
    return out;
  }

  /**
   * From the 4th (when Search Console has settled the month's last days): every client with a baseline gets the summary of each COMPLETED month
   * from its start month to last month that has none yet. Written once; an existing one is never touched. The first pass after this ships also
   * covers the months since the start, from what was stored then.
   */
  async function summaryTickOnce({ force = false } = {}) {
    const t = now();
    const day = new Date(t).getUTCDate();
    const out = { written: 0, failed: 0, skipped: 0 };
    // A summary is frozen for good, so it waits for the month's last day to be final in the store: a day is marked final once it is 4 days
    // old (server/gscIngest.mjs FINAL_AFTER_DAYS), by a sync that may run hours into the 4th. The draft reports still build from the 4th.
    if (!force && day < 5) return { ...out, note: "before the 5th: the month's last day isn't final in the Search Console store yet" };
    const last = prevMonth(ym(t));
    const projects = (await vault.read(["project"]))?.tables.project ?? [];
    const have = store.summaryMonths();
    const baselineDates = store.baselineDates();
    for (const p of projects.filter((x) => x && !x.trashedAt && !x.deletedAt && baselineDates[x.id])) {
      const first = baselineDates[p.id].slice(0, 7);
      const months = [];
      for (let m = last; m >= first && months.length < 13; m = prevMonth(m)) months.push(m);
      for (const month of months.reverse()) {
        if ((have[p.id] ?? []).includes(month)) {
          out.skipped++;
          continue;
        }
        try {
          const snapshot = await snap(p, { kind: "month", month }, { fresh: false });
          // A month older than the last completed one is written late (the timer wasn't there yet): from what was stored, and marked so.
          store.saveSummary({ client: p.id, month, snapshot: month === last ? snapshot : { ...snapshot, backfilled: true }, now: t });
          out.written++;
        } catch (e) {
          out.failed++;
          state.lastError = `${p.name} ${month}: ${String(e?.message || e)}`;
          log.warn?.(`[reports] summary ${state.lastError}`);
        }
      }
    }
    return out;
  }
  let summaryRun = null;
  const summaryTick = (o) => (summaryRun ??= summaryTickOnce(o).finally(() => (summaryRun = null)));

  /** The page a "Since we started" report is saved as: it must pass the same hard rules as every report. */
  function guardedSinceHtml(report, brand = SP_BRAND) {
    const html = renderSinceHtml(report, brand);
    const broken = htmlRuleProblem(html, report.preparedBy);
    if (broken) throw bad(422, "rule-broken", `This report was not saved: a line in it ${broken === "disavow" ? 'mentions "disavow"' : "names the agency"}, which never goes in a client's report. Fix the text it came from (a Work Log line, a link's vendor or anchor), then rebuild.`);
    return html;
  }

  /** Build (or rebuild) a client's "Since we started" draft: the baseline against today's numbers, read the same way. An approved one is never rebuilt. */
  function buildSince({ clientId, preparedBy }) {
    return once(`since|${clientId}`, async () => {
      const p = await project(clientId);
      const base = store.baseline(clientId);
      if (!base) throw bad(409, "no-baseline", "This client has no baseline yet: set its start date in Client → Business first.");
      try {
        await evidence?.run({ clientId });
      } catch (e) {
        log.warn?.(`[reports] evidence before the report: ${e?.message || e}`);
      }
      const latest = store.since.latest(clientId);
      const prepared = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) || null : latest?.status === "draft" ? latest.preparedBy : null;
      const prefer = (base.snapshot?.ai?.answers ?? []).map((a) => ({ promptId: a.promptId, platform: a.platform }));
      const nowSnap = await snap(p, { kind: "now", day: today() }, { prefer });
      const { readTables } = await import("../mcp/vaultWrite.mjs");
      const { tables } = await readTables(["workItem"]);
      const report = buildSinceReport({
        client: { id: p.id, name: p.name, ...(projectDomain(p) ? { domain: projectDomain(p) } : {}) },
        startedOn: base.startedOn,
        baselineId: base.id,
        baseline: base.snapshot,
        now: nowSnap,
        work: (tables.workItem || []).filter((w) => w.projectId === p.id),
        ...(prepared ? { preparedBy: prepared } : {}),
      });
      return store.since.saveDraft({ client: clientId, baselineId: base.id, asOf: report.asOf, report, html: guardedSinceHtml(report, await brandOf(clientId)), preparedBy: prepared, now: now() });
    });
  }

  /** What the playbook table says worked best, or null when it has nothing to say (the playbook module is the Learn phase's: docs/DATA-PLAN.md §5.5). Never throws. */
  async function patternsOrNull() {
    try {
      const p = await patterns();
      return Array.isArray(p) && p.length ? p : null;
    } catch (e) {
      log.warn?.(`[reports] playbook table: ${e?.message || e}`);
      return null;
    }
  }

  const guardedPage = (html, preparedBy) => {
    const broken = htmlRuleProblem(html, preparedBy);
    if (broken) throw bad(422, "rule-broken", `This report was not saved: a line in it ${broken === "disavow" ? 'mentions "disavow"' : "names the agency"}, which never goes in a client's report.`);
    return html;
  };

  /** Build (or rebuild) a client's "Year in review" draft from its frozen starting point and monthly summaries. It says how many months it covers. */
  function buildYear({ clientId, preparedBy }) {
    return once(`year|${clientId}`, async () => {
      const p = await project(clientId);
      const base = store.baseline(clientId);
      if (!base) throw bad(409, "no-baseline", "This client has no baseline yet: set its start date in Client → Business first.");
      const latest = store.year.latest(clientId);
      const prepared = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) || null : latest?.status === "draft" ? latest.preparedBy : null;
      const summaries = store.summaries(clientId).map((r) => r.snapshot);
      const report = buildYearReport({
        client: { id: p.id, name: p.name, ...(projectDomain(p) ? { domain: projectDomain(p) } : {}) },
        startedOn: base.startedOn,
        baseline: base.snapshot,
        summaries,
        // The agency-wide playbook table stays out of a client's review (2026-10-12: it counts other shops' work). The CEO portfolio
        // keeps it; a per-client "what worked" can come later.
        patterns: null,
        ...(prepared ? { preparedBy: prepared } : {}),
      });
      const html = guardedPage(renderYearHtml(report, await brandOf(clientId)), prepared);
      return store.year.saveDraft({ client: clientId, baselineId: base.id, asOf: report.through ?? today().slice(0, 7), report, html, preparedBy: prepared, now: now() });
    });
  }

  /**
   * The CEO portfolio: every active client's baseline against its newest monthly summary, with totals and the playbook table. INTERNAL: it may name the
   * agency (when typed) and is never sent to a client. Built on demand from frozen snapshots, so it is instant and nothing is stored.
   */
  async function portfolio({ preparedBy } = {}) {
    const projects = ((await vault.read(["project"]))?.tables.project ?? []).filter((p) => p && !p.trashedAt && !p.deletedAt);
    const rows = projects.map((p) => {
      const base = store.baseline(p.id);
      const summaries = store.summaries(p.id);
      const newest = summaries[summaries.length - 1]?.snapshot ?? null;
      return portfolioRow({ id: p.id, name: p.name }, base?.startedOn ?? (startedDay(p) || null), base?.snapshot ?? null, newest);
    });
    const typed = typeof preparedBy === "string" ? preparedBy.trim().slice(0, 120) : "";
    // "Costs and savings" (docs/COSTS-PLAN.md §5): this month against last. Left out, never failing the report, when the costs store is not running.
    const costsSection = costs ? await costs().catch((e) => (log.warn?.(`[reports] costs section: ${e?.message || e}`), null)) : null;
    const report = buildPortfolio({ generatedOn: today(), rows, patterns: await patternsOrNull(), costs: costsSection, ...(typed ? { preparedBy: typed } : {}) });
    return { report, html: renderPortfolioHtml(report) };
  }

  /** One line per active client for the Since-we-started list: its start date, baseline and report state. */
  async function sinceOverview() {
    const snapP = await vault.read(["project"]);
    const dates = store.baselineDates();
    const states = store.since.states();
    const yearStates = store.year.states();
    const months = store.summaryMonths();
    return (snapP?.tables.project ?? [])
      .filter((p) => p && !p.trashedAt && !p.deletedAt)
      .map((p) => ({ client: p.id, name: p.name, startedOn: startedDay(p) || null, baselineOn: dates[p.id] ?? null, since: states[p.id] ?? null, year: yearStates[p.id] ?? null, summaries: (months[p.id] ?? []).length }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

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
      // The owner's headline as it is NOW, not as it was before the build: one saved while this build ran would otherwise be written over.
      const edit = store.get(clientId, month, { body: true })?.headlineEdit ?? null;
      const report = withEdit(built, edit);
      return store.saveDraft({ client: clientId, month, report, html: guardedHtml(report, prepared, await brandOf(clientId)), preparedBy: prepared, headlineEdit: edit, now: now() });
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
    return store.editHeadline({ client: clientId, month, headlineEdit: edit, report, html: guardedHtml(report, cur.preparedBy, await brandOf(clientId)) });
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
      // Kept: an approved report, or a draft built after its month ended. A draft built while the month was still running (the "so far" preview on
      // the Reports screen) is rebuilt with the whole month.
      const had = store.get(p.id, month);
      const monthOver = Date.parse(`${ym(t)}-01T00:00:00Z`);
      if (had && (had.status === "approved" || (had.builtAt ?? 0) >= monthOver)) {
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

  /**
   * The page behind a private link, for the public /r/<token> route: only while its client still exists and isn't in the trash. A deleted or
   * trashed client's links stop working (a restored client's work again); the stored report itself is kept.
   */
  async function shared(token) {
    const hit = store.byToken(token);
    if (!hit) return null;
    const snap = await vault.read(["project"]);
    if (!(snap?.tables.project ?? []).some((p) => p && p.id === hit.client && !p.trashedAt && !p.deletedAt)) return null;
    // A page stored before the brands existed is drawn in the client's current brand; an approved page with a brand mark is served as stored.
    return hit.kind ? { ...hit, ...(await present(hit.kind, { ...hit, status: "approved" })) } : hit;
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
        return sendJson(res, 200, { ok: true, report: one(await present("monthly", r)) ?? null }), true;
      }
      if (req.method === "POST" && p === "/api/reports/build") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        return sendJson(res, 200, { ok: true, report: one(await present("monthly", await build({ clientId: client, month, preparedBy: b.preparedBy }))) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/headline") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 20_000);
        return sendJson(res, 200, { ok: true, report: one(await present("monthly", await editHeadline({ clientId: client, month, lines: b.lines }))) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/approve") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        // Approving locks the report for good: it takes an explicit confirm.
        if (b.confirm !== true) throw bad(409, "confirm-required", "Approving locks this report for good. Send confirm: true to approve it.");
        const r = store.approve({ client, month, by: "owner", now: now() });
        if (!r) throw bad(404, "not-found", "That report hasn't been built yet.");
        return sendJson(res, 200, { ok: true, report: one(await present("monthly", r)) }), true;
      }
      if (req.method === "POST" && p === "/api/reports/share") {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        const b = await readJsonBody(req, 10_000);
        const r = store.setShare({ client, month, on: b.action !== "revoke" });
        if (!r) throw bad(409, "not-approved", "Only an approved report has a private link.");
        return sendJson(res, 200, { ok: true, report: one(await present("monthly", r)) }), true;
      }
      // --- the baseline, the monthly summaries and "Since we started" ---
      if (req.method === "POST" && p === "/api/reports/summaries/run") return sendJson(res, 200, { ok: true, run: await summaryTick({ force: true }) }), true;
      if (req.method === "GET" && p === "/api/reports/portfolio") return sendJson(res, 200, { ok: true, ...(await portfolio({ preparedBy: url.searchParams.get("preparedBy") ?? undefined })) }), true;
      if (req.method === "GET" && p === "/api/reports/overview") return sendJson(res, 200, { ok: true, clients: await sinceOverview(), months: store.summaryMonths() }), true;
      if (p.startsWith("/api/reports/baseline") || p.startsWith("/api/reports/summaries") || p.startsWith("/api/reports/since") || p.startsWith("/api/reports/year")) {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        if (req.method === "GET" && p === "/api/reports/baseline") {
          const pr = await project(client);
          const active = store.baseline(client);
          return sendJson(res, 200, { ok: true, startedOn: pr.startedOn ?? null, baseline: active, history: store.baselines(client).map(({ snapshot: _s, ...meta }) => meta) }), true;
        }
        if (req.method === "POST" && p === "/api/reports/baseline") {
          const r = await writeBaseline({ clientId: client });
          return sendJson(res, 200, { ok: true, created: r.created, baseline: r.baseline }), true;
        }
        if (req.method === "GET" && p === "/api/reports/summaries") {
          const m = url.searchParams.get("month");
          if (m) return sendJson(res, 200, { ok: true, summary: store.summary(client, m) }), true;
          return sendJson(res, 200, { ok: true, summaries: store.summaries(client) }), true;
        }
        const kindOf = /^\/api\/reports\/(since|year)(\/|$)/.exec(p)?.[1];
        if (kindOf) {
          const pages = store[kindOf];
          const builder = kindOf === "since" ? buildSince : buildYear;
          if (req.method === "GET" && p === `/api/reports/${kindOf}`) {
            const id = url.searchParams.get("id");
            const r = id ? pages.get(id, { body: true }) : pages.latest(client);
            return sendJson(res, 200, { ok: true, report: r && r.client === client ? one(await present(kindOf, r)) : null, history: pages.list(client) }), true;
          }
          if (req.method === "POST" && p === `/api/reports/${kindOf}/build`) {
            const b = await readJsonBody(req, 10_000);
            return sendJson(res, 200, { ok: true, report: one(await present(kindOf, await builder({ clientId: client, preparedBy: b.preparedBy }))) }), true;
          }
          if (req.method === "POST" && (p === `/api/reports/${kindOf}/approve` || p === `/api/reports/${kindOf}/share`)) {
            const id = Number(url.searchParams.get("id"));
            const cur = pages.get(id);
            if (!cur || cur.client !== client) throw bad(404, "not-found", "That report hasn't been built yet.");
            const b = await readJsonBody(req, 10_000);
            if (p.endsWith("/approve")) {
              if (b.confirm !== true) throw bad(409, "confirm-required", "Approving locks this report for good. Send confirm: true to approve it.");
              return sendJson(res, 200, { ok: true, report: one(await present(kindOf, pages.approve({ id, by: "owner", now: now() }))) }), true;
            }
            const r = pages.setShare({ id, on: b.action !== "revoke" });
            if (!r) throw bad(409, "not-approved", "Only an approved report has a private link.");
            return sendJson(res, 200, { ok: true, report: one(await present(kindOf, r)) }), true;
          }
        }
        return sendJson(res, 404, { ok: false, code: "not-found" }), true;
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
    shared,
    list,
    autoBuild,
    writeBaseline,
    baselineTick,
    summaryTick,
    buildSince,
    buildYear,
    portfolio,
    handle,
    status: () => ({ on: !!timer, ...state }),
    start({ firstAfterMs = 5 * 60_000, everyMs = 3 * HOUR } = {}) {
      const go = () => void autoBuild().catch((e) => log.warn?.(`[reports] ${e?.message || e}`));
      setTimeout(go, firstAfterMs).unref?.();
      timer = setInterval(go, everyMs);
      timer.unref?.();
      // A saved start date gets its baseline within minutes; the monthly summaries are written from the 4th (the same pass as the draft reports).
      const goBaseline = () => void baselineTick().catch((e) => log.warn?.(`[reports] baselines: ${e?.message || e}`));
      const goSummary = () => void summaryTick().catch((e) => log.warn?.(`[reports] summaries: ${e?.message || e}`));
      setTimeout(goBaseline, 2 * 60_000).unref?.();
      setTimeout(goSummary, firstAfterMs + 60_000).unref?.();
      baselineTimer = setInterval(goBaseline, 10 * 60_000);
      baselineTimer.unref?.();
      summaryTimer = setInterval(goSummary, everyMs);
      summaryTimer.unref?.();
    },
    stop() {
      for (const t of [timer, baselineTimer, summaryTimer]) if (t) clearInterval(t);
      timer = baselineTimer = summaryTimer = null;
    },
  };
}
