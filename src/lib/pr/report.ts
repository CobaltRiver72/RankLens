// ---------------------------------------------------------------------------
// The syndication summary for a release (or a month of them): how many
// placements there are, how many are real and alive, and how many INDEPENDENT
// sources that is once the networks are collapsed. Pure.
// ---------------------------------------------------------------------------
import { groupIntoNetworks, type Network, type NetworkInput } from "./networks.ts";
import { registrableDomain, type ControlVerdict, type SyndicationState } from "./syndication.ts";

/** The part of a syndication record the report reads. */
export interface SyndicationReportRow extends NetworkInput {
  state?: SyndicationState | null;
  controlVerdict?: ControlVerdict | null;
  rel?: string | null;
  /** Dates as ms. */
  lostAt?: number | null;
}

export interface SyndicationSummary {
  totalPlacements: number;
  /** Placements whose page is up and carries the link. */
  live: number;
  linkMissing: number;
  gone: number;
  /** Suspect soft 404, blocked, unreachable, or not checked yet: nothing concluded. */
  unverified: number;
  /** Networks with at least one live placement: the honest "how many sites linked to us". */
  independentLive: number;
  /** All networks, live or not. */
  independentSources: number;
  /** Live placements that are dofollow (rel empty or "dofollow"). */
  liveDofollow: number;
  networks: (Network & { live: number })[];
  /** Hosts whose status codes cannot be trusted (soft 200 / redirect). */
  unreliableHosts: string[];
  /** One line for a report. */
  headline: string;
}

export function summarizeSyndication(rows: SyndicationReportRow[]): SyndicationSummary {
  const g = groupIntoNetworks(rows);
  const byId = new Map(rows.map((r) => [r.id, r]));
  let live = 0, linkMissing = 0, gone = 0, unverified = 0, liveDofollow = 0;
  for (const r of rows) {
    if (r.state === "live") {
      live++;
      if (!r.rel || /^dofollow$/i.test(r.rel)) liveDofollow++;
    } else if (r.state === "link-missing") linkMissing++;
    else if (r.state === "gone") gone++;
    else unverified++;
  }
  const networks = g.networks.map((n) => ({ ...n, live: n.members.filter((m) => byId.get(m)?.state === "live").length }));
  const independentLive = networks.filter((n) => n.live > 0).length;
  const unreliableHosts = [
    ...new Set(rows.filter((r) => r.controlVerdict === "soft-200" || r.controlVerdict === "soft-redirect").map((r) => registrableDomain(r.url))),
  ].sort();
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return {
    totalPlacements: rows.length,
    live,
    linkMissing,
    gone,
    unverified,
    independentLive,
    independentSources: g.independentSources,
    liveDofollow,
    networks,
    unreliableHosts,
    headline: `${plural(rows.length, "placement")}, ${live} live, from ${plural(independentLive, "independent source")}.`,
  };
}
