// ---------------------------------------------------------------------------
// Link weight: External Authority v0 (LinkMap's method 6.6, docs/LINKMAP-API-CONTRACT.md §14.1), so RankLens's weight and LinkMap's
// Page Score agree. Estimates, labelled as such: the factors are constants in THIS file, `weightVersion` names them, and every number
// can show the inputs it was worked out from.
//
//   EA(p)  = sum over referring domains d linking to p ("non-quarantined" = spam left out):
//              best link from d × (1 + log10(links from d))
//   link   = confirmation × rel × redirect decay
//            confirmation: GSC-reported 1.0, crawler-only 0.7. In a COMPARISON both sides use 0.7: Search Console can never confirm a
//                          competitor's link, so letting it lift the client's would rate it above every competitor's for no reason.
//            rel:          dofollow 1.0, nofollow 0.15, unknown 1.0
//            redirect:     not judged (1.0): RankLens has no redirect hops for competitor links.
//
// Spam and lost links count 0 (they are left out, and counted apart). `pageRank` and `placement` (contract §13.3) are NOT in the weight:
// they are shown beside it until the method folds them in. null there means "not judged", never 0.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

export const WEIGHT_VERSION = "ea-v0";

/** The factors of External Authority v0. Change them only with the method (and bump WEIGHT_VERSION). */
export const EA_V0 = {
  confirmation: { gsc: 1.0, crawler: 0.7, comparison: 0.7 },
  rel: { dofollow: 1.0, nofollow: 0.15, unknown: 1.0 },
  /** Not judged: 1.0, shown as "not judged". */
  redirectDecay: 1.0,
} as const;

export interface WeightLink {
  sourceDomain: string;
  /** true = nofollow, false = dofollow, null / undefined = the source doesn't say. */
  nofollow?: boolean | null;
  lost?: boolean | null;
  spam?: boolean | null;
}

export type RelName = "dofollow" | "nofollow" | "unknown";
export interface LinkFactorInputs {
  confirmation: number;
  rel: RelName;
  relFactor: number;
  redirectDecay: number;
  redirect: "not judged";
}

export const relOf = (l: Pick<WeightLink, "nofollow">): RelName => (l.nofollow === true ? "nofollow" : l.nofollow === false ? "dofollow" : "unknown");

/** One link's factor and the inputs behind it. */
export function linkFactor(l: Pick<WeightLink, "nofollow">, confirmation: number = EA_V0.confirmation.comparison): { factor: number; inputs: LinkFactorInputs } {
  const rel = relOf(l);
  const relFactor = EA_V0.rel[rel];
  return { factor: confirmation * relFactor * EA_V0.redirectDecay, inputs: { confirmation, rel, relFactor, redirectDecay: EA_V0.redirectDecay, redirect: "not judged" } };
}

export interface DomainWeight {
  domain: string;
  /** Live, non-spam links from this domain that were counted. */
  links: number;
  /** The best single link's factor. */
  best: number;
  /** 1 + log10(links). */
  multiplicity: number;
  weight: number;
  inputs: LinkFactorInputs;
}

export interface Authority {
  weightVersion: typeof WEIGHT_VERSION;
  /** EA: the sum of the referring domains' weights, to 3 places. */
  total: number;
  /** Referring domains counted. */
  domains: number;
  /** Links left out, by reason (they count 0). */
  excluded: { spam: number; lost: number };
  /** Every counted domain, heaviest first: how its number was worked out. */
  perDomain: DomainWeight[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The External Authority of a set of links (all the links to one page, or to a whole site). */
export function authority(links: readonly WeightLink[], opts: { confirmation?: number } = {}): Authority {
  const confirmation = opts.confirmation ?? EA_V0.confirmation.comparison;
  const excluded = { spam: 0, lost: 0 };
  const by = new Map<string, { n: number; best: { factor: number; inputs: LinkFactorInputs } }>();
  for (const l of links) {
    if (l.spam) {
      excluded.spam++;
      continue;
    }
    if (l.lost) {
      excluded.lost++;
      continue;
    }
    const f = linkFactor(l, confirmation);
    const e = by.get(l.sourceDomain);
    if (!e) by.set(l.sourceDomain, { n: 1, best: f });
    else {
      e.n++;
      if (f.factor > e.best.factor) e.best = f;
    }
  }
  const perDomain: DomainWeight[] = [...by.entries()]
    .map(([domain, e]) => {
      const multiplicity = 1 + Math.log10(e.n);
      return { domain, links: e.n, best: e.best.factor, multiplicity: round3(multiplicity), weight: round3(e.best.factor * multiplicity), inputs: e.best.inputs };
    })
    .sort((a, b) => b.weight - a.weight || a.domain.localeCompare(b.domain));
  return { weightVersion: WEIGHT_VERSION, total: round3(perDomain.reduce((n, d) => n + d.weight, 0)), domains: perDomain.length, excluded, perDomain };
}
