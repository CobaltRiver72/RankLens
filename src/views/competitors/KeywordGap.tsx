// The Keyword gap tab (docs/COMPETITOR-RESEARCH.md): the keywords the client's chosen competitors rank for in Google and the client does not, or
// ranks far below them. The competitors' keywords are a PAID read (stored and dated: the price shows beside the button, then a second click); the client's
// own positions are free (Search Console first, else the latest SERP check). Local intent first. "Plan" puts a keyword on the Game Plan, the same path
// Search Console keywords → Plan uses; it never starts tracking anything.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ColumnDef } from "@tanstack/react-table";
import { SearchX, X } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { useAllProjectQueries } from "@/lib/useData";
import { computeKeywordGap, ownPositions, type GapRow, type OwnSource } from "@/lib/research/gap";
import { researchGap, useResearch, type GapMethod, type ResearchSource } from "@/lib/research/api";
import { ResearchRead, SOURCE_LABEL } from "@/views/competitors/ResearchRead";
import { fmtAgoDay } from "@/views/competitors/researchFormat";
import { AddToPlanButton } from "@/components/AddToPlanButton";
import { PositionBadge } from "@/components/PositionBadge";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CheckRow, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";

/** The keywords of one competitor page, handed over from Top pages ("See its keywords in the gap"). */
export interface GapFocus {
  competitor: string;
  keywords: string[];
  /** The page, in words ("/ceramic-coating/ on rival.com"). */
  label: string;
}

const ALL = "__all";
const OWN_LABEL: Record<OwnSource, string> = { gsc: "Search Console", check: "Latest check", labs: "DataForSEO" };

function Competitors({ row }: { row: GapRow }) {
  const first = row.competitors[0];
  const full = row.competitors.map((c) => `${c.domain}${c.position != null ? ` #${c.position}` : ""}`).join(", ");
  return (
    <div className="min-w-0" title={full}>
      <div className="truncate text-sm">
        {first.domain}
        {first.position != null && <span className="tabular-nums text-muted-foreground"> #{first.position}</span>}
      </div>
      <div className="truncate text-xs text-muted-foreground">{row.competitors.length > 1 ? `+${row.competitors.length - 1} more: ${row.competitors.slice(1).map((c) => c.domain).join(", ")}` : "only this one"}</div>
    </div>
  );
}

function KeywordCell({ row }: { row: GapRow }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={row.keyword}>
          {row.keyword}
        </span>
        {row.local && <Chip variant="info">{row.local === "near me" ? "near me" : row.place}</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground">{row.service}</div>
    </div>
  );
}

function YouCell({ row }: { row: GapRow }) {
  if (!row.own) return <span className="text-muted-foreground">Not ranking</span>;
  return (
    <div className="flex flex-col items-end">
      <PositionBadge position={row.own.position} />
      <span className="text-xs text-muted-foreground">{OWN_LABEL[row.own.source]}</span>
    </div>
  );
}

function makeColumns(): ColumnDef<GapRow, unknown>[] {
  return [
    { id: "keyword", header: "Keyword", size: COL_W.primary, accessorFn: (r) => r.keyword, cell: ({ row }) => <KeywordCell row={row.original} />, meta: { label: "Keyword" } satisfies ColumnMetaRL },
    { id: "volume", header: "Searches a month", size: COL_W.number, accessorFn: (r) => r.volume ?? -1, cell: ({ row }) => <span className="tabular-nums">{row.original.volume != null ? fmtInt(row.original.volume) : "—"}</span>, meta: { label: "Searches a month", align: "right", exportValue: (r: GapRow) => r.volume ?? undefined } satisfies ColumnMetaRL },
    { id: "competitors", header: "Who ranks", size: COL_W.text, accessorFn: (r) => r.competitors.map((c) => c.domain).join(" "), cell: ({ row }) => <Competitors row={row.original} />, meta: { label: "Who ranks", exportValue: (r: GapRow) => r.competitors.map((c) => `${c.domain}${c.position != null ? ` #${c.position}` : ""}`).join("; ") } satisfies ColumnMetaRL },
    { id: "best", header: "Best", size: COL_W.narrow, accessorFn: (r) => r.best ?? 999, cell: ({ row }) => <span className="tabular-nums">{row.original.best != null ? `#${row.original.best}` : "—"}</span>, meta: { label: "Best competitor position", align: "right", defaultHidden: true, exportValue: (r: GapRow) => r.best ?? undefined } satisfies ColumnMetaRL },
    { id: "you", header: "You", size: COL_W.status, accessorFn: (r) => r.own?.position ?? 999, cell: ({ row }) => <YouCell row={row.original} />, meta: { label: "Your position", align: "right", exportValue: (r: GapRow) => r.own?.position ?? "not ranking" } satisfies ColumnMetaRL },
    { id: "plan", header: "", size: COL_W.number, enableSorting: false, cell: ({ row }) => <div className="flex justify-end"><AddToPlanButton kind="keyword" value={row.original.keyword} /></div>, meta: { label: "Plan", align: "right", exportSkip: true } satisfies ColumnMetaRL },
  ];
}
const COLUMNS = makeColumns();

export function KeywordGap({ project, focus, onClearFocus }: { project: Project; focus?: GapFocus | null; onClearFocus?: () => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const stored = useResearch(project.id, researchGap);
  const queries = useAllProjectQueries(project.id);
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(project.id).toArray(), [project.id]);
  const [source, setSource] = React.useState<ResearchSource>("dataforseo");
  const [method, setMethod] = React.useState<GapMethod>("ranked");
  const [version, setVersion] = React.useState(0);
  const [competitor, setCompetitor] = React.useState(ALL);
  const [service, setService] = React.useState(ALL);
  const [localOnly, setLocalOnly] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const data = stored.data;
  const lastSource = data?.reads[0]?.source as ResearchSource | undefined;
  const picked = React.useRef(false);
  React.useEffect(() => {
    // The source of the newest stored read is the one to offer again, until the person picks.
    if (lastSource && !picked.current) setSource(lastSource);
  }, [lastSource]);

  const own = React.useMemo(
    () => ownPositions({ gsc: (queries ?? []).map((q) => ({ query: q.query, position: q.position, impressions: q.impressions })), checks: (data?.ownChecks ?? []).map((c) => ({ keyword: c.keyword, position: c.position, device: c.device, location: c.location })) }),
    [queries, data?.ownChecks],
  );
  const base = React.useMemo(() => {
    if (!data) return null;
    return computeKeywordGap({ rows: data.rows, own, services: services ?? [], cities: data.cities, filters: { competitor: focus?.competitor ?? (competitor === ALL ? null : competitor), localOnly, all: showAll || !!focus } });
  }, [data, own, services, competitor, localOnly, showAll, focus]);
  const focusSet = React.useMemo(() => (focus ? new Set(focus.keywords.map((k) => k.trim().toLowerCase())) : null), [focus]);
  const serviceNames = React.useMemo(() => [...new Set((base?.rows ?? []).map((r) => r.service))].sort(), [base]);
  const rows = React.useMemo(() => (base?.rows ?? []).filter((r) => (service === ALL || r.service === service) && (!focusSet || focusSet.has(r.keyword))), [base, service, focusSet]);
  const cardRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => `${r.keyword} ${r.competitors.map((c) => c.domain).join(" ")} ${r.service}`.toLowerCase().includes(q)) : rows;
  }, [rows, search]);
  const chosen = project.competitorDomains ?? [];
  const lastRead = data?.reads.reduce<number>((m, r) => Math.max(m, r.at), 0) ?? 0;
  const missingFocus = focus && focusSet ? focus.keywords.length - rows.length : 0;

  const filters = (
    <>
      <Select size="sm" aria-label="Competitor" value={focus ? focus.competitor : competitor} disabled={!!focus} onChange={(e) => setCompetitor(e.target.value)}>
        <option value={ALL}>All competitors</option>
        {(data?.reads ?? []).map((r) => r.domain).filter((d, i, a) => a.indexOf(d) === i).map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </Select>
      <Select size="sm" aria-label="Service" value={service} onChange={(e) => setService(e.target.value)}>
        <option value={ALL}>All services</option>
        {serviceNames.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </Select>
      <CheckRow checked={localOnly} onChange={setLocalOnly} label="Local only" />
      {!focus && <CheckRow checked={showAll} onChange={setShowAll} label="Also keywords I rank near them on" />}
    </>
  );

  return (
    <div className="space-y-6">
      <Section title="Read competitors' keywords" description="The keywords your chosen competitors rank for on Google's first two pages, with their searches a month. A paid read from the source you pick; what it finds is stored and dated.">
        {chosen.length === 0 && <Note tone="warning">No competitors are chosen for this client yet. Choose them on the Competitors tab first; this reads the ones you chose.</Note>}
        <ResearchRead
          clientId={project.id}
          feature="gap"
          label="Read keywords"
          source={source}
          onSource={(s) => {
            picked.current = true;
            setSource(s);
          }}
          method={method}
          onMethod={setMethod}
          version={version}
          onDone={() => {
            setVersion((v) => v + 1);
            stored.reload();
          }}
          hint="Volumes are for the whole country: good for choosing what to chase, never your local rank. Your own positions come from Search Console and your latest checks, for free."
        />
      </Section>

      {stored.error ? (
        <Note tone="bad">Couldn't read the stored keywords. {stored.error}</Note>
      ) : !data ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : data.rows.length === 0 ? (
        <EmptyState icon={SearchX} title="No competitor keywords stored yet" description="Read your competitors' keywords above (the price shows first). Nothing is read until you confirm." />
      ) : (
        <Section
          title={focus ? `Keywords of ${focus.label}` : `${fmtInt(rows.length)} keyword${rows.length === 1 ? "" : "s"} to go after`}
          description={focus ? "The keywords the stored reads found ranking on this page." : `Of ${fmtInt(base?.total ?? 0)} competitor keywords, the ones you don't rank for or rank 10 or more places below. Local ones first, then the ones most competitors share. Last read ${lastRead ? fmtAgoDay(lastRead) : "—"} (${[...new Set(data.reads.map((r) => SOURCE_LABEL[r.source as ResearchSource] ?? r.source))].join(", ")}).`}
          actions={
            focus && onClearFocus ? (
              <Button size="sm" variant="outline" onClick={onClearFocus}>
                <X /> Show the whole gap
              </Button>
            ) : undefined
          }
        >
          {missingFocus > 0 && <Note tone="info">{missingFocus} of this page's keywords are not in the stored reads, so they are not listed. Read this competitor's keywords again to widen it.</Note>}
          {wide ? (
            <TableFrame rows={rows.length} density="twoLine" empty={{ icon: SearchX, title: "No keywords match", description: "Change the filters above the table." }}>
              <DataTable<GapRow> data={rows} columns={COLUMNS} getRowId={(r) => r.keyword} searchText={(r) => `${r.keyword} ${r.competitors.map((c) => c.domain).join(" ")} ${r.service}`} searchPlaceholder="Search keywords…" exportName="ranklens-keyword-gap" density="twoLine" totalCount={base?.total} toolbarLeft={filters} />
            </TableFrame>
          ) : (
            <div className="space-y-2">
              <Toolbar left={filters} />
              <SearchInput value={search} onChange={setSearch} placeholder="Search keywords…" className="sm:max-w-none" />
              <PhoneCards<GapRow>
                rows={cardRows}
                getId={(r) => r.keyword}
                title={(r) => <KeywordCell row={r} />}
                stats={(r) => [
                  { label: "Searches a month", value: r.volume != null ? fmtInt(r.volume) : "—" },
                  { label: "Best competitor", value: r.best != null ? `#${r.best} · ${r.competitors[0].domain}` : "—" },
                  { label: "You", value: r.own ? `#${r.own.position} · ${OWN_LABEL[r.own.source]}` : "Not ranking" },
                  { label: "Also ranking", value: r.competitors.length > 1 ? `${r.competitors.length - 1} more` : "No one else" },
                  { label: "Game Plan", value: <AddToPlanButton kind="keyword" value={r.keyword} /> },
                ]}
                empty="No keyword matches."
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">Plan adds a keyword to the Game Plan. It never starts tracking it: you do that yourself in Client → Services.</p>
        </Section>
      )}
    </div>
  );
}
