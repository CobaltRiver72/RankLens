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
// REFUSES to overwrite the previous pull when any table lost rows. A backup job
// that faithfully mirrors a catastrophe is not a backup — the whole point is to
// still hold yesterday's copy when today's is wrong.
//
// Usage:
//   RANKLENS_URL=https://your-host RANKLENS_PASSWORD=... node scripts/vault-pull.mjs
// Options:
//   RANKLENS_PULL_DIR   where to write (default ~/.ranklens/hosted-backups)
//   RANKLENS_PULL_KEEP  how many to keep (default 30)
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

function log(msg) {
  process.stdout.write(`[vault-pull] ${msg}\n`);
}

/** Loud on macOS — a backup that fails silently for six weeks is not a backup. */
async function alarm(title, message) {
  process.stderr.write(`[vault-pull] ALARM: ${title} — ${message}\n`);
  if (process.platform !== "darwin") return;
  try {
    const { spawn } = await import("node:child_process");
    const esc = (s) => String(s).replace(/"/g, '\\"');
    spawn("osascript", ["-e", `display notification "${esc(message)}" with title "RankLens backup: ${esc(title)}"`], {
      stdio: "ignore",
      detached: true,
    }).unref();
  } catch {
    /* notification is best effort; the non-zero exit is the real signal */
  }
}

function countsOf(data) {
  const out = {};
  for (const [k, v] of Object.entries(data)) out[k] = Array.isArray(v) ? v.length : 0;
  return out;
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
  const body = await res.json();
  if (body.ok !== true || !body.data) {
    await alarm("bad snapshot", "server answered without data");
    process.exit(1);
  }

  const counts = countsOf(body.data);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const json = JSON.stringify(body.data);
  const sha = crypto.createHash("sha256").update(json).digest("hex").slice(0, 16);
  log(`pulled ${json.length.toLocaleString()} bytes · ${Object.keys(counts).length} tables · ${total.toLocaleString()} rows · sha ${sha}`);

  // --- compare against the newest previous pull -----------------------------
  const prior = (await fs.readdir(OUT_DIR).catch(() => []))
    .filter((f) => /^ranklens-hosted\.[\dTZ-]+\.json$/.test(f))
    .sort();
  const newest = prior[prior.length - 1];
  if (newest) {
    try {
      const prevCounts = countsOf(JSON.parse(await fs.readFile(path.join(OUT_DIR, newest), "utf8")));
      const lost = Object.entries(prevCounts)
        .filter(([t, n]) => (counts[t] ?? 0) < n)
        .map(([t, n]) => `${t} ${n}→${counts[t] ?? 0}`);
      if (lost.length) {
        // Keep the older, larger copy. Writing this one would destroy the very
        // thing that makes the regression survivable.
        await alarm("ROW COUNT DROPPED", lost.join(", "));
        log("refusing to write — previous pull kept intact");
        process.exit(2);
      }
    } catch {
      log(`could not read ${newest} to compare — writing anyway`);
    }
  }

  // --- write atomically -----------------------------------------------------
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(OUT_DIR, `ranklens-hosted.${stamp}.json`);
  const tmp = `${out}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, json, "utf8");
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
  log(`ok — ${Math.min(all.length, KEEP)} copies held in ${OUT_DIR}`);
}

main().catch(async (e) => {
  await alarm("crashed", String(e?.message || e));
  process.exit(1);
});
