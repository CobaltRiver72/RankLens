// The Keyword page's header: the keyword, its service and target page, its tier, whether it is tracked (the same Track switch as Client →
// Services), where it is checked, and a one-line summary of where it stands everywhere.

import { ArrowLeft, Check } from "lucide-react";
import type { Project, TrackedKeyword } from "@/lib/db";
import { setKeywordTier, trackKeyword, untrackKeyword } from "@/lib/rank/roster";
import { organicPlace } from "@/lib/serp/point";
import { locationLabel } from "@/lib/serp/location";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { KeywordStateChip, useScheduledKeys } from "@/components/KeywordStateChip";
import { keywordState } from "@/lib/rank/keywordState";
import { rosterKey } from "@/lib/rank/types";
import { useAppState } from "@/store/appState";
import { DifficultyBoth } from "@/components/DifficultyControl";
import { keyOf, useDifficulty } from "@/lib/difficulty/client";

export function Header({ project, query, tracked, service, summary, volume }: { project: Project; query: string; tracked: TrackedKeyword | null; service: { service: string; main: boolean } | null; summary: string[]; volume?: string | null }) {
  const { setView } = useAppState();
  // Keyword difficulty (0–100), only when it has been read (Search Console keywords or the Game Plan buys it; this page never does).
  const difficulty = useDifficulty(project.id);
  const stored = difficulty.map.get(keyOf(query));
  const scheduled = useScheduledKeys(project.id);
  const isTracked = tracked?.status === "active";
  const isMoney = tracked?.tier === "money";
  const place = tracked ? organicPlace(project, tracked) : null;
  // Said only when it is not just the keyword's own city: "Shop pin", "ZIP 34741", a point.
  const from = place && place.kind !== "city-name" ? place : null;
  const where = tracked?.location ? locationLabel(tracked.location) ?? tracked.location : null;
  const page = tracked?.pageUrl ?? null;
  return (
    <div className="space-y-3">
      <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => setView("ranktracker")}>
        <ArrowLeft aria-hidden /> SERP Tracker
      </Button>
      <PageHeader
        title={query}
        subtitle={[service ? `${service.service}${service.main ? " · main keyword" : ""}` : null, where ? `${where}${from ? ` · from ${from.label}` : ""}` : isTracked ? "No location set" : null, volume].filter(Boolean).join(" · ") || "Everything stored about this keyword, on one page"}
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant={isMoney ? "secondary" : "outline"}
              aria-pressed={isMoney}
              title={isMoney ? "Money keyword. Click to unmark it." : "Mark as a money keyword (one that brings leads). It does not start tracking."}
              onClick={() => void (isMoney ? setKeywordTier(project.id, query, undefined) : trackKeyword(project.id, query, { tier: "money", ...(page ? { pageUrl: page } : {}) }, { track: false }))}
            >
              {isMoney && <Check aria-hidden />}
              Money
            </Button>
            <Button
              type="button"
              size="sm"
              variant={isTracked ? "secondary" : "outline"}
              aria-pressed={isTracked}
              title={isTracked ? "Tracked in SERP Tracker. Click to stop." : "Track rankings for this keyword in SERP Tracker"}
              onClick={() => void (isTracked ? untrackKeyword(project.id, query) : trackKeyword(project.id, query, page ? { pageUrl: page } : {}))}
            >
              {isTracked && <Check aria-hidden />}
              {isTracked ? "Tracked" : "Track"}
            </Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {tracked && <KeywordStateChip state={keywordState(tracked, scheduled.has(rosterKey(tracked.query)))} />}
        {page ? (
          <a href={page} target="_blank" rel="noreferrer" className="min-w-0 truncate text-primary hover:underline [overflow-wrap:anywhere]" title={page}>
            Target page: {page.replace(/^https?:\/\/[^/]+/, "") || "/"}
          </a>
        ) : (
          <span className="text-muted-foreground">No target page set</span>
        )}
        {stored && stored.difficulty != null && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            · Difficulty <DifficultyBoth keyword={query} bySource={difficulty.bySource} />
          </span>
        )}
      </div>
      <p className="rounded-lg border bg-card px-3 py-2 text-sm [overflow-wrap:anywhere]" aria-label="Where this keyword stands">
        {summary.join(" · ")}
      </p>
    </div>
  );
}
