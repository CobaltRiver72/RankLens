// The two ways a report says "it changed", kept apart on purpose (Kalraj, Fix 14 item 5).
//
//  - A COUNT (clicks, times shown, visits, leads) changes by a percentage: (new - old) / old, rounded to 1 decimal. Clicks 3 to 37 is "up 1133.3%".
//    The percentage stays even when the earlier month was small: the numbers beside it say how small.
//  - A RATE (click rate, share of spots in the top 3) changes by POINTS: new rate - old rate, both already in percent. 5.3% to 2.1% is "down 3.2 points",
//    never "down 60.4%" in a place that reads as points, and never "3.2%".
//
// Pure. Every report part that prints a change calls one of these two, so the rule lives in one place.

const round1 = (n: number) => Math.round(n * 10) / 10;

/** (now - before) / before as a percentage, 1 decimal. Null when there is nothing to divide by (no earlier number, or it was 0). */
export const percentChange = (now: number | null | undefined, before: number | null | undefined): number | null =>
  now == null || before == null || !Number.isFinite(now) || !Number.isFinite(before) || !before ? null : Math.round(((now - before) / before) * 1000) / 10;

/** The change of a rate in percentage points (both rates in percent: 5.3 and 2.1 give -3.2). Null when either is missing. */
export const pointChange = (nowRate: number | null | undefined, beforeRate: number | null | undefined): number | null =>
  nowRate == null || beforeRate == null || !Number.isFinite(nowRate) || !Number.isFinite(beforeRate) ? null : round1(nowRate - beforeRate);

/** "up 3.2 points" / "down 3.2 points" / "no change". Points only, never a percent sign. */
export const pointsText = (points: number | null): string => (points == null ? "" : points === 0 ? "no change" : `${points > 0 ? "up" : "down"} ${Math.abs(points)} point${Math.abs(points) === 1 ? "" : "s"}`);

/** "up 1,133.3%" / "down 12%" / "no change" (a count's change, with the sign said in words). */
export const percentText = (pct: number | null): string => (pct == null ? "" : pct === 0 ? "no change" : `${pct > 0 ? "up" : "down"} ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(Math.abs(pct))}%`);
