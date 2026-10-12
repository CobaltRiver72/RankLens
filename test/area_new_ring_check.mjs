// Widening "All shops nearby" from 25 to 50 km must not flag every shop in the new ring as a newly opened shop.
// Run: node test/area_new_ring_check.mjs
import assert from "node:assert/strict";
import { newlyInRange } from "../src/lib/area/area.ts";

const pulls = [
  { at: 3_000, radiusKm: 50 },
  { at: 2_000, radiusKm: 25 },
  { at: 1_000, radiusKm: 25 },
];
assert.equal(newlyInRange({ firstSeen: 3_000, km: 40 }, pulls), true, "first stored by the wider pull, beyond 25 km: newly in range");
assert.equal(newlyInRange({ firstSeen: 3_000, km: 12 }, pulls), false, "inside the old radius: a real new shop");
assert.equal(newlyInRange({ firstSeen: 2_000, km: 20 }, pulls), false, "seen by a pull of the same radius: a real new shop");
assert.equal(newlyInRange({ firstSeen: 1_000, km: 40 }, pulls), false, "the first pull: nothing before it");
assert.equal(newlyInRange({ firstSeen: 3_000, km: null }, pulls), false, "no distance: left as it was");
assert.equal(newlyInRange({ firstSeen: 3_000, km: 40 }, [{ at: 3_000, radiusKm: 50 }, { at: 1_000, radiusKm: null }]), false, "an older pull with no radius recorded: left as it was");
console.log("  ✓ shops that only came into range when the radius widened are not 'new'");
