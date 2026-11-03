// ---------------------------------------------------------------------------
// Keyword difficulty (2026-10-21): the stored numbers (market.sqlite, table kw_difficulty_read: every read, per client, keyword and source
// and the day it was read) and the paid read. The rules and the prices are in src/lib/difficulty/difficulty.ts.
//
// PAID, never scheduled: a person (the app's "Get difficulty") or Claude (MCP keyword_difficulty with confirm: true) starts it after the
// price was shown. Without `confirm` nothing is called and nothing is written. Every request reserves its price through the daily spend
// ceiling first (the way server/backlinkPull.mjs does); at the ceiling the read stops, keeps what it has and says so. A number read in the last
// 30 days is reused unless `force`. Nothing here deletes.
// ---------------------------------------------------------------------------

import { dfsFetch, runScope } from "./dfsClient.mjs";
import { logApiUse } from "./apiUseSink.mjs";
import { dataforseoBase } from "../companion/providers/dataforseo.mjs";
import {
  AHREFS_PER_REQUEST,
  DEFAULT_SOURCE,
  DFS_KEYWORD_USD,
  DFS_PER_REQUEST,
  DFS_TASK_USD,
  DIFFICULTY_SOURCES,
  MAX_KEYWORDS_PER_PULL,
  REUSE_DAYS,
  chunk,
  difficultyWord,
  estimateDifficulty,
  keyOf,
  sourceAvailable,
  splitDue,
} from "../src/lib/difficulty/difficulty.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kw_difficulty (
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  source TEXT NOT NULL,
  difficulty INTEGER,
  location TEXT NOT NULL DEFAULT '',
  read_at INTEGER NOT NULL,
  PRIMARY KEY (client, keyword)
);
-- Every read kept (2026-10-21): one row per client, keyword, source and read. DataForSEO and Ahrefs are kept side by side (a read from one never
-- replaces the other), and an older read of the same source stays as history. kw_difficulty above is the first version (one number per
-- keyword): its rows are copied in once and it is no longer written.
CREATE TABLE IF NOT EXISTS kw_difficulty_read (
  client TEXT NOT NULL,
  keyword TEXT NOT NULL,
  source TEXT NOT NULL,
  difficulty INTEGER,
  location TEXT NOT NULL DEFAULT '',
  read_at INTEGER NOT NULL,
  PRIMARY KEY (client, keyword, source, read_at)
);
CREATE INDEX IF NOT EXISTS kw_difficulty_read_client ON kw_difficulty_read (client, keyword, source);
INSERT OR IGNORE INTO kw_difficulty_read (client, keyword, source, difficulty, location, read_at)
  SELECT client, keyword, source, difficulty, location, read_at FROM kw_difficulty;
`;

/** The difficulty table of the market store's database (made on first use). */
export function createDifficultyStore(db) {
  db.exec(SCHEMA);
  const up = db.prepare("INSERT OR REPLACE INTO kw_difficulty_read (client, keyword, source, difficulty, location, read_at) VALUES (?, ?, ?, ?, ?, ?)");
  return {
    /** A client's newest number per keyword AND source (so a keyword read by both has two rows). */
    rowsOf(client) {
      // SQLite: with MAX() the bare columns come from the row that has the max, i.e. the newest read of each keyword and source.
      return db.prepare("SELECT keyword, source, difficulty, location, MAX(read_at) AS read_at FROM kw_difficulty_read WHERE client = ? GROUP BY keyword, source").all(String(client)).map((r) => ({ keyword: r.keyword, source: r.source, difficulty: r.difficulty, location: r.location, readAt: r.read_at }));
    },
    /** Store numbers: a new read is a new row (history kept); the same source read again shows its newest. */
    put(client, rows, { source, location = "", at }) {
      db.exec("BEGIN");
      try {
        for (const r of rows) up.run(String(client), keyOf(r.keyword), String(source), Number.isFinite(r.difficulty) ? Math.round(r.difficulty) : null, String(location), Math.floor(at));
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

const clamp = (n) => (Number.isFinite(Number(n)) ? Math.max(0, Math.min(100, Math.round(Number(n)))) : null);
/** A stored row as the app and the MCP read it. */
export const rowOut = (r) => ({ keyword: r.keyword, difficulty: r.difficulty, word: difficultyWord(r.difficulty), source: r.source, readAt: r.readAt });

/** What a read of these keywords would be and cost. Nothing is called. */
export function planDifficulty({ difficulty, env = process.env, now = Date.now }, o) {
  const source = o.source ?? DEFAULT_SOURCE;
  if (!DIFFICULTY_SOURCES.includes(source)) throw new Error(`source must be one of ${DIFFICULTY_SOURCES.join(", ")}`);
  const asked = [...new Set((o.keywords ?? []).map(keyOf).filter(Boolean))];
  if (asked.length > MAX_KEYWORDS_PER_PULL) throw Object.assign(new Error(`Ask for at most ${MAX_KEYWORDS_PER_PULL} keywords at a time (${asked.length} asked).`), { status: 400 });
  const { due, reused } = splitDue(asked, difficulty.rowsOf(o.client), { source, force: !!o.force, now: now() });
  return { source, available: Object.fromEntries(DIFFICULTY_SOURCES.map((s) => [s, sourceAvailable(env, s)])), asked: asked.length, due, reused: reused.length, reuseDays: REUSE_DAYS, estimate: estimateDifficulty(source, due.length) };
}

// --- DataForSEO Labs --------------------------------------------------------------------------------------------------------

async function viaDataforseo({ keywords, fetchImpl, env, reserve, location }) {
  const auth = "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");
  // The base the rest of DataForSEO uses: DATAFORSEO_SANDBOX (free dummy data) and a local DATAFORSEO_BASE_URL (tests) are honoured here too.
  const url = `${dataforseoBase(env)}/v3/dataforseo_labs/google/bulk_keyword_difficulty/live`;
  const out = [];
  let spentUsd = 0;
  let requests = 0;
  let stopped = null;
  for (const part of chunk(keywords, DFS_PER_REQUEST)) {
    const expected = +(DFS_TASK_USD + part.length * DFS_KEYWORD_USD).toFixed(5);
    const verdict = await reserve({ dataforseoUsd: expected });
    if (!verdict.ok) {
      stopped = verdict.reason || "the daily spend ceiling";
      break;
    }
    const task = { keywords: part, location_code: location.code, language_code: location.language };
    // A network error on a later chunk keeps the numbers of the chunks already paid for (it used to throw them all away).
    let res;
    let json;
    let t;
    try {
      res = await dfsFetch(url, { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify([task]) }, { fetchImpl, expected });
      json = await res.json().catch(() => null);
      t = json?.tasks?.[0];
    } catch (e) {
      const why = `DataForSEO: ${String(e?.message || e)}`;
      if (!out.length) throw new Error(why);
      stopped = why;
      break;
    }
    if (!res.ok || !t || t.status_code !== 20000) {
      const why = `DataForSEO: ${t?.status_message || json?.status_message || `HTTP ${res.status}`}${t?.status_code ? ` (${t.status_code})` : ""}`;
      if (!out.length) throw new Error(why);
      stopped = why;
      break;
    }
    requests++;
    if (typeof t.cost === "number") spentUsd += t.cost;
    const answered = new Map();
    for (const it of t.result?.[0]?.items ?? []) answered.set(keyOf(it.keyword), clamp(it.keyword_difficulty));
    // A keyword the source has no number for comes back null (or not at all): kept as "no number", so it is not bought again for 30 days.
    for (const k of part) out.push({ keyword: k, difficulty: answered.get(keyOf(k)) ?? null });
  }
  return { rows: out, requests, stopped, spent: { dataforseoUsd: requests ? +spentUsd.toFixed(5) : 0 } };
}

// --- Ahrefs -------------------------------------------------------------------------------------------------------------------

async function ahrefsUsage(env, fetchImpl) {
  try {
    const r = await fetchImpl("https://api.ahrefs.com/v3/subscription-info/limits-and-usage", { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
    const j = await r.json();
    return j?.limits_and_usage?.units_usage_api_key ?? j?.limits_and_usage?.units_usage_workspace ?? null;
  } catch {
    return null;
  }
}

async function viaAhrefs({ keywords, fetchImpl, env, reserve, spend, location }) {
  const before = await ahrefsUsage(env, fetchImpl);
  const out = [];
  let requests = 0;
  let reserved = 0;
  let stopped = null;
  for (const part of chunk(keywords, AHREFS_PER_REQUEST)) {
    const est = estimateDifficulty("ahrefs", part.length).ahrefsUnits;
    const verdict = await reserve({ ahrefsUnits: est });
    if (!verdict.ok) {
      stopped = verdict.reason || "the daily spend ceiling";
      break;
    }
    reserved += est;
    const qs = new URLSearchParams({ select: "keyword,difficulty", country: location.country, keywords: part.map((k) => k.replace(/,/g, " ")).join(","), limit: String(part.length) });
    let res;
    let json;
    try {
      res = await fetchImpl(`https://api.ahrefs.com/v3/keywords-explorer/overview?${qs}`, { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
      json = await res.json().catch(() => null);
    } catch (e) {
      const why = `Ahrefs: ${String(e?.message || e)}`;
      if (!out.length) throw new Error(why);
      stopped = why;
      break;
    }
    if (!res.ok) {
      const why = `Ahrefs: ${json?.error?.message || json?.error || json?.message || `HTTP ${res.status}`}`;
      if (!out.length) throw new Error(why);
      stopped = why;
      break;
    }
    requests++;
    const answered = new Map();
    for (const it of json?.keywords ?? []) answered.set(keyOf(it.keyword), clamp(it.difficulty));
    for (const k of part) out.push({ keyword: k, difficulty: answered.get(keyOf(k.replace(/,/g, " "))) ?? answered.get(keyOf(k)) ?? null });
  }
  const after = await ahrefsUsage(env, fetchImpl);
  const used = before != null && after != null ? Math.max(0, after - before) : null;
  // Book what Ahrefs really charged beyond what was reserved, so the daily ceiling stays true.
  if (used != null && used > reserved) await spend.record?.({ ahrefsUnits: used - reserved });
  // The usage log (server/apiUse.mjs): the units Ahrefs counted, or the reserved estimate when its counter could not be read.
  const what = `${out.length} keyword${out.length === 1 ? "" : "s"}`;
  if (used != null) logApiUse({ source: "ahrefs", feature: "keyword-difficulty", units: used, basis: "read", what });
  else if (requests) logApiUse({ source: "ahrefs", feature: "keyword-difficulty", units: reserved, basis: "estimated", what });
  return { rows: out, requests, stopped, spent: { ahrefsUnits: used } };
}

// --- the read -------------------------------------------------------------------------------------------------------------------

const LOCATION = { code: 2840, language: "en", country: "us", name: "United States" };

/**
 * Read difficulty for a client's keywords and store it. `confirm` must be true to spend: without it the answer is the plan (what is due,
 * what it costs, what is reused) and nothing is called or written.
 * @param {{ difficulty: ReturnType<typeof createDifficultyStore>, spend: { reserve(c: object): Promise<{ ok: boolean, reason?: string }>, record?(c: object): Promise<void> }, fetchImpl?: typeof fetch, env?: Record<string, string|undefined>, now?: () => number }} deps
 * @param {{ client: string, keywords: string[], source?: string, force?: boolean, confirm?: boolean, projectName?: string }} o
 */
export async function pullDifficulty(deps, o) {
  const { difficulty, spend, fetchImpl = globalThis.fetch, env = process.env, now = Date.now } = deps;
  const plan = planDifficulty({ difficulty, env, now }, o);
  if (!o.confirm) return { ok: true, dryRun: true, wrote: false, ...plan, due: plan.due.length };
  if (!plan.due.length) return { ok: true, dryRun: false, wrote: false, ...plan, due: 0, read: 0, note: `Nothing to read: every keyword has a number from the last ${REUSE_DAYS} days.` };
  if (!plan.available[plan.source]) throw Object.assign(new Error(`No ${plan.source === "ahrefs" ? "Ahrefs API key" : "DataForSEO login"} is saved on the server (Imports → API connections), so it can't read difficulty from ${plan.source}.`), { status: 400 });
  if (!spend) throw Object.assign(new Error("The spend guard is not set up on this server."), { status: 503 });
  const impl = plan.source === "ahrefs" ? viaAhrefs : viaDataforseo;
  const got = await runScope({ client: o.client || undefined, feature: "keyword-difficulty", action: "Keyword difficulty", label: `Keyword difficulty: ${plan.due.length} keyword${plan.due.length === 1 ? "" : "s"}${o.projectName ? ` for ${o.projectName}` : ""}`, source: "person" }, () =>
    impl({ keywords: plan.due, fetchImpl, env, reserve: (c) => spend.reserve(c), spend, location: LOCATION }),
  );
  if (got.rows.length) difficulty.put(o.client, got.rows, { source: plan.source, location: LOCATION.name, at: now() });
  return {
    ok: got.rows.length > 0 || !got.stopped,
    dryRun: false,
    wrote: got.rows.length > 0,
    source: plan.source,
    asked: plan.asked,
    due: plan.due.length,
    reused: plan.reused,
    read: got.rows.length,
    withNumber: got.rows.filter((r) => r.difficulty != null).length,
    requests: got.requests,
    ...(got.stopped ? { stopped: got.stopped, left: plan.due.length - got.rows.length } : {}),
    spent: got.spent,
    estimate: plan.estimate,
    reuseDays: REUSE_DAYS,
  };
}
