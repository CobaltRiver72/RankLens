// Localised exports (#39): the Devices table in es/it/pt ("Dispositivo" contains "pos"), Dutch headers, and the search type line
// of Filters.csv in the export's language.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/import_locale_check.ts
import assert from "node:assert/strict";
import { classifyHeader, isSearchTypeKey } from "../src/lib/import/normalize";

assert.equal(classifyHeader("Dispositivo"), "device", "es/it/pt Devices header");
assert.equal(classifyHeader("Posición"), "position");
assert.equal(classifyHeader("Posizione media"), "position");
assert.equal(classifyHeader("Apparaat"), "device", "Dutch Devices header");
assert.equal(classifyHeader("Klikken"), "clicks", "Dutch clicks");
assert.equal(classifyHeader("Vertoningen"), "impressions", "Dutch impressions");
assert.equal(classifyHeader("Positie"), "position", "Dutch position");
assert.equal(classifyHeader("Device"), "device");
assert.equal(classifyHeader("Position"), "position");
for (const k of ["Search type", "Tipo de búsqueda", "Tipo di ricerca", "Tipo de pesquisa", "Suchtyp", "Type de recherche", "Zoektype"]) assert.ok(isSearchTypeKey(k), k);
assert.ok(!isSearchTypeKey("Date"), "other filter lines are not the search type");
console.log("  ✓ localised Devices, Dutch headers and the search type line are read");
