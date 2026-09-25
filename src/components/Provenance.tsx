// ---------------------------------------------------------------------------
// Who made a record, and on what evidence — the same three pieces on every
// list Claude can write to (Work Plan, Work Log, Issues, Game Plan, Rank
// Tracker, Playbooks, Link Plan), so "did Claude put this here?" reads the
// same way everywhere.
// ---------------------------------------------------------------------------

import { Bot } from "lucide-react";
import type { Provenance } from "@/lib/provenance";
import { safeHref } from "@/lib/safeHref";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

export const isByClaude = (r: Provenance | undefined | null): boolean => r?.createdBy === "claude";

/** A small "Claude" marker for a record Claude created (or last changed, when `changed`). */
export function ClaudeBadge({ row, className }: { row: Provenance | undefined | null; className?: string }) {
  const created = row?.createdBy === "claude";
  const changed = !created && row?.updatedBy === "claude";
  if (!created && !changed) return null;
  return (
    <span
      title={created ? "Created by Claude (RankLens MCP)" : "Last changed by Claude (RankLens MCP)"}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded border border-violet-300 bg-violet-50 px-1.5 py-px text-[10px] font-medium text-violet-800",
        "dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-200",
        className,
      )}
    >
      <Bot className="h-3 w-3" />
      {created ? "Claude" : "Edited by Claude"}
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
