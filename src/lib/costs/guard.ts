// ---------------------------------------------------------------------------
// Costs never hold card or bank details (docs/COSTS-PLAN.md §1, the same rule as `record_cost`): an invoice number may be recorded, a card number, an
// IBAN or an account number may not. This looks through the free text of a cost (vendor, note, invoice reference, evidence) for anything that looks like one.
//
// Pure.
// ---------------------------------------------------------------------------

import { looksLikePaymentDetails } from "../placement/costs.ts";

/** A run of 13–19 digits (spaces or dashes between), an IBAN-shaped word, or an account / routing number written out. */
export function paymentDetailsIn(text: string | null | undefined): string | null {
  const s = String(text ?? "");
  if (!s) return null;
  // A card number stands on its own: digits glued to letters ("LE1791928667553670", a marketplace order) are part of another code.
  for (const m of s.matchAll(/(?<![A-Za-z0-9])(?:\d[ -]?){12,18}\d(?![A-Za-z0-9])/g)) if (looksLikePaymentDetails(m[0])) return "a card number";
  for (const m of s.matchAll(/\b[A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]){11,30}\b/g)) if (looksLikePaymentDetails(m[0])) return "an IBAN";
  if (/\b(?:routing|aba|sort[ -]?code|account|acct|iban|swift)\b[^\n]{0,24}?\d{6,}/i.test(s)) return "a bank account or routing number";
  if (/\b(?:cvv|cvc|security code)\b[^\n]{0,12}\d{3,4}/i.test(s)) return "a card security code";
  return null;
}

export const PAYMENT_REFUSAL = "That looks like a card number or bank account. Only the vendor's invoice or receipt number goes on record.";
