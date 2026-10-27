import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hashPassword } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/auth.mjs";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "rl-probe-"));
const port = 20000 + Math.floor(Math.random() * 20000);
Object.assign(process.env, { PORT: String(port), RANKLENS_PASSWORD_HASH: hashPassword("throwaway check"), RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"), RANKLENS_STATE_DIR: stateDir, RANKLENS_VAULT_DIR: path.join(stateDir,"vault"), RANKLENS_DATA_DIR: path.join(stateDir, "companion"), PUBLIC_BASE_URL: "", RANKLENS_TRUSTED_PROXIES: "0", GOOGLE_OAUTH_CLIENT_ID: "", GOOGLE_OAUTH_CLIENT_SECRET: "", RANKLENS_GSC_INGEST: "0", RANKLENS_PLACEMENT_MONITOR: "0", RANKLENS_RANK_SCHEDULER: "0", DATAFORSEO_LOGIN: "", DATAFORSEO_PASSWORD: "" });
let logbuf = "";
const ow = process.stdout.write.bind(process.stdout), ew = process.stderr.write.bind(process.stderr);
process.stdout.write = (c, ...a) => { logbuf += c; return true; };
process.stderr.write = (c, ...a) => { logbuf += c; return true; };
await import("/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/index.mjs");
const dl = Date.now() + 40000;
while (!new RegExp(`listening on :${port}\\b`).test(logbuf)) { if (Date.now() > dl) { ew("no start\n" + logbuf); process.exit(1);} await new Promise(r=>setTimeout(r,100)); }
const base = `http://127.0.0.1:${port}`;
const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: "throwaway check" }), redirect: "manual" });
const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
const same = { cookie, "sec-fetch-site": "same-origin" };
const s = { base, log: () => logbuf, async app(method, p, body) { const r = await fetch(`${base}${p}`, { method, headers: { ...same, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; }, async v1(token, method, p) { const r = await fetch(`${base}${p}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} }); return { status: r.status, body: await r.json().catch(() => null) }; }, async stop() {} };
const out = [];
const hdrs = (r) => ["content-type","cache-control","set-cookie","access-control-allow-origin","content-security-policy","x-frame-options","strict-transport-security","server","x-powered-by"].map(k=>[k,r.headers.get(k)]).filter(([,v])=>v);
async function probe(label, path, init = {}) {
  try {
    const r = await fetch(s.base + path, { redirect: "manual", ...init });
    const t = await r.text();
    out.push({ label, status: r.status, ct: r.headers.get("content-type"), acao: r.headers.get("access-control-allow-origin"), xpb: r.headers.get("x-powered-by"), csp: !!r.headers.get("content-security-policy"), body: t.slice(0, 160) });
  } catch (e) { out.push({ label, err: String(e.message).slice(0,100) }); }
}
const origin = { origin: "https://evil.example" };
await probe("healthz", "/healthz");
await probe("auth/me", "/auth/me");
await probe("env", "/.env");
await probe("debug", "/debug");
await probe("metrics", "/metrics");
await probe("admin", "/admin");
await probe("config", "/config");
await probe("status", "/status");
await probe("api/config", "/api/config");
await probe("vault meta unauth", "/__vault/meta");
await probe("api/providers unauth", "/api/providers");
await probe("v1 no token", "/api/v1/me");
await probe("v1 bad token", "/api/v1/me", { headers: { authorization: "Bearer rl_" + "a".repeat(43) } });
await probe("r bad", "/r/abc");
await probe("r malformed", "/r/%E0%A4%A");
await probe("static traversal", "/..%2f..%2fserver/index.mjs");
await probe("static src", "/server/index.mjs");
await probe("login", "/login?next=//evil.example");
await probe("options", "/api/spend", { method: "OPTIONS", headers: origin });
await probe("cors probe authed-less", "/healthz", { headers: origin });
await probe("callback bad state", "/api/companion/v1/gsc/callback?code=x&state=y");
await probe("callback err xss", "/api/companion/v1/gsc/callback?error=%3Cscript%3Ealert(1)%3C/script%3E");
await probe("login post bad body", "/auth/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=x" });
await probe("TRACE", "/healthz", { method: "TRACE" });
await probe("api unknown unauth", "/api/nope");
// authed error bodies
const a = await s.app("GET", "/api/learn/x");
out.push({ label: "authed learn", status: a.status, body: JSON.stringify(a.body).slice(0,200) });
const b = await s.app("POST", "/api/evidence/run?client=../../etc");
out.push({ label: "authed evidence", status: b.status, body: JSON.stringify(b.body).slice(0,200) });
const c = await s.app("GET", "/api/files/zz");
out.push({ label: "files bad", status: c.status, body: JSON.stringify(c.body).slice(0,200) });
const d = await s.v1(null, "GET", "/api/v1/clients");
out.push({ label: "v1 clients no tok", status: d.status, body: JSON.stringify(d.body) });
ow(JSON.stringify(out, null, 1)+"\n");
const log = s.log();
ow("LOG-HAS-SECRET-WORDS: " + JSON.stringify(/password|secret|token/i.test(log) ? log.split("\n").filter(l=>/password|secret|token/i.test(l)).slice(0,5).map(l=>l.slice(0,160)) : "none") + "\n");
await s.stop();
process.exit(0);
