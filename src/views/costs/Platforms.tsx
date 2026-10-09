// Costs → Platforms (docs/COSTS-PLAN.md §9): CloudPush publishes every client on the same cloud platforms, so the platforms are a fixed list and the amount differs per
// client and per month. At the end of a month the amounts from each platform's billing report go into one grid: a row per active client, a column per platform, a
// "Shared" row for a bill that is not per client. Type an amount, Tab to the next, and it is saved as you go. An empty cell reads "not entered": it is never $0, a $0
// has to be typed. Each amount is a line on the ledger, so it flows into the Overview like any other cost; changing one keeps the old figure in its history.

import * as React from "react";
import { Loader2, Settings2 } from "lucide-react";
import { formatMoney, monthsEndingAt, prevMonth } from "@/lib/costs/model";
import type { GridCell, GridRow, PlatformGrid } from "@/lib/costs/platforms";
import { costPlatformCell, costPlatformGrid, costPlatforms, costPlatformsEdit, type PlatformRow } from "@/lib/costs/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { labelClass, monthLong, selectClass } from "./ui";

type SaveCell = (platformId: string, rowKey: string, amount: number | null, currency: string) => Promise<void>;

/** One amount. Saved when you leave it (Tab or Enter); empty means "not entered", and clearing a filled one removes it. */
function Cell({ cell, currency, label, onSave }: { cell: GridCell | undefined; currency: string; label: string; onSave: (amount: number | null, currency: string) => Promise<void> }) {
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
    <div className="relative">
      <input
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
        className={cn(
          "h-7 w-[5.75rem] rounded border bg-background px-1.5 text-right text-xs tabular-nums placeholder:text-[10px] placeholder:text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          state === "bad" && "border-rose-500",
          state === "saving" && "opacity-60",
        )}
      />
      {other && <span className="pointer-events-none absolute left-1 top-0.5 text-[9px] text-muted-foreground">{other}</span>}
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>The platforms</DialogTitle>
          <DialogDescription>The fixed list CloudPush publishes every client on. Add one, rename one (its amounts take the new name) or retire one that is no longer used. Nothing is deleted: a retired platform keeps every amount it holds.</DialogDescription>
        </DialogHeader>
        {!list && !error && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
        {list && (
          <ul className="space-y-1.5">
            {list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <Input className={cn("h-8 min-w-0 flex-1", p.retired && "text-muted-foreground")} value={names[p.id] ?? p.name} maxLength={60} onChange={(e) => setNames((x) => ({ ...x, [p.id]: e.target.value }))} aria-label={`Name of ${p.name}`} />
                <span className="w-16 text-right text-xs text-muted-foreground">{p.cells} {p.cells === 1 ? "amount" : "amounts"}</span>
                <Button size="sm" variant="outline" disabled={busy || (names[p.id] ?? p.name).trim() === p.name || !(names[p.id] ?? "").trim()} onClick={() => void run({ rename: [{ platform: p.id, name: names[p.id] }] })}>
                  Rename
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(p.retired ? { restore: [p.id] } : { retire: [p.id] })}>
                  {p.retired ? "Restore" : "Retire"}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className={labelClass}>Add a platform</span>
            <Input value={add} maxLength={60} onChange={(e) => setAdd(e.target.value)} placeholder="Name" />
          </label>
          <Button disabled={busy || !add.trim()} onClick={() => void run({ add: [add.trim()] })}>
            Add
          </Button>
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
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

  return (
    <div className="space-y-3 pb-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="min-w-[14rem] flex-1 text-xs text-muted-foreground">
          What each platform billed each client, from the platforms' billing reports at the end of the month. Type an amount and press Tab: it is saved as you go. An empty cell is "not entered", never $0 (type 0 for an amount that was zero). Each amount is a ledger line, so it counts in the Overview; a changed amount keeps the old one in its history.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Month</span>
            <select className={selectClass} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLong(m)}
                  {m === thisMonth ? " (so far)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Currency for new amounts</span>
            <Input className="h-9 w-16" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} aria-label="Currency for new amounts" />
          </label>
          <Segmented value={view} onChange={setView} size="default" options={[{ value: "month", label: "Month grid" }, { value: "platform", label: "One platform" }]} label="View" />
          <Button size="sm" variant="outline" onClick={() => setManage(true)}>
            <Settings2 className="h-4 w-4" />Platforms
          </Button>
        </div>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}
      {!grid && !error && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      {grid && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="font-semibold tabular-nums">{grid.entered} of {grid.expected} entered</span>
            <span className="text-muted-foreground">{monthLong(grid.month)}: {grid.total && Object.keys(grid.total).length ? formatMoney(grid.total) : "nothing entered yet"}</span>
            {grid.extra > 0 && <span className="text-xs text-muted-foreground">plus {grid.extra} outside that count (the shared row, a retired platform, a client not active this month)</span>}
          </div>

          {view === "month" ? (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-max min-w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="sticky left-0 z-10 min-w-[11rem] bg-card px-3 py-2 text-left text-xs font-medium text-muted-foreground">Client</th>
                    {grid.platforms.map((p) => (
                      <th key={p.id} className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium text-muted-foreground">
                        {p.name}
                        {p.retired && <span className="block text-[10px] font-normal">retired</span>}
                      </th>
                    ))}
                    <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-medium text-muted-foreground">Client total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {grid.rows.map((r) => (
                    <tr key={r.key} className={r.shared ? "bg-muted/30" : ""}>
                      <td className="sticky left-0 z-10 max-w-[14rem] truncate bg-card px-3 py-1.5 font-medium" title={rowName(r)}>
                        {rowName(r)}
                        {!r.active && !r.shared && <span className="block text-[10px] font-normal text-muted-foreground">not active this month</span>}
                      </td>
                      {grid.platforms.map((p) => (
                        <td key={p.id} className="px-1.5 py-1 text-right">
                          <Cell cell={r.cells[p.id]} currency={currency} label={`${rowName(r)}, ${p.name}`} onSave={(a, c) => save(p.id, r.key, a, c)} />
                        </td>
                      ))}
                      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatMoney(r.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-muted/30 font-medium">
                    <td className="sticky left-0 z-10 bg-muted px-3 py-2 text-xs">Platform total</td>
                    {grid.platforms.map((p) => (
                      <td key={p.id} className="whitespace-nowrap px-2 py-2 text-right text-xs tabular-nums">{formatMoney(grid.columnTotals[p.id])}</td>
                    ))}
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(grid.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="flex w-fit items-center gap-2 text-xs font-medium text-muted-foreground">
                Platform
                <select className={selectClass} value={chosen?.id ?? ""} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform">
                  {grid.platforms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.retired ? " (retired)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              {chosen ? (
                <div className="overflow-x-auto rounded-lg border bg-card">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Client</th>
                        <th className="px-3 py-2 text-right text-xs font-medium text-muted-foreground">{chosen.name}, {monthLong(grid.month)}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {grid.rows.map((r) => (
                        <tr key={r.key} className={r.shared ? "bg-muted/30" : ""}>
                          <td className="max-w-[18rem] truncate px-3 py-1.5 font-medium" title={rowName(r)}>
                            {rowName(r)}
                            {!r.active && !r.shared && <span className="ml-2 text-[10px] font-normal text-muted-foreground">not active this month</span>}
                          </td>
                          <td className="px-3 py-1 text-right">
                            <div className="inline-block">
                              <Cell cell={r.cells[chosen.id]} currency={currency} label={`${rowName(r)}, ${chosen.name}`} onSave={(a, c) => save(chosen.id, r.key, a, c)} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t bg-muted/30 font-medium">
                        <td className="px-3 py-2 text-xs">{chosen.name} total</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatMoney(grid.columnTotals[chosen.id])}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No platform on the list yet: add one with the Platforms button.</p>
              )}
            </div>
          )}
        </>
      )}
      <ManagePlatforms open={manage} onOpenChange={setManage} onChanged={() => { dirty.current = true; setBump((b) => b + 1); }} />
    </div>
  );
}
