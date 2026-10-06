// End-to-end check of the hosted server's security boundary and the vault's
// write path, against a REAL server process on a throwaway state directory.
//
// SAFETY: RANKLENS_STATE_DIR points at a fresh mkdtemp directory, so the
// server never sees ~/ranklens-data or any real vault. It listens on
// 127.0.0.1 only, on a random port, and is killed when this exits.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/server_check.ts
import { spawn } from "node:child_process";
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

const PASSWORD = "correct horse battery staple";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-server-check-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;

const child = spawn(process.execPath, [path.resolve("server/index.mjs")], {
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
    RANKLENS_MAX_PUT_BYTES: String(4 * 1024 * 1024),
    RANKLENS_MAX_INFLATED_BYTES: String(8 * 1024 * 1024),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
child.stdout.on("data", (c) => (serverLog += c));
child.stderr.on("data", (c) => (serverLog += c));

async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/healthz`);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start:\n" + serverLog);
}

function login(password: string, next = "/", xff?: string) {
  return fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(xff ? { "x-forwarded-for": xff } : {}) },
    body: new URLSearchParams({ password, next }),
    redirect: "manual",
  });
}

async function main() {
  await waitUp();

  console.log("login: a correct password signs in and lands on a same-site path");
  let res = await login(PASSWORD, "/keywords?x=1");
  assert(res.status === 302, `302 on success (got ${res.status})`);
  assert(res.headers.get("location") === "/keywords?x=1", `next honoured (got ${res.headers.get("location")})`);
  const setCookies = res.headers.getSetCookie();
  const cookie = (setCookies.find((c) => c.startsWith("rl_session=")) || "").split(";")[0];
  const deviceCookie = (setCookies.find((c) => c.startsWith("rl_device=")) || "").split(";")[0];
  assert(cookie.startsWith("rl_session="), "a session cookie is issued");
  assert(deviceCookie.startsWith("rl_device="), "and a device cookie, scoped to /auth");
  assert(/Path=\/auth/.test(setCookies.find((c) => c.startsWith("rl_device=")) || ""), "the device cookie is not sent with every request");

  console.log("login: `next` can never leave the site");
  for (const evil of ["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "https://evil.com", "/%5Cevil.com\\"]) {
    res = await login(PASSWORD, evil);
    const loc = res.headers.get("location") || "";
    // Browsers read "\" as "/" and drop TAB/CR/LF, so any of those after the
    // first "/" can turn the Location into "//evil.com".
    assert(
      res.status === 302 && loc.startsWith("/") && !loc.startsWith("//") && !/[\\\t\r\n]/.test(loc),
      `next=${JSON.stringify(evil)} → ${JSON.stringify(loc)}`,
    );
  }
  const page = await (await fetch(`${base}/login?next=${encodeURIComponent('/"><script>alert(1)</script>')}`)).text();
  assert(!page.includes("<script>alert(1)"), "the login page escapes `next`");

  console.log("session: a forged or garbled cookie is a 401, never a 500");
  for (const c of ["rl_session=" + "é".repeat(43), "rl_session=abc.def", "rl_session=" + "x".repeat(5000), "rl_session=."]) {
    const r = await fetch(`${base}/__vault/meta`, { headers: { cookie: c } });
    assert(r.status === 401, `${c.slice(0, 30)}… → ${r.status}`);
  }
  assert((await fetch(`${base}/__vault/meta`, { headers: { cookie } })).status === 200, "the real cookie reads the vault");

  console.log("csp: the policy rides in the HTML too (Hostinger's CDN replaces the header)");
  {
    const meta = `<meta http-equiv="Content-Security-Policy" content="`;
    const login = await fetch(`${base}/login`);
    const html = await login.text();
    assert((login.headers.get("content-security-policy") || "").includes("frame-ancestors 'none'"), "the header still carries the full policy");
    const at = html.indexOf(meta);
    assert(at > 0 && at < html.indexOf("<style>"), "the login page has the meta policy before its first resource");
    assert(html.includes("connect-src 'self'") && !html.slice(at, html.indexOf(">", at)).includes("frame-ancestors"), "the meta policy is the real one, minus frame-ancestors");
    if (fs.existsSync(path.resolve("dist/index.html"))) {
      for (const enc of ["gzip", "identity"]) {
        const r = await fetch(`${base}/keywords`, { headers: { cookie, "accept-encoding": enc } });
        const shell = await r.text();
        const m = shell.indexOf(meta);
        assert(r.status === 200 && m > 0 && m < shell.indexOf("<script"), `the SPA shell (${enc}) has the meta policy before its scripts`);
        assert(shell.split(meta).length === 2, `the SPA shell (${enc}) carries it once`);
      }
    } else console.log("  (skipped the SPA shell: dist/ is not built)");
  }

  console.log("static: a malformed escape is a 400, not a 500");
  const bad = await fetch(`${base}/%E0%A4%A`, { headers: { cookie } });
  assert(bad.status === 400, `/%E0%A4%A → ${bad.status}`);

  console.log("vault: seed, then save on the right base");
  const auth = { cookie };
  const snap = (n: number) => JSON.stringify({ project: [{ id: "p1" }], linkVendor: Array.from({ length: n }, (_, i) => ({ id: i })) });
  const put = (body: string, headers: Record<string, string> = {}) =>
    fetch(`${base}/__vault/snapshot`, {
      method: "PUT",
      headers: { ...auth, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(JSON.parse(body).linkVendor ? { linkVendor: JSON.parse(body).linkVendor.length } : {}), ...headers },
      body: zlib.gzipSync(body),
    });
  res = await put(snap(10));
  const seeded = (await res.json()) as { ok: boolean; mtimeMs: number };
  assert(res.status === 200 && seeded.ok, `seed accepted (${res.status})`);
  res = await put(snap(11), { "x-vault-base-mtime": String(seeded.mtimeMs) });
  const second = (await res.json()) as { mtimeMs: number };
  assert(res.status === 200, `save on the current base accepted (${res.status})`);

  console.log("vault: the precondition cannot be skipped or raced");
  res = await put(snap(12));
  assert(res.status === 428, `no base → 428 (got ${res.status})`);
  res = await put(snap(12), { "x-vault-base-mtime": "abc" });
  assert(res.status === 412, `a non-numeric base is stale, not current → 412 (got ${res.status})`);
  res = await put(snap(12), { "x-vault-base-mtime": String(seeded.mtimeMs) });
  assert(res.status === 412, `an old base → 412 (got ${res.status})`);
  // Several writers on the same CURRENT base, fired together: exactly one may
  // win. Re-read the base first so an earlier check cannot have moved it.
  const current = (await (await fetch(`${base}/__vault/meta`, { headers: auth })).json()) as { mtimeMs: number };
  assert(current.mtimeMs === second.mtimeMs, "the refused saves above left the base where it was");
  const racers = await Promise.all(
    [13, 14, 15, 16].map((n) => put(snap(n), { "x-vault-base-mtime": String(current.mtimeMs) }).then((r) => r.status)),
  );
  assert(racers.filter((s) => s === 200).length === 1, `four racing saves on one base: exactly one 200 (got ${racers.join(",")})`);
  assert(racers.filter((s) => s === 412).length === 3, `…and the other three are 412 stale-base`);

  console.log("vault: a snapshot's mtime is the mtime of the bytes it carries");
  const meta = (await (await fetch(`${base}/__vault/meta`, { headers: auth })).json()) as { mtimeMs: number };
  const body = (await (await fetch(`${base}/__vault/snapshot`, { headers: auth })).json()) as {
    mtimeMs: number;
    data: { linkVendor: unknown[] };
  };
  assert(body.mtimeMs === meta.mtimeMs, "snapshot mtime matches meta");
  assert([13, 14, 15, 16].includes(body.data.linkVendor.length), `the winning write is what is live (${body.data.linkVendor.length} rows)`);

  console.log("vault: a writer that does not know a table cannot erase it");
  {
    // Same rows as what is live, so no shrink rule is involved — only the table.
    const vendors = body.data.linkVendor;
    const withIntake = JSON.stringify({ project: [{ id: "p1" }], linkVendor: vendors, intakeAnswer: [{ id: "a" }, { id: "b" }] });
    res = await put(withIntake, { "x-vault-base-mtime": String(meta.mtimeMs) });
    const grown = (await res.json()) as { mtimeMs: number };
    assert(res.status === 200, `a save adding a new table is accepted (${res.status})`);
    // The same vault as seen by a tab still running the build from before
    // intakeAnswer existed: its dump simply has no such key.
    res = await put(JSON.stringify({ project: [{ id: "p1" }], linkVendor: vendors }), { "x-vault-base-mtime": String(grown.mtimeMs) });
    const refused = (await res.json()) as { code: string; missing: string[] };
    assert(res.status === 409 && refused.code === "tables-missing" && refused.missing.join() === "intakeAnswer", `…and a save without it is refused (${res.status} ${refused.code} ${refused.missing})`);
    // A table browsers never upload (UI state, the sync log) that an older
    // client once did must not block every save after it.
    const intake = [{ id: "a" }, { id: "b" }];
    res = await put(JSON.stringify({ project: [{ id: "p1" }], linkVendor: vendors, intakeAnswer: intake, viewState: [{ id: "v" }] }), { "x-vault-base-mtime": String(grown.mtimeMs) });
    const withLocal = (await res.json()) as { mtimeMs: number };
    assert(res.status === 200, `a vault holding a browser-only table (${res.status})`);
    res = await put(JSON.stringify({ project: [{ id: "p1" }], linkVendor: vendors, intakeAnswer: intake }), { "x-vault-base-mtime": String(withLocal.mtimeMs) });
    const afterLocal = (await res.json()) as { mtimeMs: number };
    assert(res.status === 200, `…is still saved by a client that never uploads it (${res.status})`);
    meta.mtimeMs = afterLocal.mtimeMs;
  }

  console.log("vault: a gzip bomb is refused, and the live vault is untouched");
  const bomb = zlib.gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x20)); // 64 MB of spaces → ~64 KB on the wire
  res = await fetch(`${base}/__vault/snapshot`, {
    method: "PUT",
    headers: { ...auth, "content-encoding": "gzip", "x-vault-counts": "{}", "x-vault-base-mtime": String(meta.mtimeMs) },
    body: bomb,
  });
  assert(res.status === 413, `64 MB inflating body with an 8 MB cap → 413 (got ${res.status})`);
  const after = (await (await fetch(`${base}/__vault/meta`, { headers: auth })).json()) as { mtimeMs: number };
  assert(after.mtimeMs === meta.mtimeMs, "the live vault did not change");
  const leftovers = fs.readdirSync(path.join(stateDir, "vault")).filter((f) => f.endsWith(".tmp"));
  assert(leftovers.length === 0, `no tmp files left behind (${leftovers.join(",")})`);

  console.log("vault: restore rejects garbage instead of throwing");
  const restore = (b: string) => fetch(`${base}/__vault/backups/restore`, { method: "POST", headers: auth, body: b });
  assert((await restore("not json")).status === 400, "a non-JSON body → 400");
  assert((await restore("null")).status === 400, "a null body → 400");
  assert((await restore(JSON.stringify({ name: "../../etc/passwd" }))).status === 400, "a traversal name → 400");
  const backups = (await (await fetch(`${base}/__vault/backups`, { headers: auth })).json()) as { backups: { name: string }[] };
  assert(backups.backups.length > 0, `backups were written (${backups.backups.length})`);
  const corruptName = "ranklens-vault.2026-01-01T00-00-00-000Z.json.gz";
  fs.writeFileSync(path.join(stateDir, "vault", "backups", corruptName), zlib.gzipSync('{"linkVendor":[1,2'));
  res = await restore(JSON.stringify({ name: corruptName }));
  assert(res.status === 422, `a truncated backup is refused → 422 (got ${res.status})`);
  const good = backups.backups[backups.backups.length - 1].name;
  res = await restore(JSON.stringify({ name: good }));
  assert(res.status === 200, `a real backup restores (got ${res.status})`);

  console.log("login: twenty wrong passwords whose bodies arrive late cannot outrun the throttle");
  // The real attack: send every request's HEADERS first, then the bodies. A
  // throttle checked before the body is read lets all of them past before the
  // first failure is counted. The successful logins above cleared the key, so
  // this starts from zero failures.
  const net = await import("node:net");
  const slowLogin = (password: string) =>
    new Promise<{ sock: import("node:net").Socket; body: string; status: Promise<number> }>((resolve) => {
      const body = new URLSearchParams({ password, next: "/" }).toString();
      const sock = net.connect(port, "127.0.0.1", () => {
        sock.write(
          `POST /auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/x-www-form-urlencoded\r\n` +
            `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n`,
        );
        let buf = "";
        const status = new Promise<number>((done) => {
          sock.on("data", (c) => (buf += c));
          sock.on("close", () => done(Number(/^HTTP\/1\.1 (\d{3})/.exec(buf)?.[1] ?? 0)));
        });
        resolve({ sock, body, status });
      });
    });
  const pending = await Promise.all(Array.from({ length: 20 }, (_, i) => slowLogin("wrong-" + i)));
  await new Promise((r) => setTimeout(r, 300)); // every handler is now parked, waiting for its body
  for (const p of pending) p.sock.write(p.body);
  const statuses = await Promise.all(pending.map((p) => p.status));
  const tried = statuses.filter((s) => s === 401).length;
  assert(tried <= 5, `at most 5 of 20 simultaneous attempts were actually checked (got ${tried}: ${statuses.join(",")})`);
  assert(statuses.filter((s) => s === 429).length >= 15, "the rest were throttled (429)");
  res = await login(PASSWORD);
  assert(res.status === 429, `even the right password waits out the window (got ${res.status})`);

  console.log("login: a stranger jamming the shared bucket cannot lock out a known browser");
  const withDevice = (password: string, device: string) =>
    fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: device },
      body: new URLSearchParams({ password, next: "/" }),
      redirect: "manual",
    });
  res = await withDevice(PASSWORD, deviceCookie);
  assert(res.status === 302, `the operator's own browser still signs in (got ${res.status})`);
  const forged = deviceCookie.replace(/.$/, (c) => (c === "A" ? "B" : "A"));
  res = await withDevice(PASSWORD, forged);
  assert(res.status === 429, `a forged device cookie is just a stranger (got ${res.status})`);
  res = await withDevice(PASSWORD, "rl_device=d.00000000-0000-0000-0000-000000000000.bogus");
  assert(res.status === 429, `so is an unsigned one (got ${res.status})`);
  // A known device is still throttled on its own: five wrong guesses lock it too.
  const tries = [];
  for (let i = 0; i < 6; i++) tries.push((await withDevice("wrong-" + i, deviceCookie)).status);
  assert(tries.slice(0, 5).every((t) => t === 401) && tries[5] === 429, `the device bucket has the same 5-per-window limit (${tries.join(",")})`);
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    child.kill();
    fs.rmSync(stateDir, { recursive: true, force: true });
    if (failures) {
      console.error(`\n${failures} FAILURE(S)`);
      console.error(serverLog.split("\n").slice(-20).join("\n"));
      process.exit(1);
    }
    console.log("\nall server checks passed");
  });
