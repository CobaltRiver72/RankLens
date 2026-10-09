// Costs → Ledger → Add cost: one cost, or a recurring one. A shared cost (no client) is split across the active clients in the report.
// Never a card or bank number: an invoice reference that looks like one is refused here and again on the server.

import * as React from "react";
import { FileText, Loader2 } from "lucide-react";
import { CATEGORIES, isMonth } from "@/lib/costs/model";
import { PAYMENT_REFUSAL, paymentDetailsIn } from "@/lib/costs/guard";
import { costAdd, type CostClient } from "@/lib/costs/client";
import { uploadFile } from "@/lib/files/files";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { labelClass, selectClass } from "./ui";

const VENDORS = ["DataForSEO", "Ahrefs", "Semrush", "Mangools", "Serper", "Hostinger", "Cloudflare R2", "Anthropic / Claude", "CloudPush: "];
const thisMonth = () => new Date().toISOString().slice(0, 7);

export function AddCost({ open, onOpenChange, clients, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; clients: CostClient[]; onAdded: () => void }) {
  const [vendor, setVendor] = React.useState("");
  const [category, setCategory] = React.useState("seo-tools");
  const [amount, setAmount] = React.useState("");
  const [currency, setCurrency] = React.useState("USD");
  const [recurrence, setRecurrence] = React.useState<"once" | "monthly" | "yearly">("monthly");
  const [month, setMonth] = React.useState(thisMonth());
  const [client, setClient] = React.useState("");
  const [note, setNote] = React.useState("");
  const [invoiceRef, setInvoiceRef] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reset = () => {
    setVendor("");
    setAmount("");
    setNote("");
    setInvoiceRef("");
    setFile(null);
    setError(null);
  };

  const submit = async () => {
    setError(null);
    const n = Number(amount);
    if (!vendor.trim()) return setError("Say who is paid (DataForSEO, Ahrefs, Hostinger…).");
    if (!amount.trim() || !Number.isFinite(n) || n < 0) return setError("The amount must be a number, 0 or more.");
    if (!isMonth(month)) return setError("The month must look like 2026-10.");
    const found = paymentDetailsIn(vendor) || paymentDetailsIn(note) || paymentDetailsIn(invoiceRef);
    if (found) return setError(PAYMENT_REFUSAL);
    setBusy(true);
    try {
      const ref = file ? await uploadFile(file) : undefined;
      await costAdd({
        vendor: vendor.trim(),
        category,
        amount: n,
        currency: currency.trim().toUpperCase() || "USD",
        recurrence,
        month,
        client: client || null,
        note: note.trim() || undefined,
        invoiceRef: invoiceRef.trim() || undefined,
        invoiceFile: ref ? { sha256: ref.sha256, name: ref.name, contentType: ref.contentType, size: ref.size, key: ref.key, createdAt: ref.createdAt } : undefined,
      });
      reset();
      onAdded();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const amountLabel = recurrence === "yearly" ? "Amount for the whole year" : recurrence === "monthly" ? "Amount each month" : "Amount";
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a cost</DialogTitle>
          <DialogDescription>
            Only what you pay by hand. DataForSEO usage, AI runs, LinkMap jobs and the Link Plan's links are counted by RankLens itself: do not enter them again. A cost nobody is named for is shared and split across the active clients.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Vendor</span>
            <Input list="cost-vendors" value={vendor} maxLength={80} onChange={(e) => setVendor(e.target.value)} placeholder="Ahrefs, Hostinger, CloudPush: Medium…" />
            <datalist id="cost-vendors">{VENDORS.map((v) => <option key={v} value={v} />)}</datalist>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Category</span>
            <select className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Repeats</span>
            <select className={selectClass} value={recurrence} onChange={(e) => setRecurrence(e.target.value as "once" | "monthly" | "yearly")}>
              <option value="monthly">Every month</option>
              <option value="yearly">Every year (shown as 1/12 a month)</option>
              <option value="once">Once</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{amountLabel}</span>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Currency</span>
            <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{recurrence === "once" ? "Month" : "First month"}</span>
            <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} placeholder="yyyy-mm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>For</span>
            <select className={selectClass} value={client} onChange={(e) => setClient(e.target.value)}>
              <option value="">Shared: split across the active clients</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={labelClass}>Note (optional)</span>
            <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Plan, seats, what it covers" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Invoice number (optional)</span>
            <Input value={invoiceRef} maxLength={120} onChange={(e) => setInvoiceRef(e.target.value)} placeholder="Never a card or bank number" />
          </label>
          <div className="flex flex-col gap-1">
            <span className={labelClass}>Invoice file (optional)</span>
            <label className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-md border bg-card px-2.5 text-xs hover:bg-accent">
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{file ? file.name : "Attach a PDF or image"}</span>
              <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </div>
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}Add cost
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
