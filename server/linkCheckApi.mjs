// ---------------------------------------------------------------------------
// POST /api/links/check — "does this link's target answer?", for the editor's links panel (docs/PR-EDITOR-PLAN.md, checks).
//
// The browser can't ask other sites (CORS, and the app's CSP allows connect-src 'self' only), so the server does: a HEAD request per URL
// (a GET when a site refuses HEAD), through companion/net.mjs's safeFetch — no private addresses, one deadline, redirects followed and
// reported. Free: no API, no spend. Signed-in only (the session gate sits in front of every /api route). A few URLs per call, a few
// calls per minute.
//
//   body  { urls: string[] }            at most MAX_URLS, http(s) only
//   200   { ok: true, results: [{ url, status, ok, finalUrl?, redirected?, error? }] }
// ---------------------------------------------------------------------------
import { safeFetch } from "../companion/net.mjs";
import { readJsonBody } from "./v1Api.mjs";

export const MAX_URLS = 12;
const TIMEOUT_MS = 25_000;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/** One URL: HEAD, then GET if the site refuses HEAD. Never throws. */
export async function checkOne(url, fetchImpl = safeFetch) {
  let u;
  try {
    u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("not http(s)");
  } catch {
    return { url, status: null, ok: false, error: "That is not a web address." };
  }
  const attempt = async (method) => {
    const res = await fetchImpl(u, { method, timeoutMs: TIMEOUT_MS, maxRedirects: 5, headers: { "user-agent": UA, accept: "*/*" }, maxBytes: 64 * 1024 });
    try {
      // The status is all that is wanted: drop the body.
      await res.body?.cancel?.();
    } catch {
      /* nothing to drop */
    }
    return res;
  };
  try {
    let res = await attempt("HEAD");
    if (res.status === 405 || res.status === 501 || res.status === 403) res = await attempt("GET");
    return { url, status: res.status, ok: res.status >= 200 && res.status < 400, ...(res.redirected || (res.url && res.url !== u.toString()) ? { redirected: true, finalUrl: String(res.url) } : {}) };
  } catch (e) {
    return { url, status: null, ok: false, error: e?.name === "AbortError" ? "It did not answer in time." : (e?.name === "BlockedAddressError" || e?.code === "ERR_BLOCKED_ADDRESS" || /private|blocked/i.test(String(e?.message))) ? "That address is not a public website." : "It could not be reached." };
  }
}

/** @returns {(req, res, url) => Promise<boolean>} true when handled */
export function createLinkCheckApi({ sendJson, fetchImpl = safeFetch }) {
  return async function handle(req, res, url) {
    if (url.pathname !== "/api/links/check") return false;
    if (req.method !== "POST") return sendJson(res, 405, { ok: false, code: "method-not-allowed" }), true;
    let body;
    try {
      body = await readJsonBody(req, 20_000);
    } catch (e) {
      return sendJson(res, e?.status || 400, { ok: false, code: "bad-body", message: String(e?.message || e) }), true;
    }
    const urls = [...new Set((Array.isArray(body?.urls) ? body.urls : []).map((u) => String(u).trim()).filter(Boolean))].slice(0, MAX_URLS);
    if (!urls.length) return sendJson(res, 400, { ok: false, code: "no-urls", message: "Send { urls: [...] }." }), true;
    const results = [];
    for (let i = 0; i < urls.length; i += 4) results.push(...(await Promise.all(urls.slice(i, i + 4).map((u) => checkOne(u, fetchImpl)))));
    return sendJson(res, 200, { ok: true, results }), true;
  };
}
