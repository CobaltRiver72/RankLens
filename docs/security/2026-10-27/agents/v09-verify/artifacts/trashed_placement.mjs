// Dummy-data harness: does the placement monitor skip a client that is in the trash?
// All dependencies are in-memory fakes; no network, no provider call.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPlacementMonitor } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/placementMonitor.mjs";

const T0 = Date.now();
const tables = {
  project: [
    { id: "live", name: "Live client", domain: "live.example" },
    { id: "trashed", name: "Trashed client", domain: "gone.example", trashedAt: T0 - 86_400_000, purgeAt: T0 + 29 * 86_400_000 },
  ],
  linkPlanItem: [
    { id: "l1", projectId: "live", status: "verified", liveUrl: "https://blog1.example/a", targetPage: "https://live.example/x/", anchorText: "x", createdAt: 1, updatedAt: 1 },
    { id: "l2", projectId: "trashed", status: "verified", liveUrl: "https://blog2.example/b", targetPage: "https://gone.example/x/", anchorText: "x", createdAt: 1, updatedAt: 1 },
  ],
  placementKit: [], placementVersion: [], syndication: [], prRelease: [], annotation: [],
};
let mtime = 1;
const vault = {
  async read() { return { mtimeMs: mtime, tables: structuredClone(tables) }; },
  async patch(ops) { mtime++; return { ok: true, status: 200, body: { ok: true, mtimeMs: mtime } }; },
};
const checked = [];
const indexed = [];
const check = async (job) => {
  checked.push(job.url);
  return { result: { checkedAt: Date.now(), statusCode: 200, found: true, outcome: "verified", rel: "dofollow" }, changed: false };
};
const indexer = async (url) => { indexed.push(url); return { status: "indexed", method: "dataforseo-site-query", checkedAt: Date.now() }; };
const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pm-")), "m.json");
const monitor = createPlacementMonitor({ vault, check, indexer, stateFile, now: () => T0, log: { log() {}, warn() {} } });
const summary = await monitor.run();
console.log(JSON.stringify({ summary: { due: summary.due, checked: summary.checked, indexed: summary.indexed }, pageFetchedFor: checked, paidIndexQueryFor: indexed }, null, 1));
