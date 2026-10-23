// ---------------------------------------------------------------------------
// The text signals behind the "looks like spam" rules (docs/BACKLINKS-PLAN.md §3.1, §4.4): anchors and domain names only, no database, no
// DOM. Competitors get the same junk links clients do (auto-generated "SEO agency" pages, link farms on throwaway .store/.shop domains,
// site-checker pages) and left in, they fill the link gap and drown the real sites. engine.ts decides what to do with a match.
// ---------------------------------------------------------------------------

import type { SpamDomainInput } from "./engine.ts";

export const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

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
export const THROWAWAY_TLD = /\.(store|shop|site|website|online|xyz|top|click|fun|space|icu|buzz|link|live|world|today|monster|cfd|sbs)$/i;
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

