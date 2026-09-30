// ---------------------------------------------------------------------------
// Costs for one planned link (round 7 §2): price, fees, currency, paid date,
// the vendor's invoice/receipt number and an optional invoice file (the file
// store; only its reference goes on the item). Never card or bank details: an
// invoice number that looks like one is refused (lib/placement/costs.ts).
// ---------------------------------------------------------------------------

import * as React from "react";
import { FileText, Loader2 } from "lucide-react";
import type { LinkPlanItem } from "@/lib/db";
import { formatMoney, itemCost, looksLikePaymentDetails } from "@/lib/placement/costs";
import { updateLinkPlanItem } from "@/lib/linkplan/store";
import { fileUrl, uploadFile } from "@/lib/files/files";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const num = (s: string): number | undefined => (s.trim() === "" ? undefined : Number(s));

export function LinkCosts({ item }: { item: LinkPlanItem }) {
  const [price, setPrice] = React.useState(item.price?.toString() ?? "");
  const [fees, setFees] = React.useState(item.fees?.toString() ?? "");
  const [currency, setCurrency] = React.useState(item.currency ?? "USD");
  const [paidAt, setPaidAt] = React.useState(item.paidAt ?? "");
  const [invoiceRef, setInvoiceRef] = React.useState(item.invoiceRef ?? "");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const save = async (extra: Partial<LinkPlanItem> = {}) => {
    setMsg(null);
    const p = num(price);
    const f = num(fees);
    if ((p !== undefined && !(p >= 0)) || (f !== undefined && !(f >= 0))) return setMsg({ tone: "bad", text: "Price and fees must be numbers, 0 or more." });
    if (!/^[A-Za-z]{3}$/.test(currency)) return setMsg({ tone: "bad", text: "Currency is a 3-letter code, like USD." });
    if (invoiceRef && looksLikePaymentDetails(invoiceRef)) return setMsg({ tone: "bad", text: "That looks like a card number or bank account. Only the vendor's invoice or receipt number goes here." });
    setBusy(true);
    try {
      await updateLinkPlanItem(item.id, { price: p, fees: f, currency: currency.toUpperCase(), paidAt: paidAt || undefined, invoiceRef: invoiceRef.trim() || undefined, ...extra });
      setMsg({ tone: "ok", text: "Saved." });
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const invoice = await uploadFile(file);
      await save({ invoice });
    } catch (e) {
      setMsg({ tone: "bad", text: `The invoice wasn't stored: ${e instanceof Error ? e.message : String(e)}` });
      setBusy(false);
    }
  };

  const total = itemCost({ price: num(price) ?? 0, fees: num(fees) ?? 0 });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Costs</h3>
        <span className="text-xs text-muted-foreground">
          Total {formatMoney({ [currency.toUpperCase() || "USD"]: total })}
          {item.paidAt ? ` · paid ${item.paidAt}` : " · not paid yet"}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">Price</span>
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">Fees</span>
          <Input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">Currency</span>
          <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">Paid on</span>
          <Input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
        </label>
        <label className="space-y-1 text-xs sm:col-span-2">
          <span className="text-muted-foreground">Invoice / receipt number (never card or bank details)</span>
          <Input value={invoiceRef} maxLength={120} onChange={(e) => setInvoiceRef(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save()}>
          {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save costs
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs hover:bg-accent">
          <FileText className="h-3 w-3" />
          {item.invoice ? "Replace invoice file" : "Attach invoice (PDF or image)"}
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={busy} onChange={(e) => void attach(e.target.files?.[0])} />
        </label>
        {item.invoice && (
          <a className="text-xs text-primary underline-offset-4 hover:underline" href={fileUrl(item.invoice)} target="_blank" rel="noreferrer">
            {item.invoice.name ?? "View invoice"}
          </a>
        )}
      </div>
      {msg && <div className={msg.tone === "bad" ? "text-xs text-rose-600" : "text-xs text-emerald-700 dark:text-emerald-400"}>{msg.text}</div>}
    </section>
  );
}
