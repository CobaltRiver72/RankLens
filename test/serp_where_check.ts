// The place and device a list of searches says: a part that varies is said by EVERY row (a computer and a phone of one search must not
// read as twins, 2026-11-03); a part every row shares is said once above the list. Pure; no network, no vault.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/serp_where_check.ts
import assert from "node:assert/strict";
import { commonSearch, placeWords, rowSays } from "../src/lib/serp/where";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const FRESNO = "Fresno,California,United States";
const s = (place: string, device: string) => ({ place, device });

assert.equal(commonSearch([s(FRESNO, "desktop")]), null);
ok("a list of one has nothing to share");

const same = commonSearch([s(FRESNO, "desktop"), s(FRESNO, "desktop")])!;
assert.deepEqual([same.samePlace, same.sameDevice, same.all], [true, true, true]);
assert.deepEqual(rowSays(same), { place: false, device: false });
ok("every search in one place on one device: rows say nothing");

const mixedDevice = commonSearch([s(FRESNO, "desktop"), s(FRESNO, "mobile"), s(FRESNO.toLowerCase(), "desktop")])!;
assert.deepEqual([mixedDevice.samePlace, mixedDevice.sameDevice], [true, false]);
assert.deepEqual(rowSays(mixedDevice), { place: false, device: true });
ok("a computer and a phone of the same place: EVERY row says its device, none repeats the place");

const mixedPlace = commonSearch([s(FRESNO, "desktop"), s("Clovis,California,United States", "desktop")])!;
assert.deepEqual(rowSays(mixedPlace), { place: true, device: false });
ok("two places on one device: every row says its place");

const both = commonSearch([s(FRESNO, "desktop"), s("Clovis,California,United States", "mobile")])!;
assert.deepEqual(rowSays(both), { place: true, device: true });
assert.deepEqual(rowSays(null), { place: true, device: true });
ok("both varying (or no list at all): rows say both");

assert.equal(placeWords("Fresno,California,United States"), "Fresno, California");
assert.equal(placeWords("California,United States"), "California");
assert.equal(placeWords("United States"), "United States");
assert.equal(placeWords("Fresno, CA"), "Fresno, CA");
ok("places read the way people say them (no commas run together, the country left off)");

console.log("\nserp where check: passed");
