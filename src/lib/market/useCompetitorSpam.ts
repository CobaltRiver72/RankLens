// Which competitor referring domains are spam, in the app (lib/market/spam.ts's rule): the global spam / not-spam
// marks, this client's toxic verdicts and Ahrefs' flags on its own links, plus the competitor data's own signals.
// Shared by Backlinks → Compare and "What it takes" so both leave out the same sites.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { domainFlagMap } from "@/lib/backlinks/quarantine";
import { verdictMap } from "@/lib/backlinks/verdict";
import { useDomainEntities } from "@/lib/useBacklinks";
import type { CompetitorDomain } from "@/lib/market/backlinks";
import { buildSpamContext, competitorSpamReason, type CompetitorSpamReason } from "@/lib/market/spam";

export function useCompetitorSpam(projectId: string, domains: readonly CompetitorDomain[] | null): Map<string, CompetitorSpamReason> {
  const flags = useLiveQuery(() => domainFlagMap(), []);
  const domainVerdicts = useLiveQuery(() => verdictMap(projectId, "domain"), [projectId]);
  const ourDomains = useDomainEntities(projectId);
  return React.useMemo(() => {
    const out = new Map<string, CompetitorSpamReason>();
    if (!domains) return out;
    const ctx = buildSpamContext(domains, {
      flags: new Map([...(flags ?? new Map()).entries()].map(([k, v]) => [k, v.flag])),
      toxic: [...(domainVerdicts ?? new Map()).entries()].filter(([, v]) => v === "toxic").map(([k]) => k),
      ahrefsSpam: ourDomains.filter((d) => (d.spamLinks ?? 0) > 0).map((d) => d.domainKey),
    });
    for (const d of domains) {
      const r = competitorSpamReason(d, ctx);
      if (r) out.set(d.domain, r);
    }
    return out;
  }, [domains, flags, domainVerdicts, ourDomains]);
}
