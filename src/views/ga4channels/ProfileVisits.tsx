// "Visits from your Business Profile": visits and leads that came through the profile's website link, this period against the one before,
// the pages they land on, and, when the link is not tagged, the exact link to use. A card for the client's Local screen
// (Business Profile and Maps); it is absent for a client with no Analytics. docs/GA4-PLAN.md F15.
//
// Nothing here classifies a visit: the channel comes from channelOf on the server; the numbers from numbers.ts.

import * as React from "react";
import { Building2, Copy } from "lucide-react";
import type { Project } from "@/lib/db";
import { useGa4 } from "@/lib/ga4/client";
import { ga4Channels, useChannelRead, usePeriod } from "@/lib/ga4/channelsClient";
import { isBusinessProfileUrl } from "@/lib/ga4/channels";
import { gbpHistory } from "@/lib/gbp/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { fmtPct } from "@/lib/utils";
import { Change, Figure, Loading, MiniList, PeriodNotes, PeriodSwitch, ReadFailed, leadsWord, type Days } from "./parts";

/** The website link the client's own profile has right now, from its newest daily snapshot (GBP tracking), or null when unknown. */
function useProfileWebsite(project: Project): string | null {
  const cid = project.homePoint?.cid;
  const [site, setSite] = React.useState<{ id: string; url: string | null } | null>(null);
  React.useEffect(() => {
    if (!cid) return;
    let live = true;
    gbpHistory(project.id, cid).then(
      (r) => live && setSite({ id: project.id, url: r.snapshots.length ? r.snapshots[r.snapshots.length - 1].profile.website ?? null : null }),
      () => live && setSite({ id: project.id, url: null }),
    );
    return () => {
      live = false;
    };
  }, [project.id, cid]);
  return site && site.id === project.id ? site.url : null;
}

export function ProfileVisits({ project }: { project: Project }) {
  const g = useGa4(project.id);
  const [days, setDays] = React.useState<Days>(28);
  const period = usePeriod(project.id, days);
  const r = useChannelRead(project.id, period, ga4Channels.profile);
  const website = useProfileWebsite(project);
  const [copied, setCopied] = React.useState(false);
  if (!g.connected) return null;
  const d = r.data;
  const untagged = website != null && !isBusinessProfileUrl(website);
  return (
    <Card className="space-y-3 p-4" aria-labelledby="ga4-profile">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="ga4-profile" className="flex items-center gap-2 text-sm font-semibold">
          <Building2 className="h-5 w-5" aria-hidden /> Visits from your Business Profile
        </h3>
        <PeriodSwitch days={days} onChange={setDays} />
      </div>
      {r.error ? (
        <ReadFailed message={r.error} />
      ) : !d ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure label="Visits" value={d.totals.sessions.toLocaleString()} meta={<Change ratio={d.change.sessions} />} title="Sessions in Google Analytics from the tagged profile link" />
            <Figure label="Leads" value={d.totals.leads.toLocaleString()} meta={<Change ratio={d.change.leads} />} title={leadsWord(d)} />
            <Figure label="Lead rate" value={fmtPct(d.totals.leadRate, 1)} meta="leads per visit" />
            <Figure label="Before" value={d.previous.totals.sessions.toLocaleString()} meta={d.previous.startsLater ? `Analytics from ${d.previous.startsLater}` : "visits, the period before"} />
          </div>
          {(untagged || !d.taggedVisitsSeen) && d.suggestedLink && (
            <Note
              tone="warning"
              actions={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(d.suggestedLink!).then(() => setCopied(true));
                  }}
                >
                  <Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy link"}
                </Button>
              }
            >
              {untagged ? (
                <>
                  The profile's website link is <strong>{website}</strong>, which has no tag, so its visits count as ordinary Google search.
                </>
              ) : (
                <>No visit tagged as the Business Profile has been recorded, so the profile's website link is probably untagged. </>
              )}{" "}
              Set the website link on the Google Business Profile to <strong className="[overflow-wrap:anywhere]">{d.suggestedLink}</strong>
            </Note>
          )}
          <MiniList
            empty={d.taggedVisitsSeen ? "No visit from the profile in this period." : "Nothing to list until the profile link is tagged."}
            rows={d.pages.map((p) => ({ key: p.page, name: p.path === "/" ? `${p.host} (home page)` : p.path, sub: p.host, visits: p.sessions, leads: p.leads }))}
            nameTitle="Pages the profile's visitors land on"
          />
          <p className="text-xs text-muted-foreground">{leadsWord(d)}. Calls and direction requests made on Google itself are not here: they are not visits to the website.</p>
          <PeriodNotes d={d} />
        </>
      )}
    </Card>
  );
}
