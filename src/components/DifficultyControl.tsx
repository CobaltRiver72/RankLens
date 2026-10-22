// "Get difficulty": the button that reads keyword difficulty (0–100) for a list of keywords, with the price first and a second click (docs/DESIGN-SYSTEM.md §7.3),
// and the Difficulty cell. PAID (DataForSEO Labs or Ahrefs, the owner picks), never on a schedule. A number read in the last 30 days is reused. The server's
// daily spend ceiling and the spend ledger apply (server/keywordDifficulty.mjs).

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import type { ColumnMetaRL } from "@/components/DataTable";
import { COL_W } from "@/lib/ui/sizes";
import { difficultyPlan, difficultyPull, type DifficultyPlan } from "@/lib/difficulty/client";
import { DIFFICULTY_SOURCES, SOURCE_NAME, difficultyWord, keyOf, type DifficultySource, type StoredDifficulty } from "@/lib/difficulty/difficulty";
import { useAppState } from "@/store/appState";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

/** The most keywords one press asks for (the server takes up to 5,000). */
export const DIFFICULTY_MAX_ASK = 1000;

/** The price is on the button: on a phone it wraps inside the button instead of pushing the page sideways. */
const WRAP = "h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-left";
const TONE = { easy: "good", medium: "warning", hard: "bad" } as const;

/** Each source's numbers for one keyword, side by side ("DataForSEO 34 medium · Ahrefs 41 medium"); "—" when neither has read it. */
export function DifficultyBoth({ keyword, bySource }: { keyword: string; bySource: Record<DifficultySource, ReadonlyMap<string, StoredDifficulty>> }) {
  const k = keyOf(keyword);
  const got = DIFFICULTY_SOURCES.map((s) => [s, bySource[s].get(k)] as const).filter(([, v]) => !!v);
  if (!got.length) return <DifficultyCell stored={undefined} />;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {got.map(([s, v]) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{SOURCE_NAME[s]}</span>
          <DifficultyCell stored={v} />
        </span>
      ))}
    </span>
  );
}

/** "34" with its word ("medium") beside it; the source and the day it was read are in the title. */
export function DifficultyCell({ stored }: { stored: StoredDifficulty | undefined }) {
  if (!stored || stored.difficulty == null) return <span className="text-muted-foreground" title={stored ? `${SOURCE_NAME[stored.source]} has no number for this keyword (${fmtDate(stored.readAt)})` : "Not read yet"}>—</span>;
  const w = difficultyWord(stored.difficulty)!;
  return (
    <span className="inline-flex items-center justify-end gap-1.5" title={`${SOURCE_NAME[stored.source]}, read ${fmtDate(stored.readAt)}. 0–29 easy, 30–59 medium, 60–100 hard.`}>
      <span className="font-medium tabular-nums">{stored.difficulty}</span>
      <Chip variant={TONE[w]}>{w}</Chip>
    </span>
  );
}

/**
 * Get difficulty for `keywords` (the first 1,000). The source is the owner's pick, remembered per screen. The price is looked up when the control appears
 * (and when the keywords or the source change), never on the click.
 */
export function DifficultyControl({ projectId, keywords, available, onDone, className }: { projectId: string | null; keywords: readonly string[]; available: Record<DifficultySource, boolean> | null; onDone: () => void; className?: string }) {
  const { filters, setFilter } = useAppState();
  const saved = (filters.difficulty as { source?: string } | undefined)?.source;
  const pick = (DIFFICULTY_SOURCES as readonly string[]).includes(saved ?? "") ? (saved as DifficultySource) : null;
  // The owner's pick; else the first source this server has a key for (DataForSEO first).
  const source: DifficultySource = pick ?? (available && !available.dataforseo && available.ahrefs ? "ahrefs" : "dataforseo");
  const asked = React.useMemo(() => keywords.slice(0, DIFFICULTY_MAX_ASK), [keywords]);
  const key = `${projectId}|${source}|${asked.length}|${asked[0] ?? ""}|${asked[asked.length - 1] ?? ""}`;
  const [plan, setPlan] = React.useState<{ key: string; plan: DifficultyPlan | null; forced: DifficultyPlan | null; error: string } | null>(null);
  const [ver, setVer] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ tone: "good" | "warning" | "bad"; text: string } | null>(null);
  React.useEffect(() => {
    if (!projectId || !asked.length) return setPlan(null);
    let live = true;
    // Every keyword already has a number: the price of reading them all again is looked up too, for "Read again".
    difficultyPlan(projectId, asked, source)
      .then(async (p) => ({ p, forced: p.due === 0 ? await difficultyPlan(projectId, asked, source, true) : null }))
      .then(
        ({ p, forced }) => live && setPlan({ key, plan: p, forced, error: "" }),
        (e) => live && setPlan({ key, plan: null, forced: null, error: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ver]);
  const fresh = plan?.key === key ? plan : null;
  const usable = available ? available[source] : true;
  const run = async (again: boolean) => {
    if (!projectId) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await difficultyPull(projectId, asked, source, again);
      setResult(
        r.stopped
          ? { tone: "warning", text: `Read ${fmtInt(r.read ?? 0)}; stopped: ${r.stopped}${r.left ? ` (${fmtInt(r.left)} left)` : ""}.` }
          : { tone: "good", text: `Read ${fmtInt(r.read ?? 0)} keyword${r.read === 1 ? "" : "s"} from ${SOURCE_NAME[source]}${r.withNumber != null && r.withNumber < (r.read ?? 0) ? `; ${fmtInt((r.read ?? 0) - r.withNumber)} had no number` : ""}.` },
      );
      setVer((v) => v + 1);
      onDone();
    } catch (e) {
      setResult({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  if (!projectId || !asked.length) return null;
  const due = fresh?.plan?.due ?? 0;
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          size="default"
          label="Difficulty source"
          value={source}
          onChange={(s) => setFilter("difficulty", { source: s })}
          options={DIFFICULTY_SOURCES.map((s) => ({ value: s, label: SOURCE_NAME[s], disabled: available ? !available[s] : false, title: available && !available[s] ? `No ${SOURCE_NAME[s]} key is saved on the server (Imports → Keys and tokens → API connections)` : undefined }))}
        />
        {!fresh ? (
          <ConfirmCost label="Get difficulty" cost="working out the cost…" disabled className={WRAP} onConfirm={() => run(false)} />
        ) : due > 0 ? (
          <ConfirmCost label="Get difficulty" cost={fresh.plan?.estimate.label} disabled={!usable || busy || !fresh.plan} busy={busy} className={WRAP} onConfirm={() => run(false)} title={`Reads ${fmtInt(due)} keyword${due === 1 ? "" : "s"}; the price is shown first and nothing runs on a schedule`} />
        ) : (
          <ConfirmCost label="Read again" variant="outline" cost={fresh.forced?.estimate.label} disabled={!usable || busy} busy={busy} className={WRAP} onConfirm={() => run(true)} title="Every keyword has a number from the last 30 days" />
        )}
        <span className="text-xs text-muted-foreground">
          {fresh?.plan
            ? due > 0
              ? `${fmtInt(due)} of ${fmtInt(asked.length)} to read${fresh.plan.reused ? `, ${fmtInt(fresh.plan.reused)} already read in the last 30 days` : ""}`
              : `All ${fmtInt(asked.length)} have a number from the last 30 days`
            : ""}
          {keywords.length > asked.length ? ` · the first ${fmtInt(asked.length)} of ${fmtInt(keywords.length)}` : ""}
        </span>
      </div>
      {plan?.key === key && plan.error && <p className="mt-1 text-xs text-bad">{plan.error}</p>}
      {!usable && <p className="mt-1 text-xs text-muted-foreground">No {SOURCE_NAME[source]} key is saved on the server: add it in Imports → Keys and tokens → API connections, or pick the other source.</p>}
      {result && (
        <div className="mt-2">
          <Note tone={result.tone}>{result.text}</Note>
        </div>
      )}
    </div>
  );
}

/** The Difficulty column of a keyword table: a number 0–100 with its word, sortable (no number sorts last), empty until it is read. */
/**
 * The Difficulty columns: one per source that has read any keyword (DataForSEO and Ahrefs measure differently, so they are never merged), or a
 * single empty "Difficulty" column before anything is read.
 */
export function difficultyColumns<T>(keywordOf: (row: T) => string, bySource: Record<DifficultySource, ReadonlyMap<string, StoredDifficulty>>): ColumnDef<T, unknown>[] {
  const used = DIFFICULTY_SOURCES.filter((s) => bySource[s].size > 0);
  if (!used.length) return [difficultyColumn(keywordOf, bySource.dataforseo)];
  return used.map((s) => ({
    ...difficultyColumn(keywordOf, bySource[s]),
    // The first DataForSEO column keeps the old id, so a saved sort or hidden column still applies.
    id: s === "dataforseo" ? "difficulty" : `difficulty-${s}`,
    header: `KD · ${SOURCE_NAME[s]}`,
    meta: { label: `Difficulty (0–100) · ${SOURCE_NAME[s]}`, align: "right", exportValue: (r: T) => bySource[s].get(keyOf(keywordOf(r)))?.difficulty ?? undefined } satisfies ColumnMetaRL,
  }));
}

export function difficultyColumn<T>(keywordOf: (row: T) => string, stored: ReadonlyMap<string, StoredDifficulty>): ColumnDef<T, unknown> {
  const of = (r: T) => stored.get(keyOf(keywordOf(r)));
  return {
    id: "difficulty",
    header: "Difficulty",
    size: COL_W.number,
    accessorFn: (r) => of(r)?.difficulty ?? -1,
    cell: ({ row }) => <DifficultyCell stored={of(row.original)} />,
    meta: { label: "Difficulty (0–100)", align: "right", exportValue: (r: T) => of(r)?.difficulty ?? undefined } satisfies ColumnMetaRL,
  };
}
