// The chips every competitor list shows (docs/MARKET-PLAN-2.md §1): "Ceramic coating · Google #1", "PPF · AI 6/16", "Window tinting · Map 35%".
// Red = it beats the client there, green = the client holds its own, grey = the client is not measured there. The words say it too ("ahead of
// you"), so colour is never the only signal.

import { cn } from "@/lib/utils";
import { serviceLabel } from "./format";
import type { CompetitorTag } from "@/lib/market/types";

const TONE = {
  ahead: "border-red-200 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200",
  behind: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200",
  unknown: "border-border bg-muted/50 text-muted-foreground",
};

export function Chip({ tag, hideService = false }: { tag: CompetitorTag; hideService?: boolean }) {
  const tone = tag.beats === true ? TONE.ahead : tag.beats === false ? TONE.behind : TONE.unknown;
  const where = tag.beats === true ? "beats you here" : tag.beats === false ? "you hold your own here" : "you are not measured here";
  return (
    <span className={cn("inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight [overflow-wrap:anywhere]", tone)} title={`${serviceLabel(tag.service)}: ${tag.text} (${where})`}>
      {!hideService && <span className="mr-1 opacity-70">{serviceLabel(tag.service)} ·</span>}
      {tag.text}
      {tag.beats === true && <span className="sr-only"> (beats you here)</span>}
    </span>
  );
}

/** A competitor's chips. `service` narrows to one service (its name is then left off the chip). */
export function CompetitorChips({ tags, service, max, className }: { tags: readonly CompetitorTag[] | undefined; service?: string | null; max?: number; className?: string }) {
  const shown = (tags ?? []).filter((t) => !service || t.service === service);
  if (shown.length === 0) return null;
  const list = max ? shown.slice(0, max) : shown;
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {list.map((t) => (
        <Chip key={`${t.service}|${t.group}`} tag={t} hideService={!!service} />
      ))}
      {max && shown.length > max && <span className="self-center text-[11px] text-muted-foreground">+{shown.length - max} more</span>}
    </div>
  );
}
