// Costs → Comparison: the tools RankLens and CloudPush stand in for, with a price, where it came from and the day it was checked. All editable, and every edit
// keeps the row as it was. The seeded prices come from review sites (research of 2026-10-09), not the vendors' own pages: check one before relying on it.

import * as React from "react";
import { Loader2, Plus, Wallet } from "lucide-react";
import { formatMoney } from "@/lib/costs/model";
import { COMPARISON_PER, PER_LABEL, type ComparisonRow } from "@/lib/costs/savings";
import { costComparison, costComparisonSave } from "@/lib/costs/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Chip } from "@/components/ui/chip";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtDate } from "@/lib/ui/format";
import { CostTable, TwoLines, type CostCol } from "./ui";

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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{d.id ? `Edit ${d.tool || "this row"}` : "Add a comparison row"}</DialogTitle>
          <DialogDescription>The monthly price of the tool this stands in for. Put where the price came from and the day you checked it, every time.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tool or service" className="sm:col-span-2">
            <Input value={d.tool} maxLength={100} onChange={(e) => set("tool", e.target.value)} placeholder="BrightLocal, a publishing service…" />
          </Field>
          <Field label="Stands in for">
            <Select className="w-full" value={d.kind} onChange={(e) => set("kind", e.target.value as Draft["kind"])}>
              <option value="ranklens">RankLens</option>
              <option value="cloudpush">CloudPush</option>
            </Select>
          </Field>
          <Field label="Priced">
            <Select className="w-full" value={d.per} onChange={(e) => set("per", e.target.value as Draft["per"])}>
              {COMPARISON_PER.map((p) => <option key={p} value={p}>{PER_LABEL[p]}</option>)}
            </Select>
          </Field>
          <Field label="Monthly price, low">
            <Input inputMode="decimal" value={d.low} onChange={(e) => set("low", e.target.value)} />
          </Field>
          <Field label="High" help="Empty: one price.">
            <Input inputMode="decimal" value={d.high} onChange={(e) => set("high", e.target.value)} />
          </Field>
          <Field label="Currency">
            <Input value={d.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
          </Field>
          <Field label="Quantity" help="Empty: count them.">
            <Input inputMode="decimal" value={d.quantity} onChange={(e) => set("quantity", e.target.value)} placeholder="active clients, or 1 when flat" />
          </Field>
          <Field label="Which of our costs stand against it" className="sm:col-span-2">
            <Input value={d.matches} onChange={(e) => set("matches", e.target.value)} placeholder="feature:grid, vendor:Ahrefs, category:publishing" />
          </Field>
          <Field label="Which of our features it replaces" className="sm:col-span-2">
            <Input value={d.replaces} maxLength={300} onChange={(e) => set("replaces", e.target.value)} />
          </Field>
          <Field label="Where the price came from" className="sm:col-span-2">
            <Input value={d.source} maxLength={400} onChange={(e) => set("source", e.target.value)} placeholder="The vendor's pricing page and its address" />
          </Field>
          <Field label="Date checked">
            <Input type="date" value={d.checkedOn} onChange={(e) => set("checkedOn", e.target.value)} />
          </Field>
          <div className="flex items-end pb-2">
            <CheckRow checked={d.active} onChange={(v) => set("active", v)} label="Counts in the saving" />
          </div>
          <Field label="Note" className="sm:col-span-2">
            <Input value={d.note} maxLength={400} onChange={(e) => set("note", e.target.value)} />
          </Field>
        </div>
        {error && <Note tone="bad">{error}</Note>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const COLS = (onEdit: (r: ComparisonRow) => void): CostCol<ComparisonRow>[] => [
  {
    id: "tool",
    header: "Tool",
    width: "primary",
    cell: (r) => (
      <div className={r.active ? "" : "text-muted-foreground"}>
        <div className="flex min-w-0 items-center gap-2 font-medium">
          <span className="truncate" title={r.tool}>
            {r.tool}
          </span>
          <Chip variant="neutral">{r.kind === "cloudpush" ? "CloudPush" : "RankLens"}</Chip>
          {!r.active && <Chip variant="tag">Left out of the saving</Chip>}
        </div>
        {r.note && (
          <div className="truncate text-xs text-muted-foreground" title={r.note}>
            {r.note}
          </div>
        )}
      </div>
    ),
    value: (r) => r.tool,
  },
  {
    id: "price",
    header: "Monthly price",
    width: "status",
    right: true,
    cell: (r) => <TwoLines top={price(r)} bottom={`${PER_LABEL[r.per]}${r.quantity != null ? ` × ${r.quantity}` : ""}`} />,
    value: (r) => r.high,
    csv: (r) => price(r),
  },
  { id: "replaces", header: "Replaces", width: "text", cell: (r) => <span title={r.replaces}>{r.replaces}</span>, value: (r) => r.replaces },
  {
    id: "source",
    header: "Source",
    width: "text",
    cell: (r) => {
      const old = age(r.checkedOn);
      return (
        <TwoLines
          top={r.source || "no source recorded"}
          bottom={r.checkedOn ? `Checked ${fmtDate(r.checkedOn)}${old != null ? ` (${old} days ago)` : ""}` : "Never checked"}
          bottomTone={old != null && old > 90 ? "warning" : "muted"}
          title={r.source}
        />
      );
    },
    value: (r) => r.source,
  },
  {
    id: "edit",
    header: "",
    width: "number",
    right: true,
    cell: (r) => (
      <Button size="xs" variant="outline" onClick={() => onEdit(r)}>
        Edit
      </Button>
    ),
    phone: "hide",
  },
];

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
  const cols = React.useMemo(() => COLS((r) => setEditing(fromRow(r))), []);
  return (
    <div className="space-y-6">
      <Section
        description="The tools RankLens and CloudPush stand in for. The first five prices come from review sites (research of 9 Oct 2026): check one before relying on it."
        actions={
          <Button onClick={() => setEditing(blank())}>
            <Plus />
            Add a row
          </Button>
        }
      >
        {error && <Note tone="bad">Couldn't read the comparison prices: {error}. Reload to try again.</Note>}
        {!(error && !rows) && (
          <CostTable
            rows={rows ?? []}
            cols={cols}
            getId={(r) => r.id}
            searchText={(r) => `${r.tool} ${r.replaces} ${r.source}`}
            density="twoLine"
            exportName="ranklens-cost-comparison"
            loading={!rows}
            empty={{ icon: Wallet, title: "No comparison row yet", description: "Add the tools you would otherwise buy, with a price and where it came from." }}
            phoneTitle={(r) => (
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className={`truncate font-medium ${r.active ? "" : "text-muted-foreground"}`}>{r.tool}</div>
                  <div className="truncate text-xs text-muted-foreground">{r.kind === "cloudpush" ? "CloudPush" : "RankLens"}{r.active ? "" : " · left out of the saving"}</div>
                </div>
                <Button size="xs" variant="outline" onClick={() => setEditing(fromRow(r))}>
                  Edit
                </Button>
              </div>
            )}
          />
        )}
      </Section>
      <EditRow draft={editing} onClose={() => setEditing(null)} onSaved={onChanged} />
    </div>
  );
}
