// A row with an unsaved edit in the browser is merged field by field with the server's, never put back whole (Car Kulture,
// 2026-10-29: Claude's added competitor vanished because the open tab saved its whole copy of the client). Run: npx tsx test/sync_merge3_check.ts
import assert from "node:assert/strict";
import { mergeRow } from "../src/lib/sync/merge3.ts";

const base = { id: "p", name: "Car Kulture", competitorDomains: ["a.com", "b.com"], notes: "x", updatedAt: 1 };
// The browser changed notes; Claude added c.com to the list.
const local = { ...base, notes: "mine", updatedAt: 5 };
const remote = { ...base, competitorDomains: ["a.com", "b.com", "c.com"], updatedAt: 4 };
assert.deepEqual(mergeRow(base, local, remote), { id: "p", name: "Car Kulture", competitorDomains: ["a.com", "b.com", "c.com"], notes: "mine", updatedAt: 5 });
console.log("  ✓ Claude's change to another field is kept; the browser's edit stays");

// Both changed the list: the browser added d.com and removed a.com; Claude added c.com.
const both = mergeRow(base, { ...base, competitorDomains: ["b.com", "d.com"] }, { ...base, competitorDomains: ["a.com", "b.com", "c.com"] });
assert.deepEqual(both.competitorDomains, ["b.com", "c.com", "d.com"]);
console.log("  ✓ a list both sides changed: every addition kept, every removal applied");

// Both changed the same plain field: the browser's edit wins.
assert.equal(mergeRow(base, { ...base, notes: "mine" }, { ...base, notes: "claude's" }).notes, "mine");
// A field the browser removed goes; one the server added stays.
const rm = mergeRow({ ...base, extra: 1 }, { ...base }, { ...base, extra: 1, added: true });
assert.ok(!("extra" in rm) && rm.added === true);
// A row new in this browser (no base): its fields win, the server's others are kept.
assert.deepEqual(mergeRow(null, { id: "p", notes: "new" }, { id: "p", notes: "old", other: 2 }), { id: "p", notes: "new", other: 2 });
console.log("  ✓ same-field edits, removed fields and rows new in this browser");
console.log("sync merge3 checks passed");
