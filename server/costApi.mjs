// The Costs routes (docs/COSTS-PLAN.md §5, §6, §7): /api/costs/*, signed-in only. The app's Costs screen, the CEO report's "Costs and savings" section and the
// MCP's cost tools all read and write through here.
//
//   GET  /api/costs/report?month=yyyy-mm        the month's report: totals, by category / vendor / feature / client, vs last month, 12-month trend, savings
//   GET  /api/costs/items?from&to&category&vendor&client&source&groupBy     what cost something, per month, filtered (and grouped by category, vendor or client)
//   GET  /api/costs/lines[?id=]                 the ledger lines (voided ones too); one line with its corrections and its history when ?id= is given
//   POST /api/costs/lines                       add a cost {vendor, category, amount, currency?, recurrence?, month?, endMonth?, client?, note?, invoiceRef?, invoiceFile?, evidence?, dedupeKey?, dryRun?, createdBy?}
//   POST /api/costs/lines/update?id=            change one: {correctMonth} | {stopAfter} | {void:{reason}} | {edit:{…}} (+ dryRun, createdBy)
//   GET  /api/costs/comparison                  the comparison table
//   POST /api/costs/comparison                  edit a row (id) or add one (tool …): price, source, date checked, which of our costs stand against it (+ dryRun)
//   GET  /api/costs/platforms                   the CloudPush platforms (docs/COSTS-PLAN.md §9)    POST: {add, rename, retire, restore, dryRun}
//   GET  /api/costs/platforms/grid?month=       one month's client × platform grid, its totals and how many cells are entered
//   POST /api/costs/platforms/cell              set or clear one cell {month, platform, client|"shared", amount|null, currency?}
//   POST /api/costs/platforms/costs             set many cells of one month {month, rows:[{platform, client, amount, currency?}], evidence, dryRun}
//   GET  /api/costs/usage/month?month=          Ahrefs units, Mangools backlink rows and Semrush units per client and feature (with DataForSEO's dollars beside them)
//   GET  /api/costs/usage/months?months=        each month's totals per API
//   GET  /api/costs/usage/uses?month&client&source&feature&limit&offset   the logged uses behind the numbers, newest first
//   GET  /api/costs/daily?from&to               the daily spend log
//   GET  /api/costs/settings   POST /api/costs/settings   {excludedClients: [project ids]}
//
// Nothing here spends money. A card or bank number in any text is refused.

import fs from "node:fs/promises";
import path from "node:path";
import { readJsonBody } from "./v1Api.mjs";
import { normalizeDomain, projectDomain } from "../src/lib/projectDomain.ts";
import { buildPlatformGrid } from "../src/lib/costs/platforms.ts";
import { buildCostReport, costsSection, itemsForMonth } from "../src/lib/costs/report.ts";
import { monthUse, API_AGENCY, isApiUseSource } from "../src/lib/costs/apiUse.ts";
import { CATEGORY_KEYS, MONTH_RE, DAY_RE, addMonths, isCategory, sumItems, categoryLabel } from "../src/lib/costs/model.ts";
import { startedDay } from "../src/lib/report/startDate.ts";

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
/** Sample and blank projects that are never given a share (the owner's own list is a setting on top of this). */
// "Sample" as a word anywhere ("Acme Plumbing (Sample)", the app's sample client, was counted as a client: 2026-10-09).
const NOT_A_CLIENT = /^my first project$|\bsample\b/i;

/**
 * @param {{
 *   store: ReturnType<typeof import("./costStore.mjs").openCostStore> extends Promise<infer R> ? any : any,
 *   measurer: { measured(from: string, to: string): Promise<{ items: object[], problems: string[] }> },
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   sendJson: Function, now?: () => number,
 * }} o
 */
export function createCostApi({ store, measurer, vault, sendJson, spend = () => null, usage = () => null, now = Date.now }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);

  async function projects() {
    const snap = await vault.read(["project"]).catch(() => null);
    return (snap?.tables.project ?? []).filter((p) => p && p.id && !p.trashedAt && !p.deletedAt);
  }
  /**
   * The clients costs are split across: every live project, with the sample ones and the owner's list marked as left out. With `withEnded`, also
   * the ones since trashed or deleted, each with the month it ended: a past month is split across the clients of THAT month, not today's. That read
   * must not fail quietly: an unreadable vault is an error, not "no client is active".
   */
  async function clients({ withEnded = false } = {}) {
    const left = new Set(store.setting("excludedClients", []));
    let list;
    if (withEnded) {
      const snap = await vault.read(["project"]).catch(() => {
        throw bad(503, "clients-unreadable", "The client list couldn't be read just now, so costs can't be split across clients. Try again in a moment.");
      });
      list = (snap?.tables.project ?? []).filter((p) => p && p.id);
    } else list = await projects();
    const monthOf = (ms) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)).toISOString().slice(0, 7) : null);
    return list.map((p) => ({
      id: p.id,
      name: p.name || p.id,
      startedMonth: startedDay(p) ? startedDay(p).slice(0, 7) : null,
      ...(p.trashedAt || p.deletedAt ? { endedMonth: monthOf(p.deletedAt ?? p.trashedAt) } : {}),
      excluded: left.has(p.id) || NOT_A_CLIENT.test(String(p.name ?? "").trim()),
    }));
  }
  async function trackedKeywords(clientList) {
    const ids = new Set(clientList.filter((c) => !c.excluded).map((c) => c.id));
    const snap = await vault.read(["trackedKeyword"]).catch(() => null);
    const n = (snap?.tables.trackedKeyword ?? []).filter((k) => k && ids.has(k.projectId) && k.status === "active").length;
    return n || null;
  }

  /** The month's report, built from the ledger, the daily log and the stores. */
  async function report(month = ym(now())) {
    if (!MONTH_RE.test(month)) throw bad(400, "bad-request", "month must be yyyy-mm");
    const from = addMonths(month, -11);
    const [{ items: measured, problems }, clientList] = await Promise.all([measurer.measured(from, month), clients({ withEnded: true })]);
    const r = buildCostReport({
      month,
      generatedOn: today(),
      lines: store.lines(),
      overrides: store.overrides(),
      measured,
      daily: store.daily(`${from}-01`, `${month}-31`),
      clients: clientList,
      comparison: store.comparison(),
      keywordCount: await trackedKeywords(clientList),
    });
    return { report: r, problems, clients: clientList };
  }

  /** The CEO report's "Costs and savings": this month (so far) against the last full one. */
  async function portfolioSection(month = ym(now())) {
    return costsSection((await report(month)).report);
  }

  /** What cost something, per month, filtered, optionally grouped. */
  async function items({ from, to, category, vendor, client, source, groupBy }) {
    const hi = to ?? ym(now());
    const lo = from ?? hi;
    if (!MONTH_RE.test(lo) || !MONTH_RE.test(hi) || lo > hi) throw bad(400, "bad-request", "from and to must be yyyy-mm, from no later than to");
    const months = [];
    for (let m = lo; m <= hi && months.length < 60; m = addMonths(m, 1)) months.push(m);
    if (category && !isCategory(category)) throw bad(400, "bad-request", `category must be one of: ${CATEGORY_KEYS.join(", ")}`);
    if (source && !["entered", "measured"].includes(source)) throw bad(400, "bad-request", "source must be entered or measured");
    if (groupBy && !["category", "vendor", "client", "month"].includes(groupBy)) throw bad(400, "bad-request", "groupBy must be category, vendor, client or month");
    const { items: measured, problems } = await measurer.measured(lo, hi);
    const lines = store.lines();
    const overrides = store.overrides();
    const daily = store.daily(`${lo}-01`, `${hi}-31`);
    const names = new Map((await clients()).map((c) => [c.id, c.name]));
    let all = months.flatMap((m) => itemsForMonth(m, { lines, overrides, measured, daily }));
    if (category) all = all.filter((i) => i.category === category);
    if (vendor) all = all.filter((i) => i.vendor.toLowerCase() === String(vendor).trim().toLowerCase());
    if (client) all = all.filter((i) => (client === "shared" ? !i.client : i.client === client || (names.get(i.client) ?? "").toLowerCase() === String(client).toLowerCase()));
    if (source) all = all.filter((i) => i.source === source);
    const out = all.map((i) => ({ ...i, clientName: i.client ? (names.get(i.client) ?? null) : null, amount: Math.round(i.amount * 10_000) / 10_000 }));
    const sums = sumItems(all);
    let groups = null;
    if (groupBy) {
      const key = { category: (i) => i.category, vendor: (i) => i.vendor, client: (i) => i.client ?? "shared", month: (i) => i.month }[groupBy];
      const acc = new Map();
      for (const i of all) acc.set(key(i), [...(acc.get(key(i)) ?? []), i]);
      groups = [...acc.entries()]
        .map(([k, rows]) => ({ key: k, label: groupBy === "category" ? categoryLabel(k) : groupBy === "client" ? (k === "shared" ? "Shared (split across active clients)" : (names.get(k) ?? k)) : k, ...sumItems(rows), count: rows.length }))
        .sort((a, b) => (groupBy === "month" ? a.key.localeCompare(b.key) : Object.values(b.total).reduce((x, y) => x + y, 0) - Object.values(a.total).reduce((x, y) => x + y, 0)));
    }
    return { from: lo, to: hi, count: out.length, total: sums.total, measured: sums.measured, entered: sums.entered, groups, items: out, problems };
  }

  /** Check a client id against the live projects: a cost for a client that does not exist would silently never show. */
  async function knownClient(id) {
    if (id == null || id === "") return null;
    const list = await projects();
    if (!list.length) return String(id); // the vault could not be read: trust the id rather than refuse
    const hit = list.find((p) => p.id === id) ?? list.filter((p) => String(p.name ?? "").toLowerCase() === String(id).toLowerCase())[0];
    if (!hit) throw bad(400, "unknown-client", `No such client: ${id}. Pass a project id or exact name, or leave it out for a shared cost.`);
    return hit.id;
  }

  const by = (b) => (b?.createdBy === "claude" ? "claude" : "owner");

  // --- the CloudPush platforms and the month grid (docs/COSTS-PLAN.md §9) ---------------------------------------------------------------------
  const platformList = () => {
    const counts = store.platformCellCounts();
    return store.platforms().map((p) => ({ ...p, cells: counts[p.id] ?? 0 }));
  };

  function checkMonth(month) {
    if (!MONTH_RE.test(month ?? "")) throw bad(400, "bad-request", "month must be yyyy-mm");
    if (month > ym(now())) throw bad(400, "future-month", "That month has not started yet: platforms are billed at the end of a month.");
    return month;
  }

  /** One month's grid. */
  async function platformGrid(month) {
    checkMonth(month);
    return buildPlatformGrid({ month, platforms: store.platforms(), cells: store.gridCells(month), clients: await clients({ withEnded: true }) });
  }

  /**
   * A client as a person or a billing report names it: a project id, an exact name, or a domain (any spelling). Never a guess: a name that fits two clients,
   * or none, is refused. "shared" is the row for a bill that is not per client.
   * @returns {{ id: string | null } | { error: string }}
   */
  function matchClient(list, ref) {
    const r = String(ref ?? "").trim();
    if (!r) return { error: 'no client given (use "shared" for a bill that is not per client)' };
    if (/^shared$/i.test(r)) return { id: null };
    const byId = list.find((p) => p.id === r || p.apiClientId === r);
    if (byId) return { id: byId.id };
    const byName = list.filter((p) => String(p.name ?? "").trim().toLowerCase() === r.toLowerCase());
    if (byName.length === 1) return { id: byName[0].id };
    if (byName.length > 1) return { error: `"${r}" is the name of ${byName.length} clients: give the id` };
    const dom = normalizeDomain(r);
    if (dom) {
      const byDomain = list.filter((p) => projectDomain(p) === dom);
      if (byDomain.length === 1) return { id: byDomain[0].id };
      if (byDomain.length > 1) return { error: `"${r}" is the domain of ${byDomain.length} clients: give the id` };
    }
    return { error: `no client "${r}" (give its id, exact name or domain)` };
  }

  /**
   * Set many cells of a month from a billing report. Rows that cannot be matched (a platform or client that is not on the list) are returned in `skipped`, never
   * guessed; two rows for one cell with different figures are returned in `conflicts` and neither is applied. Sending the same report twice changes nothing.
   */
  async function setPlatformCosts({ month, rows, evidence, dryRun, by: who }) {
    checkMonth(month);
    if (!Array.isArray(rows) || !rows.length) throw bad(400, "bad-request", "rows must be a list of {platform, client, amount, currency?}");
    if (rows.length > 1000) throw bad(400, "too-many-rows", "At most 1,000 rows in one call.");
    const list = await projects();
    const names = new Map(list.map((p) => [p.id, p.name || p.id]));
    const skipped = [];
    const conflicts = [];
    const wanted = new Map();
    const clash = new Set();
    rows.forEach((r, i) => {
      const p = store.findPlatform(r?.platform);
      if (!p) return void skipped.push({ row: i + 1, platform: r?.platform ?? null, client: r?.client ?? null, reason: `no platform "${r?.platform ?? ""}" on the list (${store.platforms().map((x) => x.name).join(", ")})` });
      const m = matchClient(list, r?.client);
      if (m.error) return void skipped.push({ row: i + 1, platform: p.name, client: r?.client ?? null, reason: m.error });
      const amount = r.amount === null ? null : typeof r.amount === "number" || (typeof r.amount === "string" && r.amount.trim() !== "") ? Number(r.amount) : NaN;
      if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000)) return void skipped.push({ row: i + 1, platform: p.name, client: r?.client ?? null, reason: "the amount must be a number, 0 or more (or null to clear the cell)" });
      const currency = typeof r.currency === "string" && /^[A-Za-z]{3}$/.test(r.currency) ? r.currency.toUpperCase() : undefined;
      if (r.currency !== undefined && r.currency !== null && !currency) return void skipped.push({ row: i + 1, platform: p.name, client: r?.client ?? null, reason: "the currency must be a 3-letter code" });
      const key = `${p.id}|${m.id ?? "shared"}`;
      const prev = wanted.get(key);
      if (prev && (prev.amount !== amount || (currency && prev.currency && currency !== prev.currency))) {
        clash.add(key);
        conflicts.push({ row: i + 1, platform: p.name, client: m.id ? names.get(m.id) : "shared", reason: "this cell is given twice with different figures: neither is applied" });
        return;
      }
      wanted.set(key, { platform: p.id, client: m.id, amount, currency: currency ?? prev?.currency });
    });
    for (const key of clash) wanted.delete(key);
    const out = wanted.size ? store.setCells(month, [...wanted.values()], { by: who, dryRun: dryRun === true, evidence }) : { results: [], counts: { added: 0, corrected: 0, unchanged: 0, cleared: 0, replaced: 0, empty: 0 } };
    const pname = new Map(store.platforms().map((p) => [p.id, p.name]));
    return {
      month,
      dryRun: dryRun === true,
      counts: out.counts,
      results: out.results.map((x) => ({ ...x, platform: pname.get(x.platform) ?? x.platform, clientId: x.client, client: x.client ? (names.get(x.client) ?? x.client) : "shared" })),
      skipped,
      conflicts,
    };
  }

  /** Bring the spend guard's old day files into the daily log (they stay on disk, one per day), so the log starts at the first day there is a record of. */
  async function importSpendFiles(dir) {
    let n = 0;
    let names = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      return 0;
    }
    for (const f of names) {
      const day = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1];
      if (!day) continue;
      try {
        store.recordDay(day, JSON.parse(await fs.readFile(path.join(dir, f), "utf8")));
        n++;
      } catch {
        /* a half-written or foreign file: skip it */
      }
    }
    return n;
  }

  /** Every project's name, trashed or deleted ones too (a past month's use is still that client's). */
  // Read once a minute: the API usage tab and the cost screens asked the vault for every name on every request (~0.7 s each).
  let namesAt = 0;
  let namesMap = null;
  async function namesOf() {
    if (namesMap && Date.now() - namesAt < 60_000) return namesMap;
    const snap = await vault.read(["project"]).catch(() => null);
    if (!snap) return namesMap ?? new Map();
    namesMap = new Map((snap.tables.project ?? []).filter((p) => p && p.id).map((p) => [p.id, p.name || p.id]));
    namesAt = Date.now();
    return namesMap;
  }

  /**
   * One month's Ahrefs units, Mangools backlink rows and Semrush units per client (the API usage log, server/apiUse.mjs), with what DataForSEO charged each client
   * beside them. Units stay units: nothing here turns them into dollars.
   */
  async function usageMonth(month) {
    const log = usage();
    if (!log) throw bad(503, "usage-starting", "The API usage log isn't up yet.");
    const names = await namesOf();
    const dfs = {};
    try {
      const api = spend();
      for (const c of (api?.chargedByClient ? api.chargedByClient(month) : (await api?.month(month))?.clients) ?? []) dfs[c.client] = c.charged;
    } catch {
      /* no DataForSEO ledger: the dollars column is simply empty */
    }
    const nameOf = (c) => (c === API_AGENCY ? "Agency (no client)" : (names.get(c) ?? c));
    return { month, startedOn: log.startedOn(), ...monthUse(month, log.groups(month), nameOf, dfs) };
  }

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/costs")) return false;
    // The DataForSEO spend section (server/spendApi.mjs): what DataForSEO really charged, against what RankLens expected.
    if (p.startsWith("/api/costs/spend/")) {
      const api = spend();
      if (api && (await api.handle(req, res, url))) return true;
      return sendJson(res, 503, { ok: false, code: "spend-starting" }), true;
    }
    try {
      const q = (k) => url.searchParams.get(k) || undefined;
      // API usage: Ahrefs units, Mangools backlink rows and Semrush units per client (server/apiUse.mjs).
      if (req.method === "GET" && p === "/api/costs/usage/month") {
        const m = q("month") ?? ym(now());
        if (!MONTH_RE.test(m)) throw bad(400, "bad-request", "month must be yyyy-mm");
        return sendJson(res, 200, { ok: true, ...(await usageMonth(m)) }), true;
      }
      if (req.method === "GET" && p === "/api/costs/usage/months") {
        const log = usage();
        if (!log) throw bad(503, "usage-starting", "The API usage log isn't up yet.");
        return sendJson(res, 200, { ok: true, startedOn: log.startedOn(), months: log.months(Math.min(24, Number(q("months")) || 12)) }), true;
      }
      if (req.method === "GET" && p === "/api/costs/usage/uses") {
        const log = usage();
        if (!log) throw bad(503, "usage-starting", "The API usage log isn't up yet.");
        const m = q("month");
        if (m && !MONTH_RE.test(m)) throw bad(400, "bad-request", "month must be yyyy-mm");
        if (q("source") && !isApiUseSource(q("source"))) throw bad(400, "bad-request", "source must be ahrefs, mangools or semrush");
        const names = await namesOf();
        const r = log.rows({ month: m, client: q("client"), source: q("source"), feature: q("feature"), limit: Number(q("limit")) || 100, offset: Number(q("offset")) || 0 });
        return sendJson(res, 200, { ok: true, ...r, rows: r.rows.map((x) => ({ ...x, clientName: x.client === API_AGENCY ? "Agency (no client)" : (names.get(x.client) ?? x.client) })) }), true;
      }
      if (req.method === "GET" && p === "/api/costs/report") {
        const r = await report(q("month"));
        return sendJson(res, 200, { ok: true, ...r }), true;
      }
      if (req.method === "GET" && p === "/api/costs/items") {
        return sendJson(res, 200, { ok: true, ...(await items({ from: q("from") ?? q("month"), to: q("to") ?? q("month"), category: q("category"), vendor: q("vendor"), client: q("client"), source: q("source"), groupBy: q("groupBy") })) }), true;
      }
      if (req.method === "GET" && p === "/api/costs/lines") {
        const id = q("id");
        if (id) {
          const line = store.getLine(id);
          if (!line) throw bad(404, "not-found", "No such cost line.");
          return sendJson(res, 200, { ok: true, line, overrides: store.overrides().filter((o) => o.lineId === id), history: store.events(id) }), true;
        }
        // The platform grid's cells are lines too (hundreds a month): the ledger shows them only when asked (?grid=1), and says how many there are.
        const shown = store.lines({ excludeGrid: q("grid") !== "1" });
        const ids = new Set(shown.map((l) => l.id));
        return sendJson(res, 200, { ok: true, lines: shown, overrides: store.overrides().filter((o) => ids.has(o.lineId)), gridLines: store.gridLineCount() }), true;
      }
      if (req.method === "POST" && p === "/api/costs/lines") {
        const b = await readJsonBody(req, 40_000);
        const out = store.addLine({ ...b, client: await knownClient(b.client) }, { by: by(b), dryRun: b.dryRun === true });
        return sendJson(res, 200, { ok: true, ...out, dryRun: b.dryRun === true }), true;
      }
      if (req.method === "POST" && p === "/api/costs/lines/update") {
        const id = q("id");
        if (!id) throw bad(400, "id-required", "?id=<cost line id> is required");
        const b = await readJsonBody(req, 40_000);
        const op = { correctMonth: b.correctMonth, stopAfter: b.stopAfter, void: b.void, edit: b.edit ? { ...b.edit, ...(b.edit.client !== undefined ? { client: await knownClient(b.edit.client) } : {}) } : undefined };
        const out = store.updateLine(id, op, { by: by(b), dryRun: b.dryRun === true });
        return sendJson(res, 200, { ok: true, ...out, dryRun: b.dryRun === true }), true;
      }
      if (req.method === "GET" && p === "/api/costs/platforms") return sendJson(res, 200, { ok: true, platforms: platformList() }), true;
      if (req.method === "POST" && p === "/api/costs/platforms") {
        const b = await readJsonBody(req, 20_000);
        const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
        const out = store.editPlatforms({ add: list(b.add), rename: list(b.rename), retire: list(b.retire), restore: list(b.restore) }, { by: by(b), dryRun: b.dryRun === true });
        return sendJson(res, 200, { ok: true, platforms: out.platforms.map((x) => ({ ...x, cells: store.platformCellCounts()[x.id] ?? 0 })), changes: out.changes, dryRun: b.dryRun === true }), true;
      }
      if (req.method === "GET" && p === "/api/costs/platforms/grid") return sendJson(res, 200, { ok: true, grid: await platformGrid(q("month") ?? ym(now())) }), true;
      if (req.method === "POST" && p === "/api/costs/platforms/cell") {
        const b = await readJsonBody(req, 10_000);
        checkMonth(b.month);
        const client = b.client == null || b.client === "" || b.client === "shared" ? null : await knownClient(b.client);
        if (b.amount !== null && (typeof b.amount !== "number" || !Number.isFinite(b.amount))) throw bad(400, "bad-request", "amount must be a number, or null to clear the cell");
        const out = store.setCells(b.month, [{ platform: b.platform, client, amount: b.amount, currency: b.currency }], { by: by(b), dryRun: b.dryRun === true });
        return sendJson(res, 200, { ok: true, result: out.results[0], dryRun: b.dryRun === true }), true;
      }
      if (req.method === "POST" && p === "/api/costs/platforms/costs") {
        const b = await readJsonBody(req, 400_000);
        return sendJson(res, 200, { ok: true, ...(await setPlatformCosts({ month: b.month, rows: b.rows, evidence: b.evidence, dryRun: b.dryRun, by: by(b) })) }), true;
      }
      if (req.method === "GET" && p === "/api/costs/comparison") {
        const id = q("id");
        return sendJson(res, 200, { ok: true, rows: store.comparison(), ...(id ? { history: store.comparisonEdits(id) } : {}) }), true;
      }
      if (req.method === "POST" && p === "/api/costs/comparison") {
        const b = await readJsonBody(req, 20_000);
        const out = store.upsertComparison(b, { by: by(b), dryRun: b.dryRun === true });
        return sendJson(res, 200, { ok: true, ...out, dryRun: b.dryRun === true }), true;
      }
      if (req.method === "GET" && p === "/api/costs/daily") {
        const from = q("from") ?? `${addMonths(ym(now()), -1)}-01`;
        const to = q("to") ?? today();
        if (!DAY_RE.test(from) || !DAY_RE.test(to)) throw bad(400, "bad-request", "from and to must be yyyy-mm-dd");
        return sendJson(res, 200, { ok: true, days: store.daily(from, to) }), true;
      }
      if (p === "/api/costs/settings") {
        if (req.method === "GET") return sendJson(res, 200, { ok: true, excludedClients: store.setting("excludedClients", []), alwaysLeftOut: "A project named \"My First Project\" or with the word \"Sample\" in its name never gets a share.", clients: await clients() }), true;
        if (req.method === "POST") {
          const b = await readJsonBody(req, 20_000);
          if (!Array.isArray(b.excludedClients) || b.excludedClients.some((x) => typeof x !== "string" || x.length > 120)) throw bad(400, "bad-request", "excludedClients must be a list of project ids");
          store.setSetting("excludedClients", [...new Set(b.excludedClients)].slice(0, 500));
          return sendJson(res, 200, { ok: true, excludedClients: store.setting("excludedClients", []) }), true;
        }
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status === 500) console.error("[ranklens] costs api:", e?.stack || e);
      sendJson(res, status, { ok: false, code: e?.code ?? "costs", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }

  return { handle, report, portfolioSection, items, importSpendFiles, platformGrid, setPlatformCosts, usageMonth };
}
