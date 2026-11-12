// Bug hunt, thin-point widening (server/gridScanner.mjs widenThin): when the first widening round fills NONE of its points (Google lists the same
// few businesses at every zoom there: Tint Pros Fresno 'ppf fresno', 1 business at all 49 points), the second round at zoom 10 is not paid for.
// Fake maps and a fake spend guard: nothing real is called. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_grid_widen.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wideningText } from "../src/lib/grid/metrics.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGridScanner } from "../server/gridScanner.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const P = { id: "p", name: "Tint Pros Fresno", client: "https://tintpros.invalid/", business: { gmbName: "Tint Pros Fresno" }, homePoint: { lat: 36.74, lng: -119.78, source: "gbp", confirmedAt: 1, cid: "42" } };
/** `isThin(row, col)`: points that list only 1 business at every zoom; the others list 6. */
function fakeMaps(isThin) {
  const calls = [];
  const fn = async (items) => {
    calls.push(items);
    return items.map((it) => {
      const [row, col] = it.id.split(":").map(Number);
      const n = isThin(row, col) ? 1 : 6;
      const list = [{ type: "maps", rankGroup: 1, title: "Somebody Else", cid: "o0" }];
      while (list.length < n) list.push({ type: "maps", rankGroup: list.length + 1, title: `Other ${list.length}`, cid: `o${list.length}` });
      return { id: it.id, items: list, itemTypes: ["maps"], proof: {} };
    });
  };
  fn.available = () => true;
  fn.calls = calls;
  return fn;
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bh-widen-"));
const run = async (name, isThin) => {
  const store = (await openMarketStore(path.join(dir, `${name}.sqlite`))).store;
  const reserved = [];
  const maps = fakeMaps(isThin);
  const scanner = createGridScanner({ preflight: false, store, spend: { async reserve({ dataforseoUsd }) { reserved.push(dataforseoUsd); return { ok: true }; } }, maps, log: { warn() {} } });
  assert.equal((await scanner.start(P, ["ppf fresno"])).ok, true);
  await scanner.idle();
  return { sc: store.scansOf("p")[0], reserved, maps };
};

{
  // Every point thin at every zoom (49 points): the zoom 11 round fills none, so zoom 10 is not asked.
  const { sc, reserved, maps } = await run("all", () => true);
  assert.deepEqual(reserved, [0.0294, 0.0294], "the scan, then ONE widening round (not a second one at zoom 10)");
  assert.equal(maps.calls.length, 2);
  assert.ok(maps.calls[1].every((r) => r.locationCoordinate.endsWith(",11z")));
  assert.equal(sc.widening.state, "done");
  assert.equal(sc.widening.futile, true);
  assert.deepEqual(sc.widening.zooms, [11]);
  assert.equal(sc.widening.filled, 0);
  assert.equal(sc.widening.still, 49);
  assert.match(wideningText(sc.widening, 12), /found no more businesses at any of them.*a still wider one was not paid for/);
  ok("a first widening round that fills 0 of 49 points stops there: the zoom-10 round ($0.0294) is not bought, and the note says so");
}
{
  // Fewer than 5 thin points: too few to call it the area, so the second round still runs.
  const { sc, reserved } = await run("few", (row, col) => row === 0 && col < 3);
  assert.deepEqual(reserved, [0.0294, 0.0018, 0.0018], "3 thin points: both rounds, as before");
  assert.deepEqual(sc.widening.zooms, [11, 10]);
  assert.equal(sc.widening.futile, undefined);
  ok("fewer than 5 thin points still get both rounds (too few to read as 'the area lists no more')");
}
console.log("bughunt grid widen checks passed");
