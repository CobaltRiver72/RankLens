import * as React from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The row above a table or a list (docs/DESIGN-SYSTEM.md §3.4): filters and switches on the LEFT; search, Columns and Export on the
 * RIGHT. It wraps as a whole on a narrow screen; the right side then goes under the left, still right-aligned.
 */
export function Toolbar({ left, right, className }: { left?: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2", className)}>
      {left && <div className="flex min-w-0 flex-wrap items-center gap-2">{left}</div>}
      {right && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{right}</div>}
    </div>
  );
}

/** The search box of a list that is not a DataTable (a DataTable has its own): full width on a phone, 20 rem from 640 px. */
export function SearchInput({
  value,
  onChange,
  placeholder = "Search…",
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** For assistive technology; defaults to the placeholder. */
  label?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative min-w-0 basis-full sm:max-w-xs sm:flex-1 sm:basis-auto", className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        className="h-9 w-full rounded-md border border-input bg-card pl-8 pr-3 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    </div>
  );
}
