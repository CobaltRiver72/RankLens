import { canonicalUrlKey } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/backlinks/urlKey.ts";
for (const n of [2000, 10000, 20000, 40000]) {
  const s = "https://a.com/" + ">".repeat(n) + "x";
  const t = process.hrtime.bigint();
  canonicalUrlKey(s);
  console.log(n, Number(process.hrtime.bigint() - t) / 1e6, "ms");
}
