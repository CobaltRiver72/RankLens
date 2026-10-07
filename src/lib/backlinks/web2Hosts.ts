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
  // Added 2026-10-08 from tools/web2_scan.mjs over all 41 clients (docs/REVIEW-2026-10-08-final.md): the same spun-blog network, or free hosts where every user
  // gets a subdomain (keyword-plus-number subdomains and spun post titles for SFSC and Auto Protection Studio). The scan's "do not add" hosts are not here:
  // press-release copies (marketminute.com, newsnetmedia.com, mybluehost.me), profile pages (gravatar.com, dreamstime.com), an article directory (selfgrowth.com),
  // directories and a registry (bizlistusa.com, businesslistus.com, us.com), and SEO-sales spam the spam rules handle (itxoft.com, simplywebshop.shop, ...).
  "blogolize.com", "pages10.com", "blogocial.com", "onesmablog.com",
  "bloguetechno.com", "full-design.com", "tinyblogging.com", "pointblog.net",
  "tribunablog.com", "ampblogs.com", "ampedpages.com", "diowebhost.com",
  "canariblogs.com", "blogprodesign.com", "mybloglicious.com", "creacionblog.com",
  "blogkoo.com", "uzblog.net", "blog2news.com", "idblogz.com",
  "blogrenanda.com", "blogunok.com", "madmouseblog.com", "snack-blog.com",
  "suomiblog.com", "thenerdsblog.com", "worldblogged.com", "blazingblog.com",
  "blog-eye.com", "blogdigy.com", "blogolenta.com", "blogpayz.com",
  "blogpostie.com", "bluxeblog.com", "like-blogs.com", "tokka-blog.com",
  "ttblogs.com", "amoblog.com", "blogdosaga.com", "blogoscience.com",
  "blogrelation.com", "fitnell.com", "smblogsites.com", "theobloggers.com",
  "blogitright.com", "digitollblog.com", "fare-blog.com", "isblog.net",
  "izrablog.com", "mybjjblog.com", "newbigblog.com", "sharebyblog.com",
  "anchor-blog.com", "blogdon.net", "blogsidea.com", "educationalimpactblog.com",
  "eedblog.com", "liberty-blog.com", "livebloggs.com", "total-blog.com",
  "vblogetin.com", "activosblog.com", "alltdesign.com", "blog4youth.com",
  "blog5.net", "bloggazza.com", "blogsmine.com", "post-blogs.com",
  "articlesblogger.com", "bloggin-ads.com", "ivasdesign.com", "ja-blog.com",
  "mybuzzblog.com", "targetblogs.com", "tblogz.com", "blogars.com",
  "bloggerchest.com", "shotblogs.com", "wssblogs.com", "blogsvirals.com",
  "designertoblog.com", "thekatyblog.com", "bleepblogs.com", "blogdomago.com",
  "blogsvila.com", "blogtov.com", "aboutyoublog.com", "ageeksblog.com",
  "blogcudinti.com", "iyublog.com", "azzablog.com", "bloggadores.com",
  "pages.dev", "blogdemls.com", "bloggactivo.com", "verybigblog.com",
  "aioblogs.com", "dsiblogger.com", "imblogs.net", "qowap.com",
  "techionblog.com", "blogchaat.com", "blogdeazar.com", "bloggazzo.com",
  "blogscribble.com", "blogsuperapp.com", "buyoutblog.com", "estate-blog.com",
  "fireblogz.com", "mdkblog.com", "nizarblog.com", "timeblog.net",
  "tusblogos.com", "webbuzzfeed.com", "xzblogs.com", "epic-syndicate-link-baron-keyword.store",
  "seoexpress-master-digital-portal.store", "verified-digital-firm-seoexpress.store",
  // Found after the 2026-10-08 scan (too few links to show there; same network, seen in SFSC's /paint-protection-film/ score):
  "answerblogs.com",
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
