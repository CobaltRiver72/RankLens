// ---------------------------------------------------------------------------
// Link Marketplace — a GLOBAL vendor directory shared across every client
// (see lib/marketplace/types.ts for why this is deliberately not
// project-scoped). Import an Ahrefs referring-domains export (the main path —
// button or drag-and-drop, same pre-flight either way), track
// pricing/contacts/status per domain, and check live DR/traffic via Ahrefs on
// demand. A LinkDetective price sheet is still importable via "Import CSV".
// Lives in the same app shell as everything else, in its own sidebar group
// below a divider — "not entirely separate."
//
// EVERY path that spends LinkDetective quota goes through one confirm dialog and
// one chunked, checkpointed runner: the file import, "Refresh from
// LinkDetective", "Look up domains", and a retry. The last three used to have
// their own unchunked implementation — see importRun.ts's startVendorRefresh for
// what that cost.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Upload, Plus, Search, RefreshCw, Loader2, ShieldCheck, ChevronRight, ChevronDown, X, FileSpreadsheet, FileUp } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorInResearchQueue, vendorIsRejected, vendorIsUntagged } from "@/lib/marketplace/types";
import { importVendorCsv } from "@/lib/marketplace/importCsv";
import { importAhrefsFiles } from "@/lib/marketplace/importAhrefsFiles";
import { getObservedQuota, type ObservedQuota } from "@/lib/marketplace/linkDetective";
import {
  parseRefDomainsCsv,
  classifyImport,
  isVendorDomain,
  normalizeVendorDomain,
  readCsvFile,
  type ImportPlan,
  type ParsedRefDomains,
} from "@/lib/marketplace/ahrefsRefDomains";
import {
  startImport,
  startVendorRefresh,
  planVendorRefresh,
  resumePricingRun,
  findResumableRun,
  discardRun,
  requestCancel,
  isPricingRunActiveHere,
  PRICING_CHUNK_SIZE,
  type RunProgress,
  type ResumableRun,
  type PricingPhaseResult,
} from "@/lib/marketplace/importRun";
import { useVendorRows } from "@/lib/marketplace/useVendorRows";
import { vendorRowsByHost } from "@/lib/metricsCache";
import { matchesAnyTag, tagCounts } from "@/lib/marketplace/tags";
import { downloadCsv, copyToClipboard } from "@/lib/export";
import { fmtInt } from "@/lib/utils";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { PageHeader } from "@/components/PageHeader";
import { fillViewClass } from "@/components/ViewContainer";
import { vendorColumns } from "@/views/marketplace/columns";
import { KeepRowVisibleProvider } from "@/views/marketplace/VendorStar";
import { ImportDropOverlay } from "@/views/marketplace/ImportDropZone";
import { ImportConfirmDialog, type ImportConfirmValues } from "@/views/marketplace/ImportConfirmDialog";
import { ImportProgressPanel, ResumeRunBanner, RunFailureSummary } from "@/views/marketplace/ImportRunPanel";
import { TagFilterBar, tagFilterActive, type TagFilterState } from "@/views/marketplace/TagFilterBar";
import { VendorDetailSheet } from "@/views/marketplace/VendorDetailSheet";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

/**
 * "Needs data" is a tab, not a toggle layered on top of the others — an
 * untriaged vendor with no pricing stays OUT of All/Available/Shortlisted/etc.
 * entirely and only shows up here, so this tab reads as "my to-research
 * queue."
 *
 * "Untriaged" is the load-bearing word: the bucket is no-pricing AND still at
 * the default Available status (vendorInResearchQueue), NOT no-pricing alone.
 * The moment you make a call on a vendor — star it, contact it, reject it —
 * it leaves this queue and shows up under the status you gave it, price or no
 * price, with its "needs data" badge riding along. Bucketing on pricing alone
 * meant one-click shortlisting a no-pricing vendor wrote the status and then
 * the row appeared nowhere it was expected: an explicit user decision eaten by
 * automatic bucketing.
 *
 * Every pill carries a live count, and the counts are what make the buckets
 * legible rather than something to be taken on trust: All + Needs data = every
 * vendor MATCHING THE CURRENT TAG FILTER, and All is exactly the sum of the
 * five status pills. A star click therefore SHOWS itself — one leaves
 * Available, one arrives in Shortlisted — which is the answer to "the row
 * changed, where did it go?" in an app with no toast system.
 *
 * The tag filter deliberately narrows that invariant rather than sitting on top
 * of it: the counts are computed over the tag-filtered set, because a pill
 * advertising a count that clicking it won't show is worse than a smaller
 * number. The filter bar states its own effect ("3,481 of 14,643 vendors match
 * these tags") so the smaller totals are never mysterious.
 */
type MarketplaceTab = VendorStatus | "all" | "needsData";

const TABS: Array<{ key: MarketplaceTab; label: string; title: string }> = [
  {
    key: "all",
    label: "All",
    title:
      "Every vendor you've either got a price for or already made a call on. Untriaged vendors with no price aren't hidden — they're the 'Needs data' pill's count, and the two together are everything matching the current tag filter.",
  },
  { key: "available", label: VENDOR_STATUS_LABEL.available, title: "Priced, and you haven't made a call on it yet. (No price and untriaged? That's 'Needs data'.)" },
  { key: "shortlisted", label: VENDOR_STATUS_LABEL.shortlisted, title: "Starred — the ones you want to reach out about, price or no price." },
  { key: "contacted", label: VENDOR_STATUS_LABEL.contacted, title: "You've reached out. The row star goes inert here so a stray click can't knock it back to Shortlisted." },
  { key: "purchased", label: VENDOR_STATUS_LABEL.purchased, title: "Bought. The row star goes inert here so a stray click can't knock it back to Shortlisted." },
  { key: "rejected", label: VENDOR_STATUS_LABEL.rejected, title: "Ruled out. The row star goes inert here so a stray click can't knock it back to Shortlisted." },
];

/**
 * Everything about a running operation that has to outlive this view.
 *
 * App.tsx unmounts the Marketplace the moment the user opens another view, but
 * the run itself is a promise chain that carries on — and it used to report
 * into component state that no longer existed. Coming back showed no progress
 * and no Stop button, a banner insisting the run belonged to "another tab", and
 * an idle busy flag that let a second run start alongside the first and buy the
 * domains they shared twice. Held here, at module scope, a remount picks up
 * exactly where the last mount left off — progress, Stop, the busy gate, and the
 * result message the run eventually writes.
 */
interface ResultState {
  msg: string;
  notFound: string[];
  notFoundLabel?: string;
  matched?: string[];
  matchedLabel?: string;
}

interface OpState {
  importing: boolean;
  activeImport: "csv" | "ahrefsFiles" | "refDomains" | null;
  progress: RunProgress | null;
  stopping: boolean;
  result: ResultState | null;
  lastPricing: PricingPhaseResult | null;
  resumable: ResumableRun | null;
  quota: ObservedQuota | null;
}

let opState: OpState = {
  importing: false,
  activeImport: null,
  progress: null,
  stopping: false,
  result: null,
  lastPricing: null,
  resumable: null,
  quota: getObservedQuota(),
};
const opListeners = new Set<() => void>();

/**
 * A run in flight is minutes of spent quota that hasn't finished being
 * recorded, so closing the tab gets the browser's own confirmation prompt.
 * (Everything already committed survives regardless — this is about not losing
 * the REMAINDER by accident.) Tied to the store, not to the component, so it
 * stays armed while the user is on another view and the run is still going.
 */
function onBeforeUnload(e: BeforeUnloadEvent): void {
  e.preventDefault();
  e.returnValue = "";
}

function setOp(patch: Partial<OpState>): void {
  const was = opState.importing;
  opState = { ...opState, ...patch };
  if (opState.importing !== was && typeof window !== "undefined") {
    if (opState.importing) window.addEventListener("beforeunload", onBeforeUnload);
    else window.removeEventListener("beforeunload", onBeforeUnload);
  }
  for (const l of opListeners) l();
}

function subscribeOp(listener: () => void): () => void {
  opListeners.add(listener);
  return () => {
    opListeners.delete(listener);
  };
}

function useOpState(): OpState {
  return React.useSyncExternalStore(subscribeOp, () => opState);
}

function AddVendorDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (v: boolean) => void; onAdded: (id: string) => void }) {
  const [domain, setDomain] = React.useState("");
  const [error, setError] = React.useState("");
  // Enter and a click on Add in quick succession used to run two check-then-add
  // passes side by side, and both found no row — two vendors for one domain.
  const adding = React.useRef(false);

  async function onAdd() {
    if (adding.current) return;
    // The marketplace's one domain fold, and its one "is this a domain" test.
    const clean = normalizeVendorDomain(domain);
    if (!isVendorDomain(clean)) {
      setError(domain.trim() ? "That doesn't look like a domain — try something like example.com." : "Enter a domain.");
      return;
    }
    adding.current = true;
    try {
      // Check and add in ONE transaction, reading both spellings of an IDN.
      const id = await db.transaction("rw", db.linkVendor, async () => {
        const existing = (await vendorRowsByHost([clean])).get(clean)?.[0];
        if (existing) return existing.id;
        const now = Date.now();
        const vendor: LinkVendor = {
          id: uid(),
          domain: clean,
          contacts: [],
          status: "available",
          source: "manual",
          createdAt: now,
          updatedAt: now,
        };
        await db.linkVendor.add(vendor);
        return vendor.id;
      });
      setDomain("");
      setError("");
      onOpenChange(false);
      onAdded(id);
    } finally {
      adding.current = false;
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Add a vendor</DialogTitle>
          <DialogDescription>Just the domain to start — add price, contacts, and notes in the sidebar next.</DialogDescription>
        </DialogHeader>
        <Input
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="example.com"
          autoFocus
          onKeyDown={(e) => e.key === "Enter" && void onAdd()}
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void onAdd()} disabled={!domain.trim()}>
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The full not-found list (not just a truncated preview) — parity with
 * LinkDetective's own "Download list" for unmatched domains. These domains
 * ARE persisted as bare vendor rows (no fabricated pricing, status
 * "available" — so they land in the "Needs data" queue, see
 * vendorInResearchQueue()) so they're not lost the moment this banner is
 * dismissed — this is just the fast copy/export path for checking them on
 * another platform right after a run.
 */
const BANNER_TONE = {
  warning: {
    border: "border-amber-200",
    bg: "bg-amber-50",
    text: "text-amber-800",
    btnBorder: "border-amber-300",
    btnHover: "hover:bg-amber-100",
    dismiss: "text-amber-700 hover:text-amber-900",
  },
  success: {
    border: "border-emerald-200",
    bg: "bg-emerald-50",
    text: "text-emerald-800",
    btnBorder: "border-emerald-300",
    btnHover: "hover:bg-emerald-100",
    dismiss: "text-emerald-700 hover:text-emerald-900",
  },
} as const;

/**
 * A dismissible, expandable domain list with copy/download — reused for both
 * "here's what didn't match" (warning tone, e.g. LinkDetective/Ahrefs-metrics
 * not-found lists) and "here's what DID match" (success tone, e.g. which
 * vendors a backlink-scan-log batch actually recognized) so either kind of
 * result from a bulk operation stays inspectable, not just a bare count.
 */
function DomainListBanner({
  domains,
  label = "had no LinkDetective pricing — added as prospects to check manually",
  tone = "warning",
  downloadName = "ranklens-domains",
}: {
  domains: string[];
  /** The tail of the toggle summary, right after "N domain(s) ". */
  label?: string;
  tone?: "warning" | "success";
  downloadName?: string;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const listId = React.useId();
  const c = BANNER_TONE[tone];

  // A fresh list (from a new run) un-dismisses and re-collapses — otherwise
  // a dismissal from a PREVIOUS run would silently hide this one.
  React.useEffect(() => {
    setDismissed(false);
    setExpanded(false);
  }, [domains]);

  if (domains.length === 0 || dismissed) return null;

  async function onCopy() {
    if (await copyToClipboard(domains.join("\n"))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className={`rounded-lg border ${c.border} ${c.bg} px-3 py-2 text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={listId}
          className={`flex min-w-0 items-center gap-1 font-medium ${c.text} hover:underline`}
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {domains.length} domain{domains.length === 1 ? "" : "s"} {label}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => void onCopy()}
            aria-live="polite"
            className={`rounded border ${c.btnBorder} px-2 py-1 ${c.text} ${c.btnHover}`}
          >
            {copied ? "Copied!" : "Copy list"}
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(downloadName, [{ key: "domain", label: "domain", value: (d: string) => d }], domains)
            }
            className={`rounded border ${c.btnBorder} px-2 py-1 ${c.text} ${c.btnHover}`}
          >
            Download .csv
          </button>
          <button type="button" onClick={() => setDismissed(true)} title="Dismiss" aria-label="Dismiss" className={c.dismiss}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {expanded && (
        <div
          id={listId}
          role="region"
          aria-label={`${domains.length} domains — ${label}`}
          className={`mt-2 max-h-40 overflow-auto whitespace-pre-line rounded border ${c.border} bg-white p-2 font-mono text-[11px] text-muted-foreground`}
        >
          {domains.join("\n")}
        </div>
      )}
    </div>
  );
}

/**
 * Paste a list of domains (one per line, or comma/space-separated) and
 * upsert them from LinkDetective's live API — same code path as "Refresh",
 * so a domain not yet in the marketplace gets added, one already here gets
 * refreshed. `force` (shared with the toolbar's toggle) controls whether
 * domains ALREADY in the marketplace get sent to LinkDetective at all —
 * off by default to save quota, since re-asking about something we already
 * have an answer for (found or not) is a deliberate choice, not automatic.
 */
function LookupDomainsDialog({
  open,
  onOpenChange,
  onSubmit,
  force,
  onForceChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Hands the parsed list to the shared confirm gate. This dialog never spends anything itself. */
  onSubmit: (domains: string[]) => void;
  force: boolean;
  onForceChange: (v: boolean) => void;
}) {
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setText("");
      setError("");
    }
  }, [open]);

  function onLookup() {
    const domains = text
      .split(/[\s,]+/)
      .map((d) => d.trim())
      .filter(Boolean);
    if (domains.length === 0) {
      setError("Paste at least one domain.");
      return;
    }
    onOpenChange(false);
    onSubmit(domains);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Look up domains on LinkDetective</DialogTitle>
          <DialogDescription>
            One domain per line (or comma-separated). New domains are added to the marketplace; ones already
            priced, or already answered by LinkDetective, are skipped to save quota unless "Force re-check" is on
            below. Rejected vendors are never re-priced. You'll see the exact quota cost and confirm it before
            anything is sent.
          </DialogDescription>
        </DialogHeader>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"example.com\nanother.org"}
          rows={6}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
        />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={force}
            onChange={(e) => onForceChange(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-input"
          />
          Force re-check — also spend quota on domains already priced or already answered
        </label>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={onLookup} disabled={!text.trim()}>
            <Search className="h-4 w-4" /> Continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Result copy for a bulk run. Always states what was WRITTEN, because the whole
 * point of the checkpointed design is that spent quota is already saved — a
 * message that only reported "failed" after 8,000 committed domains would
 * misrepresent that badly.
 */
function describePricing(p: PricingPhaseResult): string {
  // `domainsDelivered`, never `domainsAttempted`. The cursor advances past a
  // failed batch too (a failed batch must never stall a run), so reporting it as
  // "sent to LinkDetective" counted batches that never reached the API — and
  // then the failure list below contradicted the headline number.
  const parts = [
    `${fmtInt(p.domainsDelivered)} of ${fmtInt(p.queueLength)} domain(s) answered by LinkDetective — ${fmtInt(
      p.priced,
    )} priced, ${fmtInt(p.noPricing)} with no pricing`,
  ];
  if (p.failed.length) parts.push(`${p.failed.length} batch(es) failed (see below)`);
  if (p.skippedAlreadyAnswered) {
    parts.push(
      `${fmtInt(p.skippedAlreadyAnswered)} domain(s) weren't sent — another run answered them (or they were rejected) after this one started, so they cost nothing`,
    );
  }
  if (p.cancelled) parts.push("stopped on request — everything already priced is saved, and the run can be resumed");
  if (p.pausedReason) {
    parts.push(`paused: ${p.pausedReason}. Nothing was charged for the refused batch — resume the run once that wait has passed`);
  }
  if (p.abortReason) parts.push(`run aborted: ${p.abortReason}`);
  if (p.quotaRemaining != null) parts.push(`${fmtInt(p.quotaRemaining)} quota remaining`);
  // The no-pricing domains are persisted as prospect rows rather than listed
  // here. A 25k run's list would be tens of thousands of strings joined into the
  // DOM, and the "Needs data" tab plus Export is the same list at any size.
  if (p.noPricing > 0) parts.push('the no-pricing ones are in the "Needs data" tab, exportable from there');
  return parts.join(". ") + ".";
}

function describeRun(
  filename: string,
  metrics: { rowsCreated: number; rowsUpdated: number; scanLoggedDomain?: string; metricRowsLogged?: number },
  pricing: PricingPhaseResult | undefined,
  tags: string[],
): string {
  const parts = [
    `${filename}: ${fmtInt(metrics.rowsCreated)} vendor(s) added, ${fmtInt(metrics.rowsUpdated)} updated with DR/Traffic${
      tags.length ? ` and tagged ${tags.join(", ")}` : ""
    }`,
  ];
  // The mirror into the shared cache, said out loud with its one caveat: these
  // are IMPORTED values, so they show up in Backlinks but never satisfy the
  // 30-day window that stops a paid Ahrefs check.
  if (metrics.metricRowsLogged) {
    parts.push(
      `${fmtInt(metrics.metricRowsLogged)} DR/Traffic value(s) shared with Backlinks as imported data (they don't count as an Ahrefs check)`,
    );
  }
  if (metrics.scanLoggedDomain) parts.push(`backlink scan logged for ${metrics.scanLoggedDomain}`);
  if (!pricing) parts.push("no LinkDetective lookups — nothing spent");
  return parts.join(". ") + "." + (pricing ? ` ${describePricing(pricing)}` : "");
}

/** What a pending drop is holding onto between "file dropped" and "Run clicked". Nothing here has touched the database. */
interface PendingImport {
  file: File;
  parsed: ParsedRefDomains;
}

/**
 * A queue that didn't come from a CSV — a retry of failed domains, a toolbar
 * "Refresh from LinkDetective", or a pasted "Look up domains" list.
 *
 * All three route through the SAME confirm dialog and the same runner as a file
 * import, which is the point. Refresh and Look up used to bypass both: no cost
 * shown, no acknowledgement, no chunking, no checkpoint — the one path that
 * could still spend 11,834 quota and save nothing.
 */
interface DirectQueue {
  kind: "retry" | "refresh" | "lookup";
  domains: string[];
  /** Shown in the dialog and stored as the run's `sourceFile`. */
  label: string;
  /** Domains deliberately NOT sent — already priced, already answered, or rejected — so the dialog can say so. */
  skipped: number;
  /** A retry carries its source run's DR/Traffic precedence and tags rather than silently switching to another rule. */
  incomingMetricsWin?: boolean;
  tags?: string[];
}

/** One entry of the header's Import menu: what it takes, and what it will do with it. */
function ImportMenuItem({
  icon: Icon,
  label,
  hint,
  onSelect,
}: {
  icon: typeof Upload;
  label: string;
  hint: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className="flex cursor-pointer gap-2.5 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent"
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{hint}</span>
      </span>
    </DropdownMenu.Item>
  );
}

export function LinkMarketplace() {
  const { filters, setFilter, registerNavGuard } = useAppState();
  const saved =
    (filters.marketplace as { search?: string; tab?: string; tags?: string[]; untagged?: boolean } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [tab, setTab] = React.useState<MarketplaceTab>((saved.tab as MarketplaceTab) ?? "all");
  const [tagFilter, setTagFilter] = React.useState<TagFilterState>({
    tags: Array.isArray(saved.tags) ? saved.tags : [],
    untagged: saved.untagged === true,
  });
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  // Run state lives in the module-level store (see OpState) so it survives this
  // view unmounting mid-run. The setters keep their old names and shapes, so
  // every handler below reads exactly as it did.
  //
  // `result` is one atomic object, not two separate setState calls — a message
  // and its not-found list must never be settable independently (that's exactly
  // how one operation's result clobbered another's list in review: message from
  // op A landing over a stale list from op B). Every write below sets both
  // fields together, always. `notFoundLabel`/`matched`/`matchedLabel` ride along
  // so the one shared pair of banners below shows the right copy for whichever
  // operation produced it.
  //
  // `activeImport` says which import is behind the shared `importing` busy
  // flag, purely for button LABEL text — CSV import and Ahrefs import both gate
  // on `importing` (see busy below) so the OTHER button also disables during
  // either, but reusing that one boolean for both labels made them read
  // "Importing…" simultaneously with no way to tell which is actually running.
  const op = useOpState();
  const { result, importing, activeImport, progress, stopping, resumable, lastPricing, quota } = op;
  const setResult = (r: ResultState | null) => setOp({ result: r });
  const setImporting = (v: boolean) => setOp({ importing: v });
  const setActiveImport = (v: OpState["activeImport"]) => setOp({ activeImport: v });
  // --- unified ref-domains import ------------------------------------------
  // A dropped file sits here, parsed but UNWRITTEN, until the confirm dialog is
  // accepted. Cancel just clears it; nothing was ever touched.
  const [pending, setPending] = React.useState<PendingImport | null>(null);
  const [confirmValues, setConfirmValues] = React.useState<ImportConfirmValues>({
    tags: [],
    skipPricing: false,
    includeAlreadyAsked: false,
  });
  // Retry / Refresh / Look up reuse the confirm dialog, so they need a queue
  // that didn't come from a file. Kept separate from `pending` so the dialog can
  // tell them apart.
  const [directQueue, setDirectQueue] = React.useState<DirectQueue | null>(null);
  const setProgress = (p: RunProgress | null) => setOp({ progress: p });
  const setStopping = (v: boolean) => setOp({ stopping: v });
  const setResumable = (r: ResumableRun | null) => setOp({ resumable: r });
  const setLastPricing = (p: PricingPhaseResult | null) => setOp({ lastPricing: p });
  const setQuota = (q: ObservedQuota | null) => setOp({ quota: q });
  const [lookupOpen, setLookupOpen] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  // Shared by both LinkDetective entry points (Refresh + the Look up dialog)
  // — off by default so neither one automatically re-spends quota on a
  // domain already in the database, whatever its source.
  const [forceRecheck, setForceRecheck] = React.useState(false);
  // The rows actually on screen, after the table's own search and column
  // filters — what "Refresh filtered" means. Null until the table first reports.
  const [visibleRows, setVisibleRows] = React.useState<LinkVendor[] | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const ahrefsFilesInputRef = React.useRef<HTMLInputElement>(null);
  const refDomainsInputRef = React.useRef<HTMLInputElement>(null);

  /**
   * The vendor rows, frozen for the duration of a bulk run.
   *
   * A whole-table live query re-runs on every commit, and a 25k import commits
   * ~275 times while the table grows 14,643 → ~39,600 rows. Each re-run is a full
   * ~14MB structured-clone read followed by five O(n) passes (tag matching, tag
   * counts, untagged count, tab counts, the row set) and a re-render — minutes of
   * cumulative main-thread work inside a run whose progress panel is the only
   * thing the user is watching. Outside a run it was the same full read for
   * every single star or reject click; useVendorRows patches just the rows a
   * write touched instead.
   *
   * The table showing pre-run contents during a run is the honest reading — the
   * panel above it is what's live — and unfreezing picks everything up.
   */
  const liveRows = useVendorRows(importing);
  const all = React.useMemo(() => liveRows ?? [], [liveRows]);

  /**
   * Identity of whatever the confirm dialog is currently describing. Stable
   * across re-renders of the same source (so typing a tag doesn't remount and
   * clear the acknowledgement), different for a different file or queue.
   */
  const confirmKey = pending
    ? `file:${pending.file.name}:${pending.file.size}:${pending.file.lastModified}`
    : directQueue
      ? `${directQueue.kind}:${directQueue.label}:${directQueue.domains.length}`
      : "none";

  // Resolve the sidebar's vendor LIVE, and straight from the database rather
  // than from `all` — which is frozen for the whole of a run. Resolved from the
  // frozen set, every sheet edit made mid-run started from the snapshot: add a
  // tag, add another, and the first was gone; add a contact to a vendor the run
  // had just priced, and LinkDetective's paid seller contacts were wiped.
  // `null` means "no such row"; undefined only means the read hasn't landed.
  const liveSelected = useLiveQuery(
    async () => (selectedId ? ((await db.linkVendor.get(selectedId)) ?? null) : null),
    [selectedId],
  );
  const selected = React.useMemo(
    () =>
      liveSelected !== undefined ? liveSelected : selectedId ? (all.find((v) => v.id === selectedId) ?? null) : null,
    [liveSelected, all, selectedId],
  );

  React.useEffect(() => {
    // The tag filter persists alongside search/tab. `filters` lives in
    // viewState, which syncTables() already excludes — so it stays per-browser,
    // which is correct for a view cursor.
    setFilter("marketplace", { search, tab, tags: tagFilter.tags, untagged: tagFilter.untagged });
  }, [search, tab, tagFilter, setFilter]);

  /**
   * Rows matching the tag filter — the set EVERYTHING downstream is computed
   * over (pill counts included), so a pill can never advertise a count that
   * clicking it won't show.
   */
  const tagMatched = React.useMemo(() => {
    if (!tagFilterActive(tagFilter)) return all;
    return all.filter(
      (v) =>
        (tagFilter.tags.length > 0 && matchesAnyTag(v, tagFilter.tags)) ||
        (tagFilter.untagged && vendorIsUntagged(v)),
    );
  }, [all, tagFilter]);

  const tagOptions = React.useMemo(() => tagCounts(all), [all]);
  const tagSuggestions = React.useMemo(() => tagOptions.map((o) => o.tag), [tagOptions]);
  const untaggedCount = React.useMemo(() => all.reduce((n, v) => n + (vendorIsUntagged(v) ? 1 : 0), 0), [all]);

  // One pass for every pill's count, over the TAG-FILTERED set. All is the sum
  // of the five status counts, and All + needsData is every row matching the
  // tag filter — see the TABS comment.
  const tabCounts = React.useMemo(() => {
    const counts: Record<MarketplaceTab, number> = {
      all: 0,
      available: 0,
      shortlisted: 0,
      contacted: 0,
      purchased: 0,
      rejected: 0,
      needsData: 0,
    };
    for (const v of tagMatched) {
      // Rejected is checked FIRST and short-circuits both other buckets: a
      // rejected vendor is not in the research queue (there is nothing left to
      // research) and not in All (All is the working set). It counts only
      // under its own pill. See vendorIsRejected for why the verdict hides the
      // row everywhere else.
      if (vendorIsRejected(v)) {
        counts.rejected += 1;
        continue;
      }
      if (vendorInResearchQueue(v)) {
        counts.needsData += 1;
        continue;
      }
      counts.all += 1;
      // A row with a status outside VendorStatus (corrupt/older data) still
      // counts under All and still renders there — it just has no status pill.
      if (v.status in counts) counts[v.status] += 1;
    }
    return counts;
  }, [tagMatched]);

  /**
   * Rows held on screen for the rest of this tab visit even though their
   * status no longer matches the tab.
   *
   * Toggling a star necessarily moves a vendor between tabs, and in a
   * VIRTUALIZED list a row leaving mid-triage is actively dangerous: every row
   * below slides up 44px under a stationary cursor, so the next click at the
   * same screen position hits a vendor the user never evaluated and writes a
   * status onto it — silently, because the star deliberately doesn't open the
   * sheet, and the counts move by one either way. Held rows keep the list
   * still: the toggled row stays exactly where it was with its star and Status
   * badge updated in place, so the next click lands where the user aimed.
   *
   * Nothing is faked — a held row's status IS what the badge says, and the
   * counts already reflect it. The holds are dropped when the tab changes, so
   * the tab settles to its true contents the moment the user leaves and comes
   * back.
   *
   * Limit worth knowing: this holds a row in the LIST, not at a fixed pixel.
   * Sorting by the star or Status column sorts on the very value a toggle
   * changes, so under those two sorts a toggled row still moves (to the top,
   * for an asc star sort — which is that sort's whole point). Under any other
   * sort — traffic, DR, price, the actual triage workflow — the row does not
   * move at all.
   */
  const [heldIds, setHeldIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const keepRowVisible = React.useCallback((id: string) => {
    setHeldIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  React.useEffect(() => {
    setHeldIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, [tab]);

  // "Needs data" is its own bucket: All/Available/Shortlisted/etc. only ever
  // show vendors that AREN'T in it (see vendorInResearchQueue for the gate —
  // no pricing AND untriaged), so those tabs read as "vendors I've either got
  // a price for or have made a call on," and the needsData tab is the one
  // place the untouched no-pricing rows live.
  //
  // These two branches are exact complements, which is the invariant that
  // matters most here: every vendor is in the queue or out of it, an out-of-
  // queue vendor is always in "All" AND in exactly one status tab, so no
  // vendor can ever be invisible under every tab.
  //
  // Filtering `all` in place (rather than concatenating held rows on the end)
  // is what keeps a held row in its original position instead of teleporting
  // it to the bottom of the list.
  //
  // The tag filter is applied UPSTREAM of this (see tagMatched) rather than
  // folded into inTab, so it composes with tabs + Needs data automatically, and
  // — because DataTable receives the result — with search, column filters, and
  // Export too, with no extra wiring. Held rows bypass it, which is correct: a
  // row you just acted on stays put even if the act moved it out of the filter.
  const data = React.useMemo(() => {
    const inTab = (v: LinkVendor) => {
      // Rejected first, and it wins over everything: the whole point of the
      // verdict is that a ruled-out site never reappears in a working view to
      // be judged again after the next import. So it shows in the Rejected tab
      // and in NO other — not All, not its old status tab, and not the
      // Needs-data queue even with no price on file.
      if (vendorIsRejected(v)) return tab === "rejected";
      if (tab === "rejected") return false;
      if (tab === "needsData") return vendorInResearchQueue(v);
      if (vendorInResearchQueue(v)) return false;
      return tab === "all" || v.status === tab;
    };
    const base = tagMatched.filter((v) => inTab(v) || heldIds.has(v.id));
    if (heldIds.size === 0) return base;
    // A held row filtered out by the TAG filter isn't in tagMatched at all, so
    // it has to be re-admitted — in `all`'s order, to keep it in place.
    const kept = new Set(base.map((v) => v.id));
    return all.filter((v) => kept.has(v.id) || heldIds.has(v.id));
  }, [all, tagMatched, tab, heldIds]);

  // Any operation running blocks starting another — the old independent
  // importing/refreshing/dialog-busy flags let a second operation resolve
  // in between a first one's start and finish, clobbering its message while
  // leaving its (unrelated) not-found list behind. One shared flag closes
  // that window rather than patching each result handler individually.
  const busy = importing || refreshing;

  // --- unified ref-domains import ------------------------------------------

  /**
   * The plan, recomputed from the CURRENT dialog options. Recomputing rather
   * than caching is what makes the dialog's number trustworthy: tick "skip
   * pricing" or "also re-ask", and the cost shown is this plan's cost, and it's
   * this exact plan object that gets handed to the runner.
   */
  const plan: ImportPlan | null = React.useMemo(() => {
    if (directQueue) {
      // No CSV rows — the queue IS the plan. Bucket lists stay empty; the dialog
      // switches to directMode and shows only the cost.
      //
      // `skipPricing` deliberately does NOT apply here: for these three paths the
      // lookup is the entire operation, so a zero-cost variant is just "don't run
      // it", which Cancel already does. Letting the overdraw guard tick it on
      // made Run a silent no-op that reported "0 added, 0 updated… nothing
      // spent" — nothing failed and nothing happened.
      return {
        bucketPricedExisting: [],
        bucketUnpricedNeverAsked: [],
        bucketUnpricedAlreadyAsked: [],
        bucketNew: [],
        // Direct queues come from planVendorRefresh (or a previous run's
        // failures), which already left rejected vendors out — so there's
        // nothing to bucket here.
        bucketRejected: [],
        pricingQueue: directQueue.domains,
        metricsDomains: [],
        unusableRows: 0,
        duplicateRows: 0,
        totalRows: directQueue.domains.length,
        newRowCount: 0,
        upstreamCalls: Math.ceil(directQueue.domains.length / PRICING_CHUNK_SIZE),
      };
    }
    // No plan until the vendor rows have actually loaded: classified against
    // the empty list a first render holds, every row of the file reads as NEW —
    // priced and rejected vendors included — and Run would price the lot.
    if (!pending || liveRows === undefined) return null;
    return classifyImport(pending.parsed.rows, all, confirmValues, {
      unusableRows: pending.parsed.unusableRows,
      duplicateRows: pending.parsed.duplicateRows,
      totalRows: pending.parsed.totalRows,
    });
  }, [pending, directQueue, all, liveRows, confirmValues]);

  /** On drop: parse and classify only. Nothing is written until the dialog is accepted. */
  async function onRefDomainsFile(file: File) {
    setResult(null);
    setLastPricing(null);
    try {
      const parsed = parseRefDomainsCsv(await readCsvFile(file), file.name);
      if (parsed.rows.length === 0) {
        setResult({
          msg: `"${file.name}" had no usable domain rows (${parsed.totalRows} row(s) read, ${parsed.unusableRows} unusable). Nothing imported.`,
          notFound: [],
        });
        return;
      }
      setDirectQueue(null);
      setConfirmValues({ tags: [], skipPricing: false, includeAlreadyAsked: false });
      setPending({ file, parsed });
    } catch (err) {
      setResult({ msg: err instanceof Error ? err.message : String(err), notFound: [] });
    }
  }

  function closeConfirm() {
    // Cancel does nothing at all — no partial import, no row touched.
    setPending(null);
    setDirectQueue(null);
  }

  async function onRunImport() {
    if (!plan) return;
    const queue = directQueue;
    const filename = pending?.file.name ?? queue?.label ?? "linkdetective";
    const rows = pending?.parsed.rows ?? [];
    const targetDomain = pending?.parsed.targetDomain;
    const scannedAt = pending?.parsed.scannedAt;
    const tags = confirmValues.tags;

    setPending(null);
    setDirectQueue(null);
    setImporting(true);
    setActiveImport("refDomains");
    setStopping(false);
    setLastPricing(null);
    setProgress(
      queue ? { phase: "pricing", chunksDone: 0, chunksTotal: plan.upstreamCalls } : { phase: "metrics", metricsWritten: 0, metricsTotal: rows.length },
    );
    try {
      // Refresh / Look up / a retry have no file and no metrics phase, so they go
      // straight to the pricing runner — same chunking, same checkpoints, same
      // resume. A retry carries its source run's DR/Traffic precedence and tags:
      // it used to go through startImport without them, so retrying a Refresh's
      // failures quietly switched precedence halfway through the same queue.
      if (queue) {
        const pricing = await startVendorRefresh({
          label: queue.label,
          queue: queue.domains,
          onProgress: setProgress,
          incomingMetricsWin: queue.incomingMetricsWin,
          tags: queue.tags,
        });
        setLastPricing(pricing);
        setResult({
          msg:
            describePricing(pricing) +
            (queue.skipped
              ? ` ${fmtInt(queue.skipped)} domain(s) already priced, already answered or rejected were left out and cost nothing.`
              : ""),
          notFound: [],
        });
      } else {
        const res = await startImport({
          filename,
          targetDomain,
          scannedAt,
          rows,
          plan,
          tags,
          onProgress: setProgress,
        });
        setLastPricing(res.pricing ?? null);
        setResult({ msg: describeRun(filename, res.metrics, res.pricing, tags), notFound: [] });
      }
    } catch (err) {
      setResult({ msg: `Import failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
    } finally {
      // Always, on every exit path: the observed quota was just updated by every
      // chunk that succeeded, and a figure the dialog shows as current while an
      // 11k run has invalidated it is how someone approves a spend they can't
      // cover. A resumable record may also have been left behind — surface it
      // rather than leaving the user wondering whether their quota bought
      // anything.
      setQuota(getObservedQuota());
      setResumable(await findResumableRun());
      setImporting(false);
      setActiveImport(null);
      setProgress(null);
      setStopping(false);
    }
  }

  async function onResumeRun() {
    if (!resumable) return;
    const run = resumable.run;
    setResumable(null);
    setImporting(true);
    setActiveImport("refDomains");
    setStopping(false);
    setResult(null);
    setLastPricing(null);
    // Seeded from the RECORD, not from zero. "batch 0/0 · 0 priced" on a resume
    // reads as "the previous session's work is gone" on exactly the screen where
    // that fear is most expensive.
    setProgress({
      phase: "pricing",
      runId: run.id,
      chunksDone: Math.ceil(run.cursor / PRICING_CHUNK_SIZE),
      chunksTotal: Math.ceil(run.pricingQueue.length / PRICING_CHUNK_SIZE),
      domainsAttempted: run.cursor,
      domainsDelivered: run.deliveredCount ?? 0,
      priced: run.pricedCount,
      noPricing: run.noPricingCount,
      failedChunks: run.failed.length,
      elapsedMs: 0,
    });
    try {
      const pricing = await resumePricingRun(run.id, setProgress);
      setLastPricing(pricing);
      setResult({ msg: describePricing(pricing), notFound: [] });
    } catch (err) {
      setResult({ msg: `Resume failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
    } finally {
      setQuota(getObservedQuota());
      setResumable(await findResumableRun());
      setImporting(false);
      setActiveImport(null);
      setProgress(null);
      setStopping(false);
    }
  }

  /**
   * On mount, OFFER a resume if one exists — never start one. Auto-resuming
   * would spend quota with nobody saying yes, which is the one thing this
   * feature must never do. Read-only, so StrictMode's double-invoked effect is
   * harmless.
   */
  React.useEffect(() => {
    // A run this tab is still executing (the view was left and re-entered)
    // reports its own resting state when it ends; reading it now would find its
    // live record and call it "active in another tab".
    if (opState.importing || isPricingRunActiveHere()) return;
    let alive = true;
    void findResumableRun().then((r) => {
      if (alive) setOp({ resumable: r });
    });
    return () => {
      alive = false;
    };
  }, []);

  /**
   * Switching views mid-run is safe now — the run carries on and this page picks
   * it back up (see OpState) — but it is still worth one question, because the
   * progress panel and its Stop button go out of sight with the page.
   */
  React.useEffect(() => {
    if (!importing) return;
    return registerNavGuard(() =>
      window.confirm(
        "An import is still running. It keeps going if you leave this page, and its progress (and Stop button) are here when you come back. Leave anyway?",
      ),
    );
  }, [importing, registerNavGuard]);

  /**
   * Price-sheet import. Takes File[] rather than the input event so the
   * toolbar's file picker and the drag-and-drop overlay run the exact same
   * code — a second copy of this logic for the drop path is how the two
   * entry points would quietly grow different behaviour.
   *
   * Multiple sheets are imported sequentially (not in parallel): the importer
   * is upsert-by-domain, so overlapping sheets are safe, but concurrent runs
   * would interleave their read-modify-write on the same rows.
   */
  async function onImportPriceSheets(files: File[]) {
    if (files.length === 0) return;
    setImporting(true);
    setActiveImport("csv");
    setResult(null);
    try {
      let added = 0;
      let updated = 0;
      let skipped = 0;
      for (const file of files) {
        const res = await importVendorCsv(file);
        added += res.added;
        updated += res.updated;
        skipped += res.skipped;
      }
      setResult({
        msg:
          (files.length > 1 ? `${files.length} sheet(s) — ` : "") +
          `${added} added, ${updated} updated${skipped ? `, ${skipped} row(s) skipped (no domain)` : ""}.`,
        notFound: [],
      });
    } catch (err) {
      setResult({ msg: `Import failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
    } finally {
      setImporting(false);
      setActiveImport(null);
    }
  }

  /**
   * One combined entry point for any Ahrefs export(s) — select as many files
   * at once as you want. Every file gets BOTH treatments attempted
   * independently (see importAhrefsFiles.ts): its FILENAME'S target domain
   * gets a backlink-scan date logged, and its CONTENT, if it's shaped like a
   * multi-domain metrics sheet, gets its rows' DR/Traffic imported — a
   * single per-target "referring domains" export genuinely carries both.
   * Reuses `importing` (not a new flag), same busy gate as the CSV import.
   * Takes File[] rather than the input event so the toolbar picker and the
   * drag-and-drop overlay share this one implementation.
   */
  async function onImportAhrefsFiles(files: File[]) {
    if (files.length === 0) return;
    setImporting(true);
    setActiveImport("ahrefsFiles");
    setResult(null);
    try {
      const res = await importAhrefsFiles(files);
      setResult({
        msg:
          `${res.totalFiles} file(s) processed — ${res.scanLogUpdated} backlink-scan date(s) logged` +
          (res.metricsFilesRecognized
            ? `, ${res.metricsFilesRecognized} file(s) had metrics content — ${res.metricsUpdated} vendor(s) got DR/Traffic updated` +
              // Imported numbers are shared with the Backlinks module but never
              // count as a check, so this is worth naming rather than implying.
              (res.metricRowsLogged
                ? ` (${fmtInt(res.metricRowsLogged)} shared with Backlinks as imported values — they don't count as an Ahrefs check)`
                : "")
            : "") +
          (res.notInMarketplace.length
            ? `, ${res.notInMarketplace.length} domain(s) recognized but not in your marketplace — not added`
            : "") +
          (res.unrecognized.length ? `, ${res.unrecognized.length} file(s) not recognized as Ahrefs exports` : "") +
          ".",
        notFound: res.notInMarketplace,
        notFoundLabel: "recognized but not in your marketplace — not added",
        matched: res.matchedDomains,
        matchedLabel: "recognized and processed",
      });
    } catch (err) {
      setResult({ msg: `Import failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
    } finally {
      setImporting(false);
      setActiveImport(null);
    }
  }

  /**
   * Open the confirm dialog for a live LinkDetective queue — the shared
   * pre-flight for "Refresh from LinkDetective" and "Look up domains".
   *
   * Neither used to have one. Refresh on the Needs-data tab with "Force
   * re-check" on is 11,834 domains; it showed no cost, asked for no
   * acknowledgement, and spent the lot on one click. Now it is the same gate,
   * the same arithmetic, and the same runner as a 25,000-row file import.
   */
  async function openLiveLookupConfirm(kind: "refresh" | "lookup", domains: string[], label: string) {
    setResult(null);
    setLastPricing(null);
    try {
      const { queue, skipped, requested, rejected, notDomains } = await planVendorRefresh(domains, {
        force: forceRecheck,
      });
      // What was pasted but isn't a domain is said out loud, not silently
      // dropped — and never sent (each one used to be billed and saved as a row).
      const junk = notDomains.length
        ? { notFound: notDomains, notFoundLabel: "weren't domain-shaped and were left out — nothing was sent for them" }
        : { notFound: [] };
      if (requested === 0) {
        setResult({ msg: "No domain-shaped values in that list — nothing to look up.", ...junk });
        return;
      }
      if (queue.length === 0) {
        // Says so rather than opening a dialog that costs nothing: an unforced
        // run over entirely already-answered domains genuinely has nothing to do.
        setResult({
          msg:
            `Nothing to check — all ${fmtInt(skipped)} domain(s) are already priced, already answered by LinkDetective, or rejected.` +
            (skipped > rejected ? ` Tick "Force re-check" to ask LinkDetective about the priced and answered ones again.` : ""),
          ...junk,
        });
        return;
      }
      if (notDomains.length) setResult({ msg: "", ...junk });
      setPending(null);
      setConfirmValues({ tags: [], skipPricing: false, includeAlreadyAsked: false });
      setDirectQueue({ kind, domains: queue, label, skipped });
    } catch (err) {
      setResult({ msg: err instanceof Error ? err.message : String(err), notFound: [] });
    }
  }

  /**
   * Refreshes exactly what the table currently shows — tab, tag filter, search
   * box and column filters all applied — so narrowing the view first is how
   * the agency controls how much LinkDetective quota one refresh spends. It
   * used to send the whole tab whatever the search box said, while its label
   * promised "filtered". Without forceRecheck it only calls the API for vendors
   * LinkDetective has never been asked about; priced, already-answered and
   * rejected ones are skipped.
   */
  async function onRefreshFromLinkDetective() {
    const shown = visibleRows ?? data;
    if (shown.length === 0) return;
    setRefreshing(true);
    try {
      await openLiveLookupConfirm(
        "refresh",
        shown.map((v) => v.domain),
        `Refresh from LinkDetective${tab !== "all" ? ` (${tab})` : ""}${shown.length < data.length ? " — filtered" : ""}`,
      );
    } finally {
      setRefreshing(false);
    }
  }

  return (
    // Both stars (table cell + sheet header) get the row-hold callback through
    // here, so neither one can drop a row out from under the cursor mid-triage.
    <KeepRowVisibleProvider value={keepRowVisible}>
    {/* Renders nothing until files are dragged over the window. ONE target now
        (see ImportDropZone.tsx's header for why unification became safe); the
        toolbar pickers below stay exactly as they were. */}
    <ImportDropOverlay
      onRefDomainsFile={(file) => void onRefDomainsFile(file)}
      onRejected={(msg) => setResult({ msg, notFound: [] })}
      busy={busy}
    />
    <div className={fillViewClass}>
      {/* The standard page header, like every other page. The title stood alone
          here once the standing description and the drag tip were cut (they cost
          ~9 lines above the fold); one line of subtitle is what the other pages
          carry, and the drag tip still lives on the importer itself. The three
          importers are one menu: seven buttons in a row wrapped the header onto
          three lines on anything but a very wide screen. */}
      <PageHeader
        title="Link Marketplace"
        subtitle="Link vendors, prices and metrics, shared by every client."
        actions={
          <>
            <Button variant="outline" size="icon" title="Verify settings" aria-label="Verify settings" onClick={() => setSettingsOpen(true)}>
              <ShieldCheck className="h-4 w-4" />
            </Button>
            {/* The ref-domains importer's KEYBOARD path. It was drag-and-drop
                only, which put the confirm dialog, the bucket plan, the tags, the
                pricing run and the whole resume mechanism behind an OS drag
                gesture — unreachable by keyboard, screen reader, or switch control
                (WCAG 2.1.1 / 2.5.7). The drop overlay is the shortcut, not the only
                door; the menu below opens these same inputs. */}
              <input
                ref={refDomainsInputRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = ""; // allow re-selecting the same file later
                  if (file) void onRefDomainsFile(file);
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = ""; // allow re-selecting the same file later
                  void onImportPriceSheets(files);
                }}
              />
              <input
                ref={ahrefsFilesInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = ""; // allow re-selecting the same files later
                  void onImportAhrefsFiles(files);
                }}
              />
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="outline" disabled={busy}>
                  {activeImport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {activeImport ? "Importing…" : "Import"}
                  <ChevronDown className="h-4 w-4 opacity-60" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 w-80 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
                >
                  <ImportMenuItem
                    icon={FileUp}
                    label="Referring domains (Ahrefs CSV)"
                    hint="Or drop one anywhere on this page. Either way you see exactly what it would add, update and spend before anything is written."
                    onSelect={() => refDomainsInputRef.current?.click()}
                  />
                  <ImportMenuItem
                    icon={Upload}
                    label="Price sheets (CSV)"
                    hint="A seller's list of domains, prices and contacts. Several files at once is fine."
                    onSelect={() => fileInputRef.current?.click()}
                  />
                  <ImportMenuItem
                    icon={FileSpreadsheet}
                    label="Ahrefs data for your vendors"
                    hint="Any Ahrefs export: its DR/Traffic and its filename's target domain (for backlink-scan logging) are used, whichever apply. Never adds new vendors."
                    onSelect={() => ahrefsFilesInputRef.current?.click()}
                  />
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            <Button variant="outline" onClick={() => setLookupOpen(true)} disabled={busy}>
              <Search className="h-4 w-4" /> Look up domains
            </Button>
            <Button
              variant="outline"
              onClick={() => void onRefreshFromLinkDetective()}
              disabled={busy || (visibleRows ?? data).length === 0}
              title={
                forceRecheck
                  ? "Re-check every vendor shown below against LinkDetective (search and filters applied), spending quota even on ones already priced or answered. Rejected vendors are never re-priced."
                  : "Check the vendors shown below (search and filters applied) that LinkDetective has never been asked about — priced, already-answered and rejected ones are skipped to save quota"
              }
            >
              {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {refreshing
                ? "Refreshing…"
                : `Refresh${tab !== "all" || (visibleRows != null && visibleRows.length < data.length) ? " filtered" : ""} from LinkDetective`}
            </Button>
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" /> Add vendor
            </Button>
          </>
        }
      />

      <label className="flex w-fit items-center gap-2 text-xs text-muted-foreground" title="Applies to both 'Look up domains' and 'Refresh from LinkDetective'">
        <input
          type="checkbox"
          checked={forceRecheck}
          onChange={(e) => setForceRecheck(e.target.checked)}
          className="h-3.5 w-3.5 rounded border-input"
        />
        Force re-check — also spend quota on domains already priced or already answered
      </label>

      {/* Progress, resume offer, and failure report all live in the existing
          result-banner area — the app has no toast system and this isn't the
          place to invent one. */}
      {progress && (
        <ImportProgressPanel
          progress={progress}
          stopping={stopping}
          onStopAfterBatch={() => {
            setStopping(true);
            requestCancel();
          }}
        />
      )}
      {!progress && resumable && (
        <ResumeRunBanner
          resumable={resumable}
          busy={busy}
          onResume={() => void onResumeRun()}
          onDiscard={() => {
            const id = resumable.run.id;
            setResumable(null);
            void discardRun(id);
          }}
        />
      )}
      {/* role="alert" rather than a bare div: this is where a 40-minute run's
          completion report lands — quota spent, rows written, cancellation,
          abort reason — and it appears at the exact moment setProgress(null)
          tears the progress panel out of the DOM. A live region is only
          announced when its CONTENT changes, never on insertion; an alert is
          announced on insertion, which is the only thing that works here. */}
      {result?.msg && (
        <div role="alert" className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {result.msg}
        </div>
      )}
      {!progress && lastPricing && lastPricing.failed.length > 0 && (
        <RunFailureSummary
          failures={lastPricing.failed}
          busy={busy}
          onRetry={
            lastPricing.failedDomains.length > 0
              ? () => {
                  // Straight back through the confirm dialog: a retry spends
                  // quota like any other run and gets gated like one.
                  setPending(null);
                  setConfirmValues({ tags: [], skipPricing: false, includeAlreadyAsked: false });
                  setDirectQueue({
                    kind: "retry",
                    domains: lastPricing.failedDomains,
                    label: `retry-${new Date().toISOString().slice(0, 10)}`,
                    skipped: 0,
                    incomingMetricsWin: lastPricing.incomingMetricsWin,
                    tags: lastPricing.tags,
                  });
                }
              : undefined
          }
        />
      )}
      {result?.matched && (
        <DomainListBanner
          domains={result.matched}
          label={result.matchedLabel}
          tone="success"
          downloadName="ranklens-matched"
        />
      )}
      <DomainListBanner domains={result?.notFound ?? []} label={result?.notFoundLabel} downloadName="ranklens-not-found" />

      <div className="flex flex-wrap items-center gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            title={t.title}
            className={
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
              (tab === t.key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground")
            }
          >
            {t.label} ({fmtInt(tabCounts[t.key])})
          </button>
        ))}
        <button
          type="button"
          onClick={() => setTab("needsData")}
          title="Your to-research queue: no price on file AND you haven't triaged it yet, even if DR/traffic is already known. Shortlisting one — or moving it to any other status — takes it out of here and into that status's tab, price or no price; watch this count and that tab's count move together."
          className={
            "ml-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
            (tab === "needsData"
              ? "border-amber-400 bg-amber-100 text-amber-800"
              : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100")
          }
        >
          Needs data ({fmtInt(tabCounts.needsData)})
        </button>
        {/* On the status row rather than a row of its own beneath it: one
            filter bar, the way every other table's filters sit together. */}
        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
        <TagFilterBar
          value={tagFilter}
          onChange={setTagFilter}
          options={tagOptions}
          untaggedCount={untaggedCount}
          matched={tagMatched.length}
          total={all.length}
        />
      </div>

      <div className="min-h-0 flex-1">
        <DataTable<LinkVendor>
          data={data}
          columns={vendorColumns}
          getRowId={(v) => v.id}
          searchText={(v) => `${v.domain} ${v.notes ?? ""}`}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search vendors by domain or notes…"
          exportName="ranklens-link-marketplace"
          totalCount={all.length}
          onRowClick={(v) => {
            setSelectedId(v.id);
            setSheetOpen(true);
          }}
          onVisibleRowsChange={setVisibleRows}
        />
      </div>

      <VendorDetailSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        vendor={selected}
        tagSuggestions={tagSuggestions}
      />
      {plan && (
        <ImportConfirmDialog
          // Remounts when the SOURCE changes, which is what re-arms both
          // one-shot guards inside it. Dropping a second file replaces `pending`
          // in place, so the dialog never unmounted: `forcedOnce` stayed true and
          // the 25,000-domain file inherited the 400-domain file's already-spent
          // overdraw protection, while a coincidentally equal cost also carried
          // the acknowledgement across.
          key={confirmKey}
          open
          onOpenChange={(v) => !v && closeConfirm()}
          filename={pending?.file.name ?? directQueue?.label ?? "domains"}
          targetDomain={pending?.parsed.targetDomain}
          plan={plan}
          values={confirmValues}
          onValuesChange={setConfirmValues}
          quota={quota}
          existingVendorCount={all.length}
          tagSuggestions={tagSuggestions}
          busy={busy}
          onRun={() => void onRunImport()}
          directKind={directQueue?.kind}
          skippedAlreadyKnown={directQueue?.skipped ?? 0}
        />
      )}
      <LookupDomainsDialog
        open={lookupOpen}
        onOpenChange={setLookupOpen}
        onSubmit={(domains) => void openLiveLookupConfirm("lookup", domains, "Look up domains")}
        force={forceRecheck}
        onForceChange={setForceRecheck}
      />
      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
      <AddVendorDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={(id) => {
          setSelectedId(id);
          setSheetOpen(true);
        }}
      />
    </div>
    </KeepRowVisibleProvider>
  );
}
