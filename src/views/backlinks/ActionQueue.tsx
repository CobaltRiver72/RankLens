// ---------------------------------------------------------------------------
// Backlink module — "Action Queue" tab (Phase 2).
//
// Links starred in All Links land here as LinkActions. This view joins each
// action to its LIVE reconciled entity so you can watch a queued-then-submitted
// link flip to "Confirmed" once GSC acknowledges it — the payoff of the whole
// force-index loop. Status/notes edits write straight to Dexie via the action
// helpers; the list re-renders live.
//
// Queue-specific status wording is kept local (QUEUE_COPY) until it is promoted
// into "@/lib/backlinks/copy" — same convention badges.tsx uses for VERIFY_COPY.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Select from "@radix-ui/react-select";
import * as Checkbox from "@radix-ui/react-checkbox";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  ListChecks,
  Minus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { LinkAction, LinkActionStatus, LinkEntity } from "@/lib/backlinks/types";
import { useLinkActions, useLinkEntities } from "@/lib/useBacklinks";
import {
  bulkSetStatus,
  removeAction,
  setActionNotes,
  setActionStatus,
  setActionKind,
  bulkSetKind,
} from "@/lib/backlinks/actions";
import { BUCKET_LABEL, BUCKET_VARIANT } from "@/lib/backlinks/copy";
import { downloadDisavow, planDisavow, renderDisavow } from "@/lib/backlinks/disavow";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { downloadCsv, type CsvColumn } from "@/lib/export";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";

// --- Local copy (promote into copy.ts when the queue wording is finalized) ---

const QUEUE_COPY = {
  empty: "No links queued yet — star a link in All Links to add it here.",
  nowConfirmed: "now Confirmed!",
  autoSuggest: "Detected in GSC — mark Indexed?",
  setStatus: "Set status…",
  selectAll: "Select all",
} as const;

/** Visible statuses (dismissed is hidden from the queue). */
const STATUS_ORDER: LinkActionStatus[] = ["todo", "submitted", "indexed", "gave-up"];

const STATUS_LABEL: Record<LinkActionStatus, string> = {
  todo: "To do",
  submitted: "Submitted",
  indexed: "Indexed",
  "gave-up": "Gave up",
  dismissed: "Dismissed",
};

/** Trigger tint per status (mirrors the badge variants). */
const STATUS_BADGE: Record<LinkActionStatus, string> = {
  todo: "border-transparent bg-secondary text-secondary-foreground",
  submitted: "border-transparent bg-primary/10 text-primary",
  indexed: "border-transparent bg-emerald-50 text-emerald-700",
  "gave-up": "border-transparent bg-muted text-muted-foreground",
  dismissed: "border-transparent bg-muted text-muted-foreground",
};

type StatusFilter = LinkActionStatus | "all";

/** An action joined to its current live entity (undefined if it left the set). */
interface QueueItem {
  action: LinkAction;
  entity?: LinkEntity;
}

function fmtDate(ms?: number): string {
  if (ms == null) return "";
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
}

/** "a, b, c and 4 more" — a refusal list that fits a sentence. */
function listSome(items: string[], max = 3): string {
  const shown = items.slice(0, max).join(", ");
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

// --- Small styled Radix primitives ------------------------------------------

/** Styled Radix checkbox (supports the "indeterminate" header state). */
function CheckboxBox({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean | "indeterminate";
  onCheckedChange: (v: boolean | "indeterminate") => void;
  label: string;
}) {
  return (
    <Checkbox.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center rounded border border-input bg-card transition-colors",
        "data-[state=checked]:border-transparent data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
        "data-[state=indeterminate]:border-transparent data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground",
      )}
    >
      <Checkbox.Indicator>
        {checked === "indeterminate" ? <Minus className="h-3 w-3" /> : <Check className="h-3 w-3" />}
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

/** Inline status Select styled as a badge. */
function StatusSelect({
  value,
  onChange,
}: {
  value: LinkActionStatus;
  onChange: (s: LinkActionStatus) => void;
}) {
  return (
    <Select.Root value={value} onValueChange={(v) => onChange(v as LinkActionStatus)}>
      <Select.Trigger
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
          STATUS_BADGE[value],
        )}
      >
        <Select.Value />
        <Select.Icon>
          <ChevronDown className="h-3 w-3" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md"
        >
          <Select.Viewport className="p-1">
            {STATUS_ORDER.map((s) => (
              <Select.Item
                key={s}
                value={s}
                className="relative flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pr-8 text-sm outline-none data-[highlighted]:bg-accent"
              >
                <Select.ItemText>{STATUS_LABEL[s]}</Select.ItemText>
                <Select.ItemIndicator className="absolute right-2">
                  <Check className="h-3.5 w-3.5 text-primary" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

/** Action-style Select (bulk "set status"); never reflects a persistent value. */
function BulkStatusSelect({ onPick }: { onPick: (s: LinkActionStatus) => void }) {
  return (
    <Select.Root value="" onValueChange={(v) => onPick(v as LinkActionStatus)}>
      <Select.Trigger className="inline-flex h-8 items-center gap-1 rounded-md border border-input bg-card px-3 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
        <Select.Value placeholder={QUEUE_COPY.setStatus} />
        <Select.Icon>
          <ChevronDown className="h-3.5 w-3.5" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md"
        >
          <Select.Viewport className="p-1">
            {STATUS_ORDER.map((s) => (
              <Select.Item
                key={s}
                value={s}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pr-8 text-sm outline-none data-[highlighted]:bg-accent"
              >
                <Select.ItemText>{STATUS_LABEL[s]}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

/** Quick-filter chip for the status summary row. */
function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-transparent bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// --- One queued row ----------------------------------------------------------

function QueueRow({
  item,
  selected,
  onSelectedChange,
}: {
  item: QueueItem;
  selected: boolean;
  onSelectedChange: (v: boolean) => void;
}) {
  const { action, entity } = item;
  const displayUrl = entity?.displayUrl ?? action.subjectUrl ?? action.subjectKey;
  // subjectKey is a scheme-less canonical key — safeHref adds https:// so the
  // anchor does not resolve RELATIVE to the app, and refuses a javascript: URL
  // an export slipped in (then the URL is shown as text, not a link).
  const href = safeHref(displayUrl);
  const target = action.targetUrlKey ?? entity?.targetUrlKey;

  // The payoff: queued as unconfirmed, now confirmed live.
  const nowConfirmed =
    entity?.bucket === "confirmed" && action.bucketAtQueueTime !== "confirmed";
  // Auto-suggest (never auto-change): live-confirmed but not yet marked indexed.
  const suggestIndexed = entity?.bucket === "confirmed" && action.status !== "indexed";

  return (
    <div className="flex items-start gap-3 rounded-lg border bg-card p-3">
      <CheckboxBox
        checked={selected}
        onCheckedChange={(v) => onSelectedChange(v === true)}
        label="Select row"
      />

      <div className="min-w-0 flex-1">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-sm text-primary hover:underline"
            title={displayUrl}
          >
            <span className="truncate">{displayUrl}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        ) : (
          <span className="block truncate text-sm" title={displayUrl}>
            {displayUrl}
          </span>
        )}
        {target && (
          <div className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground" title={target}>
            <ArrowRight className="h-3 w-3 shrink-0" />
            <span className="truncate">{target}</span>
          </div>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {action.bucketAtQueueTime && (
            <Badge variant={BUCKET_VARIANT[action.bucketAtQueueTime]}>
              {BUCKET_LABEL[action.bucketAtQueueTime]}
            </Badge>
          )}
          {entity && (
            <>
              <ArrowRight className="h-3 w-3 text-muted-foreground" />
              <Badge variant={BUCKET_VARIANT[entity.bucket]}>{BUCKET_LABEL[entity.bucket]}</Badge>
            </>
          )}
          {nowConfirmed && (
            <span className="inline-flex items-center gap-1 rounded-full border border-transparent bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
              <Sparkles className="h-3 w-3" />
              {QUEUE_COPY.nowConfirmed}
            </span>
          )}
        </div>

        {suggestIndexed && (
          <button
            type="button"
            onClick={() => void setActionStatus(action.id, "indexed")}
            className="mt-1.5 inline-flex items-center gap-1 rounded-md text-xs font-medium text-emerald-700 hover:underline"
          >
            <Sparkles className="h-3 w-3" />
            {QUEUE_COPY.autoSuggest}
          </button>
        )}
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <StatusSelect value={action.status} onChange={(s) => void setActionStatus(action.id, s)} />
        {/* What this queued item is FOR. Until this control existed every
            action was "force-index" and the disavow.txt export — builder,
            confirm dialog, safety rule and all — was unreachable behind a
            button that could never enable. Per-row rather than bulk-only,
            because disavowing is a judgement about ONE link. */}
        <button
          type="button"
          onClick={() =>
            void setActionKind(action.id, action.kind === "disavow-review" ? "force-index" : "disavow-review")
          }
          title={
            action.kind === "disavow-review"
              ? "Marked for disavow — click to put it back to force-index"
              : "Mark this link for disavow review. Only marked links go into disavow.txt."
          }
          className={
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors " +
            (action.kind === "disavow-review"
              ? "border-transparent bg-destructive/10 text-destructive"
              : "border-border text-muted-foreground hover:bg-accent hover:text-foreground")
          }
        >
          <ShieldAlert className="h-3 w-3" />
          {action.kind === "disavow-review" ? "Disavow" : "Index"}
        </button>
        {action.submittedAt != null && (
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {fmtDate(action.submittedAt)}
          </span>
        )}
      </div>

      <input
        defaultValue={action.notes ?? ""}
        placeholder="Note…"
        onBlur={(e) => {
          const next = e.target.value;
          if (next !== (action.notes ?? "")) void setActionNotes(action.id, next);
        }}
        className="h-8 w-40 shrink-0 rounded-md border border-input bg-card px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />

      <button
        type="button"
        onClick={() => void removeAction(action.id)}
        title="Remove from queue"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

// --- The queue view ----------------------------------------------------------

export function ActionQueue({ projectId: projectIdProp }: { projectId?: string }) {
  const { projectId: fallback } = useAppState();
  const projectId = projectIdProp ?? fallback;

  const actions = useLinkActions(projectId);
  const entities = useLinkEntities(projectId);
  const project = useLiveQuery(
    () => (projectId ? db.project.get(projectId) : undefined),
    [projectId],
  );

  const [filter, setFilter] = React.useState<StatusFilter>("all");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [confirmDisavow, setConfirmDisavow] = React.useState(false);

  const entityByKey = React.useMemo(() => {
    const m = new Map<string, LinkEntity>();
    for (const e of entities) m.set(e.sourceUrlKey, e);
    return m;
  }, [entities]);

  const items = React.useMemo<QueueItem[]>(
    () =>
      actions
        .filter((a) => a.subjectKind === "link" && a.status !== "dismissed")
        .map((a) => ({ action: a, entity: entityByKey.get(a.subjectKey) }))
        .sort((a, b) => b.action.createdAt - a.action.createdAt),
    [actions, entityByKey],
  );

  const counts = React.useMemo(() => {
    const c: Record<LinkActionStatus, number> = {
      todo: 0,
      submitted: 0,
      indexed: 0,
      "gave-up": 0,
      dismissed: 0,
    };
    for (const it of items) c[it.action.status] += 1;
    return c;
  }, [items]);

  const filtered = React.useMemo(
    () => (filter === "all" ? items : items.filter((it) => it.action.status === filter)),
    [items, filter],
  );

  const filteredIds = React.useMemo(() => filtered.map((it) => it.action.id), [filtered]);
  const selectedIds = React.useMemo(
    () => filteredIds.filter((id) => selected.has(id)),
    [filteredIds, selected],
  );
  const headerChecked: boolean | "indeterminate" =
    filteredIds.length > 0 && selectedIds.length === filteredIds.length
      ? true
      : selectedIds.length > 0
        ? "indeterminate"
        : false;

  function toggleAll(v: boolean | "indeterminate") {
    setSelected((prev) => {
      const next = new Set(prev);
      if (v === true) filteredIds.forEach((id) => next.add(id));
      else filteredIds.forEach((id) => next.delete(id));
      return next;
    });
  }

  function toggleOne(id: string, v: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (v) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function exportCsv() {
    const cols: CsvColumn<QueueItem>[] = [
      { key: "referring", label: "Referring page", value: (i) => i.entity?.displayUrl ?? i.action.subjectKey },
      { key: "target", label: "Target", value: (i) => i.action.targetUrlKey ?? i.entity?.targetUrlKey ?? "" },
      { key: "status", label: "Status", value: (i) => STATUS_LABEL[i.action.status] },
      { key: "submitted", label: "Submitted", value: (i) => fmtDate(i.action.submittedAt) },
      { key: "note", label: "Note", value: (i) => i.action.notes ?? "" },
    ];
    downloadCsv("ranklens-backlink-queue", cols, filtered);
  }

  // All queued (non-dismissed) actions — both link and domain subjects. The
  // main queue list only shows link subjects, so disavow reads `actions` direct.
  const queuedActions = React.useMemo(
    () => actions.filter((a) => a.status !== "dismissed"),
    [actions],
  );
  const disavowActions = React.useMemo(
    () => queuedActions.filter((a) => a.kind === "disavow-review"),
    [queuedActions],
  );

  /**
   * The client's own sites, which are never disavowed: the GSC property, the
   * client domain, and every host its backlinks point AT (by definition of what
   * was imported, those are the client's pages — see linkFlow.ts).
   */
  const ownDomains = React.useMemo(() => {
    const s = new Set<string>();
    for (const v of [project?.gscProperty, project?.client]) if (v) s.add(v);
    for (const e of entities) if (e.targetUrlKey) s.add(e.targetUrlKey.split("/")[0]);
    return [...s];
  }, [project?.gscProperty, project?.client, entities]);

  // ONLY explicit disavow-review actions. The old fallback ("everything queued")
  // produced a disavow.txt of force-index links — the links the user WANTS Google
  // to count — one upload away from disavowing their own profile. Planned here,
  // not at click time, so the confirm can say what is being held back.
  const disavowPlan = React.useMemo(() => {
    const domains: string[] = [];
    const urls: string[] = [];
    for (const a of disavowActions) {
      if (a.subjectKind === "domain") domains.push(a.subjectKey);
      // The live entity's URL, else the one stored at queue time. A bare key is
      // passed through only so the plan can list it as not exportable.
      else urls.push(entityByKey.get(a.subjectKey)?.displayUrl ?? a.subjectUrl ?? a.subjectKey);
    }
    return planDisavow({ domains, urls, ownDomains });
  }, [disavowActions, entityByKey, ownDomains]);
  const disavowLines = disavowPlan.domains.length + disavowPlan.urls.length;
  const refusedOwn = disavowPlan.refused.filter((r) => r.reason === "own-domain").map((r) => r.entry);
  const refusedInvalid = disavowPlan.refused.filter((r) => r.reason === "invalid").map((r) => r.entry);

  function exportDisavow() {
    if (disavowLines === 0) return;
    const name = project?.name ?? "project";
    downloadDisavow(renderDisavow(disavowPlan, name), slugify(name));
    setConfirmDisavow(false);
  }

  if (items.length === 0) {
    return <EmptyState icon={ListChecks} title="Action Queue" description={QUEUE_COPY.empty} />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Status summary chips + export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
            All <span className="tabular-nums opacity-70">{items.length}</span>
          </FilterChip>
          {STATUS_ORDER.map((s) => (
            <FilterChip key={s} active={filter === s} onClick={() => setFilter(s)}>
              {STATUS_LABEL[s]} <span className="tabular-nums opacity-70">{counts[s]}</span>
            </FilterChip>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirmDisavow((v) => !v)}
            disabled={disavowActions.length === 0}
            title={
              disavowActions.length === 0
                ? "Mark links as 'Disavow review' first — only those are exported"
                : "Export a Google disavow.txt of the disavow-review links"
            }
          >
            <ShieldAlert className="h-4 w-4" /> Export disavow.txt
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv} title="Export queue to CSV">
            <Download className="h-4 w-4" /> Export
          </Button>
        </div>
      </div>

      {/* Disavow confirm — disavowing is destructive to rankings. */}
      {confirmDisavow && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <div className="flex items-start gap-2 text-sm">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <p className="text-muted-foreground">
              Disavowing tells Google to ignore these links — it can{" "}
              <span className="font-medium text-foreground">hurt rankings</span> and is hard to
              undo. Only disavow links you are confident are harmful.
              {disavowActions.length > 0 ? (
                <>
                  {" "}
                  Exporting{" "}
                  <span className="font-medium text-foreground">{disavowLines}</span>{" "}
                  line(s) from {disavowActions.length} link(s) marked for disavow review.
                  {refusedOwn.length > 0 && (
                    <span className="mt-1 block text-foreground">
                      Left out — on this client's own domains, never disavowed: {listSome(refusedOwn)}
                    </span>
                  )}
                  {refusedInvalid.length > 0 && (
                    <span className="mt-1 block text-foreground">
                      Left out — not a usable full URL (Google needs one per line): {listSome(refusedInvalid)}
                    </span>
                  )}
                </>
              ) : (
                <>
                  {" "}
                  No links are marked for disavow review, so this would export nothing. Mark them
                  with the Disavow toggle on each row first — the old behaviour of exporting
                  everything queued produced a disavow.txt of the links you WANT Google to count.
                </>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setConfirmDisavow(false)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={exportDisavow} disabled={disavowLines === 0}>
              <ShieldAlert className="h-4 w-4" /> Download disavow.txt
            </Button>
          </div>
        </div>
      )}

      {/* Header / bulk bar */}
      <div className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2">
        <CheckboxBox checked={headerChecked} onCheckedChange={toggleAll} label="Select all rows" />
        {selectedIds.length > 0 ? (
          <>
            <span className="text-sm">{selectedIds.length} selected</span>
            <div className="ml-auto flex items-center gap-2">
              <BulkStatusSelect
                onPick={(s) => {
                  void bulkSetStatus(selectedIds, s);
                  setSelected(new Set());
                }}
              />
              <Button
                variant="outline"
                size="sm"
                title="Mark every selected link for disavow review — only marked links go into disavow.txt"
                onClick={() => {
                  void bulkSetKind(selectedIds, "disavow-review");
                  setSelected(new Set());
                }}
              >
                <ShieldAlert className="h-4 w-4" /> Mark for disavow
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  selectedIds.forEach((id) => void removeAction(id));
                  setSelected(new Set());
                }}
              >
                <Trash2 className="h-4 w-4" /> Remove
              </Button>
            </div>
          </>
        ) : (
          <span className="text-sm text-muted-foreground">{QUEUE_COPY.selectAll}</span>
        )}
      </div>

      {/* Rows */}
      <div className="min-h-0 flex-1 space-y-2 overflow-auto scrollbar-thin pr-1">
        {filtered.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            No links with this status.
          </p>
        ) : (
          filtered.map((it) => (
            <QueueRow
              key={it.action.id}
              item={it}
              selected={selected.has(it.action.id)}
              onSelectedChange={(v) => toggleOne(it.action.id, v)}
            />
          ))
        )}
      </div>
    </div>
  );
}
