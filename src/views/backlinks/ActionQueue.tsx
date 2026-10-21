// ---------------------------------------------------------------------------
// Backlink module — "Action Queue" tab (Phase 2).
//
// Links starred in All Links land here as LinkActions. This view joins each
// action to its LIVE reconciled entity so you can watch a queued-then-submitted
// link flip to "Confirmed" once GSC acknowledges it — the payoff of the whole
// force-index loop. Status/notes edits write straight to Dexie via the action
// helpers; the list re-renders live.
//
// It is one table (cards on a narrow screen): link, since queued, status, type, date, note, remove.
//
// Queue-specific status wording is kept local (QUEUE_COPY) until it is promoted
// into "@/lib/backlinks/copy" — same convention badges.tsx uses for VERIFY_COPY.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, ListChecks, ShieldAlert } from "lucide-react";
import type { LinkAction, LinkActionStatus, LinkEntity } from "@/lib/backlinks/types";
import { useLinkEntities } from "@/lib/useBacklinks";
import {
  bulkSetStatus,
  removeAction,
  setActionNotes,
  setActionStatus,
  setActionKind,
  bulkSetKind,
} from "@/lib/backlinks/actions";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import { downloadDisavow, planDisavow, renderDisavow } from "@/lib/backlinks/disavow";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { Toolbar } from "@/components/ui/toolbar";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { db } from "@/lib/db";

// --- Local copy (promote into copy.ts when the queue wording is finalized) ---

const QUEUE_COPY = {
  empty: "Star a link in All links to add it here.",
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

type StatusFilter = LinkActionStatus | "all";

/** An action joined to its current live entity (undefined if it left the set). */
interface QueueItem {
  action: LinkAction;
  entity?: LinkEntity;
}

const NO_ACTIONS: LinkAction[] = [];

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
}

/** "a, b, c and 4 more" — a refusal list that fits a sentence. */
function listSome(items: string[], max = 3): string {
  const shown = items.slice(0, max).join(", ");
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

// --- Cells -------------------------------------------------------------------

/** The linking page (a link) and, under it, the page of yours it points at. */
function LinkCell({ item }: { item: QueueItem }) {
  const { action, entity } = item;
  const displayUrl = entity?.displayUrl ?? action.subjectUrl ?? action.subjectKey;
  // subjectKey is a scheme-less canonical key — safeHref adds https:// so the
  // anchor does not resolve RELATIVE to the app, and refuses a javascript: URL
  // an export slipped in (then the URL is shown as text, not a link).
  const href = safeHref(displayUrl);
  const target = action.targetUrlKey ?? entity?.targetUrlKey;
  return (
    <div className="min-w-0">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 text-sm text-primary hover:underline" title={displayUrl}>
          <span className="truncate">{displayUrl}</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
      ) : (
        <span className="block truncate text-sm" title={displayUrl}>
          {displayUrl}
        </span>
      )}
      {target && (
        <div className="truncate text-xs text-muted-foreground" title={target}>
          {action.kind === "reclaim" ? "Dead page: " : "→ "}
          {target}
        </div>
      )}
      {action.kind === "reclaim" && (
        <div className="truncate text-xs text-muted-foreground" title={action.redirectTo ?? "No close live page found: pick one to redirect it to"}>
          {action.redirectTo ? `Redirect it to ${action.redirectTo}` : "No close live page found: pick one to redirect it to"}
        </div>
      )}
    </div>
  );
}

/**
 * What changed since it was queued: only said when it did. "Now confirmed" is the payoff (queued as unconfirmed, now confirmed live);
 * and a link that is confirmed but not yet marked indexed gets a one-click suggestion (suggest, never auto-change).
 */
function SinceQueuedCell({ item }: { item: QueueItem }) {
  const { action, entity } = item;
  if (!entity) return <span className="text-muted-foreground">—</span>;
  const nowConfirmed = entity.bucket === "confirmed" && action.bucketAtQueueTime !== "confirmed";
  const changed = action.bucketAtQueueTime != null && action.bucketAtQueueTime !== entity.bucket;
  const suggestIndexed = entity.bucket === "confirmed" && action.status !== "indexed";
  if (!changed && !suggestIndexed) {
    return (
      <span className="text-muted-foreground" title={`Still ${BUCKET_LABEL[entity.bucket]}, as when you queued it`}>
        —
      </span>
    );
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      {changed && (
        <Chip variant={nowConfirmed ? "good" : "neutral"} title={`Was ${BUCKET_LABEL[action.bucketAtQueueTime!]} when you queued it; now ${BUCKET_LABEL[entity.bucket]}`}>
          {nowConfirmed ? "Now confirmed" : `Now ${BUCKET_LABEL[entity.bucket]}`}
        </Chip>
      )}
      {suggestIndexed && (
        <Button
          type="button"
          variant="link"
          size="xs"
          className="h-auto p-0 text-xs"
          title="Search Console now lists this link. Mark it indexed?"
          onClick={() => void setActionStatus(action.id, "indexed")}
        >
          Mark as indexed
        </Button>
      )}
    </div>
  );
}

function StatusCell({ action }: { action: LinkAction }) {
  return (
    <Select size="sm" className="w-full" aria-label="Status" value={action.status} onChange={(e) => void setActionStatus(action.id, e.target.value as LinkActionStatus)}>
      {STATUS_ORDER.map((s) => (
        <option key={s} value={s}>
          {STATUS_LABEL[s]}
        </option>
      ))}
    </Select>
  );
}

/**
 * What this queued item is FOR. Until this control existed every action was "force-index" and the disavow.txt export — builder,
 * confirm dialog, safety rule and all — was unreachable behind a button that could never enable. Per-row rather than bulk-only,
 * because disavowing is a judgement about ONE link.
 */
function KindCell({ action }: { action: LinkAction }) {
  // A broken link to reclaim is not a force-index or a disavow candidate, and this select could only turn it into one: it is shown as a label.
  if (action.kind === "reclaim") {
    return (
      <Chip variant="info" title="A link to a page that now answers 404 or 410. Redirect the dead page to a live one to win the link back.">
        Reclaim
      </Chip>
    );
  }
  return (
    <Select
      size="sm"
      className="w-full"
      aria-label="What to do with this link"
      value={action.kind === "disavow-review" ? "disavow-review" : "force-index"}
      title={
        action.kind === "disavow-review"
          ? "Marked for disavow review. Only marked links go into disavow.txt."
          : "Force index: ask Google to look at this link. Choose Disavow review to mark it for disavow.txt."
      }
      onChange={(e) => void setActionKind(action.id, e.target.value as "force-index" | "disavow-review")}
    >
      <option value="force-index">Force index</option>
      <option value="disavow-review">Disavow review</option>
    </Select>
  );
}

/** A note on the link. Saved when you leave the box, and it says so; follows a change made elsewhere while you are not typing. */
function NoteCell({ action }: { action: LinkAction }) {
  const [value, setValue] = React.useState(action.notes ?? "");
  const [saved, setSaved] = React.useState(false);
  const typing = React.useRef(false);

  React.useEffect(() => {
    if (!typing.current) setValue(action.notes ?? "");
  }, [action.notes]);
  React.useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(t);
  }, [saved]);

  async function commit() {
    typing.current = false;
    if (value === (action.notes ?? "")) return;
    await setActionNotes(action.id, value);
    setSaved(true);
  }

  return (
    <div className="min-w-0">
      <Input
        aria-label="Note"
        placeholder="Add a note…"
        value={value}
        onFocus={() => {
          typing.current = true;
        }}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      <p className="h-4 text-xs text-good" role="status">
        {saved ? "Saved" : ""}
      </p>
    </div>
  );
}

/** Take one link out of the queue, with its notes and progress: asks first. */
function RemoveCell({ action }: { action: LinkAction }) {
  return (
    <ConfirmCost
      label="Remove"
      variant="ghost"
      size="xs"
      className="text-bad hover:text-bad"
      title="Take this link out of the queue. Its note and progress are deleted."
      onConfirm={() => void removeAction(action.id)}
    />
  );
}

// --- The queue view ----------------------------------------------------------

export function ActionQueue({ projectId: projectIdProp }: { projectId?: string }) {
  const { projectId: fallback, filters, setFilter } = useAppState();
  const projectId = projectIdProp ?? fallback;
  const wide = useMediaQuery(TABLE_MEDIA);

  // Read here (not through useLinkActions) so "still loading" stays different from "nothing queued".
  const actionsLive = useLiveQuery(
    () => (projectId ? db.linkAction.where("projectId").equals(projectId).toArray() : NO_ACTIONS),
    [projectId],
  );
  const actions = actionsLive ?? NO_ACTIONS;
  const entities = useLinkEntities(projectId);
  const project = useLiveQuery(
    () => (projectId ? db.project.get(projectId) : undefined),
    [projectId],
  );

  const [filter, setStatusFilter] = React.useState<StatusFilter>("all");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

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
  const allSelected = filteredIds.length > 0 && selectedIds.length === filteredIds.length;

  function toggleAll(v: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (v) filteredIds.forEach((id) => next.add(id));
      else filteredIds.forEach((id) => next.delete(id));
      return next;
    });
  }

  const toggleOne = React.useCallback((id: string, v: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (v) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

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
  // not at click time, so the note can say what is being held back.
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
  }

  const columns = React.useMemo<ColumnDef<QueueItem, unknown>[]>(
    () => [
      {
        id: "select",
        header: "",
        size: COL_W.narrow,
        enableSorting: false,
        // No meta.label: always on, out of the Columns menu; nothing to export.
        meta: { exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => (
          <CheckRow
            checked={selected.has(row.original.action.id)}
            onChange={(v) => toggleOne(row.original.action.id, v)}
            label={<span className="sr-only">Select this link</span>}
          />
        ),
      },
      {
        id: "link",
        accessorFn: (i) => i.entity?.displayUrl ?? i.action.subjectUrl ?? i.action.subjectKey,
        header: "Referring page",
        size: COL_W.primary,
        meta: { label: "Referring page" } satisfies ColumnMetaRL,
        cell: ({ row }) => <LinkCell item={row.original} />,
      },
      {
        id: "target",
        accessorFn: (i) => i.action.targetUrlKey ?? i.entity?.targetUrlKey ?? "",
        header: "Target",
        size: COL_W.text,
        meta: { label: "Target", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
        cell: ({ getValue }) => <span className="block truncate">{(getValue() as string) || "—"}</span>,
      },
      {
        id: "since",
        accessorFn: (i) => (i.entity ? BUCKET_LABEL[i.entity.bucket] : ""),
        header: "Since queued",
        size: COL_W.status,
        meta: { label: "Since queued", exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => <SinceQueuedCell item={row.original} />,
      },
      {
        id: "status",
        accessorFn: (i) => STATUS_LABEL[i.action.status],
        header: "Status",
        size: COL_W.status,
        meta: { label: "Status" } satisfies ColumnMetaRL,
        cell: ({ row }) => <StatusCell action={row.original.action} />,
      },
      {
        id: "kind",
        accessorFn: (i) => (i.action.kind === "reclaim" ? "Reclaim" : i.action.kind === "disavow-review" ? "Disavow review" : "Force index"),
        header: "What to do",
        size: COL_W.status,
        meta: { label: "What to do" } satisfies ColumnMetaRL,
        cell: ({ row }) => <KindCell action={row.original.action} />,
      },
      {
        id: "submitted",
        accessorFn: (i) => i.action.submittedAt,
        header: "Submitted",
        size: COL_W.number,
        sortDescFirst: true,
        meta: { label: "Submitted", align: "right", exportValue: ((i: QueueItem) => (i.action.submittedAt != null ? fmtDate(i.action.submittedAt) : "")) as (row: never) => unknown } satisfies ColumnMetaRL,
        cell: ({ row }) => (row.original.action.submittedAt != null ? <span className="tabular-nums">{fmtDate(row.original.action.submittedAt)}</span> : <span className="text-muted-foreground">—</span>),
      },
      {
        id: "note",
        accessorFn: (i) => i.action.notes ?? "",
        header: "Note",
        size: COL_W.text,
        enableSorting: false,
        meta: { label: "Note" } satisfies ColumnMetaRL,
        cell: ({ row }) => <NoteCell action={row.original.action} />,
      },
      {
        id: "remove",
        header: "",
        size: COL_W.number,
        enableSorting: false,
        meta: { align: "right", exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <RemoveCell action={row.original.action} />
          </div>
        ),
      },
    ],
    [selected, toggleOne],
  );

  // Still reading: a skeleton, not the empty page for a moment.
  if (actionsLive === undefined && projectId) {
    return (
      <TableFrame rows={0} density="twoLine" loading>
        <span />
      </TableFrame>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={ListChecks}
        title="Nothing queued yet"
        description={QUEUE_COPY.empty}
        action={
          <Button variant="outline" onClick={() => setFilter("backlinks", { ...((filters.backlinks as object | undefined) ?? {}), tab: "all" })}>
            Go to All links
          </Button>
        }
      />
    );
  }

  const statusFilter = (
    <Segmented<StatusFilter>
      size="default"
      label="Status"
      value={filter}
      onChange={setStatusFilter}
      options={[
        { value: "all", label: `All ${fmtInt(items.length)}` },
        ...STATUS_ORDER.map((s) => ({ value: s as StatusFilter, label: `${STATUS_LABEL[s]} ${fmtInt(counts[s])}` })),
      ]}
    />
  );

  return (
    <div className="space-y-3">
      {/* Disavow: only links marked "Disavow review" go into disavow.txt, and exporting asks first. */}
      {disavowActions.length > 0 && (
        <Note tone="warning">
          <div className="space-y-1">
            <p>
              {fmtInt(disavowActions.length)} link{disavowActions.length === 1 ? " is" : "s are"} marked for disavow review. Exporting writes {fmtInt(disavowLines)} line
              {disavowLines === 1 ? "" : "s"} for Google's disavow file. Disavowing tells Google to ignore a link; it can hurt rankings and is hard to undo, so only
              disavow links you are sure are harmful.
            </p>
            {refusedOwn.length > 0 && <p>Left out because they are on this client's own sites: {listSome(refusedOwn)}</p>}
            {refusedInvalid.length > 0 && <p>Left out because Google needs a full URL, one per line: {listSome(refusedInvalid)}</p>}
          </div>
        </Note>
      )}
      <Toolbar
        left={
          disavowActions.length === 0 ? <span className="text-xs text-muted-foreground">Mark links for disavow first; only marked links are exported.</span> : undefined
        }
        right={
          <ConfirmCost
            label="Export disavow.txt"
            variant="destructive"
            icon={<ShieldAlert aria-hidden />}
            disabled={disavowLines === 0}
            title={disavowLines === 0 ? "Mark links as Disavow review first: only those are exported" : "Download a Google disavow.txt of the links marked for disavow review"}
            onConfirm={exportDisavow}
          />
        }
      />

      {/* Select, and what to do with the selection: one bar of one height. */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-1">
        <CheckRow
          checked={allSelected}
          onChange={toggleAll}
          label={selectedIds.length > 0 ? `${fmtInt(selectedIds.length)} selected` : QUEUE_COPY.selectAll}
        />
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              size="sm"
              aria-label="Set status for the selected links"
              value=""
              onChange={(e) => {
                if (!e.target.value) return;
                void bulkSetStatus(selectedIds, e.target.value as LinkActionStatus);
                setSelected(new Set());
              }}
            >
              <option value="">{QUEUE_COPY.setStatus}</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
            <Button
              variant="outline"
              size="sm"
              title="Mark every selected link for disavow review: only marked links go into disavow.txt"
              onClick={() => {
                // A broken link to reclaim is never marked for disavow: it is a link to win back.
                const reclaim = new Set(items.filter((it) => it.action.kind === "reclaim").map((it) => it.action.id));
                void bulkSetKind(selectedIds.filter((id) => !reclaim.has(id)), "disavow-review");
                setSelected(new Set());
              }}
            >
              <ShieldAlert aria-hidden /> Mark for disavow
            </Button>
            <ConfirmCost
              label={`Remove ${fmtInt(selectedIds.length)}`}
              variant="destructive"
              size="sm"
              title="Take the selected links out of the queue. Their notes and progress are deleted."
              onConfirm={() => {
                selectedIds.forEach((id) => void removeAction(id));
                setSelected(new Set());
              }}
            />
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="space-y-3">
          <Toolbar left={statusFilter} />
          <EmptyState icon={ListChecks} title="No links with this status" description="Pick another status above." compact />
        </div>
      ) : wide ? (
        <TableFrame rows={filtered.length} density="twoLine">
          <DataTable<QueueItem>
            data={filtered}
            columns={columns}
            getRowId={(i) => i.action.id}
            searchText={(i) => `${i.entity?.displayUrl ?? i.action.subjectUrl ?? i.action.subjectKey} ${i.action.targetUrlKey ?? i.entity?.targetUrlKey ?? ""} ${i.action.notes ?? ""}`}
            searchPlaceholder="Search the queue…"
            exportName="ranklens-backlink-queue"
            totalCount={items.length}
            density="twoLine"
            toolbarLeft={statusFilter}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <Toolbar left={statusFilter} />
          <PhoneCards<QueueItem>
            rows={filtered}
            getId={(i) => i.action.id}
            title={(i) => <LinkCell item={i} />}
            stats={(i) => [
              { label: "Since queued", value: i.entity && (i.action.bucketAtQueueTime !== i.entity.bucket || i.entity.bucket === "confirmed") ? <SinceQueuedCell item={i} /> : null },
              { label: "Status", value: <StatusCell action={i.action} /> },
              { label: "What to do", value: <KindCell action={i.action} /> },
              { label: "Submitted", value: i.action.submittedAt != null ? fmtDate(i.action.submittedAt) : null },
              { label: "Note", value: <NoteCell action={i.action} /> },
              {
                label: "Select",
                value: <CheckRow checked={selected.has(i.action.id)} onChange={(v) => toggleOne(i.action.id, v)} label="Include in the bar above" />,
              },
              { label: "Remove", value: <RemoveCell action={i.action} /> },
            ]}
          />
        </div>
      )}
    </div>
  );
}
