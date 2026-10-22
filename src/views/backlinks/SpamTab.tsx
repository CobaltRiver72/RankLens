// ---------------------------------------------------------------------------
// Backlinks → Your links → Spam (docs/BACKLINKS-PLAN.md §2.A): your spam sites with why each one is spam and Not spam, the sites that send
// links to made-up pages (moved from Compare), and Export disavow.txt (moved from the Action queue).
// ---------------------------------------------------------------------------

import { Section } from "@/components/ui/section";
import { Domains } from "./Domains";
import { DisavowExport } from "./DisavowExport";
import { InjectedSpam } from "./InjectedSpam";

export function SpamTab({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-6">
      <Section title="Spam sites" description="Sites set aside as spam: by you, by your toxic verdict, or by the API's flag. Not spam puts a site back for every client.">
        <Domains projectId={projectId} mode="spam" />
      </Section>
      <InjectedSpam projectId={projectId} />
      <DisavowExport projectId={projectId} />
    </div>
  );
}
