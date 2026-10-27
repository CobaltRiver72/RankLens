import http from "node:http";
const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { checkPlacementDetailed } = await import(R + "/src/lib/placement/checkPlacement.ts");
const { safeFetch } = await import(R + "/companion/net.mjs");
let hits = 0;
const srv = http.createServer((q, s) => { hits++; s.setHeader("content-type","text/html"); s.end('<html><body><a href="https://client.example/x">c</a>INTERNAL-MARKER</body></html>'); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${srv.address().port}/internal`;
const d = await checkPlacementDetailed(url, "client.example", {});
console.log("global-fetch path:", d.result.statusCode, d.result.outcome, "htmlBytes", d.html.length, "marker", d.html.includes("INTERNAL-MARKER"), "hits", hits);
const before = hits;
try { await safeFetch(url, {}); console.log("safeFetch: allowed"); } catch (e) { console.log("safeFetch:", e.code || e.message, "hits+", hits - before); }
srv.close();
