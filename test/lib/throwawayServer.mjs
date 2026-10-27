// A real RankLens server on a throwaway state directory, for tests: no keys, nothing real, nothing can spend.
// Used by the /api/v1 tests (tokens, read API, queue, results).
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");

/** `beforeStart(stateDir)` may put things on disk first (for example a seeded market store). */
export async function startThrowawayServer({ env = {}, password = "throwaway check", beforeStart } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-v1-"));
  if (beforeStart) await beforeStart(stateDir);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${port}`;
  let log = "";
  const child = spawn(process.execPath, [path.join(REPO, "server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      RANKLENS_PASSWORD_HASH: hashPassword(password),
      RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      RANKLENS_STATE_DIR: stateDir,
      RANKLENS_VAULT_DIR: "",
      RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
      PUBLIC_BASE_URL: "",
      RANKLENS_TRUSTED_PROXIES: "0",
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
      RANKLENS_GSC_INGEST: "0",
      RANKLENS_PLACEMENT_MONITOR: "0",
      // The vault's backlink rows are moved into their own store by the move below, when a test seeds some (putVault), never on a timer.
      RANKLENS_BACKLINK_MIGRATE: "0",
      RANKLENS_RANK_SCHEDULER: "0",
      DATAFORSEO_LOGIN: "",
      DATAFORSEO_PASSWORD: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (log += c));
  child.stderr.on("data", (c) => (log += c));
  const deadline = Date.now() + 60_000;
  while (!new RegExp(`listening on :${port}\\b`).test(log)) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error("server did not start:\n" + log);
    await new Promise((r) => setTimeout(r, 100));
  }
  while (!/market\s+(store on|\s*store unavailable)/.test(log)) {
    if (Date.now() > deadline) throw new Error("the market store did not start:\n" + log);
    await new Promise((r) => setTimeout(r, 100));
  }
  const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password }), redirect: "manual" });
  const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  const same = { cookie, "sec-fetch-site": "same-origin" };
  return {
    base,
    stateDir,
    cookie,
    log: () => log,
    /** Put a whole vault (a browser's snapshot) on the server. */
    async putVault(data) {
      const seeded = ["backlinkRow", "linkEntity", "domainEntity"].some((t) => Array.isArray(data[t]) && data[t].length > 0);
      // A vault that carries backlink rows is what an older build saved, and the server refuses it once the rows are in their own store: a test
      // that seeds rows puts them where the app now keeps them, by the same move the live server makes (server/backlinkMigrate.mjs).
      if (seeded) await fetch(`${base}/api/backlinks/migrate/rollback?confirm=1`, { method: "POST", headers: same });
      const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
      // A vault that already has data wants the version a browser last saw (428 otherwise); the first put needs none.
      const meta = await (await fetch(`${base}/__vault/meta`, { headers: { cookie } })).json().catch(() => null);
      const baseHeader = typeof meta?.mtimeMs === "number" ? { "x-vault-base-mtime": String(meta.mtimeMs) } : {};
      const r = await fetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { cookie, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts), ...baseHeader }, body: zlib.gzipSync(JSON.stringify(data)) });
      const out = { status: r.status, body: await r.json() };
      if (seeded && r.status === 200) {
        const m = await fetch(`${base}/api/backlinks/migrate?confirm=1`, { method: "POST", headers: same });
        if (m.status !== 202) throw new Error(`the backlink move did not start: ${m.status} ${await m.text()}`);
        for (const end = Date.now() + 60_000; ; ) {
          const st = await (await fetch(`${base}/api/backlinks/migrate`, { headers: same })).json();
          if (st.state === "done" || st.moved) break;
          if (st.state === "failed") throw new Error(`the backlink move failed: ${st.error}`);
          if (Date.now() > end) throw new Error("the backlink move did not finish");
          await new Promise((res) => setTimeout(res, 50));
        }
      }
      return out;
    },
    /** A call the way the app makes it: signed in, from the page. */
    async app(method, p, body) {
      const r = await fetch(`${base}${p}`, { method, headers: { ...same, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
    },
    /** A call the way an integration makes it: a bearer token, no cookie. */
    async v1(token, method, p, body) {
      const r = await fetch(`${base}${p}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
    },
    async stop() {
      try {
        child.kill();
      } catch {}
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}
