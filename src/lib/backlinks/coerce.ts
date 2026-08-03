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

/**
 * Coerce a date/datetime cell to `yyyy-mm-dd`. Handles ISO with an optional
 * time suffix ("2026-05-14 08:12:33"), bare yyyy-mm-dd, and M/D/YY(YY).
 * Undefined when blank or unparseable.
 */
export function coerceDateTime(raw: unknown): string | undefined {
  const s = String(raw ?? "").trim();
  if (!s) return undefined;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (slash) {
    const [, m, d, yRaw] = slash;
    const y = yRaw.length === 2 ? "20" + yRaw : yRaw;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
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
    // Dot-only: "1.234.567" (European thousands) — multiple dots, or a single
    // dot whose trailing group has exactly 3 digits AND a leading group ≤ 3,
    // is grouping, not a decimal. ("12.5" stays a decimal.)
    const parts = s.split(".");
    if (parts.length > 2 && parts.slice(1).every((p) => p.length === 3)) {
      s = parts.join("");
    }
  }

  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(s)) return undefined;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}
