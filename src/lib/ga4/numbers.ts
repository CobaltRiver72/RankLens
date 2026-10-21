// ---------------------------------------------------------------------------
// The Analytics numbers, one function each, so a figure reads the same on every screen and in Claude's answer.
//
// "Visits" are GA4 sessions. Users are NEVER shown summed (they are not additive across days or pages).
// ---------------------------------------------------------------------------

/** a / b, 0 when b is 0 or either is not a number. */
export function ratio(a: number, b: number): number {
  const x = Number(a);
  const y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && y > 0 ? x / y : 0;
}

/** Share of visits that stayed (GA4's engaged sessions): engaged / visits, 0 to 1. */
export function stayedRate(engaged: number, sessions: number): number {
  return Math.min(1, ratio(engaged, sessions));
}

/** Leads per visit, 0 to 1 and beyond (a visit can send two leads). */
export function leadRate(leads: number, sessions: number): number {
  return ratio(leads, sessions);
}

/** Average seconds on the site per visit. */
export function avgSeconds(engagementSeconds: number, sessions: number): number {
  return ratio(engagementSeconds, sessions);
}

/** Change from before to now as a fraction (0.25 = up a quarter); null when there is no before. */
export function changeRatio(before: number, now: number): number | null {
  return before > 0 ? (now - before) / before : null;
}

/** The numbers GA-2 and the MCP show for a group of rows, all through the functions above. */
export interface TrafficTotals {
  sessions: number;
  engaged: number;
  engSeconds: number;
  keyEvents: number;
  leads: number;
}

export function withRates(t: TrafficTotals): TrafficTotals & { stayed: number; leadRate: number; avgSeconds: number } {
  return { ...t, stayed: stayedRate(t.engaged, t.sessions), leadRate: leadRate(t.leads, t.sessions), avgSeconds: avgSeconds(t.engSeconds, t.sessions) };
}
