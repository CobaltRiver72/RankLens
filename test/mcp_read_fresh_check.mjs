// The MCP's read copy of the hosted vault is never served stale (2026-10-19).
//
// It used to be reused for 5 minutes whatever happened: the owner fixed something in the app, asked Claude to check, and
// Claude read the copy from before the fix. Now every read (past a 3 s burst window) asks /meta?tables=1 for the version and
// per-table fingerprints, and fetches only the tables that changed.
//
// A REAL hosted-server process on a throwaway state directory; a simulated browser PUTs whole snapshots, as vault.ts does;
// mcp/vaultSource.mjs reads through it, and every request it makes is recorded. Nothing touches a real vault or host.
//
// Run: node test/mcp_read_fresh_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "mcp read fresh check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-mcp-fresh-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;

let child;
let serverLog = "";
async function startServer() {
  child = spawn(process.execPath, [path.join(REPO, "server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
      RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      RANKLENS_STATE_DIR: stateDir,
      RANKLENS_VAULT_DIR: "",
      RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
      PUBLIC_BASE_URL: "",
      RANKLENS_TRUSTED_PROXIES: "0",
      RANKLENS_PLACEMENT_MONITOR: "0",
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (serverLog += c));
  child.stderr.on("data", (c) => (serverLog += c));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start:\n" + serverLog);
}

const realFetch = globalThis.fetch;
let browserCookie;
async function browserLogin() {
  const res = await realFetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
    redirect: "manual",
  });
  browserCookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
let mtime;
async function browserPut(data) {
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, {
    method: "PUT",
    headers: {
      cookie: browserCookie,
      "content-type": "application/json",
      "content-encoding": "gzip",
      "x-vault-counts": JSON.stringify(counts),
      ...(mtime !== undefined ? { "x-vault-base-mtime": String(mtime) } : {}),
    },
    body: zlib.gzipSync(JSON.stringify(data)),
  });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  mtime = body.mtimeMs;
}

// Every request the MCP side makes, as "METHOD path".
const seen = [];
globalThis.fetch = (url, init) => {
  const u = new URL(String(url));
  if (!u.pathname.startsWith("/auth/")) seen.push(`${init?.method || "GET"} ${u.pathname}${u.search}`);
  return realFetch(url, init);
};
const requests = async (fn) => {
  seen.length = 0;
  const out = await fn();
  return { out, seen: [...seen] };
};
const pastBurst = () => new Promise((r) => setTimeout(r, 3100));

const P1 = { id: "p-fresh-1", name: "Fresh Test Shop", client: null, createdAt: 1, updatedAt: 1 };
const vault = {
  project: [P1],
  workItem: [{ id: "w1", projectId: P1.id, title: "Fix the title tag", status: "todo", createdAt: 1, updatedAt: 1 }],
  linkVendor: [{ id: "v1", domain: "vendor.invalid", updatedAt: 1 }],
};

let failed = false;
try {
  await startServer();
  await browserLogin();
  await browserPut(vault);

  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { loadFromVault, invalidateVaultCache } = await import("../mcp/vaultSource.mjs");
  const item = (projects) => projects.find((p) => p.project.id === P1.id).workItems[0];

  // 1. Cold: the whole snapshot once (and this version's fingerprints).
  let r = await requests(loadFromVault);
  assert.equal(item(r.out).status, "todo");
  assert.ok(r.seen.includes("GET /__vault/snapshot"), r.seen.join(" | "));
  console.log("✓ cold read fetches the snapshot");

  // 2. Inside the burst window: no request at all.
  r = await requests(loadFromVault);
  assert.deepEqual(r.seen, []);
  console.log("✓ a burst shares one check");

  // 3. Nothing saved: one cheap /meta, no download.
  await pastBurst();
  r = await requests(loadFromVault);
  assert.deepEqual(r.seen, ["GET /__vault/meta?tables=1"]);
  console.log("✓ unchanged vault: /meta only");

  // 4. THE BUG: the owner marks the item done in the app. The very next read sees it, fetching only workItem.
  vault.workItem = [{ ...vault.workItem[0], status: "done", updatedAt: 2 }];
  await browserPut(vault);
  await pastBurst();
  r = await requests(loadFromVault);
  assert.equal(item(r.out).status, "done", "the fix saved in the app must show on the next read");
  assert.deepEqual(r.seen, ["GET /__vault/meta?tables=1", "GET /__vault/tables?names=workItem&hashes=1"]);
  console.log("✓ a fix saved in the app shows on the next read (only workItem fetched)");

  // 5. A table no tool reads changed (the vendor directory): nothing fetched, copy kept.
  vault.linkVendor = [{ ...vault.linkVendor[0], updatedAt: 3 }];
  await browserPut(vault);
  await pastBurst();
  r = await requests(loadFromVault);
  assert.deepEqual(r.seen, ["GET /__vault/meta?tables=1"]);
  assert.equal(item(r.out).status, "done");
  console.log("✓ an unread table changing costs no download");

  // 6. Two read tables change at once: both fetched in one request, the project re-split.
  vault.project = [{ ...P1, name: "Fresh Test Shop Renamed", updatedAt: 4 }];
  vault.workItem = [...vault.workItem, { id: "w2", projectId: P1.id, title: "Second item", status: "todo", createdAt: 4, updatedAt: 4 }];
  await browserPut(vault);
  await pastBurst();
  r = await requests(loadFromVault);
  const p = r.out.find((x) => x.project.id === P1.id);
  assert.equal(p.project.name, "Fresh Test Shop Renamed");
  assert.equal(p.workItems.length, 2);
  assert.equal(r.seen.length, 2, r.seen.join(" | "));
  assert.match(r.seen[1], /^GET \/__vault\/tables\?names=(project%2CworkItem|workItem%2Cproject)&hashes=1$/);
  console.log("✓ several changed tables come in one request");

  // 7. refresh_data still drops the copy outright.
  invalidateVaultCache();
  r = await requests(loadFromVault);
  assert.ok(r.seen.includes("GET /__vault/snapshot"));
  assert.equal(r.out.find((x) => x.project.id === P1.id).workItems.length, 2);
  console.log("✓ refresh_data refetches the whole snapshot");

  // 8. Parallel calls after a change share one catch-up.
  vault.workItem = vault.workItem.map((w) => ({ ...w, status: "doing", updatedAt: 5 }));
  await browserPut(vault);
  await pastBurst();
  r = await requests(() => Promise.all([loadFromVault(), loadFromVault(), loadFromVault()]));
  assert.ok(r.out.every((ps) => ps.find((x) => x.project.id === P1.id).workItems.every((w) => w.status === "doing")));
  assert.equal(r.seen.length, 2, r.seen.join(" | "));
  console.log("✓ parallel reads share one catch-up");

  console.log("\nALL PASS");
} catch (e) {
  failed = true;
  console.error(e);
  console.error(serverLog.slice(-3000));
} finally {
  child?.kill();
  fs.rmSync(stateDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
