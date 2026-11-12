// Evidence on the server: the redirect test (a real 301, never followed, a private address refused), and a real throwaway server whose
// market store holds a Google Business Profile change and the owner's replies: the Work Log fills itself, marked done by evidence, once.
// Run: node test/evidence_server_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createEvidence, verifyRedirect } from "../server/evidence.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- the redirect test against a local server ----------------------------------------------------------------------
const site = http.createServer((req, res) => {
  const go = (code, to) => (res.statusCode = code, to && res.setHeader("location", to), res.end("x"));
  const u = req.url;
  if (u === "/old-ok") return go(301, "/new/");
  if (u === "/old-www") return go(301, `/new#top`); // a trailing slash and a fragment differ: the same page, as the page-key rules fold them
  if (u === "/old-302") return go(302, "/new/");
  if (u === "/old-wrong") return go(301, "/other/");
  if (u === "/old-chain") return go(301, "/mid/");
  if (u === "/mid/") return go(301, "/new/");
  if (u === "/still-200") return go(200);
  if (u === "/new/" || u === "/new" || u === "/other/") return go(200);
  if (u === "/gone-target") return go(301, "/404/");
  if (u === "/404/") return go(404);
  go(404);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const B = `http://127.0.0.1:${site.address().port}`;
const none = async () => {};
// The redirect test connects through the guarded fetch (companion/net.mjs), which refuses loopback unless told otherwise: this test's fake site is on loopback.
process.env.RANKLENS_ALLOW_PRIVATE_FETCH = "1";
try {
  const v = (from, to) => verifyRedirect(`${B}${from}`, `${B}${to}`, { guard: none });
  assert.deepEqual(await v("/old-ok", "/new/"), { ok: true, detail: "301 to the target, which answers 200" });
  assert.equal((await v("/old-www", "/new/")).ok, true, "the same page spelled differently");
  assert.match((await v("/old-302", "/new/")).detail, /temporary redirect/);
  assert.match((await v("/old-wrong", "/new/")).detail, /not to the page it should/);
  assert.match((await v("/old-chain", "/new/")).detail, /^redirects to .*\/mid\/, not to the page it should$/);
  assert.match((await v("/still-200", "/new/")).detail, /no redirect yet/);
  assert.match((await v("/gone-target", "/404/")).detail, /answers 404, not 200/);
  assert.match((await v("/nope", "/new/")).detail, /answers 404, not a 301/);
  const priv = await verifyRedirect(`${B}/old-ok`, `${B}/new/`); // the real guard: a private address is never fetched
  assert.equal(priv.ok, false);
  assert.match(priv.detail, /could not be tested/);
  ok("redirect test: a 301 to a page that answers 200 passes (a trailing slash or a fragment is the same page); a 302, a wrong target, a chain, a 200 or a dead target say why; a private address is refused before any request");

  // in-process: marks the item done, once, with the proof
  let tables = { project: [{ id: "c1", name: "Shop" }], workItem: [{ id: "w1", projectId: "c1", area: "technical", kind: "redirect", title: "301 the old page", subjectKind: "page", status: "planned", priority: "medium", plannedFor: "2026-10", createdAt: 1, updatedAt: 1, check: { kind: "redirect", from: `${B}/old-ok`, to: `${B}/new/` } }, { id: "w2", projectId: "c1", area: "technical", kind: "redirect", title: "301 another", subjectKind: "page", status: "planned", priority: "medium", plannedFor: "2026-10", createdAt: 1, updatedAt: 1, check: { kind: "redirect", from: `${B}/still-200`, to: `${B}/new/` } }], linkPlanItem: [], prRelease: [], syndication: [] };
  let mtime = 1;
  const patches = [];
  const ev = createEvidence({
    vault: { read: async () => ({ mtimeMs: mtime, tables }), patch: async (ops, base) => (patches.push(ops), { ok: true, status: 200, body: { ok: true } }) },
    guard: none,
    now: () => Date.UTC(2026, 9, 7, 12),
    log: { warn() {} },
  });
  const r = await ev.run({});
  assert.equal(r.redirectsTested, 2);
  assert.equal(patches.length, 1);
  const rows = Object.fromEntries(patches[0].map((o) => [o.row.id, o.row]));
  assert.equal(rows.w1.status, "done");
  assert.equal(rows.w1.doneBy, "evidence");
  assert.equal(rows.w1.doneOn, "2026-10-07");
  assert.equal(rows.w2.status, "planned", "a redirect that isn't there yet stays open");
  assert.equal(rows.w2.check.lastResult.ok, false);
  assert.match(rows.w2.check.lastResult.detail, /no redirect yet/);
  assert.ok(patches[0].every((o) => o.op === "put" && o.table === "workItem" && o.keyPath === "id"));
  ok("evidence run: the working redirect is marked done with its proof, the missing one stays open with the reason; only workItem rows are written");
} finally {
  site.close();
}

// --- a throwaway server with Google Business Profile data: the Work Log fills itself ----------------------------------
const NOW = Date.now();
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const opened = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    const store = opened.store;
    // a map check that has the client's own listing (so the tracker knows which business is the client)
    store.addCheck({ id: "m1", projectId: "c1", keyword: "ceramic coating naples", kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: NOW - 3 * 86_400_000, items: [{ type: "maps", rankGroup: 1, title: "Demo Shop", domain: "demo-shop.invalid", url: "https://demo-shop.invalid/", cid: "c-you", ratingValue: 4.8, ratingVotes: 40 }, { type: "maps", rankGroup: 2, title: "Rival Shop", domain: "rival.invalid", cid: "c-rival" }], itemTypes: ["maps"] }, "schedule");
    store.addEvents([
      { id: "gbp|c1|c-you|d1|gbp_category", project: "c1", keyword: "(business profile)", kind: "gbp_category", severity: "normal", at: NOW - 86_400_000, day: day(NOW - 86_400_000), who: "Demo Shop", summary: "Demo Shop added a category: \"Paint protection\".", detail: { added: ["Paint protection"], cid: "c-you", you: true,agencyOwned:true,actor:"recorded agency operator",actionId:"w-cat" } },
      { id: "gbp|c1|c-rival|d1|gbp_category", project: "c1", keyword: "(business profile)", kind: "gbp_category", severity: "normal", at: NOW - 86_400_000, day: day(NOW - 86_400_000), who: "Rival Shop", summary: "Rival added a category.", detail: { added: ["X"], cid: "c-rival", you: false } },
    ]);
    store.addReviews("c1", "c-you", [{ reviewId: "r1", rating: 5, at: NOW - 5 * 86_400_000, ownerAnswer: "Thank you!", ownerAt: NOW - 4 * 86_400_000 }, { reviewId: "r2", rating: 4, at: NOW - 3 * 86_400_000, ownerAnswer: "Thanks!", ownerAt: NOW - 2 * 86_400_000 }, { reviewId: "r3", rating: 5, at: NOW - 3 * 86_400_000 }], NOW);
    store.addReviews("c1", "c-rival", [{ reviewId: "x1", rating: 5, at: NOW - 3 * 86_400_000, ownerAnswer: "Theirs", ownerAt: NOW - 86_400_000 }], NOW);
    store.close?.();
  },
});
try {
  const wi = (id, kind, extra = {}) => ({ id, projectId: "c1", area: "gmb", kind, title: `t ${id}`, subjectKind: "site", status: "planned", priority: "medium", plannedFor: day(NOW).slice(0, 7), createdAt: NOW - 10 * 86_400_000, updatedAt: NOW - 10 * 86_400_000, ...extra });
  const put = await srv.putVault({
    project: [{ id: "c1", name: "Demo Shop", client: "https://demo-shop.invalid/", createdAt: 1, updatedAt: 1 }],
    trackedKeyword: [], workItem: [wi("w-cat", "gmb-categories"), wi("w-svc", "gmb-services")],
    linkPlanItem: [{ id: "lp1", projectId: "c1", month: day(NOW).slice(0, 7), targetPage: "https://demo-shop.invalid/ceramic-coating/", anchorType: "branded", vendorDomain: "gazette.example", status: "verified", liveAt: day(NOW - 2 * 86_400_000), verifiedAt: NOW - 2 * 86_400_000, createdAt: 1, updatedAt: 1 }],
    annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const run = (await srv.app("POST", "/api/evidence/run?client=c1")).body;
  assert.equal(run.ok, true, JSON.stringify(run));
  const tables = async () => (await srv.app("GET", "/__vault/tables?names=workItem")).body.tables.workItem;
  const items = await tables();
  const cat = items.find((w) => w.id === "w-cat");
  assert.equal(cat.status, "done");
  assert.equal(cat.doneBy, "evidence");
  assert.equal(cat.doneOn, day(NOW - 86_400_000));
  assert.equal(cat.proof.source, "gbp-change");
  assert.equal(cat.proof.after, "Paint protection");
  assert.equal(items.find((w) => w.id === "w-svc").status, "planned", "services aren't tracked: no evidence, stays open");
  const link = items.find((w) => w.dedupeKey === "ev:lp:lp1");
  assert.equal(link.status, "done");
  assert.equal(link.proof.source, "placement");
  assert.equal(link.clientLine, "Got a link to your ceramic coating page from gazette.example.");
  const replies = items.filter((w) => String(w.dedupeKey).startsWith("ev:replies:"));
  const total = replies.reduce((n, w) => n + Number(/Replied to (\d+)/.exec(w.title)?.[1] ?? 0), 0);
  assert.equal(total, 0, "public owner replies do not establish agency ownership");
  const again = (await srv.app("POST", "/api/evidence/run?client=c1")).body.run;
  assert.equal(again.created + again.marked, 0, "a second run changes nothing");
  // the guard on a client line: the server refuses the agency's name
  const bad = await srv.putVault({ project: [{ id: "c1", name: "Demo Shop", client: "https://demo-shop.invalid/", createdAt: 1, updatedAt: 1 }], trackedKeyword: [], workItem: [...items, wi("w-bad", "gmb-post", { clientLine: "Shop Positioner posted for you." })], linkPlanItem: [], annotation: [], issue: [], "~tombstones": [] });
  assert.equal(bad.status, 409, JSON.stringify(bad.body));
  assert.equal(bad.body.violations[0].field, "clientLine");
  const fine = await srv.putVault({ project: [{ id: "c1", name: "Demo Shop", client: "https://demo-shop.invalid/", createdAt: 1, updatedAt: 1 }], trackedKeyword: [], workItem: [...items, wi("w-ok", "gmb-post", { clientLine: "Posted an update for you." })], linkPlanItem: [], annotation: [], issue: [], "~tombstones": [] });
  assert.equal(fine.status, 200, JSON.stringify(fine.body));
  ok("the Work Log fills itself on a real server: the recorded agency category action and the verified link, each with dated proof; public owner replies stay unclaimed; the open one stays open; a rerun adds nothing; a client line with the agency's name is refused (409)");
} finally {
  await srv.stop();
}
console.log("evidence_server_check: all passed");
process.exit(0);
