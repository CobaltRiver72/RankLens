import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { hashPassword } = await import(R + "/server/auth.mjs");
const pw = "dummy-pass-1";
const stateDir = fs.mkdtempSync(path.join(process.env.TMPDIR, "rl-"));
const port = 31000 + Math.floor(Math.random() * 5000);
Object.assign(process.env, {
  PORT: String(port), RANKLENS_PASSWORD_HASH: hashPassword(pw), RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
  RANKLENS_STATE_DIR: stateDir, RANKLENS_VAULT_DIR: "", RANKLENS_DATA_DIR: path.join(stateDir, "companion"), PUBLIC_BASE_URL: "",
  RANKLENS_TRUSTED_PROXIES: "0", GOOGLE_OAUTH_CLIENT_ID: "", GOOGLE_OAUTH_CLIENT_SECRET: "", RANKLENS_GSC_INGEST: "0",
  RANKLENS_PLACEMENT_MONITOR: "0", RANKLENS_RANK_SCHEDULER: "0", DATAFORSEO_LOGIN: "", DATAFORSEO_PASSWORD: "",
});
await import(R + "/server/index.mjs");
await new Promise((r) => setTimeout(r, 3000));
const base = `http://127.0.0.1:${port}`;
const post = (password, cookie) => fetch(`${base}/auth/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) }, body: new URLSearchParams({ password }) });
const out = [];
const r0 = await post(pw);
const dev = r0.headers.getSetCookie().find((c) => c.startsWith("rl_device=")).split(";")[0];
out.push(["owner first login (no cookie)", r0.status]);
for (let i = 0; i < 5; i++) out.push([`stranger wrong #${i + 1} (no cookie)`, (await post("wrong" + i)).status]);
out.push(["correct pw, no device cookie (MCP / new browser)", (await post(pw)).status]);
out.push(["correct pw, with device cookie", (await post(pw, dev)).status]);
console.log(JSON.stringify(out));
process.exit(0);
