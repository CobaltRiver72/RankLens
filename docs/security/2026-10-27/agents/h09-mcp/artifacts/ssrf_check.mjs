import http from "node:http";
import { checkPlacementDetailed } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/placement/checkPlacement.ts";
import { assertPublicUrl } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/server/syndication.mjs";
const srv = http.createServer((q, s) => { s.setHeader("content-type","text/html"); s.end('<html><title>INTERNAL-DUMMY-PAGE</title><body>dummy-internal-secret-marker <a href="https://client.example/x">anchor</a></body></html>'); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + srv.address().port + "/admin";
let guard;
try { await assertPublicUrl(url); guard = "allowed"; } catch (e) { guard = "refused: " + String(e.message).slice(0, 80); }
const d = await checkPlacementDetailed(url, "client.example", {});
console.log(JSON.stringify({ serverGuard_assertPublicUrl: guard, mcpCheck_outcome: d.result.outcome, statusCode: d.result.statusCode, htmlHasMarker: d.html.includes("dummy-internal-secret-marker"), htmlLen: d.html.length }));
srv.close();
