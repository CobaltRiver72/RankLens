// ---------------------------------------------------------------------------
// What these businesses know about, as things the world already has names for.
//
// knowsAbout is the property that says a shop understands a subject, and it is
// worth far more when each entry points at an entity than when it is a bare
// string: "Window Tinting" is a phrase, while Q480324 is a thing every knowledge
// graph already holds an opinion about.
//
// EVERY QID HERE WAS VERIFIED BEFORE IT WAS WRITTEN DOWN, twice and
// independently — once to find it, once to argue against it. That is not
// ceremony. Publishing "this business knows about <X>" with the wrong entity is
// a false public claim on ~35 real sites, and the near-misses are genuinely
// inviting: `paint protection film` is a different product from `window film`,
// `polishing` is the generic process rather than the automotive service, and a
// naive search for "ceramic coating" surfaces a FRANCHISE COMPANY whose
// description happens to contain the phrase.
//
// WHICH IS WHY CERAMIC COATING IS ABSENT. It is the single most common service
// these shops sell and Wikidata has no entity for it — searched in English,
// German, Japanese, French, Spanish and Russian, where it exists only as patent
// titles and company names. A service with no concept simply carries no
// sameAs, exactly as it should. An absent link is a fact about the world;
// a wrong one is a lie about a client.
// ---------------------------------------------------------------------------

export interface ServiceConcept {
  /** Wikidata QID. The identity. */
  qid: string;
  /** The entity's own English label, not our name for the service. */
  label: string;
  /** English Wikipedia article, where one exists. */
  wikipedia?: string;
  /** Wikidata's one-line description, for the UI to show what was matched. */
  description: string;
  /** Lower-case fragments that mean this concept when they appear in a service
   *  name. Matched as substrings of a normalised name. */
  terms: string[];
}

/**
 * The catalogue. Ordered most specific first, because matching takes the first
 * hit and "paint protection film" must beat "paint".
 */
export const SERVICE_CONCEPTS: ServiceConcept[] = [
  {
    qid: "Q7124972",
    label: "Paint protection film",
    wikipedia: "https://en.wikipedia.org/wiki/Paint_protection_film",
    description: "A transparent, durable film applied to a vehicle's exterior to shield the paint.",
    terms: ["paint protection film", "clear bra", "ppf"],
  },
  {
    qid: "Q7202082",
    label: "Plastic headlight restoration",
    wikipedia: "https://en.wikipedia.org/wiki/Plastic_headlight_restoration",
    description: "Restoring discoloured plastic headlights back to clear.",
    terms: ["headlight restoration", "headlight restore"],
  },
  {
    qid: "Q39086411",
    label: "Vehicle vinyl wrap",
    wikipedia: "https://en.wikipedia.org/wiki/Vehicle_vinyl_wrap",
    description: "Vinyl covering applied over a vehicle's paint.",
    terms: ["vinyl wrap", "vehicle wrap", "car wrap", "colour change wrap", "color change wrap"],
  },
  {
    qid: "Q480324",
    label: "Window film",
    wikipedia: "https://en.wikipedia.org/wiki/Window_film",
    description: "Thin laminate film installed on glass surfaces.",
    terms: ["window tint", "window film", "tinting", "tint"],
  },
  {
    qid: "Q506095",
    label: "Car glass",
    wikipedia: "https://en.wikipedia.org/wiki/Vehicle_glass",
    description: "The windows of an automobile.",
    terms: ["windshield", "windscreen", "auto glass", "glass replacement", "glass repair"],
  },
  {
    qid: "Q1815128",
    label: "Vehicle audio",
    wikipedia: "https://en.wikipedia.org/wiki/Vehicle_audio",
    description: "Entertainment electronics in cars.",
    terms: ["car audio", "stereo", "speakers", "subwoofer", "sound system"],
  },
  {
    qid: "Q3478178",
    label: "Automobile upholstery",
    // No English Wikipedia article — the item's only sitelink is French. The
    // Wikidata link alone is still a real anchor; a fabricated English URL
    // would not be.
    description: "Vehicle interior upholstery.",
    terms: ["upholstery", "interior restoration", "seat repair", "leather repair"],
  },
  {
    qid: "Q7382552",
    label: "Rustproofing",
    wikipedia: "https://en.wikipedia.org/wiki/Rustproofing",
    description: "Preventing iron and steel from rusting.",
    terms: ["rustproofing", "rust proofing", "undercoating", "rust protection"],
  },
  {
    qid: "Q1047163",
    label: "Auto detailing",
    wikipedia: "https://en.wikipedia.org/wiki/Auto_detailing",
    description: "Cleaning, restoring and protecting a vehicle inside and out.",
    terms: ["detailing", "detail"],
  },
  {
    qid: "Q1054722",
    label: "Polishing",
    wikipedia: "https://en.wikipedia.org/wiki/Polishing",
    description: "Creating a smooth, shiny surface by rubbing or chemical treatment.",
    terms: ["paint correction", "polishing", "buffing", "swirl removal"],
  },
  {
    qid: "Q1139861",
    label: "Car wash",
    wikipedia: "https://en.wikipedia.org/wiki/Car_wash",
    description: "A facility for cleaning the exterior of motor vehicles.",
    terms: ["car wash", "hand wash", "wash and wax"],
  },
];

/**
 * The concept a service name is about, if any.
 *
 * A miss returns nothing and the service carries no sameAs — which is the right
 * answer for ceramic coating, the most-sold service in this vertical, because
 * no entity for it exists anywhere in Wikidata.
 */
export function conceptFor(serviceName: string): ServiceConcept | undefined {
  const n = String(serviceName ?? "").toLowerCase();
  if (!n.trim()) return undefined;
  return SERVICE_CONCEPTS.find((c) => c.terms.some((t) => n.includes(t)));
}

/** The concept as a schema.org Thing — what knowsAbout should hold. */
export function conceptThing(c: ServiceConcept): Record<string, unknown> {
  const sameAs = [c.wikipedia, `https://www.wikidata.org/wiki/${c.qid}`].filter(Boolean) as string[];
  return { "@type": "Thing", name: c.label, sameAs };
}
