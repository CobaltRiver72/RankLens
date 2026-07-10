// ---------------------------------------------------------------------------
// Backlink module — "All Links" tab. Every reconciled link entity, filterable
// by preset + search, with a read-only detail drawer.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ShieldCheck, Loader2, CheckCircle2, AlertCircle, Link2 } from "lucide-react";
import type { LinkEntity } from "@/lib/backlinks/types";
import { useLinkEntities, useDomainEntities } from "@/lib/useBacklinks";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { checkCompanion, estimateVerify, verifyLinks } from "@/lib/backlinks/verify";
import type { VerifyEstimate } from "@/lib/backlinks/verify";
import { linkColumns } from "./columns";
import { BACKLINK_PRESETS, BacklinkPresetChips } from "./presets";
import { DetailSheet } from "./DetailSheet";
import { VerifySettings } from "./VerifySettings";

type VerifyPhase = "idle" | "checking" | "confirm" | "running" | "done" | "error";

/**
 * Unobtrusive bar offering index verification for crawler-only links (found by
 * Ahrefs/Semrush but absent from GSC, and followed). Flow: probe the companion
 * → estimate scope + cost → confirm → run. verifyLinks() writes VerificationResult
 * rows and recomputes buckets, so the table re-renders reactively on completion.
 * Companion-absent is handled gracefully by pointing the user at Verify settings.
 */
function CrawlerVerifyBar({ projectId, entities }: { projectId: string; entities: LinkEntity[] }) {
  const [phase, setPhase] = React.useState<VerifyPhase>("idle");
  const [estimate, setEstimate] = React.useState<VerifyEstimate | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number } | null>(null);
  const [error, setError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  const busy = phase === "checking" || phase === "running";

  // Nothing to verify and nothing to report — render nothing.
  if (entities.length === 0 && phase === "idle") return null;

  async function onStart() {
    setPhase("checking");
    setError("");
    setResult(null);
    const status = await checkCompanion();
    if (!status.available) {
      setError(status.error ?? "Companion unavailable.");
      setPhase("error");
      return;
    }
    try {
      const est = await estimateVerify(projectId, entities, "index");
      setEstimate(est);
      setPhase("confirm");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  async function onRun() {
    setPhase("running");
    setPct(0);
    setMsg("");
    try {
      const res = await verifyLinks(projectId, entities, "index", (p, m) => {
        setPct(p);
        setMsg(m);
      });
      setResult(res);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-sm shadow-soft">
      {/* Idle / checking — offer the action */}
      {(phase === "idle" || phase === "checking") && (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-muted-foreground">
            {entities.length} crawler-only link{entities.length === 1 ? "" : "s"} not yet checked against
            Google.
          </span>
          <Button variant="outline" size="sm" onClick={onStart} disabled={busy}>
            {phase === "checking" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {phase === "checking" ? "Checking companion…" : "Verify indexation"}
          </Button>
        </div>
      )}

      {/* Confirm — show scope + cost */}
      {phase === "confirm" && estimate && (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-muted-foreground">
            {estimate.toCheck} unique page{estimate.toCheck === 1 ? "" : "s"} to check · est $
            {estimate.estUsd.toFixed(2)}
            {estimate.cachedFresh > 0 ? ` · ${estimate.cachedFresh} already fresh (skipped)` : ""}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Cancel
            </Button>
            <Button size="sm" onClick={onRun} disabled={estimate.toCheck === 0}>
              <ShieldCheck className="h-4 w-4" /> Run check
            </Button>
          </div>
        </div>
      )}

      {/* Running — progress */}
      {phase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{msg || "Verifying…"}</span>
            <span>{pct}%</span>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {/* Done */}
      {phase === "done" && result && (
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2 text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Checked {result.checked} page{result.checked === 1 ? "" : "s"}
            {result.errors > 0 ? ` · ${result.errors} error${result.errors === 1 ? "" : "s"}` : ""}.
          </span>
          <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
            Done
          </Button>
        </div>
      )}

      {/* Error — companion unreachable or job failure */}
      {phase === "error" && (
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-start gap-2 text-muted-foreground">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span className="min-w-0">{error || "Verification failed."}</span>
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              Verify settings
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

export function AllLinks({ projectId }: { projectId: string }) {
  const { consumeNavPayload, filters, setFilter } = useAppState();
  const saved = (filters.backlinksLinks as { preset?: string | null; search?: string } | undefined) ?? {};
  const [preset, setPreset] = React.useState<string | null>(saved.preset ?? null);
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [selected, setSelected] = React.useState<LinkEntity | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const all = useLinkEntities(projectId);
  const domains = useDomainEntities(projectId);

  React.useEffect(() => {
    setFilter("backlinksLinks", { preset, search });
  }, [preset, search, setFilter]);

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    if (p.search) setSearch(p.search);
    if (p.preset) setPreset(p.preset);
    if (p.focusValue) {
      const row = all.find((r) => r.id === p.focusValue || r.displayUrl === p.focusValue);
      if (row) {
        setSelected(row);
        setSheetOpen(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeNavPayload]);

  const data = React.useMemo(() => {
    const def = preset ? BACKLINK_PRESETS.find((p) => p.key === preset) : null;
    return def ? all.filter(def.predicate) : all;
  }, [all, preset]);

  // Crawler-only followed links (found by Ahrefs/Semrush, absent from GSC) — the
  // bucket that index verification can upgrade to crawler-indexed / -not-indexed.
  const crawlerOnly = React.useMemo(
    () => all.filter((e) => e.gsc === "none" && (e.inAhrefs || e.inSemrush) && !e.nofollow),
    [all],
  );

  // Domain-only import: reports were domain-granularity (GSC Top linking sites /
  // Ahrefs Referring domains) so reconcile produced domains but no per-URL links.
  // Show a helpful panel instead of a bare empty table, and point at the Domains tab.
  const domainOnly = all.length === 0 && domains.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <CrawlerVerifyBar projectId={projectId} entities={crawlerOnly} />
      <div className="min-h-0 flex-1">
        {domainOnly ? (
          <EmptyState
            icon={Link2}
            title="No individual links yet"
            description="The reports you imported are domain-level (GSC Top linking sites / Ahrefs Referring domains) and have no per-URL rows. Import Ahrefs 'Backlinks' or GSC 'Latest links / More sample links' for clickable link-level rows. Meanwhile, see the Domains tab."
            action={
              <Button variant="outline" onClick={() => setFilter("backlinks", { tab: "domains" })}>
                See the Domains tab
              </Button>
            }
          />
        ) : (
          <DataTable<LinkEntity>
            data={data}
            columns={linkColumns}
            getRowId={(e) => e.id}
            searchText={(e) => `${e.displayUrl} ${e.anchor ?? ""}`}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search by referring page or anchor…"
            exportName="ranklens-backlinks"
            totalCount={all.length}
            toolbarLeft={<BacklinkPresetChips activeKey={preset} onChange={setPreset} />}
            onRowClick={(e) => {
              setSelected(e);
              setSheetOpen(true);
            }}
          />
        )}
      </div>
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} link={selected} />
    </div>
  );
}
