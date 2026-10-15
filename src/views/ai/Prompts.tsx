// AI Visibility → Questions: questions down, AIs across (the tab's key is still "prompts"). Each cell: "named in 2 of 3", the position,
// whether the site is cited, in a quiet chip coloured by how visible the client is there. A click opens the answer drawer. Star a
// question to run it daily (up to 5).
//
// A DataTable in a TableFrame (as tall as its rows); below 1100px each question is a card with every AI in it.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Link2, MessageSquareText, Star } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiMatrix, type AiMatrix } from "@/lib/ai/client";
import { share } from "@/lib/ai/metrics";
import { platformOf, type PlatformId } from "@/lib/ai/platforms";
import { MAX_STARRED, PROMPT_KIND_LABEL, type AiPrompt, type PromptKind } from "@/lib/ai/types";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDateTime } from "@/lib/ui/format";
import { AnswerDrawer } from "@/views/ai/AnswerDrawer";
import { cn } from "@/lib/utils";
import { ReadError, namedVariant } from "./parts";

type Cell = AiMatrix["cells"][string][string];

/** The question, with a star to run it daily and its kind under it. */
function QuestionCell({ pr, brand, onStar, wrap }: { pr: AiPrompt; brand: boolean; onStar: (id: string) => void; wrap: boolean }) {
  return (
    <span className={cn("flex min-w-0 items-start gap-2", !pr.active && "opacity-50")}>
      <button
        type="button"
        onClick={() => onStar(pr.id)}
        className="mt-0.5 shrink-0 rounded p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={pr.starred ? "Stop running daily" : "Run daily"}
        title={pr.starred ? "Runs daily: click to stop" : `Run daily (up to ${MAX_STARRED})`}
      >
        <Star className={cn("h-4 w-4", pr.starred ? "fill-main text-main" : "text-muted-foreground")} />
      </button>
      <span className="min-w-0">
        <span className={cn("text-sm [overflow-wrap:anywhere]", wrap ? "block" : "line-clamp-2 whitespace-normal")} title={pr.text}>
          {pr.text}
        </span>
        <span className="block truncate text-[11px] text-muted-foreground" title={brand ? "It names the client, so the AIs name it of course: shown, never counted in the visibility numbers." : undefined}>
          {PROMPT_KIND_LABEL[pr.kind]}
          {brand ? " · brand check, not counted" : ""}
        </span>
      </span>
    </span>
  );
}

/** One question on one AI: "2 of 3" as a chip, the position and a link icon when the site was cited. */
function ResultCell({ cell, pr, platform, onOpen }: { cell: Cell | undefined; pr: AiPrompt; platform: PlatformId; onOpen: () => void }) {
  if (!cell) {
    return (
      <span className={cn("text-muted-foreground", !pr.active && "opacity-50")} title={pr.kind === "near-me" && !platformOf(platform)?.coordinates ? "Near-me questions only run where a place is sent" : "No answer yet"}>
        —
      </span>
    );
  }
  const label = platformOf(platform)?.label ?? platform;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn("block w-full min-w-0 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", !pr.active && "opacity-50")}
      aria-label={`${label}: named in ${cell.mentioned.hits} of ${cell.mentioned.of}. Open the answer.`}
    >
      <Chip variant={namedVariant(share(cell.mentioned))}>
        {cell.mentioned.hits} of {cell.mentioned.of}
      </Chip>
      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
        {cell.avgRank != null ? `#${cell.avgRank}` : "not named"}
        {cell.cited.hits > 0 && <Link2 className="h-3 w-3" aria-label="site cited" />}
      </span>
    </button>
  );
}

export function Prompts({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [data, setData] = React.useState<AiMatrix | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  const [starNote, setStarNote] = React.useState<string | null>(null);
  const [kind, setKind] = React.useState<PromptKind | "all">("all");
  const [cardSearch, setCardSearch] = React.useState("");
  const [open, setOpen] = React.useState<{ promptId: string; platform: PlatformId } | null>(null);
  React.useEffect(() => {
    let live = true;
    setLoadError(null);
    aiMatrix(project.id).then(
      (d) => live && setData(d),
      (e) => live && setLoadError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, project.aiTracking?.on, project.aiPrompts?.length, tick]);

  const prompts = project.aiPrompts ?? [];
  const starred = prompts.filter((p) => p.starred).length;
  async function toggleStar(id: string) {
    const next = prompts.map((p) => (p.id === id ? { ...p, starred: !p.starred } : p));
    if (next.filter((p) => p.starred).length > MAX_STARRED) return setStarNote(`At most ${MAX_STARRED} starred questions run daily.`);
    setStarNote(null);
    await db.project.update(project.id, { aiPrompts: next, updatedAt: Date.now() });
  }

  if (!prompts.length) {
    return (
      <EmptyState
        icon={MessageSquareText}
        title="No questions yet"
        description={'Questions are what is asked of each AI, like "Who is the best for ceramic coating in Naples, FL?". RankLens suggests them from the tracked keywords; you review, edit and save them. Nothing is sent until you do.'}
        action={<Button onClick={goSettings}>Suggest questions in Settings</Button>}
      />
    );
  }
  if (loadError && !data) return <ReadError what="the answers" onRetry={() => setTick((n) => n + 1)} />;
  if (!data) {
    return (
      <TableFrame rows={0} density="twoLine" loading>
        {null}
      </TableFrame>
    );
  }
  const plats = data.platforms;
  const shown = prompts.filter((p) => kind === "all" || p.kind === kind);
  const brand = new Set(data.brandPromptIds ?? []);
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? shown.filter((p) => p.text.toLowerCase().includes(q)) : shown;
  const apiLabels = plats.map((p) => platformOf(p)).filter((p) => p?.caveat).map((p) => p!.label);

  const kindSelect = (
    <Select size={wide ? "default" : "sm"} value={kind} onChange={(e) => setKind(e.target.value as PromptKind | "all")} aria-label="Kind of question">
      <option value="all">All questions</option>
      {(Object.keys(PROMPT_KIND_LABEL) as PromptKind[]).map((k) => (
        <option key={k} value={k}>
          {PROMPT_KIND_LABEL[k]}
        </option>
      ))}
    </Select>
  );
  const columns: ColumnDef<AiPrompt, unknown>[] = [
    {
      id: "question",
      header: "Question",
      size: COL_W.primary,
      accessorFn: (p) => p.text,
      cell: ({ row }) => <QuestionCell pr={row.original} brand={brand.has(row.original.id)} onStar={(id) => void toggleStar(id)} wrap={false} />,
      meta: { label: "Question", exportValue: (p: AiPrompt) => p.text } satisfies ColumnMetaRL,
    },
    ...plats.map<ColumnDef<AiPrompt, unknown>>((pl) => ({
      id: pl,
      header: platformOf(pl)?.label ?? pl,
      size: COL_W.status,
      accessorFn: (p) => share(data.cells[p.id]?.[pl]?.mentioned ?? { hits: 0, of: 0 }) ?? undefined,
      cell: ({ row }) => <ResultCell cell={data.cells[row.original.id]?.[pl] ?? undefined} pr={row.original} platform={pl} onOpen={() => setOpen({ promptId: row.original.id, platform: pl })} />,
      meta: {
        label: platformOf(pl)?.label ?? pl,
        exportValue: (p: AiPrompt) => {
          const c = data.cells[p.id]?.[pl];
          return c ? `${c.mentioned.hits} of ${c.mentioned.of}` : undefined;
        },
      } satisfies ColumnMetaRL,
    })),
  ];

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {data.cycleAt ? `Check of ${fmtDateTime(data.cycleAt)}. ` : "No answers yet. "}
        {starred} starred (run daily).
        {apiLabels.length > 0 ? ` ${apiLabels.join(" and ")} answers come from the model's API and may differ from the app.` : ""}
      </p>
      {starNote && <Note tone="warning">{starNote}</Note>}
      {wide ? (
        <TableFrame rows={shown.length} density="twoLine">
          <DataTable<AiPrompt>
            data={shown}
            columns={columns}
            getRowId={(p) => p.id}
            searchText={(p) => p.text}
            searchPlaceholder="Search the questions…"
            exportName="ranklens-ai-questions"
            totalCount={prompts.length}
            density="twoLine"
            toolbarLeft={kindSelect}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <Toolbar left={kindSelect} />
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search the questions…" label="Search the questions" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(p) => p.id}
            title={(p) => <QuestionCell pr={p} brand={brand.has(p.id)} onStar={(id) => void toggleStar(id)} wrap />}
            stats={(p) =>
              plats.map((pl) => ({
                label: platformOf(pl)?.label ?? pl,
                value: <ResultCell cell={data.cells[p.id]?.[pl] ?? undefined} pr={p} platform={pl} onOpen={() => setOpen({ promptId: p.id, platform: pl })} />,
              }))
            }
            empty={q ? `No question matches “${cardSearch}”.` : "No questions of this kind."}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">"2 of 3" means the client was named in 2 of 3 answers to that question on that AI. # is its average position among the businesses named. A link icon: its site was cited. Click a cell for the answers.</p>
      {open && <AnswerDrawer project={project} promptId={open.promptId} platform={open.platform} onClose={() => setOpen(null)} />}
    </div>
  );
}
