// The G·A·S·M·D tool chips (src/views/backlinks/badges.tsx): five round letters in a fixed order, tinted when a tool found the link and a
// faint dashed circle when not, each with an accessible name and a hover. Also: the tints are design-system tokens (no raw Tailwind
// colours), and the page names all five tools.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlinks_tool_chips_check.ts
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToolChips, ToolDaysContext } from "../src/views/backlinks/badges";
import { latestToolDays } from "../src/lib/backlinks/toolDates";
import { scanSource } from "./lib/uiConsistency.mjs";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

/** Every chip in the markup: tool, present, label, title, letter. */
function chips(html: string) {
  const out: { tool: string; present: string; label: string; title: string; letter: string; cls: string }[] = [];
  for (const m of html.matchAll(/<span role="img" aria-label="([^"]*)" title="([^"]*)" data-tool="([^"]*)" data-present="([^"]*)" class="([^"]*)">([^<]*)<\/span>/g)) {
    out.push({ label: m[1], title: m[2], tool: m[3], present: m[4], cls: m[5], letter: m[6] });
  }
  return out;
}

// --- all five, in order, present and absent ---------------------------------------------------------------------------------------
{
  const html = renderToStaticMarkup(React.createElement(ToolChips, { gsc: "none", inAhrefs: true, inSemrush: false, inMangools: false, inDataforseo: true }));
  const c = chips(html);
  eq(c.map((x) => x.letter), ["G", "A", "S", "M", "D"], "five chips in the fixed order G A S M D");
  eq(c.map((x) => x.tool), ["gsc", "ahrefs", "semrush", "mangools", "dataforseo"], "the tools behind the letters");
  eq(c.map((x) => x.present), ["false", "true", "false", "false", "true"], "present only for the tools that found it");
  eq(c[1].label, "Found by Ahrefs", "present, no date known: 'Found by Ahrefs'");
  eq(c[4].label, "Found by DataForSEO", "DataForSEO named in full");
  eq(c[2].label, "Not in Semrush", "absent: 'Not in Semrush'");
  eq(c[3].label, "Not in Mangools", "absent: 'Not in Mangools'");
  assert(/^Not in Search Console/.test(c[0].label) && /does not mean Google ignores the link/.test(c[0].label), "Search Console's absence keeps the sampling note");
  assert(c.every((x) => x.title === x.label), "the hover (title) and the accessible name say the same words");
  assert(c.filter((x) => x.present === "false").every((x) => /border-dashed/.test(x.cls)), "an absent chip is a dashed circle");
  assert(c.filter((x) => x.present === "true").every((x) => !/border-dashed/.test(x.cls) && /bg-tool-/.test(x.cls) && /text-tool-/.test(x.cls)), "a present chip is tinted with its own tool token");
  assert(new Set(c.filter((x) => x.present === "true").map((x) => x.cls)).size === 2, "two present tools, two different tints");
  assert(/role="group" aria-label="Found by Ahrefs, DataForSEO"/.test(html), "the group's accessible name lists the tools that found it");
}
{
  const c = chips(renderToStaticMarkup(React.createElement(ToolChips, { gsc: "url", inAhrefs: true, inSemrush: true, inMangools: true, inDataforseo: true })));
  assert(c.every((x) => x.present === "true"), "all five present");
  eq(new Set(c.map((x) => x.cls)).size, 5, "five distinct tints");
  eq(c[0].label, "Found by Search Console", "Search Console is named as 'Search Console'");
}
{
  const html = renderToStaticMarkup(React.createElement(ToolChips, { gsc: "none", inAhrefs: false, inSemrush: false }));
  const c = chips(html);
  eq(c.length, 5, "no tool found it: still five chips (the columns line up)");
  assert(c.every((x) => x.present === "false"), "all five absent");
  assert(/aria-label="No tool has this one yet"/.test(html), "the group says no tool has it");
  eq(c[3].present, "false", "mangools/dataforseo are optional and default to absent");
}

// --- the date in the hover --------------------------------------------------------------------------------------------------------
{
  const days = latestToolDays([
    { tool: "ahrefs", asOf: "2026-09-01" },
    { tool: "ahrefs", asOf: "2026-10-03" },
    { tool: "ahrefs", asOf: "2026-08-15" },
    { tool: "gsc", asOf: "2026-10-20" },
  ]);
  eq(days, { ahrefs: "2026-10-03", gsc: "2026-10-20" }, "newest import day per tool");
  const c = chips(
    renderToStaticMarkup(
      React.createElement(ToolDaysContext.Provider, { value: days }, React.createElement(ToolChips, { gsc: "url", inAhrefs: true, inSemrush: false })),
    ),
  );
  eq(c[1].label, "Found by Ahrefs on 3 Oct 2026", "hover: 'Found by Ahrefs on <date>'");
  eq(c[0].label, "Found by Search Console on 20 Oct 2026", "the date for Search Console");
  eq(c[2].label, "Not in Semrush", "an absent chip carries no date");
  const o = chips(renderToStaticMarkup(React.createElement(ToolChips, { gsc: "none", inAhrefs: true, inSemrush: false, ahrefsAsOf: "2026-01-02" })));
  eq(o[1].label, "Found by Ahrefs on 2 Jan 2026", "an explicit *AsOf wins over the page's day");
}

// --- tokens, not palette colours --------------------------------------------------------------------------------------------------
{
  const badges = readFileSync(new URL("../src/views/backlinks/badges.tsx", import.meta.url), "utf8");
  eq(scanSource("src/views/backlinks/badges.tsx", badges), {}, "badges.tsx has no design-system break (no palette colour, no off-scale text)");
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  const tw = readFileSync(new URL("../tailwind.config.js", import.meta.url), "utf8");
  for (const t of ["gsc", "ahrefs", "semrush", "mangools", "dataforseo"]) {
    assert(css.includes(`--tool-${t}:`) && css.includes(`--tool-${t}-soft:`), `index.css defines --tool-${t} and its soft tint`);
    assert(tw.includes(`--tool-${t})`) && tw.includes(`--tool-${t}-soft)`), `tailwind.config.js maps tool.${t}`);
    assert(badges.includes(`bg-tool-${t}-soft text-tool-${t}`), `badges.tsx uses the ${t} token classes`);
  }
}

// --- the page names all five tools ------------------------------------------------------------------------------------------------
{
  const page = readFileSync(new URL("../src/views/Backlinks.tsx", import.meta.url), "utf8");
  const dialog = readFileSync(new URL("../src/views/backlinks/ImportBacklinksDialog.tsx", import.meta.url), "utf8");
  assert(/Search Console, Ahrefs, Semrush, Mangools and DataForSEO/.test(page), "the page subtitle names all five tools");
  assert(/Search Console, Ahrefs, Semrush or Mangools link exports/.test(dialog) && /DataForSEO links come in by API/.test(dialog), "the import dialog header names Mangools and DataForSEO");
  assert(!/Ahrefs and Semrush/.test(page + dialog), "no 'Ahrefs and Semrush' left in the page or the dialog");
  const imports = readFileSync(new URL("../src/components/BacklinkImports.tsx", import.meta.url), "utf8");
  assert(!/under Keys and tokens/.test(imports) && /Imports → Keys and tokens → API connections/.test(imports), "the key hint names the real place");
  const cols = readFileSync(new URL("../src/views/backlinks/columns.tsx", import.meta.url), "utf8");
  const filters = readFileSync(new URL("../src/views/backlinks/filterFields.ts", import.meta.url), "utf8");
  // The Spam column's words come from the one spam engine (src/lib/spam/engine.ts SPAM_REASON_SHORT), which says "Flagged by the API".
  const engine = readFileSync(new URL("../src/lib/spam/engine.ts", import.meta.url), "utf8");
  assert(!/Ahrefs spam flag/.test(cols + filters) && /SPAM_REASON_SHORT/.test(cols) && /ahrefs: "Flagged by the API"/.test(engine) && /Flagged by the API/.test(filters), "'Ahrefs spam flag' is now 'Flagged by the API'");
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall tool-chip checks passed");
