// The Google token carries two permissions (Search Console, Analytics) and Search Console must keep working whatever the owner ticked:
// an OLD token (before Analytics existed), a NEW token with both, and a token where the owner UNTICKED Analytics.
// Run: node test/ga4_scope_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ga4-scope-"));
process.env.RANKLENS_DATA_DIR = dir;
process.env.GOOGLE_OAUTH_CLIENT_ID = "id.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "secret";
const gsc = await import("../companion/gsc.mjs");
const GSC = gsc.SCOPE_SEARCH_CONSOLE;
const GA = gsc.SCOPE_ANALYTICS;
const TOKEN = path.join(dir, "gsc-token.json");

// A fake Google: the token endpoint answers with the scopes the test says; the Search Console and Analytics APIs check the access token.
let tokenAnswer = {};
const calls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  calls.push(u);
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  if (u.startsWith("https://oauth2.googleapis.com/token")) {
    const grant = new URLSearchParams(String(init.body)).get("grant_type");
    return json(200, { access_token: `at-${grant}-${calls.length}`, expires_in: 3600, ...(grant === "authorization_code" ? { refresh_token: "rt-new" } : {}), ...tokenAnswer });
  }
  if (u.startsWith("https://www.googleapis.com/webmasters/v3/sites")) return json(200, { siteEntry: [{ siteUrl: "sc-domain:x.com", permissionLevel: "siteOwner" }] });
  throw new Error(`unexpected call ${u}`);
};

async function connectWith(scope) {
  gsc.disconnect();
  const url = new URL(gsc.buildAuthUrl("http://127.0.0.1:1/cb"));
  tokenAnswer = scope === undefined ? {} : { scope };
  await gsc.handleCallback("code", url.searchParams.get("state"), "http://127.0.0.1:1/cb");
  return url;
}

// The consent URL asks for both, and keeps what was already granted.
{
  const url = new URL(gsc.buildAuthUrl("http://127.0.0.1:1/cb"));
  assert.equal(url.searchParams.get("scope"), `${GSC} ${GA}`);
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
}

// 1. OLD token: written by a build before Analytics (no scopes on file). Search Console works; Analytics is "not granted".
{
  gsc.disconnect();
  fs.writeFileSync(TOKEN, JSON.stringify({ refreshToken: "rt-old", obtainedAt: 1 }));
  let st = gsc.status();
  assert.equal(st.connected, true);
  assert.deepEqual(st.scopes, [GSC]);
  assert.equal(gsc.hasScope(GSC), true);
  assert.equal(gsc.hasScope(GA), false);
  tokenAnswer = { scope: GSC }; // Google's refresh answer for that token
  const sites = await gsc.listSites();
  assert.equal(sites[0].siteUrl, "sc-domain:x.com");
  assert.equal(gsc.hasScope(GA), false);
  assert.equal(JSON.parse(fs.readFileSync(TOKEN, "utf8")).refreshToken, "rt-old", "the refresh token is never touched");
}

// 1b. The same old token, re-consented elsewhere and refreshed: the refresh answer records Analytics.
{
  gsc.disconnect();
  fs.writeFileSync(TOKEN, JSON.stringify({ refreshToken: "rt-old", obtainedAt: 1 }));
  tokenAnswer = { scope: `${GSC} ${GA}` };
  await gsc.getAccessToken();
  assert.equal(gsc.hasScope(GA), true);
  assert.deepEqual(gsc.status().scopes.slice().sort(), [GA, GSC].sort());
}

// 2. NEW token with both permissions.
{
  await connectWith(`${GSC} ${GA}`);
  const st = gsc.status();
  assert.equal(st.connected, true);
  assert.deepEqual(st.scopes.slice().sort(), [GA, GSC].sort());
  assert.equal(gsc.hasScope(GSC), true);
  assert.equal(gsc.hasScope(GA), true);
  assert.equal((await gsc.listSites()).length, 1);
  const saved = JSON.parse(fs.readFileSync(TOKEN, "utf8"));
  assert.equal(saved.refreshToken, "rt-new");
  assert.deepEqual(saved.scopes.slice().sort(), [GA, GSC].sort());
}

// 3. The owner UNTICKED Analytics (granular consent): Search Console connects and syncs exactly as before.
{
  await connectWith(GSC);
  const st = gsc.status();
  assert.equal(st.connected, true);
  assert.equal(st.needsReconnect, undefined);
  assert.deepEqual(st.scopes, [GSC]);
  assert.equal(gsc.hasScope(GSC), true);
  assert.equal(gsc.hasScope(GA), false);
  assert.equal((await gsc.listSites()).length, 1);
}

// 4. Google sent no scope string at all: treated as the old kind of token, not as "everything".
{
  await connectWith(undefined);
  assert.deepEqual(gsc.status().scopes, [GSC]);
  assert.equal(gsc.hasScope(GA), false);
}

// Not connected: no scopes, nothing granted.
{
  gsc.disconnect();
  const st = gsc.status();
  assert.equal(st.connected, false);
  assert.equal(st.scopes, undefined);
  assert.equal(gsc.hasScope(GA), false);
  assert.equal(gsc.hasScope(GSC), false);
}

// A rejected token (invalid_grant) is "needs reconnect", with no scopes granted, whatever it held.
{
  await connectWith(`${GSC} ${GA}`);
  const tok = JSON.parse(fs.readFileSync(TOKEN, "utf8"));
  fs.writeFileSync(TOKEN, JSON.stringify({ ...tok, invalidAt: Date.now(), invalidReason: "invalid_grant" }));
  assert.equal(gsc.status().needsReconnect, true);
  assert.equal(gsc.hasScope(GA), false);
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("ga4_scope_check: ok (old token, new token with both, Analytics unticked)");
