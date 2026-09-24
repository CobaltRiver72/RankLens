// ---------------------------------------------------------------------------
// Who links to which of your domains — when one client owns more than one.
//
// Put two properties in one project and the backlink count stops meaning what
// it says. Some of those rows are third parties linking to you; some are your
// own two sites linking to each other; some are a site linking to itself,
// swept up by a crawler export. Added together they read as one big number that
// nobody should quote.
//
// Which domains the client owns is not configured anywhere, and does not need
// to be: every backlink's TARGET is one of the client's own pages, by
// definition of what was imported. So the set of target hosts IS the set of
// owned properties, derived from the data rather than declared and then left to
// rot when a domain is added.
//
// Referring domains are counted alongside links because they are the number
// anyone actually quotes, and the two diverge hard here — one syndication
// network can be four hundred links and one domain.
// ---------------------------------------------------------------------------

import type { LinkEntity } from "@/lib/backlinks/types";
import { domainKeys } from "@/lib/backlinks/canonical";

export interface FlowCount {
  links: number;
  refDomains: number;
}

export interface FlowRow {
  /** One of the client's own hosts. */
  host: string;
  /** Links from sites the client does not own — the real backlink profile. */
  thirdParty: FlowCount;
  /** From the client's OTHER properties, keyed by the host they came from. */
  fromOwned: Map<string, FlowCount>;
  /** From the same host — an internal link that ended up in a backlink export. */
  sameHost: FlowCount;
  total: FlowCount;
}

export interface LinkFlow {
  /** The client's hosts, most-linked first. */
  owned: string[];
  rows: FlowRow[];
  /** Third-party domains linking to more than one of the client's properties. */
  sharedRefDomains: number;
  /** Links whose target we never learned — they belong to no row. */
  untargeted: number;
}

function hostOfKey(urlKey: string): string {
  return urlKey.split("/")[0] ?? urlKey;
}

export function buildLinkFlow(links: readonly LinkEntity[]): LinkFlow {
  // Pass 1: which hosts does this client own?
  const owned = new Set<string>();
  let untargeted = 0;
  for (const l of links) {
    if (!l.targetUrlKey) {
      untargeted += 1;
      continue;
    }
    owned.add(hostOfKey(l.targetUrlKey));
  }

  // Pass 2: bucket every link, tracking distinct referring domains per bucket.
  // Sets, not counters: a referring domain with forty links to one page is one
  // referring domain, and counting it forty times is the mistake this view
  // exists to stop.
  interface Acc {
    thirdParty: Set<string>;
    thirdPartyLinks: number;
    fromOwned: Map<string, { domains: Set<string>; links: number }>;
    sameHost: Set<string>;
    sameHostLinks: number;
  }
  const acc = new Map<string, Acc>();
  const get = (h: string): Acc => {
    let a = acc.get(h);
    if (!a) {
      a = { thirdParty: new Set(), thirdPartyLinks: 0, fromOwned: new Map(), sameHost: new Set(), sameHostLinks: 0 };
      acc.set(h, a);
    }
    return a;
  };

  /** third-party domain -> which of the client's properties it links to. */
  const reach = new Map<string, Set<string>>();

  // Hosts and registrable domains were being compared with each other: the
  // source side is a registrable domain ("client.com") and the target side a
  // host ("shop.client.com"), so a client whose site lives on a subdomain had
  // its own internal links counted as a third party linking in. Compare the
  // source HOST with the owned hosts, and registrable domains with each other.
  const regCache = new Map<string, string>();
  const regOf = (host: string): string => {
    let r = regCache.get(host);
    if (r === undefined) {
      r = domainKeys(host).domainKey || host;
      regCache.set(host, r);
    }
    return r;
  };
  /** registrable domain → the first owned host on it, for "From {host}" columns. */
  const ownedByReg = new Map<string, string>();
  for (const h of owned) if (!ownedByReg.has(regOf(h))) ownedByReg.set(regOf(h), h);

  for (const l of links) {
    if (!l.targetUrlKey) continue;
    const target = hostOfKey(l.targetUrlKey);
    const sourceHost = hostOfKey(l.sourceUrlKey);
    const ownedSource = owned.has(sourceHost) ? sourceHost : ownedByReg.get(l.sourceDomainKey);
    const a = get(target);

    if (sourceHost === target || l.sourceDomainKey === regOf(target)) {
      a.sameHost.add(l.sourceDomainKey);
      a.sameHostLinks += 1;
    } else if (ownedSource) {
      let f = a.fromOwned.get(ownedSource);
      if (!f) {
        f = { domains: new Set(), links: 0 };
        a.fromOwned.set(ownedSource, f);
      }
      f.domains.add(ownedSource);
      f.links += 1;
    } else {
      const source = l.sourceDomainKey;
      a.thirdParty.add(source);
      a.thirdPartyLinks += 1;
      let r = reach.get(source);
      if (!r) {
        r = new Set();
        reach.set(source, r);
      }
      r.add(target);
    }
  }

  const rows: FlowRow[] = [...acc.entries()].map(([host, a]) => {
    const fromOwned = new Map<string, FlowCount>();
    for (const [src, f] of a.fromOwned) fromOwned.set(src, { links: f.links, refDomains: f.domains.size });
    const thirdParty: FlowCount = { links: a.thirdPartyLinks, refDomains: a.thirdParty.size };
    const sameHost: FlowCount = { links: a.sameHostLinks, refDomains: a.sameHost.size };
    const ownedLinks = [...fromOwned.values()].reduce((n, c) => n + c.links, 0);
    const ownedDomains = [...fromOwned.values()].reduce((n, c) => n + c.refDomains, 0);
    return {
      host,
      thirdParty,
      fromOwned,
      sameHost,
      total: {
        links: thirdParty.links + ownedLinks + sameHost.links,
        refDomains: thirdParty.refDomains + ownedDomains + sameHost.refDomains,
      },
    };
  });

  rows.sort((a, b) => b.thirdParty.links - a.thirdParty.links || a.host.localeCompare(b.host));

  let sharedRefDomains = 0;
  for (const set of reach.values()) if (set.size > 1) sharedRefDomains += 1;

  return {
    owned: rows.map((r) => r.host),
    rows,
    sharedRefDomains,
    untargeted,
  };
}
