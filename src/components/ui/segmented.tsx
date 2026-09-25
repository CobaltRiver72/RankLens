import * as React from "react";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The one style for choosing between views of the same thing: page tabs
// (Backlinks, Client, Work Plan) and the small switches beside a heading
// (snapshot scope, chart metric, device, anchor grouping).
//
// These used to be drawn six different ways — underlines on one page, joined
// boxes on another, loose pills on a third, each with its own height and hover
// — which is what makes an app read as assembled rather than designed.
// ---------------------------------------------------------------------------

/** The tab list: for a Radix Tabs.List, or a plain container of buttons. */
export const tabsListClass =
  "inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-card p-1 shadow-soft";

/**
 * A tab. Radix sets `data-state` on its triggers; a plain button passes
 * `data-state={active ? "active" : "inactive"}` itself, so both share this.
 */
export const tabsTriggerClass =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground " +
  "outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring " +
  "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm";

export interface SegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
  title?: string;
  disabled?: boolean;
}

/**
 * A compact switch between a few options.
 *
 * `size="default"` is the height of a default Button (h-9), for a page header
 * or a toolbar; `size="sm"` matches a small Button (h-8), for a card header.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled,
  size = "sm",
  className,
  label,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  disabled?: boolean;
  size?: "sm" | "default";
  className?: string;
  /** What is being chosen, for assistive technology ("Chart metric"). */
  label?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-lg border bg-card p-0.5",
        size === "sm" ? "h-8" : "h-9",
        disabled && "opacity-50",
        className,
      )}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            disabled={disabled || o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-full items-center whitespace-nowrap rounded-md font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
              size === "sm" ? "px-2.5 text-xs" : "px-3 text-sm",
              on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
