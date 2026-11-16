// ---------------------------------------------------------------------------
// A result wrapped as google.com/goto?url=... (FIX 21): Google sometimes shows a shop's result through its own redirect. DataForSEO then reports the
// result's domain as google.com, so the shop looked absent from the results ("Not in top 20" where it ranked). This unwraps the address to the
// site it points to. ONE choke point: the stored check's results are re-read through it (server/serpGotoReread.mjs), new checks are stored through
// it (server/marketStore.mjs addCheck), and `domainOf` (rank/competitors.ts) reads it for results kept in the vault.
//
// The address after `url=` (or `q=`) is usually percent-encoded; it can also be base64. Both are read: decode, then take the first http(s) address.
// Pure: the app, the server, the MCP and the tests load it.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";

const GOOGLE_HOST = /^(?:www\.)?google\.[a-z.]{2,6}$/i;

const hostOfUrl = (u: string): string | null => {
  const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]+)/i.exec(u.trim());
  return m ? m[1].toLowerCase().replace(/:\d+$/, "") : null;
};

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
};

/** An http(s) address from a parameter value: as is, percent-decoded twice at most, or base64 (url-safe or plain). null when none. */
function addressIn(value: string): string | null {
  let v = value.trim();
  for (let i = 0; i < 2 && !/^https?:\/\//i.test(v); i++) v = decode(v);
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[A-Za-z0-9_\-+/=]{16,}$/.test(v)) {
    try {
      const b = typeof atob === "function" ? atob(v.replace(/-/g, "+").replace(/_/g, "/")) : Buffer.from(v, "base64").toString("latin1");
      const m = /https?:\/\/[^\s"'<>\\]+/i.exec(b);
      if (m) return m[0];
    } catch {
      /* not base64 */
    }
  }
  return null;
}

/** The site a google.<tld>/goto?url=... (or /url?q=...) address points to, as an address; null when `url` is not such a wrapper. */
export function unwrapGoto(url: string | null | undefined): string | null {
  const raw = String(url ?? "").trim();
  if (!raw) return null;
  const host = hostOfUrl(raw);
  if (!host || !GOOGLE_HOST.test(host)) return null;
  const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]+(\/[^?#]*)?(?:\?([^#]*))?/i.exec(raw);
  const path = (m?.[1] ?? "").toLowerCase();
  if (path !== "/goto" && path !== "/url" && path !== "/goto/") return null;
  const query = m?.[2] ?? "";
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).toLowerCase();
    if (key !== "url" && key !== "q") continue;
    const target = addressIn(part.slice(eq + 1));
    if (target) {
      // A wrapper around another google address is not the shop's site.
      const th = hostOfUrl(target);
      if (th && !GOOGLE_HOST.test(th)) return target;
    }
  }
  return null;
}

/**
 * The domain a result belongs to when it is goto-wrapped (the site the wrapper points to), else null. `it.url` is the wrapper;
 * `it.domain` is DataForSEO's google.com. A result that is not wrapped answers null: the caller keeps its own domain.
 */
export function wrappedDomain(it: { domain?: string | null; url?: string | null }): string | null {
  const target = unwrapGoto(it.url);
  return target ? (normalizeDomain(target) ?? null) : null;
}
