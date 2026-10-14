// SERP Tracker's service headings (src/lib/rank/keywordService.ts): which of the client's services a tracked keyword sits under, and
// which keyword is the service's main one. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/keyword_service_check.ts
import assert from "node:assert/strict";
import { keywordServiceOf, serviceOrder } from "../src/lib/rank/keywordService";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const nvs = [
  { name: "Car Window Tinting", core: true, mainKeyword: "window tinting wilmington nc" },
  { name: "Ceramic Coating", core: true, mainKeyword: "ceramic coating wilmington nc", keywords: ["ceramic coating wilmington nc"] },
  { name: "PPF", core: true, mainKeyword: "ppf wilmington nc" },
  { name: "Detailing" },
];
const of = (query: string, tags?: string[]) => keywordServiceOf({ query, location: "Wilmington, NC", tags }, nvs);

assert.deepEqual(of("ceramic coating wilmington nc"), { service: "Ceramic Coating", main: true });
assert.deepEqual(of("Ceramic Coating Wilmington NC"), { service: "Ceramic Coating", main: true }, "case and spaces don't matter");
ok("a service that names the keyword owns it, and its main keyword is marked");

assert.deepEqual(of("tint wilmington nc"), { service: "Car Window Tinting", main: false });
assert.deepEqual(of("window tinting near me"), { service: "Car Window Tinting", main: false });
assert.deepEqual(of("clear bra wilmington"), { service: "PPF", main: false });
assert.deepEqual(of("window tinting wilmington nc"), { service: "Car Window Tinting", main: true });
ok("otherwise Market's service rules match it to the client's service of that kind (tint → Car Window Tinting, clear bra → PPF)");

assert.deepEqual(of("ppf near me", ["main"]), { service: "PPF", main: true });
ok("a keyword tagged \"main\" is a main keyword too");

assert.deepEqual(keywordServiceOf({ query: "boat detailing wilmington" }, []), { service: "Boat detailing", main: false });
assert.deepEqual(of("car wash wilmington"), { service: "Other", main: false });
ok("a known kind with no client service keeps its own label; anything else is Other");

const order = serviceOrder(nvs);
assert.ok(order("Car Window Tinting") < order("Detailing") && order("PPF") < order("Detailing"), "core services first");
assert.ok(order("Ceramic Coating") < order("PPF"), "then by name");
assert.ok(order("Boat detailing") < order("Other"), "a label with no client service after the client's, Other last");
ok("headings: core services first, by name, Other last");

console.log("keyword service checks passed");
