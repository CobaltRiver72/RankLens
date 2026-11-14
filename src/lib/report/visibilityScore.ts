// FIX 17, stage 7: the search visibility score, made to fit the cards it summarises.
//
// It was the average, over every market (a service in a city), of five place values weighted by each market's monthly searches. Two things made it read 1/100 beside
// 40% to 80% cards (Alta Mere, DecoTinting, Orlando; Buffalo 11, Auto Protection Studio 14):
//   - the markets were weighted by raw search volume, so one broad search the shop does not show for ("window tinting in Texas", "paint protection film") outweighed every
//     local market the shop does show in, and every market outside the shop's area counted as a loss;
//   - a Google result counted as its share of the clicks a #1 gets (#5 is about a tenth), while the card above says "36% of your searches on page 1".
// Now the score is the average of the cards it sits beside: Google page 1, map top 3, map grids and, for a package with AI, AI answers. Each card is the share of the
// searches (or map spots, or answers) that are good. One plain line says what it is made of. Last month's score is the average of last month's cards, and only when every
// card in this month's score has a last month to be compared with (the same rule as each card's own change). Pure.

export type ScoreKey = "google" | "map" | "area" | "ai";
export interface ScorePart { key: ScoreKey; now: number; before: number | null }
const WORD: Record<ScoreKey, string> = { google: "Google page 1", map: "map top 3", area: "map grids", ai: "AI answers" };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export interface Score { share: number; was: number | null; parts: ScorePart[]; line: string }
/** The score of the cards that have a number (null: none has). */
export function visibilityScore(parts: readonly { key: ScoreKey; now: number | null; before: number | null }[]): Score | null {
  const have = parts.filter((p): p is ScorePart => p.now != null);
  if (!have.length) return null;
  const share = Math.round(mean(have.map((p) => p.now)));
  const was = have.every((p) => p.before != null) ? Math.round(mean(have.map((p) => p.before as number))) : null;
  return { share, was, parts: have, line: `The average of ${list(have.map((p) => `${WORD[p.key]} (${p.now}%)`))}.` };
}
/** The scores' own words for a change. */
export const moveOf = (share: number, was: number | null): "up" | "down" | "same" | "first" => (was == null ? "first" : share - was >= 2 ? "up" : was - share >= 2 ? "down" : "same");
