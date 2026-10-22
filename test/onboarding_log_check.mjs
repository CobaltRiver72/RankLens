// Kalraj's "Unlock anyway" and "Lock again" are logged in the Change Log (docs/ONBOARDING-PLAN.md decision 2): who (you), when, the reason and what was
// missing, in words, as a settings entry of the client; and stamping "Tracking ready since" is not logged as the owner's edit.
// Run: node test/onboarding_log_check.mjs
import assert from "node:assert/strict";
import { buildPersonEdit } from "../src/lib/changelog/personEdit.ts";
import { entriesFromActivity } from "../src/lib/changelog/merge.ts";
import { lockedAgainState, unlockedState } from "../src/lib/onboarding/state.ts";

const T = (s) => Date.parse(s);
const before = { id: "p1", name: "Precision Auto Styling", updatedAt: 1, business: { telephone: "+14045550100" } };
const unlocked = { ...before, updatedAt: 2, onboarding: unlockedState(undefined, { by: "Kalraj", reason: "The June release is mid-flight; setup finishes this week", missing: ["Map grid", "AI per keyword"], now: T("2026-10-23T18:00:00Z") }) };

const e1 = buildPersonEdit({ table: "project", key: "p1", before, after: unlocked, at: T("2026-10-23T18:00:01Z"), uid: "u1" });
assert.ok(e1, "unlocking is a change the owner made");
assert.deepEqual(Object.keys(e1.after), ["onboarding"]);
const [entry] = entriesFromActivity([{ ...e1, actor: "person", n: 1, status: e1.status }], { projectId: "p1" });
assert.equal(entry.who, "you");
assert.equal(entry.kind, "settings");
const change = entry.changes.find((c) => c.field === "onboarding");
assert.equal(change.label, "Tracking setup");
assert.match(change.to, /unlocked by Kalraj: The June release is mid-flight; setup finishes this week \(missing then: Map grid, AI per keyword\)/);
console.log("  ✓ Unlock anyway reads in the Change Log: who, the reason and what was missing");

const relocked = { ...unlocked, updatedAt: 3, onboarding: lockedAgainState(unlocked.onboarding, { by: "Kalraj", now: T("2026-10-24T09:00:00Z") }) };
const e2 = buildPersonEdit({ table: "project", key: "p1", before: unlocked, after: relocked, at: T("2026-10-24T09:00:01Z"), uid: "u2" });
const [entry2] = entriesFromActivity([{ ...e2, actor: "person", n: 2, status: e2.status }], { projectId: "p1" });
const c2 = entry2.changes.find((c) => c.field === "onboarding");
assert.match(c2.from, /unlocked by Kalraj/);
assert.equal(c2.to, "locked");
console.log("  ✓ Lock again is logged too (unlocked → locked)");

// "Tracking ready since" is stamped by the app on its own: not the owner's edit, not a line in the log.
assert.equal(buildPersonEdit({ table: "project", key: "p1", before, after: { ...before, updatedAt: 5, trackingReadySince: 123 }, at: 1, uid: "u3" }), null);
console.log("  ✓ the ready stamp is not logged as the owner's edit");
console.log("onboarding log checks passed");
