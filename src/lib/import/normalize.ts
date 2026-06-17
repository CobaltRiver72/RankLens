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
const HEADER_TOKENS: Record<FieldKind, string[]> = {
  query: ["top quer", "query", "queries", "search query", "requête", "requete", "suchanfrage", "consulta", "zoekopdracht", "搜索查询", "クエリ"],
  page: ["top page", "landing page", "page", "url", "address", "página", "pagina", "seite", "页面", "ページ"],
  date: ["date", "day", "datum", "fecha", "日付", "日期"],
  country: ["countr", "land", "país", "pais", "pays", "国"],
  device: ["device", "gerät", "gerat", "dispositivo", "appareil", "デバイス"],
  clicks: ["click", "clic", "klick", "クリック", "点击"],
  impressions: ["impression", "impr", "impresion", "impresión", "表示回数", "展示"],
  ctr: ["ctr", "click through", "click-through", "クリック率", "点击率"],
  position: ["position", "posición", "posicion", "pos", "掲載順位", "排名"],
};

/** Classify a single normalized header into a known field kind. */
export function classifyHeader(header: string): FieldKind | null {
  const h = normHeader(header);
  // CTR before clicks (clicks token would otherwise win on "click-through rate").
  const order: FieldKind[] = ["ctr", "clicks", "impressions", "position", "date", "query", "page", "country", "device"];
  for (const kind of order) {
    if (HEADER_TOKENS[kind].some((t) => h.includes(t))) return kind;
  }
  return null;
}

/** Parse an integer metric: strips thousands separators, NBSP, currency-ish noise. */
export function coerceInt(raw: unknown): number {
  if (typeof raw === "number") return Math.round(raw);
  const s = String(raw ?? "")
    .replace(/ /g, "")
    .replace(/[,\s']/g, "")
    .trim();
  const n = parseFloat(s);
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

/** Best-effort normalize a date cell to yyyy-mm-dd. */
export function coerceDate(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // mm/dd/yyyy or dd/mm/yyyy — assume the GSC default (yyyy first) failed, keep raw-ish.
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const [, a, b, y] = slash;
    return `${y}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`;
  }
  return s;
}
