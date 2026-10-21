// ---------------------------------------------------------------------------
// Broken backlinks (docs/COMPETITOR-RESEARCH.md): links from other sites to the client's pages that now answer 404 or 410, and the live page
// each one should be redirected to. The suggestion is the closest page of the client's own site inventory (list_site_pages) by the words in
// the URL's slug: "/ceramic-coating-naples-fl/" is closest to "/ceramic-coating/" or "/area-we-serve/naples-fl/ceramic-coatings/", whichever
// shares the most of its words. Nothing is redirected or deleted by this: the rows land in the Action queue as "reclaim" items for a person.
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

export interface SitePageLite {
  url: string;
  kind?: string | null;
}

export interface Suggestion {
  url: string;
  kind: string | null;
  /** the slug words the dead URL and the page share */
  shared: string[];
  /** 0-1: shared words over all the words of both */
  score: number;
  /** true when nothing shares a word and the home page is offered as the safe place */
  weak: boolean;
  reason: string;
}

export interface BrokenSourceRow {
  urlFrom: string;
  urlTo: string;
  domainFrom?: string | null;
  status?: number | null;
  anchor?: string | null;
  dr?: number | null;
  firstSeen?: string | null;
  lastSeen?: string | null;
  source?: string | null;
  at?: number | null;
}

export interface ReclaimRow extends BrokenSourceRow {
  suggestion: Suggestion | null;
  /** how many links in this read point at the same dead URL */
  sameDead: number;
}

const STOP = new Set(["the", "and", "of", "in", "for", "to", "a", "an", "near", "me", "html", "htm", "php", "aspx", "page", "pages", "index", "default"]);

const pathOf = (u: string): string => {
  try {
    if (u.startsWith("/")) return new URL(u, "https://x.invalid").pathname;
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : `https://${u}`).pathname;
  } catch {
    return String(u).split(/[?#]/)[0];
  }
};
const normPath = (u: string) => pathOf(u).toLowerCase().replace(/\/+$/, "") || "/";

/** The words in a URL's path: lower case, no stop words, no numbers. */
export function slugWords(url: string): string[] {
  const words = normPath(url)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !STOP.has(w));
  return [...new Set(words)];
}
/** What two words are compared as: a plural is trimmed, so "coatings" meets "coating". */
export const foldWord = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

const KIND_BONUS: Record<string, number> = { service: 0.06, location: 0.04, home: 0, blogpost: 0, blog: 0 };

/** The closest live page of the client's inventory, by shared slug words. The dead URL's own path is never offered back. */
export function suggestRedirect(deadUrl: string, pages: readonly SitePageLite[]): Suggestion | null {
  const dead = normPath(deadUrl);
  const deadWords = slugWords(deadUrl);
  let best: { page: SitePageLite; shared: string[]; score: number; rank: number } | null = null;
  let home: SitePageLite | null = null;
  for (const p of pages) {
    const path = normPath(p.url);
    if (path === dead) continue;
    if (path === "/" || p.kind === "home") home ??= p;
    const words = slugWords(p.url).map(foldWord);
    const shared = deadWords.filter((w) => words.includes(foldWord(w)));
    if (!shared.length) continue;
    const union = new Set([...deadWords.map(foldWord), ...words]).size;
    const score = shared.length / union;
    const rank = score + (p.kind ? (KIND_BONUS[p.kind] ?? 0) : 0) - path.length / 10_000;
    if (!best || rank > best.rank) best = { page: p, shared, score, rank };
  }
  if (best) return { url: best.page.url, kind: best.page.kind ?? null, shared: best.shared, score: +best.score.toFixed(3), weak: false, reason: `shares ${best.shared.map((w) => `"${w}"`).join(", ")} with the dead URL` };
  if (home) return { url: home.url, kind: home.kind ?? "home", shared: [], score: 0, weak: true, reason: "no page shares a word with the dead URL; the home page is the safe place" };
  return null;
}

/** The stored rows with a suggestion each (one per dead URL, shared by its links). Pages are the client's live inventory. */
export function reclaimRows(rows: readonly BrokenSourceRow[], pages: readonly SitePageLite[]): ReclaimRow[] {
  const bySuggestion = new Map<string, Suggestion | null>();
  const count = new Map<string, number>();
  for (const r of rows) count.set(normPath(r.urlTo), (count.get(normPath(r.urlTo)) ?? 0) + 1);
  return rows.map((r) => {
    const k = normPath(r.urlTo);
    if (!bySuggestion.has(k)) bySuggestion.set(k, suggestRedirect(r.urlTo, pages));
    return { ...r, suggestion: bySuggestion.get(k) ?? null, sameDead: count.get(k) ?? 1 };
  });
}

/** What the Action queue item for one broken link says: the id is stable so queueing twice is a no-op. */
export function reclaimNote(r: { urlTo: string; status?: number | null; suggestion?: Suggestion | null }): string {
  const code = r.status ? ` (${r.status})` : "";
  return r.suggestion ? `Reclaim: ${r.urlTo} is dead${code}. Redirect it to ${r.suggestion.url}${r.suggestion.weak ? " (home: no closer page)" : ""}.` : `Reclaim: ${r.urlTo} is dead${code}. No close live page found: pick one to redirect it to.`;
}
