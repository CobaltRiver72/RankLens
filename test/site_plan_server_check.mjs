// The site plan end to end (docs/LINKMAP-API-CONTRACT.md §10): a REAL server on a throwaway state directory with a seeded Search Console store, a tiny fake
// website to trace redirects on, a worker token, and a real MCP client. Nothing real, nothing spends.
// Run: node test/site_plan_server_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { earliestAvailableDay } from "../server/gscIngest.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);

// --- a fake website: redirects of every kind -------------------------------------------------------------------------------------
const site = http.createServer((req, res) => {
  const go = (code, to) => (res.writeHead(code, { location: to }), res.end());
  const p = req.url.split("?")[0];
  if (p === "/area/old-a/") return go(301, "/area/");
  if (p === "/area/old-b/") return go(302, "/area/");
  if (p === "/area/old-c/") return go(301, "/area/mid/");
  if (p === "/area/mid/") return go(301, "/area/");
  if (p === "/area/old-d/") return (res.writeHead(200), res.end("still here"));
  if (p === "/area/popular/") return go(301, "/area/");
  res.writeHead(200);
  res.end("ok");
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const PORT = site.address().port;
const H = `http://127.0.0.1:${PORT}`;
const u = (p) => `${H}${p}`;

// --- the project, its pages and links ------------------------------------------------------------------------------------------------
const P = { id: "sp-1", name: "Plan Test Co", client: `${H}/`, domain: "127.0.0.1", gscProperty: "sc-domain:127.0.0.1", linkmapSync: { on: true, since: 1 }, createdAt: 1, updatedAt: 1, ...UNLOCKED };
const OFF = { id: "sp-2", name: "No Search Console Co", client: "https://nogsc.invalid/", domain: "nogsc.invalid", linkmapSync: { on: true, since: 1 }, createdAt: 1, updatedAt: 1 };
const PAGES = ["/area/", "/area/old-a/", "/area/old-b/", "/area/old-c/", "/area/old-d/", "/area/popular/", "/area/linked/"];
const sitePage = (p) => ({ id: `${P.id}|${p}`, projectId: P.id, url: u(p), urlKey: `127.0.0.1:${PORT}${p.replace(/\/$/, "")}`, kind: "location" });
const row = (src, targetPath, anchor, dr, i) => {
  const srcKey = src.replace(/^https:\/\//, "");
  const target = `127.0.0.1:${PORT}${targetPath}`;
  return { id: `br${i}`, importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: src, targetUrlRaw: `${H}${targetPath}`, sourceUrlKey: srcKey, sourceUrlLenient: srcKey, sourceDomainKey: srcKey.split("/")[0], sourceRegDomain: srcKey.split("/")[0], targetUrlKey: target, linkKey: `${srcKey} ${target}`, anchor, domainRating: dr };
};

const srv = await startThrowawayServer({
  password: "site plan check",
  env: { RANKLENS_ALLOW_PRIVATE_FETCH: "1" },
  async beforeStart(stateDir) {
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const { store } = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    const SITE = P.gscProperty;
    const today = Math.floor(Date.now() / 86_400_000);
    const first = earliestAvailableDay();
    // per page: clicks and impressions a day, and extra clicks on a few days
    const spec = { "/area/": [5, 40], "/area/old-a/": [0, 1], "/area/old-b/": [0, 1], "/area/old-c/": [0, 1], "/area/old-d/": [0, 1], "/area/popular/": [2, 30], "/area/linked/": [0, 2] };
    for (let d = first; d <= today - 1; d++) {
      const rows = { total: [{ day: d, keys: [], clicks: 9, impressions: 80, position: 8 }], page: [], query: [], queryPage: [] };
      for (const [p, [c, i]] of Object.entries(spec)) {
        let clicks = c;
        if (p === "/area/old-a/" && [today - 5, today - 90, today - 200].includes(d)) clicks = 1; // 3 clicks in all
        rows.page.push({ day: d, keys: [u(p)], clicks, impressions: i, position: p === "/area/" ? 4 : 30 });
        if (p === "/area/old-a/") rows.queryPage.push({ day: d, keys: ["estero ceramic coating", u(p)], clicks, impressions: i, position: 30 });
      }
      // URL variants of old-a: a mixed-case address with tracking, and /index.html
      rows.page.push({ day: d, keys: [`${H}/Area/Old-A/?utm_source=x`], clicks: 0, impressions: 3, position: 20 });
      rows.page.push({ day: d, keys: [`${H}/area/old-a/index.html`], clicks: 0, impressions: 1, position: 40 });
      rows.queryPage.push({ day: d, keys: ["estero ceramic coating", `${H}/Area/Old-A/?utm_source=x`], clicks: 0, impressions: 3, position: 20 });
      rows.queryPage.push({ day: d, keys: ["ceramic coating estero fl", u("/area/old-a/")], clicks: 0, impressions: 1, position: 35 });
      rows.query.push({ day: d, keys: ["estero ceramic coating"], clicks: 0, impressions: 5, position: 25 });
      store.replaceDays(SITE, d, d, rows, () => true);
    }
    store.setTracked(SITE, true);
    store.close();
  },
});
let client;
const T = {};
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 300)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return body;
}
const table = async (n) => ((await (await fetch(`${srv.base}/__vault/tables?names=${n}`, { headers: { cookie: srv.cookie } })).json()).tables[n] ?? []);

async function main() {
  const put = await srv.putVault({
    project: [P, OFF],
    sitePage: [...PAGES.map(sitePage), sitePage("/area/never-seen/")],
    trackedKeyword: [],
    backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 }],
    backlinkRow: [row("https://news-a.example/story", "/area/linked", "ceramic coating", 60, 0), row("https://spam-c.example/p", "/area/linked", "cheap seo", 5, 1), row("https://blog-b.example/post", "/area/old-d", "estero", 30, 2)],
    domainFlag: [{ id: "spam-c.example", flag: "spam" }],
    redirectResult: [{ id: "older", url: u("/older/"), chain: [{ url: u("/older/"), status: 301 }, { url: u("/area/old-a/"), status: 200 }], finalUrl: u("/area/old-a/"), finalStatus: 200, checkedAt: 1 }],
    workItem: [], lmDecision: [], annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const tok = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
  T.worker = tok;

  // --- the read API: Search Console per page -------------------------------------------------------------------------------------
  const pages = await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/gsc/pages`);
  assert.equal(pages.status, 200, JSON.stringify(pages.body));
  const b = pages.body;
  assert.equal(b.coverage.complete, true);
  assert.deepEqual(Object.keys(b.coverage.windows), ["d28", "d90", "m12", "lifetime"]);
  assert.equal(b.coverage.windows.d28.days, 28);
  assert.equal(b.coverage.windows.m12.partial, false, "16 months stored: the 12-month window is whole");
  const byKey = new Map(b.items.map((i) => [i.urlKey, i]));
  const oldA = byKey.get(`127.0.0.1:${PORT}/area/old-a`);
  assert.ok(oldA, "old-a is one row");
  assert.equal(oldA.variants.length, 2, "the mixed-case tracked address and /index.html are folded into it");
  assert.equal(oldA.windows.lifetime.clicks, 3, "the variants had no clicks of their own");
  assert.equal(oldA.windows.d28.clicks, 1, "the click 5 days ago is in the 28-day window");
  assert.equal(oldA.windows.d90.clicks, 2, "5 and 90 days ago");
  assert.ok(oldA.windows.lifetime.impressions > oldA.windows.d28.impressions * 10, "lifetime is much longer than 28 days");
  assert.ok(oldA.windows.d28.position > 20 && oldA.windows.d28.position < 40, "an impression-weighted position, not 0");
  assert.equal(byKey.get(`127.0.0.1:${PORT}/area/never-seen`).windows.lifetime.impressions, 0, "an inventory page with no rows is there, with zeros");
  assert.equal(byKey.get(`127.0.0.1:${PORT}/area/never-seen`).inInventory, true);
  assert.equal(b.items[0].urlKey, `127.0.0.1:${PORT}/area`, "sorted by lifetime impressions");
  const two = await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/gsc/pages?limit=2`);
  assert.equal(two.body.items.length, 2);
  assert.ok(two.body.nextCursor);
  const notReady = await srv.v1(tok, "GET", `/api/v1/clients/${OFF.id}/gsc/pages`);
  assert.equal(notReady.status, 409, "not connected: no numbers, never zeros");
  assert.equal(notReady.body.code, "not-ready");
  assert.match(notReady.body.message, /isn't connected to Search Console/);
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/gsc/pages`)).status, 401);
  log("  ok: /gsc/pages — four windows, URL variants folded, positions weighted, inventory pages with no rows, paging; a client with no Search Console gets 409 not-ready, never zeros");

  const one = await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/gsc/page?url=${encodeURIComponent(`${H}/area/old-a`)}`);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal(one.body.page.variants.length, 2);
  assert.equal(one.body.windows.lifetime.totals.clicks, 3);
  const qs = one.body.windows.lifetime.queries;
  assert.deepEqual(qs.map((q) => q.query).sort(), ["ceramic coating estero fl", "estero ceramic coating"], "the queries of both variants, summed by query");
  assert.ok(qs.every((q) => "position" in q));
  assert.deepEqual(one.body.redirectsIn, [u("/older/")], "an address known to redirect to it");
  assert.equal(one.body.inSitemap, true);
  assert.equal(one.body.kind, "location");
  assert.equal(one.body.backlinks.referringDomains, 0);
  const linked = await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/gsc/page?url=${encodeURIComponent(u("/area/linked/"))}`);
  assert.deepEqual([linked.body.backlinks.referringDomains, linked.body.backlinks.dofollowDomains, linked.body.backlinks.bestDr, linked.body.backlinks.links], [1, 1, 60, 1], "spam left out");
  assert.deepEqual(linked.body.backlinks.spamLeftOut, { domains: 1, links: 1 });
  assert.equal((await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/gsc/page?url=${encodeURIComponent(u("/nowhere/"))}`)).status, 404);
  assert.equal((await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/gsc/page`)).status, 400);
  log("  ok: /gsc/page — totals and top queries per window across URL variants, backlinks with spam left out (counted apart), redirectsIn, inSitemap, kind; 404 and 400");

  // --- the queue: ask, claim, refuse bad plans, accept a good one -------------------------------------------------------------------
  const bad = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "site_plan", subject: { pages: ["https://rival.invalid/x/"] } });
  assert.equal(bad.status, 400);
  assert.equal((await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "site_plan", subject: {} })).status, 400);
  const asked = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "site_plan", subject: { pages: PAGES.map(u), reason: "prune the area pages" } });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const again = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "site_plan", subject: { pages: [...PAGES].reverse().map(u), reason: "prune the area pages" } });
  assert.equal(again.body.cancelled, 1, "the same set again replaces the queued one (one queued site_plan per client and set)");
  const claimed = (await srv.v1(tok, "POST", "/api/v1/jobs/claim", { kinds: ["site_plan"], max: 3 })).body.jobs;
  assert.equal(claimed.length, 1);
  const job = claimed[0];
  assert.deepEqual(job.subject.reason, "prune the area pages");
  const plan = (mut = (p) => p) => {
    const p = {
      schemaVersion: 1,
      estimate: true,
      pages: [
        { url: u("/area/old-a/"), action: "delete_301", target: u("/area/"), reason: "No clicks worth keeping.", evidence: { clicks: { d90: 2, lifetime: 3 } }, inlinksToFix: [{ from: u("/area/mid/"), anchor: "ceramic coating in Estero", newTarget: u("/area/") }], targetStatus: 200 },
        { url: u("/area/old-b/"), action: "merge", target: u("/area/"), reason: "Same topic.", evidence: {}, inlinksToFix: [], targetStatus: 200 },
        { url: u("/area/old-c/"), action: "delete_301", target: u("/area/"), reason: "Nothing there.", evidence: {}, inlinksToFix: [], targetStatus: 200 },
        { url: u("/area/old-d/"), action: "delete_301", target: u("/area/"), reason: "Thin.", evidence: { backlinks: { referringDomains: 0 } }, inlinksToFix: [], targetStatus: 200 },
        { url: u("/area/popular/"), action: "delete_301", target: u("/area/"), reason: "Looks small.", evidence: { clicks: { lifetime: 0 } }, inlinksToFix: [], targetStatus: 200 },
        { url: u("/area/linked/"), action: "delete_301", target: u("/area/"), reason: "Looks small.", evidence: {}, inlinksToFix: [], targetStatus: 200 },
        { url: u("/area/"), action: "improve", reason: "Add the services." },
      ],
    };
    return mut(p) ?? p;
  };
  const post = (result) => srv.v1(tok, "POST", `/api/v1/jobs/${job.id}/complete`, { result, costUsd: 0, linkmapVersion: "w1", lease: job.lease });
  const chain = await post(plan((p) => ((p.pages[0].target = u("/area/old-b/")), p)));
  assert.equal(chain.status, 422, JSON.stringify(chain.body));
  assert.equal(chain.body.code, "invalid-plan");
  assert.match(chain.body.message, /redirect chain/);
  assert.equal((await post(plan((p) => ((p.pages[0].url = "https://rival.invalid/a/"), p)))).status, 422, "another site");
  assert.equal((await post(plan((p) => (delete p.pages[0].inlinksToFix, p)))).status, 422, "inlinksToFix required");
  assert.equal((await post(plan((p) => ((p.pages[0].inlinksToFix[0].newTarget = p.pages[0].inlinksToFix[0].from), p)))).status, 422, "a link to its own page");
  assert.equal((await post(plan((p) => ((p.pages[6].reason = "as ShopPositioner said"), p)))).status, 422, "the agency's name");
  assert.equal((await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/site-plan`)).body.pages.length, 0, "nothing was stored by a refused post");
  const stillMine = await srv.v1(tok, "POST", `/api/v1/jobs/${job.id}/heartbeat`, { lease: job.lease });
  assert.equal(stillMine.status, 200, "a refused plan leaves the job leased: fix it and post again");
  const done = await post(plan());
  assert.equal(done.status, 200, JSON.stringify(done.body));
  log("  ok: site_plan — one queued per page set; refused with 422 (a chain, another site, no inlinksToFix, a link to its own page, the agency's name) with the job still leased; a good plan is stored");

  // --- the cards, the red check, the state back to LinkMap ----------------------------------------------------------------------------
  const view = await srv.app("GET", `/api/linkmap/site-plan?client=${P.id}`);
  const card = (name) => view.body.cards.find((c) => c.url === u(name));
  assert.equal(view.body.cards.length, 7);
  assert.equal(card("/area/old-a/").risk.red, false, "3 clicks, no backlinks: not red");
  assert.equal(card("/area/popular/").risk.red, true, "RankLens sees 2 clicks a day, whatever LinkMap said (0)");
  assert.match(card("/area/popular/").risk.reasons.join(" "), /clicks from Google/);
  assert.equal(card("/area/linked/").risk.red, true);
  assert.match(card("/area/linked/").risk.reasons.join(" "), /1 other site links to this page/);
  assert.equal(card("/area/old-d/").risk.red, true, "a backlink LinkMap didn't mention");
  assert.equal(card("/area/").risk.red, false, "improve removes nothing");
  assert.ok(card("/area/old-a/").state === "pending");
  const state = await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/site-plan`);
  assert.equal(state.status, 200);
  assert.ok(state.body.pages.every((x) => x.state === "pending"));
  log("  ok: the cards — RankLens's own red check (clicks it sees, a backlink LinkMap missed), improve is never red; GET /site-plan gives LinkMap each page's state");

  // --- the MCP: read, approve (with the red second step), reject ------------------------------------------------------------------------
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "site plan check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, c2] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "site-plan-check", version: "1" });
  await client.connect(c2);
  assert.ok((await client.listTools()).tools.some((t) => t.name === "linkmap_site_plan"));
  const mp = await call("linkmap_site_plan");
  assert.equal(mp.pages.length, 7);
  assert.deepEqual(mp.redirectList, [], "nothing approved yet");
  const id = (n) => mp.pages.find((x) => x.page === u(n)).id;
  assert.equal(id("/area/old-a/"), `siteplan|127.0.0.1:${PORT}/area/old-a`);
  const dry = await call("apply_linkmap_decision", { id: id("/area/old-a/"), action: "add", dryRun: true });
  assert.equal(dry.wrote, false);
  assert.equal((await table("workItem")).length, 0, "a dry run writes nothing");
  const red = await call("apply_linkmap_decision", { id: id("/area/popular/"), action: "add" });
  assert.equal(red.wrote, false);
  assert.equal(red.refused, "red");
  assert.match(red.summary, /second, deliberate click/);
  assert.equal((await table("workItem")).length, 0, "a red page isn't approved without the acknowledgement");
  const ok1 = await call("apply_linkmap_decision", { id: id("/area/old-a/"), action: "add" });
  assert.equal(ok1.wrote, true);
  const w = (await table("workItem")).find((x) => x.dedupeKey === id("/area/old-a/"));
  assert.ok(w);
  assert.equal(w.kind, "redirect");
  assert.equal(w.source, "linkmap");
  assert.match(w.title, /^301 \/area\/old-a\/ → \/area\/ and change 1 link$/);
  assert.match(w.notes, /change these links:\n- on http.*\/area\/mid\/: the link "ceramic coating in Estero" → http.*\/area\/\n/);
  const again1 = await call("apply_linkmap_decision", { id: id("/area/old-a/"), action: "add" });
  assert.equal(again1.wrote, false, "approving twice adds nothing");
  assert.equal((await table("workItem")).length, 1);
  assert.equal((await call("apply_linkmap_decision", { id: id("/area/popular/"), action: "add", acknowledgeRisk: true })).wrote, true, "the owner saw the red reasons");
  await call("apply_linkmap_decision", { id: id("/area/old-b/"), action: "add" });
  await call("apply_linkmap_decision", { id: id("/area/old-c/"), action: "add" });
  await call("apply_linkmap_decision", { id: id("/area/old-d/"), action: "add", acknowledgeRisk: true });
  const rej = await call("apply_linkmap_decision", { id: id("/area/linked/"), action: "dismiss" });
  assert.equal(rej.wrote, true);
  await call("apply_linkmap_decision", { id: id("/area/"), action: "add" });
  assert.equal((await table("workItem")).find((x) => x.dedupeKey === id("/area/")).kind, "copy", "improve becomes a copy item");
  await call("apply_linkmap_decision", { id: id("/area/"), action: "apply" }, { expectError: true });
  const after = await call("linkmap_site_plan", { include: "all" });
  const st = (n) => after.pages.find((x) => x.page === u(n)).state;
  assert.deepEqual([st("/area/old-a/"), st("/area/linked/"), st("/area/popular/")], ["approved", "rejected", "approved"]);
  assert.equal(after.redirectList.length, 5, "one line per approved 301");
  assert.ok(after.redirectList.includes(`${u("/area/old-a/")} → ${u("/area/")}`));
  // flip: reject an approved page drops its work item (never deletes it); approve a rejected one
  await call("apply_linkmap_decision", { id: id("/area/old-b/"), action: "dismiss" });
  assert.equal((await table("workItem")).find((x) => x.dedupeKey === id("/area/old-b/")).status, "dropped");
  await call("apply_linkmap_decision", { id: id("/area/old-b/"), action: "add" });
  assert.equal((await table("workItem")).find((x) => x.dedupeKey === id("/area/old-b/")).status, "planned", "flipped back: the same item is planned again");
  assert.equal((await table("workItem")).filter((x) => x.dedupeKey === id("/area/old-b/")).length, 1);
  log("  ok: MCP — dry run writes nothing; a red page needs acknowledgeRisk; approving makes ONE Work Plan item (kind redirect, 'change these links' with each inlink) and twice adds nothing; improve → copy; reject; flipping drops and restores the same item; the redirect list");

  // --- verify redirects ------------------------------------------------------------------------------------------------------------------------
  // Pressing it twice at once: the second is told one is running, not run in parallel.
  const pair = await Promise.all([srv.app("POST", `/api/linkmap/site-plan/verify?client=${P.id}`), srv.app("POST", `/api/linkmap/site-plan/verify?client=${P.id}`)]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 409], JSON.stringify(pair.map((x) => x.body)));
  assert.equal(pair.find((x) => x.status === 409).body.code, "already-running");
  const ver = pair.find((x) => x.status === 200);
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  const vd = Object.fromEntries(ver.body.results.map((r) => [new URL(r.url).pathname, r.verdict]));
  assert.deepEqual(vd, { "/area/old-a/": "ok", "/area/old-b/": "temporary", "/area/old-c/": "chain", "/area/old-d/": "not-redirected", "/area/popular/": "ok" });
  const v2 = (await srv.app("GET", `/api/linkmap/site-plan?client=${P.id}`)).body.cards;
  const s2 = (n) => v2.find((c) => c.url === u(n));
  assert.equal(s2("/area/old-a/").state, "verified", "a live check passed");
  assert.equal(s2("/area/old-a/").verification.verdict, "ok");
  assert.equal(s2("/area/old-b/").state, "approved", "a 302 stays approved, with the failure on the card");
  assert.equal(s2("/area/old-b/").verification.verdict, "temporary");
  assert.equal(s2("/area/linked/").state, "rejected");
  assert.equal((await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/site-plan`)).body.pages.find((x) => x.url === u("/area/old-a/")).state, "verified", "LinkMap reads the state back");
  log("  ok: verify redirects — one 301 to a 200 target is ok (verified); a 302, a chain and 'still answers 200' each show on the card; LinkMap reads the state back");

  // --- §11: the watch list and what LinkMap's crawl saw -------------------------------------------------------------------------------
  const watch = await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/watch`);
  assert.equal(watch.status, 200, JSON.stringify(watch.body));
  assert.equal(watch.body.items.length, 1, "only approved work with something a crawl can test: old-a has a link to change; the others have none");
  const item = watch.body.items[0];
  const wid = (await table("workItem")).find((x) => x.dedupeKey === `siteplan|127.0.0.1:${PORT}/area/old-a`).id;
  assert.equal(item.workItemId, wid);
  assert.equal(item.kind, "redirect");
  assert.deepEqual(item.checks, [{ check: "link_absent", from: u("/area/mid/"), to: u("/area/old-a/") }, { check: "link_present", from: u("/area/mid/"), to: u("/area/"), anchor: "ceramic coating in Estero" }], "the old link gone, the new one there; redirects are not in it");
  assert.ok(item.approvedAt);
  assert.equal(item.lastState, undefined);
  assert.equal((await srv.v1(tok, "GET", `/api/v1/clients/${OFF.id}/watch`)).body.items.length, 0, "a client with nothing approved: an empty list");
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/watch`)).status, 401);
  const readOnly = (await srv.app("POST", "/api/settings/integration-tokens", { name: "reader", scopes: ["read"] })).body.token;
  const obsUrl = `/api/v1/clients/${P.id}/observations`;
  assert.equal((await srv.v1(readOnly, "POST", obsUrl, { crawl: {}, items: [] })).status, 403, "the results scope is needed");
  const ago = (d) => new Date(Date.now() - d * 86_400_000 - 3600_000).toISOString();
  // A crawl that saw the work done comes AFTER the owner's approval (a crawl from before it is refused): a few seconds on, never in the future by a day.
  const soon = (sec) => new Date(Date.now() + sec * 1000).toISOString();
  const crawl = (id, at = soon(1)) => ({ snapshotId: id, crawledAt: at, engine: "quick" });
  const pass = [{ check: "link_absent", result: "pass", observed: "no link" }, { check: "link_present", result: "pass", observed: "ceramic coating in Estero" }];
  assert.equal((await srv.v1(tok, "POST", obsUrl, { crawl: { snapshotId: "s0" }, items: [] })).status, 400, "a crawl needs a time");
  assert.equal((await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s0"), items: "x" })).status, 400);
  // not accepted: unknown ids, live without every check passing
  const first = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s1"), items: [{ workItemId: "nope", state: "live", checks: pass }, { workItemId: wid, state: "live", checks: [pass[0], { check: "link_present", result: "fail", observed: "" }] }, { workItemId: wid, state: "live", checks: [pass[0]] }] });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.accepted.length, 0);
  assert.match(first.body.ignored[0].reason, /not on the watch list/);
  assert.match(first.body.ignored[1].reason, /did not pass/, "live needs every check to pass");
  assert.match(first.body.ignored[2].reason, /listed twice|all 2 checks/);
  assert.notEqual((await table("workItem")).find((x) => x.id === wid).status, "done", "nothing was marked done");
  // review #4: a crawl from BEFORE the owner approved the work can't say it was done
  const early = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s1b", ago(1)), items: [{ workItemId: wid, state: "live", checks: pass }] });
  assert.equal(early.body.accepted.length, 0);
  assert.match(early.body.ignored[0].reason, /from before the work was approved/);
  assert.notEqual((await table("workItem")).find((x) => x.id === wid).status, "done", "a crawl from before approval marked nothing done");
  // review #8: only the known checks; `observed` passes the hard-rule guard (the text is dropped, the result kept)
  const oddKind = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s1c"), items: [{ workItemId: wid, state: "partial", checks: [{ check: "run_script", result: "pass" }] }] });
  assert.equal(oddKind.body.accepted.length, 0);
  assert.match(oddKind.body.ignored[0].reason, /link_present, link_absent, field/);
  assert.equal((await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s1d"), items: [{ workItemId: wid, state: "partial", checks: Array.from({ length: 201 }, () => pass[0]) }] })).body.accepted.length, 0, "no more than 200 checks");
  const guarded = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s1e", ago(2.9)), items: [{ workItemId: wid, state: "partial", checks: [{ check: "link_absent", result: "pass", observed: "ShopPositioner fixed this" }, { check: "link_present", result: "fail", observed: "an honest anchor" }] }] });
  assert.equal(guarded.body.accepted.length, 1);
  const shownObs = (await srv.app("GET", `/api/linkmap/site-plan?client=${P.id}`)).body.cards.find((c) => c.workItemId === wid).observation;
  assert.equal(shownObs.snapshotId, "s1e");
  assert.equal(shownObs.checks[0].result, "pass", "the check's result is kept");
  assert.equal(shownObs.checks[0].observed, undefined, "the text that breaks a rule is not kept or shown");
  assert.equal(shownObs.checks[1].observed, "an honest anchor");
  // partial and not_yet: kept, no state change
  const part = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s2", ago(3)), items: [{ workItemId: wid, state: "partial", checks: [pass[0], { check: "link_present", result: "fail", observed: "" }] }] });
  assert.deepEqual(part.body.accepted.map((x) => [x.state, x.status]), [["partial", "recorded"]]);
  assert.notEqual((await table("workItem")).find((x) => x.id === wid).status, "done", "partial changes nothing");
  assert.equal((await srv.v1(tok, "GET", `/api/v1/clients/${P.id}/watch`)).body.items[0].lastState, "partial");
  // live: marked done, with the crawl's date
  const long = "x".repeat(900);
  const liveBody = { crawl: crawl("s3", soon(2)), items: [{ workItemId: wid, state: "live", checks: [pass[0], { ...pass[1], observed: long }] }] };
  const live = await srv.v1(tok, "POST", obsUrl, liveBody);
  assert.deepEqual(live.body.accepted.map((x) => [x.state, x.status, x.workItem]), [["live", "recorded", "done"]]);
  const w2 = (await table("workItem")).find((x) => x.id === wid);
  assert.equal(w2.status, "done");
  assert.equal(w2.doneOn, soon(2).slice(0, 10), "the crawl's date");
  assert.equal(w2.doneBy, "evidence", "done by what a crawl saw, not by the owner's tick");
  assert.equal(w2.proof.source, "crawl");
  assert.equal(w2.proof.at, soon(2).slice(0, 10));
  assert.match(w2.proof.note, /snapshot s3/);
  assert.match(w2.evidence, new RegExp(`Confirmed by LinkMap's crawl on ${soon(2).slice(0, 10)} \\(snapshot s3\\)`));
  const replay = await srv.v1(tok, "POST", obsUrl, liveBody);
  assert.deepEqual(replay.body.accepted.map((x) => [x.state, x.status, x.workItem]), [["live", "replayed", "already"]], "idempotent per (item, snapshot): a re-post replays and adds nothing");
  const card1 = (await srv.app("GET", `/api/linkmap/site-plan?client=${P.id}`)).body.cards.find((c) => c.workItemId === wid);
  assert.equal(card1.observation.state, "live");
  assert.equal(card1.observation.checks[1].observed.length, 300, "observed is capped at 300 characters");
  assert.equal(card1.observation.warning, false);
  // a bad scan never undoes work: reverted is a warning, the item stays done
  const rev = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s4", soon(4)), items: [{ workItemId: wid, state: "reverted", checks: [{ check: "link_absent", result: "fail", observed: "link back" }, pass[1]] }] });
  assert.equal(rev.status, 200, JSON.stringify(rev.body));
  assert.deepEqual(rev.body.accepted.map((x) => x.state), ["reverted"]);
  const w3 = (await table("workItem")).find((x) => x.id === wid);
  assert.equal(w3.status, "done", "RankLens never reopens an item on its own");
  assert.equal(w3.doneOn, soon(2).slice(0, 10));
  const card2 = (await srv.app("GET", `/api/linkmap/site-plan?client=${P.id}`)).body.cards.find((c) => c.workItemId === wid);
  assert.equal(card2.observation.state, "reverted");
  assert.equal(card2.observation.warning, true, "a warning for the owner");
  const cannot = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s5", soon(6)), items: [{ workItemId: wid, state: "cannot_check", checks: [] }] });
  assert.equal(cannot.body.accepted[0].state, "cannot_check");
  assert.equal((await table("workItem")).find((x) => x.id === wid).status, "done");
  // review #9: the owner reopens the item; a replay of the old live post does not mark it done again
  const meta0 = await (await fetch(`${srv.base}/__vault/meta`, { headers: { cookie: srv.cookie } })).json();
  const reopen = await fetch(`${srv.base}/__vault/patch`, { method: "POST", headers: { cookie: srv.cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta0.mtimeMs) }, body: JSON.stringify({ ops: [{ op: "put", table: "workItem", keyPath: "id", row: { ...(await table("workItem")).find((x) => x.id === wid), status: "planned", doneOn: undefined, doneBy: undefined, proof: undefined } }] }) });
  assert.equal(reopen.status, 200);
  const replay2 = await srv.v1(tok, "POST", obsUrl, liveBody);
  assert.deepEqual(replay2.body.accepted.map((x) => [x.status, x.workItem]), [["replayed", "already"]]);
  assert.equal((await table("workItem")).find((x) => x.id === wid).status, "planned", "the owner's reopen stands: a replay is not new evidence");
  // Send to LinkMap off: 409
  const cur = (await table("project")).find((x) => x.id === P.id);
  const meta = await (await fetch(`${srv.base}/__vault/meta`, { headers: { cookie: srv.cookie } })).json();
  await fetch(`${srv.base}/__vault/patch`, { method: "POST", headers: { cookie: srv.cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs) }, body: JSON.stringify({ ops: [{ op: "put", table: "project", keyPath: "id", row: { ...cur, linkmapSync: { on: false, since: 1 } } }] }) });
  const off = await srv.v1(tok, "POST", obsUrl, { crawl: crawl("s6"), items: [] });
  assert.equal(off.status, 409);
  assert.equal(off.body.code, "switch-off");
  log("  ok: §11 — the watch list holds only approved work with checks (old link gone, new link there; no redirects); observations: unknown and half-passed 'live' refused, partial kept with no change, live marks it done on the crawl's date, a re-post replays, observed is capped at 300, a reverted crawl is a warning and reopens nothing, 409 when the switch is off");
}

main()
  .then(async () => {
    log("\nsite plan server check: passed");
    await srv.stop();
    site.close();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    site.close();
    process.exitCode = 1; // a failed check must fail the run even when the timer below is cut short
    setTimeout(() => process.exit(1), 200).unref();
  });
