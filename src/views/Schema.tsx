// ---------------------------------------------------------------------------
// Schema — first step: find out what pages the client actually has.
//
// Markup comes later and deliberately. Schema is only as good as the facts
// underneath it, and the fact missing from RankLens until now was the simplest
// one: the list of pages. GSC knows the pages that got impressions, backlinks
// know the pages somebody linked to, services know the pages that were mapped
// by hand — and a page with none of those is invisible to all three, which is
// exactly the page most likely to be missing its markup.
//
// So this view earns its keep before a single line of JSON-LD exists: it is the
// inventory everything else will attach to.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Globe, RefreshCw, Trash2, ExternalLink, AlertTriangle, Check, Wand2 } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  crawlSite,
  clearSitePages,
  reclassify,
  setPageKind,
  confirmKinds,
  kindTally,
  type CrawlSummary,
} from "@/lib/schema/sitePages";
import { PAGE_KIND_LABEL, type PageKind } from "@/lib/schema/pageKinds";
import { resolveProjectPlaces, choosePlace, resetPlace, placesForProject, notePlaces, type PlaceRef } from "@/lib/schema/places";
import { MapPin, ShieldCheck } from "lucide-react";
import { auditLiveSchema, type AuditReport } from "@/lib/schema/liveAudit";
import { GeneratePanel } from "@/views/schema/GeneratePanel";
import { safeHref } from "@/lib/safeHref";
import { Tip } from "@/components/charts/BarTip";

const fmtInt = (n: number) => n.toLocaleString();

export function Schema() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const pages = useLiveQuery(
    () => (projectId ? db.sitePage.where("projectId").equals(projectId).toArray() : []),
    [projectId],
  );

  // The website lives on the client record and nowhere else. Pre-filled from
  // there and written back on a successful crawl, so typing it here does not
  // quietly create a second copy of the same fact.
  // `client` is the fallback because it holds a bare domain for some projects and
  // a display name for others; only the domain-shaped ones are worth pre-filling,
  // since a name in the box would just fail the crawl confusingly.
  const saved = project?.business?.website || domainish(project?.client) || "";
  const [site, setSite] = React.useState(saved);
  React.useEffect(() => setSite(saved), [saved]);

  // WHICH client a running job belongs to, not merely whether one is running.
  // A crawl, lookup or audit takes seconds to minutes and this view stays
  // mounted across a client switch, so a job for A used to finish on B's
  // screen: A's sitemap report, note and live-audit table painted under B's
  // name, with B's buttons disabled behind A's progress bar until it did.
  const [busyFor, setBusyFor] = React.useState<string | null>(null);
  const busy = busyFor !== null && busyFor === projectId;
  const showing = React.useRef(projectId);
  React.useEffect(() => { showing.current = projectId; }, [projectId]);
  /** Is this job's client still the one on screen? */
  const live = (pid: string) => showing.current === pid;
  const done = (pid: string) => setBusyFor((b) => (b === pid ? null : b));
  const [pct, setPct] = React.useState(0);
  const [note, setNote] = React.useState("");
  const [summary, setSummary] = React.useState<CrawlSummary | null>(null);

  // The run report belongs to the client it was run for. Without this, switching
  // clients left the previous one's sitemap table and its "no sitemap found"
  // error sitting above the new client's empty inventory, which reads as a
  // finding about the wrong business.
  React.useEffect(() => {
    setSummary(null);
    setNote("");
  }, [projectId]);

  const rows = React.useMemo(() => {
    const list = (pages ?? []).slice();
    list.sort((a, b) => a.urlKey.localeCompare(b.urlKey));
    return list;
  }, [pages]);

  const [kindFilter, setKindFilter] = React.useState<PageKind | "all" | "unconfirmed">("all");

  // Counts per kind, and how many of each a human has agreed to. The second
  // number is the one that matters: an unconfirmed kind is this app's opinion,
  // and nothing downstream may publish an opinion as a fact.
  const tally = React.useMemo(() => kindTally(rows), [rows]);
  const unconfirmed = React.useMemo(() => rows.filter((p) => p.kind && !p.kindConfirmed).length, [rows]);

  const shown = React.useMemo(() => {
    if (kindFilter === "all") return rows;
    if (kindFilter === "unconfirmed") return rows.filter((p) => !p.kindConfirmed);
    return rows.filter((p) => (p.kind ?? "other") === kindFilter);
  }, [rows, kindFilter]);

  // A sitemap that splits pages from posts from products is the common case, and
  // which file listed a URL is the fastest read on how the site is organised.
  const bySitemap = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const p of rows) m.set(p.sitemap ?? "—", (m.get(p.sitemap ?? "—") ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  async function run() {
    if (!projectId || busy) return;
    const pid = projectId;
    setBusyFor(pid);
    setNote("");
    setPct(0);
    setSummary(null);
    try {
      const res = await crawlSite(pid, site, (p, m) => {
        if (!live(pid)) return;
        setPct(p);
        setNote(m);
      });
      if (live(pid)) {
        setSummary(res);
        setNote(
          res.error
            ? res.error
            : `Found ${fmtInt(res.found)} page${res.found === 1 ? "" : "s"}.` +
                (res.offSite > 0 ? ` ${fmtInt(res.offSite)} URL(s) pointed off this site and were skipped.` : "") +
                (res.truncated ? " Stopped at the cap — there may be more." : ""),
        );
      }
      // Written back only when the crawl WORKED — the header's promise. A
      // mistyped address that found nothing used to replace the correct one
      // on the client record anyway.
      //
      // Re-read, never write back the snapshot captured when the run started.
      // Dexie's update replaces the whole `business` value rather than merging
      // its leaves, and a crawl runs for seconds to minutes — so anything edited
      // on the Client tab meanwhile was being silently reverted by this write.
      const typed = site.trim();
      const current = await db.project.get(pid);
      if (!res.error && res.found > 0 && typed && typed !== current?.business?.website) {
        await db.project.update(pid, { business: { ...(current?.business ?? {}), website: typed } });
      }
    } catch (e) {
      if (live(pid)) setNote(e instanceof Error ? e.message : String(e));
    } finally {
      done(pid);
      if (live(pid)) setPct(0);
    }
  }

  // Every place row this client's own areas and location pages point at. Global
  // table, so it is filtered rather than queried by project — the same city can
  // serve several clients and is deliberately one row for all of them.
  const [placeIds, setPlaceIds] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (!projectId) return;
    let live = true;
    // notePlaces, not just a read: a place the client demonstrably serves should
    // appear the moment it is known, as an honest "not looked up yet", rather
    // than only after a lookup. Creating the rows here is also what stops the
    // Resolve button from being permanently disabled by its own emptiness.
    void notePlaces([]).then(() =>
      placesForProject(projectId).then(async ({ written }) => {
        const ids = await notePlaces(written);
        if (live) setPlaceIds(ids);
      }),
    );
    return () => { live = false; };
  }, [projectId, rows]);
  const allPlaces = useLiveQuery(() => db.placeRef.toArray(), []);
  const places = React.useMemo(
    () => (allPlaces ?? []).filter((p) => placeIds.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [allPlaces, placeIds],
  );

  async function resolvePlaces() {
    if (!projectId || busy) return;
    const pid = projectId;
    setBusyFor(pid);
    setNote("");
    try {
      const r = await resolveProjectPlaces(pid, (p, m) => { if (live(pid)) { setPct(p); setNote(m); } });
      // Service areas are the project's Enrichment rules, not a Client tab
      // field — the note used to send the operator to a box that is not there.
      if (live(pid)) {
        setNote(
          r.asked === 0
            ? "Nothing to look up — add service-area cities under Enrichment rules on the project menu, or classify some location pages."
            : `${r.resolved} resolved · ${r.ambiguous} need a choice · ${r.none} not found${r.failed ? ` · ${r.failed} failed` : ""}.`,
        );
      }
    } catch (e) {
      if (live(pid)) setNote(String((e as Error)?.message || e));
    } finally {
      done(pid);
      if (live(pid)) setPct(0);
    }
  }

  const [report, setReport] = React.useState<AuditReport | null>(null);
  React.useEffect(() => { setReport(null); }, [projectId]);

  async function auditLive() {
    if (!projectId || busy) return;
    const pid = projectId;
    setBusyFor(pid);
    setNote("");
    setReport(null);
    try {
      // The pages that earn money first. Two hundred blog posts can wait, and
      // scanning them all on a first look just makes the answer slower.
      const r = await auditLiveSchema(
        pid,
        { kinds: ["home", "service", "serviceshub", "location", "locindex", "about", "contact"], limit: 40 },
        (p, m) => { if (live(pid)) { setPct(p); setNote(m); } },
      );
      if (live(pid)) {
        setReport(r);
        // A scan that stopped early says so FIRST: "12 of 12 clean" over a run
        // that read 12 of 40 is a total failure dressed as a pass.
        setNote(
          r.scanned === 0
            ? "No pages of those kinds yet — crawl the site and classify some first."
            : r.partial
              ? `${r.partial} ${r.clean} of the ${r.scanned} read publish schema with no errors.`
              : `${r.clean} of ${r.scanned} page(s) publish schema with no errors.`,
        );
      }
    } catch (e) {
      if (live(pid)) setNote(String((e as Error)?.message || e));
    } finally {
      done(pid);
      if (live(pid)) setPct(0);
    }
  }

  async function reguess() {
    if (!projectId || busy) return;
    const r = await reclassify(projectId);
    setNote(
      r.changed === 0
        ? `Nothing changed. ${fmtInt(r.skipped)} page(s) you confirmed were left alone.`
        : `Re-guessed ${fmtInt(r.changed)} page(s). ${fmtInt(r.skipped)} you confirmed were left alone.`,
    );
  }

  async function acceptAll() {
    if (!projectId || busy) return;
    const n = await confirmKinds(projectId);
    setNote(`Confirmed ${fmtInt(n)} page kind(s).`);
  }

  async function clearAll() {
    if (!projectId) return;
    if (!window.confirm(`Remove all ${fmtInt(rows.length)} discovered page(s) for this client?`)) return;
    const n = await clearSitePages(projectId);
    setSummary(null);
    setNote(`Cleared ${fmtInt(n)} page(s).`);
  }

  if (!projectId) return null;

  return (
    <ScrollView>
      <PageHeader
        title="Schema"
        subtitle="Every page the client's site publishes — the inventory the markup will be built on."
        actions={
          rows.length > 0 ? (
            <Button variant="outline" onClick={() => void clearAll()} disabled={busy}>
              <Trash2 className="h-4 w-4" /> Clear
            </Button>
          ) : undefined
        }
      />

      <div className="space-y-3 rounded-lg border bg-card p-3 shadow-soft">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[18rem] flex-1">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Website</span>
            <Input
              value={site}
              placeholder="https://example.com"
              disabled={busy}
              onChange={(e) => setSite(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void run();
              }}
            />
          </label>
          <Button onClick={() => void run()} disabled={busy || !site.trim()}>
            <RefreshCw className={"h-4 w-4" + (busy ? " animate-spin" : "")} />
            {busy ? "Crawling…" : rows.length > 0 ? "Re-crawl" : "Crawl sitemap"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Reads robots.txt and the sitemaps it points at. The pages themselves are not fetched, so this
          costs nothing and can be re-run as often as you like.
        </p>
        {busy && (
          <Tip
            role="progressbar"
            label={`Crawling the sitemap: ${Math.round(pct)}%`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
            className="h-1 w-full overflow-hidden rounded bg-muted"
            tip={{ title: "Crawling the sitemap", rows: [{ label: "Done", value: `${Math.round(pct)}%`, swatchClass: "bg-primary", strong: true, note: note ?? undefined }] }}
          >
            <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, pct)}%` }} />
          </Tip>
        )}
        {note && (
          <p className={"text-sm" + (summary?.error ? " text-destructive" : " text-muted-foreground")}>{note}</p>
        )}
      </div>

      {summary && summary.sitemaps.length > 0 && <SitemapReport summary={summary} />}

      {rows.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No pages discovered yet"
          description="Enter the client's website above and crawl its sitemap to build the page inventory."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>
              <span className="font-semibold text-foreground">{fmtInt(rows.length)}</span> page
              {rows.length === 1 ? "" : "s"}
            </span>
            {bySitemap.length > 1 &&
              bySitemap.map(([sm, n]) => (
                <span key={sm} className="text-xs">
                  {fmtInt(n)} · {shortSitemap(sm)}
                </span>
              ))}
          </div>

          <PlacesPanel places={places} busy={busy} onResolve={() => void resolvePlaces()} />

          <GeneratePanel projectId={projectId} busy={busy} />

          <LiveAuditPanel report={report} busy={busy} onRun={() => void auditLive()} />

          <div className="flex flex-wrap items-center gap-1.5">
            <KindChip label={`All ${fmtInt(rows.length)}`} active={kindFilter === "all"} onClick={() => setKindFilter("all")} />
            {unconfirmed > 0 && (
              <KindChip
                label={`${fmtInt(unconfirmed)} unconfirmed`}
                warn
                active={kindFilter === "unconfirmed"}
                onClick={() => setKindFilter("unconfirmed")}
              />
            )}
            {[...tally.entries()]
              .sort((a, b) => b[1].total - a[1].total)
              .map(([k, v]) => (
                <KindChip
                  key={k}
                  label={`${fmtInt(v.total)} ${k === "unknown" ? "unclassified" : PAGE_KIND_LABEL[k as PageKind]}`}
                  hint={`${v.confirmed} of ${v.total} confirmed by you`}
                  active={kindFilter === k}
                  onClick={() => setKindFilter(k === "unknown" ? "all" : (k as PageKind))}
                />
              ))}
            <span className="flex-1" />
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              title="Re-guess every unconfirmed page, now that the whole site is known. Anything you confirmed is left alone."
              onClick={() => void reguess()}
            >
              <Wand2 className="h-3.5 w-3.5" /> Re-guess
            </Button>
            <Button
              size="sm"
              disabled={busy || unconfirmed === 0}
              title="Accept the remaining guesses as they stand."
              onClick={() => void acceptAll()}
            >
              <Check className="h-3.5 w-3.5" /> Confirm {unconfirmed > 0 ? fmtInt(unconfirmed) : "all"}
            </Button>
          </div>

          <div className="overflow-hidden rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-card text-[10px] uppercase tracking-wide text-muted-foreground">
                  <th className="w-10 px-3 py-1.5 text-right font-medium">#</th>
                  <th className="px-3 py-1.5 text-left font-medium">Path</th>
                  <th
                    className="w-40 px-3 py-1.5 text-left font-medium"
                    title="What this page is. Italic means it is our guess — picking one confirms it."
                  >
                    Kind
                  </th>
                  <th className="w-40 px-3 py-1.5 text-left font-medium" title="The sitemap's own lastmod. Self-reported by the site.">
                    Last modified
                  </th>
                  <th className="w-44 px-3 py-1.5 text-left font-medium">Listed in</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((p, i) => (
                  <tr key={p.id} className="hover:bg-muted/20">
                    <td className="px-3 py-1.5 text-right text-xs text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-1.5 font-medium">
                      <span className="break-all">{pathOf(p.url)}</span>
                    </td>
                    <td className="px-3 py-1.5">
                      <select
                        value={p.kind ?? ""}
                        onChange={(e) => void setPageKind(p.id, e.target.value as PageKind)}
                        title={p.kindConfirmed ? "Confirmed by you" : "Our guess — pick one to confirm it"}
                        className={
                          "h-7 w-full rounded-md border bg-background px-1.5 text-xs " +
                          (p.kindConfirmed ? "" : "italic text-muted-foreground")
                        }
                      >
                        {!p.kind && <option value="">— unclassified —</option>}
                        {(Object.keys(PAGE_KIND_LABEL) as PageKind[]).map((k) => (
                          <option key={k} value={k}>
                            {PAGE_KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">{fmtLastmod(p.lastmod)}</td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">{shortSitemap(p.sitemap)}</td>
                    <td className="px-1 py-1.5">
                      {/* The URL came out of the client's sitemap, which
                          anyone who controls that site writes. http(s) only:
                          React renders a javascript: href as given. */}
                      {safeHref(p.url) && (
                        <a
                          href={safeHref(p.url)}
                          target="_blank"
                          rel="noreferrer"
                          title={p.url}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ScrollView>
  );
}

/**
 * What the schema already on the site is worth.
 *
 * This is the whole reason the validator exists before the generator: every one
 * of these sites has JSON-LD on it today, and until now the only way to know
 * whether a page was sound was to open it and read the markup.
 */
function LiveAuditPanel({
  report,
  busy,
  onRun,
}: {
  report: AuditReport | null;
  busy: boolean;
  onRun: () => void;
}) {
  const [openUrl, setOpenUrl] = React.useState<string | null>(null);
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
        <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
        <h3 className="text-xs font-semibold">Schema on the live site</h3>
        <span className="text-xs text-muted-foreground">
          {report
            ? `${report.clean} of ${report.scanned} clean · ${report.withSchema} publish any schema at all${report.partial ? " · INCOMPLETE" : ""}`
            : "Reads the markup these pages already publish and grades it."}
        </span>
        <span className="flex-1" />
        <Button variant="outline" size="sm" disabled={busy} onClick={onRun}>
          <ShieldCheck className="h-3.5 w-3.5" /> Check live schema
        </Button>
      </div>

      {/* Above the grades, because every grade below is about a subset. */}
      {report?.partial && (
        <p className="flex items-start gap-1.5 border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          {report.partial}
        </p>
      )}

      {report && report.byCode.length > 0 && (
        <div className="divide-y border-b">
          {report.byCode.slice(0, 10).map((c) => (
            <div key={c.code} className="flex items-start gap-2 px-3 py-1.5 text-xs">
              <span
                className={
                  "mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium " +
                  (c.severity === "error" ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-400")
                }
              >
                {c.pages}
              </span>
              <span className="text-muted-foreground">{c.message}</span>
            </div>
          ))}
        </div>
      )}

      {report && report.verdicts.length > 0 && (
        <table className="w-full text-sm">
          <tbody className="divide-y">
            {report.verdicts.map((v) => (
              <React.Fragment key={v.url}>
                <tr className="cursor-pointer hover:bg-muted/20" onClick={() => setOpenUrl(openUrl === v.url ? null : v.url)}>
                  <td className="px-3 py-1.5 text-xs">
                    <span className="break-all">{pathOf(v.url)}</span>
                  </td>
                  <td className="w-24 px-3 py-1.5 text-right text-xs text-muted-foreground">
                    {v.blocks === 0 ? "no schema" : `${v.blocks} block${v.blocks === 1 ? "" : "s"}`}
                  </td>
                  <td className="w-28 px-3 py-1.5 text-right text-xs">
                    {v.errors > 0 ? (
                      <span className="text-destructive">{v.errors} error{v.errors === 1 ? "" : "s"}</span>
                    ) : v.warnings > 0 ? (
                      <span className="text-amber-600 dark:text-amber-400">{v.warnings} warning{v.warnings === 1 ? "" : "s"}</span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400">clean</span>
                    )}
                  </td>
                </tr>
                {openUrl === v.url && (
                  <tr>
                    <td colSpan={3} className="bg-muted/20 px-3 py-2">
                      {v.fetchError && <p className="text-xs text-destructive">Could not read the page: {v.fetchError}</p>}
                      {v.findings.length === 0 && !v.fetchError && (
                        <p className="text-xs text-muted-foreground">Nothing wrong with this one.</p>
                      )}
                      <ul className="space-y-1">
                        {v.findings.map((f, i) => (
                          <li key={i} className="flex items-start gap-2 text-xs">
                            <span className={"mt-0.5 shrink-0 font-mono text-[10px] " + (f.severity === "error" ? "text-destructive" : "text-amber-600 dark:text-amber-400")}>
                              {f.code}
                            </span>
                            <span className="text-muted-foreground">
                              {f.message}
                              {f.path ? <span className="ml-1 opacity-60">({f.path})</span> : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * The places this client serves, and whether each is a real entity yet.
 *
 * Shown next to the pages because the two together are what the markup is built
 * from, and because an unresolved place is a hole the operator can close in a
 * click rather than a silent gap discovered later. Ambiguity is offered as a
 * choice, never settled automatically — "Lakewood" alone matches twenty towns.
 */
function PlacesPanel({
  places,
  busy,
  onResolve,
}: {
  places: PlaceRef[];
  busy: boolean;
  onResolve: () => void;
}) {
  const needsChoice = places.filter((p) => p.resolution === "ambiguous");
  const unresolved = places.filter((p) => p.resolution === "unresolved").length;
  const resolved = places.filter((p) => p.resolution === "resolved" || p.resolution === "manual").length;

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
        <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
        <h3 className="text-xs font-semibold">Service areas</h3>
        <span className="text-xs text-muted-foreground">
          {places.length === 0
            ? "None yet — they come from the client's areas and its location pages."
            : `${resolved} of ${places.length} resolved${unresolved ? ` · ${unresolved} not looked up` : ""}${needsChoice.length ? ` · ${needsChoice.length} need a choice` : ""}`}
        </span>
        <span className="flex-1" />
        <Button variant="outline" size="sm" disabled={busy || places.length === 0} onClick={onResolve}>
          <Globe className="h-3.5 w-3.5" /> Resolve
        </Button>
      </div>

      {places.length > 0 && (
        <div className="flex flex-wrap gap-1.5 p-3">
          {places.map((p) => (
            <span
              key={p.id}
              title={
                p.qid
                  ? `${p.qid}${p.containedIn ? ` · ${p.containedIn}` : ""}`
                  : p.resolution === "ambiguous"
                    ? `${p.candidates?.length ?? 0} possible places — pick one below`
                    : p.resolution === "none"
                      ? "Wikidata has no matching place"
                      : "Not looked up yet"
              }
              className={
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs " +
                (p.qid
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : p.resolution === "ambiguous"
                    ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                    : p.resolution === "none"
                      ? "bg-destructive/10 text-destructive"
                      : "border border-dashed text-muted-foreground")
              }
            >
              {p.name}
              {p.region ? <span className="opacity-60">{p.region}</span> : null}
              {/* A pick is the one answer no lookup overrules, so it needs
                  an undo of its own — without one a mis-click was permanent. */}
              {p.resolution === "manual" && (
                <button
                  className="ml-0.5 opacity-60 hover:opacity-100"
                  title="Undo this pick — the place is looked up again and offered as a choice again"
                  onClick={() => {
                    if (window.confirm(`Undo the pick for ${p.name}? Every client that serves it will need it chosen again.`)) {
                      void resetPlace(p.id);
                    }
                  }}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {needsChoice.map((p) => (
        <div key={p.id} className="border-t px-3 py-2">
          <p className="text-xs">
            <span className="font-medium">{p.name}</span>{" "}
            <span className="text-muted-foreground">
              matches {p.candidates?.length ?? 0} places. Which one?
            </span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(p.candidates ?? []).slice(0, 12).map((c) => (
              <button
                key={c.qid}
                className="rounded border px-2 py-1 text-left text-[11px] hover:bg-muted"
                onClick={() => void choosePlace(p.id, c.qid)}
                title={c.wikipedia}
              >
                <span className="font-medium">{c.qid}</span>
                {c.description ? <span className="ml-1 text-muted-foreground">{c.description}</span> : null}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A count that is also a filter. Clicking one is the fast way to check a whole
 *  kind at once rather than reading 200 rows in order. */
function KindChip({
  label,
  hint,
  active,
  warn,
  onClick,
}: {
  label: string;
  hint?: string;
  active: boolean;
  warn?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={hint}
      className={
        "rounded-full border px-2.5 py-1 text-xs transition-colors " +
        (active
          ? "border-primary bg-primary text-primary-foreground"
          : warn
            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-400"
            : "hover:bg-muted")
      }
    >
      {label}
    </button>
  );
}

/** Which sitemaps answered, and what each gave up. Shown because "0 pages" has
 *  several very different causes and the operator has to be able to tell which. */
function SitemapReport({ summary }: { summary: CrawlSummary }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2">
        <h3 className="text-xs font-semibold">Sitemaps checked</h3>
        <span className="text-xs text-muted-foreground">
          {summary.robotsSitemaps > 0
            ? `${summary.robotsSitemaps} named in robots.txt`
            : "none named in robots.txt — common paths tried"}
        </span>
      </div>
      <table className="w-full text-sm">
        <tbody className="divide-y">
          {summary.sitemaps.map((s) => (
            <tr key={s.url} className="hover:bg-muted/20">
              <td className="w-16 px-3 py-1.5">
                <span
                  className={
                    "rounded px-1.5 py-0.5 text-xs font-medium " +
                    (s.status >= 200 && s.status < 300
                      ? "bg-emerald-500/10 text-emerald-600"
                      : "bg-destructive/10 text-destructive")
                  }
                >
                  {s.status || "ERR"}
                </span>
              </td>
              <td className="px-3 py-1.5 text-xs">
                <span className="break-all">{s.url}</span>
                {s.index && <span className="ml-1.5 text-muted-foreground">(index)</span>}
              </td>
              <td className="w-24 px-3 py-1.5 text-right text-xs text-muted-foreground">
                {s.error ? (
                  <span className="inline-flex items-center gap-1 text-destructive">
                    <AlertTriangle className="h-3 w-3" /> {s.error}
                  </span>
                ) : (
                  `${fmtInt(s.urls)} ${s.index ? "sitemap" : "URL"}${s.urls === 1 ? "" : "s"}`
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A value that reads like a domain rather than a business name. */
function domainish(v?: string): string {
  const s = (v ?? "").trim();
  return s && !/\s/.test(s) && /\.[a-z]{2,}$/i.test(s.replace(/\/.*$/, "")) ? s : "";
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search === "/" ? "/" : u.pathname + u.search;
  } catch {
    return url;
  }
}

/** The sitemap filename alone; the full URL is the same for every row. */
function shortSitemap(url?: string): string {
  if (!url) return "—";
  try {
    return new URL(url).pathname.replace(/^\//, "") || url;
  } catch {
    return url;
  }
}

/** lastmod is whatever the site wrote — an ISO stamp, a bare date, or junk.
 *  Shown as a date when it parses and verbatim when it does not, rather than
 *  silently dropping a value the operator might want to see. */
function fmtLastmod(v?: string): string {
  if (!v) return "—";
  const t = Date.parse(v);
  return Number.isNaN(t) ? v : new Date(t).toISOString().slice(0, 10);
}
