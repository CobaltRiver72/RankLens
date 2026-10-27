import { DatabaseSync } from "node:sqlite";
const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/";
const { createLmQueue } = await import(R + "server/lmQueue.mjs");
const { guardResult } = await import(R + "server/lmGuard.mjs");
const db = new DatabaseSync(":memory:");
const q = createLmQueue({ db });
const e = q.enqueue({ client: "c1", kind: "score_placement", subject: { itemId: "i1", stage: "draft" } });
const [job] = q.claim({ worker: "w", workerName: "w", max: 1 });
let extra = []; for (let i = 0; i < 3000; i++) extra = [extra];
const body = JSON.stringify({ result: { schemaVersion: 1, value: 0.5, verdict: "buy", reasons: [], suggestions: [], extra } });
console.log("wire bytes", body.length);
const parsed = JSON.parse(body); // as readJsonBody does
const out = q.complete(job.id, { worker: "w", lease: job.lease }, { result: parsed.result });
console.log("complete ok", !!out.resultId);
try { const rows = q.latestResults("c1", "score_placement").map(guardResult); console.log("read ok", rows.length); } catch (err) { console.log("read threw", err.constructor.name, err.message); }
// control: depth 50
