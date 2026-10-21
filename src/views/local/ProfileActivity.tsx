// Local → Profile: what changed on the client's own profile, and its reviews. Both come from GBP tracking (paid, per client, off until it is
// switched on on Competitors → Business profiles, which shows the monthly cost first): daily profile snapshots, weekly reviews, and the dated
// changes found between two snapshots. Nothing is read or bought from here. Without tracking the section says so and where the switch is.

import * as React from "react";
import { Star } from "lucide-react";
import type { Project } from "@/lib/db";
import { changeLog } from "@/lib/market/client";
import { gbpHistory, gbpReviews } from "@/lib/gbp/client";
import type { GbpRow } from "@/lib/gbp/compare";
import type { GbpProfile, GbpReview, ReviewStats } from "@/lib/gbp/types";
import { useRead } from "@/views/keyword/useRead";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt, fmtPct } from "@/lib/utils";

interface Change {
  day: string;
  summary: string;
  severity: string;
}

function Changes({ project, you }: { project: Project; you: GbpRow }) {
  const log = useRead(() => changeLog(project.id), `gbpchanges|${project.id}`);
  const snaps = useRead(() => gbpHistory(project.id, you.cid ?? ""), `gbphistory|${project.id}|${you.cid ?? ""}`);
  const changes = React.useMemo<Change[]>(
    () =>
      (log.data?.days ?? [])
        .flatMap((d) => d.events)
        .filter((e) => e.kind.startsWith("gbp_") && e.who === you.name)
        .map((e) => ({ day: e.day, summary: e.summary, severity: e.severity }))
        .sort((a, b) => (a.day < b.day ? 1 : -1)),
    [log.data, you.name],
  );
  const days = (snaps.data?.snapshots ?? []) as { day: string; profile: GbpProfile }[];
  return (
    <Section title="Profile changes" description={days.length ? `Found by GBP tracking between daily snapshots (${fmtInt(days.length)} stored, the first on ${days[0]?.day ?? "—"}).` : "Found by GBP tracking between daily snapshots."}>
      {log.error && <Note tone="warning">The changes couldn&rsquo;t be read ({log.error}). Reload to try again.</Note>}
      {log.loading ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No change found yet. A change shows once tracking has read your profile on two different days and something differs.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-soft">
          {changes.slice(0, 20).map((c, i) => (
            <li key={`${c.day}|${i}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm">
              <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDate(c.day)}</span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.summary}</span>
              {c.severity === "high" && <Chip variant="warning">Worth a look</Chip>}
            </li>
          ))}
        </ul>
      )}
      {changes.length > 20 && <p className="text-xs text-muted-foreground">The newest 20 of {fmtInt(changes.length)} changes. Every change is in Competitors → What changed.</p>}
    </Section>
  );
}

const stars = (n: number | null) => (n == null ? "—" : `${n} ★`);

function Reviews({ project, you }: { project: Project; you: GbpRow }) {
  const read = useRead(() => gbpReviews(project.id, you.cid ?? "", false), `gbpreviews|${project.id}|${you.cid ?? ""}`);
  const stats: ReviewStats | null = read.data?.stats ?? null;
  const unanswered: GbpReview[] = (read.data?.reviews ?? []).filter((r) => !r.ownerAnswer).slice(0, 5);
  return (
    <Section title="Reviews" description="Stored by GBP tracking, weekly, with your replies. Reply on Google; RankLens only reads.">
      {read.error && <Note tone="warning">The reviews couldn&rsquo;t be read ({read.error}). Reload to try again.</Note>}
      {read.loading ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : !stats || stats.stored === 0 ? (
        <p className="text-sm text-muted-foreground">No reviews are stored yet. Tracking reads them weekly (the first read can take a week).</p>
      ) : (
        <>
          <StatGrid cols={4}>
            <StatCard label="New reviews, 30 days" value={fmtInt(stats.last30)} meta={`${fmtInt(stats.last90)} in 90 days`} />
            <StatCard label="Replied to" value={fmtPct(stats.replyRate, 0)} meta={stats.medianReplyHours != null ? `Median ${stats.medianReplyHours} hours to reply` : undefined} />
            <StatCard label="Waiting for a reply" value={fmtInt(stats.unanswered)} tone={stats.unanswered > 0 ? "warning" : "neutral"} />
            <StatCard label="Stored" value={fmtInt(stats.stored)} meta={stats.newestAt ? `Newest ${fmtDate(stats.newestAt)}` : undefined} />
          </StatGrid>
          {unanswered.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Newest without a reply</h3>
              <ul className="divide-y rounded-xl border bg-card shadow-soft">
                {unanswered.map((r) => (
                  <li key={r.reviewId} className="space-y-0.5 px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        <Star className="h-3 w-3" aria-hidden /> {stars(r.rating)}
                      </span>
                      <span>{r.reviewer ?? "A customer"}</span>
                      <span className="tabular-nums">{r.at ? fmtDate(r.at) : "—"}</span>
                    </div>
                    <p className="line-clamp-3 [overflow-wrap:anywhere]">{r.text || <span className="text-muted-foreground">A rating with no text.</span>}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

export function ProfileActivity({ project, you, tracking, loading, onCompetitors }: { project: Project; you: GbpRow | null; tracking: boolean; loading: boolean; onCompetitors: () => void }) {
  if (loading) return null;
  if (!tracking || !you?.cid) {
    return (
      <Section title="Profile changes and reviews">
        <Note
          tone="info"
          actions={
            <Button size="sm" variant="outline" onClick={onCompetitors}>
              Open Business profiles
            </Button>
          }
        >
          {!tracking
            ? "GBP tracking is off for this client, so there is no profile history or review data. It reads your profile daily and your reviews weekly; the switch and its monthly cost are on Competitors → Business profiles."
            : "GBP tracking is on, but your own listing is not matched yet (confirm the shop's pin on Client → Location)."}
        </Note>
      </Section>
    );
  }
  return (
    <>
      <Changes project={project} you={you} />
      <Reviews project={project} you={you} />
    </>
  );
}
