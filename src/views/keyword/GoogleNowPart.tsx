// Google results now: the latest stored check per device (a computer and a phone are two checks, never mixed): the client's position and its
// move since the check before, the URL that ranks, the top 10 ("Show all"), the 3-pack and ads, and when it was checked. Reads what is stored;
// "Check now" is a link to SERP Explorer, which shows the price and asks twice. Under it the Check history (SerpHistory): the keyword's older
// checks on a chart and in a list, and "Check again", which shows its price first and asks twice, like every paid action.

import type { Project, TrackedKeyword } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { projectDomain } from "@/lib/projectDomain";
import { useAppState } from "@/store/appState";
import { DEVICE_NAME, googleNow } from "./derive";
import { DeviceBlock } from "./DeviceBlock";
import { SerpHistory } from "./SerpHistory";
import { Part } from "./Part";
import type { KeywordReads } from "./useKeywordReads";

export function GoogleNowPart({ project, query, tracked, reads, narrow }: { project: Project; query: string; tracked: TrackedKeyword | null; reads: KeywordReads; narrow: boolean }) {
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
    <Part
      id="google"
      title="Google results now"
      description="The latest stored check on each device, and the history of every check below it."
      what="the stored Google checks"
      reads={[reads.checks]}
      actions={checkNow}
      empty={have.length === 0 ? { text: tracked ? "Not checked on Google yet: switch the schedule on in SERP Tracker → Tracking setup." : "Not tracked, so no Google check is made for it.", action: checkNow } : null}
    >
      <div className={narrow ? "space-y-4" : "grid gap-6 md:grid-cols-2"}>
        {have.map((g, i) => (
          <div key={g.device} className={narrow && i > 0 ? "border-t pt-4" : !narrow && i > 0 ? "min-w-0 md:border-l md:pl-6" : "min-w-0"}>
            <DeviceBlock g={g} own={own} />
          </div>
        ))}
      </div>
      {devs.filter((d) => !d.check && d.checked).map((g) => (
        <p key={g.device} className="text-sm text-muted-foreground">
          {DEVICE_NAME[g.device]}: this keyword is set to be checked on a {DEVICE_NAME[g.device].toLowerCase()}, but no check is stored yet.
        </p>
      ))}
      {/* Every stored check of this keyword: the chart, a list to pick a day from, that day's results, and Check again. */}
      <SerpHistory project={project} query={query} tracked={tracked} onChecked={() => reads.checks.reload()} />
    </Part>
  );
}
