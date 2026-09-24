// Value coercers for backlink exports (Ahrefs / Semrush / GSC).
//
// Exports localize booleans, dates, and numbers in incompatible ways, so these
// helpers are deliberately permissive but return `undefined` on anything they
// can't confidently read (rather than a misleading 0/false).

const TRUE_TOKENS = new Set(["true", "yes", "1", "x", "✓", "y"]);
const FALSE_TOKENS = new Set(["false", "no", "0", "n"]);

/** Coerce a boolean-ish cell. Blank/unknown → undefined (not false). */
export function coerceBool(raw: unknown): boolean | undefined {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return undefined;
  if (TRUE_TOKENS.has(s)) return true;
  if (FALSE_TOKENS.has(s)) return false;
  return undefined;
}

/** `yyyy-mm-dd`, or undefined when the parts cannot be a calendar date. */
function ymd(y: string, m: string, d: string): string | undefined {
  const yy = y.length === 2 ? "20" + y : y;
  const mm = Number(m);
  const dd = Number(d);
  if (yy.length !== 4 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return undefined;
  return `${yy}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/**
 * Coerce a date/datetime cell to `yyyy-mm-dd`. Handles ISO with an optional
 * time suffix ("2026-05-14 08:12:33"), bare yyyy-mm-dd, yyyy/mm/dd, M/D/YY(YY)
 * (D/M when the first part cannot be a month), D.M.YYYY, epoch seconds or
 * milliseconds, and spelled-out months ("May 14, 2024"). Undefined when blank
 * or unparseable — never a date that does not exist.
 *
 * "14/05/2024" used to come out as "2024-14-05": month 14, stored as the link's
 * dates and as the import's as-of, sorting after every real date. A UK Sheets or
 * Excel export writes day first, so the first part is read as the day whenever
 * it is over 12. Genuinely ambiguous days (05/06) stay month-first, as US exports
 * and Excel's default format write them.
 */
export function coerceDateTime(raw: unknown): string | undefined {
  const s = String(raw ?? "").trim();
  if (!s) return undefined;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return ymd(iso[1], iso[2], iso[3]);
  const ymdSlash = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})\b/);
  if (ymdSlash) return ymd(ymdSlash[1], ymdSlash[2], ymdSlash[3]);
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (slash) {
    const [, a, b, y] = slash;
    return Number(a) > 12 ? ymd(y, b, a) : ymd(y, a, b);
  }
  // Dotted dates are day-first wherever they are written (DE, AT, CH, PL, RU…).
  const dotted = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/);
  if (dotted) return ymd(dotted[3], dotted[2], dotted[1]);
  // Epoch seconds (10 digits) or milliseconds (13): an API-shaped export.
  if (/^\d{10}$|^\d{13}$/.test(s)) {
    const d = new Date(s.length === 10 ? Number(s) * 1000 : Number(s));
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
  }
  // "May 14, 2024" / "14 May 2024". Read in LOCAL time (that is how Date.parse
  // reads a date without a zone), so the day is not shifted by the offset. Only
  // with a month name AND a year: Date.parse is lenient enough to find a date in
  // a lost-status reason like "Page 404", and this also reads those cells.
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(s) && /\b(19|20)\d{2}\b/.test(s)) {
    const t = Date.parse(s);
    if (Number.isFinite(t)) {
      const d = new Date(t);
      // A stated zone ("… 10:00:00 GMT") is read back in that zone's terms.
      if (/\b(gmt|utc)\b|[+-]\d{2}:?\d{2}$/i.test(s)) return d.toISOString().slice(0, 10);
      return ymd(String(d.getFullYear()), String(d.getMonth() + 1), String(d.getDate()));
    }
  }
  return undefined;
}

/**
 * Locale-aware number coercion. Strips space/NBSP thousands separators; when
 * both "." and "," appear, the LAST one is the decimal separator; a lone ","
 * with ≤2 trailing digits is a decimal, otherwise thousands. Undefined when the
 * result isn't a finite number.
 */
export function coerceNumberLocale(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  let s = String(raw ?? "").trim();
  if (!s) return undefined;
  // Strip all whitespace (JS \s covers NBSP + narrow NBSP) used as thousands separators.
  s = s.replace(/\s/g, "");
  // "85%" → 85 (value kept as-is; fields that are ratios pre-divide upstream).
  if (s.endsWith("%")) s = s.slice(0, -1);

  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(/,/g, "."); // comma is decimal
    } else {
      s = s.replace(/,/g, ""); // dot is decimal
    }
  } else if (hasComma) {
    const parts = s.split(",");
    const last = parts[parts.length - 1];
    if (parts.length === 2 && last.length <= 2) {
      s = parts[0] + "." + last; // decimal comma
    } else {
      s = s.replace(/,/g, ""); // thousands comma(s)
    }
  } else if (hasDot) {
    // Dot-only: "1.234.567" (European thousands) — several dots, every group
    // after the first exactly 3 digits — is grouping. A SINGLE dot is always a
    // decimal: "1.234" could be either, and reading "0.125" or "1.500" as
    // thousands would be the worse mistake. ("12.5" stays a decimal.)
    const parts = s.split(".");
    if (parts.length > 2 && parts.slice(1).every((p) => p.length === 3)) {
      s = parts.join("");
    }
  }

  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(s)) return undefined;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}
