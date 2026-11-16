// ---------------------------------------------------------------------------
// The AI visibility store: every run asked of an AI platform and what the answer said. Server SQLite (STATE_DIR/ai/ai.sqlite), never
// the vault (docs/LOCAL-AND-AI-PLAN.md, Phase AI "Data").
//
//   ai_run     one row per run (a prompt × a platform × a sample): queued → posted (a DataForSEO task) → done | error
//   ai_answer  what the answer said: named?, in what rank, cited?, whose pages, the competitors, the sources, the fan-out queries
//
// The full answer text (`markdown`) is kept for 13 months, and a client's FIRST round (the baseline) keeps its text for good
// (docs/DATA-PLAN.md §2.2); older runs keep the extracted fields and the sentence around the mention. About 5 KB an answer, a few MB
// a client a year. Nothing here deletes a run.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS ai_run (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  prompt_id TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  prompt_kind TEXT,
  platform TEXT NOT NULL,
  sample INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL,                 -- cycle | daily | manual
  cycle_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  posted_at INTEGER,
  done_at INTEGER,
  endpoint TEXT,
  model TEXT,
  location_mode TEXT,                 -- what was sent: "coordinate", "city", "country"
  asked_location TEXT,
  cost_usd REAL,
  cost_measured INTEGER NOT NULL DEFAULT 0,  -- 1: the provider's own money_spent, 0: the estimate
  status TEXT NOT NULL,               -- queued | posted | done | error
  task_id TEXT,
  check_url TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS ai_run_client ON ai_run (client, cycle_at);
CREATE INDEX IF NOT EXISTS ai_run_status ON ai_run (status, posted_at);
CREATE INDEX IF NOT EXISTS ai_run_cell ON ai_run (client, prompt_id, platform, cycle_at);
CREATE TABLE IF NOT EXISTS ai_answer (
  run_id TEXT PRIMARY KEY,
  mentioned INTEGER NOT NULL,
  rank INTEGER,
  cited INTEGER NOT NULL,
  cited_urls TEXT,
  competitors TEXT,
  sources TEXT,
  fan_out TEXT,
  named TEXT,
  snippet TEXT,
  markdown TEXT,
  search_results TEXT,
  sentiment TEXT
);
CREATE TABLE IF NOT EXISTS ai_mention (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  pulled_at INTEGER NOT NULL,
  platform TEXT NOT NULL,            -- google | chat_gpt
  kind TEXT NOT NULL,                -- domain (answers naming or citing the client's domain) | topic (domains cited for a keyword)
  target TEXT NOT NULL,              -- the domain or the keyword asked about
  total INTEGER,
  items TEXT,                        -- JSON: the rows, trimmed to what the screen shows
  cost_usd REAL
);
CREATE INDEX IF NOT EXISTS ai_mention_client ON ai_mention (client, pulled_at);
-- Paid calls that were SENT and did not work, so the scheduler can wait and then stop instead of re-sending every tick (the monthly discovery).
CREATE TABLE IF NOT EXISTS ai_attempt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  kind TEXT NOT NULL,                -- mentions
  at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS ai_attempt_client ON ai_attempt (client, kind, at);
CREATE TABLE IF NOT EXISTS ai_meta (key TEXT PRIMARY KEY, value TEXT);
`;

const j = (v) => JSON.stringify(v ?? null);
const p = (s, d) => {
  try {
    return s == null ? d : JSON.parse(s);
  } catch {
    return d;
  }
};

/** @returns {Promise<{ ok: true, store: ReturnType<typeof create> } | { ok: false, reason: string }>} */
export async function openAiStore(file) {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(SCHEMA);
    // Added after the first deploy (a database made before it has no such column).
    for (const col of ["search_results TEXT", "sentiment TEXT", "sentiment_tries INTEGER", "sentiment_try_at INTEGER"]) {
      try {
        db.exec(`ALTER TABLE ai_answer ADD COLUMN ${col}`);
      } catch {
        /* already there */
      }
    }
    // A monthly pull is COMPLETE only when every one of its calls worked (0: it stopped part way). Rows made before this column count as complete.
    try {
      db.exec("ALTER TABLE ai_mention ADD COLUMN complete INTEGER");
    } catch {
      /* already there */
    }
    return { ok: true, store: create(db, file) };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

function create(db, file) {
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const tx = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  };

  const runOut = (r) => ({
    id: r.id,
    client: r.client,
    promptId: r.prompt_id,
    promptText: r.prompt_text,
    promptKind: r.prompt_kind,
    platform: r.platform,
    sample: r.sample,
    kind: r.kind,
    cycleAt: r.cycle_at,
    createdAt: r.created_at,
    postedAt: r.posted_at,
    doneAt: r.done_at,
    endpoint: r.endpoint,
    model: r.model,
    locationMode: r.location_mode,
    askedLocation: r.asked_location,
    costUsd: r.cost_usd,
    costMeasured: !!r.cost_measured,
    status: r.status,
    taskId: r.task_id,
    checkUrl: r.check_url,
    error: r.error,
  });

  /** Finished runs with their analysis: the client's prompts (`keyword` false) or its keywords (true, each carrying the keyword it was asked). */
  const readRows = (client, { from = 0, to = Date.now() + 1, platform = null, promptId = null } = {}, keyword = false) =>
    prep(
      `SELECT r.*, a.mentioned, a.rank, a.cited, a.cited_urls, a.competitors, a.sources, a.fan_out, a.named, a.sentiment,
         (SELECT COUNT(*) FROM ai_run q WHERE q.client = r.client AND q.kind = 'cycle' AND q.cycle_at = r.cycle_at AND q.status IN ('queued', 'posted') AND (COALESCE(q.prompt_kind, '') = 'keyword') = (COALESCE(r.prompt_kind, '') = 'keyword')) AS pending
       FROM ai_run r JOIN ai_answer a ON a.run_id = r.id
       WHERE r.client = ? AND r.status = 'done' AND r.done_at BETWEEN ? AND ? AND (? IS NULL OR r.platform = ?) AND (? IS NULL OR r.prompt_id = ?)
         AND ${keyword ? "r.prompt_kind = 'keyword'" : "COALESCE(r.prompt_kind, '') <> 'keyword'"} ORDER BY r.done_at, r.id`,
    )
      .all(String(client), from, to, platform, platform, promptId, promptId)
      .map((r) => ({
        ...(keyword ? { keyword: r.prompt_text } : {}),
        id: r.id,
        promptId: r.prompt_id,
        promptText: r.prompt_text,
        promptKind: r.prompt_kind,
        platform: r.platform,
        sample: r.sample,
        at: r.done_at,
        cycleAt: r.cycle_at,
        kind: r.kind,
        mentioned: !!r.mentioned,
        rank: r.rank,
        cited: !!r.cited,
        citedUrls: p(r.cited_urls, []),
        competitors: p(r.competitors, []),
        sources: p(r.sources, []),
        fanOut: p(r.fan_out, []),
        named: p(r.named, []),
        sentiment: r.sentiment ?? null,
        // Runs of this cycle are still queued or waiting for their answer: the cycle is half read.
        cyclePending: r.kind === "cycle" && r.pending > 0,
      }));

  // Keep unsuccessful and pending attempts separate from readable answers. Reporting can explain
  // missing evidence without turning a failed or empty reply into an answer without a mention.
  const readAttempts = (client, { from = 0, to = Date.now() + 1, platform = null, promptId = null } = {}, keyword = false) =>
    prep(
      `SELECT r.* FROM ai_run r
       WHERE r.client = ? AND r.status IN ('error', 'failed', 'unread', 'no-answer', 'queued', 'posted')
         AND COALESCE(r.done_at, r.posted_at, r.created_at) BETWEEN ? AND ?
         AND (? IS NULL OR r.platform = ?) AND (? IS NULL OR r.prompt_id = ?)
         AND ${keyword ? "r.prompt_kind = 'keyword'" : "COALESCE(r.prompt_kind, '') <> 'keyword'"}
       ORDER BY COALESCE(r.done_at, r.posted_at, r.created_at), r.id`,
    )
      .all(String(client), from, to, platform, platform, promptId, promptId)
      .map((r) => ({
        ...(keyword ? { keyword: r.prompt_text } : {}),
        id: r.id,
        promptId: r.prompt_id,
        promptText: r.prompt_text,
        promptKind: r.prompt_kind,
        platform: r.platform,
        sample: r.sample,
        at: r.done_at ?? r.posted_at ?? r.created_at,
        cycleAt: r.cycle_at,
        kind: r.kind,
        status: r.status,
        error: r.error,
        mentioned: false,
        rank: null,
        cited: false,
        citedUrls: [],
        competitors: [],
        sources: [],
        fanOut: [],
        named: [],
        sentiment: null,
      }));

  return {
    file,
    db,

    /** Insert planned runs as `queued`. Each is { id, client, promptId, promptText, promptKind, platform, sample, kind, cycleAt }. */
    addRuns(runs, now = Date.now()) {
      const ins = prep("INSERT OR IGNORE INTO ai_run (id, client, prompt_id, prompt_text, prompt_kind, platform, sample, kind, cycle_at, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued')");
      return tx(() => runs.reduce((n, r) => n + Number(ins.run(r.id, r.client, r.promptId, r.promptText, r.promptKind ?? null, r.platform, r.sample, r.kind, r.cycleAt, now).changes), 0));
    },

    /** Price-check runs still queued or waiting for their answer (any client: the prices are global). */
    pilotPending() {
      return prep("SELECT COUNT(*) AS n FROM ai_run WHERE kind = 'pilot' AND status IN ('queued', 'posted')").get().n;
    },

    queued(limit = 500) {
      return prep("SELECT * FROM ai_run WHERE status = 'queued' ORDER BY created_at, id LIMIT ?").all(limit).map(runOut);
    },
    /**
     * Runs waiting for their answer, oldest first. `fair`: one platform at a time in turn (each platform's oldest first), so a slow platform
     * (the LLM ones can take up to 72 h) cannot fill the whole read and starve the quick ones behind it.
     */
    posted(limit = 500, { fair = false } = {}) {
      if (!fair) return prep("SELECT * FROM ai_run WHERE status = 'posted' ORDER BY posted_at, id LIMIT ?").all(limit).map(runOut);
      return prep("SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY platform ORDER BY posted_at, id) AS turn FROM ai_run WHERE status = 'posted') ORDER BY turn, posted_at, id LIMIT ?").all(limit).map(runOut);
    },

    /**
     * Posting that failed as a whole (the request itself: a network error, HTTP 5xx, no funds): the runs stay queued and this says when that
     * platform is tried again. One record per platform, kept in the store so a restart does not forget it.
     */
    postFailure(platform) {
      return p(this.meta(`postFail:${platform}`), null);
    },
    setPostFailure(platform, rec) {
      this.setMeta(`postFail:${platform}`, JSON.stringify(rec));
    },
    clearPostFailure(platform) {
      prep("DELETE FROM ai_meta WHERE key = ?").run(`postFail:${platform}`);
    },
    /** Every platform whose posting is failing now: { platform, tries, error, since, at, retryAt }. */
    postFailures() {
      return prep("SELECT key, value FROM ai_meta WHERE key LIKE 'postFail:%'")
        .all()
        .map((r) => ({ platform: r.key.slice("postFail:".length), ...p(r.value, {}) }));
    },
    /** How many queued runs each client has on each platform (what a failing platform is holding back). */
    queuedCounts() {
      return prep("SELECT client, platform, COUNT(*) AS n FROM ai_run WHERE status = 'queued' GROUP BY client, platform").all().map((r) => ({ client: r.client, platform: r.platform, n: r.n }));
    },

    markPosted(id, { taskId, endpoint, locationMode, askedLocation, costUsd, model = null }, now = Date.now()) {
      prep("UPDATE ai_run SET status = 'posted', posted_at = ?, task_id = ?, endpoint = ?, location_mode = ?, asked_location = ?, cost_usd = ?, model = COALESCE(?, model), error = NULL WHERE id = ?").run(now, taskId, endpoint, locationMode ?? null, askedLocation ?? null, costUsd ?? null, model, id);
    },

    /** A run that could not be posted or read: kept, with why. */
    markError(id, message, now = Date.now()) {
      prep("UPDATE ai_run SET status = 'error', done_at = ?, error = ? WHERE id = ?").run(now, String(message).slice(0, 500), id);
    },

    /**
     * A reply that was empty or could not be read: kept as "no answer" (status 'no-answer', the reason in `error`). Not 'done', so the rates
     * ("named in N of M answers") leave it out instead of counting it as an answer without the client; not 'error', so it isn't bought again.
     */
    markNoAnswer(id, reason, { costUsd = null } = {}, now = Date.now()) {
      prep("UPDATE ai_run SET status = 'no-answer', done_at = ?, error = ?, cost_usd = COALESCE(?, cost_usd) WHERE id = ?").run(now, String(reason).slice(0, 500), costUsd, id);
    },

    /** Store an answer and finish its run: one transaction. */
    complete(id, { analysis, parsed, costUsd = null, costMeasured = false, checkUrl = null, model = null }, now = Date.now()) {
      tx(() => {
        const r = prep("SELECT status FROM ai_run WHERE id = ?").get(id);
        if (!r) throw new Error("no such run");
        prep("INSERT OR REPLACE INTO ai_answer (run_id, mentioned, rank, cited, cited_urls, competitors, sources, fan_out, named, snippet, markdown, search_results) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
          id,
          analysis.mentioned ? 1 : 0,
          analysis.rank ?? null,
          analysis.cited ? 1 : 0,
          j(analysis.citedUrls),
          j(analysis.competitors),
          j(parsed.sources),
          j(parsed.fanOut),
          j(analysis.named),
          analysis.snippet ?? null,
          parsed.text ?? "",
          j(parsed.searchResults ?? []),
        );
        prep("UPDATE ai_run SET status = 'done', done_at = ?, error = NULL, check_url = COALESCE(?, check_url), model = COALESCE(?, model), cost_usd = COALESCE(?, cost_usd), cost_measured = ? WHERE id = ?").run(now, checkUrl, model, costUsd, costMeasured ? 1 : 0, id);
      });
    },

    /** Every run of a client whose cycle time is in [from, to], any status, light columns only (no answers): the input of src/lib/ai/cycles.ts. */
    cycleRuns(client, { from = 0, to = Date.now() + 1 } = {}) {
      return prep("SELECT platform, cycle_at, kind, prompt_id, prompt_kind, status, created_at, done_at FROM ai_run WHERE client = ? AND cycle_at BETWEEN ? AND ? ORDER BY cycle_at, platform")
        .all(String(client), from, to)
        .map((r) => ({ platform: r.platform, cycleAt: r.cycle_at, kind: r.kind, promptId: r.prompt_id, promptKind: r.prompt_kind ?? null, status: r.status, createdAt: r.created_at, doneAt: r.done_at ?? null }));
    },

    /** Runs already stored for a client since a time (any status): what the planner needs to see what is missing. */
    existing(client, since) {
      return prep("SELECT prompt_id, platform, sample, kind, cycle_at, status FROM ai_run WHERE client = ? AND (cycle_at >= ? OR created_at >= ?)").all(String(client), since, since).map((r) => ({ promptId: r.prompt_id, platform: r.platform, sample: r.sample, kind: r.kind, cycleAt: r.cycle_at, status: r.status }));
    },

    /**
     * Finished runs of a client, as the metrics read them (oldest first). The runs of the client's PROMPTS only: a keyword run (prompt kind
     * "keyword", src/lib/ai/keywords.ts) is never part of a question number, so every existing reader is unchanged; `keywordRows` reads those.
     */
    rows(client, opts = {}) {
      return readRows(client, opts, false);
    },

    /** Finished runs of a client's KEYWORDS (each with the `keyword` it was asked), oldest first. */
    keywordRows(client, opts = {}) {
      return readRows(client, opts, true);
    },

    /** Stored non-readable question attempts for reports; never part of ordinary answer metrics. */
    questionAttempts(client, opts = {}) {
      return readAttempts(client, opts, false);
    },

    /** Stored non-readable keyword attempts for reports and the keyword board, never answer denominators. */
    keywordAttempts(client, opts = {}) {
      return readAttempts(client, opts, true);
    },

    /** One run with its whole answer (the answer drawer). */
    answer(id) {
      const r = prep("SELECT r.*, a.* FROM ai_run r LEFT JOIN ai_answer a ON a.run_id = r.id WHERE r.id = ?").get(String(id));
      if (!r) return null;
      return {
        ...runOut(r),
        answer: r.run_id
          ? { mentioned: !!r.mentioned, rank: r.rank, cited: !!r.cited, citedUrls: p(r.cited_urls, []), competitors: p(r.competitors, []), sources: p(r.sources, []), fanOut: p(r.fan_out, []), named: p(r.named, []), searchResults: p(r.search_results, []), sentiment: r.sentiment ?? null, snippet: r.snippet, markdown: r.markdown || null }
          : null,
      };
    },

    /** The runs of one prompt on one platform (newest first), with their answers: the samples side by side, and the history. */
    cell(client, promptId, platform, { limit = 60 } = {}) {
      return prep("SELECT id FROM ai_run WHERE client = ? AND prompt_id = ? AND platform = ? ORDER BY COALESCE(done_at, created_at) DESC, id DESC LIMIT ?")
        .all(String(client), promptId, platform, limit)
        .map((r) => this.answer(r.id));
    },

    /** Answers that name the client, have the sentence that does, and have not been read for sentiment yet (newest first). */
    needSentiment(limit = 40, since = 0, retryBefore = Number.MAX_SAFE_INTEGER, clients = null) {
      // An answer whose reading failed is not asked for again until `retryBefore` (a day after the failure), and never after two failures.
      // `clients`: only these clients' answers, chosen BEFORE the limit: clients with the sentiment switch off used to fill the newest 120
      // and the switched-on ones behind them were never reached.
      if (Array.isArray(clients) && !clients.length) return [];
      const only = Array.isArray(clients) ? ` AND r.client IN (${clients.map(() => "?").join(",")})` : "";
      return prep(
        `SELECT r.id AS run_id, r.client, a.snippet FROM ai_answer a JOIN ai_run r ON r.id = a.run_id
         WHERE r.status = 'done' AND COALESCE(r.prompt_kind, '') <> 'keyword' AND a.mentioned = 1 AND a.sentiment IS NULL AND a.snippet IS NOT NULL AND a.snippet <> '' AND r.done_at >= ?
           AND COALESCE(a.sentiment_tries, 0) < 2 AND (a.sentiment_try_at IS NULL OR a.sentiment_try_at <= ?)${only} ORDER BY r.done_at DESC LIMIT ?`,
      )
        .all(since, retryBefore, ...(Array.isArray(clients) ? clients.map(String) : []), limit)
        .map((r) => ({ runId: r.run_id, client: r.client, snippet: r.snippet }));
    },
    setSentiment(runId, value) {
      prep("UPDATE ai_answer SET sentiment = ? WHERE run_id = ?").run(value, runId);
    },
    /** A reading that failed: counted and timed; the second failure stores "unclear" so it is never sent again. */
    sentimentFailed(runId, at, max = 2) {
      prep("UPDATE ai_answer SET sentiment_tries = COALESCE(sentiment_tries, 0) + 1, sentiment_try_at = ? WHERE run_id = ?").run(at, runId);
      const n = prep("SELECT sentiment_tries AS n FROM ai_answer WHERE run_id = ?").get(runId)?.n ?? 0;
      if (n >= max) prep("UPDATE ai_answer SET sentiment = 'unclear' WHERE run_id = ? AND sentiment IS NULL").run(runId);
      return n;
    },

    /** A paid call that was sent, and whether it worked. */
    addAttempt({ client, kind, at, ok, error = null }) {
      prep("INSERT INTO ai_attempt (client, kind, at, ok, error) VALUES (?, ?, ?, ?, ?)").run(String(client), kind, at, ok ? 1 : 0, error ? String(error).slice(0, 300) : null);
    },
    /** How the last attempts of a kind went: when the newest was, and how many failed in a row since the last success. */
    attemptState(client, kind) {
      let fails = 0;
      let lastAt = null;
      let lastError = null;
      for (const r of prep("SELECT at, ok, error FROM ai_attempt WHERE client = ? AND kind = ? ORDER BY at DESC, id DESC LIMIT 20").all(String(client), kind)) {
        if (lastAt == null) lastAt = r.at;
        if (r.ok) break;
        if (fails === 0) lastError = r.error ?? null;
        fails++;
      }
      return { lastAt, failsInRow: fails, lastError };
    },

    /**
     * One LLM Mentions pull: its rows, kept as they were read. The scheduler stores a row the moment its call works with `complete: false`,
     * and the pull is not complete until `completeMentionPull` says every call worked: the 30-day wait counts complete pulls only (a pull whose second call failed used to set it
     * on the first call's rows, and the missing counts stayed missing for a month).
     */
    addMention({ client, pulledAt, platform, kind, target, total = null, items = [], costUsd = null, complete = true }) {
      prep("INSERT INTO ai_mention (client, pulled_at, platform, kind, target, total, items, cost_usd, complete) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(String(client), pulledAt, platform, kind, String(target), total, j(items), costUsd, complete ? 1 : 0);
    },
    completeMentionPull(client, pulledAt) {
      prep("UPDATE ai_mention SET complete = 1 WHERE client = ? AND pulled_at = ?").run(String(client), pulledAt);
    },
    /** When the client's discovery last COMPLETED (ms), or null. A pull that stopped part way is not it. */
    lastMentionPull(client) {
      return prep("SELECT MAX(pulled_at) AS at FROM ai_mention WHERE client = ? AND (complete IS NULL OR complete = 1)").get(String(client))?.at ?? null;
    },
    /** A pull that stopped part way and is newer than the last complete one: when it started and which calls it already has ("platform|kind|target"). */
    partialMentionPull(client) {
      const last = this.lastMentionPull(client) ?? -1;
      const at = prep("SELECT MAX(pulled_at) AS at FROM ai_mention WHERE client = ? AND complete = 0 AND pulled_at > ?").get(String(client), last)?.at ?? null;
      if (at == null) return null;
      const done = new Set(prep("SELECT platform, kind, target FROM ai_mention WHERE client = ? AND pulled_at = ?").all(String(client), at).map((r) => `${r.platform}|${r.kind}|${r.target}`));
      return { pulledAt: at, done };
    },
    /** The newest complete pull's rows (or, before any pull completed, what the newest partial one got: `partial` says so). */
    mentions(client) {
      const full = this.lastMentionPull(client);
      const part = full == null ? this.partialMentionPull(client) : null;
      const at = full ?? part?.pulledAt ?? null;
      if (at == null) return { pulledAt: null, rows: [], partial: false };
      const rows = prep("SELECT * FROM ai_mention WHERE client = ? AND pulled_at = ? ORDER BY id").all(String(client), at).map((r) => ({ platform: r.platform, kind: r.kind, target: r.target, total: r.total, items: p(r.items, []), costUsd: r.cost_usd }));
      return { pulledAt: at, rows, partial: full == null };
    },

    /** Runs of a client that are not finished, and the last error, for the status line. */
    status(client) {
      const c = { queued: 0, posted: 0, done: 0, error: 0, noAnswer: 0 };
      // 'no-answer' runs (paid; the provider answered but the reply could not be read) are their own count, not a key with a dash in it.
      for (const r of prep("SELECT status, COUNT(*) AS n FROM ai_run WHERE client = ? GROUP BY status").all(String(client))) c[r.status === "no-answer" ? "noAnswer" : r.status] = r.n;
      const last = prep("SELECT error, done_at FROM ai_run WHERE client = ? AND status = 'error' ORDER BY done_at DESC LIMIT 1").get(String(client));
      const newest = prep("SELECT MAX(done_at) AS at FROM ai_run WHERE client = ? AND status = 'done'").get(String(client));
      return { counts: c, lastError: last ? { error: last.error, at: last.done_at } : null, lastDoneAt: newest?.at ?? null };
    },

    /** Keyword runs of a client that are not finished, and the last error, for the Keywords tab's status line. */
    keywordStatus(client) {
      const c = { queued: 0, posted: 0, done: 0, error: 0, noAnswer: 0 };
      for (const r of prep("SELECT status, COUNT(*) AS n FROM ai_run WHERE client = ? AND prompt_kind = 'keyword' GROUP BY status").all(String(client))) c[r.status === "no-answer" ? "noAnswer" : r.status] = r.n;
      const last = prep("SELECT error, done_at FROM ai_run WHERE client = ? AND prompt_kind = 'keyword' AND status = 'error' ORDER BY done_at DESC LIMIT 1").get(String(client));
      const newest = prep("SELECT MAX(done_at) AS at FROM ai_run WHERE client = ? AND prompt_kind = 'keyword' AND status = 'done'").get(String(client));
      return { counts: c, lastError: last ? { error: last.error, at: last.done_at } : null, lastDoneAt: newest?.at ?? null };
    },

    /** Dollars spent (the providers' reported cost) by a client from a time on. */
    spent(client, since) {
      return prep("SELECT COALESCE(SUM(cost_usd), 0) AS usd, COUNT(*) AS n FROM ai_run WHERE client = ? AND posted_at >= ? AND status IN ('posted','done','no-answer')").get(String(client), since);
    },

    /** The average real cost of a run by platform, from runs whose cost the provider reported (the cost pilot and after). */
    measuredPrices() {
      const out = {};
      for (const r of prep("SELECT platform, AVG(cost_usd) AS usd, COUNT(*) AS n FROM ai_run WHERE cost_measured = 1 AND status = 'done' GROUP BY platform").all()) out[r.platform] = { usd: r.usd, runs: r.n };
      return out;
    },

    /** A small setting of the store itself (e.g. which matching rules the stored answers were read with). */
    meta(key) {
      return prep("SELECT value FROM ai_meta WHERE key = ?").get(String(key))?.value ?? null;
    },
    setMeta(key, value) {
      prep("INSERT OR REPLACE INTO ai_meta (key, value) VALUES (?, ?)").run(String(key), String(value));
    },

    /** Stored answers that still have their text (the newest cycles), as an answer can be re-read: for re-scoring after the matching rules change. */
    answersToReread() {
      return prep("SELECT r.id, r.client, a.markdown, a.sources, a.search_results, a.fan_out, a.named FROM ai_run r JOIN ai_answer a ON a.run_id = r.id WHERE r.status = 'done' AND a.markdown <> ''")
        .all()
        .map((r) => ({ id: r.id, client: r.client, markdown: r.markdown, sources: p(r.sources, []), searchResults: p(r.search_results, []), fanOut: p(r.fan_out, []), named: p(r.named, []) }));
    },

    /** Replace what an answer was read to say (who it names, in what rank, whose pages it cites); the answer itself is not touched. */
    updateAnalysis(id, analysis) {
      prep("UPDATE ai_answer SET mentioned = ?, rank = ?, cited = ?, cited_urls = ?, competitors = ?, named = ?, snippet = ? WHERE run_id = ?").run(
        analysis.mentioned ? 1 : 0,
        analysis.rank ?? null,
        analysis.cited ? 1 : 0,
        j(analysis.citedUrls),
        j(analysis.competitors),
        j(analysis.named),
        analysis.snippet ?? null,
        id,
      );
    },

    /**
     * Keep the full answer text for `keepMonths` months (13); older answers keep their extracted fields and snippet. A client's FIRST round
     * (its earliest cycle: the baseline) keeps its text for good, so "where we started" can always be shown word for word.
     */
    trimMarkdown(keepMonths = 13, now = Date.now()) {
      const cutoff = (() => {
        const d = new Date(now);
        d.setUTCMonth(d.getUTCMonth() - keepMonths);
        return d.getTime();
      })();
      let freed = 0;
      for (const { client } of prep("SELECT DISTINCT client FROM ai_run").all()) {
        const first = prep("SELECT MIN(cycle_at) AS at FROM ai_run WHERE client = ? AND kind = 'cycle'").get(client)?.at ?? null;
        freed += Number(
          prep(
            "UPDATE ai_answer SET markdown = '' WHERE markdown <> '' AND run_id IN (SELECT id FROM ai_run WHERE client = ? AND COALESCE(done_at, created_at) < ? AND NOT (kind = 'cycle' AND cycle_at = ?))",
          ).run(client, cutoff, first ?? -1).changes,
        );
      }
      return freed;
    },

    stats() {
      const r = prep("SELECT COUNT(*) AS n FROM ai_run").get();
      let bytes = null;
      try {
        bytes = fs.statSync(file).size;
      } catch {
        /* in memory */
      }
      return { runs: r.n, bytes };
    },

    close: () => db.close(),
  };
}
