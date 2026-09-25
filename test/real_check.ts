// A Search Console export as it comes out of GSC's "Export → CSV" (the seven
// files of the ZIP), end to end through detection, number parsing and keyword
// enrichment.
//
// This used to read a real client's export from /tmp/gsc_real and print what it
// found, asserting nothing — so it "failed" on every machine without that folder
// and could not catch a regression on the one that had it. The export is now a
// small synthetic one, committed under test/fixtures/gsc_export (the sample
// client, not a real one), and every line is a check.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/real_check.ts
import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { classifyHeader, coerceInt, coerceCtr, coercePosition } from "../src/lib/import/normalize";
import { enrichQuery, makeBrandMatcher, deriveBrandTerms } from "../src/lib/engine/enrich";
import type { InputFile, ParsedImport, WorkerResponse } from "../src/lib/worker/messages";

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

const DIR = new URL("./fixtures/gsc_export/", import.meta.url);
const parse = (f: string) =>
  Papa.parse<string[]>(readFileSync(new URL(f, DIR), "utf8"), { header: false, skipEmptyLines: "greedy" }).data as string[][];
const findHeader = (rows: string[][]) => {
  for (let i = 0; i < Math.min(8, rows.length); i++) if (rows[i].filter((c) => classifyHeader(String(c))).length >= 2) return i;
  return 0;
};

// The app's own parse worker, run in-process: detection, the Filters.csv
// special case, URL normalising — the real pipeline, not a copy of it.
const g = globalThis as Record<string, unknown>;
const posted: WorkerResponse[] = [];
g.self = globalThis;
g.postMessage = (m: WorkerResponse) => posted.push(m);
await import("../src/lib/worker/parse.worker");
const onmessage = g.onmessage as (e: { data: unknown }) => Promise<void>;
async function parseExport(names: string[], normalizeUrls = true): Promise<ParsedImport> {
  posted.length = 0;
  const files: InputFile[] = names.map((name) => {
    const b = readFileSync(new URL(name, DIR));
    return { name, buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer };
  });
  await onmessage({ data: { type: "parse", files, brandTerms: ["acme"], cities: [], services: [], normalizeUrls } });
  const end = posted.find((m) => m.type === "done" || m.type === "error");
  if (!end || end.type !== "done") throw new Error(`worker did not finish: ${JSON.stringify(end)}`);
  return end.result;
}

console.log("\n[1] the whole export through the app's parse worker");
const ALL = ["Chart.csv", "Queries.csv", "Pages.csv", "Countries.csv", "Devices.csv", "Search appearance.csv", "Filters.csv"];
const parsed = await parseExport(ALL);
const typeOf = Object.fromEntries(parsed.detected.map((d) => [d.fileName, d.type]));
eq(
  typeOf,
  {
    "Chart.csv": "dates",
    "Queries.csv": "queries",
    "Pages.csv": "pages",
    "Countries.csv": "countries",
    "Devices.csv": "devices",
    "Search appearance.csv": "unknown",
    "Filters.csv": "unknown",
  },
  "each file is recognised for what it is; Search appearance and Filters are not taken for data",
);
eq(parsed.meta.searchType, "Web", "Filters.csv's search type is read as metadata");
eq(parsed.meta.filters, ["Search type: Web", "Date: Last 28 days"], "…and every filter line is kept (\"Date, Last 28 days\" is not mistaken for a header)");
eq(
  { queries: parsed.queries.length, dates: parsed.dates.length, countries: parsed.countries.length, devices: parsed.devices.length },
  { queries: 7, dates: 3, countries: 2, devices: 3 },
  "every data row is imported",
);
eq(parsed.pages.length, 4, "four pages as exported");
const merged = await parseExport(["Pages.csv"], true);
assert(
  merged.pages.every((pg) => !/[?&]utm_/.test(pg.page)) && merged.pages.every((pg) => !pg.page.includes("://www.")),
  "with URL normalising on (the default), tracking parameters and www. are stripped",
);
const raw = await parseExport(["Pages.csv"], false);
assert(raw.pages.some((pg) => /[?&]utm_/.test(pg.page)), "…and with it off, the pages are kept exactly as exported");

console.log("\n[2] numbers as GSC writes them");
eq(coerceInt("1,034"), 1034, 'a thousands separator: "1,034" → 1034');
eq(coerceCtr("3.53%"), 0.0353, 'a percentage CTR: "3.53%" → 0.0353');
eq(coerceCtr("0.1%"), 0.001, 'a small one: "0.1%" → 0.001');
eq(coercePosition("11.2"), 11.2, 'position: "11.2" → 11.2');
const q = parse("Queries.csv");
const body = q.slice(findHeader(q) + 1).filter((r) => String(r[0]).trim());
eq(body.length, 7, "every query row is read, the quoted one with a comma inside included");
eq(
  body.find((r) => r[0] === "drain cleaning, same day")?.[1],
  "3",
  "a quoted query containing a comma keeps its columns",
);

console.log("\n[3] brand, intent, city and modifier");
const brandTerms = deriveBrandTerms("Acme Plumbing", "acmeplumbing.com");
eq(brandTerms, ["acmeplumbing", "acme"], "brand terms are derived from the client name and domain");
const isBrand = makeBrandMatcher(brandTerms);
const enriched = Object.fromEntries(
  body.map((r) => {
    const query = String(r[0]).trim();
    const e = enrichQuery(query, isBrand(query));
    return [query, { branded: isBrand(query), intent: e.intent, geo: e.geo ?? null, modifier: e.modifier ?? null }];
  }),
);
eq(enriched["acme plumbing"], { branded: true, intent: "navigational", geo: null, modifier: null }, "the brand name is branded and navigational");
eq(enriched["acme plumbing austin"].branded, true, "…and so is the brand with a city");
eq(enriched["emergency plumber near me"], { branded: false, intent: "local", geo: "near me", modifier: "near me" }, '"near me" is local');
eq(enriched["water heater repair austin tx"].geo, "austin, tx", 'a city with its state code ("austin tx") is recognised');
eq(enriched["how to fix a leaky faucet"].intent, "informational", "a how-to is informational");
eq(enriched["drain cleaning, same day"].modifier, "same day", 'the "same day" modifier is picked up');
eq(enriched["cost to replace water heater"].modifier, "cost", 'and "cost"');
eq(body.filter((r) => isBrand(String(r[0]))).length, 2, "exactly the two brand queries are flagged branded");

console.log("\n[4] pages: tracking parameters and host variants");
const p = parse("Pages.csv");
const pages = p.slice(findHeader(p) + 1).filter((r) => r[0]);
eq(pages.filter((r) => /[?&]utm_/.test(r[0])).length, 1, "the page carrying utm_ parameters is found");
eq(
  [...new Set(pages.map((r) => new URL(r[0]).host))].sort(),
  ["acmeplumbing.com", "www.acmeplumbing.com"],
  "both host spellings (with and without www) are present, for the importer's URL normalising to merge",
);

console.log(failures === 0 ? "\nall export checks passed" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
