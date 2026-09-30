// ---------------------------------------------------------------------------
// Networks: a press release sent through a distributor appears on dozens of
// sites that are one source, not dozens. Counting them all as separate links
// overstates what the release earned, so placements are grouped into networks
// and the report shows UNIQUE INDEPENDENT SOURCES next to TOTAL PLACEMENTS.
//
// Two placements join the same network when any of these holds:
//   same-domain      they are on the same registrable domain (one site)
//   same-partner     the same distribution partner: ONE network, whatever the
//                    dates (a distributor's pickups trickle in for weeks, and a
//                    date from when we first checked says nothing about it)
//   partner-unknown  no partner recorded and not marked organic: we don't know
//                    where it came from, so these are ONE network until someone
//                    says, rather than each counting as an independent source
//   template+week    the same page template, published within a week of each
//                    other (only the day the piece was PUBLISHED counts)
// Links chain: A~B and B~C put all three in one network. A placement that
// joins nothing is a network of one, i.e. an independent source.
//
// A missing publish date counts as "within a week" for the template rule:
// when we cannot tell, we do not claim independence. The week is a rolling
// window (WINDOW_DAYS), not a calendar week.
//
// Pure: the server, the MCP and the app import it.
// ---------------------------------------------------------------------------
import { registrableDomain } from "./syndication.ts";

export const WINDOW_DAYS = 7;
const DAY = 86_400_000;

export interface NetworkInput {
  id: string;
  url: string;
  /** When the placement was published (ms, or an ISO date). The first-seen date is a fine stand-in. */
  publishedAt?: number | string | null;
  /** The distributor: "EIN Presswire", "OpenPR"… compared case-insensitively. */
  distributionPartner?: string | null;
  /** Picked up on its own, not distributed: a missing partner is then expected, not unknown. */
  organic?: boolean | null;
  /** From templateFingerprint(). */
  templateFingerprint?: string | null;
}

export type NetworkReason = "same-domain" | "same-partner" | "partner-unknown" | "template+week";

export interface Network {
  /** Derived from the lowest member id, so it is stable while the members are. */
  id: string;
  members: string[];
  size: number;
  domains: string[];
  reasons: NetworkReason[];
  distributionPartner?: string;
  firstPublished?: number;
  lastPublished?: number;
}

export interface NetworkGrouping {
  networks: Network[];
  /** placement id -> network id */
  networkOf: Record<string, string>;
  totalPlacements: number;
  /** Networks: every placement that joined nothing counts once, each wave counts once. */
  independentSources: number;
  /** Distinct registrable domains (a coarser count than independentSources only when one wave spans domains). */
  uniqueDomains: number;
  /** Placements with no partner recorded that aren't marked organic: grouped as one network until someone says where they came from. */
  unassigned: number;
}

function toMs(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? n : null;
}

const normPartner = (p?: string | null) => (p ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const UNASSIGNED = "\u0000unassigned";

export function groupIntoNetworks(placements: NetworkInput[], opts: { windowDays?: number } = {}): NetworkGrouping {
  const windowMs = (opts.windowDays ?? WINDOW_DAYS) * DAY;
  const ps = [...placements].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const parent = ps.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const edgeReasons = new Map<number, Set<NetworkReason>>(); // by union-find root after the fact: collected per pair, folded later
  const pairs: [number, number, NetworkReason][] = [];

  const info = ps.map((p) => {
    const named = normPartner(p.distributionPartner);
    return { domain: registrableDomain(p.url), t: toMs(p.publishedAt), partner: named || (p.organic ? "" : UNASSIGNED), tpl: p.templateFingerprint || "" };
  });
  const near = (a: number | null, b: number | null) => a == null || b == null || Math.abs(a - b) <= windowMs;

  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = info[i];
      const b = info[j];
      if (a.domain && a.domain === b.domain) pairs.push([i, j, "same-domain"]);
      if (a.partner && a.partner === b.partner) pairs.push([i, j, a.partner === UNASSIGNED ? "partner-unknown" : "same-partner"]);
      if (a.tpl && a.tpl === b.tpl && near(a.t, b.t)) pairs.push([i, j, "template+week"]);
    }
  }
  for (const [i, j] of pairs) {
    const ri = find(i);
    const rj = find(j);
    if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
  }
  for (const [i, , why] of pairs) {
    const r = find(i);
    if (!edgeReasons.has(r)) edgeReasons.set(r, new Set());
    edgeReasons.get(r)!.add(why);
  }

  const byRoot = new Map<number, number[]>();
  ps.forEach((_, i) => {
    const r = find(i);
    byRoot.set(r, [...(byRoot.get(r) ?? []), i]);
  });

  const networks: Network[] = [];
  const networkOf: Record<string, string> = {};
  for (const [root, idxs] of byRoot) {
    const id = `net-${ps[idxs[0]].id}`;
    const times = idxs.map((i) => info[i].t).filter((t): t is number => t != null);
    const partnerIdx = idxs.find((i) => info[i].partner);
    const partner = partnerIdx == null ? undefined : (ps[partnerIdx].distributionPartner ?? undefined);
    const net: Network = {
      id,
      members: idxs.map((i) => ps[i].id),
      size: idxs.length,
      domains: [...new Set(idxs.map((i) => info[i].domain).filter(Boolean))].sort(),
      reasons: [...(edgeReasons.get(root) ?? [])].sort(),
      ...(idxs.length > 1 && partner ? { distributionPartner: partner } : {}),
      ...(times.length ? { firstPublished: Math.min(...times), lastPublished: Math.max(...times) } : {}),
    };
    networks.push(net);
    for (const m of net.members) networkOf[m] = id;
  }
  networks.sort((a, b) => b.size - a.size || (a.id < b.id ? -1 : 1));
  return {
    networks,
    networkOf,
    totalPlacements: ps.length,
    independentSources: networks.length,
    uniqueDomains: new Set(info.map((x) => x.domain).filter(Boolean)).size,
    unassigned: info.filter((x) => x.partner === UNASSIGNED).length,
  };
}
