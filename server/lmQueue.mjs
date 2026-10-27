// ---------------------------------------------------------------------------
// The LinkMap job queue and its results (docs/LINKMAP-API-CONTRACT.md §4, §5, §7).
//
// RankLens cannot reach the user's Mac, so RankLens holds a queue and LinkMap pulls jobs from it. Server SQLite
// (market.sqlite), never the vault.
//
//   lm_job     one row per job: queued → claimed → done | failed | cancelled
//   lm_result  one row per result, written in the SAME transaction as the job's completion
//
// Rules:
//   - claim leases up to `max` queued jobs (priority 1 first, then oldest) for 10 minutes and returns each with a `lease`
//     string; heartbeat extends the lease 10 minutes. An expired lease returns the job to queued (the next claim does it).
//   - A worker that lost its lease (expired and taken by another claim, cancelled, finished) gets 409 `lease_lost` on
//     heartbeat, complete and fail. It proves its lease with the `lease` string it was given; one that doesn't send it is
//     matched by the token's name (the contract's fallback).
//   - fail with retryable puts the job back to queued with a backoff of 5 minutes × attempts, at most 3 attempts; otherwise
//     failed. A lease that expires a third time fails the job.
//   - enqueue dedupes on `dedupeKey` (the same content is never queued twice, whatever happened to the first), and a newer
//     job for the same SUBJECT cancels an older QUEUED one, so the latest article wins. A job already running finishes.
//   - Enqueuing never spends. Anything paid inside LinkMap is LinkMap's to price and cap; it reports its cost in the result.
//
// Pure of the network and the vault: it only needs the market store's database handle and a clock.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";
import { foldKey } from "../src/lib/gsc/pageWindows.ts";

export const LEASE_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 3;
export const BACKOFF_MS = 5 * 60_000;
export const KINDS = ["score_placement", "score_page", "compare_options", "site_plan", "gbp_decide"];
const MAX_PAYLOAD_BYTES = 256 * 1024;
// A page's changes may carry AI drafts of up to 20,000 characters each (contract §13.6): a score_page result may be up to 1 MB.
const MAX_PAGE_PAYLOAD_BYTES = 1024 * 1024;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lm_job (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  subject_key TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 5,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  lease_until INTEGER,
  lease TEXT,
  finished_at INTEGER,
  not_before INTEGER NOT NULL DEFAULT 0,
  worker TEXT,
  worker_name TEXT,
  content_hash TEXT,
  error TEXT,
  result_id TEXT,
  trigger TEXT
);
CREATE INDEX IF NOT EXISTS lm_job_queue ON lm_job (status, priority, created_at);
CREATE INDEX IF NOT EXISTS lm_job_client ON lm_job (client, status, created_at);
CREATE INDEX IF NOT EXISTS lm_job_subject ON lm_job (client, subject_key, status);
CREATE TABLE IF NOT EXISTS lm_result (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  client TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject_key TEXT NOT NULL,
  scored_at INTEGER NOT NULL,
  linkmap_version TEXT,
  payload TEXT NOT NULL,
  cost_usd REAL,
  content_hash TEXT
);
CREATE INDEX IF NOT EXISTS lm_result_subject ON lm_result (client, kind, subject_key, scored_at);
`;

const REPLACED = "Replaced by a newer job for the same subject.";
const E = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * A sortable unique id: 48 bits of time, 80 bits of randomness (Crockford base32, like a ULID). Monotonic: ids made in the
 * same millisecond keep the order they were made in (the random part is counted up), so "oldest first" is exact.
 */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let lastTime = -1;
let lastRandom = 0n;
export function ulid(t = Date.now()) {
  if (t <= lastTime) {
    t = lastTime;
    lastRandom += 1n;
  } else {
    lastTime = t;
    lastRandom = BigInt(`0x${crypto.randomBytes(10).toString("hex")}`) >> 1n; // headroom so counting up never overflows 80 bits
  }
  let time = "";
  for (let n = t, i = 0; i < 10; i++, n = Math.floor(n / 32)) time = CROCKFORD[n % 32] + time;
  let r = "";
  for (let n = lastRandom, i = 0; i < 16; i++, n >>= 5n) r = CROCKFORD[Number(n & 31n)] + r;
  return time + r;
}

/** What "the same subject" means: kind + client + the item and stage, or the page. */
export function subjectKeyOf(kind, client, subject) {
  const s = subject ?? {};
  if (kind === "score_placement") return `${kind}|${client}|${s.itemId}|${s.stage ?? "draft"}`;
  // A page is its canonical key (www, trailing slash, case, fragment folded), so address variants are one subject.
  if (kind === "score_page") return `${kind}|${client}|${canonicalUrlKey(String(s.pageUrl ?? "")) ?? s.pageUrl}|${String(s.keyword ?? "").trim().toLowerCase()}`;
  if (kind === "compare_options") return `${kind}|${client}|${s.itemId}`;
  // A site plan's subject is the SET of pages (and/or the pattern): the same set, in any order or spelling, is the same subject.
  if (kind === "site_plan") return `${kind}|${client}|${siteSetHash(s)}`;
  // A business-profile gap is one subject per main keyword: a newer gap for the keyword replaces an older queued one (§14.3).
  if (kind === "gbp_decide") return `${kind}|${client}|${String(s.keyword ?? "").trim().toLowerCase()}`;
  throw E(400, "bad-request", `unknown job kind "${kind}"`);
}

/** A short hash of a site plan's page set: the sorted folded page keys and the pattern. */
export function siteSetHash(s) {
  const keys = (Array.isArray(s?.pages) ? s.pages : []).map((u) => foldKey(String(u)) ?? String(u)).sort();
  return crypto.createHash("sha256").update(JSON.stringify([keys, String(s?.pattern ?? "")])).digest("hex").slice(0, 16);
}

/** The subject a kind needs, checked. Throws a plain 400. */
export function checkSubject(kind, subject) {
  const s = subject;
  if (!s || typeof s !== "object") throw E(400, "bad-request", "subject is required");
  const str = (v, n) => typeof v === "string" && v.length > 0 && v.length <= n;
  if (kind === "score_placement") {
    if (!str(s.itemId, 200)) throw E(400, "bad-request", "score_placement needs subject.itemId");
    if (s.stage !== "draft" && s.stage !== "live") throw E(400, "bad-request", 'score_placement needs subject.stage "draft" or "live"');
  } else if (kind === "score_page") {
    if (!str(s.pageUrl, 2000)) throw E(400, "bad-request", "score_page needs subject.pageUrl");
  } else if (kind === "site_plan") {
    const pages = s.pages;
    const pattern = s.pattern;
    if (pages !== undefined && !(Array.isArray(pages) && pages.length >= 1 && pages.length <= 200 && pages.every((u) => str(u, 2000) && foldKey(u)))) throw E(400, "bad-request", "site_plan subject.pages must be 1–200 page addresses");
    if (pattern !== undefined && !(str(pattern, 200) && pattern.startsWith("/") && !/[\s\u0000-\u001f]/.test(pattern))) throw E(400, "bad-request", 'site_plan subject.pattern must be a path starting with "/" (e.g. /area-we-serve/*/*/), at most 200 characters, with no spaces');
    if (pages === undefined && pattern === undefined) throw E(400, "bad-request", "site_plan needs subject.pages (a list of page addresses) or subject.pattern");
    if (s.reason !== undefined && !(typeof s.reason === "string" && s.reason.length <= 500)) throw E(400, "bad-request", "site_plan subject.reason must be text of at most 500 characters");
  } else if (kind === "gbp_decide") {
    // The keyword and the gap RankLens computed (src/lib/gbp/gap.ts gapJobPayload): numbers and names, no decision (contract §14.3).
    if (!str(s.keyword, 200)) throw E(400, "bad-request", "gbp_decide needs subject.keyword");
    if (s.gap !== undefined) {
      if (!s.gap || typeof s.gap !== "object" || Array.isArray(s.gap)) throw E(400, "bad-request", "gbp_decide subject.gap must be an object");
      if (Buffer.byteLength(JSON.stringify(s.gap)) > 128 * 1024) throw E(400, "bad-request", "gbp_decide subject.gap is over 128 KB");
    }
  } else if (kind === "compare_options") {
    if (!str(s.itemId, 200)) throw E(400, "bad-request", "compare_options needs subject.itemId");
    if (!Array.isArray(s.options) || s.options.length < 2 || s.options.length > 3) throw E(400, "bad-request", "compare_options needs 2–3 options");
  } else throw E(400, "bad-request", `unknown job kind "${kind}"`);
  return s;
}

/** The deepest a result (or any LinkMap text tree) may nest. Real results are 5–6 levels; lmGuard's reads stop at the same depth. */
export const MAX_PAYLOAD_DEPTH = 32;

/** Does this JSON value nest deeper than `max` levels? Iterative: it cannot overflow the stack however deep the value is. */
export function nestedDeeperThan(value, max) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [v, d] = stack.pop();
    if (!v || typeof v !== "object") continue;
    if (d > max) return true;
    for (const x of Array.isArray(v) ? v : Object.values(v)) if (x && typeof x === "object") stack.push([x, d + 1]);
  }
  return false;
}

/** The results' shape as far as RankLens relies on it (LinkMap owns the formula): checked, not interpreted. */
export function checkPayload(kind, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw E(400, "bad-request", "result must be an object");
  if (payload.schemaVersion !== 1) throw E(400, "bad-request", "result.schemaVersion must be 1");
  // Depth first, with no recursion: a few KB nested thousands of levels deep passed the size cap and then made every guarded read of it fail (RangeError → 500).
  if (nestedDeeperThan(payload, MAX_PAYLOAD_DEPTH)) throw E(400, "bad-request", `result is nested more than ${MAX_PAYLOAD_DEPTH} levels deep`);
  const cap = kind === "score_page" ? MAX_PAGE_PAYLOAD_BYTES : MAX_PAYLOAD_BYTES;
  if (Buffer.byteLength(JSON.stringify(payload)) > cap) throw E(413, "too-large", `result is over ${cap === MAX_PAYLOAD_BYTES ? "256 KB" : "1 MB"}`);
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const num = (v, name) => {
    if (v !== null && v !== undefined && !(typeof v === "number" && Number.isFinite(v))) throw E(400, "bad-request", `${name} must be a number or null`);
  };
  const bool = (v, name) => {
    if (v !== undefined && v !== null && typeof v !== "boolean") throw E(400, "bad-request", `${name} must be true or false`);
  };
  const str = (v, name) => {
    if (v !== undefined && v !== null && typeof v !== "string") throw E(400, "bad-request", `${name} must be text`);
  };
  const strs = (v, name) => {
    if (v !== undefined && !(Array.isArray(v) && v.every((x) => typeof x === "string"))) throw E(400, "bad-request", `${name} must be a list of text lines`);
  };
  bool(payload.estimate, "estimate");
  bool(payload.upperBound, "upperBound");
  // gbp_decide with Jev off in LinkMap completes with `jev: "not_run"` and no decisions (§14.3): a word, not the object the other kinds send.
  if (kind === "gbp_decide" && typeof payload.jev === "string") {
    if (payload.jev !== "not_run") throw E(400, "bad-request", 'jev must be "not_run" (or an object { run, reason })');
  } else if (payload.jev !== undefined) {
    if (!isObj(payload.jev)) throw E(400, "bad-request", "jev must be an object");
    bool(payload.jev.run, "jev.run");
    str(payload.jev.reason, "jev.reason");
  }
  if (kind === "score_placement") {
    num(payload.value, "value");
    if (payload.verdict !== null && payload.verdict !== undefined && !["buy", "improve-first", "skip"].includes(payload.verdict)) throw E(400, "bad-request", "verdict must be buy, improve-first, skip or null");
    strs(payload.reasons, "reasons");
    if (payload.suggestions !== undefined) {
      if (!Array.isArray(payload.suggestions) || !payload.suggestions.every((x) => isObj(x) && typeof x.what === "string")) throw E(400, "bad-request", "suggestions must be a list of { what, why }");
      payload.suggestions.forEach((x, i) => str(x.why, `suggestions[${i}].why`));
    }
    if (payload.roi !== undefined) {
      if (!isObj(payload.roi)) throw E(400, "bad-request", "roi must be an object");
      num(payload.roi.valuePer100Usd, "roi.valuePer100Usd");
      num(payload.roi.priceUsd, "roi.priceUsd");
      bool(payload.roi.upperBound, "roi.upperBound");
    }
    if (payload.factors !== undefined) {
      if (!isObj(payload.factors)) throw E(400, "bad-request", "factors must be an object");
      for (const [name, f] of Object.entries(payload.factors)) {
        if (!isObj(f)) throw E(400, "bad-request", `factors.${name} must be an object`);
        num(f.score, `factors.${name}.score`);
      }
    }
  } else if (kind === "score_page") {
    if (payload.changes !== undefined) {
      if (!Array.isArray(payload.changes) || !payload.changes.every((x) => isObj(x) && typeof x.what === "string")) throw E(400, "bad-request", "changes must be a list of { type, what, why, evidence }");
      payload.changes.forEach((x, i) => {
        str(x.type, `changes[${i}].type`);
        str(x.why, `changes[${i}].why`);
        if (x.evidence !== undefined) strs(x.evidence, `changes[${i}].evidence`);
        // Contract §13.5: a stable subject (the key is made from it), page-role options, backlink-redirect facts.
        str(x.subject, `changes[${i}].subject`);
        str(x.from, `changes[${i}].from`);
        str(x.target, `changes[${i}].target`);
        num(x.hops, `changes[${i}].hops`);
        num(x.finalStatus, `changes[${i}].finalStatus`);
        num(x.referringDomains, `changes[${i}].referringDomains`);
        if (x.options !== undefined && !(Array.isArray(x.options) && x.options.every((o) => isObj(o) && typeof o.page === "string" && (o.label === undefined || typeof o.label === "string")))) throw E(400, "bad-request", `changes[${i}].options must be a list of { page, label }`);
        // §13.6: an AI draft of the fix. An unknown `for` is kept as text.
        if (x.draft !== undefined && x.draft !== null) {
          const d = x.draft;
          if (!isObj(d) || typeof d.text !== "string") throw E(400, "bad-request", `changes[${i}].draft must be { text, format, for }`);
          if (d.text.length > 20_000) throw E(400, "bad-request", `changes[${i}].draft.text is over 20,000 characters`);
          if (d.format !== undefined && !["html", "markdown", "plain"].includes(d.format)) throw E(400, "bad-request", `changes[${i}].draft.format must be html, markdown or plain`);
          str(d.for, `changes[${i}].draft.for`);
          str(d.before, `changes[${i}].draft.before`);
          if (typeof d.before === "string" && d.before.length > 20_000) throw E(400, "bad-request", `changes[${i}].draft.before is over 20,000 characters`);
          if (d.gate !== undefined && d.gate !== null && !["PASS", "WARN"].includes(d.gate)) throw E(400, "bad-request", `changes[${i}].draft.gate must be PASS or WARN`);
          if (d.factsUsed !== undefined && !(Array.isArray(d.factsUsed) && d.factsUsed.every((f) => isObj(f) && ["label", "value", "from"].every((k) => f[k] === undefined || typeof f[k] === "string")))) throw E(400, "bad-request", `changes[${i}].draft.factsUsed must be a list of { label, value, from }`);
        }
      });
    }
    if (payload.entityGaps !== undefined) {
      if (!Array.isArray(payload.entityGaps) || !payload.entityGaps.every((x) => isObj(x) && typeof x.entity === "string")) throw E(400, "bad-request", "entityGaps must be a list of { entity, inCompetitors, onPage }");
      payload.entityGaps.forEach((x, i) => {
        num(x.inCompetitors, `entityGaps[${i}].inCompetitors`);
        bool(x.onPage, `entityGaps[${i}].onPage`);
      });
    }
    str(payload.consensusType, "consensusType");
  } else if (kind === "compare_options") {
    if (!Array.isArray(payload.options) || !Array.isArray(payload.ranking)) throw E(400, "bad-request", "compare_options result needs options and ranking");
    strs(payload.ranking, "ranking");
  } else if (kind === "gbp_decide") {
    // Jev off: `decisions: []` and `jev: "not_run"` is accepted (shown as "Jev hasn't decided"; never retried; asked again when the gap changes or the owner presses it).
    // Contract §14.3: decisions: [{type: category | service | attribute | service-page, subject, answer, reason, confidence, given}]. `answer` is one typed
    // choice (add | maybe | skip, or needs-page | gbp-entry-only | nothing); `given` names the data Jev saw (text, or a list of lines).
    if (!Array.isArray(payload.decisions) || payload.decisions.length > 60) throw E(400, "bad-request", "a gbp_decide result needs decisions: a list of at most 60");
    payload.decisions.forEach((x, i) => {
      if (!isObj(x)) throw E(400, "bad-request", `decisions[${i}] must be { type, subject, answer, reason, confidence, given }`);
      for (const k of ["type", "subject", "answer"]) if (typeof x[k] !== "string" || !x[k].trim() || x[k].length > 400) throw E(400, "bad-request", `decisions[${i}].${k} must be text (1–400 characters)`);
      for (const k of ["reason", "why"]) {
        str(x[k], `decisions[${i}].${k}`);
        if (typeof x[k] === "string" && x[k].length > 2000) throw E(400, "bad-request", `decisions[${i}].${k} is over 2,000 characters`);
      }
      if (x.confidence !== undefined && x.confidence !== null && !(typeof x.confidence === "number" && x.confidence >= 0 && x.confidence <= 1)) throw E(400, "bad-request", `decisions[${i}].confidence must be a number from 0 to 1`);
      if (x.given !== undefined && x.given !== null && typeof x.given !== "string" && !(Array.isArray(x.given) && x.given.every((g) => typeof g === "string"))) throw E(400, "bad-request", `decisions[${i}].given must be text or a list of text lines`);
    });
  } else if (kind === "site_plan") {
    // The rules that need the client's own domain run in server/lmApi.mjs before this (422); here only the shape, so a direct caller can't store a non-plan.
    if (!Array.isArray(payload.pages)) throw E(422, "invalid-plan", "A site plan needs a list of pages.");
  }
  return payload;
}

/**
 * @param {{ db: import("node:sqlite").DatabaseSync, now?: () => number }} o
 */
export function createLmQueue({ db, now = Date.now }) {
  db.exec(SCHEMA);
  // Columns added after the first deploy (a database made before them has the tables without these).
  for (const sql of ["ALTER TABLE lm_job ADD COLUMN worker_name TEXT", "ALTER TABLE lm_job ADD COLUMN content_hash TEXT", "ALTER TABLE lm_result ADD COLUMN content_hash TEXT"]) {
    try {
      db.exec(sql);
    } catch {
      /* already there */
    }
  }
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
  const resultOut = (r, want) => ({
    id: r.id,
    jobId: r.job_id,
    kind: r.kind,
    subjectKey: r.subject_key,
    scoredAt: r.scored_at,
    linkmapVersion: r.linkmap_version,
    costUsd: r.cost_usd,
    contentHash: r.content_hash ?? null,
    stale: want && r.content_hash ? r.content_hash !== want : null,
    ...(want ? { currentContentHash: want } : {}),
    payload: JSON.parse(r.payload),
  });
  const rowOut = (r) =>
    r && {
      id: r.id,
      client: r.client,
      kind: r.kind,
      subject: JSON.parse(r.subject),
      status: r.status,
      priority: r.priority,
      attempts: r.attempts,
      createdAt: r.created_at,
      claimedAt: r.claimed_at,
      leaseUntil: r.lease_until,
      finishedAt: r.finished_at,
      notBefore: r.not_before || null,
      worker: r.worker_name ?? r.worker,
      contentHash: r.content_hash ?? null,
      error: r.error,
      resultId: r.result_id,
      trigger: r.trigger,
    };

  /** Expired leases go back to queued (the third expiry fails the job). Runs inside claim and status reads. */
  function sweep() {
    const t = now();
    for (const j of prep("SELECT id, attempts FROM lm_job WHERE status = 'claimed' AND lease_until < ?").all(t)) {
      if (j.attempts >= MAX_ATTEMPTS) prep("UPDATE lm_job SET status = 'failed', finished_at = ?, error = ?, lease = NULL, lease_until = NULL WHERE id = ?").run(t, "The worker's lease expired three times without finishing.", j.id);
      else prep("UPDATE lm_job SET status = 'queued', lease = NULL, lease_until = NULL, worker = NULL, claimed_at = NULL WHERE id = ?").run(j.id);
    }
  }

  /** The job a worker acts on, proved by its lease (or, without one, by its name). Throws 404 / 409. */
  function owned(id, { lease, worker }) {
    const j = prep("SELECT * FROM lm_job WHERE id = ?").get(String(id));
    if (!j) throw E(404, "not-found", "No such job.");
    const mine = j.status === "claimed" && (lease ? j.lease === lease : j.worker === worker);
    if (!mine) throw E(409, "lease_lost", "This job is no longer leased to you (expired and re-queued, cancelled, or already finished).");
    return j;
  }

  return {
    /**
     * Queue a job. Returns { job, created: false } for a dedupe hit (the same content already has a job, whatever its state).
     * A newer job for the same subject cancels an older QUEUED one.
     */
    enqueue({ client, kind, subject, dedupeKey = null, priority = 5, trigger = null, contentHash = null }) {
      if (!KINDS.includes(kind)) throw E(400, "bad-request", `unknown job kind "${kind}"`);
      if (!client) throw E(400, "bad-request", "client is required");
      checkSubject(kind, subject);
      const key = subjectKeyOf(kind, client, subject);
      return tx(() => {
        if (dedupeKey) {
          const hit = prep("SELECT * FROM lm_job WHERE dedupe_key = ?").get(String(dedupeKey));
          if (hit) {
            // The same content again (an edit reverted: A, then B, then A): the latest content wins, so the subject's queued jobs
            // for OTHER content are cancelled. A queued job for this same content (a manual "Score again" while the 5-minute scan
            // re-finds an unchanged record) stays: it is not stale. (With no hash to compare, every other queued job goes, as before.) A job that was only replaced (not cancelled by the user) is queued again.
            const t = now();
            const cancelled = Number(prep("UPDATE lm_job SET status = 'cancelled', finished_at = ?, error = ? WHERE client = ? AND subject_key = ? AND status = 'queued' AND id <> ? AND (? IS NULL OR content_hash IS NOT ?)").run(t, REPLACED, client, key, hit.id, hit.content_hash ?? null, hit.content_hash ?? null).changes);
            const requeue = hit.status === "cancelled" && hit.error === REPLACED;
            if (requeue) prep("UPDATE lm_job SET status = 'queued', attempts = 0, not_before = 0, error = NULL, finished_at = NULL, worker = NULL, worker_name = NULL WHERE id = ?").run(hit.id);
            return { job: rowOut(prep("SELECT * FROM lm_job WHERE id = ?").get(hit.id)), created: requeue, cancelled };
          }
        }
        const t = now();
        const cancelled = prep("UPDATE lm_job SET status = 'cancelled', finished_at = ?, error = ? WHERE client = ? AND subject_key = ? AND status = 'queued'").run(t, REPLACED, client, key).changes;
        const id = ulid(t);
        prep("INSERT INTO lm_job (id, client, kind, subject, subject_key, dedupe_key, status, priority, created_at, trigger, content_hash) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)").run(
          id,
          client,
          kind,
          JSON.stringify(subject),
          key,
          dedupeKey ? String(dedupeKey) : null,
          Math.min(9, Math.max(1, Math.round(Number(priority) || 5))),
          t,
          trigger,
          contentHash ? String(contentHash).slice(0, 64) : null,
        );
        return { job: rowOut(prep("SELECT * FROM lm_job WHERE id = ?").get(id)), created: true, cancelled: Number(cancelled) };
      });
    },

    /** Lease up to `max` (≤ 10) queued jobs for 10 minutes. */
    claim({ kinds, clients, max = 1, worker, workerName = null }) {
      const n = Math.min(10, Math.max(1, Math.round(Number(max) || 1)));
      return tx(() => {
        sweep();
        const t = now();
        const rows = prep("SELECT * FROM lm_job WHERE status = 'queued' AND not_before <= ? ORDER BY priority, created_at, id").all(t);
        const picked = rows.filter((j) => (!kinds?.length || kinds.includes(j.kind)) && (!clients?.length || clients.includes(j.client))).slice(0, n);
        const out = [];
        for (const j of picked) {
          const lease = crypto.randomBytes(12).toString("base64url");
          prep("UPDATE lm_job SET status = 'claimed', claimed_at = ?, lease_until = ?, lease = ?, attempts = attempts + 1, worker = ?, worker_name = ?, error = NULL WHERE id = ?").run(t, t + LEASE_MS, lease, worker ?? null, workerName ?? worker ?? null, j.id);
          out.push({ id: j.id, client: j.client, kind: j.kind, subject: JSON.parse(j.subject), attempts: j.attempts + 1, leaseUntil: t + LEASE_MS, lease, contentHash: j.content_hash ?? null });
        }
        return out;
      });
    },

    heartbeat(id, auth) {
      return tx(() => {
        const j = owned(id, auth);
        const until = now() + LEASE_MS;
        prep("UPDATE lm_job SET lease_until = ? WHERE id = ?").run(until, j.id);
        return { leaseUntil: until };
      });
    },

    /** Store the result and finish the job: one transaction. Completing twice with the same lease returns the same result. */
    complete(id, auth, { result, costUsd = null, linkmapVersion = null, contentHash = null }) {
      return tx(() => {
        const prior = prep("SELECT * FROM lm_job WHERE id = ?").get(String(id));
        if (prior?.status === "done" && prior.result_id && auth.lease && prior.lease === auth.lease) return { resultId: prior.result_id, repeat: true };
        const j = owned(id, auth);
        checkPayload(j.kind, result);
        const cost = costUsd == null ? null : Number(costUsd);
        if (cost !== null && (!Number.isFinite(cost) || cost < 0)) throw E(400, "bad-request", "costUsd must be a number ≥ 0");
        const t = now();
        const rid = ulid(t);
        prep("INSERT INTO lm_result (id, job_id, client, kind, subject_key, scored_at, linkmap_version, payload, cost_usd, content_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
          rid,
          j.id,
          j.client,
          j.kind,
          j.subject_key,
          t,
          linkmapVersion == null ? null : String(linkmapVersion).slice(0, 80),
          JSON.stringify(result),
          cost,
          // What was scored: the worker echoes the job's hash; without it, the hash the job was queued with.
          (typeof contentHash === "string" && contentHash ? contentHash.slice(0, 64) : j.content_hash) ?? null,
        );
        // The lease string stays on a finished job, so a repeated complete after a lost reply is recognised.
        prep("UPDATE lm_job SET status = 'done', finished_at = ?, result_id = ?, error = NULL, lease_until = NULL WHERE id = ?").run(t, rid, j.id);
        return { resultId: rid };
      });
    },

    /** Fail a job. retryable and attempts left: back to queued with a backoff of 5 minutes × attempts. Otherwise failed. */
    fail(id, auth, { error, retryable }) {
      return tx(() => {
        const j = owned(id, auth);
        const msg = String(error ?? "failed").slice(0, 500);
        const t = now();
        if (retryable && j.attempts < MAX_ATTEMPTS) {
          prep("UPDATE lm_job SET status = 'queued', lease = NULL, lease_until = NULL, worker = NULL, claimed_at = NULL, error = ?, not_before = ? WHERE id = ?").run(msg, t + BACKOFF_MS * j.attempts, j.id);
          return { status: "queued", retryAt: t + BACKOFF_MS * j.attempts };
        }
        prep("UPDATE lm_job SET status = 'failed', finished_at = ?, error = ?, lease = NULL, lease_until = NULL WHERE id = ?").run(t, msg, j.id);
        return { status: "failed" };
      });
    },

    /** The user's controls: cancel a queued or running job; retry a failed or cancelled one. */
    cancel(id, client) {
      return tx(() => {
        const j = prep("SELECT * FROM lm_job WHERE id = ? AND client = ?").get(String(id), String(client));
        if (!j) throw E(404, "not-found", "No such job.");
        if (!["queued", "claimed"].includes(j.status)) throw E(409, "bad-state", `A ${j.status} job can't be cancelled.`);
        prep("UPDATE lm_job SET status = 'cancelled', finished_at = ?, lease = NULL, lease_until = NULL, error = ? WHERE id = ?").run(now(), "Cancelled by the user.", j.id);
        return rowOut(prep("SELECT * FROM lm_job WHERE id = ?").get(j.id));
      });
    },
    retry(id, client) {
      return tx(() => {
        const j = prep("SELECT * FROM lm_job WHERE id = ? AND client = ?").get(String(id), String(client));
        if (!j) throw E(404, "not-found", "No such job.");
        if (!["failed", "cancelled"].includes(j.status)) throw E(409, "bad-state", `A ${j.status} job can't be retried.`);
        // A newer queued job for the same subject already supersedes it.
        const newer = prep("SELECT 1 FROM lm_job WHERE client = ? AND subject_key = ? AND status IN ('queued','claimed') AND id <> ?").get(j.client, j.subject_key, j.id);
        if (newer) throw E(409, "superseded", "A newer job for the same subject is already queued.");
        prep("UPDATE lm_job SET status = 'queued', attempts = 0, not_before = 0, error = NULL, finished_at = NULL, worker = NULL WHERE id = ?").run(j.id);
        return rowOut(prep("SELECT * FROM lm_job WHERE id = ?").get(j.id));
      });
    },

    /** The queue panel: counts by status and the newest jobs. */
    list({ client = null, status = null, limit = 100 } = {}) {
      tx(sweep);
      const rows = prep("SELECT * FROM lm_job WHERE (? IS NULL OR client = ?) AND (? IS NULL OR status = ?) ORDER BY created_at DESC, id DESC LIMIT ?").all(client, client, status, status, Math.min(500, limit));
      const counts = { queued: 0, claimed: 0, done: 0, failed: 0, cancelled: 0 };
      for (const r of prep("SELECT status, COUNT(*) AS n FROM lm_job WHERE (? IS NULL OR client = ?) GROUP BY status").all(client, client)) counts[r.status] = r.n;
      // A gbp_decide job carries the whole gap for the worker; the panel's list doesn't need it (GET gbp/gap has it).
      return { counts, jobs: rows.map(rowOut).map((j) => (j.subject?.gap ? { ...j, subject: { ...j.subject, gap: undefined } } : j)) };
    },

    /** Jobs of every client (contract §15.5), newest first, filtered; with the counts by status for the same filter minus the status. */
    listAll({ status = null, kind = null, client = null, limit = 5000 } = {}) {
      tx(sweep);
      const rows = prep("SELECT * FROM lm_job WHERE (? IS NULL OR status = ?) AND (? IS NULL OR kind = ?) AND (? IS NULL OR client = ?) ORDER BY created_at DESC, id DESC LIMIT ?").all(status, status, kind, kind, client, client, Math.min(20000, limit));
      const counts = { queued: 0, claimed: 0, done: 0, failed: 0, cancelled: 0 };
      for (const r of prep("SELECT status, COUNT(*) AS n FROM lm_job WHERE (? IS NULL OR kind = ?) AND (? IS NULL OR client = ?) GROUP BY status").all(kind, kind, client, client)) counts[r.status] = r.n;
      return { counts, jobs: rows.map(rowOut) };
    },

    job(id) {
      return rowOut(prep("SELECT * FROM lm_job WHERE id = ?").get(String(id)));
    },

    /**
     * The result to show for a subject, with its job, and whether a newer job is waiting or running. `wantHash` is the record's
     * CURRENT content hash: a result made from that content is preferred (an edit reverted shows the old score again); otherwise the
     * newest. `stale` says whether the result shown was made from other content (null when either hash is unknown).
     */
    latestResult(client, kind, subjectKey, wantHash = null) {
      const rows = prep("SELECT * FROM lm_result WHERE client = ? AND kind = ? AND subject_key = ? ORDER BY scored_at DESC, id DESC LIMIT 25").all(String(client), kind, subjectKey);
      const r = (wantHash && rows.find((x) => x.content_hash === wantHash)) || rows[0];
      const pending = prep("SELECT * FROM lm_job WHERE client = ? AND subject_key = ? AND status IN ('queued','claimed') ORDER BY created_at DESC LIMIT 1").get(String(client), subjectKey);
      const failed = prep("SELECT * FROM lm_job WHERE client = ? AND subject_key = ? AND status = 'failed' ORDER BY created_at DESC LIMIT 1").get(String(client), subjectKey);
      return {
        result: r ? resultOut(r, wantHash) : null,
        pending: pending ? rowOut(pending) : null,
        // A failure newer than the result: said, not hidden.
        failed: failed && (!r || failed.created_at > r.scored_at) ? rowOut(failed) : null,
      };
    },

    /** The result to show for every subject of a kind (the Link Plan's column), by the same rule. `wantByKey`: subject key → current hash. */
    latestResults(client, kind, wantByKey = new Map()) {
      const rows = prep("SELECT * FROM lm_result WHERE client = ? AND kind = ? ORDER BY scored_at DESC, id DESC").all(String(client), kind);
      const bySubject = new Map();
      for (const r of rows) {
        if (!bySubject.has(r.subject_key)) bySubject.set(r.subject_key, []);
        bySubject.get(r.subject_key).push(r);
      }
      return [...bySubject.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([key, list]) => {
          const want = wantByKey.get(key) ?? null;
          return resultOut((want && list.find((x) => x.content_hash === want)) || list[0], want);
        });
    },

    /** The subject keys with a job queued or running, for a client (what the panels show as "scoring…"). */
    pendingSubjects(client) {
      return prep("SELECT subject_key, status FROM lm_job WHERE client = ? AND status IN ('queued','claimed')").all(String(client)).map((r) => ({ subjectKey: r.subject_key, status: r.status }));
    },

    stats() {
      tx(sweep);
      const r = prep("SELECT COUNT(*) AS n FROM lm_job").get();
      return { jobs: r.n };
    },
  };
}
