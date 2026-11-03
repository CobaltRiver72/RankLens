// ---------------------------------------------------------------------------
// The DataForSEO spend ledger (docs/PROMPT-SPEND-LEDGER.md): every paid call, what RankLens expected it to cost, what DataForSEO charged,
// who asked for it, and the account balance read before and after each run.
//
// It lives in the cost store's own SQLite file (STATE_DIR/costs/costs.sqlite), so it is kept for good like the other stores and is in the
// daily off-server backup with no extra wiring.
//
//   dfs_call     one row per task of a paid call (a task_post of 100 keywords is 100 rows): when, client, feature, who asked, what, expected, charged, status, run
//   dfs_run      one row per RUN (a scheduler pass, a button, an MCP tool, an AI pass): the balance before and after, and what it charged
//   dfs_balance  every balance reading (hourly snapshots and the two of each run): a rise is a top-up, a fall beyond what RankLens charged is unexplained
//   dfs_meta     small facts: the day the ledger began, the LinkMap spend-report switch
//
// A failed ledger write never fails the DataForSEO call (server/dfsClient.mjs catches, logs and moves on). Nothing here makes a paid call: the
// balance is DataForSEO's free `user_data` read, injected as `readBalance`.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import * as P from "../src/lib/dataforseo/prices.ts";
import { platformOf } from "../src/lib/ai/platforms.ts";
import { DFS_KEYWORD_USD, DFS_TASK_USD } from "../src/lib/difficulty/difficulty.ts";
import { setSpendHooks } from "./dfsClient.mjs";
import { AGENCY, FEATURE_NAME, PLAN_FEATURES, balanceIntervals, callStatus, isShared, monthOf, overExpected, round6, runFlags } from "../src/lib/spend/ledger.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS dfs_call (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  month TEXT NOT NULL,
  client TEXT NOT NULL,
  feature TEXT NOT NULL,
  action TEXT,
  endpoint TEXT NOT NULL,
  queue TEXT NOT NULL DEFAULT '',
  task_id TEXT,
  what TEXT NOT NULL DEFAULT '',
  depth INTEGER,
  source TEXT NOT NULL,
  source_detail TEXT,
  expected REAL,
  estimate INTEGER NOT NULL DEFAULT 0,
  charged REAL NOT NULL,
  status TEXT NOT NULL,
  run_id TEXT,
  over INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS dfs_call_at ON dfs_call (at);
CREATE INDEX IF NOT EXISTS dfs_call_month ON dfs_call (month, client);
CREATE INDEX IF NOT EXISTS dfs_call_run ON dfs_call (run_id);
CREATE INDEX IF NOT EXISTS dfs_call_task ON dfs_call (task_id);
CREATE UNIQUE INDEX IF NOT EXISTS dfs_call_reported ON dfs_call (task_id) WHERE source = 'linkmap-reported' AND task_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS dfs_run (
  id TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  client TEXT NOT NULL,
  feature TEXT NOT NULL DEFAULT '',
  action TEXT,
  source TEXT NOT NULL,
  source_detail TEXT,
  label TEXT NOT NULL,
  balance_before REAL,
  balance_before_at INTEGER,
  balance_after REAL,
  balance_after_at INTEGER,
  shared INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  expected REAL NOT NULL DEFAULT 0,
  charged REAL NOT NULL DEFAULT 0,
  expected_judged REAL NOT NULL DEFAULT 0,
  charged_judged REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS dfs_run_started ON dfs_run (started_at);
CREATE TABLE IF NOT EXISTS dfs_balance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  balance REAL NOT NULL,
  kind TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS dfs_balance_at ON dfs_balance (at);
CREATE TABLE IF NOT EXISTS dfs_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

// --- what was asked, what it should cost -----------------------------------------------------------------------------------

/** The feature an endpoint (and its request) belongs to, when the caller said nothing. */
export function featureOfCall(p, rt) {
  const kw = typeof rt?.keyword === "string" ? rt.keyword : "";
  // The AI pass's own Overview tasks carry a `tag` (the run id); a rank check that also asks for the Overview (+$0.0006, a computer check of a
  // keyword that shows a box) has none, and stays a Google check: it is still one rank check, in the cost screens and the plan comparison.
  if (/\/serp\/google\/organic\//.test(p)) return rt?.load_async_ai_overview && rt?.tag ? "ai-overview" : /^site:/i.test(kw) ? "index-check" : "google-check";
  if (/\/serp\/google\/maps\//.test(p)) return "map-pack";
  if (/\/serp\/google\/local_finder\//.test(p)) return "local-finder";
  if (/\/serp\/google\/ai_mode\//.test(p) || /\/serp\/bing\/organic\//.test(p)) return "ai-questions";
  if (/\/ai_optimization\/(chat_gpt|gemini)\/llm_scraper\//.test(p) || /\/llm_responses\//.test(p)) return "ai-questions";
  if (/\/llm_mentions\//.test(p)) return "ai-mentions";
  if (/\/serp\/screenshot/.test(p)) return "screenshots";
  if (/\/business_data\/google\/(my_business_info|reviews|my_business_updates|extended_reviews)\//.test(p)) return "gbp-read";
  if (/\/business_data\/business_listings\//.test(p)) return "shops-nearby";
  if (/\/keywords_data\//.test(p)) return "volumes";
  if (/\/backlinks\//.test(p)) return "backlinks-pull";
  if (/\/dataforseo_labs\/google\/bulk_keyword_difficulty\//.test(p)) return "keyword-difficulty";
  return "other";
}

/** What was asked, in a few words. */
export function whatOf(rt) {
  if (!rt || typeof rt !== "object") return "";
  if (typeof rt.keyword === "string") return text(rt.keyword, 200);
  if (typeof rt.user_prompt === "string") return text(rt.user_prompt, 200);
  if (typeof rt.task_id === "string") return `screenshot of task ${rt.task_id}`;
  if (Array.isArray(rt.keywords)) return `${rt.keywords.length} keyword${rt.keywords.length === 1 ? "" : "s"}${rt.location_code ? ` · location ${rt.location_code}` : ""}`;
  if (typeof rt.target === "string") return text(`${rt.target}${rt.offset ? ` · from row ${rt.offset}` : ""}`, 200);
  if (Array.isArray(rt.target)) return text(rt.target.map((t) => t?.domain ?? t?.keyword ?? "").filter(Boolean).join(", "), 200);
  if (Array.isArray(rt.categories)) return text(`shops in ${rt.categories.length} categor${rt.categories.length === 1 ? "y" : "ies"}${rt.location_coordinate ? ` near ${rt.location_coordinate}` : ""}`, 200);
  return "";
}

/** RankLens's own price for one task, or null when it has none. `estimate` is true when the figure is a guess (tokens pass through). */
export function expectedFor(p, rt, queue) {
  const q = queue === "live" ? "live" : queue === "priority" ? "priority" : "standard";
  const depth = num(rt?.depth);
  if (/\/serp\/google\/organic\//.test(p)) return { usd: P.usd(P.organicCost(depth ?? 10, q) + (rt?.load_async_ai_overview ? P.AI_OVERVIEW_EXTRA : 0)), estimate: false };
  if (/\/serp\/google\/maps\//.test(p)) return { usd: P.mapsCost(depth ?? 100, q), estimate: false };
  if (/\/serp\/google\/local_finder\//.test(p)) return { usd: P.localFinderCost(depth ?? 20, q), estimate: false };
  if (/\/serp\/google\/ai_mode\//.test(p)) return { usd: P.AI_MODE_PER_RUN[q], estimate: false };
  if (/\/serp\/bing\/organic\//.test(p)) return { usd: P.BING_COPILOT_PER_RUN, estimate: false };
  if (/\/ai_optimization\/(chat_gpt|gemini)\/llm_scraper\//.test(p)) return { usd: P.LLM_SCRAPER_PER_PROMPT[q], estimate: false };
  const llm = /\/ai_optimization\/(claude|perplexity)\/llm_responses\//.exec(p);
  if (llm) return { usd: q === "live" ? P.LLM_RESPONSES_BASE.live : (platformOf(llm[1])?.usd ?? P.LLM_RESPONSES_BASE.standard), estimate: true };
  if (/\/llm_mentions\//.test(p)) return { usd: P.usd(P.LLM_MENTIONS.perRequest + P.LLM_MENTIONS.perRow * (num(rt?.limit) ?? num(rt?.items_list_limit) ?? 0)), estimate: false };
  if (/\/serp\/screenshot/.test(p)) return { usd: P.SCREENSHOT, estimate: false };
  if (/\/business_data\/google\/my_business_info\//.test(p)) return { usd: P.BUSINESS_DATA.myBusinessInfo[q === "live" ? "live" : "standard"], estimate: false };
  if (/\/business_data\/google\/reviews\//.test(p)) return { usd: P.reviewsCost(depth ?? 20), estimate: false };
  if (/\/business_data\/google\/my_business_updates\//.test(p)) return { usd: P.postsCost(depth ?? 10), estimate: false };
  if (/\/business_data\/google\/extended_reviews\//.test(p)) return { usd: P.usd(Math.ceil((depth ?? 20) / 20) * P.BUSINESS_DATA.extendedReviewsPer20), estimate: false };
  if (/\/business_data\/business_listings\/search\//.test(p)) return { usd: P.listingsSearchCost(num(rt?.limit) ?? 100), estimate: false };
  if (/\/keywords_data\/google_ads\/search_volume\//.test(p)) return { usd: P.KEYWORDS_DATA.perTask, estimate: false };
  if (/\/dataforseo_labs\/google\/bulk_keyword_difficulty\//.test(p)) return { usd: P.usd(DFS_TASK_USD + (Array.isArray(rt?.keywords) ? rt.keywords.length : 0) * DFS_KEYWORD_USD), estimate: false };
  return null;
}

const queueOf = (p, rt) => (/\/live(\/|$)/.test(p) ? "live" : rt?.priority === 2 ? "priority" : /task_post$/.test(p) ? "standard" : "");

const safePath = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url);
  }
};

const makeId = () => `dc_${crypto.randomBytes(8).toString("hex")}`;

/**
 * @param {import("node:sqlite").DatabaseSync} db the cost store's database
 * @param {{ now?: () => number, readBalance?: () => Promise<number | null>, log?: Console }} o
 */
export function openSpendLedger(db, { now = Date.now, readBalance = async () => null, log = console } = {}) {
  db.exec(SCHEMA);
  // The device a task was posted for ("desktop" / "mobile"; null when the call has none): a check bought and never stored is filed on the
  // device it was bought for (rankScheduler recoverPaid). Rows from before this column have none.
  if (!db.prepare("PRAGMA table_info(dfs_call)").all().some((c) => c.name === "device")) db.exec("ALTER TABLE dfs_call ADD COLUMN device TEXT");
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };
  const meta = (key, dflt = null) => prep("SELECT value FROM dfs_meta WHERE key = ?").get(key)?.value ?? dflt;
  const setMeta = (key, value) => void prep("INSERT INTO dfs_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
  if (!meta("started_at")) setMeta("started_at", now());

  let readFn = readBalance;
  /** The open runs (in memory): the ledger is told when each begins and ends. */
  const open = new Map();
  let lastBalance = null; // { at, balance }
  let lastChargeAt = 0;
  let chain = Promise.resolve();
  // A task that failed in this run is "retried" when the same thing is asked again and works.
  const failedKeys = new Map();

  // --- the balance -------------------------------------------------------------------------------------------------------------
  /**
   * The balance now. A reading is reused for 20 seconds as long as nothing was charged since it (the balance cannot have moved by RankLens);
   * otherwise DataForSEO's free `user_data` is read. Readings are serialised, and every real one is logged.
   */
  function balanceNow(kind = "run") {
    const t = now();
    if (lastBalance && t - lastBalance.at < 20_000 && lastChargeAt < lastBalance.at) return Promise.resolve(lastBalance);
    const job = chain.then(async () => {
      const t2 = now();
      if (lastBalance && t2 - lastBalance.at < 20_000 && lastChargeAt < lastBalance.at) return lastBalance;
      let b = null;
      try {
        b = num(await readFn());
      } catch (e) {
        log.warn?.(`[spend] the balance could not be read: ${e?.message || e}`);
      }
      if (b == null) return null;
      lastBalance = { at: now(), balance: b };
      try {
        prep("INSERT INTO dfs_balance (at, balance, kind) VALUES (?, ?, ?)").run(lastBalance.at, b, kind);
      } catch (e) {
        log.warn?.(`[spend] a balance reading could not be kept: ${e?.message || e}`);
      }
      return lastBalance;
    });
    chain = job.catch(() => {});
    return job;
  }

  // --- recording a call --------------------------------------------------------------------------------------------------------
  const insertRow = () =>
    prep(
      "INSERT OR IGNORE INTO dfs_call (id, at, month, client, feature, action, endpoint, queue, task_id, what, depth, source, source_detail, expected, estimate, charged, status, run_id, over, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );

  function writeRow(r) {
    const over = overExpected(r.charged, r.expected, r.estimate) ? 1 : 0;
    insertRow().run(r.id ?? makeId(), r.at, monthOf(r.at), r.client, r.feature, r.action ?? null, r.endpoint, r.queue ?? "", r.taskId ?? null, r.what ?? "", r.depth ?? null, r.source, r.sourceDetail ?? null, r.expected ?? null, r.estimate ? 1 : 0, r.charged, r.status, r.runId ?? null, over, r.device ?? null);
    if (r.charged > 0) lastChargeAt = Math.max(lastChargeAt, r.at);
  }

  /** The ctx fields every row of a call shares. */
  const ctxFields = (ctx) => ({ action: ctx.action ?? null, source: ctx.source || "schedule", sourceDetail: ctx.sourceDetail ?? null, runId: ctx.runId ?? null });

  function record(call) {
    const ctx = call.ctx ?? {};
    const p = safePath(call.url);
    const at = now();
    if (call.method === "GET") return recordReadBack(call, p, ctx, at);
    const reqTasks = Array.isArray(call.requestBody) ? call.requestBody : call.requestBody && typeof call.requestBody === "object" ? [call.requestBody] : [];
    const json = call.json && typeof call.json === "object" ? call.json : null;
    const tasks = Array.isArray(json?.tasks) ? json.tasks : [];
    const topFail = typeof json?.status_code === "number" && json.status_code >= 40000;
    const n = Math.max(reqTasks.length, tasks.length, 1);
    const topCost = num(json?.cost);
    db.exec("BEGIN");
    try {
      for (let i = 0; i < n; i++) {
        const rt = reqTasks[i] ?? null;
        const t = tasks[i] ?? null;
        const per = ctx.tasks?.[i] ?? null;
        const answered = !call.error && !topFail && !!t && typeof t.status_code === "number" && (t.status_code < 40000 || t.status_code === 40102);
        let charged = num(t?.cost) ?? 0;
        if (!t && n === 1 && topCost && topCost > 0) charged = topCost;
        const queue = queueOf(p, rt);
        const exp = Array.isArray(call.expected) ? num(call.expected[i]) : num(call.expected);
        const computed = exp != null ? { usd: exp, estimate: !!call.estimate } : expectedFor(p, rt, queue);
        const what = per?.what ?? whatOf(rt);
        const client = per?.client ?? ctx.client ?? AGENCY;
        const feature = per?.feature ?? ctx.feature ?? featureOfCall(p, rt);
        const key = `${ctx.runId ?? ""}|${p}|${what}`;
        const retried = answered && failedKeys.has(key);
        if (!answered) failedKeys.set(key, at);
        else failedKeys.delete(key);
        writeRow({
          at,
          client,
          feature,
          endpoint: p,
          queue,
          taskId: t?.id != null ? String(t.id) : null,
          what,
          depth: num(rt?.depth) ?? num(rt?.limit) ?? num(rt?.items_list_limit),
          device: rt?.device === "mobile" || rt?.device === "desktop" ? rt.device : null,
          expected: computed ? computed.usd : null,
          estimate: !!computed?.estimate,
          charged: round6(charged),
          status: callStatus({ ok: answered, charged, retried }),
          ...ctxFields(ctx),
        });
      }
      db.exec("COMMIT");
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* nothing open */
      }
      throw e;
    }
    // forget old failures
    if (failedKeys.size > 500) for (const [k, t0] of failedKeys) if (at - t0 > 3_600_000) failedKeys.delete(k);
    return undefined;
  }

  /**
   * An LLM Responses task is charged for its tokens when it is read back: the post's row carries the base fee, the answer carries the whole
   * charge (`money_spent`, or the task's `cost`). What is not yet on the ledger for that task id goes on as one more row.
   */
  function recordReadBack(call, p, ctx, at) {
    const t = Array.isArray(call.json?.tasks) ? call.json.tasks[0] : null;
    if (!t || t.status_code !== 20000) return undefined;
    const r0 = Array.isArray(t.result) ? t.result[0] : null;
    const total = num(r0?.money_spent) ?? num(t.cost);
    const id = t.id != null ? String(t.id) : null;
    if (!id || !(total > 0)) return undefined;
    const have = prep("SELECT COALESCE(SUM(charged), 0) AS c, MAX(client) AS client, MAX(feature) AS feature, MAX(what) AS what, MAX(source) AS source, MAX(source_detail) AS sd, MAX(run_id) AS run_id FROM dfs_call WHERE task_id = ?").get(id);
    const extra = round6(total - (have?.c ?? 0));
    if (extra <= 1e-6) return undefined;
    writeRow({
      at,
      client: have?.client ?? ctx.client ?? AGENCY,
      feature: have?.feature ?? ctx.feature ?? "ai-questions",
      endpoint: p,
      queue: "",
      taskId: id,
      what: have?.what ?? "",
      depth: null,
      expected: null,
      estimate: false,
      charged: extra,
      status: "ok",
      action: ctx.action ?? null,
      source: have?.source ?? ctx.source ?? "schedule",
      sourceDetail: have?.sd ?? ctx.sourceDetail ?? null,
      runId: have?.run_id ?? ctx.runId ?? null,
    });
    return undefined;
  }

  // --- runs ----------------------------------------------------------------------------------------------------------------
  const runLabel = (ctx) => text(ctx.label, 120) || text(ctx.action, 120) || "Run";

  function beginRun(ctx) {
    const run = { id: `dr_${crypto.randomBytes(8).toString("hex")}`, startedAt: now(), ctx: { ...ctx }, began: null, before: null };
    open.set(run.id, run);
    return run;
  }

  /** Just before a run's first paid call: the balance, once, and the run's row. */
  function beforeCall(ctx) {
    const run = ctx?.runId ? open.get(ctx.runId) : null;
    if (!run) return undefined;
    run.began ??= (async () => {
      run.before = await balanceNow("run-start");
      try {
        prep(
          "INSERT INTO dfs_run (id, started_at, client, feature, action, source, source_detail, label, balance_before, balance_before_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(run.id, run.startedAt, run.ctx.client ?? AGENCY, run.ctx.feature ?? "", run.ctx.action ?? null, run.ctx.source || "schedule", run.ctx.sourceDetail ?? null, runLabel(run.ctx), run.before?.balance ?? null, run.before?.at ?? null);
      } catch (e) {
        log.warn?.(`[spend] a run could not be kept: ${e?.message || e}`);
      }
    })();
    return run.began;
  }

  async function endRun(run) {
    open.delete(run.id);
    if (!run.began) return; // nothing was bought: no row, no balance reads
    await run.began;
    const after = await balanceNow("run-end");
    const sums = prep(
      "SELECT COUNT(*) AS calls, COALESCE(SUM(COALESCE(expected, 0)), 0) AS expected, COALESCE(SUM(charged), 0) AS charged, COALESCE(SUM(CASE WHEN estimate = 0 AND expected IS NOT NULL THEN expected END), 0) AS ej, COALESCE(SUM(CASE WHEN estimate = 0 AND expected IS NOT NULL THEN charged END), 0) AS cj FROM dfs_call WHERE run_id = ?",
    ).get(run.id);
    const window = run.before && after ? { from: run.before.at, to: after.at } : null;
    const shared = window
      ? isShared(
          run.id,
          window,
          prep("SELECT at, run_id AS runId, charged FROM dfs_call WHERE at >= ? AND at <= ? AND charged > 0").all(window.from, window.to),
        )
      : false;
    prep("UPDATE dfs_run SET ended_at = ?, balance_after = ?, balance_after_at = ?, shared = ?, calls = ?, expected = ?, charged = ?, expected_judged = ?, charged_judged = ? WHERE id = ?").run(
      now(), after?.balance ?? null, after?.at ?? null, shared ? 1 : 0, sums.calls, round6(sums.expected), round6(sums.charged), round6(sums.ej), round6(sums.cj), run.id,
    );
  }

  // --- reading ---------------------------------------------------------------------------------------------------------------
  const rowOut = (r) => ({
    id: r.id,
    at: r.at,
    client: r.client,
    feature: r.feature,
    action: r.action ?? null,
    endpoint: r.endpoint,
    queue: r.queue ?? "",
    taskId: r.task_id ?? null,
    what: r.what ?? "",
    depth: r.depth ?? null,
    source: r.source,
    sourceDetail: r.source_detail ?? null,
    expected: r.expected ?? null,
    estimate: !!r.estimate,
    charged: r.charged,
    status: r.status,
    runId: r.run_id ?? null,
    device: r.device ?? null,
  });
  const runOut = (r) => {
    const run = {
      id: r.id,
      startedAt: r.started_at,
      endedAt: r.ended_at ?? null,
      client: r.client,
      feature: r.feature,
      action: r.action ?? null,
      source: r.source,
      sourceDetail: r.source_detail ?? null,
      label: r.label,
      balanceBefore: r.balance_before ?? null,
      balanceAfter: r.balance_after ?? null,
      balanceBeforeAt: r.balance_before_at ?? null,
      balanceAfterAt: r.balance_after_at ?? null,
      shared: !!r.shared,
      calls: r.calls,
      expected: r.expected,
      charged: r.charged,
      expectedJudged: r.expected_judged,
      chargedJudged: r.charged_judged,
    };
    return { ...run, flags: runFlags(run) };
  };

  function where(f = {}) {
    const w = [];
    const a = [];
    if (f.from != null) (w.push("at >= ?"), a.push(f.from));
    if (f.to != null) (w.push("at < ?"), a.push(f.to));
    if (f.month) (w.push("month = ?"), a.push(f.month));
    if (f.client) (w.push("client = ?"), a.push(f.client));
    if (f.feature) (w.push("feature = ?"), a.push(f.feature));
    if (f.source) (w.push("source = ?"), a.push(f.source));
    if (f.sourceDetail) (w.push("source_detail = ?"), a.push(f.sourceDetail));
    if (f.status) (w.push("status = ?"), a.push(f.status));
    if (f.runId) (w.push("run_id = ?"), a.push(f.runId));
    if (f.flaggedOnly) w.push("over = 1");
    if (f.q) (w.push("(what LIKE ? OR task_id = ?)"), a.push(`%${String(f.q).replace(/[%_]/g, "")}%`, String(f.q)));
    return { sql: w.length ? `WHERE ${w.join(" AND ")}` : "", args: a };
  }

  const api = {
    /** The hooks server/dfsClient.mjs calls. */
    hooks: () => ({ record, beforeCall, beginRun, endRun }),
    /** Plug the ledger into the DataForSEO wrapper. */
    install() {
      setSpendHooks(api.hooks());
    },
    setBalanceReader(fn) {
      readFn = fn;
    },
    balanceNow,
    /** The latest balance reading kept (not a new read). */
    lastKnownBalance() {
      const r = prep("SELECT at, balance FROM dfs_balance ORDER BY at DESC, id DESC LIMIT 1").get();
      return r ? { at: r.at, balance: r.balance } : null;
    },
    startedAt: () => Number(meta("started_at")) || null,
    meta,
    setMeta,
    /** The LinkMap spend-report switch (contract §17, proposed): OFF until LinkMap agrees. */
    linkmapReportOn: () => meta("linkmap_report") === "1",
    setLinkmapReport(on) {
      setMeta("linkmap_report", on ? "1" : "0");
    },

    /** Take an hourly snapshot now (and every hour from `start`). Never throws. */
    async snapshot() {
      try {
        // A reading taken for a run a moment ago is a snapshot too; otherwise read.
        const b = await balanceNow("snapshot");
        return b;
      } catch {
        return null;
      }
    },
    startSnapshots(everyMs = 3_600_000, firstMs = 60_000) {
      const tick = () => void api.snapshot();
      const first = setTimeout(tick, firstMs);
      const timer = setInterval(tick, everyMs);
      first.unref?.();
      timer.unref?.();
      return () => {
        clearTimeout(first);
        clearInterval(timer);
      };
    },

    rows(f = {}) {
      const { sql, args } = where(f);
      const total = prep(`SELECT COUNT(*) AS n, COALESCE(SUM(charged), 0) AS charged, COALESCE(SUM(COALESCE(expected, 0)), 0) AS expected FROM dfs_call ${sql}`).get(...args);
      const limit = Math.min(5000, Math.max(1, Math.floor(f.limit ?? 200)));
      const offset = Math.max(0, Math.floor(f.offset ?? 0));
      const rows = db.prepare(`SELECT * FROM dfs_call ${sql} ORDER BY at ${f.order === "asc" ? "ASC" : "DESC"}, id LIMIT ? OFFSET ?`).all(...args, limit, offset).map(rowOut);
      return { total: total.n, charged: round6(total.charged), expected: round6(total.expected), rows };
    },
    /** Every row matching, for the CSV export (capped). */
    allRows(f = {}, cap = 100_000) {
      const { sql, args } = where(f);
      return db.prepare(`SELECT * FROM dfs_call ${sql} ORDER BY at DESC, id LIMIT ?`).all(...args, cap).map(rowOut);
    },
    /** One month's calls added up per client, in SQL. */
    agg(month) {
      const out = {};
      const planList = PLAN_FEATURES.map((f) => `'${f}'`).join(",");
      for (const r of db
        .prepare(
          `SELECT client, COUNT(*) AS calls, COALESCE(SUM(COALESCE(expected, 0)), 0) AS expected, COALESCE(SUM(charged), 0) AS charged, COALESCE(SUM(over), 0) AS flagged,
                  COALESCE(SUM(CASE WHEN over = 1 THEN charged - COALESCE(expected, 0) END), 0) AS over,
                  COALESCE(SUM(CASE WHEN feature IN (${planList}) THEN charged END), 0) AS planned,
                  COALESCE(SUM(CASE WHEN feature = 'volumes' THEN charged END), 0) AS volumes
           FROM dfs_call WHERE month = ? GROUP BY client`,
        )
        .all(month)) {
        out[r.client] = { calls: r.calls, expected: round6(r.expected), charged: round6(r.charged), flagged: r.flagged, over: round6(r.over), planned: round6(r.planned), volumes: round6(r.volumes) };
      }
      return out;
    },
    /** A month by client and feature (and, with `source`, by who asked). */
    groups(month, by) {
      const cols = { client: "client", feature: "feature", source: "source", clientFeature: "client, feature", clientSource: "client, source", featureSource: "feature, source", sourceDetail: "source, source_detail" }[by];
      if (!cols) throw new Error("by must be client, feature, source, clientFeature, clientSource or featureSource");
      return db
        .prepare(
          `SELECT ${cols}, COUNT(*) AS calls, COALESCE(SUM(COALESCE(expected, 0)), 0) AS expected, COALESCE(SUM(charged), 0) AS charged, COALESCE(SUM(over), 0) AS flagged,
                  COALESCE(SUM(CASE WHEN over = 1 THEN charged - COALESCE(expected, 0) END), 0) AS over
           FROM dfs_call WHERE month = ? GROUP BY ${cols} ORDER BY charged DESC`,
        )
        .all(month)
        .map((r) => ({ ...r, expected: round6(r.expected), charged: round6(r.charged), over: round6(r.over) }));
    },
    /** What was charged between two moments, by month, client and feature: the Costs report's "charged" figures. */
    chargedItems(fromMs, toMs) {
      return db
        .prepare("SELECT month, client, feature, COUNT(*) AS calls, SUM(charged) AS charged, SUM(COALESCE(expected, 0)) AS expected FROM dfs_call WHERE at >= ? AND at < ? AND (charged > 0 OR expected > 0) GROUP BY month, client, feature")
        .all(fromMs, toMs)
        .map((r) => ({ ...r, charged: round6(r.charged), expected: round6(r.expected) }));
    },
    runs(f = {}) {
      const w = [];
      const a = [];
      if (f.from != null) (w.push("started_at >= ?"), a.push(f.from));
      if (f.to != null) (w.push("started_at < ?"), a.push(f.to));
      if (f.client) (w.push("client = ?"), a.push(f.client));
      if (f.source) (w.push("source = ?"), a.push(f.source));
      if (f.id) (w.push("id = ?"), a.push(f.id));
      const limit = Math.min(2000, Math.max(1, Math.floor(f.limit ?? 200)));
      let runs = db.prepare(`SELECT * FROM dfs_run ${w.length ? `WHERE ${w.join(" AND ")}` : ""} ORDER BY started_at DESC LIMIT ?`).all(...a, limit).map(runOut);
      if (f.flaggedOnly) runs = runs.filter((r) => r.flags.overExpected || r.flags.dropOverCharged);
      return runs;
    },
    /** What open runs have bought so far (dfs_run keeps calls and charged only once a run ends): per run id, its calls, what they charged, and the last call's time. */
    openProgress(ids) {
      const out = new Map();
      const q = prep("SELECT COUNT(*) AS calls, COALESCE(SUM(charged), 0) AS charged, MAX(at) AS lastAt FROM dfs_call WHERE run_id = ?");
      for (const id of ids) out.set(id, q.get(id));
      return out;
    },
    /** The balance readings between two moments, and the one before. */
    balances(fromMs, toMs) {
      const before = prep("SELECT at, balance FROM dfs_balance WHERE at < ? ORDER BY at DESC, id DESC LIMIT 1").get(fromMs);
      const inside = prep("SELECT at, balance FROM dfs_balance WHERE at >= ? AND at < ? ORDER BY at, id").all(fromMs, toMs);
      return [...(before ? [before] : []), ...inside].map((r) => ({ at: r.at, balance: r.balance }));
    },
    /** Top-ups, drops and unexplained between two moments. */
    intervals(fromMs, toMs) {
      const points = api.balances(fromMs, toMs);
      if (points.length < 2) return [];
      const charges = prep("SELECT at, charged FROM dfs_call WHERE at > ? AND at < ? AND charged > 0 ORDER BY at").all(points[0].at, toMs);
      return balanceIntervals(points, charges);
    },

    /**
     * LinkMap's own DataForSEO calls, as it reports them (contract §17, proposed). One row per task id, once: a task reported again is
     * counted already. Returns what was taken and what was already there.
     */
    reportExternal(items, { jobId = null } = {}) {
      let accepted = 0;
      let duplicates = 0;
      const rejected = [];
      const t0 = now();
      db.exec("BEGIN");
      try {
        items.forEach((it, i) => {
          const taskId = text(it?.taskId, 120);
          const charged = num(it?.charged);
          const at = typeof it?.at === "number" ? it.at : Date.parse(String(it?.at ?? ""));
          if (!taskId) return void rejected.push({ index: i, reason: "taskId is required" });
          if (charged == null || charged < 0 || charged > 1000) return void rejected.push({ index: i, taskId, reason: "charged must be a number from 0 to 1000" });
          if (!Number.isFinite(at) || at > t0 + 5 * 60_000 || at < t0 - 400 * 86_400_000) return void rejected.push({ index: i, taskId, reason: "at must be a time in the last year" });
          const endpoint = text(it?.endpoint, 200) || "(not given)";
          const feature = typeof it?.feature === "string" && FEATURE_NAME[it.feature] ? it.feature : featureOfCall(endpoint, null);
          const res = insertRow().run(makeId(), at, monthOf(at), text(it?.client, 120) || AGENCY, feature, null, endpoint, "", taskId, text(it?.what, 200), num(it?.depth), "linkmap-reported", text(it?.jobId ?? jobId, 120) || null, null, 0, round6(charged), "ok", null, 0);
          if (res.changes) accepted++;
          else duplicates++;
        });
        db.exec("COMMIT");
      } catch (e) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* nothing open */
        }
        throw e;
      }
      return { accepted, duplicates, rejected };
    },
  };
  return api;
}
