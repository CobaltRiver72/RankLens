// Standalone check of src/lib/local/grid.ts's buildLocalGrid() against a
// hand-built fixture modeled on the round-5 report's real SFSC numbers.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/local_grid_check.ts
//
// Reproduces acceptance criteria 1, 2, 3, 4, 6, 7 from the round-5 spec
// (criterion 5 — branding/competitor — is test/local_competitor_check.ts).
// The fixture's two Estero-ceramic-coating queries mirror the report exactly:
// "ceramic coating estero fl" (17 impr) already worked under the OLD,
// end-anchored-only engine; "estero ceramic coating" (49 impr) did not
// because the place isn't at the end. Criterion 2 says the fixed total should
// be ~66 = 49 + 17 — this fixture is built to prove that arithmetic, not just
// assert a round number.
import { buildLocalGrid, type LocalGridInput, type OurPageInfo } from "../src/lib/local/grid";
import type { QueryPageInput } from "../src/lib/rank/cannibalisation";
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

const SITE = "https://sofreshsocleandetailers.com";

// --- fixture: SFSC's curated place list (3 cities with real pages) ---------
const curatedPlaces = [
  { name: "Estero", region: "FL" },
  { name: "Bonita Springs", region: "FL" },
  { name: "Fort Myers", region: "FL" },
];

// Naples is deliberately NOT curated — SFSC gets real demand there but has no
// dedicated page yet, exactly the "demand, no page" / "outside service area"
// case criteria 1 and 7 exercise. Recognized via the gazetteer + rule (a):
// Naples is in FL, the client's own state.
const gazetteer = new Map<string, GazetteerPlace[]>([
  ["naples", [{ name: "Naples", state: "FL", population: 20114 }]],
  ["estero", [{ name: "Estero", state: "FL", population: 38365 }]],
]);

const services = [
  { name: "Ceramic coating", synonyms: ["ceramic coating", "ceramic"] },
  { name: "PPF", synonyms: ["ppf", "clear bra", "paint protection film", "paint protection"] },
  { name: "Window tint", synonyms: ["window tint", "window tinting", "tint", "tinting"] },
  { name: "Detailing", synonyms: ["detailing", "detail", "auto detailing", "car detailing"] },
];

const enrichOpts = {
  curatedPlaces,
  gazetteer,
  clientState: "FL",
  services,
  competitorMatcher: () => false,
  brandMatcher: () => false,
};

// --- fixture: the client's 9 city+service pages, plus one canonical (place-
// less) Ceramic coating page for Implicit Local to be checked against -------
const ourPages: OurPageInfo[] = [
  { service: "Ceramic coating", place: "Estero", region: "FL", url: `${SITE}/estero/ceramic-coating/` },
  { service: "PPF", place: "Estero", region: "FL", url: `${SITE}/estero/ppf/` },
  { service: "Window tint", place: "Estero", region: "FL", url: `${SITE}/estero/window-tint/` },
  { service: "Ceramic coating", place: "Bonita Springs", region: "FL", url: `${SITE}/bonita-springs/ceramic-coating/` },
  { service: "PPF", place: "Bonita Springs", region: "FL", url: `${SITE}/bonita-springs/ppf/` },
  { service: "Window tint", place: "Bonita Springs", region: "FL", url: `${SITE}/bonita-springs/window-tint/` },
  { service: "Ceramic coating", place: "Fort Myers", region: "FL", url: `${SITE}/fort-myers/ceramic-coating/` },
  { service: "PPF", place: "Fort Myers", region: "FL", url: `${SITE}/fort-myers/ppf/` },
  { service: "Window tint", place: "Fort Myers", region: "FL", url: `${SITE}/fort-myers/window-tint/` },
  { service: "Ceramic coating", url: `${SITE}/ceramic-coating/` }, // canonical, place-less
];

// --- fixture: the current window's queries, modeled on the report's real numbers ---
const row = (query: string, impressions: number, position: number, clicks = Math.round(impressions * 0.05)): LocalGridInput => ({
  query,
  impressions,
  clicks,
  position,
});

const currentWindow: LocalGridInput[] = [
  // Estero × Ceramic coating: 17 (old engine already found this) + 49 (newly recognized) = 66.
  row("ceramic coating estero fl", 17, 5),
  row("estero ceramic coating", 49, 6),
  // Estero × Window tint: 0 -> 21 (was entirely dropped before: no trailing state).
  row("window tinting estero", 21, 8),
  // Naples (not curated, no page): several services, all newly recognized.
  row("naples ceramic coating", 68, 4),
  row("ceramic coating naples florida", 13, 5),
  row("auto detailing naples", 48, 7),
  row("car detailing naples", 27, 10),
  row("window tinting naples", 33, 9),
  // Bonita Springs × PPF: the three synonyms roll into one cell.
  row("ppf bonita springs fl", 20, 6),
  row("clear bra bonita springs fl", 10, 8),
  // Implicit local × Ceramic coating: "near me" family, never a named place.
  row("ceramic coating near me", 40, 3),
  row("car ceramic coating near me", 15, 4),
];

// query×page rows: everything ranks on its own right page EXCEPT the two
// "near me" queries, which Google shows the Estero hub for instead of the
// canonical Ceramic coating page — criterion 4's wrong-page case.
const queryPageRows: QueryPageInput[] = [
  { query: "ceramic coating estero fl", page: `${SITE}/estero/ceramic-coating/`, impressions: 17, clicks: 1, position: 5 },
  { query: "estero ceramic coating", page: `${SITE}/estero/ceramic-coating/`, impressions: 49, clicks: 2, position: 6 },
  { query: "window tinting estero", page: `${SITE}/estero/window-tint/`, impressions: 21, clicks: 1, position: 8 },
  { query: "ppf bonita springs fl", page: `${SITE}/bonita-springs/ppf/`, impressions: 20, clicks: 1, position: 6 },
  { query: "clear bra bonita springs fl", page: `${SITE}/bonita-springs/ppf/`, impressions: 10, clicks: 1, position: 8 },
  { query: "ceramic coating near me", page: `${SITE}/estero/`, impressions: 40, clicks: 3, position: 3 },
  { query: "car ceramic coating near me", page: `${SITE}/estero/`, impressions: 15, clicks: 1, position: 4 },
];

const report = buildLocalGrid(currentWindow, [], queryPageRows, ourPages, enrichOpts);
const cell = (place: string, service: string) => report.cells.find((c) => c.place === place && c.service === service);

console.log("acceptance criterion 2: Estero totals are the fix, not a rewrite");
{
  const c = cell("Estero", "Ceramic coating");
  assert(!!c, "Estero × Ceramic coating exists");
  assert(c!.demand.impressions === 66, `Estero × Ceramic coating = 66 (49 + 17), got ${c!.demand.impressions}`);
  const t = cell("Estero", "Window tint");
  assert(!!t, "Estero × Window tint exists");
  assert(t!.demand.impressions === 21, `Estero × Window tint = 21, got ${t!.demand.impressions}`);
}

console.log("acceptance criterion 3: PPF synonyms roll into one cell per place");
{
  const c = cell("Bonita Springs", "PPF");
  assert(!!c, "Bonita Springs × PPF exists");
  assert(c!.demand.impressions === 30, `'ppf' (20) + 'clear bra' (10) = 30 in one cell, got ${c!.demand.impressions}`);
  assert(c!.queries.count === 2, `two distinct query spellings in one cell, got ${c!.queries.count}`);
}

console.log("acceptance criterion 1: previously-missing queries land in the right cell");
{
  const naplesCeramic = cell("Naples", "Ceramic coating");
  assert(!!naplesCeramic, "Naples × Ceramic coating exists (was entirely dropped before)");
  assert(naplesCeramic!.demand.impressions === 68 + 13, `'naples ceramic coating' + 'ceramic coating naples florida' = 81, got ${naplesCeramic!.demand.impressions}`);
  const naplesDetailing = cell("Naples", "Detailing");
  assert(!!naplesDetailing && naplesDetailing.demand.impressions === 48 + 27, "Naples × Detailing = 75 (auto detailing + car detailing)");
}

console.log("acceptance criterion 4: 'near me' queries are Implicit local, and the wrong page is flagged");
{
  const c = cell("Implicit local", "Ceramic coating");
  assert(!!c, "Implicit local × Ceramic coating exists");
  assert(c!.isImplicitLocal, "flagged as implicit local");
  assert(c!.demand.impressions === 55, `40 + 15 = 55, got ${c!.demand.impressions}`);
  assert(c!.rankingPage?.url === `${SITE}/estero/`, `Google shows the Estero hub, got ${c!.rankingPage?.url}`);
  assert(c!.ourPage?.url === `${SITE}/ceramic-coating/`, "our page is the canonical Ceramic coating page");
  assert(c!.ourPage?.matches === false, "our page does NOT match what Google actually shows");
  assert(c!.flags.some((f) => f.kind === "wrong-page"), "wrong-page flag is present");
}

console.log("acceptance criterion 6: all 9 SFSC city+service pages show as 'Our page', demand visible even at zero");
{
  const expected: [string, string][] = [
    ["Estero", "Ceramic coating"], ["Estero", "PPF"], ["Estero", "Window tint"],
    ["Bonita Springs", "Ceramic coating"], ["Bonita Springs", "PPF"], ["Bonita Springs", "Window tint"],
    ["Fort Myers", "Ceramic coating"], ["Fort Myers", "PPF"], ["Fort Myers", "Window tint"],
  ];
  for (const [place, service] of expected) {
    const c = cell(place, service);
    assert(!!c, `${place} × ${service} exists as a cell`);
    assert(!!c!.ourPage, `${place} × ${service} shows 'Our page'`);
  }
  const zeroDemand = cell("Fort Myers", "Window tint"); // no query fixture for this one — real zero, not absence
  assert(zeroDemand!.demand.impressions === 0, "a page with genuinely no search demand still shows 0, not a missing row");
  assert(zeroDemand!.flags.some((f) => f.kind === "page-no-demand"), "…and is flagged page-no-demand");
}

console.log("Naples has real demand and no page — flagged, and NOT silently dropped as 'outside service area'");
{
  const c = cell("Naples", "Ceramic coating");
  assert(c!.isOutsideServiceArea, "marked outside the curated service area");
  assert(c!.flags.some((f) => f.kind === "demand-no-page"), "still gets demand-no-page — it's real, actionable demand");
  assert(report.outsideServiceArea.some((o) => o.place === "Naples"), "Naples also appears in the outsideServiceArea rollup");
}

console.log("acceptance criterion 7: Local's Naples total matches an independent sum within 5%");
{
  const independentTotal = currentWindow.filter((r) => r.query.toLowerCase().includes("naples")).reduce((s, r) => s + r.impressions, 0);
  const gridTotal = report.cells.filter((c) => c.place === "Naples").reduce((s, c) => s + c.demand.impressions, 0);
  const diff = Math.abs(gridTotal - independentTotal) / independentTotal;
  assert(diff <= 0.05, `grid Naples total ${gridTotal} vs. independent sum ${independentTotal} (${(diff * 100).toFixed(1)}% off)`);
}

console.log("competitor/branded queries never count as demand (spot-check against grid.ts, full coverage in local_competitor_check.ts)");
{
  const withCompetitor = buildLocalGrid(
    [...currentWindow, row("competitor business naples fl", 999, 1)],
    [],
    queryPageRows,
    ourPages,
    { ...enrichOpts, competitorMatcher: (q: string) => q.includes("competitor business") },
  );
  const naplesCeramicTotal = withCompetitor.cells.filter((c) => c.place === "Naples").reduce((s, c) => s + c.demand.impressions, 0);
  assert(naplesCeramicTotal === 189, `a competitor-tagged 999-impression query never inflates Naples' total, got ${naplesCeramicTotal}`);
}

if (failures) {
  console.error(`\n${failures} failure(s).`);
  process.exit(1);
} else {
  console.log("\nall good.");
}
