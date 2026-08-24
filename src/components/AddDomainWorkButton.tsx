import { useLiveQuery } from "dexie-react-hooks";
import { ClipboardCheck, ClipboardPlus } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useAppState } from "@/store/appState";
import { addDomainWork, openWorkForHost, DOMAIN_WORK_KINDS } from "@/lib/work/fromBacklinks";
import { monthLabel, monthKey } from "@/lib/work/store";
import { cn } from "@/lib/utils";

/**
 * "Add to Work Plan" for a referring domain.
 *
 * A menu rather than a one-click toggle, because unlike a keyword — where the
 * only question is in-plan or not — a domain can mean six different jobs, and
 * "claim the listing" and "disavow it" are opposite decisions. Guessing one
 * would be worse than asking.
 *
 * The trigger reflects existing state so the same domain doesn't quietly get
 * queued twice across two sessions.
 */
export function AddDomainWorkButton({ host, compact }: { host: string; compact?: boolean }) {
  const { projectId } = useAppState();
  const open = useLiveQuery(
    () => (projectId && host ? openWorkForHost(projectId, host) : Promise.resolve([])),
    [projectId, host],
  );
  const planned = open ?? [];
  const has = planned.length > 0;
  const month = monthKey(new Date());

  if (!projectId || !host) return null;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          onClick={(e) => e.stopPropagation()}
          title={
            has
              ? `In Work Plan: ${planned.map((p) => p.title).join(", ")}`
              : `Add work for ${host} to the Work Plan`
          }
          aria-label={has ? `${host} is in the Work Plan` : `Add ${host} to the Work Plan`}
          className={cn(
            "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
            has
              ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-card text-muted-foreground hover:bg-accent",
          )}
        >
          {has ? <ClipboardCheck className="h-3.5 w-3.5" /> : <ClipboardPlus className="h-3.5 w-3.5" />}
          {!compact && <span>{has ? "In plan" : "Plan"}</span>}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          onClick={(e) => e.stopPropagation()}
          className="z-50 min-w-[15rem] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="px-2 py-1.5 text-[11px] text-muted-foreground">
            Add to {monthLabel(month)} for this client
          </div>
          {DOMAIN_WORK_KINDS.map((k) => {
            const already = planned.some((p) => p.kind === k.kind);
            return (
              <DropdownMenu.Item
                key={k.kind}
                disabled={already}
                onSelect={() => {
                  if (!already) void addDomainWork(projectId, host, k.kind);
                }}
                className={cn(
                  "flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm outline-none",
                  already ? "text-muted-foreground opacity-60" : "hover:bg-accent",
                )}
              >
                <span>{k.verb}</span>
                {already && <span className="text-[10px] uppercase tracking-wide">added</span>}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
