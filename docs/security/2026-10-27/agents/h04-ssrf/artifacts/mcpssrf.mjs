import http from "node:http";
import { checkPlacementDetailed } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/placement/checkPlacement.ts";
import { safeFetch } from "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/companion/net.mjs";
let hits = [];
const srv = http.createServer((req, res) => { hits.push(req.url); res.setHeader("content-type","text/html"); res.end(`<html><body>internal-secret-page <a href="http://client.example/x">link</a></body></html>`); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;
const url = `http://127.0.0.1:${port}/internal`;
// Same call the MCP tools record_live_version / verify_link_placement make: no fetchImpl => global fetch
const d = await checkPlacementDetailed(url, "client.example", {});
console.log("MCP-path (global fetch): status", d.result.statusCode, "outcome", d.result.outcome, "html captured bytes", d.html.length, "internal hits", hits.length);
// Server-path guard for comparison
hits = [];
try { await safeFetch(url, { timeoutMs: 3000 }); console.log("safeFetch NOT blocked"); } catch (e) { console.log("safeFetch:", e.code, "internal hits", hits.length); }
srv.close();
