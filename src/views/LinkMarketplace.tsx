// ---------------------------------------------------------------------------
// Link Marketplace — a GLOBAL vendor directory shared across every client
// (see lib/marketplace/types.ts for why this is deliberately not
// project-scoped). Import a price sheet (LinkDetective-style CSV), track
// pricing/contacts/status per domain, and check live DR/traffic via Ahrefs
// on demand. Lives in the same app shell as everything else, in its own
// sidebar group below a divider — "not entirely separate."
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Upload, Plus, Store, Search, RefreshCw, Loader2, ShieldCheck, ChevronRight, ChevronDown, X, FileSpreadsheet } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorInResearchQueue } from "@/lib/marketplace/types";
import { importVendorCsv } from "@/lib/marketplace/importCsv";
import { importAhrefsFiles } from "@/lib/marketplace/importAhrefsFiles";
import { upsertVendorsFromLinkDetective, type LinkDetectiveQuota } from "@/lib/marketplace/linkDetective";
import { downloadCsv, copyToClipboard } from "@/lib/export";
import { fmtInt } from "@/lib/utils";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { vendorColumns } from "@/views/marketplace/columns";
import { KeepRowVisibleProvider } from "@/views/marketplace/VendorStar";
import { ImportDropOverlay } from "@/views/marketplace/ImportDropZone";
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
 * vendor in the database, and All is exactly the sum of the five status pills.
 * A star click therefore SHOWS itself — one leaves Available, one arrives in
 * Shortlisted — which is the answer to "the row changed, where did it go?" in
 * an app with no toast system.
 */
type MarketplaceTab = VendorStatus | "all" | "needsData";

const TABS: Array<{ key: MarketplaceTab; label: string; title: string }> = [
  {
    key: "all",
    label: "All",
    title:
      "Every vendor you've either got a price for or already made a call on. Untriaged vendors with no price aren't hidden — they're the 'Needs data' pill's count, and the two together are the whole database.",
  },
  { key: "available", label: VENDOR_STATUS_LABEL.available, title: "Priced, and you haven't made a call on it yet. (No price and untriaged? That's 'Needs data'.)" },
  { key: "shortlisted", label: VENDOR_STATUS_LABEL.shortlisted, title: "Starred — the ones you want to reach out about, price or no price." },
  { key: "contacted", label: VENDOR_STATUS_LABEL.contacted, title: "You've reached out. The row star goes inert here so a stray click can't knock it back to Shortlisted." },
  { key: "purchased", label: VENDOR_STATUS_LABEL.purchased, title: "Bought. The row star goes inert here so a stray click can't knock it back to Shortlisted." },
  { key: "rejected", label: VENDOR_STATUS_LABEL.rejected, title: "Ruled out. The row star goes inert here so a stray click can't knock it back to Shortlisted." },
];

function AddVendorDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (v: boolean) => void; onAdded: (id: string) => void }) {
  const [domain, setDomain] = React.useState("");
  const [error, setError] = React.useState("");

  async function onAdd() {
    const clean = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (!clean) {
      setError("Enter a domain.");
      return;
    }
    const existing = await db.linkVendor.where("domain").equals(clean).first();
    if (existing) {
      onOpenChange(false);
      onAdded(existing.id);
      setDomain("");
      return;
    }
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
    setDomain("");
    setError("");
    onOpenChange(false);
    onAdded(vendor.id);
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

function formatQuota(q: LinkDetectiveQuota | null): string {
  if (!q) return "";
  return ` LinkDetective quota: ${q.used}/${q.limit} used this ${q.period} (${q.remaining} left).`;
}

/** LinkDetective's own docs define `truncated` as "this response is incomplete" — never fold that into a plain success message, always call it out separately. */
function truncatedWarning(truncated: boolean): string {
  return truncated ? " ⚠️ LinkDetective marked this response truncated — not everything you asked for was returned; try a smaller batch." : "";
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
  onDone,
  force,
  onForceChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: (msg: string, notFound: string[]) => void;
  force: boolean;
  onForceChange: (v: boolean) => void;
}) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (open) {
      setText("");
      setError("");
    }
  }, [open]);

  async function onLookup() {
    const domains = text
      .split(/[\s,]+/)
      .map((d) => d.trim())
      .filter(Boolean);
    if (domains.length === 0) {
      setError("Paste at least one domain.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await upsertVendorsFromLinkDetective(domains, { force });
      onOpenChange(false);
      onDone(
        `${res.added} added, ${res.updated} updated` +
          (res.noData ? ` (${res.noData} with no LinkDetective pricing — see below)` : "") +
          (res.skipped ? `, ${res.skipped} already known — skipped` : "") +
          `.${formatQuota(res.quota)}${truncatedWarning(res.truncated)}`,
        res.notFound,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Look up domains on LinkDetective</DialogTitle>
          <DialogDescription>
            One domain per line (or comma-separated). New domains are added to the marketplace; ones already
            here are skipped to save quota unless "Force re-check" is on below.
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
          Force re-check — also spend quota on domains already in the marketplace
        </label>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void onLookup()} disabled={busy || !text.trim()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            {busy ? "Looking up…" : "Look up"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LinkMarketplace() {
  const { filters, setFilter } = useAppState();
  const saved = (filters.marketplace as { search?: string; tab?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [tab, setTab] = React.useState<MarketplaceTab>((saved.tab as MarketplaceTab) ?? "all");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  // One atomic object, not two separate setState calls — a message and its
  // not-found list must never be settable independently (that's exactly how
  // one operation's result clobbered another's list in review: message from
  // op A landing over a stale list from op B). Every write below sets both
  // fields together, always.
  // `notFoundLabel`/`matched`/`matchedLabel` ride along on the same atomic
  // object so the one shared pair of banners below can show the right copy
  // for whichever operation produced this result — `notFoundLabel` defaults
  // to the LinkDetective-lookup wording so that call site is untouched;
  // `matched` is undefined for ops that don't have a positive list to show.
  const [result, setResult] = React.useState<{
    msg: string;
    notFound: string[];
    notFoundLabel?: string;
    matched?: string[];
    matchedLabel?: string;
  } | null>(null);
  const [importing, setImporting] = React.useState(false);
  // Which import is behind the shared `importing` busy flag, purely for
  // button LABEL text — CSV import and Ahrefs import both gate on
  // `importing` (see busy below) so the OTHER button also disables during
  // either, but reusing that one boolean for both labels made them read
  // "Importing…" simultaneously with no way to tell which is actually
  // running. This tracks that without adding a second busy flag.
  const [activeImport, setActiveImport] = React.useState<"csv" | "ahrefsFiles" | null>(null);
  const [lookupOpen, setLookupOpen] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  // Shared by both LinkDetective entry points (Refresh + the Look up dialog)
  // — off by default so neither one automatically re-spends quota on a
  // domain already in the database, whatever its source.
  const [forceRecheck, setForceRecheck] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const ahrefsFilesInputRef = React.useRef<HTMLInputElement>(null);

  const all = useLiveQuery(() => db.linkVendor.toArray(), []) ?? [];

  // Resolve the sidebar's vendor LIVE — a stale snapshot captured at click
  // time would freeze it while a live DR/traffic check writes fresh data.
  const selected = React.useMemo(() => (selectedId ? (all.find((v) => v.id === selectedId) ?? null) : null), [all, selectedId]);

  React.useEffect(() => {
    setFilter("marketplace", { search, tab });
  }, [search, tab, setFilter]);

  // One pass for every pill's count. All is the sum of the five status counts,
  // and All + needsData is every row in the database — see the TABS comment.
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
    for (const v of all) {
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
  }, [all]);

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
  const data = React.useMemo(() => {
    const inTab = (v: LinkVendor) => {
      if (tab === "needsData") return vendorInResearchQueue(v);
      if (vendorInResearchQueue(v)) return false;
      return tab === "all" || v.status === tab;
    };
    return all.filter((v) => inTab(v) || heldIds.has(v.id));
  }, [all, tab, heldIds]);

  // Any operation running blocks starting another — the old independent
  // importing/refreshing/dialog-busy flags let a second operation resolve
  // in between a first one's start and finish, clobbering its message while
  // leaving its (unrelated) not-found list behind. One shared flag closes
  // that window rather than patching each result handler individually.
  const busy = importing || refreshing;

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
            ? `, ${res.metricsFilesRecognized} file(s) had metrics content — ${res.metricsUpdated} vendor(s) got DR/Traffic updated`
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
   * Refreshes whatever the status filter currently shows — filtering to
   * "Available" first, say, lets the agency control how much LinkDetective
   * quota one refresh spends. Without forceRecheck, this only actually
   * calls the API for domains never checked before at all (everything else
   * shown is already-known and gets skipped) — so a plain "Refresh" on a
   * view that's entirely already-known domains does nothing and says so,
   * by design.
   */
  async function onRefreshFromLinkDetective() {
    if (data.length === 0) return;
    setRefreshing(true);
    setResult(null);
    try {
      const res = await upsertVendorsFromLinkDetective(data.map((v) => v.domain), { force: forceRecheck });
      setResult({
        msg:
          (res.checked === 0
            ? "Nothing to check — every vendor shown is already known"
            : `Refreshed ${res.updated} vendor(s)${res.added ? `, added ${res.added} new` : ""}`) +
          (res.noData ? ` (${res.noData} with no LinkDetective pricing — see below)` : "") +
          (res.skipped ? `, ${res.skipped} already known — skipped` : "") +
          `.${formatQuota(res.quota)}${truncatedWarning(res.truncated)}`,
        notFound: res.notFound,
      });
    } catch (err) {
      setResult({ msg: `Refresh failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
    } finally {
      setRefreshing(false);
    }
  }

  return (
    // Both stars (table cell + sheet header) get the row-hold callback through
    // here, so neither one can drop a row out from under the cursor mid-triage.
    <KeepRowVisibleProvider value={keepRowVisible}>
    {/* Renders nothing until files are dragged over the window; the two
        toolbar pickers below stay exactly as they were. */}
    <ImportDropOverlay
      onPriceSheetFiles={(files) => void onImportPriceSheets(files)}
      onAhrefsFiles={(files) => void onImportAhrefsFiles(files)}
      onRejected={(msg) => setResult({ msg, notFound: [] })}
      busy={busy}
    />
    <div className="flex h-full min-h-0 flex-col gap-3 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Store className="h-5 w-5 text-primary" /> Link Marketplace
          </h1>
          <p className="text-sm text-muted-foreground">
            One vendor directory shared across every client — pricing, contacts, and authority, kept up here instead
            of inside any one project.
          </p>
          {/* Drag-and-drop is otherwise invisible — nothing on screen suggests
              the page accepts a drop until you're already mid-drag. */}
          <p className="mt-1 text-xs text-muted-foreground">
            Tip: drag CSVs or Ahrefs exports anywhere onto this page to import them.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="outline" size="icon" title="Verify settings" aria-label="Verify settings" onClick={() => setSettingsOpen(true)}>
            <ShieldCheck className="h-4 w-4" />
          </Button>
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
          <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={busy}>
            <Upload className="h-4 w-4" /> {activeImport === "csv" ? "Importing…" : "Import CSV"}
          </Button>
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
          <Button
            variant="outline"
            onClick={() => ahrefsFilesInputRef.current?.click()}
            disabled={busy}
            title="Select any Ahrefs export(s) for vendors here — a report's own DR/Traffic content and its filename's target domain (for backlink-scan logging) are both used, whichever apply. Never adds new vendors."
          >
            <FileSpreadsheet className="h-4 w-4" /> {activeImport === "ahrefsFiles" ? "Importing…" : "Import Ahrefs data"}
          </Button>
          <Button variant="outline" onClick={() => setLookupOpen(true)} disabled={busy}>
            <Search className="h-4 w-4" /> Look up domains
          </Button>
          <Button
            variant="outline"
            onClick={() => void onRefreshFromLinkDetective()}
            disabled={busy || data.length === 0}
            title={
              forceRecheck
                ? "Re-check every vendor shown below against LinkDetective, spending quota even on ones already known"
                : "Check only vendors shown below never looked up before — already-known ones are skipped to save quota"
            }
          >
            {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {refreshing ? "Refreshing…" : `Refresh${tab !== "all" ? " filtered" : ""} from LinkDetective`}
          </Button>
          <Button onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" /> Add vendor
          </Button>
        </div>
      </div>

      <label className="flex w-fit items-center gap-2 text-xs text-muted-foreground" title="Applies to both 'Look up domains' and 'Refresh from LinkDetective'">
        <input
          type="checkbox"
          checked={forceRecheck}
          onChange={(e) => setForceRecheck(e.target.checked)}
          className="h-3.5 w-3.5 rounded border-input"
        />
        Force re-check — also spend quota on domains already in the marketplace
      </label>

      {result?.msg && (
        <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">{result.msg}</div>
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
        />
      </div>

      <VendorDetailSheet open={sheetOpen} onOpenChange={setSheetOpen} vendor={selected} />
      <LookupDomainsDialog
        open={lookupOpen}
        onOpenChange={setLookupOpen}
        onDone={(msg, notFound) => setResult({ msg, notFound })}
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
