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
//   GET  /api/costs/daily?from&to               the daily spend log
//   GET  /api/costs/settings   POST /api/costs/settings   {excludedClients: [project ids]}
//
// Nothing here spends money. A card or bank number in any text is refused.

import fs from "node:fs/promises";
import path from "node:path";
import { readJsonBody } from "./v1Api.mjs";
import { buildCostReport, costsSection, itemsForMonth } from "../src/lib/costs/report.ts";
import { CATEGORY_KEYS, MONTH_RE, DAY_RE, addMonths, isCategory, sumItems, categoryLabel } from "../src/lib/costs/model.ts";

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
export function createCostApi({ store, measurer, vault, sendJson, now = Date.now }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);

  async function projects() {
    const snap = await vault.read(["project"]).catch(() => null);
    return (snap?.tables.project ?? []).filter((p) => p && p.id && !p.trashedAt && !p.deletedAt);
  }
  /** The clients costs are split across: every live project, with the sample ones and the owner's list marked as left out. */
  async function clients() {
    const left = new Set(store.setting("excludedClients", []));
    return (await projects()).map((p) => ({
      id: p.id,
      name: p.name || p.id,
      startedMonth: /^\d{4}-\d{2}/.test(String(p.startedOn ?? "")) ? String(p.startedOn).slice(0, 7) : null,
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
    const [{ items: measured, problems }, clientList] = await Promise.all([measurer.measured(from, month), clients()]);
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

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/costs")) return false;
    try {
      const q = (k) => url.searchParams.get(k) || undefined;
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
        return sendJson(res, 200, { ok: true, lines: store.lines(), overrides: store.overrides() }), true;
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

  return { handle, report, portfolioSection, items, importSpendFiles };
}
