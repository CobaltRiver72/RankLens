// ---------------------------------------------------------------------------
// Which of the client's real pages (db.sitePage) is "the" page for a
// place×service cell — the join the Local grid needs between its own cells
// and the site's actual inventory, for the "our page" field and the
// wrong-page/demand-no-page flags.
//
// Reuses learnPrefixes() (src/lib/schema/pageKinds.ts), the same
// location-page-prefix learning placesForProject() already uses, rather than
// re-deriving it. Pure — usable from the app and, once its inputs are
// fetched over HTTP, from the MCP.
// ---------------------------------------------------------------------------

// Relative — see matchPlace.ts's own note: this module is loaded directly by
// plain Node from the MCP, which does not resolve "@/..." aliases.
import { learnPrefixes } from "../schema/pageKinds.ts";
import type { LocalService } from "./enrichLocal.ts";
import type { OurPageInfo } from "./grid.ts";

export interface OurPagesSitePage {
  url: string;
  kind?: string;
}

function pathSegments(url: string): string[] {
  try {
    return new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return [];
  }
}

function matchService(text: string, services: readonly LocalService[]): string | undefined {
  const norm = text.replace(/-/g, " ").toLowerCase();
  let best: string | undefined;
  let bestLen = 0;
  for (const s of services) {
    for (const syn of s.synonyms) {
      if (syn.length > bestLen && norm.includes(syn.toLowerCase())) {
        bestLen = syn.length;
        best = s.name;
      }
    }
  }
  return best;
}

/**
 * A location HUB page with no trailing service segment ("/estero/") is
 * deliberately never an OurPageInfo entry — it isn't the right page for any
 * ONE service, which is exactly why Google showing it for a service query is
 * a real wrong-page flag (acceptance criterion 4's Estero-hub case), not a
 * false positive from this function guessing too eagerly.
 */
export function deriveOurPages(
  sitePages: readonly OurPagesSitePage[],
  services: readonly LocalService[],
  places: readonly { name: string; region: string }[],
): OurPageInfo[] {
  const prefixes = learnPrefixes(sitePages.map((p) => p.url));
  const placeByNorm = new Map(places.map((p) => [p.name.toLowerCase(), p]));
  const out: OurPageInfo[] = [];

  for (const page of sitePages) {
    const segs = pathSegments(page.url);
    if (!segs.length) continue;

    if (page.kind === "location" && prefixes.location) {
      const at = segs.indexOf(prefixes.location);
      const placeSeg = at >= 0 ? segs[at + 1] : undefined;
      const serviceSeg = at >= 0 ? segs[at + 2] : undefined;
      if (!placeSeg || !serviceSeg) continue;
      const place = placeByNorm.get(placeSeg.replace(/-/g, " ").toLowerCase());
      const service = matchService(serviceSeg, services);
      if (place && service) out.push({ service, place: place.name, region: place.region, url: page.url });
      continue;
    }

    if (page.kind === "service") {
      const service = matchService(segs[segs.length - 1] ?? "", services);
      if (service) out.push({ service, url: page.url }); // place-less: the canonical page
    }
  }
  return out;
}
