import * as React from "react";

/** Scrollable view: page-level scroll inside, centered max-width content. */
export function ScrollView({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full overflow-auto scrollbar-thin">
      <div className="mx-auto max-w-7xl space-y-6 p-6">{children}</div>
    </div>
  );
}

/** Full-height view: header + a flex-1 region (e.g. a virtualized table) that scrolls itself. */
export function FillView({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex h-full max-w-7xl flex-col gap-4 p-6">{children}</div>;
}
