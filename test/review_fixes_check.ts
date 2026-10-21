// Fixes from the 2026-10-21 independent review. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/review_fixes_check.ts
import assert from "node:assert/strict";
import { editLink, pinLink, setPinned } from "../src/lib/client/pinnedLinks";
import { slugLabel } from "../src/lib/client/serviceAreas";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// An unpinned link can still not be saved with a blank name or an over-long note.
let links = pinLink(undefined, { name: "Photos", url: "https://drive.google.com/drive/folders/abc" }, "l1", 1, "operator");
links = setPinned(links, "l1", false, 2);
assert.throws(() => editLink(links, "l1", { name: "   " }, 3), /name/i);
assert.throws(() => editLink(links, "l1", { note: "x".repeat(400) }, 3), /note/i);
assert.equal(editLink(links, "l1", { name: "Photos 2" }, 3)[0].name, "Photos 2");
ok("editing an unpinned link still refuses a blank name and a long note");

// A sitemap address with a stray % must not crash the Service areas tab.
assert.equal(slugLabel("100%-sure"), "100% Sure");
assert.equal(slugLabel("sandy-springs"), "Sandy Springs");
ok("a malformed % in a city slug stays as written");
console.log("review fixes checks passed");
