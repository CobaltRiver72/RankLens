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
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Globe, RefreshCw, Trash2, ExternalLink, AlertTriangle, Check, Wand2, X } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import type { ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, chipVariants } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { COL_W, ICON } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { cn, fmtInt } from "@/lib/utils";
import {
  crawlSite,
  clearSitePages,
  reclassify,
  setPageKind,
  confirmKinds,
  kindTally,
  type CrawlSummary,
  type SitePage,
} from "@/lib/schema/sitePages";
import { PAGE_KIND_LABEL, type PageKind } from "@/lib/schema/pageKinds";
import { resolveProjectPlaces, choosePlace, resetPlace, placesForProject, notePlaces, type PlaceRef } from "@/lib/schema/places";
import { ShieldCheck } from "lucide-react";
import { auditLiveSchema, type AuditReport, type PageVerdict } from "@/lib/schema/liveAudit";
import { GeneratePanel, ProblemList } from "@/views/schema/GeneratePanel";
import { SmallTable } from "@/views/schema/SmallTable";
import { safeHref } from "@/lib/safeHref";

/** "1 page", "12 pages". */
const plural = (n: number, word: string) => `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;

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
  const [noteBad, setNoteBad] = React.useState(false);
  /** The line under the crawl form: what the last job said. `bad` when it failed. */
  const say = (text: string, bad = false) => {
    setNote(text);
    setNoteBad(bad);
  };
  const [summary, setSummary] = React.useState<CrawlSummary | null>(null);

  // The run report belongs to the client it was run for. Without this, switching
  // clients left the previous one's sitemap table and its "no sitemap found"
  // error sitting above the new client's empty inventory, which reads as a
  // finding about the wrong business.
  React.useEffect(() => {
    setSummary(null);
    setNote("");
    setNoteBad(false);
  }, [projectId]);

  const rows = React.useMemo(() => {
    const list = (pages ?? []).slice();
    list.sort((a, b) => a.urlKey.localeCompare(b.urlKey));
    return list;
  }, [pages]);

  const [kindFilter, setKindFilter] = React.useState<PageKind | "all" | "unconfirmed" | "unclassified">("all");

  // Counts per kind, and how many of each a human has agreed to. The second
  // number is the one that matters: an unconfirmed kind is this app's opinion,
  // and nothing downstream may publish an opinion as a fact.
  const tally = React.useMemo(() => kindTally(rows), [rows]);
  const unconfirmed = React.useMemo(() => rows.filter((p) => p.kind && !p.kindConfirmed).length, [rows]);

  const shown = React.useMemo(() => {
    if (kindFilter === "all") return rows;
    if (kindFilter === "unconfirmed") return rows.filter((p) => !p.kindConfirmed);
    if (kindFilter === "unclassified") return rows.filter((p) => !p.kind);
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
    say("");
    setPct(0);
    setSummary(null);
    try {
      const res = await crawlSite(pid, site, (p, m) => {
        if (!live(pid)) return;
        setPct(p);
        say(m);
      });
      if (live(pid)) {
        setSummary(res);
        if (res.error) say(res.error, true);
        else
          say(
            `Found ${plural(res.found, "page")}.` +
              (res.offSite > 0 ? ` ${plural(res.offSite, "link")} pointed off this site and ${res.offSite === 1 ? "was" : "were"} skipped.` : "") +
              (res.truncated ? " Stopped at the limit, so there may be more." : ""),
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
    } catch {
      if (live(pid)) say("The crawl did not finish. Check the address and try again.", true);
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
    say("");
    try {
      const r = await resolveProjectPlaces(pid, (p, m) => { if (live(pid)) { setPct(p); say(m); } });
      // Service areas are the project's Enrichment rules, not a Client tab
      // field — the note used to send the operator to a box that is not there.
      if (live(pid)) {
        say(
          r.asked === 0
            ? "Nothing to look up. Add service-area cities under Enrichment rules on the project menu, or classify some location pages."
            : `${r.resolved} resolved · ${r.ambiguous} need a choice · ${r.none} not found${r.failed ? ` · ${r.failed} failed` : ""}.`,
        );
      }
    } catch {
      if (live(pid)) say("The places could not be looked up. Try again in a minute.", true);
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
    say("");
    setReport(null);
    try {
      // The pages that earn money first. Two hundred blog posts can wait, and
      // scanning them all on a first look just makes the answer slower.
      const r = await auditLiveSchema(
        pid,
        { kinds: ["home", "service", "serviceshub", "location", "locindex", "about", "contact"], limit: 40 },
        (p, m) => { if (live(pid)) { setPct(p); say(m); } },
      );
      if (live(pid)) {
        setReport(r);
        // A scan that stopped early says so FIRST: "12 of 12 clean" over a run
        // that read 12 of 40 is a total failure dressed as a pass.
        say(
          r.scanned === 0
            ? "No pages of those kinds yet. Crawl the site and classify some first."
            : r.partial
              ? `${r.partial} ${r.clean} of the ${r.scanned} read publish schema with no errors.`
              : `${r.clean} of ${plural(r.scanned, "page")} publish schema with no errors.`,
        );
      }
    } catch {
      if (live(pid)) say("The live pages could not be checked. Try again in a minute.", true);
    } finally {
      done(pid);
      if (live(pid)) setPct(0);
    }
  }

  async function reguess() {
    if (!projectId || busy) return;
    const r = await reclassify(projectId);
    say(
      r.changed === 0
        ? `Nothing changed. ${plural(r.skipped, "page")} you confirmed ${r.skipped === 1 ? "was" : "were"} left alone.`
        : `Re-guessed ${plural(r.changed, "page")}. ${fmtInt(r.skipped)} you confirmed ${r.skipped === 1 ? "was" : "were"} left alone.`,
    );
  }

  async function acceptAll() {
    if (!projectId || busy) return;
    const n = await confirmKinds(projectId);
    say(`Confirmed ${plural(n, "page kind")}.`);
  }

  async function clearAll() {
    if (!projectId) return;
    const n = await clearSitePages(projectId);
    setSummary(null);
    say(`Cleared ${plural(n, "page")}.`);
  }

  // The page's column: the kind of every page is a drop-down that confirms the pick, a guess says so and can be confirmed in one click.
  const columns = React.useMemo<ColumnDef<SitePage, unknown>[]>(
    () => [
      {
        id: "path",
        header: "Path",
        size: COL_W.primary,
        accessorFn: (p) => pathOf(p.url),
        cell: ({ row }) => (
          <span className="block truncate font-medium" title={row.original.url}>
            {pathOf(row.original.url)}
          </span>
        ),
        meta: { label: "Path", filterType: "text" } satisfies ColumnMetaRL,
      },
      {
        id: "kind",
        header: "Kind",
        size: COL_W.text,
        accessorFn: (p) => (p.kind ? PAGE_KIND_LABEL[p.kind] : "Unclassified"),
        cell: ({ row }) => <KindSelect page={row.original} />,
        meta: { label: "Kind" } satisfies ColumnMetaRL,
      },
      {
        id: "confirmed",
        header: "Confirmed",
        size: COL_W.number,
        accessorFn: (p) => (p.kindConfirmed ? "Yes" : p.kind ? "Guess" : "—"),
        cell: ({ row }) => <ConfirmKind page={row.original} />,
        meta: { label: "Confirmed" } satisfies ColumnMetaRL,
      },
      {
        id: "lastmod",
        header: "Last modified",
        size: COL_W.number,
        accessorFn: (p) => p.lastmod ?? "",
        cell: ({ row }) => <span title="The sitemap's own date. The site writes it, so it is not proof.">{fmtLastmod(row.original.lastmod)}</span>,
        meta: { label: "Last modified", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "open",
        header: "Open",
        size: COL_W.narrow,
        enableSorting: false,
        cell: ({ row }) => {
          // The URL came out of the client's sitemap, which anyone who controls that site writes. http(s) only:
          // React renders a javascript: href as given.
          const href = safeHref(row.original.url);
          return href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              title={row.original.url}
              aria-label={`Open ${pathOf(row.original.url)} in a new tab`}
              className="inline-flex text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className={ICON.button} aria-hidden />
            </a>
          ) : null;
        },
        meta: { label: "Open page", exportSkip: true } satisfies ColumnMetaRL,
      },
    ],
    [],
  );

  if (!projectId) {
    return (
      <ScrollView>
        <PageHeader title="Schema" subtitle="Every page the client's site publishes: the inventory the markup will be built on." />
        <EmptyState icon={Globe} title="Pick a client" description="Choose a client in the sidebar to see its pages and build its schema." />
      </ScrollView>
    );
  }

  const filters = (
    <>
      <FilterChip label={`All ${fmtInt(rows.length)}`} active={kindFilter === "all"} onClick={() => setKindFilter("all")} />
      {unconfirmed > 0 && (
        <FilterChip label={`${fmtInt(unconfirmed)} unconfirmed`} warn active={kindFilter === "unconfirmed"} onClick={() => setKindFilter("unconfirmed")} />
      )}
      {[...tally.entries()]
        .sort((a, b) => b[1].total - a[1].total)
        .map(([k, v]) => {
          const value = k === "unknown" ? "unclassified" : k;
          return (
            <FilterChip
              key={k}
              label={`${fmtInt(v.total)} ${k === "unknown" ? "unclassified" : PAGE_KIND_LABEL[k]}`}
              hint={`${v.confirmed} of ${v.total} confirmed by you`}
              active={kindFilter === value}
              onClick={() => setKindFilter(value)}
            />
          );
        })}
    </>
  );

  return (
    <ScrollView>
      <PageHeader
        title="Schema"
        subtitle="Every page the client's site publishes: the inventory the markup will be built on."
        actions={
          rows.length > 0 ? (
            <ConfirmCost variant="destructive" label={`Clear ${plural(rows.length, "page")}`} icon={<Trash2 />} disabled={busy} onConfirm={clearAll} />
          ) : undefined
        }
      />

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Website" className="min-w-[18rem] flex-1">
            <Input
              value={site}
              placeholder="https://example.com"
              disabled={busy}
              onChange={(e) => setSite(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void run();
              }}
            />
          </Field>
          <Button onClick={() => void run()} disabled={busy || !site.trim()}>
            <RefreshCw className={cn(busy && "animate-spin")} />
            {busy ? "Crawling…" : rows.length > 0 ? "Re-crawl" : "Crawl sitemap"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Reads robots.txt and the sitemaps it points at. The pages themselves are not fetched, so this
          costs nothing and can be re-run as often as you like.
        </p>
        {busy && (
          <Progress
            value={Math.max(3, pct)}
            label={`Working: ${Math.round(pct)}%`}
            tip={{ title: "Working", rows: [{ label: "Done", value: `${Math.round(pct)}%`, swatchClass: "bg-primary", strong: true, note: note || undefined }] }}
          />
        )}
        {note && <Note tone={noteBad ? "bad" : "info"}>{note}</Note>}
      </Card>

      {summary && summary.sitemaps.length > 0 && <SitemapReport summary={summary} />}

      {rows.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="No pages discovered yet"
          description="Enter the client's website above and crawl its sitemap to build the page inventory."
        />
      ) : (
        <>
          <Section
            title="Pages"
            description={`${plural(rows.length, "page")} found. Pick a kind for each, or confirm our guesses.`}
            actions={
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  title="Re-guess every unconfirmed page, now that the whole site is known. Anything you confirmed is left alone."
                  onClick={() => void reguess()}
                >
                  <Wand2 /> Re-guess
                </Button>
                <Button variant="outline" size="sm" disabled={busy || unconfirmed === 0} title="Accept the remaining guesses as they stand." onClick={() => void acceptAll()}>
                  <Check /> Confirm {unconfirmed > 0 ? fmtInt(unconfirmed) : "all"}
                </Button>
              </>
            }
          >
            <SmallTable<SitePage>
              rows={shown}
              getId={(p) => p.id}
              columns={columns}
              searchText={(p) => `${p.url} ${p.kind ? PAGE_KIND_LABEL[p.kind] : "unclassified"}`}
              searchPlaceholder="Search pages…"
              exportName="ranklens-schema-pages"
              toolbarLeft={filters}
              groupBy={
                bySitemap.length > 1
                  ? { key: (p) => shortSitemap(p.sitemap), heading: (name, rs) => `${name} · ${fmtInt(rs.length)}` }
                  : undefined
              }
              title={(p) => (
                <span className="block truncate font-medium" title={p.url}>
                  {pathOf(p.url)}
                </span>
              )}
              stats={(p) => [
                { label: "Kind", value: <KindSelect page={p} /> },
                { label: "Confirmed", value: <ConfirmKind page={p} /> },
                { label: "Last modified", value: fmtLastmod(p.lastmod) },
              ]}
              onOpen={(p) => {
                const href = safeHref(p.url);
                if (href) window.open(href, "_blank", "noopener,noreferrer");
              }}
              openLabel="Open page"
              openOnRowClick={false}
              noun="pages"
              hint="The kind says what each page is, and what markup it gets. Picking a kind confirms it."
            />
          </Section>

          <PlacesPanel places={places} busy={busy} onResolve={() => void resolvePlaces()} />

          <LiveAuditPanel report={report} busy={busy} onRun={() => void auditLive()} />

          <GeneratePanel projectId={projectId} busy={busy} />
        </>
      )}
    </ScrollView>
  );
}

/** The kind of one page: a drop-down, and picking one confirms it. */
function KindSelect({ page: p }: { page: SitePage }) {
  return (
    <Select
      size="sm"
      className="w-full"
      value={p.kind ?? ""}
      onChange={(e) => void setPageKind(p.id, e.target.value as PageKind)}
      aria-label={`Kind of ${pathOf(p.url)}`}
      title={p.kindConfirmed ? "Confirmed by you" : "Our guess. Pick one to confirm it."}
    >
      {!p.kind && <option value="">Unclassified</option>}
      {(Object.keys(PAGE_KIND_LABEL) as PageKind[]).map((k) => (
        <option key={k} value={k}>
          {PAGE_KIND_LABEL[k]}
        </option>
      ))}
    </Select>
  );
}

/** A guess can be confirmed as it stands; a confirmed kind says so; a page with no kind has nothing to confirm. */
function ConfirmKind({ page: p }: { page: SitePage }) {
  if (!p.kind) return <span className="text-muted-foreground">—</span>;
  if (p.kindConfirmed) return <span className="text-muted-foreground">Confirmed</span>;
  const kind = p.kind;
  return (
    <Button type="button" variant="outline" size="xs" title="This is our guess. Confirm it, or pick another kind." onClick={() => void setPageKind(p.id, kind)}>
      Confirm
    </Button>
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
  const [open, setOpen] = React.useState<PageVerdict | null>(null);
  const columns = React.useMemo<ColumnDef<PageVerdict, unknown>[]>(
    () => [
      {
        id: "page",
        header: "Page",
        size: COL_W.primary,
        accessorFn: (v) => pathOf(v.url),
        cell: ({ row }) => (
          <span className="block truncate font-medium" title={row.original.url}>
            {pathOf(row.original.url)}
          </span>
        ),
        meta: { label: "Page" } satisfies ColumnMetaRL,
      },
      {
        id: "blocks",
        header: "Schema found",
        size: COL_W.number,
        accessorFn: (v) => v.blocks,
        cell: ({ row }) => blocksText(row.original),
        meta: { label: "Schema found", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "result",
        header: "Result",
        size: COL_W.status,
        accessorFn: (v) => v.errors * 1000 + v.warnings,
        cell: ({ row }) => <VerdictChip v={row.original} />,
        meta: { label: "Result", exportValue: (v: PageVerdict) => (v.errors > 0 ? `${v.errors} errors` : v.warnings > 0 ? `${v.warnings} warnings` : "clean") } satisfies ColumnMetaRL,
      },
    ],
    [],
  );
  return (
    <Section
      title="Schema on the live site"
      description={
        report
          ? `${report.clean} of ${report.scanned} clean · ${report.withSchema} publish any schema at all${report.partial ? " · incomplete" : ""}`
          : "Reads the markup these pages already publish and grades it."
      }
      actions={
        <Button variant="outline" size="sm" disabled={busy} onClick={onRun}>
          <ShieldCheck /> Check live schema
        </Button>
      }
    >
      {/* Above the grades, because every grade below is about a subset. */}
      {report?.partial && <Note tone="warning">{report.partial}</Note>}

      {report && report.byCode.length > 0 && <ProblemList items={report.byCode.slice(0, 10)} />}

      {report && report.verdicts.length > 0 && (
        <SmallTable<PageVerdict>
          rows={report.verdicts}
          getId={(v) => v.url}
          columns={columns}
          searchText={(v) => v.url}
          searchPlaceholder="Search pages…"
          exportName="ranklens-live-schema"
          title={(v) => (
            <span className="block truncate font-medium" title={v.url}>
              {pathOf(v.url)}
            </span>
          )}
          stats={(v) => [
            { label: "Schema found", value: blocksText(v) },
            { label: "Result", value: <VerdictChip v={v} /> },
          ]}
          onOpen={setOpen}
          openLabel="See what is wrong"
          noun="pages"
          hint="Click a row to see what is wrong with that page."
        />
      )}

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent width="max-w-xl">
          {open && (
            <div className="flex h-full min-h-0 flex-col">
              <div className="border-b p-4 pr-12">
                <DialogPrimitive.Title className="break-words text-base font-semibold">{pathOf(open.url)}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <VerdictChip v={open} />
                  <span>{blocksText(open)}</span>
                  {open.kind && <span>{PAGE_KIND_LABEL[open.kind]}</span>}
                </DialogPrimitive.Description>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-sm scrollbar-thin">
                {safeHref(open.url) && (
                  <a className="inline-flex items-center gap-1 break-all text-primary hover:underline" href={safeHref(open.url)} target="_blank" rel="noreferrer">
                    {open.url} <ExternalLink className={cn(ICON.inline, "shrink-0")} aria-hidden />
                  </a>
                )}
                {open.fetchError && <Note tone="bad">This page could not be read. Check that it is live, then check again.</Note>}
                {open.findings.length === 0 && !open.fetchError && <p className="text-muted-foreground">Nothing wrong with this one.</p>}
                <ul className="space-y-2">
                  {open.findings.map((f, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Chip variant={f.severity === "error" ? "bad" : "warning"} className="mt-0.5" title={f.code}>
                        {f.severity === "error" ? "Error" : "Warning"}
                      </Chip>
                      <span className="min-w-0 flex-1 text-muted-foreground [overflow-wrap:anywhere]">
                        {f.message}
                        {f.path ? <span className="ml-1 text-xs opacity-70">({f.path})</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </Section>
  );
}

const blocksText = (v: PageVerdict) => (v.blocks === 0 ? "no schema" : plural(v.blocks, "block"));

/** The grade of one page: errors first, then warnings; a clean page is plain text, not a chip. */
function VerdictChip({ v }: { v: PageVerdict }) {
  if (v.errors > 0) return <Chip variant="bad">{plural(v.errors, "error")}</Chip>;
  if (v.warnings > 0) return <Chip variant="warning">{plural(v.warnings, "warning")}</Chip>;
  return <span className="text-muted-foreground">Clean</span>;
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
  // The pick being undone: a pick is the one answer no lookup overrules, so it has an undo of its own, and the undo asks first.
  const [undoing, setUndoing] = React.useState<PlaceRef | null>(null);

  return (
    <Section
      title="Service areas"
      description={
        places.length === 0
          ? "None yet. They come from the client's areas and its location pages."
          : `${resolved} of ${places.length} resolved${unresolved ? ` · ${unresolved} not looked up` : ""}${needsChoice.length ? ` · ${needsChoice.length} need a choice` : ""}`
      }
      actions={
        <Button variant="outline" size="sm" disabled={busy || places.length === 0} onClick={onResolve}>
          <Globe /> Resolve
        </Button>
      }
    >
      {places.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {places.map((p) => {
            const variant = p.qid ? "good" : p.resolution === "ambiguous" ? "warning" : p.resolution === "none" ? "bad" : "tag";
            const status =
              p.qid ? "" : p.resolution === "ambiguous" ? " · pick one" : p.resolution === "none" ? " · not found" : " · not looked up";
            return (
              <Chip
                key={p.id}
                variant={variant}
                title={
                  p.qid
                    ? `${p.qid}${p.containedIn ? ` · ${p.containedIn}` : ""}`
                    : p.resolution === "ambiguous"
                      ? `${p.candidates?.length ?? 0} possible places: pick one below`
                      : p.resolution === "none"
                        ? "Wikidata has no matching place"
                        : "Not looked up yet"
                }
              >
                {p.name}
                {p.region ? `, ${p.region}` : ""}
                {status}
                {p.resolution === "manual" && (
                  <button
                    type="button"
                    className="ml-1 inline-flex rounded-full opacity-70 hover:opacity-100"
                    aria-label={`Undo the pick for ${p.name}`}
                    title="Undo this pick: the place is looked up again and offered as a choice again"
                    onClick={() => setUndoing(p)}
                  >
                    <X className={ICON.chip} aria-hidden />
                  </button>
                )}
              </Chip>
            );
          })}
        </div>
      )}

      {undoing && (
        <Note
          tone="warning"
          actions={
            <>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  void resetPlace(undoing.id);
                  setUndoing(null);
                }}
              >
                Undo pick
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setUndoing(null)}>
                Cancel
              </Button>
            </>
          }
        >
          Undo the pick for {undoing.name}? Every client that serves it will need it chosen again.
        </Note>
      )}

      {needsChoice.length > 0 && (
        <Card className="divide-y">
          {needsChoice.map((p) => (
            <div key={p.id} className="space-y-2 p-4">
              <p className="text-sm">
                <span className="font-medium">{p.name}</span>{" "}
                <span className="text-muted-foreground">matches {p.candidates?.length ?? 0} places. Which one?</span>
              </p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {(p.candidates ?? []).slice(0, 12).map((c) => (
                  <li key={c.qid} className="min-w-0">
                    <button
                      type="button"
                      className="block h-full w-full rounded-md border bg-card px-3 py-2 text-left hover:bg-accent"
                      onClick={() => void choosePlace(p.id, c.qid)}
                      title={`${c.qid}${c.wikipedia ? ` · ${c.wikipedia}` : ""}`}
                    >
                      <span className="block truncate text-sm font-medium">
                        {c.label}
                        {c.containedIn ? `, ${c.containedIn}` : ""}
                      </span>
                      {(c.description || c.kind) && <span className="block truncate text-xs text-muted-foreground">{c.description ?? c.kind}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      )}
    </Section>
  );
}

/** A count that is also a filter. Clicking one is the fast way to check a whole
 *  kind at once rather than reading 200 rows in order. */
function FilterChip({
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
      type="button"
      onClick={onClick}
      title={hint}
      aria-pressed={active}
      className={cn(
        chipVariants({ variant: warn ? "warning" : "neutral" }),
        "cursor-pointer px-3 py-1 outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        active && "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground",
      )}
    >
      {label}
    </button>
  );
}

/** Which sitemaps answered, and what each gave up. Shown because "0 pages" has
 *  several very different causes and the operator has to be able to tell which. */
function SitemapReport({ summary }: { summary: CrawlSummary }) {
  type Hit = CrawlSummary["sitemaps"][number];
  const ok = (s: Hit) => s.status >= 200 && s.status < 300;
  const result = (s: Hit) => (s.error ? s.error : `${plural(s.urls, s.index ? "sitemap" : "URL")}`);
  const columns = React.useMemo<ColumnDef<Hit, unknown>[]>(
    () => [
      {
        id: "status",
        header: "Status",
        size: COL_W.number,
        accessorFn: (s) => s.status,
        cell: ({ row }) => <Chip variant={ok(row.original) ? "good" : "bad"}>{row.original.status || "No answer"}</Chip>,
        meta: { label: "Status" } satisfies ColumnMetaRL,
      },
      {
        id: "url",
        header: "Sitemap",
        size: COL_W.primary,
        accessorFn: (s) => s.url,
        cell: ({ row }) => (
          <span className="block truncate" title={row.original.url}>
            {row.original.url}
            {row.original.index && <span className="ml-1.5 text-muted-foreground">(index)</span>}
          </span>
        ),
        meta: { label: "Sitemap" } satisfies ColumnMetaRL,
      },
      {
        id: "result",
        header: "Found",
        size: COL_W.text,
        accessorFn: (s) => s.urls,
        cell: ({ row }) =>
          row.original.error ? (
            <span className="inline-flex max-w-full items-center gap-1 text-bad" title={row.original.error}>
              <AlertTriangle className={cn(ICON.inline, "shrink-0")} aria-hidden />
              <span className="truncate">{row.original.error}</span>
            </span>
          ) : (
            result(row.original)
          ),
        meta: { label: "Found", exportValue: (s: Hit) => (s.error ? s.error : s.urls) } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (
    <Section
      title="Sitemaps checked"
      description={summary.robotsSitemaps > 0 ? `${summary.robotsSitemaps} named in robots.txt` : "None named in robots.txt, so the common paths were tried."}
    >
      <SmallTable<Hit>
        rows={summary.sitemaps}
        getId={(s) => s.url}
        columns={columns}
        searchText={(s) => s.url}
        searchPlaceholder="Search sitemaps…"
        exportName="ranklens-sitemaps-checked"
        title={(s) => <span className="block text-sm [overflow-wrap:anywhere]">{s.url}</span>}
        stats={(s) => [
          { label: "Status", value: <Chip variant={ok(s) ? "good" : "bad"}>{s.status || "No answer"}</Chip> },
          { label: "Found", value: s.error ? <span className="text-bad">{s.error}</span> : result(s) },
        ]}
        noun="sitemaps"
      />
    </Section>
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
  return Number.isNaN(t) ? v : fmtDate(new Date(t).toISOString().slice(0, 10));
}
