// The cost ledger (docs/COSTS-PLAN.md §1, §2, §4, §7): every cost, the daily spend log and the comparison prices. Server SQLite (STATE_DIR/costs/costs.sqlite),
// small, in the daily off-server backup set and kept for good. Never the vault.
//
//   cost_line            one cost: vendor, category, amount, month or a recurring run, who it is for. Never deleted: a recurring line is STOPPED, any line VOIDED.
//   cost_month_override  one month's own amount for a line (a correction); the other months keep the line's amount.
//   cost_event           every change to a line, before and after, so nothing is ever overwritten without a trace.
//   daily_spend          each day's DataForSEO / AI / Ahrefs-unit / Semrush-unit / Mangools-row totals from the spend guard, kept forever (the guard itself starts a new file each day).
//   comparison           the tools RankLens and CloudPush stand in for, with a price, its source and the day it was checked; comparison_edit keeps every edit.
//   cost_setting         small settings (which clients are left out of the shares).
//
// Nothing here spends money or calls anything.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CATEGORY_KEYS, DAY_RE, MONTH_RE, isCategory, round2, upperCurrency } from "../src/lib/costs/model.ts";
import { COMPARISON_PER, SEED_COMPARISON } from "../src/lib/costs/savings.ts";
import { PAYMENT_REFUSAL, paymentDetailsIn } from "../src/lib/costs/guard.ts";
import { CLEARED_REASON, GRID_NOTE, PLATFORM_CATEGORY, SEED_PLATFORMS, VOIDED_SUFFIX, cellDedupeKey, platformKey, platformOfKey, platformSlug } from "../src/lib/costs/platforms.ts";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS cost_line (
  id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  recurrence TEXT NOT NULL,          -- once | monthly | yearly
  month TEXT NOT NULL,               -- yyyy-mm: the month of a one-off cost, or the first month of a recurring one
  end_month TEXT,                    -- yyyy-mm: the last month a recurring line is charged for (null: it runs on)
  client TEXT,                       -- a project id; null: shared across the active clients
  note TEXT NOT NULL DEFAULT '',
  invoice_ref TEXT,
  invoice_file TEXT,                 -- JSON: the file store's reference
  evidence TEXT,
  dedupe_key TEXT,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  voided_at INTEGER,
  void_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS cost_line_dedupe ON cost_line (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS cost_line_month ON cost_line (month);
CREATE TABLE IF NOT EXISTS cost_month_override (
  line_id TEXT NOT NULL,
  month TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  PRIMARY KEY (line_id, month)
);
CREATE TABLE IF NOT EXISTS cost_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  line_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  kind TEXT NOT NULL,                -- created | corrected | stopped | voided | edited
  before TEXT,
  after TEXT,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS cost_event_line ON cost_event (line_id, id);
CREATE TABLE IF NOT EXISTS daily_spend (
  day TEXT PRIMARY KEY,              -- yyyy-mm-dd (Pacific time, America/Los_Angeles: the spend guard's day; before 2026-10-23 it was UTC)
  dataforseo_usd REAL NOT NULL DEFAULT 0,
  ai_usd REAL NOT NULL DEFAULT 0,
  ahrefs_units REAL NOT NULL DEFAULT 0,
  semrush_units REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comparison (
  id TEXT PRIMARY KEY,
  tool TEXT NOT NULL,
  kind TEXT NOT NULL,                -- ranklens | cloudpush
  per TEXT NOT NULL,                 -- client | location | keyword | flat
  low REAL NOT NULL,
  high REAL NOT NULL,
  currency TEXT NOT NULL,
  quantity REAL,
  matches TEXT NOT NULL DEFAULT '[]',
  replaces TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  checked_on TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comparison_edit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  comparison_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  before TEXT,
  after TEXT
);
CREATE TABLE IF NOT EXISTS cost_setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- The CloudPush platforms (docs/COSTS-PLAN.md §9): a fixed list the owner can add to, rename and retire, never delete. The id stays when a platform is renamed.
CREATE TABLE IF NOT EXISTS platform (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  retired INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_edit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  kind TEXT NOT NULL,                -- added | renamed | retired | restored
  before TEXT,
  after TEXT
);
`;

const parse = (s, d) => {
  try {
    return s == null ? d : JSON.parse(s);
  } catch {
    return d;
  }
};
const bad = (message, code = "bad-request", status = 400) => Object.assign(new Error(message), { status, code });
const clean = (s, max) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, max) : "");
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
const money = (v, label, { max = 10_000_000 } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw bad(`${label} must be a number from 0 to ${max.toLocaleString("en-US")}`);
  return round2(n) === n ? n : Math.round(n * 1e6) / 1e6;
};

/** The text fields of a cost must hold no card or bank details. */
function guardText(...fields) {
  for (const f of fields) {
    const found = paymentDetailsIn(f);
    if (found) throw bad(`${PAYMENT_REFUSAL} (It looks like ${found}.)`, "payment-details");
  }
}

function invoiceFileOf(v) {
  if (v == null) return null;
  const sha = typeof v?.sha256 === "string" && /^[a-f0-9]{64}$/i.test(v.sha256) ? v.sha256.toLowerCase() : null;
  if (!sha) throw bad("invoiceFile must be a file store reference (sha256)");
  return {
    sha256: sha,
    ...(typeof v.name === "string" ? { name: v.name.slice(0, 200) } : {}),
    ...(typeof v.contentType === "string" ? { contentType: v.contentType.slice(0, 100) } : {}),
    ...(Number.isFinite(v.size) ? { size: v.size } : {}),
    ...(typeof v.key === "string" ? { key: v.key.slice(0, 300) } : {}),
    ...(Number.isFinite(v.createdAt) ? { createdAt: v.createdAt } : {}),
  };
}

let DatabaseSync;

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openCostStore(file, { now = Date.now } = {}) {
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    // Added after the first deploy: the Mangools Backlink rows a day used (no dollars). A database that has it already says so.
    try {
      db.exec("ALTER TABLE daily_spend ADD COLUMN mangools_rows REAL NOT NULL DEFAULT 0");
    } catch {
      /* already there */
    }
    const store = create(db, now);
    store.seedComparison();
    store.seedPlatforms();
    return { ok: true, store };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function create(db, now) {
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  /** One transaction. With dryRun it is run and rolled back: the caller sees exactly what would be written, and nothing is. */
  let depth = 0;
  const tx = (fn, dryRun = false) => {
    // Inside another transaction (a bulk grid entry calls addLine and updateLine) the outer one decides: it commits, or on a dry run rolls everything back.
    if (depth > 0) return fn();
    depth++;
    try {
      return txOuter(fn, dryRun);
    } finally {
      depth--;
    }
  };
  const txOuter = (fn, dryRun) => {
    db.exec("BEGIN");
    try {
      const out = fn();
      db.exec(dryRun ? "ROLLBACK" : "COMMIT");
      return out;
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* nothing open */
      }
      throw e;
    }
  };

  const lineOut = (r) =>
    r
      ? {
          id: r.id,
          vendor: r.vendor,
          category: r.category,
          amount: r.amount,
          currency: r.currency,
          recurrence: r.recurrence,
          month: r.month,
          endMonth: r.end_month ?? null,
          client: r.client ?? null,
          note: r.note ?? "",
          invoiceRef: r.invoice_ref ?? null,
          invoiceFile: parse(r.invoice_file, null),
          evidence: r.evidence ?? null,
          dedupeKey: r.dedupe_key ?? null,
          createdAt: r.created_at,
          createdBy: r.created_by,
          voidedAt: r.voided_at ?? null,
          voidReason: r.void_reason ?? null,
        }
      : null;
  const cmpOut = (r) =>
    r
      ? {
          id: r.id,
          tool: r.tool,
          kind: r.kind,
          per: r.per,
          low: r.low,
          high: r.high,
          currency: r.currency,
          quantity: r.quantity ?? null,
          matches: parse(r.matches, []),
          replaces: r.replaces ?? "",
          note: r.note ?? "",
          source: r.source ?? "",
          checkedOn: r.checked_on ?? null,
          active: !!r.active,
          updatedAt: r.updated_at,
        }
      : null;
  const event = (lineId, by, kind, before, after, reason = null) =>
    prep("INSERT INTO cost_event (line_id, at, by, kind, before, after, reason) VALUES (?, ?, ?, ?, ?, ?, ?)").run(lineId, now(), by, kind, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reason);

  const getLine = (id) => lineOut(prep("SELECT * FROM cost_line WHERE id = ?").get(String(id)));

  const api = {
    // --- the ledger -----------------------------------------------------------------------------------------------------------------------
    /**
     * Add one cost. A `dedupeKey` already used returns the existing line (deduped: true) and writes nothing.
     * @returns {{ line: object, deduped: boolean }}
     */
    addLine(input, { by = "owner", dryRun = false } = {}) {
      const vendor = clean(input.vendor, 80);
      if (!vendor) throw bad("vendor is required (DataForSEO, Ahrefs, Hostinger, …)");
      if (!isCategory(input.category)) throw bad(`category must be one of: ${CATEGORY_KEYS.join(", ")}`);
      const amount = money(input.amount, "amount");
      const currency = upperCurrency(input.currency ?? "USD");
      const recurrence = input.recurrence ?? "once";
      if (!["once", "monthly", "yearly"].includes(recurrence)) throw bad("recurrence must be once, monthly or yearly");
      const month = input.month ?? ym(now());
      if (!MONTH_RE.test(month)) throw bad("month must be yyyy-mm");
      let endMonth = input.endMonth ?? null;
      if (endMonth !== null) {
        if (recurrence === "once") throw bad("endMonth is for a recurring cost");
        if (!MONTH_RE.test(endMonth) || endMonth < month) throw bad("endMonth must be yyyy-mm, no earlier than the first month");
      }
      const client = input.client == null || input.client === "" ? null : clean(String(input.client), 120);
      const note = clean(input.note, 300);
      const invoiceRef = clean(input.invoiceRef, 120) || null;
      const evidence = clean(input.evidence, 2000) || null;
      const dedupeKey = clean(input.dedupeKey, 200) || null;
      guardText(vendor, note, invoiceRef, evidence);
      const invoiceFile = invoiceFileOf(input.invoiceFile);
      return tx(() => {
        if (dedupeKey) {
          const existing = lineOut(prep("SELECT * FROM cost_line WHERE dedupe_key = ?").get(dedupeKey));
          if (existing) return { line: existing, deduped: true };
        }
        const id = `cl_${crypto.randomBytes(8).toString("hex")}`;
        prep(
          "INSERT INTO cost_line (id, vendor, category, amount, currency, recurrence, month, end_month, client, note, invoice_ref, invoice_file, evidence, dedupe_key, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(id, vendor, input.category, amount, currency, recurrence, month, endMonth, client, note, invoiceRef, invoiceFile ? JSON.stringify(invoiceFile) : null, evidence, dedupeKey, now(), clean(by, 40) || "owner");
        const line = getLine(id);
        event(id, line.createdBy, "created", null, line);
        return { line, deduped: false };
      }, dryRun);
    },

    getLine,
    /**
     * Every line, newest month first. A voided line is kept and flagged; pass includeVoided: false to leave them out.
     * The platform grid's cells are lines too (up to a few hundred a month): excludeGrid leaves them out of a list that is read by a person.
     */
    lines({ includeVoided = true, excludeGrid = false } = {}) {
      const where = [includeVoided ? null : "voided_at IS NULL", excludeGrid ? "(dedupe_key IS NULL OR dedupe_key NOT LIKE 'platform|%')" : null].filter(Boolean);
      return prep(`SELECT * FROM cost_line ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY month DESC, created_at DESC`).all().map(lineOut);
    },
    /** How many platform grid cells are on the ledger (live ones). */
    gridLineCount() {
      return prep("SELECT count(*) AS n FROM cost_line WHERE dedupe_key LIKE 'platform|%' AND voided_at IS NULL").get().n;
    },

    /**
     * Change a line without ever overwriting its history. One of:
     *   correctMonth { month, amount, note? }  that month's amount only
     *   stopAfter    "yyyy-mm" | null          the last month a recurring line is charged for (null: it runs on again)
     *   void         { reason }                the line stops counting everywhere; it stays on record
     *   edit         { vendor?, category?, client?, note?, invoiceRef?, invoiceFile?, evidence? }  descriptive fields only
     */
    updateLine(id, op, { by = "owner", dryRun = false } = {}) {
      const who = clean(by, 40) || "owner";
      return tx(() => {
        const cur = getLine(id);
        if (!cur) throw bad("No such cost line.", "not-found", 404);
        const keys = ["correctMonth", "stopAfter", "void", "edit"].filter((k) => op && op[k] !== undefined);
        if (keys.length !== 1) throw bad("Send exactly one of: correctMonth, stopAfter, void, edit.");
        const kind = keys[0];
        if (cur.voidedAt != null) throw bad("That line is voided: it stays on record and cannot be changed.", "voided", 409);

        if (kind === "correctMonth") {
          const { month, amount, note } = op.correctMonth ?? {};
          if (!MONTH_RE.test(month ?? "")) throw bad("correctMonth.month must be yyyy-mm");
          const applies = cur.recurrence === "once" ? month === cur.month : month >= cur.month && (!cur.endMonth || month <= cur.endMonth);
          if (!applies) throw bad(`That line does not apply in ${month}: it ${cur.recurrence === "once" ? `is for ${cur.month}` : `runs from ${cur.month}${cur.endMonth ? ` to ${cur.endMonth}` : ""}`}.`, "not-in-month");
          const value = money(amount, "correctMonth.amount");
          const text = clean(note, 300) || null;
          guardText(text);
          const before = prep("SELECT * FROM cost_month_override WHERE line_id = ? AND month = ?").get(cur.id, month);
          prep("INSERT INTO cost_month_override (line_id, month, amount, note, at, by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(line_id, month) DO UPDATE SET amount = excluded.amount, note = excluded.note, at = excluded.at, by = excluded.by").run(cur.id, month, value, text, now(), who);
          event(cur.id, who, "corrected", before ? { month, amount: before.amount, note: before.note } : { month, amount: cur.recurrence === "yearly" ? cur.amount / 12 : cur.amount }, { month, amount: value, note: text });
          return { line: getLine(id), before: cur, override: { lineId: cur.id, month, amount: value, note: text } };
        }

        if (kind === "stopAfter") {
          if (cur.recurrence === "once") throw bad("Only a recurring line can be stopped; a one-off cost can be voided.");
          const end = op.stopAfter;
          if (end !== null && (!MONTH_RE.test(end) || end < cur.month)) throw bad("stopAfter must be yyyy-mm, no earlier than the line's first month (or null to run it on)");
          prep("UPDATE cost_line SET end_month = ? WHERE id = ?").run(end, cur.id);
          const line = getLine(id);
          event(cur.id, who, "stopped", { endMonth: cur.endMonth }, { endMonth: line.endMonth });
          return { line, before: cur };
        }

        if (kind === "void") {
          const reason = clean(op.void?.reason, 300);
          if (reason.length < 3) throw bad("A reason is required to void a line.");
          guardText(reason);
          prep("UPDATE cost_line SET voided_at = ?, void_reason = ? WHERE id = ?").run(now(), reason, cur.id);
          const line = getLine(id);
          event(cur.id, who, "voided", null, null, reason);
          return { line, before: cur };
        }

        // edit: descriptive fields only. An amount is corrected for a month, or the line is stopped and a new one added.
        const e = op.edit ?? {};
        const next = {};
        if (e.vendor !== undefined) {
          next.vendor = clean(e.vendor, 80);
          if (!next.vendor) throw bad("vendor cannot be empty");
        }
        if (e.category !== undefined) {
          if (!isCategory(e.category)) throw bad(`category must be one of: ${CATEGORY_KEYS.join(", ")}`);
          next.category = e.category;
        }
        if (e.client !== undefined) next.client = e.client == null || e.client === "" ? null : clean(String(e.client), 120);
        if (e.note !== undefined) next.note = clean(e.note, 300);
        if (e.invoiceRef !== undefined) next.invoice_ref = clean(e.invoiceRef, 120) || null;
        if (e.evidence !== undefined) next.evidence = clean(e.evidence, 2000) || null;
        if (e.invoiceFile !== undefined) {
          const f = invoiceFileOf(e.invoiceFile);
          next.invoice_file = f ? JSON.stringify(f) : null;
        }
        if (!Object.keys(next).length) throw bad("Nothing to change: edit takes vendor, category, client, note, invoiceRef, invoiceFile or evidence.");
        guardText(next.vendor, next.note, next.invoice_ref, next.evidence);
        const sets = Object.keys(next).map((k) => `${k} = ?`).join(", ");
        prep(`UPDATE cost_line SET ${sets} WHERE id = ?`).run(...Object.values(next), cur.id);
        const line = getLine(id);
        event(cur.id, who, "edited", cur, line);
        return { line, before: cur };
      }, dryRun);
    },

    overrides() {
      return prep("SELECT line_id, month, amount, note, at FROM cost_month_override ORDER BY line_id, month").all().map((r) => ({ lineId: r.line_id, month: r.month, amount: r.amount, note: r.note ?? null, at: r.at }));
    },
    events(lineId) {
      return prep("SELECT * FROM cost_event WHERE line_id = ? ORDER BY id").all(String(lineId)).map((r) => ({ id: r.id, lineId: r.line_id, at: r.at, by: r.by, kind: r.kind, before: parse(r.before, null), after: parse(r.after, null), reason: r.reason ?? null }));
    },

    // --- the daily spend log ----------------------------------------------------------------------------------------------------------------
    /** The day's totals as the spend guard counts them. They only grow through a day, so a lower number never replaces a higher one. */
    recordDay(day, rec) {
      if (!DAY_RE.test(day)) return;
      const n = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
      prep(
        `INSERT INTO daily_spend (day, dataforseo_usd, ai_usd, ahrefs_units, semrush_units, mangools_rows, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET
           dataforseo_usd = MAX(dataforseo_usd, excluded.dataforseo_usd),
           ai_usd = MAX(ai_usd, excluded.ai_usd),
           ahrefs_units = MAX(ahrefs_units, excluded.ahrefs_units),
           semrush_units = MAX(semrush_units, excluded.semrush_units),
           mangools_rows = MAX(mangools_rows, excluded.mangools_rows),
           updated_at = excluded.updated_at`,
      ).run(day, n(rec?.dataforseoUsd), n(rec?.aiUsd), n(rec?.ahrefsUnits), n(rec?.semrushUnits), n(rec?.mangoolsRows), now());
    },
    daily(from = "0000-00-00", to = "9999-99-99") {
      return prep("SELECT * FROM daily_spend WHERE day >= ? AND day <= ? ORDER BY day")
        .all(from, to)
        .map((r) => ({ day: r.day, dataforseoUsd: r.dataforseo_usd, aiUsd: r.ai_usd, ahrefsUnits: r.ahrefs_units, semrushUnits: r.semrush_units, mangoolsRows: r.mangools_rows ?? 0 }));
    },

    // --- the comparison ---------------------------------------------------------------------------------------------------------------------
    /** The seeded prices go in once, ever: a row the owner later switches off or edits is never re-created. */
    seedComparison() {
      if (prep("SELECT value FROM cost_setting WHERE key = 'comparison_seeded'").get()) return false;
      tx(() => {
        const t = now();
        for (const r of SEED_COMPARISON) {
          prep("INSERT OR IGNORE INTO comparison (id, tool, kind, per, low, high, currency, quantity, matches, replaces, note, source, checked_on, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
            r.id, r.tool, r.kind, r.per, r.low, r.high, r.currency, r.quantity, JSON.stringify(r.matches), r.replaces, r.note, r.source, r.checkedOn, r.active ? 1 : 0, t, t,
          );
        }
        prep("INSERT INTO cost_setting (key, value) VALUES ('comparison_seeded', ?)").run(JSON.stringify(t));
      });
      return true;
    },
    comparison({ includeInactive = true } = {}) {
      return prep(`SELECT * FROM comparison ${includeInactive ? "" : "WHERE active = 1"} ORDER BY kind, tool`).all().map(cmpOut);
    },
    getComparison: (id) => cmpOut(prep("SELECT * FROM comparison WHERE id = ?").get(String(id))),
    /**
     * Edit one row's price, source or date checked, or add a new row (a CloudPush platform's, say). Every edit keeps the row as it was.
     * With an `id` that exists it is an edit; otherwise a `tool` is needed and a row is made.
     */
    upsertComparison(input, { by = "owner", dryRun = false } = {}) {
      const who = clean(by, 40) || "owner";
      return tx(() => {
        const cur = input.id ? cmpOut(prep("SELECT * FROM comparison WHERE id = ?").get(String(input.id))) : null;
        if (input.id && !cur) throw bad("No such comparison row.", "not-found", 404);
        const tool = input.tool !== undefined ? clean(input.tool, 100) : cur?.tool;
        if (!tool) throw bad("tool is required for a new row");
        const kind = input.kind ?? cur?.kind ?? "cloudpush";
        if (!["ranklens", "cloudpush"].includes(kind)) throw bad("kind must be ranklens or cloudpush");
        const per = input.per ?? cur?.per ?? "flat";
        if (!COMPARISON_PER.includes(per)) throw bad(`per must be one of: ${COMPARISON_PER.join(", ")}`);
        const low = input.low !== undefined ? money(input.low, "low", { max: 1_000_000 }) : cur?.low;
        let high = input.high !== undefined ? money(input.high, "high", { max: 1_000_000 }) : cur?.high;
        if (high === undefined && low !== undefined) high = low; // a new row with one price
        if (low === undefined || high === undefined) throw bad("a price (low, and high if it is a range) is required for a new row");
        if (high < low) throw bad("high cannot be below low");
        const currency = upperCurrency(input.currency ?? cur?.currency ?? "USD");
        const quantity = input.quantity === undefined ? (cur?.quantity ?? null) : input.quantity === null ? null : money(input.quantity, "quantity", { max: 1_000_000 });
        const matches = input.matches === undefined ? (cur?.matches ?? []) : (Array.isArray(input.matches) ? input.matches : []).map((m) => clean(String(m), 80)).filter((m) => /^(feature|vendor|category):.+/.test(m)).slice(0, 20);
        const checkedOn = input.checkedOn === undefined ? (cur?.checkedOn ?? null) : input.checkedOn;
        if (checkedOn !== null && !DAY_RE.test(checkedOn)) throw bad("checkedOn must be yyyy-mm-dd");
        const text = (k, max, dflt = "") => (input[k] !== undefined ? clean(input[k], max) : (cur?.[k] ?? dflt));
        const replaces = text("replaces", 300);
        const note = text("note", 400);
        const source = text("source", 400);
        guardText(tool, replaces, note, source);
        const active = input.active === undefined ? (cur?.active ?? true) : !!input.active;
        const t = now();
        const id = cur?.id ?? `cmp_${crypto.randomBytes(6).toString("hex")}`;
        if (cur) {
          prep("UPDATE comparison SET tool = ?, kind = ?, per = ?, low = ?, high = ?, currency = ?, quantity = ?, matches = ?, replaces = ?, note = ?, source = ?, checked_on = ?, active = ?, updated_at = ? WHERE id = ?").run(
            tool, kind, per, low, high, currency, quantity, JSON.stringify(matches), replaces, note, source, checkedOn, active ? 1 : 0, t, id,
          );
        } else {
          prep("INSERT INTO comparison (id, tool, kind, per, low, high, currency, quantity, matches, replaces, note, source, checked_on, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
            id, tool, kind, per, low, high, currency, quantity, JSON.stringify(matches), replaces, note, source, checkedOn, active ? 1 : 0, t, t,
          );
        }
        const row = cmpOut(prep("SELECT * FROM comparison WHERE id = ?").get(id));
        prep("INSERT INTO comparison_edit (comparison_id, at, by, before, after) VALUES (?, ?, ?, ?, ?)").run(id, t, who, cur ? JSON.stringify(cur) : null, JSON.stringify(row));
        return { row, before: cur, created: !cur };
      }, dryRun);
    },
    comparisonEdits(id) {
      return prep("SELECT * FROM comparison_edit WHERE comparison_id = ? ORDER BY id").all(String(id)).map((r) => ({ id: r.id, at: r.at, by: r.by, before: parse(r.before, null), after: parse(r.after, null) }));
    },

    // --- settings ---------------------------------------------------------------------------------------------------------------------------
    setting(key, dflt = null) {
      const r = prep("SELECT value FROM cost_setting WHERE key = ?").get(String(key));
      return r ? parse(r.value, dflt) : dflt;
    },
    setSetting(key, value) {
      prep("INSERT INTO cost_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(key), JSON.stringify(value));
    },

    /** A consistent copy of the whole file to `dest`, taken while the store stays live (the daily off-site backup reads it). Renamed into place only once it checks out. */
    backupTo(dest) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.partial`;
      for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
      try {
        db.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
        const check = new DatabaseSync(tmp, { readOnly: true });
        try {
          const ok = check.prepare("PRAGMA quick_check").get();
          const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get();
          if (Object.values(ok ?? {})[0] !== "ok" || !tables?.n) throw new Error("the copy did not verify");
        } finally {
          check.close();
        }
        for (const f of [dest, `${dest}-journal`]) fs.rmSync(f, { force: true });
        fs.renameSync(tmp, dest);
      } catch (e) {
        for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
        throw e;
      }
    },
    close: () => db.close(),
  };

  // --- the CloudPush platforms and the month grid (docs/COSTS-PLAN.md §9) ------------------------------------------------------------------------
  const platOut = (r) => (r ? { id: r.id, name: r.name, retired: !!r.retired, position: r.position } : null);
  const platEdit = (id, by, kind, before, after) => prep("INSERT INTO platform_edit (platform_id, at, by, kind, before, after) VALUES (?, ?, ?, ?, ?, ?)").run(id, now(), by, kind, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);
  const platformRows = () => prep("SELECT * FROM platform ORDER BY position, id").all().map(platOut);
  /** A platform by id or by name (case and spacing do not matter: "OVH cloud" is OVHcloud). */
  const findPlatform = (ref) => {
    const k = platformKey(String(ref ?? ""));
    if (!k) return null;
    return platformRows().find((p) => p.id === String(ref) || p.id === k || platformKey(p.name) === k) ?? null;
  };
  const cellLine = (key) => lineOut(prep("SELECT * FROM cost_line WHERE dedupe_key = ?").get(key));
  const effective = (line) => {
    const o = prep("SELECT amount FROM cost_month_override WHERE line_id = ? AND month = ?").get(line.id, line.month);
    return o ? o.amount : line.amount;
  };

  Object.assign(api, {
    /** The seed list goes in once, ever: a platform the owner later renames or retires is never put back. */
    seedPlatforms() {
      if (prep("SELECT value FROM cost_setting WHERE key = 'platforms_seeded'").get()) return false;
      tx(() => {
        const t = now();
        SEED_PLATFORMS.forEach((name, i) => prep("INSERT OR IGNORE INTO platform (id, name, position, retired, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)").run(platformSlug(name), name, i + 1, t, t));
        prep("INSERT INTO cost_setting (key, value) VALUES ('platforms_seeded', ?)").run(JSON.stringify(t));
      });
      return true;
    },
    platforms({ includeRetired = true } = {}) {
      const all = platformRows();
      return includeRetired ? all : all.filter((p) => !p.retired);
    },
    findPlatform,
    /** A platform's edits, oldest first. */
    platformEdits(id) {
      return prep("SELECT * FROM platform_edit WHERE platform_id = ? ORDER BY id").all(String(id)).map((r) => ({ id: r.id, at: r.at, by: r.by, kind: r.kind, before: parse(r.before, null), after: parse(r.after, null) }));
    },
    /**
     * Add, rename, retire or restore platforms, in that order, in one step. A name that is already a platform (whatever the case or spacing) is refused, never
     * duplicated. Renaming also puts the new name on the platform's cells so the by-vendor numbers read the same everywhere. Nothing is deleted.
     * @returns {{ platforms: object[], changes: object[] }}
     */
    editPlatforms({ add = [], rename = [], retire = [], restore = [] } = {}, { by = "owner", dryRun = false } = {}) {
      const who = clean(by, 40) || "owner";
      return tx(() => {
        const changes = [];
        const checkName = (raw) => {
          const name = clean(raw, 60);
          if (!name) throw bad("A platform needs a name.");
          if (!platformKey(name)) throw bad(`"${name}" has no letters or digits to name a platform by.`);
          guardText(name);
          return name;
        };
        const need = (ref) => {
          const p = findPlatform(ref);
          if (!p) throw bad(`No platform "${ref}". The list: ${platformRows().map((x) => x.name).join(", ")}.`, "unknown-platform", 404);
          return p;
        };
        for (const raw of add) {
          const name = checkName(raw);
          const hit = findPlatform(name);
          if (hit) throw bad(`"${name}" is already on the list${hit.retired ? " (retired: restore it instead)" : ""}.`, "platform-exists", 409);
          const id = platformSlug(name);
          if (prep("SELECT 1 FROM platform WHERE id = ?").get(id)) throw bad(`"${name}" clashes with an existing platform's id.`, "platform-exists", 409);
          const position = (prep("SELECT COALESCE(MAX(position), 0) + 1 AS n FROM platform").get().n);
          const t = now();
          prep("INSERT INTO platform (id, name, position, retired, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)").run(id, name, position, t, t);
          platEdit(id, who, "added", null, { name });
          changes.push({ kind: "added", platform: id, before: null, after: { name } });
        }
        for (const r of rename) {
          const p = need(r?.platform);
          const name = checkName(r?.name);
          if (name === p.name) continue;
          const clash = findPlatform(name);
          if (clash && clash.id !== p.id) throw bad(`"${name}" is already another platform on the list.`, "platform-exists", 409);
          prep("UPDATE platform SET name = ?, updated_at = ? WHERE id = ?").run(name, now(), p.id);
          platEdit(p.id, who, "renamed", { name: p.name }, { name });
          // the cells keep their id in the dedupe key; their vendor takes the new name (and the change is on each line's history)
          const cells = prep("SELECT * FROM cost_line WHERE dedupe_key LIKE ?").all(`platform|${p.id}|%`).filter((l) => platformOfKey(l.dedupe_key) === p.id);
          for (const l of cells) {
            prep("UPDATE cost_line SET vendor = ? WHERE id = ?").run(name, l.id);
            event(l.id, who, "edited", { vendor: l.vendor }, { vendor: name }, `platform renamed from ${p.name}`);
          }
          changes.push({ kind: "renamed", platform: p.id, before: { name: p.name }, after: { name }, cells: cells.length });
        }
        for (const ref of retire) {
          const p = need(ref);
          if (p.retired) continue;
          prep("UPDATE platform SET retired = 1, updated_at = ? WHERE id = ?").run(now(), p.id);
          platEdit(p.id, who, "retired", { retired: false }, { retired: true });
          changes.push({ kind: "retired", platform: p.id, before: { retired: false }, after: { retired: true } });
        }
        for (const ref of restore) {
          const p = need(ref);
          if (!p.retired) continue;
          prep("UPDATE platform SET retired = 0, updated_at = ? WHERE id = ?").run(now(), p.id);
          platEdit(p.id, who, "restored", { retired: true }, { retired: false });
          changes.push({ kind: "restored", platform: p.id, before: { retired: true }, after: { retired: false } });
        }
        return { platforms: platformRows(), changes };
      }, dryRun);
    },

    /** Every live cell of a month, with the amount it has now (a correction wins over the line's own amount). */
    gridCells(month) {
      return prep("SELECT * FROM cost_line WHERE month = ? AND dedupe_key LIKE 'platform|%' AND voided_at IS NULL")
        .all(month)
        .map(lineOut)
        .map((l) => ({ platformId: platformOfKey(l.dedupeKey), client: l.client, amount: effective(l), currency: l.currency, lineId: l.id }))
        .filter((c) => c.platformId);
    },
    /** How many live cells each platform has, ever (for the list). */
    platformCellCounts() {
      const out = {};
      for (const r of prep("SELECT dedupe_key FROM cost_line WHERE dedupe_key LIKE 'platform|%' AND voided_at IS NULL").all()) {
        const id = platformOfKey(r.dedupe_key);
        if (id) out[id] = (out[id] ?? 0) + 1;
      }
      return out;
    },

    /**
     * Set cells of one month, in one step. Each cell is {platform, client (a project id, or null for the shared row), amount, currency?}; an amount of null clears the
     * cell. A cell is a ledger line found by its dedupe key, so entering the same figure again changes nothing. A different amount corrects that month on the same line
     * (the history stays); a different currency voids the old line and writes a new one; clearing voids the line ("cleared in the grid") and frees the cell.
     * @returns {{ results: { platform: string, client: string | null, status: string, before: object | null, after: object | null }[], counts: Record<string, number> }}
     */
    setCells(month, cells, { by = "owner", dryRun = false, evidence = null } = {}) {
      if (!MONTH_RE.test(month ?? "")) throw bad("month must be yyyy-mm");
      const who = clean(by, 40) || "owner";
      const note = clean(evidence, 2000) || null;
      guardText(note);
      return tx(() => {
        const results = [];
        const counts = { added: 0, corrected: 0, unchanged: 0, cleared: 0, replaced: 0, empty: 0 };
        for (const c of cells) {
          const p = findPlatform(c.platform);
          if (!p) throw bad(`No platform "${c.platform}".`, "unknown-platform", 404);
          const client = c.client == null || c.client === "" || c.client === "shared" ? null : String(c.client);
          const key = cellDedupeKey(p.id, client, month);
          const row = cellLine(key);
          const before = row ? { amount: effective(row), currency: row.currency } : null;
          const done = (status, after) => {
            counts[status]++;
            results.push({ platform: p.id, client, status, before, after });
          };
          if (c.amount === null) {
            if (!row) {
              done("empty", null);
              continue;
            }
            prep("UPDATE cost_line SET voided_at = ?, void_reason = ?, dedupe_key = ? WHERE id = ?").run(now(), CLEARED_REASON, `${key}${VOIDED_SUFFIX}${row.id}`, row.id);
            event(row.id, who, "voided", null, null, CLEARED_REASON);
            done("cleared", null);
            continue;
          }
          const amount = money(c.amount, "amount");
          const currency = upperCurrency(c.currency ?? row?.currency ?? "USD");
          const fresh = () => api.addLine({ vendor: p.name, category: PLATFORM_CATEGORY, amount, currency, recurrence: "once", month, client, note: GRID_NOTE, evidence: note, dedupeKey: key }, { by: who });
          if (!row) {
            fresh();
            done("added", { amount, currency });
          } else if (row.currency !== currency) {
            prep("UPDATE cost_line SET voided_at = ?, void_reason = ?, dedupe_key = ? WHERE id = ?").run(now(), "currency changed in the grid", `${key}${VOIDED_SUFFIX}${row.id}`, row.id);
            event(row.id, who, "voided", null, null, "currency changed in the grid");
            fresh();
            done("replaced", { amount, currency });
          } else if (Math.abs(before.amount - amount) < 1e-9) {
            done("unchanged", { amount, currency });
          } else {
            api.updateLine(row.id, { correctMonth: { month, amount, ...(note ? { note: note.slice(0, 300) } : {}) } }, { by: who });
            done("corrected", { amount, currency });
          }
        }
        return { results, counts };
      }, dryRun);
    },
  });
  /** The open database, for the spend ledger (server/spendLedger.mjs) that keeps its tables in this same file (so the daily backup copy holds them too). */
  api.db = db;
  return api;
}
