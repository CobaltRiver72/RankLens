// Page patches (docs/LINKMAP-API-CONTRACT.md §15.4) over a real throwaway server with tokens: POST keeps a patch for good (the same patchId twice is stored once,
// never overwritten), the optional keyword / version / layer, checks on the body, the sync switch, GET reads them back by page with the outcome slot, and each
// patch is a dated event on the client's timeline ("Did it work?" reads it like finished work). Nothing spends.
// Run: node test/lm_ws_patches_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { P, P2, PAGE, vaultBase } from "./lib/gapFixture.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const srv = await startThrowawayServer();
try {
  assert.equal((await srv.putVault(vaultBase())).status, 200);
  const mk = async (name, scopes) => (await srv.app("POST", "/api/settings/integration-tokens", { name, scopes })).body.token;
  const R = await mk("reader", ["read"]);
  const W = await mk("LinkMap worker", ["read", "jobs", "results"]);
  const spendBefore = (await srv.app("GET", "/api/spend")).body;
  const post = (b, t = W, id = P.id) => srv.v1(t, "POST", `/api/v1/clients/${id}/page-patches`, b);
  const get = (q = "", t = R, id = P.id) => srv.v1(t, "GET", `/api/v1/clients/${id}/page-patches${q}`);
  const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const patch = (o = {}) => ({
    schemaVersion: 1,
    patchId: "pp-1",
    page: PAGE,
    handedOverAt: `${day(40)}T09:30:00Z`,
    summary: "Rewrote the title and added the Naples warranty section",
    changes: [{ type: "title", what: "Ceramic Coating Naples FL | Client" }, { type: "section", what: "Added a warranty section" }],
    scores: { content: { before: 0.42, after: 0.81 }, links: { before: 0.2, after: 0.35 } },
    keyword: "ceramic coating naples",
    version: "Working v3",
    layer: "core",
    ...o,
  });

  // --- auth and the plain refusals --------------------------------------------------------------------------------------------------
  assert.equal((await post(patch(), null)).status, 401);
  assert.equal((await post(patch(), R)).status, 403, "a read-only token can't post");
  assert.equal((await get("", null)).status, 401);
  assert.equal((await post(patch(), W, "nope")).status, 404);
  assert.equal((await post(patch(), W, P2.id)).status, 409, "Send to LinkMap is off for that client");
  for (const [bad, why] of [
    [patch({ schemaVersion: 2 }), "schemaVersion"],
    [patch({ patchId: "" }), "patchId"],
    [patch({ page: "client.invalid/a" }), "page"],
    [patch({ handedOverAt: "yesterday" }), "handedOverAt"],
    [patch({ summary: "" }), "summary"],
    [patch({ changes: "title" }), "changes"],
    [patch({ changes: [{ type: "title" }] }), "changes[0].what"],
    [patch({ scores: { content: { before: "high", after: 1 } } }), "scores"],
    [patch({ layer: "outermost" }), "layer"],
  ]) {
    const r = await post(bad);
    assert.equal(r.status, 400, `${why}: ${JSON.stringify(r.body)}`);
    assert.match(r.body.message, new RegExp(why.replace(/[[\]]/g, "\\$&").split(".")[0]));
  }
  assert.equal((await post(patch({ summary: "x".repeat(300_000) }))).status, 413, "a patch over 256 KB is refused");
  ok("post: 401, 403 without the results scope, 404 for an unknown client, 409 while the switch is off, 400 with the reason for each bad field, 413 over 256 KB");

  // --- storing ---------------------------------------------------------------------------------------------------------------------
  const a = await post(patch());
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.duplicate, false);
  assert.equal(a.body.patchId, "pp-1");
  const again = await post(patch());
  assert.equal(again.body.duplicate, true, "the same patchId posted twice is stored once");
  assert.equal(again.body.id, a.body.id);
  const changed = await post(patch({ summary: "A different summary under the same patchId" }));
  assert.equal(changed.body.duplicate, true, "kept for good, never overwritten");
  assert.equal((await get()).body.items.length, 1);
  assert.equal((await get()).body.items[0].summary, "Rewrote the title and added the Naples warranty section", "the first one stands");
  // Optional fields really are optional; the layer is one of three.
  const bare = await post({ schemaVersion: 1, patchId: "pp-2", page: "https://client.invalid/ppf/", handedOverAt: day(2), summary: "Moved the FAQ up", changes: [{ type: "section", what: "FAQ moved above the fold" }] });
  assert.equal(bare.status, 200, JSON.stringify(bare.body));
  for (const layer of ["inner", "outer"]) assert.equal((await post(patch({ patchId: `pp-${layer}`, page: `https://client.invalid/${layer}/`, layer, handedOverAt: day(1) }))).status, 200);
  ok("post: kept; the same patchId twice is one patch and the first stands; keyword, version, layer and scores are optional");

  // --- reading ---------------------------------------------------------------------------------------------------------------------
  const all = await get();
  assert.equal(all.status, 200);
  assert.equal(all.body.total, 4);
  assert.deepEqual(all.body.items.map((x) => x.patchId), ["pp-outer", "pp-inner", "pp-2", "pp-1"], "newest hand-over first; on the same day the later post first");
  const one = (await get(`?page=${encodeURIComponent(PAGE)}`)).body.items;
  assert.deepEqual(one.map((x) => x.patchId), ["pp-1"], "one page's");
  const x = one[0];
  assert.equal(x.page, PAGE);
  assert.equal(x.handedOverAt, `${day(40)}T09:30:00.000Z`);
  assert.deepEqual(x.changes, [{ type: "title", what: "Ceramic Coating Naples FL | Client" }, { type: "section", what: "Added a warranty section" }]);
  assert.deepEqual(x.scores, { content: { before: 0.42, after: 0.81 }, links: { before: 0.2, after: 0.35 } });
  assert.deepEqual([x.keyword, x.version, x.layer], ["ceramic coating naples", "Working v3", "core"]);
  assert.ok(x.receivedAt);
  assert.ok("outcome" in x, "the outcome slot: null until there is a reading");
  assert.ok(x.outcome === null || (Array.isArray(x.outcome.results) && x.outcome.label === "indicative-not-proof"));
  assert.equal((await get(`?page=${encodeURIComponent("https://www.client.invalid/ceramic-coating")}`)).body.items.length, 1, "a differently written address folds to the same page");
  assert.equal((await get("?page=garbage")).status, 400);
  assert.equal((await get("?limit=2")).body.nextCursor !== null, true, "paged");
  const bare2 = (await get(`?page=${encodeURIComponent("https://client.invalid/ppf/")}`)).body.items[0];
  assert.deepEqual([bare2.keyword, bare2.version, bare2.layer, bare2.scores], [null, null, null, null]);
  ok("get: by page (any spelling) or all, newest first, paged; each patch as posted with the outcome slot");

  // A patch's text passes the hard-rule guard when shown (kept as received).
  assert.equal((await post(patch({ patchId: "pp-bad", page: "https://client.invalid/bad/", summary: "Sent by Shop Positioner", handedOverAt: day(1) }))).status, 200);
  assert.match((await get(`?page=${encodeURIComponent("https://client.invalid/bad/")}`)).body.items[0].summary, /withheld/);
  ok("get: LinkMap's text is guarded when shown");

  // --- the timeline and "Did it work?" -------------------------------------------------------------------------------------------------
  const ev = (await srv.app("GET", `/api/learn/events?client=${P.id}`)).body;
  const pe = ev.events.filter((e) => e.source === "patch");
  assert.equal(pe.length, 5, "each patch is a dated event");
  const e1 = pe.find((e) => e.id === "pp|pp-1");
  assert.equal(e1.day, day(40));
  assert.equal(e1.kind, "page-patch");
  assert.equal(e1.url, PAGE);
  assert.deepEqual(e1.subject, { kind: "page", value: PAGE });
  assert.deepEqual(e1.keywords, ["ceramic coating naples"]);
  assert.match(e1.title, /^Page patch handed over: Rewrote the title/);
  assert.equal(e1.before, "content 0.42 · links 0.2");
  assert.equal(e1.after, "content 0.81 · links 0.35");
  assert.match(e1.detail, /Changes: title, section/);
  assert.match(e1.detail, /Version: Working v3/);
  assert.ok(!pe.some((e) => /Shop Positioner/i.test(e.title)), "the timeline's text is guarded too");
  // The outcome the app shows for it is the one for a finished change on that page that day.
  const o = (await srv.app("GET", `/api/learn/outcome?client=${P.id}&kind=page&value=${encodeURIComponent(PAGE)}&day=${day(40)}&event=${encodeURIComponent("pp|pp-1")}`)).body;
  assert.ok(o.ok !== false, JSON.stringify(o));
  ok("timeline: each patch is a dated event on its page, with its scores as before → after, beside the page's Google positions");

  assert.deepEqual((await srv.app("GET", "/api/spend")).body, spendBefore, "nothing here spends");
  ok("nothing spent");
} finally {
  await srv.stop();
}
