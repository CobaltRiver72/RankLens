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
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";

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
  const fileRef = React.useRef<HTMLInputElement>(null);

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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a cost</DialogTitle>
          <DialogDescription>
            Only what you pay by hand. DataForSEO usage, AI runs, LinkMap jobs and the Link Plan's links are counted by RankLens itself: do not enter them again. A cost nobody is named for is shared and split across the active clients.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vendor" htmlFor="cost-vendor" className="sm:col-span-2">
            <Input id="cost-vendor" list="cost-vendors" value={vendor} maxLength={80} onChange={(e) => setVendor(e.target.value)} placeholder="Ahrefs, Hostinger, CloudPush: Medium…" />
            <datalist id="cost-vendors">{VENDORS.map((v) => <option key={v} value={v} />)}</datalist>
          </Field>
          <Field label="Category">
            <Select className="w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </Select>
          </Field>
          <Field label="Repeats">
            <Select className="w-full" value={recurrence} onChange={(e) => setRecurrence(e.target.value as "once" | "monthly" | "yearly")}>
              <option value="monthly">Every month</option>
              <option value="yearly">Every year (shown as 1/12 a month)</option>
              <option value="once">Once</option>
            </Select>
          </Field>
          <Field label={amountLabel}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Currency">
            <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          </Field>
          <Field label={recurrence === "once" ? "Month" : "First month"}>
            <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} placeholder="yyyy-mm" />
          </Field>
          <Field label="For">
            <Select className="w-full" value={client} onChange={(e) => setClient(e.target.value)}>
              <option value="">Shared: split across the active clients</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Note (optional)" className="sm:col-span-2">
            <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Plan, seats, what it covers" />
          </Field>
          <Field label="Invoice number (optional)">
            <Input value={invoiceRef} maxLength={120} onChange={(e) => setInvoiceRef(e.target.value)} placeholder="Never a card or bank number" />
          </Field>
          <Field label="Invoice file (optional)">
            <Button type="button" variant="outline" className="w-full justify-start" disabled={busy} onClick={() => fileRef.current?.click()}>
              <FileText />
              <span className="truncate">{file ? file.name : "Attach a PDF or image"}</span>
            </Button>
          </Field>
          <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
        {error && <Note tone="bad">{error}</Note>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy && <Loader2 className="animate-spin" />}Add cost
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
