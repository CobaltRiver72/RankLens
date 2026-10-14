// The filters of the work lists: area, status, priority, by Claude / by me. They sit at the LEFT of a toolbar; the search box is on the
// right (a DataTable draws its own; the phone cards get a SearchInput from WorkTable / LogTable).
import type * as React from "react";

import { ByFilterSwitch, type ByFilter } from "@/components/Provenance";
import { Select } from "@/components/ui/field";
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

export interface FilterProps {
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
}

/** The filters themselves, to sit at the left of a toolbar. */
export function FilterControls({ f, onChange, counts, showStatus = true, showPriority = false, showBy = true, noDone = false, extra }: FilterProps) {
  const set = (patch: Partial<FilterState>) => onChange({ ...f, ...patch });
  return (
    <>
      {extra}
      <Select value={f.area} onChange={(e) => set({ area: e.target.value as FilterState["area"] })} aria-label="Area">
        <option value="all">All areas</option>
        {AREA_ORDER.map((a) => (
          <option key={a} value={a}>
            {AREA_LABEL[a]}
          </option>
        ))}
      </Select>
      {showStatus && (
        <Select value={f.status} onChange={(e) => set({ status: e.target.value as StatusFilter })} aria-label="Status">
          <option value="all">Any status</option>
          <option value="planned">Planned</option>
          <option value="doing">In progress</option>
          {!noDone && <option value="done">Done</option>}
          <option value="overdue">Overdue</option>
        </Select>
      )}
      {showPriority && (
        <Select value={f.priority} onChange={(e) => set({ priority: e.target.value as FilterState["priority"] })} aria-label="Priority">
          <option value="all">Any priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
      )}
      {showBy && <ByFilterSwitch size="default" value={f.by} onChange={(by) => set({ by })} counts={counts} />}
    </>
  );
}
