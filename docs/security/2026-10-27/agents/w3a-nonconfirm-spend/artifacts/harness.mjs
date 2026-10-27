// Local, mocked: no network, no paid call. Dummy spend dir under TMPDIR (= scratch).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSpendGuard } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/companionMount.mjs";
import { createSerpJobs } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/serpJobs.mjs";

const out = [];
const log = (k, v) => out.push(`${k}: ${JSON.stringify(v)}`);
process.env.MAX_DATAFORSEO_USD_PER_DAY = "25";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spend-"));

// 1. restart persistence: a second guard over the same dir sees the first one's total
const g1 = createSpendGuard(dir);
await g1.reserve({ dataforseoUsd: 24 });
const g2 = createSpendGuard(dir); // "restart"
log("after_restart_status_usd", (await g2.status()).dataforseoUsd);
log("after_restart_reserve_2usd_ok", (await g2.reserve({ dataforseoUsd: 2 })).ok);

// 2. concurrency: 60 parallel $1 reserves against a fresh $25 day
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "spend-"));
const g3 = createSpendGuard(dir2);
const rs = await Promise.all(Array.from({ length: 60 }, () => g3.reserve({ dataforseoUsd: 1 })));
log("parallel_ok_count", rs.filter((r) => r.ok).length);

// 3. odd amounts
const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), "spend-"));
const g4 = createSpendGuard(dir3);
log("negative_reserve_ok", (await g4.reserve({ dataforseoUsd: -5 })).ok);
log("nan_reserve_ok", (await g4.reserve({ dataforseoUsd: NaN })).ok);
log("total_after_odd", (await g4.status()).dataforseoUsd);

// 4. serpJobs.start: cost reserved vs tasks posted; concurrent start for same client
let posted = 0;
const reserved = [];
const spend = { reserve: async (c) => { await new Promise((r) => setTimeout(r, 20)); reserved.push(c.dataforseoUsd); return { ok: true }; } };
const serp = async (items, hooks) => { posted += items.length; hooks.onPosted?.(items.map((i) => ({ id: i.id, taskId: `t${posted}_${i.id}` }))); return items.map((i) => ({ id: i.id, taskId: `t_${i.id}`, items: [], itemTypes: [] })); };
serp.available = () => true;
const store = { addCheck() {}, addListTask() {}, finishListTask() {} };
const vault = { read: async () => ({ mtimeMs: 1, tables: {} }), patch: async () => ({ ok: true, status: 200, body: { mtimeMs: 2 } }) };
const sj = createSerpJobs({ vault, store, spend, serp, stateFile: path.join(dir, "sj.json"), log: { warn() {} } });
const spec = { client: "c1", kind: "check", depth: 100, entries: [{ keyword: "a", location: "X" }, { keyword: "b", location: "X", device: "mobile" }] };
const [a, b] = await Promise.all([sj.start({ ...spec }), sj.start({ ...spec })]);
await Promise.all([sj.idle(a.job.id), sj.idle(b.job.id)]);
log("concurrent_start_already_flags", [a.already, b.already]);
log("reserved_total_usd", reserved.reduce((x, y) => x + y, 0));
log("tasks_posted", posted);
// odd depth values
for (const d of [NaN, -50, 1e9, "abc", null, 14]) {
  const r = await sj.start({ client: `d${String(d)}`, depth: d, entries: [{ keyword: "k", location: "X" }] });
  log(`depth_${String(d)}`, { depth: r.job.depth, cost: r.job.costUsd });
}
fs.writeFileSync(path.join(process.env.TMPDIR, "harness-output.txt"), out.join("\n") + "\n");
console.log(out.join("\n"));
