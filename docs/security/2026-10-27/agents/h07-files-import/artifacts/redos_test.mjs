import { createRequire } from "node:module";
const R = createRequire("/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/package.json");
const XLSX = R("xlsx");
const fmts = { brackets: n => "[".repeat(n), quotes: n => '"'.repeat(n), under: n => "_".repeat(n), digits_hash: n => "#".repeat(n)+"0", semi: n=>";".repeat(n), colors: n => "[Red]".repeat(n)+"0", ys: n=>"y".repeat(n), at: n=>"@".repeat(n), spaces: n => " ".repeat(n)+"@", slash: n=>"\\".repeat(n) };
for (const [name, mk] of Object.entries(fmts)) {
  const times = [];
  for (const n of [2000, 4000, 8000]) {
    const t0 = performance.now();
    try { XLSX.SSF.format(mk(n), 12345.678); } catch (e) {}
    times.push(Math.round(performance.now() - t0));
  }
  console.log(name, times.join(","));
}
