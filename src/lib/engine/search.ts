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
 * `"keller"` or `"ceramic coating" "keller"`: every quoted phrase must appear
 * verbatim, and nothing else counts.
 *
 * Search is otherwise deliberately loose — one shared word, or a near-typo of
 * one, is a match (ranked low). That is right for typing and wrong for a
 * drill-in: the Local view's "keller" row opened a list that also held "home
 * seller tips", and its "ceramic coating × keller" cell pulled in every other
 * city's ceramic coating. Quoting is how a caller (or a user) asks for exact.
 * Only a query made ENTIRELY of quoted phrases switches mode, so an ordinary
 * search with a stray quote in it behaves as before.
 *
 * Groups of them joined by OR (`"a" OR "b" "c"`) match when any one group
 * does: the Local cell's "Open in Keywords" sends its queries that way, and
 * read as one loose search that list matched nothing.
 */
function quotedAlternatives(q: string): string[][] | null {
  if (!/^(?:"[^"]+"\s*)+(?:or\s+(?:"[^"]+"\s*)+)*$/.test(q)) return null;
  const groups: string[][] = [[]];
  // Outside the quotes the test above allows only "or", so each match is a phrase or a separator.
  for (const m of q.matchAll(/"([^"]+)"|or/g)) {
    if (m[1] === undefined) {
      groups.push([]);
      continue;
    }
    const p = norm(m[1]);
    if (p) groups[groups.length - 1].push(p);
  }
  const out = groups.filter((g) => g.length);
  return out.length ? out : null;
}

function phraseScore(phrases: string[], c: string): number {
  let first = -1;
  for (const p of phrases) {
    const i = c.indexOf(p);
    if (i < 0) return 0;
    if (first < 0) first = i;
  }
  return c === phrases.join(" ") ? 1000 : 800 - Math.min(100, first);
}

/**
 * Score a candidate string against a query. Higher is closer; 0 means no match.
 * Tiers:
 *  1000  exact
 *  ~900  prefix
 *  ~800  substring (earlier = higher)
 *  ~500  per-token overlap (also catches reordered words)
 *  ~400  fuzzy (typo tolerance) on the whole string or any token
 * A query of quoted phrases is exact-only — see quotedAlternatives().
 */
export function scoreMatch(query: string, candidate: string): number {
  const q = norm(query);
  if (!q) return 1; // empty query matches everything (no ranking)
  const c = norm(candidate);
  if (!c) return 0;

  const groups = quotedAlternatives(q);
  if (groups) return Math.max(...groups.map((phrases) => phraseScore(phrases, c)));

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

// ---------------------------------------------------------------------------
// Regex search, off the main thread
// ---------------------------------------------------------------------------

/**
 * The worker's whole program. `self` is the worker's global scope; written
 * against it (not a bare onmessage) so a test can run the same text.
 */
export const REGEX_WORKER_SRC = `self.onmessage = (e) => {
  const re = new RegExp(e.data.pattern, "i");
  const texts = e.data.texts;
  const hits = [];
  for (let i = 0; i < texts.length; i++) if (re.test(texts[i])) hits.push(i);
  self.postMessage(hits);
};`;

/**
 * A repeated group that itself repeats — (a+)+, (\w+\s?)* — the classic shape
 * of exponential backtracking. Only consulted where no Worker can be started:
 * it cannot catch everything, which is exactly why the Worker path exists.
 */
export function looksCatastrophic(pattern: string): boolean {
  return /\((?:[^()\\]|\\.)*[*+}](?:[^()\\]|\\.)*\)[*+{]/.test(pattern);
}

export type RegexOutcome = { hits: number[] } | { error: string };

let workerUrl: string | null = null;

/**
 * Run a user-typed regex over `texts` with a time budget; `done` is called at
 * most once, with the matching indices or an error. Returns a cancel function.
 *
 * Once RegExp.test() starts on the main thread nothing can stop it, and
 * backtracking goes exponential on patterns that look harmless:
 * ^(\w+\s?)*$ ran for more than 15 s on ONE 55-character keyword ending in "?"
 * — typing the final "$" hung the tab. A worker can be terminated, so a
 * pattern that blows the budget costs a message instead of the tab. It is
 * built from a Blob, so it needs no bundler entry (the server's CSP allows
 * blob: workers).
 */
export function regexSearch(
  pattern: string,
  texts: string[],
  done: (outcome: RegexOutcome) => void,
  budgetMs = 2000,
): () => void {
  let settled = false;
  const finish = (o: RegexOutcome) => {
    if (settled) return;
    settled = true;
    done(o);
  };
  let worker: Worker | null = null;
  try {
    if (typeof Worker !== "undefined") {
      workerUrl ??= URL.createObjectURL(new Blob([REGEX_WORKER_SRC], { type: "text/javascript" }));
      worker = new Worker(workerUrl);
    }
  } catch {
    worker = null; // a CSP or a sandbox that forbids workers: fall through
  }

  if (!worker) {
    if (looksCatastrophic(pattern)) {
      finish({ error: "Nested repeats like (a+)+ can hang the tab here — simplify the pattern." });
    } else {
      const re = new RegExp(pattern, "i");
      const hits: number[] = [];
      for (let i = 0; i < texts.length; i++) if (re.test(texts[i])) hits.push(i);
      finish({ hits });
    }
    return () => {};
  }

  const w = worker;
  const timer = setTimeout(() => {
    w.terminate();
    finish({ error: `Pattern too slow — stopped after ${budgetMs / 1000} s. Nested repeats like (a+)+ are the usual cause.` });
  }, budgetMs);
  w.onmessage = (e: MessageEvent<number[]>) => {
    clearTimeout(timer);
    w.terminate();
    finish({ hits: e.data });
  };
  w.onerror = (e) => {
    clearTimeout(timer);
    w.terminate();
    finish({ error: e.message || "Invalid regex" });
  };
  w.postMessage({ pattern, texts });
  return () => {
    settled = true;
    clearTimeout(timer);
    w.terminate();
  };
}
