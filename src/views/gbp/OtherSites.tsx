// Local → Vs the top 3 → Reviews from other sites: the reviews Google shows on a business's profile that were written on other sites (Yelp, Facebook,
// Tripadvisor…), counted by site for you and the top 3. DataForSEO's extended_reviews: one paid read (price first), stored and dated.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Globe } from "lucide-react";
import type { Project } from "@/lib/db";
import type { OtherSitesRow } from "@/lib/gbp/otherSites";
import { gbpxOtherSites, type OtherSitesResponse } from "@/lib/gbp/extrasClient";
import { useRead } from "@/views/keyword/useRead";
import { ReadControl } from "@/views/gbp/parts";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

const siteText = (r: OtherSitesRow, site: string) => {
  const s = r.sites.find((x) => x.site === site);
  return s ? `${fmtInt(s.count)}${s.avgRating != null ? ` · ${s.avgRating.toFixed(1)} ★` : ""}` : r.readAt != null ? "0" : "—";
};

function NameCell({ r }: { r: OtherSitesRow }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={r.name}>
          {r.name}
        </span>
        {r.isYou && <Chip variant="info">you</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground">{r.readAt != null ? `read ${fmtDate(r.readAt)}` : "not read yet"}</div>
    </div>
  );
}

export function OtherSites({ project }: { project: Project }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [version, setVersion] = React.useState(0);
  const read = useRead<OtherSitesResponse>(() => gbpxOtherSites(project.id), `gbpx-other|${project.id}|${version}`);
  const d = read.data;
  const sites = (d?.sites ?? []).slice(0, 5);
  const columns = React.useMemo<ColumnDef<OtherSitesRow, unknown>[]>(
    () => [
      { id: "business", header: "Business", size: COL_W.primary, accessorFn: (r) => r.name, cell: ({ row }) => <NameCell r={row.original} />, meta: { label: "Business" } satisfies ColumnMetaRL },
      { id: "total", header: "Other sites", size: COL_W.number, accessorFn: (r) => (r.readAt != null ? r.other : -1), cell: ({ row }) => <span className="tabular-nums">{row.original.readAt != null ? fmtInt(row.original.other) : "—"}</span>, meta: { label: "Reviews from other sites", align: "right", exportValue: (r: OtherSitesRow) => (r.readAt != null ? r.other : undefined) } satisfies ColumnMetaRL },
      ...sites.map(
        (site): ColumnDef<OtherSitesRow, unknown> => ({ id: `site-${site}`, header: site, size: COL_W.number, accessorFn: (r) => r.sites.find((x) => x.site === site)?.count ?? -1, cell: ({ row }) => <span className="tabular-nums">{siteText(row.original, site)}</span>, meta: { label: `${site}: reviews · average`, align: "right", exportValue: (r: OtherSitesRow) => r.sites.find((x) => x.site === site)?.count } satisfies ColumnMetaRL }),
      ),
    ],
    [sites.join("|")], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const again = () => setVersion((v) => v + 1);
  return (
    <Section title="Reviews from other sites" description="Reviews Google shows on a profile that were written on Yelp, Facebook, Tripadvisor and the like: you against the top 3.">
      {read.error && <Note tone="bad">Reviews from other sites couldn&rsquo;t be read ({read.error}). Reload to try again.</Note>}
      {!d ? (
        !read.error && (
          <TableFrame rows={0} loading>
            {null}
          </TableFrame>
        )
      ) : !d.hasMaps || d.rows.length < 2 ? (
        <EmptyState icon={Globe} title="Nobody to compare with yet" description="Switch on Google Maps rank in SERP Tracker → Tracking setup (it shows the cost first): the top 3 come from those checks." />
      ) : (
        <>
          {d.lines.length > 0 && (
            <ul className="space-y-1 text-sm">
              {d.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          {d.rows.every((r) => r.readAt == null) ? (
            <Note tone="info">Not read yet. One read asks Google&rsquo;s other-site reviews for you and the top 3.</Note>
          ) : (
            <>
              {wide ? (
                <TableFrame rows={d.rows.length} density="twoLine">
                  <DataTable<OtherSitesRow> data={d.rows} columns={columns} getRowId={(r) => r.cid} searchText={(r) => r.name} searchPlaceholder="Search…" exportName="ranklens-other-site-reviews" density="twoLine" totalCount={d.rows.length} />
                </TableFrame>
              ) : (
                <PhoneCards<OtherSitesRow>
                  rows={d.rows}
                  getId={(r) => r.cid}
                  title={(r) => <NameCell r={r} />}
                  stats={(r) => [{ label: "Other sites", value: r.readAt != null ? fmtInt(r.other) : "—" }, ...sites.map((s) => ({ label: s, value: siteText(r, s) }))]}
                />
              )}
              <p className="text-xs text-muted-foreground">Each cell is how many reviews from that site Google showed, and their average. Google shows a small sample, so compare the sites, not the exact numbers. Google&rsquo;s own reviews are counted apart.</p>
            </>
          )}
          <div className="border-t pt-3">
            <ReadControl client={project.id} feature="other-sites" label="Read other-site reviews" version={version} onDone={again} hint="One read of you and the top 3 (about $0.003 each). It is bought only when you ask; read it again whenever you want a fresh count." />
          </div>
        </>
      )}
    </Section>
  );
}
