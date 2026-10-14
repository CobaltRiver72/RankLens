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
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtDate } from "@/lib/ui/format";

const num = (s: string): number | undefined => (s.trim() === "" ? undefined : Number(s));

export function LinkCosts({ item }: { item: LinkPlanItem }) {
  const [price, setPrice] = React.useState(item.price?.toString() ?? "");
  const [fees, setFees] = React.useState(item.fees?.toString() ?? "");
  const [currency, setCurrency] = React.useState(item.currency ?? "USD");
  const [paidAt, setPaidAt] = React.useState(item.paidAt ?? "");
  const [invoiceRef, setInvoiceRef] = React.useState(item.invoiceRef ?? "");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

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
      setMsg({ tone: "bad", text: `The costs weren't saved (${e instanceof Error ? e.message : String(e)}). Try again.` });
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
      setMsg({ tone: "bad", text: `The invoice wasn't stored (${e instanceof Error ? e.message : String(e)}). Try a smaller file.` });
      setBusy(false);
    }
  };

  const total = itemCost({ price: num(price) ?? 0, fees: num(fees) ?? 0 });

  return (
    <Section
      title="Costs"
      actions={
        <span className="text-xs text-muted-foreground">
          Total {formatMoney({ [currency.toUpperCase() || "USD"]: total })}
          {item.paidAt ? ` · paid ${fmtDate(item.paidAt)}` : " · not paid yet"}
        </span>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Price">
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <Field label="Fees">
          <Input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} />
        </Field>
        <Field label="Currency">
          <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </Field>
        <Field label="Paid on">
          <Input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
        </Field>
        <Field label="Invoice or receipt number" help="Never card or bank details." className="sm:col-span-2">
          <Input value={invoiceRef} maxLength={120} onChange={(e) => setInvoiceRef(e.target.value)} />
        </Field>
      </div>
      {msg && <Note tone={msg.tone === "ok" ? "good" : "bad"}>{msg.text}</Note>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
            <FileText aria-hidden />
            {item.invoice ? "Replace invoice file" : "Attach invoice (PDF or image)"}
          </Button>
          <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={busy} onChange={(e) => void attach(e.target.files?.[0])} />
          {item.invoice && (
            <a className="text-xs text-primary underline-offset-4 hover:underline" href={fileUrl(item.invoice)} target="_blank" rel="noreferrer">
              {item.invoice.name ?? "View invoice"}
            </a>
          )}
        </div>
        <Button disabled={busy} onClick={() => void save()}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}Save costs
        </Button>
      </div>
    </Section>
  );
}
