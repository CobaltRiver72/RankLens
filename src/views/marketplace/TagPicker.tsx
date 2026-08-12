// ---------------------------------------------------------------------------
// The tag editor. ONE component for both places tags are chosen — the import
// confirm dialog (tags applied to everything the import touches) and the vendor
// detail sheet (tags on one vendor) — so the two can't disagree about what
// counts as a duplicate, what gets trimmed, or how a preset is spelled.
//
// Presentation only: it owns no persistence. The dialog holds its selection in
// component state until Run; the detail sheet writes through on every change.
// ---------------------------------------------------------------------------

import * as React from "react";
import { X, Plus } from "lucide-react";
import { VENDOR_TAG_PRESETS } from "@/lib/marketplace/types";
import { normalizeTags } from "@/lib/marketplace/tags";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function TagPicker({
  value,
  onChange,
  /** Extra tags already in use elsewhere in the database, offered alongside the presets. */
  suggestions = [],
  disabled,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  disabled?: boolean;
}) {
  const [draft, setDraft] = React.useState("");

  const selectedKeys = React.useMemo(() => new Set(value.map((t) => t.toLowerCase())), [value]);

  // Presets first (they define the canonical spelling), then anything already in
  // use that isn't a preset — so re-tagging reuses existing labels rather than
  // minting near-duplicates.
  const options = React.useMemo(() => {
    const presetKeys = new Set(VENDOR_TAG_PRESETS.map((p) => p.toLowerCase()));
    const extra = normalizeTags(suggestions).filter((s) => !presetKeys.has(s.toLowerCase()));
    return [...VENDOR_TAG_PRESETS, ...extra];
  }, [suggestions]);

  function toggle(tag: string) {
    if (disabled) return;
    onChange(
      selectedKeys.has(tag.toLowerCase())
        ? value.filter((t) => t.toLowerCase() !== tag.toLowerCase())
        : normalizeTags([...value, tag]),
    );
  }

  /**
   * Commits on Enter and on the + button ONLY — deliberately not on blur.
   *
   * The detail sheet writes through on every onChange, so blur-commit meant
   * typing "Ceram" and clicking the Notes box wrote the tag "Ceram" onto a real
   * vendor: no undo, no confirmation, and a permanent near-duplicate option in
   * the tag filter for the whole 14k directory — the exact fragmentation
   * normalizeTags() exists to prevent. The same half-typed string was SILENTLY
   * DISCARDED if the user pressed Escape instead, because React doesn't fire
   * onBlur on unmount. One string, two opposite outcomes, decided by how you
   * left the field.
   *
   * Dropping onBlur is also what makes the + button work: blur fires before
   * click, so with blur-commit the draft was already "" and the button already
   * disabled by the time the click landed.
   */
  function commitDraft() {
    // Comma-separated so pasting "PPF, Ceramic Coating" does the obvious thing.
    const parts = draft.split(",");
    setDraft("");
    const next = normalizeTags([...value, ...parts]);
    if (next.length !== value.length) onChange(next);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {options.map((tag) => {
          const on = selectedKeys.has(tag.toLowerCase());
          return (
            <button
              key={tag}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              onClick={() => toggle(tag)}
              className={
                // Unselected used border-border (≈#E1E4EA) on a bg-card
                // container that is also white — a 1.28:1 boundary, against the
                // 3:1 WCAG 1.4.11 needs for a control's edge. Eight preset chips
                // read as a run of grey words rather than eight tappable things,
                // on the primary mechanism for segmenting 14k vendors.
                // muted-foreground at 80% over white clears 3:1 without making
                // eight chips look heavy.
                "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 " +
                (on
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-muted-foreground/80 bg-card text-muted-foreground hover:bg-accent hover:text-foreground")
              }
            >
              {tag}
            </button>
          );
        })}
      </div>

      {/* Free-text tags the presets don't cover. Selected tags that aren't in
          the option list above still need a way OUT, hence the chip row. */}
      <div className="flex items-center gap-2">
        <Input
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitDraft();
            }
          }}
          placeholder="Add your own — press Enter"
          className="h-8 text-xs"
        />
        <Button variant="outline" size="sm" disabled={disabled || !draft.trim()} onClick={commitDraft}>
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>

      {value.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Selected</span>
          {value.map((tag) => (
            <span key={tag} className="flex items-center gap-0.5 rounded bg-secondary py-0.5 pl-1.5 pr-0.5 text-[11px]">
              <span className="max-w-[12rem] truncate">{tag}</span>
              {/* p-1 -my-0.5 takes the target from the icon's bare 12×12 to 24×24
                  (WCAG 2.5.8) without changing how the chip looks. */}
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove tag ${tag}`}
                onClick={() => onChange(value.filter((t) => t !== tag))}
                className="-my-0.5 rounded p-1 text-muted-foreground hover:text-destructive disabled:opacity-50"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
