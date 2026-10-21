// Back and forward inside the app (src/lib/navHistory.ts): every move to another screen or client is one history step, coming back
// to a step pushes nothing, a "go to this row" drawer is not replayed. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/nav_history_check.ts
import assert from "node:assert/strict";
import { movedTab, afterChange, entryFromUrl, entryKey, entryOf, plainClick, replayable, stepOnLoad, urlFor, type NavEntry } from "../src/lib/navHistory";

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
// The address (2026-10-16: "cmd + Click … open new page in new tab"): each step has one, and a new tab opened from it starts there.
assert.equal(urlFor({ projectId: "p1", view: "ranktracker" }), "?client=p1&screen=ranktracker", "a clean link names the client and the screen");
assert.equal(urlFor({ projectId: "p1", view: "ai", tab: "prompts" }), "?client=p1&screen=ai&tab=prompts", "and the tab");
assert.equal(urlFor({ projectId: null, view: "portfolio" }), "?screen=portfolio", "no client: none named");
assert.equal(urlFor({ projectId: "p2", view: "today" }, "?client=p1&screen=ai&tab=prompts&gsc=connected"), "?gsc=connected&client=p2&screen=today", "someone else's keys stay; ours are replaced, and an old tab goes");
assert.equal(urlFor({ projectId: "p1", view: "keywords", focusedPage: "/x/" }), "?client=p1&screen=keywords", "a page only on the page's keywords screen");
assert.equal(urlFor({ projectId: "p1", view: "pagekeywords", focusedPage: "/brakes/" }), "?client=p1&screen=pagekeywords&page=%2Fbrakes%2F");
assert.deepEqual(entryFromUrl("?client=p1&screen=pagekeywords&page=%2Fbrakes%2F&tab=t"), { projectId: "p1", view: "pagekeywords", tab: "t", focusedPage: "/brakes/", payload: null }, "an address reads back as its step");
assert.equal(entryFromUrl("?screen=nonsense&client=p1"), null, "a screen that doesn't exist is no step");
assert.equal(entryFromUrl(""), null);
assert.equal(entryOf({ rl: { view: "nonsense" } }), null, "nor in history");
assert.deepEqual(stepOnLoad(null, here, "?client=p1&screen=serp"), e("serp", "p1", null, null), "a new tab opened from a link starts on its client and screen");
assert.deepEqual(stepOnLoad(null, here, "?client=gone&screen=serp"), e("serp", null, null, null), "its client gone: the screen still");
assert.deepEqual(stepOnLoad(intake, here, "?client=p1&screen=serp"), e("client", "p1", null, "profiles"), "a reload: the browser's own step wins");
// The Keyword page (docs/PROMPT-KEYWORD-PAGE.md): the keyword is part of the step and of the address, so it opens in a new tab and back/forward move between keywords.
const kw = (kw: string | null, projectId = "p1"): NavEntry => ({ projectId, view: "keyword", tab: null, focusedPage: null, focusedKeyword: kw, payload: null });
assert.equal(afterChange(kw("ppf alpharetta"), kw("ceramic coating")), "push", "another keyword is a new step");
assert.equal(afterChange(kw("ppf alpharetta"), kw("ppf alpharetta")), "none", "back on a keyword: nothing pushed");
assert.equal(entryKey(kw("a")) === entryKey(kw("b")), false, "the keyword matters on the Keyword page");
assert.equal(entryKey({ ...e("ai", "p1"), focusedKeyword: "x" }), entryKey(e("ai", "p1")), "and only there");
assert.equal(urlFor({ projectId: "p1", view: "keyword", focusedKeyword: "ceramic coating alpharetta" }), "?client=p1&screen=keyword&kw=ceramic+coating+alpharetta", "the keyword is in the address");
assert.equal(urlFor({ projectId: "p1", view: "ai", focusedKeyword: "x" }), "?client=p1&screen=ai", "a keyword only on the Keyword page");
assert.deepEqual(entryFromUrl("?client=p1&screen=keyword&kw=ceramic+coating+alpharetta"), kw("ceramic coating alpharetta"), "an address reads back as its keyword");
assert.deepEqual(entryFromUrl("?client=p1&screen=keyword"), kw(null), "no keyword: the page asks for one");
assert.equal(entryOf({ rl: { view: "keyword", projectId: "p1", focusedKeyword: "ppf" } })?.focusedKeyword, "ppf", "the keyword comes back from the history state");
assert.equal(stepOnLoad(null, here, "?client=p1&screen=keyword&kw=ppf")?.focusedKeyword, "ppf", "a new tab opened from a keyword link starts on that keyword");
ok("the Keyword page: the keyword is in the step and the address; another keyword is a step; a new tab opens on it");

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
assert.equal(plainClick(click), true, "a plain click moves this tab");
for (const k of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) assert.equal(plainClick({ ...click, [k]: true }), false, `${k}: the browser opens it its way`);
assert.equal(plainClick({ ...click, button: 1 }), false, "a middle click too");
ok("every step has an address; a new tab opened from a link starts there; Cmd/Ctrl/Shift/middle click is left to the browser");
// Local's Demand tab moved to Search Console keywords → By city (2026-10-21): every old way of naming it opens the new place.
assert.deepEqual(movedTab("local", "demand"), { view: "keywords", tab: "bycity" });
assert.deepEqual(movedTab("local", "grid"), { view: "local", tab: "grid" }, "the Map grid did not move");
assert.deepEqual(movedTab("local", null), { view: "local", tab: null }, "Local with no tab opens on its own first tab");
assert.deepEqual(movedTab("keywords", "demand"), { view: "keywords", tab: "demand" }, "only Local's old tab is redirected");
assert.deepEqual(entryFromUrl("?client=p1&screen=local&tab=demand"), { projectId: "p1", view: "keywords", tab: "bycity", focusedPage: null, payload: null }, "an old address (a bookmark, a link in a note)");
assert.equal(urlFor(entryFromUrl("?client=p1&screen=local&tab=demand")!), "?client=p1&screen=keywords&tab=bycity", "and the address is rewritten to the new place");
assert.equal(entryOf({ rl: { view: "local", projectId: "p1", tab: "demand", focusedPage: null, payload: null } })?.view, "keywords", "a history step saved before the move (a reload, Back)");
assert.equal(entryOf({ rl: { view: "local", projectId: "p1", tab: "demand" } })?.tab, "bycity");
assert.deepEqual(stepOnLoad(null, here, "?client=p1&screen=local&tab=demand"), e("keywords", "p1", null, "bycity"), "a new tab opened from an old link");
ok("Local's Demand tab: an old address, a saved step and a link all open Search Console keywords → By city; the Map grid stays on Local");
console.log("nav history checks passed");
