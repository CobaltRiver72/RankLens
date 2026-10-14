// ---------------------------------------------------------------------------
// Who made a record, and on what evidence — the same three pieces on every
// list Claude can write to (Work Plan, Work Log, Issues, Game Plan, Rank
// Tracker, Playbooks, Link Plan), so "did Claude put this here?" reads the
// same way everywhere.
// ---------------------------------------------------------------------------

import type { Provenance } from "@/lib/provenance";
import { safeHref } from "@/lib/safeHref";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

export const isByClaude = (r: Provenance | undefined | null): boolean => r?.createdBy === "claude";

/**
 * A quiet ✦ after a record Claude created (or last changed): no box, no word. Hover or focus says who, and on what evidence.
 * The "By Claude / By you" filter above each list is where Claude's records are picked out; the mark only confirms it on the row.
 */
export function ClaudeBadge({ row, className }: { row: Provenance | undefined | null; className?: string }) {
  const created = row?.createdBy === "claude";
  const changed = !created && row?.updatedBy === "claude";
  if (!created && !changed) return null;
  const who = created ? "Added by Claude (RankLens MCP)" : "Last changed by Claude (RankLens MCP)";
  const title = row?.evidence ? `${who}\nEvidence: ${row.evidence}` : who;
  return (
    <span
      title={title}
      aria-label={who}
      role="img"
      tabIndex={0}
      className={cn(
        "inline-flex shrink-0 cursor-help select-none items-center text-[13px] leading-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
        created ? "text-violet-500/70 dark:text-violet-300/70" : "text-muted-foreground/60",
        className,
      )}
    >
      ✦
    </span>
  );
}

/** The evidence a record was based on: a link when it is a URL, text otherwise (a vault path is not a web address). */
export function EvidenceLine({ evidence, className }: { evidence?: string | null; className?: string }) {
  if (!evidence) return null;
  const href = /^https?:\/\//i.test(evidence) ? safeHref(evidence) : undefined;
  return (
    <div className={cn("truncate text-[11px] text-muted-foreground", className)} title={evidence}>
      <span className="font-medium">Evidence:</span>{" "}
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          {evidence}
        </a>
      ) : (
        <span className="font-mono">{evidence}</span>
      )}
    </div>
  );
}

export type ByFilter = "all" | "claude" | "you";

export function matchesBy(r: Provenance | undefined | null, f: ByFilter): boolean {
  if (f === "all") return true;
  return f === "claude" ? isByClaude(r) : !isByClaude(r);
}

/** "All / By Claude / By you" — the filter every Claude-writable list carries. */
export function ByFilterSwitch({
  value,
  onChange,
  counts,
  size = "default",
}: {
  value: ByFilter;
  onChange: (v: ByFilter) => void;
  counts?: { claude: number; total: number };
  size?: "sm" | "default";
}) {
  return (
    <Segmented
      size={size}
      label="Created by"
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: "All" },
        { value: "claude", label: counts ? `By Claude (${counts.claude})` : "By Claude" },
        { value: "you", label: counts ? `By you (${counts.total - counts.claude})` : "By you" },
      ]}
    />
  );
}
