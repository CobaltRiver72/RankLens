// "After the click" in the Search Console drawer (docs/GA4-PLAN.md F7): the search funnel of a page or a keyword,
// impressions → clicks → visits → leads, over the screen's period. For a keyword the visits and leads are those of the pages it ranks on
// (Analytics knows the landing page, not the keyword), and the hover says so. Absent for a client without Analytics.

import * as React from "react";
import { Section } from "@/components/ui/section";
import { StatCard } from "@/components/ui/stat-card";
import { ga4Screens } from "./api";
import { Ga4Fine, GA4_WORDS, approxTip, fmtCount, fmtRate } from "./bits";
import { connectedOnly, useGa4Read } from "./useGa4Read";
import { useGa4Period } from "./usePeriod";
import { fmtInt, fmtPct } from "@/lib/utils";

const MAX_PAGES = 20;

export function AfterTheClick({ projectId, kind, impressions, clicks, pages }: { projectId: string | null; kind: "keyword" | "page"; impressions: number; clicks: number; pages: string[] }) {
  const period = useGa4Period();
  const list = React.useMemo(() => [...new Set(pages)].slice(0, MAX_PAGES), [pages]);
  const r = useGa4Read(projectId, period && list.length ? `funnel|${period.start}|${period.end}|${list.join("|")}` : null, () => ga4Screens.funnel({ client: projectId as string, start: period!.start, end: period!.end, pages: list }), !!projectId && !!period && list.length > 0);
  const a = connectedOnly(r.data);
  if (!a) return null;
  const t = a.totals;
  const through = kind === "keyword" ? `Visits and leads are for the ${list.length === 1 ? "page" : `${list.length} pages`} this keyword ranks on: Google Analytics knows the page people landed on, not the keyword they searched.` : "";
  const tip = (base: string) => [base, through, a.approx.length ? approxTip(a.approx) : ""].filter(Boolean).join(" ");
  const approx = a.approx.length > 0 ? " (approx.)" : "";
  return (
    <Section title="After the click">
      <div className="grid grid-cols-2 items-stretch gap-3">
        <StatCard label="Impressions" value={fmtInt(impressions)} meta="Search Console" />
        <StatCard label="Clicks" value={fmtInt(clicks)} meta={impressions > 0 ? `${fmtPct(clicks / impressions)} of impressions` : "Search Console"} />
        <StatCard label={`${GA4_WORDS.visits.label}${approx}`} value={fmtCount(t.sessions)} meta={clicks > 0 ? `${fmtPct(t.sessions / clicks, 0)} of clicks` : kind === "keyword" ? "on its pages" : "from Google"} title={tip(GA4_WORDS.visits.tip)} />
        <StatCard label={`${GA4_WORDS.leads.label}${approx}`} value={fmtCount(t.leads)} meta={t.sessions > 0 ? `${fmtRate(t.leadRate)} of visits` : "no visits"} title={tip(GA4_WORDS.leads.tip)} />
      </div>
      {kind === "keyword" && <p className="text-xs text-muted-foreground">Visits and leads: through the {list.length === 1 ? "page" : `${list.length} pages`} it ranks on.</p>}
      <Ga4Fine range={a.range} approx={a.approx} />
    </Section>
  );
}
