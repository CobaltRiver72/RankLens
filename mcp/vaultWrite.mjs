// ---------------------------------------------------------------------------
// Writing to RankLens from the MCP, one record at a time.
//
// The rules (docs/ROADMAP-2026-09-25-seo-suite.md §2.0), and how each is kept:
//
//  1. Change only the records touched. Every write reads just the tables it
//     is about to change (GET /__vault/tables), computes the new rows from
//     those, and sends only them (POST /__vault/patch) with the vault version
//     it read as X-Vault-Base-Mtime. If anything saved in between — a browser,
//     another Claude — the server answers 412, and the change is recomputed
//     from a fresh read and sent again, up to MAX_RETRIES times, then it fails
//     loudly. Nothing here ever uploads the whole vault.
//  2. Never hard-delete. The patch route cannot delete; tools retire rows with
//     the app's own soft states.
//  3. dryRun returns the exact before/after without writing.
//  4. Provenance: createdBy/updatedBy "claude" and evidence are stamped by the
//     tools on every row they create or change.
//  5. Idempotency: creates use deterministic ids from dedupeKey and the
//     "insert" op, which leaves an existing row alone and hands it back.
//
// A browser's unsaved edit to the SAME row still wins: when it next pulls, the
// vault's merge keeps rows it has pending, and its save then carries them. That
// is the app's rule for every writer, and it means the operator's own edits are
// never overwritten by Claude.
// ---------------------------------------------------------------------------

import { authedFetch } from "./vaultSource.mjs";

/** Retries after the first attempt when the vault moved underneath a write. */
export const MAX_RETRIES = 3;

/** Primary key of every table the MCP writes. All "id" today; kept explicit so a new table says so. */
export const KEY_PATH = {
  project: "id",
  workItem: "id",
  playbook: "id",
  gamePlanItem: "id",
  // A keyword's or page's tags and its ONE note (src/lib/notes/itemNote.ts): the Game Plan tools keep its note.
  tag: "id",
  annotation: "id",
  trackedKeyword: "id",
  linkVendor: "id",
  issue: "id",
  servicePage: "id",
  profileEntry: "id",
  intakeAnswer: "id",
  linkPlanItem: "id",
  linkBudget: "id",
  serpCheck: "id",
  placementKit: "id",
  placementVersion: "id",
  authorProfile: "id",
  prRelease: "id",
  syndication: "id",
  googleUpdate: "id",
  reportAgency: "id",
  lmDecision: "id",
  domainFlag: "id",
  spamReview: "id",
  linkVerdict: "id",
  linkAction: "id",
  sitePage: "id",
  redirectResult: "id",
};

export const CLAUDE = "claude";

export class RankLensWriteError extends Error {
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

async function readJson(res) {
  return res.json().catch(() => null);
}

function httpError(what, res, body) {
  if (res.status === 429) {
    const s = Number(res.headers.get("retry-after")) || Number(body?.retryAfterS) || 60;
    return new RankLensWriteError(`RankLens is rate-limiting ${what} (HTTP 429). Retry after ${s} s.`, { retryAfterS: s });
  }
  if (res.status === 503 && body?.code === "readonly") {
    return new RankLensWriteError("RankLens is in read-only mode (RANKLENS_VAULT_READONLY). Nothing was written.");
  }
  // A placement rule (server/vaultGuards.mjs) says which rule and which record: pass that on as it is.
  if (res.status === 409 && body?.code === "placement-rule") {
    return new RankLensWriteError(`Refused by a placement rule: ${(body.violations ?? []).map((v) => `${v.message}${v.table ? ` [${v.table}${v.id ? ` ${v.id}` : ""}]` : ""}`).join(" ") || body.message}. Nothing was written.`, body);
  }
  return new RankLensWriteError(`${what} failed: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}${body?.error ? ` — ${body.error}` : ""}`, body);
}

/**
 * The current rows of a few tables, and the vault version they are from.
 * @param {string[]} names
 * @returns {Promise<{ mtimeMs: number, tables: Record<string, object[]> }>}
 */
/**
 * The vault's version (its mtime) from /meta. Calls made at the same moment share one request (Claude fires tool calls in bursts),
 * and a /meta the server refuses (429: over its 120 a minute, which the browser's polling on the same machine shares) or that fails
 * just means the tables are read directly: it used to wait out the 429 for a minute and the tool call timed out (round 8,
 * 2026-10-09). Never reused once answered: a change saved in the app a moment ago is always seen.
 */
let metaInflight = null;
export function forgetVaultVersion() {
  metaInflight = null;
}
function vaultVersion() {
  if (metaInflight) return metaInflight;
  const p = (async () => {
    const meta = await authedFetch("/__vault/meta", {}, { waitOn429: false });
    if (!meta.ok) return undefined;
    const body = await readJson(meta);
    return typeof body?.mtimeMs === "number" ? body.mtimeMs : undefined;
  })().finally(() => {
    if (metaInflight === p) metaInflight = null;
  });
  metaInflight = p;
  return p;
}

export async function readTables(names) {
  // Rows are cached per table with the vault version they came from. A cheap
  // /meta says whether the vault has moved; when it has not, every cached
  // table is still exactly what the file holds, so it is as fresh as a new
  // read — including as the base of a write.
  const live = await vaultVersion().catch(() => undefined);
  // Every caller gets its own copy. Handing out the cached arrays meant a tool
  // that edited a row in place changed the cache too; if its write then
  // failed, the next read (same vault version) returned the edit as if saved.
  if (typeof live === "number" && names.every((n) => tableCache.get(n)?.mtimeMs === live)) {
    return { mtimeMs: live, tables: Object.fromEntries(names.map((n) => [n, structuredClone(tableCache.get(n).rows)])) };
  }
  const res = await authedFetch(`/__vault/tables?names=${encodeURIComponent(names.join(","))}`, {
    headers: { "accept-encoding": "gzip" },
  });
  const body = await readJson(res);
  if (res.status === 404 && body?.exists === false) {
    throw new RankLensWriteError("The hosted vault is empty — open RankLens in a browser once so it saves, then try again.");
  }
  if (res.status === 404 || (res.ok && !body?.tables)) {
    throw new RankLensWriteError("This RankLens server has no /__vault/tables route yet — it needs the deploy that added MCP writes.");
  }
  if (!res.ok) throw httpError("reading RankLens", res, body);
  for (const n of names) tableCache.set(n, { mtimeMs: body.mtimeMs, rows: structuredClone(body.tables[n] ?? []) });
  return { mtimeMs: body.mtimeMs, tables: body.tables };
}

/** @type {Map<string, {mtimeMs:number, rows:object[]}>} */
const tableCache = new Map();

/** Drop every cached table (a long-running host such as the RankLens server must not keep big tables resident between requests). */
export function clearTableCache() {
  // The big tables go (domainMetricsResult, linkVendor, …: tens of MB parsed). The small ones stay: each is checked against the vault's version on every
  // read, so a kept one is as fresh as a new read, and a burst of reads (the read API's) no longer reads the whole vault file again for a few hundred rows.
  for (const [name, e] of tableCache) if (e.rows.length > SMALL_TABLE_ROWS) tableCache.delete(name);
}
const SMALL_TABLE_ROWS = 5000;

/**
 * Read → compute → patch, retried when the vault moves in between.
 *
 * `compute(tables)` returns `{ ops, result }` where each op is
 * `{ op: "put" | "insert", table, row }`. It must be pure over `tables`: it
 * runs again on every retry, against the fresh rows. It may throw to refuse.
 *
 * @param {string[]} names  tables compute() needs to see (every table it writes must be here)
 * @param {(tables: Record<string, object[]>) => { ops: {op:"put"|"insert", table:string, row:object}[], result?: any }} compute
 * @param {{ dryRun?: boolean }} [opts]
 */
export async function writeTables(names, compute, { dryRun = false } = {}) {
  let conflicts = 0;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const { mtimeMs, tables } = await readTables(names);
    const { ops, result } = compute(tables);
    for (const o of ops) {
      if (!names.includes(o.table)) throw new Error(`internal: op on ${o.table}, which was not read`);
    }
    const byKey = (table, key) => (tables[table] || []).find((r) => r && r[KEY_PATH[table]] === key) ?? null;
    const preview = ops.map((o) => {
      const key = o.row[KEY_PATH[o.table]];
      const before = byKey(o.table, key);
      const status = before ? (o.op === "insert" ? "exists" : "update") : "insert";
      return { table: o.table, key, status, before, after: status === "exists" ? before : o.row };
    });
    if (dryRun) return { dryRun: true, wrote: false, changes: preview, result };
    if (!ops.length) return { dryRun: false, wrote: false, changes: [], result };

    const res = await authedFetch("/__vault/patch", {
      method: "POST",
      // The actor header puts every change in the server's activity log, which
      // the app's "Claude activity" screen reads.
      headers: { "content-type": "application/json", "x-vault-base-mtime": String(mtimeMs), "x-vault-actor": CLAUDE },
      body: JSON.stringify({ ops: ops.map((o) => ({ op: o.op, table: o.table, keyPath: KEY_PATH[o.table], row: o.row })) }),
    });
    const body = await readJson(res);
    if (res.status === 412) {
      conflicts++;
      forgetVaultVersion(); // the version we had is old: ask again
      continue; // someone saved in between: recompute from what is there now
    }
    if (!res.ok || !body?.ok) throw httpError("Writing to RankLens", res, body);
    const refused = body.results.filter((r) => String(r.status).startsWith("refused"));
    return {
      dryRun: false,
      wrote: body.changed > 0,
      mtimeMs: body.mtimeMs,
      conflictsRetried: conflicts,
      changes: body.results.map((r) => ({ table: r.table, key: r.key, status: r.status, before: r.before, after: r.after })),
      ...(refused.length ? { refused: refused.map((r) => `${r.table} ${r.key}: ${r.status === "refused-deleted" ? "deleted in the app" : "its client was deleted"}`) } : {}),
      result,
    };
  }
  throw new RankLensWriteError(
    `RankLens changed ${conflicts} times while this was being written (someone is saving right now). Nothing was written. Try again in a moment.`,
  );
}

/** yyyy-mm-dd and yyyy-mm in local time, plus now. */
export function clock() {
  const d = new Date();
  const p = (n) => `${n}`.padStart(2, "0");
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return { now: d.getTime(), today, month: today.slice(0, 7) };
}

export const randomId = () => crypto.randomUUID();
