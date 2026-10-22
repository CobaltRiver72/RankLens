// The 5 defects and the nit of docs/REVIEW-2026-10-06-decisions.md, one test each.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/lm_decisions_review_check.ts   (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { DatabaseSync } from "node:sqlite";
import { createLmQueue } from "../server/lmQueue.mjs";
import { createV1Read } from "../server/v1Read.mjs";
import { directivesFor, r2Origin, withCspMeta } from "../server/csp.mjs";
import { createR2Client } from "../server/r2Client.mjs";
import { applyOf, decisionsFromResults, hostOf, ownPage, valueProblem } from "../src/lib/linkmap/decisions.ts";
import { buildKit } from "../src/lib/placement/kit.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// --- 1. the 5-minute scan must not cancel a manual "Score again" of unchanged content ------------------------
{
  const q = createLmQueue({ db: new DatabaseSync(":memory:") });
  const sub = { itemId: "i1", stage: "draft" };
  const scan = () => q.enqueue({ client: "c", kind: "score_placement", subject: sub, dedupeKey: "placement|i1|draft|v1", contentHash: "v1", priority: 5, trigger: "kit-saved" });
  const first = scan();
  const [c] = q.claim({ max: 1, worker: "w" });
  q.complete(c.id, { lease: c.lease }, { result: { schemaVersion: 1, value: 0.3 } });
  // the user asks to score again: same content, its own dedupe key, priority 2
  const manual = q.enqueue({ client: "c", kind: "score_placement", subject: sub, dedupeKey: "manual|nonce1", contentHash: "v1", priority: 2, trigger: "manual" });
  assert.equal(manual.created, true);
  // the scan runs again and hits the OLD finished job's key
  const again = scan();
  assert.equal(again.created, false);
  assert.equal(again.cancelled, 0, "an unchanged record's re-scan cancels nothing");
  assert.equal(q.job(manual.job.id).status, "queued", "the manual job is still queued");
  // …but a queued job for OTHER content is still replaced (A, B, A)
  q.cancel(manual.job.id, "c");
  const b = q.enqueue({ client: "c", kind: "score_placement", subject: sub, dedupeKey: "placement|i1|draft|v2", contentHash: "v2" });
  const back = scan();
  assert.equal(back.cancelled, 1, "reverting to the scored content still cancels the queued job for other content");
  assert.equal(q.job(b.job.id).status, "cancelled");
  void first;
  ok("1. a re-scan of unchanged content leaves a manual job alone; a queued job for other content is still replaced");
}

// --- 2. the CSP lets the browser follow /api/files → R2 for images ------------------------------------------
{
  const ACCT = "0123456789abcdef0123456789abcdef";
  const env = { RANKLENS_R2_ACCOUNT_ID: ACCT, RANKLENS_R2_ACCESS_KEY_ID: "k", RANKLENS_R2_SECRET_ACCESS_KEY: "s" };
  const img = (e: Record<string, string>) => directivesFor(e).find((d) => d.startsWith("img-src"))!.split(/\s+/).slice(1);
  assert.ok(img(env).includes(`https://${ACCT}.r2.cloudflarestorage.com`), "the R2 origin is in img-src");
  assert.ok(img(env).includes("https://tile.openstreetmap.org") && img(env).includes("'self'"), "the map tiles and self stay");
  assert.equal(r2Origin({ RANKLENS_R2_ACCOUNT_ID: `"https://${ACCT.toUpperCase()}.r2.cloudflarestorage.com"` }), `https://${ACCT}.r2.cloudflarestorage.com`, "an id pasted as the whole endpoint, quoted or in capitals");
  assert.equal(r2Origin({ RANKLENS_R2_ENDPOINT: "https://r2.example.invalid/some/path" }), "https://r2.example.invalid", "an endpoint override is an origin");
  assert.deepEqual(img({}), ["'self'", "data:", "https://tile.openstreetmap.org"], "no file store set up: nothing extra is allowed");
  assert.ok(!img(env).some((s) => s === "*" || s.startsWith("https://*")), "no wildcard");
  // the URL the app really redirects to is allowed by the policy it ships
  const r2 = createR2Client({ accountId: ACCT, accessKeyId: "k", secretAccessKey: "s", bucket: "b" });
  const signed = new URL(r2.presignGet("files/abc"));
  assert.ok(img(env).includes(signed.origin), `the signed link's origin ${signed.origin} is allowed by img-src`);
  // the policy rides in the HTML (the meta tag is what counts live)
  const old = process.env.RANKLENS_R2_ACCOUNT_ID;
  process.env.RANKLENS_R2_ACCOUNT_ID = ACCT;
  const fresh = await import(`../server/csp.mjs?r2=${Date.now()}`);
  assert.ok(fresh.withCspMeta("<html><head><meta charset=\"utf-8\"></head></html>").includes(`r2.cloudflarestorage.com`), "the meta policy carries the R2 origin");
  if (old === undefined) delete process.env.RANKLENS_R2_ACCOUNT_ID;
  else process.env.RANKLENS_R2_ACCOUNT_ID = old;
  void withCspMeta;
  // and a real server with the file store configured sends it in the page it serves
  const srv = await startThrowawayServer({ env: { RANKLENS_R2_ACCOUNT_ID: ACCT, RANKLENS_R2_ACCESS_KEY_ID: "k", RANKLENS_R2_SECRET_ACCESS_KEY: "s" } });
  try {
    const html = await (await fetch(`${srv.base}/login`)).text();
    assert.match(html, new RegExp(`img-src[^"]*https://${ACCT}\\.r2\\.cloudflarestorage\\.com`));
  } finally {
    await srv.stop();
  }
  ok("2. img-src allows the R2 host the file redirect goes to (exact origin, no wildcard); the login page and the header carry it");
}

// --- 3. a value can't be a withheld notice, a rule-breaker or another site's page ----------------------------
{
  const D = "dec.invalid";
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "anchorText", value: "[withheld: this text breaks a RankLens rule and is not shown]" }] }, D), [], "a withheld notice is not anchor text");
  assert.deepEqual(applyOf({ what: "anchor → 'Shop<b></b>Positioner deals'" }, D), [], "the agency's name, hidden by a tag, is refused");
  assert.deepEqual(applyOf({ what: "anchor → 'disavow these'" }, D), [], "disavow is refused");
  assert.deepEqual(applyOf({ what: "anchor → 'Shop%20Positioner'" }, D), [], "percent-encoded too");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "targetPage", value: "https://rival.invalid/page/" }] }, D), [], "another site's page is refused");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "targetPage", value: "https://dec.invalid.evil.example/p" }] }, D), [], "a look-alike host is refused");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "targetPage", value: "https://evil.example/dec.invalid/" }] }, D), [], "the domain only in the path is refused");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "targetPage", value: "//rival.invalid/p" }] }, D), [], "a protocol-relative address is refused");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "targetPage", value: "https://dec.invalid/a/" }] }), [], "with no client domain known, nothing is accepted");
  assert.deepEqual(applyOf({ what: "target page → /services/ppf/" }, D), [{ field: "targetPage", value: "https://dec.invalid/services/ppf/" }], "a bare path is resolved to the client's domain");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "targetPage", value: "https://www.dec.invalid/a/" }] }, "www.dec.invalid"), [{ field: "targetPage", value: "https://www.dec.invalid/a/" }], "www and the bare domain are the same site");
  assert.equal(hostOf("https://WWW.Dec.invalid/x"), "dec.invalid");
  assert.equal(ownPage("/a", undefined), null);
  assert.ok(valueProblem("anchorText", "disavow", D) && valueProblem("targetPage", "https://x.invalid/", D) && !valueProblem("anchorText", "fine anchor", D));
  const all = decisionsFromResults("c", [{ kind: "score_placement", subjectKey: "score_placement|c|lp1|draft", scoredAt: 1, stale: false, payload: { suggestions: [{ what: "anchor → 'Shop Positioner'" }, { what: "anchor → 'fine one'" }] } }], { domain: D });
  assert.deepEqual([all.find((d) => /Positioner/.test(d.what))!.apply.length, all.find((d) => /fine one/.test(d.what))!.apply.length], [0, 1], "through a result: the rule-breaker maps to nothing (Work Plan only), the fine one maps");
  ok("3. a withheld notice, the agency name, disavow, another site's page and a look-alike host are never applied; a bare path resolves to the client's domain");
}

// --- 4. unknown staleness is not current -----------------------------------------------------------------------
{
  const mk = (stale: boolean | null) => decisionsFromResults("c", [{ kind: "score_placement", subjectKey: "score_placement|c|lp1|draft", scoredAt: 1, stale, payload: { suggestions: [{ what: "anchor → 'x y'" }] } }], { domain: "dec.invalid" })[0];
  assert.deepEqual([mk(false).current, mk(false).stale], [true, false]);
  assert.deepEqual([mk(null).current, mk(null).stale], [false, false], "unknown: not current, not known stale");
  assert.deepEqual([mk(true).current, mk(true).stale], [false, true]);
  ok("4. current is true only when the result says stale: false (null is unknown, not current)");
}

// --- the nit: Retry-After is the vault's, not always 30 --------------------------------------------------------
{
  const read = createV1Read({ vault: { read: async () => ({ tables: {} }) } as never, store: null, sendJson: () => {} });
  await assert.rejects(
    (read as any).passRateLimit(async () => {
      throw Object.assign(new Error("Rate-limited by the hosted RankLens site (HTTP 429): retry after 7 s."), { detail: { retryAfterS: 7 } });
    }),
    (e: any) => e.status === 429 && e.retryAfter === 7,
  );
  await assert.rejects((read as any).passRateLimit(async () => { throw new Error("HTTP 429"); }), (e: any) => e.retryAfter === 30, "no hint from below: 30");
  await assert.rejects((read as any).passRateLimit(async () => { throw Object.assign(new Error("HTTP 429"), { detail: { retryAfterS: 9999 } }); }), (e: any) => e.retryAfter === 120, "capped at 2 minutes");
  ok("nit: a 429 passes the vault's own Retry-After on (capped at 120 s; 30 when it gave none)");
}

// --- 3/4/5 through the MCP on a throwaway server ---------------------------------------------------------------
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-rv", name: "Review Test", client: "https://rv.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED, linkmapSync: { on: true, since: 1 } };
  const plan = (id: string, extra = {}) => ({ id, projectId: P.id, month: "2026-10", targetPage: "https://rv.invalid/a/", anchorType: "branded", anchorText: "Review Test", status: "planned", createdAt: 1, updatedAt: 1, ...extra });
  const kit = (itemId: string) => buildKit({ projectId: P.id, linkPlanItemId: itemId, title: "A guide", copyHtml: "<p>See <a href=\"https://rv.invalid/a/\">Review Test</a>.</p>", anchorText: "Review Test", anchorType: "branded", targetUrl: "https://rv.invalid/a/", images: [] }, 1, "operator");
  const put = await srv.putVault({ project: [P], trackedKeyword: [], linkPlanItem: [plan("withkit"), plan("nokit")], placementKit: [kit("withkit")], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], lmDecision: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "rv-check", version: "1" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>, expectError = false) => {
    const res: any = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? (text as string) : JSON.parse(text);
  };
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
  await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "withkit" });
  await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: "nokit" });
  const jobs = (await srv.v1(T, "POST", "/api/v1/jobs/claim", { max: 10 })).body.jobs as any[];
  for (const j of jobs) {
    const suggestions = j.subject.itemId === "withkit" ? [{ what: "anchor → partial: 'rv coating guide'" }, { what: "target page → https://rival.invalid/x/" }, { what: "target page → /pricing/" }] : [{ what: "anchor → 'plain new anchor'" }];
    assert.equal((await srv.v1(T, "POST", `/api/v1/jobs/${j.id}/complete`, { result: { schemaVersion: 1, value: 0.5, estimate: true, suggestions }, costUsd: 0, linkmapVersion: "w1", lease: j.lease })).status, 200);
  }
  const list = await call("linkmap_decisions", { project: P.id });
  const by = (re: RegExp) => list.decisions.find((d: any) => re.test(d.what));
  // 3: the rival's page maps to nothing; the bare path resolves to the client's site
  assert.equal(by(/rival\.invalid/).canApply, false, "another site's page can't be applied");
  assert.deepEqual(by(/\/pricing\//).wouldChange.map((x: any) => x.to), ["https://rv.invalid/pricing/"], "a bare path resolves to the client's domain");
  // 4: a draft with no kit has no hash to compare: unknown, so it can be added but not applied
  const nokit = by(/plain new anchor/);
  assert.equal(nokit.currentUnknown, true);
  assert.equal(nokit.canApply, false, "unknown staleness is not applicable");
  await call("apply_linkmap_decision", { project: P.id, id: nokit.id, action: "apply" }, true);
  const tables = async () => (await srv.app("GET", "/__vault/tables?names=linkPlanItem,workItem,lmDecision,placementKit")).body.tables as Record<string, any[]>;
  assert.equal((await tables()).linkPlanItem.find((i) => i.id === "nokit").anchorText, "Review Test", "nothing written");
  const added = await call("apply_linkmap_decision", { project: P.id, id: nokit.id, action: "add" });
  assert.ok(added.item, "but it can still be added to the Work Plan");
  ok("4. (MCP) a result with no stored hash can be added but not applied; 3. (MCP) a rival's page can't be applied and a bare path resolves to the client's site");
  // 5: once applied, the MCP refuses apply and add and canApply is false
  const target = by(/rv coating guide/);
  assert.equal(target.canApply, true);
  await call("apply_linkmap_decision", { project: P.id, id: target.id, action: "apply" });
  const msg1 = await call("apply_linkmap_decision", { project: P.id, id: target.id, action: "apply" }, true);
  assert.match(msg1, /already applied/, msg1);
  const msg2 = await call("apply_linkmap_decision", { project: P.id, id: target.id, action: "add" }, true);
  assert.match(msg2, /already applied/, msg2);
  const all = await call("linkmap_decisions", { project: P.id, include: "all" });
  const now = all.decisions.find((d: any) => d.id === target.id);
  assert.equal(now.state, "applied");
  assert.equal(now.canApply, false, "canApply needs state pending");
  const t = await tables();
  assert.equal(t.workItem.filter((w) => w.dedupeKey === target.id).length, 0, "an applied decision was not also added");
  ok("5. (MCP) an applied decision refuses apply and add, and canApply is false unless it is pending");
} finally {
  await srv.stop();
}
