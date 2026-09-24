// ---------------------------------------------------------------------------
// The filter bar: Views, pinned dropdowns, "+ Filter", and the active-chip row.
//
// Two exported pieces because they mount in two different DataTable slots —
// FilterControls goes in the toolbar (one line, never wraps), FilterChipRow goes
// in the new row under it and renders nothing at all when no filter is active.
//
// The thing this replaces was a grid of inputs inside the column headers. That
// had one fatal property: an active filter was invisible unless you happened to
// scroll to its column, so a table showing 12 of 1,777 rows looked identical to
// a table showing all of them. Every active filter is now a chip you can read,
// edit and remove without hunting for it.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, Filter, Plus, X } from "lucide-react";
import {
  buildMasks,
  chipLabel,
  coverageFor,
  emptyValue,
  facetsFor,
  hiddenNoValueCount,
  isInert,
  type FieldDef,
  type FieldRegistry,
  type FilterState,
  type FilterValue,
  type Masks,
} from "@/lib/filters/model";
import { EditorFor } from "./editors";
import { Button } from "@/components/ui/button";
import { cn, fmtInt } from "@/lib/utils";

/** Everything both pieces need. Built once by useTableFilters() in the view. */
export interface FilterUi<T> {
  reg: FieldRegistry<T>;
  /** Rows BEFORE filtering — the denominator for coverage and facet counts. */
  rows: readonly T[];
  state: FilterState;
  masks: Masks;
  setClause: (fieldId: string, v: FilterValue | null) => void;
  clearAll: () => void;
  pinned: string[];
  groupOrder: string[];
  views: { key: string; label: string; hint: string; state: FilterState }[];
  applyView: (key: string) => void;
  /** Clauses a stored state lost, to name out loud. */
  dropped: { label: string; why: string }[];
  storedRefused?: boolean;
  /** Newest import date, the anchor for relative date picks. */
  dateAnchor?: string;
}

/** Chips past this many collapse into a "+N" popover, so the row never wraps. */
const MAX_VISIBLE_CHIPS = 6;
/** Below this coverage, an active clause gets a standing "most rows have no value" note. */
const LOW_COVERAGE = 0.6;

function fieldById<T>(reg: FieldRegistry<T>, id: string): FieldDef<T> | undefined {
  return reg.fields.find((f) => f.id === id);
}

// --- one editable filter (shared by chips and pinned triggers) ---------------

function FilterPopover<T>({
  ui,
  field,
  children,
}: {
  ui: FilterUi<T>;
  field: FieldDef<T>;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const clause = ui.state.find((c) => c.fieldId === field.id);
  // An INERT value is still a choice: "Keep them" picked before any bound is
  // typed filters nothing yet, so it is (rightly) not stored as a clause — but
  // dropping it snapped the editor back to "Hide them", and the stance was lost
  // the moment a bound was typed. Held here until the popover closes.
  const [draft, setDraft] = React.useState<FilterValue | null>(null);
  const value = clause?.v ?? draft ?? emptyValue(field.kind);

  // Facets are the one expensive thing here, so they are computed only while a
  // popover is actually open — never eagerly for every field, and never on a
  // virtualizer re-render.
  const facets = React.useMemo(
    () => (open && field.kind === "enum" ? facetsFor(ui.reg, field.id, ui.rows, ui.masks) : undefined),
    [open, field.kind, field.id, ui.reg, ui.rows, ui.masks],
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setDraft(null);
      }}
    >
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          role="dialog"
          aria-label={`Filter: ${field.label}`}
          className="z-50 w-72 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
        >
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{field.label}</p>
              {field.hint && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{field.hint}</p>}
            </div>
            {clause && (
              <button
                type="button"
                onClick={() => {
                  ui.setClause(field.id, null);
                  setDraft(null);
                  setOpen(false);
                }}
                className="shrink-0 text-[11px] text-muted-foreground underline hover:text-destructive"
              >
                remove
              </button>
            )}
          </div>
          <EditorFor
            field={field}
            value={value}
            rows={ui.rows}
            facets={facets}
            dateAnchor={ui.dateAnchor}
            onChange={(v) => {
              const inert = isInert(v);
              setDraft(inert ? v : null);
              ui.setClause(field.id, inert ? null : v);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// --- the chip row -----------------------------------------------------------

function Chip<T>({ ui, fieldId }: { ui: FilterUi<T>; fieldId: string }) {
  const field = fieldById(ui.reg, fieldId);
  const clause = ui.state.find((c) => c.fieldId === fieldId);
  if (!field || !clause) return null;
  const hidden = hiddenNoValueCount(field, clause.v, ui.rows);
  const negated = clause.v.kind === "enum" && clause.v.mode === "none";

  return (
    // The x is a SIBLING of the trigger, never nested inside it: a button in a
    // button bubbles its click into reopening the popover you just dismissed.
    <span
      className={cn(
        "flex h-7 shrink-0 items-center gap-0.5 rounded-full border pl-2.5 pr-1 text-xs font-medium",
        negated ? "border-destructive/40 bg-destructive/5" : "border-primary/40 bg-primary/5",
      )}
    >
      <FilterPopover ui={ui} field={field}>
        <button type="button" className="max-w-[22rem] truncate hover:underline">
          {chipLabel(field, clause.v, hidden)}
        </button>
      </FilterPopover>
      <button
        type="button"
        onClick={() => ui.setClause(fieldId, null)}
        aria-label={`Remove filter ${field.label}`}
        className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

export function FilterChipRow<T>({ ui }: { ui: FilterUi<T> }) {
  const active = ui.state.filter((c) => !isInert(c.v));
  // Pinned fields already show their value on their own trigger, so a chip for
  // them would put one filter on screen twice.
  const chips = active.filter((c) => !ui.pinned.includes(c.fieldId));

  /** Fields under 60% coverage with an active clause — the quiet-wrong case. */
  const lowCoverage = React.useMemo(() => {
    const out: string[] = [];
    for (const c of active) {
      const f = fieldById(ui.reg, c.fieldId);
      if (!f) continue;
      if (c.v.kind !== "number" && c.v.kind !== "date") continue;
      const { have, total } = coverageFor(f, ui.rows);
      if (total > 0 && have / total < LOW_COVERAGE) out.push(f.label);
    }
    return out;
  }, [active, ui.reg, ui.rows]);

  if (active.length === 0 && ui.dropped.length === 0 && !ui.storedRefused) return null;

  const visible = chips.slice(0, MAX_VISIBLE_CHIPS);
  const overflow = chips.slice(MAX_VISIBLE_CHIPS);

  return (
    <div className="space-y-1">
      <div role="group" aria-label="Active filters" className="flex items-center gap-1.5">
        {visible.map((c) => (
          <Chip key={c.fieldId} ui={ui} fieldId={c.fieldId} />
        ))}

        {overflow.length > 0 && (
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="h-7 shrink-0 rounded-full border border-primary/40 bg-primary/5 px-2.5 text-xs font-medium"
              >
                +{overflow.length} more
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                sideOffset={6}
                className="z-50 flex w-80 flex-col items-start gap-1.5 rounded-lg border bg-popover p-2 shadow-md"
              >
                {overflow.map((c) => (
                  <Chip key={c.fieldId} ui={ui} fieldId={c.fieldId} />
                ))}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}

        {active.length > 0 && (
          <button type="button" onClick={ui.clearAll} className="shrink-0 text-xs text-muted-foreground underline">
            Clear all
          </button>
        )}
      </div>

      {/* A dropped clause always WIDENS the result, so it is never silent. */}
      {ui.storedRefused && (
        <p className="text-[11px] text-amber-700">
          Your saved filters were created by a newer version of RankLens and were not applied.
        </p>
      )}
      {ui.dropped.length > 0 && (
        <p className="text-[11px] text-amber-700">
          {ui.dropped.length} saved filter{ui.dropped.length === 1 ? "" : "s"} no longer exist and{" "}
          {ui.dropped.length === 1 ? "was" : "were"} not applied: {ui.dropped.map((d) => d.label).join(", ")}.
        </p>
      )}
      {lowCoverage.length > 0 && (
        <p className="text-[11px] text-muted-foreground">
          {lowCoverage.join(" and ")} {lowCoverage.length === 1 ? "is" : "are"} known for a minority of these rows — the
          rest are hidden because we have no value, not because they scored low.
        </p>
      )}
    </div>
  );
}

// --- the controls -----------------------------------------------------------

function PinnedTrigger<T>({ ui, fieldId }: { ui: FilterUi<T>; fieldId: string }) {
  const field = fieldById(ui.reg, fieldId);
  if (!field) return null;
  const clause = ui.state.find((c) => c.fieldId === fieldId);
  const on = !!clause && !isInert(clause.v);
  return (
    <FilterPopover ui={ui} field={field}>
      <button
        type="button"
        className={cn(
          "flex h-9 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors",
          on ? "border-primary bg-primary/10 text-foreground" : "bg-card text-muted-foreground hover:bg-accent",
        )}
      >
        <span className="max-w-[11rem] truncate">
          {on && clause ? chipLabel(field, clause.v) : (field.short ?? field.label)}
        </span>
        <ChevronDown className="h-3 w-3 shrink-0" />
      </button>
    </FilterPopover>
  );
}

export function FilterControls<T>({ ui }: { ui: FilterUi<T> }) {
  const [addOpen, setAddOpen] = React.useState(false);
  const [pendingField, setPendingField] = React.useState<string | null>(null);
  // The just-picked editor's inert choice, as in FilterPopover.
  const [pendingDraft, setPendingDraft] = React.useState<FilterValue | null>(null);

  /**
   * Open the picked field's editor on the NEXT tick.
   *
   * DropdownMenu closes itself synchronously inside onSelect, and its dismissal
   * counts as a pointer-down-outside for any popover opened in that same event —
   * so setting state directly opened and instantly closed the editor. Yielding
   * once lets the menu finish tearing down first.
   */
  const openEditorAfterMenu = React.useCallback((fieldId: string) => {
    setTimeout(() => {
      setPendingDraft(null);
      setPendingField(fieldId);
    }, 0);
  }, []);

  // A sparse field is offered only when this dataset actually holds a value for
  // it — so a client with no Mangools export never sees a Trust Flow control
  // that could only ever return nothing.
  const offered = React.useMemo(
    () =>
      ui.reg.fields.filter((f) => {
        if (ui.pinned.includes(f.id)) return false;
        if (!f.sparse) return true;
        return coverageFor(f, ui.rows).have > 0;
      }),
    [ui.reg, ui.rows, ui.pinned],
  );

  const groups = React.useMemo(() => {
    const by = new Map<string, FieldDef<T>[]>();
    for (const f of offered) {
      const list = by.get(f.group) ?? [];
      list.push(f);
      by.set(f.group, list);
    }
    const order = (g: string) => {
      const i = ui.groupOrder.indexOf(g);
      return i === -1 ? ui.groupOrder.length : i;
    };
    return Array.from(by.entries()).sort((a, b) => order(a[0]) - order(b[0]));
  }, [offered, ui.groupOrder]);

  const pendingDef = pendingField ? fieldById(ui.reg, pendingField) : undefined;

  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* Views — the old preset chips, now loading EDITABLE clauses into the bar
          instead of filtering invisibly. */}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button variant="outline" size="sm" className="h-9 shrink-0">
            Views <ChevronDown className="h-3 w-3" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            className="z-50 max-h-96 w-72 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
          >
            <DropdownMenu.Label className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Load a view
            </DropdownMenu.Label>
            {ui.views.map((v) => (
              <DropdownMenu.Item
                key={v.key}
                onSelect={() => ui.applyView(v.key)}
                className="cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
              >
                <span className="block">{v.label}</span>
                <span className="block text-[11px] leading-snug text-muted-foreground">{v.hint}</span>
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {/* Pinned: the ~100%-covered fields the old presets encoded. Hidden below
          lg, where they fold into "+ Filter" rather than wrapping the toolbar. */}
      <div className="hidden shrink-0 items-center gap-2 lg:flex">
        {ui.pinned.map((id) => (
          <PinnedTrigger key={id} ui={ui} fieldId={id} />
        ))}
      </div>

      {/* The just-picked field's editor anchors to the "+ Filter" BUTTON. Both
          Anchor and Trigger use asChild onto that one real element — anchoring to
          DropdownMenu.Root instead renders no DOM node, so Radix has nothing to
          measure and the menu itself stops opening. */}
      <Popover.Root
        open={!!pendingField}
        onOpenChange={(o) => {
          if (o) return;
          setPendingField(null);
          setPendingDraft(null);
        }}
      >
      {/* The anchor gets its OWN plain span rather than sharing asChild with
          DropdownMenu.Trigger — two nested asChild slots both try to hand a ref
          to the same node and React warns that one of them cannot receive it. */}
      <Popover.Anchor asChild>
        <span className="inline-flex shrink-0">
      <DropdownMenu.Root open={addOpen} onOpenChange={setAddOpen}>
        <DropdownMenu.Trigger asChild>
          <Button variant="outline" size="sm" className="h-9 shrink-0">
            <Plus className="h-3.5 w-3.5" /> Filter
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            onCloseAutoFocus={(e) => e.preventDefault()}
            className="z-50 max-h-96 w-72 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
          >
            {/* Below lg the pinned fields have no trigger of their own, so they
                are listed here too — otherwise they'd be unreachable. */}
            <div className="lg:hidden">
              {ui.pinned.map((id) => {
                const f = fieldById(ui.reg, id);
                if (!f) return null;
                return (
                  <DropdownMenu.Item
                    key={id}
                    onSelect={() => openEditorAfterMenu(id)}
                    className="cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                  >
                    {f.label}
                  </DropdownMenu.Item>
                );
              })}
            </div>
            {groups.map(([group, fields]) => (
              <React.Fragment key={group}>
                <DropdownMenu.Label className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {group}
                </DropdownMenu.Label>
                {fields.map((f) => {
                  const { have, total } = coverageFor(f, ui.rows);
                  const pct = total ? Math.round((have / total) * 100) : 0;
                  return (
                    <DropdownMenu.Item
                      key={f.id}
                      onSelect={() => openEditorAfterMenu(f.id)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
                    >
                      <span className="min-w-0 truncate">{f.label}</span>
                      {/* Coverage up front: choosing a filter on a field that is
                          known for 4% of rows should be an informed choice. */}
                      {pct < 100 && <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{pct}%</span>}
                    </DropdownMenu.Item>
                  );
                })}
              </React.Fragment>
            ))}
            {groups.length === 0 && (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">No more filters available.</p>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
        </span>
      </Popover.Anchor>

      {/* A field chosen from the menu opens its editor immediately — picking
          "DR" and then having to find its chip to set a value would be two
          steps for one intention. */}
      {pendingDef && (
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={6}
              // The anchor sits inside the toolbar's overflow-x-auto container,
              // which Radix treats as a clipping boundary and measures as zero
              // available space — the content then lands at a negative y, above
              // the viewport. Side and align are known-good here, so opt out of
              // collision flipping rather than fight the measurement.
              avoidCollisions={false}
              collisionPadding={8}
              role="dialog"
              aria-label={`Filter: ${pendingDef.label}`}
              className="z-50 w-72 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
            >
              <div className="mb-2 flex items-center gap-1.5">
                <Filter className="h-3.5 w-3.5 text-muted-foreground" />
                <p className="text-sm font-medium">{pendingDef.label}</p>
              </div>
              {pendingDef.hint && (
                <p className="mb-2 text-[11px] leading-snug text-muted-foreground">{pendingDef.hint}</p>
              )}
              <EditorFor
                field={pendingDef}
                value={ui.state.find((c) => c.fieldId === pendingDef.id)?.v ?? pendingDraft ?? emptyValue(pendingDef.kind)}
                rows={ui.rows}
                facets={
                  pendingDef.kind === "enum" ? facetsFor(ui.reg, pendingDef.id, ui.rows, ui.masks) : undefined
                }
                dateAnchor={ui.dateAnchor}
                onChange={(v) => {
                  const inert = isInert(v);
                  setPendingDraft(inert ? v : null);
                  ui.setClause(pendingDef.id, inert ? null : v);
                }}
              />
            </Popover.Content>
          </Popover.Portal>
      )}
      </Popover.Root>
    </div>
  );
}

/** Recompute masks whenever the state or the row set changes. */
export function useMasks<T>(reg: FieldRegistry<T>, state: FilterState, rows: readonly T[]): Masks {
  return React.useMemo(() => buildMasks(reg, state, rows), [reg, state, rows]);
}

/** "N of M rows" for the status line — exported so views can report honestly. */
export function filteredSummary(shown: number, total: number): string {
  return shown === total ? `${fmtInt(total)} rows` : `${fmtInt(shown)} of ${fmtInt(total)} rows`;
}
