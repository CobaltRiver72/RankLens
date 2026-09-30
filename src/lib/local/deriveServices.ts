// ---------------------------------------------------------------------------
// Auto-deriving a client's Local services with zero manual setup (round-6
// Local rebuild, Part 2, point 1). Every real, service-looking page the crawl
// found becomes a service, named from its own URL slug (proposeServiceName —
// the same proposal src/lib/client/services.ts's manual Services screen
// already makes and lets the operator confirm), then enriched with a matching
// niche pack's full synonym list so "/ceramic-coating/" becomes the service
// "Ceramic coating" with every real phrasing a searcher uses, not just its
// own two-word slug.
//
// Pure, dependency-free — see matchPlace.ts's own note: loaded directly by
// plain Node from the MCP.
// ---------------------------------------------------------------------------

import { proposeServiceName } from "./serviceName.ts";
import type { LocalService } from "./enrichLocal.ts";
import type { NichePack } from "./nichePacks.ts";

export interface DeriveServicesSitePage {
  url: string;
  kind?: string;
}

function slugWords(name: string): string[] {
  return name.toLowerCase().split(/\s+/).filter(Boolean);
}

/** A niche service whose synonym's words are ALL present in this page's own slug — "paint-protection-film" matches PPF's "paint protection film" synonym, so the page becomes PPF with PPF's whole synonym list, not just its own three words. */
function matchNicheService(slug: string[], pack: NichePack | undefined): NicheService | undefined {
  if (!pack) return undefined;
  let best: NicheService | undefined;
  let bestLen = 0;
  for (const svc of pack.services) {
    for (const syn of svc.synonyms) {
      const synWords = slugWords(syn);
      if (synWords.length > bestLen && synWords.every((w) => slug.includes(w))) {
        bestLen = synWords.length;
        best = svc;
      }
    }
  }
  return best;
}

type NicheService = NichePack["services"][number];

/**
 * Every service the client's site actually has a page for, derived from the
 * crawl alone — no ServicePage row required. A manually-confirmed ServicePage
 * always wins on a name collision (merged by the caller, same pattern as
 * ourPages.ts's curated/auto place merge) — this only fills in what nobody
 * has typed yet.
 */
export function deriveServicesFromPages(sitePages: readonly DeriveServicesSitePage[], pack: NichePack | undefined): LocalService[] {
  const out = new Map<string, LocalService>(); // name (lowercase) -> service
  for (const page of sitePages) {
    if (page.kind !== "service" && page.kind !== "serviceshub") continue;
    const proposed = proposeServiceName(page.url);
    if (!proposed) continue;
    const slug = slugWords(proposed);
    const niche = matchNicheService(slug, pack);
    const svc: LocalService = niche ? { name: niche.name, synonyms: niche.synonyms } : { name: proposed, synonyms: [proposed.toLowerCase()] };
    const key = svc.name.toLowerCase();
    if (!out.has(key)) out.set(key, svc);
  }
  return [...out.values()];
}
