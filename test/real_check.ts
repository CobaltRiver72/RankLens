import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { detectTable } from "../src/lib/import/detect";
import { classifyHeader, coerceInt, coerceCtr, coercePosition } from "../src/lib/import/normalize";
import { enrichQuery, makeBrandMatcher, deriveBrandTerms } from "../src/lib/engine/enrich";

const DIR = "/tmp/gsc_real";
const parse = (f: string) => Papa.parse<string[]>(readFileSync(`${DIR}/${f}`, "utf8"), { header: false, skipEmptyLines: "greedy" }).data as string[][];
const findHeader = (rows: string[][]) => { for (let i=0;i<Math.min(8,rows.length);i++) if (rows[i].filter(c=>classifyHeader(String(c))).length>=2) return i; return 0; };

console.log("=== DETECTION (filename + header) ===");
for (const f of ["Chart.csv","Queries.csv","Pages.csv","Countries.csv","Devices.csv","Search appearance.csv","Filters.csv"]) {
  const rows = parse(f); const h = findHeader(rows);
  const { type } = detectTable(rows[h], f);
  console.log(`  ${f.padEnd(24)} -> ${type}`);
}

console.log("\n=== BRAND DERIVATION ===");
const brandTerms = deriveBrandTerms("So Fresh So Clean Detailers", "sofreshsocleandetailers.com");
console.log("  derived brand terms:", brandTerms);
const isBrand = makeBrandMatcher(brandTerms);

console.log("\n=== QUERIES sample (real) ===");
const q = parse("Queries.csv"); const qh = findHeader(q); const body = q.slice(qh+1);
let branded=0, intentCounts:Record<string,number>={};
for (const r of body) {
  const query = String(r[0]).trim(); if(!query) continue;
  const b = isBrand(query); if(b) branded++;
  const e = enrichQuery(query, b);
  intentCounts[e.intent]=(intentCounts[e.intent]||0)+1;
}
console.log(`  total queries: ${body.length}, flagged branded: ${branded}`);
console.log("  intent distribution:", intentCounts);
console.log("  first 8 enriched:");
for (const r of body.slice(0,8)) {
  const query=String(r[0]).trim(); const b=isBrand(query); const e=enrichQuery(query,b);
  console.log(`    ${query.padEnd(40)} clk=${coerceInt(r[1])} ctr=${(coerceCtr(r[3])*100).toFixed(1)}% pos=${coercePosition(r[4]).toFixed(1)} | ${b?"BRAND ":""}${e.intent}${e.geo?" geo="+e.geo:""}${e.modifier?" mod="+e.modifier:""}`);
}

console.log("\n=== PAGES: UTM / host fragmentation ===");
const p = parse("Pages.csv"); const ph=findHeader(p); const pb=p.slice(ph+1).filter(r=>r[0]);
const withUtm = pb.filter(r=>/[?&]utm_/.test(r[0])).length;
const hosts = new Set(pb.map(r=>{try{return new URL(r[0]).host}catch{return "?"}}));
console.log(`  total pages: ${pb.length}, with UTM params: ${withUtm}, distinct hosts: ${[...hosts].join(", ")}`);
