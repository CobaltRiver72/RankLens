// The SERP Explorer drawer opens ONE check (the newest at the click). After "Check again" from the drawer the new check is stored and listed in the search's
// history, and the drawer used to go on showing the old one (2026-11-03: the 28 Oct check under a check made at 12:46). newerCheckOf says which check the
// drawer should move to; the groups behind the History table already show the newest.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_drawer.ts
import assert from "node:assert/strict";
import { groupChecks, newerCheckOf, type GroupableCheck } from "@/lib/serp/groups";

const DAY = 86_400_000;
const at = (d: number) => Date.UTC(2026, 9, 28) + d * DAY;
const check = (id: string, checkedAt: number, over: Partial<GroupableCheck> = {}): GroupableCheck =>
  ({ id, projectId: "p1", keyword: "ceramic coating kissimmee", locationScope: "local", locationName: "Kissimmee,Florida,United States", device: "desktop", checkedAt, items: [], itemTypes: [], depth: 100, domainMatch: {}, ...over }) as GroupableCheck;

const opened = check("old", at(0));
{
  assert.equal(newerCheckOf([opened], opened), null, "nothing newer: the sheet stays");
  const fresh = check("new", at(6));
  assert.equal(newerCheckOf([opened, fresh], opened)?.id, "new", "the check just stored is the one to show");
  const twice = check("newer", at(7));
  assert.equal(newerCheckOf([opened, fresh, twice], opened)?.id, "newer", "the NEWEST of several");
  assert.equal(newerCheckOf([fresh, opened], fresh), null, "a sheet already on the newest stays on it (a click on an older row is not undone)");
  console.log("  ✓ the drawer moves to the newest stored check of its search, and only forward");
}
{
  const failed = check("bad", at(6), { error: "Task Not Found" });
  assert.equal(newerCheckOf([opened, failed], opened)?.id, "bad", "a failed newer check is shown too: it says why, instead of a stale good-looking date");
  const g = groupChecks([opened, check("new", at(6))])[0];
  assert.equal(g.newest.id, "new", "and the History row's newest is the new check");
  console.log("  ✓ a failed check is not hidden behind an older one; the History row shows the new one");
}
console.log("checknow drawer checks passed");
