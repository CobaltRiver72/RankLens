// "Looks like spam" in the app (docs/BACKLINKS-PLAN.md §3.1): the stricter rules of src/lib/spam/engine.ts on YOUR referring sites, as
// suggestions. Derived each time from your links, your marks and your Not spam answers; never written onto a link. The lists keep
// these rows in and draw a chip; Confirm spam / Not spam (spamReview.ts) are the two answers.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { domainFlagMap } from "@/lib/backlinks/quarantine";
import { verdictMap } from "@/lib/backlinks/verdict";
import { useLinkEntities } from "@/lib/useBacklinks";
import { projectDomain } from "@/lib/projectDomain";
import { ownSpamResult } from "@/lib/spam/own";
import type { StrictReason } from "@/lib/spam/engine";

export interface SpamSuggestions {
  /** Site (domain key) → why it looks like spam. Only sites that are not already marked, cleared or dismissed. */
  byDomain: ReadonlyMap<string, StrictReason>;
  /** How many of your links are from those sites. */
  links: number;
  /** False until the first read has come back (the counts are then not final). */
  ready: boolean;
}
const EMPTY: SpamSuggestions = { byDomain: new Map(), links: 0, ready: false };

export function useSpamSuggestions(projectId: string | null): SpamSuggestions {
  const links = useLinkEntities(projectId);
  const flags = useLiveQuery(() => domainFlagMap(), []);
  const dismissed = useLiveQuery(async () => new Set((await db.spamReview.toArray()).filter((r) => r.status === "dismissed").map((r) => r.id)), []);
  const linkVerdicts = useLiveQuery(() => (projectId ? verdictMap(projectId, "link") : new Map()), [projectId]);
  const domainVerdicts = useLiveQuery(() => (projectId ? verdictMap(projectId, "domain") : new Map()), [projectId]);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  return React.useMemo(() => {
    if (!flags || !dismissed || !linkVerdicts || !domainVerdicts || !project) return EMPTY;
    const withVerdict = links.map((l) => ({ sourceDomainKey: l.sourceDomainKey, anchor: l.anchor, isSpam: l.isSpam, verdict: (linkVerdicts.get(l.sourceUrlKey) ?? domainVerdicts.get(l.sourceDomainKey))?.verdict }));
    const { suggested } = ownSpamResult(withVerdict, {
      clientDomain: projectDomain(project) ?? "",
      flags: new Map([...flags].map(([k, v]) => [k, v.flag])),
      dismissed,
    });
    let n = 0;
    for (const l of links) if (suggested.has(l.sourceDomainKey)) n++;
    return { byDomain: suggested, links: n, ready: true };
  }, [links, flags, dismissed, linkVerdicts, domainVerdicts, project]);
}
