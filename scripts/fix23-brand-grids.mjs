// FIX 23: which map grid keywords the report would class as the shop's OWN name (and so never draw). Read-only; spends nothing.
// Usage: node scripts/fix23-brand-grids.mjs projects.json   (or: ... < projects.json)
// Run with tsx's loader if your node cannot import .ts: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx scripts/fix23-brand-grids.mjs projects.json
// The JSON is an array of projects: { name, aliases?: string[], domain?, business?: { name, legalName, gmbName, alternateNames }, cities?: string[],
//   gridKeywords?: string[] }. A project record as the vault holds it also works: its scheduled keywords (mapGrid.scheduled / weekly) are read when gridKeywords is absent.
import { readFileSync } from "node:fs";
import { brandGrid, brandNamesOf } from "../src/lib/report/gridRules.ts";
import { gridSchedule } from "../src/lib/grid/schedule.ts";

const file = process.argv[2];
const projects = JSON.parse(readFileSync(file ?? 0, "utf8"));
let total = 0;
for (const p of Array.isArray(projects) ? projects : [projects]) {
  const names = brandNamesOf({ name: p.name, domain: p.domain, business: p.business, brandTerms: p.brandTerms, aiAliases: { client: p.aliases ?? p.aiAliases?.client ?? [] } });
  const keywords = p.gridKeywords ?? gridSchedule(p.mapGrid).map((g) => g.keyword);
  const brand = keywords.filter((k) => brandGrid(k, names, p.cities ?? []));
  if (!brand.length) continue;
  total += brand.length;
  console.log(`${p.name ?? "(unnamed)"}  [names: ${names.join(" | ")}]`);
  for (const k of brand) console.log(`  BRAND  ${k}`);
}
console.log(`${total} brand grid keyword(s) in ${Array.isArray(projects) ? projects.length : 1} project(s).`);
