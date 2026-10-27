import { openMarketStore } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/marketStore.mjs";
import { createWorkspaceStore } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/lmWorkspaceStore.mjs";
import { guardPayload } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/lmGuard.mjs";
import path from "node:path"; import fs from "node:fs";
const dir = path.join(process.env.TMPDIR, "m"); fs.mkdirSync(dir, { recursive: true });
const r = await openMarketStore(path.join(dir, "market.sqlite"));
const ws = createWorkspaceStore({ db: r.store.db });
const T = (f) => { const a = performance.now(); const v = f(); return [performance.now() - a, v]; };
const mk = (i) => { const b = { schemaVersion: 1, patchId: "p" + i, page: "https://a.example/p" + (i % 5), handedOverAt: "2026-10-01", summary: "s", changes: Array.from({ length: 300 }, (_, k) => ({ type: "t", what: "w".repeat(600) + k })), pad: "" }; b.pad = "x".repeat(250 * 1024 - Buffer.byteLength(JSON.stringify(b))); return b; };
let n = 0, refused = 0; const out = [];
for (const target of [20, 40, 80]) {
  while (n < target) { try { ws.addPatch("c1", mk(n)); } catch { refused++; } n++; }
  const [a, rows] = T(() => ws.patchesOf("c1")); const [g] = T(() => guardPayload(rows));
  out.push({ patches: n, refused, patchesOf_ms: Math.round(a), guard_ms: Math.round(g) });
}
let k = 0; for (let post = 0; post < 40; post++) ws.addRequests("c1", Array.from({ length: 50 }, () => ({ query: "q" + k++, device: "desktop", why: "y" })));
out.push({ openRequests: ws.requestsOf("c1", { state: "asked" }).length });
console.log(JSON.stringify(out), "rows", r.store.db.prepare("SELECT COUNT(*) n FROM page_patch").get().n);
