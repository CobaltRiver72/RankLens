// ---------------------------------------------------------------------------
// Backlinks → Your links → Links: ONE table with a Show switch, Sites / Pages / Links (docs/BACKLINKS-PLAN.md §2.A).
//   Sites = today's Domains tab (one row per linking site).
//   Pages = one row per referring page (the old All links "One per page").
//   Links = every link (the old All links "Every link").
// The same filters, saved views, columns and detail sheet as before: each Show keeps its own saved filters (backlinksDomains for
// Sites, backlinksLinks for Pages and Links). The Show choice is in the address (&show=). "Show spam (N)" and the Enrich menu
// (domain rating, traffic, index checks, each with its price first) sit with the filters.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Segmented } from "@/components/ui/segmented";
import { useLinkEntities } from "@/lib/useBacklinks";
import { linksTableFor, type LinksShow } from "@/lib/backlinks/nav";
import { AllLinks } from "./AllLinks";
import { Domains } from "./Domains";
import { DomainMetricsPanel, EnrichMenu, IndexCheckPanel, type EnrichRequest } from "./Enrich";
import { useFilledDomains } from "./useFilledDomains";
import { useShowSpam } from "./spamView";

const SHOW_OPTIONS: { value: LinksShow; label: string; title: string }[] = [
  { value: "sites", label: "Sites", title: "One row per linking site" },
  { value: "pages", label: "Pages", title: "One row per linking page" },
  { value: "links", label: "Links", title: "Every link: one row per linking page → your page" },
];

export function Links({ projectId, show, onShow }: { projectId: string; show: LinksShow; onShow: (next: LinksShow) => void }) {
  const [showSpam, setShowSpam] = useShowSpam();
  // What is on screen (reported by the table): the Enrich menu buys only for these sites.
  const [shown, setShown] = React.useState<string[] | null>(null);
  const [request, setRequest] = React.useState<EnrichRequest | null>(null);
  const domains = useFilledDomains(projectId);
  const links = useLinkEntities(projectId);

  const shownSet = React.useMemo(() => (shown ? new Set(shown) : null), [shown]);
  const enrichDomains = React.useMemo(() => (shownSet ? domains.filter((d) => shownSet.has(d.domainKey)) : []), [domains, shownSet]);
  // Followed links found by the API tools but not in Search Console: the ones an index check can upgrade.
  const enrichLinks = React.useMemo(
    () =>
      shownSet
        ? links.filter((e) => shownSet.has(e.sourceDomainKey) && e.gsc === "none" && (e.inAhrefs || e.inSemrush || e.inMangools || e.inDataforseo) && !e.nofollow)
        : [],
    [links, shownSet],
  );

  const pick = React.useCallback((kind: EnrichRequest["kind"]) => setRequest((r) => ({ kind, n: (r?.n ?? 0) + 1 })), []);

  const extra = (
    <>
      <Segmented size="default" label="Show" options={SHOW_OPTIONS} value={show} onChange={onShow} />
      <EnrichMenu onPick={pick} sites={enrichDomains.length} indexable={enrichLinks.length} disabled={!shownSet} />
    </>
  );

  return (
    <div className="space-y-3">
      <DomainMetricsPanel projectId={projectId} domains={enrichDomains} request={request} />
      <IndexCheckPanel projectId={projectId} entities={enrichLinks} request={request} />
      {linksTableFor(show) === "sites" ? (
        <Domains projectId={projectId} mode="clean" showSpam={showSpam} onShowSpam={setShowSpam} onShown={setShown} toolbarExtra={extra} />
      ) : (
        <AllLinks
          projectId={projectId}
          grouping={linksTableFor(show) === "page" ? "page" : "none"}
          showSpam={showSpam}
          onShowSpam={setShowSpam}
          onShown={setShown}
          toolbarExtra={extra}
          onSeeSites={() => onShow("sites")}
        />
      )}
    </div>
  );
}
