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
//
// Every route an MCP tool can reach that buys something is gated this way (2026-11-03): run, serp-jobs, companion jobs, ai/tick, and now the map grid scan, GBP reads
// and extras (pull, monthly switch), nearby shops, find-listing, volumes, screenshots, difficulty, backlink pulls and fetches (all four APIs), the AI runs (prompts, keywords,
// pilot, discovery) and the research pulls and monthly switch. A route that has a dry run (no confirm=1) answers it as before and, to the MCP only, adds `quote` to it
// (`withQuote`); the confirmed call goes through `gate`. The price is whatever the route already works out for its own dry run, in dollars or in the API's units (`priceOfEstimate`).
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

/**
 * The price a provider estimate stands for, in the one number the token binds: dollars, or the units of the API that counts in units
 * (Ahrefs, Semrush, Mangools rows). Estimates are the objects the routes already show: { dataforseoUsd } | { ahrefsUnits } | { semrushUnits } | { mangoolsRows }.
 * @returns {{ priceUsd: number, unit: string }}
 */
export function priceOfEstimate(e) {
  if (Number(e?.dataforseoUsd) > 0) return { priceUsd: Number(e.dataforseoUsd), unit: "usd" };
  if (Number(e?.ahrefsUnits) > 0) return { priceUsd: Number(e.ahrefsUnits), unit: "Ahrefs units" };
  if (Number(e?.semrushUnits) > 0) return { priceUsd: Number(e.semrushUnits), unit: "Semrush units" };
  if (Number(e?.mangoolsRows) > 0) return { priceUsd: Number(e.mangoolsRows), unit: "Mangools rows" };
  return { priceUsd: 0, unit: "usd" };
}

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

  /** The quote a caller is shown: the price (dollars, or `units` of something that is not dollars), the token and when it runs out. */
  function quoteOf({ route, params, priceUsd, unit = "usd", summary }) {
    const q = issue({ route, params, priceUsd });
    return { route, ...(unit === "usd" ? { priceUsd: +Number(priceUsd).toFixed(6) } : { units: Number(priceUsd), unit }), ...(summary ? { summary } : {}), confirmToken: q.confirmToken, expiresAt: q.expiresAt };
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
    return {
      status: quoteOnly ? 200 : 428,
      body: {
        ok: quoteOnly,
        ...(quoteOnly ? { dryRun: true } : { code: "confirm-token-required" }),
        quote: quoteOf({ route, params, priceUsd, unit, summary }),
        message: `Nothing was run. This would cost up to ${unit === "usd" ? `$${Number(priceUsd).toFixed(4)}` : `${Number(priceUsd)} ${unit}`}. Say the price to the owner; after their yes, run it again with the confirmToken from this quote.`,
      },
    };
  }

  /**
   * A route's own dry-run answer (what the app shows: the plan and the price), plus the quote when the request comes from the MCP, so the
   * tool's preview carries the token the confirmed call must send. Nothing else about the answer changes; a person in the app gets it as it was.
   */
  function withQuote(req, body, { route, params, priceUsd, unit = "usd", summary }) {
    if (!fromMcp(req) || !(Number(priceUsd) > 0)) return body;
    return { ...body, quote: quoteOf({ route, params, priceUsd, unit, summary }) };
  }

  return { issue, check, gate, withQuote };
}
