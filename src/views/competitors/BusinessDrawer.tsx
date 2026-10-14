// One business's profile (opened from the Business profiles table): the facts and their source, the rating spread, and,
// once GBP tracking has read it, its reviews (pace by month, who replied, what is unanswered), review topics, and what
// changed in its profile and when. For the client's own business the unanswered reviews come first: those are the ones to
// reply to.

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ExternalLink } from "lucide-react";
import type { Project } from "@/lib/db";
import { changeLog } from "@/lib/market/client";
import { gbpHistory, gbpReviews } from "@/lib/gbp/client";
import type { GbpRow } from "@/lib/gbp/compare";
import type { GbpProfile, GbpReview, GbpTracking, ReviewStats } from "@/lib/gbp/types";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtDate } from "@/lib/ui/format";
import { cn, fmtInt, fmtPct } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import { columnAt, monthWords, shareText } from "@/lib/charts/chartMath";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";

const day = (ms: number | null | undefined) => (ms ? fmtDate(ms) : "—");

function Spread({ dist }: { dist: Record<string, number> }) {
  const max = Math.max(1, ...Object.values(dist));
  const all = Object.values(dist).reduce((n, v) => n + v, 0);
  return (
    <ul className="space-y-0.5 text-xs" aria-label="Reviews by star rating">
      {[5, 4, 3, 2, 1].map((s) => (
        <li key={s} className="flex items-center gap-2">
          <span className="w-6 shrink-0 tabular-nums text-muted-foreground">{s} ★</span>
          <Tip
            as="span"
            className="h-2 min-w-0 flex-1 overflow-hidden rounded bg-muted"
            label={`${s} stars: ${shareText(dist[String(s)] ?? 0, all, "review")}`}
            tip={{ title: `${s} ★`, rows: [{ label: "Reviews", value: shareText(dist[String(s)] ?? 0, all, "review"), swatchClass: "bg-warning", strong: true }] }}
          >
            <span className="block h-full bg-warning" style={{ width: `${((dist[String(s)] ?? 0) / max) * 100}%` }} />
          </Tip>
          <span className="w-10 shrink-0 text-right tabular-nums">{fmtInt(dist[String(s)] ?? 0)}</span>
        </li>
      ))}
    </ul>
  );
}

function ByMonth({ stats }: { stats: ReviewStats }) {
  const months = stats.byMonth.slice(-12);
  const max = Math.max(1, ...months.map(([, n]) => n));
  const all = months.reduce((s, [, n]) => s + n, 0);
  // Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys pick a month and give its count and share.
  const ptr = useChartPointer<HTMLDivElement>({
    count: months.length,
    pick: (cx, _cy, el) => {
      const b = el.getBoundingClientRect();
      return columnAt(months.length, b.width ? (cx - b.left) / b.width : 0);
    },
  });
  if (!months.length) return null;
  const act = ptr.active != null ? months[ptr.active] : null;
  const anchor = (() => {
    if (ptr.active == null || !ptr.ref.current) return null;
    const b = ptr.ref.current.getBoundingClientRect();
    return { x: b.left + ((ptr.active + 0.5) / months.length) * b.width, y: b.top };
  })();
  return (
    <>
    <div
      ref={ptr.ref}
      tabIndex={0}
      {...ptr.handlers}
      className="flex touch-pan-y items-end gap-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
      role="img"
      aria-label={`Reviews written per month: ${months.map(([m, n]) => `${m} ${n}`).join(", ")}`}
    >
      {months.map(([m, n], i) => (
        <div key={m} className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 transition-opacity ${ptr.active != null && ptr.active !== i ? "opacity-50" : ""}`}>
          <span className="text-[11px] tabular-nums text-muted-foreground">{n}</span>
          <div className="flex h-12 w-full items-end">
            <span className="block w-full rounded-t bg-primary/70" style={{ height: `${Math.max(6, (n / max) * 100)}%` }} />
          </div>
          <span className="text-[11px] text-muted-foreground">{m.slice(5)}</span>
        </div>
      ))}
    </div>
    {act && (
      <FloatingTooltip anchor={anchor}>
        <ChartTooltipBox title={monthWords(act[0])} rows={[{ label: "Reviews written", value: shareText(act[1], all, "review"), swatchClass: "bg-primary/70", strong: true }]} footer="Of the reviews in the last 12 months shown." />
      </FloatingTooltip>
    )}
    </>
  );
}

export function BusinessDrawer({ project, row, you, tracking, onClose }: { project: Project; row: GbpRow | null; you: GbpRow | null; tracking: GbpTracking; onClose: () => void }) {
  const [reviews, setReviews] = React.useState<{ stats: ReviewStats; reviews: GbpReview[] } | null>(null);
  const [snaps, setSnaps] = React.useState<{ day: string; profile: GbpProfile }[]>([]);
  const [changes, setChanges] = React.useState<{ day: string; summary: string }[]>([]);
  const [error, setError] = React.useState("");
  const cid = row?.cid ?? null;
  const name = row?.name ?? "";

  React.useEffect(() => {
    setReviews(null);
    setSnaps([]);
    setChanges([]);
    setError("");
    if (!row || !cid) return;
    let alive = true;
    const unanswered = row.isYou;
    gbpReviews(project.id, cid, false).then((r) => alive && setReviews({ stats: r.stats, reviews: unanswered ? [...r.reviews].sort((a, b) => Number(!!a.ownerAnswer) - Number(!!b.ownerAnswer)) : r.reviews }), (e) => alive && setError(e instanceof Error ? e.message : String(e)));
    gbpHistory(project.id, cid).then((h) => alive && setSnaps(h.snapshots), () => {});
    changeLog(project.id).then(
      (l) => alive && setChanges(l.days.flatMap((d) => d.events).filter((e) => e.kind.startsWith("gbp_") && e.who === name).map((e) => ({ day: e.day, summary: e.summary }))),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [project.id, cid, name, row?.isYou]);

  if (!row) return null;
  const st = reviews?.stats;
  const mapsUrl = cid && /^\d+$/.test(cid) ? `https://www.google.com/maps?cid=${cid}` : null;
  const src = row.source === "profile" ? `daily profile snapshot of ${row.asOf}` : `map check of ${day(row.checkedAt)}`;
  const topics = row.topics ?? snaps[snaps.length - 1]?.profile.topics ?? [];
  const recent = [...snaps].reverse().slice(0, 10);
  return (
    <Sheet open={!!row} onOpenChange={(v) => !v && onClose()}>
      <SheetContent width="max-w-lg">
        <div className="border-b p-4 pr-12">
          <DialogPrimitive.Title className="truncate text-base font-semibold">
            {row.name}
            {row.isYou ? " (you)" : ""}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-0.5 truncate text-xs text-muted-foreground">{[row.primaryCategory, row.address].filter(Boolean).join(" · ") || "Google Business Profile"}</DialogPrimitive.Description>
          {mapsUrl && (
            <a href={mapsUrl} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
              Open on Google Maps <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4 scrollbar-thin">
          <Section title="Profile">
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Categories</dt>
              <dd className="[overflow-wrap:anywhere]">{[row.primaryCategory, ...row.categories].filter(Boolean).join(", ") || "—"}</dd>
              <dt className="text-muted-foreground">Rating</dt>
              <dd>{row.rating != null ? `${row.rating.toFixed(1)} from ${row.reviews != null ? fmtInt(row.reviews) : "?"} reviews` : "—"}</dd>
              <dt className="text-muted-foreground">Photos</dt>
              <dd>{row.photos ?? "—"}</dd>
              <dt className="text-muted-foreground">Hours</dt>
              <dd>{row.hoursPerWeek != null ? `${row.hoursPerWeek} hours a week, open ${row.openDays} day${row.openDays === 1 ? "" : "s"}` : "none listed"}</dd>
              <dt className="text-muted-foreground">Claimed</dt>
              <dd>{row.claimed == null ? "—" : row.claimed ? "Yes" : "No"}</dd>
              <dt className="text-muted-foreground">Google Maps</dt>
              <dd>{row.mapKeywords ? `top 10 for ${row.mapKeywords} keyword${row.mapKeywords === 1 ? "" : "s"}, best #${row.bestMaps}` : "not in the top 10"}</dd>
            </dl>
            {row.distribution && Object.keys(row.distribution).length > 0 && <Spread dist={row.distribution} />}
            <p className="text-xs text-muted-foreground">Source: {src}.</p>
          </Section>

          <Section title="Reviews">
            {error ? (
              <Note tone="bad">The reviews couldn't be read. Try again in a minute. ({error})</Note>
            ) : !reviews ? (
              <p className="text-sm text-muted-foreground">Reading…</p>
            ) : st && st.stored > 0 ? (
              <div className="space-y-3 text-sm">
                <p>
                  <strong>{st.last30}</strong> in the last 30 days, <strong>{st.last90}</strong> in 90. Replied to <strong>{fmtPct(st.replyRate, 0)}</strong>
                  {st.medianReplyHours != null ? `, usually within ${st.medianReplyHours < 48 ? `${st.medianReplyHours} hours` : `${Math.round(st.medianReplyHours / 24)} days`}` : ""}. {st.unanswered} without a reply.
                </p>
                <ByMonth stats={st} />
                <p className="text-xs text-muted-foreground">From the {st.stored} reviews read ({day(st.oldestAt)} to {day(st.newestAt)}); older ones aren't in these numbers.</p>
                <ul className="space-y-2">
                  {reviews.reviews.slice(0, 12).map((r) => (
                    <li key={r.reviewId} className={cn("rounded-lg border p-3 text-sm", !r.ownerAnswer && row.isYou && "border-warning/30 bg-warning-soft")}>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{r.rating != null ? `${"★".repeat(Math.round(r.rating))}` : "—"}</span>
                        <span className="text-xs text-muted-foreground">
                          {day(r.at)}
                          {r.reviewer ? ` · ${r.reviewer}` : ""}
                        </span>
                        {!r.ownerAnswer && <Chip variant="warning" className="ml-auto">No reply</Chip>}
                      </div>
                      {r.text && <p className="mt-1 [overflow-wrap:anywhere]">{r.text.length > 260 ? `${r.text.slice(0, 260)}…` : r.text}</p>}
                      {r.ownerAnswer && <p className="mt-1 border-l-2 pl-2 text-muted-foreground [overflow-wrap:anywhere]">Owner: {r.ownerAnswer.length > 200 ? `${r.ownerAnswer.slice(0, 200)}…` : r.ownerAnswer}</p>}
                    </li>
                  ))}
                </ul>
                {row.isYou && st.unanswered > 0 && mapsUrl && (
                  <a href={mapsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
                    Reply on Google (open your listing) <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No reviews are stored for this business. {tracking.on ? "GBP tracking hasn't read them yet: the first read happens within about 15 minutes of switching it on, or press Check now." : "GBP tracking is off. Switching it on (below the table) reads each business's newest reviews weekly, with the owner's replies."}
              </p>
            )}
          </Section>

          {topics.length > 0 && (
            <Section title="What reviewers mention" description="Google's own review keywords. They are good page and service ideas.">
              <ul className="flex flex-wrap gap-2">
                {topics.slice(0, 14).map((t) => (
                  <li key={t.topic}>
                    <Chip variant="neutral">
                      {t.topic} {t.count}
                    </Chip>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="Changes over time">
            {changes.length ? (
              <ul className="space-y-1 text-sm">
                {changes.map((c) => (
                  <li key={`${c.day}|${c.summary}`}>
                    <span className="text-xs text-muted-foreground">{fmtDate(c.day)}</span> {c.summary}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{snaps.length > 1 ? "Nothing in this profile has changed since the first snapshot." : snaps.length === 1 ? "One snapshot so far: changes show from the second one on." : tracking.on ? "No snapshot yet." : "Needs GBP tracking: a daily snapshot is compared with the day before."}</p>
            )}
            {snaps.length > 1 && (
              // A short fixed grid (docs/DESIGN-SYSTEM.md §3, case 1): the latest 10 days, 4 columns, no sorting.
              <div className="overflow-hidden rounded-lg border">
                <table className="w-full text-sm">
                  <caption className="sr-only">The profile, day by day</caption>
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr className="h-9">
                      <th scope="col" className="px-3 text-left font-medium">Day</th>
                      <th scope="col" className="px-3 text-right font-medium">Rating</th>
                      <th scope="col" className="px-3 text-right font-medium">Reviews</th>
                      <th scope="col" className="px-3 text-right font-medium">Photos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((s) => (
                      <tr key={s.day} className="h-11 border-t tabular-nums">
                        <td className="px-3">{fmtDate(s.day)}</td>
                        <td className="px-3 text-right">{s.profile.rating != null ? s.profile.rating.toFixed(1) : "—"}</td>
                        <td className="px-3 text-right">{s.profile.reviews != null ? fmtInt(s.profile.reviews) : "—"}</td>
                        <td className="px-3 text-right">{s.profile.totalPhotos != null ? fmtInt(s.profile.totalPhotos) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {snaps.length > 10 && <p className="text-xs text-muted-foreground">The latest 10 of {snaps.length} days.</p>}
          </Section>
          {!row.isYou && you && row.reviews != null && you.reviews != null && (
            <Section title="Against you">
              <p className="text-sm">
                {row.name} has {fmtInt(row.reviews)} reviews to your {fmtInt(you.reviews)}
                {row.rating != null && you.rating != null ? `, rated ${row.rating.toFixed(1)} to your ${you.rating.toFixed(1)}` : ""}.
              </p>
            </Section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
