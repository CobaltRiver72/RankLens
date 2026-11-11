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
  linkPresent?: boolean;
  /** Dates as ms. */
  lostAt?: number | null;
}

export interface SyndicationSummary {
  totalPlacements: number;
  /** Published placements supported by a page check or owner confirmation. */
  live: number;
  /** A link is in the page, but the host answers 200 to anything: kept out of live and of the independent counts. */
  liveUnverified: number;
  linkMissing: number;
  gone: number;
  /** Suspect soft 404, blocked, unreachable, or not checked yet: nothing concluded. */
  unverified: number;
  /** Placements with no distribution partner that aren't marked organic (counted as one network until someone says). */
  unassignedPlacements: number;
  /** Things to read before quoting the numbers. */
  warnings: string[];
  /** Networks with at least one live publication, regardless of backlink availability. */
  independentLive: number;
  /** All networks, live or not. */
  independentSources: number;
  /** Live placements with a found link explicitly recorded as dofollow. */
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
  let live = 0, liveUnverified = 0, linkMissing = 0, gone = 0, unverified = 0, liveDofollow = 0;
  for (const r of rows) {
    if (r.state === "live") {
      live++;
      if (r.linkPresent !== false && !!r.rel && /^dofollow$/i.test(r.rel)) liveDofollow++;
    } else if (r.state === "live-unverified") liveUnverified++;
    else if (r.state === "link-missing") linkMissing++;
    else if (r.state === "gone") gone++;
    else unverified++;
  }
  const networks = g.networks.map((n) => ({ ...n, live: n.members.filter((m) => byId.get(m)?.state === "live").length }));
  const independentLive = networks.filter((n) => n.live > 0).length;
  const unreliableHosts = [
    ...new Set(rows.filter((r) => r.controlVerdict === "soft-200" || r.controlVerdict === "soft-redirect").map((r) => registrableDomain(r.url))),
  ].sort();
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const warnings: string[] = [];
  if (g.unassigned) warnings.push(`${plural(g.unassigned, "placement")} ${g.unassigned === 1 ? "has" : "have"} no distribution partner recorded and ${g.unassigned === 1 ? "isn't" : "aren't"} marked organic, so ${g.unassigned === 1 ? "it counts" : "they count"} as ONE source. Say where they came from: re-add ${g.unassigned === 1 ? "it" : "them"} with a partner, or with organic: true.`);
  if (liveUnverified) warnings.push(`${plural(liveUnverified, "placement")} ${liveUnverified === 1 ? "is" : "are"} on hosts that answer 200 to pages that don't exist, so they are not counted as live.`);
  return {
    totalPlacements: rows.length,
    live,
    liveUnverified,
    linkMissing,
    gone,
    unverified,
    independentLive,
    independentSources: g.independentSources,
    liveDofollow,
    unassignedPlacements: g.unassigned,
    warnings,
    networks,
    unreliableHosts,
    headline: `${plural(rows.length, "placement")}, ${live} live, from ${plural(independentLive, "independent source")}.${liveUnverified ? ` (${liveUnverified} more can't be verified.)` : ""}`,
  };
}
