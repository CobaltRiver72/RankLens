// Costs → Comparison: the tools RankLens and CloudPush stand in for, with a price, where it came from and the day it was checked. All editable, and every edit
// keeps the row as it was. The seeded prices come from review sites (research of 2026-10-09), not the vendors' own pages: check one before relying on it.

import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { formatMoney } from "@/lib/costs/model";
import { COMPARISON_PER, PER_LABEL, type ComparisonRow } from "@/lib/costs/savings";
import { costComparison, costComparisonSave } from "@/lib/costs/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TableBox, labelClass, selectClass, td, th } from "./ui";

const today = () => new Date().toISOString().slice(0, 10);
const price = (r: ComparisonRow) => (r.low === r.high ? formatMoney({ [r.currency]: r.low }) : `${formatMoney({ [r.currency]: r.low })}–${formatMoney({ [r.currency]: r.high })}`);
const age = (d: string | null) => (d ? Math.max(0, Math.floor((Date.now() - Date.parse(`${d}T00:00:00Z`)) / 86_400_000)) : null);

interface Draft {
  id?: string;
  tool: string;
  kind: "ranklens" | "cloudpush";
  per: ComparisonRow["per"];
  low: string;
  high: string;
  currency: string;
  quantity: string;
  matches: string;
  replaces: string;
  note: string;
  source: string;
  checkedOn: string;
  active: boolean;
}
const blank = (): Draft => ({ tool: "", kind: "cloudpush", per: "flat", low: "", high: "", currency: "USD", quantity: "", matches: "", replaces: "", note: "", source: "", checkedOn: today(), active: true });
const fromRow = (r: ComparisonRow): Draft => ({ id: r.id, tool: r.tool, kind: r.kind, per: r.per, low: String(r.low), high: String(r.high), currency: r.currency, quantity: r.quantity == null ? "" : String(r.quantity), matches: r.matches.join(", "), replaces: r.replaces, note: r.note, source: r.source, checkedOn: r.checkedOn ?? "", active: r.active });

function EditRow({ draft, onClose, onSaved }: { draft: Draft | null; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = React.useState<Draft | null>(draft);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setD(draft);
    setError(null);
  }, [draft]);
  if (!d) return null;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => (x ? { ...x, [k]: v } : x));
  const save = async () => {
    setError(null);
    const low = Number(d.low);
    const high = d.high.trim() ? Number(d.high) : low;
    if (!d.tool.trim()) return setError("Say which tool or service this stands in for.");
    if (!d.low.trim() || !Number.isFinite(low) || low < 0 || !Number.isFinite(high) || high < low) return setError("The price must be a number, and the high end no lower than the low end.");
    if (d.quantity.trim() && !(Number(d.quantity) >= 0)) return setError("The quantity must be a number, or empty to count it.");
    if (d.checkedOn && !/^\d{4}-\d{2}-\d{2}$/.test(d.checkedOn)) return setError("The date checked must look like 2026-10-09.");
    setBusy(true);
    try {
      await costComparisonSave({
        ...(d.id ? { id: d.id } : {}),
        tool: d.tool.trim(),
        kind: d.kind,
        per: d.per,
        low,
        high,
        currency: d.currency.trim().toUpperCase() || "USD",
        quantity: d.quantity.trim() ? Number(d.quantity) : null,
        matches: d.matches.split(",").map((m) => m.trim()).filter(Boolean),
        replaces: d.replaces.trim(),
        note: d.note.trim(),
        source: d.source.trim(),
        checkedOn: d.checkedOn || null,
        active: d.active,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{d.id ? `Edit ${d.tool || "this row"}` : "Add a comparison row"}</DialogTitle>
          <DialogDescription>The monthly price of the tool this stands in for. Put where the price came from and the day you checked it, every time.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Tool or service</span>
            <Input value={d.tool} maxLength={100} onChange={(e) => set("tool", e.target.value)} placeholder="BrightLocal, a publishing service…" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Stands in for</span>
            <select className={selectClass} value={d.kind} onChange={(e) => set("kind", e.target.value as Draft["kind"])}>
              <option value="ranklens">RankLens</option>
              <option value="cloudpush">CloudPush</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Priced</span>
            <select className={selectClass} value={d.per} onChange={(e) => set("per", e.target.value as Draft["per"])}>
              {COMPARISON_PER.map((p) => <option key={p} value={p}>{PER_LABEL[p]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Monthly price, low</span>
            <Input inputMode="decimal" value={d.low} onChange={(e) => set("low", e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>High (empty: one price)</span>
            <Input inputMode="decimal" value={d.high} onChange={(e) => set("high", e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Currency</span>
            <Input value={d.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Quantity (empty: count them)</span>
            <Input inputMode="decimal" value={d.quantity} onChange={(e) => set("quantity", e.target.value)} placeholder="active clients, or 1 when flat" />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Which of our costs stand against it</span>
            <Input value={d.matches} onChange={(e) => set("matches", e.target.value)} placeholder="feature:grid, vendor:Ahrefs, category:publishing" />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Which of our features it replaces</span>
            <Input value={d.replaces} maxLength={300} onChange={(e) => set("replaces", e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Where the price came from</span>
            <Input value={d.source} maxLength={400} onChange={(e) => set("source", e.target.value)} placeholder="The vendor's pricing page and its address" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Date checked</span>
            <Input type="date" value={d.checkedOn} onChange={(e) => set("checkedOn", e.target.value)} />
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input type="checkbox" checked={d.active} onChange={(e) => set("active", e.target.checked)} /> Counts in the saving
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Note</span>
            <Input value={d.note} maxLength={400} onChange={(e) => set("note", e.target.value)} />
          </label>
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={() => void save()}>
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Comparison({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [rows, setRows] = React.useState<ComparisonRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<Draft | null>(null);
  React.useEffect(() => {
    let live = true;
    costComparison()
      .then((d) => live && (setRows(d.rows), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return (
    <div className="space-y-3 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-[14rem] flex-1 text-xs text-muted-foreground">
          The tools RankLens and CloudPush stand in for. The saving is what they would cost for the month's clients, less what was spent on the matching features, shown as a range. The first five prices are from review sites (research of 2026-10-09): price from a review site, check.
        </p>
        <Button size="sm" onClick={() => setEditing(blank())}>
          <Plus className="h-4 w-4" />Add a row
        </Button>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {!rows && !error && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      {rows && (
        <TableBox>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Tool</th>
                <th className={th}>Stands in for</th>
                <th className={th}>Priced</th>
                <th className={th}>Monthly price</th>
                <th className={th}>Replaces</th>
                <th className={th}>Source, and the day it was checked</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const old = age(r.checkedOn);
                return (
                  <tr key={r.id} className={r.active ? "" : "text-muted-foreground"}>
                    <td className={td}><div className="font-medium">{r.tool}</div>{r.note && <div className="text-xs text-muted-foreground">{r.note}</div>}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{r.kind === "cloudpush" ? "CloudPush" : "RankLens"}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{PER_LABEL[r.per]}{r.quantity != null ? ` × ${r.quantity}` : ""}</td>
                    <td className={`${td} whitespace-nowrap tabular-nums`}>{price(r)}</td>
                    <td className={`${td} max-w-[16rem] text-xs`}>{r.replaces}{!r.active && <span className="block">(left out of the saving)</span>}</td>
                    <td className={`${td} max-w-[18rem] text-xs text-muted-foreground`}>
                      {r.source || "no source recorded"}
                      <span className={`block ${old != null && old > 90 ? "text-amber-700 dark:text-amber-300" : ""}`}>{r.checkedOn ? `checked ${r.checkedOn}${old != null ? ` (${old} days ago)` : ""}` : "never checked"}</span>
                    </td>
                    <td className={td}><Button size="sm" variant="outline" onClick={() => setEditing(fromRow(r))}>Edit</Button></td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td className={td} colSpan={7}>No comparison row yet.</td></tr>}
            </tbody>
          </table>
        </TableBox>
      )}
      <EditRow draft={editing} onClose={() => setEditing(null)} onSaved={onChanged} />
    </div>
  );
}
