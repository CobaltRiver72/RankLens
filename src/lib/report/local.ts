// ---------------------------------------------------------------------------
// The local sections of the monthly client report (docs/LOCAL-AND-AI-PLAN.md, phase R): where the shop shows on the map, how its Google
// Business Profile compares, whether AI assistants name it, and pictures of Google's results.
//
// Pure: callers read the stored numbers (the map grid scans, the profile comparison, the AI overview, the pictures) and pass them in; this
// turns them into report sections and HTML. Nothing is invented: a section with no data is left out, a number the data doesn't have is
// left blank, every number says when it was taken, and AI answers are said to be a sample. The agency's name is never added here.
// ---------------------------------------------------------------------------

/** One map grid scan as the server lists it (src/lib/grid/client.ts GridScanRow, the parts a report reads). */
export interface ReportGridScan {
  id: string;
  keyword: string;
  size: number;
  spacingMiles: number;
  startedAt: number;
  finishedAt: number | null;
  status: string;
  metrics: { points: number; avgRank: number | null; avgTotalRank: number | null; shareTop3: number | null; foundAt: number | null } | null;
  previousId?: string;
}

/** The profile comparison (src/lib/gbp/client.ts GbpCompareResponse, the parts a report reads). */
export interface ReportGbpRow {
  name: string;
  isYou: boolean;
  rating?: number;
  reviews?: number;
  photos?: number;
  categories: string[];
  primaryCategory?: string;
  reviews30?: number;
  replyRate?: number | null;
  unanswered?: number;
}
export interface ReportGbpInput {
  asOf: number;
  rows: readonly ReportGbpRow[];
  /** Paid reads are on and the numbers came from them. */
  hasPaid: boolean;
}

/** The AI overview (server/aiApi.mjs /api/ai/overview, the parts a report reads). */
export interface ReportAiInput {
  cycleAt: number | null;
  platforms: readonly { platform: string; now: { mentioned: { hits: number; of: number }; cited: { hits: number; of: number }; avgRank: number | null; runs: number }; visibilityChange: number | null }[];
  shareOfVoice: readonly { key: string; name: string; mentions: number; share: number | null }[];
}

export interface ReportShot {
  keyword: string;
  location?: string | null;
  /** When the search was made. */
  checkedAt: number;
  sha256: string;
  /** The picture itself, when the caller could fetch it (a saved report stays whole); otherwise the app shows it from the file store. */
  dataUri?: string;
}

export interface ReportLocalInput {
  grid?: readonly ReportGridScan[] | null;
  gbp?: ReportGbpInput | null;
  ai?: ReportAiInput | null;
  shots?: readonly ReportShot[] | null;
}

export interface LocalGridRow {
  keyword: string;
  scannedOn: string;
  spots: number;
  gridText: string;
  shareTop3: number | null;
  shareTop3Before: number | null;
  beforeOn: string | null;
  avgRank: number | null;
  foundAt: number | null;
}
export interface LocalGbpRow extends ReportGbpRow {
  categoryCount: number;
}
export interface LocalAiRow {
  platform: string;
  named: string;
  namedPct: number | null;
  cited: string;
  change: number | null;
}

export interface LocalSections {
  grid: null | { rows: LocalGridRow[]; note: string };
  gbp: null | { asOf: string; rows: LocalGbpRow[]; hasPaid: boolean; summary: string[] };
  ai: null | { cycleOn: string | null; rows: LocalAiRow[]; others: { name: string; mentions: number }[]; note: string };
  shots: { keyword: string; location: string | null; searchedOn: string; sha256: string; dataUri?: string }[];
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const pct = (hits: number, of: number) => (of ? Math.round((hits / of) * 100) : null);
const PLATFORM_LABEL: Record<string, string> = { chatgpt: "ChatGPT", gemini: "Gemini", ai_overview: "Google AI Overviews", ai_mode: "Google AI Mode", copilot: "Microsoft Copilot", claude: "Claude", perplexity: "Perplexity" };

// --- from the server's answers (the app and the MCP read the same routes) -----------------------------------------------------

/** `/api/market/grid/scans` → the scans a report reads. */
export const fromGridApi = (r: { scans?: readonly ReportGridScan[] } | null | undefined): ReportGridScan[] =>
  (r?.scans ?? []).map((s) => ({ id: s.id, keyword: s.keyword, size: s.size, spacingMiles: s.spacingMiles, startedAt: s.startedAt, finishedAt: s.finishedAt, status: s.status, metrics: s.metrics, ...(s.previousId ? { previousId: s.previousId } : {}) }));

/** `/api/market/gbp/compare` → the comparison a report reads; null when there are no map checks to compare from. */
export function fromGbpApi(r: { asOf?: number; hasMaps?: boolean; table?: { rows?: readonly (ReportGbpRow & { categories?: string[] })[]; hasPaid?: boolean } } | null | undefined): ReportGbpInput | null {
  if (!r?.hasMaps || !r.table?.rows?.length) return null;
  return {
    asOf: r.asOf ?? Date.now(),
    hasPaid: !!r.table.hasPaid,
    rows: r.table.rows.map((x) => ({
      name: x.name,
      isYou: !!x.isYou,
      ...(x.rating != null ? { rating: x.rating } : {}),
      ...(x.reviews != null ? { reviews: x.reviews } : {}),
      ...(x.photos != null ? { photos: x.photos } : {}),
      categories: x.categories ?? [],
      ...(x.primaryCategory ? { primaryCategory: x.primaryCategory } : {}),
      ...(x.reviews30 != null ? { reviews30: x.reviews30 } : {}),
      ...(x.replyRate !== undefined ? { replyRate: x.replyRate } : {}),
      ...(x.unanswered != null ? { unanswered: x.unanswered } : {}),
    })),
  };
}

/** `/api/ai/overview` → the AI numbers a report reads; null when no AI run has been read. */
export function fromAiApi(r: { cycleAt?: number | null; runs?: number; platforms?: ReportAiInput["platforms"]; shareOfVoice?: ReportAiInput["shareOfVoice"] } | null | undefined): ReportAiInput | null {
  if (!r?.runs || !r.platforms?.length) return null;
  return { cycleAt: r.cycleAt ?? null, platforms: r.platforms, shareOfVoice: r.shareOfVoice ?? [] };
}

/** `/api/market/shots` → the pictures a report reads. */
export const fromShotsApi = (r: { shots?: readonly { keyword: string; location: string | null; checkedAt: number; sha256: string }[] } | null | undefined): ReportShot[] =>
  (r?.shots ?? []).map((s) => ({ keyword: s.keyword, location: s.location, checkedAt: s.checkedAt, sha256: s.sha256 }));

/** Read every local source a client has; one that is missing or fails is left out (the rest of the report stands). */
export async function readLocalInput(f: { grid?: () => Promise<unknown>; gbp?: () => Promise<unknown>; ai?: () => Promise<unknown>; shots?: () => Promise<unknown> }): Promise<ReportLocalInput> {
  const safe = async <T>(fn: (() => Promise<unknown>) | undefined, map: (x: never) => T, empty: T): Promise<T> => {
    if (!fn) return empty;
    try {
      return map((await fn()) as never);
    } catch {
      return empty;
    }
  };
  const [grid, gbp, ai, shots] = await Promise.all([
    safe(f.grid, fromGridApi, [] as ReportGridScan[]),
    safe(f.gbp, fromGbpApi, null as ReportGbpInput | null),
    safe(f.ai, fromAiApi, null as ReportAiInput | null),
    safe(f.shots, fromShotsApi, [] as ReportShot[]),
  ]);
  return { grid, gbp, ai, shots };
}

/** The last day of the report's month, as a time (ms, end of that UTC day). */
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return Date.UTC(y, m, 1) - 1;
};

/**
 * The report's local sections. Map grid: each keyword's newest finished scan on or before the month's end (at most 5, the best share of the top 3
 * last), against the scan before it. Profile: the client and up to four of the businesses it is compared with. AI: the newest cycle, a sample.
 */
export function buildLocalSections(i: ReportLocalInput, month: string): LocalSections {
  const end = monthEnd(month);
  // --- map grid ---
  let grid: LocalSections["grid"] = null;
  const scans = (i.grid ?? []).filter((s) => (s.status === "done" || s.status === "partial") && s.metrics && s.metrics.points > 0 && (s.finishedAt ?? s.startedAt) <= end);
  if (scans.length) {
    const byId = new Map((i.grid ?? []).map((s) => [s.id, s]));
    const newest = new Map<string, ReportGridScan>();
    for (const s of scans) {
      const cur = newest.get(s.keyword);
      if (!cur || (s.finishedAt ?? s.startedAt) > (cur.finishedAt ?? cur.startedAt)) newest.set(s.keyword, s);
    }
    const rows: LocalGridRow[] = [...newest.values()]
      .sort((a, b) => (b.metrics!.shareTop3 ?? 0) - (a.metrics!.shareTop3 ?? 0) || a.keyword.localeCompare(b.keyword))
      .slice(0, 5)
      .map((s) => {
        const prev = s.previousId ? byId.get(s.previousId) : undefined;
        const usable = prev && prev.metrics && prev.metrics.points > 0 && (prev.status === "done" || prev.status === "partial") ? prev : undefined;
        return {
          keyword: s.keyword,
          scannedOn: day(s.finishedAt ?? s.startedAt),
          spots: s.metrics!.points,
          gridText: `${s.size} × ${s.size} spots, ${s.spacingMiles} mile${s.spacingMiles === 1 ? "" : "s"} apart`,
          shareTop3: s.metrics!.shareTop3,
          shareTop3Before: usable?.metrics?.shareTop3 ?? null,
          beforeOn: usable ? day(usable.finishedAt ?? usable.startedAt) : null,
          avgRank: s.metrics!.avgRank,
          foundAt: s.metrics!.foundAt,
        };
      });
    grid = { rows, note: "Each scan checks Google Maps from a grid of spots around the shop, so it shows how visible the shop is across the area, not from one address." };
  }

  // --- profile ---
  let gbp: LocalSections["gbp"] = null;
  const rowsIn = i.gbp?.rows ?? [];
  const you = rowsIn.find((r) => r.isYou);
  if (i.gbp && you) {
    const others = rowsIn.filter((r) => !r.isYou).slice(0, 4);
    const rows: LocalGbpRow[] = [you, ...others].map((r) => ({ ...r, ...(r.rating != null ? { rating: Math.round(r.rating * 10) / 10 } : {}), categoryCount: (r.primaryCategory ? 1 : 0) + r.categories.length }));
    const summary: string[] = [];
    if (you.reviews != null && others.some((o) => o.reviews != null)) {
      const more = others.filter((o) => (o.reviews ?? 0) > you.reviews!).length;
      summary.push(more === 0 ? `The shop has the most Google reviews of the ${rows.length} businesses compared (${you.reviews}).` : `${more} of the ${others.length} businesses compared have more Google reviews than the shop's ${you.reviews}.`);
    }
    if (you.rating != null && others.some((o) => o.rating != null)) {
      const higher = others.filter((o) => (o.rating ?? 0) > you.rating!).length;
      summary.push(higher === 0 ? `The shop's ${you.rating} star rating is the highest of those compared.` : `${higher} of the ${others.length} compared have a higher star rating than the shop's ${you.rating}.`);
    }
    gbp = { asOf: day(i.gbp.asOf), rows, hasPaid: i.gbp.hasPaid, summary };
  }

  // --- AI answers ---
  let ai: LocalSections["ai"] = null;
  const plats = (i.ai?.platforms ?? []).filter((p) => p.now.runs > 0);
  if (i.ai && plats.length) {
    ai = {
      cycleOn: i.ai.cycleAt ? day(i.ai.cycleAt) : null,
      rows: plats.map((p) => ({
        platform: PLATFORM_LABEL[p.platform] ?? p.platform,
        named: `${p.now.mentioned.hits} of ${p.now.mentioned.of}`,
        namedPct: pct(p.now.mentioned.hits, p.now.mentioned.of),
        cited: `${p.now.cited.hits} of ${p.now.cited.of}`,
        change: p.visibilityChange,
      })),
      others: i.ai.shareOfVoice.filter((s) => s.key !== "client" && s.mentions > 0).slice(0, 3).map((s) => ({ name: s.name, mentions: s.mentions })),
      note: "AI assistants answer differently each time they are asked, so this is a sample of answers to the questions customers ask, not a ranking.",
    };
  }

  // --- pictures ---
  const shots = (i.shots ?? [])
    .filter((s) => s.checkedAt <= end)
    .sort((a, b) => b.checkedAt - a.checkedAt)
    .slice(0, 6)
    .map((s) => ({ keyword: s.keyword, location: s.location ?? null, searchedOn: day(s.checkedAt), sha256: s.sha256, ...(s.dataUri ? { dataUri: s.dataUri } : {}) }));

  return { grid, gbp, ai, shots };
}

/** Lines for the report's opening list: what the local sections found, in plain words. */
export function localHeadline(l: LocalSections): string[] {
  const out: string[] = [];
  const scanned = l.grid?.rows.filter((r) => r.shareTop3 != null) ?? [];
  if (scanned.length) {
    const avg = Math.round(scanned.reduce((n, r) => n + (r.shareTop3 as number), 0) / scanned.length);
    out.push(`On the map, the shop is in the top 3 at ${avg}% of the spots scanned around it (${scanned.length} keyword${scanned.length === 1 ? "" : "s"}).`);
  }
  const g = l.grid?.rows.filter((r) => r.shareTop3 != null && r.shareTop3Before != null) ?? [];
  if (g.length) {
    const up = g.filter((r) => (r.shareTop3 as number) > (r.shareTop3Before as number)).length;
    if (up) out.push(`On the map, the shop is more visible around the area for ${up} of ${g.length} keywords scanned.`);
  }
  if (l.ai?.rows.length) {
    const hits = l.ai.rows.reduce((n, r) => n + Number(r.named.split(" of ")[0]), 0);
    const of = l.ai.rows.reduce((n, r) => n + Number(r.named.split(" of ")[1]), 0);
    if (of) out.push(`AI assistants named the shop in ${hits} of ${of} answers sampled.`);
  }
  return out;
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const sgn = (n: number | null, unit = "") => (n == null ? "—" : `${n > 0 ? "+" : ""}${n}${unit}`);
const tone = (n: number | null) => (n == null || n === 0 ? "" : n > 0 ? "good" : "bad");
const fmt = (n: number | undefined) => (n == null ? "—" : n.toLocaleString("en-US"));

/** The local sections as HTML for the report page (same classes as monthly.ts's page). Empty string when there is nothing to show. */
export function renderLocalHtml(l: LocalSections): string {
  const out: string[] = [];
  if (l.grid) {
    out.push(`<section><h2>Visibility on the map</h2><p class="sub">${esc(l.grid.note)}</p><div class="table-wrap"><table><thead><tr><th>Keyword</th><th class="n">In the top 3</th><th class="n">Before</th><th class="n">Found at</th><th class="n">Average position</th><th>Scanned</th></tr></thead><tbody>${l.grid.rows
      .map((r) => `<tr><td>${esc(r.keyword)}<div class="sub">${esc(r.gridText)}</div></td><td class="n ${tone(r.shareTop3 != null && r.shareTop3Before != null ? r.shareTop3 - r.shareTop3Before : null)}">${r.shareTop3 == null ? "—" : `${r.shareTop3}% of spots`}</td><td class="n">${r.shareTop3Before == null ? "—" : `${r.shareTop3Before}%`}${r.beforeOn ? `<div class="sub">${esc(r.beforeOn)}</div>` : ""}</td><td class="n">${r.foundAt == null ? "—" : `${r.foundAt}%`}</td><td class="n">${r.avgRank == null ? "—" : r.avgRank}</td><td>${esc(r.scannedOn)}</td></tr>`)
      .join("")}</tbody></table></div></section>`);
  }
  if (l.gbp) {
    const paid = l.gbp.hasPaid && l.gbp.rows.some((r) => r.reviews30 != null);
    out.push(`<section><h2>Google Business Profile</h2><p class="sub">The shop's profile next to the businesses it is compared with, as of ${esc(l.gbp.asOf)}.</p>${l.gbp.summary.length ? `<ul class="work">${l.gbp.summary.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}<div class="table-wrap"><table><thead><tr><th>Business</th><th class="n">Rating</th><th class="n">Reviews</th><th class="n">Photos</th><th class="n">Categories</th>${paid ? `<th class="n">New reviews (30 days)</th><th class="n">Reviews answered</th>` : ""}</tr></thead><tbody>${l.gbp.rows
      .map((r) => `<tr><td>${esc(r.name)}${r.isYou ? ' <span class="tag">you</span>' : ""}</td><td class="n">${r.rating == null ? "—" : r.rating}</td><td class="n">${fmt(r.reviews)}</td><td class="n">${fmt(r.photos)}</td><td class="n">${r.categoryCount || "—"}</td>${paid ? `<td class="n">${fmt(r.reviews30)}</td><td class="n">${r.replyRate == null ? "—" : `${Math.round(r.replyRate * 100)}%`}</td>` : ""}</tr>`)
      .join("")}</tbody></table></div></section>`);
  }
  if (l.ai) {
    out.push(`<section><h2>AI assistants</h2><p class="sub">${esc(l.ai.note)}${l.ai.cycleOn ? ` Asked on ${esc(l.ai.cycleOn)}.` : ""}</p><div class="table-wrap"><table><thead><tr><th>Assistant</th><th class="n">Named the shop</th><th class="n">Linked to the site</th><th class="n">Change</th></tr></thead><tbody>${l.ai.rows
      .map((r) => `<tr><td>${esc(r.platform)}</td><td class="n">${esc(r.named)}${r.namedPct == null ? "" : ` (${r.namedPct}%)`}</td><td class="n">${esc(r.cited)}</td><td class="n ${tone(r.change)}">${sgn(r.change, " pts")}</td></tr>`)
      .join("")}</tbody></table></div>${l.ai.others.length ? `<p class="sub">Named most often besides the shop: ${l.ai.others.map((o) => `${esc(o.name)} (${o.mentions})`).join(", ")}.</p>` : ""}</section>`);
  }
  if (l.shots.length) {
    out.push(`<section><h2>Google's results on the day</h2><p class="sub">What Google showed for these searches, as it was.</p><div class="shots">${l.shots
      .map((s) => `<figure><img src="${s.dataUri ? esc(s.dataUri) : `/api/files/${esc(s.sha256)}`}" alt="Google results for ${esc(s.keyword)}, ${esc(s.searchedOn)}"><figcaption>${esc(s.keyword)}${s.location ? ` · ${esc(s.location.split(",")[0])}` : ""} · ${esc(s.searchedOn)}</figcaption></figure>`)
      .join("")}</div></section>`);
  }
  return out.join("");
}

/** The few style rules the local sections add to the report page. */
export const LOCAL_CSS = ".shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}.shots figure{margin:0;break-inside:avoid}.shots img{width:100%;height:auto;border:1px solid var(--line);border-radius:6px;display:block}.shots figcaption{color:var(--mute);font-size:12px;margin-top:2px}";
