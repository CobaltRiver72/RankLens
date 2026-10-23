// The day the spend guard counts in: a calendar day in America/Los_Angeles (Pacific time, with its daylight saving), not UTC. The "today"
// total, the daily ceilings and the daily spend log all roll over at Pacific midnight, so the total no longer drops in the middle of the
// owner's evening (it used to restart at 5 pm or 4 pm Pacific). Only the DAY LABEL moves: every stored timestamp stays a plain UTC instant.
//
// Pure: no I/O. `Intl` knows the zone's rules (both DST changes), so there is no hand-made offset table to go stale.

export const SPEND_TIME_ZONE = "America/Los_Angeles";

const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: SPEND_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** yyyy-mm-dd of the Pacific calendar day an instant (ms since the epoch) falls in. */
export function spendDay(ms = Date.now()) {
  return fmt.format(new Date(ms));
}

/** What a status says about when the day ends. */
export const SPEND_RESETS = "midnight Pacific (America/Los_Angeles)";
