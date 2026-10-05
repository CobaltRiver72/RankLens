// ---------------------------------------------------------------------------
// Which service a search is about — Window Tint, PPF, Ceramic Coating… — for
// grouping keywords across clients (mcp/tools/fleetKeywords.mjs).
//
// First match wins, and the order matters: "ceramic tint" and "xpel prime"
// are window tint, not ceramic coating or PPF; "boat detailing" is Boat & RV,
// not Detailing; "windshield tint" is tint, "windshield replacement" glass.
// A search that names none of these is "Other" (often a brand or a question).
//
// Pure.
// ---------------------------------------------------------------------------

export const SERVICE_CATEGORIES = [
  "Window Tint",
  "PPF / Clear Bra",
  "Ceramic Coating",
  "Paint Correction",
  "Vinyl Wrap",
  "Boat & RV",
  "Detailing",
  "Auto Glass",
  "Car Audio & Electronics",
  "Dent Repair",
  "Tattoo",
  "Aesthetics",
  "Other",
] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

const RULES: [ServiceCategory, RegExp][] = [
  ["Tattoo", /\btattoo|\bpiercing|\btattoo removal/],
  ["Aesthetics", /\bbotox|\bfillers?\b|\bfacial|\bmed ?spa|\baesthetic|\blaser hair|\bmicroneedl|\bdermal|\blip flip|\bskin ?care|\bwrinkle/],
  ["Window Tint", /\btint|\bwindow film|\bsolar film|\bheat rejection|\bxpel prime|\bllumar|\b3m (crystalline|color stable|ceramic ir)|\bceramic (window )?film|\bwindow (shade|shading)|\bprivacy film|\bfrosted film/],
  ["PPF / Clear Bra", /\bppf\b|\bpaint protection film|\bclear ?bra|\bxpel\b|\bstek\b|\bsuntek\b|\bself.?healing film|\bclear film|\bpaint protection\b|\brock chip (film|protection)|\bwindshield (protection|shield)/],
  ["Auto Glass", /\bwindshield|\bauto glass|\bcar glass|\bglass (repair|replacement)|\bwindscreen|\bwindow (repair|replacement)|\bchip repair|\bcrack repair/],
  ["Car Audio & Electronics", /\bcar audio|\bstereo|\bspeakers?\b|\bsubwoofer|\bamplifier|\bremote start|\bdash ?cam|\bcarplay|\bbackup camera|\bradar detector|\bcar alarm|\bhead unit/],
  ["Dent Repair", /\bdent\b|\bdents\b|\bpaintless|\bpdr\b|\bhail (damage|repair)/],
  ["Ceramic Coating", /\bceramic (coat|pro)|\bcoatings?\b|\bgraphene|\bglass coat|\bnano coat|\bgtechniq|\bgyeon|\bigl\b|\bsio2/],
  ["Paint Correction", /\bpaint correction|\bpolish|\bbuff(ing)?\b|\bswirl|\bscratch (removal|repair)|\bcompound(ing)?\b|\bpaint restoration|\boxidation/],
  ["Vinyl Wrap", /\bwraps?\b|\bwrapping|\bvinyl|\bchrome delete|\bcolor change|\bdecals?\b|\bgraphics\b|\bde.?chrome/],
  ["Boat & RV", /\bboat|\bmarine|\byacht|\brv\b|\bmotorhome|\bcamper|\baviation|\baircraft|\bairplane|\bjet ?ski|\bpontoon/],
  ["Detailing", /\bdetail|\bcar wash|\bauto spa|\bhand wash|\binterior clean|\bcar clean|\bauto clean|\bheadlight restor|\bupholstery|\bodor removal|\bwax\b|\bwaxing/],
];

export function serviceCategory(query: string): ServiceCategory {
  const q = ` ${String(query).toLowerCase()} `;
  for (const [cat, re] of RULES) if (re.test(q)) return cat;
  return "Other";
}
