// Shown when a read of the Search Console store failed (see useGscReadError in lib/gsc/live.ts). The lists under it are
// EMPTY because the read failed, not because there is nothing there, so it says so instead of leaving a blank page that
// reads as "no data" or, worse, "nothing is decaying".

import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { invalidateLive, useGscReadError } from "@/lib/gsc/live";

export function GscReadError({ projectId, ids }: { projectId: string | null; ids: (string | null | undefined)[] }) {
  const error = useGscReadError(...ids);
  if (!error) return null;
  return (
    <Note
      tone="warning"
      actions={
        <Button size="sm" variant="outline" onClick={() => invalidateLive(projectId ?? undefined)}>
          <RefreshCw /> Try again
        </Button>
      }
    >
      {/* The reason stays in the tooltip; the sentence is for a shop owner. */}
      <span title={String(error)}>Google didn&rsquo;t answer, so the Search Console numbers could not load. Anything empty below is empty because of that, not because there is nothing there.</span>
    </Note>
  );
}
