// The activity log keeps its history when it rotates: the previous file used to be renamed over, so everything older than the last two
// files was gone. Now it is set aside as activity.archive-<time>.jsonl, and reads, purges and the backup list all see it.
// Run: node test/activity_rotation_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { activityFilesIn, createActivityLog } from "../server/activityLog.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-activity-"));
const log = createActivityLog(dir, { rotateBytes: 2000 });
const big = "x".repeat(900);
const entry = (n, projectId) => [{ table: "issue", key: `k${n}`, status: "inserted", before: null, after: { id: `k${n}`, projectId, note: big } }];

for (let i = 1; i <= 12; i++) {
  await log.append("claude", entry(i, i % 2 ? "p-odd" : "p-even"));
  await new Promise((r) => setTimeout(r, 3)); // distinct archive timestamps
}
const files = activityFilesIn(dir).filter((f) => fs.existsSync(f));
assert.ok(files.some((f) => /activity\.archive-/.test(f)), "older files are set aside as archives");
const all = await log.read({ limit: 100 });
assert.equal(all.length, 12, `every entry is still readable (${all.length} of 12)`);
assert.deepEqual(all.map((e) => e.key), Array.from({ length: 12 }, (_, i) => `k${12 - i}`), "newest first across the live file, the previous one and the archives");
const removed = await log.purgeProject("p-odd");
assert.equal(removed, 6, "purging a deleted client reaches the archives too");
assert.equal((await log.read({ limit: 100 })).length, 6);
console.log("  ✓ activity log: nothing is lost on rotation; reads, purge and the file list cover the archives");
console.log("activity_rotation_check: all passed");
