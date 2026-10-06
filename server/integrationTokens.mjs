// ---------------------------------------------------------------------------
// Integration tokens: how another app (LinkMap, on the user's Mac) talks to
// RankLens's /api/v1/* without a person signed in. docs/LINKMAP-API-CONTRACT.md §2.
//
//   - A token is `rl_` + 32 random bytes (base64url). It is shown ONCE, at
//     creation. Only its sha256 is kept, in STATE_DIR/secrets/integration-tokens.json
//     (owner-only), with { id, name, scopes, createdAt, lastUsedAt, revokedAt }.
//   - Scopes: `read` (the read API), `jobs` (claim / heartbeat / complete / fail),
//     `results` (post results). No scope writes the vault.
//   - Created and revoked only from the app's own page in a browser (signed in,
//     Sec-Fetch-Site: same-origin), like server/apiKeys.mjs. Scripts, the MCP and
//     tokens themselves can never mint or revoke a token.
//   - Sent as `Authorization: Bearer rl_…` on /api/v1/* only. A session cookie is
//     not accepted there. 120 requests a minute per token (429 + Retry-After);
//     an unknown or revoked token is 401; a missing scope is 403.
//   - Never logged: the token, or any client data in an error.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const SCOPES = ["read", "jobs", "results"];
const MAX_ACTIVE = 20;
const WRITE_LASTUSED_EVERY_MS = 60_000;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function createIntegrationTokens({ dir, now = Date.now, limitPerMinute = 120 }) {
  const file = path.join(dir, "integration-tokens.json");
  /** @type {{ id: string, name: string, scopes: string[], hash: string, createdAt: number, lastUsedAt: number | null, revokedAt: number | null }[]} */
  let records = [];
  const hits = new Map(); // token id -> request times in the last minute
  let lastWrite = 0;

  // Writes run one after another (a "last used" save can overlap a create or a revoke).
  let chain = Promise.resolve();
  function write() {
    const run = async () => {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ version: 1, tokens: records }), { mode: 0o600 });
      await fs.rename(tmp, file);
      await fs.chmod(file, 0o600).catch(() => {});
      lastWrite = now();
    };
    const next = chain.then(run, run);
    chain = next.catch(() => {});
    return next;
  }
  const pub = (r) => ({ id: r.id, name: r.name, scopes: r.scopes, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, revokedAt: r.revokedAt });

  return {
    async load() {
      try {
        const j = JSON.parse(await fs.readFile(file, "utf8"));
        records = Array.isArray(j?.tokens) ? j.tokens : [];
      } catch {
        records = [];
      }
    },
    /** Every token's public record (never the secret or its hash), newest first. */
    list() {
      return [...records].sort((a, b) => b.createdAt - a.createdAt).map(pub);
    },
    /** Make a token. Returns the secret ONCE; only its hash is stored. */
    async create({ name, scopes }) {
      const nm = String(name ?? "").trim();
      if (!nm || nm.length > 60) throw Object.assign(new Error("Give the token a name (up to 60 characters)."), { status: 400 });
      const sc = [...new Set(Array.isArray(scopes) ? scopes : [])];
      if (!sc.length || sc.some((s) => !SCOPES.includes(s))) throw Object.assign(new Error(`Choose at least one scope of: ${SCOPES.join(", ")}.`), { status: 400 });
      if (records.filter((r) => !r.revokedAt).length >= MAX_ACTIVE) throw Object.assign(new Error(`At most ${MAX_ACTIVE} active tokens: revoke one first.`), { status: 400 });
      const token = `rl_${crypto.randomBytes(32).toString("base64url")}`;
      const rec = { id: `tok_${crypto.randomBytes(5).toString("hex")}`, name: nm, scopes: SCOPES.filter((s) => sc.includes(s)), hash: sha256(token), createdAt: now(), lastUsedAt: null, revokedAt: null };
      records.push(rec);
      await write();
      return { token, record: pub(rec) };
    },
    /** Revoke (kept in the list, marked). Returns false when there is no such active token. */
    async revoke(id) {
      const r = records.find((x) => x.id === id && !x.revokedAt);
      if (!r) return false;
      r.revokedAt = now();
      hits.delete(r.id);
      await write();
      return true;
    },
    /**
     * Judge one /api/v1 request: the bearer token, its scope, its rate. Returns { ok: true, token } or
     * { ok: false, status, code, retryAfter? }. `scope` null: any valid token.
     */
    check(req, scope) {
      const h = String(req.headers?.authorization ?? "");
      const m = /^Bearer\s+(rl_[A-Za-z0-9_-]{20,100})$/.exec(h);
      if (!m) return { ok: false, status: 401, code: "unauthenticated" };
      const hash = sha256(m[1]);
      const r = records.find((x) => {
        const a = Buffer.from(x.hash);
        const b = Buffer.from(hash);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      });
      if (!r || r.revokedAt) return { ok: false, status: 401, code: "unauthenticated" };
      if (scope && !r.scopes.includes(scope)) return { ok: false, status: 403, code: "missing-scope", scope };
      const t = now();
      const recent = (hits.get(r.id) ?? []).filter((x) => t - x < 60_000);
      if (recent.length >= limitPerMinute) {
        hits.set(r.id, recent);
        return { ok: false, status: 429, code: "rate-limited", retryAfter: Math.max(1, Math.ceil((recent[0] + 60_000 - t) / 1000)) };
      }
      recent.push(t);
      hits.set(r.id, recent);
      r.lastUsedAt = t;
      if (t - lastWrite >= WRITE_LASTUSED_EVERY_MS) void write().catch(() => {});
      return { ok: true, token: pub(r) };
    },
  };
}

/**
 * The management routes (behind the app's own sign-in; creating and revoking are browser-only):
 *   GET    /api/settings/integration-tokens             the tokens (never a secret)
 *   POST   /api/settings/integration-tokens             body { name, scopes } → { token } (shown once)
 *   DELETE /api/settings/integration-tokens?id=         revoke
 */
export function createIntegrationTokensApi({ tokens, sendJson }) {
  async function body(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > 10_000) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw Object.assign(new Error("body is not JSON"), { status: 400 });
    }
  }
  return async function handle(req, res, url) {
    if (url.pathname !== "/api/settings/integration-tokens") return false;
    try {
      if (req.method === "GET") return sendJson(res, 200, { ok: true, scopes: SCOPES, tokens: tokens.list() }), true;
      if ((req.method === "POST" || req.method === "DELETE") && req.headers["sec-fetch-site"] !== "same-origin") {
        return sendJson(res, 403, { ok: false, code: "browser-only", message: "Integration tokens are made and revoked in RankLens itself (Imports → API connections)." }), true;
      }
      if (req.method === "POST") {
        const b = await body(req);
        const made = await tokens.create({ name: b.name, scopes: b.scopes });
        return sendJson(res, 201, { ok: true, token: made.token, record: made.record, shownOnce: true }), true;
      }
      if (req.method === "DELETE") {
        const ok = await tokens.revoke(url.searchParams.get("id") || "");
        return sendJson(res, ok ? 200 : 404, { ok, ...(ok ? { tokens: tokens.list() } : { code: "no-such-token" }) }), true;
      }
      return sendJson(res, 405, { ok: false, code: "method" }), true;
    } catch (e) {
      return sendJson(res, e?.status ?? 500, { ok: false, code: "integration-tokens", message: String(e?.message || e) }), true;
    }
  };
}
