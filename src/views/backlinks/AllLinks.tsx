// ---------------------------------------------------------------------------
// Backlink module — "All Links" tab. Every reconciled link entity, filterable
// by preset + search, with a read-only detail drawer.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ShieldCheck, Loader2, CheckCircle2, AlertCircle, Link2, Globe } from "lucide-react";
import type { LinkEntity } from "@/lib/backlinks/types";
import { useLinkEntities, useDomainEntities } from "@/lib/useBacklinks";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { checkCompanion, estimateVerify, verifyLinks } from "@/lib/backlinks/verify";
import type { VerifyEstimate } from "@/lib/backlinks/verify";
import { isEditableLink } from "@/lib/backlinks/linkType";
import { linkColumns } from "./columns";
import { BACKLINK_PRESETS, BacklinkPresetChips } from "./presets";
import { DetailSheet } from "./DetailSheet";
import { VerifySettings } from "./VerifySettings";

/** Score a link as the representative for its domain: editable first, then DR,
 *  then URL rating, then a followed link. Bigger = better. */
function repScore(e: LinkEntity): number {
  let s = 0;
  if (isEditableLink(e)) s += 1_000_000;
  if (!e.nofollow) s += 100_000;
  s += Math.round((e.domainRating ?? 0) * 100 + (e.urlRating ?? 0));
  return s;
}

/** One-per-domain config for DataTable (collapse runs AFTER search/filters so a
 *  filtered-for row can never be hidden behind a losing representative). */
const COLLAPSE_BY_DOMAIN = {
  key: (e: LinkEntity) => e.sourceDomainKey || e.id,
  score: repScore,
};

/** Stable searchText (module-level: an inline lambda re-created per render
 *  defeated DataTable's search memo and re-ranked every row on each keystroke). */
const linkSearchText = (e: LinkEntity) => `${e.displayUrl} ${e.anchor ?? ""}`;
const linkRowId = (e: LinkEntity) => e.id;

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
  const [force, setForce] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number; firstError?: string } | null>(null);
  const [error, setError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  const busy = phase === "checking" || phase === "running";

  // Nothing to verify and nothing to report — render nothing.
  if (entities.length === 0 && phase === "idle") return null;

  async function onStart() {
    setPhase("checking");
    setError("");
    setResult(null);
    setForce(false);
    const status = await checkCompanion();
    if (!status.available) {
      setError(status.error ?? "Companion unavailable.");
      setPhase("error");
      return;
    }
    if (!status.hasToken) {
      setError(
        "No companion token yet — the companion prints one when it starts. Open Verify settings and paste it.",
      );
      setPhase("error");
      return;
    }
    if (status.tokenValid === false) {
      setError("Companion is running but the token is wrong — open Verify settings and paste the token from the companion's terminal output.");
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

  async function onToggleForce(next: boolean) {
    setForce(next);
    try {
      setEstimate(await estimateVerify(projectId, entities, "index", { force: next }));
    } catch {
      /* keep the previous estimate; run still applies the toggle */
    }
  }

  async function onRun() {
    setPhase("running");
    setPct(0);
    setMsg("");
    try {
      const res = await verifyLinks(
        projectId,
        entities,
        "index",
        (p, m) => {
          setPct(p);
          setMsg(m);
        },
        { force },
      );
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

      {/* Confirm — show scope + cost; verified pages are cached (30 days) and
          skipped unless the user explicitly opts into a re-check. */}
      {phase === "confirm" && estimate && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-muted-foreground">
              {estimate.toCheck} unique page{estimate.toCheck === 1 ? "" : "s"} to check · est $
              {estimate.estUsd.toFixed(2)}
              {estimate.cachedFresh > 0 ? ` · ${estimate.cachedFresh} already checked (skipped, saved)` : ""}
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
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={force}
              onChange={(e) => void onToggleForce(e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            Re-check pages that were already verified (paid again — results are otherwise cached for 30 days)
          </label>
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

      {/* Done — all-errors renders amber with the failure reason, not a false green */}
      {phase === "done" && result && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span
              className={`flex min-w-0 items-center gap-2 ${
                result.errors > 0 && result.errors >= result.checked ? "text-amber-700" : "text-emerald-700"
              }`}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Checked {result.checked} page{result.checked === 1 ? "" : "s"}
              {result.errors > 0 ? ` · ${result.errors} error${result.errors === 1 ? "" : "s"}` : ""}.
            </span>
            <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Done
            </Button>
          </div>
          {result.errors > 0 && result.firstError && (
            <p className="truncate text-xs text-muted-foreground" title={result.firstError}>
              Why: {result.firstError}
            </p>
          )}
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
  const saved =
    (filters.backlinksLinks as { preset?: string | null; search?: string; onePerDomain?: boolean } | undefined) ?? {};
  const [preset, setPreset] = React.useState<string | null>(saved.preset ?? null);
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [onePerDomain, setOnePerDomain] = React.useState<boolean>(saved.onePerDomain ?? false);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const all = useLinkEntities(projectId);
  const domains = useDomainEntities(projectId);

  // Resolve the drawer's entity LIVE from the current data — holding the object
  // captured at click time froze the drawer: "Verify this link" wrote results
  // and recomputed buckets, but the drawer kept showing the stale snapshot.
  const selected = React.useMemo(
    () => (selectedId ? (all.find((e) => e.id === selectedId) ?? null) : null),
    [all, selectedId],
  );

  React.useEffect(() => {
    setFilter("backlinksLinks", { preset, search, onePerDomain });
  }, [preset, search, onePerDomain, setFilter]);

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    if (p.search) setSearch(p.search);
    if (p.preset) setPreset(p.preset);
    if (p.focusValue) {
      const row = all.find((r) => r.id === p.focusValue || r.displayUrl === p.focusValue);
      if (row) {
        setSelectedId(row.id);
        setSheetOpen(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeNavPayload]);

  const data = React.useMemo(() => {
    const def = preset ? BACKLINK_PRESETS.find((p) => p.key === preset) : null;
    return def ? all.filter(def.predicate) : all;
  }, [all, preset]);

  // Crawler-only followed links (found by Ahrefs/Semrush/Mangools, absent from
  // GSC) — the bucket index verification can upgrade to crawler-(not-)indexed.
  const crawlerOnly = React.useMemo(
    () => all.filter((e) => e.gsc === "none" && (e.inAhrefs || e.inSemrush || e.inMangools) && !e.nofollow),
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
            getRowId={linkRowId}
            searchText={linkSearchText}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search by referring page or anchor…"
            exportName="ranklens-backlinks"
            totalCount={all.length}
            collapse={onePerDomain ? COLLAPSE_BY_DOMAIN : undefined}
            toolbarLeft={
              <div className="flex flex-wrap items-center gap-2">
                <BacklinkPresetChips activeKey={preset} onChange={setPreset} />
                <button
                  type="button"
                  onClick={() => setOnePerDomain((v) => !v)}
                  title="Collapse to one representative link per referring domain"
                  className={
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
                    (onePerDomain
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground")
                  }
                >
                  <Globe className="h-3.5 w-3.5" /> One per domain
                </button>
              </div>
            }
            onRowClick={(e) => {
              setSelectedId(e.id);
              setSheetOpen(true);
            }}
          />
        )}
      </div>
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} link={selected} />
    </div>
  );
}
