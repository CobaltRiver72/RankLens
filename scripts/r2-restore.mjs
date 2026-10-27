#!/usr/bin/env node
// Download one off-server backup set from RankLens's R2 bucket, unpacked and
// checked against its manifest. It writes only into --out; it never touches a
// live vault or GSC store — putting a file back is a separate, deliberate step.
//
//   RANKLENS_R2_ACCOUNT_ID=… RANKLENS_R2_ACCESS_KEY_ID=… RANKLENS_R2_SECRET_ACCESS_KEY=… \
//     node scripts/r2-restore.mjs --list
//   … node scripts/r2-restore.mjs --date latest --out ./restore
//
// Downloads from R2 are free (no egress charge).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createR2Client } from "../server/r2Client.mjs";
import { r2ConfigFromEnv, groupSets } from "../server/offsiteBackup.mjs";
import { manifestKey, placeInside } from "../server/backupNames.mjs";

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? dflt : args[i + 1];
};
const cfg = r2ConfigFromEnv();
if (!cfg.ok) {
  console.error(`R2 is ${cfg.reason}`);
  process.exit(2);
}
const r2 = createR2Client(cfg);
const { sets } = groupSets(await r2.list("sets/"));
const complete = sets.filter((s) => s.complete);

if (args.includes("--list") || !args.length) {
  for (const s of complete) console.log(`${s.date}  ${(s.bytes / 1e6).toFixed(1).padStart(8)} MB`);
  console.log(`${complete.length} sets, ${(sets.reduce((n, s) => n + s.bytes, 0) / 1e9).toFixed(2)} GB of ${cfg.capBytes / 1e9} GB`);
  process.exit(0);
}

let date = arg("date", "latest");
if (date === "latest") date = complete.at(-1)?.date;
if (!complete.some((s) => s.date === date)) {
  console.error(`no finished set for ${date}`);
  process.exit(1);
}
const out = path.resolve(arg("out", `./ranklens-restore-${date}`));
fs.mkdirSync(out, { recursive: true });
const chunks = [];
for await (const c of Readable.fromWeb(await r2.get(`sets/${date}/manifest.json`))) chunks.push(c);
const manifest = JSON.parse(Buffer.concat(chunks).toString("utf8"));
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 1));

let bad = 0;
for (const f of manifest.files) {
  // A name from the manifest is a plain file name and lands directly inside --out; its key is an object of this set (server/backupNames.mjs).
  const dest = placeInside(out, f.name);
  manifestKey(f.key);
  const hash = createHash("sha256");
  const tap = new Transform({
    transform(chunk, _e, cb) {
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(await r2.get(f.key)), zlib.createGunzip(), tap, fs.createWriteStream(dest));
  const good = hash.digest("hex") === f.sha256;
  if (!good) bad++;
  console.log(`${good ? "ok " : "BAD"} ${f.name}  ${(f.rawBytes / 1e6).toFixed(1)} MB`);
}
console.log(bad ? `${bad} file(s) did not match the manifest` : `set ${date} restored to ${out}`);
process.exit(bad ? 1 : 0);
