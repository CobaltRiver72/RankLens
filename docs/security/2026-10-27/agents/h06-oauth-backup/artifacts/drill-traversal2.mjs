// Variant: delete-side. A pre-existing file outside scratch is removed by fsp.rm(path.join(scratch,f.name)).
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
const { createRestoreDrill } = await import("/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/restoreDrill.mjs");
const root = process.env.TMPDIR;
const scratchRoot = path.join(root, "offsite", "scratch");
const victim = path.join(root, "offsite", "precious.txt");
fs.mkdirSync(scratchRoot, { recursive: true });
fs.writeFileSync(victim, "pre-existing dummy file\n");
const payload = Buffer.from("x");
const gz = zlib.gzipSync(payload);
const sha = createHash("sha256").update(payload).digest("hex");
let wrote = null;
const manifest = { files: [{ name: "../../precious.txt", key: "sets/2026-01-01/evil.gz", sha256: sha, rawBytes: 1 }] };
const offsite = {
  configured: true, status: () => ({}),
  completeSets: async () => [{ date: "2026-01-01" }],
  manifest: async () => manifest,
  get: async () => Readable.toWeb(Readable.from([gz])),
  record: async () => {}, setAlert: async () => {},
};
const drill = createRestoreDrill({ offsite, scratchRoot, mbps: 1000, inspect: async () => ({ integrity: "ok", tables: {} }), log: { log() {}, warn() {} } });
const before = fs.readFileSync(victim, "utf8");
const r = await drill.runOnce({ date: "2026-01-01" });
console.log("before:", JSON.stringify(before));
console.log("victim exists after:", fs.existsSync(victim));
console.log("run ok:", r.ok);
