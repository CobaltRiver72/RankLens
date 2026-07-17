// ---------------------------------------------------------------------------
// Backlink module — preset filters + chip row.
//
// Presets are pure predicates over a LinkEntity. The chip row mirrors the
// visual of src/components/PresetChips.tsx (rounded-full, exclusive select).
// ---------------------------------------------------------------------------

import type { LinkEntity } from "@/lib/backlinks/types";
import { isEditableLink } from "@/lib/backlinks/linkType";
import { cn } from "@/lib/utils";

export interface BacklinkPreset {
  key: string;
  label: string;
  hint: string;
  predicate: (e: LinkEntity) => boolean;
}

export const BACKLINK_PRESETS: BacklinkPreset[] = [
  {
    key: "all",
    label: "All",
    hint: "Every reconciled link.",
    predicate: () => true,
  },
  {
    key: "confirmed",
    label: "Confirmed",
    hint: "In the GSC export and in a crawler tool.",
    predicate: (e) => e.bucket === "confirmed",
  },
  {
    key: "editable",
    label: "Editable (fixable)",
    hint: "Profiles, citations, directories & socials — listings you control and can fix NAP on. Best-effort shortlist; still verify each.",
    predicate: (e) => isEditableLink(e),
  },
  {
    key: "ahrefs-only",
    label: "Ahrefs only",
    hint: "Found by Ahrefs only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inAhrefs && !e.inSemrush && !e.inMangools && e.gsc === "none",
  },
  {
    key: "semrush-only",
    label: "Semrush only",
    hint: "Found by Semrush only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inSemrush && !e.inAhrefs && !e.inMangools && e.gsc === "none",
  },
  {
    key: "mangools-only",
    label: "Mangools only",
    hint: "Found by Mangools only (no other crawler, not in the GSC export).",
    predicate: (e) => e.inMangools && !e.inAhrefs && !e.inSemrush && e.gsc === "none",
  },
  {
    key: "gsc-only",
    label: "GSC only",
    hint: "In the GSC export but no crawler tool has the link.",
    predicate: (e) => e.bucket === "gsc-only",
  },
  {
    key: "not-in-gsc-export",
    label: "Not in GSC export",
    hint: "A crawler found it but it is not in the GSC export — absence is not proof Google ignores it.",
    predicate: (e) => e.gsc === "none" && (e.inAhrefs || e.inSemrush || e.inMangools),
  },
  {
    key: "dofollow",
    label: "Dofollow",
    hint: "Links with no rel=nofollow restriction.",
    predicate: (e) => !e.nofollow,
  },
  {
    key: "nofollow-ugc",
    label: "Nofollow/UGC",
    hint: "Nofollow, UGC, or sponsored links.",
    predicate: (e) => e.nofollow || e.ugc || e.sponsored,
  },
  {
    key: "lost",
    label: "Lost",
    hint: "Reported lost by Ahrefs, Semrush, or Mangools.",
    predicate: (e) => !!e.ahrefsLost || !!e.semrushLost || !!e.mangoolsLost,
  },
];

export function BacklinkPresetChips({
  activeKey,
  onChange,
}: {
  activeKey: string | null;
  onChange: (k: string | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {BACKLINK_PRESETS.map((p) => {
        const on = activeKey === p.key;
        return (
          <button
            key={p.key}
            title={p.hint}
            onClick={() => onChange(on ? null : p.key)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              on
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}
