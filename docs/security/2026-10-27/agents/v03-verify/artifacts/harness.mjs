import fs from "node:fs"; import fsp from "node:fs/promises"; import path from "node:path"; import zlib from "node:zlib";
import http from "node:http"; import { createHash } from "node:crypto"; import { execFile } from "node:child_process";
import { createRestoreDrill } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/restoreDrill.mjs";
const S = process.cwd();
const body = Buffer.from("attacker body\n"); const gz = zlib.gzipSync(body);
const sha = createHash("sha256").update(body).digest("hex");
const date = "2026-10-27";
const manifest = { files: [{ name: "../../precious.txt", key: "sets/"+date+"/payload.gz", sha256: sha, rawBytes: body.length }] };
// --- check A: server-side restore drill, in-memory fake offsite
const dd = path.join(S, "work/drill"); await fsp.mkdir(path.join(dd, "scratch"), { recursive: true });
const precious = path.join(dd, "precious.txt"); fs.writeFileSync(precious, "PRECIOUS ORIGINAL");
const offsite = { configured: true, completeSets: async () => [{ date }], manifest: async () => manifest,
  get: async () => new Response(gz).body, record: async () => {}, setAlert: async () => {}, status: () => ({}) };
const drill = createRestoreDrill({ offsite, scratchRoot: path.join(dd, "scratch"), log: { log(){}, warn(){} } });
const before = fs.existsSync(precious);
const r = await drill.runOnce({ date });
console.log("A drill: precious existed before:", before, "| exists after:", fs.existsSync(precious), "| ok:", r.ok, "| problems:", JSON.stringify(r.problems));
// --- check B: scripts/r2-restore.mjs against loopback fake R2
const objs = { ["sets/"+date+"/manifest.json"]: Buffer.from(JSON.stringify({ files: [{ name: "../ESCAPED-restore.txt", key: "sets/"+date+"/payload.gz", sha256: sha, rawBytes: body.length }] })), ["sets/"+date+"/payload.gz"]: gz };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"); const key = decodeURIComponent(u.pathname).replace(/^\/[^/]+\//, "");
  if (u.pathname.replace(/\/$/, "").split("/").length === 2 && u.searchParams.get("list-type")) {
    const xml = "<ListBucketResult><IsTruncated>false</IsTruncated>" + Object.entries(objs).filter(([k]) => k.startsWith(u.searchParams.get("prefix")||"")).map(([k, v]) => "<Contents><Key>"+k+"</Key><Size>"+v.length+"</Size><LastModified>2026-10-27T00:00:00Z</LastModified></Contents>").join("") + "</ListBucketResult>";
    res.end(xml); return; }
  if (objs[key]) { res.end(objs[key]); return; } res.statusCode = 404; res.end("no");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const rd = path.join(S, "work/restore-parent"); await fsp.mkdir(rd, { recursive: true });
const env = { PATH: process.env.PATH, RANKLENS_R2_ENDPOINT: "http://127.0.0.1:"+srv.address().port, RANKLENS_R2_ACCOUNT_ID: "a".repeat(32), RANKLENS_R2_ACCESS_KEY_ID: "fakeid", RANKLENS_R2_SECRET_ACCESS_KEY: "fakesecret" };
const out = path.join(rd, "restore");
Object.assign(process.env, env);
process.argv = [process.argv[0], "r2-restore.mjs", "--date", "latest", "--out", out];
let exitCode = "none"; const realExit = process.exit; process.exit = (c) => { exitCode = c; throw new Error("EXIT"); };
try { await import("/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/scripts/r2-restore.mjs"); } catch (e) { if (e.message !== "EXIT") console.log("B error", e.message); }
process.exit = realExit; console.log("B r2-restore exit code:", exitCode);
const esc = path.join(rd, "ESCAPED-restore.txt");
console.log("B escaped file in parent of --out:", fs.existsSync(esc), "| inside --out:", fs.existsSync(path.join(out, "ESCAPED-restore.txt")), fs.existsSync(esc) ? "| content: "+JSON.stringify(fs.readFileSync(esc,"utf8")) : "");
srv.close();
