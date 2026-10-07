// The stored client reports (docs/REPORTS-PLAN.md §3): one row per client and month, built by the server as a DRAFT, reviewed by the owner,
// then APPROVED, which locks it. Server SQLite (STATE_DIR/reports/reports.sqlite): the finished page and the report as data, never the vault.
//
// A draft can be rebuilt and its headline edited. An approved report is never changed again: every write below refuses it. A private share
// link is a random token on an approved report; it can be replaced or revoked. Nothing here sends anything anywhere.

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
CREATE UNIQUE INDEX IF NOT EXISTS client_report_share ON client_report (share_token) WHERE share_token IS NOT NULL;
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
      ...(body ? { report: parse(r.report, null), html: r.html, headlineEdit: parse(r.headline_edit, null), shareToken: r.share_token ?? null } : {}),
    } : null;
  const get = (client, month) => prep("SELECT * FROM client_report WHERE client = ? AND month = ?").get(String(client), String(month));

  return {
    db,
    get: (client, month, opts) => row(get(client, month), opts),
    /** Every stored report of a month (no body). */
    list: (month) => prep("SELECT * FROM client_report WHERE month = ? ORDER BY client").all(String(month)).map((r) => row(r)),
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

    /** Approve a draft: it is locked from now on, and gets a private share link. */
    approve({ client, month, by = null, now = Date.now() }) {
      const cur = get(client, month);
      if (!cur) return null;
      if (cur.status === "approved") return row(cur, { body: true });
      prep("UPDATE client_report SET status = 'approved', approved_at = ?, approved_by = ?, share_token = ? WHERE client = ? AND month = ? AND status = 'draft'").run(now, by, newToken(), String(client), String(month));
      return row(get(client, month), { body: true });
    },

    /** A new share link (the old one stops working) or none (revoked). Only an approved report has one. */
    setShare({ client, month, on }) {
      const cur = get(client, month);
      if (!cur || cur.status !== "approved") return null;
      prep("UPDATE client_report SET share_token = ? WHERE client = ? AND month = ?").run(on ? newToken() : null, String(client), String(month));
      return row(get(client, month), { body: true });
    },

    /** The page behind a share link: only an approved report with that exact token. */
    byToken(token) {
      if (typeof token !== "string" || token.length < 20 || token.length > 80) return null;
      const r = prep("SELECT client, month, html FROM client_report WHERE share_token = ? AND status = 'approved'").get(token);
      return r ? { client: r.client, month: r.month, html: r.html } : null;
    },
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
