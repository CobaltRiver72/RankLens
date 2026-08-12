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
import { Upload, Plus, Store, Search, RefreshCw, Loader2, ShieldCheck, ChevronRight, ChevronDown, X, FileSpreadsheet, FileCheck } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorNeedsData } from "@/lib/marketplace/types";
import { importVendorCsv } from "@/lib/marketplace/importCsv";
import { importAhrefsMetricsCsv } from "@/lib/marketplace/importAhrefsMetrics";
import { logBacklinkScansFromFilenames } from "@/lib/marketplace/backlinkScanLog";
import { upsertVendorsFromLinkDetective, type LinkDetectiveQuota } from "@/lib/marketplace/linkDetective";
import { downloadCsv, copyToClipboard } from "@/lib/export";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { vendorColumns } from "@/views/marketplace/columns";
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
 * "Needs data" is a tab, not a toggle layered on top of the others — a
 * vendor with no pricing/DR/traffic stays OUT of All/Available/Shortlisted/
 * etc. entirely and only shows up here, so those tabs read as "vendors I
 * actually have something on" and this one reads as "my to-research queue."
 */
type MarketplaceTab = VendorStatus | "all" | "needsData";

const TABS: Array<{ key: MarketplaceTab; label: string }> = [
  { key: "all", label: "All" },
  { key: "available", label: VENDOR_STATUS_LABEL.available },
  { key: "shortlisted", label: VENDOR_STATUS_LABEL.shortlisted },
  { key: "contacted", label: VENDOR_STATUS_LABEL.contacted },
  { key: "purchased", label: VENDOR_STATUS_LABEL.purchased },
  { key: "rejected", label: VENDOR_STATUS_LABEL.rejected },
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
 * ARE persisted as bare vendor rows (no fabricated pricing — they land in
 * the "Needs data" section, see vendorNeedsData()) so they're not lost the
 * moment this banner is dismissed — this is just the fast copy/export path
 * for checking them on another platform right after a run.
 */
function NotFoundBanner({
  notFound,
  label = "had no LinkDetective pricing — added as prospects to check manually",
}: {
  notFound: string[];
  /** The tail of the toggle summary, right after "N domain(s) " — defaults to the original LinkDetective-lookup wording so that call site is untouched. */
  label?: string;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const listId = React.useId();

  // A fresh not-found list (from a new run) un-dismisses and re-collapses —
  // otherwise a dismissal from a PREVIOUS run would silently hide this one.
  React.useEffect(() => {
    setDismissed(false);
    setExpanded(false);
  }, [notFound]);

  if (notFound.length === 0 || dismissed) return null;

  async function onCopy() {
    if (await copyToClipboard(notFound.join("\n"))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={listId}
          className="flex min-w-0 items-center gap-1 font-medium text-amber-800 hover:underline"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {notFound.length} domain{notFound.length === 1 ? "" : "s"} {label}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => void onCopy()}
            aria-live="polite"
            className="rounded border border-amber-300 px-2 py-1 text-amber-800 hover:bg-amber-100"
          >
            {copied ? "Copied!" : "Copy list"}
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                "linkdetective-not-found",
                [{ key: "domain", label: "domain", value: (d: string) => d }],
                notFound,
              )
            }
            className="rounded border border-amber-300 px-2 py-1 text-amber-800 hover:bg-amber-100"
          >
            Download .csv
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            title="Dismiss"
            aria-label="Dismiss"
            className="text-amber-700 hover:text-amber-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {expanded && (
        <div
          id={listId}
          role="region"
          aria-label={`${notFound.length} domains not found on LinkDetective`}
          className="mt-2 max-h-40 overflow-auto whitespace-pre-line rounded border border-amber-200 bg-white p-2 font-mono text-[11px] text-muted-foreground"
        >
          {notFound.join("\n")}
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
  // `notFoundLabel` rides along on the same atomic object so the one shared
  // NotFoundBanner render below can show the right copy for whichever
  // operation produced this list — undefined for the LinkDetective-sourced
  // ops (the banner's own default wording), a marketplace-specific label for
  // the Ahrefs metrics import below.
  const [result, setResult] = React.useState<{ msg: string; notFound: string[]; notFoundLabel?: string } | null>(
    null,
  );
  const [importing, setImporting] = React.useState(false);
  // Which import is behind the shared `importing` busy flag, purely for
  // button LABEL text — CSV import and Ahrefs metrics import both gate on
  // `importing` (see busy below) so the OTHER button also disables during
  // either, but reusing that one boolean for both labels made them read
  // "Importing…" simultaneously with no way to tell which is actually
  // running. This tracks that without adding a second busy flag.
  const [activeImport, setActiveImport] = React.useState<"csv" | "ahrefs" | "scanlog" | null>(null);
  const [lookupOpen, setLookupOpen] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  // Shared by both LinkDetective entry points (Refresh + the Look up dialog)
  // — off by default so neither one automatically re-spends quota on a
  // domain already in the database, whatever its source.
  const [forceRecheck, setForceRecheck] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const ahrefsFileInputRef = React.useRef<HTMLInputElement>(null);
  const scanLogFileInputRef = React.useRef<HTMLInputElement>(null);

  const all = useLiveQuery(() => db.linkVendor.toArray(), []) ?? [];

  // Resolve the sidebar's vendor LIVE — a stale snapshot captured at click
  // time would freeze it while a live DR/traffic check writes fresh data.
  const selected = React.useMemo(() => (selectedId ? (all.find((v) => v.id === selectedId) ?? null) : null), [all, selectedId]);

  React.useEffect(() => {
    setFilter("marketplace", { search, tab });
  }, [search, tab, setFilter]);

  const noDataCount = React.useMemo(() => all.filter(vendorNeedsData).length, [all]);

  // "Needs data" is its own bucket: All/Available/Shortlisted/etc. only ever
  // show vendors that AREN'T in it (i.e. that have real pricing — see
  // vendorNeedsData's doc comment for why that's the gate), so those tabs
  // read as "vendors I can actually act on" — the needsData tab is the one
  // place the rest are visible.
  const data = React.useMemo(() => {
    if (tab === "needsData") return all.filter(vendorNeedsData);
    const known = all.filter((v) => !vendorNeedsData(v));
    return tab === "all" ? known : known.filter((v) => v.status === tab);
  }, [all, tab]);

  // Any operation running blocks starting another — the old independent
  // importing/refreshing/dialog-busy flags let a second operation resolve
  // in between a first one's start and finish, clobbering its message while
  // leaving its (unrelated) not-found list behind. One shared flag closes
  // that window rather than patching each result handler individually.
  const busy = importing || refreshing;

  async function onImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;
    setImporting(true);
    setActiveImport("csv");
    setResult(null);
    try {
      const res = await importVendorCsv(file);
      setResult({
        msg: `${res.added} added, ${res.updated} updated${res.skipped ? `, ${res.skipped} row(s) skipped (no domain)` : ""}.`,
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
   * Ahrefs report exports (Referring domains, Best by links, etc.) — reuses
   * `importing` (not a new flag) so this shares the same busy gate as the
   * LinkDetective CSV import. Deliberately match-only: a domain from the
   * sheet that isn't already a vendor here is reported in notInMarketplace
   * and otherwise dropped — see importAhrefsMetrics.ts for why it never
   * adds a row.
   */
  async function onImportAhrefsMetricsFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;
    setImporting(true);
    setActiveImport("ahrefs");
    setResult(null);
    try {
      const text = await file.text();
      const res = await importAhrefsMetricsCsv(text);
      setResult({
        msg:
          `${res.matched} of ${res.totalRows} row(s) matched an existing vendor, ${res.updated} updated` +
          (res.notInMarketplace.length
            ? `, ${res.notInMarketplace.length} domain(s) from this sheet aren't in your marketplace yet — skipped, not added`
            : "") +
          (res.invalidRows ? `, ${res.invalidRows} row(s) skipped (no domain)` : "") +
          ".",
        notFound: res.notInMarketplace,
        notFoundLabel: "from this sheet aren't in your marketplace yet — skipped, not added",
      });
    } catch (err) {
      setResult({ msg: `Import failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
    } finally {
      setImporting(false);
      setActiveImport(null);
    }
  }

  /**
   * Bulk-logs "I already pulled a full Ahrefs backlink scan for this vendor"
   * from the FILENAMES of exports you've already downloaded — file content
   * is never read, so this accepts as many files at once as you select and
   * finishes instantly regardless of file size. Reuses `importing` (not a
   * new flag), same busy gate as the other three import buttons.
   */
  async function onLogBacklinkScans(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // allow re-selecting the same files later
    if (files.length === 0) return;
    setImporting(true);
    setActiveImport("scanlog");
    setResult(null);
    try {
      const res = await logBacklinkScansFromFilenames(files.map((f) => f.name));
      setResult({
        msg:
          `${res.matched} of ${res.totalFiles} file(s) matched a known vendor, ${res.updated} scan date(s) recorded` +
          (res.noMatchingVendor.length
            ? `, ${res.noMatchingVendor.length} domain(s) detected but not in your marketplace — not logged`
            : "") +
          (res.noDomainDetected.length
            ? `, ${res.noDomainDetected.length} file(s) had no domain-shaped filename — check they're really Ahrefs exports`
            : "") +
          ".",
        notFound: res.noMatchingVendor,
        notFoundLabel: "detected in a filename but not in your marketplace — not logged",
      });
    } catch (err) {
      setResult({ msg: `Log failed: ${err instanceof Error ? err.message : String(err)}`, notFound: [] });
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
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="outline" size="icon" title="Verify settings" aria-label="Verify settings" onClick={() => setSettingsOpen(true)}>
            <ShieldCheck className="h-4 w-4" />
          </Button>
          <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => void onImportFile(e)} />
          <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={busy}>
            <Upload className="h-4 w-4" /> {activeImport === "csv" ? "Importing…" : "Import CSV"}
          </Button>
          <input
            ref={ahrefsFileInputRef}
            type="file"
            accept=".csv"
            className="hidden"
            onChange={(e) => void onImportAhrefsMetricsFile(e)}
          />
          <Button
            variant="outline"
            onClick={() => ahrefsFileInputRef.current?.click()}
            disabled={busy}
            title="Match an Ahrefs report export (Referring domains, Best by links, etc.) against vendors already in the marketplace and top up their DR/Traffic — never adds new vendors"
          >
            <FileSpreadsheet className="h-4 w-4" /> {activeImport === "ahrefs" ? "Importing…" : "Import Ahrefs metrics"}
          </Button>
          <input
            ref={scanLogFileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void onLogBacklinkScans(e)}
          />
          <Button
            variant="outline"
            onClick={() => scanLogFileInputRef.current?.click()}
            disabled={busy}
            title="Select every Ahrefs export you've already downloaded for vendors here — only the filenames are read (never the file content), matched by domain, and logged as 'already scanned' with the date so you don't redo the same backlink pull"
          >
            <FileCheck className="h-4 w-4" /> {activeImport === "scanlog" ? "Logging…" : "Log backlink scans"}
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
      <NotFoundBanner notFound={result?.notFound ?? []} label={result?.notFoundLabel} />

      <div className="flex flex-wrap items-center gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
              (tab === t.key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground")
            }
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setTab("needsData")}
          title="No price on file yet — hidden from every other tab until one turns up, even if DR/traffic is already known"
          className={
            "ml-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
            (tab === "needsData"
              ? "border-amber-400 bg-amber-100 text-amber-800"
              : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100")
          }
        >
          Needs data ({noDataCount})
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
  );
}
