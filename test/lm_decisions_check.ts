// Decisions (docs/LINKMAP-API-CONTRACT.md §8): the pure rules (mapping, keys, state, the work item) and the MCP tools against a
// real throwaway server: nothing changes without the call, dryRun writes nothing, adding twice adds nothing, dismissals are
// remembered, apply changes the plan item AND the kit after the kit's checks, and refuses what it must.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/lm_decisions_check.ts   (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { applyOf, applyPlan, decisionRowId, decisionsFromResults, pendingDecisions, stateOf, textHash, workInputOf, workKindOfChange } from "../src/lib/linkmap/decisions.ts";
import { buildKit } from "../src/lib/placement/kit.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// --- the rules -------------------------------------------------------------------------------------------
{
  assert.deepEqual(applyOf({ what: "anchor → partial: 'ceramic coating in Naples'" }), [{ field: "anchorType", value: "partial" }, { field: "anchorText", value: "ceramic coating in Naples" }]);
  assert.deepEqual(applyOf({ what: "Anchor -> “window tint”." }), [{ field: "anchorText", value: "window tint" }]);
  assert.deepEqual(applyOf({ what: "anchor type → exact" }), [{ field: "anchorType", value: "exact" }]);
  assert.deepEqual(applyOf({ what: "target page → https://x.invalid/services/ppf/" }, "x.invalid"), [{ field: "targetPage", value: "https://x.invalid/services/ppf/" }]);
  assert.deepEqual(applyOf({ what: "add a quote from the owner" }), [], "prose maps to nothing");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "anchorType", value: "EXACT" }, { field: "anchorText", value: "a" }, { field: "price", value: "9" }] }), [{ field: "anchorType", value: "exact" }, { field: "anchorText", value: "a" }], "an explicit apply wins and is checked: unknown fields dropped");
  assert.deepEqual(applyOf({ what: "x", apply: [{ field: "anchorType", value: "weird" }, { field: "targetPage", value: "javascript:alert(1)" }] }, "x.invalid"), [], "a bad anchor type and a non-address target are refused");
  assert.equal(textHash("Add the H1 'Ceramic Coating in Naples'."), textHash("add the h1   ceramic coating in naples"), "the key ignores case, spacing and punctuation");
  assert.notEqual(textHash("add an h1"), textHash("add an h2"));
  assert.equal(workKindOfChange("internal-link"), "internal-links");
  assert.equal(workKindOfChange("title"), "title-meta");
  assert.equal(workKindOfChange("h1"), "headings");
  assert.equal(workKindOfChange("schema"), "schema");
  assert.equal(workKindOfChange("section"), "copy");
  assert.equal(workKindOfChange("something-new"), "copy");
  ok("mapping: the documented forms, an explicit apply (checked), nothing for prose; stable keys; work kinds");
}
{
  const results = [
    { kind: "score_placement", subjectKey: "score_placement|c1|lp1|draft", scoredAt: 100, stale: false, payload: { suggestions: [{ what: "anchor → partial: 'a b'", why: "natural" }, { what: "old advice" }] } },
    { kind: "score_placement", subjectKey: "score_placement|c1|lp1|draft", scoredAt: 200, stale: false, payload: { suggestions: [{ what: "anchor → partial: 'a b'", why: "natural" }] } },
    { kind: "score_page", subjectKey: "score_page|c1|x.invalid/p|ceramic", scoredAt: 150, stale: true, payload: { page: "https://x.invalid/p/", changes: [{ type: "H1", what: "Add the H1", why: "top 3 have it", evidence: ["https://c.invalid/1", "https://c.invalid/2"] }, { what: "" }, { what: "No type" }] } },
    { kind: "score_page", subjectKey: "score_page|c1|x.invalid/q|", scoredAt: 120, stale: null, payload: "garbage" },
    { kind: "score_placement", subjectKey: "score_placement|c1|lp9|draft", scoredAt: 90, stale: false, payload: { suggestions: [{ what: "[withheld: this text breaks a RankLens rule and is not shown]", why: "x" }, { what: "fine", why: "[withheld: this text breaks a RankLens rule and is not shown]" }] } },
  ];
  const all = decisionsFromResults("c1", results);
  assert.equal(all.length, 3, "only the newest result of a record counts; blanks, garbage and withheld texts are skipped");
  assert.deepEqual(all.map((d) => d.scoredAt), [200, 150, 150], "newest first");
  const s = all[0];
  assert.match(s.key, /^lmd:s:lp1:[0-9a-f]{8}$/);
  const pc = all.find((d) => d.what === "Add the H1")!;
  assert.equal(pc.stale, true);
  assert.equal(pc.pageUrl, "https://x.invalid/p/");
  assert.equal(pc.keyword, "ceramic");
  assert.equal(pc.changeType, "h1");
  assert.deepEqual(pc.evidence, ["https://c.invalid/1", "https://c.invalid/2"]);
  const w = workInputOf(pc);
  assert.equal(w.kind, "headings");
  assert.equal(w.subjectKind, "page");
  assert.equal(w.subjectValue, "https://x.invalid/p/");
  assert.equal(w.keyword, "ceramic");
  assert.equal(w.source, "linkmap");
  assert.equal(w.dedupeKey, pc.key);
  assert.ok(w.title.startsWith("LinkMap: "));
  assert.match(w.notes, /Why: top 3 have it/);
  assert.match(w.notes, /Seen on: https:\/\/c\.invalid\/1/);
  assert.deepEqual(w.evidenceUrls, pc.evidence);
  // state: nothing → pending; a row → dismissed; a work item with the key → added
  assert.equal(stateOf(s, [], []).state, "pending");
  assert.equal(stateOf(s, [{ id: decisionRowId("c1", s.key), projectId: "c1", key: s.key, state: "dismissed", at: 1 }], []).state, "dismissed");
  assert.deepEqual(stateOf(s, [], [{ id: "wi1", projectId: "c1", dedupeKey: s.key }]), { state: "added", workItemId: "wi1" });
  assert.equal(stateOf(s, [], [{ id: "wi1", projectId: "other", dedupeKey: s.key }]).state, "pending", "another client's item doesn't count");
  assert.equal(pendingDecisions(all, [], [{ id: "wi1", projectId: "c1", dedupeKey: s.key }]).length, 2);
  // what applying changes: only fields that differ
  assert.deepEqual(applyPlan(s, { anchorText: "coating", anchorType: "partial", targetPage: "x" }).map((p) => [p.field, p.from, p.to]), [["anchorText", "coating", "a b"]]);
  assert.deepEqual(applyPlan(s, { anchorText: "a b", anchorType: "partial" }), [], "already says it: nothing");
  ok("results → decisions: newest only, stable keys, stale flag, work item content, state from rows and the Work Plan, apply plan shows only real changes");
}

// --- the MCP tools on a throwaway server ------------------------------------------------------------------
const PASSWORD = "throwaway check";
let mcpClient: any;
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-dec", name: "Decisions Test", client: "https://dec.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED, linkmapSync: { on: true, since: 1 } };
  const plan = (id: string, extra = {}) => ({ id, projectId: P.id, month: "2026-10", targetPage: "https://dec.invalid/a/", anchorType: "branded", anchorText: "Dec Test", status: "planned", createdAt: 1, updatedAt: 1, ...extra });
  const kit = (itemId: string, extra = {}) => ({ ...buildKit({ projectId: P.id, linkPlanItemId: itemId, title: "A guide", copyHtml: "<p>Read about <a href=\"https://dec.invalid/a/\">Dec Test</a> and coating.</p>", anchorText: "Dec Test", anchorType: "branded", targetUrl: "https://dec.invalid/a/", images: [] }, 1, "operator"), ...extra });
  // A second client for the refusals below (the MCP server caches its project list, so both live in this vault from the start).
  const R = { id: "p-ref", name: "Refusals", client: "https://ref.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED, linkmapSync: { on: true, since: 1 } };
  const rplan = (id: string, extra = {}) => ({ id, projectId: R.id, month: "2026-10", targetPage: "https://ref.invalid/a/", anchorType: "branded", anchorText: "Refusals", status: "planned", createdAt: 1, updatedAt: 1, ...extra });
  const rkit = (itemId: string, extra = {}) => ({ ...buildKit({ projectId: R.id, linkPlanItemId: itemId, title: "A guide", copyHtml: "<p>See <a href=\"https://ref.invalid/a/\">Refusals</a>.</p>", anchorText: "Refusals", anchorType: "branded", targetUrl: "https://ref.invalid/a/", images: [] }, 1, "operator"), ...extra });
  const vault = (over: Record<string, unknown[]> = {}) => ({ project: [P, R], trackedKeyword: [], linkPlanItem: [plan("lp1"), plan("lp2"), rplan("bought", { status: "ordered" }), rplan("sent"), rplan("clean")], placementKit: [kit("lp1"), kit("lp2"), rkit("sent", { status: "sent" }), rkit("clean")], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], lmDecision: [], "~tombstones": [], ...over });
  const put = await srv.putVault(vault());
  assert.equal(put.status, 200, JSON.stringify(put.body));

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "dec-check", version: "1" });
  await client.connect(b);
  mcpClient = client;
  const call = async (name: string, args: Record<string, unknown> = {}, { expectError = false } = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res as any).content?.[0]?.text ?? "";
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    if (expectError) assert.ok((res as any).isError, `${name} should have failed: ${text.slice(0, 300)}`);
    else assert.ok(!(res as any).isError, `${name} failed: ${text.slice(0, 800)}`);
    return body;
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes("linkmap_decisions") && tools.includes("apply_linkmap_decision"));
  const work = async () => ((await srv.app("GET", "/__vault/tables?names=workItem,linkPlanItem,placementKit,lmDecision")).body?.tables ?? {}) as Record<string, any[]>;

  // LinkMap's results arrive through the API, as in production.
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
  const req = (kind: string, subject: Record<string, unknown>) => call("request_linkmap_score", { project: P.id, kind, ...subject });
  await req("score_placement", { itemId: "lp1" });
  await req("score_placement", { itemId: "lp2" });
  await req("score_page", { pageUrl: "https://dec.invalid/service/", keyword: "ceramic coating" });
  const jobs = (await srv.v1(T, "POST", "/api/v1/jobs/claim", { max: 10 })).body.jobs as any[];
  assert.equal(jobs.length, 3);
  const done = async (j: any, result: unknown, extra = {}) => assert.equal((await srv.v1(T, "POST", `/api/v1/jobs/${j.id}/complete`, { result, costUsd: 0, linkmapVersion: "w1", lease: j.lease, ...extra })).status, 200);
  for (const j of jobs) {
    if (j.subject.itemId === "lp1") await done(j, { schemaVersion: 1, value: 0.5, estimate: true, suggestions: [{ what: "anchor → partial: 'ceramic coating in Naples'", why: "reads naturally" }, { what: "Add a quote from the owner", why: "adds a real source" }] });
    else if (j.subject.itemId === "lp2") await done(j, { schemaVersion: 1, value: 0.4, estimate: true, suggestions: [{ what: "anchor type → exact", why: "x" }] }, { contentHash: "an-old-hash" });
    else await done(j, { schemaVersion: 1, page: "https://dec.invalid/service/", changes: [{ type: "h1", what: "Add the H1 ceramic coating in Naples", why: "the top 3 pages have it", evidence: ["https://c.invalid/1", "https://c.invalid/2"] }, { type: "internal-link", what: "Link to the PPF page", why: "competitors do" }], estimate: true });
  }

  const list = await call("linkmap_decisions", { project: P.id });
  assert.equal(list.count, 5, JSON.stringify(list.decisions.map((d: any) => d.what)));
  const by = (re: RegExp) => list.decisions.find((d: any) => re.test(d.what));
  const anchor = by(/ceramic coating in Naples'/);
  assert.equal(anchor.canApply, true);
  assert.deepEqual(anchor.wouldChange.map((x: any) => [x.field, x.from, x.to]), [["anchorType", "branded", "partial"], ["anchorText", "Dec Test", "ceramic coating in Naples"]]);
  assert.equal(by(/quote from the owner/).canApply, false, "prose: Work Plan only");
  const old = by(/anchor type → exact/);
  assert.equal(old.outOfDate, true, "a result of other content is listed, marked out of date");
  assert.equal(old.canApply, false);
  assert.equal(by(/H1/).keyword, "ceramic coating");
  assert.deepEqual(by(/H1/).evidence, ["https://c.invalid/1", "https://c.invalid/2"]);
  assert.equal((await work()).workItem?.length ?? 0, 0, "listing changes nothing");
  ok("linkmap_decisions lists the 5 pending, what applying changes, prose as Work-Plan-only, an old result as out of date; writes nothing");

  // add: dryRun writes nothing; add writes one item; twice adds nothing
  const h1 = by(/H1/);
  const dry = await call("apply_linkmap_decision", { project: P.id, id: h1.id, action: "add", dryRun: true });
  assert.match(dry.summary, /Would add 1 work item/);
  assert.equal((await work()).workItem?.length ?? 0, 0, "dryRun wrote nothing");
  const added = await call("apply_linkmap_decision", { project: P.id, id: h1.id, action: "add" });
  assert.equal(added.item.kind, "headings");
  assert.equal(added.item.source, "linkmap");
  assert.equal(added.item.page, "https://dec.invalid/service/");
  assert.equal(added.item.keyword, "ceramic coating");
  assert.equal(added.item.reason, "the top 3 pages have it");
  assert.deepEqual(added.item.evidenceUrls, ["https://c.invalid/1", "https://c.invalid/2"]);
  const again = await call("apply_linkmap_decision", { project: P.id, id: h1.id, action: "add" });
  assert.match(again.summary, /Already in the Work Plan/);
  const items = (await work()).workItem;
  assert.equal(items.length, 1, "adding twice adds nothing");
  assert.equal(items[0].dedupeKey, h1.id);
  assert.equal(items[0].createdBy, "claude");
  assert.equal(items[0].status, "planned");
  const after = await call("linkmap_decisions", { project: P.id });
  assert.equal(after.count, 4, "the added one is no longer pending");
  assert.equal((await call("linkmap_decisions", { project: P.id, include: "all" })).decisions.find((d: any) => d.id === h1.id).state, "added");
  ok("add: dryRun writes nothing, one work item with reason, evidence, page, keyword and the LinkMap mark; adding twice adds nothing");

  // dismiss: hidden, remembered, and can't be added afterwards
  const quote = by(/quote from the owner/);
  await call("apply_linkmap_decision", { project: P.id, id: quote.id, action: "dismiss", dryRun: true });
  assert.equal(((await work()).lmDecision ?? []).length, 0, "dryRun dismissed nothing");
  await call("apply_linkmap_decision", { project: P.id, id: quote.id, action: "dismiss" });
  assert.equal((await call("linkmap_decisions", { project: P.id })).count, 3);
  assert.equal((await call("linkmap_decisions", { project: P.id, include: "all" })).decisions.find((d: any) => d.id === quote.id).state, "dismissed");
  await call("apply_linkmap_decision", { project: P.id, id: quote.id, action: "add" }, { expectError: true });
  assert.equal((await work()).workItem.length, 1, "a dismissed one is not added");
  ok("dismiss: hidden, remembered, and a dismissed one can't be added");

  // out of date: neither added nor applied
  await call("apply_linkmap_decision", { project: P.id, id: old.id, action: "add" }, { expectError: true });
  await call("apply_linkmap_decision", { project: P.id, id: old.id, action: "apply" }, { expectError: true });
  ok("an out-of-date result can't be added or applied");

  // apply: prose can't; dryRun writes nothing; apply changes the plan item and its kit, re-checks, and is remembered
  await call("apply_linkmap_decision", { project: P.id, id: h1.id, action: "apply" }, { expectError: true });
  const aDry = await call("apply_linkmap_decision", { project: P.id, id: anchor.id, action: "apply", dryRun: true });
  assert.match(aDry.summary, /Would change/);
  let t = await work();
  assert.equal(t.linkPlanItem.find((i) => i.id === "lp1").anchorText, "Dec Test", "dryRun changed nothing");
  const ap = await call("apply_linkmap_decision", { project: P.id, id: anchor.id, action: "apply" });
  assert.deepEqual(ap.changes.map((x: any) => [x.field, x.to]), [["anchorType", "partial"], ["anchorText", "ceramic coating in Naples"]]);
  t = await work();
  const item = t.linkPlanItem.find((i) => i.id === "lp1");
  assert.equal(item.anchorText, "ceramic coating in Naples");
  assert.equal(item.anchorType, "partial");
  assert.equal(item.updatedBy, "claude");
  const k = t.placementKit.find((x) => x.linkPlanItemId === "lp1");
  assert.equal(k.link.anchorText, "ceramic coating in Naples");
  assert.equal(k.link.anchorType, "partial");
  assert.equal(k.status, "draft");
  assert.ok(k.checkedAt, "the kit's checks were re-run and stored");
  assert.equal(t.lmDecision.find((r) => r.key === anchor.id).state, "applied");
  assert.equal(t.linkPlanItem.find((i) => i.id === "lp2").anchorText, "Dec Test", "the other link is untouched");
  await call("apply_linkmap_decision", { project: P.id, id: anchor.id, action: "apply" }, { expectError: true });
  assert.equal((await call("linkmap_decisions", { project: P.id })).decisions.some((d: any) => d.id === anchor.id), false, "applied: no longer pending");
  ok("apply: prose refused, dryRun writes nothing, the plan item and its kit change, checks re-run, remembered, nothing else touched");
} catch (e) {
  await srv.stop();
  throw e;
}

// --- refusals: a bought link, a sent kit -------------------------------------------------------------------
{
  const P = { id: "p-ref" };
  const srv2 = srv;
  try {
    const client = mcpClient;
    const call = async (name: string, args: Record<string, unknown>, expectError = false) => {
      const res: any = await client.callTool({ name, arguments: args });
      const text = res.content?.[0]?.text ?? "";
      assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 400)}`);
      return expectError ? text : JSON.parse(text);
    };
    const T = (await srv2.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
    for (const id of ["bought", "sent", "clean"]) await call("request_linkmap_score", { project: P.id, kind: "score_placement", itemId: id }, false);
    const jobs = (await srv2.v1(T, "POST", "/api/v1/jobs/claim", { max: 10 })).body.jobs as any[];
    for (const j of jobs) {
      const s = j.subject.itemId === "clean" ? [{ what: "anchor → 'Refusals Ltd shop'" }, { what: "anchor → 'Shop Positioner knows best'" }] : [{ what: "anchor → 'new anchor'" }];
      assert.equal((await srv2.v1(T, "POST", `/api/v1/jobs/${j.id}/complete`, { result: { schemaVersion: 1, value: 0.5, estimate: true, suggestions: s }, costUsd: 0, linkmapVersion: "w1", lease: j.lease })).status, 200);
    }
    const list = await call("linkmap_decisions", { project: P.id }, false);
    const find = (itemId: string, re = /./) => list.decisions.find((d: any) => d.itemId === itemId && re.test(d.what));
    const bought = await call("apply_linkmap_decision", { project: P.id, id: find("bought").id, action: "apply" }, true);
    assert.match(bought, /already ordered/);
    const sent = await call("apply_linkmap_decision", { project: P.id, id: find("sent").id, action: "apply" }, true);
    assert.match(sent, /already been sent/);
    const t = (await srv2.app("GET", "/__vault/tables?names=linkPlanItem,placementKit,lmDecision")).body.tables;
    assert.equal(t.linkPlanItem.find((i: any) => i.id === "bought").anchorText, "Refusals");
    assert.equal(t.linkPlanItem.find((i: any) => i.id === "sent").anchorText, "Refusals");
    assert.equal((t.lmDecision ?? []).filter((r: any) => r.projectId === "p-ref").length, 0, "refused: nothing written");
    assert.equal(find("clean", /Positioner/), undefined, "a text that breaks a hard rule is withheld before it can be listed");
    assert.ok(find("clean", /Refusals Ltd/), "the clean one is listed");
    // the Work Plan add still works for a bought link
    const add = await call("apply_linkmap_decision", { project: P.id, id: find("bought").id, action: "add" }, false);
    assert.equal(add.item.kind, "link-purchase");
    console.log("  ✓ refusals: a bought link and a sent kit can't be applied (nothing written) but can still go to the Work Plan");
  } finally {
    await srv2.stop();
  }
}
