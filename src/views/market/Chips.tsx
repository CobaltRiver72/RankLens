// The chips every competitor list shows (docs/MARKET-PLAN-2.md §1): "Ceramic coating · Google #1", "PPF · AI 6/16", "Window tinting · Map 35%".
// Red = it beats the client there (and the chip says "ahead"), green = the client holds its own, grey = the client is not measured there.
// Restyled onto the shared Chip: the exported names, props and behaviour are unchanged (rank/CompetitorsSheet, serp/SerpDetailSheet,
// local/MapGrid and competitors/CompetitorList use them).

import { Chip as UiChip } from "@/components/ui/chip";
import { cn } from "@/lib/utils";
import { serviceLabel } from "./format";
import type { CompetitorTag } from "@/lib/market/types";

export function Chip({ tag, hideService = false }: { tag: CompetitorTag; hideService?: boolean }) {
  const variant = tag.beats === true ? "bad" : tag.beats === false ? "good" : "neutral";
  const where = tag.beats === true ? "beats you here" : tag.beats === false ? "you hold your own here" : "you are not measured here";
  return (
    <UiChip variant={variant} title={`${serviceLabel(tag.service)}: ${tag.text} (${where})`}>
      {!hideService && `${serviceLabel(tag.service)} · `}
      {tag.text}
      {tag.beats === true && " · ahead"}
    </UiChip>
  );
}

/** A competitor's chips. `service` narrows to one service (its name is then left off the chip). */
export function CompetitorChips({ tags, service, max, className }: { tags: readonly CompetitorTag[] | undefined; service?: string | null; max?: number; className?: string }) {
  const shown = (tags ?? []).filter((t) => !service || t.service === service);
  if (shown.length === 0) return null;
  const list = max ? shown.slice(0, max) : shown;
  return (
    <div className={cn("flex min-w-0 flex-wrap gap-1", className)}>
      {list.map((t) => (
        <Chip key={`${t.service}|${t.group}`} tag={t} hideService={!!service} />
      ))}
      {max && shown.length > max && <span className="self-center text-[11px] text-muted-foreground">+{shown.length - max} more</span>}
    </div>
  );
}
