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
import { Upload, Plus, Store } from "lucide-react";
import { db, uid } from "@/lib/db";
import type { LinkVendor, VendorStatus } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL } from "@/lib/marketplace/types";
import { importVendorCsv } from "@/lib/marketplace/importCsv";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { vendorColumns } from "@/views/marketplace/columns";
import { VendorDetailSheet } from "@/views/marketplace/VendorDetailSheet";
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
          <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => void onImportFile(e)} />
          <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            <Upload className="h-4 w-4" /> {importing ? "Importing…" : "Import CSV"}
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
