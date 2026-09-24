// scripts/vault-pull.mjs end to end: a real hosted server on a throwaway state
// directory, and the pull script writing into a throwaway backup folder.
//
// What it proves: a pull writes a byte-exact copy of what the server holds; a
// row-count drop keeps the previous copy permanently and alarms (exit 2) but
// still writes today's; and the NEXT pull does not alarm again — it compares
// against today, not against the larger file forever. Bookkeeping keys
// ("~tombstones") shrinking is not a drop.
//
// SAFETY: temp directories only; the server listens on 127.0.0.1; nothing
// touches ~/.ranklens or ~/ranklens-data, and RANKLENS_PULL_QUIET keeps the
// alarm off the screen (the exit code still carries it).
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/vault_pull_check.ts
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}

const PASSWORD = "pull check password";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pull-state-"));
const pullDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pull-out-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, [path.resolve("server/index.mjs")], {
  env: {
    ...process.env,
    PORT: String(port),
    RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
    RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
    RANKLENS_STATE_DIR: stateDir,
    RANKLENS_VAULT_DIR: "",
    RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
    RANKLENS_GSC_INGEST: "0",
    PUBLIC_BASE_URL: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (c) => (serverLog += c));
server.stderr.on("data", (c) => (serverLog += c));

function pull() {
  const r = spawnSync(process.execPath, [path.resolve("scripts/vault-pull.mjs")], {
    env: { ...process.env, RANKLENS_URL: base, RANKLENS_PASSWORD: PASSWORD, RANKLENS_PULL_DIR: pullDir, RANKLENS_PULL_QUIET: "1" },
    encoding: "utf8",
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const files = () => fs.readdirSync(pullDir).filter((f) => f.endsWith(".json") && !f.endsWith(".counts.json")).sort();

async function main() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
    redirect: "manual",
  });
  const cookie = (login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")) || "").split(";")[0];
  let mtime: number | null = null;
  const put = async (data: object) => {
    const body = JSON.stringify(data);
    const res = await fetch(`${base}/__vault/snapshot`, {
      method: "PUT",
      headers: {
        cookie,
        "content-encoding": "gzip",
        "x-vault-counts": "{}",
        "x-vault-allow-shrink": "1",
        ...(mtime !== null ? { "x-vault-base-mtime": String(mtime) } : {}),
      },
      body: zlib.gzipSync(body),
    });
    const j = (await res.json()) as { mtimeMs: number };
    mtime = j.mtimeMs;
    return { status: res.status, body };
  };
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, projectId: "p1" }));

  console.log("a first pull writes an exact copy");
  const first = await put({ project: [{ id: "p1", name: "Acme" }], queryRow: rows(5), "~tombstones": [{ k: 1 }, { k: 2 }] });
  assert(first.status === 200, `seeded (${first.status})`);
  let r = pull();
  assert(r.code === 0, `exit 0 (${r.code}) ${r.code ? r.out : ""}`);
  assert(files().length === 1 && fs.readFileSync(path.join(pullDir, files()[0]), "utf8") === first.body, "byte-exact copy of what the server stores");
  assert((fs.statSync(path.join(pullDir, files()[0])).mode & 0o777) === 0o600, "owner-only file");

  console.log("bookkeeping shrinking is not a drop");
  await new Promise((res) => setTimeout(res, 20));
  await put({ project: [{ id: "p1", name: "Acme" }], queryRow: rows(5), "~tombstones": [] });
  r = pull();
  assert(r.code === 0 && !/ALARM/.test(r.out), `tombstones expiring does not alarm (${r.code})`);

  console.log("a real drop keeps the larger copy and still backs up");
  await put({ project: [{ id: "p1", name: "Acme" }], queryRow: rows(2), "~tombstones": [] });
  r = pull();
  assert(r.code === 2 && /ROW COUNT DROPPED/.test(r.out) && /queryRow 5→2/.test(r.out), `exit 2 with the table named (${r.code})`);
  const afterDrop = files();
  assert(afterDrop.some((f) => f.endsWith(".pre-shrink.json")), "the pre-shrink copy is kept");
  const latest = afterDrop.filter((f) => !f.includes("pre-shrink")).pop()!;
  assert(JSON.parse(fs.readFileSync(path.join(pullDir, latest), "utf8")).queryRow.length === 2, "today's pull was written too");

  console.log("…and the next pull is back to normal");
  r = pull();
  assert(r.code === 0 && !/ALARM/.test(r.out), `no repeated alarm the day after (${r.code})`);
  assert(files().some((f) => f.endsWith(".pre-shrink.json")), "the pre-shrink copy is still there");
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    server.kill();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(pullDir, { recursive: true, force: true });
    if (failures) {
      console.error(`\n${failures} FAILURE(S)`);
      console.error(serverLog.split("\n").slice(-15).join("\n"));
      process.exit(1);
    }
    console.log("\nall vault-pull checks passed");
  });
