// ---------------------------------------------------------------------------
// The alarm for a client site that is serving something its owner did not put
// there.
//
// It lives on the page the operator actually opens, not behind a tab, because
// the failure being fixed was not "the check said nothing" — there was no
// check — it was that nobody went looking for eight months. A finding filed
// somewhere you have to remember to visit reproduces that exactly.
//
// It renders NOTHING when there is nothing to say. A permanent green "no spam
// detected" panel is read once and then never again, and it costs the same
// screen space as the alarm. The one exception is when the check could not
// see: that is not silence, it is a gap, and it says so.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ShieldAlert, ExternalLink, Loader2, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { scanQueriesForSpam, checkSiteIntegrity, type IntegrityReport } from "@/lib/integrity/check";
import { fmtInt } from "@/lib/utils";

export function SiteIntegrityCard({
  projectId,
  snapshotId,
}: {
  projectId: string;
  snapshotId?: string;
}) {
  // The cheap gate: one row per query, not per query-and-page. See check.ts.
  const gate = useLiveQuery(
    () => (projectId && snapshotId ? scanQueriesForSpam(projectId, snapshotId) : undefined),
    [projectId, snapshotId],
  );

  const [report, setReport] = React.useState<IntegrityReport | null>(null);
  const [working, setWorking] = React.useState(false);
  React.useEffect(() => {
    setReport(null);
  }, [projectId, snapshotId]);

  // When the gate fires, pay for the full attribution automatically. The
  // operator should not have to press a second button to find out which page
  // is serving it.
  const hitCount = gate?.hits.length ?? 0;
  React.useEffect(() => {
    if (!projectId || !snapshotId || hitCount === 0 || report || working) return;
    let cancelled = false;
    setWorking(true);
    void checkSiteIntegrity(projectId, snapshotId)
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .finally(() => {
        if (!cancelled) setWorking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, snapshotId, hitCount, report, working]);

  if (!gate || hitCount === 0) return null;

  const families = [...new Set(gate.hits.map((h) => h.family).filter(Boolean))].join(", ");
  const pages = report?.flagged.filter((f) => f.severity === "alarm") ?? [];

  return (
    <div className="rounded-lg border-2 border-destructive/60 bg-destructive/5 p-4">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className="text-sm font-semibold text-destructive">
              This site is ranking for {families} terms
            </h3>
            <p className="text-xs text-muted-foreground">
              {fmtInt(gate.hits.length)} quer{gate.hits.length === 1 ? "y" : "ies"} worth{" "}
              {fmtInt(gate.impressions)} impressions, on words that appear in no service, city or
              brand on this client's record. That is what an injected-spam compromise looks like in
              Search Console. Open the pages below and view source before assuming otherwise.
            </p>
          </div>

          {/* Which page is serving it. Needs the keyword-by-page table, which
              is only synced on the querypage coverage setting — so when it is
              missing the card says so rather than implying the pages are fine. */}
          {working && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Finding which pages serve it…
            </p>
          )}

          {report?.coverage === "site-level" && (
            <p className="flex items-start gap-1.5 rounded border border-dashed px-2 py-1.5 text-xs text-muted-foreground">
              <EyeOff className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                This snapshot has no keyword-by-page data, so the words are visible but the page
                serving them is not. Re-sync Search Console with coverage set to{" "}
                <span className="font-medium">keyword × page</span> to see which page it is.
              </span>
            </p>
          )}

          {pages.length > 0 && (
            <div className="space-y-1.5">
              {pages.map((f) => (
                <div key={f.page} className="rounded border bg-background/60 px-2 py-1.5">
                  <a
                    href={f.page}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 break-all text-xs font-medium hover:underline"
                  >
                    {f.page} <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                  <p className="text-[11px] text-muted-foreground">
                    {fmtInt(f.foreignImpressions)} of {fmtInt(f.impressions)} impressions (
                    {Math.round(f.share * 100)}%) · {f.why}
                  </p>
                  <p className="mt-0.5 break-words text-[11px] text-muted-foreground">
                    {f.evidence
                      .slice(0, 6)
                      .map((e) => `${e.query} (${fmtInt(e.impressions)})`)
                      .join(" · ")}
                    {f.evidenceTotal > 6 && ` · +${f.evidenceTotal - 6} more`}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Pages Google has traffic for that the sitemap never lists. On its
              own that is ordinary; beside the queries above it is where the
              injected pages were last time. */}
          {report && report.unlisted.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {report.unlisted.length} page(s) with traffic that this site's sitemap does not list
              </summary>
              <ul className="mt-1 space-y-0.5">
                {report.unlisted.slice(0, 10).map((u) => (
                  <li key={u.page} className="break-all text-[11px] text-muted-foreground">
                    {u.page} — {fmtInt(u.impressions)} impressions
                  </li>
                ))}
              </ul>
            </details>
          )}

          {report && report.vocabulary < 40 && (
            <p className="text-[11px] text-muted-foreground">
              Judged against only {report.vocabulary} known terms for this client — fill in the
              services and description on the Client page and this gets sharper.
            </p>
          )}

          {!working && !report && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!snapshotId) return;
                setWorking(true);
                void checkSiteIntegrity(projectId, snapshotId)
                  .then(setReport)
                  .finally(() => setWorking(false));
              }}
            >
              Find the pages
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
