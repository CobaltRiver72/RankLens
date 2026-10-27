// Bounded timing of the unguarded intake-answer parsers on a long run of one character (dummy data, n <= 40000).
import { parseNamedPrices, parseNamedWarranties } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/client/fillParse.ts";
const t = (label: string, f: () => unknown) => { const s = performance.now(); f(); console.log(label, Math.round(performance.now() - s), "ms"); };
for (const n of [10000, 20000, 40000]) {
  t(`parseNamedWarranties("1" x ${n})`, () => parseNamedWarranties("1".repeat(n)));
  t(`parseNamedPrices("a" + " " x ${n} + "x $5")`, () => parseNamedPrices("a" + " ".repeat(n) + "x $5"));
}
