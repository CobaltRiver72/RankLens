// "Visits from AI assistants": real people who clicked through from ChatGPT, Perplexity, Gemini, Copilot, Claude... as Google Analytics saw
// them, beside the AI answer checks (AI Visibility → Overview). Visits, leads, the pages they land on. Absent for a client with no
// Analytics. docs/GA4-PLAN.md F16.

import * as React from "react";
import { Bot } from "lucide-react";
import type { Project } from "@/lib/db";
import { useGa4 } from "@/lib/ga4/client";
import { ga4Channels, useChannelRead, usePeriod } from "@/lib/ga4/channelsClient";
import { Card } from "@/components/ui/card";
import { Change, Figure, Loading, MiniList, PeriodNotes, PeriodSwitch, ReadFailed, leadsWord, type Days } from "@/views/ga4channels/parts";

export function AiVisits({ project }: { project: Project }) {
  const g = useGa4(project.id);
  const [days, setDays] = React.useState<Days>(28);
  const period = usePeriod(project.id, days);
  const r = useChannelRead(project.id, period, ga4Channels.ai);
  if (!g.connected) return null;
  const d = r.data;
  return (
    <Card className="space-y-3 p-4" aria-labelledby="ga4-ai">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="ga4-ai" className="flex items-center gap-2 text-sm font-semibold">
          <Bot className="h-5 w-5" aria-hidden /> Visits from AI assistants
        </h3>
        <PeriodSwitch days={days} onChange={setDays} />
      </div>
      <p className="text-xs text-muted-foreground">The checks above say whether an AI names the client. This says whether anyone clicked through to the website.</p>
      {r.error ? (
        <ReadFailed message={r.error} />
      ) : !d ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Figure label="Visits" value={d.totals.sessions.toLocaleString()} meta={<Change ratio={d.change.sessions} />} title="Sessions in Google Analytics from AI assistants" />
            <Figure label="Leads" value={d.totals.leads.toLocaleString()} meta={<Change ratio={d.change.leads} />} title={leadsWord(d)} />
            <Figure label="Before" value={d.previous.totals.sessions.toLocaleString()} meta="visits, the period before" />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <h4 className="text-xs font-semibold text-muted-foreground">Which assistant</h4>
              <MiniList empty="No visit from an AI assistant in this period." rows={d.rows.map((x) => ({ key: x.assistant, name: x.assistant, sub: [...new Set(x.sources)].join(", "), visits: x.sessions, leads: x.leads }))} />
            </div>
            <div className="min-w-0 space-y-1">
              <h4 className="text-xs font-semibold text-muted-foreground">Pages they land on</h4>
              <MiniList empty="No page to list." rows={d.pages.map((p) => ({ key: p.page, name: p.path === "/" ? `${p.host} (home page)` : p.path, sub: p.host, visits: p.sessions, leads: p.leads }))} />
            </div>
          </div>
          {d.totals.sessions > 0 && d.totals.sessions < 20 && <p className="text-xs text-muted-foreground">These are small numbers: a handful of visits is normal for AI answers, not a result to build on yet.</p>}
          <p className="text-xs text-muted-foreground">{leadsWord(d)}.</p>
          <PeriodNotes d={d} />
        </>
      )}
    </Card>
  );
}
