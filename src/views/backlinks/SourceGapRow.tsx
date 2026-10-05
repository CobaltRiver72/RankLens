// ---------------------------------------------------------------------------
// Backlink module — one row of the per-client Source Library gap checklist.
//
// Presentational + light action wiring. Present rows show the tool-presence
// chips (who saw this source); missing rows offer "Add to plan" or, once queued,
// an inline citation-status control (To do / Submitted / Live) + a remove.
// Citations are tracked as LinkActions (kind "citation"); "indexed" is reused to
// mean "live/listed" — see sources.ts.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Select from "@radix-ui/react-select";
import { Archive, Check, ChevronDown, ExternalLink, Plus, Trash2 } from "lucide-react";
import type {
  LinkActionStatus,
  SourceAppliesTo,
  BuiltinSourceCategory,
  SourceGapRow as GapRow,
  SourcePriority,
} from "@/lib/backlinks/types";
import {
  deleteSource,
  queueCitation,
  setCitationStatus,
  setSourceActive,
  unqueueCitation,
} from "@/lib/backlinks/sources";
import { Badge } from "@/components/ui/badge";
import { ToolChips } from "@/views/backlinks/badges";
import { cn } from "@/lib/utils";
import { safeHref } from "@/lib/safeHref";

// --- Labels (local; Source Library wording is not backlink-link copy) --------

export const CATEGORY_LABEL: Record<BuiltinSourceCategory, string> = {
  citation: "Citation",
  "data-aggregator": "Data aggregator",
  social: "Social",
  bio: "Bio / profile",
  "guest-post": "Guest post",
  pr: "PR",
  news: "News",
  directory: "Directory",
  review: "Review",
  industry: "Industry",
  maps: "Maps",
  other: "Other",
};

/** Display order for category sections + filter chips. */
export const CATEGORY_ORDER: BuiltinSourceCategory[] = [
  "citation",
  "data-aggregator",
  "social",
  "bio",
  "guest-post",
  "pr",
  "news",
  "directory",
  "review",
  "industry",
  "maps",
  "other",
];

const APPLIES_TO_LABEL: Record<SourceAppliesTo, string> = {
  gmb: "GMB",
  website: "Website",
  both: "GMB + Website",
};

const PRIORITY_LABEL: Record<SourcePriority, string> = {
  "must-have": "Must-have",
  core: "Core",
  recommended: "Recommended",
  optional: "Optional",
};

const PRIORITY_VARIANT: Record<SourcePriority, "default" | "secondary" | "muted" | "danger"> = {
  "must-have": "danger", // pre-launch baseline — stands out when missing
  core: "default",
  recommended: "secondary",
  optional: "muted",
};

// --- Citation status control (todo / submitted / live) -----------------------
// LinkActionStatus "indexed" is reused as "Live/listed" for citations.

const CITATION_STATUS_ORDER: LinkActionStatus[] = ["todo", "submitted", "indexed"];

const CITATION_STATUS_LABEL: Partial<Record<LinkActionStatus, string>> = {
  todo: "To do",
  submitted: "Submitted",
  indexed: "Live",
};

const CITATION_STATUS_BADGE: Partial<Record<LinkActionStatus, string>> = {
  todo: "border-transparent bg-secondary text-secondary-foreground",
  submitted: "border-transparent bg-primary/10 text-primary",
  indexed: "border-transparent bg-emerald-50 text-emerald-700",
};

/** Inline citation-status Select styled as a badge (mirrors the Action Queue). */
function CitationStatusSelect({
  value,
  onChange,
}: {
  value: LinkActionStatus;
  onChange: (s: LinkActionStatus) => void;
}) {
  const known = value in CITATION_STATUS_BADGE ? value : "todo";
  return (
    <Select.Root value={known} onValueChange={(v) => onChange(v as LinkActionStatus)}>
      <Select.Trigger
        className={cn(
          "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
          CITATION_STATUS_BADGE[known],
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
            {CITATION_STATUS_ORDER.map((s) => (
              <Select.Item
                key={s}
                value={s}
                className="relative flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pr-8 text-sm outline-none data-[highlighted]:bg-accent"
              >
                <Select.ItemText>{CITATION_STATUS_LABEL[s]}</Select.ItemText>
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

// --- Row ---------------------------------------------------------------------

export function SourceGapRow({
  row,
  projectId,
  citationStatus,
}: {
  row: GapRow;
  projectId: string;
  /** Current citation status when queued (undefined = not queued). */
  citationStatus?: LinkActionStatus;
}) {
  const { entry, present } = row;
  const dr = row.domainRating ?? entry.defaultDr;

  // Present + link-level import → link to the client's actual listing page from
  // the imported data. Otherwise (missing, or domain-only import) fall back to
  // the source's submit/homepage so the link still goes somewhere useful. Each
  // candidate through safeHref: the listing comes from an import and submit /
  // homepage are free text (synced to every teammate), and a "javascript:" one
  // would run on click — a refused candidate is skipped like a missing one.
  const listingUrl = safeHref(row.matchedUrl);
  const href =
    listingUrl ?? safeHref(entry.submitUrl) ?? safeHref(entry.homepageUrl) ?? safeHref(entry.domainKey);
  // Subtitle: show the real listing URL when we have one, else the source domain.
  const subtitle = listingUrl ? listingUrl.replace(/^https?:\/\//i, "") : entry.domainKey;

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 text-sm">
      {/* Name + link */}
      <div className="min-w-0 flex-1">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary hover:underline"
          >
            <span className="truncate">{entry.name}</span>
            <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
          </a>
        ) : (
          <span className="block truncate font-medium">{entry.name}</span>
        )}
        <div className="truncate text-xs text-muted-foreground" title={subtitle}>{subtitle}</div>
      </div>

      {/* Meta badges */}
      <div className="hidden items-center gap-1.5 sm:flex">
        <Badge variant="outline">{categoryLabel(entry.category)}</Badge>
        <Badge variant="muted">{APPLIES_TO_LABEL[entry.appliesTo]}</Badge>
        <Badge variant={PRIORITY_VARIANT[entry.priority]}>{PRIORITY_LABEL[entry.priority]}</Badge>
      </div>

      {/* Library actions — distinct from the plan actions on the right, which are
          about THIS client's citation queue rather than the shared library. */}
      <LibraryRowMenu entry={entry} />

      {/* DR */}
      <div className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
        {dr != null && !Number.isNaN(dr) ? `DR ${Math.round(dr)}` : ""}
      </div>

      {/* Status */}
      <div className="flex w-[17rem] shrink-0 items-center justify-end gap-2">
        {present ? (
          <>
            <Badge variant="success">Present ✓</Badge>
            <ToolChips
              gsc={row.inGsc ? "domain" : "none"}
              inAhrefs={row.inAhrefs}
              inSemrush={row.inSemrush}
              inMangools={row.inMangools}
              inDataforseo={row.inDataforseo}
            />
            {/* Present used to win outright, which stranded the citation: the
                moment a queued source was detected, its status control and its
                remove button both disappeared while the action stayed in the
                database. The plan could only ever grow — you could not retire a
                source once the link you asked for actually landed. */}
            {citationStatus !== undefined && (
              <button
                type="button"
                title="Done — remove from plan"
                aria-label="Remove from plan"
                onClick={() => void unqueueCitation(projectId, entry.domainKey)}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </>
        ) : citationStatus !== undefined ? (
          <>
            <CitationStatusSelect
              value={citationStatus}
              onChange={(s) => void setCitationStatus(projectId, entry.domainKey, s)}
            />
            <button
              type="button"
              title="Remove from plan"
              aria-label="Remove from plan"
              onClick={() => void unqueueCitation(projectId, entry.domainKey)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <>
            <Badge variant="warning">Missing</Badge>
            <button
              type="button"
              onClick={() => void queueCitation(projectId, entry)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-input bg-card px-2.5 text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <Plus className="h-3.5 w-3.5" /> Add to plan
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Compact labels for the in-table chip.
 *
 * The full labels are for menus and section headers where there is room. In a
 * 110px cell repeated a thousand times, "Data aggregator" truncates to
 * something unreadable, and an unreadable label is worse than a short one
 * because the whole purpose is recognition at a glance.
 */
export const CATEGORY_SHORT: Record<BuiltinSourceCategory, string> = {
  citation: "Citation",
  "data-aggregator": "Aggregator",
  social: "Social",
  bio: "Bio",
  "guest-post": "Guest",
  pr: "PR",
  news: "News",
  directory: "Directory",
  review: "Review",
  industry: "Niche",
  maps: "Maps",
  other: "Other",
};

/** Per-category chip colours. PR is deliberately distinct: it is the one the
 *  operator scans for, across 300+ syndicated news domains. */
export const CATEGORY_TONE: Record<BuiltinSourceCategory, string> = {
  pr: "border-fuchsia-300 bg-fuchsia-50 text-fuchsia-700 dark:border-fuchsia-900 dark:bg-fuchsia-950/40 dark:text-fuchsia-300",
  news: "border-blue-400 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300",
  citation: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300",
  "guest-post": "border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-300",
  social: "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-300",
  bio: "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-300",
  directory: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300",
  review: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
  industry: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300",
  maps: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300",
  "data-aggregator": "border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-900 dark:bg-cyan-950/40 dark:text-cyan-300",
  other: "border-zinc-300 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-400",
};

// --- resolving a category that may be operator-defined ----------------------

const BUILTIN = new Set<string>(CATEGORY_ORDER);

export function isBuiltinCategory(cat: string): cat is BuiltinSourceCategory {
  return BUILTIN.has(cat);
}

/**
 * A custom category's stored value IS its label — the operator typed it — so it
 * only needs tidying for display, not translating.
 */
export function categoryLabel(cat: string): string {
  return isBuiltinCategory(cat) ? CATEGORY_LABEL[cat] : cat;
}

export function categoryShort(cat: string): string {
  if (isBuiltinCategory(cat)) return CATEGORY_SHORT[cat];
  // Narrow cell: first word, and only as much of it as will read.
  const first = cat.split(/[\s/]+/)[0];
  return first.length > 11 ? `${first.slice(0, 10)}…` : first;
}

/**
 * Ten interchangeable palettes, picked by a hash of the name.
 *
 * Deterministic on purpose: a category must keep the same colour between
 * sessions and across clients, or the colour stops being a recognition cue and
 * becomes noise. Cycling a counter would give a different colour depending on
 * what order the library happened to load in.
 */
const CUSTOM_TONES = [
  "border-lime-300 bg-lime-50 text-lime-800 dark:border-lime-900 dark:bg-lime-950/40 dark:text-lime-300",
  "border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300",
  "border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-900 dark:bg-purple-950/40 dark:text-purple-300",
  "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300",
  "border-pink-300 bg-pink-50 text-pink-700 dark:border-pink-900 dark:bg-pink-950/40 dark:text-pink-300",
  "border-yellow-300 bg-yellow-50 text-yellow-800 dark:border-yellow-900 dark:bg-yellow-950/40 dark:text-yellow-300",
  "border-green-300 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950/40 dark:text-green-300",
  "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300",
  "border-stone-300 bg-stone-50 text-stone-700 dark:border-stone-700 dark:bg-stone-900/60 dark:text-stone-300",
  "border-cyan-300 bg-cyan-50 text-cyan-800 dark:border-cyan-900 dark:bg-cyan-950/40 dark:text-cyan-300",
];

export function categoryTone(cat: string): string {
  if (isBuiltinCategory(cat)) return CATEGORY_TONE[cat];
  let h = 0;
  for (let i = 0; i < cat.length; i++) h = (h * 31 + cat.charCodeAt(i)) >>> 0;
  return CUSTOM_TONES[h % CUSTOM_TONES.length];
}

/**
 * Per-row archive / delete for the shared library.
 *
 * This row already had a trash icon labelled "Remove from plan", which unqueues
 * a citation for the current client and leaves the source in place. Anyone
 * wanting the SOURCE gone clicked it, watched the row stay, and concluded it
 * could not be done — the action existed only inside the Manage library dialog,
 * which is not where the hand is.
 *
 * Delete is two-step and states the blast radius, because the library is global:
 * one click here would remove a source for all 35 clients.
 */
function LibraryRowMenu({ entry }: { entry: GapRow["entry"] }) {
  const [confirming, setConfirming] = React.useState(false);

  React.useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  if (confirming) {
    return (
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => void deleteSource(entry.id)}
          className="rounded-md border border-destructive px-1.5 py-0.5 text-[10px] font-medium text-destructive transition-colors hover:bg-destructive/10"
          title="Removes this source for every client"
        >
          Delete for all
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="rounded-md px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => void setSourceActive(entry.id, !entry.active)}
        title={
          entry.active
            ? `Archive ${entry.name} — keeps the record, drops it out of the checklist`
            : `Restore ${entry.name} to the checklist`
        }
        aria-label={entry.active ? `Archive ${entry.name}` : `Restore ${entry.name}`}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Archive className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        title={`Remove ${entry.name} from the source library (asks first)`}
        aria-label={`Remove ${entry.name} from the library`}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
