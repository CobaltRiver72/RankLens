// ---------------------------------------------------------------------------
// Reviews from other sites (Local → Other sites): the reviews Google shows on a business's profile that were written somewhere else (Yelp,
// Facebook, Tripadvisor, Trustpilot…), counted by site for the client and the top 3. DataForSEO's `extended_reviews` gives them, each with the
// site's name. One paid read (about $0.003 a business), stored and dated; Google's own reviews are left out of the by-site counts.
//
// Pure: no I/O.
// ---------------------------------------------------------------------------

export interface OtherReview {
  /** The site's name as Google shows it ("Yelp", "Facebook", "Tripadvisor"). */
  site: string;
  domain?: string | null;
  rating: number | null;
  at: number | null;
  text?: string | null;
  reviewer?: string | null;
  hasReply?: boolean;
}

export interface OtherSitesInput {
  cid: string;
  name: string;
  isYou: boolean;
  /** When the read was made (ms), null = never read. */
  readAt: number | null;
  reviews: readonly OtherReview[];
}

export interface SiteCount {
  site: string;
  domain: string | null;
  count: number;
  avgRating: number | null;
  newestAt: number | null;
}

export interface OtherSitesRow {
  cid: string;
  name: string;
  isYou: boolean;
  readAt: number | null;
  sites: SiteCount[];
  /** Reviews from other sites, and Google's own that came with them. */
  other: number;
  google: number;
}

export interface OtherSitesView {
  rows: OtherSitesRow[];
  /** Every site found, busiest first: the columns. */
  sites: string[];
  lines: string[];
}

const isGoogle = (s: string) => /^google/i.test(s.trim());
const norm = (s: string) => s.trim().toLowerCase();
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Google writes a site as "Yelp" or "yelp.com"; one name per site. */
export const siteName = (title: string | null | undefined, domain?: string | null): string => {
  const t = String(title ?? "").trim();
  if (t) return t.replace(/\.(com|org|net)$/i, "").replace(/^./, (c) => c.toUpperCase());
  const d = String(domain ?? "").replace(/^www\./, "").split(".")[0];
  return d ? d.replace(/^./, (c) => c.toUpperCase()) : "Unknown site";
};

export function buildOtherSites(inputs: readonly OtherSitesInput[]): OtherSitesView {
  const rows = inputs.map((b): OtherSitesRow => {
    const by = new Map<string, { site: string; domain: string | null; ratings: number[]; count: number; newest: number | null }>();
    let google = 0;
    for (const r of b.reviews) {
      if (isGoogle(r.site)) {
        google++;
        continue;
      }
      const k = norm(r.site);
      const e = by.get(k) ?? { site: r.site, domain: r.domain ?? null, ratings: [], count: 0, newest: null };
      e.count++;
      if (r.rating != null) e.ratings.push(r.rating);
      if (r.at != null) e.newest = Math.max(e.newest ?? 0, r.at);
      by.set(k, e);
    }
    const sites = [...by.values()].map((e): SiteCount => ({ site: e.site, domain: e.domain, count: e.count, avgRating: e.ratings.length ? round2(e.ratings.reduce((a, c) => a + c, 0) / e.ratings.length) : null, newestAt: e.newest })).sort((a, c) => c.count - a.count || a.site.localeCompare(c.site));
    return { cid: b.cid, name: b.name, isYou: b.isYou, readAt: b.readAt, sites, other: sites.reduce((n, s) => n + s.count, 0), google };
  });
  const tot = new Map<string, number>();
  for (const r of rows) for (const s of r.sites) tot.set(s.site, (tot.get(s.site) ?? 0) + s.count);
  const sites = [...tot.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
  const lines: string[] = [];
  const you = rows.find((r) => r.isYou);
  const rivals = rows.filter((r) => !r.isYou && r.readAt != null);
  if (you?.readAt != null) {
    for (const site of sites.slice(0, 4)) {
      const mine = you.sites.find((s) => s.site === site)?.count ?? 0;
      const them = rivals.map((r) => ({ name: r.name, n: r.sites.find((s) => s.site === site)?.count ?? 0 })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
      if (them.length && them[0].n > mine) lines.push(`${them[0].name} shows ${them[0].n} ${site} review${them[0].n === 1 ? "" : "s"} on Google; you show ${mine}.`);
    }
  }
  return { rows, sites, lines };
}
