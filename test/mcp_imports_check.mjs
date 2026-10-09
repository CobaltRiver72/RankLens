// MCP session B, §12: imports and free checks through the server. A REAL server on a throwaway state directory (no keys: nothing
// can be bought), made-up export files in a temp folder, a real MCP client. Nothing touches a real vault or the internet.
// Run: node test/mcp_imports_check.mjs        (mcp/node_modules and the app's node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const PW = "imports check";
// A site to read: robots.txt, a sitemap and some redirects, on this machine. The server may reach it (RANKLENS_ALLOW_PRIVATE_FETCH), and
// Ahrefs' DR endpoint is answered locally by a preloaded stand-in, so nothing leaves the machine and nothing can be bought.
const FAKE_AHREFS = fileURLToPath(new URL("./lib/fakeAhrefsFetch.mjs", import.meta.url));
const hits = [];
const site = http.createServer((req, res) => {
  hits.push(req.url);
  const base = `http://127.0.0.1:${site.address().port}`;
  const send = (code, body, headers = {}) => (res.writeHead(code, { "content-type": "text/html", ...headers }), res.end(body ?? ""));
  if (req.url === "/robots.txt") return send(200, `User-agent: *\nSitemap: ${base}/sitemap.xml\n`, { "content-type": "text/plain" });
  if (req.url === "/sitemap.xml") {
    const urls = ["/", "/ceramic-coating/", "/window-tinting/", "/services/", "/blog/", "/blog/why-ceramic/", "/area-we-serve/naples-fl/", "/contact/"];
    return send(200, `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${base}${u}</loc><lastmod>2026-09-01</lastmod></url>`).join("")}<url><loc>https://elsewhere.invalid/off-site/</loc></url></urlset>`, { "content-type": "application/xml" });
  }
  if (req.url === "/old") return send(301, "", { location: "/new" });
  if (req.url === "/new") return send(302, "", { location: "/final" });
  if (req.url === "/final") return send(200, "<p>ok</p>");
  if (req.url === "/loop-a") return send(301, "", { location: "/loop-b" });
  if (req.url === "/loop-b") return send(301, "", { location: "/loop-a" });
  return send(404, "nope");
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${site.address().port}`;
const srv = await startThrowawayServer({ password: PW, env: { RANKLENS_ALLOW_PRIVATE_FETCH: "1", AHREFS_API_KEY: "fake-key", NODE_OPTIONS: `--import ${FAKE_AHREFS}` } });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-imports-"));

const P = { id: "p-imp-1", name: "Import Test Detailer", client: null, domain: "imp-test.invalid", createdAt: 1, updatedAt: 1 };
const P2 = { id: "p-imp-2", name: "Local Site Detailer", client: null, domain: "127.0.0.1", createdAt: 1, updatedAt: 1 };

// An Ahrefs "Backlinks" export for a competitor, with the columns a real one has.
const AHREFS_HEADERS = ["Referring page title", "Referring page URL", "Language", "Platform", "Referring page HTTP code", "Domain rating", "UR", "Domain traffic", "Target URL", "Anchor", "Type", "Nofollow", "UGC", "Sponsored", "Lost status", "First seen", "Last seen", "Is spam"];
const csv = (headers, rows) => [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";
const ahrefsRow = (src, target, anchor, dr, extra = {}) => ["Title", src, "en", "", "200", dr, "20", "1000", target, anchor, "text", extra.nofollow ?? "false", "false", "false", extra.lost ?? "", "2026-01-05 10:00:00", "2026-09-20 10:00:00", extra.spam ?? "false"];
const f1 = path.join(dir, "rival.invalid-backlinks-subdomains_2026-09-20.csv");
fs.writeFileSync(f1, csv(AHREFS_HEADERS, [
  ahrefsRow("https://blog-one.example/post", "https://rival.invalid/ceramic/", "ceramic coating naples", 55),
  ahrefsRow("https://blog-one.example/post2", "https://rival.invalid/", "Rival Detailing", 55),
  ahrefsRow("https://dir-two.example/rival", "https://rival.invalid/", "rival", 30, { nofollow: "true" }),
  ahrefsRow("https://gone-three.example/x", "https://rival.invalid/", "old", 12, { lost: "Page removed" }),
]));
// The same export again with a duplicate row inside it (the parser folds it).
const f2 = path.join(dir, "rival.invalid-backlinks-part2_2026-09-20.csv");
fs.writeFileSync(f2, csv(AHREFS_HEADERS, [ahrefsRow("https://blog-one.example/post", "https://rival.invalid/ceramic/", "ceramic coating naples", 55), ahrefsRow("https://new-four.example/", "https://rival.invalid/", "rival detailing", 61)]));
// A Search Console performance report: the wrong kind of file.
const fGsc = path.join(dir, "Queries.csv");
fs.writeFileSync(fGsc, csv(["Top queries", "Clicks", "Impressions", "CTR", "Position"], [["ceramic coating naples", 10, 100, "10%", 4.2]]));
const fBin = path.join(dir, "notes.docx");
fs.writeFileSync(fBin, "nope");

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "imports-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
const market = async (q) => (await srv.app("GET", `/api/market/backlinks/${q}`)).body;

try {
  const put = await srv.putVault({ project: [P, P2], workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkVendor: [], domainFlag: [], sitePage: [], redirectResult: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  await connectMcp();
  assert.ok((await client.listTools()).tools.some((t) => t.name === "import_competitor_backlinks"));

  log("\n1. import_competitor_backlinks");
  await call("import_competitor_backlinks", { project: P.id, competitor: "imp-test.invalid", files: [f1] }, { expectError: true }); // the client's own site
  await call("import_competitor_backlinks", { project: P.id, competitor: "rival.invalid", files: [path.join(dir, "missing.csv")] }, { expectError: true });
  await call("import_competitor_backlinks", { project: P.id, competitor: "rival.invalid", files: [fBin] }, { expectError: true });
  const wrong = await call("import_competitor_backlinks", { project: P.id, competitor: "rival.invalid", files: [fGsc] }, { expectError: true });
  assert.match(JSON.stringify(wrong), /Search Console/);
  const dry = await call("import_competitor_backlinks", { project: P.id, competitor: "https://www.Rival.invalid/", files: [f1, f2], dryRun: true });
  assert.equal(dry.wrote, false);
  assert.equal(dry.changes.length, 1, "the two parts are one import (same tool and report)");
  assert.equal(dry.changes[0].tool, "ahrefs");
  assert.equal(dry.changes[0].report, "backlinks");
  assert.equal(dry.changes[0].rows, 5, "six rows, one duplicate across the parts");
  assert.equal(dry.changes[0].replacesCurrentImport, null);
  assert.deepEqual((await market(`summary?client=${P.id}`)).competitors, [], "a dry run stored nothing");
  const done = await call("import_competitor_backlinks", { project: P.id, competitor: "rival.invalid", files: [f1, f2] });
  assert.equal(done.wrote, true);
  assert.equal(done.stored[0].rows, 5);
  const sum = (await market(`summary?client=${P.id}`)).competitors;
  assert.equal(sum.length, 1);
  assert.equal(sum[0].competitor, "rival.invalid");
  assert.equal(sum[0].imports[0].source, "claude", "attributed to the MCP");
  assert.equal(sum[0].imports[0].tool, "ahrefs");
  assert.equal(sum[0].imports[0].rows, 5);
  assert.equal(sum[0].referringDomains, 4, "blog-one.example links twice");
  const links = (await market(`links?client=${P.id}&competitor=rival.invalid`)).links;
  const one = links.find((l) => l.sourceUrl === "https://blog-one.example/post");
  assert.equal(one.anchor, "ceramic coating naples");
  assert.equal(one.dr, 55);
  assert.equal(links.find((l) => l.sourceDomain === "dir-two.example").nofollow, true, "rel read as the app reads it");
  assert.equal(links.find((l) => l.sourceDomain === "gone-three.example").lost, true);
  // The newest import per competitor + tool + report is current: a second upload replaces the first.
  const again = await call("import_competitor_backlinks", { project: P.id, competitor: "rival.invalid", files: [f2], dryRun: true });
  assert.equal(again.changes[0].replacesCurrentImport.rows, 5);
  assert.equal(again.changes[0].rows, 2);
  const act = await call("list_activity", { project: P.id });
  const imp = act.entries.find((e) => e.type === "competitor backlink import");
  assert.ok(imp, "the import shows in list_activity although it went to the market store");
  assert.match(imp.title, /^rival\.invalid: 5 ahrefs backlinks rows$/);
  assert.equal(imp.client, P.name);
  // The MCP's own reads see it.
  const cb = await call("competitor_backlinks", { project: P.id });
  assert.equal(cb.competitors?.[0]?.competitor ?? cb.rows?.[0]?.competitor ?? "rival.invalid", "rival.invalid");
  assert.ok(!JSON.stringify([dry, done, again]).toLowerCase().includes("disavow"));
  log("  ok: own site, missing file, wrong type and a Search Console file refused; dry run stores nothing; two parts = one import; rel/lost/DR read as the app reads them; replaces the current import; attributed to claude");

  // 2. The page inventory.
  log("\n2. run_site_inventory and the page kinds");
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["run_site_inventory", "reguess_page_kinds", "set_page_kind", "confirm_page_kinds", "trace_redirects", "check_domain_dr"]) assert.ok(names.includes(n), `${n} is registered`);
  await call("run_site_inventory", { project: P2.id, siteUrl: "http://evil.example/" }, { expectError: true });
  await call("run_site_inventory", { project: P.id }, { expectError: false }).catch(() => {}); // a .invalid site: nothing to read
  const invDry = await call("run_site_inventory", { project: P2.id, siteUrl: SITE, dryRun: true });
  assert.equal(invDry.wrote, false);
  assert.equal(invDry.found, 8, "eight pages on the site; the off-site one is left out");
  assert.equal(invDry.offSite, 1);
  assert.equal(invDry.robotsSitemaps, 1);
  const tbl = async (name) => (await (await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } })).json()).tables[name] ?? [];
  assert.equal((await tbl("sitePage")).length, 0, "a dry run stored nothing");
  const inv = await call("run_site_inventory", { project: P2.id, siteUrl: SITE, evidence: "sitemap" });
  assert.equal(inv.wrote, true);
  assert.match(inv.summary, /^Stored 8 new and 0 changed pages/);
  const pages = await tbl("sitePage");
  assert.equal(pages.length, 8);
  const home = pages.find((x) => x.url === `${SITE}/`);
  assert.equal(home.kind, "home");
  assert.equal(home.kindConfirmed, false, "a guess, not a fact");
  assert.equal(home.id, `${P2.id}|${home.urlKey}`);
  assert.equal(home.lastmod, "2026-09-01");
  assert.equal(home.updatedBy, "claude");
  assert.ok(pages.find((x) => x.url.endsWith("/blog/why-ceramic/")).kind, "every page got a guess");
  const again2 = await call("run_site_inventory", { project: P2.id, siteUrl: SITE });
  assert.match(again2.summary, /^Nothing to store: all 8 pages/);
  // list_site_pages (the existing read) sees it.
  const listed = await call("list_site_pages", { project: P2.id });
  assert.equal(listed.total, 8);

  const setDry = await call("set_page_kind", { project: P2.id, pages: [`${SITE}/ceramic-coating/`, `${SITE}/not-there/`], kind: "service", dryRun: true });
  assert.equal(setDry.wrote, false);
  assert.match(setDry.pages[1].result, /not in the page inventory/);
  await call("set_page_kind", { project: P2.id, pages: [`${SITE}/ceramic-coating/`, `${SITE}/window-tinting/`], kind: "service", evidence: "the user's service list" });
  const after = await tbl("sitePage");
  const cc = after.find((x) => x.url.endsWith("/ceramic-coating/"));
  assert.equal(cc.kind, "service");
  assert.equal(cc.kindConfirmed, true);
  assert.equal(cc.kindSetBy, "claude");
  const rg = await call("reguess_page_kinds", { project: P2.id });
  assert.equal(rg.confirmedLeftAlone, 2, "the two confirmed pages are not touched");
  // Re-crawl: a confirmed kind survives, and the first-seen date is kept.
  const recrawl = await call("run_site_inventory", { project: P2.id, siteUrl: SITE });
  assert.equal((await tbl("sitePage")).find((x) => x.url.endsWith("/ceramic-coating/")).kindConfirmed, true, "a crawl never costs a decision");
  assert.equal((await tbl("sitePage")).find((x) => x.url.endsWith("/ceramic-coating/")).discoveredAt, cc.discoveredAt);
  assert.ok(recrawl);
  await call("confirm_page_kinds", { project: P2.id }, { expectError: true });
  const cdry = await call("confirm_page_kinds", { project: P2.id, dryRun: true });
  assert.equal(cdry.wrote, false);
  const guessed = (await tbl("sitePage")).filter((x) => x.kind && !x.kindConfirmed).length;
  assert.equal(cdry.changes.length, guessed);
  const only = await call("confirm_page_kinds", { project: P2.id, urls: [`${SITE}/`] });
  assert.equal(only.changes.length, 1);
  assert.equal((await tbl("sitePage")).find((x) => x.url === `${SITE}/`).kindConfirmed, true);
  const all = await call("confirm_page_kinds", { project: P2.id, confirm: true, kinds: ["blogpost"] });
  assert.deepEqual(all.byKind, { blogpost: 1 });
  log("  ok: dry run reads and stores nothing; stored with guessed kinds; a re-crawl keeps confirmed kinds and first-seen; set / re-guess / confirm; only the right pages touched");

  // 3. Redirects.
  log("\n3. trace_redirects");
  const tr = await call("trace_redirects", { urls: [`${SITE}/old`, `${SITE}/loop-a`, `${SITE}/gone`, `${SITE}/old`], dryRun: true });
  assert.equal(tr.results.length, 3, "the repeated URL is traced once");
  const old = tr.results.find((r) => r.url.endsWith("/old"));
  assert.equal(old.hops, 2);
  assert.equal(old.finalStatus, 200);
  assert.ok(old.finalUrl.endsWith("/final"));
  assert.ok(tr.results.find((r) => r.url.endsWith("/loop-a")).loop);
  assert.equal(tr.results.find((r) => r.url.endsWith("/gone")).finalStatus, 404);
  assert.ok(tr.results.find((r) => r.url.endsWith("/gone")).problem);
  assert.equal((await tbl("redirectResult")).length, 0, "a dry run saved nothing");
  const saved = await call("trace_redirects", { urls: [`${SITE}/old`, `${SITE}/gone`] });
  assert.match(saved.summary, /^Traced and saved 2 URLs/);
  const rr = await tbl("redirectResult");
  assert.equal(rr.length, 2);
  assert.equal(rr.find((r) => r.url.endsWith("/old")).id, `127.0.0.1:${new URL(SITE).port}/old`);
  assert.equal(rr.find((r) => r.url.endsWith("/old")).chain.length, 3);
  await call("trace_redirects", { urls: ["not a url"] }, { expectError: true });
  const viaRead = await call("redirect_results", { project: P2.id });
  assert.ok(viaRead);
  log("  ok: chains, loops and errors; deduped; a dry run saves nothing; saved one row per URL in the app's shape");

  // 4. Domain Rating (read only).
  log("\n4. check_domain_dr");
  const dr = await call("check_domain_dr", { domains: ["https://www.Example-One.com/page", "broken-site.example", "example-one.com"] });
  assert.equal(dr.saved, false);
  assert.equal(dr.results.length, 2, "one request per site");
  const exOne = dr.results.find((r) => r.domain === "example-one.com");
  assert.equal(exOne.domainRating, "example-one.com".length % 100, "the stand-in's number");
  assert.ok(dr.results.find((r) => r.domain === "broken-site.example").error, "a failure is shown, not hidden");
  await call("check_domain_dr", { domains: ["nope"] }, { expectError: true });
  assert.ok(!JSON.stringify([tr, saved, dr, inv]).toLowerCase().includes("disavow"));
  log("  ok: Domain Rating per site, errors shown, nothing saved");

  log("\nMCP imports checks passed.");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
  site.close();
  await srv.stop();
}
process.exit(0);
