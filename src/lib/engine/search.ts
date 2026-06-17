// "Match + close" search: exact > prefix > substring > token-overlap > fuzzy,
// returning a ranked score so close matches surface below exact ones.

function norm(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, " ");
}

/** Levenshtein distance with a small early-exit cap. */
export function levenshtein(a: string, b: string, max = 8): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  let prev = new Array(bl + 1);
  let curr = new Array(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ac = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cost = ac === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > max) return max + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[bl];
}

/** Best per-token coverage: exact token = 1, near-typo token = partial, else 0. */
function tokenCoverage(qTokens: string[], cTokens: string[]): number {
  if (qTokens.length === 0) return 0;
  const cSet = new Set(cTokens);
  let sum = 0;
  for (const q of qTokens) {
    if (cSet.has(q)) {
      sum += 1;
      continue;
    }
    if (q.length < 3) continue;
    const cap = Math.max(1, Math.floor(q.length * 0.3));
    let best = 0;
    for (const c of cTokens) {
      if (Math.abs(c.length - q.length) > cap) continue;
      const d = levenshtein(q, c, cap + 1);
      if (d <= cap) best = Math.max(best, 0.85 * (1 - d / (cap + 1)));
    }
    sum += best;
  }
  return sum / qTokens.length;
}

/**
 * Score a candidate string against a query. Higher is closer; 0 means no match.
 * Tiers:
 *  1000  exact
 *  ~900  prefix
 *  ~800  substring (earlier = higher)
 *  ~500  per-token overlap (also catches reordered words)
 *  ~400  fuzzy (typo tolerance) on the whole string or any token
 */
export function scoreMatch(query: string, candidate: string): number {
  const q = norm(query);
  if (!q) return 1; // empty query matches everything (no ranking)
  const c = norm(candidate);
  if (!c) return 0;

  if (c === q) return 1000;
  if (c.startsWith(q)) return 900 - Math.min(50, c.length - q.length);
  const idx = c.indexOf(q);
  if (idx >= 0) return 800 - Math.min(100, idx) - Math.min(50, c.length - q.length) / 10;

  const qTokens = q.split(" ").filter(Boolean);
  const cTokensArr = c.split(" ").filter(Boolean);
  // Token coverage rewards exact + fuzzy per-token matches, so a single typo
  // in a multi-word query still beats a candidate that only shares stopwords.
  const coverage = tokenCoverage(qTokens, cTokensArr);
  let score = coverage > 0 ? 250 + coverage * 250 : 0;

  // Whole-string fuzzy for single-token typos (e.g. "plumer" -> "plumber").
  if (q.length >= 3) {
    const cap = Math.max(2, Math.floor(q.length * 0.34));
    const whole = levenshtein(q, c, cap + 1);
    if (whole <= cap) score = Math.max(score, 400 - (whole / cap) * 150);
  }

  return Math.max(0, score);
}

export interface RankedIndex {
  index: number;
  score: number;
}

/** Rank an array of strings against a query; returns matching indices, best first. */
export function rankStrings(query: string, candidates: string[]): RankedIndex[] {
  const q = norm(query);
  const out: RankedIndex[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const score = scoreMatch(q, candidates[i]);
    if (score > 0) out.push({ index: i, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}
