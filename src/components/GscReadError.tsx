// Shown when a read of the Search Console store failed (see useGscReadError in lib/gsc/live.ts). The lists under it are
// EMPTY because the read failed, not because there is nothing there, so it says so instead of leaving a blank page that
// reads as "no data" or, worse, "nothing is decaying".

import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { invalidateLive, useGscReadError } from "@/lib/gsc/live";

export function GscReadError({ projectId, ids }: { projectId: string | null; ids: (string | null | undefined)[] }) {
  const error = useGscReadError(...ids);
  if (!error) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        Couldn&rsquo;t load the Search Console data ({error}). What is empty below is empty because of that, not because there is nothing there.
      </span>
      <Button size="sm" variant="outline" onClick={() => invalidateLive(projectId ?? undefined)}>
        <RefreshCw className="h-3.5 w-3.5" /> Retry
      </Button>
    </div>
  );
}
