import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** Kept while pages move to `Chip` (docs/DESIGN-SYSTEM.md §5): new code uses Chip. Its colours are the meaning tokens, so a Badge and a Chip agree. */
const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus:outline-none",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary/10 text-primary",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "text-foreground",
        success: "border-transparent bg-good-soft text-good",
        warning: "border-transparent bg-warning-soft text-warning",
        danger: "border-transparent bg-bad-soft text-bad",
        muted: "border-transparent bg-muted text-muted-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

// forwardRef so Radix `asChild` triggers (e.g. Tooltip.Trigger) can attach a ref.
const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(function Badge(
  { className, variant, ...props },
  ref,
) {
  return <div ref={ref} className={cn(badgeVariants({ variant }), className)} {...props} />;
});

export { Badge, badgeVariants };
