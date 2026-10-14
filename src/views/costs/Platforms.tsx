// Costs → Platforms (docs/COSTS-PLAN.md §9): CloudPush publishes every client on the same cloud platforms, so the platforms are a fixed list and the amount differs per
// client and per month. At the end of a month the amounts from each platform's billing report go into one grid: a row per active client, a column per platform, a
// "Shared" row for a bill that is not per client. Type an amount, Tab to the next, and it is saved as you go. An empty cell reads "not entered": it is never $0, a $0
// has to be typed. Each amount is a line on the ledger, so it flows into the Overview like any other cost; changing one keeps the old figure in its history.

import * as React from "react";
import { Settings2 } from "lucide-react";
import { formatMoney, monthsEndingAt, prevMonth } from "@/lib/costs/model";
import type { GridCell, GridRow, PlatformGrid } from "@/lib/costs/platforms";
import { costPlatformCell, costPlatformGrid, costPlatforms, costPlatformsEdit, type PlatformRow } from "@/lib/costs/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { ROW_H, TABLE_MEDIA, tableHeight } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";
import { Loading, monthLong } from "./ui";

type SaveCell = (platformId: string, rowKey: string, amount: number | null, currency: string) => Promise<void>;

/** One amount. Saved when you leave it (Tab or Enter); empty means "not entered", and clearing a filled one removes it. */
function Cell({ id, block, cell, currency, label, onSave }: { id?: string; block?: boolean; cell: GridCell | undefined; currency: string; label: string; onSave: (amount: number | null, currency: string) => Promise<void> }) {
  const shown = cell ? String(cell.amount) : "";
  const [v, setV] = React.useState(shown);
  const [state, setState] = React.useState<"idle" | "saving" | "bad">("idle");
  const editing = React.useRef(false);
  const cancelled = React.useRef(false);
  React.useEffect(() => {
    if (!editing.current) setV(shown);
  }, [shown]);
  const commit = async () => {
    editing.current = false;
    if (cancelled.current) {
      cancelled.current = false;
      setV(shown);
      return;
    }
    const t = v.trim();
    if (t === shown) return;
    if (t === "") {
      if (!cell) return;
      setState("saving");
      try {
        await onSave(null, cell.currency);
        setState("idle");
      } catch {
        setState("bad");
        setV(shown);
      }
      return;
    }
    const n = Number(t.replace(/[$,\s]/g, ""));
    if (!Number.isFinite(n) || n < 0) {
      setState("bad");
      setV(shown);
      return;
    }
    if (cell && n === cell.amount) {
      setV(shown);
      return;
    }
    setState("saving");
    try {
      await onSave(n, cell?.currency ?? currency);
      setState("idle");
    } catch {
      setState("bad");
      setV(shown);
    }
  };
  const other = cell && cell.currency !== "USD" ? cell.currency : null;
  return (
    <div className={cn("relative", block ? "block" : "inline-block")}>
      <Input
        id={id}
        inputMode="decimal"
        aria-label={label}
        title={state === "bad" ? "Not saved: the amount must be a number, 0 or more" : other ? `${other} ${shown}` : cell ? undefined : "not entered"}
        placeholder="not entered"
        value={v}
        onFocus={() => {
          editing.current = true;
          setState("idle");
        }}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            (e.target as HTMLInputElement).blur();
          }
        }}
        className={cn("px-2 text-right tabular-nums placeholder:text-[11px]", block ? "w-full" : "w-24", state === "bad" && "border-bad", state === "saving" && "opacity-60")}
      />
      {other && <span className="pointer-events-none absolute left-2 top-0.5 text-[11px] leading-none text-muted-foreground">{other}</span>}
    </div>
  );
}

const rowName = (r: GridRow) => (r.shared ? "Shared (not per client)" : (r.client?.name ?? r.key));

function ManagePlatforms({ open, onOpenChange, onChanged }: { open: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const [list, setList] = React.useState<PlatformRow[] | null>(null);
  const [names, setNames] = React.useState<Record<string, string>>({});
  const [add, setAdd] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    try {
      const r = await costPlatforms();
      setList(r.platforms);
      setNames(Object.fromEntries(r.platforms.map((p) => [p.id, p.name])));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    if (open) void load();
  }, [open, load]);
  const run = async (ops: Parameters<typeof costPlatformsEdit>[0]) => {
    setBusy(true);
    setError(null);
    try {
      await costPlatformsEdit(ops);
      setAdd("");
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>The platforms</DialogTitle>
          <DialogDescription>The fixed list CloudPush publishes every client on. Add one, rename one (its amounts take the new name) or retire one that is no longer used. Nothing is deleted: a retired platform keeps every amount it holds.</DialogDescription>
        </DialogHeader>
        {!list && !error && <Loading />}
        {list && (
          <ul className="space-y-2">
            {list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <Input className={cn("min-w-0 flex-1", p.retired && "text-muted-foreground")} value={names[p.id] ?? p.name} maxLength={60} onChange={(e) => setNames((x) => ({ ...x, [p.id]: e.target.value }))} aria-label={`Name of ${p.name}`} />
                <span className="w-20 text-right text-xs text-muted-foreground">{p.cells} {p.cells === 1 ? "amount" : "amounts"}</span>
                <Button variant="outline" disabled={busy || (names[p.id] ?? p.name).trim() === p.name || !(names[p.id] ?? "").trim()} onClick={() => void run({ rename: [{ platform: p.id, name: names[p.id] }] })}>
                  Rename
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void run(p.retired ? { restore: [p.id] } : { retire: [p.id] })}>
                  {p.retired ? "Restore" : "Retire"}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <Field label="Add a platform" className="min-w-0 flex-1">
            <Input value={add} maxLength={60} onChange={(e) => setAdd(e.target.value)} placeholder="Name" />
          </Field>
          <Button disabled={busy || !add.trim()} onClick={() => void run({ add: [add.trim()] })}>
            Add
          </Button>
        </div>
        {error && <Note tone="bad">{error}</Note>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Platforms({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const thisMonth = React.useMemo(() => new Date().toISOString().slice(0, 7), []);
  const months = React.useMemo(() => monthsEndingAt(thisMonth, 24).reverse(), [thisMonth]);
  // Amounts come from the platforms' reports at the end of a month, so the month that just ended is the one to open on.
  const [month, setMonth] = React.useState(prevMonth(thisMonth));
  const [view, setView] = React.useState<"month" | "platform">("month");
  const [platform, setPlatform] = React.useState("");
  const [currency, setCurrency] = React.useState("USD");
  const [grid, setGrid] = React.useState<PlatformGrid | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [manage, setManage] = React.useState(false);
  const [bump, setBump] = React.useState(0);
  const wide = useMediaQuery(TABLE_MEDIA);
  // The Overview and the ledger read these amounts too: they are told once, when this tab is left, not after every cell.
  const dirty = React.useRef(false);
  const told = React.useRef(onChanged);
  told.current = onChanged;
  React.useEffect(
    () => () => {
      if (dirty.current) told.current();
    },
    [],
  );

  React.useEffect(() => {
    let live = true;
    costPlatformGrid(month)
      .then((d) => {
        if (!live) return;
        setGrid(d.grid);
        setError(null);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [month, bump, refreshKey]);

  const save: SaveCell = async (platformId, rowKey, amount, cur) => {
    try {
      await costPlatformCell({ month, platform: platformId, client: rowKey === "shared" ? null : rowKey, amount, currency: cur });
      dirty.current = true;
      setBump((b) => b + 1);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    }
  };

  const inUse = (grid?.platforms ?? []).filter((p) => !p.retired);
  const chosen = grid?.platforms.find((p) => p.id === platform) ?? inUse[0] ?? grid?.platforms[0];
  // The month grid shows every platform; "One platform" shows the chosen one.
  const shownPlatforms = grid ? (view === "month" ? grid.platforms : chosen ? [chosen] : []) : [];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">What each platform billed each client, from its billing report at the end of the month. Type an amount and press Tab: it saves as you go. An empty box is "not entered", never $0: type 0 for zero.</p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Month" className="w-full sm:w-56">
            <Select className="w-full" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLong(m)}
                  {m === thisMonth ? " (so far)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Currency for new amounts" help="Each amount counts in the Overview." className="w-full sm:w-56">
            <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          </Field>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <Segmented value={view} onChange={setView} size="default" options={[{ value: "month", label: "All platforms" }, { value: "platform", label: "One platform" }]} label="View" />
            <Button variant="outline" onClick={() => setManage(true)}>
              <Settings2 />
              Platforms
            </Button>
          </div>
        </div>
      </div>

      {error && <Note tone="bad">Couldn't read or save the amounts: {error}. Try again.</Note>}
      {!grid && !error && <Loading />}
      {grid && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="font-semibold tabular-nums">{grid.entered} of {grid.expected} entered</span>
            <span className="text-muted-foreground">{monthLong(grid.month)}: {grid.total && Object.keys(grid.total).length ? formatMoney(grid.total) : "nothing entered yet"}</span>
            {grid.extra > 0 && <span className="text-xs text-muted-foreground">plus {grid.extra} outside that count (the shared row, a retired platform, a client not active this month)</span>}
          </div>

          {view === "platform" && (
            <Field label="Platform" className="w-full sm:w-56">
              <Select className="w-full" value={chosen?.id ?? ""} onChange={(e) => setPlatform(e.target.value)}>
                {grid.platforms.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.retired ? " (retired)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {shownPlatforms.length === 0 ? (
            <p className="text-sm text-muted-foreground">No platform on the list yet: add one with the Platforms button.</p>
          ) : wide ? (
            // An editable grid (docs/DESIGN-SYSTEM.md §3, case 3): the cells are inputs you Tab through, so it stays one hand-written table with rows of ROW_H.standard.
            // It is as tall as its rows (the table rule) and scrolls inside its own box, with the client column and the header held in place.
            <div className="overflow-auto rounded-xl border bg-card shadow-soft scrollbar-thin" style={{ maxHeight: tableHeight({ rows: grid.rows.length + 1, rowHeight: ROW_H.standard }) }}>
              <table className="w-max min-w-full text-sm">{/* the editable grid: see the comment above */}
                <thead className="sticky top-0 z-20 bg-card">
                  <tr className="h-9 border-b">
                    <th className="sticky left-0 z-20 min-w-[14rem] bg-card px-3 text-left text-xs font-medium text-muted-foreground">Client</th>
                    {shownPlatforms.map((p) => (
                      <th key={p.id} className="whitespace-nowrap px-3 text-right text-xs font-medium text-muted-foreground">
                        {view === "month" ? p.name : `${p.name}, ${monthLong(grid.month)}`}
                        {p.retired && <span className="block text-[11px] font-normal">retired</span>}
                      </th>
                    ))}
                    {view === "month" && <th className="whitespace-nowrap px-3 text-right text-xs font-medium text-muted-foreground">Client total</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {grid.rows.map((r) => (
                    <tr key={r.key} className={cn("h-14", r.shared && "bg-muted/30")}>
                      <td className="sticky left-0 z-10 max-w-[16rem] truncate bg-card px-3 font-medium" title={rowName(r)}>
                        {rowName(r)}
                        {!r.active && !r.shared && <span className="block text-[11px] font-normal text-muted-foreground">not active this month</span>}
                      </td>
                      {shownPlatforms.map((p) => (
                        <td key={p.id} className="px-3 text-right">
                          <Cell cell={r.cells[p.id]} currency={currency} label={`${rowName(r)}, ${p.name}`} onSave={(a, c) => save(p.id, r.key, a, c)} />
                        </td>
                      ))}
                      {view === "month" && <td className="whitespace-nowrap px-3 text-right tabular-nums">{formatMoney(r.total)}</td>}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="h-11 border-t bg-muted font-medium">
                    <td className="sticky left-0 z-10 bg-muted px-3 text-xs">{view === "month" ? "Platform total" : `${shownPlatforms[0].name} total`}</td>
                    {shownPlatforms.map((p) => (
                      <td key={p.id} className="whitespace-nowrap px-3 text-right text-xs tabular-nums">{formatMoney(grid.columnTotals[p.id])}</td>
                    ))}
                    {view === "month" && <td className="whitespace-nowrap px-3 text-right tabular-nums">{formatMoney(grid.total)}</td>}
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            // Below 1100 px each client is a card of boxes, one per platform: never a scrolling table of inputs.
            <PhoneCards
              rows={grid.rows}
              getId={(r) => r.key}
              title={(r) => (
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{rowName(r)}</div>
                    {!r.active && !r.shared && <div className="text-xs text-muted-foreground">not active this month</div>}
                  </div>
                  {view === "month" && <div className="shrink-0 text-sm tabular-nums">{formatMoney(r.total)}</div>}
                </div>
              )}
              stats={(r) =>
                shownPlatforms.map((p) => ({
                  label: p.retired ? `${p.name} (retired)` : p.name,
                  value: <Cell block cell={r.cells[p.id]} currency={currency} label={`${rowName(r)}, ${p.name}`} onSave={(a, c) => save(p.id, r.key, a, c)} />,
                }))
              }
            />
          )}
        </div>
      )}
      <ManagePlatforms open={manage} onOpenChange={setManage} onChanged={() => { dirty.current = true; setBump((b) => b + 1); }} />
    </div>
  );
}
