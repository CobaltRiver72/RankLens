// ---------------------------------------------------------------------------
// /api/v1/*: the direct API for other apps (docs/LINKMAP-API-CONTRACT.md).
//
// Bearer-token auth only (server/integrationTokens.mjs); a session cookie is not
// accepted. Each route names the scope it needs. This file is the gate and the
// router; the routes themselves live with what they serve (the read API, the
// job queue, the results) and are registered here.
//
//   401  no / unknown / revoked token        403  the token lacks the route's scope
//   429  over 120 requests a minute (Retry-After)   404  no such route (after auth)
//
// Errors never carry client data or the token.
// ---------------------------------------------------------------------------

const MAX_BODY = 2 * 1024 * 1024;

export async function readJsonBody(req, max = MAX_BODY) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    // Too big: keep reading (and dropping) the rest, so the 413 reaches the caller on a clean connection instead of a reset
    // that also breaks its next request. A body far past the cap (10×) is cut off: that is no honest client.
    if (n > max * 10) throw Object.assign(new Error("body too large"), { status: 413 });
    if (n <= max) chunks.push(c);
  }
  if (n > max) throw Object.assign(new Error("body too large"), { status: 413 });
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("body is not JSON"), { status: 400 });
  }
}

/**
 * @param {{
 *   tokens: ReturnType<typeof import("./integrationTokens.mjs").createIntegrationTokens>,
 *   sendJson: (res: any, code: number, body: object) => void,
 *   routes?: { method: string, path: RegExp, scope: string | null, handler: (ctx: { req: any, res: any, url: URL, params: string[], token: any }) => Promise<void> | void }[],
 * }} o
 */
export function createV1Api({ tokens, sendJson, routes = [] }) {
  const table = [...routes];
  async function handle(req, res, url, { onAuthFail = () => 0 } = {}) {
    res.setHeader("Cache-Control", "no-store");
    const auth = tokens.check(req, null);
    if (!auth.ok) {
      if (auth.status === 401) {
        const retry = onAuthFail();
        if (retry) {
          res.setHeader("Retry-After", String(retry));
          return sendJson(res, 429, { ok: false, code: "rate-limited" }), true;
        }
      }
      if (auth.retryAfter) res.setHeader("Retry-After", String(auth.retryAfter));
      return sendJson(res, auth.status, { ok: false, code: auth.code }), true;
    }
    for (const r of table) {
      if (r.method !== req.method) continue;
      const m = r.path.exec(url.pathname);
      if (!m) continue;
      if (r.scope && !auth.token.scopes.includes(r.scope)) return sendJson(res, 403, { ok: false, code: "missing-scope", scope: r.scope }), true;
      let params;
      try {
        params = m.slice(1).map((x) => decodeURIComponent(x));
      } catch {
        return sendJson(res, 400, { ok: false, code: "bad-request", message: "The address has a malformed % escape." }), true;
      }
      try {
        await r.handler({ req, res, url, params, token: auth.token });
      } catch (e) {
        const status = Number.isInteger(e?.status) ? e.status : 500;
        if (status === 429 && e?.retryAfter) res.setHeader("Retry-After", String(e.retryAfter));
        // The message is ours (a missing field, a bad id); a surprise is not repeated to the caller.
        sendJson(res, status, { ok: false, code: e?.code ?? (status === 500 ? "server-error" : "bad-request"), message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
        if (status === 500) console.error("[ranklens] v1:", e?.stack || e);
      }
      return true;
    }
    // Unknown path or wrong method: say so only to a valid token.
    return sendJson(res, req.method === "GET" || req.method === "POST" ? 404 : 405, { ok: false, code: "not-found" }), true;
  }
  return { handle, add: (...r) => void table.push(...r) };
}
