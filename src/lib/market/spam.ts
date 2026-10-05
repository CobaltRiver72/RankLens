// ---------------------------------------------------------------------------
// Which of a competitor's referring domains are spam (docs/COMPETITOR-PLAN.md).
//
// Competitors get the same junk links clients do (auto-generated "SEO agency"
// pages, link farms on throwaway .store/.shop domains), and left in, they fill
// the link gap and drown the real sites. The rule, first match wins:
//
//   1. the operator's global override (domainFlag): "clean" beats everything,
//      "spam" quarantines — the SAME flags the client's own links use, so a
//      domain marked once is spam for every client and every competitor;
//   2. their verdict "toxic" on the domain for this client;
//   3. Ahrefs' "Is spam" on any of this client's own links from the domain;
//   4. the export / API said spam (Ahrefs "Is spam", DataForSEO spam score ≥ 50);
//   5. a template network: the same long anchor, with only the target's domain
//      swapped, on 3+ different referring domains;
//   6. an SEO-sales anchor ("guest posts", "high-DR backlinks", "DR/DA/TF"...),
//      a throwaway domain name (seo/backlink/link words on .store/.shop/...), a
//      site-checker / SEO-tool domain ("pachecker", "sitepositionchecker",
//      "whois…", "…worth"), or DataForSEO rank 0 on a throwaway TLD.
//
// A filtered VIEW, never a deletion: hidden domains can be shown, and a wrong
// call is fixed with "Not spam" (the global "clean" flag).
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

export type CompetitorSpamReason = "override" | "verdict" | "ahrefs" | "source" | "network" | "seo-spam";

export const SPAM_REASON_LABEL: Record<CompetitorSpamReason, string> = {
  override: "you marked it spam",
  verdict: "you judged it toxic for this client",
  ahrefs: "Ahrefs flagged its links to this client",
  source: "the export / API flagged it",
  network: "same template anchor on many sites",
  "seo-spam": "SEO-sales anchor, site-checker or throwaway domain",
};

/** The shape the market store returns per referring domain (only what this needs). */
export interface SpamDomainInput {
  domain: string;
  spam?: number | null;
  /** DataForSEO's 0–1000 domain rank, when the data came from it. */
  rank?: number | null;
  competitors: { domain: string; anchors: { anchor: string }[] }[];
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** An anchor with the target's own domain replaced, so "running a.com felt…" and "running b.com felt…" are one template. */
export function anchorTemplate(anchor: string, target: string): string {
  const t = target.replace(/^www\./, "").toLowerCase();
  const label = t.split(".")[0];
  return anchor
    .toLowerCase()
    .replaceAll(`www.${t}`, "{site}")
    .replaceAll(t, "{site}")
    .replaceAll(label.length >= 5 ? label : "\u0000", "{site}")
    .replace(/\s+/g, " ")
    .trim();
}

const SEO_SALES = /\b(back ?links?|guest[- ]?(posts?|blogging)|link[- ]?building|dr\s*\/\s*da|da\s*\/\s*pa|da\/tf|high[- ]dr|seo (agency|audit|services?|firm|experts?)|rank(s|ing)? (faster|higher)|traffic (tripled|doubled)|buy (links|backlinks)|outrank)\b/i;
const THROWAWAY_TLD = /\.(store|shop|site|website|online|xyz|top|click|fun|space|icu|buzz|link|live|world|today|monster|cfd|sbs)$/i;
/**
 * "Site checker" and SEO-tool pages: they list every domain on the web ("pachecker.shop",
 * "sitepositionchecker.shop", "theseobiz.link", "websiteworth…", "whois…") and pass nothing on.
 * Seen in SFSC's competitors' DataForSEO data (2026-10-05).
 */
const SITE_CHECKER = /(checker|seo(?!ul)|whois|siteworth|websiteworth|worthof|sitevalue|valuation|siteprice|websiteinfo|siteinfo|domaininfo|similarsite|sitelike|statshow|webstat|sitestat|domainstat|rankwatch|siteanalyz|sitereport|linkcheck|backlink|traffic(est|check|stat))/i;
const SEO_NAME = /(seo|backlink|linkbuild|link-?baron|rank|traffic|outrank|keyword)/i;

export function looksSeoSales(anchor: string): boolean {
  return words(anchor) >= 8 && SEO_SALES.test(anchor);
}
export function looksThrowaway(domain: string): boolean {
  return THROWAWAY_TLD.test(domain) && SEO_NAME.test(domain);
}
/** A site-checker / SEO-tool domain (its name says so). */
export function looksSiteChecker(domain: string): boolean {
  const label = domain.toLowerCase().replace(/^www\./, "").split(".").slice(0, -1).join(".");
  return SITE_CHECKER.test(label);
}

/** The referring domains that carry a template anchor shared by `min`+ different domains. */
export function networkDomains(domains: readonly SpamDomainInput[], min = 3): Set<string> {
  const byTemplate = new Map<string, Set<string>>();
  for (const d of domains) {
    for (const c of d.competitors) {
      for (const a of c.anchors) {
        if (!a.anchor || a.anchor.length < 30 || words(a.anchor) < 6) continue;
        const k = anchorTemplate(a.anchor, c.domain);
        const set = byTemplate.get(k) ?? new Set<string>();
        set.add(d.domain);
        byTemplate.set(k, set);
      }
    }
  }
  const out = new Set<string>();
  for (const set of byTemplate.values()) if (set.size >= min) for (const d of set) out.add(d);
  return out;
}

export interface SpamContext {
  /** Global operator flags by domain (the same domainFlag table the client's links use). */
  flags: ReadonlyMap<string, "spam" | "clean">;
  /** Domains this client's verdict calls toxic. */
  toxic: ReadonlySet<string>;
  /** Domains Ahrefs flagged "Is spam" among this client's own links. */
  ahrefsSpam: ReadonlySet<string>;
  network: ReadonlySet<string>;
}

export function buildSpamContext(domains: readonly SpamDomainInput[], o: { flags?: ReadonlyMap<string, "spam" | "clean">; toxic?: Iterable<string>; ahrefsSpam?: Iterable<string> } = {}): SpamContext {
  return { flags: o.flags ?? new Map(), toxic: new Set(o.toxic ?? []), ahrefsSpam: new Set(o.ahrefsSpam ?? []), network: networkDomains(domains) };
}

/** Why a competitor's referring domain is spam, or null. */
export function competitorSpamReason(d: SpamDomainInput, ctx: SpamContext): CompetitorSpamReason | null {
  const key = d.domain.toLowerCase();
  const flag = ctx.flags.get(key) ?? ctx.flags.get(key.replace(/^www\./, ""));
  if (flag === "clean") return null;
  if (flag === "spam") return "override";
  if (ctx.toxic.has(key)) return "verdict";
  if (ctx.ahrefsSpam.has(key)) return "ahrefs";
  if ((d.spam ?? 0) >= 50) return "source";
  if (ctx.network.has(d.domain)) return "network";
  if (looksThrowaway(key) || looksSiteChecker(key) || d.competitors.some((c) => c.anchors.some((a) => looksSeoSales(a.anchor)))) return "seo-spam";
  // No authority at all (DataForSEO rank 0) on a throwaway TLD: a parked or generated site.
  if (d.rank === 0 && THROWAWAY_TLD.test(key)) return "seo-spam";
  return null;
}
