// ---------------------------------------------------------------------------
// Tag filter, beside the status tab pills. Multi-select, matches ANY selected
// tag, and composes with the tabs / Needs data / search rather than replacing
// them — it narrows the row set the tabs are computed over, so a pill's count
// never advertises rows that clicking it won't show.
//
// "No tags" is its own boolean, NOT a magic "__untagged__" tag value: tags are
// free text, so a sentinel is something a user can type, and the day they do it
// silently becomes a filter that means something else. The user is about to
// re-tag 14k rows and finding the untagged ones is the core loop, so this can't
// be the thing that breaks.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Tags, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtInt } from "@/lib/utils";

export interface TagFilterState {
  tags: string[];
  untagged: boolean;
}

export const EMPTY_TAG_FILTER: TagFilterState = { tags: [], untagged: false };

export function tagFilterActive(f: TagFilterState): boolean {
  return f.tags.length > 0 || f.untagged;
}

export function TagFilterBar({
  value,
  onChange,
  options,
  untaggedCount,
  /** How many vendors match the current tag filter, out of how many exist — so the filter states its own effect. */
  matched,
  total,
}: {
  value: TagFilterState;
  onChange: (v: TagFilterState) => void;
  options: { tag: string; count: number }[];
  untaggedCount: number;
  matched: number;
  total: number;
}) {
  const active = tagFilterActive(value);
  const selectedKeys = React.useMemo(() => new Set(value.tags.map((t) => t.toLowerCase())), [value.tags]);

  /**
   * Options, plus any SELECTED tag that no vendor currently carries.
   *
   * The filter persists across reloads, so a tag that was later removed from
   * every vendor left the dropdown showing nothing checked while the table
   * showed 0 rows — an unexplained empty table whose only escape was the `clear`
   * button. A selected tag is always listed, even at count 0, so it can be
   * unticked where it was ticked.
   */
  const listed = React.useMemo(() => {
    const present = new Set(options.map((o) => o.tag.toLowerCase()));
    const orphans = value.tags.filter((t) => !present.has(t.toLowerCase())).map((tag) => ({ tag, count: 0 }));
    return [...options, ...orphans];
  }, [options, value.tags]);

  function toggleTag(tag: string) {
    const key = tag.toLowerCase();
    onChange({
      ...value,
      tags: selectedKeys.has(key) ? value.tags.filter((t) => t.toLowerCase() !== key) : [...value.tags, tag],
    });
  }

  // Named, then counted. The full join is unbounded inside a whitespace-nowrap
  // button with no max-width, so four preset names produced a ~500px trigger and
  // eight pushed the match count and `clear` off the row entirely.
  const chosen = [...value.tags, ...(value.untagged ? ["No tags"] : [])];
  const label = chosen.length <= 2 ? chosen.join(", ") : `${chosen.slice(0, 2).join(", ")} +${chosen.length - 2}`;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            variant={active ? "default" : "outline"}
            size="sm"
            className="max-w-[20rem]"
            title={active ? `Filtering by: ${chosen.join(", ")}` : "Filter by tag — matches ANY selected tag"}
          >
            <Tags className="h-4 w-4 shrink-0" />
            <span className="truncate">{active ? `Tags: ${label}` : "Filter by tag"}</span>
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            className="z-50 max-h-80 w-64 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md scrollbar-thin"
          >
            <DropdownMenu.CheckboxItem
              checked={value.untagged}
              onCheckedChange={(v) => onChange({ ...value, untagged: !!v })}
              onSelect={(e) => e.preventDefault()}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <span className="flex h-4 w-4 items-center justify-center">
                {value.untagged && <Check className="h-3.5 w-3.5 text-primary" />}
              </span>
              <span className="flex-1">No tags</span>
              <span className="tabular-nums text-xs text-muted-foreground">{fmtInt(untaggedCount)}</span>
            </DropdownMenu.CheckboxItem>

            {listed.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-border" />}

            {listed.map((o) => (
              <DropdownMenu.CheckboxItem
                key={o.tag}
                checked={selectedKeys.has(o.tag.toLowerCase())}
                onCheckedChange={() => toggleTag(o.tag)}
                onSelect={(e) => e.preventDefault()}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <span className="flex h-4 w-4 items-center justify-center">
                  {selectedKeys.has(o.tag.toLowerCase()) && <Check className="h-3.5 w-3.5 text-primary" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{o.tag}</span>
                <span className="tabular-nums text-xs text-muted-foreground">{fmtInt(o.count)}</span>
              </DropdownMenu.CheckboxItem>
            ))}

            {listed.length === 0 && (
              <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                No tags in use yet — apply some on an import, or in a vendor's sidebar.
              </div>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {active && (
        <>
          <span className="text-xs text-muted-foreground">
            <span className="tabular-nums">{fmtInt(matched)}</span> of{" "}
            <span className="tabular-nums">{fmtInt(total)}</span> vendors match
          </span>
          {/* py-1 px-2 takes this from ~20px tall to the 24×24 minimum. */}
          <button
            type="button"
            onClick={() => onChange(EMPTY_TAG_FILTER)}
            className="flex items-center gap-1 rounded border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-3 w-3" /> clear
          </button>
        </>
      )}
    </div>
  );
}
