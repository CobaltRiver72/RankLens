// ---------------------------------------------------------------------------
// Backlinks → Anchors: what the links pointing at this client actually say.
//
// The anchor profile (branded / naked URL / exact / partial / generic / empty /
// other), every distinct anchor with its referring domains, links, rel mix, DR,
// target pages and tools, a per-target-page view for spotting over-optimised
// money pages, and — per anchor — each link using it with the sentence around
// it, pulled from the raw export rows.
//
// Read-only and computed on open from the link entities that already exist; it
// stores nothing. Classification lives in lib/backlinks/anchors.ts, shared with
// the MCP's anchor_report so both always agree.
//
// DR, verdicts and the spam split follow All Links' rules exactly (paid DR
// filled in by domain, a domain verdict inherited by its links, quarantine
// decided per DOMAIN) so a count here and a count there never disagree.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ExternalLink, Filter, Info } from "lucide-react";
import { db } from "@/lib/db";
import type { BacklinkRow, LinkEntity } from "@/lib/backlinks/types";
import { useDomainEntities, useLinkEntities } from "@/lib/useBacklinks";
import { fillMetricGaps, indexMetricRows } from "@/lib/metricsCache";
import { verdictMap } from "@/lib/backlinks/verdict";
import { domainFlagMap, isQuarantined } from "@/lib/backlinks/quarantine";
import {
  ANCHOR_LABEL,
  ANCHOR_TYPES,
  aggregateAnchors,
  aggregateTargets,
  anchorKey,
  anchorProfile,
  keywordsForAnchors,
  makeAnchorClassifier,
  type AnchorRow,
  type AnchorType,
  type TargetRow,
} from "@/lib/backlinks/anchors";
import { makeBrandMatcher } from "@/lib/engine/enrich";
import { rulesFor } from "@/lib/rules";
import { rangeId, useLiveGsc, useRows } from "@/lib/gsc/live";
import { MODEL_VERSION } from "@/lib/filters/model";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, fmtInt, fmtPct } from "@/lib/utils";
import { RelBadge, ToolChips } from "./badges";
import { Segmented } from "@/components/ui/segmented";
import { useOpenLinksToPage } from "./openLinksToPage";
import { ShowSpamToggle, useShowSpam } from "./spamView";
import { placeFor } from "@/lib/backlinks/nav";
import { StackedBar } from "@/components/charts/BarTip";

/** One kind of anchor is one step of the brand colour, then greys, and every one is named beside it (§8: one colour plus words, not a rainbow). */
export const TYPE_COLOR: Record<AnchorType, string> = {
  branded: "bg-primary",
  naked: "bg-primary/75",
  exact: "bg-primary/55",
  partial: "bg-primary/40",
  generic: "bg-muted-foreground/60",
  empty: "bg-muted-foreground/40",
  other: "bg-muted-foreground/25",
};

export type ReportLink = LinkEntity & { quarantined: boolean };

/** Links for the report, with All Links' DR fill, verdicts, and the spam split marked (not removed). */
export function useReportLinks(projectId: string): ReportLink[] | undefined {
  const rawAll = useLinkEntities(projectId);
  const domains = useDomainEntities(projectId);
  const metricRows = useLiveQuery(() => db.domainMetricsResult.toArray(), []);
  const linkVerdicts = useLiveQuery(() => verdictMap(projectId, "link"), [projectId]);
  const domainVerdicts = useLiveQuery(() => verdictMap(projectId, "domain"), [projectId]);
  const flags = useLiveQuery(() => domainFlagMap(), []);

  return React.useMemo(() => {
    if (!metricRows || !linkVerdicts || !domainVerdicts || !flags) return undefined;
    const hostByDomainKey = new Map<string, string>();
    for (const d of domains) hostByDomainKey.set(d.domainKey, d.displayHost || d.domainKey);
    const filled = fillMetricGaps(
      rawAll,
      indexMetricRows(metricRows),
      (l) => ({ host: hostByDomainKey.get(l.sourceDomainKey) ?? l.displayUrl, dr: l.domainRating, traffic: l.domainTraffic }),
      (l, fill) => ({ ...l, ...(fill.dr ? { domainRating: fill.dr.value } : {}) }),
    ) as LinkEntity[];
    const spamByDomain = new Map<string, number>();
    for (const l of filled) if (l.isSpam) spamByDomain.set(l.sourceDomainKey, (spamByDomain.get(l.sourceDomainKey) ?? 0) + 1);
    return filled.map((l) => {
      const v = linkVerdicts.get(l.sourceUrlKey) ?? domainVerdicts.get(l.sourceDomainKey);
      return {
        ...l,
        quarantined: isQuarantined({
          spamLinks: spamByDomain.get(l.sourceDomainKey),
          verdict: v?.verdict,
          flag: flags.get(l.sourceDomainKey)?.flag,
        }),
      };
    });
  }, [rawAll, domains, metricRows, linkVerdicts, domainVerdicts, flags]);
}

/**
 * This client's keywords, for exact/partial match: its Search Console queries
 * (every stored day when the lifetime store has it, else the newest snapshot),
 * plus its service terms. Read, never stored.
 */
export function useClassifier(projectId: string) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const { mode } = useLiveGsc(projectId);
  const newestSnapshot = useLiveQuery(
    async () => {
      const snaps = await db.snapshot.where("projectId").equals(projectId).sortBy("importedAt");
      return snaps[snaps.length - 1]?.id ?? null;
    },
    [projectId],
  );
  const sourceId = mode === "live" ? rangeId(projectId, { kind: "all" }) : mode === "legacy" ? (newestSnapshot ?? null) : null;
  const queries = useRows("queries", sourceId);
  return React.useMemo(() => {
    const rules = rulesFor(project);
    const isBranded = makeBrandMatcher(rules.brandTerms);
    const keywords = keywordsForAnchors(queries ?? [], isBranded, rules.services);
    return {
      classify: makeAnchorClassifier({ isBranded, keywords, cities: rules.cities }),
      keywordSource: {
        queries: (queries ?? []).length ? keywords.length - rules.services.length : 0,
        services: rules.services.length,
        brandTerms: rules.brandTerms,
        live: mode === "live",
      },
      ready: project !== undefined && (sourceId === null || queries !== undefined),
    };
  }, [project, queries, mode, sourceId]);
}

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";

export function Anchors({ projectId }: { projectId: string }) {
  const { filters, setFilter, setScreenTab } = useAppState();
  const openLinksToPage = useOpenLinksToPage();
  const saved = (filters.backlinksAnchors as { view?: "anchors" | "targets"; type?: AnchorType | "all" } | undefined) ?? {};
  const [view, setView] = React.useState<"anchors" | "targets">(saved.view === "targets" ? "targets" : "anchors");
  // Show spam (N): the one switch for every Backlinks list (off until turned on).
  const [includeSpam, setIncludeSpam] = useShowSpam();
  // Stored state is trusted field by field: a stale or foreign value must not blank the table.
  const [typeFilter, setTypeFilter] = React.useState<AnchorType | "all">(
    ANCHOR_TYPES.some((t) => t.type === saved.type) ? (saved.type as AnchorType) : "all",
  );
  const [selected, setSelected] = React.useState<AnchorRow | null>(null);
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  React.useEffect(() => {
    setFilter("backlinksAnchors", { view, type: typeFilter });
  }, [view, typeFilter, setFilter]);

  const all = useReportLinks(projectId);
  const { classify, keywordSource, ready } = useClassifier(projectId);

  const links = React.useMemo(() => (all ?? []).filter((l) => includeSpam || !l.quarantined), [all, includeSpam]);
  const spamTotal = (all ?? []).filter((l) => l.quarantined).length;
  const spamHidden = (all?.length ?? 0) - links.length;
  const profile = React.useMemo(() => anchorProfile(links, classify), [links, classify]);
  const anchorRows = React.useMemo(() => aggregateAnchors(links, classify), [links, classify]);
  const targetRows = React.useMemo(() => aggregateTargets(links, classify), [links, classify]);
  const shownAnchors = React.useMemo(
    () => (typeFilter === "all" ? anchorRows : anchorRows.filter((r) => r.type === typeFilter)),
    [anchorRows, typeFilter],
  );

  if (!all || !ready) {
    return (
      <TableFrame rows={0} loading>
        {null}
      </TableFrame>
    );
  }
  if (all.length === 0) {
    return (
      <EmptyState
        icon={Info}
        title="No backlinks yet"
        description="Import an Ahrefs, Semrush or Mangools backlinks export (or pull DataForSEO) to see what the links pointing here say."
      />
    );
  }

  const q = cardSearch.trim().toLowerCase();
  const cardAnchors = q ? shownAnchors.filter((r) => r.anchor.toLowerCase().includes(q)) : shownAnchors;
  const cardTargets = q ? targetRows.filter((r) => r.url.toLowerCase().includes(q)) : targetRows;
  const switches = <Switches view={view} onView={setView} includeSpam={includeSpam} onSpam={setIncludeSpam} spamTotal={spamTotal} />;

  return (
    <div className="space-y-3">
      <ProfileCard profile={profile} spamHidden={spamHidden} keywordSource={keywordSource} typeFilter={typeFilter} onType={setTypeFilter} />

      {wide ? (
        <>
          {/* Sized to the rows (up to 12), so a few anchors do not sit in a tall empty box. */}
          <TableFrame rows={view === "anchors" ? shownAnchors.length : targetRows.length} density="standard">
            {view === "anchors" ? (
              <DataTable<AnchorRow>
                data={shownAnchors}
                columns={ANCHOR_COLUMNS}
                getRowId={rowIdOf}
                searchText={anchorText}
                onRowClick={setSelected}
                searchPlaceholder="Search anchors…"
                exportName="ranklens-anchors"
                totalCount={anchorRows.length}
                density="standard"
                toolbarLeft={switches}
              />
            ) : (
              <DataTable<TargetRow>
                data={targetRows}
                columns={TARGET_COLUMNS}
                getRowId={targetIdOf}
                searchText={targetText}
                onRowClick={(r) => openLinksToPage(r.url)}
                searchPlaceholder="Search target pages…"
                exportName="ranklens-anchors-by-page"
                density="standard"
                toolbarLeft={switches}
              />
            )}
          </TableFrame>
          <p className="text-xs text-muted-foreground">
            {view === "anchors" ? "Click a row to see the links that use that anchor." : "Click a row to see every link to that page."}
          </p>
        </>
      ) : (
        <div className="space-y-2">
          {switches}
          <SearchInput
            value={cardSearch}
            onChange={setCardSearch}
            placeholder={view === "anchors" ? "Search anchors…" : "Search target pages…"}
            className="sm:max-w-none"
          />
          {view === "anchors" ? (
            <PhoneCards
              rows={cardAnchors}
              getId={rowIdOf}
              title={(r) =>
                r.key ? (
                  <span className="block truncate font-medium" title={r.anchor}>
                    {r.anchor}
                  </span>
                ) : (
                  <span className="italic text-muted-foreground">(no text)</span>
                )
              }
              stats={(r) => [
                { label: "Type", value: <TypeBadge type={r.type} /> },
                { label: "Linking sites", value: <span className="tabular-nums">{fmtInt(r.domains)}</span> },
                { label: "Links", value: <span className="tabular-nums">{fmtInt(r.links)}</span> },
                { label: "Followed", value: <span className="tabular-nums">{fmtPct(r.links ? r.dofollow / r.links : 0, 0)}</span> },
                { label: "Best domain rating", value: r.bestDr === null ? "—" : <span className="tabular-nums">{r.bestDr}</span> },
                { label: "Top target", value: r.targets.length ? <span className="block truncate font-mono text-xs" title={r.targets[0].url}>{pathOf(r.targets[0].url)}</span> : null },
                { label: "Found by", value: foundBy(r) },
              ]}
              onOpen={setSelected}
              openLabel="See the links"
              empty="No anchor matches."
            />
          ) : (
            <PhoneCards
              rows={cardTargets}
              getId={targetIdOf}
              title={(r) => (
                <span className="block truncate font-mono text-xs" title={r.url}>
                  {pathOf(r.url)}
                </span>
              )}
              stats={(r) => [
                { label: "Linking sites", value: <span className="tabular-nums">{fmtInt(r.domains)}</span> },
                { label: "Links", value: <span className="tabular-nums">{fmtInt(r.links)}</span> },
                { label: "Anchors", value: <span className="tabular-nums">{fmtInt(r.anchors)}</span> },
                { label: "Exact match", value: <span className="tabular-nums">{fmtPct(r.exactShare, 0)}</span> },
                {
                  label: "Top anchors",
                  value: (
                    <span className="block truncate text-xs" title={topAnchorsText(r)}>
                      {topAnchorsText(r) || "—"}
                    </span>
                  ),
                },
              ]}
              onOpen={(r) => openLinksToPage(r.url)}
              openLabel="See the links"
              empty="No page matches."
            />
          )}
        </div>
      )}

      <AnchorSheet
        projectId={projectId}
        row={selected}
        links={selected ? links.filter((l) => anchorKey(l.anchor) === selected.key) : []}
        onClose={() => setSelected(null)}
        onOpenInAllLinks={(key) => {
          // All Links parses its stored filters when it mounts; switching tabs remounts it.
          setFilter("backlinksLinks", {
            ...((filters.backlinksLinks as object | undefined) ?? {}),
            modelVersion: MODEL_VERSION,
            filterState: [{ fieldId: "anchor", v: { kind: "text", terms: [key], negate: false } }],
          });
          setScreenTab(placeFor("yours", "links", { show: "links" }));
        }}
      />
    </div>
  );
}

const rowIdOf = (r: AnchorRow) => r.key || "∅";
const anchorText = (r: AnchorRow) => r.anchor;
const targetIdOf = (r: TargetRow) => r.url;
const targetText = (r: TargetRow) => r.url;

function Switches({
  view,
  onView,
  includeSpam,
  onSpam,
  spamTotal,
}: {
  view: "anchors" | "targets";
  onView: (v: "anchors" | "targets") => void;
  includeSpam: boolean;
  onSpam: (v: boolean) => void;
  spamTotal: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Segmented
        options={[
          { value: "anchors", label: "By anchor" },
          { value: "targets", label: "By target page" },
        ]}
        value={view}
        onChange={onView}
        size="default"
        label="Group anchors"
      />
      <ShowSpamToggle checked={includeSpam} onChange={onSpam} count={spamTotal} what="links" />
    </div>
  );
}

/** Who found an anchor: the tools' names, with how many links each one saw on hover. */
function foundBy(r: AnchorRow): React.ReactNode {
  const t = r.tools;
  const found = (
    [
      ["Ahrefs", t.ahrefs],
      ["Semrush", t.semrush],
      ["Mangools", t.mangools],
      ["DataForSEO", t.dataforseo],
    ] as const
  ).filter(([, n]) => n > 0);
  if (!found.length) return "—";
  return (
    <span className="block truncate" title={found.map(([name, n]) => `${name}: ${fmtInt(n)} links`).join("\n")}>
      {found.map(([name]) => name).join(", ")}
    </span>
  );
}

/** "click here ×4 · brand ×3": the few anchors a page gets most, as one line. */
function topAnchorsText(r: TargetRow): string {
  return r.topAnchors.map((a) => `${a.anchor || "(no text)"} ×${a.links}`).join(" · ");
}

function ProfileCard({
  profile,
  spamHidden,
  keywordSource,
  typeFilter,
  onType,
}: {
  profile: ReturnType<typeof anchorProfile>;
  spamHidden: number;
  keywordSource: { queries: number; services: number; brandTerms: string[]; live: boolean };
  typeFilter: AnchorType | "all";
  onType: (t: AnchorType | "all") => void;
}) {
  const pct = (n: number) => fmtPct(profile.links ? n / profile.links : 0);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Anchor profile</h3>
        <p className="text-xs text-muted-foreground">
          {fmtInt(profile.links)} links · {fmtInt(profile.domains)} linking sites · {fmtInt(profile.anchors)} distinct anchors
          {spamHidden > 0 ? ` · ${fmtInt(spamHidden)} spam links hidden` : ""}
          {profile.noAnchorData ? ` · ${fmtInt(profile.noAnchorData)} Search Console links left out (no anchor text reported)` : ""}
        </p>
      </div>
      <StackedBar
        className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-muted"
        title="Share of links by anchor type"
        unit="link"
        total={profile.links}
        segments={ANCHOR_TYPES.map(({ type }) => ({ key: type, label: ANCHOR_LABEL[type], value: profile.byType[type].links, className: TYPE_COLOR[type], note: `${fmtInt(profile.byType[type].domains)} sites · ${fmtInt(profile.byType[type].anchors)} anchors · click to show only these` }))}
        onPick={(k) => onType(typeFilter === k ? "all" : (k as AnchorType))}
      />
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {ANCHOR_TYPES.map(({ type, label, hint }) => {
          const t = profile.byType[type];
          const on = typeFilter === type;
          return (
            <button
              key={type}
              type="button"
              aria-pressed={on}
              title={`${hint}. Click to show only these anchors.`}
              onClick={() => onType(on ? "all" : type)}
              className={cn("rounded-lg border p-2 text-left transition-colors hover:bg-accent", on && "border-primary bg-accent")}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <span className={cn("h-2 w-2 rounded-full", TYPE_COLOR[type])} /> {label}
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">{pct(t.links)}</div>
              <div className="text-[11px] tabular-nums text-muted-foreground">
                {fmtInt(t.links)} links · {fmtInt(t.domains)} sites
              </div>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Shares are of links. Exact and partial match use{" "}
        {keywordSource.queries
          ? `this client's top ${fmtInt(keywordSource.queries)} non-branded Search Console keywords${keywordSource.live ? " (all stored history)" : ""}`
          : "no Search Console keywords (none synced for this client)"}
        {keywordSource.services ? ` and ${keywordSource.services} service terms` : ""}. Branded uses{" "}
        {keywordSource.brandTerms.length ? keywordSource.brandTerms.map((t) => `“${t}”`).join(", ") : "no brand terms"} — edit
        these in the client&apos;s enrichment rules.
      </p>
    </Card>
  );
}

function TypeBadge({ type }: { type: AnchorType }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className={cn("h-2 w-2 shrink-0 rounded-full", TYPE_COLOR[type])} />
      {ANCHOR_LABEL[type]}
    </span>
  );
}

const meta = (m: ColumnMetaRL) => m;

const ANCHOR_COLUMNS: ColumnDef<AnchorRow, unknown>[] = [
  {
    id: "anchor",
    header: "Anchor text",
    accessorFn: (r) => r.anchor,
    size: COL_W.text,
    cell: ({ row }) =>
      row.original.key ? (
        <span className="block truncate" title={row.original.anchor}>
          {row.original.anchor}
        </span>
      ) : (
        <span className="italic text-muted-foreground">(no text)</span>
      ),
    meta: meta({ label: "Anchor text" }),
  },
  { id: "type", header: "Type", accessorFn: (r) => ANCHOR_LABEL[r.type], size: COL_W.status, cell: ({ row }) => <TypeBadge type={row.original.type} />, meta: meta({ label: "Type" }) },
  { id: "domains", header: "Linking sites", accessorFn: (r) => r.domains, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Linking sites", align: "right" }) },
  { id: "links", header: "Links", accessorFn: (r) => r.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Links", align: "right" }) },
  {
    id: "dofollow",
    header: "Followed",
    accessorFn: (r) => (r.links ? r.dofollow / r.links : 0),
    size: COL_W.number,
    cell: ({ row }) => fmtPct(row.original.links ? row.original.dofollow / row.original.links : 0, 0),
    meta: meta({ label: "Followed %", align: "right", exportValue: (r: AnchorRow) => r.dofollow }),
  },
  {
    id: "dr",
    header: "Domain rating",
    accessorFn: (r) => r.bestDr ?? -1,
    size: COL_W.number,
    cell: ({ row }) => (row.original.bestDr === null ? <span className="text-muted-foreground">—</span> : row.original.bestDr),
    meta: meta({ label: "Best domain rating", align: "right", exportValue: (r: AnchorRow) => r.bestDr ?? "" }),
  },
  {
    id: "target",
    header: "Top target",
    accessorFn: (r) => r.targets[0]?.url ?? "",
    size: COL_W.text,
    cell: ({ row }) => {
      const t = row.original.targets;
      if (!t.length) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-xs" title={t[0].url}>{pathOf(t[0].url)}</span>
          {t.length > 1 && <Chip variant="neutral" title={`Points at ${t.length} pages`}>+{t.length - 1}</Chip>}
        </span>
      );
    },
    meta: meta({ label: "Top target", exportValue: (r: AnchorRow) => r.targets.map((t) => `${t.url} (${t.links})`).join("; ") }),
  },
  {
    id: "tools",
    header: "Found by",
    accessorFn: (r) => r.tools.ahrefs + r.tools.semrush + r.tools.mangools + r.tools.dataforseo,
    size: COL_W.status,
    cell: ({ row }) => <span className="text-xs text-muted-foreground">{foundBy(row.original)}</span>,
    meta: meta({ label: "Found by", exportValue: (r: AnchorRow) => `ahrefs ${r.tools.ahrefs}; semrush ${r.tools.semrush}; mangools ${r.tools.mangools}; dataforseo ${r.tools.dataforseo}` }),
  },
  { id: "lost", header: "Lost", accessorFn: (r) => r.lost, size: COL_W.narrow, cell: ({ getValue }) => ((getValue() as number) ? fmtInt(getValue() as number) : "—"), meta: meta({ label: "Lost", align: "right", defaultHidden: true }) },
  { id: "first", header: "First seen", accessorFn: (r) => r.firstSeen ?? "", size: COL_W.number, cell: ({ row }) => fmtDate(row.original.firstSeen), meta: meta({ label: "First seen", align: "right", exportValue: (r: AnchorRow) => r.firstSeen ?? "" }) },
  { id: "last", header: "Last seen", accessorFn: (r) => r.lastSeen ?? "", size: COL_W.number, cell: ({ row }) => fmtDate(row.original.lastSeen), meta: meta({ label: "Last seen", align: "right", defaultHidden: true, exportValue: (r: AnchorRow) => r.lastSeen ?? "" }) },
];

const TARGET_COLUMNS: ColumnDef<TargetRow, unknown>[] = [
  { id: "url", header: "Target page", accessorFn: (r) => r.url, size: COL_W.primary, cell: ({ row }) => <span className="block truncate font-mono text-xs" title={row.original.url}>{pathOf(row.original.url)}</span>, meta: meta({ label: "Target page" }) },
  { id: "domains", header: "Linking sites", accessorFn: (r) => r.domains, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Linking sites", align: "right" }) },
  { id: "links", header: "Links", accessorFn: (r) => r.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Links", align: "right" }) },
  { id: "anchors", header: "Anchors", accessorFn: (r) => r.anchors, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Distinct anchors", align: "right" }) },
  {
    id: "mix",
    header: "Anchor mix",
    accessorFn: (r) => r.mix.branded / Math.max(1, r.links),
    size: COL_W.status,
    cell: ({ row }) => (
      <StackedBar
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        title="Anchor mix"
        unit="link"
        total={row.original.links}
        segments={ANCHOR_TYPES.map(({ type, label }) => ({ key: type, label, value: row.original.mix[type] ?? 0, className: TYPE_COLOR[type] }))}
      />
    ),
    meta: meta({ label: "Anchor mix", exportValue: (r: TargetRow) => ANCHOR_TYPES.map((t) => `${t.label} ${r.mix[t.type]}`).join("; ") }),
  },
  {
    id: "exact",
    header: "Exact match",
    accessorFn: (r) => r.exactShare,
    size: COL_W.number,
    cell: ({ row }) => fmtPct(row.original.exactShare, 0),
    meta: meta({ label: "Exact match %", align: "right", exportValue: (r: TargetRow) => Math.round(r.exactShare * 100) }),
  },
  {
    id: "top",
    header: "Top anchors",
    accessorFn: (r) => r.topAnchors.map((a) => a.anchor).join(" · "),
    size: COL_W.text,
    cell: ({ row }) => (
      <span className="block truncate text-xs text-muted-foreground" title={topAnchorsText(row.original)}>
        {topAnchorsText(row.original) || "—"}
      </span>
    ),
    meta: meta({ label: "Top anchors" }),
  },
];

// --- per-anchor detail -----------------------------------------------------------

/** The raw export rows behind these links: where the context, titles and image flags live. */
function useRawRows(projectId: string, sourceUrlKeys: string[]): Map<string, BacklinkRow[]> | undefined {
  const keyList = sourceUrlKeys.join("\n");
  return useLiveQuery(async () => {
    const keys = keyList ? keyList.split("\n") : [];
    const out = new Map<string, BacklinkRow[]>();
    // One keyed read per referring page, on the [projectId+sourceUrlKey] index.
    const rows = await db.backlinkRow
      .where("[projectId+sourceUrlKey]")
      .anyOf(keys.map((k) => [projectId, k]))
      .toArray();
    for (const r of rows) {
      if (!r.sourceUrlKey) continue;
      const list = out.get(r.sourceUrlKey) ?? [];
      list.push(r);
      out.set(r.sourceUrlKey, list);
    }
    return out;
  }, [projectId, keyList]);
}

const extraOf = (rows: BacklinkRow[] | undefined, ...names: string[]): string | undefined => {
  for (const r of rows ?? []) {
    const ex = (r.extra ?? {}) as Record<string, unknown>;
    for (const n of names) {
      const v = ex[n];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return undefined;
};

const truthy = (v: string | undefined) => !!v && /^(true|yes|1)$/i.test(v);

const DETAIL_LIMIT = 300;

function AnchorSheet({
  projectId,
  row,
  links,
  onClose,
  onOpenInAllLinks,
}: {
  projectId: string;
  row: AnchorRow | null;
  links: ReportLink[];
  onClose: () => void;
  onOpenInAllLinks: (key: string) => void;
}) {
  const shown = React.useMemo(
    () => [...links].sort((a, b) => (b.domainRating ?? -1) - (a.domainRating ?? -1)).slice(0, DETAIL_LIMIT),
    [links],
  );
  const raw = useRawRows(projectId, row ? [...new Set(shown.map((l) => l.sourceUrlKey))] : []);

  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-2xl">
        {row && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-4 pr-12">
              <DialogPrimitive.Title className="break-words text-base font-semibold">
                {row.key ? row.anchor : <span className="italic text-muted-foreground">(no anchor text)</span>}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <TypeBadge type={row.type} />
                <span>{fmtInt(row.domains)} linking sites</span>
                <span>{fmtInt(row.links)} links</span>
                <span>{fmtPct(row.links ? row.dofollow / row.links : 0, 0)} followed</span>
                {row.bestDr !== null && <span>best domain rating {row.bestDr}</span>}
                {row.firstSeen && <span>first seen {fmtDate(row.firstSeen)}</span>}
              </DialogPrimitive.Description>
              {row.targets.length > 1 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Points at {row.targets.length} pages:{" "}
                  {row.targets.slice(0, 4).map((t, i) => (
                    <span key={t.url}>
                      {i > 0 && ", "}
                      <span className="font-mono">{pathOf(t.url)}</span> ×{t.links}
                    </span>
                  ))}
                  {row.targets.length > 4 && "…"}
                </p>
              )}
              {row.key && (
                <Button variant="outline" size="sm" className="mt-3" onClick={() => onOpenInAllLinks(row.key)} title="All links, filtered to anchors containing this text">
                  <Filter /> Open in All links
                </Button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {links.length > DETAIL_LIMIT && (
                <p className="mb-3 text-xs text-muted-foreground">
                  Showing the {DETAIL_LIMIT} with the highest domain rating, of {fmtInt(links.length)} links. Open in All links to see every one.
                </p>
              )}
              <ul className="space-y-3">
                {shown.map((l) => {
                  const rows = raw?.get(l.sourceUrlKey);
                  const left = extraOf(rows, "Left context");
                  const right = extraOf(rows, "Right context");
                  const title = l.referringTitle ?? extraOf(rows, "Source title", "Page title", "Title");
                  const image = rows?.some((r) => r.linkType === "image") || truthy(extraOf(rows, "Image", "Flag: Image"));
                  const sitewide = truthy(extraOf(rows, "Sitewide"));
                  return (
                    <li key={l.id} className="rounded-lg border p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <a href={l.displayUrl.startsWith("http") ? l.displayUrl : `https://${l.displayUrl}`} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 break-all text-sm text-primary hover:underline">
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden /> {l.displayUrl}
                          </a>
                          {title && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground" title={title}>{title}</p>}
                        </div>
                        <ToolChips gsc={l.gsc} inAhrefs={l.inAhrefs} inSemrush={l.inSemrush} inMangools={l.inMangools} inDataforseo={l.inDataforseo} />
                      </div>
                      {(left || right) && (
                        <p className="mt-2 rounded-md bg-muted/50 px-2 py-1.5 text-xs leading-relaxed">
                          <span className="text-muted-foreground">{left ? `…${left.slice(-160)} ` : ""}</span>
                          <mark className="rounded bg-warning-soft px-0.5 text-foreground">{l.anchor || "[link]"}</mark>
                          <span className="text-muted-foreground">{right ? ` ${right.slice(0, 160)}…` : ""}</span>
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          → <span className="font-mono">{pathOf(l.targetDisplayUrl ?? l.targetUrlKey ?? "")}</span>
                        </span>
                        <RelBadge nofollow={!!l.nofollow} ugc={!!l.ugc} sponsored={!!l.sponsored} mixed={l.relDisagreement} />
                        {typeof l.domainRating === "number" && <span>domain rating {l.domainRating}</span>}
                        {(image || sitewide) && <span>{[image && "image link", sitewide && "sitewide"].filter(Boolean).join(", ")}</span>}
                        {l.quarantined && <span className="font-medium text-bad">Spam</span>}
                        {l.linkLive === "lost" && <span className="font-medium text-warning">Lost</span>}
                        {l.firstSeen && <span>first {fmtDate(l.firstSeen)}</span>}
                        {l.lastSeen && <span>last {fmtDate(l.lastSeen)}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
