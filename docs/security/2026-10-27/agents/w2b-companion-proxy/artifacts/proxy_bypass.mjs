// Local check: does a scheme-relative rewrite ("//host/v1/jobs") skip the mount's spend reservation?
// Real server/index.mjs imported in-process on loopback, dummy password, no provider keys; ceilings tiny.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const REPO = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { hashPassword } = await import(REPO + "/server/auth.mjs");
const stateDir = fs.mkdtempSync(path.join(process.env.TMPDIR, "st-"));
const port = 21000 + Math.floor(Math.random() * 9000);
Object.assign(process.env, {
  PORT: String(port), RANKLENS_PASSWORD_HASH: hashPassword("dummy pw"), RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
  RANKLENS_STATE_DIR: stateDir, RANKLENS_VAULT_DIR: "", RANKLENS_DATA_DIR: path.join(stateDir, "companion"), PUBLIC_BASE_URL: "", RANKLENS_TRUSTED_PROXIES: "0",
  RANKLENS_GSC_INGEST: "0", RANKLENS_PLACEMENT_MONITOR: "0", RANKLENS_RANK_SCHEDULER: "0",
  MAX_DATAFORSEO_USD_PER_DAY: "0.01", MAX_AHREFS_UNITS_PER_DAY: "10",
});
await import(REPO + "/server/index.mjs");
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 100; i++) { try { await fetch(base + "/healthz"); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: "dummy pw" }), redirect: "manual" });
const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
const H = { cookie, "sec-fetch-site": "same-origin" };
const body = { kind: "serp-check", provider: { name: "dataforseo", mode: "standard" }, items: [{ id: "a", keyword: "x", depth: 100 }] };
const out = [];
async function post(p, b = body) {
  const r = await fetch(base + p, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify(b) });
  out.push({ path: p, status: r.status, body: (await r.text()).slice(0, 140) });
}
const spend = async () => { const x = await (await fetch(base + "/api/spend", { headers: H })).json(); return { usd: x.dataforseoUsd, max: x.maxUsd, ahrefsUnits: x.ahrefsUnits }; };
out.push({ before: await spend() });
for (const p of ["/api/companion/v1/jobs", "/api/companion/v1/jobs/", "/api/companion//localhost/v1/jobs", "/api/companion//x/v1/jobs", "/api/companion/%2f%2fx/v1/jobs", "/api/companion/%5Cx/v1/jobs", "/api/companion/./v1/jobs", "/api/companion/V1/jobs"]) await post(p);
out.push({ after_serp: await spend() });
// Ahrefs: 25 domains = 250 units against a 10-unit ceiling
const dom = { kind: "domain-traffic", items: Array.from({ length: 25 }, (_, i) => ({ id: "d" + i, domain: `d${i}.example` })), provider: { name: "ahrefs", apiKey: "dummy" } };
await post("/api/companion/v1/jobs", dom); await post("/api/companion//x/v1/jobs", dom);
out.push({ after_ahrefs: await spend() });
console.log(JSON.stringify(out, null, 1));
process.exit(0);
