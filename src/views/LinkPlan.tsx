// ---------------------------------------------------------------------------
// Link Plan — the links planned and bought for one client, month by month,
// against that month's budget (lib/linkplan/model.ts).
//
// Each planned link says what it is for (target page, anchor), where it comes
// from (vendor, price), where it got to (status, live URL) and what the last
// check of the live page found: whether the link is there, dofollow, pointing
// at the planned page, with the planned anchor. Most rows arrive from Claude
// (create_link_plan_item, verify_link_placement); they can all be edited here.
// Nothing is deleted: a link that is not going ahead is "cancelled".
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Coins, ExternalLink, Plus } from "lucide-react";
import { db, type LinkPlanItem } from "@/lib/db";
import {
  LINK_PLAN_STATUSES,
  PLACEMENT_LABEL,
  PLANNED_PLACEMENTS,
  PLAN_ANCHOR_TYPES,
  linkBudgetId,
  linkPlanTotals,
  type LinkPlanStatus,
  type PlanAnchorType,
  type PlannedPlacement,
} from "@/lib/linkplan/model";
import { addLinkPlanItem, setLinkBudget, updateLinkPlanItem } from "@/lib/linkplan/store";
import { horizonMonths, monthKey, monthLabel } from "@/lib/work/store";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { FOCUS_RING, useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { LinkmapWithSitePlan } from "@/components/LinkmapPanel";
import { ScoreCell, useItemScores } from "@/components/LinkmapScore";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useOpenLinksToPage } from "@/views/backlinks/openLinksToPage";
import { KitPanel } from "@/views/linkplan/KitPanel";
import { orderBlockReason, orderWarning } from "@/views/linkplan/KitData";
import { Tip } from "@/components/charts/BarTip";
import { pctText } from "@/lib/charts/chartMath";

const STATUS_LABEL: Record<LinkPlanStatus, string> = {
  planned: "Planned",
  ordered: "Ordered",
  live: "Live",
  verified: "Verified",
  "wrong-target": "Wrong target",
  lost: "Lost",
  cancelled: "Cancelled",
};

const STATUS_TONE: Record<LinkPlanStatus, string> = {
  planned: "bg-muted text-muted-foreground",
  ordered: "bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200",
  live: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200",
  verified: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200",
  "wrong-target": "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
  lost: "bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200",
  cancelled: "bg-muted text-muted-foreground line-through",
};

const ANCHOR_LABEL: Record<PlanAnchorType, string> = {
  branded: "Branded",
  partial: "Partial",
  exact: "Exact",
  naked: "Naked URL",
  generic: "Generic",
};

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
/** Checks stored before entities were decoded carry "&amp;" in their URLs and anchors. */
const clean = (s: string | undefined) => (s ?? "").replace(/&amp;/g, "&");
const money = (n: number | null | undefined, cur = "USD") =>
  n == null ? "—" : n.toLocaleString(undefined, { style: "currency", currency: cur, maximumFractionDigits: n % 1 ? 2 : 0 });

function LastCheck({ item }: { item: LinkPlanItem }) {
  const c = item.lastCheck;
  if (!c) return <span className="text-muted-foreground">Not checked</span>;
  const when = new Date(c.checkedAt).toLocaleDateString();
  if (c.outcome === "unreachable" || c.statusCode === null) return <span className="text-amber-700">Page unreachable · {when}</span>;
  if (!c.found) return <span className="text-rose-700">No link to the client · HTTP {c.statusCode} · {when}</span>;
  const lands = clean(c.resolvedUrl ?? c.linkUrl);
  return (
    <div className="min-w-0 space-y-0.5 text-xs" title={`${c.rel} link to ${lands}, checked ${when}${c.anchor ? `\nAnchor: ${clean(c.anchor)}` : ""}`}>
      <div className="truncate">
        <span className={c.rel === "dofollow" ? "text-emerald-700" : "text-rose-700"}>{c.rel}</span>{" "}
        <span className={c.pointsToTarget === false ? "text-amber-700" : "text-muted-foreground"}>
          → {lands ? pathOf(lands) : "?"}
          {c.pointsToTarget === false ? " (not the target)" : ""}
        </span>
      </div>
      <div className="truncate text-muted-foreground">
        {c.anchor ? `“${clean(c.anchor)}”` : "no anchor text"}
        {c.anchorMatch && c.anchorMatch !== "not-planned" ? ` · anchor ${c.anchorMatch === "exact" ? "matches" : c.anchorMatch}` : ""} · {when}
      </div>
    </div>
  );
}

export function LinkPlan() {
  const { projectId } = useAppState();
  const openRecord = useOpenRecord();
  const openLinksToPage = useOpenLinksToPage();
  const { focusId, isFocus } = useFocusRecord();
  const [month, setMonth] = React.useState(monthKey(new Date()));
  const [by, setBy] = React.useState<ByFilter>("all");
  const [showCancelled, setShowCancelled] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  // Round 7: the placement kit for one planned link, and a refusal to order without a clean kit.
  const [kitFor, setKitFor] = React.useState<string | null>(null);
  const [orderMsg, setOrderMsg] = React.useState<{ tone: "block" | "warn"; text: string } | null>(null);

  const items = useLiveQuery<LinkPlanItem[]>(() => (projectId ? db.linkPlanItem.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const budget = useLiveQuery(() => (projectId ? db.linkBudget.get(linkBudgetId(projectId, month)) : undefined), [projectId, month]);

  // Open on a month that has links: this one if it has any, else the nearest
  // upcoming month with some, else the latest past one. Once per client, so
  // choosing a month by hand is never overridden.
  const picked = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!items || !projectId || picked.current === projectId || focusId) return;
    picked.current = projectId;
    const now = monthKey(new Date());
    const withLinks = [...new Set(items.map((i) => i.month))].sort();
    if (!withLinks.length || withLinks.includes(now)) return;
    setMonth(withLinks.find((m) => m > now) ?? withLinks[withLinks.length - 1]);
  }, [items, projectId, focusId]);

  // A deep link to a planned link (or a budget) opens its month.
  React.useEffect(() => {
    if (!focusId || !items) return;
    const hit = items.find((i) => i.id === focusId);
    if (hit) setMonth(hit.month);
    else if (projectId && focusId.startsWith(`${projectId}|`)) setMonth(focusId.slice(projectId.length + 1));
  }, [focusId, items, projectId]);

  const months = React.useMemo(() => {
    const set = new Set([...horizonMonths(3), ...(items ?? []).map((i) => i.month), month]);
    return [...set].sort();
  }, [items, month]);

  const inMonth = React.useMemo(() => (items ?? []).filter((i) => i.month === month), [items, month]);
  // In the budget's currency only (price plus fees): other currencies are named on the card, never added in.
  const budgetCurrency = budget?.currency ?? "USD";
  const totals = React.useMemo(() => linkPlanTotals(inMonth, budgetCurrency), [inMonth, budgetCurrency]);
  const rows = React.useMemo(
    () => inMonth.filter((i) => (showCancelled || i.status !== "cancelled") && matchesBy(i, by)).sort((a, b) => a.createdAt - b.createdAt),
    [inMonth, showCancelled, by],
  );

  const scores = useItemScores(projectId ?? "");
  const columns = React.useMemo<ColumnDef<LinkPlanItem, unknown>[]>(
    () => [
      {
        id: "target",
        header: "Target page",
        size: 270,
        accessorFn: (r) => r.targetPage,
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="truncate text-left font-medium hover:text-primary hover:underline"
                title={`${row.original.targetPage}: see every backlink to this page`}
                onClick={(e) => {
                  e.stopPropagation();
                  openLinksToPage(row.original.targetPage);
                }}
              >
                {pathOf(row.original.targetPage)}
              </button>
              <ClaudeBadge row={row.original} />
            </div>
            <EvidenceLine evidence={row.original.evidence} />
          </div>
        ),
        meta: { label: "Target page", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "anchor",
        header: "Anchor",
        size: 200,
        accessorFn: (r) => r.anchorText ?? "",
        cell: ({ row }) => (
          <div className="min-w-0 text-xs">
            <div className="truncate">{row.original.anchorText || <span className="text-muted-foreground">—</span>}</div>
            <div className="text-muted-foreground">{ANCHOR_LABEL[row.original.anchorType]}</div>
          </div>
        ),
        meta: { label: "Anchor", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "vendor",
        header: "Vendor",
        size: 150,
        accessorFn: (r) => r.vendorDomain ?? "",
        cell: ({ row }) => <span className="truncate">{row.original.vendorDomain ?? "—"}</span>,
        meta: { label: "Vendor", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "price",
        header: "Price",
        size: 90,
        accessorFn: (r) => r.price ?? 0,
        cell: ({ row }) => money(row.original.price, row.original.currency),
        meta: { label: "Price", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        size: 140,
        accessorFn: (r) => STATUS_LABEL[r.status],
        cell: ({ row }) => (
          <select
            value={row.original.status}
            onClick={(e) => e.stopPropagation()}
            onChange={async (e) => {
              const next = e.target.value as LinkPlanStatus;
              const why = await orderBlockReason(row.original, next);
              if (why) {
                setOrderMsg({ tone: "block", text: why });
                return;
              }
              // Vendor-written links exist, so a missing kit is a warning, not a block.
              const warn = await orderWarning(row.original, next);
              setOrderMsg(warn ? { tone: "warn", text: warn } : null);
              void updateLinkPlanItem(row.original.id, { status: next });
            }}
            aria-label="Status"
            className={cn("h-7 rounded-md border px-1.5 text-xs font-medium", STATUS_TONE[row.original.status])}
          >
            {LINK_PLAN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        ),
        meta: { label: "Status", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "live",
        header: "Live URL",
        size: 170,
        accessorFn: (r) => r.liveUrl ?? "",
        cell: ({ row }) => {
          const href = safeHref(row.original.liveUrl);
          return href ? (
            <a href={href} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
              <span className="truncate">{row.original.liveUrl!.replace(/^https?:\/\//, "")}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
        meta: { label: "Live URL", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "check",
        header: "Last check",
        size: 260,
        accessorFn: (r) => r.lastCheck?.checkedAt ?? 0,
        cell: ({ row }) => <LastCheck item={row.original} />,
        meta: { label: "Last check" } satisfies ColumnMetaRL,
      },
      {
        id: "linkmap",
        header: "LinkMap",
        size: 190,
        accessorFn: (r) => scores.scores.get(r.id)?.value ?? -1,
        cell: ({ row }) => <ScoreCell p={scores.scores.get(row.original.id)} scoring={scores.scoring.has(row.original.id)} stale={scores.stale.get(row.original.id)} />,
        meta: { label: "LinkMap value / ROI (estimate)", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "kit",
        header: "Kit",
        size: 90,
        accessorFn: (r) => r.id,
        cell: ({ row }) => (
          <button
            className="text-xs text-primary hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              setKitFor(row.original.id);
            }}
          >
            Open kit
          </button>
        ),
        meta: { label: "Placement kit" } satisfies ColumnMetaRL,
      },
      {
        id: "work",
        header: "Work item",
        size: 100,
        accessorFn: (r) => r.workItemId ?? "",
        cell: ({ row }) =>
          row.original.workItemId ? (
            <button
              className="text-xs text-primary hover:underline"
              onClick={(e) => {
                e.stopPropagation();
                openRecord({ table: "workItem", key: row.original.workItemId!, projectId: row.original.projectId });
              }}
            >
              Open
            </button>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        meta: { label: "Work item" } satisfies ColumnMetaRL,
      },
    ],
    [openRecord, openLinksToPage, scores],
  );

  if (!projectId) {
    return (
      <FillView>
        <EmptyState icon={Coins} title="No project selected" description="Pick a client from the sidebar." />
      </FillView>
    );
  }

  const claudeCount = inMonth.filter((i) => i.createdBy === "claude").length;

  return (
    <FillView>
      <PageHeader
        title="Link Plan"
        subtitle="Links planned and bought for this client, month by month, against the month's budget."
        actions={
          <>
            <select
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              aria-label="Month"
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            <Button onClick={() => setAdding((v) => !v)}>
              <Plus className="h-4 w-4" /> Plan a link
            </Button>
          </>
        }
      />

      <BudgetCard
        projectId={projectId}
        month={month}
        amount={budget?.amount}
        currency={budgetCurrency}
        committed={totals.committed}
        planned={totals.planned}
        otherCurrencies={totals.otherCurrencies ?? []}
        byClaude={budget?.updatedBy === "claude"}
        highlight={isFocus(linkBudgetId(projectId, month))}
      />

      <LinkmapWithSitePlan projectId={projectId} />

      {orderMsg && (
        <div role="alert" className={cn("flex items-start justify-between gap-3 rounded-md border p-2 text-xs", orderMsg.tone === "block" ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100")}>
          <span>{orderMsg.text}</span>
          <button className="underline" onClick={() => setOrderMsg(null)}>
            Dismiss
          </button>
        </div>
      )}

      {adding && <AddLinkForm projectId={projectId} month={month} currency={budgetCurrency} onDone={() => setAdding(false)} />}

      <div className="flex flex-wrap items-center gap-3">
        <ByFilterSwitch value={by} onChange={setBy} counts={{ claude: claudeCount, total: inMonth.length }} size="sm" />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} className="h-3.5 w-3.5" />
          Show cancelled
        </label>
      </div>

      <div className="min-h-0 flex-1">
        {inMonth.length === 0 ? (
          <EmptyState
            icon={Coins}
            title={`No links planned for ${monthLabel(month)}`}
            description="Plan one here, or ask Claude (create_link_plan_item). Checks of the live page land on each row."
          />
        ) : (
          <DataTable<LinkPlanItem>
            data={rows}
            columns={columns}
            getRowId={(r) => r.id}
            searchText={(r) => `${r.targetPage} ${r.anchorText ?? ""} ${r.vendorDomain ?? ""} ${r.liveUrl ?? ""}`}
            searchPlaceholder="Search planned links…"
            exportName={`ranklens-link-plan-${month}`}
            totalCount={inMonth.length}
            rowHeight={60}
            highlightRowId={focusId}
          />
        )}
      </div>
      {kitFor && items?.find((i) => i.id === kitFor) && <KitPanel item={items.find((i) => i.id === kitFor)!} onClose={() => setKitFor(null)} />}
    </FillView>
  );
}

function BudgetCard({
  projectId,
  month,
  amount,
  currency,
  committed,
  planned,
  otherCurrencies,
  byClaude,
  highlight,
}: {
  projectId: string;
  month: string;
  amount?: number;
  currency: string;
  committed: number;
  planned: number;
  otherCurrencies: string[];
  byClaude: boolean;
  highlight: boolean;
}) {
  const [draft, setDraft] = React.useState(amount == null ? "" : String(amount));
  React.useEffect(() => setDraft(amount == null ? "" : String(amount)), [amount, month]);
  const dirty = draft !== (amount == null ? "" : String(amount));
  const pct = amount ? Math.min(100, (committed / amount) * 100) : 0;
  const over = amount != null && planned > amount;
  return (
    <div className={cn("flex flex-wrap items-end gap-4 rounded-lg border bg-card p-4 shadow-soft", highlight && FOCUS_RING)}>
      <div className="flex flex-col gap-1">
        <label htmlFor="lp-budget" className="text-xs font-medium text-muted-foreground">
          Budget for {monthLabel(month)}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="lp-budget"
            type="number"
            min={0}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Not set"
            className="w-32"
          />
          <span className="text-sm text-muted-foreground">{currency}</span>
          {dirty && (
            <Button size="sm" onClick={() => void setLinkBudget(projectId, month, Math.max(0, Number(draft) || 0), currency)}>
              Save
            </Button>
          )}
          {byClaude && <ClaudeBadge row={{ updatedBy: "claude" }} />}
        </div>
      </div>
      <div className="min-w-[14rem] flex-1 space-y-1">
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>
            Committed <span className="font-semibold text-foreground">{money(committed, currency)}</span> (ordered or later, with fees)
          </span>
          <span>
            {amount != null ? (
              <>
                Left <span className={cn("font-semibold", amount - committed < 0 ? "text-rose-600" : "text-foreground")}>{money(amount - committed, currency)}</span>
              </>
            ) : (
              "No budget set"
            )}
          </span>
        </div>
        <Tip
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          label={amount != null ? `Committed ${money(committed, currency)} of the ${money(amount, currency)} budget, ${pctText(committed, amount)}` : `Committed ${money(committed, currency)}; no budget set`}
          tip={{
            title: "Link budget this month",
            rows: [
              { label: "Committed", value: amount != null ? `${money(committed, currency)} of ${money(amount, currency)} · ${pctText(committed, amount)}` : money(committed, currency), swatchClass: pct >= 100 ? "bg-rose-500" : "bg-primary", strong: true },
              ...(amount != null ? [{ label: "Left", value: money(amount - committed, currency) }] : []),
              { label: "Everything planned", value: money(planned, currency) },
            ],
            footer: amount == null ? "No budget set for this month." : undefined,
          }}
        >
          <div className={cn("h-full rounded-full", pct >= 100 ? "bg-rose-500" : "bg-primary")} style={{ width: `${pct}%` }} />
        </Tip>
        <div className={cn("text-[11px]", over ? "text-amber-700" : "text-muted-foreground")}>
          Everything planned this month: {money(planned, currency)}
          {over ? " — more than the budget" : ""}
          {otherCurrencies.length > 0 && ` · links priced in ${otherCurrencies.join(", ")} aren't in these ${currency} totals`}
        </div>
      </div>
    </div>
  );
}

function AddLinkForm({ projectId, month, currency: defaultCurrency, onDone }: { projectId: string; month: string; currency: string; onDone: () => void }) {
  const [target, setTarget] = React.useState("");
  const [anchorType, setAnchorType] = React.useState<PlanAnchorType>("partial");
  const [anchorText, setAnchorText] = React.useState("");
  const [placement, setPlacement] = React.useState<PlannedPlacement | "">("");
  const [vendor, setVendor] = React.useState("");
  const [price, setPrice] = React.useState("");
  const [currency, setCurrency] = React.useState(defaultCurrency);
  // One add per click: a double click used to plan the same link twice.
  const [saving, setSaving] = React.useState(false);
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Target page</span>
        <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="https://client.com/service/" className="w-72" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Anchor type</span>
        <select value={anchorType} onChange={(e) => setAnchorType(e.target.value as PlanAnchorType)} className="h-9 rounded-md border bg-background px-2 text-sm">
          {PLAN_ANCHOR_TYPES.map((t) => (
            <option key={t} value={t}>
              {ANCHOR_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Anchor text</span>
        <Input value={anchorText} onChange={(e) => setAnchorText(e.target.value)} className="w-56" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Planned placement</span>
        <select value={placement} onChange={(e) => setPlacement(e.target.value as PlannedPlacement | "")} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Where on the page the link is planned">
          <option value="">Not decided</option>
          {PLANNED_PLACEMENTS.map((t) => (
            <option key={t} value={t}>
              {PLACEMENT_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Vendor domain</span>
        <Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="blog.example.com" className="w-48" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Price</span>
        <Input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="vendor's" className="w-24" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Currency</span>
        <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} className="w-16" aria-label="Currency of the price" />
      </label>
      <Button
        disabled={saving || !target.trim() || !/^[A-Z]{3}$/.test(currency)}
        onClick={async () => {
          setSaving(true);
          try {
            await addLinkPlanItem({ projectId, month, targetPage: target, anchorType, anchorText, plannedPlacement: placement || undefined, vendorDomain: vendor || undefined, price: price ? Number(price) : undefined, currency });
            onDone();
          } finally {
            setSaving(false);
          }
        }}
      >
        Add
      </Button>
      <Button variant="outline" onClick={onDone}>
        Cancel
      </Button>
    </div>
  );
}
