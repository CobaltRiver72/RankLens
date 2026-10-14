// ---------------------------------------------------------------------------
// Backlink module — the pieces of the per-client Source Library gap checklist.
//
// The Sources tab draws these as table columns (and as phone cards); SourceGapRow
// below is the same pieces in one wrapping row. Present rows show the tool-presence
// chips (who saw this source); missing rows offer "Add to plan" or, once queued,
// an inline citation-status control (To do / Submitted / Live) + a remove.
// Citations are tracked as LinkActions (kind "citation"); "indexed" is reused to
// mean "live/listed" — see sources.ts.
// ---------------------------------------------------------------------------

import { Archive, ExternalLink, Plus, Trash2 } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Select } from "@/components/ui/field";
import { ToolChips } from "@/views/backlinks/badges";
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

/** What a source applies to, in words a shop owner uses. */
export const APPLIES_TO_LABEL: Record<SourceAppliesTo, string> = {
  gmb: "Google profile",
  website: "Website",
  both: "Google profile + website",
};

export const PRIORITY_LABEL: Record<SourcePriority, string> = {
  "must-have": "Must have",
  core: "Core",
  recommended: "Recommended",
  optional: "Optional",
};

// --- Citation status control (todo / submitted / live) -----------------------
// LinkActionStatus "indexed" is reused as "Live/listed" for citations.

const CITATION_STATUS_ORDER: LinkActionStatus[] = ["todo", "submitted", "indexed"];

const CITATION_STATUS_LABEL: Partial<Record<LinkActionStatus, string>> = {
  todo: "To do",
  submitted: "Submitted",
  indexed: "Live",
};

/** Inline citation-status picker (the shared Select, h-8 inside a row). */
function CitationStatusSelect({
  value,
  onChange,
}: {
  value: LinkActionStatus;
  onChange: (s: LinkActionStatus) => void;
}) {
  const known = value in CITATION_STATUS_LABEL ? value : "todo";
  return (
    <Select size="sm" className="w-32" value={known} aria-label="Citation status" onChange={(e) => onChange(e.target.value as LinkActionStatus)}>
      {CITATION_STATUS_ORDER.map((s) => (
        <option key={s} value={s}>
          {CITATION_STATUS_LABEL[s]}
        </option>
      ))}
    </Select>
  );
}

// --- Pieces of a row ----------------------------------------------------------

/** Where a row's name should open: the client's listing if there is one, else where to submit, else the homepage, else the bare domain. */
function sourceHref(row: GapRow): { href: string | undefined; subtitle: string } {
  const { entry } = row;
  // Present + link-level import → link to the client's actual listing page from
  // the imported data. Otherwise (missing, or domain-only import) fall back to
  // the source's submit/homepage so the link still goes somewhere useful. Each
  // candidate through safeHref: the listing comes from an import and submit /
  // homepage are free text (synced to every teammate), and a "javascript:" one
  // would run on click — a refused candidate is skipped like a missing one.
  const listingUrl = safeHref(row.matchedUrl);
  const href = listingUrl ?? safeHref(entry.submitUrl) ?? safeHref(entry.homepageUrl) ?? safeHref(entry.domainKey);
  // Subtitle: show the real listing URL when we have one, else the source domain.
  const subtitle = listingUrl ? listingUrl.replace(/^https?:\/\//i, "") : entry.domainKey;
  return { href, subtitle };
}

/** The name (a link) and, under it, the listing URL or the source's domain. */
export function SourceName({ row }: { row: GapRow }) {
  const { href, subtitle } = sourceHref(row);
  const name = row.entry.name;
  return (
    <div className="min-w-0">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={name}
          className="flex min-w-0 items-center gap-1 font-medium text-foreground hover:text-primary hover:underline"
        >
          <span className="truncate">{name}</span>
          <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
        </a>
      ) : (
        <span className="block truncate font-medium" title={name}>
          {name}
        </span>
      )}
      <div className="truncate text-xs text-muted-foreground" title={subtitle}>
        {subtitle}
      </div>
    </div>
  );
}

/** Only what differs: "Must have" when it is, and who it applies to when that is not both. Null when there is nothing to say. */
export function SourceFlags({ entry }: { entry: GapRow["entry"] }) {
  const must = entry.priority === "must-have";
  const only = entry.appliesTo !== "both";
  if (!must && !only) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {must && <Chip variant="warning">{PRIORITY_LABEL["must-have"]}</Chip>}
      {only && <Chip variant="neutral">{APPLIES_TO_LABEL[entry.appliesTo]}</Chip>}
    </div>
  );
}

/** "DR 45", or nothing. */
export function sourceDr(row: GapRow): number | undefined {
  const dr = row.domainRating ?? row.entry.defaultDr;
  return dr != null && !Number.isNaN(dr) ? Math.round(dr) : undefined;
}

/** Which tools saw this source on the client's site. */
export function SourceSeenBy({ row }: { row: GapRow }) {
  if (!row.present) return null;
  return (
    <ToolChips
      gsc={row.inGsc ? "domain" : "none"}
      inAhrefs={row.inAhrefs}
      inSemrush={row.inSemrush}
      inMangools={row.inMangools}
      inDataforseo={row.inDataforseo}
    />
  );
}

/**
 * Present / Missing, and what to do about it: "Add to plan" for a missing source; once queued, its citation status and a remove.
 * Present used to win outright, which stranded the citation: the moment a queued source was detected, its status control and its
 * remove button both disappeared while the action stayed in the database. The plan could only ever grow — you could not retire a
 * source once the link you asked for actually landed.
 */
export function SourceStatus({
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
  const removeFromPlan = (label: string) => (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0"
      title={label}
      aria-label="Remove from plan"
      onClick={() => void unqueueCitation(projectId, entry.domainKey)}
    >
      <Trash2 aria-hidden />
    </Button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {present ? (
        <>
          <Chip variant="good">Present</Chip>
          {citationStatus !== undefined && removeFromPlan("Done — remove from plan")}
        </>
      ) : citationStatus !== undefined ? (
        <>
          <CitationStatusSelect value={citationStatus} onChange={(s) => void setCitationStatus(projectId, entry.domainKey, s)} />
          {removeFromPlan("Remove from plan")}
        </>
      ) : (
        <>
          <Chip variant="warning">Missing</Chip>
          <Button type="button" variant="outline" size="sm" onClick={() => void queueCitation(projectId, entry)}>
            <Plus aria-hidden /> Add to plan
          </Button>
        </>
      )}
    </div>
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
  const { entry } = row;
  const dr = sourceDr(row);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-56">
        <SourceName row={row} />
      </div>
      <SourceFlags entry={entry} />
      {/* Library actions — distinct from the plan actions on the right, which are
          about THIS client's citation queue rather than the shared library. */}
      <LibraryRowMenu entry={entry} />
      {dr != null && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">DR {dr}</span>}
      <SourceSeenBy row={row} />
      <SourceStatus row={row} projectId={projectId} citationStatus={citationStatus} />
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

/**
 * One quiet look for every category (the words carry the meaning; twelve colours made the Domains table a rainbow). Kept as a
 * per-category map because other screens import it; they all read the same.
 */
const TAG_TONE = "border-border bg-muted text-foreground";
export const CATEGORY_TONE: Record<BuiltinSourceCategory, string> = {
  pr: TAG_TONE,
  news: TAG_TONE,
  citation: TAG_TONE,
  "guest-post": TAG_TONE,
  social: TAG_TONE,
  bio: TAG_TONE,
  directory: TAG_TONE,
  review: TAG_TONE,
  industry: TAG_TONE,
  maps: TAG_TONE,
  "data-aggregator": TAG_TONE,
  other: TAG_TONE,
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

/** The look of a category chip: the same quiet one for every category, built-in or the operator's own. */
export function categoryTone(cat: string): string {
  return isBuiltinCategory(cat) ? CATEGORY_TONE[cat] : TAG_TONE;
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
 * Delete asks first and states the blast radius, because the library is global:
 * one click here would remove a source for all 35 clients.
 */
export function LibraryRowMenu({ entry }: { entry: GapRow["entry"] }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        onClick={() => void setSourceActive(entry.id, !entry.active)}
        title={
          entry.active
            ? `Archive ${entry.name} — keeps the record, drops it out of the checklist`
            : `Restore ${entry.name} to the checklist`
        }
        aria-label={entry.active ? `Archive ${entry.name}` : `Restore ${entry.name}`}
      >
        <Archive aria-hidden />
      </Button>
      <ConfirmCost
        label="Delete for all"
        variant="ghost"
        size="xs"
        className="text-bad hover:text-bad"
        icon={<Trash2 aria-hidden />}
        title={`Remove ${entry.name} from the source library, for every client`}
        onConfirm={() => void deleteSource(entry.id)}
      />
    </div>
  );
}
