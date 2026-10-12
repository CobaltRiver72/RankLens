// Header normalization + value coercion for GSC exports.
// GSC localizes headers and quotes/format numbers differently per locale, so we
// match headers loosely (token contains) and fall back to column position.

/** Lowercase, strip BOM/quotes, collapse whitespace. */
export function normHeader(raw: string): string {
  return String(raw ?? "")
    .replace(/^﻿/, "")
    .replace(/["']/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export type FieldKind = "query" | "page" | "date" | "country" | "device" | "clicks" | "impressions" | "ctr" | "position";

// Loose token sets across a few common GSC locales. Matching is "header contains token".
// "pagine", "paes" and "data" are the Italian/Portuguese pages, countries and
// dates headers; without them those tables matched nothing and were dropped.
const HEADER_TOKENS: Record<FieldKind, string[]> = {
  query: ["top quer", "query", "queries", "search query", "requête", "requete", "suchanfrage", "consulta", "zoekopdracht", "搜索查询", "クエリ"],
  page: ["top page", "landing page", "page", "url", "address", "página", "pagina", "pagine", "seite", "页面", "ページ"],
  date: ["date", "day", "datum", "fecha", "data", "日付", "日期"],
  country: ["countr", "land", "país", "pais", "paes", "pays", "国"],
  device: ["device", "gerät", "gerat", "dispositivo", "appareil", "apparaat", "デバイス"],
  clicks: ["click", "clic", "klick", "klik", "クリック", "点击"],
  impressions: ["impression", "impr", "impresion", "impresión", "vertoning", "表示回数", "展示"],
  ctr: ["ctr", "click through", "click-through", "クリック率", "点击率"],
  position: ["position", "posición", "posicion", "pos", "掲載順位", "排名"],
};

/** Classify a single normalized header into a known field kind. */
export function classifyHeader(header: string): FieldKind | null {
  const h = normHeader(header);
  // CTR before clicks (clicks token would otherwise win on "click-through rate"). Device before position: the
  // Spanish/Italian/Portuguese "Dispositivo" contains "pos", so the Devices table was read as a second position
  // column and dropped.
  const order: FieldKind[] = ["ctr", "clicks", "impressions", "device", "position", "date", "query", "page", "country"];
  for (const kind of order) {
    if (HEADER_TOKENS[kind].some((t) => h.includes(t))) return kind;
  }
  return null;
}

/**
 * The "Search type" line of GSC's Filters.csv, in the export's language. Only the English one was read, so an Image,
 * Video or Discover export in another language was stored as if it were web search.
 */
const SEARCH_TYPE_KEYS = new Set(["search type", "suchtyp", "type de recherche", "tipo de búsqueda", "tipo de busqueda", "tipo di ricerca", "tipo de pesquisa", "zoektype", "検索タイプ"]);
export const isSearchTypeKey = (key: string) => SEARCH_TYPE_KEYS.has(normHeader(key));

/** Parse an integer metric: strips thousands separators, NBSP, currency-ish noise. */
export function coerceInt(raw: unknown): number {
  if (typeof raw === "number") return Math.round(raw);
  const s = String(raw ?? "")
    .replace(/ /g, "")
    .replace(/[\s']/g, "")
    .trim();
  // Clicks and impressions are whole numbers, so "1.234" can only be a
  // thousands separator (de/nl/it/es/pt exports). parseFloat read it as 1.234
  // and rounded a thousand clicks down to one.
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return parseInt(s.replace(/[.,]/g, ""), 10);
  const n = parseFloat(s.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/**
 * Coerce a CTR cell into a 0..1 ratio.
 * "12.3%" -> 0.123 · "12,3 %" -> 0.123 · "0.123" -> 0.123 · "12.3" -> 0.123
 */
export function coerceCtr(raw: unknown): number {
  if (typeof raw === "number") {
    return raw > 1 ? raw / 100 : raw;
  }
  let s = String(raw ?? "").replace(/ /g, "").trim();
  const hasPercent = s.includes("%");
  s = s.replace(/%/g, "").trim();
  // Decimal comma: "12,3" -> "12.3". Only treat comma as decimal when there's no dot.
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  if (hasPercent) return n / 100;
  return n > 1 ? n / 100 : n;
}

/** Coerce an average position (float, decimal comma aware). */
export function coercePosition(raw: unknown): number {
  if (typeof raw === "number") return raw;
  let s = String(raw ?? "").replace(/ /g, "").replace(/[\s']/g, "").trim();
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Normalize a page URL so the same page consolidates: unify scheme, drop "www.",
 * strip query/tracking params and fragment, remove the trailing slash (except root).
 * Falls back to the trimmed input if it isn't a parseable URL.
 */
export function normalizeUrl(raw: string): string {
  const s = String(raw ?? "").trim();
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `https://${host}${path}`;
  } catch {
    return s;
  }
}

/**
 * Best-effort normalize a date cell to yyyy-mm-dd, or "" when it isn't a date.
 *
 * GSC writes ISO dates, but a file that went through Excel or Sheets comes back
 * in whoever saved it's locale. Slash dates are read month-first — US order,
 * and the order coerceDateTime() already uses for backlink exports — unless the
 * caller has seen a first field over 12 in the same column (`dayFirst`), which
 * only a day-first file can contain. This used to read every slash date
 * day-first, so 4/15/2024 became "2024-15-04". Dotted dates are day-first in
 * every locale that writes them.
 *
 * Anything unreadable returns "" so the row is skipped. It used to be returned
 * verbatim, and a stored "4/1/24" (or a macOS "com.apple…" string) then sorted
 * as the snapshot's last day.
 */
export function coerceDate(raw: unknown, dayFirst = false): string {
  const s = String(raw ?? "").trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return ymd(iso[1], iso[2], iso[3]);
  const parts = s.match(/^(\d{1,2})([/.])(\d{1,2})\2(\d{4}|\d{2})$/);
  if (parts) {
    const [, a, sep, b, yRaw] = parts;
    const [d, m] = sep === "." || dayFirst ? [a, b] : [b, a];
    return ymd(yRaw.length === 2 ? `20${yRaw}` : yRaw, m, d);
  }
  // "Apr 1, 2024" and the like — only with a month name AND a four-digit year,
  // because Date.parse accepts far too much on its own.
  if (/[a-z]/i.test(s) && /\b\d{4}\b/.test(s)) {
    const t = new Date(s);
    if (!Number.isNaN(t.getTime())) return ymd(String(t.getFullYear()), String(t.getMonth() + 1), String(t.getDate()));
  }
  return "";
}

function ymd(y: string, m: string, d: string): string {
  const mm = Number(m);
  const dd = Number(d);
  if (!(mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31)) return "";
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/** True when a column of slash dates can only be day-first: some first field is over 12. */
export function isDayFirstColumn(values: unknown[]): boolean {
  return values.some((v) => {
    const m = String(v ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\//);
    return !!m && Number(m[1]) > 12;
  });
}
