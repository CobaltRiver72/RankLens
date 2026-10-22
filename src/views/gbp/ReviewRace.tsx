// Local → Vs the top 3 → Reviews: the client against the 3 businesses that hold the top of Google Maps on its main keywords: new reviews a month over 12
// months, the rating trend, the services and cities customers name, the reply rate and the time to reply. Built from the reviews RankLens has stored (GBP
// tracking, or this section's own read: paid, price first, the 12-month history bought once per business; a monthly switch, OFF until turned on).
// "Draft a reply": Claude writes it, the owner copies it; nothing is posted anywhere.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, MessageSquareText, Star } from "lucide-react";
import type { Project } from "@/lib/db";
import type { RaceRow } from "@/lib/gbp/reviewRace";
import { gbpxRace, gbpxWantDraft, type RaceResponse } from "@/lib/gbp/extrasClient";
import { useRead } from "@/views/keyword/useRead";
import { MonthBars, MonthlySwitch, ReadControl, RivalsLine } from "@/views/gbp/parts";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt, fmtPct } from "@/lib/utils";

const hoursText = (h: number | null) => (h == null ? "—" : h < 1 ? "under an hour" : h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`);
const trendText = (r: RaceRow) => (r.trend.recent == null ? "—" : `${r.trend.recent.toFixed(1)} ★${r.trend.delta != null && r.trend.delta !== 0 ? ` (${r.trend.delta > 0 ? "+" : ""}${r.trend.delta.toFixed(1)})` : ""}`);

function NameCell({ r, of }: { r: RaceRow; of: (cid: string) => string | null }) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={r.name}>
          {r.name}
        </span>
        {r.isYou && <Chip variant="info">you</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground">{of(r.cid) ?? (r.stored ? `${fmtInt(r.stored)} reviews read` : "reviews not read yet")}</div>
    </div>
  );
}

function Bars({ r, max }: { r: RaceRow; max: number }) {
  return <MonthBars months={r.months.map((m) => m.month)} values={r.months.map((m) => m.count)} partial={r.months.map((m) => m.partial)} max={max} label={`${r.name}: reviews a month`} />;
}

function makeColumns(max: number, of: (cid: string) => string | null): ColumnDef<RaceRow, unknown>[] {
  return [
    { id: "business", header: "Business", size: COL_W.primary, accessorFn: (r) => r.name, cell: ({ row }) => <NameCell r={row.original} of={of} />, meta: { label: "Business" } satisfies ColumnMetaRL },
    { id: "last12", header: "12 months", size: COL_W.number, accessorFn: (r) => r.last12, cell: ({ row }) => <span className="tabular-nums">{row.original.stored ? fmtInt(row.original.last12) : "—"}</span>, meta: { label: "New reviews in 12 months", align: "right", exportValue: (r: RaceRow) => r.last12 } satisfies ColumnMetaRL },
    { id: "months", header: "A month (Nov → Oct)", size: COL_W.status, enableSorting: false, cell: ({ row }) => (row.original.stored ? <Bars r={row.original} max={max} /> : <span className="text-muted-foreground">—</span>), meta: { label: "By month", exportSkip: true } satisfies ColumnMetaRL },
    { id: "trend", header: "Recent rating", size: COL_W.number, accessorFn: (r) => r.trend.recent ?? -1, cell: ({ row }) => <span className="tabular-nums">{trendText(row.original)}</span>, meta: { label: "Rating, last 3 full months (change on the 3 before)", align: "right", exportValue: (r: RaceRow) => r.trend.recent ?? undefined } satisfies ColumnMetaRL },
    { id: "replied", header: "Replied to", size: COL_W.number, accessorFn: (r) => r.reply.rate ?? -1, cell: ({ row }) => <span className="tabular-nums">{row.original.reply.rate == null ? "—" : fmtPct(row.original.reply.rate, 0)}</span>, meta: { label: "Reply rate", align: "right", exportValue: (r: RaceRow) => r.reply.rate ?? undefined } satisfies ColumnMetaRL },
    { id: "time", header: "Reply time", size: COL_W.number, accessorFn: (r) => r.reply.medianHours ?? 99999, cell: ({ row }) => <span className="tabular-nums">{hoursText(row.original.reply.medianHours)}</span>, meta: { label: "Median time to reply", align: "right", exportValue: (r: RaceRow) => r.reply.medianHours ?? undefined } satisfies ColumnMetaRL },
  ];
}

function Named({ rows }: { rows: RaceRow[] }) {
  const line = (r: RaceRow) => {
    const bits = [...r.services.filter((s) => s.reviews > 0).map((s) => `${s.name} ${s.reviews}`), ...r.cities.filter((s) => s.reviews > 0).map((s) => `${s.name} ${s.reviews}`)];
    return bits.length ? bits.join(" · ") : r.stored ? "none of your services or cities" : "reviews not read yet";
  };
  return (
    <ul className="divide-y rounded-xl border bg-card shadow-soft">
      {rows.map((r) => (
        <li key={r.cid} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
          <span className="w-44 shrink-0 truncate font-medium" title={r.name}>
            {r.name}
            {r.isYou ? " (you)" : ""}
          </span>
          <span className="min-w-0 flex-1 text-muted-foreground [overflow-wrap:anywhere]">{line(r)}</span>
        </li>
      ))}
    </ul>
  );
}

function Waiting({ d, client, reload }: { d: RaceResponse; client: string; reload: () => void }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [err, setErr] = React.useState("");
  const cid = d.you?.cid;
  if (!d.unanswered.length) return null;
  async function want(reviewId: string) {
    if (!cid) return;
    setBusy(reviewId);
    setErr("");
    try {
      await gbpxWantDraft(client, cid, reviewId);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 2500);
    } catch {
      setErr("Copying didn't work in this browser: select the text and copy it.");
    }
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Your reviews waiting for a reply</h3>
      <p className="text-xs text-muted-foreground">&ldquo;Draft a reply&rdquo; asks Claude to write one in your voice; you copy it and post it on Google yourself. RankLens never posts a reply.</p>
      <ul className="divide-y rounded-xl border bg-card shadow-soft">
        {d.unanswered.map((u) => (
          <li key={u.reviewId} className="space-y-2 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <Star className="h-3 w-3" aria-hidden /> {u.rating != null ? `${u.rating} ★` : "—"}
              </span>
              <span>{u.reviewer ?? "A customer"}</span>
              <span className="tabular-nums">{u.at ? fmtDate(u.at) : "—"}</span>
            </div>
            <p className="line-clamp-4 [overflow-wrap:anywhere]">{u.text || <span className="text-muted-foreground">A rating with no text.</span>}</p>
            {u.draft?.state === "drafted" && u.draft.text ? (
              <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Chip variant="info">{u.draft.by === "claude" ? "✦ Claude's draft" : "Draft"}</Chip> {fmtDate(u.draft.at)}
                </p>
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{u.draft.text}</p>
                <Button size="sm" variant="outline" onClick={() => void copy(u.reviewId, u.draft?.text ?? "")}>
                  <Copy aria-hidden /> {copied === u.reviewId ? "Copied" : "Copy"}
                </Button>
              </div>
            ) : u.draft?.state === "wanted" ? (
              <p className="text-xs text-muted-foreground">Asked {fmtDate(u.draft.at)}. Claude writes the draft the next time you ask it in a session; it shows here.</p>
            ) : (
              <Button size="sm" variant="outline" disabled={busy === u.reviewId} onClick={() => void want(u.reviewId)}>
                <MessageSquareText aria-hidden /> Draft a reply
              </Button>
            )}
          </li>
        ))}
      </ul>
      {err && <Note tone="bad">{err}</Note>}
    </div>
  );
}

export function ReviewRace({ project }: { project: Project }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [version, setVersion] = React.useState(0);
  const read = useRead<RaceResponse>(() => gbpxRace(project.id), `gbpx-race|${project.id}|${version}`);
  const d = read.data;
  const rows = React.useMemo(() => (d ? [...(d.you ? [d.you] : []), ...d.rivalRows] : []), [d]);
  const max = Math.max(1, ...rows.flatMap((r) => r.months.map((m) => m.count)));
  const rank = React.useMemo(() => new Map((d?.rivals ?? []).map((r) => [r.cid, `top 3 on ${r.top3} of ${r.of} keywords`])), [d]);
  const columns = React.useMemo(() => makeColumns(max, (cid) => rank.get(cid) ?? null), [max, rank]);
  const again = () => setVersion((v) => v + 1);

  return (
    <Section title="Reviews vs the top 3" description="New reviews a month, the rating trend, what customers name and how fast replies go: you against the three businesses at the top of Google Maps on your main keywords.">
      {read.error && <Note tone="bad">The review race couldn&rsquo;t be read ({read.error}). Reload to try again.</Note>}
      {!d ? (
        !read.error && (
          <TableFrame rows={0} loading>
            {null}
          </TableFrame>
        )
      ) : !d.hasMaps || !d.rivals.length ? (
        <EmptyState icon={Star} title="Nobody to compare with yet" description="Switch on Google Maps rank in SERP Tracker → Tracking setup (it shows the cost first): the top 3 come from those checks." />
      ) : (
        <>
          <RivalsLine rivals={d.rivals} keywords={d.mainKeywords} mainSet={d.mainKeywordsSet} />
          {d.lines.length > 0 && (
            <ul className="space-y-1 text-sm">
              {d.lines.map((l) => (
                <li key={l} className="[overflow-wrap:anywhere]">
                  {l}
                </li>
              ))}
            </ul>
          )}
          {d.notRead.length > 0 && <Note tone="info">Reviews of {d.notRead.map((x) => x.name).join(", ")} were not read yet: they show as &ldquo;—&rdquo;, not as zero. Read them below.</Note>}
          {wide ? (
            <TableFrame rows={rows.length} density="twoLine">
              <DataTable<RaceRow> data={rows} columns={columns} getRowId={(r) => r.cid} searchText={(r) => r.name} searchPlaceholder="Search…" exportName="ranklens-review-race" density="twoLine" totalCount={rows.length} />
            </TableFrame>
          ) : (
            <PhoneCards<RaceRow>
              rows={rows}
              getId={(r) => r.cid}
              title={(r) => <NameCell r={r} of={(c) => rank.get(c) ?? null} />}
              stats={(r) => [
                { label: "New reviews, 12 months", value: r.stored ? fmtInt(r.last12) : "—" },
                { label: "Recent rating", value: trendText(r) },
                { label: "Replied to", value: r.reply.rate == null ? "—" : fmtPct(r.reply.rate, 0) },
                { label: "Reply time", value: hoursText(r.reply.medianHours) },
                { label: "A month (Nov → Oct)", value: r.stored ? <Bars r={r} max={max} /> : "—" },
              ]}
            />
          )}
          {rows.some((r) => r.stored > 0 && !r.coverage.reachesStart) && <p className="text-xs text-muted-foreground">A paler bar is a month that isn&rsquo;t over, or comes before the oldest review read for that business: it may be low, not zero.</p>}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">What customers name in their reviews</h3>
            <Named rows={rows} />
            <p className="text-xs text-muted-foreground">
              Reviews that name one of your services ({d.servicesChecked.length ? d.servicesChecked.join(", ") : "none saved on Client → Services"}) or target cities ({d.citiesChecked.length ? d.citiesChecked.join(", ") : "none saved on Client"}). A number is how many reviews name it.
            </p>
          </div>
          <Waiting d={d} client={project.id} reload={again} />
          <div className="grid gap-3 border-t pt-3 lg:grid-cols-2">
            <ReadControl client={project.id} feature="reviews" label="Read these reviews" version={version} onDone={again} hint="The first read buys each business's last 12 months once; later reads add only what is new. A business read in the last 25 days is skipped." />
            <MonthlySwitch client={project.id} feature="reviews" state={d.switch} noun="the newest reviews of these businesses" onChange={again} />
          </div>
        </>
      )}
    </Section>
  );
}
