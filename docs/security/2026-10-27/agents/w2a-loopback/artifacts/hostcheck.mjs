import http from "node:http";
const T = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
process.env.RANKLENS_DATA_DIR = process.env.TMPDIR + "/cdata";
const mod = await import(T + "/companion/server.mjs");
const srv = http.createServer((q, r) => mod.handle(q, r).catch((e) => { r.statusCode = 500; r.end(String(e)); }));
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;
function req(method, path, headers) {
  return new Promise((resolve) => {
    const r = http.request({ host: "127.0.0.1", port, method, path, headers, setHost: false }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(`${res.statusCode} acao=${res.headers["access-control-allow-origin"] || "-"} ${b.slice(0, 90)}`));
    });
    r.on("error", (e) => resolve("ERR " + e.message)); r.end();
  });
}
const bad = "Bearer x".padEnd(43, "x");
const cases = [
  ["GET", "/v1/health", { Host: `127.0.0.1:${port}` }],
  ["GET", "/v1/health", { Host: `localhost:${port}` }],
  ["GET", "/v1/health", { Host: `evil.com:${port}` }],
  ["GET", "/v1/health", { Host: `127.0.0.1.evil.com` }],
  ["GET", "/v1/health", { Host: `localhost.evil.com` }],
  ["GET", "/v1/health", { Host: `foo.localhost` }],
  ["GET", "/v1/health", { Host: `127.0.0.1:${port}`, Origin: "https://evil.com" }],
  ["GET", "/v1/health", { Host: `127.0.0.1:${port}`, Origin: "http://localhost.evil.com" }],
  ["GET", "/v1/health", { Host: `127.0.0.1:${port}`, Origin: "http://localhost:9999" }],
  ["GET", "/v1/health", { Host: `127.0.0.1:${port}`, Authorization: bad }],
  ["GET", "//evil.com/v1/health", { Host: `127.0.0.1:${port}` }],
  ["GET", "/v1/jobs/x", { Host: `127.0.0.1:${port}` }],
  ["GET", "/v1/health/clients", { Host: `127.0.0.1:${port}` }],
  ["OPTIONS", "/v1/jobs", { Host: `127.0.0.1:${port}`, Origin: "https://evil.com" }],
  ["OPTIONS", "/v1/jobs", { Host: `127.0.0.1:${port}`, Origin: "http://127.0.0.1:5173" }],
  ["POST", "/v1/jobs", { Host: `127.0.0.1:${port}`, Origin: "http://127.0.0.1:5173", "content-type": "text/plain" }],
];
for (const [m, p, h] of cases) console.log(m, p, JSON.stringify(h).replace(String(port), "P"), "=>", await req(m, p, h));
srv.close(); process.exit(0);
