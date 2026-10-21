// ---------------------------------------------------------------------------
// The API usage log: what Ahrefs, Mangools and Semrush were used for, per client (src/lib/costs/apiUse.ts has the names and the sums).
//
//   api_use    one row per use: when, month, client ("agency" when none), API (ahrefs | mangools | semrush), feature, units (Ahrefs / Semrush) or backlink rows
//              (Mangools), how the figure was got (read back / counted / estimated), what it was for, who asked and the run.
//
// It lives in the cost store's own SQLite file (STATE_DIR/costs/costs.sqlite), so it is kept for good and is in the daily off-server backup with no extra wiring.
//
// This is a LOG, not the safety ceiling: the day totals the spend guard keeps (daily_spend, server/companionMount.mjs) stay what stops a runaway day. Nothing here
// makes a call or spends anything, and a failed write never fails the call it describes (logApiUse catches, warns and moves on).
//
// Who it is for and who asked come from the same AsyncLocalStorage context the DataForSEO ledger uses (server/dfsClient.mjs `runScope` / `withDfsContext`), so
// a spender inside a run needs to say only the API, the feature and the units. The spenders write through server/apiUseSink.mjs (no imports but dfsClient, so the
// companion can use it too); the server plugs this store into it at boot.
// ---------------------------------------------------------------------------

import { API_AGENCY, API_BASES, isApiUseSource } from "../src/lib/costs/apiUse.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS api_use (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  month TEXT NOT NULL,
  client TEXT NOT NULL,
  source TEXT NOT NULL,
  feature TEXT NOT NULL,
  units REAL NOT NULL,
  basis TEXT NOT NULL,
  what TEXT NOT NULL DEFAULT '',
  asked_by TEXT NOT NULL DEFAULT 'schedule',
  asked_detail TEXT,
  run_id TEXT
);
CREATE INDEX IF NOT EXISTS api_use_month ON api_use (month, client);
CREATE INDEX IF NOT EXISTS api_use_at ON api_use (at);
`;

const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);

/**
 * @param {import("node:sqlite").DatabaseSync} db the cost store's database
 * @param {{ now?: () => number }} o
 */
export function openApiUse(db, { now = Date.now } = {}) {
  db.exec(SCHEMA);
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const rowOut = (r) => ({ id: r.id, at: r.at, month: r.month, client: r.client, source: r.source, feature: r.feature, units: r.units, basis: r.basis, what: r.what ?? "", askedBy: r.asked_by, askedDetail: r.asked_detail ?? null, runId: r.run_id ?? null });

  const api = {
    /**
     * Write one use. Needs a known API, a feature and units above zero (a call that used nothing is not a row). Returns the stored row, or null when it was not a use.
     * @param {{ source: string, feature: string, units: number, basis?: string, client?: string, what?: string, askedBy?: string, askedDetail?: string, runId?: string, at?: number }} e
     */
    record(e) {
      const units = Number(e?.units);
      if (!isApiUseSource(e?.source) || !e.feature || !Number.isFinite(units) || units <= 0) return null;
      const at = Number.isFinite(e.at) ? e.at : now();
      const basis = API_BASES.includes(e.basis) ? e.basis : "estimated";
      const res = prep(
        "INSERT INTO api_use (at, month, client, source, feature, units, basis, what, asked_by, asked_detail, run_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(at, monthOf(at), text(e.client, 120) || API_AGENCY, e.source, text(e.feature, 60), Math.round(units * 1000) / 1000, basis, text(e.what, 200), text(e.askedBy, 40) || "schedule", text(e.askedDetail, 80) || null, text(e.runId, 80) || null);
      return rowOut(prep("SELECT * FROM api_use WHERE id = ?").get(Number(res.lastInsertRowid)));
    },

    /** One month's uses added up by client, API and feature (the shape src/lib/costs/apiUse.ts `monthUse` folds). */
    groups(month) {
      return prep(
        `SELECT client, source, feature, SUM(units) AS units, SUM(CASE WHEN basis = 'estimated' THEN units ELSE 0 END) AS estimatedUnits, COUNT(*) AS uses
         FROM api_use WHERE month = ? GROUP BY client, source, feature`,
      )
        .all(month)
        .map((r) => ({ client: r.client, source: r.source, feature: r.feature, units: r.units, estimatedUnits: r.estimatedUnits, uses: r.uses }));
    },

    /** Each month's totals per API, newest first (the months that have any use). */
    months(limit = 24) {
      const by = new Map();
      for (const r of prep("SELECT month, source, SUM(units) AS units, SUM(CASE WHEN basis = 'estimated' THEN units ELSE 0 END) AS est, COUNT(*) AS uses FROM api_use GROUP BY month, source").all()) {
        const m = by.get(r.month) ?? by.set(r.month, { month: r.month, total: { ahrefs: 0, mangools: 0, semrush: 0 }, estimated: { ahrefs: 0, mangools: 0, semrush: 0 }, uses: 0 }).get(r.month);
        m.total[r.source] = r.units;
        m.estimated[r.source] = r.est;
        m.uses += r.uses;
      }
      return [...by.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, limit);
    },

    /** The uses themselves, newest first: filter by month, client, API, feature. */
    rows(f = {}) {
      const w = [];
      const a = [];
      if (f.month) (w.push("month = ?"), a.push(f.month));
      if (f.client) (w.push("client = ?"), a.push(f.client));
      if (f.source) (w.push("source = ?"), a.push(f.source));
      if (f.feature) (w.push("feature = ?"), a.push(f.feature));
      const sql = w.length ? `WHERE ${w.join(" AND ")}` : "";
      const total = prep(`SELECT COUNT(*) AS n FROM api_use ${sql}`).get(...a).n;
      const limit = Math.min(1000, Math.max(1, Math.floor(f.limit ?? 100)));
      const offset = Math.max(0, Math.floor(f.offset ?? 0));
      const rows = db.prepare(`SELECT * FROM api_use ${sql} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`).all(...a, limit, offset).map(rowOut);
      return { total, rows };
    },

    /** The day the log began (the first row), for "from <day>" notes. Null when nothing is logged yet. */
    startedOn() {
      const r = prep("SELECT MIN(at) AS at FROM api_use").get();
      return r?.at ? new Date(r.at).toISOString().slice(0, 10) : null;
    },
  };
  return api;
}
