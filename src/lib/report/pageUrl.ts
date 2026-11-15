// One page, one line (Kalraj, Fix 14 item 4). Search Console and Analytics list the same page under many addresses: with and without "www", http and https,
// a trailing slash, "index.html", a "#section", or tracking in the query string ("/?utm_source=gbp", "/?fbclid=..."). A shop owner reads all of those as ONE page, so
// every report table that lists pages merges them first. Pure.

/** Query keys that really name a different page on some sites (WordPress "?p=123", "?page_id=45"); every other key is tracking or a filter and is dropped. */
const PAGE_KEYS = new Set(["p", "page_id", "cat", "product", "post"]);

/** The page's one address ("shop.com/ceramic-coating"): no protocol, "www.", fragment, tracking query, "index.html" or trailing slash; host in lower case. */
export function canonicalPage(address: string | null | undefined): string {
  const raw = String(address ?? "").trim();
  if (!raw) return "";
  let host = "";
  let path = raw;
  let search = "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : raw.startsWith("/") ? `https://x.invalid${raw}` : `https://${raw}`);
    host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "x.invalid") host = "";
    path = u.pathname;
    const keep = [...u.searchParams].filter(([k]) => PAGE_KEYS.has(k.toLowerCase())).sort(([a], [b]) => a.localeCompare(b));
    search = keep.length ? `?${keep.map(([k, v]) => `${k.toLowerCase()}=${v}`).join("&")}` : "";
  } catch {
    path = raw.replace(/[#?].*$/, "");
  }
  path = path.replace(/\/index\.(?:html?|php|aspx?)$/i, "/").replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep as typed */
  }
  return `${host}${path.toLowerCase()}${search}`;
}

/** A page that is the site's own plumbing (privacy policy, terms, a login or cart, a CRM page): never a page a shop owner is told about (FIX 18 R13). */
export function isSystemPage(address: string | null | undefined): boolean {
  const path = canonicalPage(address).replace(/^[^/]*/, "");
  const ONLY = new Set(["privacy", "policy", "terms", "conditions", "and", "of", "use", "service", "services", "cookie", "cookies", "crm", "sitemap", "login", "log", "in", "signin", "sign", "cart", "checkout", "my", "account", "wp", "admin", "thank", "you", "thanks", "unsubscribe", "disclaimer", "accessibility", "statement", "xml", "php", "html"]);
  const KEY = new Set(["privacy", "terms", "cookie", "cookies", "crm", "sitemap", "login", "signin", "cart", "checkout", "wp", "unsubscribe", "disclaimer", "thank", "thanks"]);
  // a segment made ONLY of plumbing words ("privacy-policy-crm", "terms-and-conditions", "cookie-policy-2"); a blog title that has the word "privacy" among others is not
  return path.split("/").filter(Boolean).some((seg) => { const w = seg.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x && !/^\d+$/.test(x)); return w.length > 0 && w.every((x) => ONLY.has(x)) && w.some((x) => KEY.has(x)); });
}

export interface PageStats {
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}

/**
 * Rows with the same canonical page become one row: clicks and times shown added up, the average place weighted by times shown, the address kept as the variant
 * with the most clicks. Order of first appearance.
 */
export function mergePageRows<T extends PageStats>(rows: readonly T[]): T[] {
  const by = new Map<string, { row: T; best: T; weighted: number; weight: number }>();
  for (const r of rows) {
    const key = canonicalPage(r.page) || r.page;
    const w = r.impressions > 0 ? r.impressions : 1;
    const cur = by.get(key);
    if (!cur) by.set(key, { row: { ...r }, best: r, weighted: r.position * w, weight: w });
    else {
      cur.row.clicks += r.clicks;
      cur.row.impressions += r.impressions;
      cur.weighted += r.position * w;
      cur.weight += w;
      if (r.clicks > cur.best.clicks) cur.best = r;
    }
  }
  return [...by.values()].map(({ row, best, weighted, weight }) => ({ ...row, page: best.page, position: Math.round((weighted / weight) * 10) / 10 }));
}

/**
 * The name each row is shown under. Two pages that really differ but read the same ("Ceramic coating page" at /ceramic-coating and /services/ceramic-coating)
 * are told apart by their address, so a table never lists one name twice with different numbers.
 */
export function pageLabels(pages: readonly string[], name: (page: string) => string): string[] {
  const names = pages.map(name);
  const seen = new Map<string, number>();
  for (const n of names) seen.set(n, (seen.get(n) ?? 0) + 1);
  return pages.map((p, i) => {
    if ((seen.get(names[i]) ?? 0) < 2) return names[i];
    // told apart in words (never an address): "Window tinting page (elkhart in, window tinting)"
    const words = (canonicalPage(p).replace(/^[^/]*/, "") || "/").split("/").filter(Boolean).map((seg) => seg.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ")).join(", ");
    return words ? `${names[i]} (${words})` : `${names[i]} (home)`;
  });
}
