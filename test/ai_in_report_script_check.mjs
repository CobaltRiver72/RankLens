// scripts/ai-in-report-check.mjs: read-only listing of each client, its package, AI on/off and the AI words still on a stored page.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ai_in_report_script_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";
import { aiWordsIn, checkMonth, isProblem } from "../scripts/ai-in-report-check.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// the word counter: the opening note is not counted, every other AI word is
const page = `<main><section id="note"><p>More people now ask ChatGPT or Google's Gemini to find a shop.</p></section><section id="x"><p>Do AI tools name your shop? ChatGPT named you. AI answers vary. Google&#39;s AI box.</p></section></main>`;
const counted = aiWordsIn(page);
assert.equal(counted.found["ChatGPT"], 1);
assert.equal(counted.found["AI tools"], 1);
assert.equal(counted.found["AI answers"], 1);
assert.equal(counted.found["AI box"], 1);
assert.equal(counted.found["Gemini"] ?? 0, 0, "the opening note is left out");
assert.equal(aiWordsIn("<p>Your Google map results are up.</p>").total, 0);
ok("AI word counter ignores the opening note");

const srv = await startThrowawayServer({ beforeStart: seedStores });
try {
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  const read = async (url) => {
    const r = await srv.app("GET", url);
    assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const apply = async (route, body) => {
    const dry = await srv.app("POST", route, { ...body, dryRun: true });
    const done = await srv.app("POST", route, { ...body, dryRun: false, previewToken: dry.body.previewToken });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return done.body;
  };
  const level2 = (await apply("/api/packages", { name: "Level 2", reportType: "full", scope: "maps-website" })).after.id;
  await apply("/api/client-package", { client: "c1", packageId: level2, startDate: "2026-11-11" });
  // a draft built BEFORE the AI rule: build it with the AI package first
  const clarity = (await apply("/api/packages", { name: "Clarity", reportType: "full", scope: "full" })).after.id;
  await apply("/api/client-package", { client: "c1", packageId: clarity, startDate: "2026-10-01" });
  const built = await srv.app("POST", "/api/reports/build?client=c1&month=2026-10", {});
  assert.equal(built.status, 200, JSON.stringify(built.body).slice(0, 400));

  const before = await checkMonth({ read, month: "2026-10" });
  const row = before.find((r) => r.id === "c1");
  assert.equal(row.ai, "on");
  assert.equal(row.report, "draft");
  assert.ok(row.aiWords > 0, "the draft built for an AI package has AI words");
  assert.equal(isProblem(row), false, "AI on with AI words is fine");
  ok("AI on: the draft's AI words are counted and it is not a problem");

  // switch the client to Level 2 (AI off) without rebuilding: a draft is drawn again on every read, so the page is already clean
  await apply("/api/client-package", { client: "c1", packageId: level2, startDate: "2026-10-02" });
  const after = (await checkMonth({ read, month: "2026-10" })).find((r) => r.id === "c1");
  assert.equal(after.ai, "off");
  assert.equal(after.package, "Level 2");
  assert.equal(after.aiWords, 0, "the page as the app serves it has no AI words");
  ok("AI off: the served page has zero AI words, with no rebuild");

  // the cases that need a rebuild, with the app's answers stubbed
  const stub = (html, marketShare) => async (url) => {
    if (url.startsWith("/api/client-package")) return { clients: [{ client: "k", name: "K", packageName: "Level 2", state: "set", aiInReport: false, aiInReportBasis: "name" }, { client: "z", name: "Z", packageName: "Clarity", state: "set", aiInReport: true, aiInReportBasis: "name" }] };
    if (url.startsWith("/api/reports?")) return { reports: [{ client: "k", status: "draft" }, { client: "z", status: "draft" }] };
    return { report: { html, report: { marketShare } } };
  };
  const stale = (await checkMonth({ read: stub("<p>Fine.</p>", { aiFree: false, overall: { share: 40 } }), month: "2026-10" })).find((r) => r.id === "k");
  assert.match(stale.action, /REBUILD.*score/);
  const words = (await checkMonth({ read: stub("<p>AI tools named you.</p>", undefined), month: "2026-10" })).find((r) => r.id === "k");
  assert.match(words.action, /REBUILD.*AI words/);
  const fresh = (await checkMonth({ read: stub("<p>Fine.</p>", { aiFree: true }), month: "2026-10" })).find((r) => r.id === "k");
  assert.equal(fresh.action, "ok");
  const clarityRow = (await checkMonth({ read: stub("<p>AI tools named you.</p>", { overall: { share: 40 } }), month: "2026-10" })).find((r) => r.id === "z");
  assert.equal(clarityRow.action, "ok", "AI on: AI words are expected");
  ok("an AI-off draft with AI words, or with a score that still has AI in it, says REBUILD");

  // read-only: the script asked and changed nothing (still one draft, same package)
  assert.equal((await read("/api/client-package?client=c1&month=2026-10")).packageName, "Level 2");
  ok("read-only");
} finally {
  await srv.stop();
}
console.log("ai_in_report_script_check: passed");
