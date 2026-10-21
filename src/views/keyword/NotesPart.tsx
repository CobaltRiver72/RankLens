// Notes and changes: everything logged about this keyword, its page and the site, newest first, each with "What changed after" (the keyword's
// position, clicks and impressions before and after). The same note layer every chart draws (src/components/charts/NoteMarkers.tsx).

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useChartNotes } from "@/components/charts/NoteMarkers";
import { changeKindLabel } from "@/lib/timeline/changeKinds";
import { fmtDate } from "@/lib/ui/format";
import { WhatChangedAfterButton } from "@/views/timeline/WhatChangedAfter";
import { Part } from "./Part";

const SHORT = 5;

export function NotesPart({ projectId, query }: { projectId: string; query: string }) {
  const chart = useChartNotes(projectId, { kind: "keyword", value: query });
  const [all, setAll] = React.useState(false);
  const notes = [...chart.notes].sort((a, b) => b.day.localeCompare(a.day));
  const shown = all ? notes : notes.slice(0, SHORT);
  const log = (
    <Button size="sm" variant="outline" onClick={() => chart.log()} title="Log what was done: opens the Log a change box with this keyword filled in">
      Log what we did
    </Button>
  );
  return (
    <>
    <Part
      id="notes"
      title="Notes and changes"
      description="What was done for this keyword, its page and the site, and what changed after."
      what="the notes"
      actions={log}
      empty={notes.length === 0 ? { text: "No notes yet: log what you do for this keyword and RankLens reads what moved after it.", action: log } : null}
    >
      <ul className="divide-y rounded-lg border">
        {shown.map((n) => (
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
      {notes.length > SHORT && (
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setAll((v) => !v)}>
          {all ? `Show the newest ${SHORT}` : `Show all ${notes.length} notes`}
        </Button>
      )}
    </Part>
    {chart.ui}
    </>
  );
}
