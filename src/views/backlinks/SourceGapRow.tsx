// ---------------------------------------------------------------------------
// Backlink module — one row of the per-client Source Library gap checklist.
//
// Presentational + light action wiring. Present rows show the tool-presence
// chips (who saw this source); missing rows offer "Add to plan" or, once queued,
// an inline citation-status control (To do / Submitted / Live) + a remove.
// Citations are tracked as LinkActions (kind "citation"); "indexed" is reused to
// mean "live/listed" — see sources.ts.
// ---------------------------------------------------------------------------

import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, ExternalLink, Plus, Trash2 } from "lucide-react";
import type {
  LinkActionStatus,
  SourceAppliesTo,
  SourceCategory,
  SourceGapRow as GapRow,
  SourcePriority,
} from "@/lib/backlinks/types";
import { queueCitation, setCitationStatus, unqueueCitation } from "@/lib/backlinks/sources";
import { Badge } from "@/components/ui/badge";
import { ToolChips } from "@/views/backlinks/badges";
import { cn } from "@/lib/utils";

// --- Labels (local; Source Library wording is not backlink-link copy) --------

export const CATEGORY_LABEL: Record<SourceCategory, string> = {
  citation: "Citation",
  "data-aggregator": "Data aggregator",
  social: "Social",
  bio: "Bio / profile",
  "guest-post": "Guest post",
  pr: "PR / news",
  directory: "Directory",
  review: "Review",
  industry: "Industry",
  maps: "Maps",
  other: "Other",
};

/** Display order for category sections + filter chips. */
export const CATEGORY_ORDER: SourceCategory[] = [
  "citation",
  "data-aggregator",
  "social",
  "bio",
  "guest-post",
  "pr",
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
  // the source's submit/homepage so the link still goes somewhere useful.
  const listingUrl = row.matchedUrl
    ? /^https?:\/\//i.test(row.matchedUrl)
      ? row.matchedUrl
      : `https://${row.matchedUrl}`
    : undefined;
  const href = listingUrl || entry.submitUrl || entry.homepageUrl || `https://${entry.domainKey}`;
  // Subtitle: show the real listing URL when we have one, else the source domain.
  const subtitle = listingUrl ? listingUrl.replace(/^https?:\/\//i, "") : entry.domainKey;

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 text-sm">
      {/* Name + link */}
      <div className="min-w-0 flex-1">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary hover:underline"
        >
          <span className="truncate">{entry.name}</span>
          <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
        </a>
        <div className="truncate text-xs text-muted-foreground" title={subtitle}>{subtitle}</div>
      </div>

      {/* Meta badges */}
      <div className="hidden items-center gap-1.5 sm:flex">
        <Badge variant="outline">{CATEGORY_LABEL[entry.category]}</Badge>
        <Badge variant="muted">{APPLIES_TO_LABEL[entry.appliesTo]}</Badge>
        <Badge variant={PRIORITY_VARIANT[entry.priority]}>{PRIORITY_LABEL[entry.priority]}</Badge>
      </div>

      {/* DR */}
      <div className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
        {dr != null && !Number.isNaN(dr) ? `DR ${Math.round(dr)}` : ""}
      </div>

      {/* Status */}
      <div className="flex w-[15.5rem] shrink-0 items-center justify-end gap-2">
        {present ? (
          <>
            <Badge variant="success">Present ✓</Badge>
            <ToolChips
              gsc={row.inGsc ? "domain" : "none"}
              inAhrefs={row.inAhrefs}
              inSemrush={row.inSemrush}
              inMangools={row.inMangools}
            />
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
export const CATEGORY_SHORT: Record<SourceCategory, string> = {
  citation: "Citation",
  "data-aggregator": "Aggregator",
  social: "Social",
  bio: "Bio",
  "guest-post": "Guest",
  pr: "PR",
  directory: "Directory",
  review: "Review",
  industry: "Niche",
  maps: "Maps",
  other: "Other",
};

/** Per-category chip colours. PR is deliberately distinct: it is the one the
 *  operator scans for, across 300+ syndicated news domains. */
export const CATEGORY_TONE: Record<SourceCategory, string> = {
  pr: "border-fuchsia-300 bg-fuchsia-50 text-fuchsia-700 dark:border-fuchsia-900 dark:bg-fuchsia-950/40 dark:text-fuchsia-300",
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
