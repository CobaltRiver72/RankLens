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
import { scanQueriesForSpam, checkSiteIntegrity, type IntegrityReport } from "@/lib/integrity/check";
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { ICON } from "@/lib/ui/sizes";
import { cn, fmtInt } from "@/lib/utils";
import { safeHref } from "@/lib/safeHref";

export function SiteIntegrityCard({
  projectId,
  snapshotId,
}: {
  projectId: string;
  snapshotId?: string;
}) {
  // The cheap gate: one row per query, not per query-and-page. See check.ts.
  //
  // Tagged with the run it answers for, because dexie-react-hooks returns its
  // PREVIOUS result while the query for new dependencies is still in flight —
  // so without this, switching client paints the last client's spam alarm over
  // the newly selected one, complete with their queries, for as long as the
  // read takes. Accusing the wrong business of being compromised is the worst
  // thing this component could do.
  const key = projectId && snapshotId ? `${projectId}|${snapshotId}` : "";
  const tagged = useLiveQuery(
    async () =>
      projectId && snapshotId
        ? { key: `${projectId}|${snapshotId}`, gate: await scanQueriesForSpam(projectId, snapshotId) }
        : undefined,
    [projectId, snapshotId],
  );
  const gate = tagged && tagged.key === key ? tagged.gate : undefined;

  const alarm = !!gate?.alarm;
  // The gate re-runs whenever the client record changes; the page report has
  // to follow it. Keyed on project and snapshot alone, adding a service that
  // explains some of the words re-ran the gate but not the report, which kept
  // naming pages the operator had just accounted for.
  const fingerprint = gate
    ? `${gate.vocabulary}|${gate.hits.length}|${gate.impressions}|${gate.foreignQueries}|${gate.foreignImpressions}`
    : "";
  const runKey = alarm ? `${key}|${fingerprint}` : "";

  /**
   * ONE state object, keyed by the run it belongs to.
   *
   * The first version of this used separate `report` and `working` flags and
   * listed BOTH in the dependency array of the effect that set them. Its own
   * setWorking(true) therefore invalidated its deps, React tore down the run
   * still in flight, the cleanup set cancelled = true, and the re-run
   * early-returned because working was now true. The result was never
   * applied and the flag never cleared: the card sat on "Finding which pages
   * serve it…" forever, told the operator to open pages it then never named,
   * and offered no fallback button because that too was gated on !working.
   * The whole second half of the feature was dead, on the one screen it
   * exists for.
   *
   * Keyed state fixes it structurally rather than by tuning the array: the
   * effect writes state that is NOT a dependency of it, and a result that
   * arrives for a run the operator has already navigated away from is
   * discarded by comparing keys instead of by a closure flag.
   */
  const [run, setRun] = React.useState<{
    key: string;
    working: boolean;
    report?: IntegrityReport;
    error?: string;
  }>({ key: "", working: false });

  React.useEffect(() => {
    if (!runKey || !snapshotId) {
      setRun({ key: "", working: false });
      return;
    }
    let live = true;
    setRun({ key: runKey, working: true });
    void checkSiteIntegrity(projectId, snapshotId)
      .then((r) => {
        if (live) setRun({ key: runKey, working: false, report: r });
      })
      .catch((e: unknown) => {
        // A failure has to be visible. Silently leaving the spinner up is the
        // bug this component already had once.
        if (live) setRun({ key: runKey, working: false, error: String((e as Error)?.message ?? e) });
      });
    return () => {
      live = false;
    };
  }, [runKey, projectId, snapshotId]);

  if (!gate || !alarm) return null;

  const mine = run.key === runKey ? run : { key: runKey, working: true };
  const report = mine.report;
  const pages = report?.flagged.filter((f) => f.severity === "alarm") ?? [];
  const families = [...new Set(gate.hits.map((h) => h.family).filter(Boolean))].join(", ");
  // An UNNAMED cluster judged against a thin client record is as likely to be a record with few services filled in as an
  // injected page. The check still fires (a real one must not go quiet), but it says what it is — a prompt to fill the
  // record in and look — in amber, not the red "compromised" panel. A named spam family is red whatever the record holds.
  const thin = gate.unnamedCluster && gate.vocabulary < 40;

  // Said the way a shop owner would: "searches", not "queries".
  const searches = (n: number) => `${fmtInt(n)} ${n === 1 ? "search" : "searches"}`;
  return (
    <Card role="alert" className={cn("p-4", thin ? "border-warning/30 bg-warning-soft" : "border-bad/30 bg-bad-soft")}>
      <div className="flex items-start gap-3">
        <ShieldAlert className={cn(ICON.card, "mt-0.5 shrink-0", thin ? "text-warning" : "text-bad")} aria-hidden />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="space-y-1">
            <h3 className={cn("text-sm font-semibold", thin ? "text-warning" : "text-bad")}>
              {thin
                ? "A lot of this site's traffic is on words RankLens doesn't know yet"
                : gate.unnamedCluster
                ? "Most of this site's traffic is on words that don't fit this business"
                : `This site is ranking for ${families} terms`}
            </h3>
            <p className="text-xs text-muted-foreground">
              {gate.unnamedCluster ? (
                <>
                  {searches(gate.foreignQueries)} worth {fmtInt(gate.foreignImpressions)} impressions (
                  {Math.round((gate.foreignImpressions / Math.max(1, gate.totalImpressions)) * 100)}% of everything this site receives) use words
                  that appear in none of this client's services, cities or brand. That alone doesn't prove anything, but it is what pages planted
                  by someone else look like before anyone has a name for the spam.
                </>
              ) : (
                <>
                  {searches(gate.hits.length)} worth {fmtInt(gate.impressions)} impressions use words that appear in none of this client's
                  services, cities or brand. In Search Console, that is what pages planted by someone else look like.
                </>
              )}
            </p>
          </div>

          {/* The worst few, always — the operator can judge the words even when
              no page can be attributed to them. */}
          <p className="break-words text-xs text-muted-foreground">
            {gate.hits
              .slice(0, 8)
              .map((h) => `${h.query} (${fmtInt(h.impressions)})`)
              .join(" · ")}
            {gate.hits.length > 8 && ` · +${gate.hits.length - 8} more`}
          </p>

          {mine.working && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className={cn(ICON.inline, "animate-spin")} aria-hidden /> Finding which pages show them…
            </p>
          )}

          {mine.error && (
            <Note tone="bad">
              <span title={mine.error}>Couldn't work out which pages show them. Open the site's own page list and look there.</span>
            </Note>
          )}

          {report?.coverage === "site-level" && (
            <Note tone="neutral">
              <span className="flex items-start gap-2 text-xs">
                <EyeOff className={cn(ICON.inline, "mt-0.5 shrink-0")} aria-hidden />
                <span>
                  This snapshot has no page-by-keyword data, so we can see the words but not the page that shows them. Sync Search Console again with
                  coverage set to <span className="font-medium">keyword × page</span> to see which page it is.
                </span>
              </span>
            </Note>
          )}

          {/* An alarm that names no page must say WHY it names no page.
              Otherwise it tells the operator to go and open pages, and then
              lists none, which reads as a bug in the alarm rather than a gap
              in the data. */}
          {report && report.coverage === "page-level" && pages.length === 0 && (
            <Note tone="neutral">
              <span className="flex items-start gap-2 text-xs">
                <EyeOff className={cn(ICON.inline, "mt-0.5 shrink-0")} aria-hidden />
                <span>
                  Search Console reports these words for the site but doesn't say which page they came from in this snapshot, so there is nothing to
                  point at. Check the site's own page list, and look at anything below that the sitemap doesn't know about.
                </span>
              </span>
            </Note>
          )}

          {pages.length > 0 && (
            <ul className="divide-y border-t">
              {pages.map((f) => (
                <li key={f.page} className="space-y-1 py-2">
                  {/* The page URL is imported data (a CSV can carry anything); only an http(s) one is a link. */}
                  {safeHref(f.page) ? (
                    <a
                      href={safeHref(f.page)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 break-all text-xs font-medium hover:underline"
                    >
                      {f.page} <ExternalLink className={cn(ICON.chip, "shrink-0")} aria-hidden />
                    </a>
                  ) : (
                    <span className="break-all text-xs font-medium">{f.page}</span>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {fmtInt(f.foreignImpressions)} of {fmtInt(f.impressions)} impressions (
                    {Math.round(f.share * 100)}%) · {f.why}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    {f.evidence
                      .slice(0, 6)
                      .map((e) => `${e.query} (${fmtInt(e.impressions)})`)
                      .join(" · ")}
                    {f.evidenceTotal > 6 && ` · +${f.evidenceTotal - 6} more`}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {/* Pages Google has traffic for that the sitemap never lists. On its
              own that is ordinary; beside the queries above it is where the
              injected pages were last time. */}
          {report && report.unlisted.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {report.unlisted.length} {report.unlisted.length === 1 ? "page" : "pages"} with traffic that this site's sitemap doesn't list
              </summary>
              <ul className="mt-1 space-y-1">
                {report.unlisted.slice(0, 10).map((u) => (
                  <li key={u.page} className="break-all text-xs text-muted-foreground">
                    {u.page}: {fmtInt(u.impressions)} impressions
                  </li>
                ))}
              </ul>
            </details>
          )}

          {gate.vocabulary < 40 && (
            <p className="text-xs text-muted-foreground">
              Judged against only {gate.vocabulary} known terms for this client. Fill in the services and the description on the Client page and
              this gets sharper.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
