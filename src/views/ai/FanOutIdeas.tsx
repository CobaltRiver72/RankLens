// The searches the AIs ran while answering the client's questions (their "fan-out"): content ideas. "Add to Work Plan" asks for a second
// click; nothing is added by itself, and adding twice adds nothing.

import { assertWorkUnlocked } from "@/lib/onboarding/lockCache";
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { db, type Project } from "@/lib/db";
import { ideaItemId, ideaWorkInput, type FanOut } from "@/lib/ai/ideas";
import { buildWorkItem } from "@/lib/work/model";
import { monthKey, todayIso } from "@/lib/work/store";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";

const times = (n: number) => `${n} time${n === 1 ? "" : "s"}`;
const questions = (n: number) => `${n} question${n === 1 ? "" : "s"}`;

export function FanOutIdeas({ project, fanOut, clientDomain }: { project: Project; fanOut: FanOut[]; clientDomain: string | null }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [busy, setBusy] = React.useState(false);
  const [added, setAdded] = React.useState<Set<string>>(new Set());
  const [failed, setFailed] = React.useState(false);
  const [search, setSearch] = React.useState("");
  if (!fanOut.length)
    return (
      <Section title="Searches the AIs ran">
        <p className="text-xs text-muted-foreground">None yet. ChatGPT reports the searches it ran to build an answer; they appear here once it has.</p>
      </Section>
    );
  async function add(f: FanOut) {
    setBusy(true);
    setFailed(false);
    try {
      const input = ideaWorkInput(f, clientDomain);
      await assertWorkUnlocked(project.id, [input.kind]); // tracking first
      const have = (await db.workItem.where("projectId").equals(project.id).toArray()).find((w) => w.dedupeKey === input.dedupeKey);
      if (!have) await db.workItem.put(buildWorkItem({ ...input, projectId: project.id }, ideaItemId(project.id, f.query), { now: Date.now(), today: todayIso(), month: monthKey(new Date()) }));
      setAdded((a) => new Set(a).add(f.query));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const rows = fanOut.slice(0, 20);
  const actionOf = (f: FanOut) =>
    added.has(f.query) ? <span className="text-xs font-medium text-good">In the Work Plan.</span> : <ConfirmCost label="Add to Work Plan" size="xs" variant="outline" busy={busy} onConfirm={() => add(f)} />;
  const columns: ColumnDef<FanOut, unknown>[] = [
    {
      id: "query",
      header: "Search",
      size: COL_W.primary,
      accessorFn: (f) => f.query,
      cell: ({ row }) => (
        <span className="block truncate text-sm" title={row.original.query}>
          {row.original.query}
        </span>
      ),
      meta: { label: "Search" } satisfies ColumnMetaRL,
    },
    {
      id: "ran",
      header: "Ran",
      size: COL_W.number,
      accessorFn: (f) => f.count,
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block truncate text-sm tabular-nums">{times(row.original.count)}</span>
          <span className="block truncate text-xs text-muted-foreground">{questions(row.original.prompts)}</span>
        </span>
      ),
      meta: { label: "Ran (times, questions)", align: "right", exportValue: (f: FanOut) => f.count } satisfies ColumnMetaRL,
    },
    {
      id: "action",
      header: "",
      size: COL_W.text,
      enableSorting: false,
      accessorFn: (f) => (added.has(f.query) ? 1 : 0),
      cell: ({ row }) => actionOf(row.original),
      meta: { label: "Action", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
  const q = search.trim().toLowerCase();
  const cards = q ? rows.filter((f) => f.query.toLowerCase().includes(q)) : rows;
  return (
    <Section
      title="Searches the AIs ran"
      description="While answering your questions, the AI searches the web for these. Each is a question the topic breaks down into: a content idea if the client has no page that answers it. Add to Work Plan adds one planned item for this month."
    >
      {failed && <Note tone="bad">Couldn't add it to the Work Plan. Try again.</Note>}
      {wide ? (
        <TableFrame rows={rows.length} density="twoLine">
          <DataTable<FanOut> data={rows} columns={columns} getRowId={(f) => f.query} searchText={(f) => f.query} searchPlaceholder="Search the searches…" exportName="ranklens-ai-fan-out" density="twoLine" />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Search the searches…" label="Search the searches" className="sm:max-w-none" />
          <PhoneCards
            rows={cards}
            getId={(f) => f.query}
            title={(f) => <span className="block text-sm [overflow-wrap:anywhere]">{f.query}</span>}
            stats={(f) => [
              { label: "Ran", value: `${times(f.count)} · ${questions(f.prompts)}` },
              { label: "Work Plan", value: actionOf(f) },
            ]}
            empty={`No search matches “${search}”.`}
          />
        </div>
      )}
    </Section>
  );
}
