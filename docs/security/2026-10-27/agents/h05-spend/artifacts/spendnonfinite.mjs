// Dummy-state harness: does the daily spend guard refuse a non-finite cost estimate?
import fs from "node:fs";
import path from "node:path";
import { createSpendGuard } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/companionMount.mjs";
import { callsCsv } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/spend/ledger.ts";
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR, "spend-"));
const g = createSpendGuard(dir);
const out = {};
out.finiteOverCeiling = await g.reserve({ ahrefsUnits: 60000 });
out.infinity = await g.reserve({ ahrefsUnits: Infinity });
out.nan = await g.reserve({ dataforseoUsd: NaN });
out.status = await g.status();
out.csv = callsCsv([{ at: 0, client: "agency", feature: "other", what: "=HYPERLINK(\"http://x\",\"y\")", depth: null, source: "linkmap-reported", sourceDetail: null, expected: null, charged: 1, status: "ok", taskId: "t1", runId: null, endpoint: "+cmd" }]);
console.log(JSON.stringify({ finiteOverCeiling: out.finiteOverCeiling, infinity: out.infinity, nan: out.nan, ahrefsUnitsUsedAfter: out.status.ahrefsUnits, dfsUsdAfter: out.status.dataforseoUsd, csvLines: out.csv.split("\n").slice(0,2) }, null, 1));
