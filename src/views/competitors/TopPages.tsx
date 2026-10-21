// The Top pages tab (docs/COMPETITOR-RESEARCH.md): each chosen competitor's pages that bring it traffic: the page, its traffic a month, how many keywords it
// ranks for and its top keyword. A PAID read from the source you pick (price beside the button, then a second click), stored and dated. A page's
// keywords link into the keyword gap: "Keywords" opens the Keyword gap tab on the keywords the stored reads found ranking on that page.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, FileSearch } from "lucide-react";
import type { Project } from "@/lib/db";
import { researchPages, useResearch, type ResearchSource, type TopPage } from "@/lib/research/api";
import { ResearchRead, SOURCE_LABEL } from "@/views/competitors/ResearchRead";
import { fmtAgoDay, pathOfUrl } from "@/views/competitors/researchFormat";
import type { GapFocus } from "@/views/competitors/KeywordGap";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { safeHref } from "@/lib/safeHref";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";

const ALL = "__all";
const key = (p: TopPage) => `${p.domain}|${p.url}`;

function PageCell({ p }: { p: TopPage }) {
  const href = safeHref(p.url);
  const path = pathOfUrl(p.url);
  return (
    <div className="min-w-0">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 text-sm text-primary hover:underline" title={p.url} onClick={(e) => e.stopPropagation()}>
          <span className="truncate">{path}</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
      ) : (
        <span className="block truncate text-sm" title={p.url}>
          {path}
        </span>
      )}
      <div className="truncate text-xs text-muted-foreground">{p.domain}</div>
    </div>
  );
}

function TopKeyword({ p }: { p: TopPage }) {
  if (!p.topKeyword) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0" title={p.topKeyword}>
      <div className="truncate text-sm">{p.topKeyword}</div>
      <div className="truncate text-xs text-muted-foreground tabular-nums">
        {p.topPosition != null ? `#${p.topPosition}` : "—"}
        {p.topVolume != null ? ` · ${fmtInt(p.topVolume)} a month` : ""}
      </div>
    </div>
  );
}

export function TopPages({ project, onSeeKeywords }: { project: Project; onSeeKeywords: (focus: GapFocus) => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const stored = useResearch(project.id, researchPages);
  const [source, setSource] = React.useState<ResearchSource>("dataforseo");
  const [version, setVersion] = React.useState(0);
  const [competitor, setCompetitor] = React.useState(ALL);
  const [search, setSearch] = React.useState("");
  const data = stored.data;
  const lastSource = data?.reads[0]?.source as ResearchSource | undefined;
  const picked = React.useRef(false);
  React.useEffect(() => {
    if (lastSource && !picked.current) setSource(lastSource);
  }, [lastSource]);
  const chosen = project.competitorDomains ?? [];
  const pages = React.useMemo(() => (data?.pages ?? []).filter((p) => competitor === ALL || p.domain === competitor), [data, competitor]);
  const cardPages = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? pages.filter((p) => `${p.url} ${p.topKeyword ?? ""}`.toLowerCase().includes(q)) : pages;
  }, [pages, search]);
  const lastRead = data?.reads.reduce<number>((m, r) => Math.max(m, r.at), 0) ?? 0;

  const see = (p: TopPage) => onSeeKeywords({ competitor: p.domain, keywords: p.keywordsInGap, label: `${pathOfUrl(p.url)} on ${p.domain}` });
  const SeeButton = ({ p }: { p: TopPage }) =>
    p.keywordsInGap.length ? (
      <Button size="xs" variant="outline" onClick={(e) => (e.stopPropagation(), see(p))} title="Open the keyword gap on the keywords found ranking on this page">
        {p.keywordsInGap.length} in the gap
      </Button>
    ) : (
      <span className="text-muted-foreground" title="No stored keyword ranks on this page: read this competitor's keywords on the Keyword gap tab">
        —
      </span>
    );

  const columns = React.useMemo<ColumnDef<TopPage, unknown>[]>(
    () => [
      { id: "page", header: "Page", size: COL_W.primary, accessorFn: (p) => p.url, cell: ({ row }) => <PageCell p={row.original} />, meta: { label: "Page" } satisfies ColumnMetaRL },
      { id: "traffic", header: "Traffic a month", size: COL_W.number, accessorFn: (p) => p.traffic ?? -1, cell: ({ row }) => <span className="tabular-nums">{row.original.traffic != null ? fmtInt(row.original.traffic) : "—"}</span>, meta: { label: "Traffic a month", align: "right", exportValue: (p: TopPage) => p.traffic ?? undefined } satisfies ColumnMetaRL },
      { id: "keywords", header: "Keywords", size: COL_W.number, accessorFn: (p) => p.keywords ?? -1, cell: ({ row }) => <span className="tabular-nums">{row.original.keywords != null ? fmtInt(row.original.keywords) : "—"}</span>, meta: { label: "Keywords it ranks for", align: "right", exportValue: (p: TopPage) => p.keywords ?? undefined } satisfies ColumnMetaRL },
      { id: "top", header: "Top keyword", size: COL_W.text, accessorFn: (p) => p.topKeyword ?? "", cell: ({ row }) => <TopKeyword p={row.original} />, meta: { label: "Top keyword", exportValue: (p: TopPage) => p.topKeyword ?? "" } satisfies ColumnMetaRL },
      { id: "gap", header: "In the gap", size: COL_W.status, enableSorting: false, accessorFn: (p) => p.keywordsInGap.length, cell: ({ row }) => <div className="flex justify-end"><SeeButton p={row.original} /></div>, meta: { label: "Keywords in the gap", align: "right", exportValue: (p: TopPage) => p.keywordsInGap.length } satisfies ColumnMetaRL },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onSeeKeywords],
  );

  const filter = (
    <Select size="sm" aria-label="Competitor" value={competitor} onChange={(e) => setCompetitor(e.target.value)}>
      <option value={ALL}>All competitors</option>
      {[...new Set((data?.pages ?? []).map((p) => p.domain))].map((d) => (
        <option key={d} value={d}>
          {d}
        </option>
      ))}
    </Select>
  );

  return (
    <div className="space-y-6">
      <Section title="Read competitors' top pages" description="The pages that bring each chosen competitor its traffic: a paid read from the source you pick, stored and dated.">
        {chosen.length === 0 && <Note tone="warning">No competitors are chosen for this client yet. Choose them on the Competitors tab first; this reads the ones you chose.</Note>}
        <ResearchRead
          clientId={project.id}
          feature="pages"
          label="Read pages"
          source={source}
          onSource={(s) => {
            picked.current = true;
            setSource(s);
          }}
          version={version}
          onDone={() => {
            setVersion((v) => v + 1);
            stored.reload();
          }}
          hint="DataForSEO gives traffic and keyword counts; a page's top keyword then comes from the keywords you have read for that competitor. Ahrefs gives it directly."
        />
      </Section>

      {stored.error ? (
        <Note tone="bad">Couldn't read the stored pages. {stored.error}</Note>
      ) : !data ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : data.pages.length === 0 ? (
        <EmptyState icon={FileSearch} title="No competitor pages stored yet" description="Read your competitors' top pages above (the price shows first). Nothing is read until you confirm." />
      ) : (
        <Section
          title={`${fmtInt(pages.length)} page${pages.length === 1 ? "" : "s"} bringing competitors traffic`}
          description={`Last read ${lastRead ? fmtAgoDay(lastRead) : "—"} (${[...new Set(data.reads.map((r) => SOURCE_LABEL[r.source as ResearchSource] ?? r.source))].join(", ")}). Traffic is an estimate of visits a month from Google.`}
        >
          {wide ? (
            <TableFrame rows={pages.length} density="twoLine" empty={{ icon: FileSearch, title: "No pages for this competitor" }}>
              <DataTable<TopPage> data={pages} columns={columns} getRowId={key} searchText={(p) => `${p.url} ${p.topKeyword ?? ""}`} searchPlaceholder="Search pages…" exportName="ranklens-competitor-pages" density="twoLine" totalCount={data.pages.length} toolbarLeft={filter} onRowClick={(p) => p.keywordsInGap.length && see(p)} />
            </TableFrame>
          ) : (
            <div className="space-y-2">
              <Toolbar left={filter} />
              <SearchInput value={search} onChange={setSearch} placeholder="Search pages…" className="sm:max-w-none" />
              <PhoneCards<TopPage>
                rows={cardPages}
                getId={key}
                title={(p) => <PageCell p={p} />}
                stats={(p) => [
                  { label: "Traffic a month", value: p.traffic != null ? fmtInt(p.traffic) : "—" },
                  { label: "Keywords", value: p.keywords != null ? fmtInt(p.keywords) : "—" },
                  { label: "Top keyword", value: <TopKeyword p={p} /> },
                  { label: "In the gap", value: <SeeButton p={p} /> },
                ]}
                empty="No page matches."
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">Click a row with keywords in the gap to open them on the Keyword gap tab.</p>
        </Section>
      )}
    </div>
  );
}
