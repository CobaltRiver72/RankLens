// Sweep 2026-11-03: ONE failed read of a posted task (a 503, a 429, a dropped connection) threw out of the poll and was stored as an errored check, so the
// paid answer (still there at DataForSEO, free for 30 days) was never read again: the ledger entry closed, the keyword was held back a day.
// A blip is now asked again; only a task still unreadable at the deadline is "Timed out" (which the sweeps keep open and read later).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_sweep_poll_blip.mjs
import assert from "node:assert/strict";
import { serpCheck } from "../companion/providers/dataforseo.mjs";

const realFetch = globalThis.fetch;
let gets = 0;
let mode = "blip";
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith("/serp/google/organic/task_post")) return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 20100, cost: 0.0012 }] });
  if (u.includes("/organic/task_get/advanced/T1")) {
    gets++;
    if (mode === "down") return Response.json({ status_message: "Internal Error" }, { status: 503 });
    if (gets === 1) return Response.json({ status_message: "Internal Error" }, { status: 503 });
    return Response.json({ status_code: 20000, tasks: [{ id: "T1", status_code: 20000, result: [{ items: [{ type: "organic", rank_group: 4, rank_absolute: 4, domain: "a.com", url: "https://a.com/" }] }] }] });
  }
  return Response.json({}, { status: 404 });
};
const item = { id: "i0", keyword: "k", location: "Alpharetta,Georgia,United States", device: "desktop", depth: 20 };
try {
  const [r] = await serpCheck([item], { login: "l", password: "p" });
  assert.equal(r.error, undefined, `a blip is not the answer: ${r.error}`);
  assert.equal(r.items.length, 1, "the answer is read on the second ask");
  assert.equal(gets, 2);
  console.log("  ✓ a 503 on one read is asked again, and the paid answer is stored");

  mode = "down";
  const [d] = await serpCheck([item], { login: "l", password: "p", deadlineMs: 0 });
  assert.match(String(d.error), /timed out/i, "unreadable at the deadline: left open for the late sweep, not a final error");
  assert.equal(d.taskId, "T1");
  console.log("  ✓ still unreadable at the deadline: 'Timed out' with its task id (kept open and read later), not a closed error");
} finally {
  globalThis.fetch = realFetch;
}
console.log("poll blip checks passed");
