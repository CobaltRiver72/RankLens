// Notes and changes: everything logged about this keyword, its page and the site, newest first, each with "What changed after" (the keyword's
// position, clicks and impressions before and after). The same note layer every chart draws (src/components/charts/NoteMarkers.tsx).

import { StickyNote } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useChartNotes } from "@/components/charts/NoteMarkers";
import { changeKindLabel } from "@/lib/timeline/changeKinds";
import { fmtDate } from "@/lib/ui/format";
import { WhatChangedAfterButton } from "@/views/timeline/WhatChangedAfter";
import { Part } from "./Part";

export function NotesPart({ projectId, query }: { projectId: string; query: string }) {
  const chart = useChartNotes(projectId, { kind: "keyword", value: query });
  const notes = [...chart.notes].sort((a, b) => b.day.localeCompare(a.day));
  return (
    <Part
      id="notes"
      title="Notes and changes"
      description="What was done for this keyword, its page and the site, and what changed after."
      what="the notes"
      actions={
        <Button size="sm" variant="outline" onClick={() => chart.log()} title="Log what was done: opens the Log a change box with this keyword filled in">
          Log what we did
        </Button>
      }
    >
      {notes.length === 0 ? (
        <EmptyState compact icon={StickyNote} title="No notes yet" description="Log what you do for this keyword (a page changed, links built) and RankLens reads what moved after it." />
      ) : (
        <ul className="divide-y rounded-lg border">
          {notes.map((n) => (
            <li key={n.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{fmtDate(n.day)}</span>
                  <Chip variant="neutral">{changeKindLabel(n.kind)}</Chip>
                </div>
                <p className="text-sm [overflow-wrap:anywhere]">{n.label}</p>
                {n.note && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{n.note}</p>}
              </div>
              <WhatChangedAfterButton projectId={projectId} event={n.eventId} label={n.label} day={n.day} size="xs" />
            </li>
          ))}
        </ul>
      )}
      {chart.ui}
    </Part>
  );
}
