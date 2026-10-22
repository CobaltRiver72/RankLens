// Saved screen filters that hold one client's own text stay with that client (src/store/clientFilters.ts). On 2026-10-15
// SoFloSuds's page address showed in 808 Shine's Backlinks → Links to a page: the filter was shared by every client.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/client_filters_check.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { PER_CLIENT_FILTERS, clientFilterKey } from "../src/store/clientFilters";

const ok = (m: string) => console.log(`  ✓ ${m}`);
for (const k of ["keywords", "pages", "backlinksPage", "backlinksDomains", "backlinksSpam", "backlinksLinks"]) assert.ok(PER_CLIENT_FILTERS.has(k), k);
assert.equal(clientFilterKey("backlinksPage", "sofl"), "backlinksPage@sofl");
assert.notEqual(clientFilterKey("backlinksPage", "sofl"), clientFilterKey("backlinksPage", "808"), "two clients never share a page address");
assert.equal(clientFilterKey("backlinks", "808"), "backlinks", "which tab is open follows the operator");
assert.equal(clientFilterKey("backlinksPage", null), "backlinksPage");
ok("a client's page address, domain and link searches are kept per client; tabs and switches are not");

// The guard: every saved filter key a screen writes is either per client, or on the list of preferences below. A new key that holds
// a client's own text must be added to PER_CLIENT_FILTERS, or here once it is checked to hold preferences only.
const PREFERENCES = new Set(["backlinks", "backlinksAnchors", "cannibalisation", "marketplace", "difficulty", "backlinksShowSpam"]); // difficulty: the owner's pick of source (DataForSEO or Ahrefs), no client text; backlinksShowSpam: the one Show spam switch, on or off
const files = fs.readdirSync("src", { recursive: true }).map(String).filter((f) => /\.(tsx?|mjs)$/.test(f)).map((f) => `src/${f}`);
const keys = new Set<string>();
for (const f of files) {
  const s = fs.readFileSync(f, "utf8");
  for (const m of s.matchAll(/setFilter\(\s*"([^"]+)"/g)) keys.add(m[1]);
  for (const m of s.matchAll(/(?:FILTER_KEY|_FILTER)\s*=\s*"([a-zA-Z]+)"/g)) keys.add(m[1]);
  // Backlinks → Domains picks its key by mode: one per tab.
  for (const m of s.matchAll(/filterKey\s*=\s*[^;\n]*\?\s*"([a-zA-Z]+)"\s*:\s*"([a-zA-Z]+)"/g)) (keys.add(m[1]), keys.add(m[2]));
  for (const m of s.matchAll(/useTableFilters\([^,]+,\s*"([^"]+)"/g)) keys.add(m[1]);
}
const unknown = [...keys].filter((k) => !PER_CLIENT_FILTERS.has(k) && !PREFERENCES.has(k));
assert.deepEqual(unknown, [], `saved filters not classed as per-client or preference: ${unknown.join(", ")}`);
ok(`every saved filter a screen writes is classed (${keys.size} keys): a new one that holds a client's text can't slip through`);
console.log("client filter checks passed");
