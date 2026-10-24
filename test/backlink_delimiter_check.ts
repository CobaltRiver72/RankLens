// The importer reads the delimiter from the header line. An Ahrefs "UTF-16 for Excel" export is tab-separated and its titles and
// context are full of commas; Papa's own guess read it as comma-separated and the file came back "Unrecognized" (So Fresh So
// Clean, 2026-10-23).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlink_delimiter_check.ts
import assert from "node:assert/strict";
import Papa from "papaparse";
import { decodeSmart, headerDelimiter } from "../src/lib/backlinks/decode";
import { detectBacklinkTable } from "../src/lib/backlinks/detect";

const ok = (m: string) => console.log(`  ✓ ${m}`);

const header = ["Referring page title", "Referring page URL", "Domain rating", "Target URL", "Anchor", "Left context", "First seen", "Last seen"];
const rows = [
  ["Naples, FL: detailers, tint, PPF, and more", "https://news.example.com/a,b", "73", "https://www.client.com/", "Client, LLC", "best detailing, tint, and coating, in Naples", "2026-01-02", "2026-10-01"],
  ["Another, with, commas", "https://blog.example.org/post", "41", "https://www.client.com/ppf/", "ppf naples", "a, b, c, d, e, f", "2026-02-03", "2026-10-02"],
];
const tsv = [header, ...rows].map((r) => r.map((c) => `"${c}"`).join("\t")).join("\r\n");

// UTF-16LE with a BOM, as Ahrefs writes it.
const body = Buffer.from(tsv, "utf16le");
const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), body]);
const { text, encoding } = decodeSmart(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
assert.equal(encoding, "utf-16le");
assert.equal(headerDelimiter(text), "\t", "a tab header wins even when the data rows hold more commas");
const parsed = Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy", delimiter: headerDelimiter(text) });
assert.equal(parsed.errors.length, 0);
assert.deepEqual(parsed.data.map((r) => r.length), [8, 8, 8], "every row keeps its 8 columns");
const fmt = detectBacklinkTable(parsed.data[0], "client.com-backlinks-subdo_2026-10-23.csv");
assert.equal(fmt?.reportType, "ahrefs_backlinks");
ok("an Ahrefs UTF-16 tab export full of commas is read as tab-separated and recognised as Ahrefs Backlinks");

assert.equal(headerDelimiter('"Source url","Target url","Anchor"\n"a","b","c, d"'), ",");
assert.equal(headerDelimiter("Domain;Backlinks;First seen\nx.com;3;2026-01-01"), ";");
assert.equal(headerDelimiter("Links\nhttps://a.com/x\n"), "", "a one-column file (Search Console sample links) is left to Papa");
ok("comma, semicolon and one-column files keep working");

console.log("backlink delimiter checks passed");
