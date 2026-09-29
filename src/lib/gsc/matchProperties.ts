// ---------------------------------------------------------------------------
// Which Search Console property is each client's? Matched by domain against
// the properties the connected Google login can see (sites.list), so a client
// without one gets a suggestion instead of a hunt through Search Console.
//
// A Domain property (sc-domain:acme.com) is preferred: it covers every
// protocol and subdomain. Then https://www., https://, and the http forms.
// A property this login cannot read (siteUnverifiedUser) is no match — that
// is the "I don't have access to this one" case, and it is reported as such.
// ---------------------------------------------------------------------------

export interface SiteEntry {
  siteUrl: string;
  permissionLevel: string;
}

export interface PropertyMatch {
  projectId: string;
  name: string;
  domain: string | null;
  /** Readable properties for this domain, best first. Empty: none. */
  candidates: string[];
  /** A property exists for the domain but this login cannot read it. */
  noAccess: boolean;
}

/** acme.com from sc-domain:acme.com, https://www.acme.com/, acme.com. */
export function propertyHost(siteUrl: string): string {
  return siteUrl
    .trim()
    .toLowerCase()
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "");
}

function rank(siteUrl: string): number {
  const u = siteUrl.toLowerCase();
  if (u.startsWith("sc-domain:")) return 0;
  if (u.startsWith("https://www.")) return 1;
  if (u.startsWith("https://")) return 2;
  if (u.startsWith("http://www.")) return 3;
  return 4;
}

/** Only a URL-prefix property at the site's root: a /blog/ property is not the client's whole site. */
function isRootProperty(siteUrl: string): boolean {
  if (siteUrl.startsWith("sc-domain:")) return true;
  return /^https?:\/\/[^/]+\/?$/i.test(siteUrl.trim());
}

export function matchProperties(clients: { projectId: string; name: string; domain: string | null | undefined }[], sites: SiteEntry[]): PropertyMatch[] {
  const byHost = new Map<string, SiteEntry[]>();
  for (const s of sites) {
    if (!isRootProperty(s.siteUrl)) continue;
    const h = propertyHost(s.siteUrl);
    byHost.set(h, [...(byHost.get(h) ?? []), s]);
  }
  return clients.map((c) => {
    const domain = c.domain ? propertyHost(c.domain) : null;
    const all = domain ? (byHost.get(domain) ?? []) : [];
    const readable = all.filter((s) => s.permissionLevel !== "siteUnverifiedUser");
    return {
      projectId: c.projectId,
      name: c.name,
      domain,
      candidates: readable.map((s) => s.siteUrl).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)),
      noAccess: all.length > 0 && readable.length === 0,
    };
  });
}
