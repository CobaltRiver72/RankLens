// ---------------------------------------------------------------------------
// Services — what the client sells, and everything that decides whether it is
// working: the page, the keywords, the links pointing at it, and the price.
//
// Link counts and tracking state are DERIVED, never stored: the reconciled
// backlinks and the tracked-keyword roster are the record, and a copied number
// would be wrong the moment either changes.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight, Plus, Trash2, Wrench, ExternalLink } from "lucide-react";
import { db } from "@/lib/db";
import { useLinkEntities } from "@/lib/useBacklinks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { cn, fmtInt } from "@/lib/utils";
import {
  addService,
  deleteService,
  linkCountsByService,
  upsertService,
  type ServicePage,
  type ServiceTier,
} from "@/lib/client/services";
import { trackKeyword, untrackKeyword, setKeywordTier } from "@/lib/rank/roster";
import type { TrackedKeyword } from "@/lib/rank/types";

export function Services({ projectId }: { projectId: string }) {
  const services =
    useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const tracked =
    useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const links = useLinkEntities(projectId);
  const counts = React.useMemo(() => linkCountsByService(services, links), [services, links]);
  const trackedByQuery = React.useMemo(
    () => new Map(tracked.map((t) => [t.query.toLowerCase(), t])),
    [tracked],
  );

  const [openId, setOpenId] = React.useState<string | null>(null);
  const [newName, setNewName] = React.useState("");

  const sorted = React.useMemo(
    () => [...services].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)),
    [services],
  );

  async function add() {
    const n = newName.trim();
    if (!n) return;
    const id = await addService(projectId, n);
    setNewName("");
    setOpenId(id);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={newName}
          placeholder="Add a service — e.g. Ceramic Coating"
          className="h-9 max-w-xs"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        <Button size="sm" onClick={() => void add()} disabled={!newName.trim()}>
          <Plus className="h-4 w-4" /> Add service
        </Button>
      </div>

      {sorted.length === 0 ? (
        <EmptyState
          icon={Wrench}
          title="No services yet"
          description="Add what this client sells. Each one holds its page, its keywords, the brands and tiers they offer, and the links pointing at it."
        />
      ) : (
        <div className="space-y-2">
          {sorted.map((s) => (
            <ServiceCard
              key={s.id}
              service={s}
              projectId={projectId}
              counts={counts.get(s.id) ?? { links: 0, refDomains: 0 }}
              trackedByQuery={trackedByQuery}
              open={openId === s.id}
              onToggle={() => setOpenId(openId === s.id ? null : s.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ServiceCard({
  service,
  projectId,
  counts,
  trackedByQuery,
  open,
  onToggle,
}: {
  service: ServicePage;
  projectId: string;
  counts: { links: number; refDomains: number };
  trackedByQuery: Map<string, TrackedKeyword>;
  open: boolean;
  onToggle: () => void;
}) {
  const save = (p: Partial<ServicePage>) => void upsertService({ ...service, ...p });
  const kws = service.keywords ?? [];
  const money = kws.filter((k) => trackedByQuery.get(k.toLowerCase())?.tier === "money").length;

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-soft">
      <button
        className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30", open && "bg-muted/30")}
        onClick={onToggle}
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{service.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {service.url ? service.url.replace(/^https?:\/\//, "") : "No page yet"}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          <span title="Backlinks pointing at this page">
            <span className="font-semibold text-foreground">{fmtInt(counts.links)}</span> links
            {counts.refDomains > 0 && ` / ${fmtInt(counts.refDomains)} dom`}
          </span>
          <span title="Keywords on this page">
            <span className="font-semibold text-foreground">{kws.length}</span> kw
            {money > 0 && <span className="ml-1 text-primary">· {money} money</span>}
          </span>
          {(service.tiers?.length ?? 0) > 0 && <Badge variant="muted">{service.tiers!.length} tiers</Badge>}
        </span>
      </button>

      {open && (
        <div className="space-y-4 border-t px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Page URL</span>
              <span className="flex items-center gap-1">
                <Input
                  className="h-9"
                  defaultValue={service.url ?? ""}
                  placeholder="https://example.com/ceramic-coating"
                  onBlur={(e) => save({ url: e.target.value.trim() || undefined })}
                />
                {service.url && (
                  <a href={service.url} target="_blank" rel="noopener noreferrer" className="shrink-0 p-1 text-muted-foreground hover:text-primary">
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                Set this and the link count above fills itself from your imported backlinks.
              </span>
            </label>
            <ListField
              label="Brands used"
              values={service.brands ?? []}
              placeholder="e.g. Gtechniq, XPEL"
              onChange={(v) => save({ brands: v })}
            />
          </div>

          <KeywordField
            projectId={projectId}
            pageUrl={service.url}
            keywords={kws}
            trackedByQuery={trackedByQuery}
            onChange={(v) => save({ keywords: v })}
          />

          <TierEditor tiers={service.tiers ?? []} onChange={(t) => save({ tiers: t })} />

          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Notes</span>
            <textarea
              defaultValue={service.notes ?? ""}
              rows={2}
              onBlur={(e) => save({ notes: e.target.value.trim() || undefined })}
              className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
            />
          </label>

          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => void deleteService(service.id)}
            >
              <Trash2 className="h-4 w-4" /> Remove service
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A comma-or-newline list edited as one field, stored as an array. */
function ListField({
  label,
  values,
  placeholder,
  onChange,
}: {
  label: string;
  values: string[];
  placeholder?: string;
  onChange: (v: string[]) => void;
}) {
  return (
    <label className="space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Input
        className="h-9"
        defaultValue={values.join(", ")}
        placeholder={placeholder}
        onBlur={(e) =>
          onChange(
            e.target.value
              .split(/[,\n]/)
              .map((x) => x.trim())
              .filter(Boolean),
          )
        }
      />
    </label>
  );
}

/**
 * Keywords for this page, each a chip that can be pushed into the Rank Tracker
 * roster and flagged as money.
 *
 * The chip writes trackedKeyword directly, so a keyword named here is tracked
 * everywhere — there is no second keyword list to keep in step.
 */
function KeywordField({
  projectId,
  pageUrl,
  keywords,
  trackedByQuery,
  onChange,
}: {
  projectId: string;
  pageUrl?: string;
  keywords: string[];
  trackedByQuery: Map<string, TrackedKeyword>;
  onChange: (v: string[]) => void;
}) {
  const [draft, setDraft] = React.useState("");

  function addMany(raw: string) {
    const next = [...keywords];
    for (const k of raw.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
      if (!next.some((e) => e.toLowerCase() === k.toLowerCase())) next.push(k);
    }
    onChange(next);
    setDraft("");
  }

  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">Target keywords</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {keywords.map((k) => {
          const t = trackedByQuery.get(k.toLowerCase());
          const isMoney = t?.tier === "money";
          const isTracked = t?.status === "active";
          return (
            <span
              key={k}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs",
                isMoney ? "border-primary bg-primary/10" : "bg-card",
              )}
            >
              <span>{k}</span>
              <button
                type="button"
                title={isMoney ? "Money keyword — click to unmark" : "Mark as a money keyword"}
                className={cn("px-0.5 font-semibold", isMoney ? "text-primary" : "text-muted-foreground hover:text-foreground")}
                onClick={() => {
                  if (isMoney) void setKeywordTier(projectId, k, undefined);
                  else void trackKeyword(projectId, k, { tier: "money", pageUrl });
                }}
              >
                $
              </button>
              <button
                type="button"
                title={isTracked ? "Tracked in Rank Tracker — click to retire" : "Track rankings for this keyword"}
                className={cn("px-0.5", isTracked ? "text-emerald-600" : "text-muted-foreground hover:text-foreground")}
                onClick={() => {
                  if (isTracked) void untrackKeyword(projectId, k);
                  else void trackKeyword(projectId, k, { pageUrl });
                }}
              >
                ●
              </button>
              <button
                type="button"
                title="Remove from this page"
                className="px-0.5 text-muted-foreground hover:text-destructive"
                onClick={() => onChange(keywords.filter((x) => x !== k))}
              >
                ×
              </button>
            </span>
          );
        })}
      </div>
      <Input
        className="h-8 max-w-md"
        value={draft}
        placeholder="Add keywords — comma separated, Enter to add"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) {
            e.preventDefault();
            addMany(draft);
          }
        }}
      />
      <p className="text-[11px] text-muted-foreground">
        ● tracks rankings in Rank Tracker · $ marks it a money keyword. Both write the same roster,
        so nothing has to be kept in step by hand.
      </p>
    </div>
  );
}

function TierEditor({ tiers, onChange }: { tiers: ServiceTier[]; onChange: (t: ServiceTier[]) => void }) {
  function set(i: number, patch: Partial<ServiceTier>) {
    onChange(tiers.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">Tiers &amp; pricing</span>
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange([...tiers, { name: "" }])}>
          + add tier
        </button>
      </div>
      {tiers.length === 0 ? (
        <p className="text-xs text-muted-foreground">No tiers yet.</p>
      ) : (
        <div className="space-y-1.5">
          {tiers.map((t, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Input className="h-8 w-40" value={t.name} placeholder="Tier name" onChange={(e) => set(i, { name: e.target.value })} />
              <Input className="h-8 w-28" value={t.price ?? ""} placeholder="Price" onChange={(e) => set(i, { price: e.target.value })} />
              <Input className="h-8 w-32" value={t.warranty ?? ""} placeholder="Warranty" onChange={(e) => set(i, { warranty: e.target.value })} />
              <Input className="h-8 min-w-[10rem] flex-1" value={t.notes ?? ""} placeholder="Notes" onChange={(e) => set(i, { notes: e.target.value })} />
              <button type="button" className="p-1 text-muted-foreground hover:text-destructive" onClick={() => onChange(tiers.filter((_, idx) => idx !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
