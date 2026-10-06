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

const DIRECTIVES = [
  "default-src 'self'",
  // The map tiles behind Client → Location (src/components/PinMap.tsx): OpenStreetMap's own tile server, images only.
  "img-src 'self' data: https://tile.openstreetmap.org",
  // 'unsafe-inline' for styles only: the app's CSS-in-JS and the Google
  // Fonts stylesheet both need it. Scripts stay strict.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
];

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
