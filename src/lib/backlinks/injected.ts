// ---------------------------------------------------------------------------
// Links that point at pages the client's site doesn't have — spam injected at
// the client (negative SEO, or the leftovers of an old hack).
//
// Found on SFSC (2026-10-05): ~8,500 of its 9,417 links came from 139 sites,
// each sending many links to made-up addresses on its domain
// ("/yfrokkbm/nordvpn-linux-install", "/urc4j2es/how-much-does-a-casino-…")
// with random anchors ("Ruwpe", "aJo", "cBDIdq"). Search Console has never
// shown those pages. Counted in, they drown the real anchor mix and inflate
// the link count.
//
// A referring domain is flagged when MOST of its links go to pages the site
// doesn't have, and either it sends them to several such pages or its anchors
// are mostly random strings:
//   - a page the site HAS: one Search Console has ever shown (any impressions,
//     lifetime store), a service page, a crawled site page, or the home page;
//   - ≥ 70% of the domain's links go to pages it doesn't have, AND
//   - ≥ 5 different such pages, or ≥ 50% of its anchors are random strings
//     (with at least 5 links).
// One stray link to a typo'd URL never flags a real site.
//
// It only SUGGESTS: the app shows the count and the user marks them spam with
// one click (the global spam mark the Spam tab uses), after which every screen
// — Anchors, All Links, Compare, the MCP — leaves them out. Pure.
// ---------------------------------------------------------------------------

import { pageKey } from "../rank/trackedPositions.ts";

export interface InjectedLinkInput {
  sourceDomainKey: string;
  targetUrlKey?: string;
  anchor?: string;
}

export interface InjectedDomain {
  domain: string;
  links: number;
  /** Links to pages the site doesn't have. */
  toMissing: number;
  missingPages: number;
  randomAnchors: number;
  /** A few of the made-up addresses, for showing. */
  examples: string[];
}

const key = (u: string) => pageKey(u).toLowerCase();

/** A random-looking anchor: one short "word" of letters with a capital inside, or no vowels ("aJo", "SxQua", "cBDIdq", "Ruwpe" is not). */
export function looksRandomAnchor(anchor: string | undefined): boolean {
  const a = (anchor ?? "").trim();
  if (!/^[A-Za-z]{2,10}$/.test(a)) return false;
  if (/[a-z][A-Z]/.test(a)) return true; // a capital inside a word: "aJo", "NfsVw", "tAMP"
  return !/[aeiouy]/i.test(a) && a.length >= 3 && /[a-z]/.test(a); // no vowels at all: "xqdvsk" (an acronym like "PPF" is not random)
}

/**
 * The client's referring domains that look injected, worst first.
 * @param knownPages every URL the site has (Search Console pages, service pages, site pages, the home page)
 */
export function injectedDomains(links: readonly InjectedLinkInput[], knownPages: Iterable<string>, o: { clientDomain?: string } = {}): InjectedDomain[] {
  const known = new Set<string>();
  for (const u of knownPages) if (u) known.add(key(u));
  const home = o.clientDomain ? key(o.clientDomain) : null;
  if (home) known.add(home);
  const by = new Map<string, { links: number; toMissing: number; missing: Set<string>; random: number }>();
  for (const l of links) {
    if (!l.sourceDomainKey) continue;
    const e = by.get(l.sourceDomainKey) ?? { links: 0, toMissing: 0, missing: new Set<string>(), random: 0 };
    e.links++;
    const t = l.targetUrlKey ? key(l.targetUrlKey) : null;
    // A link with no readable target, or to a home page (pageKey gives "host/"), is never "missing".
    if (t && !known.has(t) && !t.endsWith("/")) {
      e.toMissing++;
      e.missing.add(t);
    }
    if (looksRandomAnchor(l.anchor)) e.random++;
    by.set(l.sourceDomainKey, e);
  }
  const out: InjectedDomain[] = [];
  for (const [domain, e] of by) {
    if (e.toMissing / e.links < 0.7) continue;
    if (!(e.missing.size >= 5 || (e.links >= 5 && e.random / e.links >= 0.5))) continue;
    out.push({ domain, links: e.links, toMissing: e.toMissing, missingPages: e.missing.size, randomAnchors: e.random, examples: [...e.missing].slice(0, 3) });
  }
  return out.sort((a, b) => b.links - a.links || a.domain.localeCompare(b.domain));
}
