// The tools' side of the confirm token for paid actions (server/paidConfirm.mjs). The server quotes the price itself and signs it; the paid call must
// send the token back. A tool's preview carries the token (from a quote request, which never runs anything); the confirmed call passes it as
// `confirmToken`. Without it the server refuses (428 + the quote), so a paid action cannot run on a bare `confirm: true`.
import { z } from "zod";

export const CONFIRM_TOKEN = z
  .string()
  .optional()
  .describe("The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes.");

/** Headers that ask the server for a quote only: nothing runs, whatever the route. */
export const QUOTE_HEADERS = { "x-ranklens-quote": "1" };
/** Headers that carry the token on the paid call. */
export const confirmHeaders = (token) => (token ? { "x-ranklens-confirm": String(token) } : {});

/** The quote object out of a server answer to a quote request, or null (a route that is not gated, or a person's session). */
export const quoteOf = (body) => (body && typeof body === "object" && body.quote && typeof body.quote.confirmToken === "string" ? body.quote : null);

/** What a tool says when `confirm: true` came without the token. */
export const NEEDS_TOKEN = "confirm: true needs the confirmToken from the preview of this exact action (the server signs the price in it). Nothing was run: take it from the preview, say the price to the owner, and pass it back after their yes.";
