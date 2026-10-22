// Local → Vs the top 3 → Posts and photos: the posts a month (12 months) and the photos added, the client against the 3 businesses that hold the top of
// Google Maps on its main keywords. "They posted 12 times this month, you 0." Posts come from each business's stored Google posts; photos "added" is the
// change between two readings of the profile's photo count. Paid read with its price first, and a monthly switch (OFF until turned on).

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Images } from "lucide-react";
import type { Project } from "@/lib/db";
import type { PostsRow } from "@/lib/gbp/postsPhotos";
import { gbpxPosts, type PostsResponse } from "@/lib/gbp/extrasClient";
import { useRead } from "@/views/keyword/useRead";
import { MonthBars, MonthlySwitch, ReadControl, RivalsLine, monthLong } from "@/views/gbp/parts";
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

const postsNow = (r: PostsRow) => (r.postsRead ? fmtInt(r.thisMonth) : "—");
const photosAdded = (r: PostsRow) => (r.photos.added == null ? "—" : `+${fmtInt(r.photos.added)}${r.photos.days != null ? ` in ${r.photos.days} days` : ""}`);

function NameCell({ r }: { r: PostsRow }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={r.name}>
          {r.name}
        </span>
        {r.isYou && <Chip variant="info">you</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground">{r.postsRead ? (r.newestAt ? `last post ${fmtDate(r.newestAt)}` : "no post found") : "posts not read yet"}</div>
    </div>
  );
}

const Bars = ({ r, max }: { r: PostsRow; max: number }) => <MonthBars months={r.months.map((m) => m.month)} values={r.months.map((m) => m.count)} partial={r.months.map((m) => m.partial)} max={max} label={`${r.name}: posts a month`} />;

function makeColumns(max: number): ColumnDef<PostsRow, unknown>[] {
  return [
    { id: "business", header: "Business", size: COL_W.primary, accessorFn: (r) => r.name, cell: ({ row }) => <NameCell r={row.original} />, meta: { label: "Business" } satisfies ColumnMetaRL },
    { id: "now", header: "This month", size: COL_W.number, accessorFn: (r) => (r.postsRead ? r.thisMonth : -1), cell: ({ row }) => <span className="tabular-nums">{postsNow(row.original)}</span>, meta: { label: "Posts this month", align: "right", exportValue: (r: PostsRow) => (r.postsRead ? r.thisMonth : undefined) } satisfies ColumnMetaRL },
    { id: "last30", header: "30 days", size: COL_W.number, accessorFn: (r) => (r.postsRead ? r.last30 : -1), cell: ({ row }) => <span className="tabular-nums">{row.original.postsRead ? fmtInt(row.original.last30) : "—"}</span>, meta: { label: "Posts in the last 30 days", align: "right", exportValue: (r: PostsRow) => (r.postsRead ? r.last30 : undefined) } satisfies ColumnMetaRL },
    { id: "months", header: "A month (Nov → Oct)", size: COL_W.status, enableSorting: false, cell: ({ row }) => (row.original.postsRead ? <Bars r={row.original} max={max} /> : <span className="text-muted-foreground">—</span>), meta: { label: "Posts by month", exportSkip: true } satisfies ColumnMetaRL },
    { id: "photos", header: "Photos", size: COL_W.number, accessorFn: (r) => r.photos.now ?? -1, cell: ({ row }) => <span className="tabular-nums">{row.original.photos.now != null ? fmtInt(row.original.photos.now) : "—"}</span>, meta: { label: "Photos on the profile", align: "right", exportValue: (r: PostsRow) => r.photos.now ?? undefined } satisfies ColumnMetaRL },
    { id: "added", header: "Photos added", size: COL_W.status, accessorFn: (r) => r.photos.added ?? -1, cell: ({ row }) => <span className="tabular-nums" title={row.original.photos.partial ? "Less than 30 days of readings so far" : undefined}>{photosAdded(row.original)}</span>, meta: { label: "Photos added between two readings", align: "right", exportValue: (r: PostsRow) => r.photos.added ?? undefined } satisfies ColumnMetaRL },
  ];
}

export function PostsPhotos({ project }: { project: Project }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [version, setVersion] = React.useState(0);
  const read = useRead<PostsResponse>(() => gbpxPosts(project.id), `gbpx-posts|${project.id}|${version}`);
  const d = read.data;
  const rows = React.useMemo(() => (d ? [...(d.you ? [d.you] : []), ...d.rivalRows] : []), [d]);
  const max = Math.max(1, ...rows.flatMap((r) => r.months.map((m) => m.count)));
  const columns = React.useMemo(() => makeColumns(max), [max]);
  const again = () => setVersion((v) => v + 1);
  return (
    <Section title="Posts and photos" description="How often the top 3 post on Google, and how many photos they add, against you.">
      {read.error && <Note tone="bad">Posts and photos couldn&rsquo;t be read ({read.error}). Reload to try again.</Note>}
      {!d ? (
        !read.error && (
          <TableFrame rows={0} loading>
            {null}
          </TableFrame>
        )
      ) : !d.hasMaps || !d.rivals.length ? (
        <EmptyState icon={Images} title="Nobody to compare with yet" description="Switch on Google Maps rank in SERP Tracker → Tracking setup (it shows the cost first): the top 3 come from those checks." />
      ) : (
        <>
          <RivalsLine rivals={d.rivals} keywords={d.mainKeywords} />
          {d.lines.length > 0 ? (
            <ul className="space-y-1 text-sm">
              {d.lines.map((l) => (
                <li key={l} className="[overflow-wrap:anywhere]">
                  {l}
                </li>
              ))}
            </ul>
          ) : (
            <Note tone="info">Nothing to compare yet: the posts and the profiles of these businesses haven&rsquo;t been read. Read them below.</Note>
          )}
          {wide ? (
            <TableFrame rows={rows.length} density="twoLine">
              <DataTable<PostsRow> data={rows} columns={columns} getRowId={(r) => r.cid} searchText={(r) => r.name} searchPlaceholder="Search…" exportName="ranklens-posts-photos" density="twoLine" totalCount={rows.length} />
            </TableFrame>
          ) : (
            <PhoneCards<PostsRow>
              rows={rows}
              getId={(r) => r.cid}
              title={(r) => <NameCell r={r} />}
              stats={(r) => [
                { label: "Posts this month", value: postsNow(r) },
                { label: "Posts, 30 days", value: r.postsRead ? fmtInt(r.last30) : "—" },
                { label: "Photos", value: r.photos.now != null ? fmtInt(r.photos.now) : "—" },
                { label: "Photos added", value: photosAdded(r) },
                { label: "A month (Nov → Oct)", value: r.postsRead ? <Bars r={r} max={max} /> : "—" },
              ]}
            />
          )}
          <p className="text-xs text-muted-foreground">
            &ldquo;This month&rdquo; is {d.months.length ? monthLong(d.months[d.months.length - 1]) : "now"} so far. Photos &ldquo;added&rdquo; is the change between two readings of the photo count (it needs two, and says when the span is under 30 days); a business whose posts were never read shows &ldquo;—&rdquo;, not zero.
          </p>
          <div className="grid gap-3 border-t pt-3 lg:grid-cols-2">
            <ReadControl client={project.id} feature="posts" label="Read posts and photos" version={version} onDone={again} hint="Each business's profile (photo count, services, attributes) and its posts. Also fills the Profile gap below. A business read in the last 25 days is skipped." />
            <MonthlySwitch client={project.id} feature="posts" state={d.switch} noun="these businesses' profiles and posts" onChange={again} />
          </div>
        </>
      )}
    </Section>
  );
}
