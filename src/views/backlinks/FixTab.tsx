// ---------------------------------------------------------------------------
// Backlinks → Your links → Fix (docs/BACKLINKS-PLAN.md §2.A): dead ends and redirects in one place, as two sections.
// ---------------------------------------------------------------------------

import { Section } from "@/components/ui/section";
import { BrokenLinks } from "./BrokenLinks";
import { Redirects } from "./Redirects";

export function FixTab({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-8">
      <Section title="Broken links" description="Links to pages that now answer 404 or 410: find them (a paid read, the price first), then reclaim each one with a redirect.">
        <BrokenLinks projectId={projectId} />
      </Section>
      <Section title="Redirects" description="Where your link targets really land, and which links stop counting if a redirect goes.">
        <Redirects />
      </Section>
    </div>
  );
}
