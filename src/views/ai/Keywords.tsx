// AI Visibility → Keywords: each tracked keyword exactly as typed ("ppf naples"), down; the places that answer it, across. Google's AI Overview on the
// keyword comes free from the Google check; AI Mode and the chat assistants (ChatGPT, Gemini, Copilot, Claude, Perplexity) are the keyword switch,
// which is off until switched on in Settings (it shows the cost first). Each cell: named or not, the position, whether the site is cited; a click opens
// the answer. docs/MARKET-PLAN-2.md §2.

import * as React from "react";
import { Link2, Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiKeywords, aiKeywordsRunNow, aiKeywordsRunPreview, type AiKeywords } from "@/lib/ai/client";
import { keywordLine, KEYWORD_COLUMNS, type KeywordBoardRow, type KeywordRead } from "@/lib/ai/keywords";
import { share } from "@/lib/ai/metrics";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { AnswerDrawer } from "@/views/ai/AnswerDrawer";
import { cn } from "@/lib/utils";

const TONE = (named: boolean) => (named ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100" : "bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-100");
const usd = (n: number) => `$${n.toFixed(2)}`;
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");

/** Google's AI Overview on one keyword: the text as the check kept it, and who it cites. */
function OverviewDrawer({ row, read, onClose }: { row: KeywordBoardRow; read: KeywordRead; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-2xl">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{row.keyword}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Google's AI Overview on this search, read from the Google check of {when(read.at)} (no extra cost). The text is kept up to 1,200 characters.</p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-auto px-6 py-4 text-sm scrollbar-thin">
          <p className={cn("rounded-lg border px-4 py-3 text-[15px] font-semibold", read.mentioned ? "border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10" : "border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10")}>
            {read.mentioned ? (read.rank ? `Named ${read.rank === 1 ? "first" : `#${read.rank}`} in the AI Overview.` : "Named in the AI Overview.") : "Not named in the AI Overview."}
            <span className="mt-1 block text-xs font-normal text-muted-foreground">{read.cited ? "Your site is one of the pages it cites." : "Your site is not one of the pages it cites."}</span>
          </p>
          {read.text ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{read.text}</p> : <p className="text-xs text-muted-foreground">No text was kept for this overview, only the pages it cites.</p>}
          {read.named.length > 0 && (
            <section>
              <h5 className="text-xs font-semibold">Businesses it named, in order</h5>
              <ol className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                {read.named.map((n, i) => (
                  <li key={i} className={cn("rounded-full border px-2.5 py-1", n.who === "client" ? "border-emerald-300 bg-emerald-100 font-semibold" : n.who ? "border-amber-300 bg-amber-50" : "bg-muted/40")}>
                    <span className="tabular-nums text-muted-foreground">{i + 1}.</span> {n.who === "client" ? `${n.name} (you)` : n.name}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {read.sources.length > 0 && (
            <section>
              <h5 className="text-xs font-semibold">Pages it cites</h5>
              <ol className="mt-1.5 space-y-1 text-xs">
                {read.sources.map((s) => (
                  <li key={`${s.rank}-${s.domain}`} className="flex gap-2">
                    <span className="shrink-0 tabular-nums text-muted-foreground">{s.rank}</span>
                    <span className="min-w-0 truncate" title={s.url ?? s.domain}>
                      {s.domain}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Cell({ row, platform, onOpen }: { row: KeywordBoardRow; platform: PlatformId; onOpen: (r: KeywordRead) => void }) {
  const read = row.reads[platform];
  if (!read) {
    // Google's AI Overview has a reading even when there is nothing to name: no overview on this search, or one the check could not read.
    if (platform === "ai_overview" && row.overview?.state === "none") return <span className="text-[11px] text-muted-foreground" title="Google showed no AI Overview on this search">none shown</span>;
    if (platform === "ai_overview" && row.overview?.state === "unread") return <span className="text-[11px] text-amber-700" title="Google showed an AI Overview, but it loads late and the check did not read it">shown, not read</span>;
    return <span className="text-muted-foreground">·</span>;
  }
  const label = platformOf(platform)?.label ?? platform;
  return (
    <button type="button" onClick={() => onOpen(read)} className={cn("w-full min-w-[4.5rem] rounded-md px-2 py-1.5 text-center hover:ring-2 hover:ring-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", row.brand ? "bg-muted/40 text-muted-foreground" : TONE(read.mentioned))} aria-label={`${label}: ${read.mentioned ? "named" : "not named"}. Open the answer.`}>
      <span className="block text-sm font-semibold">{read.mentioned ? (read.rank ? `#${read.rank}` : "named") : "not named"}</span>
      <span className="flex items-center justify-center gap-1 text-[10px]">
        {when(read.at)}
        {read.cited && <Link2 className="h-3 w-3" aria-label="site cited" />}
      </span>
    </button>
  );
}

export function Keywords({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const [data, setData] = React.useState<AiKeywords | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [mobilePlatform, setMobilePlatform] = React.useState<PlatformId | null>(null);
  const [open, setOpen] = React.useState<{ row: KeywordBoardRow; read: KeywordRead } | null>(null);
  const [ask, setAsk] = React.useState<{ runs: number; costUsd: number; estimate: boolean; keywords: number } | "busy" | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const load = React.useCallback(() => {
    aiKeywords(project.id).then(setData, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, [project.id]);
  React.useEffect(() => {
    setData(null);
    setError(null);
    load();
  }, [load, project.aiTracking?.keywords, project.aiTracking?.keywordPlatforms?.length]);

  if (error && !data) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the stored answers…</p>;
  const { board, preview } = data;
  if (!board.rows.length) {
    return (
      <div className="space-y-2 rounded-xl border bg-card p-5 shadow-soft">
        <h3 className="text-sm font-semibold">No tracked keywords yet</h3>
        <p className="max-w-xl text-sm text-muted-foreground">Add keywords in the SERP Tracker. Each one, exactly as typed, is read for Google's AI Overview with its Google check.</p>
      </div>
    );
  }
  // Show Google's column always; the paid platforms' columns once the switch is on or any of them has an answer.
  const cols: PlatformId[] = KEYWORD_COLUMNS.filter((id) => id === "ai_overview" || data.on || board.platforms.includes(id));
  const mp = mobilePlatform && cols.includes(mobilePlatform) ? mobilePlatform : cols[0];
  const share0 = share(board.named);

  async function askNow() {
    setNote(null);
    try {
      const p = await aiKeywordsRunPreview(project.id);
      setAsk({ runs: p.runs, costUsd: p.costUsd, estimate: p.estimate, keywords: p.keywords });
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  }
  async function confirmAsk() {
    setAsk("busy");
    try {
      const r = await aiKeywordsRunNow(project.id);
      setNote(`Asked: ${r.run.posted} sent${r.run.stopped ? `, stopped: ${r.run.stopped}` : ""}. Answers arrive within the hour.`);
      load();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
    setAsk(null);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {!data.on && (
        <div className="rounded-xl border bg-card p-4 text-sm shadow-soft">
          <p className="font-medium">Google's AI Overview is read from the Google checks, free. AI Mode and the chat assistants are off.</p>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
            Switching them on asks each of the {preview.keywords} keywords, as typed, of {preview.platforms.length} platforms every {project.aiTracking?.cadence === "monthly" ? "month" : "week"}: about {usd(preview.cost.monthlyUsd)} a month{preview.cost.estimate ? " (an estimate until Claude's and Perplexity's price is measured)" : ""}. Nothing is sent until you switch it on in Settings.
          </p>
          <Button size="sm" variant="outline" className="mt-2" onClick={goSettings}>
            Open Settings
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select value={mp} onChange={(e) => setMobilePlatform(e.target.value as PlatformId)} className="h-8 rounded-md border bg-background px-2 md:hidden" aria-label="Platform">
          {cols.map((p) => (
            <option key={p} value={p}>
              {platformOf(p)?.label}
            </option>
          ))}
        </select>
        <span className="text-muted-foreground">
          {board.named.of ? `Named in ${board.named.hits} of ${board.named.of} answers${share0 != null ? ` (${Math.round(share0 * 100)}%)` : ""}.` : "No answers read yet."}
          {data.status.lastDoneAt ? ` Last paid answer ${when(data.status.lastDoneAt)}.` : ""}
          {data.status.counts.queued + data.status.counts.posted > 0 ? ` ${data.status.counts.queued + data.status.counts.posted} on their way.` : ""}
        </span>
        {data.on && ask == null && (
          <Button size="sm" variant="outline" onClick={() => void askNow()}>
            Ask every keyword now
          </Button>
        )}
        {ask && ask !== "busy" && (
          <span className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-2 py-1">
            {ask.runs} runs, up to {usd(ask.costUsd)}{ask.estimate ? " (an estimate)" : ""}.
            <Button size="sm" onClick={() => void confirmAsk()}>
              Ask now
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </span>
        )}
        {ask === "busy" && <Loader2 className="h-4 w-4 animate-spin" />}
        {note && <span className="text-muted-foreground">{note}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card shadow-soft scrollbar-thin">
        <table className="w-full min-w-full text-xs">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr>
              <th className="min-w-[10rem] px-2 py-1.5 text-left font-medium">Keyword, as typed</th>
              {cols.map((p) => (
                <th key={p} className={cn("px-2 py-1.5 text-center font-medium", p !== mp && "hidden md:table-cell")}>
                  {platformOf(p)?.label}
                  {p === "ai_overview" && <span className="block text-[10px] font-normal text-muted-foreground">from the Google check</span>}
                  {platformOf(p)?.caveat && <span className="block text-[10px] font-normal text-amber-700">API answer</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {board.rows.map((row) => (
              <tr key={row.id} className="border-t align-top">
                <td className="px-2 py-1.5">
                  <span className="[overflow-wrap:anywhere]">{row.keyword}</span>
                  <span className="block text-[10px] text-muted-foreground">
                    {row.brand ? "names the client: shown, never counted" : keywordLine(row)}
                  </span>
                </td>
                {cols.map((pl) => (
                  <td key={pl} className={cn("px-1 py-1 text-center", pl !== mp && "hidden md:table-cell")}>
                    <Cell row={row} platform={pl} onOpen={(read) => setOpen({ row, read })} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Each keyword is asked exactly as typed. # is the client's position among the businesses the answer names; a link icon: its site was cited. Google's AI Overview is read from checks made since {data.overviewKeptFrom}; "none shown" means Google showed no AI Overview on that search, and "shown, not read" means it showed one that loads late and the check did not wait for.
      </p>
      {open && !open.read.fromGoogleCheck && <AnswerDrawer project={project} promptId={open.row.id} platform={open.read.platform} onClose={() => setOpen(null)} />}
      {open && open.read.fromGoogleCheck && <OverviewDrawer row={open.row} read={open.read} onClose={() => setOpen(null)} />}
    </div>
  );
}
