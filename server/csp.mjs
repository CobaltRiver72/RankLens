// ---------------------------------------------------------------------------
// The app's Content-Security-Policy, sent twice on purpose.
//
// 1. As a response header (securityHeaders in index.mjs). Locally that is the
//    one the browser enforces.
// 2. As a <meta http-equiv> tag inside every HTML page the server sends (the
//    sign-in page and the SPA shell).
//
// The meta tag is the one that counts live. Hostinger's CDN (server: hcdn)
// REPLACES any Content-Security-Policy header from the app with its own
// `upgrade-insecure-requests`: its own HTTP→HTTPS 301 carries the same header
// before the request ever reaches Node, so the value is the edge's and no app
// header survives it. The edge does not touch the body, and a browser enforces
// every policy it is given (header and meta alike), so the page ends up under
// both: the edge's upgrade and this one.
//
// A meta policy cannot carry frame-ancestors (browsers ignore it there and log
// a warning), so it is left out of the tag. X-Frame-Options: DENY, which does
// reach the browser, covers framing.
// ---------------------------------------------------------------------------

/**
 * Where the file store's signed links point (server/filesApi.mjs answers /api/files/<sha> with a 302 to one): the R2 endpoint,
 * https://<account id>.r2.cloudflarestorage.com, or RANKLENS_R2_ENDPOINT when set. A browser checks a redirect against
 * img-src, so a kit image or an author headshot is blocked unless this origin is allowed. Empty when the file store isn't set up.
 */
export function r2Origin(env = process.env) {
  const endpoint = (env.RANKLENS_R2_ENDPOINT || "").trim();
  if (endpoint) {
    try {
      const u = new URL(endpoint);
      if (u.protocol === "https:" || u.protocol === "http:") return u.origin;
    } catch {
      /* fall through to the account id */
    }
  }
  const raw = (env.RANKLENS_R2_ACCOUNT_ID || "").trim();
  const id = (/[0-9a-f]{32}/i.exec(raw)?.[0] ?? "").toLowerCase();
  return id ? `https://${id}.r2.cloudflarestorage.com` : "";
}

/** Where the editor's iframes may come from (the same hosts as IFRAME_HOSTS in src/lib/html/sanitize.ts). */
export const FRAME_HOSTS = ["https://www.google.com", "https://maps.google.com", "https://www.youtube.com", "https://www.youtube-nocookie.com"];

/** The directives for an environment. */
export function directivesFor(env = process.env) {
  return [
  "default-src 'self'",
  // The map tiles behind Client → Location (src/components/PinMap.tsx): OpenStreetMap's own tile server. The file store's
  // R2 host: kit images and author headshots (see r2Origin). Images only.
  `img-src 'self' data: https://tile.openstreetmap.org${r2Origin(env) ? ` ${r2Origin(env)}` : ""}`,
  // 'unsafe-inline' for styles only: the app's CSS-in-JS and the Google
  // Fonts stylesheet both need it. Scripts stay strict.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "connect-src 'self'",
  // The editor's embeds (src/lib/html/sanitize.ts IFRAME_HOSTS: the one allow-list, kept in step by test/pr_editor_sanitize_check.ts):
  // the client's Google Business Profile map and directions, and YouTube videos. The sanitizer only lets those through.
  `frame-src ${FRAME_HOSTS.join(" ")}`,
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ];
}

const DIRECTIVES = directivesFor();

/** The full policy, for the response header. */
export const CSP_HEADER = DIRECTIVES.join("; ");

/** The same policy minus what a meta tag cannot carry. */
export const CSP_META = DIRECTIVES.filter((d) => !d.startsWith("frame-ancestors")).join("; ");

export const CSP_META_TAG = `<meta http-equiv="Content-Security-Policy" content="${CSP_META}">`;

/**
 * Put the meta policy into an HTML document: straight after the charset meta
 * (which should stay first in <head>), else straight after <head>. It has to
 * come before any <link> or <script>, because a meta policy only governs what
 * the parser meets after it.
 */
export function withCspMeta(html) {
  if (html.includes('http-equiv="Content-Security-Policy"')) return html;
  const charset = /<meta\s+charset=[^>]*>/i.exec(html);
  if (charset) {
    const at = charset.index + charset[0].length;
    return html.slice(0, at) + CSP_META_TAG + html.slice(at);
  }
  const head = /<head[^>]*>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + CSP_META_TAG + html.slice(at);
  }
  return html;
}
