// ---------------------------------------------------------------------------
// Backlink module — "Domains" tab. Referring-domain rollups with a read-only
// detail drawer that lists the links under the selected domain.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, Gauge, TrendingUp } from "lucide-react";
import type { DomainEntity } from "@/lib/backlinks/types";
import { useDomainEntities, useLinkEntities } from "@/lib/useBacklinks";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { domainColumns } from "./columns";
import { DetailSheet } from "./DetailSheet";
import { VerifySettings } from "./VerifySettings";
import { checkDomainRatingFree, estimateDomainTraffic, runDomainTraffic, type TrafficEstimate } from "@/lib/backlinks/domainMetrics";

type TrafficPhase = "idle" | "estimating" | "confirm" | "running" | "done" | "error";

/**
 * Live Ahrefs domain metrics bar. Two independent actions:
 *   • DR check — free (0 units), runs immediately on click.
 *   • Traffic check — 10 units/domain from the account's shared monthly pool,
 *     so it follows an estimate → confirm → run flow (same shape as the
 *     DataForSEO index-check bar in AllLinks.tsx) rather than firing blind.
 */
function AhrefsMetricsBar({ projectId, domains }: { projectId: string; domains: DomainEntity[] }) {
  const [drBusy, setDrBusy] = React.useState(false);
  const [drResult, setDrResult] = React.useState<{ checked: number; errors: number; firstError?: string } | null>(
    null,
  );
  const [drError, setDrError] = React.useState("");

  const [trafficPhase, setTrafficPhase] = React.useState<TrafficPhase>("idle");
  const [estimate, setEstimate] = React.useState<TrafficEstimate | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [trafficResult, setTrafficResult] = React.useState<{
    checked: number;
    errors: number;
    firstError?: string;
  } | null>(null);
  const [trafficError, setTrafficError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  if (domains.length === 0) return null;

  async function onCheckDr() {
    setDrBusy(true);
    setDrError("");
    setDrResult(null);
    try {
      setDrResult(await checkDomainRatingFree(projectId, domains));
    } catch (e) {
      setDrError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrBusy(false);
    }
  }

  async function onStartTraffic() {
    setTrafficPhase("estimating");
    setTrafficError("");
    try {
      setEstimate(await estimateDomainTraffic(projectId, domains));
      setTrafficPhase("confirm");
    } catch (e) {
      setTrafficError(e instanceof Error ? e.message : String(e));
      setTrafficPhase("error");
    }
  }

  async function onRunTraffic() {
    setTrafficPhase("running");
    setPct(0);
    setMsg("");
    try {
      const res = await runDomainTraffic(projectId, domains, (p, m) => {
        setPct(p);
        setMsg(m);
      });
      setTrafficResult(res);
      setTrafficPhase("done");
    } catch (e) {
      setTrafficError(e instanceof Error ? e.message : String(e));
      setTrafficPhase("error");
    }
  }

  const trafficBusy = trafficPhase === "estimating" || trafficPhase === "running";

  return (
    <div className="mb-3 space-y-2 rounded-lg border bg-card px-3 py-2 text-sm shadow-soft">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-muted-foreground">
          {domains.length} referring domain{domains.length === 1 ? "" : "s"} · live Ahrefs data
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void onCheckDr()} disabled={drBusy}>
            {drBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />}
            {drBusy ? "Checking DR…" : "Check DR (free)"}
          </Button>
          {(trafficPhase === "idle" || trafficPhase === "estimating") && (
            <Button variant="outline" size="sm" onClick={() => void onStartTraffic()} disabled={trafficBusy}>
              {trafficPhase === "estimating" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <TrendingUp className="h-4 w-4" />
              )}
              {trafficPhase === "estimating" ? "Estimating…" : "Check traffic (paid)"}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            Verify settings
          </Button>
        </div>
      </div>

      {drError && <p className="text-xs text-amber-700">{drError}</p>}
      {drResult && (
        <p className="text-xs text-muted-foreground">
          {drResult.checked === 0
            ? "Every domain already has a fresh DR check."
            : `DR checked for ${drResult.checked} domain${drResult.checked === 1 ? "" : "s"}${drResult.errors ? ` · ${drResult.errors} error${drResult.errors === 1 ? "" : "s"}` : ""}.`}
        </p>
      )}

      {trafficPhase === "confirm" && estimate && (
        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
          <span className="min-w-0 text-xs text-muted-foreground">
            {estimate.toCheck} domain{estimate.toCheck === 1 ? "" : "s"} to check · {estimate.estUnits} Ahrefs
            units
            {estimate.cachedFresh > 0 ? ` · ${estimate.cachedFresh} already checked (skipped, saved)` : ""}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void onRunTraffic()} disabled={estimate.toCheck === 0}>
              <TrendingUp className="h-4 w-4" /> Run check
            </Button>
          </div>
        </div>
      )}

      {trafficPhase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{msg || "Checking…"}</span>
            <span>{pct}%</span>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {trafficPhase === "done" && trafficResult && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-emerald-700">
            {trafficResult.checked === 0
              ? "Every domain already has fresh traffic data."
              : `Checked traffic for ${trafficResult.checked} domain${trafficResult.checked === 1 ? "" : "s"}${trafficResult.errors ? ` · ${trafficResult.errors} error${trafficResult.errors === 1 ? "" : "s"}` : ""}.`}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
            Done
          </Button>
        </div>
      )}

      {trafficPhase === "error" && (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-amber-700">{trafficError}</span>
          <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
            Dismiss
          </Button>
        </div>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

export function Domains({ projectId }: { projectId: string }) {
  const { filters, setFilter } = useAppState();
  const saved = (filters.backlinksDomains as { search?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [selected, setSelected] = React.useState<DomainEntity | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const domains = useDomainEntities(projectId);
  const links = useLinkEntities(projectId);

  React.useEffect(() => {
    setFilter("backlinksDomains", { search });
  }, [search, setFilter]);

  const domainLinks = React.useMemo(
    () => (selected ? links.filter((l) => l.sourceDomainKey === selected.domainKey) : []),
    [links, selected],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AhrefsMetricsBar projectId={projectId} domains={domains} />
      <div className="min-h-0 flex-1">
        <DataTable<DomainEntity>
          data={domains}
          columns={domainColumns}
          getRowId={(d) => d.id}
          searchText={(d) => d.displayHost ?? d.domainKey}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search referring domains…"
          exportName="ranklens-referring-domains"
          totalCount={domains.length}
          onRowClick={(d) => {
            setSelected(d);
            setSheetOpen(true);
          }}
        />
      </div>
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} domain={selected} domainLinks={domainLinks} />
    </div>
  );
}
