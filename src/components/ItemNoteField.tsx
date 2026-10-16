// The keyword's (or page's) ONE note, editable wherever it shows (src/lib/notes/itemNote.ts): saves as you type, says "Saved".
import * as React from "react";
import type { GamePlanKind } from "@/lib/db";
import { saveItemNote, useItemNote } from "@/lib/notes/itemNote";
import { useDraft } from "@/lib/useData";
import { Textarea } from "@/components/ui/textarea";
import { Note } from "@/components/ui/note";

export function ItemNoteField({ projectId, kind, value, placeholder = "Jot a note: title idea, content gap, redirect…" }: { projectId: string; kind: GamePlanKind; value: string; placeholder?: string }) {
  const stored = useItemNote(projectId, kind, value);
  const [saved, setSaved] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const note = useDraft(
    stored ?? "",
    (next) =>
      void saveItemNote(projectId, kind, value, next).then(() => {
        setSaved(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setSaved(false), 2000);
      }),
    `${projectId}|${kind}|${value}`,
  );
  return (
    <div className="space-y-1.5">
      <Textarea value={note.value} onFocus={note.onFocus} onChange={(e) => note.onChange(e.target.value)} onBlur={note.onBlur} placeholder={placeholder} aria-label="Note" />
      <p className="text-xs text-muted-foreground">The same note shows in Search Console keywords and on the Game Plan.</p>
      {saved && <Note tone="good">Saved</Note>}
    </div>
  );
}
