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
import { fmtInt } from "@/lib/utils";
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

  return (
    <div className={thin ? "rounded-lg border-2 border-amber-400/70 bg-amber-50 p-4" : "rounded-lg border-2 border-destructive/60 bg-destructive/5 p-4"}>
      <div className="flex items-start gap-3">
        <ShieldAlert className={thin ? "mt-0.5 h-5 w-5 shrink-0 text-amber-600" : "mt-0.5 h-5 w-5 shrink-0 text-destructive"} />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className={thin ? "text-sm font-semibold text-amber-800" : "text-sm font-semibold text-destructive"}>
              {thin
                ? "Much of this site's traffic is on words RankLens doesn't recognise yet"
                : gate.unnamedCluster
                ? "Most of this site's traffic is on words it has nothing to do with"
                : `This site is ranking for ${families} terms`}
            </h3>
            <p className="text-xs text-muted-foreground">
              {gate.unnamedCluster ? (
                <>
                  {fmtInt(gate.foreignQueries)} queries worth {fmtInt(gate.foreignImpressions)}{" "}
                  impressions — {Math.round((gate.foreignImpressions / Math.max(1, gate.totalImpressions)) * 100)}% of
                  everything this site receives — are on words that appear in no service, city or
                  brand on this client's record. That is not proof of anything on its own, and it is
                  what an injected page looks like before anyone has a name for the spam.
                </>
              ) : (
                <>
                  {fmtInt(gate.hits.length)} quer{gate.hits.length === 1 ? "y" : "ies"} worth{" "}
                  {fmtInt(gate.impressions)} impressions, on words that appear in no service, city or
                  brand on this client's record. That is what an injected-spam compromise looks like
                  in Search Console.
                </>
              )}
            </p>
          </div>

          {/* The worst few, always — the operator can judge the words even when
              no page can be attributed to them. */}
          <p className="break-words text-[11px] text-muted-foreground">
            {gate.hits
              .slice(0, 8)
              .map((h) => `${h.query} (${fmtInt(h.impressions)})`)
              .join(" · ")}
            {gate.hits.length > 8 && ` · +${gate.hits.length - 8} more`}
          </p>

          {mine.working && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Finding which pages serve it…
            </p>
          )}

          {mine.error && (
            <p className="text-xs text-destructive">
              Could not work out which pages serve it: {mine.error}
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

          {/* An alarm that names no page must say WHY it names no page.
              Otherwise it tells the operator to go and open pages, and then
              lists none, which reads as a bug in the alarm rather than a gap
              in the data. */}
          {report && report.coverage === "page-level" && pages.length === 0 && (
            <p className="flex items-start gap-1.5 rounded border border-dashed px-2 py-1.5 text-xs text-muted-foreground">
              <EyeOff className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                Search Console reports these words for the site but attributes them to no page in
                this snapshot, so there is nothing to point at. Check the site's own page list, and
                look at anything below that the sitemap does not know about.
              </span>
            </p>
          )}

          {pages.length > 0 && (
            <div className="space-y-1.5">
              {pages.map((f) => (
                <div key={f.page} className="rounded border bg-background/60 px-2 py-1.5">
                  {/* The page URL is imported data (a CSV can carry anything); only an http(s) one is a link. */}
                  {safeHref(f.page) ? (
                    <a
                      href={safeHref(f.page)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 break-all text-xs font-medium hover:underline"
                    >
                      {f.page} <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="break-all text-xs font-medium">{f.page}</span>
                  )}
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

          {gate.vocabulary < 40 && (
            <p className="text-[11px] text-muted-foreground">
              Judged against only {gate.vocabulary} known terms for this client — fill in the
              services and the description on the Client page and this gets sharper.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
