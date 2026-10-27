#!/usr/bin/env node
// ---------------------------------------------------------------------------
// The third copy (docs/DATA-PLAN.md §3.3): once a week this brings RankLens's newest off-server backup set down to this Mac, so the
// history survives losing both the Hostinger disk AND the Cloudflare account. Server + R2 + Mac is the "3-2-1" rule.
//
//   node tools/backup-pull/pull.mjs [--dry-run] [--dir ~/RankLens-backups]
//
// READ-ONLY. It lists and downloads; it never writes, deletes or changes anything in R2. Make it a token that can only read (R2 →
// Manage API tokens → Object Read only, on the ranklens-backups bucket), so even a bug here cannot touch the bucket.
//
// Settings come from the environment (the launchd file loads them from ~/.ranklens-backup-pull.env):
//   RANKLENS_R2_ACCOUNT_ID, RANKLENS_R2_ACCESS_KEY_ID, RANKLENS_R2_SECRET_ACCESS_KEY   (the read-only token)
//   RANKLENS_R2_BUCKET   (default ranklens-backups)
//
// What lands in <dir>/sets/<date>/: the set's .gz files exactly as R2 holds them, and manifest.json. Each file is gunzipped through a
// hash and compared with the manifest before it counts; a set that does not match is deleted and the run fails.
//
// What is kept here: the newest 8 sets pulled, every first-of-the-month set (pulled if missing), and the archives of deleted clients.
// Nothing else is deleted from this folder, and nothing is ever deleted from R2.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { createR2Client } = await import(path.join(HERE, "../../server/r2Client.mjs"));
const { r2ConfigFromEnv } = await import(path.join(HERE, "../../server/offsiteBackup.mjs"));
const { manifestKey, placeInside } = await import(path.join(HERE, "../../server/backupNames.mjs"));

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const dirArg = args.indexOf("--dir");
const ROOT = path.resolve((dirArg >= 0 ? args[dirArg + 1] : process.env.RANKLENS_BACKUP_PULL_DIR) || path.join(os.homedir(), "RankLens-backups"));
const KEEP_NEWEST = 8;
const log = (m) => console.log(`${new Date().toISOString()} ${m}`);

const config = r2ConfigFromEnv(process.env);
if (!config.ok) {
  console.error(`Not set up: ${config.reason}. See tools/backup-pull/README.md.`);
  process.exit(2);
}
const r2 = createR2Client(config);

/** Download one object to `dest` (gunzip-checking when `expect` is given). */
async function download(key, dest, expect) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.partial`;
  await pipeline(Readable.fromWeb(await r2.get(key)), fs.createWriteStream(tmp));
  if (expect) {
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of fs.createReadStream(tmp).pipe(zlib.createGunzip())) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    if (hash.digest("hex") !== expect.sha256 || bytes !== expect.rawBytes) {
      await fsp.rm(tmp, { force: true });
      throw new Error(`${key} does not match its manifest`);
    }
  }
  await fsp.rename(tmp, dest);
}

async function readJson(key) {
  const chunks = [];
  for await (const c of Readable.fromWeb(await r2.get(key))) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function pullSet(date) {
  const dir = path.join(ROOT, "sets", date);
  if (fs.existsSync(path.join(dir, "manifest.json"))) return false; // already here, complete (the manifest is written last)
  const manifest = await readJson(`sets/${date}/manifest.json`);
  log(`pulling set ${date}: ${manifest.files.length} files`);
  if (dryRun) return true;
  try {
    for (const f of manifest.files) await download(manifestKey(f.key), placeInside(dir, f.name, ".gz"), f); // names and keys from the manifest are checked (backupNames.mjs)
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true });
    throw e;
  }
  await fsp.writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 1));
  return true;
}

const objects = await r2.list("");
const complete = [...new Set(objects.filter((o) => /^sets\/\d{4}-\d{2}-\d{2}\/manifest\.json$/.test(o.key)).map((o) => o.key.split("/")[1]))].sort();
if (!complete.length) {
  console.error("No finished backup set in R2 yet.");
  process.exit(1);
}
const newest = complete.at(-1);
const wanted = new Set([newest]);
// Every first-of-the-month set (the first set of each month that R2 still holds).
const firstOfMonth = new Map();
for (const d of complete) if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
for (const d of firstOfMonth.values()) wanted.add(d);

let pulled = 0;
for (const d of [...wanted].sort()) if (await pullSet(d)) pulled++;

// Archives of deleted clients: small, kept 13 months in R2, kept here for good.
for (const o of objects.filter((o) => /^archive\/[^/]+\/\d{4}-\d{2}-\d{2}\.tar\.gz$/.test(o.key))) {
  const dest = path.join(ROOT, o.key);
  if (fs.existsSync(dest)) continue;
  log(`pulling ${o.key}`);
  if (!dryRun) await download(o.key, dest);
  pulled++;
}

// Local retention: the newest 8 sets pulled, plus every first-of-the-month set.
let removed = 0;
if (!dryRun && fs.existsSync(path.join(ROOT, "sets"))) {
  const local = (await fsp.readdir(path.join(ROOT, "sets"))).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const firstLocal = new Map();
  for (const d of local) if (!firstLocal.has(d.slice(0, 7))) firstLocal.set(d.slice(0, 7), d);
  const keep = new Set([...local.slice(-KEEP_NEWEST), ...firstLocal.values()]);
  for (const d of local) if (!keep.has(d)) {
    await fsp.rm(path.join(ROOT, "sets", d), { recursive: true, force: true });
    removed++;
    log(`removed old local set ${d}`);
  }
  await fsp.writeFile(path.join(ROOT, "state.json"), JSON.stringify({ lastPullAt: new Date().toISOString(), newestSet: newest, sets: local.filter((d) => keep.has(d)) }, null, 1));
}
log(`${dryRun ? "dry run: " : ""}done. newest set in R2: ${newest}; ${pulled} item(s) ${dryRun ? "to pull" : "pulled"}; ${removed} old local set(s) removed; folder ${ROOT}`);
