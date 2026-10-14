import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The one small label (docs/DESIGN-SYSTEM.md §5). Quiet on purpose: a soft tint, no border, 11 px. Use it for a status or a tag,
// never to decorate. Where several rows would carry the same chip, say it once above the list instead.
//
//   status   good / warning / bad / info   — one meaning each, always with words ("Behind", never just a red dot)
//   neutral  a plain fact                  — "phone", "2 services"
//   tag      a keyword tag or category     — an outline, quieter still
//   money    a cost or the supporting tier — grey, numbers tabular
//   claude   ✦ added by Claude (a filter chip; on a row use <ClaudeBadge>)
//   main     ★ the main keyword
//   ads      a paid listing on Google
// ---------------------------------------------------------------------------

const chipVariants = cva("inline-flex max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-tight tabular-nums", {
  variants: {
    variant: {
      good: "bg-good-soft text-good",
      warning: "bg-warning-soft text-warning",
      bad: "bg-bad-soft text-bad",
      info: "bg-info-soft text-info",
      neutral: "bg-muted text-muted-foreground",
      tag: "border bg-card text-muted-foreground",
      money: "bg-secondary text-secondary-foreground",
      claude: "bg-claude/10 text-claude",
      main: "bg-main/10 text-main",
      ads: "border border-info/30 text-info",
    },
  },
  defaultVariants: { variant: "neutral" },
});

const MARK: Partial<Record<NonNullable<VariantProps<typeof chipVariants>["variant"]>, string>> = { claude: "✦", main: "★" };

export interface ChipProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof chipVariants> {}

export const Chip = React.forwardRef<HTMLSpanElement, ChipProps>(function Chip({ className, variant, children, ...props }, ref) {
  const mark = variant ? MARK[variant] : undefined;
  return (
    <span ref={ref} className={cn(chipVariants({ variant }), className)} {...props}>
      {mark && <span aria-hidden>{mark}</span>}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
});

export { chipVariants };
