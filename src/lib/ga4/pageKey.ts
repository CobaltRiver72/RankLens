// ---------------------------------------------------------------------------
// One join key for a Search Console page URL and a GA4 landing page, so the two sources land on the same row.
//
// Search Console reports `https://www.x.com/ppf/?utm_source=GBP`; GA4 reports hostName `x.com` and landingPage `/ppf/`. Both give
// `x.com/ppf`. The key is: host lowercased, without a leading "www." or a port; path percent-decoded and lowercased; the query and
// the #fragment dropped; any trailing slash dropped (the root is "/"); a final index.html / index.php dropped.
//
// It is the same key the rest of the app already uses for GSC pages (pageKey in src/lib/rank/trackedPositions.ts) for every URL
// that has no capital letters, no %-escapes and no index file, so a page does not split in two. Pure, no imports.
// ---------------------------------------------------------------------------

function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path.replace(/%[0-9a-f]{2}/gi, (m) => {
      try {
        return decodeURIComponent(m);
      } catch {
        return m;
      }
    });
  }
}

function tidyPath(raw: string): string {
  let path = raw.split("#")[0].split("?")[0];
  path = decode(path).toLowerCase().replace(/\/{2,}/g, "/");
  path = path.replace(/\/index\.(html?|php|aspx?)$/, "/");
  path = path.replace(/\/+$/, "");
  return path === "" ? "/" : path.startsWith("/") ? path : `/${path}`;
}

function tidyHost(raw: string): string {
  return raw.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
}

/**
 * The join key for a full URL ("https://www.x.com/ppf/?a=1"), a scheme-less one ("x.com/ppf/") or a host and path ("x.com", "/ppf/") given
 * as two arguments. Returns "" for nothing.
 */
export function pageJoinKey(urlOrHost: string | null | undefined, landingPath?: string | null): string {
  const first = String(urlOrHost ?? "").trim();
  if (landingPath !== undefined && landingPath !== null) {
    // GA4: hostName and landingPage (path plus query). "(not set)" is GA4's word for no landing page.
    if (!first) return "";
    const p = String(landingPath).trim();
    return `${tidyHost(first)}${p === "" || p === "(not set)" ? "/" : tidyPath(p)}`;
  }
  if (!first) return "";
  const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]+)([^?#]*)/i.exec(first) ?? /^([^/?#]+)([^?#]*)/.exec(first);
  if (!m) return first.toLowerCase();
  return `${tidyHost(m[1])}${tidyPath(m[2] || "/")}`;
}

/** The path part of a join key ("x.com/ppf" → "/ppf"). */
export function pathOfKey(key: string): string {
  const i = key.indexOf("/");
  return i === -1 ? "/" : key.slice(i);
}

/** The host part of a join key ("x.com/ppf" → "x.com"). */
export function hostOfKey(key: string): string {
  const i = key.indexOf("/");
  return i === -1 ? key : key.slice(0, i);
}
