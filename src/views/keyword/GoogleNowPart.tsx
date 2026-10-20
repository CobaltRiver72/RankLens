// Google results now: the latest stored check per device (a computer and a phone are two checks, never mixed): the client's position and its
// move since the check before, the URL that ranks, the top 10 ("Show all"), the 3-pack and ads, and when it was checked. Reads what is stored;
// "Check now" is a link to SERP Explorer, which shows the price and asks twice.

import { Globe } from "lucide-react";
import type { Project, TrackedKeyword } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { MoveMark } from "@/components/ui/move";
import { EmptyState } from "@/components/EmptyState";
import { projectDomain, normalizeDomain } from "@/lib/projectDomain";
import { topDomains } from "@/lib/rank/competitors";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { useAppState } from "@/store/appState";
import { ResultLink } from "@/components/ResultLink";
import { DEVICE_NAME, googleNow, type GoogleNow } from "./derive";
import { GoogleResults } from "./GoogleResults";
import { Part } from "./Part";
import type { KeywordReads } from "./useKeywordReads";

function DeviceCard({ g, own }: { g: GoogleNow; own: string | null }) {
  const c = g.check!;
  const moved = g.position != null && g.previous != null ? g.previous - g.position : null;
  const ownUrl = own ? topDomains(c.items, 100).find((t) => t.domain === normalizeDomain(own))?.url : undefined;
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{DEVICE_NAME[g.device]}</h3>
        <span className="text-xs text-muted-foreground" title={fmtDateTime(c.checkedAt)}>
          {c.location} · checked {fmtAgo(c.checkedAt)} · top {c.depth}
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
      <GoogleResults check={c} own={own} heading={(n, all, showingAll) => (showingAll ? `All ${all} results` : `Google's top ${n}`)} />
    </Card>
  );
}

export function GoogleNowPart({ project, query, tracked, reads }: { project: Project; query: string; tracked: TrackedKeyword | null; reads: KeywordReads }) {
  const { setView } = useAppState();
  const own = projectDomain(project) ?? null;
  const devs = googleNow(project, query, tracked, reads.checks.data);
  const have = devs.filter((d) => d.check);
  const checkNow = (
    <Button size="sm" variant="outline" onClick={() => setView("serp", tracked ? { checkKeywordIds: [tracked.id] } : { search: query })} title="SERP Explorer shows the price first and asks twice; nothing is bought from this page">
      Check now in SERP Explorer
    </Button>
  );
  return (
    <Part id="google" title="Google results now" description="The latest stored check on each device." what="the stored Google checks" reads={[reads.checks]} actions={checkNow}>
      {have.length === 0 ? (
        <EmptyState compact icon={Globe} title="Not checked on Google yet" description={tracked ? "Switch the schedule on in SERP Tracker → Tracking setup, or check it in SERP Explorer." : "This keyword is not tracked, so no Google check is made for it. Track it above, or check it once in SERP Explorer."} />
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {have.map((g) => (
            <DeviceCard key={g.device} g={g} own={own} />
          ))}
          {devs.filter((d) => !d.check && d.checked).map((g) => (
            <Card key={g.device} className="p-4 text-sm text-muted-foreground">
              {DEVICE_NAME[g.device]}: this keyword is set to be checked on a {DEVICE_NAME[g.device].toLowerCase()}, but no check is stored yet.
            </Card>
          ))}
        </div>
      )}
    </Part>
  );
}
