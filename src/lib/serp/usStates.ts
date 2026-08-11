// ---------------------------------------------------------------------------
// US state-level DataForSEO locations — verified directly against DataForSEO's
// own published Google locations dataset (locations_serp_google_2026_08_06.csv,
// linked from docs.dataforseo.com/v3/serp/google/locations/), filtered to
// country_iso_code=US, location_type=State. All 50 states + DC, 51 rows.
//
// Hardcoded rather than fetched live: this is a small, stable list (DataForSEO
// location_codes for existing regions don't change) and a wrong code here
// would silently mistarget a SERP check — worth pinning to values checked
// against the real dataset instead of re-deriving them at runtime.
// ---------------------------------------------------------------------------

export interface UsStateLocation {
  code: number;
  name: string; // bare state name, e.g. "Pennsylvania"
  /** Full DataForSEO location_name string, e.g. "Pennsylvania,United States". */
  locationName: string;
}

export const US_STATES: UsStateLocation[] = [
  { code: 21133, name: "Alabama", locationName: "Alabama,United States" },
  { code: 21132, name: "Alaska", locationName: "Alaska,United States" },
  { code: 21136, name: "Arizona", locationName: "Arizona,United States" },
  { code: 21135, name: "Arkansas", locationName: "Arkansas,United States" },
  { code: 21137, name: "California", locationName: "California,United States" },
  { code: 21138, name: "Colorado", locationName: "Colorado,United States" },
  { code: 21139, name: "Connecticut", locationName: "Connecticut,United States" },
  { code: 21141, name: "Delaware", locationName: "Delaware,United States" },
  { code: 21140, name: "District of Columbia", locationName: "District of Columbia,United States" },
  { code: 21142, name: "Florida", locationName: "Florida,United States" },
  { code: 21143, name: "Georgia", locationName: "Georgia,United States" },
  { code: 21144, name: "Hawaii", locationName: "Hawaii,United States" },
  { code: 21146, name: "Idaho", locationName: "Idaho,United States" },
  { code: 21147, name: "Illinois", locationName: "Illinois,United States" },
  { code: 21148, name: "Indiana", locationName: "Indiana,United States" },
  { code: 21145, name: "Iowa", locationName: "Iowa,United States" },
  { code: 21149, name: "Kansas", locationName: "Kansas,United States" },
  { code: 21150, name: "Kentucky", locationName: "Kentucky,United States" },
  { code: 21151, name: "Louisiana", locationName: "Louisiana,United States" },
  { code: 21154, name: "Maine", locationName: "Maine,United States" },
  { code: 21153, name: "Maryland", locationName: "Maryland,United States" },
  { code: 21152, name: "Massachusetts", locationName: "Massachusetts,United States" },
  { code: 21155, name: "Michigan", locationName: "Michigan,United States" },
  { code: 21156, name: "Minnesota", locationName: "Minnesota,United States" },
  { code: 21158, name: "Mississippi", locationName: "Mississippi,United States" },
  { code: 21157, name: "Missouri", locationName: "Missouri,United States" },
  { code: 21159, name: "Montana", locationName: "Montana,United States" },
  { code: 21162, name: "Nebraska", locationName: "Nebraska,United States" },
  { code: 21166, name: "Nevada", locationName: "Nevada,United States" },
  { code: 21163, name: "New Hampshire", locationName: "New Hampshire,United States" },
  { code: 21164, name: "New Jersey", locationName: "New Jersey,United States" },
  { code: 21165, name: "New Mexico", locationName: "New Mexico,United States" },
  { code: 21167, name: "New York", locationName: "New York,United States" },
  { code: 21160, name: "North Carolina", locationName: "North Carolina,United States" },
  { code: 21161, name: "North Dakota", locationName: "North Dakota,United States" },
  { code: 21168, name: "Ohio", locationName: "Ohio,United States" },
  { code: 21169, name: "Oklahoma", locationName: "Oklahoma,United States" },
  { code: 21170, name: "Oregon", locationName: "Oregon,United States" },
  { code: 21171, name: "Pennsylvania", locationName: "Pennsylvania,United States" },
  { code: 21172, name: "Rhode Island", locationName: "Rhode Island,United States" },
  { code: 21173, name: "South Carolina", locationName: "South Carolina,United States" },
  { code: 21174, name: "South Dakota", locationName: "South Dakota,United States" },
  { code: 21175, name: "Tennessee", locationName: "Tennessee,United States" },
  { code: 21176, name: "Texas", locationName: "Texas,United States" },
  { code: 21177, name: "Utah", locationName: "Utah,United States" },
  { code: 21179, name: "Vermont", locationName: "Vermont,United States" },
  { code: 21178, name: "Virginia", locationName: "Virginia,United States" },
  { code: 21180, name: "Washington", locationName: "Washington,United States" },
  { code: 21183, name: "West Virginia", locationName: "West Virginia,United States" },
  { code: 21182, name: "Wisconsin", locationName: "Wisconsin,United States" },
  { code: 21184, name: "Wyoming", locationName: "Wyoming,United States" },
];

/** DataForSEO location_code for Pennsylvania — the default this feature was built for. */
export const DEFAULT_STATE_CODE = 21171;

export function findUsState(code: number): UsStateLocation | undefined {
  return US_STATES.find((s) => s.code === code);
}
