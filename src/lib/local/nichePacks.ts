// ---------------------------------------------------------------------------
// Niche synonym packs (round-6 Local rebuild, Part 2) — a canned library of
// {service name -> synonyms} groups per industry, so a client's auto-derived
// service pages (deriveServices.ts) get a real, rich synonym list instead of
// just their own bare slug the moment RankLens has crawled their site — zero
// manual setup, the operator edits from here rather than starting blank.
//
// Pure, dependency-free — see matchPlace.ts's own note: loaded directly by
// plain Node from the MCP.
// ---------------------------------------------------------------------------

export interface NicheService {
  name: string;
  synonyms: string[];
}

export interface NichePack {
  key: string;
  label: string;
  services: NicheService[];
}

const AUTO: NichePack = {
  key: "auto",
  label: "Auto detailing / tint / PPF",
  services: [
    { name: "PPF", synonyms: ["ppf", "clear bra", "paint protection film", "paint protection"] },
    { name: "Window tint", synonyms: ["tint", "tinting", "window tint", "window tinting", "window film", "auto tint", "3m window film"] },
    { name: "Ceramic coating", synonyms: ["ceramic coating", "ceramic coatings", "coating", "ceramic"] },
    { name: "Detailing", synonyms: ["detailing", "detail", "auto detailing", "car detailing", "interior detailing", "exterior detailing"] },
    { name: "Marine detailing", synonyms: ["marine detailing", "boat detailing", "boat cleaning", "boat wash", "boat wax"] },
    { name: "RV detailing", synonyms: ["rv detailing", "rv cleaning", "rv wash"] },
    { name: "Aviation detailing", synonyms: ["aviation detailing", "aircraft detailing", "jet detailing", "aircraft cleaning", "corporate aircraft management"] },
    { name: "Fleet detailing", synonyms: ["fleet detailing", "fleet washing", "commercial fleet"] },
    { name: "Paint correction", synonyms: ["paint correction", "swirl removal", "swirl mark removal", "scratch removal", "paint correction service"] },
  ],
};

const TATTOO: NichePack = {
  key: "tattoo",
  label: "Tattoo studio",
  services: [
    { name: "Fine line", synonyms: ["fine line", "fine line tattoo"] },
    { name: "Japanese traditional", synonyms: ["japanese traditional", "japanese tattoo", "irezumi"] },
    { name: "Black and gray", synonyms: ["black and gray", "black and grey", "black & gray"] },
    { name: "Cover-up", synonyms: ["cover up", "cover-up", "tattoo cover up"] },
    { name: "Portrait", synonyms: ["portrait", "portrait tattoo"] },
    { name: "Sleeve", synonyms: ["sleeve", "sleeve tattoo", "full sleeve", "half sleeve"] },
    { name: "Religious", synonyms: ["religious tattoo", "religious"] },
    { name: "Cultural", synonyms: ["cultural tattoo", "cultural"] },
    { name: "Custom lettering", synonyms: ["custom lettering", "lettering", "script tattoo"] },
    { name: "Greek mythology", synonyms: ["greek mythology", "stoic", "stoicism", "greek mythology tattoo"] },
  ],
};

export const NICHE_PACKS: NichePack[] = [AUTO, TATTOO];

function words(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Which pack best fits this client, scored by how many of a pack's synonym
 * WORDS turn up in its own site-page URLs or top query terms — not an exact
 * phrase match (a slug rarely spells a synonym out verbatim), just word
 * overlap. Returns undefined below a small floor rather than guessing wrong:
 * an unmatched niche gets services with no synonym enrichment (deriveServices.ts's
 * own slug-only fallback), never another niche's unrelated vocabulary.
 */
export function pickNichePack(
  sitePages: readonly { url: string }[],
  queryRows: readonly { query: string; impressions: number }[],
): NichePack | undefined {
  const corpus = new Set<string>();
  for (const p of sitePages) {
    try {
      for (const seg of new URL(p.url).pathname.split("/").filter(Boolean)) for (const w of seg.split("-")) if (w) corpus.add(w.toLowerCase());
    } catch {
      /* not a parseable URL — skip */
    }
  }
  // Only the query text itself matters here (not impressions) — a niche's
  // vocabulary either shows up in what people type or it doesn't.
  for (const r of queryRows) for (const w of words(r.query)) corpus.add(w);

  let best: NichePack | undefined;
  let bestScore = 0;
  for (const pack of NICHE_PACKS) {
    let score = 0;
    for (const svc of pack.services) for (const syn of svc.synonyms) if (words(syn).every((w) => corpus.has(w))) score++;
    if (score > bestScore) {
      bestScore = score;
      best = pack;
    }
  }
  return bestScore >= 2 ? best : undefined;
}
