// Integration tokens and the /api/v1 gate (docs/LINKMAP-API-CONTRACT.md §2): hashed storage, browser-only creation,
// scopes, 401 / 403 / 429, no session cookie on /api/v1. Unit checks of the store with a fake clock, then a real
// server on a throwaway state directory (nothing real, no keys).
// Run: node test/integration_tokens_check.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createIntegrationTokens } from "../server/integrationTokens.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const bearer = (t) => ({ headers: { authorization: `Bearer ${t}` } });

// --- the store -------------------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-tok-"));
  let clock = 1_000_000;
  const store = createIntegrationTokens({ dir, now: () => clock });
  await store.load();
  await assert.rejects(store.create({ name: "", scopes: ["read"] }), /name/);
  await assert.rejects(store.create({ name: "x", scopes: [] }), /scope/);
  await assert.rejects(store.create({ name: "x", scopes: ["write-the-vault"] }), /scope/);
  const { token, record } = await store.create({ name: "LinkMap", scopes: ["jobs", "read", "read"] });
  assert.match(token, /^rl_[A-Za-z0-9_-]{43}$/, "rl_ + 32 random bytes, base64url");
  assert.deepEqual(record.scopes, ["read", "jobs"], "scopes de-duplicated, in a fixed order");
  const file = path.join(dir, "integration-tokens.json");
  const raw = fs.readFileSync(file, "utf8");
  assert.ok(!raw.includes(token), "the secret is never stored");
  assert.ok(raw.includes(crypto.createHash("sha256").update(token).digest("hex")), "only its sha256");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, "owner-only");
  assert.ok(!JSON.stringify(store.list()).includes("hash"), "a listing never carries the hash");

  assert.deepEqual(store.check({ headers: {} }, "read"), { ok: false, status: 401, code: "unauthenticated" });
  assert.equal(store.check({ headers: { authorization: "Bearer rl_" + "x".repeat(43) } }, "read").status, 401, "an unknown token");
  assert.equal(store.check({ headers: { authorization: `Basic ${token}` } }, "read").status, 401, "only Bearer");
  assert.equal(store.check(bearer(token), "read").ok, true);
  assert.equal(store.check(bearer(token), "results").status, 403, "a scope it was not given");
  assert.equal(store.check(bearer(token), "results").code, "missing-scope");
  assert.equal(store.check(bearer(token), null).ok, true, "any valid token, no scope asked");

  // 120 a minute, then 429 with Retry-After; the window slides.
  clock = 2_000_000;
  let last;
  for (let i = 0; i < 120; i++) last = store.check(bearer(token), "read");
  assert.equal(last.ok, true, "the 120th is allowed");
  const over = store.check(bearer(token), "read");
  assert.equal(over.status, 429);
  assert.equal(over.retryAfter, 60);
  clock += 30_000;
  assert.equal(store.check(bearer(token), "read").retryAfter, 30, "30 s later: 30 s to wait");
  clock += 31_000;
  assert.equal(store.check(bearer(token), "read").ok, true, "the window slid");

  // A second token has its own count.
  const b = await store.create({ name: "Other", scopes: ["read"] });
  for (let i = 0; i < 120; i++) store.check(bearer(b.token), "read");
  assert.equal(store.check(bearer(b.token), "read").status, 429);
  assert.equal(store.check(bearer(token), "read").ok, true, "another token is not affected");

  // Revoke: 401 from then on; kept in the list, marked; a restart remembers.
  assert.equal(await store.revoke(record.id), true);
  assert.equal(await store.revoke(record.id), false, "already revoked");
  assert.equal(store.check(bearer(token), "read").status, 401);
  assert.ok(store.list().find((t) => t.id === record.id).revokedAt);
  const again = createIntegrationTokens({ dir, now: () => clock });
  await again.load();
  assert.equal(again.check(bearer(token), "read").status, 401, "still revoked after a restart");
  assert.equal(again.check(bearer(b.token), "read").ok, true, "the other token still works after a restart");
  for (let i = 0; i < 19; i++) await store.create({ name: `t${i}`, scopes: ["read"] });
  await assert.rejects(store.create({ name: "one too many", scopes: ["read"] }), /At most 20/);
  fs.rmSync(dir, { recursive: true, force: true });
  ok("tokens: rl_ + 32 bytes, hashed and owner-only, scopes, 401 / 403, 120 a minute with a sliding window and Retry-After, revoke survives a restart");
}

// --- over HTTP, on a real server ----------------------------------------------------------------
const srv = await startThrowawayServer();
try {
  // Making a token is browser-only.
  assert.equal((await fetch(`${srv.base}/api/settings/integration-tokens`, { method: "POST", headers: { cookie: srv.cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "x", scopes: ["read"] }) })).status, 403, "a script (no Sec-Fetch-Site) cannot make a token");
  assert.equal((await fetch(`${srv.base}/api/settings/integration-tokens`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ name: "x", scopes: ["read"] }) })).status, 401, "signed out: nothing");
  const bad = await srv.app("POST", "/api/settings/integration-tokens", { name: "x", scopes: ["everything"] });
  assert.equal(bad.status, 400);
  const made = await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap (test)", scopes: ["read", "jobs", "results"] });
  assert.equal(made.status, 201);
  assert.equal(made.body.shownOnce, true);
  const T = made.body.token;
  const list = await srv.app("GET", "/api/settings/integration-tokens");
  assert.ok(!JSON.stringify(list.body).includes(T), "the secret is never listed");
  assert.equal(list.body.tokens.length, 1);

  // /api/v1: the token works; a session cookie does not; a token cannot make tokens.
  const me = await srv.v1(T, "GET", "/api/v1/me");
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.token, { name: "LinkMap (test)", scopes: ["read", "jobs", "results"] });
  assert.equal(me.body.schemaVersion, 1);
  assert.equal((await fetch(`${srv.base}/api/v1/me`, { headers: { cookie: srv.cookie } })).status, 401, "a session cookie is not accepted on /api/v1");
  assert.equal((await srv.v1(null, "GET", "/api/v1/me")).status, 401);
  assert.equal((await srv.v1("rl_" + "A".repeat(43), "GET", "/api/v1/me")).status, 401);
  assert.equal((await srv.v1(T, "GET", "/api/v1/nonsense")).status, 404, "unknown route: only to a valid token");
  assert.equal((await srv.v1(null, "GET", "/api/v1/nonsense")).status, 401);
  const viaToken = await fetch(`${srv.base}/api/settings/integration-tokens`, { method: "POST", ...bearer(T), headers: { authorization: `Bearer ${T}`, "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ name: "mine", scopes: ["read"] }) });
  assert.equal(viaToken.status, 401, "a token cannot mint tokens (the management routes need the app's own sign-in)");
  assert.equal(me.headers.get("cache-control"), "no-store");

  // A token with fewer scopes; the 429 over HTTP; failed attempts are limited per address.
  const narrow = await srv.app("POST", "/api/settings/integration-tokens", { name: "read only", scopes: ["read"] });
  assert.deepEqual((await srv.v1(narrow.body.token, "GET", "/api/v1/me")).body.token.scopes, ["read"]);
  let r;
  for (let i = 0; i < 125; i++) r = await srv.v1(narrow.body.token, "GET", "/api/v1/me");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) >= 1);
  assert.equal((await srv.v1(T, "GET", "/api/v1/me")).status, 200, "another token is unaffected");

  // Revoke over HTTP (browser-only too).
  assert.equal((await fetch(`${srv.base}/api/settings/integration-tokens?id=${made.body.record.id}`, { method: "DELETE", headers: { cookie: srv.cookie } })).status, 403);
  const rv = await srv.app("DELETE", `/api/settings/integration-tokens?id=${made.body.record.id}`);
  assert.equal(rv.status, 200);
  assert.equal((await srv.v1(T, "GET", "/api/v1/me")).status, 401, "revoked: 401 at once");
  let fails;
  for (let i = 0; i < 40; i++) fails = await srv.v1("rl_" + String(i).padStart(43, "B"), "GET", "/api/v1/me");
  assert.equal(fails.status, 429, "guessing tokens runs into a per-address limit");
  assert.ok(!srv.log().includes(T) && !srv.log().includes(narrow.body.token), "a token is never logged");
  ok("over HTTP: browser-only create / revoke, a script and a token are refused, the secret shown once, a cookie is no good on /api/v1, 401 / 404 / 429, revoke at once, never logged");
} finally {
  await srv.stop();
}
console.log("integration_tokens_check: all passed");
process.exit(0);
