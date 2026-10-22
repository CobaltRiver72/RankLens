// ---------------------------------------------------------------------------
// The link-building group, shared by the Game Plan and the Work Plan.
//
// One component rather than two copies because the two views showing the same
// queued sources with different controls, or drifting apart on what "Live"
// means, is precisely the confusion this feature exists to end.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Trash2 } from "lucide-react";
import { setCitationStatus, unqueueCitation } from "@/lib/backlinks/sources";
import { planStatusOf, CITATION_STATUS_FOR, type SourcePlanItem } from "@/lib/backlinks/planItems";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import { safeHref } from "@/lib/safeHref";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, ICON, TABLE_MEDIA } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

/** Citation wording: you submit a listing, you do not "do" it. */
const STATUS_TEXT: Record<"todo" | "doing" | "done", string> = {
  todo: "To do",
  doing: "Submitted",
  done: "Live",
};
const STATUS_OPTIONS = (["todo", "doing", "done"] as const).map((s) => ({ value: s, label: STATUS_TEXT[s] }));

/** The source's name (a link when its address is a web address) and, under it, its kind, its domain and whether a link from it was seen. */
function SourceCell({ sp }: { sp: SourcePlanItem }) {
  // The url comes from library entries and crawled listings, i.e. from data; only an http(s) one becomes a link.
  const href = safeHref(sp.url);
  const done = planStatusOf(sp) === "done";
  // Evidence, not a status: an unclaimed listing is present and still needs claiming, so this never overrides To do.
  const second = [categoryLabel(sp.category), sp.domainKey, sp.present ? "link seen" : null].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 leading-tight">
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={cn("flex min-w-0 items-center gap-1.5 font-medium hover:underline", done && "text-muted-foreground")} title={sp.url}>
          <span className="truncate">{sp.name}</span>
          <ExternalLink className={cn(ICON.inline, "shrink-0 text-muted-foreground")} aria-hidden />
        </a>
      ) : (
        <div className={cn("truncate font-medium", done && "text-muted-foreground")} title={sp.url}>
          {sp.name}
        </div>
      )}
      <div className="truncate text-[11px] text-muted-foreground" title={second}>
        {second}
      </div>
    </div>
  );
}

export function SourcePlanSection({
  items,
  projectId,
  action,
}: {
  items: SourcePlanItem[];
  projectId: string | null;
  action?: React.ReactNode;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  // Writes the citation action itself, so this view and the Sources checklist are reading and writing one fact.
  const setStatus = React.useCallback((sp: SourcePlanItem, s: "todo" | "doing" | "done") => projectId && void setCitationStatus(projectId, sp.domainKey, CITATION_STATUS_FOR[s]), [projectId]);
  const remove = React.useCallback((sp: SourcePlanItem) => projectId && void unqueueCitation(projectId, sp.domainKey), [projectId]);
  const columns = React.useMemo<ColumnDef<SourcePlanItem, unknown>[]>(
    () => [
      {
        id: "source",
        header: "Source",
        size: COL_W.primary,
        accessorFn: (sp) => sp.name,
        cell: ({ row }) => <SourceCell sp={row.original} />,
        meta: { label: "Source", exportValue: (sp: SourcePlanItem) => sp.name } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        size: COL_W.text,
        accessorFn: (sp) => STATUS_TEXT[planStatusOf(sp)],
        cell: ({ row }) => (
          <Segmented size="sm" label={`Status of ${row.original.name}`} options={STATUS_OPTIONS} value={planStatusOf(row.original)} onChange={(s) => setStatus(row.original, s)} />
        ),
        meta: { label: "Status" } satisfies ColumnMetaRL,
      },
      {
        id: "remove",
        header: "",
        size: COL_W.narrow,
        enableSorting: false,
        accessorFn: () => "",
        cell: ({ row }) => (
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-bad" aria-label={`Remove ${row.original.name} from the plan`} title="Remove from plan" onClick={() => remove(row.original)}>
            <Trash2 aria-hidden />
          </Button>
        ),
        meta: { exportSkip: true } satisfies ColumnMetaRL,
      },
    ],
    [setStatus, remove],
  );
  if (items.length === 0) return null;

  return (
    <Section title="Link building" description={`${items.length} source${items.length === 1 ? "" : "s"} from Backlinks → Citations`} actions={action}>
      {wide ? (
        <TableFrame rows={items.length} density="twoLine">
          <DataTable<SourcePlanItem>
            data={items}
            columns={columns}
            getRowId={(sp) => sp.actionId}
            searchText={(sp) => `${sp.name} ${sp.domainKey} ${categoryLabel(sp.category)}`}
            density="twoLine"
            searchPlaceholder="Search sources"
            exportName="ranklens-link-building-plan"
          />
        </TableFrame>
      ) : (
        <PhoneCards<SourcePlanItem>
          rows={items}
          getId={(sp) => sp.actionId}
          title={(sp) => <SourceCell sp={sp} />}
          stats={(sp) => [
            { label: "Status", value: <Segmented size="sm" label={`Status of ${sp.name}`} options={STATUS_OPTIONS} value={planStatusOf(sp)} onChange={(s) => setStatus(sp, s)} /> },
          ]}
          onOpen={remove}
          openLabel="Remove from plan"
        />
      )}
    </Section>
  );
}
