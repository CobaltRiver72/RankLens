// Which competitor referring domains are spam, in the app (lib/spam/engine.ts's rule): the global spam / not-spam
// marks, this client's toxic verdicts and Ahrefs' flags on its own links, plus the competitor data's own signals.
// Shared by Backlinks → Compare and "What it takes" so both leave out the same sites.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { domainFlagMap } from "@/lib/backlinks/quarantine";
import { verdictMap } from "@/lib/backlinks/verdict";
import { useDomainEntities } from "@/lib/useBacklinks";
import type { CompetitorDomain } from "@/lib/market/backlinks";
import { competitorSpamReasons, type SpamReason } from "@/lib/spam/engine";

export function useCompetitorSpam(projectId: string, domains: readonly CompetitorDomain[] | null): Map<string, SpamReason> {
  const flags = useLiveQuery(() => domainFlagMap(), []);
  const domainVerdicts = useLiveQuery(() => verdictMap(projectId, "domain"), [projectId]);
  const ourDomains = useDomainEntities(projectId);
  return React.useMemo(() => {
    if (!domains) return new Map<string, SpamReason>();
    return competitorSpamReasons(domains, {
      flags: new Map([...(flags ?? new Map()).entries()].map(([k, v]) => [k, v.flag])),
      toxic: [...(domainVerdicts ?? new Map()).entries()].filter(([, v]) => v === "toxic").map(([k]) => k),
      ahrefsSpam: ourDomains.filter((d) => (d.spamLinks ?? 0) > 0).map((d) => d.domainKey),
    });
  }, [domains, flags, domainVerdicts, ourDomains]);
}
