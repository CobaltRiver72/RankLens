// The filter row: area, status, by Claude / by me, and search.
import type * as React from "react";

import { Search } from "lucide-react";
import { ByFilterSwitch, type ByFilter } from "@/components/Provenance";
import { AREA_LABEL, AREA_ORDER, type WorkArea, type WorkPriority } from "@/lib/work/types";
import type { StatusFilter } from "@/lib/work/board";

export interface FilterState {
  area: WorkArea | "all";
  status: StatusFilter;
  priority: WorkPriority | "all";
  by: ByFilter;
  search: string;
}
export const NO_FILTER: FilterState = { area: "all", status: "all", priority: "all", by: "all", search: "" };
export const filtered = (f: FilterState, ignore: { status?: boolean } = {}): boolean =>
  f.area !== "all" || (!ignore.status && f.status !== "all") || f.priority !== "all" || f.by !== "all" || !!f.search.trim();

const sel = "h-9 rounded-md border bg-background px-2 text-sm";

export function Filters({
  f,
  onChange,
  counts,
  showStatus = true,
  showPriority = false,
  showBy = true,
  noDone = false,
  extra,
}: {
  f: FilterState;
  onChange: (next: FilterState) => void;
  counts?: { claude: number; total: number };
  showStatus?: boolean;
  showPriority?: boolean;
  showBy?: boolean;
  /** Leave "Done" out of the status menu (the all-clients screen lists open work only). */
  noDone?: boolean;
  /** More controls (the all-clients screen adds Client). */
  extra?: React.ReactNode;
}) {
  const set = (patch: Partial<FilterState>) => onChange({ ...f, ...patch });
  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Filter the work">
      <div className="relative min-w-[11rem] flex-1 sm:max-w-xs">
        <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <input value={f.search} onChange={(e) => set({ search: e.target.value })} placeholder="Search the work" aria-label="Search the work" className="h-9 w-full rounded-md border bg-background pl-8 pr-2 text-sm" />
      </div>
      {extra}
      <select value={f.area} onChange={(e) => set({ area: e.target.value as FilterState["area"] })} aria-label="Area" className={sel}>
        <option value="all">All areas</option>
        {AREA_ORDER.map((a) => (
          <option key={a} value={a}>
            {AREA_LABEL[a]}
          </option>
        ))}
      </select>
      {showStatus && (
        <select value={f.status} onChange={(e) => set({ status: e.target.value as StatusFilter })} aria-label="Status" className={sel}>
          <option value="all">Any status</option>
          <option value="planned">Planned</option>
          <option value="doing">In progress</option>
          {!noDone && <option value="done">Done</option>}
          <option value="overdue">Overdue</option>
        </select>
      )}
      {showPriority && (
        <select value={f.priority} onChange={(e) => set({ priority: e.target.value as FilterState["priority"] })} aria-label="Priority" className={sel}>
          <option value="all">Any priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      )}
      {showBy && <ByFilterSwitch size="default" value={f.by} onChange={(by) => set({ by })} counts={counts} />}
    </div>
  );
}
