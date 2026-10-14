// ---------------------------------------------------------------------------
// The tag editor. ONE component for both places tags are chosen — the import
// confirm dialog (tags applied to everything the import touches) and the vendor
// detail sheet (tags on one vendor) — so the two can't disagree about what
// counts as a duplicate, what gets trimmed, or how a preset is spelled.
//
// Presentation only: it owns no persistence. The dialog holds its selection in
// component state until Run; the detail sheet writes through on every change.
//
// The list of tags in use is unbounded (14k vendors, any free text), so it is
// never drawn as a wall of buttons: the presets are buttons, tags you added are
// chips you can remove, and the rest of the tags in use sit behind one drop-down.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Check, X } from "lucide-react";
import { VENDOR_TAG_PRESETS } from "@/lib/marketplace/types";
import { normalizeTags } from "@/lib/marketplace/tags";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { chipVariants } from "@/components/ui/chip";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/field";

export function TagPicker({
  value,
  onChange,
  /** Extra tags already in use elsewhere in the database, offered in the drop-down beside the presets. */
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
  const presetKeys = React.useMemo(() => new Set(VENDOR_TAG_PRESETS.map((p) => p.toLowerCase())), []);

  // Tags in use that are not presets and not chosen yet: the drop-down. Reusing an existing label beats minting a near-duplicate.
  const others = React.useMemo(
    () => normalizeTags(suggestions).filter((s) => !presetKeys.has(s.toLowerCase()) && !selectedKeys.has(s.toLowerCase())),
    [suggestions, presetKeys, selectedKeys],
  );
  // Chosen tags that are not presets: shown once, as chips with a way out.
  const chosenOthers = React.useMemo(() => value.filter((t) => !presetKeys.has(t.toLowerCase())), [value, presetKeys]);

  function toggle(tag: string) {
    if (disabled) return;
    onChange(
      selectedKeys.has(tag.toLowerCase())
        ? value.filter((t) => t.toLowerCase() !== tag.toLowerCase())
        : normalizeTags([...value, tag]),
    );
  }

  /**
   * Commits on Enter and on the Add button ONLY — deliberately not on blur.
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
   * Dropping onBlur is also what makes the Add button work: blur fires before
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
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {VENDOR_TAG_PRESETS.map((tag) => {
          const on = selectedKeys.has(tag.toLowerCase());
          return (
            <Button
              key={tag}
              type="button"
              size="xs"
              variant={on ? "secondary" : "outline"}
              disabled={disabled}
              aria-pressed={on}
              onClick={() => toggle(tag)}
            >
              {on && <Check aria-hidden />}
              {tag}
            </Button>
          );
        })}
      </div>

      {chosenOthers.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chosenOthers.map((tag) => (
            // A tag chip with a button in it, so it is drawn from the chip's own style rather than the Chip (which wraps its content).
            <span key={tag} className={cn(chipVariants({ variant: "tag" }), "pr-1")}>
              <span className="max-w-[12rem] truncate">{tag}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove tag ${tag}`}
                title={`Remove ${tag}`}
                onClick={() => onChange(value.filter((t) => t !== tag))}
                className="-my-1 rounded-full p-1 text-muted-foreground hover:text-bad disabled:opacity-50"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}

      {others.length > 0 && (
        <Select
          aria-label="Add a tag you have used before"
          className="w-full"
          disabled={disabled}
          value=""
          onChange={(e) => {
            if (e.target.value) toggle(e.target.value);
          }}
        >
          <option value="">Add a tag you have used before…</option>
          {others.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      )}

      {/* Free-text tags the presets don't cover. */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={draft}
          disabled={disabled}
          aria-label="New tag"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitDraft();
            }
          }}
          placeholder="A new tag, then Enter"
          className="min-w-[10rem] flex-1"
        />
        <Button type="button" variant="outline" disabled={disabled || !draft.trim()} onClick={commitDraft}>
          Add
        </Button>
      </div>
    </div>
  );
}
