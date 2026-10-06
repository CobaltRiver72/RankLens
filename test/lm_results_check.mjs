// What RankLens shows of a LinkMap result (docs/LINKMAP-API-CONTRACT.md §5, §6): stored as posted, shown only after the hard rules
// (the agency's name, disavow), labelled an estimate, "Jev not run" kept. Over a real throwaway server.
// Run: node test/lm_results_check.mjs
import assert from "node:assert/strict";
import { guardPayload, ruleBroken, WITHHELD } from "../server/lmGuard.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- the guard ---------------------------------------------------------------------------------
{
  assert.equal(ruleBroken("Buy a link from Shop Positioner"), "agency-name");
  assert.equal(ruleBroken("shoppositioner.com is cheap"), "agency-name");
  assert.equal(ruleBroken("Shop<b></b>Positioner"), "agency-name", "tags dropped, as a browser would");
  assert.equal(ruleBroken("Shop​ Positioner"), "agency-name", "hidden characters");
  assert.equal(ruleBroken("Ｓｈｏｐ Ｐｏｓｉｔｉｏｎｅｒ"), "agency-name", "full-width letters");
  assert.equal(ruleBroken("%53hop%20Positioner"), "agency-name", "percent-escaped");
  assert.equal(ruleBroken("Disavow the spammy links"), "disavow");
  assert.equal(ruleBroken("anchor → partial: 'ceramic coating in Naples'"), null);
  assert.equal(ruleBroken(""), null);
  const g = guardPayload({ schemaVersion: 1, value: 0.4, reasons: ["fine", "Shop Positioner placed it"], suggestions: [{ what: "use the anchor", why: "disavow the others" }, { what: "ok", why: "ok" }], factors: { x: { note: "SHOP-POSITIONER" } } });
  assert.deepEqual(g.withheld.map((w) => [w.path, w.code]), [["reasons[1]", "agency-name"], ["suggestions[0].why", "disavow"], ["factors.x.note", "agency-name"]]);
  assert.equal(g.payload.reasons[1], WITHHELD);
  assert.equal(g.payload.suggestions[0].what, "use the anchor", "only the offending text is replaced");
  assert.equal(g.payload.value, 0.4);
  ok("the guard: the agency's name and disavow, however hidden, are withheld text by text; the rest stays");
}

// --- over HTTP -------------------------------------------------------------------------------------
const srv = await startThrowawayServer();
try {
  const P = { id: "p-res", name: "Res Test", client: "https://res-test.invalid/", createdAt: 1, updatedAt: 1, linkmapSync: { on: true, since: Date.now() - 5000 } };
  const now = Date.now();
  assert.equal((await srv.putVault({
    project: [P],
    trackedKeyword: [{ id: `${P.id}|ceramic`, projectId: P.id, query: "ceramic", status: "active", addedAt: 1, updatedAt: now, pageUrl: "https://res-test.invalid/ceramic/", competitors: [] }],
    linkPlanItem: [
      { id: "lp1", projectId: P.id, month: "2026-10", targetPage: "https://res-test.invalid/ceramic/", anchorType: "partial", anchorText: "ceramic coating", status: "planned", createdAt: 1, updatedAt: now },
      { id: "lp2", projectId: P.id, month: "2026-10", targetPage: "https://res-test.invalid/", anchorType: "branded", status: "planned", createdAt: 1, updatedAt: now },
    ],
    placementKit: [
      { id: "kit1", projectId: P.id, linkPlanItemId: "lp1", title: "T", copyText: "Article one.", copyHtml: "", wordCount: 2, link: { anchorText: "ceramic coating", targetUrl: "https://res-test.invalid/ceramic/" }, images: [], status: "draft", createdAt: 1, updatedAt: now },
      { id: "kit2", projectId: P.id, linkPlanItemId: "lp2", title: "T2", copyText: "Article two.", copyHtml: "", wordCount: 2, link: { anchorText: "Res Test", targetUrl: "https://res-test.invalid/" }, images: [], status: "draft", createdAt: 1, updatedAt: now },
    ],
    placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  })).status, 200);
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read", "jobs", "results"] })).body.token;
  const scan = await srv.app("POST", `/api/linkmap/scan?client=${P.id}`);
  assert.equal(scan.body.queued, 3, "two kits and the keyword's page");
  const jobs = (await srv.v1(T, "POST", "/api/v1/jobs/claim", { max: 10 })).body.jobs;
  const byKind = (k, itemId) => jobs.find((j) => j.kind === k && (!itemId || j.subject.itemId === itemId));

  // Not scored yet; waiting.
  const waiting = await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_placement&subject=lp1&stage=draft`);
  assert.equal(waiting.body.result, null);
  assert.equal(waiting.body.on, true);

  // A full result (as LinkMap posts it), and one with Jev not run whose text names the agency in a hidden way.
  const FULL = {
    schemaVersion: 1,
    stage: "draft",
    value: 0.49,
    factors: { neighborhood: { verdict: "on-topic", score: 1, by: "jev" }, follow: { rel: "dofollow", score: 1, by: "rule" } },
    roi: { valuePer100Usd: 0.31, priceUsd: 160 },
    verdict: "buy",
    reasons: ["On topic, and the anchor reads naturally."],
    suggestions: [{ what: "anchor → partial: 'ceramic coating in Naples'", why: "reads naturally" }],
    estimate: true,
    jev: { run: true },
  };
  const NOJEV = {
    schemaVersion: 1,
    stage: "draft",
    value: 0.7,
    upperBound: true,
    factors: { neighborhood: { verdict: null, score: null, by: "jev", notRun: true } },
    roi: { valuePer100Usd: 0.44, priceUsd: null, upperBound: true },
    verdict: null,
    reasons: ["Jev was not run: no verdict.", "A vendor like Shop<b></b>Positioner would do."],
    suggestions: [{ what: "Disavow the old links first", why: "cleaner" }, { what: "use the partial anchor", why: "natural" }],
    estimate: true,
    jev: { run: false },
  };
  const j1 = byKind("score_placement", "lp1");
  const j2 = byKind("score_placement", "lp2");
  const done1 = await srv.v1(T, "POST", `/api/v1/jobs/${j1.id}/complete`, { result: FULL, costUsd: 0.05, linkmapVersion: "w1", lease: j1.lease });
  assert.equal(done1.status, 200);
  assert.equal((await srv.v1(T, "POST", `/api/v1/jobs/${j2.id}/complete`, { result: NOJEV, costUsd: 0, linkmapVersion: "w1", lease: j2.lease })).status, 200);

  const r1 = (await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_placement&subject=lp1&stage=draft`)).body;
  assert.deepEqual(r1.result.payload, FULL, "a clean result is shown exactly as posted");
  assert.equal(r1.result.payload.estimate, true, "still an estimate");
  assert.equal(r1.result.withheld, undefined);
  assert.equal(r1.result.costUsd, 0.05);
  const r2 = (await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_placement&subject=lp2&stage=draft`)).body.result;
  assert.equal(r2.payload.jev.run, false, '"Jev not run" survives');
  assert.equal(r2.payload.upperBound, true);
  assert.equal(r2.payload.verdict, null);
  assert.equal(r2.payload.value, 0.7);
  assert.equal(r2.payload.reasons[0], "Jev was not run: no verdict.");
  assert.equal(r2.payload.reasons[1], WITHHELD, "the agency's name, hidden in a tag, is not shown");
  assert.equal(r2.payload.suggestions[0].what, WITHHELD, "disavow is not shown");
  assert.equal(r2.payload.suggestions[0].why, "cleaner");
  assert.equal(r2.payload.suggestions[1].what, "use the partial anchor");
  assert.deepEqual(r2.withheld.map((w) => w.code).sort(), ["agency-name", "disavow"]);
  const list = (await srv.app("GET", `/api/linkmap/results?client=${P.id}&kind=score_placement`)).body;
  assert.equal(list.results.length, 2);
  assert.ok(list.results.every((x) => !JSON.stringify(x.payload).match(/positioner|disavow/i)), "the list is guarded too");
  assert.deepEqual(list.pending.map((p) => p.status), ["claimed"], "the page job is still running");
  ok("results: stored as posted, shown exactly when clean; 'Jev not run', upper bound and no verdict kept; the agency's name (even hidden) and disavow withheld in both the one-result and the list routes");

  // A page result, and the "Page changes" for the keyword's target page.
  const pj = byKind("score_page");
  const PAGE = { schemaVersion: 1, page: "https://res-test.invalid/ceramic/", consensusType: "service", entityGaps: [{ entity: "paint correction", inCompetitors: 3, onPage: false }], changes: [{ type: "section", what: "Add a section on paint correction", why: "3 of the top 4 have one", evidence: ["https://rival.invalid/ceramic/"] }], estimate: true };
  assert.equal((await srv.v1(T, "POST", `/api/v1/jobs/${pj.id}/complete`, { result: PAGE, costUsd: 0, linkmapVersion: "w1", lease: pj.lease })).status, 200);
  const pg = (await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_page&subject=${encodeURIComponent("https://res-test.invalid/ceramic/")}&keyword=ceramic`)).body;
  assert.equal(pg.result.payload.changes[0].what, "Add a section on paint correction");
  assert.equal(pg.pending, null);
  // A newer score replaces the older in the "newest" views; a failed newer attempt is shown beside it, not instead.
  const again = await srv.app("POST", `/api/linkmap/jobs?client=${P.id}`, { kind: "score_placement", subject: { itemId: "lp1", stage: "draft" } });
  assert.equal(again.body.created, true);
  const [aj] = (await srv.v1(T, "POST", "/api/v1/jobs/claim", { max: 1 })).body.jobs;
  assert.equal((await srv.v1(T, "POST", `/api/v1/jobs/${aj.id}/fail`, { error: "over LinkMap's own spend ceiling", retryable: false, lease: aj.lease })).status, 200);
  const after = (await srv.app("GET", `/api/linkmap/result?client=${P.id}&kind=score_placement&subject=lp1&stage=draft`)).body;
  assert.equal(after.result.payload.value, 0.49, "the earlier result still stands");
  assert.equal(after.failed.error, "over LinkMap's own spend ceiling", "and the newer failure is said");
  ok("page changes for a keyword's target page; a newer failed attempt is shown beside the result it did not replace");
} finally {
  await srv.stop();
}
console.log("lm_results_check: all passed");
process.exit(0);
