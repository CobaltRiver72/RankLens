// ---------------------------------------------------------------------------
// The client's own place on Google Maps for a keyword (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 4): read from the latest map
// check (Map pack top 10, which reads Google Maps up to 100 deep), "#14" or "not in the top 100", and how it moved since the map
// check before. The 3-pack position on the Google results page is a different number (the organic check's local pack).
//
// The listing is matched as the profile comparison and the Local Finder do (competitorsView.mapsPositionOf): the shop's own Google
// listing id (the confirmed pin's cid) first, then the website's domain, then a confident name match (the Google Business name,
// the client's name).
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import { mapsPositionOf } from "../market/competitorsView.ts";
import type { RankedItem } from "./competitors.ts";
import { clientCid } from "../client/listingId.ts";

export interface MapsIdentity {
  domain: string;
  names: string[];
  cid: string | null;
}

/** Who the client is on Google Maps: its domain, its business names and its confirmed listing id. */
export function mapsIdentity(
  project: { name?: string; business?: { gmbName?: string; legalName?: string; hasMap?: string | null } | null; homePoint?: { cid?: string | null; confirmedAt?: number | null } | null },
  domain: string | null | undefined,
): MapsIdentity {
  const names = [project.business?.gmbName, project.business?.legalName, project.name].filter((n): n is string => !!n && !!n.trim());
  const cid = project.homePoint?.confirmedAt ? clientCid(project) : null;
  return { domain: domain ?? "", names: [...new Set(names)], cid };
}

export interface MapsRead {
  /** 1–100, or null: not in the businesses read. */
  position: number | null;
  /** The same in the map check before (undefined: there was none). */
  previous: number | null | undefined;
  /** Places moved since the check before: positive = up. Null when either side has no position or there is no check before. */
  moved: number | null;
  /** How many businesses the check read ("not in the top 100"). */
  depth: number;
  checkedAt: number;
}

interface MapsCheckLike {
  items: readonly RankedItem[];
  depth: number;
  checkedAt: number;
  previous?: { items: readonly RankedItem[]; depth?: number } | null;
}

/** The client's place in a keyword's latest map check, and its move since the one before. Null without a map check. */
export function mapsPositionRead(check: MapsCheckLike | null | undefined, id: MapsIdentity): MapsRead | null {
  if (!check) return null;
  const can = !!id.domain || !!id.cid;
  const position = can ? mapsPositionOf(check.items, id.domain, id.names, "maps", id.cid) : null;
  const previous = check.previous ? (can ? mapsPositionOf(check.previous.items, id.domain, id.names, "maps", id.cid) : null) : undefined;
  const moved = position != null && previous != null ? previous - position : null;
  return { position, previous, moved, depth: check.depth, checkedAt: check.checkedAt };
}

/** "#14", or "not in the top 100". */
export const mapsPositionText = (r: MapsRead) => (r.position != null ? `#${r.position}` : `not in the top ${r.depth}`);
