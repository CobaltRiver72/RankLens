// SERP Explorer's progress (2026-10-16: the bar sat on "Checking SERP 0/35…" for minutes, then jumped to done): in queue mode each
// answer reaches onResult the moment it is read, not when its whole batch is back, and every result is reported exactly once.
import assert from "node:assert/strict";
import { serpCheck } from "../companion/providers/dataforseo.mjs";

const realFetch = globalThis.fetch;
const log = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.endsWith("/serp/google/organic/task_post")) {
    return Response.json({ status_code: 20000, tasks: JSON.parse(init.body).map((_, i) => (i === 1 ? { id: "REJ", status_code: 40501, status_message: "Invalid Field" } : { id: `T${i}`, status_code: 20100, cost: 0.0012 })) });
  }
  const m = /\/organic\/task_get\/advanced\/(T\d+)$/.exec(u);
  if (m) {
    log.push(`get ${m[1]}`);
    return Response.json({ status_code: 20000, tasks: [{ id: m[1], status_code: 20000, result: [{ keyword: "k", items: [{ type: "organic", rank_group: 1, rank_absolute: 1, domain: "a.com", url: "https://a.com/" }] }] }] });
  }
  return Response.json({}, { status: 404 });
};
try {
  const items = ["one", "two", "three", "four"].map((k, i) => ({ id: `i${i}`, keyword: k, location: "Alpharetta,Georgia,United States", device: "desktop", depth: 20 }));
  const seen = [];
  const out = await serpCheck(items, { login: "l", password: "p" }, (r) => {
    seen.push(r.id);
    log.push(`result ${r.id}`);
  });
  assert.equal(out.length, 4);
  assert.deepEqual([...seen].sort(), ["i0", "i1", "i2", "i3"], "every keyword reported, the rejected one too");
  assert.equal(new Set(seen).size, 4, "each exactly once");
  assert.ok(log.indexOf("result i0") < log.indexOf("get T2"), `the first answer is counted before the next is read: ${log.join(", ")}`);
  console.log("  ✓ each answer counts the moment it is read; each once; a rejected task still reported");
} finally {
  globalThis.fetch = realFetch;
}
console.log("serp stream checks passed");
