// "Check again" runs on a computer AND a phone unless told otherwise (2026-11-03: checks ran on one device and nobody knew). Pure: which searches a
// device choice turns a list of stored checks into, and the sheet's other-device lookup.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/serp_check_devices_check.ts
import assert from "node:assert/strict";
import { searchesOnDevices } from "../src/views/serp/CheckAgain";
import { otherDeviceChecks } from "../src/lib/serp/groups";
import type { SerpCheck } from "../src/lib/serp/types";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const chk = (id: string, kw: string, device: "desktop" | "mobile", at: number, o: Partial<SerpCheck> = {}): SerpCheck => ({ id, projectId: "p", keyword: kw, locationScope: "local", locationName: "Fresno,California,United States", device, checkedAt: at, items: [], itemTypes: [], depth: 20, ...o }) as SerpCheck;

const comp = chk("c1", "car wrap fresno", "desktop", 2);
const phone = chk("m1", "car wrap fresno", "mobile", 1, { depth: 50 });

// a computer check alone: both devices by default, the phone made like it
let r = searchesOnDevices([comp], "both");
assert.deepEqual(r.map((c) => c.device).sort(), ["desktop", "mobile"]);
assert.equal(r.find((c) => c.device === "mobile")!.depth, 20, "the phone check is run like the computer's one");
ok("one computer check becomes a computer and a phone search by default");

// both exist: each keeps its own newest check (its own depth)
r = searchesOnDevices([comp, phone], "both");
assert.equal(r.length, 2);
assert.equal(r.find((c) => c.device === "mobile")!.depth, 50, "the phone's own check is used, not a copy of the computer's");
ok("a search that already has both devices is two searches, each run the way its own newest check was");

// the device choice
assert.deepEqual(searchesOnDevices([comp, phone], "desktop").map((c) => c.device), ["desktop"]);
assert.deepEqual(searchesOnDevices([comp], "mobile").map((c) => c.device), ["mobile"]);
assert.equal(searchesOnDevices([comp, chk("c2", "ppf fresno", "desktop", 3)], "both").length, 4, "two keywords on both devices: four searches");
ok("a single device can still be chosen; two keywords on both devices are four searches");

// the sheet's other device
const rows = [comp, phone, chk("m0", "car wrap fresno", "mobile", 0), chk("x", "ppf fresno", "mobile", 5), chk("y", "car wrap fresno", "mobile", 9, { locationName: "Clovis,California,United States" })];
assert.deepEqual(otherDeviceChecks(rows, comp).map((c) => c.id), ["m1", "m0"], "the phone checks of the same keyword and place, newest first");
assert.deepEqual(otherDeviceChecks(rows, phone).map((c) => c.id), ["c1"], "and the computer's for a phone check");
ok("the other device's checks: same keyword and place only, newest first");

console.log("\nserp check devices check: passed");
