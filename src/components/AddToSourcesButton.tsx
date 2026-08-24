import { useLiveQuery } from "dexie-react-hooks";
import { Library } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { addSourceFromDomain, QUICK_CATEGORIES } from "@/lib/backlinks/sourceFromDomain";
import { deleteSource, setSourceActive } from "@/lib/backlinks/sources";
import { CATEGORY_LABEL, CATEGORY_SHORT, CATEGORY_TONE } from "@/views/backlinks/SourceGapRow";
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
  // yellowpages.com as if they were different sources.
  const entry = useLiveQuery(async () => {
    const key = domainKey.toLowerCase();
    const rows = await db.sourceLibrary.toArray();
    return rows.find(
      (e) => e.domainKey.toLowerCase() === key || (e.aliases ?? []).some((a) => a.toLowerCase() === key),
    );
  }, [domainKey]);

  if (!domainKey) return null;
  const known = !!entry;
  const Icon = Library;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          onClick={(e) => e.stopPropagation()}
          title={
            known
              ? `In your source library as "${entry.name}" (${CATEGORY_LABEL[entry.category]})${
                  entry.exampleUrl ? `\nExample: ${entry.exampleUrl}` : "\nNo example link on file yet"
                }${entry.exampleFrom ? `\nProven on: ${entry.exampleFrom}` : ""}`
              : `Add ${host} to your source library — reusable across every client`
          }
          aria-label={known ? `${host} is in your source library` : `Add ${host} to your source library`}
          className={cn(
            "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
            known ? CATEGORY_TONE[entry.category] : "bg-card font-normal text-muted-foreground hover:bg-accent",
          )}
        >
          {known ? (
            <span className="truncate">{compact ? CATEGORY_SHORT[entry.category] : CATEGORY_LABEL[entry.category]}</span>
          ) : (
            <>
              <Icon className="h-3.5 w-3.5" />
              {!compact && <span>Source</span>}
            </>
          )}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          onClick={(e) => e.stopPropagation()}
          className="z-50 min-w-[16rem] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
            {known ? "Change the category" : "What kind of source is this?"}
            {exampleUrl && !entry?.exampleUrl && (
              <span className="mt-0.5 block truncate text-foreground">Example: {exampleUrl}</span>
            )}
            {!exampleUrl && !entry?.exampleUrl && (
              <span className="mt-0.5 block text-amber-600">
                No link URL on file — the entry will have no example for a VA to copy.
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
                onSelect={() => void deleteSource(entry.id)}
                className="cursor-pointer rounded-md px-2 py-1.5 text-sm text-destructive outline-none hover:bg-destructive/10"
              >
                Remove from library — all clients
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <div className="px-2 py-1 text-[11px] text-muted-foreground">Or change the category</div>
            </>
          )}
          {QUICK_CATEGORIES.map((c) => (
            <DropdownMenu.Item
              key={c.value}
              onSelect={() =>
                void addSourceFromDomain({
                  domainKey,
                  host,
                  category: c.value,
                  exampleUrl,
                  exampleFrom: project?.name,
                })
              }
              className={cn(
                "flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                entry?.category === c.value && "bg-accent",
              )}
            >
              <span>{c.label}</span>
              {entry?.category === c.value && <span className="text-[10px] uppercase tracking-wide">current</span>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
