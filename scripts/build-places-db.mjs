#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Builds server/data/places.sqlite from the US Census Bureau's Gazetteer
// files (Places + County Subdivisions) — a real, public-domain US places
// list for the Local grid's place matching (src/lib/local/matchPlace.ts).
//
// Not part of the request path: run by hand, rarely (only when Census
// publishes a new vintage — once a year, around September). The output is a
// checked-in build artifact, a few MB, not regenerated per deploy.
//
// Usage:
//   node scripts/build-places-db.mjs <raw-dir> [out-file]
//
// <raw-dir> holds the unzipped, pipe-delimited .txt files exactly as Census
// publishes them (https://www2.census.gov/geo/docs/maps-data/data/gazetteer/<year>_Gazetteer/):
//   <year>_Gaz_place_national.txt
//   <year>_Gaz_cousubs_national.txt
// [out-file] defaults to server/data/places.sqlite.
//
// The 2026 vintage (verified against the real files, 2026-09-29) is
// PIPE-delimited with a header row — USPS|GEOID|GEOIDFQ|ANSICODE|NAME|LSAD|
// FUNCSTAT|ALAND|AWATER|ALAND_SQMI|AWATER_SQMI|INTPTLAT|INTPTLONG for places
// (cousubs the same minus LSAD). Columns are read by header name, not
// position, so a vintage that reorders or adds columns still parses.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";

const [, , rawDirArg, outArg] = process.argv;
if (!rawDirArg) {
  console.error("Usage: node scripts/build-places-db.mjs <raw-dir> [out-file]");
  process.exit(1);
}
const rawDir = path.resolve(rawDirArg);
const outFile = path.resolve(outArg || "server/data/places.sqlite");

function findFile(dir, pattern) {
  const names = fs.readdirSync(dir).filter((n) => pattern.test(n));
  if (names.length === 0) return null;
  // Newest vintage first, if more than one happens to be present.
  names.sort().reverse();
  return path.join(dir, names[0]);
}

const placeFile = findFile(rawDir, /_Gaz_place_national\.txt$/i);
const cousubFile = findFile(rawDir, /_Gaz_cousubs_national\.txt$/i);
if (!placeFile) {
  console.error(`No *_Gaz_place_national.txt found in ${rawDir}`);
  process.exit(1);
}

/** Parse a pipe-delimited Gazetteer file into {header index -> value} row objects. */
function readGaz(file) {
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  const header = lines[0].split("|").map((h) => h.trim());
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split("|");
    if (cols.length < header.length) continue; // a stray blank/short line
    rows.push({ get: (col) => (idx[col] === undefined ? undefined : cols[idx[col]]?.trim()) });
  }
  return rows;
}

// Same normalization src/lib/local/matchPlace.ts's tokenizeForPlaceMatch()
// uses for a query — the gazetteer's keys and a query's matched spans MUST
// tokenize identically, or a real place would never be found. Keep in sync.
function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

function titleCaseWord(w) {
  return w.length <= 3 && w === w.toUpperCase() ? w : w[0]?.toUpperCase() + w.slice(1).toLowerCase();
}

/** "Naples city" -> "Naples". Only strips a KNOWN place-type suffix; anything else is left as-is (a small, mostly Puerto-Rico-specific miss, not a break). */
const PLACE_SUFFIXES = ["CDP", "city", "town", "village", "borough", "municipality"];
const COUSUB_SUFFIXES = ["township", "town", "city", "village", "borough", "barrio-pueblo", "barrio", "plantation"];
// Census County Divisions, precincts, numbered districts, unorganized
// territory: real Census geography, not names anyone searches for. Skipped
// entirely rather than ingested as junk "place" rows.
const COUSUB_SKIP_LAST_WORDS = new Set(["CCD", "precinct", "district", "UT", "subarea", "government", "corporation", "reservation"]);

function stripSuffix(rawName, suffixes) {
  const words = rawName.trim().split(/\s+/);
  for (const suf of suffixes) {
    const sufWords = suf.split(/\s+/);
    const tail = words.slice(-sufWords.length).join(" ");
    if (tail.toLowerCase() === suf.toLowerCase()) return words.slice(0, -sufWords.length).join(" ").trim();
  }
  return rawName.trim();
}

function isNumeric(s) {
  return /^\d+$/.test(s);
}

const out = new Map(); // `${name_norm}|${state}` -> { name, name_norm, state, kind, lat, lon }

function ingest(file, kind, suffixes, { skipLastWords } = {}) {
  if (!file) return 0;
  const rows = readGaz(file);
  let kept = 0;
  for (const row of rows) {
    const state = (row.get("USPS") || "").toUpperCase();
    const rawName = row.get("NAME") || "";
    if (!state || !rawName) continue;
    const lastWord = rawName.trim().split(/\s+/).pop();
    if (skipLastWords && (skipLastWords.has(lastWord) || isNumeric(lastWord))) continue;
    const display = stripSuffix(rawName, suffixes)
      .split(/\s+/)
      .map(titleCaseWord)
      .join(" ");
    if (!display) continue;
    const nameNorm = normalizeName(display);
    if (!nameNorm) continue;
    const key = `${nameNorm}|${state}`;
    if (out.has(key)) continue; // a place and a cousub naming the same town — first (place) wins
    const lat = Number(row.get("INTPTLAT"));
    const lon = Number(row.get("INTPTLONG"));
    out.set(key, { name: display, name_norm: nameNorm, state, kind, lat: Number.isFinite(lat) ? lat : null, lon: Number.isFinite(lon) ? lon : null });
    kept++;
  }
  return kept;
}

const placeCount = ingest(placeFile, "place", PLACE_SUFFIXES);
const cousubCount = ingest(cousubFile, "cousub", COUSUB_SUFFIXES, { skipLastWords: COUSUB_SKIP_LAST_WORDS });
console.log(`read ${placeCount} places from ${path.basename(placeFile)}`);
if (cousubFile) console.log(`read ${cousubCount} new (non-duplicate, non-statistical) county subdivisions from ${path.basename(cousubFile)}`);
console.log(`${out.size} total rows`);

const { DatabaseSync } = await import("node:sqlite");
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.rmSync(outFile, { force: true });
const db = new DatabaseSync(outFile);
db.exec(`
  CREATE TABLE place (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    name_norm TEXT NOT NULL,
    state TEXT NOT NULL,
    kind TEXT NOT NULL,
    lat REAL,
    lon REAL
  );
  CREATE INDEX idx_place_norm ON place(name_norm);
  CREATE INDEX idx_place_state ON place(state);
`);
const insert = db.prepare("INSERT INTO place (name, name_norm, state, kind, lat, lon) VALUES (?, ?, ?, ?, ?, ?)");
db.exec("BEGIN");
for (const p of out.values()) insert.run(p.name, p.name_norm, p.state, p.kind, p.lat, p.lon);
db.exec("COMMIT");
db.close();

console.log(`wrote ${outFile} (${Math.round(fs.statSync(outFile).size / 1024)} KB)`);
