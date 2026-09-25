// ---------------------------------------------------------------------------
// A client's website as one bare host, and matching a project by it.
//
// Four fields have been used as "the domain" at different times: project.domain
// (the canonical one, set explicitly), project.client (despite its name, the
// New Project dialog's "acme.com" field — null for many clients), gscProperty
// ("https://www.acme.com/" or "sc-domain:acme.com") and business.website. This
// reads them in that order and normalises whatever it finds, so "acme.com",
// "https://www.acme.com/", "www.acme.com" and "sc-domain:acme.com" are all the
// same client.
//
// Pure and dependency-free: the MCP server loads it directly.
// ---------------------------------------------------------------------------

/** "https://WWW.Acme.com:443/path?q" → "acme.com". undefined for anything without a host. */
export function normalizeDomain(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  let v = String(value).trim().toLowerCase();
  if (!v) return undefined;
  v = v.replace(/^sc-domain:/, "").replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  v = v.replace(/^[^@/]*@/, ""); // user:pass@
  v = v.split(/[/?#]/)[0];
  v = v.replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? v : undefined;
}

export interface DomainSource {
  domain?: string;
  client?: string;
  gscProperty?: string;
  business?: { website?: string };
}

/** The project's bare host, from the first field that holds one. */
export function projectDomain(p: DomainSource): string | undefined {
  return (
    normalizeDomain(p.domain) ?? normalizeDomain(p.client) ?? normalizeDomain(p.gscProperty) ?? normalizeDomain(p.business?.website)
  );
}

/** Where the domain came from, for a backfill report. */
export function projectDomainSource(p: DomainSource): "domain" | "client" | "gscProperty" | "website" | null {
  if (normalizeDomain(p.domain)) return "domain";
  if (normalizeDomain(p.client)) return "client";
  if (normalizeDomain(p.gscProperty)) return "gscProperty";
  if (normalizeDomain(p.business?.website)) return "website";
  return null;
}
