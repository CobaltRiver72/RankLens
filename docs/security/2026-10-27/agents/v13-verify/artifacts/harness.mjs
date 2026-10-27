import { parseNamedWarranties, parseNamedPrices } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/client/fillParse.ts";
const t = (f) => { const s = performance.now(); f(); return Math.round(performance.now() - s); };
for (const n of [5000, 10000, 20000]) {
  console.log("n", n,
    "warranty digits", t(() => parseNamedWarranties("1".repeat(n))),
    "prices spaces", t(() => parseNamedPrices("a" + " ".repeat(n) + "x $5")),
    "prices digitless-ctrl", t(() => parseNamedPrices("a".repeat(n) + " $5")));
}
