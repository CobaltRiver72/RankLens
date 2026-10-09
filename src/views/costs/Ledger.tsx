// Costs → Ledger: every cost that was entered, with its vendor, category, amount, month and who it is for. Nothing is ever deleted: a recurring line is
// stopped, a line voided with a reason, and one month corrected without touching the others. Costs RankLens measures itself are on the Overview.

import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { categoryLabel, formatMoney, isMonth, type CostLine, type MonthOverride } from "@/lib/costs/model";
import { PAYMENT_REFUSAL, paymentDetailsIn } from "@/lib/costs/guard";
import { fileUrl } from "@/lib/files/files";
import { costLineHistory, costLines, costUpdate, type CostChange, type CostClient, type CostEvent } from "@/lib/costs/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { AddCost } from "./AddCost";
import { TableBox, labelClass, monthLong, td, tdn, th, thn } from "./ui";

const repeats = (l: CostLine) => (l.recurrence === "once" ? "once" : l.recurrence === "monthly" ? "every month" : "every year, 1/12 a month");
const span = (l: CostLine) => (l.recurrence === "once" ? l.month : `${l.month} → ${l.endMonth ?? "now"}`);
const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

type Kind = "correct" | "stop" | "void" | "edit";

function ChangeDialog({ line, overrides, clientName, clients, onClose, onChanged }: { line: CostLine | null; overrides: MonthOverride[]; clientName: (id: string | null) => string; clients: CostClient[]; onClose: () => void; onChanged: () => void }) {
  const [kind, setKind] = React.useState<Kind>("correct");
  const [month, setMonth] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [stopAfter, setStopAfter] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  const [client, setClient] = React.useState("");
  const [invoiceRef, setInvoiceRef] = React.useState("");
  const [history, setHistory] = React.useState<CostEvent[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!line) return;
    setKind("correct");
    setMonth(line.recurrence === "once" ? line.month : new Date().toISOString().slice(0, 7) < line.month ? line.month : new Date().toISOString().slice(0, 7));
    setAmount("");
    setStopAfter(line.endMonth ?? "");
    setReason("");
    setNote(line.note);
    setClient(line.client ?? "");
    setInvoiceRef(line.invoiceRef ?? "");
    setError(null);
    setHistory([]);
    let live = true;
    costLineHistory(line.id)
      .then((h) => live && setHistory(h.history))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [line]);
  if (!line) return null;

  const apply = async () => {
    setError(null);
    let change: CostChange;
    if (kind === "correct") {
      const n = Number(amount);
      if (!isMonth(month)) return setError("The month must look like 2026-10.");
      if (!amount.trim() || !Number.isFinite(n) || n < 0) return setError("The amount must be a number, 0 or more.");
      change = { correctMonth: { month, amount: n } };
    } else if (kind === "stop") {
      if (stopAfter !== "" && !isMonth(stopAfter)) return setError("The last month must look like 2026-10 (or be empty to run on).");
      change = { stopAfter: stopAfter === "" ? null : stopAfter };
    } else if (kind === "void") {
      if (reason.trim().length < 3) return setError("Say why this line is void (a duplicate, entered in error…).");
      if (paymentDetailsIn(reason)) return setError(PAYMENT_REFUSAL);
      change = { void: { reason: reason.trim() } };
    } else {
      if (paymentDetailsIn(note) || paymentDetailsIn(invoiceRef)) return setError(PAYMENT_REFUSAL);
      change = { edit: { note: note.trim(), invoiceRef: invoiceRef.trim(), client: client || null } };
    }
    setBusy(true);
    try {
      await costUpdate(line.id, change);
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const options: { value: Kind; label: string }[] = [
    { value: "correct", label: "Correct a month" },
    ...(line.recurrence !== "once" ? [{ value: "stop" as Kind, label: "Stop it" }] : []),
    { value: "edit", label: "Details" },
    { value: "void", label: "Void it" },
  ];
  const mine = overrides.filter((o) => o.lineId === line.id);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{line.vendor}</DialogTitle>
          <DialogDescription>
            {formatMoney({ [line.currency]: line.amount })} {repeats(line)} · {span(line)} · for {clientName(line.client)}. Nothing here deletes anything.
          </DialogDescription>
        </DialogHeader>
        <Segmented value={kind} onChange={(v) => setKind(v as Kind)} options={options} />
        {kind === "correct" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Month</span>
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelClass}>That month's amount ({line.currency})</span>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2">Only this month changes; the other months keep the line's own amount. For a new price from now on, stop this line and add a new one.</p>
          </div>
        )}
        {kind === "stop" && (
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Last month it is charged for (empty: it runs on)</span>
            <Input type="month" value={stopAfter} onChange={(e) => setStopAfter(e.target.value)} />
          </label>
        )}
        {kind === "void" && (
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Why is it void?</span>
            <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="A duplicate, entered in error…" />
            <span className="text-xs text-muted-foreground">It stops counting everywhere and stays on record with this reason.</span>
          </label>
        )}
        {kind === "edit" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className={labelClass}>Note</span>
              <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Invoice number</span>
              <Input value={invoiceRef} maxLength={120} onChange={(e) => setInvoiceRef(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelClass}>For</span>
              <select className="h-9 rounded-md border border-input bg-card px-2 text-sm" value={client} onChange={(e) => setClient(e.target.value)}>
                <option value="">Shared: split across the active clients</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>
        )}
        {mine.length > 0 && (
          <p className="text-xs text-muted-foreground">Corrected months: {mine.map((o) => `${monthLong(o.month)} ${formatMoney({ [line.currency]: o.amount })}`).join(", ")}.</p>
        )}
        {history.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">History of this line</summary>
            <ul className="mt-1 space-y-0.5">
              {history.map((h) => <li key={h.id}>{when(h.at)} · {h.kind} · {h.by}{h.reason ? ` · ${h.reason}` : ""}</li>)}
            </ul>
          </details>
        )}
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
          <Button variant={kind === "void" ? "destructive" : "default"} disabled={busy} onClick={() => void apply()}>
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}
            {kind === "correct" ? "Correct the month" : kind === "stop" ? "Save" : kind === "void" ? "Void this line" : "Save details"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Ledger({ clients, refreshKey, onChanged }: { clients: CostClient[]; refreshKey: number; onChanged: () => void }) {
  const [data, setData] = React.useState<{ lines: CostLine[]; overrides: MonthOverride[]; gridLines: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [changing, setChanging] = React.useState<CostLine | null>(null);
  const [showVoided, setShowVoided] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    costLines()
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [refreshKey]);
  const names = React.useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);
  const clientName = (id: string | null) => (id ? (names.get(id) ?? "an unknown client") : "all clients (shared)");
  const lines = (data?.lines ?? []).filter((l) => showVoided || l.voidedAt == null);
  const voided = (data?.lines ?? []).filter((l) => l.voidedAt != null).length;
  return (
    <div className="space-y-3 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-[14rem] flex-1 text-xs text-muted-foreground">
          What you pay by hand. A yearly cost is shown as 1/12 a month, and a shared cost is split across the active clients. Nothing is deleted: stop a line, correct one month, or void it with a reason.
        </p>
        <div className="flex items-center gap-3">
          {voided > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> Show {voided} voided
            </label>
          )}
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />Add cost
          </Button>
        </div>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {data && data.gridLines > 0 && <p className="text-xs text-muted-foreground">The {data.gridLines.toLocaleString("en-US")} CloudPush platform amounts are not listed here: they are in the Platforms tab, one grid a month, and they count in the Overview like any other cost.</p>}
      {!data && !error && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      {data && (
        <TableBox>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Vendor</th>
                <th className={th}>Category</th>
                <th className={thn}>Amount</th>
                <th className={th}>Repeats</th>
                <th className={th}>Months</th>
                <th className={th}>For</th>
                <th className={th}>Note</th>
                <th className={th}>Invoice</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y">
              {lines.map((l) => (
                <tr key={l.id} className={l.voidedAt != null ? "text-muted-foreground line-through decoration-muted-foreground/40" : ""}>
                  <td className={`${td} max-w-[12rem] truncate font-medium`} title={l.vendor}>{l.vendor}</td>
                  <td className={`${td} whitespace-nowrap`}>{categoryLabel(l.category)}</td>
                  <td className={tdn}>{formatMoney({ [l.currency]: l.amount })}</td>
                  <td className={`${td} whitespace-nowrap text-xs`}>{repeats(l)}</td>
                  <td className={`${td} whitespace-nowrap text-xs`}>{span(l)}</td>
                  <td className={`${td} max-w-[10rem] truncate text-xs`} title={clientName(l.client)}>{clientName(l.client)}</td>
                  <td className={`${td} max-w-[16rem] text-xs`}>
                    {l.voidedAt != null ? <span title={l.voidReason ?? ""}>void: {l.voidReason}</span> : l.note}
                    <span className="block text-[10px] text-muted-foreground no-underline">{l.createdBy === "claude" ? "added by Claude" : "added by you"} · {when(l.createdAt)}</span>
                  </td>
                  <td className={`${td} text-xs`}>
                    {l.invoiceFile ? <a className="text-primary underline-offset-4 hover:underline" href={fileUrl(l.invoiceFile)} target="_blank" rel="noreferrer">{l.invoiceFile.name ?? "Invoice"}</a> : null}
                    {l.invoiceRef ? <span className="block text-muted-foreground">{l.invoiceRef}</span> : null}
                  </td>
                  <td className={td}>{l.voidedAt == null && <Button size="sm" variant="outline" onClick={() => setChanging(l)}>Change</Button>}</td>
                </tr>
              ))}
              {!lines.length && (
                <tr>
                  <td className={td} colSpan={9}>No cost entered yet. Add the subscriptions and fees you pay (Ahrefs, hosting, a CloudPush platform…); what RankLens measures itself is on the Overview.</td>
                </tr>
              )}
            </tbody>
          </table>
        </TableBox>
      )}
      <AddCost open={adding} onOpenChange={setAdding} clients={clients} onAdded={onChanged} />
      <ChangeDialog line={changing} overrides={data?.overrides ?? []} clientName={clientName} clients={clients} onClose={() => setChanging(null)} onChanged={onChanged} />
    </div>
  );
}
