// ---------------------------------------------------------------------------
// A confirm token for paid actions asked for by Claude's MCP tools (security audit 2026-10-27, "can anything spend without the owner's confirm?").
//
// Before: the `confirm: true` on a paid MCP tool was a flag the model set itself, not tied to any price, and three routes (serp-jobs/start,
// market/run, ai/tick) spent with no confirm at all. The daily ceilings were the only server-side control.
//
// Now: a paid route, when the request comes from the MCP (x-ranklens-source: claude-mcp), does not run on a bare call. It answers with a QUOTE:
// the price it worked out itself and a `confirmToken`, an HMAC over (route, the parameters that matter, the price, an expiry). The paid call
// must send that token back (x-ranklens-confirm). The server recomputes the price at that moment and refuses when the token is missing, for
// another route or other parameters, expired, forged, or when the price has grown beyond what the token was issued for.
//
// A person in the app is not gated (the app shows the price and asks, and a person is not a prompt-injected model). Scheduled runs never go
// through here: they are server-internal calls. The daily ceilings stay as they were, behind this.
//
// Protocol: `x-ranklens-quote: 1` asks for the quote only (nothing runs). `x-ranklens-confirm: <token>` carries the token on the paid call.
// A call with neither, from the MCP, is answered with 428 and the quote, so a caller that forgot the dry run still learns the price.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";

export const QUOTE_HEADER = "x-ranklens-quote";
export const CONFIRM_HEADER = "x-ranklens-confirm";
const TTL_MS = 15 * 60 * 1000;

/** Stable JSON: object keys sorted, so the same parameters always hash the same. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

/** Does this request come from one of Claude's MCP tools? Only a label the MCP sets; the gate is for a model working through its tools. */
export const fromMcp = (req) => String(req?.headers?.["x-ranklens-source"] ?? "").trim() === "claude-mcp";

/** A quote request: from the MCP, asking for a price and nothing else (the gate answers it without running anything, so it is not a spend). */
export const isQuoteRequest = (req) => fromMcp(req) && String(req?.headers?.[QUOTE_HEADER] ?? "").trim() === "1";

const cents = (usd) => Math.max(0, Math.ceil((Number(usd) || 0) * 1_000_000 - 1e-6)); // millionths of a dollar, rounded up

/**
 * @param {{ secret: string | Buffer, now?: () => number, ttlMs?: number }} o
 */
export function createPaidConfirm({ secret, now = Date.now, ttlMs = TTL_MS }) {
  const key = crypto.createHmac("sha256", secret).update("ranklens-paid-confirm-v1").digest();
  const sign = (route, params, micro, exp) => crypto.createHmac("sha256", key).update(`${route}\n${canonical(params)}\n${micro}\n${exp}`).digest("base64url");

  /** A token for this route + these parameters at this price. */
  function issue({ route, params, priceUsd }) {
    const micro = cents(priceUsd);
    const exp = now() + ttlMs;
    return { confirmToken: `${micro}.${exp}.${sign(route, params, micro, exp)}`, expiresAt: exp };
  }

  /** @returns {{ ok: true } | { ok: false, code: string, reason: string }} */
  function check(token, { route, params, priceUsd }) {
    const m = /^(\d{1,15})\.(\d{10,16})\.([A-Za-z0-9_-]{43})$/.exec(String(token ?? "").trim());
    if (!m) return { ok: false, code: "confirm-token-invalid", reason: "That confirm token is not one this server issued." };
    const [, micro, exp, sig] = m;
    const want = Buffer.from(sign(route, params, micro, exp));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, code: "confirm-token-invalid", reason: "That confirm token is for something else (another action, client or list), or not one this server issued. Ask for a fresh quote." };
    if (Number(exp) < now()) return { ok: false, code: "confirm-token-expired", reason: "That confirm token has expired (they last 15 minutes). Ask for a fresh quote." };
    if (cents(priceUsd) > Number(micro)) return { ok: false, code: "confirm-token-price-changed", reason: `The price is now higher than the quote you confirmed ($${(Number(micro) / 1e6).toFixed(4)}). Ask for a fresh quote and say the new price to the owner.` };
    return { ok: true };
  }

  /**
   * The gate for one paid route. Call it BEFORE anything is spent, with the price the route has just worked out.
   * @returns {null | { status: number, body: object }} null: go ahead. Otherwise answer with `body` and run nothing.
   */
  function gate(req, { route, params, priceUsd, unit = "usd", summary }) {
    if (!fromMcp(req)) return null;
    const h = (k) => String(req.headers?.[k] ?? "").trim();
    const quoteOnly = h(QUOTE_HEADER) === "1"; // a quote request never runs anything, even at a price of nothing
    if (!quoteOnly && !(Number(priceUsd) > 0)) return null; // nothing to spend: nothing to confirm
    const token = h(CONFIRM_HEADER);
    if (!quoteOnly && token) {
      const v = check(token, { route, params, priceUsd });
      if (v.ok) return null;
      return { status: 409, body: { ok: false, code: v.code, message: v.reason } };
    }
    const q = issue({ route, params, priceUsd });
    return {
      status: quoteOnly ? 200 : 428,
      body: {
        ok: quoteOnly,
        ...(quoteOnly ? { dryRun: true } : { code: "confirm-token-required" }),
        quote: { route, ...(unit === "usd" ? { priceUsd: +Number(priceUsd).toFixed(6) } : { units: Number(priceUsd), unit }), ...(summary ? { summary } : {}), confirmToken: q.confirmToken, expiresAt: q.expiresAt },
        message: `Nothing was run. This would cost up to ${unit === "usd" ? `$${Number(priceUsd).toFixed(4)}` : `${Number(priceUsd)} ${unit}`}. Say the price to the owner; after their yes, run it again with the confirmToken from this quote.`,
      },
    };
  }

  return { issue, check, gate };
}
