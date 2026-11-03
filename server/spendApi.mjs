// ---------------------------------------------------------------------------
// The DataForSEO spend routes (docs/PROMPT-SPEND-LEDGER.md), under the Costs routes (signed in only), read from the ledger (spendLedger.mjs):
//
//   GET  /api/costs/spend/summary?months=12          month by month: expected, charged, balance drop, unexplained, top-ups, flags; the balance now
//   GET  /api/costs/spend/month?month=yyyy-mm        one month: by client (with its plan), by feature, by who asked, the flags
//   GET  /api/costs/spend/calls?month&client&feature&source&sourceDetail&status&flaggedOnly=1&run&q&limit&offset[&format=csv]
//   GET  /api/costs/spend/runs?month&client&source&flaggedOnly=1&limit        each run with its balance before and after
//   GET  /api/costs/spend/unexplained?month          what no call accounts for, by the hour and by the day, and the top-ups
//   GET  /api/costs/spend/alerts                     the red flags of this month and last (Today's Focus, the MCP alerts)
//   GET  /api/costs/spend/switch   POST {linkmapReport: bool}     the LinkMap spend-report switch (OFF until LinkMap agrees)
//
// For LinkMap (contract §17, PROPOSED, not agreed): POST /api/v1/spend (scope results), behind that switch.
//
// Nothing here makes a paid call. The balance shown is DataForSEO's free `user_data` read, kept a minute by the server.
// ---------------------------------------------------------------------------

import { readJsonBody } from "./v1Api.mjs";
import { trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { aiBoxFromLast } from "../src/lib/rank/aiBox.ts";
import { MONTH_RE, addMonths } from "../src/lib/costs/model.ts";
import {
  FEATURE_NAME,
  PLAN_LINE_FEATURES,
  SPEND_SOURCES,
  UNEXPLAINED_NOTE,
  alertsFrom,
  beforeLedger,
  callsCsv,
  monthOf,
  monthSummary,
  planCheck,
  plannedAgainst,
  round6,
  unexplainedByDay,
  unexplainedByHour,
} from "../src/lib/spend/ledger.ts";

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
const monthStart = (m) => Date.parse(`${m}-01T00:00:00Z`);

/**
 * @param {{
 *   ledger: ReturnType<typeof import("./spendLedger.mjs").openSpendLedger>,
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   balance: () => Promise<{ ok: boolean, balanceUsd: number | null, at: string } | null>,
 *   measurer?: { measured(from: string, to: string): Promise<{ items: any[], problems: string[] }> } | null,
 *   market?: (() => { lastDesktopBoxes?(project: string): Map<string, { checkedAt: number, box: boolean }> } | null) | null,
 *   sendJson: Function, now?: () => number,
 * }} o
 */
export function createSpendApi({ ledger, vault, balance, measurer = null, market = null, sendJson, now = Date.now }) {
  async function projects() {
    const snap = await vault.read(["project", "trackedKeyword"]).catch(() => null);
    return { projects: (snap?.tables.project ?? []).filter((p) => p && p.id), keywords: snap?.tables.trackedKeyword ?? [] };
  }

  /** Each live client's plan: what its switches should cost a month (the Tracking setup totals), by line. */
  async function plans() {
    const { projects: list, keywords } = await projects();
    const names = new Map(list.map((p) => [p.id, p.name || p.id]));
    const plan = {};
    for (const p of list) {
      if (p.trashedAt || p.deletedAt) continue;
      try {
        const kws = keywords.filter((k) => k && k.projectId === p.id);
        const rows = kws.map((k) => ({ query: k.query, status: k.status, location: k.location, device: k.device, schedule: k.schedule, depth: k.depth, depthAuto: k.depthAuto }));
        // The computer checks that also ask for the Google AI Overview (+$0.0006 each) are part of what the Google line should cost: the ledger books them as rank checks.
        const boxes = market?.()?.lastDesktopBoxes?.(p.id);
        const t = trackingMonthlyCost(p, rows, { aiBox: boxes ? aiBoxFromLast(rows, boxes) : null });
        plan[p.id] = { usd: t.usd, lines: t.lines };
      } catch {
        /* a client whose setup cannot be priced has no plan: it is simply not judged against one */
      }
    }
    return { plan, names };
  }
  const nameOf = (names) => (c) => (c === "agency" ? "Agency (no client)" : (names.get(c) ?? c));

  async function currentBalance() {
    try {
      return (await balance?.()) ?? null;
    } catch {
      return null;
    }
  }

  /** The months of the table, newest first, each with its numbers (or a note that it began before the ledger). */
  async function summary({ months = 12 } = {}) {
    const end = ym(now());
    const list = [];
    for (let i = 0; i < Math.min(24, Math.max(1, months)); i++) list.push(addMonths(end, -i));
    const startMs = ledger.startedAt();
    const fromMs = monthStart(list[list.length - 1]);
    const toMs = monthStart(addMonths(end, 1));
    const intervals = ledger.intervals(fromMs, toMs);
    const runs = ledger.runs({ from: fromMs, to: toMs, limit: 2000 });
    const { plan, names } = await plans();
    const name = nameOf(names);
    // Months before the ledger: only the counted "expected" figure exists.
    let counted = new Map();
    const earlier = list.filter((m) => beforeLedger(m, startMs));
    if (earlier.length && measurer) {
      const got = await measurer.measured(earlier[earlier.length - 1], earlier[0]).catch(() => ({ items: [] }));
      for (const it of got.items) if (it.vendor === "DataForSEO" && it.currency === "USD") counted.set(it.month, round6((counted.get(it.month) ?? 0) + it.amount));
    }
    const out = list.map((m) => {
      if (beforeLedger(m, startMs)) return { month: m, beforeLedger: true, expectedOnly: counted.get(m) ?? 0, flags: [] };
      const s = monthSummary(m, ledger.agg(m), runs, intervals, { clientName: name, plan });
      return { ...s, partial: m === ym(startMs) };
    });
    const bal = await currentBalance();
    return {
      ledger: { startedAt: startMs, startedOn: startMs ? new Date(startMs).toISOString().slice(0, 10) : null },
      balance: bal ? { usd: bal.balanceUsd, at: bal.at, ok: bal.ok } : null,
      months: out,
      note: UNEXPLAINED_NOTE,
    };
  }

  /** One month by client (with its plan), feature and who asked. */
  async function month(m) {
    if (!MONTH_RE.test(m ?? "")) throw bad(400, "bad-request", "month must be yyyy-mm");
    const { plan, names } = await plans();
    const name = nameOf(names);
    const fromMs = monthStart(m);
    const toMs = monthStart(addMonths(m, 1));
    const intervals = ledger.intervals(fromMs, toMs);
    const runs = ledger.runs({ from: fromMs, to: toMs, limit: 2000 });
    const agg = ledger.agg(m);
    const sum = monthSummary(m, agg, runs, intervals, { clientName: name, plan });
    const byCF = ledger.groups(m, "clientFeature");
    const clients = ledger
      .groups(m, "client")
      .map((g) => {
        const p = plan[g.client] ?? null;
        const planned = agg[g.client] ? plannedAgainst(agg[g.client], p) : 0;
        const check = p ? planCheck(planned, p.usd) : null;
        return {
          client: g.client,
          name: name(g.client),
          calls: g.calls,
          expected: g.expected,
          charged: g.charged,
          flagged: g.flagged,
          overExpected: g.over,
          plan: p ? { usd: p.usd, lines: p.lines, chargedOnPlanLines: round6(planned), overPlan: check.over, extra: check.extra } : null,
          features: byCF.filter((x) => x.client === g.client).map((x) => ({ feature: x.feature, name: FEATURE_NAME[x.feature] ?? x.feature, calls: x.calls, expected: x.expected, charged: x.charged, flagged: x.flagged, overExpected: x.over })),
        };
      });
    const features = ledger.groups(m, "feature").map((g) => ({ feature: g.feature, name: FEATURE_NAME[g.feature] ?? g.feature, calls: g.calls, expected: g.expected, charged: g.charged, flagged: g.flagged, overExpected: g.over }));
    const sources = ledger.groups(m, "sourceDetail").map((g) => ({ source: g.source, sourceDetail: g.source_detail ?? null, calls: g.calls, expected: g.expected, charged: g.charged, flagged: g.flagged }));
    const bySource = ledger.groups(m, "source").map((g) => ({ source: g.source, calls: g.calls, expected: g.expected, charged: g.charged, flagged: g.flagged }));
    return { month: m, summary: sum, clients, features, bySource, sources, planFeatures: PLAN_LINE_FEATURES, note: UNEXPLAINED_NOTE };
  }

  /** What no call accounts for, by the hour and by the day, and the top-ups. */
  async function unexplained(m) {
    if (!MONTH_RE.test(m ?? "")) throw bad(400, "bad-request", "month must be yyyy-mm");
    const iv = ledger.intervals(monthStart(m), monthStart(addMonths(m, 1))).filter((i) => monthOf(i.to) === m);
    return {
      month: m,
      note: UNEXPLAINED_NOTE,
      hours: unexplainedByHour(iv).filter((h) => h.unexplained > 0.0005),
      days: unexplainedByDay(iv),
      topUps: iv.filter((i) => i.topUp > 0).map((i) => ({ at: i.to, amount: i.topUp })),
      readings: ledger.balances(monthStart(m), monthStart(addMonths(m, 1))).length,
    };
  }

  /** The red flags of this month and the last, for Today's Focus and the MCP alerts. */
  async function alerts({ project = null } = {}) {
    if (!ledger.startedAt()) return [];
    const end = ym(now());
    const out = [];
    const { plan, names } = await plans();
    const name = nameOf(names);
    for (const m of [end, addMonths(end, -1)]) {
      if (beforeLedger(m, ledger.startedAt())) continue;
      const intervals = ledger.intervals(monthStart(m), monthStart(addMonths(m, 1)));
      const runs = ledger.runs({ from: monthStart(m), to: monthStart(addMonths(m, 1)), limit: 2000 });
      for (const a of alertsFrom(monthSummary(m, ledger.agg(m), runs, intervals, { clientName: name, plan }))) {
        // One client's view keeps its own flags and the account-wide ones (unexplained money belongs to no client).
        if (project && a.client && a.client !== project) continue;
        out.push({ ...a, month: m, clientName: a.client ? name(a.client) : null });
      }
    }
    return out;
  }

  const filtersOf = (q) => {
    const f = { client: q("client"), feature: q("feature"), source: q("source"), sourceDetail: q("sourceDetail"), status: q("status"), runId: q("run"), q: q("q"), flaggedOnly: q("flaggedOnly") === "1" };
    const m = q("month");
    if (m) {
      if (!MONTH_RE.test(m)) throw bad(400, "bad-request", "month must be yyyy-mm");
      f.month = m;
    }
    if (f.source && !SPEND_SOURCES.includes(f.source)) throw bad(400, "bad-request", `source must be one of: ${SPEND_SOURCES.join(", ")}`);
    return f;
  }

  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/costs/spend/")) return false;
    try {
      const q = (k) => url.searchParams.get(k) || undefined;
      if (req.method === "GET" && p === "/api/costs/spend/summary") return sendJson(res, 200, { ok: true, ...(await summary({ months: Number(q("months")) || 12 })) }), true;
      if (req.method === "GET" && p === "/api/costs/spend/month") return sendJson(res, 200, { ok: true, ...(await month(q("month") ?? ym(now()))) }), true;
      if (req.method === "GET" && p === "/api/costs/spend/unexplained") return sendJson(res, 200, { ok: true, ...(await unexplained(q("month") ?? ym(now()))) }), true;
      if (req.method === "GET" && p === "/api/costs/spend/alerts") return sendJson(res, 200, { ok: true, alerts: await alerts({ project: q("project") ?? null }) }), true;
      if (req.method === "GET" && p === "/api/costs/spend/calls") {
        const f = filtersOf(q);
        if (q("format") === "csv") {
          const { names } = await plans();
          const csv = callsCsv(ledger.allRows(f), nameOf(names));
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader("Content-Disposition", `attachment; filename="dataforseo-calls${f.month ? `-${f.month}` : ""}.csv"`);
          res.end(csv);
          return true;
        }
        const { names } = await plans();
        const r = ledger.rows({ ...f, limit: Number(q("limit")) || 200, offset: Number(q("offset")) || 0 });
        return sendJson(res, 200, { ok: true, ...r, rows: r.rows.map((x) => ({ ...x, clientName: nameOf(names)(x.client) })) }), true;
      }
      if (req.method === "GET" && p === "/api/costs/spend/runs") {
        const m = q("month");
        if (m && !MONTH_RE.test(m)) throw bad(400, "bad-request", "month must be yyyy-mm");
        const { names } = await plans();
        const runs = ledger.runs({ ...(m ? { from: monthStart(m), to: monthStart(addMonths(m, 1)) } : {}), client: q("client"), source: q("source"), flaggedOnly: q("flaggedOnly") === "1", limit: Number(q("limit")) || 200 });
        return sendJson(res, 200, { ok: true, runs: runs.map((r) => ({ ...r, clientName: nameOf(names)(r.client) })) }), true;
      }
      if (p === "/api/costs/spend/switch") {
        if (req.method === "GET") return sendJson(res, 200, { ok: true, linkmapReport: ledger.linkmapReportOn() }), true;
        if (req.method === "POST") {
          const b = await readJsonBody(req, 2000);
          if (typeof b.linkmapReport !== "boolean") throw bad(400, "bad-request", "linkmapReport must be true or false");
          ledger.setLinkmapReport(b.linkmapReport);
          return sendJson(res, 200, { ok: true, linkmapReport: ledger.linkmapReportOn() }), true;
        }
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      if (status === 500) console.error("[ranklens] spend api:", e?.stack || e);
      sendJson(res, status, { ok: false, code: e?.code ?? "spend", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }

  /**
   * Contract §17 (PROPOSED, not yet agreed): LinkMap reports each paid DataForSEO call it made with the same login, so it is subtracted from
   * "unexplained" and shown as "LinkMap's own call". Idempotent by task id. OFF until the owner switches it on (Costs → DataForSEO spend).
   */
  const v1Routes = [
    {
      method: "POST",
      path: /^\/api\/v1\/spend$/,
      scope: "results",
      handler: async ({ req, res }) => {
        if (!ledger.linkmapReportOn()) return sendJson(res, 403, { ok: false, code: "spend-report-off", message: "The spend report is switched off in RankLens (Costs → DataForSEO spend). It is proposed, not yet agreed." });
        let b;
        try {
          b = await readJsonBody(req, 1_000_000);
        } catch (e) {
          return sendJson(res, e?.status ?? 400, { ok: false, code: "bad-body", message: String(e?.message || e) });
        }
        const items = Array.isArray(b?.items) ? b.items : null;
        if (!items || !items.length) return sendJson(res, 400, { ok: false, code: "bad-request", message: "items must be a non-empty list" });
        if (items.length > 500) return sendJson(res, 413, { ok: false, code: "too-many", message: "At most 500 items in one call." });
        const r = ledger.reportExternal(items, { jobId: typeof b.jobId === "string" ? b.jobId : null });
        return sendJson(res, 200, { ok: true, ...r });
      },
    },
  ];

  /** What DataForSEO charged each client in a month: one grouped read (the API usage tab needs only this, not the whole month report). */
  function chargedByClient(m) {
    if (!MONTH_RE.test(m ?? "")) throw bad(400, "bad-request", "month must be yyyy-mm");
    return ledger.groups(m, "client").map((g) => ({ client: g.client, charged: g.charged }));
  }

  return { handle, summary, month, chargedByClient, unexplained, alerts, plans, v1Routes };
}
