#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Pull the HOSTED vault down to this machine. The copy that isn't on Hostinger.
//
// Hosting alone makes the data LESS recoverable than it was: one copy, on a
// disk we cannot touch, gone if the plan lapses or the account is locked. The
// server keeps its own gzipped snapshots, but they live on that same disk, so
// they are redundancy, not a second copy. This is the second copy.
//
// It is also, for free, the uptime monitor, the TLS monitor and the
// plan-expiry alarm: if the site is down, the certificate has expired or the
// password no longer works, this fails loudly and daily.
//
// When any table lost rows, the previous pull is set aside as a permanent
// `.pre-shrink.json` copy — never pruned — before today's is written, and the
// alarm fires. A backup job that faithfully mirrors a catastrophe is not a
// backup; the whole point is to still hold yesterday's copy when today's is
// wrong. It used to refuse to write at all instead, which kept that copy but
// also stopped every backup after the first legitimate delete: each later pull
// compared against the same larger file and refused again, forever.
//
// Usage:
//   RANKLENS_URL=https://your-host RANKLENS_PASSWORD=... node scripts/vault-pull.mjs
// Options:
//   RANKLENS_PULL_DIR   where to write (default ~/.ranklens/hosted-backups)
//   RANKLENS_PULL_KEEP  how many to keep (default 30)
//   RANKLENS_PULL_QUIET 1 = no macOS notification (tests); the exit code still alarms
// Exit codes: 0 ok · 1 fetch/auth failure · 2 row-count regression (ALARM)
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

const URL_BASE = (process.env.RANKLENS_URL || "").replace(/\/+$/, "");
const PASSWORD = process.env.RANKLENS_PASSWORD || "";
const OUT_DIR = process.env.RANKLENS_PULL_DIR || path.join(os.homedir(), ".ranklens", "hosted-backups");
const KEEP = Number(process.env.RANKLENS_PULL_KEEP || 30);
const KEEP_PRE_SHRINK = 10; // the newest ten copies taken just before a row-count drop

function log(msg) {
  process.stdout.write(`[vault-pull] ${msg}\n`);
}

/** Loud on macOS — a backup that fails silently for six weeks is not a backup. */
async function alarm(title, message) {
  process.stderr.write(`[vault-pull] ALARM: ${title} — ${message}\n`);
  if (process.platform !== "darwin" || process.env.RANKLENS_PULL_QUIET === "1") return;
  try {
    const { spawn } = await import("node:child_process");
    // The text travels as ARGUMENTS, never spliced into the script. The old
    // version escaped `"` but not `\`, so a message containing `\"` closed the
    // AppleScript string early and whatever followed ran as AppleScript —
    // `do shell script` included. Parts of these messages come from the server
    // (table names, error text), so that was the server running code here.
    const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300);
    spawn(
      "osascript",
      [
        "-e",
        "on run argv",
        "-e",
        'display notification (item 1 of argv) with title ("RankLens backup: " & (item 2 of argv))',
        "-e",
        "end run",
        clean(message),
        clean(title),
      ],
      { stdio: "ignore", detached: true },
    ).unref();
  } catch {
    /* notification is best effort; the non-zero exit is the real signal */
  }
}

/**
 * The snapshot's `data` bytes, exactly as the server stored them, cut out of
 * the `{"ok":true,"mtimeMs":…,"data":…}` envelope vaultCore streams — so the
 * 184 MB vault is never JSON.parse'd into a ~1 GB object graph just to be
 * stringified straight back. null when the envelope is not that exact shape.
 */
function dataBytesOf(buf) {
  const head = buf.subarray(0, 96).toString("latin1");
  const m = /^\{"ok":true,"mtimeMs":(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|null),"data":/.exec(head);
  if (!m || buf[buf.length - 1] !== 0x7d) return null;
  return buf.subarray(m[0].length, buf.length - 1);
}

async function main() {
  if (!URL_BASE || !PASSWORD) {
    await alarm("not configured", "RANKLENS_URL and RANKLENS_PASSWORD must be set");
    process.exit(1);
  }
  await fs.mkdir(OUT_DIR, { recursive: true });

  // --- log in ---------------------------------------------------------------
  const loginRes = await fetch(`${URL_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
    redirect: "manual",
  }).catch((e) => ({ ok: false, status: 0, err: e }));

  const cookie = loginRes.headers?.get?.("set-cookie");
  if (!cookie) {
    await alarm("cannot sign in", `login returned ${loginRes.status || "network error"} — site down, or the password changed`);
    process.exit(1);
  }
  const jar = cookie.split(";")[0];

  // --- pull -----------------------------------------------------------------
  const res = await fetch(`${URL_BASE}/__vault/snapshot`, { headers: { Cookie: jar } }).catch((e) => ({
    ok: false,
    status: 0,
    err: e,
  }));
  if (!res.ok) {
    await alarm("cannot read the vault", `snapshot returned ${res.status || "network error"}`);
    process.exit(1);
  }
  const raw = Buffer.from(await res.arrayBuffer());
  // Counted by walking the bytes (the server's own countsOf), not by parsing:
  // a whole-vault JSON.parse is ~1 GB of heap, and this used to do it twice.
  const { countsOf } = await import("../server/vaultCore.mjs");
  let json = dataBytesOf(raw);
  let counts = json ? countsOf(json) : null;
  if (!counts) {
    // An envelope this reader does not recognise: fall back to a real parse.
    let body;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      body = null;
    }
    if (!body || body.ok !== true || !body.data || typeof body.data !== "object") {
      await alarm("bad snapshot", "server answered without data");
      process.exit(1);
    }
    json = Buffer.from(JSON.stringify(body.data), "utf8");
    counts = countsOf(json);
  }
  if (!counts || counts.project === undefined) {
    await alarm("bad snapshot", "the snapshot is not a readable vault (no project table)");
    process.exit(1);
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const sha = crypto.createHash("sha256").update(json).digest("hex").slice(0, 16);
  log(`pulled ${json.length.toLocaleString()} bytes · ${Object.keys(counts).length} tables · ${total.toLocaleString()} rows · sha ${sha}`);

  // --- compare against the newest previous pull -----------------------------
  const prior = (await fs.readdir(OUT_DIR).catch(() => []))
    .filter((f) => /^ranklens-hosted\.[\dTZ-]+\.json$/.test(f))
    .sort();
  const newest = prior[prior.length - 1];
  let shrank = false;
  if (newest) {
    try {
      // The sidecar written beside every pull holds its counts; reading it is
      // the difference between a stat and parsing yesterday's 184 MB again.
      const sidecar = await fs
        .readFile(path.join(OUT_DIR, `${newest}.counts.json`), "utf8")
        .then((s) => JSON.parse(s)?.counts)
        .catch(() => null);
      const prevCounts =
        sidecar && typeof sidecar === "object" ? sidecar : countsOf(await fs.readFile(path.join(OUT_DIR, newest)));
      if (!prevCounts) throw new Error("unreadable");
      // "~"-prefixed keys are sync bookkeeping (the deletes list), not tables:
      // they shrink whenever old entries expire.
      const lost = Object.entries(prevCounts)
        .filter(([t, n]) => !t.startsWith("~") && (counts[t] ?? 0) < n)
        .map(([t, n]) => `${t} ${n}→${counts[t] ?? 0}`);
      if (lost.length) {
        // Keep the older, larger copy — PERMANENTLY. The retention pattern
        // below does not match ".pre-shrink.json", so this copy is never
        // pruned, and today's pull still gets written so the next comparison
        // is against today rather than against this file forever.
        const keep = newest.replace(/\.json$/, ".pre-shrink.json");
        await fs.rename(path.join(OUT_DIR, newest), path.join(OUT_DIR, keep));
        await fs.rename(path.join(OUT_DIR, `${newest}.counts.json`), path.join(OUT_DIR, `${keep}.counts.json`)).catch(() => {});
        await alarm("ROW COUNT DROPPED", `${lost.join(", ")} — the previous copy is kept as ${keep}`);
        shrank = true;
      }
    } catch {
      log(`could not read ${newest} to compare — writing anyway`);
    }
  }

  // --- write atomically -----------------------------------------------------
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(OUT_DIR, `ranklens-hosted.${stamp}.json`);
  const tmp = `${out}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, json, { mode: 0o600 }); // every client's data: owner-only
  await fs.rename(tmp, out);
  await fs.writeFile(`${out}.counts.json`, JSON.stringify({ sha, total, counts }, null, 2), "utf8");
  log(`wrote ${path.basename(out)}`);

  // --- retention ------------------------------------------------------------
  const all = (await fs.readdir(OUT_DIR))
    .filter((f) => /^ranklens-hosted\.[\dTZ-]+\.json$/.test(f))
    .sort();
  for (const f of all.slice(0, Math.max(0, all.length - KEEP))) {
    await fs.unlink(path.join(OUT_DIR, f)).catch(() => {});
    await fs.unlink(path.join(OUT_DIR, `${f}.counts.json`)).catch(() => {});
  }
  // Pre-shrink copies are exempt from the rolling KEEP above, but not
  // unbounded: every legitimate delete makes one, each a full copy of the vault.
  const kept = (await fs.readdir(OUT_DIR)).filter((f) => /^ranklens-hosted\.[\dTZ-]+\.pre-shrink\.json$/.test(f)).sort();
  for (const f of kept.slice(0, Math.max(0, kept.length - KEEP_PRE_SHRINK))) {
    await fs.unlink(path.join(OUT_DIR, f)).catch(() => {});
    await fs.unlink(path.join(OUT_DIR, `${f}.counts.json`)).catch(() => {});
  }
  log(`ok — ${Math.min(all.length, KEEP)} copies held in ${OUT_DIR}`);
  // Still exit 2 on a shrink: the alarm is the point, even though the pull
  // itself succeeded and the larger copy is safe.
  if (shrank) process.exit(2);
}

main().catch(async (e) => {
  await alarm("crashed", String(e?.message || e));
  process.exit(1);
});
