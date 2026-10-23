// One device's Google check as the Keyword page reads it: the client's position and its move since the check before, the page that ranks, the
// 3-pack and ads chips, and the top results ("Show all"). "Google results now" draws the latest check with it, the Check history any older one.

import type { GoogleNow } from "./derive";
import { Chip } from "@/components/ui/chip";
import { MoveMark } from "@/components/ui/move";
import { normalizeDomain } from "@/lib/projectDomain";
import { topDomains } from "@/lib/rank/competitors";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { ResultLink } from "@/components/ResultLink";
import { DEVICE_NAME } from "./derive";
import { GoogleResults } from "./GoogleResults";

/** One device's check: `dated` says the day and time it ran (an older check of the history), else "checked 3 hours ago". */
export function DeviceBlock({ g, own, dated = false }: { g: GoogleNow; own: string | null; dated?: boolean }) {
  const c = g.check!;
  const moved = g.position != null && g.previous != null ? g.previous - g.position : null;
  const ownUrl = own ? topDomains(c.items, 100).find((t) => t.domain === normalizeDomain(own))?.url : undefined;
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{DEVICE_NAME[g.device]}</h3>
        <span className="text-xs text-muted-foreground" title={fmtDateTime(c.checkedAt)}>
          {c.location} · checked {dated ? fmtDateTime(c.checkedAt) : fmtAgo(c.checkedAt)} · top {c.depth}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-2xl font-semibold tabular-nums">
          {g.position != null ? `#${g.position}` : `not in the top ${c.depth}`}
          <MoveMark places={moved} />
        </span>
        {g.pack != null ? <Chip variant="good">3-pack #{g.pack}</Chip> : g.packShown ? <Chip variant="warning">Not in the 3-pack</Chip> : <Chip variant="neutral">No 3-pack shown</Chip>}
        {g.lsa.shown && (
          <Chip variant={g.lsa.mineRuns ? "good" : "warning"} title={g.lsa.text}>
            Ads {g.lsa.advertisers.length || ""}
          </Chip>
        )}
      </div>
      {g.position != null && ownUrl && (
        <p className="text-xs text-muted-foreground">
          The page that ranks: <ResultLink url={ownUrl} domain={own ?? ""} className="font-normal" />
        </p>
      )}
      {g.lsa.shown && <p className="text-xs text-muted-foreground">{g.lsa.text}</p>}
      <GoogleResults check={c} own={own} initial={5} heading={(n, all, showingAll) => (showingAll ? `All ${all} results` : `Google's top ${n}`)} />
    </div>
  );
}
