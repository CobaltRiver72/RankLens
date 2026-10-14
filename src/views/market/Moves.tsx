// 5. Next moves: ranked by gain ÷ cost (the data's `score`), each with the markets and places it helps, the effort and the real cost, and
// the evidence. Gain says ESTIMATE until RankLens has enough measured changes of that kind; then it says it is RankLens's own evidence.
//
// A DataTable in a TableFrame (PhoneCards below 1100px). A row opens a side sheet with everything about the move: why, the markets and places
// it helps, the evidence and the action; the action is also on the row.
//
// Actions use what the app already has: "Add to Work Plan" writes a work item (local, free); "Queue citations" opens AI Visibility → Sources;
// "Ask LinkMap" opens Link Plan; "Switch on" opens the screen with the estimate and the confirm. Market adds no way to spend.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ListChecks } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { addWork } from "@/lib/work/store";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import type { CoverageRow, MarketOverview, Move } from "@/lib/market/types";
import { PLACE_LABEL, marketById, marketTitle } from "./format";
import type { MarketNav } from "./nav";

type SwitchKind = NonNullable<CoverageRow["switch"]>["kind"];

const EFFORT: Record<Move["effort"], string> = { low: "Low", medium: "Medium", high: "High" };
const EFFORT_ORDER: Record<Move["effort"], number> = { low: 0, medium: 1, high: 2 };

/** The work kind a move becomes when it is added to the Work Plan (lib/work/types.ts WORK_KINDS). */
const WORK_KIND: Partial<Record<Move["action"]["kind"], string>> = { fixIssue: "internal-links", workItem: "canonical", answerReviews: "gmb-reviews" };

interface MoveRow {
  move: Move;
  rank: number;
}

/** The cost as one short line, and what it costs in kind under it ("$12" over "about 2 hours of the web team"). */
function costParts(m: Move): { main: string; note: string | null } {
  if (m.costUsd != null) return { main: fmtMoney(m.costUsd), note: m.costNote };
  return { main: m.costNote ?? "Not priced yet", note: null };
}

/** A bundle of low-value fixes ("small fixes (4)") names what is in it. */
const bundled = (m: Move): string[] => (m.group === "small" ? (m.items ?? []) : []);

/** "3 markets", or "Site-wide" when the fix touches no market's own page. */
const helpsText = (m: Move): string => (m.markets.length === 0 ? "Site-wide" : `${m.markets.length} market${m.markets.length === 1 ? "" : "s"}`);
const basisText = (m: Move): string => (m.gain.basis === "estimate" ? "An estimate" : "From your own results");

function AddToWorkPlan({ move, project, sample }: { move: Move; project: Project | null; sample: boolean }) {
  const key = `market:${move.id}`;
  const projectId = project?.id ?? null;
  const planned = useLiveQuery(
    async () => (projectId ? !!(await db.workItem.where("projectId").equals(projectId).filter((w) => w.dedupeKey === key).first()) : false),
    [projectId, key],
  );
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  async function add() {
    if (!projectId || planned) return;
    setBusy(true);
    setFailed(false);
    try {
      await addWork({
        projectId,
        kind: WORK_KIND[move.action.kind] ?? "audit",
        title: move.title,
        notes: `${move.why}. From the Market page.`,
        evidence: move.evidence.join("; ") || undefined,
        dedupeKey: key,
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="xs" variant={planned ? "ghost" : "outline"} disabled={sample || !projectId || !!planned || busy} onClick={() => void add()} title={sample ? "Sample data: nothing is written" : undefined}>
        {planned ? (
          <>
            <Check aria-hidden /> In Work Plan
          </>
        ) : (
          "Add to Work Plan"
        )}
      </Button>
      {failed && <span className="text-xs text-bad">Couldn't add it. Try again.</span>}
    </>
  );
}

function Actions({ move, data, project, sample, nav }: { move: Move; data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const a = move.action;
  if (a.kind === "workItem" || a.kind === "fixIssue") return <AddToWorkPlan move={move} project={project} sample={sample} />;
  if (a.kind === "queueCitations")
    return (
      <Button size="xs" variant="outline" onClick={nav.toAiSources}>
        Queue citations
      </Button>
    );
  if (a.kind === "askLinkMap")
    return (
      <Button size="xs" variant="outline" onClick={nav.toLinkPlan}>
        Ask LinkMap
      </Button>
    );
  if (a.kind === "answerReviews")
    return (
      <Button size="xs" variant="outline" onClick={() => nav.toCompetitors("profiles")}>
        Answer reviews
      </Button>
    );
  // switchOn: one button per switch named in the target, labelled like the Coverage strip.
  const kinds = (a.target ?? "").split(",").map((k) => k.trim()).filter(Boolean) as SwitchKind[];
  return (
    <>
      {kinds.map((k) => {
        const row = data.coverage.find((c) => c.switch?.kind === k);
        return (
          <Button key={k} size="xs" variant="outline" onClick={() => nav.openSwitch(k)}>
            {row?.switch?.label ?? "Switch on"}
          </Button>
        );
      })}
    </>
  );
}

function names(move: Move, data: MarketOverview): string[] {
  return move.markets.map((id) => {
    const m = marketById(data, id);
    return m ? marketTitle(m) : id;
  });
}

/** The move's title, with its reason under it. */
function MoveCell({ move, wrap }: { move: Move; wrap: boolean }) {
  return (
    <span className="block min-w-0" title={move.why}>
      <span className={wrap ? "block text-sm font-medium" : "block truncate text-sm font-medium"}>{move.title}</span>
      <span className={wrap ? "block text-xs text-muted-foreground" : "block truncate text-xs text-muted-foreground"}>{move.why}</span>
    </span>
  );
}

function makeColumns(): ColumnDef<MoveRow, unknown>[] {
  return [
    {
      id: "rank",
      header: "Rank",
      size: COL_W.narrow,
      accessorFn: (r) => r.rank,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.rank}</span>,
      meta: { label: "Rank", exportValue: (r: MoveRow) => r.rank } satisfies ColumnMetaRL,
    },
    {
      id: "move",
      header: "Move",
      size: COL_W.primary,
      accessorFn: (r) => r.move.title,
      cell: ({ row }) => <MoveCell move={row.original.move} wrap={false} />,
      meta: { label: "Move", exportValue: (r: MoveRow) => `${r.move.title}: ${r.move.why}` } satisfies ColumnMetaRL,
    },
    {
      id: "gain",
      header: "Helps",
      size: COL_W.status,
      accessorFn: (r) => r.move.gain.value,
      cell: ({ row }) => (
        <span className="block min-w-0" title={row.original.move.gain.note}>
          <span className="block truncate text-sm">{helpsText(row.original.move)}</span>
          <span className="block truncate text-xs text-muted-foreground">{basisText(row.original.move)}</span>
        </span>
      ),
      meta: { label: "Helps (expected gain)", exportValue: (r: MoveRow) => `${helpsText(r.move)}; ${basisText(r.move)}` } satisfies ColumnMetaRL,
    },
    {
      id: "cost",
      header: "Cost",
      size: COL_W.number,
      accessorFn: (r) => r.move.costUsd ?? undefined,
      cell: ({ row }) => {
        const c = costParts(row.original.move);
        return (
          <span className="block min-w-0 text-right" title={[c.main, c.note].filter(Boolean).join(", ")}>
            <span className="block truncate text-sm tabular-nums">{c.main}</span>
            {c.note && <span className="block truncate text-xs text-muted-foreground">{c.note}</span>}
          </span>
        );
      },
      meta: { label: "Cost", align: "right", exportValue: (r: MoveRow) => [costParts(r.move).main, costParts(r.move).note].filter(Boolean).join(", ") } satisfies ColumnMetaRL,
    },
    {
      id: "effort",
      header: "Effort",
      size: COL_W.number,
      accessorFn: (r) => EFFORT_ORDER[r.move.effort],
      cell: ({ row }) => <span className="text-sm">{EFFORT[row.original.move.effort]}</span>,
      meta: { label: "Effort", exportValue: (r: MoveRow) => EFFORT[r.move.effort] } satisfies ColumnMetaRL,
    },
  ];
}

/** The side sheet of one move: everything the row shortens. */
function MoveSheet({ move, rank, data, project, sample, nav, onClose }: { move: Move; rank: number; data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav; onClose: () => void }) {
  const helped = names(move, data);
  const cost = costParts(move);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        <div className="border-b p-4 pr-12">
          <p className="text-xs text-muted-foreground">Move {rank}</p>
          <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{move.title}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{move.why}</p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 scrollbar-thin">
          {bundled(move).length > 0 && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold">What is in it</h4>
              <ul className="list-disc space-y-0.5 pl-4 text-sm text-muted-foreground">
                {bundled(move).map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </section>
          )}
          <section className="space-y-1">
            <h4 className="text-sm font-semibold">What you gain</h4>
            <p className="text-sm">
              {move.markets.length === 0 ? "Site-wide: it touches no market's own page." : `Helps ${helpsText(move)}.`} {basisText(move)}.
            </p>
            <p className="text-sm text-muted-foreground">{move.gain.note}</p>
          </section>
          <section className="space-y-1">
            <h4 className="text-sm font-semibold">Cost and effort</h4>
            <p className="text-sm">
              {cost.main}
              {cost.note ? `, ${cost.note}` : ""} · {EFFORT[move.effort]} effort
            </p>
          </section>
          {(helped.length > 0 || move.places.length > 0) && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold">Where it helps</h4>
              {helped.length > 0 && <p className="text-sm">{helped.join(", ")}</p>}
              {move.places.length > 0 && <p className="text-sm text-muted-foreground">{move.places.map((p) => PLACE_LABEL[p]).join(", ")}</p>}
            </section>
          )}
          {move.evidence.length > 0 && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold">Evidence</h4>
              <ul className="list-disc space-y-0.5 pl-4 text-sm text-muted-foreground">
                {move.evidence.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t bg-card p-3">
          <Actions move={move} data={data} project={project} sample={sample} nav={nav} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function Moves({ data, project, sample, nav }: { data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [open, setOpen] = React.useState<MoveRow | null>(null);
  const [cardSearch, setCardSearch] = React.useState("");
  const rows = React.useMemo<MoveRow[]>(() => [...data.moves].sort((a, b) => b.score - a.score).map((move, i) => ({ move, rank: i + 1 })), [data.moves]);
  const blind = data.coverage.filter((c) => c.state === "off").length;
  const q = cardSearch.trim().toLowerCase();
  const cardRows = q ? rows.filter((r) => `${r.move.title} ${r.move.why}`.toLowerCase().includes(q)) : rows;
  // The action sits on the row too; a click on it must not also open the sheet. Built each render: `nav` is not stable.
  const columns: ColumnDef<MoveRow, unknown>[] = [
    ...makeColumns(),
    {
      id: "action",
      header: "",
      size: COL_W.status,
      enableSorting: false,
      accessorFn: (r) => r.move.action.kind,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col items-start gap-1" onClick={(e) => e.stopPropagation()}>
          <Actions move={row.original.move} data={data} project={project} sample={sample} nav={nav} />
        </div>
      ),
      meta: { label: "Action", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
  return (
    <Section
      title="Next moves"
      description={`Ranked by expected gain for each dollar. Costs are the real ones (what the ledger and the vendors charge). A gain stays an estimate until enough of your own changes have been measured.${blind > 0 ? ` ${blind} of ${data.coverage.length} places are not measured, so the ranking cannot see them yet.` : ""}`}
    >
      {rows.length === 0 ? (
        <EmptyState icon={ListChecks} compact title="No moves to suggest yet" description="They appear once the markets have readings to compare." />
      ) : wide ? (
        <>
          <TableFrame rows={rows.length} density="twoLine">
            <DataTable<MoveRow>
              data={rows}
              columns={columns}
              getRowId={(r) => r.move.id}
              searchText={(r) => `${r.move.title} ${r.move.why}`}
              searchPlaceholder="Search the moves…"
              exportName="ranklens-market-moves"
              density="twoLine"
              onRowClick={setOpen}
            />
          </TableFrame>
          <p className="text-xs text-muted-foreground">Click a row to see why, what it helps and the evidence.</p>
        </>
      ) : (
        <div className="space-y-2">
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search the moves…" label="Search the moves" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.move.id}
            title={(r) => (
              <span className="flex items-start gap-2">
                <span className="tabular-nums text-sm text-muted-foreground">{r.rank}.</span>
                <MoveCell move={r.move} wrap />
              </span>
            )}
            stats={(r) => {
              const c = costParts(r.move);
              return [
                { label: "Helps", value: helpsText(r.move) },
                { label: "Cost", value: c.note ? `${c.main}, ${c.note}` : c.main },
                { label: "Effort", value: EFFORT[r.move.effort] },
              ];
            }}
            onOpen={setOpen}
            openLabel="Open the move"
            empty={`No move matches “${cardSearch}”.`}
          />
        </div>
      )}
      {open && <MoveSheet move={open.move} rank={open.rank} data={data} project={project} sample={sample} nav={nav} onClose={() => setOpen(null)} />}
    </Section>
  );
}
