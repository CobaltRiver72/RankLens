// ---------------------------------------------------------------------------
// Backlink module — "Overview" tab. Portfolio KPIs + a classification-breakdown
// bar. The GSC-sampling footnote is ALWAYS visible; when no GSC export exists we
// surface the amber "no GSC" notice. Copy comes from "@/lib/backlinks/copy".
// ---------------------------------------------------------------------------

import * as React from "react";
import { Info } from "lucide-react";
import type { LinkBucket } from "@/lib/backlinks/types";
import { useBacklinkImports, useBacklinkStats } from "@/lib/useBacklinks";
import { latestImportDiff, type ImportDiff } from "@/lib/backlinks/diff";
import { currentImportIds, deleteBacklinkImport } from "@/lib/backlinks/importer";
import { TabScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClassificationBadge } from "./badges";
import { ToolOverlap } from "./Overlap";
import { BUCKET_LABEL, NO_GSC_NOTICE, SAMPLING_FOOTNOTE, TOOL_SHORT } from "@/lib/backlinks/copy";
import { fmtInt, fmtPct } from "@/lib/utils";
import { StackedBar } from "@/components/charts/BarTip";

/** Severity-ordered buckets for the stacked bar + legend. */
const BUCKET_ORDER: LinkBucket[] = [
  "confirmed",
  "crawler-indexed",
  "gsc-only",
  "crawler-unverified",
  "crawler-not-indexed",
];

/** Solid bar fill per bucket (mirrors the badge variant hues). */
const BUCKET_BAR_CLASS: Record<LinkBucket, string> = {
  confirmed: "bg-emerald-500",
  "gsc-only": "bg-primary",
  "crawler-unverified": "bg-amber-500",
  "crawler-indexed": "bg-blue-500",
  "crawler-not-indexed": "bg-red-500",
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
    <div className="flex items-center gap-2 text-sm">
      <span className="w-16 text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums text-emerald-600">+{fmtInt(added)} new</span>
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
        <span className="font-medium tabular-nums text-red-600" title="Rows in the newer export that the tool itself flags as lost.">
          {fmtInt(reportedLost)} reported lost
        </span>
      )}
    </div>
  );
}

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-5">
      <div className="text-sm font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </Card>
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
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await deleteBacklinkImport(id);
      setConfirmId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (imports.length === 0) return null;
  return (
    <Card className="p-5">
      <h3 className="mb-3 font-semibold tracking-tight">Imports</h3>
      <ul className="divide-y">
        {imports.map((imp) => (
          <li key={imp.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="truncate font-medium" title={imp.label}>
                {imp.label}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={imp.fileName}>
                {imp.fileName ?? "—"} · {fmtInt(imp.rowCount)} rows
                {!current.has(imp.id) && " · not in use — a newer import of this report replaced it"}
              </div>
            </div>
            {confirmId === imp.id ? (
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  Delete “{imp.label}” and its {fmtInt(imp.rowCount)} rows?
                </span>
                <Button variant="destructive" size="sm" disabled={busy} onClick={() => void remove(imp.id)}>
                  Delete
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmId(null)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setConfirmId(imp.id)}>
                Delete…
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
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
    <TabScrollView>
      {!stats.hasGsc && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{NO_GSC_NOTICE}</span>
        </div>
      )}

      {!stats.hasLinkData && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-500/30 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{DOMAIN_ONLY_NOTICE}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
        <StatTile label="GSC ref. domains" value={fmtInt(stats.domainCounts.gsc)} />
        <StatTile label="Ahrefs ref. domains" value={fmtInt(stats.domainCounts.ahrefs)} />
        <StatTile label="Semrush ref. domains" value={fmtInt(stats.domainCounts.semrush)} />
        {stats.hasMangools && (
          <StatTile label="Mangools ref. domains" value={fmtInt(stats.domainCounts.mangools)} />
        )}
        {stats.hasDataforseo && (
          <StatTile label="DataForSEO ref. domains" value={fmtInt(stats.domainCounts.dataforseo)} />
        )}
        <StatTile label="In 2+ tools" value={fmtInt(stats.domainsMultiTool)} hint="domains" />
        <StatTile
          label="GSC coverage"
          value={fmtPct(stats.gscDomainCoverage)}
          hint="of Ahrefs domains"
        />
      </div>
      {stats.spamDomains > 0 && <p className="-mt-2 text-xs text-muted-foreground">{fmtInt(stats.spamDomains)} spam domain{stats.spamDomains === 1 ? "" : "s"} in quarantine (the Spam tab) left out of these counts.</p>}

      {stats.hasLinkData && (
        <p className="text-sm text-muted-foreground">
          {fmtInt(stats.totalLinks)} individual links · {fmtInt(stats.bucketCounts.confirmed ?? 0)}{" "}
          confirmed · {fmtPct(stats.gscCoverageOfDofollow)} link coverage
        </p>
      )}

      <Card className="p-5">
        <h3 className="mb-3 font-semibold tracking-tight">Tool overlap</h3>
        <ToolOverlap projectId={projectId} />
      </Card>

      <Card className="p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <h3 className="font-semibold tracking-tight">
            Classification breakdown (referring domains)
          </h3>
          <span className="text-sm text-muted-foreground">{fmtInt(total)} domains</span>
        </div>

        {total === 0 ? (
          <p className="text-sm text-muted-foreground">No referring domains yet.</p>
        ) : (
          <>
            <StackedBar
              className="flex h-4 w-full overflow-hidden rounded-full bg-secondary"
              title="Referring domains by classification"
              unit="domain"
              total={total}
              segments={segments.map((s) => ({ key: s.bucket, label: BUCKET_LABEL[s.bucket], value: s.count, className: BUCKET_BAR_CLASS[s.bucket] }))}
            />
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
              {BUCKET_ORDER.map((b) => (
                <div key={b} className="flex items-center gap-2 text-sm">
                  <ClassificationBadge bucket={b} gsc="none" />
                  <span className="tabular-nums text-muted-foreground">{fmtInt(stats.domainBucketCounts[b] ?? 0)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card className="p-5">
        <h3 className="mb-3 font-semibold tracking-tight">Changes since previous import</h3>
        {diff === undefined ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : diff === null ? (
          <p className="text-sm text-muted-foreground">
            Import the same tool twice to see what changed between exports.
          </p>
        ) : (
          <>
            <div className="mb-3 text-sm text-muted-foreground">
              {diffTitle(diff)}: {diff.prevAsOf} → {diff.curAsOf}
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
    </TabScrollView>
  );
}
