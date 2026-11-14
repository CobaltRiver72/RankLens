// The Reports screen asks for a slim monthly report (2026-11-13: one report was ~880,000 characters of data the screen never lists, plus ~250 KB of fonts in
// every page). The app gets the page words, the headline, work, readiness and the business-name review's top rows; the fonts are read once; big answers are
// gzipped. The MCP and other readers (no ?slim=1) still get the whole report.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_slim_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const srv = await startThrowawayServer({ beforeStart: seedStores });
try {
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  const get = async (p, enc = "gzip") => {
    const r = await fetch(`${srv.base}${p}`, { headers: { cookie: srv.cookie, "sec-fetch-site": "same-origin", "accept-encoding": enc } });
    return { status: r.status, ce: r.headers.get("content-encoding"), body: await r.json() };
  };
  assert.equal((await srv.app("POST", `/api/reports/build?client=c1&month=${month}`, {})).status, 200);

  const whole = await get(`/api/reports/one?client=c1&month=${month}`);
  const slim = await get(`/api/reports/one?client=c1&month=${month}&slim=1`);
  assert.ok(whole.body.report.report.search !== undefined || whole.body.report.report.rankings !== undefined, "without slim the whole report is there");
  assert.ok(whole.body.report.html.includes("data:font/ttf"), "and the page carries its fonts");
  ok("without ?slim=1 the whole report and the whole page are returned, as before");

  const r = slim.body.report;
  assert.equal(r.report.slim, true);
  assert.deepEqual(Object.keys(r.report).sort(), ["client", "consistency", "headline", "hidden", "identityReview", "leftOut", "month", "monthLabel", "policy", "readiness", "slim", "workGroups"].filter((k) => k in r.report).sort());
  assert.ok(!("search" in r.report) && !("rankings" in r.report) && !("ai" in r.report) && !("gbp" in r.report), "no data behind the page");
  assert.ok(!r.html.includes("data:font/ttf") && r.assetsHash, "the fonts are not in the page; a hash says which");
  assert.ok(JSON.stringify(slim.body).length < JSON.stringify(whole.body).length / 5, "far smaller");
  assert.equal(r.report.identityReview.total >= 0, true);
  ok("slim: the headline, work, readiness and the review count only; no fonts");

  const assets = await get(`/api/reports/assets?hash=${r.assetsHash}&client=c1&month=${month}`);
  assert.equal(assets.status, 200);
  assert.ok(assets.body.block.includes("data:font/ttf"));
  assert.equal(r.html.replace('<style id="sp-assets"></style>', () => assets.body.block), whole.body.report.html, "put back, it is the stored page");
  assert.equal((await get(`/api/reports/assets?hash=0000000000000000&client=c1&month=${month}`)).status, 404, "a made-up hash is not served");
  ok("the fonts come from one read and give back exactly the stored page");

  assert.equal(whole.ce, "gzip", "a big answer is gzipped when the browser accepts it");
  assert.equal((await get(`/api/reports/one?client=c1&month=${month}`, "identity")).ce, null, "and left alone when it does not");
  const review = await get(`/api/reports/identity-review?client=c1&month=${month}`);
  assert.equal(review.status, 200);
  assert.equal(review.body.rows.length, review.body.total);
  assert.equal((await get(`/api/reports/identity-review?client=c1`)).status, 400);
  ok("gzip when accepted; the whole business-name list is read on request");

  // Approve, slim reply, and the stored page is still whole for the private link.
  const builtAt = slim.body.report.builtAt;
  const ap = await srv.app("POST", `/api/reports/approve?client=c1&month=${month}&slim=1`, { confirm: true, expectedBuiltAt: builtAt });
  assert.equal(ap.status, 200, JSON.stringify(ap.body).slice(0, 300));
  assert.equal(ap.body.report.status, "approved");
  assert.equal(ap.body.report.report.slim, true);
  const page = await (await fetch(`${srv.base}${ap.body.report.share.path}`)).text();
  assert.ok(page.includes("data:font/ttf"), "the client's private page still carries its fonts");
  ok("approve with a slim reply; the private link still serves the whole page");
} finally {
  await srv.stop();
}
console.log("report_slim_check: all passed");
