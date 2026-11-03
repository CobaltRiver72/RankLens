// AI Visibility → Keywords: each tracked keyword exactly as typed ("ppf naples"), down; the places that answer it, across. Google's AI Overview on the
// keyword comes free from the SERP check; AI Mode and the chat assistants (ChatGPT, Gemini, Copilot, Claude, Perplexity) are the keyword switch,
// which is off until switched on in Settings (it shows the cost first). Each cell: named or not, the position, whether the site is cited; a click opens
// the answer. docs/MARKET-PLAN-2.md §2.
//
// A DataTable in a TableFrame; below 1100px each keyword is a card with every place in it.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { KeyRound, Link2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { aiKeywords, aiKeywordsRunNow, aiKeywordsRunPreview, runTrouble, type AiKeywords } from "@/lib/ai/client";
import { keywordLine, KEYWORD_COLUMNS, type KeywordBoardRow, type KeywordRead } from "@/lib/ai/keywords";
import { share } from "@/lib/ai/metrics";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { AnswerDrawer } from "@/views/ai/AnswerDrawer";
import { KeywordLink } from "@/views/keyword/KeywordLink";
import { cn } from "@/lib/utils";
import { ReadError, Reading } from "./parts";

const when = (ms: number | null) => (ms ? fmtDate(ms) : "");

/** Google's AI Overview on one keyword: the text as the check kept it, and who it cites. */
export function OverviewDrawer({ row, read, onClose }: { row: KeywordBoardRow; read: KeywordRead; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-2xl">
        <div className="border-b p-4 pr-12">
          <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{row.keyword}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Google's AI Overview on this search, read from the SERP check of {when(read.at)} (no extra cost). The text is kept up to 1,200 characters.</p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm scrollbar-thin">
          <Note tone={read.mentioned ? "good" : "bad"}>
            <p className="text-sm font-semibold">
              {read.mentioned ? (read.rank ? `Named ${read.rank === 1 ? "first" : `#${read.rank}`} in the AI Overview.` : "Named in the AI Overview.") : "Not named in the AI Overview."}
            </p>
            <p className="mt-1 text-xs">{read.cited ? "Your site is one of the pages it cites." : "Your site is not one of the pages it cites."}</p>
          </Note>
          {read.text ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{read.text}</p> : <p className="text-xs text-muted-foreground">No text was kept for this overview, only the pages it cites.</p>}
          {read.named.length > 0 && (
            <section className="space-y-1.5">
              <h4 className="text-sm font-semibold">Businesses it named, in order</h4>
              <ol className="flex flex-wrap gap-1.5">
                {read.named.map((n, i) => (
                  <li key={i}>
                    <Chip variant={n.who === "client" ? "good" : n.who ? "warning" : "neutral"}>
                      {i + 1}. {n.who === "client" ? `${n.name} (you)` : n.name}
                    </Chip>
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted-foreground">Green: you. Amber: a tracked competitor. Grey: a business you don't track.</p>
            </section>
          )}
          {read.sources.length > 0 && (
            <section className="space-y-1.5">
              <h4 className="text-sm font-semibold">Pages it cites</h4>
              <ol className="space-y-1 text-xs">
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

/** One keyword in one place: the chip says named (and where) or not named, the grey line says when it was read. */
function ResultCell({ row, platform, onOpen }: { row: KeywordBoardRow; platform: PlatformId; onOpen: (r: KeywordRead) => void }) {
  const read = row.reads[platform];
  if (!read) {
    // Google's AI Overview has a reading even when there is nothing to name: no overview on this search, or one the check could not read.
    if (platform === "ai_overview" && row.overview?.state === "none") return <span className="text-[11px] text-muted-foreground" title="Google showed no AI Overview on this search">none shown</span>;
    if (platform === "ai_overview" && row.overview?.state === "unread") return <span className="text-[11px] text-warning" title="Google showed an AI Overview, but it loads late and the check did not read it">shown, not read</span>;
    return <span className="text-muted-foreground">—</span>;
  }
  const label = platformOf(platform)?.label ?? platform;
  return (
    <button
      type="button"
      onClick={() => onOpen(read)}
      className="block w-full min-w-0 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`${label}: ${read.mentioned ? "named" : "not named"}. Open the answer.`}
    >
      <Chip variant={row.brand ? "neutral" : read.mentioned ? "good" : "bad"}>{read.mentioned ? (read.rank ? `#${read.rank}` : "named") : "not named"}</Chip>
      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
        {when(read.at)}
        {read.cited && <Link2 className="h-3 w-3" aria-label="site cited" />}
      </span>
    </button>
  );
}

function KeywordCell({ row, wrap }: { row: KeywordBoardRow; wrap: boolean }) {
  const line = row.brand ? "names the client: shown, never counted" : keywordLine(row);
  return (
    <span className="block min-w-0">
      <span className={cn("block text-sm [overflow-wrap:anywhere]", !wrap && "truncate")} title={row.keyword}>
        <KeywordLink query={row.keyword} className="hover:text-primary hover:underline">
          {row.keyword}
        </KeywordLink>
      </span>
      <span className={cn("block text-[11px] text-muted-foreground", !wrap && "truncate")} title={line}>
        {line}
      </span>
    </span>
  );
}

type Price = { state: "loading" } | { state: "error" } | { state: "ready"; runs: number; costUsd: number; estimate: boolean; keywords: number };

export function Keywords({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const { setView } = useAppState();
  const [data, setData] = React.useState<AiKeywords | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<{ row: KeywordBoardRow; read: KeywordRead } | null>(null);
  const [price, setPrice] = React.useState<Price>({ state: "loading" });
  const [priceTick, setPriceTick] = React.useState(0);
  const [asking, setAsking] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: "good" | "warning" | "bad"; text: string } | null>(null);
  const [cardSearch, setCardSearch] = React.useState("");
  const load = React.useCallback(() => {
    setError(null);
    aiKeywords(project.id).then(setData, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, [project.id]);
  React.useEffect(() => {
    setData(null);
    load();
  }, [load, project.aiTracking?.keywords, project.aiTracking?.keywordPlatforms?.length]);
  // The price of "ask every keyword now" is looked up when the button appears (a dry run: nothing is sent or spent), never on the click.
  const on = !!data?.on;
  React.useEffect(() => {
    if (!on) return;
    let live = true;
    setPrice({ state: "loading" });
    aiKeywordsRunPreview(project.id).then(
      (p) => live && setPrice({ state: "ready", runs: p.runs, costUsd: p.costUsd, estimate: p.estimate, keywords: p.keywords }),
      () => live && setPrice({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [on, project.id, priceTick]);

  if (error && !data) return <ReadError what="the keyword answers" onRetry={load} />;
  if (!data) return <Reading what="the stored answers" />;
  const { board, preview } = data;
  if (!board.rows.length) {
    return (
      <EmptyState
        icon={KeyRound}
        title="No tracked keywords yet"
        description="Add keywords in the SERP Tracker. Each one, exactly as typed, is read for Google's AI Overview with its SERP check."
        action={
          <Button variant="outline" onClick={() => setView("ranktracker")}>
            Open SERP Tracker
          </Button>
        }
      />
    );
  }
  // Show Google's column always; the paid platforms' columns once the switch is on or any of them has an answer.
  const cols: PlatformId[] = KEYWORD_COLUMNS.filter((id) => id === "ai_overview" || data.on || board.platforms.includes(id));
  const share0 = share(board.named);
  const apiLabels = cols.map((p) => platformOf(p)).filter((p) => p?.caveat).map((p) => p!.label);
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? board.rows.filter((r) => r.keyword.toLowerCase().includes(q)) : board.rows;

  async function confirmAsk() {
    setAsking(true);
    setNote(null);
    try {
      const r = await aiKeywordsRunNow(project.id);
      const trouble = runTrouble(r.run);
      setNote(trouble ? { tone: trouble.tone, text: `Asked: ${trouble.text}` } : { tone: "good", text: `Asked: ${r.run.posted} sent. Answers arrive within the hour.` });
      load();
      setPriceTick((n) => n + 1);
    } catch {
      setNote({ tone: "bad", text: "Couldn't ask the keywords. Try again in a minute." });
    } finally {
      setAsking(false);
    }
  }

  const columns: ColumnDef<KeywordBoardRow, unknown>[] = [
    {
      id: "keyword",
      header: "Keyword, as typed",
      size: COL_W.primary,
      accessorFn: (r) => r.keyword,
      cell: ({ row }) => <KeywordCell row={row.original} wrap={false} />,
      meta: { label: "Keyword, as typed" } satisfies ColumnMetaRL,
    },
    ...cols.map<ColumnDef<KeywordBoardRow, unknown>>((pl) => ({
      id: pl,
      header: platformOf(pl)?.label ?? pl,
      size: COL_W.status,
      accessorFn: (r) => (r.reads[pl] ? (r.reads[pl]!.mentioned ? 1 : 0) : undefined),
      cell: ({ row }) => <ResultCell row={row.original} platform={pl} onOpen={(read) => setOpen({ row: row.original, read })} />,
      meta: {
        label: platformOf(pl)?.label ?? pl,
        exportValue: (r: KeywordBoardRow) => {
          const x = r.reads[pl];
          return x ? (x.mentioned ? (x.rank ? `#${x.rank}` : "named") : "not named") : undefined;
        },
      } satisfies ColumnMetaRL,
    })),
  ];

  return (
    <div className="space-y-3">
      {!data.on && (
        <Note
          tone="info"
          actions={
            <Button size="sm" variant="outline" onClick={goSettings}>
              Open Settings
            </Button>
          }
        >
          <p className="font-medium">Google's AI Overview is read from the SERP checks, free. AI Mode and the chat assistants are off.</p>
          <p className="mt-1 text-xs">
            Switching them on asks each of the {preview.keywords} keywords, as typed, of {preview.platforms.length} AIs every {project.aiTracking?.cadence === "monthly" ? "month" : "week"}: about {fmtMoney(preview.cost.monthlyUsd)} a month
            {preview.cost.estimate ? " (an estimate until Claude's and Perplexity's price is measured)" : ""}. Nothing is sent until you switch it on in Settings.
          </p>
        </Note>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {board.named.of ? `Named in ${board.named.hits} of ${board.named.of} answers${share0 != null ? ` (${Math.round(share0 * 100)}%)` : ""}.` : "No answers read yet."}
          {data.status.lastDoneAt ? ` Last paid answer ${when(data.status.lastDoneAt)}.` : ""}
          {data.status.counts.queued + data.status.counts.posted > 0 ? ` ${data.status.counts.queued + data.status.counts.posted} on their way.` : ""}
        </p>
        {data.on && (
          <ConfirmCost
            label="Ask every keyword now"
            size="sm"
            variant="outline"
            busy={asking}
            disabled={price.state !== "ready"}
            cost={price.state === "ready" ? `${price.runs} answers, up to ${fmtMoney(price.costUsd)}${price.estimate ? " (an estimate)" : ""}` : price.state === "error" ? "cost not available" : "working out the cost…"}
            onConfirm={confirmAsk}
          />
        )}
      </div>
      {note && <Note tone={note.tone}>{note.text}</Note>}
      {wide ? (
        <TableFrame rows={board.rows.length} density="twoLine">
          <DataTable<KeywordBoardRow>
            data={board.rows}
            columns={columns}
            getRowId={(r) => r.id}
            searchText={(r) => r.keyword}
            searchPlaceholder="Search the keywords…"
            exportName="ranklens-ai-keywords"
            density="twoLine"
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search the keywords…" label="Search the keywords" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.id}
            title={(r) => <KeywordCell row={r} wrap />}
            stats={(r) =>
              cols.map((pl) => ({
                label: platformOf(pl)?.label ?? pl,
                value: <ResultCell row={r} platform={pl} onOpen={(read) => setOpen({ row: r, read })} />,
              }))
            }
            empty={`No keyword matches “${cardSearch}”.`}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Each keyword is asked exactly as typed. # is the client's position among the businesses the answer names; a link icon: its site was cited. Google's AI Overview is read from checks made since {data.overviewKeptFrom}; "none shown" means Google showed no AI Overview on that search, and "shown, not read" means it showed one that loads late and the check did not wait for (the computer check of a keyword that shows one waits for it, $0.0006 more).
        {apiLabels.length > 0 ? ` ${apiLabels.join(" and ")} answers come from the model's API and may differ from the app.` : ""}
      </p>
      {open && !open.read.fromGoogleCheck && <AnswerDrawer project={project} promptId={open.row.id} platform={open.read.platform} onClose={() => setOpen(null)} />}
      {open && open.read.fromGoogleCheck && <OverviewDrawer row={open.row} read={open.read} onClose={() => setOpen(null)} />}
    </div>
  );
}
