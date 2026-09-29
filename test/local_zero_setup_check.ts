// Standalone check against the REAL Census gazetteer (server/data/places.sqlite,
// not a hand-built fixture) of the exact false positives round-5 production
// testing found on SFSC, plus the state-inference and auto-service-area
// rules that came with the fix.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_zero_setup_check.ts
//
// SFSC had NO business address, NO ServicePage rows, and NO curated place
// list on file at all — "zero setup" is the common case across the 38 real
// clients this was tested against, not the exception. With the nationwide-
// unambiguous fallback alone, ordinary English words that also happen to be
// tiny Census places stole real demand: "paint protection film naples, fl"
// lost 627 impressions to Protection, KS; "marine detailing estero fl" lost
// 503 to Marine, IL; "how much is car detailing" became a city called How,
// WI; plus Jet OK, Standard IL, Range OH, Drain OR, Between GA, Marks MS,
// Commercial NJ, Sun LA, House NM, Springs NY, Will IL, Winter WI, Spray OR,
// Dash ND, Shade PA, Island KY, Armour SD, and Myers, MO instead of Fort
// Myers, FL.
import { buildLocalGrid, type LocalGridInput } from "../src/lib/local/grid";
import { deriveServiceAreaPlaces } from "../src/lib/local/ourPages";
import { inferClientState } from "../src/lib/local/inferState";
import { LOCAL_MODIFIER_WORDS } from "../src/lib/local/modifiers";
import { openPlacesStore } from "../server/placesStore.mjs";
import type { GazetteerPlace } from "../src/lib/local/matchPlace";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

async function main() {
  const store = await openPlacesStore("server/data/places.sqlite");
  const gazetteer = new Map<string, GazetteerPlace[]>();
  for (const p of store.all() as { name: string; name_norm: string; state: string }[]) {
    const entry = { name: p.name, state: p.state };
    const list = gazetteer.get(p.name_norm);
    if (list) list.push(entry);
    else gazetteer.set(p.name_norm, [entry]);
  }
  store.close();

  // SFSC, as production testing found it: no address, no ServicePage rows —
  // but its site really does have location pages (this is what should let
  // clientState and the service area resolve without any manual setup).
  const sitePages = [
    { url: "https://sofreshsocleandetailers.com/area-we-serve/estero-fl/", kind: "location" },
    { url: "https://sofreshsocleandetailers.com/area-we-serve/naples-fl/", kind: "location" },
    { url: "https://sofreshsocleandetailers.com/area-we-serve/bonita-springs-fl/", kind: "location" },
    { url: "https://sofreshsocleandetailers.com/area-we-serve/fort-myers-fl/", kind: "location" },
    { url: "https://sofreshsocleandetailers.com/area-we-serve/marco-island-fl/", kind: "location" },
    // Deliberately NO page for Tampa Bay — SFSC doesn't serve there, and the
    // report's point is that real demand for a place with no page of its own
    // must stay flagged "outside service area", not get silently promoted.
  ];

  console.log("rule 5: clientState infers to FL from the client's own city-page URLs");
  {
    const state = inferClientState(sitePages, [], gazetteer, new Set(), LOCAL_MODIFIER_WORDS);
    assert(state === "FL", `expected FL, got ${state}`);
  }

  console.log("rule 5 (fallback): with no city pages either, clientState infers from where the client's own demand clusters");
  {
    const rows = [
      { query: "estero ceramic coating", impressions: 100 },
      { query: "ceramic coating naples, fl", impressions: 50 },
    ];
    const state = inferClientState([], rows, gazetteer, new Set(["ceramic", "coating"]), LOCAL_MODIFIER_WORDS);
    assert(state === "FL", `expected FL from impression-weighted fallback, got ${state}`);
  }

  console.log("rule 6: Naples, Estero, Bonita Springs, Fort Myers, Marco Island are auto in the service area; Tampa Bay stays outside");
  {
    const places = deriveServiceAreaPlaces(sitePages, gazetteer, "FL");
    const names = places.map((p) => p.name);
    for (const expected of ["Estero", "Naples", "Bonita Springs", "Fort Myers", "Marco Island"]) {
      assert(names.includes(expected), `${expected} is auto-derived from a city page, got ${JSON.stringify(names)}`);
    }
    assert(!names.includes("Safety Harbor"), "Safety Harbor (Tampa Bay, no page for it) is not auto-derived from anything");
  }

  // The full pipeline, zero setup: no ServicePage rows (-> everything buckets
  // to "Other", which is real and expected — Prompt 6 fixes that separately),
  // no business address, no localPlaces — only real GSC query data and the
  // site's own city pages.
  const currentWindow: LocalGridInput[] = [
    { query: "paint protection film naples, fl", clicks: 5, impressions: 627, position: 4 },
    { query: "marine detailing estero fl", clicks: 4, impressions: 503, position: 5 },
    { query: "how much is car detailing", clicks: 1, impressions: 190, position: 8 },
    { query: "boat detailing in ft myers", clicks: 2, impressions: 259, position: 6 },
    { query: "estero ceramic coating", clicks: 3, impressions: 100, position: 6 },
    { query: "naples ceramic coating", clicks: 3, impressions: 90, position: 4 },
    { query: "bonita springs detailing", clicks: 2, impressions: 80, position: 7 },
    { query: "marco island ceramic coating", clicks: 2, impressions: 70, position: 5 },
    // Tampa Bay: real demand SFSC does not serve, and has no page for.
    { query: "ceramic coating safety harbor fl", clicks: 1, impressions: 20, position: 12 },
  ];
  const clientState = inferClientState(sitePages, currentWindow, gazetteer, new Set(["ceramic", "coating", "detailing"]), LOCAL_MODIFIER_WORDS);
  const curatedPlaces = deriveServiceAreaPlaces(sitePages, gazetteer, clientState);
  const report = buildLocalGrid(currentWindow, [], [], [], {
    curatedPlaces,
    gazetteer,
    clientState,
    services: [],
    competitorMatcher: () => false,
    brandMatcher: () => false,
  });

  console.log("acceptance: no cell named after a common word masquerading as a place");
  {
    const badNames = ["Protection", "Marine", "How", "Jet", "Standard", "Range", "Between", "Drain", "Marks", "Commercial", "Sun", "House", "Springs", "Will", "Winter", "Spray", "Dash", "Shade", "Island", "Armour", "Myers"];
    const cellPlaces = report.cells.map((c) => c.place);
    const outsidePlaces = report.outsideServiceArea.map((o) => o.place);
    for (const bad of badNames) {
      assert(!cellPlaces.includes(bad), `no cell named ${bad} (cells: ${JSON.stringify(cellPlaces)})`);
      assert(!outsidePlaces.includes(bad), `no outsideServiceArea entry named ${bad}`);
    }
  }

  console.log("acceptance: the real places count under the right name, in the service area");
  {
    const byPlace = new Map(report.cells.map((c) => [c.place, c]));
    const naples = byPlace.get("Naples");
    assert(!!naples && naples.demand.impressions === 627 + 90, `Naples = 627 + 90, got ${naples?.demand.impressions}`);
    assert(naples?.isOutsideServiceArea === false, "Naples is IN the service area (it has a city page)");
    const estero = byPlace.get("Estero");
    assert(!!estero && estero.demand.impressions === 503 + 100, `Estero = 503 + 100, got ${estero?.demand.impressions}`);
    assert(estero?.isOutsideServiceArea === false, "Estero is IN the service area");
    const fortMyers = byPlace.get("Fort Myers");
    assert(!!fortMyers && fortMyers.demand.impressions === 259, `Fort Myers = 259 (from 'ft myers'), got ${fortMyers?.demand.impressions}`);
    const bonitaSprings = byPlace.get("Bonita Springs");
    assert(!!bonitaSprings && bonitaSprings.demand.impressions === 80, "Bonita Springs counts, and does not collide with the 'Springs' stopword");
    const marco = byPlace.get("Marco Island");
    assert(!!marco && marco.demand.impressions === 70, "Marco Island counts, and does not collide with the 'Island' stopword");
    const safetyHarbor = byPlace.get("Safety Harbor");
    assert(!!safetyHarbor && safetyHarbor.demand.impressions === 20, "Safety Harbor (Tampa Bay) is real, counted demand");
    assert(safetyHarbor?.isOutsideServiceArea === true, "…but stays flagged OUTSIDE the service area — no page for it, real demand still visible, not silently promoted");
  }

  console.log("acceptance: 'how much is car detailing' finds no place at all (not even a spurious one)");
  {
    // report.outsideServiceArea is a place-level ROLLUP of cells already
    // marked isOutsideServiceArea=true in report.cells, not a separate
    // bucket — summing both here would double-count Safety Harbor.
    const total = currentWindow.reduce((s, r) => s + r.impressions, 0);
    const counted = report.cells.reduce((s, c) => s + c.demand.impressions, 0);
    assert(total - counted === 190, `the only uncounted impressions are 'how much is car detailing' (190), got ${total - counted} uncounted`);
  }

  if (failures) {
    console.error(`\n${failures} failure(s).`);
    process.exit(1);
  } else {
    console.log("\nall good.");
  }
}

void main();
