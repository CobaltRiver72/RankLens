// Sign-ins (server/signins.mjs): the log, "Sign out every device", and a new password signing every old browser out.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-signins-"));
const secret = crypto.randomBytes(32).toString("hex");
const env = { RANKLENS_STATE_DIR: stateDir, RANKLENS_SESSION_SECRET: secret };
const meta = (base, cookie, extra = {}) => fetch(`${base}/__vault/meta`, { headers: { ...(cookie ? { cookie } : {}), ...extra } }).then((r) => r.status);

let s = await startThrowawayServer({ env, password: "first password" });
try {
  const { base, cookie } = s;
  assert.equal(await meta(base, cookie), 200, "the sign-in works");
  assert.equal(await meta(base, null), 401, "no cookie, no data");

  const bad = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "curl/8.0" }, body: new URLSearchParams({ password: "guess" }), redirect: "manual" });
  assert.equal(bad.status, 401);
  const log = await s.app("GET", "/api/settings/signins");
  assert.equal(log.status, 200);
  assert.deepEqual(log.body.events.map((e) => e.result), ["wrong-password", "ok"], "newest first: the wrong guess, then the sign-in");
  assert.ok(!JSON.stringify(log.body).includes("guess"), "the password tried is never kept");
  assert.equal((await fetch(`${base}/api/settings/signins`)).status, 401, "the log is behind the sign-in");

  // Only a click in the app may sign every device out.
  const noBrowser = await fetch(`${base}/api/settings/signins/sign-out-everywhere`, { method: "POST", headers: { cookie } });
  assert.equal(noBrowser.status, 403);
  assert.equal(await meta(base, cookie), 200, "a refused request changed nothing");

  const out = await s.app("POST", "/api/settings/signins/sign-out-everywhere");
  assert.equal(out.status, 200);
  const fresh = out.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  assert.equal(await meta(base, cookie), 401, "the old cookie stopped working");
  assert.equal(await meta(base, fresh), 200, "the browser that clicked stays signed in");
  assert.ok(out.body.revokedAt > 0);

  // A forged cookie with the right shape but no valid signature.
  const forged = `rl_session=${Buffer.from(JSON.stringify({ issuedAt: Date.now(), epoch: "1.1.x" })).toString("base64url")}.AAAA`;
  assert.equal(await meta(base, forged), 401);
  // Spoofed "internal" headers do not stand in for a session.
  assert.equal(await meta(base, null, { "x-ranklens-internal": "1", "x-forwarded-for": "127.0.0.1" }), 401);

  await s.stop();
  // Same secret, same state, NEW password: every cookie from the old password stops working.
  s = await startThrowawayServer({ env, password: "second password" });
  assert.equal(await meta(s.base, fresh), 401, "a new password signs out every old browser");
  assert.equal(await meta(s.base, s.cookie), 200, "signing in with the new password works");
  const kept = await s.app("GET", "/api/settings/signins");
  assert.equal(kept.body.events.length, 3, "the log survives a restart");
  console.log("signins_check: all checks passed");
} finally {
  await s.stop();
  fs.rmSync(stateDir, { recursive: true, force: true });
}
