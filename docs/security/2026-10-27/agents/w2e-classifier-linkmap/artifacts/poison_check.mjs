import { DatabaseSync } from "node:sqlite";
const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { createLmQueue } = await import(`${R}/server/lmQueue.mjs`);
const { guardResult } = await import(`${R}/server/lmGuard.mjs`);
const db = new DatabaseSync(":memory:");
const queue = createLmQueue({ db });
queue.enqueue({ client: "c1", kind: "score_placement", subject: { itemId: "i1", stage: "draft" }, dedupeKey: "d1" });
const [job] = queue.claim({ kinds: ["score_placement"], clients: ["c1"], max: 1, worker: "tok1" });
// what a results-scoped token holder posts: a small (<256 KB) result, schema-valid, with one deeply nested extra field
let deep = "x"; for (let i = 0; i < 3000; i++) deep = [deep];
const payload = { schemaVersion: 1, value: 0.5, verdict: "buy", reasons: [], suggestions: [], extra: deep };
const done = queue.complete(job.id, { worker: "tok1", lease: job.lease }, { result: payload });
console.log("complete accepted:", JSON.stringify(done), "payload bytes:", Buffer.byteLength(JSON.stringify(payload)));
const rows = queue.latestResults("c1", "score_placement", new Map());
console.log("latestResults rows:", rows.length);
// the app/MCP read path (server/lmApi.mjs:362): queue.latestResults(...).map(guardResult)
try { rows.map(guardResult); console.log("guardResult: ok"); } catch (e) { console.log("guardResult THROWS:", e.name, e.message); }
