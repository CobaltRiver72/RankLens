// ---------------------------------------------------------------------------
// Work · all clients — every client's open work for a month in one place: Overdue, Today, This week, Later this month, with the five
// things to do next marked in place. A row opens that client's Work Plan on the item. Reading only: change status, priority or the due day there.
// The groups are lib/work/board.ts, the same functions the MCP's work_across_clients uses.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ListTodo } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { TableFrame } from "@/components/ui/table-frame";
import { useOpenRecord } from "@/lib/recordNav";
import { acrossGroups, addMonths, isLate, isOpen, matchesFilter, nextUp } from "@/lib/work/board";
import { monthLabel, todayIso } from "@/lib/work/store";
import { FilterControls, NO_FILTER, filtered, type FilterState } from "@/views/workplan/Filters";
import { WorkTable, type WorkTableRow } from "@/views/workplan/WorkRow";

export function WorkAcross() {
  const { setView } = useAppState();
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

  // The five to do next are marked where they already sit (Overdue, Today…), not listed a second time.
  const rows = React.useMemo<WorkTableRow[]>(() => {
    const nextIds = new Set(next.map((i) => i.id));
    const mk = (list: typeof kept, group: string, tone?: "overdue"): WorkTableRow[] =>
      list.map((item) => ({ item, group, tone, late: isLate(item, currentMonth, today), client: name.get(item.projectId), next: nextIds.has(item.id) }));
    return [
      ...mk(groups.overdue, "Overdue", "overdue"),
      ...mk(groups.today, "Today"),
      ...mk(groups.thisWeek, "This week"),
      ...mk(groups.later, month === currentMonth ? "Later this month" : `In ${monthLabel(month)}`),
    ];
  }, [groups, next, name, month, currentMonth, today]);

  return (
    <ScrollView>
      <PageHeader
        title="Work · all clients"
        subtitle={projects && all ? `${total} open ${total === 1 ? "item" : "items"} across ${clientsWithWork} ${clientsWithWork === 1 ? "client" : "clients"}` : "Reading the work…"}
        actions={
          <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
            {monthChoices.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
        }
      />
      {!all || !projects ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : total === 0 && !isFiltered ? (
        <EmptyState
          icon={ListTodo}
          title="Nothing open"
          description={`No client has open work for ${monthLabel(month)}.`}
          action={
            <Button variant="outline" onClick={() => setView("workplan")}>
              Open the Work Plan
            </Button>
          }
        />
      ) : (
        <WorkTable
          rows={rows}
          readOnly
          onOpen={(i) => openRecord({ table: "workItem", key: i.id, projectId: i.projectId })}
          left={
            <FilterControls
              f={f}
              onChange={setF}
              showPriority
              showBy={false}
              noDone
              extra={
                <Select value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client" className="max-w-[14rem]">
                  <option value="all">All clients</option>
                  {live.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              }
            />
          }
          search={f.search}
          onSearch={(search) => setF((x) => ({ ...x, search }))}
          exportName="ranklens-work-all-clients"
        />
      )}
    </ScrollView>
  );
}
