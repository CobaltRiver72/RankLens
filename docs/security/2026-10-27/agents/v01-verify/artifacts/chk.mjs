import { safeNext, hashPassword } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/auth.mjs";
for (const n of ["/.//evil.example/x","/a/..//h","/%2e//h","/..//h","//e","/\\e","/ok?x=1","/.//evil.example/x?q#h"]) console.log(JSON.stringify(n), "->", JSON.stringify(safeNext(n)));
