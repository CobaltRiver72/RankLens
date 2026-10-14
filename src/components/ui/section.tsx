import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A titled part of a page (docs/DESIGN-SYSTEM.md §2.4): a section title, an optional one-line purpose, actions on the right, then
 * the content with the section gap (space-y-3) between its parts. Sections sit `space-y-6` apart inside a page.
 *
 * The title is an h2 in the section-title style. Do not set your own `text-lg font-semibold` heading.
 */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 space-y-3", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-[12rem] flex-1">
            {title && <h2 className="text-base font-semibold tracking-tight">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
