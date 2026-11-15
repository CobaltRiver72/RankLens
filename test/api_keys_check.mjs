// API keys saved in the app (server/apiKeys.mjs): kept on the server, never returned, applied to the environment
// at once, restored on removal, changed only from the app in a browser; Test connection on fake providers.
// Run: node test/api_keys_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createApiKeys, createApiKeysApi } from "../server/apiKeys.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-keys-"));
const env = { AHREFS_API_KEY: "env-ahrefs-key-9999" }; // as Hostinger's environment might have it
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "api.openai.com") {
    assert.equal(u.pathname, "/v1/models", "model availability uses a free model-list request");
    return json({ data: [{ id: "gpt-5-nano" }] });
  }
  if (u.hostname === "api.dataforseo.com") {
    if (!/^Basic /.test(init.headers.authorization)) return json({ status_message: "no auth" }, 401);
    return json({ tasks: [{ status_code: 20000, result: [{ login: "me@x.com", money: { balance: 42.5 }, backlinks_subscription_expiry_date: "2027-01-01 00:00:00 +00:00" }] }] });
  }
  if (u.hostname === "api.ahrefs.com") return json({ limits_and_usage: { subscription: "Advanced", units_limit_api_key: 150000, units_usage_api_key: 2500, usage_reset_date: "2026-11-01T00:00:00Z" } });
  if (u.hostname === "www.semrush.com") return { ok: true, status: 200, text: async () => (u.searchParams.get("key") === "bad" ? "ERROR 120 :: WRONG KEY - ID PAIR" : "19960") };
  if (u.hostname === "api.mangools.com") {
    // /kwfinder/limits answers 200 with nothing left for ANY key; only /kwfinder/requests rejects a bad one.
    const good = init.headers?.["x-access-token"] === "mangools-good-key";
    if (u.pathname === "/v3/kwfinder/requests") return good ? json([]) : json({ error: { type: "AuthError", message: "Invalid API Key" } }, 401);
    if (u.pathname === "/v3/kwfinder/limits") return json({ resources: { links: { limit: 1200000, remaining: good ? 1199500 : 0, reset: 10 * 86400 + 3600 } } });
  }
  throw new Error(url);
};
const keys = createApiKeys({ dir, env, fetchImpl, now: () => Date.parse("2026-10-05T12:00:00Z") });
await keys.load();

{
  const st = keys.status();
  assert.equal(st.ahrefs.from, "server environment");
  assert.equal(st.ahrefs.hint, "…9999");
  assert.equal(st.dataforseo.configured, false);
  await keys.save("dataforseo", { login: "me@x.com", password: "s3cret-pass-1234" });
  assert.equal(env.DATAFORSEO_LOGIN, "me@x.com", "applied to the environment at once");
  assert.equal(env.DATAFORSEO_PASSWORD, "s3cret-pass-1234");
  await keys.save("ahrefs", { key: "app-ahrefs-key-1111" });
  assert.equal(env.AHREFS_API_KEY, "app-ahrefs-key-1111", "a saved key wins over the environment's");
  const raw = fs.readFileSync(path.join(dir, "api-keys.json"), "utf8");
  assert.ok(raw.includes("s3cret-pass-1234"), "kept on the server");
  assert.equal(fs.statSync(path.join(dir, "api-keys.json")).mode & 0o777, 0o600, "owner-only file");
  const shown = JSON.stringify(keys.status());
  assert.ok(!shown.includes("s3cret") && !shown.includes("app-ahrefs-key"), "status never contains a key");
  assert.equal(keys.status().dataforseo.hint, "…1234");
  await keys.remove("ahrefs");
  assert.equal(env.AHREFS_API_KEY, "env-ahrefs-key-9999", "removing restores the environment's key");
  await assert.rejects(keys.save("ahrefs", { key: "has space" }), /no spaces/);
  await assert.rejects(keys.save("moz", { key: "x" }), /unknown provider/);
  // A restart reads them back.
  const env2 = {};
  const again = createApiKeys({ dir, env: env2, fetchImpl });
  await again.load();
  assert.equal(env2.DATAFORSEO_PASSWORD, "s3cret-pass-1234");
  ok("saved on the server, applied at once, never returned, owner-only file, restored on removal, kept across restarts");
}
{
  const d = await keys.test("dataforseo");
  assert.equal(d.ok, true);
  assert.match(d.message, /Balance \$42\.50.*Backlinks API: active until 2027-01-01/);
  const a = await keys.test("ahrefs");
  assert.match(a.message, /Advanced.*2,500 used of 150,000/);
  await keys.save("semrush", { key: "bad" });
  const s = await keys.test("semrush");
  assert.equal(s.ok, false);
  assert.match(s.message, /WRONG KEY/);
  await keys.save("semrush", { key: "goodkey" });
  assert.match((await keys.test("semrush")).message, /19,960 API units left/);
  await keys.save("mangools", { key: "mangools-bad-key" });
  const mb = await keys.test("mangools");
  assert.equal(mb.ok, false);
  assert.match(mb.message, /doesn't accept this key \(Invalid API Key\)/, "a bad key is told by /kwfinder/requests, not by limits (which answers 200 for any key)");
  await keys.save("mangools", { key: "mangools-good-key" });
  const mg = await keys.test("mangools");
  assert.equal(mg.ok, true);
  assert.match(mg.message, /Connected\. 1,199,500 backlink rows left this month \(of 1,200,000\), resets in 11 days\./);
  assert.equal(mg.details.backlinkRowsLeft, 1199500);
  assert.equal(env.MANGOOLS_API_KEY, "mangools-good-key", "applied to the environment at once (env MANGOOLS_API_KEY)");
  assert.equal(keys.status().mangools.hint, "…-key");
  assert.ok(!JSON.stringify(keys.status()).includes("mangools-good-key"), "status never contains the key");
  ok("Test connection: DataForSEO balance and Backlinks subscription, Ahrefs plan and units, Semrush units, Mangools backlink rows left — or the provider's error");
}
{
  const sendJson = (res, code, body) => Object.assign(res, { code, body });
  const api = createApiKeysApi({ keys, sendJson });
  const req = (method, headers = {}, body) => Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method, headers });
  const res1 = {};
  await api(req("PUT", {}, { key: "from-a-script-0000" }), res1, new URL("http://x/api/settings/api-keys?provider=semrush"));
  assert.equal(res1.code, 403, "not from a script or the MCP");
  const res2 = {};
  await api(req("PUT", { "sec-fetch-site": "same-origin" }, { key: "from-the-app-5555" }), res2, new URL("http://x/api/settings/api-keys?provider=semrush"));
  assert.equal(res2.code, 200);
  assert.equal(res2.body.providers.semrush.hint, "…5555");
  assert.ok(!JSON.stringify(res2.body).includes("from-the-app"), "the response never carries the key");
  const res3 = {};
  await api(req("GET"), res3, new URL("http://x/api/settings/api-keys"));
  assert.ok(!JSON.stringify(res3.body).includes("s3cret"));
  ok("changes only from the app's page in a browser; no response carries a key");
}
{
  await keys.save("openai", { key: "sk-test-model-availability" });
  const result = await keys.test("openai");
  assert.equal(result.ok, true);
  assert.deepEqual(result.details.slackModels, [{ id: "gpt-4.1", available: false }, { id: "gpt-6-luna", available: false }, { id: "gpt-5-nano", available: true }]);
  assert.ok(!JSON.stringify(result).includes(env.OPENAI_API_KEY));
  ok("OpenAI connection test reports model access without inference calls or exposing the key");
}
console.log("api keys checks passed");
