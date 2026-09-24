// ---------------------------------------------------------------------------
// The one way a URL from DATA becomes an href.
//
// Link targets in this app come from backlink exports, crawls, provider
// responses and client records — strangers write most of them. React renders
// `href="javascript:…"` as given (18.x only warns), and a click then runs that
// script with this origin's IndexedDB and localStorage (provider keys among
// them). The hosted CSP blocks it; local dev has no CSP at all.
//
// So: http(s) only. A scheme-less value ("example.com/page") is treated as a
// host and given https://; anything with any other scheme — javascript:,
// data:, vbscript:, file:, blob: — is refused.
// ---------------------------------------------------------------------------

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/** An http(s) href for `raw`, or undefined when it cannot safely be one. */
export function safeHref(raw: string | null | undefined): string | undefined {
  if (raw == null) return undefined;
  // Browsers ignore ASCII whitespace and control characters inside a scheme,
  // so "java\tscript:" is javascript:. Strip them before looking.
  const s = String(raw).replace(/[\u0000- \u007f]+/g, "");
  if (!s) return undefined;
  const m = SCHEME.exec(s);
  // "host:8080/path" looks like a scheme followed by digits; that is a port.
  const hasScheme = !!m && !/^[a-z][a-z0-9+.-]*:\d/i.test(s);
  const candidate = hasScheme ? s : s.startsWith("//") ? `https:${s}` : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    if (!u.hostname) return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}
