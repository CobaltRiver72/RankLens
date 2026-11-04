export const MIN_AI_READINGS = 10;
export interface OverviewCounts { searches: number; shown: number; readable: number; named: number; }
export function overviewWords(c: OverviewCounts): string {
  return `Google showed an AI box on ${c.shown} of ${c.searches} searches we checked. When it did, it named you ${c.named} times.${c.readable < MIN_AI_READINGS ? " Too few readings yet." : ""}`;
}
