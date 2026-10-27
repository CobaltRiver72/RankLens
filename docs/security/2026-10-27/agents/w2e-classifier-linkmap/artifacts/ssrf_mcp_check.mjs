import http from "node:http";
const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { checkPlacementDetailed } = await import(`${R}/src/lib/placement/checkPlacement.ts`);
const { performCheck } = await import(`${R}/server/placementWorker.mjs`);
const hits = [];
const internal = http.createServer((q, s) => { hits.push(q.url); s.setHeader("content-type", "text/html"); s.end('<html>INTERNAL-MARKER <a href="https://client.example/x">a</a></html>'); });
await new Promise((r) => internal.listen(0, "127.0.0.1", r));
const ip = internal.address().port;
const hostile = http.createServer((q, s) => { s.statusCode = 302; s.setHeader("location", `http://127.0.0.1:${ip}/internal-path`); s.end(); });
await new Promise((r) => hostile.listen(0, "127.0.0.1", r));
const hp = hostile.address().port;
// MCP path: verify_link_placement / record_live_version call checkPlacementDetailed with no fetchImpl (global fetch)
const mcp = await checkPlacementDetailed(`http://127.0.0.1:${hp}/guest-post`, "client.example", {});
console.log("MCP-path (default fetch): internal hits =", JSON.stringify(hits), "finalUrl =", mcp.result.finalUrl, "status =", mcp.result.statusCode, "html has marker =", mcp.html.includes("INTERNAL-MARKER"), "found =", mcp.result.found);
// server path for contrast: first hop is also loopback, so use RANKLENS guard on: expect refusal at first hop
hits.length = 0;
const srv = await performCheck({ url: `http://127.0.0.1:${hp}/guest-post`, domain: "client.example" });
console.log("server-path (safeFetch): internal hits =", JSON.stringify(hits), "outcome =", srv.result.outcome, "error =", srv.result.error);
hostile.close(); internal.close();
