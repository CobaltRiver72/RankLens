// /healthz says which optional parts of the market came up (the deploy check): the market store, the LinkMap API's read routes and queue,
// the AI tracker, the client reports and the cost ledger. Booleans only. Run: node test/healthz_up_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const srv = await startThrowawayServer();
try {
  let h;
  for (let i = 0; i < 80; i++) {
    h = await (await fetch(`${srv.base}/healthz`)).json();
    if (h.market === "on" && h.up?.linkmapRead && h.up.linkmapQueue && h.up.ai && h.up.evidence && h.up.reports && h.up.costs && h.up.research && h.up.gbpExtras) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(h.app, "ranklens");
  assert.ok(Number.isFinite(h.startedAt));
  assert.equal(h.market, "on", "the market store");
  assert.deepEqual(h.up, { linkmapRead: true, linkmapQueue: true, ai: true, evidence: true, reports: true, costs: true, research: true, gbpExtras: true, slack: true });
  assert.ok(Object.values(h.up).every((v) => typeof v === "boolean"), "booleans only: no detail leaks");
  console.log("  ✓ /healthz reports the market store, the LinkMap read routes and queue, and the AI tracker as up");
} finally {
  await srv.stop();
}
console.log("healthz_up_check: all passed");
process.exit(0);
