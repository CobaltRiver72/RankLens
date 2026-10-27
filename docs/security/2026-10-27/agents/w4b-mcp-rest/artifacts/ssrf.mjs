import http from "node:http";
const hits = [];
// "internal" service on loopback: stands in for a LAN/admin page. It must never be reached by a public-URL check.
const internal = http.createServer((req, res) => { hits.push({ svc: "internal", url: req.url, ua: req.headers["user-agent"] }); res.setHeader("content-type", "text/html"); res.end("<html><title>INTERNAL-ADMIN</title><body>secret-marker-123 <a href='https://client.example/page'>x</a></body></html>"); });
await new Promise((r) => internal.listen(0, "127.0.0.1", r));
const iport = internal.address().port;
// "third-party publisher page" that redirects to the internal service
const pub = http.createServer((req, res) => { hits.push({ svc: "publisher", url: req.url }); res.statusCode = 302; res.setHeader("location", `http://127.0.0.1:${iport}/admin`); res.end(); });
await new Promise((r) => pub.listen(0, "127.0.0.1", r));
const pport = pub.address().port;
const { checkPlacementDetailed } = await import("/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/src/lib/placement/checkPlacement.ts");
// 1) tool-argument path: liveUrl points straight at the internal address (record_live_version / verify_link_placement pass it unchanged)
const a = await checkPlacementDetailed(`http://127.0.0.1:${iport}/direct`, "client.example", {});
// 2) third-party redirect path
const b = await checkPlacementDetailed(`http://127.0.0.1:${pport}/post`, "client.example", {});
// 3) closed port: error text distinguishes refused from reachable (probe oracle)
const c = await checkPlacementDetailed(`http://127.0.0.1:1/`, "client.example", {});
const brief = (d) => ({ outcome: d.result.outcome, status: d.result.statusCode, finalUrl: d.result.finalUrl, error: d.result.error, htmlHasMarker: d.html.includes("secret-marker-123"), htmlLen: d.html.length });
console.log(JSON.stringify({ direct: brief(a), viaRedirect: brief(b), closedPort: brief(c), hits }, null, 1));
internal.close(); pub.close();
