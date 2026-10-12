// The link gap (docs/COMPETITOR-PLAN.md Phase 2): the sites that link to the client's competitors and not to the client, the outreach
// and paid-PR shortlist. One rule for the MCP's link_gap and the LinkMap read (GET /api/v1/clients/:id/competitors/links?gap=1,
// contract §13.3), so the two rank the same sites the same way.
//
// Pure: the server and the MCP load it through Node's type stripping.

/** The client's referring domains as the gap reads them: each linking domain and its registrable domain. Spam-quarantined ones count as linking, so they are never suggested. */
export function clientDomainSet(domains: readonly { domainKey?: string | null; regDomain?: string | null }[]): Set<string> {
  return new Set(domains.flatMap((d) => [d.domainKey, d.regDomain].filter((x): x is string => !!x)));
}

/** Whether the client already has a link from this domain (with or without www.). */
export const clientLinksFrom = (ours: ReadonlySet<string>, domain: string): boolean => ours.has(domain) || ours.has(domain.replace(/^www\./, ""));

/**
 * The gap: the competitors' referring domains (the market store's competitorDomains, already ranked most competitors first, then DR)
 * that link to at least `min` competitors and not to the client. With `competitor`, only the domains that link to that one. The order
 * is kept: it is the ranking.
 */
export function linkGap<T extends { domain: string; competitors: readonly { domain: string }[] }>(domains: readonly T[], ours: ReadonlySet<string>, o: { min?: number; competitor?: string } = {}): T[] {
  const min = o.min ?? 2;
  return domains.filter((d) => d.competitors.length >= min && (!o.competitor || d.competitors.some((c) => c.domain === o.competitor)) && !clientLinksFrom(ours, d.domain));
}
