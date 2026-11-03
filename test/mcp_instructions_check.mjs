// The MCP server's standing instructions (mcp/instructions.mjs): every tool they name exists, and every Search Console tool they say
// to pass `start: <firstDay>` to does take a start. So a session told "read everything stored" can actually do it.
// Run: node test/mcp_instructions_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SERVER_INSTRUCTIONS } from "../mcp/instructions.mjs";

const files = ["mcp/server.mjs", ...fs.readdirSync("mcp/tools").filter((f) => f.endsWith(".mjs")).map((f) => path.join("mcp/tools", f))];
const src = files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
// Each tool's registration, up to the next one: its name and its schema.
const blocks = new Map();
const re = /registerTool\(\s*"([a-z_]+)"/g;
const hits = [...src.matchAll(re)];
hits.forEach((m, i) => blocks.set(m[1], src.slice(m.index, hits[i + 1]?.index ?? src.length)));
// Tools registered through a helper (gscControl's breakdown(name, …)): the helper's own registration is their schema.
const helper = src.match(/const breakdown = \(name[\s\S]*?\n  breakdown\(/)?.[0] ?? "";
for (const m of src.matchAll(/\bbreakdown\("([a-z_]+)"/g)) blocks.set(m[1], helper);

const named = [...new Set([...SERVER_INSTRUCTIONS.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)].map((m) => m[1]))].filter((n) => !["dry_run"].includes(n))
  // The PR / link-article editor's block types and edit operations: values Claude passes in `blocks` / `edits`, not tool names.
  .filter((n) => !["gbp_map", "pull_quote", "author_bio", "set_link", "remove_link", "set_image"].includes(n));
const missing = named.filter((n) => !blocks.has(n));
assert.deepEqual(missing, [], `the instructions name tools that do not exist: ${missing.join(", ")}`);
console.log(`  ✓ all ${named.length} tools the instructions name exist`);

const gscLine = SERVER_INSTRUCTIONS.split("\n").find((l) => l.includes("start: <firstDay>"));
const gscTools = [...gscLine.matchAll(/\b([a-z]+(?:_[a-z]+)*)\b(?=[,.]| and)/g)].map((m) => m[1]).filter((n) => blocks.has(n));
assert.ok(gscTools.length >= 10, `found ${gscTools.length}`);
const noStart = gscTools.filter((n) => !/\.\.\.RANGE|\bstart:/.test(blocks.get(n)));
assert.deepEqual(noStart, [], `told to pass start, but they take none: ${noStart.join(", ")}`);
console.log(`  ✓ the ${gscTools.length} Search Console tools it sends a start date to all take one`);
assert.match(fs.readFileSync("mcp/tools/gscControl.mjs", "utf8").match(/function rowFor[\s\S]*?\n}/)?.[0] ?? "", /firstDay/, "gsc_status's rows give the first stored day");
assert.match(SERVER_INSTRUCTIONS, /cost first|dryRun/);
console.log("  ✓ gsc_status gives firstDay; the spend and dry-run rules are there\nmcp instructions checks passed");
