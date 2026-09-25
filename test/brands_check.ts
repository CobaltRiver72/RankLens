// The brand catalogue's write path, in an in-memory IndexedDB.
//
// The catalogue shipped as 35 seeded rows with no way to add a thirty-sixth:
// the picker is a dropdown over the catalogue, so a film line the seed did not
// know could not be entered at all, and the `custom` flag the interface
// declares was set by nothing. That is the half of "when I add one in future
// the schema should pick it up" that was missing.
//
// SAFETY: writes go to fake-indexeddb, gone when this process exits.
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/brands_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { addBrand, seedBrands, allBrands, brandId, brandSameAs } from "@/lib/schema/brands";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

await db.delete();
await db.open();

console.log("seeding, then adding what the seed does not have");
const seeded = await seedBrands();
assert(seeded > 0, `the seed put ${seeded} brands in place`);
const before = (await allBrands()).length;

const r = await addBrand("Kavaca Ceramic IR", { url: "https://example-films.test/kavaca", categories: ["window-film"] });
assert(r?.created === true, "a brand the seed lacks is created");
const added = await db.brand.get(brandId("Kavaca Ceramic IR"));
assert(added?.name === "Kavaca Ceramic IR", "under the name as typed");
assert(added?.custom === true, "flagged as the operator's, not the seed's");
assert(added?.url === "https://example-films.test/kavaca", "with its official site");
assert((await allBrands()).length === before + 1, "and the catalogue grew by exactly one");

console.log("nothing is invented about it");
assert(added?.qid === undefined, "no Wikidata id is guessed");
assert(added?.wikipedia === undefined, "no Wikipedia article is guessed");
assert(brandSameAs(added!).length === 0, "so it publishes no sameAs at all — a name and a site, both checkable");

console.log("adding is idempotent and never overwrites");
const again = await addBrand("kavaca ceramic ir");
assert(again?.created === false, "the same name in different case is the same brand");
assert((await allBrands()).length === before + 1, "and adds no second row");
await db.brand.update(brandId("Kavaca Ceramic IR"), { url: "https://corrected.test", qid: "Q1" });
await addBrand("Kavaca Ceramic IR", { url: "https://example-films.test/kavaca" });
const after = await db.brand.get(brandId("Kavaca Ceramic IR"));
assert(after?.url === "https://corrected.test", "a correction outranks a later add");
assert(after?.qid === "Q1", "and a filled-in lookup is not wiped by one");

console.log("a re-seed leaves the operator's brands alone");
await seedBrands();
assert(!!(await db.brand.get(brandId("Kavaca Ceramic IR"))), "the custom brand survives re-seeding");
assert((await db.brand.get(brandId("Kavaca Ceramic IR")))?.url === "https://corrected.test", "with its correction intact");

console.log("junk in is nothing out");
assert((await addBrand("")) === undefined, "an empty name creates nothing");
assert((await addBrand("   ")) === undefined, "whitespace creates nothing");
assert((await addBrand("!!!")) === undefined, "a name that slugs to nothing creates nothing");
assert((await allBrands()).length === before + 1, "and the catalogue is unchanged by all three");

await db.delete();
console.log(failures === 0 ? "\nAll brand checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
