// ---------------------------------------------------------------------------
// Backlink module — "Overview" tab. Portfolio KPIs + a classification-breakdown
// bar. The GSC-sampling footnote is ALWAYS visible; when no GSC export exists we
// surface the "no GSC" note. Copy comes from "@/lib/backlinks/copy".
// ---------------------------------------------------------------------------

import * as React from "react";
import { Info } from "lucide-react";
import type { LinkBucket } from "@/lib/backlinks/types";
import { useBacklinkImports, useBacklinkStats } from "@/lib/useBacklinks";
import { latestImportDiff, type ImportDiff } from "@/lib/backlinks/diff";
import { currentImportIds, deleteBacklinkImport } from "@/lib/backlinks/importer";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ToolOverlap } from "./Overlap";
import { BUCKET_LABEL, NO_GSC_NOTICE, SAMPLING_FOOTNOTE, TOOL_SHORT, bucketTooltip } from "@/lib/backlinks/copy";
import { fmtDate } from "@/lib/ui/format";
import { cn, fmtInt, fmtPct } from "@/lib/utils";
import { StackedBar } from "@/components/charts/BarTip";

/** Severity-ordered buckets for the stacked bar + legend. */
const BUCKET_ORDER: LinkBucket[] = [
  "confirmed",
  "crawler-indexed",
  "gsc-only",
  "crawler-unverified",
  "crawler-not-indexed",
];

/** Solid bar fill per bucket: the meaning tokens (good, primary, warning, info, bad). */
const BUCKET_BAR_CLASS: Record<LinkBucket, string> = {
  confirmed: "bg-good",
  "gsc-only": "bg-primary",
  "crawler-unverified": "bg-warning",
  "crawler-indexed": "bg-info",
  "crawler-not-indexed": "bg-bad",
};

/** Load the newest import-over-import diff for a project (async + Dexie).
 *  Re-runs when a new import lands (everything else on Overview is live; this
 *  card used to stay stale until the tab remounted). */
function useLatestImportDiff(projectId: string): ImportDiff | null | undefined {
  const imports = useBacklinkImports(projectId);
  const latestImportedAt = imports.reduce((max, i) => Math.max(max, i.importedAt), 0);
  const [diff, setDiff] = React.useState<ImportDiff | null | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    setDiff(undefined);
    void latestImportDiff(projectId).then((d) => {
      if (alive) setDiff(d);
    });
    return () => {
      alive = false;
    };
  }, [projectId, latestImportedAt]);
  return diff;
}

/** Human-readable "Ahrefs backlinks" from tool + reportType. */
function diffTitle(d: ImportDiff): string {
  const report = d.reportType.replace(/^(gsc|ahrefs|semrush)_/, "").replace(/_/g, " ");
  return `${TOOL_SHORT[d.tool]} ${report}`;
}

/**
 * Compact +new / not-in-newer-export pair for one axis (links or domains).
 *
 * Absence from the newer export is never called "lost", for any tool — that
 * number used to read "−N lost" for Ahrefs/Semrush, which is inferring a loss
 * from absence. `reportedLost` is the only loss shown: the tool's own flag.
 */
function ChangeRow({
  label,
  added,
  removed,
  isGsc,
  reportedLost = 0,
}: {
  label: string;
  added: number;
  removed: number;
  isGsc: boolean;
  reportedLost?: number;
}) {
  const removedLabel = isGsc ? `${fmtInt(removed)} dropped out of export` : `${fmtInt(removed)} not in newer export`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="w-16 text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums text-good">+{fmtInt(added)} new</span>
      <span
        className="font-medium tabular-nums text-muted-foreground"
        title={
          isGsc
            ? "GSC samples its link exports; churn between exports is expected — not a lost link."
            : "In the previous export but not this one. Not proof the link is gone: exports differ by mode, filters and row limits."
        }
      >
        {removedLabel}
      </span>
      {reportedLost > 0 && (
        <span className="font-medium tabular-nums text-bad" title="Rows in the newer export that the tool itself flags as lost.">
          {fmtInt(reportedLost)} reported lost
        </span>
      )}
    </div>
  );
}

/**
 * Every stored import, with a way to delete one.
 *
 * There was none: deleteBacklinkImport existed and nothing called it, so a file
 * imported into the wrong project — which the importer only WARNS about, then
 * imports anyway — or a bad mapping stayed in the reconciled set for good. The
 * confirm names the import, because deleting one removes its rows for real.
 * "Not in use" marks history that a newer import of the same report superseded.
 */
function ImportsCard({ projectId }: { projectId: string }) {
  const imports = useBacklinkImports(projectId);
  const current = React.useMemo(() => currentImportIds(imports), [imports]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");

  async function remove(id: string) {
    setBusyId(id);
    setError("");
    try {
      await deleteBacklinkImport(id);
    } catch {
      setError("Couldn't delete that import. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  if (imports.length === 0) return null;
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Imports</h3>
      <ul className="divide-y">
        {imports.map((imp) => (
          <li key={imp.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={imp.label}>
                {imp.label}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={imp.fileName}>
                {imp.fileName ?? "—"} · {fmtInt(imp.rowCount)} rows
                {!current.has(imp.id) && " · not in use, a newer import of this report replaced it"}
              </div>
            </div>
            <ConfirmCost
              label="Delete"
              variant="destructive"
              size="sm"
              busy={busyId === imp.id}
              disabled={busyId != null}
              title={`Delete “${imp.label}” and its ${fmtInt(imp.rowCount)} rows`}
              onConfirm={() => remove(imp.id)}
            />
          </li>
        ))}
      </ul>
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}

/** Domain-only import notice — shown when no individual link URLs exist yet. */
const DOMAIN_ONLY_NOTICE =
  "These are domain-level reports (GSC Top linking sites / Ahrefs Referring domains). " +
  "Import Ahrefs 'Backlinks' or GSC 'Latest links' to reconcile individual URLs in All Links.";

export function Overview({ projectId }: { projectId: string }) {
  const stats = useBacklinkStats(projectId);
  const diff = useLatestImportDiff(projectId);

  const total = stats.totalRefDomains;
  const segments = React.useMemo(
    () =>
      BUCKET_ORDER.map((b) => ({ bucket: b, count: stats.domainBucketCounts[b] ?? 0 })).filter(
        (s) => s.count > 0,
      ),
    [stats.domainBucketCounts],
  );

  return (
    <div className="space-y-6">
      {!stats.hasGsc && <Note tone="warning">{NO_GSC_NOTICE}</Note>}

      {!stats.hasLinkData && <Note tone="info">{DOMAIN_ONLY_NOTICE}</Note>}

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Linking sites found by each tool</p>
        <StatGrid cols={5}>
          <StatCard label="Search Console" value={fmtInt(stats.domainCounts.gsc)} />
          <StatCard label="Ahrefs" value={fmtInt(stats.domainCounts.ahrefs)} />
          <StatCard label="Semrush" value={fmtInt(stats.domainCounts.semrush)} />
          {stats.hasMangools && <StatCard label="Mangools" value={fmtInt(stats.domainCounts.mangools)} />}
          {stats.hasDataforseo && <StatCard label="DataForSEO" value={fmtInt(stats.domainCounts.dataforseo)} />}
          <StatCard label="In 2 or more tools" value={fmtInt(stats.domainsMultiTool)} meta="sites" />
          <StatCard label="Search Console coverage" value={fmtPct(stats.gscDomainCoverage)} meta="of Ahrefs sites" />
        </StatGrid>
        {stats.spamDomains > 0 && (
          <p className="text-xs text-muted-foreground">
            {fmtInt(stats.spamDomains)} spam domain{stats.spamDomains === 1 ? "" : "s"} in quarantine (the Spam tab) left out of these counts.
          </p>
        )}
      </div>

      {stats.hasLinkData && (
        <p className="text-sm text-muted-foreground">
          {fmtInt(stats.totalLinks)} individual links · {fmtInt(stats.bucketCounts.confirmed ?? 0)} confirmed ·{" "}
          {fmtPct(stats.gscCoverageOfDofollow)} of followed links are in Search Console
        </p>
      )}

      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold">Tool overlap</h3>
        <ToolOverlap projectId={projectId} />
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-semibold">Linking sites by status</h3>
          <span className="text-sm text-muted-foreground">{fmtInt(total)} sites</span>
        </div>

        {total === 0 ? (
          <p className="text-sm text-muted-foreground">No linking sites yet.</p>
        ) : (
          <>
            <StackedBar
              className="flex h-4 w-full overflow-hidden rounded-full bg-secondary"
              title="Linking sites by status"
              unit="site"
              total={total}
              segments={segments.map((s) => ({ key: s.bucket, label: BUCKET_LABEL[s.bucket], value: s.count, className: BUCKET_BAR_CLASS[s.bucket] }))}
            />
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {BUCKET_ORDER.map((b) => (
                <div key={b} className="flex items-center gap-2 text-sm" title={bucketTooltip(b, "none")}>
                  <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", BUCKET_BAR_CLASS[b])} aria-hidden />
                  <span>{BUCKET_LABEL[b]}</span>
                  <span className="tabular-nums text-muted-foreground">{fmtInt(stats.domainBucketCounts[b] ?? 0)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold">Changes since previous import</h3>
        {diff === undefined ? (
          <div className="h-4 w-1/3 animate-pulse rounded bg-muted" role="status" aria-label="Loading" />
        ) : diff === null ? (
          <p className="text-sm text-muted-foreground">Import the same tool twice to see what changed between exports.</p>
        ) : (
          <>
            <div className="text-sm text-muted-foreground">
              {diffTitle(diff)}: {fmtDate(diff.prevAsOf)} to {fmtDate(diff.curAsOf)}
            </div>
            <div className="space-y-1.5">
              <ChangeRow
                label="Links"
                added={diff.links.added.length}
                removed={diff.links.removed.length}
                isGsc={diff.isGsc}
                reportedLost={diff.lostReported}
              />
              <ChangeRow
                label="Domains"
                added={diff.domains.added.length}
                removed={diff.domains.removed.length}
                isGsc={diff.isGsc}
              />
            </div>
          </>
        )}
      </Card>

      <ImportsCard projectId={projectId} />

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{SAMPLING_FOOTNOTE}</span>
      </p>
    </div>
  );
}
