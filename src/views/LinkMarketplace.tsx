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
import { Upload, Plus, Store, Search, RefreshCw, Loader2, ShieldCheck } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL } from "@/lib/marketplace/types";
import { importVendorCsv } from "@/lib/marketplace/importCsv";
import { upsertVendorsFromLinkDetective, type LinkDetectiveQuota } from "@/lib/marketplace/linkDetective";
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

const STATUS_CHIPS: Array<{ key: VendorStatus | "all"; label: string }> = [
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

/** Paste a list of domains (one per line, or comma/space-separated) and upsert them from LinkDetective's live API — same code path as "Refresh", so a domain not yet in the marketplace gets added, one already here gets refreshed. */
function LookupDomainsDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: (msg: string) => void;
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
      const res = await upsertVendorsFromLinkDetective(domains);
      onOpenChange(false);
      onDone(
        `${res.added} added, ${res.updated} updated` +
          (res.notFound.length ? `, ${res.notFound.length} not found (${res.notFound.slice(0, 5).join(", ")}${res.notFound.length > 5 ? "…" : ""})` : "") +
          `.${formatQuota(res.quota)}${truncatedWarning(res.truncated)}`,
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
            here get their pricing, metrics, and seller contacts refreshed.
          </DialogDescription>
        </DialogHeader>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"example.com\nanother.org"}
          rows={6}
          className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
        />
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
  const saved = (filters.marketplace as { search?: string; status?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [statusFilter, setStatusFilter] = React.useState<VendorStatus | "all">((saved.status as VendorStatus) ?? "all");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [importMsg, setImportMsg] = React.useState("");
  const [importing, setImporting] = React.useState(false);
  const [lookupOpen, setLookupOpen] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const all = useLiveQuery(() => db.linkVendor.toArray(), []) ?? [];

  // Resolve the sidebar's vendor LIVE — a stale snapshot captured at click
  // time would freeze it while a live DR/traffic check writes fresh data.
  const selected = React.useMemo(() => (selectedId ? (all.find((v) => v.id === selectedId) ?? null) : null), [all, selectedId]);

  React.useEffect(() => {
    setFilter("marketplace", { search, status: statusFilter });
  }, [search, statusFilter, setFilter]);

  const data = React.useMemo(
    () => (statusFilter === "all" ? all : all.filter((v) => v.status === statusFilter)),
    [all, statusFilter],
  );

  async function onImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;
    setImporting(true);
    setImportMsg("");
    try {
      const res = await importVendorCsv(file);
      setImportMsg(
        `${res.added} added, ${res.updated} updated${res.skipped ? `, ${res.skipped} row(s) skipped (no domain)` : ""}.`,
      );
    } catch (err) {
      setImportMsg(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImporting(false);
    }
  }

  /** Refreshes whatever the status filter currently shows — filtering to "Available" first, say, lets the agency control how much LinkDetective quota one refresh spends. */
  async function onRefreshFromLinkDetective() {
    if (data.length === 0) return;
    setRefreshing(true);
    setImportMsg("");
    try {
      const res = await upsertVendorsFromLinkDetective(data.map((v) => v.domain));
      setImportMsg(
        `Refreshed ${res.updated} vendor(s)` +
          (res.added ? `, added ${res.added} new` : "") +
          (res.notFound.length ? `, ${res.notFound.length} not found on LinkDetective` : "") +
          `.${formatQuota(res.quota)}${truncatedWarning(res.truncated)}`,
      );
    } catch (err) {
      setImportMsg(`Refresh failed: ${err instanceof Error ? err.message : String(err)}`);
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
          <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            <Upload className="h-4 w-4" /> {importing ? "Importing…" : "Import CSV"}
          </Button>
          <Button variant="outline" onClick={() => setLookupOpen(true)}>
            <Search className="h-4 w-4" /> Look up domains
          </Button>
          <Button
            variant="outline"
            onClick={() => void onRefreshFromLinkDetective()}
            disabled={refreshing || data.length === 0}
            title="Refresh pricing, metrics, and contacts for the vendors currently shown below from LinkDetective"
          >
            {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {refreshing ? "Refreshing…" : `Refresh${statusFilter !== "all" ? " filtered" : ""} from LinkDetective`}
          </Button>
          <Button onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" /> Add vendor
          </Button>
        </div>
      </div>

      {importMsg && (
        <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">{importMsg}</div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {STATUS_CHIPS.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setStatusFilter(c.key)}
            className={
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
              (statusFilter === c.key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground")
            }
          >
            {c.label}
          </button>
        ))}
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
      <LookupDomainsDialog open={lookupOpen} onOpenChange={setLookupOpen} onDone={setImportMsg} />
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
