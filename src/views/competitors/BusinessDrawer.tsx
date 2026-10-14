// One business's profile (opened from the Business profiles table): the facts and their source, the rating spread, and,
// once GBP tracking has read it, its reviews (pace by month, who replied, what is unanswered), review topics, and what
// changed in its profile and when. For the client's own business the unanswered reviews come first: those are the ones to
// reply to.

import * as React from "react";
import { ExternalLink } from "lucide-react";
import type { Project } from "@/lib/db";
import { changeLog } from "@/lib/market/client";
import { gbpHistory, gbpReviews } from "@/lib/gbp/client";
import type { GbpRow } from "@/lib/gbp/compare";
import type { GbpProfile, GbpReview, GbpTracking, ReviewStats } from "@/lib/gbp/types";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";
import { columnAt, monthWords, shareText } from "@/lib/charts/chartMath";
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";

const day = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-6 py-3 first:border-t-0">
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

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
            tip={{ title: `${s} ★`, rows: [{ label: "Reviews", value: shareText(dist[String(s)] ?? 0, all, "review"), swatchClass: "bg-amber-400", strong: true }] }}
          >
            <span className="block h-full bg-amber-400" style={{ width: `${((dist[String(s)] ?? 0) / max) * 100}%` }} />
          </Tip>
          <span className="w-10 shrink-0 text-right tabular-nums">{(dist[String(s)] ?? 0).toLocaleString()}</span>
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
          <span className="text-[10px] tabular-nums text-muted-foreground">{n}</span>
          <span className="w-full rounded-t bg-primary/70" style={{ height: `${Math.max(3, (n / max) * 48)}px` }} />
          <span className="text-[9px] text-muted-foreground">{m.slice(5)}</span>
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
  return (
    <Sheet open={!!row} onOpenChange={(v) => !v && onClose()}>
      <SheetContent width="max-w-lg">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="truncate text-base font-semibold">{row.name}{row.isYou ? " (you)" : ""}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{[row.primaryCategory, row.address].filter(Boolean).join(" · ") || "Google Business Profile"}</p>
          {mapsUrl && (
            <a href={mapsUrl} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
              Open on Google Maps <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          <Section title="Profile">
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Categories</dt>
              <dd className="[overflow-wrap:anywhere]">{[row.primaryCategory, ...row.categories].filter(Boolean).join(", ") || "—"}</dd>
              <dt className="text-muted-foreground">Rating</dt>
              <dd>{row.rating != null ? `${row.rating.toFixed(1)} from ${row.reviews?.toLocaleString() ?? "?"} reviews` : "—"}</dd>
              <dt className="text-muted-foreground">Photos</dt>
              <dd>{row.photos ?? "—"}</dd>
              <dt className="text-muted-foreground">Hours</dt>
              <dd>{row.hoursPerWeek != null ? `${row.hoursPerWeek} hours a week, open ${row.openDays} day${row.openDays === 1 ? "" : "s"}` : "none listed"}</dd>
              <dt className="text-muted-foreground">Claimed</dt>
              <dd>{row.claimed == null ? "—" : row.claimed ? "Yes" : "No"}</dd>
              <dt className="text-muted-foreground">Google Maps</dt>
              <dd>{row.mapKeywords ? `top 10 for ${row.mapKeywords} keyword${row.mapKeywords === 1 ? "" : "s"}, best #${row.bestMaps}` : "not in the top 10"}</dd>
            </dl>
            {row.distribution && Object.keys(row.distribution).length > 0 && <div className="mt-2"><Spread dist={row.distribution} /></div>}
            <p className="mt-1.5 text-[11px] text-muted-foreground">Source: {src}.</p>
          </Section>

          <Section title="Reviews">
            {error ? (
              <p className="text-sm text-destructive">{error}</p>
            ) : !reviews ? (
              <p className="text-sm text-muted-foreground">Reading…</p>
            ) : st && st.stored > 0 ? (
              <div className="space-y-2 text-sm">
                <p>
                  <strong>{st.last30}</strong> in the last 30 days, <strong>{st.last90}</strong> in 90. Replied to <strong>{st.replyRate != null ? Math.round(st.replyRate * 100) : "—"}%</strong>
                  {st.medianReplyHours != null ? `, usually within ${st.medianReplyHours < 48 ? `${st.medianReplyHours} hours` : `${Math.round(st.medianReplyHours / 24)} days`}` : ""}. {st.unanswered} without a reply.
                </p>
                <ByMonth stats={st} />
                <p className="text-[11px] text-muted-foreground">From the {st.stored} reviews read ({day(st.oldestAt)} to {day(st.newestAt)}); older ones aren't in these numbers.</p>
                <ul className="space-y-1.5">
                  {reviews.reviews.slice(0, 12).map((r) => (
                    <li key={r.reviewId} className={cn("rounded-md border p-2 text-xs", !r.ownerAnswer && row.isYou && "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40")}>
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{r.rating != null ? `${"★".repeat(Math.round(r.rating))}` : "—"}</span>
                        <span className="text-muted-foreground">{day(r.at)}{r.reviewer ? ` · ${r.reviewer}` : ""}</span>
                        <span className={cn("ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold", r.ownerAnswer ? "bg-muted text-muted-foreground" : "bg-amber-200 text-amber-950")}>{r.ownerAnswer ? "Replied" : "No reply"}</span>
                      </div>
                      {r.text && <p className="mt-0.5 [overflow-wrap:anywhere]">{r.text.length > 260 ? `${r.text.slice(0, 260)}…` : r.text}</p>}
                      {r.ownerAnswer && <p className="mt-0.5 border-l-2 pl-2 text-muted-foreground [overflow-wrap:anywhere]">Owner: {r.ownerAnswer.length > 200 ? `${r.ownerAnswer.slice(0, 200)}…` : r.ownerAnswer}</p>}
                    </li>
                  ))}
                </ul>
                {row.isYou && st.unanswered > 0 && mapsUrl && (
                  <a href={mapsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
                    Reply on Google (open your listing) <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No reviews are stored for this business. {tracking.on ? "GBP tracking hasn't read them yet: the first read happens within about 15 minutes of switching it on, or press Read now." : "GBP tracking is off. Switching it on (below the table) reads each business's newest reviews weekly, with the owner's replies."}
              </p>
            )}
          </Section>

          {topics.length > 0 && (
            <Section title="What reviewers mention">
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {topics.slice(0, 14).map((t) => (
                  <li key={t.topic} className="rounded-full bg-muted px-2 py-0.5">{t.topic} <span className="text-muted-foreground">{t.count}</span></li>
                ))}
              </ul>
              <p className="mt-1 text-[11px] text-muted-foreground">Google's own review keywords. They are good page and service ideas.</p>
            </Section>
          )}

          <Section title="Changes over time">
            {changes.length ? (
              <ul className="space-y-1 text-sm">
                {changes.map((c) => (
                  <li key={`${c.day}|${c.summary}`}><span className="text-xs text-muted-foreground">{c.day}</span> {c.summary}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{snaps.length > 1 ? "Nothing in this profile has changed since the first snapshot." : snaps.length === 1 ? "One snapshot so far: changes show from the second one on." : tracking.on ? "No snapshot yet." : "Needs GBP tracking: a daily snapshot is compared with the day before."}</p>
            )}
            {snaps.length > 1 && (
              <div className="mt-2 max-h-40 overflow-auto rounded-md border">
                <table className="w-full min-w-[20rem] text-xs">
                  <thead className="bg-muted text-left text-muted-foreground"><tr><th className="px-2 py-1 font-medium">Day</th><th className="px-2 py-1 text-right font-medium">Rating</th><th className="px-2 py-1 text-right font-medium">Reviews</th><th className="px-2 py-1 text-right font-medium">Photos</th></tr></thead>
                  <tbody>
                    {[...snaps].reverse().slice(0, 30).map((s) => (
                      <tr key={s.day} className="border-t tabular-nums"><td className="px-2 py-1">{s.day}</td><td className="px-2 py-1 text-right">{s.profile.rating?.toFixed(1) ?? "—"}</td><td className="px-2 py-1 text-right">{s.profile.reviews ?? "—"}</td><td className="px-2 py-1 text-right">{s.profile.totalPhotos ?? "—"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          {!row.isYou && you && row.reviews != null && you.reviews != null && (
            <Section title="Against you">
              <p className="text-sm">{row.name} has {row.reviews.toLocaleString()} reviews to your {you.reviews.toLocaleString()}{row.rating != null && you.rating != null ? `, rated ${row.rating.toFixed(1)} to your ${you.rating.toFixed(1)}` : ""}.</p>
            </Section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
