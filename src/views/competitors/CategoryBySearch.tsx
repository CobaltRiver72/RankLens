// The Business profiles tab's "Shown as" view: the Google category the client appears under on each tracked search, from the newest
// Google Maps check of each (free: the checks already carry it). Google shows the category that fits the search, so the same shop can be
// "Window tinting service" on tint searches and "Car detailing service" on PPF ones. Evidence, never a decision: the owner changes the profile.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin } from "lucide-react";
import type { Project } from "@/lib/db";
import { useCategoryBySearch } from "@/lib/gbp/useCategoryBySearch";
import type { CatCount, KeywordCategoryRow } from "@/lib/gbp/categoryBySearch";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";

const words = (cs: readonly CatCount[]) => cs.slice(0, 3).map((c) => `${c.category} ${c.count}`).join(" · ");

function KeywordCell({ r }: { r: KeywordCategoryRow }) {
  const second = r.state === "no-check" ? "No Google Maps check yet" : r.state === "not-in-check" ? `You're not in the check of ${fmtDate(r.checkedAt!)}` : `Google Maps rank ${r.rank} · ${fmtDate(r.checkedAt!)}`;
  return (
    <div className="min-w-0">
      <div className="truncate font-medium" title={r.keyword}>
        {r.keyword}
      </div>
      <div className="truncate text-xs text-muted-foreground">{second}</div>
    </div>
  );
}

function ShownCell({ r }: { r: KeywordCategoryRow }) {
  if (!r.shown) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0">
      <div className="truncate" title={[r.shown, ...r.shownAlso].join(", ")}>
        {r.shown}
      </div>
      {r.matches != null && (
        <Chip variant={r.matches ? "good" : "warning"}>{r.matches ? `Fits ${r.serviceKind}` : `Doesn't fit ${r.serviceKind}`}</Chip>
      )}
    </div>
  );
}

function GapCell({ r }: { r: KeywordCategoryRow }) {
  const g = r.gaps[0];
  if (!g) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0" title={`${g.rivals.join(", ")} show it; it is not on your listing.${r.gaps.length > 1 ? ` Also: ${r.gaps.slice(1).map((x) => `${x.category} (${x.count} of ${x.of})`).join(", ")}.` : ""}`}>
      <div className="truncate">{g.category}</div>
      <div className="truncate text-xs text-muted-foreground">
        {g.count} of the top {g.of} · you don't list it{r.gaps.length > 1 ? ` · +${r.gaps.length - 1} more` : ""}
      </div>
    </div>
  );
}

const columns: ColumnDef<KeywordCategoryRow, unknown>[] = [
  { id: "keyword", header: "Keyword", size: COL_W.primary, accessorFn: (r) => r.keyword, cell: ({ row }) => <KeywordCell r={row.original} />, meta: { label: "Keyword" } satisfies ColumnMetaRL },
  { id: "shown", header: "Shown as", size: COL_W.text, accessorFn: (r) => r.shown ?? "", cell: ({ row }) => <ShownCell r={row.original} />, meta: { label: "Shown as" } satisfies ColumnMetaRL },
  {
    id: "top3",
    header: "Top 3 show",
    size: COL_W.text,
    accessorFn: (r) => words(r.top3),
    cell: ({ row }) => (
      <div className="truncate" title={words(row.original.top3)}>
        {words(row.original.top3) || "—"}
      </div>
    ),
    meta: { label: "Top 3 show" } satisfies ColumnMetaRL,
  },
  {
    id: "top10",
    header: "Top 10 show",
    size: COL_W.text,
    accessorFn: (r) => words(r.top10),
    cell: ({ row }) => (
      <div className="truncate" title={row.original.top10.map((c) => `${c.category} ${c.count} of ${c.of}`).join(" · ")}>
        {words(row.original.top10) || "—"}
      </div>
    ),
    meta: { label: "Top 10 show" } satisfies ColumnMetaRL,
  },
  { id: "gap", header: "Rivals show, you don't list", size: COL_W.text, accessorFn: (r) => r.gaps[0]?.category ?? "", cell: ({ row }) => <GapCell r={row.original} />, meta: { label: "Rivals show, you don't list" } satisfies ColumnMetaRL },
];

export function CategoryBySearch({ project }: { project: Project }) {
  const { data, loading, error } = useCategoryBySearch(project);
  const wide = useMediaQuery(TABLE_MEDIA);
  if (error) return <EmptyState icon={MapPin} title="The categories couldn't be read" description={`Reload to try again. (${error})`} />;
  if (loading || !data) return <TableFrame rows={0} loading>{null}</TableFrame>;
  if (!data.keywords.length) return <EmptyState icon={MapPin} title="No tracked keywords yet" description="Track keywords in SERP Tracker and switch on Google Maps rank; this view fills in from those checks." />;
  const grouped = new Set(data.keywords.map((r) => r.service)).size;
  return (
    <div className="space-y-6">
      {data.findings.length > 0 && (
        <Section title="What Google shows" description="Read from your newest Google Maps check of each keyword. Evidence for you to weigh: RankLens never changes a profile.">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {data.findings.map((f) => (
              <li key={f} className="[overflow-wrap:anywhere]">
                {f}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Shown as, by search" description="Google picks the category that fits the search from a business's primary and additional ones, so one business shows under different categories.">
        {wide ? (
          <TableFrame rows={data.keywords.length} density="twoLine" groups={grouped}>
            <DataTable<KeywordCategoryRow>
              data={data.keywords}
              columns={columns}
              getRowId={(r) => r.keyword}
              searchText={(r) => `${r.keyword} ${r.shown ?? ""}`}
              searchPlaceholder="Search keywords…"
              exportName="ranklens-category-by-search"
              density="twoLine"
              groupBy={{ key: (r) => r.service, heading: (name, rs) => `${name} · ${rs.length}` }}
            />
          </TableFrame>
        ) : (
          <PhoneCards
            rows={data.keywords}
            getId={(r) => r.keyword}
            groupOf={(r) => r.service}
            title={(r) => <KeywordCell r={r} />}
            stats={(r) => [
              { label: "Shown as", value: <ShownCell r={r} /> },
              { label: "Top 3 show", value: words(r.top3) || "—" },
              { label: "Top 10 show", value: words(r.top10) || "—" },
              { label: "Rivals show, you don't list", value: <GapCell r={r} /> },
            ]}
          />
        )}
        {!data.listKnown && <Note tone="info">RankLens can't see the additional categories on your listing yet, so a gap compares only the categories Google showed for you.</Note>}
      </Section>
    </div>
  );
}
