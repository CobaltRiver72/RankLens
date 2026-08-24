import { useLiveQuery } from "dexie-react-hooks";
import { Check, CircleSlash, HelpCircle, Skull, Unlink, XCircle, Store } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { setVerdict, clearVerdict, verdictId, VERDICTS, type VerdictValue } from "@/lib/backlinks/verdict";
import { cn } from "@/lib/utils";

const ICON: Record<VerdictValue, typeof Check> = {
  alive: Check,
  unclaimed: Store,
  "link-removed": Unlink,
  "page-gone": XCircle,
  "site-dead": Skull,
  toxic: CircleSlash,
};

const TONE: Record<string, string> = {
  good: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300",
  warn: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
  bad: "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300",
};

/**
 * One-control manual verdict for a link or a referring domain.
 *
 * Optimised for a long triage session: the trigger is the current state, so a
 * row that has been judged reads as judged without opening anything, and an
 * unreviewed row shows a neutral question mark. Two clicks to set — open, pick —
 * which at ~1,000 domains is the difference between an afternoon and a week.
 *
 * "Clear" is offered because a mis-click on a permanent-looking judgement is the
 * one thing that would make the operator stop trusting the column.
 */
export function VerdictButton({
  subjectKind,
  subjectKey,
  compact,
}: {
  subjectKind: "link" | "domain";
  subjectKey: string;
  compact?: boolean;
}) {
  const { projectId } = useAppState();
  const row = useLiveQuery(
    () => (projectId ? db.linkVerdict.get(verdictId(projectId, subjectKind, subjectKey)) : undefined),
    [projectId, subjectKind, subjectKey],
  );
  if (!projectId || !subjectKey) return null;

  const current = row ? VERDICTS.find((v) => v.value === row.verdict) : undefined;
  const Icon = current ? ICON[current.value] : HelpCircle;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          onClick={(e) => e.stopPropagation()}
          title={
            current && row
              ? `${current.label} — ${current.hint}\nMarked ${new Date(row.checkedAt).toLocaleDateString()}. Click to change.`
              : "Not reviewed. Click to record what you found."
          }
          aria-label={current ? `Verdict: ${current.label}` : "Set verdict"}
          className={cn(
            "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
            current ? TONE[current.tone] : "bg-card text-muted-foreground hover:bg-accent",
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {!compact && <span>{current ? current.label : "Review"}</span>}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          onClick={(e) => e.stopPropagation()}
          className="z-50 min-w-[17rem] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="px-2 py-1.5 text-[11px] text-muted-foreground">
            What did you find on {subjectKind === "domain" ? "this site" : "this page"}?
          </div>
          {VERDICTS.map((v) => {
            const I = ICON[v.value];
            const active = row?.verdict === v.value;
            return (
              <DropdownMenu.Item
                key={v.value}
                onSelect={() => void setVerdict(projectId, subjectKind, subjectKey, v.value)}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent",
                  active && "bg-accent",
                )}
              >
                <I className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="flex min-w-0 flex-col">
                  <span>{v.label}</span>
                  <span className="text-[10px] leading-snug text-muted-foreground">{v.hint}</span>
                </span>
              </DropdownMenu.Item>
            );
          })}
          {row && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                onSelect={() => void clearVerdict(projectId, subjectKind, subjectKey)}
                className="cursor-pointer rounded-md px-2 py-1.5 text-sm text-muted-foreground outline-none hover:bg-accent"
              >
                Clear verdict
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
