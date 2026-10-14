// The pre-order checks for a kit, as the person ordering reads them: hard
// blocks first (nothing overrides these), then warnings with their numbers,
// then what passed and what could not be checked. Warnings never stop an order.

import type { ReactNode } from "react";
import { AlertTriangle, Ban, CheckCircle2, CircleHelp } from "lucide-react";
import type { PlacementCheckResult } from "@/lib/placement/checks";
import { checksSummary } from "@/lib/placement/checks";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { ICON } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

const LABEL: Record<string, string> = {
  "anchor-mix": "Anchor mix",
  "target-page": "Target page",
  "business-facts": "Name, phone, address",
  "fact-statement": "Facts and claims",
  footprint: "Reused copy",
  "agency-name": "Agency name",
  author: "Author",
  disavow: "Disavow",
};

/** One finding: its mark, then the sentence. */
function Finding({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-start gap-2">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0">{children}</span>
    </span>
  );
}

export function ChecksList({ result, stale }: { result: PlacementCheckResult; stale?: boolean }) {
  return (
    <Section title="Before you order" actions={<Chip variant={result.canOrder ? "good" : "bad"}>{checksSummary(result)}</Chip>}>
      {stale && <p className="text-xs text-muted-foreground">Shown for the text as it is now; save to store the result with the kit.</p>}
      {result.blocks.map((f, i) => (
        <Note key={`b${i}`} tone="bad">
          <Finding icon={<Ban className={ICON.inline} aria-hidden />}>
            <span className="font-semibold">{LABEL[f.check] ?? f.check} — can't be ordered.</span> {f.message}
          </Finding>
        </Note>
      ))}
      {result.warnings.map((f, i) => (
        <Note key={`w${i}`} tone="warning">
          <Finding icon={<AlertTriangle className={ICON.inline} aria-hidden />}>
            <span className="font-semibold">{LABEL[f.check] ?? f.check}.</span> {f.message}
          </Finding>
        </Note>
      ))}
      {result.notChecked.map((n) => (
        <Note key={n.check} tone="neutral">
          <Finding icon={<CircleHelp className={ICON.inline} aria-hidden />}>
            <span className="font-semibold">{LABEL[n.check] ?? n.check}: not checked.</span> {n.reason}.
          </Finding>
        </Note>
      ))}
      {result.passed.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <CheckCircle2 className={cn(ICON.inline, "text-good")} aria-hidden />
          {result.passed.map((c) => LABEL[c] ?? c).join(" · ")}
        </p>
      )}
    </Section>
  );
}
