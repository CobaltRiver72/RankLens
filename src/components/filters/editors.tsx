// ---------------------------------------------------------------------------
// Filter editors — the four popover bodies.
//
// One rule runs through all of them: never let the control imply a claim the
// data can't support. A range on a 53%-covered field has to say what it did with
// the other 47%; a facet list has to keep showing options whose count is 0
// rather than hiding them, or the menu becomes a dead end after one click.
// ---------------------------------------------------------------------------

import * as React from "react";
import { X } from "lucide-react";
import {
  coverageFor,
  type EnumMode,
  type Facets,
  type FieldDef,
  type FilterValue,
  type MissingStance,
} from "@/lib/filters/model";
import { Input } from "@/components/ui/input";
import { cn, fmtInt } from "@/lib/utils";

const MAX_TERMS = 15;

export interface EditorProps<T> {
  field: FieldDef<T>;
  value: FilterValue;
  onChange: (v: FilterValue) => void;
  /** Pre-filter rows — the denominator for every coverage statement. */
  rows: readonly T[];
  /** Lazily computed, only for enum fields, only while the popover is open. */
  facets?: Facets;
  /** Newest import date (yyyy-mm-dd) — the anchor for relative date picks. */
  dateAnchor?: string;
}

// --- shared bits ------------------------------------------------------------

function Coverage<T>({ field, rows }: { field: FieldDef<T>; rows: readonly T[] }) {
  const { have, total } = React.useMemo(() => coverageFor(field, rows), [field, rows]);
  if (total === 0) return null;
  const pct = Math.round((have / total) * 100);
  return (
    <p className="text-[11px] text-muted-foreground">
      {fmtInt(have)} of {fmtInt(total)} rows have a value ({pct}%)
    </p>
  );
}

/**
 * What to do with rows that have no value. Present on every range, always, and
 * defaulting to "exclude" — but stated, because "exclude" is the option that
 * quietly shrinks the table.
 */
function MissingPicker({
  value,
  noValueCount,
  onChange,
}: {
  value: MissingStance;
  noValueCount: number;
  onChange: (m: MissingStance) => void;
}) {
  const opts: { v: MissingStance; label: string }[] = [
    { v: "exclude", label: "Hide them" },
    { v: "include", label: "Keep them" },
    { v: "only", label: "Only them" },
  ];
  return (
    <div className="space-y-1 border-t pt-2">
      <p className="text-[11px] font-medium text-muted-foreground">
        {fmtInt(noValueCount)} row{noValueCount === 1 ? "" : "s"} have no value
      </p>
      <div className="flex gap-1">
        {opts.map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => onChange(o.v)}
            aria-pressed={value === o.v}
            className={cn(
              "flex-1 rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors",
              value === o.v
                ? "border-primary bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ModePicker({
  modes,
  value,
  onChange,
}: {
  modes: EnumMode[];
  value: EnumMode;
  onChange: (m: EnumMode) => void;
}) {
  const LABEL: Record<EnumMode, string> = { any: "Any of", all: "All of", only: "Only", none: "None of" };
  return (
    <div className="flex gap-1">
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onChange(m)}
          aria-pressed={value === m}
          className={cn(
            "flex-1 rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors",
            value === m ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
          )}
        >
          {LABEL[m]}
        </button>
      ))}
    </div>
  );
}

// --- number -----------------------------------------------------------------

export function NumberEditor<T>({ field, value, onChange, rows }: EditorProps<T>) {
  const v = value as Extract<FilterValue, { kind: "number" }>;
  const cov = React.useMemo(() => coverageFor(field, rows), [field, rows]);
  const [minDraft, setMinDraft] = React.useState(v.min === undefined ? "" : String(v.min));
  const [maxDraft, setMaxDraft] = React.useState(v.max === undefined ? "" : String(v.max));

  // Parse to `undefined` for "", never 0 — an empty box means "no bound", and 0
  // is a real DR that must not become one.
  const parse = (s: string): number | undefined => {
    const t = s.trim();
    if (!t) return undefined;
    const n = Number(t);
    return Number.isFinite(n) ? n : undefined;
  };
  const min = parse(minDraft);
  const max = parse(maxDraft);
  const invalid = min !== undefined && max !== undefined && min > max;

  // Commit on every keystroke EXCEPT while inverted: silently swapping the ends
  // would filter on something the user didn't type.
  React.useEffect(() => {
    if (invalid) return;
    if (min === v.min && max === v.max) return;
    onChange({ ...v, min, max });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min, max, invalid]);

  return (
    <div className="space-y-2">
      {field.buckets && (
        <div className="grid grid-cols-2 gap-1">
          {field.buckets.map((b) => {
            const on = b.min === v.min && b.max === v.max;
            return (
              <button
                key={b.label}
                type="button"
                onClick={() => {
                  setMinDraft(b.min === undefined ? "" : String(b.min));
                  setMaxDraft(b.max === undefined ? "" : String(b.max));
                  onChange({ ...v, min: b.min, max: b.max });
                }}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                  on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
                )}
              >
                {b.label}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <Input
          type="number"
          value={minDraft}
          onChange={(e) => setMinDraft(e.target.value)}
          placeholder="min"
          aria-label={`Minimum ${field.label}`}
          className="h-8 text-xs"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <Input
          type="number"
          value={maxDraft}
          onChange={(e) => setMaxDraft(e.target.value)}
          placeholder="max"
          aria-label={`Maximum ${field.label}`}
          className="h-8 text-xs"
        />
      </div>
      {invalid && <p className="text-[11px] text-destructive">min is above max — not applied</p>}
      <Coverage field={field} rows={rows} />
      <MissingPicker
        value={v.missing}
        noValueCount={cov.total - cov.have}
        onChange={(m) => onChange({ ...v, missing: m })}
      />
    </div>
  );
}

// --- enum -------------------------------------------------------------------

export function EnumEditor<T>({ field, value, onChange, rows, facets }: EditorProps<T>) {
  const v = value as Extract<FilterValue, { kind: "enum" }>;
  const modes = field.modes ?? ["any", "none"];
  const cov = React.useMemo(() => coverageFor(field, rows), [field, rows]);
  const partial = cov.have < cov.total;

  const toggle = (val: string) => {
    const next = v.values.includes(val) ? v.values.filter((x) => x !== val) : [...v.values, val];
    onChange({ ...v, values: next });
  };

  return (
    <div className="space-y-2">
      {modes.length > 2 && <ModePicker modes={modes} value={v.mode} onChange={(m) => onChange({ ...v, mode: m })} />}
      <div className="max-h-64 space-y-0.5 overflow-auto scrollbar-thin">
        {(field.options ?? []).map((o) => {
          const count = facets?.options.find((x) => x.value === o.value)?.count;
          const checked = v.values.includes(o.value);
          // A zero-count option stays visible and clickable when already
          // selected; only never-selected empties are dimmed. Hiding them makes
          // one click a dead end and hides that the value legitimately exists.
          const empty = count === 0 && !checked;
          return (
            <label
              key={o.value}
              title={o.hint}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-accent",
                empty && "opacity-50",
              )}
            >
              <input type="checkbox" checked={checked} onChange={() => toggle(o.value)} className="h-3.5 w-3.5" />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {count !== undefined && <span className="shrink-0 tabular-nums text-muted-foreground">{fmtInt(count)}</span>}
            </label>
          );
        })}
        {partial && (
          <label className="flex cursor-pointer items-center gap-2 rounded-md border-t px-1.5 pb-1 pt-1.5 text-xs hover:bg-accent">
            <input
              type="checkbox"
              checked={v.missing}
              onChange={() => onChange({ ...v, missing: !v.missing })}
              className="h-3.5 w-3.5"
            />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">(no value)</span>
            {facets && <span className="shrink-0 tabular-nums text-muted-foreground">{fmtInt(facets.noValue)}</span>}
          </label>
        )}
      </div>
      {facets && (
        // The denominator, said out loud. These counts deliberately ignore the
        // search box and the row grouping: search lives inside the table, and
        // grouping changes the unit from links to pages, so folding either in
        // would answer a different question than the label implies.
        <p className="border-t pt-1.5 text-[11px] text-muted-foreground">
          Counts are over the {fmtInt(facets.base)} rows matching your other filters — not narrowed by search or
          grouping.
        </p>
      )}
    </div>
  );
}

// --- date -------------------------------------------------------------------

/** Shift an ISO day by N days using local-midnight arithmetic (never UTC slicing). */
function shiftDay(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function DateEditor<T>({ field, value, onChange, rows, dateAnchor }: EditorProps<T>) {
  const v = value as Extract<FilterValue, { kind: "date" }>;
  const cov = React.useMemo(() => coverageFor(field, rows), [field, rows]);

  const picks = [
    { label: "Last 30 days", days: 30 },
    { label: "Last 90 days", days: 90 },
    { label: "Last 12 months", days: 365 },
  ];

  return (
    <div className="space-y-2">
      {dateAnchor && (
        <>
          <div className="grid grid-cols-3 gap-1">
            {picks.map((p) => (
              <button
                key={p.days}
                type="button"
                onClick={() => onChange({ ...v, from: shiftDay(dateAnchor, -p.days), to: undefined })}
                className="rounded-md border px-1.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent"
              >
                {p.label}
              </button>
            ))}
          </div>
          {/* Anchored to the newest import, not to today. On a report exported
              weeks ago, "last 30 days" measured from today returns nothing and
              reads as though every link died. */}
          <p className="text-[11px] text-muted-foreground">Counted back from your newest import, {dateAnchor}.</p>
        </>
      )}
      <div className="flex items-center gap-1.5">
        <Input
          type="date"
          value={v.from ?? ""}
          onChange={(e) => onChange({ ...v, from: e.target.value || undefined })}
          aria-label={`${field.label} from`}
          className="h-8 text-xs"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <Input
          type="date"
          value={v.to ?? ""}
          onChange={(e) => onChange({ ...v, to: e.target.value || undefined })}
          aria-label={`${field.label} to`}
          className="h-8 text-xs"
        />
      </div>
      <Coverage field={field} rows={rows} />
      <MissingPicker
        value={v.missing}
        noValueCount={cov.total - cov.have}
        onChange={(m) => onChange({ ...v, missing: m })}
      />
    </div>
  );
}

// --- text -------------------------------------------------------------------

/** Multi-term contains-any / excludes-any — same semantics as the filter row it replaces. */
export function TextEditor<T>({ field, value, onChange, rows }: EditorProps<T>) {
  const v = value as Extract<FilterValue, { kind: "text" }>;
  const [draft, setDraft] = React.useState("");

  function addTerms(raw: string) {
    const parts = raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    setDraft("");
    if (!parts.length) return;
    onChange({ ...v, terms: Array.from(new Set([...v.terms, ...parts])).slice(0, MAX_TERMS) });
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        {([false, true] as const).map((neg) => (
          <button
            key={String(neg)}
            type="button"
            onClick={() => onChange({ ...v, negate: neg })}
            aria-pressed={v.negate === neg}
            className={cn(
              "flex-1 rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors",
              v.negate === neg
                ? "border-primary bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent",
            )}
          >
            {neg ? "Excludes" : "Contains"}
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1 rounded-md border border-input bg-card px-1.5 py-1">
        {v.terms.map((t) => (
          <span key={t} className="flex max-w-full items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[11px]">
            <span className="truncate">{t}</span>
            <button
              type="button"
              onClick={() => onChange({ ...v, terms: v.terms.filter((x) => x !== t) })}
              className="text-muted-foreground hover:text-destructive"
              aria-label={`Remove ${t}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {v.terms.length < MAX_TERMS && (
          <input
            value={draft}
            onChange={(e) => {
              const val = e.target.value;
              if (val.includes(",")) addTerms(val);
              else setDraft(val);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTerms(draft);
              } else if (e.key === "Backspace" && !draft && v.terms.length) {
                onChange({ ...v, terms: v.terms.slice(0, -1) });
              }
            }}
            onBlur={() => addTerms(draft)}
            placeholder={v.terms.length ? "add…" : "type, then Enter"}
            aria-label={`${field.label} search terms`}
            className="min-w-[6rem] flex-1 bg-transparent text-xs outline-none"
          />
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Matches any term, case-insensitive. Comma or Enter adds one ({v.terms.length}/{MAX_TERMS}).
      </p>
      <Coverage field={field} rows={rows} />
    </div>
  );
}

// --- bool -------------------------------------------------------------------

export function BoolEditor<T>({ field, value, onChange }: EditorProps<T>) {
  const v = value as Extract<FilterValue, { kind: "bool" }>;
  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        {([true, false] as const).map((b) => (
          <button
            key={String(b)}
            type="button"
            onClick={() => onChange({ kind: "bool", value: b })}
            aria-pressed={v.value === b}
            className={cn(
              "flex-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
              v.value === b
                ? "border-primary bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent",
            )}
          >
            {b ? "Yes" : "No"}
          </button>
        ))}
      </div>
      {field.hint && <p className="text-[11px] text-muted-foreground">{field.hint}</p>}
    </div>
  );
}

export function EditorFor<T>(props: EditorProps<T>) {
  switch (props.field.kind) {
    case "number":
      return <NumberEditor {...props} />;
    case "enum":
      return <EnumEditor {...props} />;
    case "date":
      return <DateEditor {...props} />;
    case "text":
      return <TextEditor {...props} />;
    case "bool":
      return <BoolEditor {...props} />;
  }
}
