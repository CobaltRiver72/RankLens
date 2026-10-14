// Back and forward inside the app (src/lib/navHistory.ts): every move to another screen or client is one history step, coming back
// to a step pushes nothing, a "go to this row" drawer is not replayed. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/nav_history_check.ts
import assert from "node:assert/strict";
import { afterChange, entryKey, entryOf, replayable, stepOnLoad, type NavEntry } from "../src/lib/navHistory";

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

// A reload (or Back into RankLens from another site) comes back to the step the browser is on: client, screen and tab.
const here = (id: string) => id === "p1";
const intake = { rl: { view: "client", projectId: "p1", tab: "profiles", focusedPage: null, payload: null } };
assert.deepEqual(stepOnLoad(intake, here), e("client", "p1", null, "profiles"), "the client, the screen and its tab come back");
assert.deepEqual(stepOnLoad({ rl: { ...intake.rl, projectId: "gone" } }, here), { ...e("client", "p1", null, "profiles"), projectId: null }, "a client that is gone or in the trash is not brought back; the screen and tab still are");
assert.equal(stepOnLoad(null, here), null, "a fresh open: nothing to come back to (the saved client and screen are used)");
assert.equal(stepOnLoad({ other: 1 }, here), null, "someone else's history state is not ours");
assert.equal(stepOnLoad({ rl: { view: "pagekeywords", projectId: "p1", focusedPage: "/brakes/" } }, here)?.focusedPage, "/brakes/", "the page's keywords come back on their page");
assert.equal(afterChange(e("client", "p1", null, "profiles"), e("client", "p1", null, "profiles"), null, true), "none", "back on the step it was on: nothing written, back and forward untouched");
assert.equal(afterChange(e("client", "p2", null, "profiles"), e("client", "p1", null, "profiles"), null, true), "replace", "its client is gone: the first screen takes the step over, adds none");
assert.equal(afterChange(e("client", "p1", null, "business"), e("client", "p1", null, "gone-tab"), "business", false), "replace", "a tab the screen no longer has: its first tab fills in the step");
ok("a reload comes back to its client, screen and tab, and adds no step");
console.log("nav history checks passed");
