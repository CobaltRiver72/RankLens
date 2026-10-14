// Where on the page the link is planned to sit (contract §15.2). Saved on the Link Plan item at once, apart from the kit's draft: LinkMap reads it
// with the article to judge the link by where it will be. "Not decided" clears it.

import * as React from "react";
import type { LinkPlanItem } from "@/lib/db";
import { PLACEMENT_LABEL, PLANNED_PLACEMENTS, type PlannedPlacement } from "@/lib/linkplan/model";
import { updateLinkPlanItem } from "@/lib/linkplan/store";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";

export function PlannedPlacementField({ item }: { item: LinkPlanItem }) {
  const [err, setErr] = React.useState<string | null>(null);
  // It saves as you pick, so it says so: a small "Saved" that clears itself.
  const [saved, setSaved] = React.useState(false);
  const timer = React.useRef<number>();
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <Section title="Where on the page">
      <Field label="Planned placement" help="The article, the sidebar, the footer or the author's bio. LinkMap reads this with the article.">
        <Select
          value={item.plannedPlacement ?? ""}
          onChange={async (e) => {
            setErr(null);
            setSaved(false);
            const v = e.target.value as PlannedPlacement | "";
            try {
              await updateLinkPlanItem(item.id, { plannedPlacement: v || undefined });
              setSaved(true);
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => setSaved(false), 2000);
            } catch (x) {
              setErr(`That wasn't saved (${x instanceof Error ? x.message : String(x)}). Try again.`);
            }
          }}
          className="w-full"
        >
          <option value="">Not decided</option>
          {PLANNED_PLACEMENTS.map((t) => (
            <option key={t} value={t}>
              {PLACEMENT_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>
      {saved && <Note tone="good">Saved.</Note>}
      {err && <Note tone="bad">{err}</Note>}
    </Section>
  );
}
