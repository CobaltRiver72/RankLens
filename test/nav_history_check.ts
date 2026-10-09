// Back and forward inside the app (src/lib/navHistory.ts): every move to another screen or client is one history step, coming back
// to a step pushes nothing, a "go to this row" drawer is not replayed. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/nav_history_check.ts
import assert from "node:assert/strict";
import { afterChange, entryKey, entryOf, replayable, type NavEntry } from "../src/lib/navHistory";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const e = (view: NavEntry["view"], projectId = "p1", focusedPage: string | null = null, tab: string | null = null): NavEntry => ({ projectId, view, tab, focusedPage, payload: null });

assert.equal(afterChange(e("today"), null), "replace", "the app just opened: the first step is the current one");
assert.equal(afterChange(e("ai"), e("today")), "push", "a new screen is a new step");
assert.equal(afterChange(e("ai", "p2"), e("ai", "p1")), "push", "another client is a new step");
assert.equal(afterChange(e("ai"), e("ai")), "none", "back on a step: nothing pushed");
assert.equal(afterChange(e("pagekeywords", "p1", "/a/"), e("pagekeywords", "p1", "/b/")), "push", "another page's keywords");
assert.equal(entryKey(e("ai", "p1", "/x/")), entryKey(e("ai", "p1", null)), "the page only matters on the page's keywords screen");
ok("a new screen, client or page is one step; arriving back on a step pushes nothing; the app's first screen replaces");

// Tabs inside a screen (AI Visibility's Prompts, Backlinks' Domains …).
assert.equal(afterChange(e("ai", "p1", null, "prompts"), e("ai", "p1", null, "overview")), "push", "another tab is a step");
assert.equal(afterChange(e("ai", "p1", null, "overview"), e("ai", "p1", null, null), "overview"), "replace", "the screen saying which tab it opened on fills in its step");
assert.equal(afterChange(e("ai", "p1", null, null), e("today"), "overview"), "push", "the screen itself is still its own step, before its first tab is known");
assert.equal(afterChange(e("workplan", "p1", null, "log"), e("workplan", "p1", null, "plan"), "log"), "replace", "a tab the app picked (a deep link) changes the step, adds none");
assert.equal(afterChange(e("ai", "p2", null, "overview"), e("ai", "p1", null, null), "overview"), "push", "a quiet tab on another client is still a new step");
ok("tabs: a tab the user picks is a step; the first tab and a tab the app picks fill in the current step");

assert.equal(entryOf(null), null);
assert.equal(entryOf({ other: 1 }), null, "someone else's history state is not ours");
assert.equal(entryOf({ rl: { view: 5 } }), null);
assert.deepEqual(entryOf({ rl: { view: "ai", projectId: "p1", focusedPage: null, payload: { month: "2026-10" } } }), { view: "ai", projectId: "p1", tab: null, focusedPage: null, payload: { month: "2026-10" } });
assert.deepEqual(replayable({ preset: "x", focusValue: "row" }), { preset: "x" }, "coming back never pops a row's drawer open");
assert.equal(replayable({ focusValue: "row" }), null);
assert.equal(replayable(undefined), null);
ok("only our own steps are read back; a step keeps how the screen was opened (preset, search, month), never 'open this row'");
console.log("nav history checks passed");
