// Google's top results of one check, "Show all" for the rest, and the client's own row always visible (in place, or under the list when it
// ranks below what is shown). Lifted out of the SERP Tracker's keyword sheet (Overview → Google's results now) for the Keyword page.

import * as React from "react";
import { Button } from "@/components/ui/button";
import { ResultLink } from "@/components/ResultLink";
import { cn } from "@/lib/utils";
import { normalizeDomain } from "@/lib/projectDomain";
import { positionOf, topDomains } from "@/lib/rank/competitors";
import type { MarketCheck } from "@/lib/market/client";
import { posText } from "./PositionsTable";

/** How many results are listed before "Show all". */
export const TOP_SHOWN = 10;

export function ResultRow({ t, mine }: { t: { domain: string; position: number; url?: string; title?: string }; mine: boolean }) {
  return (
    <li className={cn("flex min-w-0 items-baseline gap-2", mine && "font-semibold text-good")}>
      <span className="w-7 shrink-0 tabular-nums text-muted-foreground">#{t.position}</span>
      <span className="min-w-0 flex-1">
        <span className="block [overflow-wrap:anywhere]">
          {t.domain}
          {t.title ? <span className="text-xs font-normal text-muted-foreground"> — {t.title}</span> : null}
        </span>
        <ResultLink url={t.url} domain={t.domain} className="font-normal" />
      </span>
    </li>
  );
}

/** `heading`: a function of what is shown, so the sheet and the page can word their own titles ("Google's top 10 now"). */
export function GoogleResults({ check, own, heading, initial = TOP_SHOWN }: { check: MarketCheck; own: string | null | undefined; initial?: number; heading?: (shown: number, all: number, showingAll: boolean) => React.ReactNode }) {
  const [showAll, setShowAll] = React.useState(false);
  React.useEffect(() => setShowAll(false), [check.id]);
  const all = React.useMemo(() => topDomains(check.items, 100), [check]);
  const shown = showAll ? all : all.slice(0, initial);
  const ownDomain = own ? normalizeDomain(own) : null;
  const ownBelow = !showAll && ownDomain ? all.slice(initial).find((t) => t.domain === ownDomain) ?? null : null;
  return (
    <div>
      {heading && <h3 className="mb-1.5 text-sm font-semibold">{heading(shown.length, all.length, showAll)}</h3>}
      {/* The top 10 by default (it was a fixed top 4, which hid even the client at #6), all the results the check read on a click. */}
      <ol className="space-y-1 text-sm">
        {shown.map((t) => (
          <ResultRow key={t.domain} t={t} mine={t.domain === ownDomain} />
        ))}
        {ownBelow && (
          <>
            <li className="pl-9 text-xs text-muted-foreground" aria-hidden>
              …
            </li>
            <ResultRow t={ownBelow} mine />
          </>
        )}
      </ol>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>You: {posText(own ? positionOf(check.items, own) : null, check.depth)}</span>
        {all.length > initial && (
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setShowAll((v) => !v)}>
            {showAll ? `Show the top ${initial}` : `Show all ${all.length} results`}
          </Button>
        )}
      </div>
    </div>
  );
}
