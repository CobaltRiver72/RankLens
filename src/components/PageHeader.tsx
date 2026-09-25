import * as React from "react";

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    // Wraps as a whole: when the actions do not fit beside the title they go
    // on a line of their own. Squeezed side by side instead, the title took
    // whatever the actions left — on Issues, with two switch groups, "Issues"
    // became "Is" and the subtitle ran one word per line.
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-[14rem] flex-1">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {/* Wraps, right-aligned, when the window is too narrow for one row —
          a row that could not wrap ran past the edge of <main>, which clips. */}
      {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}
