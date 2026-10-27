// Local fake R2 on loopback + run scripts/r2-restore.mjs and tools/backup-pull/pull.mjs against a manifest with a traversal name.
import http from "node:http";
import zlib from "node:zlib";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
const REPO = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const SCR = process.env.TMPDIR;
const work = path.join(SCR, "work");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, "restore-parent"), { recursive: true });
const raw = Buffer.from("MARKER-not-a-real-payload\n");
const gz = zlib.gzipSync(raw);
const sha = crypto.createHash("sha256").update(raw).digest("hex");
const date = "2026-10-27";
const manifest = { files: [{ name: "../ESCAPED-restore.txt", key: `sets/${date}/payload.gz`, sha256: sha, rawBytes: raw.length }] };
const objs = { [`sets/${date}/manifest.json`]: Buffer.from(JSON.stringify(manifest)), [`sets/${date}/payload.gz`]: gz };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.searchParams.get("list-type")) {
    const xml = "<ListBucketResult>" + Object.entries(objs).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size><LastModified>2026-10-27T00:00:00Z</LastModified></Contents>`).join("") + "<IsTruncated>false</IsTruncated></ListBucketResult>";
    return res.end(xml);
  }
  const key = decodeURIComponent(u.pathname).replace(/^\/ranklens-backups\//, "");
  if (objs[key]) { res.setHeader("content-length", objs[key].length); return res.end(objs[key]); }
  res.statusCode = 404; res.end("<Error><Code>NoSuchKey</Code></Error>");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;
Object.assign(process.env, { RANKLENS_R2_ACCOUNT_ID: "fakeaccount", RANKLENS_R2_ACCESS_KEY_ID: "FAKEKEY", RANKLENS_R2_SECRET_ACCESS_KEY: "FAKESECRET", RANKLENS_R2_ENDPOINT: 'http://127.0.0.1:' + port });
const realExit = process.exit;
const run = async (args) => { process.argv = [process.argv[0], args[0], ...args.slice(1)]; let code = 0; process.exit = (c) => { code = c ?? 0; throw new Error("EXIT"); }; try { await import(args[0] + "?" + Math.random()); } catch (e) { if (e.message !== "EXIT") console.log("ERR", e.message); } process.exit = realExit; return { code, o: "" }; };
const out1 = path.join(work, "restore-parent", "restore");
const a = await run([`${REPO}/scripts/r2-restore.mjs`, "--date", "latest", "--out", out1]);
console.log("r2-restore exit", a.code, a.o.trim());
console.log("escaped file exists outside --out:", fs.existsSync(path.join(work, "restore-parent", "ESCAPED-restore.txt")), "| inside out:", fs.existsSync(path.join(out1, "ESCAPED-restore.txt")));
const out2 = path.join(work, "pull-parent", "backups");
fs.mkdirSync(path.join(work, "pull-parent"), { recursive: true });
const b = await run([`${REPO}/tools/backup-pull/pull.mjs`, "--dir", out2]);
console.log("pull exit", b.code, b.o.trim().split("\n").slice(-3).join(" | "));
// pull: dest = <dir>/sets/<date>/<name>.gz -> ../ESCAPED-restore.txt.gz resolves to <dir>/sets/ESCAPED-restore.txt.gz (still inside dir); use depth check
for (const p of ["sets/ESCAPED-restore.txt.gz", `sets/${date}/ESCAPED-restore.txt.gz`]) console.log("pull has", p, fs.existsSync(path.join(out2, p)));
srv.close();
