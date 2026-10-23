// The searchable drop-down (src/components/ui/combobox.tsx) behind the Map grid's keyword picker: what typing keeps, the groups, and the keys.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/combobox_filter_check.ts
import assert from "node:assert/strict";
import { drawnOrder, filterOptions, groupOptions, stepActive, type ComboOption } from "../src/lib/ui/comboFilter";
import { keywordOptions } from "../src/lib/grid/keywordStatus";

const day = (ms: number) => new Date(ms).toISOString().slice(5, 10);
const D = Date.parse("2026-10-15T12:00:00Z");
// the Map grid's real list: scheduled, scanned, BrightLocal only and never-scanned keywords
const groups = keywordOptions(
  [{ query: "window tint alpharetta" }, { query: "Ceramic Coating Roswell" }, { query: "ppf near me" }, { query: "auto detailing alpharetta" }, { query: "paint correction milton" }],
  [
    { keyword: "window tint alpharetta", lastScanAt: D, scans: 3, lastImportedAt: null, running: false },
    { keyword: "ppf near me", lastScanAt: null, scans: 0, lastImportedAt: D - 5 * 86400e3, running: false },
    { keyword: "auto detailing alpharetta", lastScanAt: D, scans: 1, lastImportedAt: null, running: false },
  ],
  [{ keyword: "window tint alpharetta", cadence: "weekly" }, { keyword: "ceramic coating roswell", cadence: "monthly" }],
  day,
);
const all: ComboOption[] = groups.flatMap((g) => g.options.map((o) => ({ value: o.query, label: o.query, detail: o.detail, group: g.label })));
assert.equal(all.length, 5, "every keyword is an option: scheduled, scanned, imported and never scanned");
assert.equal(all[0].detail, "weekly · last 10-15 (3 scans)", "the note beside the keyword, without the keyword");
assert.equal(all.find((o) => o.value === "paint correction milton")?.detail, "", "a keyword with nothing to say has no note");
const names = (opts: readonly ComboOption[]) => opts.map((o) => o.value);

// typing
assert.deepEqual(names(filterOptions(all, "")), names(all), "nothing typed keeps all, in order");
assert.deepEqual(names(filterOptions(all, "   ")), names(all), "spaces only is nothing typed");
assert.deepEqual(names(filterOptions(all, "alpharetta")), ["window tint alpharetta", "auto detailing alpharetta"]);
assert.deepEqual(names(filterOptions(all, "ALPHA")), ["window tint alpharetta", "auto detailing alpharetta"], "any case, part of a word");
assert.deepEqual(names(filterOptions(all, "tint alph")), ["window tint alpharetta"], "every word typed must be there");
assert.deepEqual(names(filterOptions(all, "alph tint")), ["window tint alpharetta"], "in any order");
assert.deepEqual(names(filterOptions(all, "coating   roswell")), ["Ceramic Coating Roswell"], "extra spaces do not matter");
assert.deepEqual(names(filterOptions(all, "weekly")), ["window tint alpharetta"], "the note is searched too: the weekly ones");
assert.deepEqual(names(filterOptions(all, "brightlocal")), ["ppf near me"], "…so is BrightLocal");
assert.deepEqual(names(filterOptions(all, "zzz")), [], "no match is an empty list (the box says so)");
console.log("  ✓ typing keeps the options that hold every word typed (any case and order), in the note too; nothing typed keeps all");

// groups stay together, in the order given
const g = groupOptions(filterOptions(all, "alpharetta"));
assert.deepEqual(g.map((x) => [x.group, names(x.options)]), [
  ["On a schedule", ["window tint alpharetta"]],
  ["Scanned by hand", ["auto detailing alpharetta"]],
]);
assert.deepEqual(names(drawnOrder(all)), names(all), "the keyboard walks the list in the order it is drawn");
assert.deepEqual(groupOptions([{ value: "a", label: "a" }, { value: "b", label: "b", group: "G" }, { value: "c", label: "c" }]).map((x) => [x.group, names(x.options)]), [[null, ["a", "c"]], ["G", ["b"]]], "ungrouped options stay together");
console.log("  ✓ a group's heading is drawn once with the options that match; ungrouped options keep together");

// keys
assert.equal(stepActive(-1, "ArrowDown", 5), 0, "nothing highlighted: Down starts at the first");
assert.equal(stepActive(0, "ArrowDown", 5), 1);
assert.equal(stepActive(4, "ArrowDown", 5), 0, "Down at the end wraps to the top");
assert.equal(stepActive(0, "ArrowUp", 5), 4, "Up at the top wraps to the end");
assert.equal(stepActive(-1, "ArrowUp", 5), 4);
assert.equal(stepActive(2, "ArrowUp", 5), 1);
assert.equal(stepActive(3, "Home", 5), 0);
assert.equal(stepActive(1, "End", 5), 4);
assert.equal(stepActive(2, "a", 5), 2, "another key leaves it");
assert.equal(stepActive(2, "ArrowDown", 0), -1, "an empty list highlights nothing");
console.log("  ✓ arrow keys step through the list and wrap; an empty list highlights nothing");

console.log("combobox filter checks passed");
