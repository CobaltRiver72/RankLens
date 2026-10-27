// Where a tracked keyword is not found, and what can still be re-checked (src/lib/rank/findState.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/find_state_check.ts
import assert from "node:assert/strict";
import { deeperDepth, findState } from "../src/lib/rank/findState";

const ok = (m: string) => console.log(`  ✓ ${m}`);
let s = findState({ google: { position: null, depth: 20 }, maps: { position: 2, depth: 100 } });
assert.deepEqual([s.googleDeeper, s.mapsMissing, s.notRanking, s.label], [true, false, false, "Not in Google's top 20"]);
ok("on Maps (#2), not in Google's top 20: re-check Google deeper only");
s = findState({ google: { position: 7, depth: 20 }, maps: { position: null, depth: 100 } });
assert.deepEqual([s.googleDeeper, s.mapsMissing, s.notRanking, s.label], [false, true, false, "Not in Maps' top 100"]);
ok("on Google (#7), not in Maps' top 100: said, nothing deeper to check on Maps");
s = findState({ google: { position: null, depth: 100 }, maps: { position: null, depth: 100 } });
assert.deepEqual([s.notRanking, s.googleDeeper, s.label], [true, false, "Not ranking (Google and Maps top 100)"]);
ok("not in Google's top 100 and not in Maps' top 100: not ranking");
s = findState({ google: { position: null, depth: 20 }, maps: { position: null, depth: 100 } });
assert.deepEqual([s.notRanking, s.googleDeeper, s.label], [false, true, "Not in Google's top 20 or Maps' top 100"]);
ok("missing on both but Google read only 20: not 'not ranking' yet, Google can be read deeper");
s = findState({ google: { position: null, depth: 100 } });
assert.deepEqual([s.notRanking, s.label], [false, "Not in Google's top 100"]);
s = findState({ google: { position: 3, depth: 20 }, maps: { position: 1, depth: 100 } });
assert.equal(s.label, null);
s = findState({});
assert.equal(s.label, null, "nothing checked: nothing said");
ok("Maps not checked: only Google is judged; found on both or not checked: no mark");
assert.deepEqual([deeperDepth(10), deeperDepth(20), deeperDepth(50), deeperDepth(100)], [50, 50, 100, 100]);
ok("a deeper re-check reads the top 50, then the top 100");
// Adaptive depth sent it back to the client's depth after the top 100 found nothing: it stays "not in the top 100", no deeper re-check offered.
{
  const f = findState({ google: { position: null, depth: 20 }, maps: { position: 2, depth: 100 }, notIn100: true });
  assert.equal(f.googleDeeper, false);
  assert.equal(f.label, "Not in Google's top 100");
  assert.equal(findState({ google: { position: 14, depth: 20 }, notIn100: true }).label, null, "found again: nothing missing");
}
console.log("find state checks passed");
