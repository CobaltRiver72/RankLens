// Adding one place from Local must not replace the client's existing list. A client whose places live only in the older
// `cities` list has an empty `localPlaces`; saving [one place] over it wiped all of them, and a double-click added it twice.
//
// SAFETY: fake-indexeddb, gone when the process exits.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_places_check.ts
import "fake-indexeddb/auto";
import { db } from "@/lib/db";
import { addLocalPlace, effectiveLocalPlaces } from "@/lib/local/localRules";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}

const base = { name: "C", createdAt: 1, updatedAt: 1 } as never;
await db.project.put({ ...(base as object), id: "p1", cities: ["Naples", "Estero", "Bonita Springs"] } as never);

assert(effectiveLocalPlaces({ cities: ["A", "B"] }).length === 2, "with no curated list, the older cities list is the list");
assert(effectiveLocalPlaces({ localPlaces: [{ name: "X", region: "FL", source: "manual", addedAt: 1 }], cities: ["A"] }).length === 1, "a curated list wins when it has entries");

await addLocalPlace("p1", { name: "Marco Island", region: "fl" });
let p = await db.project.get("p1");
assert((p?.localPlaces ?? []).length === 4, `one click adds one place to the three that were there (${p?.localPlaces?.length})`);
assert((p?.localPlaces ?? []).some((x) => x.name === "Naples"), "and the existing cities are still there");

await Promise.all([addLocalPlace("p1", { name: "Marco Island", region: "FL" }), addLocalPlace("p1", { name: "marco island", region: "FL" })]);
p = await db.project.get("p1");
assert((p?.localPlaces ?? []).length === 4, "adding the same place again (even at once) does not duplicate it");

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nlocal_places_check: all passed");
