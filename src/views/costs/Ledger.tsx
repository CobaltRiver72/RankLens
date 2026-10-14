// Costs → Ledger: every cost that was entered, with its vendor, category, amount, month and who it is for. Nothing is ever deleted: a recurring line is
// stopped, a line voided with a reason, and one month corrected without touching the others. Costs RankLens measures itself are on the Overview.

import * as React from "react";
import { Loader2, Plus, Wallet } from "lucide-react";
import { categoryLabel, formatMoney, isMonth, type CostLine, type MonthOverride } from "@/lib/costs/model";
import { PAYMENT_REFUSAL, paymentDetailsIn } from "@/lib/costs/guard";
import { fileUrl } from "@/lib/files/files";
import { costLineHistory, costLines, costUpdate, type CostChange, type CostClient, type CostEvent } from "@/lib/costs/client";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { ClaudeBadge } from "@/components/Provenance";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { AddCost } from "./AddCost";
import { CostTable, TwoLines, monthLong, monthMid, type CostCol } from "./ui";

const repeats = (l: CostLine) => (l.recurrence === "once" ? "once" : l.recurrence === "monthly" ? "every month" : "every year, 1/12 a month");
const repeatsShort = (l: CostLine) => (l.recurrence === "once" ? "Once" : l.recurrence === "monthly" ? "Every month" : "Every year");
const span = (l: CostLine) => (l.recurrence === "once" ? monthMid(l.month) : `${monthMid(l.month)} – ${l.endMonth ? monthMid(l.endMonth) : "now"}`);
const when = (ms: number) => fmtDate(ms);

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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{line.vendor}</DialogTitle>
          <DialogDescription>
            {formatMoney({ [line.currency]: line.amount })} {repeats(line)} · {span(line)} · for {clientName(line.client)}. Nothing here deletes anything.
          </DialogDescription>
        </DialogHeader>
        <Segmented value={kind} onChange={(v) => setKind(v as Kind)} options={options} />
        {kind === "correct" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Month">
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </Field>
            <Field label={`That month's amount (${line.currency})`}>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <p className="text-xs text-muted-foreground sm:col-span-2">Only this month changes; the other months keep the line's own amount. For a new price from now on, stop this line and add a new one.</p>
          </div>
        )}
        {kind === "stop" && (
          <Field label="Last month it is charged for" help="Empty: it runs on.">
            <Input type="month" value={stopAfter} onChange={(e) => setStopAfter(e.target.value)} />
          </Field>
        )}
        {kind === "void" && (
          <Field label="Why is it void?" help="It stops counting everywhere and stays on record with this reason.">
            <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="A duplicate, entered in error…" />
          </Field>
        )}
        {kind === "edit" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Note" className="sm:col-span-2">
              <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Field label="Invoice number">
              <Input value={invoiceRef} maxLength={120} onChange={(e) => setInvoiceRef(e.target.value)} />
            </Field>
            <Field label="For">
              <Select className="w-full" value={client} onChange={(e) => setClient(e.target.value)}>
                <option value="">Shared: split across the active clients</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {mine.length > 0 && <p className="text-xs text-muted-foreground">Corrected months: {mine.map((o) => `${monthLong(o.month)} ${formatMoney({ [line.currency]: o.amount })}`).join(", ")}.</p>}
        {history.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">History of this line</summary>
            <ul className="mt-1 space-y-0.5">
              {history.map((h) => (
                <li key={h.id}>
                  {when(h.at)} · {h.kind} · {h.by}
                  {h.reason ? ` · ${h.reason}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        {error && <Note tone="bad">{error}</Note>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Close
          </Button>
          {kind === "void" ? (
            <ConfirmCost variant="destructive" label="Void this line" busy={busy} onConfirm={() => apply()} />
          ) : (
            <Button disabled={busy} onClick={() => void apply()}>
              {busy && <Loader2 className="animate-spin" />}
              {kind === "correct" ? "Correct the month" : kind === "stop" ? "Save" : "Save details"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Row = CostLine;
const dim = (l: CostLine) => (l.voidedAt != null ? "text-muted-foreground line-through decoration-muted-foreground/40" : "");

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
  const forWho = (id: string | null) => (id ? (names.get(id) ?? "Unknown client") : "Shared");
  const lines = (data?.lines ?? []).filter((l) => showVoided || l.voidedAt == null);
  const voided = (data?.lines ?? []).filter((l) => l.voidedAt != null).length;

  const cols = React.useMemo<CostCol<Row>[]>(
    () => [
      {
        id: "vendor",
        header: "Vendor",
        width: "primary",
        cell: (l) => (
          <div className={dim(l)}>
            <div className="flex min-w-0 items-center gap-1.5 font-medium">
              <span className="truncate" title={l.vendor}>
                {l.vendor}
              </span>
              <ClaudeBadge row={{ createdBy: l.createdBy }} />
            </div>
            <div className="truncate text-xs text-muted-foreground" title={l.voidedAt != null ? (l.voidReason ?? "") : l.note}>
              {l.voidedAt != null ? `Void: ${l.voidReason ?? ""}` : [categoryLabel(l.category), l.note].filter(Boolean).join(" · ")}
            </div>
          </div>
        ),
        value: (l) => l.vendor,
      },
      { id: "amount", header: "Amount", width: "number", right: true, cell: (l) => <span className={dim(l)}>{formatMoney({ [l.currency]: l.amount })}</span>, value: (l) => l.amount, csv: (l) => formatMoney({ [l.currency]: l.amount }) },
      {
        id: "repeats",
        header: "Repeats",
        width: "status",
        cell: (l) => (
          <div className={dim(l)} title={`${repeats(l)} · ${span(l)}`}>
            <TwoLines top={repeatsShort(l)} bottom={span(l)} />
          </div>
        ),
        value: (l) => repeats(l),
      },
      { id: "for", header: "For", width: "status", cell: (l) => <span className={dim(l)} title={clientName(l.client)}>{forWho(l.client)}</span>, value: (l) => forWho(l.client) },
      {
        id: "invoice",
        header: "Invoice",
        width: "status",
        cell: (l) =>
          l.invoiceFile || l.invoiceRef ? (
            <TwoLines
              top={l.invoiceFile ? <a className="text-primary underline-offset-4 hover:underline" href={fileUrl(l.invoiceFile)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{l.invoiceFile.name ?? "Invoice"}</a> : (l.invoiceRef ?? "")}
              bottom={l.invoiceFile ? (l.invoiceRef ?? undefined) : undefined}
            />
          ) : (
            "—"
          ),
        value: (l) => l.invoiceRef ?? l.invoiceFile?.name ?? null,
      },
      { id: "added", header: "Added", width: "number", right: true, cell: (l) => <span className={dim(l)}>{fmtDate(l.createdAt)}</span>, value: (l) => l.createdAt, csv: (l) => fmtDate(l.createdAt) },
      {
        id: "change",
        header: "",
        width: "number",
        right: true,
        cell: (l) =>
          l.voidedAt == null ? (
            <Button size="xs" variant="outline" onClick={() => setChanging(l)}>
              Change
            </Button>
          ) : (
            ""
          ),
        phone: "hide",
      },
    ],
    // clientName and forWho read the client names only
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [names],
  );

  return (
    <div className="space-y-6">
      <Section
        description="What you pay by hand. A yearly cost shows as 1/12 a month; a shared cost is split across the active clients. Nothing is deleted: stop a line, correct a month, or void it."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus />
            Add cost
          </Button>
        }
      >
        {error && <Note tone="bad">Couldn't read the ledger: {error}. Reload to try again.</Note>}
        {data && data.gridLines > 0 && <p className="text-xs text-muted-foreground">The {fmtInt(data.gridLines)} CloudPush platform amounts are not listed here: they are in the Platforms tab, one grid a month, and they count in the Overview like any other cost.</p>}
        {!(error && !data) && (
          <CostTable
            rows={lines}
            cols={cols}
            getId={(l) => l.id}
            searchText={(l) => `${l.vendor} ${categoryLabel(l.category)} ${l.note} ${forWho(l.client)} ${l.invoiceRef ?? ""}`}
            density="twoLine"
            exportName="ranklens-cost-ledger"
            loading={!data}
            empty={{
              icon: Wallet,
              title: "No cost entered yet",
              description: "Add the subscriptions and fees you pay (Ahrefs, hosting, a CloudPush platform…). What RankLens measures itself is on the Overview.",
            }}
            toolbarLeft={voided > 0 ? <CheckRow checked={showVoided} onChange={setShowVoided} label={`Show ${voided} voided`} /> : undefined}
            phoneTitle={(l) => (
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className={`flex min-w-0 items-center gap-1.5 font-medium ${dim(l)}`}>
                    <span className="truncate">{l.vendor}</span>
                    <ClaudeBadge row={{ createdBy: l.createdBy }} />
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{l.voidedAt != null ? `Void: ${l.voidReason ?? ""}` : [categoryLabel(l.category), l.note].filter(Boolean).join(" · ")}</div>
                </div>
                {l.voidedAt == null && (
                  <Button size="xs" variant="outline" onClick={() => setChanging(l)}>
                    Change
                  </Button>
                )}
              </div>
            )}
          />
        )}
      </Section>
      <AddCost open={adding} onOpenChange={setAdding} clients={clients} onAdded={onChanged} />
      <ChangeDialog line={changing} overrides={data?.overrides ?? []} clientName={clientName} clients={clients} onClose={() => setChanging(null)} onChanged={onChanged} />
    </div>
  );
}
