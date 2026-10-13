// Where on the page the link is planned to sit (contract §15.2). Saved on the Link Plan item at once, apart from the kit's draft: LinkMap reads it
// with the article to judge the link by where it will be. "Not decided" clears it.

import * as React from "react";
import type { LinkPlanItem } from "@/lib/db";
import { PLACEMENT_LABEL, PLANNED_PLACEMENTS, type PlannedPlacement } from "@/lib/linkplan/model";
import { updateLinkPlanItem } from "@/lib/linkplan/store";

export function PlannedPlacementField({ item }: { item: LinkPlanItem }) {
  const [err, setErr] = React.useState<string | null>(null);
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">Where on the page</h3>
      <select
        value={item.plannedPlacement ?? ""}
        onChange={async (e) => {
          setErr(null);
          const v = e.target.value as PlannedPlacement | "";
          try {
            await updateLinkPlanItem(item.id, { plannedPlacement: v || undefined });
          } catch (x) {
            setErr(x instanceof Error ? x.message : String(x));
          }
        }}
        aria-label="Where on the page the link is planned"
        className="h-9 w-full max-w-xs rounded-md border bg-background px-2 text-sm"
      >
        <option value="">Not decided</option>
        {PLANNED_PLACEMENTS.map((t) => (
          <option key={t} value={t}>
            {PLACEMENT_LABEL[t]}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">The article, the sidebar, the footer or the author's bio. LinkMap reads this with the article.</p>
      {err && <p className="text-xs text-red-700">{err}</p>}
    </section>
  );
}
