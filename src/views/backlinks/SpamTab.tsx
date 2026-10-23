// ---------------------------------------------------------------------------
// Backlinks → Your links → Spam (docs/BACKLINKS-PLAN.md §2.A): the sites that LOOK like spam to review (suggested by the stricter rules,
// still in your lists; Confirm spam or Not spam), your spam sites with why each one is spam and Not spam, the sites that send
// links to made-up pages (moved from Compare), and Export disavow.txt (moved from the Action queue).
// ---------------------------------------------------------------------------

import { Section } from "@/components/ui/section";
import { useSpamSuggestions } from "@/lib/backlinks/useSpamSuggestions";
import { reviewLabel } from "@/lib/backlinks/spamView";
import { Domains } from "./Domains";
import { DisavowExport } from "./DisavowExport";
import { InjectedSpam } from "./InjectedSpam";

export function SpamTab({ projectId }: { projectId: string }) {
  const suggestions = useSpamSuggestions(projectId);
  return (
    <div className="space-y-6">
      {suggestions.byDomain.size > 0 && (
        <Section
          title={reviewLabel(suggestions.byDomain.size)}
          description="Sites the stricter rules suggest are spam: a template network, an SEO-sales anchor, a throwaway or site-checker name. Their links are still in your lists. Confirm spam hides them like any spam; Not spam keeps them and stops the suggestion."
        >
          <Domains projectId={projectId} mode="suggested" />
        </Section>
      )}
      <Section title="Spam sites" description="Sites set aside as spam: by you, by your toxic verdict, or by the API's flag. Not spam puts a site back for every client.">
        <Domains projectId={projectId} mode="spam" />
      </Section>
      <InjectedSpam projectId={projectId} />
      <DisavowExport projectId={projectId} />
    </div>
  );
}
