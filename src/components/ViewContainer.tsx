import * as React from "react";

/**
 * Scrollable content for a TAB of a page that is already padded and centred
 * (Backlinks' Overview, Redirects and Sources sit inside its FillView). A
 * ScrollView there padded the content a second time, so those tabs started
 * 24px further in than the page title and tab bar above them, while the table
 * tabs beside them lined up.
 */
export function TabScrollView({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full overflow-auto scrollbar-thin">
      <div className="space-y-6 pb-6">{children}</div>
    </div>
  );
}

/** Scrollable view: page-level scroll inside, centered max-width content. */
export function ScrollView({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative h-full overflow-y-auto overflow-x-hidden scrollbar-thin">
      <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">{children}</div>
    </div>
  );
}

/**
 * Full-height view: header + a flex-1 region (e.g. a virtualized table) that scrolls itself.
 *
 * `w-full` because this is a flex item of <main> (a flex column), where
 * `mx-auto` alone sizes it to fit its CONTENT rather than the space. A data
 * table's grid is as wide as all its columns (width: max-content), so on a
 * window narrower than the columns the whole view grew to that width, up to
 * max-w-7xl: 1,280px inside a 784px <main> at a 1,024px window. <main> clips,
 * so the right-hand columns and buttons were cut off with no scrollbar to reach
 * them. Sized to the space, the table scrolls inside its own box instead.
 */
// overflow-y-auto: when the header and cards above the table are taller than
// the window, the page scrolls instead of squeezing the table to nothing.
export const fillViewClass = "relative mx-auto flex h-full w-full min-w-0 max-w-7xl flex-col gap-6 overflow-y-auto p-4 scrollbar-thin sm:p-6";

export function FillView({ children }: { children: React.ReactNode }) {
  return <div className={fillViewClass}>{children}</div>;
}
