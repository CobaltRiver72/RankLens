// What the Keyword page reads out of the stored checks, in one place: each device's latest check, the client's own position in it, the 3-pack,
// the ads, the Maps position. The same functions the SERP Tracker row and the MCP use (checkOnDevice, positionOf, mapsPositionRead, lsaOf),
// so the page says the same numbers as the screens they come from.

import type { Project, TrackedKeyword } from "@/lib/db";
import { checkOnDevice, type MarketCheck } from "@/lib/market/client";
import { positionOf } from "@/lib/rank/competitors";
import { projectDomain } from "@/lib/projectDomain";
import { mapsIdentity, mapsPositionRead, type MapsRead } from "@/lib/rank/mapsPosition";
import { finderPositionOf } from "@/lib/market/competitorsView";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import type { SerpCheck, SerpResultItem } from "@/lib/serp/types";
import { lsaOf } from "@/lib/serp/lsa";
import { confirmedHome } from "@/lib/serp/point";
import { LEGACY_SERP_DEPTH } from "@/lib/serp/depth";
import { keywordDevices, type CheckDevice } from "@/lib/rank/schedule";
import { rosterKey } from "@/lib/rank/types";

export const DEVICES: readonly CheckDevice[] = ["desktop", "mobile"];
export const DEVICE_NAME: Record<CheckDevice, string> = { desktop: "Computer", mobile: "Phone" };

export interface GoogleNow {
  device: CheckDevice;
  /** Whether the keyword is checked on this device (its own or the client's setting). */
  checked: boolean;
  check: MarketCheck | null;
  /** The client's organic position in it (null: not in the results read). */
  position: number | null;
  /** The position in the check before, undefined when there was none. */
  previous: number | null | undefined;
  /** The client's place in Google's 3-pack in this check (null: not in it); `packShown`: a 3-pack was shown. */
  pack: number | null;
  packShown: boolean;
  lsa: ReturnType<typeof lsaOf>;
}

/** The query as a tracked-keyword-like object (an untracked keyword has no location: the newest check on each device answers). */
const kwLike = (query: string, tracked: TrackedKeyword | null) => ({ query, ...(tracked?.location ? { location: tracked.location } : {}) });

export function googleNow(project: Project, query: string, tracked: TrackedKeyword | null, checks: readonly MarketCheck[] | null): GoogleNow[] {
  const own = projectDomain(project);
  const devs = tracked ? keywordDevices(project, tracked) : [];
  const identity = project.business ? { phone: project.business.telephone, name: project.business.gmbName } : undefined;
  return DEVICES.map((device) => {
    const check = checks ? checkOnDevice(checks, kwLike(query, tracked), device) : null;
    const items = (check?.items ?? []) as unknown as SerpResultItem[];
    const m = check ? matchDomainInItems(items, own ?? undefined, identity) : {};
    return {
      device,
      checked: devs.includes(device) || !!check,
      check,
      position: check && own ? positionOf(check.items, own) : null,
      previous: check?.previous && own ? positionOf(check.previous.items, own) : undefined,
      pack: m.localPackPosition ?? null,
      packShown: items.some((i) => i.type === "local_pack"),
      lsa: lsaOf(check?.items, own ?? undefined, identity, undefined),
    };
  });
}

/** A stored check shaped like the market store's, so the code that draws "Google results now" draws any check of the history. */
const asMarketCheck = (c: SerpCheck): MarketCheck => ({
  id: c.id,
  keyword: c.keyword,
  location: c.locationName,
  device: c.device === "mobile" ? "mobile" : "desktop",
  depth: c.depth ?? LEGACY_SERP_DEPTH,
  checkedAt: c.checkedAt,
  source: c.createdBy === "claude" ? "claude" : "manual",
  items: c.items as unknown as MarketCheck["items"],
  previous: null,
});

/** One older check read the way the latest one is (`googleNow`): the client's position, the move since the check before, the 3-pack and the ads. */
export function googleOfCheck(project: Project, check: SerpCheck, before: SerpCheck | null): GoogleNow {
  const own = projectDomain(project);
  const identity = project.business ? { phone: project.business.telephone, name: project.business.gmbName } : undefined;
  const items = check.items;
  const m = matchDomainInItems(items, own ?? undefined, identity);
  const mc = asMarketCheck(check);
  return {
    device: mc.device,
    checked: true,
    check: mc,
    position: own ? positionOf(mc.items, own) : null,
    previous: before && own ? positionOf(before.items as unknown as MarketCheck["items"], own) : undefined,
    pack: m.localPackPosition ?? null,
    packShown: items.some((i) => i.type === "local_pack"),
    lsa: lsaOf(check.items, own ?? undefined, identity, undefined),
  };
}

export interface MapsNow {
  device: CheckDevice;
  check: MarketCheck | null;
  read: MapsRead | null;
}

/** The client's Google Maps position per device from the latest map checks. */
export function mapsNow(project: Project, query: string, tracked: TrackedKeyword | null, maps: readonly MarketCheck[] | null): MapsNow[] {
  const id = mapsIdentity(project, projectDomain(project));
  return DEVICES.map((device) => {
    const check = maps ? checkOnDevice(maps, kwLike(query, tracked), device) : null;
    return { device, check, read: check ? mapsPositionRead(check, id) : null };
  });
}

/** The client's place in the newest Local Finder check of this keyword ("More businesses"), or null. */
export function finderNow(project: Project, query: string, finder: readonly MarketCheck[] | null): { check: MarketCheck; position: number | null; previous: number | null | undefined } | null {
  const key = rosterKey(query);
  const check = (finder ?? []).filter((c) => c.keyword === key).sort((a, b) => b.checkedAt - a.checkedAt)[0];
  if (!check) return null;
  const own = projectDomain(project);
  const names = [project.business?.gmbName, project.name].filter((n): n is string => !!n);
  const cid = confirmedHome(project)?.cid ?? null;
  const pos = (items: MarketCheck["items"]) => (own || cid ? finderPositionOf(items, own ?? "", names, cid) : null);
  return { check, position: pos(check.items), previous: check.previous ? pos(check.previous.items) : undefined };
}
