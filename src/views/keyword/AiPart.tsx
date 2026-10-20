// AI Visibility for this keyword: which AI tools named the client ("named in X of Y", never a bare percentage), cited or not, which
// competitors they named, the answers (open one) and Google's AI Overview read from the SERP check. Reads the stored answers (AI Visibility →
// Keywords' board, one read); asking the AI tools is the keyword switch in AI Visibility → Settings, which shows its cost first.

import * as React from "react";
import { Link2, Sparkles } from "lucide-react";
import type { Project } from "@/lib/db";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { KEYWORD_COLUMNS, keywordLine, type KeywordBoardRow, type KeywordRead } from "@/lib/ai/keywords";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { rosterKey } from "@/lib/rank/types";
import { fmtDate } from "@/lib/ui/format";
import { AnswerDrawer } from "@/views/ai/AnswerDrawer";
import { OverviewDrawer } from "@/views/ai/Keywords";
import { useAppState } from "@/store/appState";
import { Part } from "./Part";
import type { KeywordReads } from "./useKeywordReads";

/** The competitors the answers named, with how many of the answers named each (the client left out). */
export function competitorsNamed(row: KeywordBoardRow): { name: string; n: number }[] {
  const count = new Map<string, number>();
  for (const r of Object.values(row.reads)) for (const x of r?.named ?? []) if (x.who !== "client") count.set(x.name, (count.get(x.name) ?? 0) + 1);
  return [...count].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

export function AiPart({ project, query, reads }: { project: Project; query: string; reads: KeywordReads }) {
  const { setView } = useAppState();
  const [open, setOpen] = React.useState<KeywordRead | null>(null);
  const data = reads.ai.data;
  const row = data?.board.rows.find((r) => rosterKey(r.keyword) === rosterKey(query)) ?? null;
  const cols: PlatformId[] = data ? KEYWORD_COLUMNS.filter((id) => id === "ai_overview" || data.on || data.board.platforms.includes(id)) : [];
  const settings = (
    <Button size="sm" variant="outline" onClick={() => setView("ai", { tab: "settings" })} title="The keyword switch asks each tracked keyword of the AI tools; it shows the cost first">
      AI Visibility settings
    </Button>
  );
  const who = row ? competitorsNamed(row) : [];
  return (
    <Part id="ai" title="AI Visibility" description="Whether the AI tools name the client when this keyword is asked." what="the stored AI answers" reads={[reads.ai]} actions={settings}>
      {!row ? (
        <EmptyState compact icon={Sparkles} title="Not read by the AI tools" description="AI answers are read for tracked keywords: Google's AI Overview comes free with the Google check, and AI Mode and the chat assistants are asked when the keyword switch is on (AI Visibility → Settings, which shows the cost first). Track this keyword to include it." />
      ) : (
        <>
          <p className="text-sm">
            <span className="font-medium">{row.brand ? "This keyword names the client, so it is shown and not counted." : keywordLine(row)}</span>
          </p>
          {!data!.on && <Note tone="info">AI Mode and the chat assistants are off. Only Google's AI Overview (read from the Google check) shows here.</Note>}
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {cols.map((pl) => {
              const read = row.reads[pl];
              const label = platformOf(pl)?.label ?? pl;
              const ov = pl === "ai_overview" ? row.overview : null;
              return (
                <li key={pl} className="min-w-0 rounded-lg border bg-card p-3">
                  <div className="text-xs font-medium text-muted-foreground">{label}</div>
                  {read ? (
                    <button type="button" onClick={() => setOpen(read)} className="mt-1 block w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${label}: ${read.mentioned ? "named" : "not named"}. Open the answer.`}>
                      <Chip variant={row.brand ? "neutral" : read.mentioned ? "good" : "bad"}>{read.mentioned ? (read.rank ? `Named #${read.rank}` : "Named") : "Not named"}</Chip>
                      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        {fmtDate(read.at)}
                        {read.cited ? (
                          <>
                            <Link2 className="h-3 w-3" aria-hidden /> your site is cited
                          </>
                        ) : (
                          " · your site is not cited"
                        )}
                      </span>
                    </button>
                  ) : (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {ov?.state === "none" ? "Google showed no AI Overview on this search" : ov?.state === "unread" ? "Google showed one, but it loads late and the check did not read it" : "not read yet"}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {who.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">Competitors they named</h3>
              <ul className="flex flex-wrap gap-1.5">
                {who.map((c) => (
                  <li key={c.name}>
                    <Chip variant="warning">
                      {c.name} · {c.n} of {row.named.of} answer{row.named.of === 1 ? "" : "s"}
                    </Chip>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {row.reads.ai_overview?.text && (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">Google's AI Overview (from the SERP check)</h3>
              <p className="line-clamp-4 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{row.reads.ai_overview.text}</p>
            </div>
          )}
        </>
      )}
      {row && open && !open.fromGoogleCheck && <AnswerDrawer project={project} promptId={row.id} platform={open.platform} onClose={() => setOpen(null)} />}
      {row && open && open.fromGoogleCheck && <OverviewDrawer row={row} read={open} onClose={() => setOpen(null)} />}
    </Part>
  );
}
