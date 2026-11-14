import {usePackageLinkBudget} from '@/lib/packages/client';
import {PackageBudgetMessage} from '@/views/client/Package';
// ---------------------------------------------------------------------------
// The Plan a link form: one form, used by Link Plan (its Plan a link button) and by the Link Marketplace (Plan a link on a vendor, which
// starts it on that vendor's domain and price). It adds a planned link for one client and month: nothing is ordered and nothing is spent.
// Beside the price it says what the month's budget has left, and warns (never blocks) when the link goes over it.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type LinkPlanItem } from "@/lib/db";
import type { LinkVendor } from "@/lib/marketplace/types";
import { PLACEMENT_LABEL, PLANNED_PLACEMENTS, PLAN_ANCHOR_TYPES, linkBudgetId, type PlanAnchorType, type PlannedPlacement } from "@/lib/linkplan/model";
import { budgetCheck, vendorPrefill, type PriceKey } from "@/lib/linkplan/fromVendor";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { POINTS_TO, POINTS_TO_LABEL, hasOwnListing, listingTargetUrl, ownListingOf, type PointsTo } from "@/lib/linkplan/gbpListing";
import { monthLabel } from "@/lib/work/store";
import { fmtMoney } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { TargetPagePicker } from "@/views/linkplan/TargetPagePicker";
import { TrackingBanner } from "@/components/TrackingBanner";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";

export const ANCHOR_LABEL: Record<PlanAnchorType, string> = {
  branded: "Branded",
  partial: "Partial",
  exact: "Exact",
  naked: "Naked URL",
  generic: "Generic",
};

/** Money in the budget's own currency: dollars read as "$1,200", any other currency as "1,200 EUR". */
export const money = (n: number | null | undefined, cur = "USD") => (n == null ? "—" : cur === "USD" ? fmtMoney(n) : `${fmtMoney(n).replace("$", "")} ${cur}`);

/** The month's budget and what is planned, beside the price: what is left, and a warning when this link takes the month over. */
function BudgetLine({ projectId, month, price, currency }: { projectId: string; month: string; price: number | undefined; currency: string }) {
  const items = useLiveQuery<LinkPlanItem[]>(() => db.linkPlanItem.where("projectId").equals(projectId).toArray(), [projectId]);
  const budget = useLiveQuery(() => db.linkBudget.get(linkBudgetId(projectId, month)), [projectId, month]);
  const c = React.useMemo(() => budgetCheck((items ?? []).filter((i) => i.month === month), budget ?? null, price, currency), [items, budget, month, price, currency]);
  if (!items) return null;
  const m = monthLabel(month);
  if (c.state === "no-budget") return <p className="text-xs text-muted-foreground sm:col-span-2">No budget set for {m}. Set one on the Link Plan page to see what is left.</p>;
  const left = c.leftAfter ?? c.left;
  return (
    <div className="space-y-1.5 sm:col-span-2">
      <p className="text-xs text-muted-foreground">
        Budget for {m}: {money(c.budget, c.currency)} · planned so far {money(c.planned, c.currency)} ·{" "}
        {c.leftAfter != null && price ? "left after this link " : "left "}
        <span className={cn("font-semibold tabular-nums", left != null && left < 0 ? "text-warning" : "text-foreground")}>{money(left, c.currency)}</span>
      </p>
      {c.state === "over" && (
        <Note tone="warning">
          This takes {m} {money(c.over, c.currency)} over its budget. You can still add it.
        </Note>
      )}
      {c.state === "other-currency" && (
        <Note tone="info">This price is in {currency || "another currency"}, not {c.currency}, so it is not counted against the {c.currency} budget.</Note>
      )}
    </div>
  );
}

export function PlanLinkForm({
  projectId,
  month,
  currency: defaultCurrency,
  onDone,
  onAdded,
  vendor,
  bare = false,
}: {
  projectId: string;
  month: string;
  /** The month's budget currency: what the price is in when nothing else says. */
  currency: string;
  /** Cancel, and (without onAdded) after a link is added. */
  onDone: () => void;
  /** Called with the new link's id after Add, instead of onDone. */
  onAdded?: (id: string) => void;
  /** A Link Marketplace vendor to start from: its domain, and its price (the lowest; the others can be chosen). */
  vendor?: LinkVendor;
  /** In a dialog that has its own title: no card around it and no heading. */
  bare?: boolean;
}) {
  const pre = React.useMemo(() => (vendor ? vendorPrefill(vendor) : null), [vendor]);
  // FIX 16: the first choice. Nothing is picked until the person picks: a link is never a website link by default.
  const [pointsTo, setPointsTo] = React.useState<PointsTo | "">("");
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const own = React.useMemo(() => ownListingOf(project), [project]);
  const listingSaved = hasOwnListing(own);
  const [target, setTarget] = React.useState("");
  const [anchorType, setAnchorType] = React.useState<PlanAnchorType>("partial");
  const [anchorText, setAnchorText] = React.useState("");
  const [placement, setPlacement] = React.useState<PlannedPlacement | "">("");
  const [vendorDomain, setVendorDomain] = React.useState(pre?.vendorDomain ?? "");
  const [price, setPrice] = React.useState(pre?.price != null ? String(pre.price) : "");
  const [currency, setCurrency] = React.useState(pre?.currency ?? defaultCurrency);
  // Which of the vendor's prices the box holds; "typed" once the price is changed by hand.
  const [priceKey, setPriceKey] = React.useState<PriceKey | "typed">(pre?.priceKey ?? "typed");
  // One add per click: a double click used to plan the same link twice.
  const [saving, setSaving] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  // Tracking first: a link is not planned before the tracking that will measure it.
  const tracking = useTrackingLock(projectId);
  const optionLabel = pre?.options.find((o) => o.key === priceKey)?.label;
  const priceNum = price ? Number(price) : undefined;
  const packageCheck=usePackageLinkBudget(projectId,month,{id:'__new-package-preview__',projectId,month,status:'planned',price:priceNum,currency});

  const body = (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Points to" help="Where the link leads: a page of the website, the client's Google listing, or both." className="sm:col-span-2">
          <Select value={pointsTo} onChange={(e) => setPointsTo(e.target.value as PointsTo | "")} className="w-full" autoFocus={bare}>
            <option value="">Choose…</option>
            {POINTS_TO.map((k) => (
              <option key={k} value={k}>
                {POINTS_TO_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        {pointsTo === "listing" && (
          <div className="sm:col-span-2">
            {listingSaved ? (
              <Note tone="info">This link points to the client's own saved Google listing{listingTargetUrl(own) ? `: ${listingTargetUrl(own)}` : ""}. No page to pick.</Note>
            ) : (
              <Note tone="bad">This client has no Google listing saved. Add its Maps link in Client → Location first.</Note>
            )}
          </div>
        )}
        {pointsTo === "both" && !listingSaved && (
          <div className="sm:col-span-2">
            <Note tone="bad">This client has no Google listing saved. Add its Maps link in Client → Location first.</Note>
          </div>
        )}
        {(pointsTo === "website" || pointsTo === "both") && (
          <Field label="Target page" help={pointsTo === "both" ? "The website page; the Google listing is the client's saved one. Pick the kind of page, then the page; or type its URL." : "Pick the kind of page, then the page; or type its URL."} className="sm:col-span-2">
            <TargetPagePicker projectId={projectId} value={target} onChange={setTarget} />
          </Field>
        )}
        <Field label="Anchor type">
          <Select value={anchorType} onChange={(e) => setAnchorType(e.target.value as PlanAnchorType)} className="w-full">
            {PLAN_ANCHOR_TYPES.map((t) => (
              <option key={t} value={t}>
                {ANCHOR_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Anchor text">
          <Input value={anchorText} onChange={(e) => setAnchorText(e.target.value)} />
        </Field>
        <Field label="Planned placement" help="Where on the page the link is planned.">
          <Select value={placement} onChange={(e) => setPlacement(e.target.value as PlannedPlacement | "")} className="w-full">
            <option value="">Not decided</option>
            {PLANNED_PLACEMENTS.map((t) => (
              <option key={t} value={t}>
                {PLACEMENT_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Vendor domain">
          <Input value={vendorDomain} onChange={(e) => setVendorDomain(e.target.value)} placeholder="blog.example.com" />
        </Field>
        {pre && pre.options.length > 1 && (
          <Field label="Vendor's price" className="sm:col-span-2" help="The prices the Link Marketplace has for this vendor. You can still type your own below.">
            <Select
              value={priceKey === "typed" ? "" : priceKey}
              onChange={(e) => {
                const o = pre.options.find((x) => x.key === e.target.value);
                if (!o) return;
                setPriceKey(o.key);
                setPrice(String(o.amount));
                setCurrency(o.currency);
              }}
              className="w-full"
            >
              {priceKey === "typed" && <option value="">Typed by you</option>}
              {pre.options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}: {o.currency} {o.amount}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Price" help={optionLabel ? `From the Link Marketplace: ${optionLabel.toLowerCase()}.` : undefined}>
          <Input
            type="number"
            min={0}
            value={price}
            onChange={(e) => {
              setPrice(e.target.value);
              setPriceKey("typed");
            }}
            placeholder="Vendor's price"
          />
        </Field>
        <Field label="Currency" help="A 3-letter code, like USD.">
          <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </Field>
        {packageCheck.budget?.monthlyBudget==null&&<BudgetLine projectId={projectId} month={month} price={priceNum} currency={currency} />}<PackageBudgetMessage check={packageCheck}/>
      </div>
      {err && <Note tone="bad">{err}</Note>}
      <TrackingBanner projectId={projectId} what="A link can't be planned until then." />
      <p className="text-xs text-muted-foreground">Free: this only plans the link. Nothing is ordered.</p>
      <div className="flex items-center justify-end gap-2 border-t pt-3">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={saving || tracking.locked || packageCheck.pending || !!packageCheck.error || !!packageCheck.budget?.hardBlocked || !pointsTo || (pointsTo !== "listing" && !target.trim()) || (pointsTo !== "website" && !listingSaved) || !/^[A-Z]{3}$/.test(currency)}
          onClick={async () => {
            setSaving(true);
            setErr(null);
            try {
              const id = await addLinkPlanItem({ projectId, month, pointsTo: pointsTo as PointsTo, ...(pointsTo === "listing" ? {} : { targetPage: target }), anchorType, anchorText, plannedPlacement: placement || undefined, vendorDomain: vendorDomain || undefined, price: priceNum, currency });
              if (onAdded) onAdded(id);
              else onDone();
            } catch (e) {
              setErr(`The link wasn't added (${e instanceof Error ? e.message : String(e)}). Check the target page and try again.`);
            } finally {
              setSaving(false);
            }
          }}
        >
          Add
        </Button>
      </div>
    </>
  );
  if (bare) return <div className="space-y-3">{body}</div>;
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Plan a link</h3>
      {body}
    </Card>
  );
}
