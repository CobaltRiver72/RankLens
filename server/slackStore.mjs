// ---------------------------------------------------------------------------
// The Slack bot's own records (docs/SLACK-BOT.md): the Requests the team makes in Slack, who is who in Slack, and the events already handled.
// Server SQLite (STATE_DIR/slack/slack.sqlite), small, in the daily off-server backup set, never the vault.
//
//   slack_request        one Request: who asked (name + Slack id), for whom (default Kalraj), the client, their own words and Claude's one-line
//                        summary, a status (new / accepted / done / declined), the note Kalraj left, and where it was asked (channel + thread)
//                        so the answer can be posted back there. NEVER deleted: a request is declined or done, not removed.
//   slack_request_event  every status change (who, when, note), so nothing is ever overwritten without a trace.
//   slack_team           Settings → Team: a Slack user id ↔ a name ↔ a role (owner / team) ↔ what they do ("link building, citations"; optional,
//                        free text). A Slack user not listed here is treated as team. A person is added or updated, never removed.
//   slack_setting        small settings (the AI model the bot uses).
//   slack_event          the Slack event ids already handled (Slack sends an event again when it is slow to be answered); old ones are dropped.
//   slack_trace          one row per Slack message the bot handled: who asked, the question (first 200 characters), the model. INSERT-ONLY.
//   slack_trace_step     the steps of that message, inserted as they happen: each tool call (name, short arguments, outcome, milliseconds, the
//                        proof it returned) and the final answer (first 200 characters, how it ended). INSERT-ONLY: nothing here is ever
//                        updated or deleted; reads show the last 90 days (TRACE_DAYS), older rows stay in the file (it is in the daily backup).
//
// Nothing here calls Slack or spends anything.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { createAiLedger } from "./slackAiLedger.mjs";

export const REQUEST_STATUSES = ["new", "accepted", "done", "declined"];
export const ROLES = ["owner", "team"];
/** The statuses Slack hears about: the others are Kalraj's own bookkeeping. */
export const NOTIFY_STATUSES = ["done", "declined"];
/** How far back the trace reads go. Rows are never deleted: older ones stay in the file, they are just not shown. */
export const TRACE_DAYS = 90;
const TRACE_TEXT = 200;
const MAX_TEXT = 4000;
const MAX_DOES = 300;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS slack_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_name TEXT NOT NULL,
  from_slack_id TEXT NOT NULL,
  for_name TEXT NOT NULL,
  client_id TEXT,
  client_name TEXT,
  what TEXT NOT NULL,                -- their own words
  summary TEXT NOT NULL,             -- Claude's one line
  status TEXT NOT NULL DEFAULT 'new',
  note TEXT,                         -- Kalraj's note on the last change
  channel TEXT,
  thread_ts TEXT,
  message_ts TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  notified_status TEXT,              -- the status Slack was last told about
  notify_tries INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS slack_request_msg ON slack_request (channel, message_ts, summary) WHERE message_ts IS NOT NULL;
CREATE INDEX IF NOT EXISTS slack_request_status ON slack_request (status);
CREATE TABLE IF NOT EXISTS slack_request_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS slack_team (
  slack_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  does TEXT                          -- what this person works on (free text, optional); added to older databases below
);
CREATE TABLE IF NOT EXISTS slack_thread (channel TEXT NOT NULL, thread_ts TEXT NOT NULL, PRIMARY KEY(channel, thread_ts));
CREATE TABLE IF NOT EXISTS slack_pending (       -- a message being answered: kept until the answer is posted, so a restart can finish it
  event_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS slack_event (
  event_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS slack_ai_usage (
  day TEXT PRIMARY KEY,              -- yyyy-mm-dd, Pacific time: the Slack bot's own OpenAI (ChatGPT) cost, kept from 2026-11-12
  usd REAL NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS slack_trace (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  channel TEXT,
  thread_ts TEXT,
  message_ts TEXT,
  asker_id TEXT,
  asker_name TEXT,
  is_owner INTEGER NOT NULL DEFAULT 0,
  question TEXT NOT NULL,
  model TEXT
);
CREATE INDEX IF NOT EXISTS slack_trace_thread ON slack_trace (channel, thread_ts, at);
CREATE INDEX IF NOT EXISTS slack_trace_at ON slack_trace (at);
CREATE TABLE IF NOT EXISTS slack_trace_step (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trace_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,                -- 'tool' | 'answer'
  name TEXT,
  args TEXT,
  outcome TEXT,
  detail TEXT,
  proof_json TEXT,
  ms INTEGER
);
CREATE INDEX IF NOT EXISTS slack_trace_step_trace ON slack_trace_step (trace_id, id);
CREATE TABLE IF NOT EXISTS slack_setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

const text = (v, max = MAX_TEXT) => String(v ?? "").replace(/xox[a-z]-[A-Za-z0-9-]+|sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+/gi,"[removed]").trim().slice(0, max);
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const parse = (v, fallback = null) => {
  try {
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};

const rowOut = (r) =>
  r && {
    id: r.id,
    missing: JSON.parse(r.missing_json ?? "[]"),
    supplied: JSON.parse(r.supplied_json ?? "{}"),
    reminderCount: r.reminder_count ?? 0,
    from: { name: r.from_name, slackId: r.from_slack_id },
    for: r.for_name,
    client: r.client_id || r.client_name ? { id: r.client_id ?? null, name: r.client_name ?? null } : null,
    what: r.what,
    summary: r.summary,
    status: r.status,
    note: r.note ?? null,
    slack: { channel: r.channel ?? null, threadTs: r.thread_ts ?? null, messageTs: r.message_ts ?? null },
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by ?? null,
    notifiedStatus: r.notified_status ?? null,
  };

let DatabaseSync;

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openSlackStore(file, { now = Date.now } = {}) {
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    // Older databases have no "does" column: add it (add-only; existing rows keep working, with nothing in it).
    if (!db.prepare("PRAGMA table_info(slack_team)").all().some((c) => c.name === "does")) db.exec("ALTER TABLE slack_team ADD COLUMN does TEXT");
    for (const [name, type] of [['missing_json', "TEXT NOT NULL DEFAULT '[]'"], ['reminder_count', 'INTEGER NOT NULL DEFAULT 0'], ['reminder_day', 'TEXT'], ['supplied_json', "TEXT NOT NULL DEFAULT '{}'"]]) {
      if (!db.prepare("PRAGMA table_info(slack_request)").all().some(c => c.name === name)) db.exec(`ALTER TABLE slack_request ADD COLUMN ${name} ${type}`);
    }
    db.exec("CREATE TABLE IF NOT EXISTS slack_completion (task TEXT PRIMARY KEY, client TEXT NOT NULL, title TEXT NOT NULL, by_name TEXT NOT NULL, proof TEXT NOT NULL, at INTEGER NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS slack_approval (nonce TEXT PRIMARY KEY, client TEXT NOT NULL, month TEXT NOT NULL, built_at INTEGER NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS slack_alert (alert_key TEXT PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS slack_delivery (delivery_key TEXT PRIMARY KEY, at INTEGER NOT NULL)");
    if (!db.prepare("PRAGMA table_info(slack_team)").all().some(c => c.name === "time_zone")) db.exec("ALTER TABLE slack_team ADD COLUMN time_zone TEXT");
    return { ok: true, store: create(db, now) };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function create(db, now) {
  const q = (sql) => db.prepare(sql);
  const get = (id) => rowOut(q("SELECT * FROM slack_request WHERE id = ?").get(Number(id)));

  return {
    /** The database handle: the job list (jobs.mjs) shares this file in tests that have no report store. */
    db,
    // ---- requests -------------------------------------------------------------------------------------------------------------
    /**
     * A new request, status "new". The same message asking for the same thing again (Slack sending the event twice) gives back the one already
     * logged. Returns { request, created }.
     */
    addRequest({ fromName, fromSlackId, forName, clientId, clientName, what, summary, channel, threadTs, messageTs }) {
      const row = {
        from_name: text(fromName, 120) || "Someone",
        from_slack_id: text(fromSlackId, 40),
        for_name: text(forName, 120) || "Kalraj",
        client_id: text(clientId, 120) || null,
        client_name: text(clientName, 200) || null,
        what: text(what),
        summary: text(summary, 500),
        channel: text(channel, 40) || null,
        thread_ts: text(threadTs, 40) || null,
        message_ts: text(messageTs, 40) || null,
      };
      if (!row.what) throw bad("A request needs the words it was asked in.");
      if (!row.summary) row.summary = row.what.slice(0, 200);
      if (row.message_ts && row.channel) {
        const dupe = q("SELECT id FROM slack_request WHERE channel = ? AND message_ts = ? AND summary = ?").get(row.channel, row.message_ts, row.summary);
        if (dupe) return { request: get(dupe.id), created: false };
      }
      const at = now();
      const info = q(
        `INSERT INTO slack_request (from_name, from_slack_id, for_name, client_id, client_name, what, summary, status, channel, thread_ts, message_ts, created_at, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?)`,
      ).run(row.from_name, row.from_slack_id, row.for_name, row.client_id, row.client_name, row.what, row.summary, row.channel, row.thread_ts, row.message_ts, at, at, row.from_name);
      const id = Number(info.lastInsertRowid);
      q("INSERT INTO slack_request_event (request_id, at, by, from_status, to_status, note) VALUES (?, ?, ?, NULL, 'new', NULL)").run(id, at, row.from_name);
      return { request: get(id), created: true };
    },
    getRequest: get,
    supplyInfo(id,item,detail) {
      const current=get(id),supplied={...current.supplied,[item]:{detail,at:now(),source:'Slack; needs Kalraj to check'}};
      q("UPDATE slack_request SET supplied_json = ?, missing_json = ? WHERE id = ?").run(JSON.stringify(supplied),JSON.stringify(current.missing.filter(m=>m!==item)),id);
    },
    setIntake(id, missing) { q("UPDATE slack_request SET missing_json = ? WHERE id = ?").run(JSON.stringify(missing),id); },
    reminderRequests(day) { return q("SELECT * FROM slack_request WHERE status IN ('new','accepted') AND missing_json <> '[]' AND reminder_count < 5 AND (reminder_day IS NULL OR reminder_day < ?) AND created_at < ? AND channel IS NOT NULL").all(day,now()-86400_000).map(rowOut); },
    noteReminder(id,day) { q("UPDATE slack_request SET reminder_count = reminder_count + 1, reminder_day = ? WHERE id = ?").run(day,id); },
    recordCompletion({task,client,title,by,proof}) { q("INSERT INTO slack_completion VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(task) DO UPDATE SET by_name=excluded.by_name, proof=excluded.proof, at=excluded.at").run(task,client,title,by,proof,now()); },
    recentCompletions(since) { return q("SELECT * FROM slack_completion WHERE at >= ? ORDER BY at DESC").all(since); },
    kalrajId() {
      const pinned=this.setting('kalrajSlackId');
      if (pinned) return this.teamMember(pinned)?.role === 'owner' ? pinned : null;
      const member=this.team().find(m=>m.role==='owner' && /^kalraj\b/i.test(m.name));
      if(member)this.setSetting('kalrajSlackId',member.slackId);
      return member?.slackId ?? null;
    },
    issueApproval(nonce, {client,month,builtAt}) { q("INSERT INTO slack_approval VALUES (?, ?, ?, ?)").run(nonce,client,month,builtAt); },
    approval(nonce) { const r=q("SELECT * FROM slack_approval WHERE nonce = ?").get(String(nonce));return r ? {client:r.client,month:r.month,builtAt:r.built_at} : null; },
    saveAlert(key,kind,message) { q("INSERT OR IGNORE INTO slack_alert VALUES (?, ?, ?, ?)").run(key,now(),kind,message); },
    recentAlerts(since) { return q("SELECT kind,message,at FROM slack_alert WHERE at >= ? ORDER BY at DESC LIMIT 100").all(since); },
    hasDelivery(key) { return !!q("SELECT 1 FROM slack_delivery WHERE delivery_key = ?").get(key); },
    claimDelivery(key) { return Number(q("INSERT OR IGNORE INTO slack_delivery VALUES (?, ?)").run(key,now()).changes) > 0; },

    /** Filtered by who asked (name or Slack id, any case), who it is for, status, client (id or part of the name). Newest first. */
    listRequests({ from, forName, status, client, limit = 200, offset = 0 } = {}) {
      const where = [];
      const args = [];
      if (from) (where.push("(lower(from_name) = lower(?) OR from_slack_id = ?)"), args.push(text(from, 120), text(from, 40)));
      if (forName) (where.push("lower(for_name) = lower(?)"), args.push(text(forName, 120)));
      if (status) {
        const list = (Array.isArray(status) ? status : [status]).map(String);
        for (const s of list) if (!REQUEST_STATUSES.includes(s)) throw bad(`status must be one of ${REQUEST_STATUSES.join(", ")}`);
        where.push(`status IN (${list.map(() => "?").join(",")})`);
        args.push(...list);
      }
      if (client) (where.push("(client_id = ? OR lower(client_name) LIKE ?)"), args.push(text(client, 120), `%${text(client, 120).toLowerCase()}%`));
      const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const total = q(`SELECT count(*) AS n FROM slack_request ${w}`).get(...args).n;
      const rows = q(`SELECT * FROM slack_request ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, Math.min(Math.max(Number(limit) || 200, 1), 500), Math.max(Number(offset) || 0, 0));
      return { total, requests: rows.map(rowOut) };
    },
    ...createAiLedger(db, now),
    counts() {
      const out = Object.fromEntries(REQUEST_STATUSES.map((s) => [s, 0]));
      for (const r of q("SELECT status, count(*) AS n FROM slack_request GROUP BY status").all()) out[r.status] = r.n;
      return out;
    },
    /**
     * Kalraj's change: a new status and/or a note. A note alone keeps the status. Every change is kept (slack_request_event). Returns
     * { request, changed, notify } where `notify` is true when Slack has to be told (done or declined, not yet told).
     */
    updateRequest(id, { status, note, by = "Kalraj" }) {
      const cur = q("SELECT * FROM slack_request WHERE id = ?").get(Number(id));
      if (!cur) throw Object.assign(new Error(`No request #${id}.`), { status: 404 });
      if (status !== undefined && !REQUEST_STATUSES.includes(status)) throw bad(`status must be one of ${REQUEST_STATUSES.join(", ")}`);
      const nextStatus = status ?? cur.status;
      const nextNote = note === undefined ? cur.note : text(note, 1000) || null;
      if (nextStatus === cur.status && nextNote === cur.note) return { request: get(id), changed: false, notify: NOTIFY_STATUSES.includes(cur.status) && cur.notified_status !== cur.status };
      const at = now();
      q("UPDATE slack_request SET status = ?, note = ?, updated_at = ?, updated_by = ?, notify_tries = CASE WHEN ? <> status THEN 0 ELSE notify_tries END WHERE id = ?").run(nextStatus, nextNote, at, text(by, 120) || "Kalraj", nextStatus, Number(id));
      q("INSERT INTO slack_request_event (request_id, at, by, from_status, to_status, note) VALUES (?, ?, ?, ?, ?, ?)").run(Number(id), at, text(by, 120) || "Kalraj", cur.status, nextStatus, nextNote);
      const after = get(id);
      return { request: after, changed: true, notify: NOTIFY_STATUSES.includes(after.status) && after.notifiedStatus !== after.status };
    },
    history(id) {
      return q("SELECT at, by, from_status, to_status, note FROM slack_request_event WHERE request_id = ? ORDER BY id").all(Number(id)).map((e) => ({ at: e.at, by: e.by, from: e.from_status, to: e.to_status, note: e.note }));
    },
    /** Done or declined requests Slack has not been told about yet (the post failed, or the server restarted first), with fewer than `maxTries` tries. */
    pendingNotices(maxTries = 5) {
      return q("SELECT * FROM slack_request WHERE status IN ('done','declined') AND (notified_status IS NULL OR notified_status <> status) AND channel IS NOT NULL AND notify_tries < ? ORDER BY updated_at LIMIT 20")
        .all(maxTries)
        .map(rowOut);
    },
    markNotified(id, status) {
      q("UPDATE slack_request SET notified_status = ? WHERE id = ?").run(status, Number(id));
    },
    noteTry(id) {
      q("UPDATE slack_request SET notify_tries = notify_tries + 1 WHERE id = ?").run(Number(id));
    },

    // ---- team -----------------------------------------------------------------------------------------------------------------
    team() {
      return q("SELECT slack_id, name, role, does, time_zone, updated_at FROM slack_team ORDER BY (role = 'owner') DESC, lower(name)").all().map((r) => ({ slackId: r.slack_id, name: r.name, role: r.role, does: r.does ?? "", timeZone: r.time_zone ?? "", updatedAt: r.updated_at }));
    },
    /**
     * Adds a person or updates one (by Slack id). `does` is what they work on, free text: left out, an update keeps what was there; given (even
     * empty), it replaces it. There is no way to remove a person.
     */
    setTeamMember({ slackId, name, role, does, timeZone }) {
      const id = text(slackId, 40);
      if (!/^[UW][A-Z0-9]{4,}$/.test(id)) throw bad("A Slack member id looks like U01ABCDEF (Slack → the person's profile → ⋮ → Copy member ID).");
      const n = text(name, 120);
      if (!n) throw bad("A name is needed.");
      if (!ROLES.includes(role)) throw bad(`role must be one of ${ROLES.join(", ")}`);
      if (does !== undefined && does !== null && typeof does !== "string") throw bad("does must be text (for example: link building, citations, GBP posts).");
      if (timeZone !== undefined) {
        if (typeof timeZone !== 'string') throw bad('Time zone must be text.');
        if (timeZone) try { new Intl.DateTimeFormat('en-US',{timeZone}).format(); } catch {throw bad('Use a time zone like Asia/Karachi or America/Los_Angeles.');}
      }
      const keep = does === undefined || does === null;
      const d = text(does, MAX_DOES).replace(/\s+/g, " ") || null;
      q(
        `INSERT INTO slack_team (slack_id, name, role, does, time_zone, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(slack_id) DO UPDATE SET name = excluded.name, role = excluded.role, does = CASE WHEN ? THEN slack_team.does ELSE excluded.does END, updated_at = excluded.updated_at`,
      ).run(id, n, role, keep ? null : d, timeZone || null, now(), keep ? 1 : 0);
      if (timeZone !== undefined) q("UPDATE slack_team SET time_zone = ? WHERE slack_id = ?").run(timeZone || null,id);
      return this.team();
    },
    teamMember(slackId) {
      const r = q("SELECT slack_id, name, role, does, time_zone FROM slack_team WHERE slack_id = ?").get(text(slackId, 40));
      return r ? { slackId: r.slack_id, name: r.name, role: r.role, does: r.does ?? "", timeZone: r.time_zone ?? "" } : null;
    },
    /** The name requests are "for" by default: the first owner ADDED to the team list (editing a row does not change it), else Kalraj. */
    ownerName() {
      const r = q("SELECT name FROM slack_team WHERE role = 'owner' ORDER BY rowid LIMIT 1").get();
      return r?.name || "Kalraj";
    },

    // ---- settings -------------------------------------------------------------------------------------------------------------
    setting(key) {
      return q("SELECT value FROM slack_setting WHERE key = ?").get(String(key))?.value ?? null;
    },
    setSetting(key, value) {
      if (value == null || value === "") q("DELETE FROM slack_setting WHERE key = ?").run(String(key));
      else q("INSERT INTO slack_setting (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(String(key), String(value), now());
    },

    // ---- the trace: what the bot did for each message (insert-only; see the header) ------------------------------------------------
    /** Starts the trace of one Slack message. Returns its id. */
    beginTrace({ channel, threadTs, messageTs, askerId, askerName, isOwner, question, model }) {
      const info = q("INSERT INTO slack_trace (at, channel, thread_ts, message_ts, asker_id, asker_name, is_owner, question, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        now(), text(channel, 40) || null, text(threadTs, 40) || null, text(messageTs, 40) || null, text(askerId, 40) || null, text(askerName, 120) || null, isOwner ? 1 : 0,
        text(question, TRACE_TEXT), text(model, 80) || null);
      return Number(info.lastInsertRowid);
    },
    /**
     * One step of a trace: kind "tool" (name, short args, outcome, ms, and the proof the tool returned) or "answer" (the first 200 characters of the
     * answer and how it ended: answered, capped, error, timeout, ...). Insert-only.
     */
    addTraceStep(traceId, { kind, name, args, outcome, detail, proof, ms }) {
      if (!Number.isInteger(traceId)) return;
      if (kind !== "tool" && kind !== "answer") throw bad("A trace step is a tool call or an answer.");
      q("INSERT INTO slack_trace_step (trace_id, at, kind, name, args, outcome, detail, proof_json, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        traceId, now(), kind, text(name, 80) || null, text(args, 160) || null, text(outcome, 120) || null, text(detail, kind === "answer" ? TRACE_TEXT : 300) || null,
        // a proof is small; one cut off at the limit reads back as null, never as broken JSON
        proof ? text(JSON.stringify(proof), 1200) : null, Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : null);
    },
    /**
     * The latest traces (newest first), each with its steps, from the last TRACE_DAYS days. Filter by thread (channel + thread), asker (Slack id or
     * name) or tool name. Read-only: the app, the MCP's slack_trace and the owner's "what did you do?" all read through this.
     */
    traces({ limit = 100, channel, threadTs, asker, tool, days = TRACE_DAYS, order = "desc" } = {}) {
      const where = ["t.at >= ?"];
      const args = [now() - Math.min(Math.max(Number(days) || TRACE_DAYS, 1), TRACE_DAYS) * 86400_000];
      if (channel) (where.push("t.channel = ?"), args.push(text(channel, 40)));
      if (threadTs) (where.push("t.thread_ts = ?"), args.push(text(threadTs, 40)));
      if (asker) (where.push("(t.asker_id = ? OR lower(t.asker_name) LIKE ?)"), args.push(text(asker, 40), `%${text(asker, 120).toLowerCase()}%`));
      if (tool) (where.push("EXISTS (SELECT 1 FROM slack_trace_step s WHERE s.trace_id = t.id AND s.kind = 'tool' AND s.name = ?)"), args.push(text(tool, 80)));
      const w = `WHERE ${where.join(" AND ")}`;
      const total = q(`SELECT count(*) AS n FROM slack_trace t ${w}`).get(...args).n;
      const rows = q(`SELECT t.* FROM slack_trace t ${w} ORDER BY t.at ${order === "asc" ? "ASC" : "DESC"}, t.id ${order === "asc" ? "ASC" : "DESC"} LIMIT ?`).all(...args, Math.min(Math.max(Number(limit) || 100, 1), 200));
      const steps = q("SELECT * FROM slack_trace_step WHERE trace_id = ? ORDER BY id");
      const out = rows.map((r) => {
        const all = steps.all(r.id);
        const ans = all.filter((x) => x.kind === "answer").at(-1);
        return {
          id: r.id, at: r.at, channel: r.channel, threadTs: r.thread_ts, messageTs: r.message_ts,
          asker: { id: r.asker_id, name: r.asker_name, isOwner: !!r.is_owner }, question: r.question, model: r.model,
          tools: all.filter((x) => x.kind === "tool").map((x) => ({ name: x.name, args: x.args, outcome: x.outcome, detail: x.detail, ms: x.ms, at: x.at, proof: parse(x.proof_json, null) })),
          answer: ans ? { text: ans.detail, outcome: ans.outcome, at: ans.at } : null,
        };
      });
      return { total, windowDays: TRACE_DAYS, traces: out };
    },

    rememberThread(channel, threadTs) {
      if (channel && threadTs) q("INSERT OR IGNORE INTO slack_thread VALUES (?, ?)").run(channel, threadTs);
    },
    inThread(channel, threadTs) { return !!q("SELECT 1 FROM slack_thread WHERE channel = ? AND thread_ts = ?").get(channel, threadTs); },

    // ---- events already handled -----------------------------------------------------------------------------------------------
    /** A message the bot started answering; cleared when the answer (or a polite error) is posted. */
    savePending(key, payload) {
      q("INSERT OR REPLACE INTO slack_pending (event_key, payload, at) VALUES (?, ?, ?)").run(text(key, 120), JSON.stringify(payload), now());
    },
    clearPending(key) {
      q("DELETE FROM slack_pending WHERE event_key = ?").run(text(key, 120));
    },
    pending() {
      return q("SELECT event_key, payload, at FROM slack_pending ORDER BY at").all().map((r) => ({ key: r.event_key, payload: JSON.parse(r.payload), at: r.at }));
    },
    /** True the first time an event id is seen, false after. Ids older than two days are dropped. */
    firstSight(eventId) {
      const id = text(eventId, 80);
      if (!id) return true;
      const at = now();
      q("DELETE FROM slack_event WHERE at < ?").run(at - 2 * 86400_000);
      const info = q("INSERT OR IGNORE INTO slack_event (event_id, at) VALUES (?, ?)").run(id, at);
      return Number(info.changes) > 0;
    },

    /** A consistent copy of the whole file to `dest`, taken while the store stays live (the daily off-site backup reads it). */
    backupTo(dest) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.partial`;
      for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
      try {
        db.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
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
