// An edited backlink article written back (docs/LINKMAP-API-CONTRACT.md §15.3) over a real throwaway server with tokens: POST keeps it as a NEW revision "from LinkMap" and
// never touches the owner's article, the same text twice is kept once, the checks on the body, the sync switch, and the owner's decision in the app (an accepted
// revision keeps the text it replaced). Nothing spends.
// Run: node test/lm_ws_revisions_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const P = { id: "p-rev", name: "Revision Test", client: "https://rev.invalid/", createdAt: 1, updatedAt: 1, linkmapSync: { on: true, since: 1 } };
const OFF = { id: "p-rev-off", name: "Sync Off", client: "https://off.invalid/", createdAt: 1, updatedAt: 1 };
const ARTICLE = "A short article about ceramic coating in Naples.";
const srv = await startThrowawayServer();
try {
  const vault = {
    project: [P, OFF],
    trackedKeyword: [],
    linkPlanItem: [
      { id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://rev.invalid/ceramic/", anchorType: "partial", anchorText: "ceramic coating", status: "planned", createdAt: 1, updatedAt: 1 },
      { id: "lp-off", projectId: OFF.id, month: "2026-10", targetPage: "https://off.invalid/a/", anchorType: "branded", status: "planned", createdAt: 1, updatedAt: 1 },
    ],
    placementKit: [{ id: "kit|lp1", projectId: P.id, linkPlanItemId: "lp1", status: "draft", title: "Ceramic coating in Naples", copyText: ARTICLE, copyHtml: `<p>${ARTICLE}</p>`, wordCount: 8, link: { anchorText: "ceramic coating", targetUrl: "https://rev.invalid/ceramic/" }, createdAt: 1, updatedAt: 1 }],
    placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  };
  assert.equal((await srv.putVault(vault)).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;
  const rev = (b, t = W, id = P.id, item = "lp1") => srv.v1(t, "POST", `/api/v1/clients/${id}/placements/${item}/revisions`, b);
  const body = (o = {}) => ({ schemaVersion: 1, title: "Ceramic coating in Naples: what to ask", text: "A tighter article about ceramic coating in Naples.\n\nAsk about the warranty.", anchor: "ceramic coating", note: "Shortened, and the warranty point added.", scores: { before: 0.31, after: 0.52 }, ...o });
  const placement = async () => (await srv.v1(R, "GET", `/api/v1/clients/${P.id}/placements?itemId=lp1`)).body.items[0];

  // --- refusals ---------------------------------------------------------------------------------------------------------------------
  assert.equal((await rev(body(), null)).status, 401);
  assert.equal((await rev(body(), R)).status, 403, "a read-only token can't post");
  assert.equal((await rev(body(), W, "nope")).status, 404);
  assert.equal((await rev(body(), W, P.id, "lp-other")).status, 404, "an item that isn't this client's");
  assert.equal((await rev(body(), W, P.id, "lp-off")).status, 404, "another client's item is not reachable through this client");
  assert.equal((await rev(body(), W, OFF.id, "lp-off")).status, 409, "Send to LinkMap is off for that client");
  for (const [bad, why] of [
    [body({ schemaVersion: 2 }), "schemaVersion"],
    [body({ text: "" }), "text"],
    [body({ text: 5 }), "text"],
    [body({ title: 7 }), "title"],
    [body({ anchor: "a".repeat(301) }), "anchor"],
    [body({ scores: { before: "low", after: 1 } }), "scores"],
  ]) {
    const r = await rev(bad);
    assert.equal(r.status, 400, `${why}: ${JSON.stringify(r.body)}`);
    assert.match(r.body.message, new RegExp(why));
  }
  assert.equal((await rev(body({ text: "x".repeat(101 * 1024) }))).status, 413, "over 100 KB is refused");
  ok("post: 401, 403 without the results scope, 404 for an unknown or another client's item, 409 while the switch is off, 400 per bad field, 413 over 100 KB");

  // --- keeping it, never over the owner's article -------------------------------------------------------------------------------------
  const before = await placement();
  assert.equal(before.articleText, ARTICLE);
  const a = await rev(body());
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.duplicate, false);
  assert.equal(a.body.state, "open");
  assert.equal(a.body.itemId, "lp1");
  const after = await placement();
  assert.equal(after.articleText, ARTICLE, "the owner's article is untouched");
  assert.equal(after.articleSha, before.articleSha);
  assert.deepEqual(after.kit.title, "Ceramic coating in Naples");
  const again = await rev(body());
  assert.equal(again.body.duplicate, true, "the same text again is kept once");
  assert.equal(again.body.id, a.body.id);
  const second = await rev(body({ text: "Another take on ceramic coating in Naples.", scores: undefined, note: undefined }));
  assert.equal(second.body.duplicate, false, "different text is another revision");
  ok("post: kept as a new revision, the owner's article and its sha unchanged, the same text twice is one revision");

  // --- the app reads and decides ---------------------------------------------------------------------------------------------------
  const one = (await srv.app("GET", `/api/linkmap/revisions?client=${P.id}&item=lp1`)).body;
  assert.equal(one.ok, true);
  assert.equal(one.revisions.length, 2);
  const first = one.revisions.find((r) => r.id === a.body.id);
  assert.deepEqual([first.fromLinkmap, first.state, first.anchor, first.title], [true, "open", "ceramic coating", "Ceramic coating in Naples: what to ask"]);
  assert.match(first.text, /^A tighter article/);
  assert.deepEqual(first.scores, { before: 0.31, after: 0.52 });
  assert.equal(first.note, "Shortened, and the warranty point added.");
  assert.equal(first.wordCount, 12);
  assert.equal(one.revisions[0].id, second.body.id, "newest first");
  const openAll = (await srv.app("GET", `/api/linkmap/revisions?client=${P.id}`)).body.revisions;
  assert.equal(openAll.length, 2);
  assert.ok(openAll.every((r) => r.text === undefined), "the list for the Link Plan carries no text");
  assert.equal((await srv.app("GET", "/api/linkmap/revisions")).status, 400, "client is required");
  // The owner uses the first: the app writes the kit itself, then tells the server what it replaced.
  assert.equal((await srv.app("POST", `/api/linkmap/revisions/${a.body.id}/decision?client=${P.id}`, { state: "maybe" })).status, 400);
  assert.equal((await srv.app("POST", `/api/linkmap/revisions/${a.body.id}/decision?client=${P.id}`, { state: "accepted", replaced: { title: "Ceramic coating in Naples", text: ARTICLE } })).status, 200);
  assert.equal((await srv.app("POST", `/api/linkmap/revisions/${a.body.id}/decision?client=${P.id}`, { state: "dismissed" })).status, 409, "only an open revision can be decided");
  assert.equal((await srv.app("POST", `/api/linkmap/revisions/${second.body.id}/decision?client=${P.id}`, { state: "dismissed" })).status, 200);
  const decided = (await srv.app("GET", `/api/linkmap/revisions?client=${P.id}&item=lp1`)).body.revisions;
  const acc = decided.find((r) => r.id === a.body.id);
  assert.equal(acc.state, "accepted");
  assert.deepEqual(acc.replaced, { title: "Ceramic coating in Naples", text: ARTICLE }, "the old text stays in the revision's history");
  assert.equal(decided.find((r) => r.id === second.body.id).state, "dismissed");
  assert.equal((await srv.app("GET", `/api/linkmap/revisions?client=${P.id}`)).body.revisions.length, 0, "none left open");
  ok("app: the revisions listed newest first with their text and scores; accepted keeps the text it replaced; dismissed stays; only an open one can be decided");

  // A revision's text passes the hard-rule guard when shown.
  assert.equal((await rev(body({ text: "Written by Shop Positioner about ceramic coating.", note: "n" }))).status, 200);
  const g = (await srv.app("GET", `/api/linkmap/revisions?client=${P.id}&item=lp1`)).body.revisions[0];
  assert.match(g.text, /withheld/);
  ok("app: LinkMap's text is guarded when shown");

  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing here spends");
  ok("nothing spent");
} finally {
  await srv.stop();
}
