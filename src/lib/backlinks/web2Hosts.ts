// ---------------------------------------------------------------------------
// Web 2.0 hosts: blog-hosting platforms where anyone gets a subdomain (acme.blogspot.com). A link FROM one is a "Web 2.0" link.
//
// This is a LABEL, not a verdict: nothing is quarantined, no link is dropped, no count changes. It tells a reader (and LinkMap, through the
// read API's `sourceKind`) what kind of site a link comes from; what such a link is worth is for them to decide.
//
// One list, here. A host goes on it when it gives users their own subdomains. To find hosts to add, run tools/web2_scan.mjs against the clients' links
// (it lists hosts with many user subdomains and generic anchors), look at the sample, and add only the ones that really are blog hosts.
//
// Pure: no imports. The server, the MCP and the app load it.
// ---------------------------------------------------------------------------

/** Platforms whose users get `name.<platform>`. */
export const WEB2_HOSTS: readonly string[] = [
  "blogspot.com",
  "wordpress.com",
  "weebly.com",
  "wixsite.com",
  "tumblr.com",
  // The mass-blog network (one platform, many hosts):
  "thezenweb.com",
  "blogzet.com",
  "ezblogz.com",
  "blogminds.com",
];

/** Blogger also lives on a country address of its own (acme.blogspot.co.uk, acme.blogspot.com.au, acme.blogspot.de). */
const BLOGSPOT_COUNTRY = /^blogspot\.(?:[a-z]{2,3}|com?\.[a-z]{2})$/;

/** The host of an address or a bare host, lowercased, no www, no port, no path. Null when there is none. */
export function hostOfLink(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d)/.exec(s);
  if (scheme && !/^https?$/.test(scheme[1])) return null; // mailto:, javascript: and the like are not web addresses
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^[^@/]*@/, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

/**
 * "web2" when the host is a user's own subdomain of a platform on the list; otherwise null. `www.` alone is not a user, and the platform's own
 * address (blogspot.com, www.wordpress.com) is not a user's blog. Accepts a host or a full address.
 */
export function web2Kind(hostOrUrl: string | null | undefined): "web2" | null {
  const host = hostOfLink(hostOrUrl);
  if (!host) return null;
  const labels = host.split(".");
  for (let i = 1; i < labels.length - 1; i++) {
    const rest = labels.slice(i).join(".");
    if (!(WEB2_HOSTS as readonly string[]).includes(rest) && !BLOGSPOT_COUNTRY.test(rest)) continue;
    const user = labels.slice(0, i).filter((l) => l !== "www");
    return user.length ? "web2" : null;
  }
  return null;
}
