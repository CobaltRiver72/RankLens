// The stored client reports (docs/REPORTS-PLAN.md §3): one row per client and month, built by the server as a DRAFT, reviewed by the owner,
// then APPROVED, which locks it. Server SQLite (STATE_DIR/reports/reports.sqlite): the finished page and the report as data, never the vault.
//
// A draft can be rebuilt and its headline edited. An approved report is never changed again: every write below refuses it. A private share
// link is a random token on an approved report; it can be replaced or revoked. Reopening keeps the approval in immutable history. Nothing here sends anything anywhere.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS client_report (
  client TEXT NOT NULL,
  month TEXT NOT NULL,
  status TEXT NOT NULL,               -- draft | approved
  built_at INTEGER NOT NULL,
  builds INTEGER NOT NULL DEFAULT 1,
  approved_at INTEGER,
  approved_by TEXT,
  prepared_by TEXT,
  headline_edit TEXT,                 -- JSON: the owner's own headline lines, kept across rebuilds of a draft
  report TEXT NOT NULL,               -- JSON: the ClientReport as built (with the headline edit applied)
  html TEXT NOT NULL,
  share_token TEXT,
  PRIMARY KEY (client, month)
);
CREATE INDEX IF NOT EXISTS client_report_approved_since ON client_report (approved_at, client, month) WHERE status = 'approved';
CREATE UNIQUE INDEX IF NOT EXISTS client_report_share ON client_report (share_token) WHERE share_token IS NOT NULL;

-- Each approval replaced by an explicit owner reopen is kept forever, in insertion order.
CREATE TABLE IF NOT EXISTS client_report_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  month TEXT NOT NULL,
  html TEXT NOT NULL,
  report TEXT NOT NULL,
  built_at INTEGER NOT NULL,
  builds INTEGER NOT NULL,
  headline_edit TEXT,
  approved_at INTEGER,
  approved_by TEXT,
  prepared_by TEXT,
  share_token TEXT,
  reopened_at INTEGER NOT NULL,
  reopened_by TEXT
);
CREATE INDEX IF NOT EXISTS client_report_history_report ON client_report_history (client, month, id);
CREATE TRIGGER IF NOT EXISTS client_report_history_kept BEFORE DELETE ON client_report_history
BEGIN SELECT RAISE(ABORT, 'approved report history is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS client_report_history_frozen BEFORE UPDATE ON client_report_history
BEGIN SELECT RAISE(ABORT, 'approved report history is frozen'); END;

-- Frozen snapshots (docs/DATA-PLAN.md §5.2). A baseline is written once when a client's start date is saved. Changing the date writes a NEW baseline and marks the
-- old one replaced; the old one is never overwritten. A monthly summary is written once on the 1st for the month before. Both are plain JSON (src/lib/report/snapshot.ts),
-- and the triggers below refuse any change to what they hold: only a baseline's status may move from active to replaced.
CREATE TABLE IF NOT EXISTS baseline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  started_on TEXT NOT NULL,           -- yyyy-mm-dd: the start date it was written for
  taken_at INTEGER NOT NULL,
  status TEXT NOT NULL,               -- active | replaced
  replaced_at INTEGER,
  replaced_by INTEGER,
  snapshot TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS baseline_active ON baseline (client) WHERE status = 'active';
CREATE TRIGGER IF NOT EXISTS baseline_frozen BEFORE UPDATE OF client, started_on, taken_at, snapshot ON baseline
BEGIN SELECT RAISE(ABORT, 'a baseline is frozen: write a new one instead'); END;
CREATE TABLE IF NOT EXISTS monthly_summary (
  client TEXT NOT NULL,
  month TEXT NOT NULL,                -- yyyy-mm
  taken_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY (client, month)
);
CREATE TRIGGER IF NOT EXISTS monthly_summary_frozen BEFORE UPDATE ON monthly_summary
BEGIN SELECT RAISE(ABORT, 'a monthly summary is frozen'); END;

-- Share of market (docs/MARKET-PLAN.md): each client's Market overview frozen once a month (src/lib/market/share.ts), so the Market page and the client report can
-- say what a client holds against last month. A month still running is "sofar" and is replaced as it goes; at the month's end it becomes "final" and is frozen. A
-- month nothing could be rebuilt for is "unavailable" (and says why). One year or more is kept, and nothing is ever deleted.
CREATE TABLE IF NOT EXISTS market_share (
  client TEXT NOT NULL,
  month TEXT NOT NULL,                -- yyyy-mm
  kind TEXT NOT NULL,                 -- final | sofar | unavailable
  taken_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY (client, month)
);
CREATE TRIGGER IF NOT EXISTS market_share_frozen BEFORE UPDATE ON market_share WHEN OLD.kind = 'final'
BEGIN SELECT RAISE(ABORT, 'a final market share is frozen'); END;
CREATE TRIGGER IF NOT EXISTS market_share_kept BEFORE DELETE ON market_share
BEGIN SELECT RAISE(ABORT, 'market share snapshots are never deleted'); END;

-- A report made to fit a client (src/lib/report/custom.ts, src/lib/report/goals.ts). Preferences are per client and apply every month; draft edits belong to one
-- client and month and are refused once that report is approved; goals are keyed by the month they are FOR. Nothing is deleted: a replaced version of preferences
-- or goals is kept in its history column, a block or a note is switched off and keeps its text.
CREATE TABLE IF NOT EXISTS report_editorial (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settings TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  history TEXT NOT NULL DEFAULT '[]'
);
CREATE TRIGGER IF NOT EXISTS report_editorial_kept BEFORE DELETE ON report_editorial
BEGIN SELECT RAISE(ABORT, 'report defaults are reverted, never deleted'); END;
CREATE TABLE IF NOT EXISTS report_edits_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL, month TEXT NOT NULL, edits TEXT NOT NULL,
  at INTEGER NOT NULL, by_name TEXT
);
CREATE TRIGGER IF NOT EXISTS report_edits_history_kept BEFORE DELETE ON report_edits_history
BEGIN SELECT RAISE(ABORT, 'report edit history is never deleted'); END;
CREATE TABLE IF NOT EXISTS report_prefs (
  client TEXT PRIMARY KEY,
  prefs TEXT NOT NULL,                -- JSON ReportPrefs
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  history TEXT                        -- JSON [{ prefs, at, by }…], the versions before this one (newest last, retained)
);
CREATE TABLE IF NOT EXISTS report_edits (
  client TEXT NOT NULL,
  month TEXT NOT NULL,
  edits TEXT NOT NULL,                -- JSON DraftEdits
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (client, month)
);
CREATE TABLE IF NOT EXISTS report_goal (
  client TEXT NOT NULL,
  month TEXT NOT NULL,                -- yyyy-mm: the month the goals are FOR
  goals TEXT NOT NULL,                -- JSON GoalSet
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  history TEXT,                       -- JSON [{ goals, at, by }…]
  PRIMARY KEY (client, month)
);

-- Report templates (src/lib/report/template.ts): a named set of order, hidden sections, choices and blocks, applied to a client's defaults or to one draft. Archived, never deleted.
CREATE TABLE IF NOT EXISTS report_template (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  spec TEXT NOT NULL,                 -- JSON TemplateSpec
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  history TEXT                        -- JSON [{ name, about, spec, at, by }…], the versions before this one
);
CREATE UNIQUE INDEX IF NOT EXISTS report_template_name ON report_template (lower(name));
CREATE TRIGGER IF NOT EXISTS report_template_kept BEFORE DELETE ON report_template
BEGIN SELECT RAISE(ABORT, 'a report template is archived, never deleted'); END;

-- The owner's star on a monthly report: "good to send". One row per toggle, kept forever (nothing is updated or deleted); the newest row of a client and month is
-- the current answer. A star is not an approval and sends nothing; it is not part of the report, so a rebuild, a reopen or an approval never touches it.
CREATE TABLE IF NOT EXISTS report_star (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  month TEXT NOT NULL,                -- yyyy-mm
  starred INTEGER NOT NULL,           -- 1 | 0
  at INTEGER NOT NULL,
  by_name TEXT
);
CREATE INDEX IF NOT EXISTS report_star_month ON report_star (month, client, id);
CREATE TRIGGER IF NOT EXISTS report_star_kept BEFORE DELETE ON report_star
BEGIN SELECT RAISE(ABORT, 'a report star is switched off, never deleted'); END;
CREATE TRIGGER IF NOT EXISTS report_star_frozen BEFORE UPDATE ON report_star
BEGIN SELECT RAISE(ABORT, 'a report star row is frozen: add a new one'); END;

-- "Since we started": baseline against now, one page. A draft can be rebuilt; an approved one is locked, like a monthly report.
CREATE TABLE IF NOT EXISTS since_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  baseline_id INTEGER NOT NULL,
  as_of TEXT NOT NULL,                -- yyyy-mm-dd: the "now" it compares with
  status TEXT NOT NULL,               -- draft | approved
  built_at INTEGER NOT NULL,
  builds INTEGER NOT NULL DEFAULT 1,
  approved_at INTEGER,
  approved_by TEXT,
  prepared_by TEXT,
  report TEXT NOT NULL,
  html TEXT NOT NULL,
  share_token TEXT
);
CREATE INDEX IF NOT EXISTS since_report_client ON since_report (client, id);
CREATE UNIQUE INDEX IF NOT EXISTS since_report_share ON since_report (share_token) WHERE share_token IS NOT NULL;

-- "Year in review": the twelve monthly summaries as trends (docs/DATA-PLAN.md §6). Same shape as year_report: a draft can be rebuilt, an approved one is locked.
CREATE TABLE IF NOT EXISTS year_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  baseline_id INTEGER,
  as_of TEXT NOT NULL,                -- yyyy-mm: the newest month it covers
  status TEXT NOT NULL,               -- draft | approved
  built_at INTEGER NOT NULL,
  builds INTEGER NOT NULL DEFAULT 1,
  approved_at INTEGER,
  approved_by TEXT,
  prepared_by TEXT,
  report TEXT NOT NULL,
  html TEXT NOT NULL,
  share_token TEXT
);
CREATE INDEX IF NOT EXISTS year_report_client ON year_report (client, id);
CREATE UNIQUE INDEX IF NOT EXISTS year_report_share ON year_report (share_token) WHERE share_token IS NOT NULL;
`;

const parse = (s, d) => {
  try {
    return s == null ? d : JSON.parse(s);
  } catch {
    return d;
  }
};
export const newToken = () => crypto.randomBytes(24).toString("base64url");
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthBefore = (m) => (m.slice(5) === "01" ? `${Number(m.slice(0, 4)) - 1}-12` : `${m.slice(0, 4)}-${String(Number(m.slice(5)) - 1).padStart(2, "0")}`);
const MAX_HISTORY = 30;

export class Locked extends Error {
  constructor() {
    super("This report is approved and locked: an approved report stays exactly as it was.");
    this.status = 409;
    this.code = "approved-locked";
  }
}

let DatabaseSync;

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openReportStore(file) {
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    return { ok: true, store: create(db) };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function create(db) {
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const versionRow = (r, { body = false } = {}) => r ? {
    id: r.id, client: r.client, month: r.month,
    approvedAt: r.approved_at ?? null, approvedBy: r.approved_by ?? null,
    preparedBy: r.prepared_by ?? null, reopenedAt: r.reopened_at, reopenedBy: r.reopened_by ?? null,
    ...(body ? { status: "approved", builtAt: r.built_at, builds: r.builds, report: parse(r.report, null), html: r.html } : {}),
  } : null;
  const history = (client, month) => prep("SELECT id, client, month, approved_at, approved_by, prepared_by, reopened_at, reopened_by FROM client_report_history WHERE client = ? AND month = ? ORDER BY id").all(String(client), String(month)).map(r => versionRow(r));
  const row = (r, { body = false } = {}) =>
    r ? {
      client: r.client,
      month: r.month,
      status: r.status,
      builtAt: r.built_at,
      builds: r.builds,
      approvedAt: r.approved_at ?? null,
      approvedBy: r.approved_by ?? null,
      preparedBy: r.prepared_by ?? null,
      headlineEdited: !!r.headline_edit,
      hasShare: !!r.share_token,
      approvedVersions: history(r.client, r.month),
      // FIX 17: the cross-section check's result stored with the draft (only the list read selects it; a read with the body has it inside `report`).
      ...("consistency" in r ? { consistency: parse(r.consistency, null) } : {}),
      ...(body ? { report: parse(r.report, null), html: r.html, headlineEdit: parse(r.headline_edit, null), shareToken: r.share_token ?? null } : {}),
    } : null;
  const templateRow = (r) => (r ? { id: r.id, name: r.name, about: r.about, spec: parse(r.spec, null), archived: !!r.archived, updatedAt: r.updated_at, updatedBy: r.updated_by ?? null, versions: parse(r.history, []).length + 1 } : null);
  const baselineRow = (r) => (r ? { id: r.id, client: r.client, startedOn: r.started_on, takenAt: r.taken_at, status: r.status, replacedAt: r.replaced_at ?? null, replacedBy: r.replaced_by ?? null, snapshot: parse(r.snapshot, null) } : null);
  const summaryRow = (r) => (r ? { client: r.client, month: r.month, takenAt: r.taken_at, snapshot: parse(r.snapshot, null) } : null);
  const shareRow = (r) => (r ? { client: r.client, month: r.month, kind: r.kind, takenAt: r.taken_at, snapshot: parse(r.snapshot, null) } : null);
  const pageRow = (r, { body = false } = {}) =>
    r ? {
      id: r.id,
      client: r.client,
      baselineId: r.baseline_id ?? null,
      asOf: r.as_of,
      status: r.status,
      builtAt: r.built_at,
      builds: r.builds,
      approvedAt: r.approved_at ?? null,
      approvedBy: r.approved_by ?? null,
      preparedBy: r.prepared_by ?? null,
      hasShare: !!r.share_token,
      ...(body ? { report: parse(r.report, null), html: r.html, shareToken: r.share_token ?? null } : {}),
    } : null;
  /** The store of one kind of stored page ("since_report", "year_report"): the newest draft is the one being worked on, an approved page is never changed. */
  function periodReports(table) {
    const one = (id) => prep(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id));
    return {
      get: (id, opts) => pageRow(one(id), opts),
      /** The client's pages, newest first (no bodies). */
      list: (client) => prep(`SELECT * FROM ${table} WHERE client = ? ORDER BY id DESC`).all(String(client)).map((r) => pageRow(r)),
      /** The client's newest page of any state, with its body. */
      latest: (client) => pageRow(prep(`SELECT * FROM ${table} WHERE client = ? ORDER BY id DESC LIMIT 1`).get(String(client)), { body: true }),
      /** { client → { id, status } } for the newest page of each client. */
      states: () => Object.fromEntries(prep(`SELECT client, id, status FROM ${table} s WHERE id = (SELECT MAX(id) FROM ${table} x WHERE x.client = s.client)`).all().map((r) => [r.client, { id: r.id, status: r.status }])),
      /** Save a freshly built draft: it replaces the client's open draft, or starts a new page when the newest one is approved. */
      saveDraft({ client, baselineId = null, asOf, report, html, preparedBy = null, now = Date.now() }) {
        const cur = prep(`SELECT * FROM ${table} WHERE client = ? AND status = 'draft' ORDER BY id DESC LIMIT 1`).get(String(client));
        if (cur) {
          prep(`UPDATE ${table} SET baseline_id = ?, as_of = ?, built_at = ?, builds = builds + 1, prepared_by = ?, report = ?, html = ? WHERE id = ?`).run(baselineId, asOf, now, preparedBy, JSON.stringify(report), html, cur.id);
          return pageRow(one(cur.id), { body: true });
        }
        const id = Number(prep(`INSERT INTO ${table} (client, baseline_id, as_of, status, built_at, prepared_by, report, html) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?)`).run(String(client), baselineId, asOf, now, preparedBy, JSON.stringify(report), html).lastInsertRowid);
        return pageRow(one(id), { body: true });
      },
      approve({ id, by = null, now = Date.now() }) {
        const cur = one(id);
        if (!cur) return null;
        if (cur.status === "approved") return pageRow(cur, { body: true });
        prep(`UPDATE ${table} SET status = 'approved', approved_at = ?, approved_by = ?, share_token = ? WHERE id = ? AND status = 'draft'`).run(now, by, newToken(), Number(id));
        return pageRow(one(id), { body: true });
      },
      setShare({ id, on }) {
        const cur = one(id);
        if (!cur || cur.status !== "approved") return null;
        prep(`UPDATE ${table} SET share_token = ? WHERE id = ?`).run(on ? newToken() : null, Number(id));
        return pageRow(one(id), { body: true });
      },
    };
  }
  const get = (client, month) => prep("SELECT * FROM client_report WHERE client = ? AND month = ?").get(String(client), String(month));

  return {
    db,
    get: (client, month, opts) => row(get(client, month), opts),
    history,
    version: (client, month, id) => versionRow(prep("SELECT * FROM client_report_history WHERE client = ? AND month = ? AND id = ?").get(String(client), String(month), Number(id)), { body: true }),

    /** Only the app route calls this. Save the exact approval and reopen atomically; retrying a draft is a no-op. */
    reopen({ client, month, by = null, now = Date.now() }) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const cur = get(client, month);
        if (cur?.status === "approved") {
          prep("INSERT INTO client_report_history (client, month, html, report, built_at, builds, headline_edit, approved_at, approved_by, prepared_by, share_token, reopened_at, reopened_by) SELECT client, month, html, report, built_at, builds, headline_edit, approved_at, approved_by, prepared_by, share_token, ?, ? FROM client_report WHERE client = ? AND month = ? AND status = 'approved'").run(now, by, String(client), String(month));
          prep("UPDATE client_report SET status = 'draft', approved_at = NULL, approved_by = NULL WHERE client = ? AND month = ?").run(String(client), String(month));
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return row(get(client, month), { body: true });
    },
    /** Every stored report of a month (no body). */
    list: (month) => prep("SELECT *, json_extract(report, '$.consistency') AS consistency FROM client_report WHERE month = ? ORDER BY client").all(String(month)).map((r) => row(r)),
    // Covering index: the minute Slack pass never loads report JSON or HTML.
    approvedSince: (since) => prep("SELECT client, month, approved_at AS approvedAt, 'approved' AS status FROM client_report WHERE status = 'approved' AND approved_at >= ? ORDER BY approved_at, client, month").all(Number(since)),
    months: () => prep("SELECT DISTINCT month FROM client_report ORDER BY month DESC").all().map((r) => r.month),

    /** Save a freshly built draft (new, or replacing a draft). An approved report is never replaced. */
    saveDraft({ client, month, report, html, preparedBy = null, headlineEdit = null, now = Date.now() }) {
      const cur = get(client, month);
      if (cur?.status === "approved") throw new Locked();
      if (cur) {
        prep("UPDATE client_report SET built_at = ?, builds = builds + 1, prepared_by = ?, headline_edit = ?, report = ?, html = ? WHERE client = ? AND month = ?").run(now, preparedBy, headlineEdit ? JSON.stringify(headlineEdit) : null, JSON.stringify(report), html, String(client), String(month));
      } else {
        prep("INSERT INTO client_report (client, month, status, built_at, prepared_by, headline_edit, report, html) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?)").run(String(client), String(month), now, preparedBy, headlineEdit ? JSON.stringify(headlineEdit) : null, JSON.stringify(report), html);
      }
      return row(get(client, month), { body: true });
    },

    /** The owner's own headline for a draft (null: back to the built one), with the page re-rendered by the caller. */
    editHeadline({ client, month, headlineEdit, report, html }) {
      const cur = get(client, month);
      if (!cur) return null;
      if (cur.status === "approved") throw new Locked();
      prep("UPDATE client_report SET headline_edit = ?, report = ?, html = ? WHERE client = ? AND month = ?").run(headlineEdit ? JSON.stringify(headlineEdit) : null, JSON.stringify(report), html, String(client), String(month));
      return row(get(client, month), { body: true });
    },

    /** A draft's page and data written again (a goal, a preference or a block changed what it shows); the headline edit and the build count stay. An approved report is never changed. */
    rerender({ client, month, report, html }) {
      const cur = get(client, month);
      if (!cur) return null;
      if (cur.status === "approved") throw new Locked();
      prep("UPDATE client_report SET report = ?, html = ? WHERE client = ? AND month = ?").run(JSON.stringify(report), html, String(client), String(month));
      return row(get(client, month), { body: true });
    },

    /** The months of a client's drafts (a preference change redraws them). */
    draftMonths: (client) => prep("SELECT month FROM client_report WHERE client = ? AND status = 'draft' ORDER BY month DESC").all(String(client)).map((r) => r.month),

    /** Approve a draft: retain its existing link, including an explicit revocation after an earlier approval. */
    approve({ client, month, by = null, now = Date.now() }) {
      const cur = get(client, month);
      if (!cur) return null;
      if (cur.status === "approved") return row(cur, { body: true });
      prep("UPDATE client_report SET status = 'approved', approved_at = ?, approved_by = ?, share_token = ? WHERE client = ? AND month = ? AND status = 'draft'").run(now, by, history(client, month).length ? cur.share_token : newToken(), String(client), String(month));
      return row(get(client, month), { body: true });
    },

    /** Rotate or revoke the current link. A reopened draft links only to its latest saved approval. */
    setShare({ client, month, on }) {
      const cur = get(client, month);
      if (!cur || (cur.status !== "approved" && !history(client, month).length)) return null;
      prep("UPDATE client_report SET share_token = ? WHERE client = ? AND month = ?").run(on ? newToken() : null, String(client), String(month));
      return row(get(client, month), { body: true });
    },

    /** The current token is the only authority: a reopened draft serves its latest archived approval, never draft HTML. */
    byToken(token) {
      if (typeof token !== "string" || token.length < 20 || token.length > 80) return null;
      const current = prep("SELECT client, month, status, html, report, prepared_by FROM client_report WHERE share_token = ?").get(token);
      const r = current?.status === "approved" ? current : current?.status === "draft"
        ? prep("SELECT client, month, html, report, prepared_by FROM client_report_history WHERE client = ? AND month = ? ORDER BY id DESC LIMIT 1").get(current.client, current.month) : null;
      if (r) return { client: r.client, month: r.month, html: r.html, kind: "monthly", report: parse(r.report, null), preparedBy: r.prepared_by ?? null };
      for (const [table, kind] of [["since_report", "since"], ["year_report", "year"]]) {
        const x = prep(`SELECT client, as_of, html, report, prepared_by FROM ${table} WHERE share_token = ? AND status = 'approved'`).get(token);
        if (x) return { client: x.client, month: x.as_of, html: x.html, kind, report: parse(x.report, null), preparedBy: x.prepared_by ?? null };
      }
      return null;
    },
    // --- baselines -----------------------------------------------------------------------------------------------------------
    /** The client's active baseline (with its snapshot), or null. */
    baseline: (client) => baselineRow(prep("SELECT * FROM baseline WHERE client = ? AND status = 'active'").get(String(client))),
    /** Every baseline the client has had, newest first: the active one and the ones replaced. */
    baselines: (client) => prep("SELECT * FROM baseline WHERE client = ? ORDER BY id DESC").all(String(client)).map(baselineRow),
    baselineById: (id) => baselineRow(prep("SELECT * FROM baseline WHERE id = ?").get(Number(id))),
    /** Which clients have an active baseline, and for which start date: { client → startedOn }. */
    baselineDates: () => Object.fromEntries(prep("SELECT client, started_on FROM baseline WHERE status = 'active'").all().map((r) => [r.client, r.started_on])),
    /**
     * Write a baseline for a start date. The same date again changes nothing (written once). A different date marks the active baseline replaced
     * and writes a new one; the old one stays as it was.
     */
    saveBaseline({ client, startedOn, snapshot, now = Date.now() }) {
      const cur = prep("SELECT * FROM baseline WHERE client = ? AND status = 'active'").get(String(client));
      if (cur && cur.started_on === startedOn) return { baseline: baselineRow(cur), created: false };
      db.exec("BEGIN");
      try {
        if (cur) prep("UPDATE baseline SET status = 'replaced', replaced_at = ? WHERE id = ?").run(now, cur.id);
        const id = Number(prep("INSERT INTO baseline (client, started_on, taken_at, status, snapshot) VALUES (?, ?, ?, 'active', ?)").run(String(client), String(startedOn), now, JSON.stringify(snapshot)).lastInsertRowid);
        if (cur) prep("UPDATE baseline SET replaced_by = ? WHERE id = ?").run(id, cur.id);
        db.exec("COMMIT");
        return { baseline: baselineRow(prep("SELECT * FROM baseline WHERE id = ?").get(id)), created: true };
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },

    // --- monthly summaries ---------------------------------------------------------------------------------------------------
    summary: (client, month) => summaryRow(prep("SELECT * FROM monthly_summary WHERE client = ? AND month = ?").get(String(client), String(month))),
    /** The client's summaries, oldest first. */
    summaries: (client) => prep("SELECT * FROM monthly_summary WHERE client = ? ORDER BY month").all(String(client)).map(summaryRow),
    /** Which months have a summary, for every client: { client → [month…] }. */
    summaryMonths() {
      const out = {};
      for (const r of prep("SELECT client, month FROM monthly_summary ORDER BY month").all()) (out[r.client] ??= []).push(r.month);
      return out;
    },
    /** Write a month's summary once. A month that already has one keeps it (returns it, created: false). */
    saveSummary({ client, month, snapshot, now = Date.now() }) {
      const r = prep("INSERT OR IGNORE INTO monthly_summary (client, month, taken_at, snapshot) VALUES (?, ?, ?, ?)").run(String(client), String(month), now, JSON.stringify(snapshot));
      return { summary: summaryRow(prep("SELECT * FROM monthly_summary WHERE client = ? AND month = ?").get(String(client), String(month))), created: Number(r.changes) > 0 };
    },

    // --- share of market: one snapshot per client and month ---------------------------------------------------------------------
    marketShare: {
      get: (client, month) => shareRow(prep("SELECT * FROM market_share WHERE client = ? AND month = ?").get(String(client), String(month))),
      /** The client's months, newest first (no snapshot bodies). */
      months: (client) => prep("SELECT client, month, kind, taken_at FROM market_share WHERE client = ? ORDER BY month DESC").all(String(client)).map((r) => ({ month: r.month, kind: r.kind, takenAt: r.taken_at })),
      /** Every client's months: { client → [{ month, kind, takenAt }…] }. */
      all() {
        const out = {};
        for (const r of prep("SELECT client, month, kind, taken_at FROM market_share ORDER BY month").all()) (out[r.client] ??= []).push({ month: r.month, kind: r.kind, takenAt: r.taken_at });
        return out;
      },
      /**
       * Write a month's snapshot. A final one is frozen for good (a second save changes nothing). A sofar one is replaced by a newer sofar or by the final.
       * An unavailable one is replaced by anything, and never replaces a sofar or a final. Returns the row now stored and whether this save wrote it.
       */
      save({ client, month, kind, snapshot, now = Date.now() }) {
        const cur = prep("SELECT * FROM market_share WHERE client = ? AND month = ?").get(String(client), String(month));
        if (cur && (cur.kind === "final" || (kind === "unavailable" && cur.kind !== "unavailable"))) return { share: shareRow(cur), written: false };
        const json = JSON.stringify(snapshot);
        if (cur) prep("UPDATE market_share SET kind = ?, taken_at = ?, snapshot = ? WHERE client = ? AND month = ?").run(kind, now, json, String(client), String(month));
        else prep("INSERT INTO market_share (client, month, kind, taken_at, snapshot) VALUES (?, ?, ?, ?, ?)").run(String(client), String(month), kind, now, json);
        return { share: shareRow(prep("SELECT * FROM market_share WHERE client = ? AND month = ?").get(String(client), String(month))), written: true };
      },
    },

    // --- a report made to fit a client ----------------------------------------------------------------------------------------------
    editorial: {
      get() {
        const r = prep("SELECT * FROM report_editorial WHERE id = 1").get();
        return r ? {settings:parse(r.settings, {}), updatedAt:r.updated_at, updatedBy:r.updated_by, versions:parse(r.history, []).length + 1} : {settings:{}, updatedAt:null, updatedBy:null, versions:0};
      },
      save({settings, by = null, now = Date.now()}) {
        const cur = prep("SELECT * FROM report_editorial WHERE id = 1").get();
        const history = parse(cur?.history, []);
        if (cur) history.push({settings:parse(cur.settings, {}), at:cur.updated_at, by:cur.updated_by});
        prep("INSERT INTO report_editorial (id, settings, updated_at, updated_by, history) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings, updated_at=excluded.updated_at, updated_by=excluded.updated_by, history=excluded.history").run(JSON.stringify(settings), now, by, JSON.stringify(history));
        return this.get();
      },
    },
    drafts: () => prep("SELECT client, month FROM client_report WHERE status = 'draft'").all(),
    /** The owner's star ("good to send") per client and month. Append-only: un-starring adds a row with starred 0. */
    stars: {
      /** Current stars of a month: Map client → { starred, at, by } (only clients that were ever starred or un-starred). */
      forMonth: (month) => new Map(prep("SELECT client, starred, at, by_name FROM report_star WHERE id IN (SELECT MAX(id) FROM report_star WHERE month = ? GROUP BY client)").all(String(month)).map((r) => [r.client, { starred: !!r.starred, at: r.at, by: r.by_name ?? null }])),
      get(client, month) {
        const r = prep("SELECT starred, at, by_name FROM report_star WHERE client = ? AND month = ? ORDER BY id DESC LIMIT 1").get(String(client), String(month));
        return r ? { clientId: String(client), month: String(month), starred: !!r.starred, at: r.at, by: r.by_name ?? null } : { clientId: String(client), month: String(month), starred: false, at: null, by: null };
      },
      /** Set it. Setting what it already is writes nothing (a double click, a retry). */
      set({ client, month, starred, by = "owner", now = Date.now() }) {
        const cur = this.get(client, month);
        if (cur.starred !== !!starred) prep("INSERT INTO report_star (client, month, starred, at, by_name) VALUES (?, ?, ?, ?, ?)").run(String(client), String(month), starred ? 1 : 0, now, by);
        return this.get(client, month);
      },
      /** Every toggle of one client and month, oldest first. */
      history: (client, month) => prep("SELECT starred, at, by_name FROM report_star WHERE client = ? AND month = ? ORDER BY id").all(String(client), String(month)).map((r) => ({ starred: !!r.starred, at: r.at, by: r.by_name ?? null })),
    },
    custom: {
      /** The client's preferences (null: none saved). */
      prefs(client) {
        const r = prep("SELECT * FROM report_prefs WHERE client = ?").get(String(client));
        return r ? { prefs: parse(r.prefs, null), updatedAt: r.updated_at, updatedBy: r.updated_by ?? null } : null;
      },
      /** Save a client's preferences; the version replaced is kept in the row's history. */
      savePrefs({ client, prefs, by = null, now = Date.now() }) {
        const cur = prep("SELECT * FROM report_prefs WHERE client = ?").get(String(client));
        const history = parse(cur?.history, []);
        if (cur) history.push({ prefs: parse(cur.prefs, null), at: cur.updated_at, by: cur.updated_by ?? null });
        const h = JSON.stringify(history);
        if (cur) prep("UPDATE report_prefs SET prefs = ?, updated_at = ?, updated_by = ?, history = ? WHERE client = ?").run(JSON.stringify(prefs), now, by, h, String(client));
        else prep("INSERT INTO report_prefs (client, prefs, updated_at, updated_by, history) VALUES (?, ?, ?, ?, ?)").run(String(client), JSON.stringify(prefs), now, by, h);
        return this.prefs(client);
      },
      /** A draft's edits (null: none saved). */
      edits(client, month) {
        const r = prep("SELECT * FROM report_edits WHERE client = ? AND month = ?").get(String(client), String(month));
        return r ? { edits: parse(r.edits, null), updatedAt: r.updated_at, updatedBy: r.updated_by ?? null } : null;
      },
      /** Save a draft's edits. Refused (Locked) once the report is approved. */
      saveEdits({ client, month, edits, by = null, now = Date.now() }) {
        if (get(client, month)?.status === "approved") throw new Locked();
        const previous = this.edits(client, month);
        if (previous) prep("INSERT INTO report_edits_history (client, month, edits, at, by_name) VALUES (?, ?, ?, ?, ?)").run(String(client), String(month), JSON.stringify(previous.edits), previous.updatedAt, previous.updatedBy);
        prep("INSERT INTO report_edits (client, month, edits, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (client, month) DO UPDATE SET edits = excluded.edits, updated_at = excluded.updated_at, updated_by = excluded.updated_by").run(String(client), String(month), JSON.stringify(edits), now, by);
        return this.edits(client, month);
      },
    },
    templates: {
      list: ({ archived = false } = {}) => prep("SELECT * FROM report_template WHERE (? = 1 OR archived = 0) ORDER BY lower(name)").all(archived ? 1 : 0).map(templateRow),
      get: (id) => templateRow(prep("SELECT * FROM report_template WHERE id = ?").get(String(id))),
      byName: (name) => templateRow(prep("SELECT * FROM report_template WHERE lower(name) = lower(?)").get(String(name))),
      /** Create (no id) or update a template; an update keeps the version it replaces. Returns the row, or throws when the name is taken by another template. */
      save({ id = null, name, about = "", spec, archived = null, by = null, now = Date.now() }) {
        const clash = prep("SELECT id FROM report_template WHERE lower(name) = lower(?)").get(String(name));
        if (clash && clash.id !== id) throw Object.assign(new Error(`A template called "${name}" already exists.`), { status: 409, code: "template-name-taken" });
        const cur = id ? prep("SELECT * FROM report_template WHERE id = ?").get(String(id)) : null;
        if (id && !cur) throw Object.assign(new Error("No such template."), { status: 404, code: "not-found" });
        if (!cur) {
          const nid = `tpl-${newToken().slice(0, 10)}`;
          prep("INSERT INTO report_template (id, name, about, spec, archived, created_at, updated_at, updated_by, history) VALUES (?, ?, ?, ?, 0, ?, ?, ?, '[]')").run(nid, name, about, JSON.stringify(spec), now, now, by);
          return this.get(nid);
        }
        const history = parse(cur.history, []);
        history.push({ name: cur.name, about: cur.about, spec: parse(cur.spec, null), at: cur.updated_at, by: cur.updated_by ?? null });
        prep("UPDATE report_template SET name = ?, about = ?, spec = ?, archived = ?, updated_at = ?, updated_by = ?, history = ? WHERE id = ?").run(name, about, JSON.stringify(spec), archived == null ? cur.archived : archived ? 1 : 0, now, by, JSON.stringify(history.slice(-MAX_HISTORY)), cur.id);
        return this.get(cur.id);
      },
    },
    goals: {
      /** The goals set FOR a month (null: none). */
      get(client, month) {
        const r = prep("SELECT * FROM report_goal WHERE client = ? AND month = ?").get(String(client), String(month));
        return r ? { month: r.month, goals: parse(r.goals, null), updatedAt: r.updated_at, updatedBy: r.updated_by ?? null, versions: parse(r.history, []).length + 1 } : null;
      },
      /**
       * Save the goals for a month. They are shown in the report of the month before (as next month's goals) and in the report of their own month (against
       * where the client landed): once either of those reports is approved they are locked, and this refuses (Locked). The version replaced is kept.
       */
      save({ client, month, goals, by = null, now = Date.now() }) {
        for (const m of [monthBefore(month), month]) if (get(client, m)?.status === "approved") throw new Locked();
        const cur = prep("SELECT * FROM report_goal WHERE client = ? AND month = ?").get(String(client), String(month));
        const history = parse(cur?.history, []);
        if (cur) history.push({ goals: parse(cur.goals, null), at: cur.updated_at, by: cur.updated_by ?? null });
        const h = JSON.stringify(history.slice(-MAX_HISTORY));
        if (cur) prep("UPDATE report_goal SET goals = ?, updated_at = ?, updated_by = ?, history = ? WHERE client = ? AND month = ?").run(JSON.stringify(goals), now, by, h, String(client), String(month));
        else prep("INSERT INTO report_goal (client, month, goals, updated_at, updated_by, history) VALUES (?, ?, ?, ?, ?, ?)").run(String(client), String(month), JSON.stringify(goals), now, by, h);
        return this.get(client, month);
      },
      /** Whether goals for `month` can still be changed (neither the report that shows them as next month's goals nor their own month's is approved). */
      open: (client, month) => ![monthBefore(month), month].some((m) => get(client, m)?.status === "approved"),
    },

    // --- "Since we started" and "Year in review": one stored page per client, draft until approved ---------------------------------------
    since: periodReports("since_report"),
    year: periodReports("year_report"),

    /**
     * A consistent copy of the whole file to `dest`, taken while the store stays live (the daily off-site backup reads it). Written under a
     * temporary name and renamed only once it opens and checks out, so a process killed mid-copy never leaves a half file under the real name.
     */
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
}
