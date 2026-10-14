// The guard that keeps the app consistent (docs/DESIGN-SYSTEM.md §12). Scans src/views and fails on a NEW break of the guide:
// a raw height around a table, an inline height, a second table component, a bare <select>, the old Claude badge, a palette colour
// instead of a meaning token, a dark: variant, a font size off the scale. Today's known breaks are in test/ui_consistency_allowlist.json (per file and
// kind, a count); it only shrinks: a fix session lowers it with `--shrink` after fixing a page.
//
// Run: node test/ui_consistency_check.mjs            check (fails on a new break)
//      node test/ui_consistency_check.mjs --shrink   lower the allowlist to what is found now (never raises it)
//      node test/ui_consistency_check.mjs --init     write the allowlist from what is found now (the design-system session only)
//      node test/ui_consistency_check.mjs --report   per-kind totals and the 15 files with most breaks
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { KINDS, KIND_NAMES, compare, countAll, scanSource, shrink } from "./lib/uiConsistency.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const ALLOW_PATH = join(here, "ui_consistency_allowlist.json");

// --- the scanner on samples (always runs) ---------------------------------------------------------------------------------------------
{
  const s = (path, text) => scanSource(path, text);
  assert.deepEqual(s("a.tsx", `<div style={{ height: tableHeight }}><DataTable /></div>`), { "inline-height": [1] });
  assert.deepEqual(s("a.tsx", `<div style={{ height: \`\${pct}%\` }} />`), {}, "a bar's percent height is fine");
  assert.deepEqual(s("a.tsx", `<DataTable />\n<div className="max-h-[420px] overflow-auto">`), { "raw-height": [2] });
  assert.deepEqual(s("a.tsx", `<Dialog className="max-h-[80vh]">`), {}, "a dialog with no table may cap its own height");
  assert.deepEqual(s("a.tsx", `<table className="w-full">`), { "second-table": [1] });
  assert.deepEqual(s("a.tsx", `<select value={v}>`), { "bare-select": [1] });
  assert.deepEqual(s("a.tsx", `<span>added by Claude</span>`), { "old-claude-badge": [1] });
  assert.deepEqual(s("a.tsx", `<span className="bg-violet-50">`), { "old-claude-badge": [1], "palette-colour": [1] });
  assert.deepEqual(s("a.tsx", `// added by Claude in a comment`), {}, "a comment is not a break");
  assert.deepEqual(s("a.tsx", `<div className="bg-emerald-50 text-red-700">`), { "palette-colour": [1] });
  assert.deepEqual(s("a.tsx", `<div className="bg-good-soft text-bad">`), {}, "meaning tokens are the rule");
  assert.deepEqual(s("a.tsx", `<p className="bg-good-soft dark:bg-good/10">`), { "dark-variant": [1] });
  assert.deepEqual(s("a.tsx", `<p className="text-[10px] font-bold">`), { "off-scale-text": [1] });
  assert.deepEqual(s("a.tsx", `<p className="text-[11px]">`), {}, "11 px is the micro size");
  const counts = countAll({ "x.tsx": `<select>\n<select>\n<table>` });
  assert.deepEqual(counts, { "x.tsx": { "bare-select": 2, "second-table": 1 } });
  assert.deepEqual(compare(counts, { "x.tsx": { "bare-select": 2, "second-table": 1 } }).breaks, []);
  assert.equal(compare(counts, { "x.tsx": { "bare-select": 1 } }).breaks.length, 2, "more than allowed, or not allowed at all, is a break");
  assert.deepEqual(compare(counts, {}).breaks.length, 2);
  assert.deepEqual(compare({}, { "x.tsx": { "bare-select": 2 } }).shrinkable.length, 1, "a fixed file can lower the allowlist");
  assert.deepEqual(shrink({ "x.tsx": { "bare-select": 1 } }, { "x.tsx": { "bare-select": 2, "second-table": 1 } }), { "x.tsx": { "bare-select": 1 } });
  assert.deepEqual(shrink({ "x.tsx": { "bare-select": 5 } }, { "x.tsx": { "bare-select": 2 } }), { "x.tsx": { "bare-select": 2 } }, "never raised");
  assert.ok(KIND_NAMES.every((k) => KINDS[k].rule && KINDS[k].why));
}

// --- the views ----------------------------------------------------------------------------------------------------------------------------
function viewFiles() {
  const base = join(root, "src", "views");
  return readdirSync(base, { recursive: true })
    .filter((f) => /\.tsx$/.test(String(f)))
    .map((f) => join("src", "views", String(f)).split("\\").join("/"))
    .sort();
}
const files = Object.fromEntries(viewFiles().map((p) => [p, readFileSync(join(root, p), "utf8")]));
const counts = countAll(files);
const allow = existsSync(ALLOW_PATH) ? JSON.parse(readFileSync(ALLOW_PATH, "utf8")) : {};
const arg = process.argv[2];

const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))]));

if (arg === "--init") {
  writeFileSync(ALLOW_PATH, JSON.stringify(sortObj(counts), null, 2) + "\n");
  console.log(`wrote ${relative(root, ALLOW_PATH)}: ${Object.keys(counts).length} files`);
  process.exit(0);
}
if (arg === "--shrink") {
  const next = shrink(counts, allow);
  writeFileSync(ALLOW_PATH, JSON.stringify(sortObj(next), null, 2) + "\n");
  const before = Object.values(allow).reduce((n, k) => n + Object.values(k).reduce((a, b) => a + b, 0), 0);
  const after = Object.values(next).reduce((n, k) => n + Object.values(k).reduce((a, b) => a + b, 0), 0);
  console.log(`allowlist lowered: ${before} → ${after} known breaks`);
  process.exit(0);
}
if (arg === "--report") {
  const byKind = Object.fromEntries(KIND_NAMES.map((k) => [k, 0]));
  const byFile = [];
  for (const [p, kinds] of Object.entries(counts)) {
    let n = 0;
    for (const [k, c] of Object.entries(kinds)) (byKind[k] += c), (n += c);
    byFile.push([p, n]);
  }
  console.log("breaks per kind:", byKind);
  byFile.sort((a, b) => b[1] - a[1]).slice(0, 15).forEach(([p, n]) => console.log(`  ${String(n).padStart(4)}  ${p}`));
  process.exit(0);
}

const { breaks, shrinkable } = compare(counts, allow);
if (breaks.length) {
  console.error("ui_consistency_check: NEW breaks of docs/DESIGN-SYSTEM.md\n");
  for (const b of breaks) {
    const lines = scanSource(b.path, files[b.path])[b.kind] ?? [];
    console.error(`  ${b.path} — ${b.kind} ${KINDS[b.kind].rule}: ${b.found} found, ${b.allowed} allowed`);
    console.error(`      ${KINDS[b.kind].why}`);
    console.error(`      lines: ${lines.slice(0, 12).join(", ")}${lines.length > 12 ? ", …" : ""}`);
  }
  process.exit(1);
}
const left = Object.values(allow).reduce((n, k) => n + Object.values(k).reduce((a, b) => a + b, 0), 0);
console.log(`ui_consistency_check: no new breaks (${left} known breaks still allowed in ${Object.keys(allow).length} files)`);
if (shrinkable.length) console.log(`  ${shrinkable.length} allowance(s) are higher than what is found: run  node test/ui_consistency_check.mjs --shrink  and commit it`);
