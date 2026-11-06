export const MIN_AI_READINGS = 10;
export interface OverviewCounts { searches: number; shown: number; readable: number; named: number; }
export function overviewWords(c: OverviewCounts): string {
  if (!c.searches) return "Google's AI box was not checked for this search in this period.";
  const checked = `Google showed an AI box on ${c.shown} of ${c.searches} searches we checked.`;
  if (!c.shown) return checked;
  if (!c.readable) return `${checked} No readable AI-box answer was retained, so naming could not be measured.`;
  return `${checked} Of ${c.readable} readable AI-box answers, ${c.named} named you.${c.shown > c.readable ? ` ${c.shown - c.readable} shown boxes had no readable answer retained.` : ""}${c.readable < MIN_AI_READINGS ? " Too few readings yet." : ""}`;
}
