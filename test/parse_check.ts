// Standalone check of the real detection/coercion/enrichment code paths.
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { detectTable } from "../src/lib/import/detect";
import { classifyHeader, coerceInt, coercePosition, coerceDate } from "../src/lib/import/normalize";
import { enrichQuery, makeBrandMatcher } from "../src/lib/engine/enrich";

function parse(path: string): string[][] {
  const text = readFileSync(path, "utf8");
  return (Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy" }).data as string[][]);
}
function findHeaderRow(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    if (rows[i].filter((c) => classifyHeader(String(c)) !== null).length >= 2) return i;
  }
  return 0;
}

const isBranded = makeBrandMatcher(["acme", "acmeplumbing"]);

function checkQueries(path: string) {
  const rows = parse(path);
  const h = findHeaderRow(rows);
  const { type, columns } = detectTable(rows[h], path);
  console.log(`\n${path}\n  detected: ${type}, columns:`, columns);
  const body = rows.slice(h + 1);
  let n = 0;
  const samples: string[] = [];
  for (const r of body) {
    const q = String(r[columns!.dimension]).trim();
    if (!q) continue;
    const clicks = coerceInt(r[columns!.clicks]);
    const impr = coerceInt(r[columns!.impressions]);
    const pos = coercePosition(r[columns!.position]);
    const ctr = impr ? clicks / impr : 0;
    const branded = isBranded(q);
    const e = enrichQuery(q, branded);
    n++;
    if (n <= 6)
      samples.push(
        `    ${q.padEnd(34)} clk=${String(clicks).padStart(4)} impr=${String(impr).padStart(5)} ctr=${(ctr * 100).toFixed(1)}% pos=${pos.toFixed(1)} | ${branded ? "BRAND " : ""}${e.intent}${e.geo ? " geo=" + e.geo : ""}${e.modifier ? " mod=" + e.modifier : ""}`,
      );
  }
  console.log(`  rows: ${n}`);
  console.log(samples.join("\n"));
}

function checkDates(path: string) {
  const rows = parse(path);
  const h = findHeaderRow(rows);
  const { type, columns } = detectTable(rows[h], path);
  const body = rows.slice(h + 1).filter((r) => r[columns!.dimension]);
  const first = body[0];
  console.log(`\n${path}\n  detected: ${type}, rows: ${body.length}, first date: ${coerceDate(first[columns!.dimension])}`);
}

checkQueries("sample-data/2024-04_Queries.csv");
checkQueries("sample-data/2024-05_Queries.csv");
checkDates("sample-data/2024-04_Dates.csv");
checkQueries("sample-data/2024-04_Pages.csv"); // exercises page detection too
