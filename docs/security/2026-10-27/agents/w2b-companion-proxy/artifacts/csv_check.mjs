import { callsCsv } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/spend/ledger.ts";
const row = { at: 1760000000000, client: "c1", feature: "google-check", what: '=HYPERLINK("http://127.0.0.1/x","click")', depth: 10, source: "linkmap-reported", sourceDetail: null, expected: null, charged: 0.01, status: "ok", taskId: "t1", runId: null, endpoint: "/v3/x" };
console.log(callsCsv([row]));
