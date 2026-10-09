// ---------------------------------------------------------------------------
// Work · all clients — every client's open work for a month in one place: Overdue, Today, This week, Later this month, and the five
// things to do next. A row opens that client's Work Plan on the item. Reading only: change status, priority or the due day there.
// The groups are lib/work/board.ts, the same functions the MCP's work_across_clients uses.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ListTodo } from "lucide-react";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { FillView } from "@/components/ViewContainer";
import { useOpenRecord } from "@/lib/recordNav";
import { acrossGroups, addMonths, isLate, isOpen, matchesFilter, nextUp } from "@/lib/work/board";
import { monthLabel, todayIso } from "@/lib/work/store";
import type { WorkItem } from "@/lib/work/types";
import { Filters, NO_FILTER, filtered, type FilterState } from "@/views/workplan/Filters";
import { Group } from "@/views/workplan/parts";
import { WorkHeader, WorkRow } from "@/views/workplan/WorkRow";

export function WorkAcross() {
  const today = todayIso();
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = React.useState(currentMonth);
  const [f, setF] = React.useState<FilterState>(NO_FILTER);
  const [client, setClient] = React.useState("all");
  const openRecord = useOpenRecord();

  const projects = useLiveQuery(() => db.project.orderBy("name").toArray(), []);
  const all = useLiveQuery(() => db.workItem.toArray(), []);
  const live = React.useMemo(() => (projects ?? []).filter((p) => !p.trashedAt), [projects]);
  const name = React.useMemo(() => new Map(live.map((p) => [p.id, p.name])), [live]);

  const items = React.useMemo(() => (all ?? []).filter((i) => name.has(i.projectId)), [all, name]);
  const kept = React.useMemo(
    () => items.filter((i) => isOpen(i) && (client === "all" || i.projectId === client) && matchesFilter(i, f, currentMonth, today, name.get(i.projectId) ?? "")),
    [items, client, f, currentMonth, today, name],
  );
  const groups = React.useMemo(() => acrossGroups(kept, { month, currentMonth, today }), [kept, month, currentMonth, today]);
  const next = React.useMemo(() => nextUp(groups, 5), [groups]);
  const clientsWithWork = new Set(kept.map((i) => i.projectId)).size;
  const total = groups.overdue.length + groups.today.length + groups.thisWeek.length + groups.later.length;
  const monthChoices = React.useMemo(() => [...new Set([...[-1, 0, 1, 2, 3].map((n) => addMonths(currentMonth, n)), month])].sort(), [currentMonth, month]);
  const isFiltered = filtered(f) || client !== "all";

  const rows = (list: WorkItem[]) => (
    <ul className="flex flex-col gap-1.5">
      {list.map((i) => (
        <WorkRow key={i.id} item={i} client={name.get(i.projectId)} readOnly late={isLate(i, currentMonth, today)} onToggle={() => openRecord({ table: "workItem", key: i.id, projectId: i.projectId })} />
      ))}
    </ul>
  );

  return (
    <FillView>
      <PageHeader
        title="Work · all clients"
        subtitle={projects && all ? `${total} open ${total === 1 ? "item" : "items"} across ${clientsWithWork} ${clientsWithWork === 1 ? "client" : "clients"}` : "Reading the work…"}
        actions={
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" className="h-9 rounded-md border bg-background px-2 text-sm">
            {monthChoices.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        }
      />
      <Filters
        f={f}
        onChange={setF}
        showPriority
        showBy={false}
        noDone
        extra={
          <select value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client" className="h-9 max-w-[14rem] rounded-md border bg-background px-2 text-sm">
            <option value="all">All clients</option>
            {live.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        }
      />
      {/* Below xl the whole page scrolls (the header, progress and filters would otherwise leave the list a sliver of a phone screen). */}
      <div className="flex-none scrollbar-thin xl:min-h-0 xl:flex-1 xl:overflow-auto">
        {!all || !projects ? null : total === 0 ? (
          <EmptyState icon={ListTodo} title={isFiltered ? "Nothing matches" : "Nothing open"} description={isFiltered ? "No open work matches these filters for this month." : `No client has open work for ${monthLabel(month)}.`} />
        ) : (
          <div className="flex flex-col gap-5 pt-1">
            <WorkHeader client />
            {next.length > 0 && (
              <Group title="Next up" count={next.length}>
                {rows(next)}
              </Group>
            )}
            {groups.overdue.length > 0 && (
              <Group title="Overdue" count={groups.overdue.length} tone="overdue">
                {rows(groups.overdue)}
              </Group>
            )}
            {groups.today.length > 0 && (
              <Group title="Today" count={groups.today.length}>
                {rows(groups.today)}
              </Group>
            )}
            {groups.thisWeek.length > 0 && (
              <Group title="This week" count={groups.thisWeek.length}>
                {rows(groups.thisWeek)}
              </Group>
            )}
            {groups.later.length > 0 && (
              <Group title={month === currentMonth ? "Later this month" : `In ${monthLabel(month)}`} count={groups.later.length}>
                {rows(groups.later)}
              </Group>
            )}
          </div>
        )}
      </div>
    </FillView>
  );
}
