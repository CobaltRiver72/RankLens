import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const REPO = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { hashPassword } = await import(REPO + "/server/auth.mjs");
const stateDir = fs.mkdtempSync(path.join(process.env.TMPDIR, "v07-"));
const port = 31000 + Math.floor(Math.random() * 9000);
Object.assign(process.env, {
  PORT: String(port), RANKLENS_PASSWORD_HASH: hashPassword("dummy pw"), RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
  RANKLENS_STATE_DIR: stateDir, RANKLENS_VAULT_DIR: "", RANKLENS_DATA_DIR: path.join(stateDir, "companion"), PUBLIC_BASE_URL: "", RANKLENS_TRUSTED_PROXIES: "0",
  RANKLENS_GSC_INGEST: "0", RANKLENS_PLACEMENT_MONITOR: "0", RANKLENS_RANK_SCHEDULER: "0", MAX_AHREFS_UNITS_PER_DAY: "10",
});
await import(REPO + "/server/index.mjs");
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 100; i++) { try { await fetch(base + "/healthz"); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: "dummy pw" }), redirect: "manual" });
const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
const H = { cookie, "sec-fetch-site": "same-origin" };
const body = { kind: "domain-traffic", provider: { name: "ahrefs", apiKey: "dummy" }, items: Array.from({ length: 25 }, (_, i) => ({ id: "i" + i, domain: `ex${i}.invalid` })) };
const spend = async () => { const x = await (await fetch(base + "/api/spend", { headers: H })).json(); return x.ahrefsUnits + "/" + x.maxUnits; };
const out = [{ before: await spend() }];
for (const p of ["/api/companion/v1/jobs", "/api/companion//x/v1/jobs"]) {
  const r = await fetch(base + p, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify(body) });
  out.push({ p, status: r.status, text: (await r.text()).slice(0, 200), spendAfter: await spend() });
}
console.log(JSON.stringify(out, null, 1));
process.exit(0);
