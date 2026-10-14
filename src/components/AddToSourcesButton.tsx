import { useLiveQuery } from "dexie-react-hooks";
import { Library } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import * as React from "react";
import {
  addSourceFromDomain,
  customCategories,
  libraryEntryFor,
  normalizeCategoryName,
  QUICK_CATEGORIES,
  toggleSourceCategory,
} from "@/lib/backlinks/sourceFromDomain";
import { deleteSource, setSourceActive } from "@/lib/backlinks/sources";
import { CATEGORY_ORDER, categoryLabel, categoryShort } from "@/views/backlinks/SourceGapRow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Promote a referring domain into the global source library.
 *
 * The indicator is GLOBAL on purpose: the library has no projectId, so a source
 * added while auditing one client must read as "already known" on every other
 * client. That cross-client memory is the point — otherwise the same directory
 * gets rediscovered thirty-five times.
 */
export function AddToSourcesButton({
  domainKey,
  host,
  exampleUrl,
  compact,
}: {
  domainKey: string;
  host: string;
  exampleUrl?: string;
  compact?: boolean;
}) {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);

  // Matched against aliases too, so yp.com does not get added beside
  // yellowpages.com as if they were different sources — and under the platform
  // key a site was ADDED as (acme.blogspot.com → blogspot.com), or this button
  // never saw the entry it had just created.
  const entry = useLiveQuery(
    async () => libraryEntryFor(await db.sourceLibrary.toArray(), domainKey),
    [domainKey],
  );
  // Removing is global, so it takes a second click — as it does on the Sources
  // tab's own row menu. Reset whenever the menu closes.
  const [confirmRemove, setConfirmRemove] = React.useState(false);

  // Custom categories live nowhere but the library, so this menu has to ask for
  // them the way the Sources picker does. A hardcoded list here is what made
  // "Cloud" reachable in one place and invisible in the other.
  const customCats: string[] = useLiveQuery(() => customCategories(CATEGORY_ORDER), []) ?? [];
  const [newCat, setNewCat] = React.useState("");

  const options = React.useMemo(() => {
    const quick = QUICK_CATEGORIES.map((c) => c.value as string);
    // Every built-in, not just the curated few: an uncommon one should still be
    // reachable, or the menu quietly caps what a domain is allowed to be.
    const rest = (CATEGORY_ORDER as readonly string[]).filter((c) => !quick.includes(c));
    return { builtin: [...quick, ...rest], custom: customCats };
  }, [customCats]);

  const apply = React.useCallback(
    async (category: string) => {
      // Not yet in the library: this click sets the primary, which is what the
      // Domains row will show from now on. Already in it: the click adds or
      // removes an ADDITIONAL category and leaves the primary alone, so the row
      // never changes meaning behind the operator's back.
      if (!entry) {
        await addSourceFromDomain({ domainKey, host, category, exampleUrl, exampleFrom: project?.name });
        return;
      }
      await toggleSourceCategory(domainKey, category);
    },
    [entry, domainKey, host, exampleUrl, project?.name],
  );

  if (!domainKey) return null;
  const known = !!entry;
  const Icon = Library;

  return (
    <DropdownMenu.Root onOpenChange={(o) => !o && setConfirmRemove(false)}>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={(e) => e.stopPropagation()}
          title={
            known
              ? `In your source library as "${entry.name}" (${categoryLabel(entry.category)})${
                  entry.exampleUrl ? `\nExample: ${entry.exampleUrl}` : "\nNo example link on file yet"
                }${entry.exampleFrom ? `\nProven on: ${entry.exampleFrom}` : ""}`
              : `Add ${host} to your source library — reusable across every client`
          }
          aria-label={known ? `${host} is in your source library` : `Add ${host} to your source library`}
          className={cn(!known && "font-normal text-muted-foreground")}
        >
          {known ? (
            <span className="truncate">{compact ? categoryShort(entry.category) : categoryLabel(entry.category)}</span>
          ) : (
            <>
              <Icon />
              {!compact && <span>Source</span>}
            </>
          )}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          onClick={(e) => e.stopPropagation()}
          /**
           * The list grew past the viewport once custom categories arrived, and
           * with no height cap the options below the fold were simply
           * unreachable. Radix measures the space it actually has and publishes
           * it as --radix-dropdown-menu-content-available-height, so the panel is
           * bounded by that rather than by a guessed pixel value that would be
           * wrong on a short window.
           */
          style={{ maxHeight: "var(--radix-dropdown-menu-content-available-height)" }}
          className="z-50 flex min-w-[16rem] flex-col overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="px-2 py-1.5 text-xs leading-snug text-muted-foreground">
            {known ? "Add or remove categories — the row keeps showing the primary" : "What kind of source is this?"}
            {exampleUrl && !entry?.exampleUrl && (
              <span className="mt-0.5 block truncate text-foreground">Example: {exampleUrl}</span>
            )}
            {!exampleUrl && !entry?.exampleUrl && (
              <span className="mt-0.5 block text-warning">
                No link URL on file, so the entry will have no example for a helper to copy.
              </span>
            )}
          </div>
          {known && (
            <>
              <DropdownMenu.Item
                onSelect={() => void setSourceActive(entry.id, !entry.active)}
                className="cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent"
              >
                {entry.active ? "Archive (keep the record)" : "Restore to the checklist"}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={(e) => {
                  if (!confirmRemove) {
                    e.preventDefault(); // keep the menu open for the second click
                    setConfirmRemove(true);
                    return;
                  }
                  void deleteSource(entry.id);
                }}
                className="cursor-pointer rounded-md px-2 py-1.5 text-sm text-bad outline-none hover:bg-bad-soft"
              >
                {confirmRemove ? `Yes, remove ${entry.name} for every client` : "Remove from library — all clients"}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <div className="px-2 py-1 text-xs text-muted-foreground">Also list it under</div>
            </>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
          {options.builtin.map((c) => (
            <DropdownMenu.Item
              key={c}
              onSelect={() => void apply(c)}
              className={cn(
                "flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                entry?.category === c && "bg-accent",
              )}
            >
              <span>{QUICK_CATEGORIES.find((q) => q.value === c)?.label ?? categoryLabel(c)}</span>
              <CategoryMark entry={entry} cat={c} />
            </DropdownMenu.Item>
          ))}

          {options.custom.length > 0 && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Yours</div>
              {options.custom.map((c) => (
                <DropdownMenu.Item
                  key={c}
                  onSelect={() => void apply(c)}
                  className={cn(
                    "flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                    entry?.category === c && "bg-accent",
                  )}
                >
                  <span>{c}</span>
                  <CategoryMark entry={entry} cat={c} />
                </DropdownMenu.Item>
              ))}
            </>
          )}

          </div>

          <DropdownMenu.Separator className="my-1 h-px shrink-0 bg-border" />
          {/* A plain div, not a menu item: an item would close the menu on the
              first keystroke and Radix's typeahead would swallow the typing.
              Outside the scroll area so naming a new category never requires
              scrolling past a long list to reach it. */}
          <div className="flex shrink-0 items-center gap-2 px-2 py-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <Input
              aria-label="New category"
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const n = normalizeCategoryName(newCat);
                if (n) {
                  void apply(n);
                  setNewCat("");
                }
              }}
              placeholder="New category…"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!normalizeCategoryName(newCat)}
              onClick={() => {
                const n = normalizeCategoryName(newCat);
                if (n) {
                  void apply(n);
                  setNewCat("");
                }
              }}
            >
              Use
            </Button>
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * Shows whether a category is the primary, an extra, or unassigned.
 *
 * The distinction has to be visible: with several categories on one source,
 * "which one does the Domains row show" is the question the operator will
 * actually be asking, and a row of identical ticks could not answer it.
 */
function CategoryMark({ entry, cat }: { entry?: { category: string; alsoCategories?: string[] }; cat: string }) {
  if (!entry) return null;
  if (entry.category === cat) {
    return (
      <span
        className="text-[11px] text-primary"
        title="Primary — this is what the Domains row shows. Remove the source and re-add it to change which."
      >
        Primary
      </span>
    );
  }
  if ((entry.alsoCategories ?? []).includes(cat)) {
    return (
      <span className="text-[11px] text-muted-foreground" title="Also listed here. Click to remove.">
        Added
      </span>
    );
  }
  return null;
}
