// ---------------------------------------------------------------------------
// Declarative table filters — the pure model.
//
// No React, no TanStack, no Dexie: every rule in here is a function of (field,
// value, row), so the row-set a filter produces can be asserted against the real
// database from the console without rendering anything.
//
// WHY THIS EXISTS RATHER THAN TanStack's columnFilters
//
// The old system filtered inside the table, one column at a time, with a value
// shape per column meta. Three things that shape cannot express, all of which
// the Backlinks module actually needs:
//
//   1. Multi-field questions. "Found by Ahrefs AND Semrush" spans four boolean
//      fields; "Indexation" spans pageIndexed + pageNoindex + verifiedAt; "Rel"
//      spans nofollow + ugc + sponsored + relDisagreement. A per-column filterFn
//      sees one accessor and cannot answer any of them.
//   2. Ranges. The shared `gte` helper is `Number(cell) >= Number(value)`, so
//      handing it a {min,max} object yields NaN >= NaN — an empty table, with no
//      error and no type failure.
//   3. Missing values. `gte` silently drops every row whose value is absent,
//      which on a 53%-covered field reads as "these are all my links under 30"
//      when half the set was never measured. See MissingStance.
//
// So filtering happens HERE, upstream of the table, and the table keeps doing
// what it is good at: search ranking, sorting, collapse, virtualisation, export.
// ---------------------------------------------------------------------------

/**
 * Bumped only when a stored FilterState could be MISREAD by this file — not when
 * a field is added. A stored state from a FUTURE version is refused whole rather
 * than partially applied, because a dropped clause always WIDENS the result set
 * (see parseFilterState).
 */
export const MODEL_VERSION = 1;

export type FilterKind = "text" | "number" | "enum" | "date" | "bool";

/**
 * How a multi-select combines with a row's token set.
 *
 * `only` exists because the Backlinks presets need it: "Ahrefs only" means has
 * Ahrefs AND no other tool, which is neither ANY nor ALL.
 */
export type EnumMode = "any" | "all" | "only" | "none";

/**
 * What a range does with rows that have NO value for the field.
 *
 * Never a boolean and never implicit. On a field like UR (944 of 1,777 links
 * have one), "exclude" hides 833 rows that were never measured, and a reader who
 * cannot see that stance believes they are looking at every link. Every range
 * chip states the effect out loud.
 */
export type MissingStance = "exclude" | "include" | "only";

/**
 * Number/date range keys are OMITTED when unset — never null. `Number(null)` is
 * 0, so a null min silently becomes "at least 0", which on DR is every row.
 */
export type FilterValue =
  | { kind: "text"; terms: string[]; negate: boolean } // terms are pre-lowercased
  | { kind: "number"; min?: number; max?: number; missing: MissingStance }
  | { kind: "enum"; values: string[]; mode: EnumMode; missing: boolean }
  | { kind: "date"; from?: string; to?: string; missing: MissingStance } // yyyy-mm-dd
  | { kind: "bool"; value: boolean };

export interface EnumOption {
  value: string;
  label: string;
  hint?: string;
}

/** A quick-pick range. Ends are INCLUSIVE, so buckets must not share an end. */
export interface NumberBucket {
  label: string;
  min?: number;
  max?: number;
}

export interface FieldDef<T> {
  id: string;
  label: string;
  /**
   * Shorter label for the always-visible pinned trigger only. Chips and menus
   * keep the full label, because "Traffic" is ambiguous next to "Page traffic"
   * once it's sitting in a list of filters.
   */
  short?: string;
  group: string;
  kind: FilterKind;
  hint?: string;
  /** kind "number" */
  num?: (row: T) => number | undefined;
  /** kind "enum" — multi-value capable; an empty array means "no value". */
  tokens?: (row: T) => string[];
  /** kind "text" */
  text?: (row: T) => string;
  /** kind "date" — expects yyyy-mm-dd */
  date?: (row: T) => string | undefined;
  /** kind "bool" */
  bool?: (row: T) => boolean | undefined;
  /** enum: fixed display order. Zero-count options stay listed, never hidden. */
  options?: EnumOption[];
  /** Modes offered. Default ["any","none"]; the 4-mode set is for token sets. */
  modes?: EnumMode[];
  buckets?: NumberBucket[];
  /**
   * Only offered when the loaded dataset actually holds a value for it. Lets a
   * Majestic/Mangools-heavy client get Trust Flow filters automatically without
   * putting a permanently-empty control in front of everyone else.
   */
  sparse?: boolean;
  unit?: "int" | "score";
}

export interface FilterClause {
  fieldId: string;
  v: FilterValue;
}

/** Ordered, at most one clause per fieldId. AND across clauses. */
export type FilterState = FilterClause[];

export interface FieldRegistry<T> {
  table: string;
  fields: FieldDef<T>[];
  /** Old fieldId → new fieldId, so a renamed field doesn't silently widen a saved state. */
  aliases?: Record<string, string>;
}

// --- predicates -------------------------------------------------------------

/**
 * `typeof v === "number"`, not `v != null`: a merged value that arrived as the
 * string "30" must not coerce into a comparison and quietly pass.
 * `c.min === undefined`, not `!c.min`: `!0` is true, and 0 is a real DR.
 */
function numMatch(v: number | undefined, c: { min?: number; max?: number; missing: MissingStance }): boolean {
  const has = typeof v === "number" && Number.isFinite(v);
  if (!has) return c.missing === "include" || c.missing === "only";
  if (c.missing === "only") return false;
  if (c.min === undefined && c.max === undefined) return true;
  if (c.min !== undefined && v < c.min) return false;
  if (c.max !== undefined && v > c.max) return false;
  return true;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Lexicographic comparison on yyyy-mm-dd, which is correct because every stored
 * value comes from coerceDateTime() and is either exactly 10 zero-padded chars
 * or undefined. Anything not matching the shape is treated as MISSING rather
 * than parsed — Date.parse("2026") silently means 2026-01-01T00:00Z, which is a
 * different day in every timezone west of London.
 */
function dateMatch(v: string | undefined, c: { from?: string; to?: string; missing: MissingStance }): boolean {
  const has = typeof v === "string" && ISO_DAY.test(v);
  if (!has) return c.missing === "include" || c.missing === "only";
  if (c.missing === "only") return false;
  if (c.from === undefined && c.to === undefined) return true;
  if (c.from !== undefined && v < c.from) return false;
  if (c.to !== undefined && v > c.to) return false;
  return true;
}

function enumMatch(tokens: string[], c: { values: string[]; mode: EnumMode; missing: boolean }): boolean {
  if (c.missing && tokens.length === 0) return true;
  if (c.values.length === 0) return c.missing ? tokens.length === 0 : true;
  const has = (s: string) => tokens.includes(s);
  switch (c.mode) {
    case "any":
      return c.values.some(has);
    case "all":
      return c.values.every(has);
    // Has every selected token and none of the unselected ones.
    case "only":
      return c.values.every(has) && tokens.length === c.values.length;
    case "none":
      return !c.values.some(has);
  }
}

/** Same semantics as the in-header text filter it replaces: contains-any / excludes-any. */
function textMatch(cell: string, c: { terms: string[]; negate: boolean }): boolean {
  if (c.terms.length === 0) return true;
  const lower = cell.toLowerCase();
  const anyHit = c.terms.some((t) => lower.includes(t));
  return c.negate ? !anyHit : anyHit;
}

/** True when this clause would not remove a single row, so it should not count as active. */
export function isInert(v: FilterValue): boolean {
  switch (v.kind) {
    case "text":
      return v.terms.length === 0;
    case "number":
      return v.min === undefined && v.max === undefined && v.missing !== "only";
    case "date":
      return v.from === undefined && v.to === undefined && v.missing !== "only";
    case "enum":
      // An empty selection filters nothing unless "missing" is doing the work.
      return v.values.length === 0 && !v.missing;
    case "bool":
      return false;
  }
}

export function matchClause<T>(f: FieldDef<T>, v: FilterValue, row: T): boolean {
  switch (v.kind) {
    case "number":
      return numMatch(f.num?.(row), v);
    case "date":
      return dateMatch(f.date?.(row), v);
    case "enum":
      return enumMatch(f.tokens?.(row) ?? [], v);
    case "text":
      return textMatch(f.text?.(row) ?? "", v);
    case "bool": {
      const b = f.bool?.(row);
      return b === undefined ? false : b === v.value;
    }
  }
}

function fieldsById<T>(reg: FieldRegistry<T>): Map<string, FieldDef<T>> {
  const m = new Map<string, FieldDef<T>>();
  for (const f of reg.fields) m.set(f.id, f);
  return m;
}

/** Only the clauses that name a real field and would actually narrow the set. */
function activeClauses<T>(reg: FieldRegistry<T>, state: FilterState): { f: FieldDef<T>; v: FilterValue }[] {
  const byId = fieldsById(reg);
  const out: { f: FieldDef<T>; v: FilterValue }[] = [];
  for (const c of state) {
    const f = byId.get(c.fieldId);
    if (!f || isInert(c.v)) continue;
    out.push({ f, v: c.v });
  }
  return out;
}

export function applyFilters<T>(reg: FieldRegistry<T>, state: FilterState, rows: readonly T[]): T[] {
  const active = activeClauses(reg, state);
  if (active.length === 0) return rows as T[];
  return (rows as T[]).filter((row) => active.every(({ f, v }) => matchClause(f, v, row)));
}

// --- facet counting ---------------------------------------------------------

/**
 * Per-field pass masks plus a per-row count of how many fields it fails.
 *
 * The failCount is what makes SELF-EXCLUDED counts cheap and, more importantly,
 * correct: the count shown next to "Dofollow" must be computed with the Rel
 * clause itself removed, or selecting "Nofollow" makes every other Rel option
 * read 0 and the menu becomes a dead end. With failCount, the set for field f is
 * `failCount[r] - failMask_f[r] === 0`, so no re-ANDing per field is needed.
 */
export interface Masks {
  pass: Uint8Array;
  failCount: Int32Array;
  perFieldFail: Map<string, Uint8Array>;
}

export function buildMasks<T>(reg: FieldRegistry<T>, state: FilterState, rows: readonly T[]): Masks {
  const active = activeClauses(reg, state);
  const n = rows.length;
  const failCount = new Int32Array(n);
  const perFieldFail = new Map<string, Uint8Array>();
  for (const { f, v } of active) {
    const fail = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!matchClause(f, v, rows[i])) {
        fail[i] = 1;
        failCount[i]++;
      }
    }
    perFieldFail.set(f.id, fail);
  }
  const pass = new Uint8Array(n);
  for (let i = 0; i < n; i++) pass[i] = failCount[i] === 0 ? 1 : 0;
  return { pass, failCount, perFieldFail };
}

export interface Facets {
  options: { value: string; label: string; count: number }[];
  /** Rows in the denominator with no token at all for this field. */
  noValue: number;
  /** The denominator these counts were taken over. */
  base: number;
}

/**
 * Counts per option for one enum field, over the rows passing all the OTHER
 * active clauses. Deliberately excludes the search box and the display collapse:
 * search lives inside the table and collapse changes the granularity from links
 * to pages, so a count that mixed them would answer a different question than
 * the one the label implies. The popover states the denominator in words.
 */
export function facetsFor<T>(
  reg: FieldRegistry<T>,
  fieldId: string,
  rows: readonly T[],
  masks: Masks,
): Facets {
  const f = fieldsById(reg).get(fieldId);
  if (!f || !f.tokens) return { options: [], noValue: 0, base: 0 };
  const own = masks.perFieldFail.get(fieldId);
  const counts = new Map<string, number>();
  let noValue = 0;
  let base = 0;
  for (let i = 0; i < rows.length; i++) {
    // Self-exclusion: ignore this field's own failures when counting it.
    const others = masks.failCount[i] - (own ? own[i] : 0);
    if (others !== 0) continue;
    base++;
    const toks = f.tokens(rows[i]);
    if (toks.length === 0) noValue++;
    for (const t of toks) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return {
    options: (f.options ?? []).map((o) => ({ value: o.value, label: o.label, count: counts.get(o.value) ?? 0 })),
    noValue,
    base,
  };
}

/** How much of the dataset holds a value for this field at all — drives the coverage labels. */
export function coverageFor<T>(f: FieldDef<T>, rows: readonly T[]): { have: number; total: number } {
  let have = 0;
  for (const row of rows) {
    let ok = false;
    if (f.kind === "number") {
      const v = f.num?.(row);
      ok = typeof v === "number" && Number.isFinite(v);
    } else if (f.kind === "date") {
      const v = f.date?.(row);
      ok = typeof v === "string" && ISO_DAY.test(v);
    } else if (f.kind === "enum") {
      ok = (f.tokens?.(row) ?? []).length > 0;
    } else if (f.kind === "text") {
      ok = !!(f.text?.(row) ?? "").trim();
    } else {
      ok = f.bool?.(row) !== undefined;
    }
    if (ok) have++;
  }
  return { have, total: rows.length };
}

// --- labels -----------------------------------------------------------------

function fmt(n: number): string {
  return n.toLocaleString();
}

const MISSING_SUFFIX: Record<MissingStance, string> = {
  exclude: "",
  include: " or no value",
  only: "",
};

/**
 * The chip's text. `hiddenNoValue` is the count of rows this clause is dropping
 * purely for having no value, and when non-zero it is appended — the whole point
 * of the missing stance is that it is visible without opening the editor.
 */
export function chipLabel<T>(f: FieldDef<T>, v: FilterValue, hiddenNoValue?: number): string {
  const label = f.label;
  const tail = hiddenNoValue && hiddenNoValue > 0 ? ` · ${fmt(hiddenNoValue)} with no value hidden` : "";
  switch (v.kind) {
    case "number": {
      if (v.missing === "only") return `${label}: no value`;
      const range =
        v.min !== undefined && v.max !== undefined
          ? `${fmt(v.min)}–${fmt(v.max)}`
          : v.min !== undefined
            ? `≥ ${fmt(v.min)}`
            : v.max !== undefined
              ? `≤ ${fmt(v.max)}`
              : "any";
      return `${label} ${range}${MISSING_SUFFIX[v.missing]}${tail}`;
    }
    case "date": {
      if (v.missing === "only") return `${label}: no date`;
      const range =
        v.from && v.to ? `${v.from} → ${v.to}` : v.from ? `from ${v.from}` : v.to ? `up to ${v.to}` : "any";
      return `${label} ${range}${MISSING_SUFFIX[v.missing]}${tail}`;
    }
    case "enum": {
      const byValue = new Map((f.options ?? []).map((o) => [o.value, o.label]));
      const names = v.values.map((x) => byValue.get(x) ?? x);
      if (v.values.length === 0 && v.missing) return `${label}: no value`;
      // The mode has to be in the text: "Found by: Ahrefs" and "Found by only
      // Ahrefs" select very different row sets.
      const verb = v.mode === "none" ? "not " : v.mode === "all" ? "all of " : v.mode === "only" ? "only " : "";
      const shown = names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
      return `${label}: ${verb}${shown}${v.missing ? " or no value" : ""}`;
    }
    case "text": {
      const shown = v.terms.length <= 2 ? v.terms.join(", ") : `${v.terms[0]} +${v.terms.length - 1}`;
      return `${label} ${v.negate ? "excludes" : "contains"} ${shown}`;
    }
    case "bool":
      return `${label}: ${v.value ? "yes" : "no"}`;
  }
}

// --- persistence boundary ---------------------------------------------------

export interface ParsedFilterState {
  state: FilterState;
  /** Clauses thrown away, for the UI to name out loud. */
  dropped: { label: string; why: string }[];
  /** The whole stored state was from a newer model and was not applied. */
  refused?: true;
}

function parseValue(kind: FilterKind, raw: Record<string, unknown>): FilterValue | null {
  const missing = (x: unknown): MissingStance =>
    x === "include" || x === "only" ? x : "exclude";
  const numOrUndef = (x: unknown): number | undefined =>
    typeof x === "number" && Number.isFinite(x) ? x : undefined;
  const dayOrUndef = (x: unknown): string | undefined =>
    typeof x === "string" && ISO_DAY.test(x) ? x : undefined;

  switch (kind) {
    case "number":
      return { kind: "number", min: numOrUndef(raw.min), max: numOrUndef(raw.max), missing: missing(raw.missing) };
    case "date":
      return { kind: "date", from: dayOrUndef(raw.from), to: dayOrUndef(raw.to), missing: missing(raw.missing) };
    case "enum": {
      if (!Array.isArray(raw.values)) return null;
      const values = raw.values.filter((x): x is string => typeof x === "string");
      const mode: EnumMode =
        raw.mode === "all" || raw.mode === "only" || raw.mode === "none" ? raw.mode : "any";
      return { kind: "enum", values, mode, missing: raw.missing === true };
    }
    case "text": {
      if (!Array.isArray(raw.terms)) return null;
      const terms = raw.terms.filter((x): x is string => typeof x === "string").map((s) => s.toLowerCase());
      return { kind: "text", terms, negate: raw.negate === true };
    }
    case "bool":
      return typeof raw.value === "boolean" ? { kind: "bool", value: raw.value } : null;
  }
}

/**
 * The ONE place a stored state is trusted. Runs at load, never at apply.
 *
 * A dropped clause always WIDENS the result set, so every drop is reported for
 * the UI to say out loud: silently losing "Spam: flagged" hands back 576 rows
 * the user believed they had excluded.
 */
export function parseFilterState<T>(
  raw: unknown,
  modelVersion: unknown,
  reg: FieldRegistry<T>,
): ParsedFilterState {
  // A newer model may have changed what a shape MEANS, so refuse it whole
  // rather than apply half of it under this version's rules.
  if (typeof modelVersion === "number" && modelVersion > MODEL_VERSION) {
    return { state: [], dropped: [], refused: true };
  }
  if (!Array.isArray(raw)) return { state: [], dropped: [] };

  const byId = fieldsById(reg);
  const state: FilterState = [];
  const dropped: { label: string; why: string }[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const c = item as { fieldId?: unknown; v?: unknown };
    if (typeof c.fieldId !== "string" || !c.v || typeof c.v !== "object") continue;
    const aliased = reg.aliases?.[c.fieldId] ?? c.fieldId;
    const f = byId.get(aliased);
    if (!f) {
      dropped.push({ label: c.fieldId, why: "no longer exists" });
      continue;
    }
    if (seen.has(f.id)) continue; // one clause per field wins — the first
    const rawV = c.v as Record<string, unknown>;
    if (rawV.kind !== f.kind) {
      dropped.push({ label: f.label, why: "changed type" });
      continue;
    }
    const v = parseValue(f.kind, rawV);
    if (!v) {
      dropped.push({ label: f.label, why: "unreadable value" });
      continue;
    }
    seen.add(f.id);
    state.push({ fieldId: f.id, v });
  }
  return { state, dropped };
}

// --- constructors used by the editors --------------------------------------

export function emptyValue(kind: FilterKind): FilterValue {
  switch (kind) {
    case "number":
      return { kind: "number", missing: "exclude" };
    case "date":
      return { kind: "date", missing: "exclude" };
    case "enum":
      return { kind: "enum", values: [], mode: "any", missing: false };
    case "text":
      return { kind: "text", terms: [], negate: false };
    case "bool":
      return { kind: "bool", value: true };
  }
}

/** How many rows a range clause is hiding purely because they have no value. */
export function hiddenNoValueCount<T>(f: FieldDef<T>, v: FilterValue, rows: readonly T[]): number {
  if ((v.kind !== "number" && v.kind !== "date") || v.missing !== "exclude") return 0;
  const cov = coverageFor(f, rows);
  return cov.total - cov.have;
}
