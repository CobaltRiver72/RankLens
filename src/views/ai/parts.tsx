// The small pieces every AI Visibility tab needs the same way (docs/DESIGN-SYSTEM.md §9): a read that failed (a plain sentence and a way
// to try again, never the raw error), a read that is on its way (a line that says what is being read), and the one colour band for
// "how often the AI names the client".

import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";

/** "Couldn't read the answers. Try again in a minute." with a Try again button when the tab can read again. */
export function ReadError({ what, onRetry }: { what: string; onRetry?: () => void }) {
  return (
    <Note
      tone="bad"
      actions={
        onRetry ? (
          <Button size="sm" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        ) : undefined
      }
    >
      Couldn't read {what}. Try again in a minute.
    </Note>
  );
}

/** A read on its way: a spinner and what is being read. */
export function Reading({ what }: { what: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading {what}…
    </p>
  );
}

/** Named in at least two of three answers is good, in some of them a warning, in none bad; no answers is neutral (the same bands on every AI screen). */
export const namedVariant = (s: number | null): "good" | "warning" | "bad" | "neutral" => (s == null ? "neutral" : s >= 0.67 ? "good" : s > 0 ? "warning" : "bad");
