import {useClientPackage} from '@/lib/packages/client';
import {PackageBudgetPanel} from './client/Package';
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
//
// Two tabs: "Planned links" (the month's budget and the table; a row opens the
// placement kit) and "LinkMap" (the Send to LinkMap switch and the site plan).
// Below 1100 px the table is a list of cards (no sideways page scroll).
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Coins, ExternalLink, Plus } from "lucide-react";
import { db, type LinkPlanItem } from "@/lib/db";
import {
  LINK_PLAN_STATUSES,
  linkBudgetId,
  linkPlanTotals,
  type LinkPlanStatus,
} from "@/lib/linkplan/model";
import { setLinkBudget, updateLinkPlanItem } from "@/lib/linkplan/store";
import { POINTS_TO, POINTS_TO_LABEL, POINTS_TO_SHORT, pointsToOf, type PointsTo } from "@/lib/linkplan/gbpListing";
import { horizonMonths, monthKey, monthLabel } from "@/lib/work/store";
import { safeHref } from "@/lib/safeHref";
import { useAppState, useScreenTab } from "@/store/appState";
import { FOCUS_RING, useFocusRecord, useOpenRecord } from "@/lib/recordNav";
import { ByFilterSwitch, ClaudeBadge, EvidenceLine, matchesBy, type ByFilter } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { LinkmapWithSitePlan } from "@/components/LinkmapPanel";
import { ScoreCell, useItemScores } from "@/components/LinkmapScore";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { sinceLive, sinceLiveColumn, useLinkVisitors } from "@/views/ga4channels/linkVisitors";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { COL_W, ICON, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDateTime } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import { useOpenLinksToPage } from "@/views/backlinks/openLinksToPage";
import { KitPanel } from "@/views/linkplan/KitPanel";
import { TrackingBanner } from "@/components/TrackingBanner";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { ANCHOR_LABEL, PlanLinkForm, money } from "@/views/linkplan/PlanLinkForm";
import { orderBlockReason, orderWarning } from "@/views/linkplan/KitData";
import { Tip } from "@/components/charts/BarTip";
import { pctText } from "@/lib/charts/chartMath";

type Tab = "links" | "linkmap";
const TAB_IDS: readonly Tab[] = ["links", "linkmap"];

const STATUS_LABEL: Record<LinkPlanStatus, string> = {
  planned: "Planned",
  ordered: "Ordered",
  live: "Live",
  verified: "Verified",
  "wrong-target": "Wrong target",
  lost: "Lost",
  cancelled: "Cancelled",
};

/** One meaning per status, as the text colour of its menu (docs/DESIGN-SYSTEM.md §1.1): quiet, never a filled pill. */
const STATUS_TONE: Record<LinkPlanStatus, string> = {
  planned: "",
  ordered: "text-info",
  live: "text-info",
  verified: "text-good",
  "wrong-target": "text-warning",
  lost: "text-bad",
  cancelled: "text-muted-foreground",
};

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
/** Checks stored before entities were decoded carry "&amp;" in their URLs and anchors. */
const clean = (s: string | undefined) => (s ?? "").replace(/&amp;/g, "&");
const searchTextOf = (r: LinkPlanItem) => `${r.targetPage} ${POINTS_TO_LABEL[pointsToOf(r)]} ${r.anchorText ?? ""} ${r.vendorDomain ?? ""} ${r.liveUrl ?? ""}`;

function LastCheck({ item }: { item: LinkPlanItem }) {
  const c = item.lastCheck;
  if (!c) return <span className="text-muted-foreground">Not checked</span>;
  const when = fmtDateTime(c.checkedAt);
  if (c.outcome === "unreachable" || c.statusCode === null) {
    return (
      <div className="min-w-0 text-xs">
        <div className="truncate text-warning">Page unreachable</div>
        <div className="truncate text-[11px] text-muted-foreground">{when}</div>
      </div>
    );
  }
  const kind = pointsToOf(item);
  // A link planned for the Google listing, or both: each side on its own line, and a listing link to another business flagged (FIX 16).
  if (kind !== "website" && c.listing) {
    const other = c.listing.otherBusiness?.length ?? 0;
    return (
      <div className="min-w-0 text-xs" title={`Checked ${when}`}>
        {kind === "both" && (
          <div className="truncate">
            Website link: <span className={c.site?.found ? (c.site.ok ? "text-good" : "text-warning") : "text-bad"}>{c.site?.found ? (c.site.ok ? "yes" : "yes, not as planned") : "no"}</span>
          </div>
        )}
        <div className="truncate">
          Google listing link: <span className={c.listing.found ? "text-good" : "text-bad"}>{c.listing.found ? "yes" : "no"}</span>
        </div>
        <div className={cn("truncate text-[11px]", other ? "text-warning" : "text-muted-foreground")}>
          {other ? `Links to another business's listing (${other}) · ` : ""}
          {c.listing.note ?? when}
        </div>
      </div>
    );
  }
  if (!c.found) {
    return (
      <div className="min-w-0 text-xs">
        <div className="truncate text-bad">No link to the client</div>
        <div className="truncate text-[11px] text-muted-foreground">
          HTTP {c.statusCode} · {when}
        </div>
      </div>
    );
  }
  const lands = clean(c.resolvedUrl ?? c.linkUrl);
  return (
    <div className="min-w-0 text-xs" title={`${c.rel} link to ${lands}, checked ${when}${c.anchor ? `\nAnchor: ${clean(c.anchor)}` : ""}`}>
      <div className="truncate">
        <span className={c.rel === "dofollow" ? "text-good" : "text-bad"}>{c.rel}</span>{" "}
        <span className={c.pointsToTarget === false ? "text-warning" : "text-muted-foreground"}>
          → {lands ? pathOf(lands) : "?"}
          {c.pointsToTarget === false ? " (not the target)" : ""}
        </span>
      </div>
      <div className="truncate text-[11px] text-muted-foreground">
        {c.anchor ? `“${clean(c.anchor)}”` : "no anchor text"}
        {c.anchorMatch && c.anchorMatch !== "not-planned" ? ` · anchor ${c.anchorMatch === "exact" ? "matches" : c.anchorMatch}` : ""} · {when}
      </div>
    </div>
  );
}

/** The target page's path (a click lists every backlink to it), Claude's mark and the evidence line under it. */
function TargetCell({ item, onLinks }: { item: LinkPlanItem; onLinks: (page: string) => void }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="truncate text-left font-medium hover:text-primary hover:underline"
          title={pointsToOf(item) === "listing" ? "The client's own Google listing" : `${item.targetPage}: see every backlink to this page`}
          onClick={(e) => {
            e.stopPropagation();
            if (pointsToOf(item) !== "listing") onLinks(item.targetPage);
          }}
        >
          {pointsToOf(item) === "listing" ? "Google listing" : pathOf(item.targetPage)}
        </button>
        <ClaudeBadge row={item} />
      </div>
      <EvidenceLine evidence={item.evidence} />
    </div>
  );
}

function AnchorCell({ item }: { item: LinkPlanItem }) {
  return (
    <div className="min-w-0">
      <div className="truncate" title={item.anchorText || undefined}>
        {item.anchorText || <span className="text-muted-foreground">—</span>}
      </div>
      <div className="truncate text-[11px] text-muted-foreground">{ANCHOR_LABEL[item.anchorType]}</div>
    </div>
  );
}

function LiveUrlCell({ item }: { item: LinkPlanItem }) {
  const href = safeHref(item.liveUrl);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-primary hover:underline" title={item.liveUrl ?? undefined} onClick={(e) => e.stopPropagation()}>
      <span className="truncate">{item.liveUrl!.replace(/^https?:\/\//, "")}</span>
      <ExternalLink className={cn(ICON.inline, "shrink-0")} aria-hidden />
    </a>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}

function StatusSelect({ item, onChange }: { item: LinkPlanItem; onChange: (item: LinkPlanItem, next: LinkPlanStatus) => void }) {
  return (
    <Select
      size="sm"
      value={item.status}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(item, e.target.value as LinkPlanStatus)}
      aria-label="Status"
      className={cn("w-full font-medium", STATUS_TONE[item.status])}
    >
      {LINK_PLAN_STATUSES.map((s) => (
        <option key={s} value={s}>
          {STATUS_LABEL[s]}
        </option>
      ))}
    </Select>
  );
}

export function LinkPlan() {
  const { projectId } = useAppState();
  const openRecord = useOpenRecord();
  const openLinksToPage = useOpenLinksToPage();
  const { focusId, isFocus } = useFocusRecord();
  const wide = useMediaQuery(TABLE_MEDIA);
  const [tab, setTab] = useScreenTab<Tab>("links", TAB_IDS);
  const [month, setMonth] = React.useState(monthKey(new Date()));
  const [by, setBy] = React.useState<ByFilter>("all");
  const [showCancelled, setShowCancelled] = React.useState(false);
  const [pointsFilter, setPointsFilter] = React.useState<PointsTo | "all">("all");
  const [adding, setAdding] = React.useState(false);
  const tracking = useTrackingLock(projectId);
  const [cardSearch, setCardSearch] = React.useState("");
  // Round 7: the placement kit for one planned link, and a refusal to order without a clean kit.
  const [kitFor, setKitFor] = React.useState<string | null>(null);
  const [orderMsg, setOrderMsg] = React.useState<{ tone: "block" | "warn"; text: string } | null>(null);

  const items = useLiveQuery<LinkPlanItem[]>(() => (projectId ? db.linkPlanItem.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const legacyBudget = useLiveQuery(() => (projectId ? db.linkBudget.get(linkBudgetId(projectId, month)) : undefined), [projectId, month]);

  const packageInfo=useClientPackage(projectId,month),usesPackage=packageInfo.data?.state==='set';
  const budget=usesPackage?{...legacyBudget,amount:packageInfo.data!.effective?.monthlyLinkBudget??undefined,currency:'USD',updatedBy:'package'}:legacyBudget;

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

  // A deep link to a planned link (or a budget) opens its month, on the tab that shows it.
  React.useEffect(() => {
    if (!focusId) return;
    setTab("links", { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);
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
    () => inMonth.filter((i) => (showCancelled || i.status !== "cancelled") && matchesBy(i, by) && (pointsFilter === "all" || pointsToOf(i) === pointsFilter)).sort((a, b) => a.createdAt - b.createdAt),
    [inMonth, showCancelled, by, pointsFilter],
  );
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return q ? rows.filter((r) => searchTextOf(r).toLowerCase().includes(q)) : rows;
  }, [rows, cardSearch]);

  // A status change: a refusal (no clean kit) stops it, a warning lets it through and says so.
  const changeStatus = React.useCallback(async (item: LinkPlanItem, next: LinkPlanStatus) => {
    const why = await orderBlockReason(item, next);
    if (why) {
      setOrderMsg({ tone: "block", text: why });
      return;
    }
    // Vendor-written links exist, so a missing kit is a warning, not a block.
    const warn = await orderWarning(item, next);
    setOrderMsg(warn ? { tone: "warn", text: warn } : null);
    try{await updateLinkPlanItem(item.id,{status:next});}catch(e){setOrderMsg({tone:'block',text:e instanceof Error?e.message:String(e)});}
  }, []);

  const scores = useItemScores(projectId ?? "");
  // Analytics: has a live link sent anyone since it went live. Absent (no column) for a client with no Analytics.
  const linkVisitors = useLinkVisitors(projectId);
  const columns = React.useMemo<ColumnDef<LinkPlanItem, unknown>[]>(
    () => [
      {
        id: "target",
        header: "Target page",
        size: COL_W.primary,
        accessorFn: (r) => r.targetPage,
        cell: ({ row }) => <TargetCell item={row.original} onLinks={openLinksToPage} />,
        meta: { label: "Target page", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "pointsTo",
        header: "Points to",
        size: COL_W.status,
        accessorFn: (r) => POINTS_TO_LABEL[pointsToOf(r)],
        cell: ({ row }) => <span className="block truncate">{POINTS_TO_SHORT[pointsToOf(row.original)]}</span>,
        meta: { label: "Points to", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "anchor",
        header: "Anchor",
        size: COL_W.text,
        accessorFn: (r) => r.anchorText ?? "",
        cell: ({ row }) => <AnchorCell item={row.original} />,
        meta: { label: "Anchor", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "vendor",
        header: "Vendor",
        size: COL_W.text,
        accessorFn: (r) => r.vendorDomain ?? "",
        cell: ({ row }) => (
          <span className="block truncate" title={row.original.vendorDomain ?? undefined}>
            {row.original.vendorDomain ?? "—"}
          </span>
        ),
        meta: { label: "Vendor", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "price",
        header: "Price",
        size: COL_W.number,
        accessorFn: (r) => r.price ?? 0,
        cell: ({ row }) => money(row.original.price, row.original.currency),
        meta: { label: "Price", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        size: COL_W.status,
        accessorFn: (r) => STATUS_LABEL[r.status],
        cell: ({ row }) => <StatusSelect item={row.original} onChange={(it, next) => void changeStatus(it, next)} />,
        meta: { label: "Status", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "live",
        header: "Live URL",
        size: COL_W.text,
        accessorFn: (r) => r.liveUrl ?? "",
        cell: ({ row }) => <LiveUrlCell item={row.original} />,
        meta: { label: "Live URL", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "check",
        header: "Last check",
        size: COL_W.text,
        accessorFn: (r) => r.lastCheck?.checkedAt ?? 0,
        cell: ({ row }) => <LastCheck item={row.original} />,
        meta: { label: "Last check" } satisfies ColumnMetaRL,
      },
      {
        id: "linkmap",
        header: "LinkMap",
        size: COL_W.status,
        accessorFn: (r) => scores.scores.get(r.id)?.value ?? -1,
        cell: ({ row }) => <ScoreCell p={scores.scores.get(row.original.id)} scoring={scores.scoring.has(row.original.id)} stale={scores.stale.get(row.original.id)} />,
        meta: { label: "LinkMap value / ROI (estimate)", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "work",
        header: "Work item",
        size: COL_W.number,
        accessorFn: (r) => r.workItemId ?? "",
        cell: ({ row }) =>
          row.original.workItemId ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={(e) => {
                e.stopPropagation();
                openRecord({ table: "workItem", key: row.original.workItemId!, projectId: row.original.projectId });
              }}
            >
              Open
            </Button>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        meta: { label: "Work item" } satisfies ColumnMetaRL,
      },
    ],
    [openRecord, openLinksToPage, scores, changeStatus],
  );
  const allColumns = React.useMemo(() => (linkVisitors ? [...columns, sinceLiveColumn<LinkPlanItem>(linkVisitors)] : columns), [columns, linkVisitors]);

  if (!projectId) {
    return (
      <FillView>
        <EmptyState icon={Coins} title="No project selected" description="Pick a client from the sidebar." />
      </FillView>
    );
  }

  const claudeCount = inMonth.filter((i) => i.createdBy === "claude").length;
  const tabItems: TabItem<Tab>[] = [
    { id: "links", label: "Planned links", count: inMonth.length },
    { id: "linkmap", label: "LinkMap" },
  ];
  const filters = (
    <>
      <ByFilterSwitch value={by} onChange={setBy} counts={{ claude: claudeCount, total: inMonth.length }} size="default" />
      <Select size="sm" value={pointsFilter} onChange={(e) => setPointsFilter(e.target.value as PointsTo | "all")} aria-label="Points to">
        <option value="all">Points to: all</option>
        {POINTS_TO.map((k) => (
          <option key={k} value={k}>
            {POINTS_TO_LABEL[k]} ({totals.byPointsTo[k]})
          </option>
        ))}
      </Select>
      <CheckRow checked={showCancelled} onChange={setShowCancelled} label="Show cancelled" />
    </>
  );
  const kitItem = kitFor ? items?.find((i) => i.id === kitFor) : undefined;

  return (
    <FillView>
      <PackageBudgetPanel client={projectId} month={month}/>
      <PageHeader
        title="Link Plan"
        subtitle="Links planned and bought for this client, month by month, against the month's budget."
        actions={
          <>
            <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Select>
            <Button
              disabled={tracking.locked}
              title={tracking.locked ? "Tracking isn't ready for this client yet (see the note below)." : undefined}
              onClick={() => {
                setTab("links");
                setAdding((v) => !v);
              }}
            >
              <Plus aria-hidden /> Plan a link
            </Button>
          </>
        }
      />

      <TrackingBanner projectId={projectId} what="New links, bought links and placement kits are off." />

      <Tabs label="Link Plan" tabs={tabItems} value={tab} onChange={setTab} />

      {tab === "linkmap" ? (
        <LinkmapWithSitePlan projectId={projectId} />
      ) : (
        <>
          <BudgetCard
            projectId={projectId}
            month={month}
            amount={budget?.amount}
            readOnly={usesPackage}
            currency={budgetCurrency}
            committed={totals.committed}
            planned={totals.planned}
            otherCurrencies={totals.otherCurrencies ?? []}
            byPointsTo={totals.byPointsTo}
            byClaude={budget?.updatedBy === "claude"}
            highlight={isFocus(linkBudgetId(projectId, month))}
          />

          {orderMsg && (
            <Note
              tone={orderMsg.tone === "block" ? "bad" : "warning"}
              actions={
                <Button size="sm" variant="ghost" onClick={() => setOrderMsg(null)}>
                  Dismiss
                </Button>
              }
            >
              {orderMsg.text}
            </Note>
          )}

          {adding && <PlanLinkForm projectId={projectId} month={month} currency={budgetCurrency} onDone={() => setAdding(false)} />}

          {!items ? (
            <TableFrame rows={0} loading>
              {null}
            </TableFrame>
          ) : inMonth.length === 0 ? (
            <EmptyState
              icon={Coins}
              title={`No links planned for ${monthLabel(month)}`}
              description="Plan one here, or ask Claude (create_link_plan_item). Checks of the live page land on each row."
              action={
                <Button disabled={tracking.locked} onClick={() => setAdding(true)}>
                  <Plus aria-hidden /> Plan a link
                </Button>
              }
            />
          ) : wide ? (
            <>
              {/* Sized to the rows (up to 12), then it scrolls inside. */}
              <TableFrame rows={rows.length} density="twoLine">
                <DataTable<LinkPlanItem>
                  data={rows}
                  columns={allColumns}
                  getRowId={(r) => r.id}
                  searchText={searchTextOf}
                  searchPlaceholder="Search planned links…"
                  exportName={`ranklens-link-plan-${month}`}
                  totalCount={inMonth.length}
                  density="twoLine"
                  highlightRowId={focusId}
                  onRowClick={(r) => setKitFor(r.id)}
                  toolbarLeft={filters}
                />
              </TableFrame>
              <p className="text-xs text-muted-foreground">Click a row to open its placement kit.</p>
            </>
          ) : (
            <div className="space-y-2">
              <Toolbar left={filters} />
              <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search planned links…" label="Search planned links" className="sm:max-w-none" />
              <PhoneCards
                rows={cardRows}
                getId={(r) => r.id}
                title={(r) => <TargetCell item={r} onLinks={openLinksToPage} />}
                stats={(r) => [
                  { label: "Points to", value: <span className="block truncate">{POINTS_TO_SHORT[pointsToOf(r)]}</span> },
                  { label: "Anchor", value: <AnchorCell item={r} /> },
                  { label: "Vendor", value: <span className="block truncate">{r.vendorDomain ?? "—"}</span> },
                  { label: "Price", value: money(r.price, r.currency) },
                  { label: "Status", value: <StatusSelect item={r} onChange={(it, next) => void changeStatus(it, next)} /> },
                  { label: "Live URL", value: <LiveUrlCell item={r} /> },
                  { label: "Last check", value: <LastCheck item={r} /> },
                  ...(linkVisitors && sinceLive(r, linkVisitors).text ? [{ label: "Sent visitors", value: <span title={sinceLive(r, linkVisitors).title}>{sinceLive(r, linkVisitors).text}</span> }] : []),
                  { label: "LinkMap", value: <ScoreCell p={scores.scores.get(r.id)} scoring={scores.scoring.has(r.id)} stale={scores.stale.get(r.id)} /> },
                  {
                    label: "Work item",
                    value: r.workItemId ? (
                      <Button variant="link" size="xs" className="h-auto p-0" onClick={() => openRecord({ table: "workItem", key: r.workItemId!, projectId: r.projectId })}>
                        Open
                      </Button>
                    ) : null,
                  },
                ]}
                onOpen={(r) => setKitFor(r.id)}
                openLabel="Open kit"
                empty={cardSearch.trim() ? `No planned link matches “${cardSearch}”.` : "No links match the filters."}
              />
            </div>
          )}
        </>
      )}
      {kitItem && <KitPanel item={kitItem} onClose={() => setKitFor(null)} />}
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
  byPointsTo,
  byClaude,
  highlight,
  readOnly=false,
}: {
  projectId: string;
  month: string;
  amount?: number;
  currency: string;
  committed: number;
  planned: number;
  otherCurrencies: string[];
  /** Links not cancelled, by what they point to (FIX 16). */
  byPointsTo: Record<PointsTo, number>;
  byClaude: boolean;
  highlight: boolean;
  readOnly?:boolean;
}) {
  const [draft, setDraft] = React.useState(amount == null ? "" : String(amount));
  React.useEffect(() => setDraft(amount == null ? "" : String(amount)), [amount, month]);
  const dirty = draft !== (amount == null ? "" : String(amount));
  const pct = amount ? Math.min(100, (committed / amount) * 100) : 0;
  const over = amount != null && planned > amount;
  return (
    <Card className={cn("flex flex-wrap items-end gap-4 p-4", highlight && FOCUS_RING)}>
      <div className="flex items-end gap-2">
        <Field label={`Budget for ${monthLabel(month)} (${currency})`} help={readOnly?'From Client → Package. Edit the package or its client override to change it.':undefined} className="w-56">
          <Input id="lp-budget" type="number" disabled={readOnly} min={0} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Not set" />
        </Field>
        {dirty && !readOnly && <Button onClick={() => void setLinkBudget(projectId, month, Math.max(0, Number(draft) || 0), currency)}>Save</Button>}
        {byClaude && <ClaudeBadge row={{ updatedBy: "claude" }} className="pb-2" />}
      </div>
      <div className="min-w-[14rem] flex-1 space-y-1">
        <div className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
          <span>
            Committed <span className="font-semibold text-foreground">{money(committed, currency)}</span> (ordered or later, with fees)
          </span>
          <span>
            {amount != null ? (
              <>
                Left <span className={cn("font-semibold", amount - committed < 0 ? "text-bad" : "text-foreground")}>{money(amount - committed, currency)}</span>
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
              { label: "Committed", value: amount != null ? `${money(committed, currency)} of ${money(amount, currency)} · ${pctText(committed, amount)}` : money(committed, currency), swatchClass: pct >= 100 ? "bg-bad" : "bg-primary", strong: true },
              ...(amount != null ? [{ label: "Left", value: money(amount - committed, currency) }] : []),
              { label: "Everything planned", value: money(planned, currency) },
            ],
            footer: amount == null ? "No budget set for this month." : undefined,
          }}
        >
          <div className={cn("h-full rounded-full", pct >= 100 ? "bg-bad" : "bg-primary")} style={{ width: `${pct}%` }} />
        </Tip>
        <div className={cn("text-xs", over ? "text-warning" : "text-muted-foreground")}>
          Everything planned this month: {money(planned, currency)}
          {over ? " — more than the budget" : ""}
          {otherCurrencies.length > 0 && ` · links priced in ${otherCurrencies.join(", ")} aren't in these ${currency} totals`}
        </div>
        <div className="text-xs text-muted-foreground" data-testid="points-to-counts">
          Links: Google listing <span className="font-semibold text-foreground">{byPointsTo.listing}</span> · Website <span className="font-semibold text-foreground">{byPointsTo.website}</span> · Both{" "}
          <span className="font-semibold text-foreground">{byPointsTo.both}</span>
        </div>
      </div>
    </Card>
  );
}
