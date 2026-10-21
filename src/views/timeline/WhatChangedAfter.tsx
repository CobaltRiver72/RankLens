// ---------------------------------------------------------------------------
// "What changed after" (docs/PROMPT-TIMELINE-NOTES.md): one note or change, keyword by keyword. For each keyword in its scope (a page note: the
// keywords the page ranks for; a site note: the tracked keywords; a note naming keywords: those) where Google had it before → after (computer
// and phone apart), Maps, Search Console's position, clicks and impressions: the 28 days before against the first 28, 56 or 90 days after, with
// "too soon" and "too few to tell" said in words, the other changes near the day listed beside it, and a CSV of the table. The same windows and
// words as the Change Log's "Result so far" (src/lib/work/beforeAfter.ts). Correlation, never proof. Read from /api/learn/keyword-outcome.
// Free; nothing here changes anything.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Download, ListChecks, Loader2 } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { downloadCsv, type CsvColumn } from "@/lib/export";
import { learnKeywordOutcome, type KeywordOutcomeOut } from "@/lib/timeline/client";
import { SOURCE_LABEL, type NoteScope, type EventSource } from "@/lib/timeline/events";
import { AFTER_WINDOWS, BEFORE_DAYS, CLICKS_VERDICT_TEXT, VERDICT_TEXT, WINDOW_NOTE, countChangeText, countMoveText, posChangeText, posMoveText, rowVerdict, spanOf, stateText, type CountWin, type Device, type KeywordRow, type PosWin, type Verdict } from "@/lib/work/beforeAfter";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { ChangeLeads } from "@/views/ga4/ChangeLeads";

const TONE: Record<Verdict, string> = { improved: "text-good", declined: "text-bad", flat: "text-muted-foreground", "too-soon": "text-muted-foreground", "too-few": "text-muted-foreground", "no-readings": "text-muted-foreground" };
/** The verdict in a table cell: short (the full words are in the cell's tooltip and the cards). */
const SHORT: Record<Verdict, string> = { improved: "Better", declined: "Worse", flat: "No clear change", "too-soon": "Too soon", "too-few": "Too few to tell", "no-readings": "Nothing stored" };
const pathOf = (u: string) => u.replace(/^https?:\/\/(www\.)?[^/]+/, "") || "/";

/** The words for what a note is about. */
function scopeWords(s: NoteScope): string {
  if (s.kind === "site") return "The whole client: every keyword it tracks.";
  if (s.kind === "page") return `The page ${pathOf(s.value)}: the keywords it is meant to win and the ones Search Console says it ranks for.`;
  if (s.kind === "keyword") return `The keyword "${s.value}".`;
  return `The ${s.values.length} keywords the note names.`;
}

interface Cell {
  top: string;
  sub: string;
  verdict: Verdict;
  title: string;
}

function posCell(w: PosWin | undefined, maps = false): Cell | null {
  if (!w) return null;
  const move = posMoveText(w);
  const sub = w.state === "too-soon" ? "" : w.verdict === "too-few" ? "too few readings" : w.state === "so-far" ? `${move ? `${move}, ` : ""}so far` : move;
  const control = w.controlChange != null ? ` The untouched keywords moved ${w.controlChange > 0 ? "+" : ""}${w.controlChange}, so beyond them ${w.adjusted! > 0 ? "+" : ""}${w.adjusted}.` : w.change != null ? " No untouched keywords to compare with, so this includes anything else that moved." : "";
  return { top: posChangeText(w, maps), sub, verdict: w.verdict, title: `${VERDICT_TEXT[w.verdict]}. ${stateText(w.days, w.elapsed, w.state)}; ${w.before.n} readings before${w.after ? `, ${w.after.n} after` : ""}.${control}` };
}
function countCell(w: CountWin | undefined, clicks: boolean): Cell | null {
  if (!w) return null;
  const move = countMoveText(w);
  const verdict = clicks ? w.verdict : w.state === "too-soon" ? "too-soon" : "flat";
  const sub = w.state === "too-soon" ? "" : w.historyShort ? "not enough history before" : clicks && w.verdict === "too-few" ? "too few clicks" : w.state === "so-far" ? `${move ? `${move}, ` : ""}so far` : move;
  return { top: countChangeText(w), sub, verdict, title: `${clicks ? CLICKS_VERDICT_TEXT[w.verdict] : "Impressions"}. ${stateText(w.days, w.elapsed, w.state)}; ${w.before.total} before (${w.before.days} days), ${w.after?.total ?? 0} after (${w.after?.days ?? 0} days): the daily average is compared, Search Console read to its last settled day. Not adjusted for the rest of the site.` };
}

function CellView({ c }: { c: Cell | null }) {
  if (!c) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0" title={c.title}>
      <div className="truncate tabular-nums">{c.top}</div>
      {c.sub && <div className={cn("truncate text-[11px]", TONE[c.verdict])}>{c.sub}</div>}
    </div>
  );
}

const googleOf = (r: KeywordRow, dev: Device) => r.google.find((g) => g.device === dev)?.windows;

interface Line {
  r: KeywordRow;
  i: number;
  verdict: Verdict;
  basis: string | null;
}

function csvColumns(days: number): CsvColumn<Line>[] {
  const pos = (get: (r: KeywordRow) => PosWin[] | null | undefined, part: "before" | "after" | "change"): ((l: Line) => unknown) => (l) => {
    const w = get(l.r)?.[l.i];
    if (!w) return "";
    return part === "change" ? w.adjusted ?? w.change ?? "" : (w[part]?.value ?? "");
  };
  const cnt = (get: (r: KeywordRow) => CountWin[] | null | undefined, part: "before" | "after" | "pct"): ((l: Line) => unknown) => (l) => {
    const w = get(l.r)?.[l.i];
    if (!w) return "";
    return part === "pct" ? (w.changePct ?? "") : (w[part]?.total ?? "");
  };
  return [
    { key: "keyword", label: "Keyword", value: (l) => l.r.keyword },
    { key: "page", label: "Page", value: (l) => l.r.page ?? "" },
    { key: "source", label: "Where it came from", value: (l) => l.r.source },
    { key: "window", label: "Window", value: () => `${BEFORE_DAYS} days before vs ${days} days after` },
    { key: "gc_b", label: "Google computer before", value: pos((r) => googleOf(r, "desktop"), "before") },
    { key: "gc_a", label: "Google computer after", value: pos((r) => googleOf(r, "desktop"), "after") },
    { key: "gc_c", label: "Google computer change (beyond untouched keywords, positions; negative is up)", value: pos((r) => googleOf(r, "desktop"), "change") },
    { key: "gp_b", label: "Google phone before", value: pos((r) => googleOf(r, "mobile"), "before") },
    { key: "gp_a", label: "Google phone after", value: pos((r) => googleOf(r, "mobile"), "after") },
    { key: "gp_c", label: "Google phone change", value: pos((r) => googleOf(r, "mobile"), "change") },
    { key: "m_b", label: "Maps before", value: pos((r) => r.maps, "before") },
    { key: "m_a", label: "Maps after", value: pos((r) => r.maps, "after") },
    { key: "m_c", label: "Maps change", value: pos((r) => r.maps, "change") },
    { key: "s_b", label: "Search Console position before", value: pos((r) => r.gscPosition, "before") },
    { key: "s_a", label: "Search Console position after", value: pos((r) => r.gscPosition, "after") },
    { key: "s_c", label: "Search Console position change", value: pos((r) => r.gscPosition, "change") },
    { key: "c_b", label: "Clicks before (28 days)", value: cnt((r) => r.clicks, "before") },
    { key: "c_a", label: `Clicks after (${days} days)`, value: cnt((r) => r.clicks, "after") },
    { key: "c_p", label: "Clicks change, % a day", value: cnt((r) => r.clicks, "pct") },
    { key: "i_b", label: "Impressions before (28 days)", value: cnt((r) => r.impressions, "before") },
    { key: "i_a", label: `Impressions after (${days} days)`, value: cnt((r) => r.impressions, "after") },
    { key: "i_p", label: "Impressions change, % a day", value: cnt((r) => r.impressions, "pct") },
    { key: "verdict", label: "Result", value: (l) => VERDICT_TEXT[l.verdict] },
    { key: "basis", label: "Judged on", value: (l) => l.basis ?? "" },
  ];
}

export interface Choice {
  /** An event, note or change id the server resolves. */
  event: string;
  label: string;
  day: string;
  kind?: string;
  /** What to read when the id is not a timeline event (a Log entry's chart scope and day). */
  scope?: NoteScope;
}

/** The sheet. `choices`: the notes of the day that was clicked (one: it opens straight; several: pick one at the top). */
export function WhatChangedAfterSheet({ projectId, open, onOpenChange, choices }: { projectId: string; open: boolean; onOpenChange: (o: boolean) => void; choices: Choice[] }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="w-full sm:max-w-6xl" aria-describedby={undefined}>
        {open && choices.length > 0 && <Body projectId={projectId} choices={choices} />}
      </SheetContent>
    </Sheet>
  );
}

function Body({ projectId, choices }: { projectId: string; choices: Choice[] }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [pick, setPick] = React.useState(0);
  const [wi, setWi] = React.useState(0);
  const [data, setData] = React.useState<KeywordOutcomeOut | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const choice = choices[Math.min(pick, choices.length - 1)];
  React.useEffect(() => {
    let off = false;
    setData(null);
    setError(null);
    learnKeywordOutcome(projectId, { event: choice.event, day: choice.day, scope: choice.scope }).then(
      (d) => !off && setData(d),
      (e) => !off && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      off = true;
    };
  }, [projectId, choice.event, choice.day]);

  const days = AFTER_WINDOWS[wi];
  const lines: Line[] = React.useMemo(() => (data?.rows ?? []).map((r) => ({ r, i: wi, ...rowVerdict(r, wi) })), [data, wi]);
  const span = data ? spanOf(data.day, data.today, days) : null;
  const sum = data?.summary[wi];

  const columns = React.useMemo<ColumnDef<Line, unknown>[]>(() => {
    const posCol = (id: string, header: string, get: (r: KeywordRow) => PosWin[] | null | undefined, maps = false): ColumnDef<Line, unknown> => ({
      id,
      header,
      size: 104,
      enableSorting: false,
      meta: { label: header, exportSkip: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <CellView c={posCell(get(row.original.r)?.[row.original.i], maps)} />,
    });
    return [
      {
        id: "keyword",
        header: "Keyword",
        size: 210,
        accessorFn: (l) => l.r.keyword,
        meta: { label: "Keyword", sticky: true, exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const { r } = row.original;
          return (
            <div className="min-w-0" title={r.keyword}>
              <div className="truncate font-medium">{r.keyword}</div>
              <div className="truncate text-[11px] text-muted-foreground">{r.source === "search-console" ? "from Search Console" : r.source === "named" ? "named in the note" : r.page ? pathOf(r.page) : "tracked"}</div>
            </div>
          );
        },
      },
      posCol("gc", "Google, computer", (r) => googleOf(r, "desktop")),
      posCol("gp", "Google, phone", (r) => googleOf(r, "mobile")),
      posCol("maps", "Maps", (r) => r.maps, true),
      posCol("gsc", "Search Console position", (r) => r.gscPosition),
      { id: "clicks", header: "Clicks", size: 96, enableSorting: false, meta: { label: "Clicks", exportSkip: true } satisfies ColumnMetaRL, cell: ({ row }) => <CellView c={countCell(row.original.r.clicks?.[row.original.i], true)} /> },
      { id: "impr", header: "Impressions", size: 96, enableSorting: false, meta: { label: "Impressions", exportSkip: true } satisfies ColumnMetaRL, cell: ({ row }) => <CellView c={countCell(row.original.r.impressions?.[row.original.i], false)} /> },
      {
        id: "result",
        header: "Result",
        size: 150,
        accessorFn: (l) => ["improved", "declined", "flat", "too-few", "too-soon", "no-readings"].indexOf(l.verdict),
        meta: { label: "Result", exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => (
          <div className="min-w-0" title={row.original.basis ? `Judged on ${row.original.basis}` : undefined}>
            <div className={cn("truncate", TONE[row.original.verdict])} title={VERDICT_TEXT[row.original.verdict]}>{SHORT[row.original.verdict]}</div>
            {row.original.basis && <div className="truncate text-[11px] text-muted-foreground">{row.original.basis}</div>}
          </div>
        ),
      },
    ];
  }, []);

  const csv = () => {
    if (!data) return;
    downloadCsv(`what-changed-after-${data.day}-${days}d`, csvColumns(days), lines);
  };

  const ev = data?.event;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b p-4 pr-12">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">What changed after</span>
          {ev && <Chip variant="neutral">{SOURCE_LABEL[ev.source as EventSource] ?? ev.source}</Chip>}
          <span>{fmtDate(choice.day)}</span>
        </div>
        <DialogPrimitive.Title className="mt-1 break-words text-base font-semibold leading-tight">{ev?.title ?? choice.label}</DialogPrimitive.Title>
        {ev?.detail && <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{ev.detail}</p>}
        {choices.length > 1 && (
          <div className="mt-2">
            <Select aria-label="Which note on this day" value={String(pick)} onChange={(e) => setPick(Number(e.target.value))} className="max-w-full">
              {choices.map((c, i) => (
                <option key={c.event} value={i}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>
        )}
        {data && <p className="mt-2 text-xs text-muted-foreground">{scopeWords(data.scope)}</p>}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto scrollbar-thin p-4">
        {error && <Note tone="bad">{error}</Note>}
        {!data && !error && (
          <div className="flex items-center justify-center py-10" role="status" aria-label="Reading">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
        {data && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented size="sm" options={AFTER_WINDOWS.map((d, i) => ({ value: String(i), label: `${d} days after` }))} value={String(wi)} onChange={(v) => setWi(Number(v))} label={`Days after the change, against the ${BEFORE_DAYS} days before`} />
              {span && <span className="text-xs text-muted-foreground">{stateText(days, span.elapsed, span.state)}; against the {BEFORE_DAYS} days before</span>}
              <span className="flex-1" />
              <Button size="sm" variant="outline" onClick={csv} disabled={!lines.length}>
                <Download aria-hidden /> CSV
              </Button>
            </div>
            {sum && (
              <div className="flex flex-wrap items-center gap-2" aria-label="How the keywords did">
                <span className="text-sm">{sum.keywords} keyword{sum.keywords === 1 ? "" : "s"}:</span>
                {sum.improved > 0 && <Chip variant="good">{sum.improved} better</Chip>}
                {sum.declined > 0 && <Chip variant="bad">{sum.declined} worse</Chip>}
                {sum.flat > 0 && <Chip variant="neutral">{sum.flat} no clear change</Chip>}
                {sum.tooSoon > 0 && <Chip variant="neutral">{sum.tooSoon} too soon</Chip>}
                {sum.tooFew > 0 && <Chip variant="neutral">{sum.tooFew} too few readings</Chip>}
                {sum.noReadings > 0 && <Chip variant="neutral">{sum.noReadings} nothing stored</Chip>}
              </div>
            )}
            {data.notes.map((n) => (
              <Note key={n} tone="info">
                {n}
              </Note>
            ))}
            {/* Visits and leads from Google on the changed page or the whole site; a keyword note has no page of its own to read. */}
            {(data.scope.kind === "site" || data.scope.kind === "page") && <ChangeLeads projectId={projectId} day={data.day} pageUrl={data.scope.kind === "page" ? data.scope.value : undefined} />}
            {wide ? (
              <TableFrame rows={lines.length} density="twoLine" empty={{ title: "Nothing to compare", description: "No keywords are in this note's scope yet.", icon: ListChecks }}>
                <DataTable data={lines} columns={columns} density="twoLine" getRowId={(l) => l.r.keyword} searchText={(l) => l.r.keyword} searchPlaceholder="Search the keywords…" search={search} onSearchChange={setSearch} />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={lines}
                getId={(l) => l.r.keyword}
                title={(l) => (
                  <div className="min-w-0">
                    <div className="text-sm font-medium [overflow-wrap:anywhere]">{l.r.keyword}</div>
                    <div className={cn("text-xs", TONE[l.verdict])}>{VERDICT_TEXT[l.verdict]}</div>
                  </div>
                )}
                stats={(l) => {
                  const cs = (c: Cell | null) => (c ? <span className="tabular-nums">{c.top}{c.sub ? <span className="block text-[11px] text-muted-foreground">{c.sub}</span> : null}</span> : null);
                  return [
                    { label: "Google, computer", value: cs(posCell(googleOf(l.r, "desktop")?.[l.i])) },
                    { label: "Google, phone", value: cs(posCell(googleOf(l.r, "mobile")?.[l.i])) },
                    { label: "Maps", value: cs(posCell(l.r.maps?.[l.i], true)) },
                    { label: "Search Console position", value: cs(posCell(l.r.gscPosition?.[l.i])) },
                    { label: "Clicks", value: cs(countCell(l.r.clicks?.[l.i], true)) },
                    { label: "Impressions", value: cs(countCell(l.r.impressions?.[l.i], false)) },
                  ];
                }}
                empty="No keywords are in this note's scope yet."
              />
            )}
            {data.truncated > 0 && <p className="text-xs text-muted-foreground">The first 60 keywords are shown; {data.truncated} more are in the scope.</p>}
            <section className="space-y-1 text-sm">
              <h3 className="text-sm font-semibold">The comparison</h3>
              <p className="text-muted-foreground">
                {data.control.why ? `No control for Google ranks: ${data.control.why}.` : `Google ranks are judged against ${data.control.keywords} tracked keyword${data.control.keywords === 1 ? "" : "s"} nobody changed near this day: a ranking that rose with the rest did not "work".`} Maps, Search Console and the counts are not adjusted for the rest of the client.
              </p>
            </section>
            {data.overlaps.length > 0 && (
              <section className="space-y-1 text-sm">
                <h3 className="text-sm font-semibold">Also near this day (indicative, not proof)</h3>
                <ul className="space-y-1 text-muted-foreground">
                  {data.overlaps.slice(0, 12).map((e) => (
                    <li key={e.id} className="[overflow-wrap:anywhere]">
                      {fmtDate(e.day)} · {SOURCE_LABEL[e.source]}: {e.title}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <p className="text-xs text-muted-foreground">{WINDOW_NOTE}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** A button-sized link text for lists: opens the sheet for one event, note or change id. */
export function WhatChangedAfterButton({ projectId, event, label, day, scope, size = "sm" }: { projectId: string; event: string; label: string; day: string; scope?: NoteScope; size?: "sm" | "xs" }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size={size} variant="outline" onClick={() => setOpen(true)} title="Each keyword's position, clicks and impressions before and after">
        What changed after →
      </Button>
      <WhatChangedAfterSheet projectId={projectId} open={open} onOpenChange={setOpen} choices={[{ event, label, day, scope }]} />
    </>
  );
}
