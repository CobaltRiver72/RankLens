import { openMarketStore } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/marketStore.mjs";
import { createWorkspaceStore, checkPatch } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/lmWorkspaceStore.mjs";
import { guardPayload } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/lmGuard.mjs";
import path from "node:path"; import fs from "node:fs";
const dir = path.join(process.env.TMPDIR, "m"); fs.mkdirSync(dir, { recursive: true });
const r = await openMarketStore(path.join(dir, "market.sqlite"));
const store = r.store; const ws = createWorkspaceStore({ db: store.db });
const out = {};
const t = (f) => { const a = performance.now(); const v = f(); return [performance.now() - a, v]; };
// A) patches: each valid (<=256KB incl. unknown extra keys, kept as received), unique patchId
const mkPatch = (i) => {
  const b = { schemaVersion: 1, patchId: "p" + i, page: "https://a.example/p" + (i % 5), handedOverAt: "2026-10-01", summary: "s", changes: Array.from({ length: 300 }, (_, k) => ({ type: "t", what: "w".repeat(300) + k })), pad: "" };
  const used = Buffer.byteLength(JSON.stringify(b));
  b.pad = "x".repeat(250 * 1024 - used);
  if (Buffer.byteLength(JSON.stringify(b)) > 256 * 1024) throw new Error("over");
  return b;
};
out.patchBytesEach = Buffer.byteLength(JSON.stringify(mkPatch(0)));
out.patches = [];
let n = 0;
for (const target of [25, 50, 100]) {
  while (n < target) { const x = ws.addPatch("c1", mkPatch(n)); if (x.duplicate) throw new Error("dup"); n++; }
  const [ms, rows] = t(() => ws.patchesOf("c1"));
  const [gms] = t(() => guardPayload(rows));
  out.patches.push({ stored: n, MB: +(n * out.patchBytesEach / 1048576).toFixed(1), patchesOf_ms: +ms.toFixed(0), guardPayload_ms: +gms.toFixed(0) });
}
// B) requests: 50 per POST, unique queries, no per-client cap
const startReq = performance.now();
const per = [];
for (let post = 0; post < 100; post++) {
  const searches = Array.from({ length: 50 }, (_, k) => ({ query: `q ${post} ${k}`, location: null, device: "desktop", why: "y".repeat(500), page: "https://a.example/" + "z".repeat(1900) }));
  const [ms] = t(() => ws.addRequests("c1", searches));
  if (post % 33 === 0 || post === 99) per.push({ post, openBefore: post * 50, addRequests_ms: +ms.toFixed(1) });
}
out.addRequests = per;
const [rms, open] = t(() => ws.requestsOf("c1", { state: "asked" }));
let hits = 0; const [nms] = t(() => { for (const q of open) if (store.newestCheck("c1", q.query, { location: null, device: q.device })) hits++; });
const [g2] = t(() => guardPayload(open));
out.reconcile = { open: open.length, requestsOf_ms: +rms.toFixed(0), newestCheck_loop_ms: +nms.toFixed(0), appEndpointGuard_ms: +g2.toFixed(0) };
console.log(JSON.stringify(out, null, 1));
