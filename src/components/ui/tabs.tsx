import * as React from "react";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  /** A count after the label, "Open work 4". Left off when 0 or missing (a zero is not news). */
  count?: number;
  disabled?: boolean;
}

/**
 * The one tab bar of a page (docs/DESIGN-SYSTEM.md §2.2). Pair it with `useScreenTab` so the open tab survives a reload:
 *
 *   const [tab, setTab] = useScreenTab<Tab>("keywords", TABS.map((t) => t.id));
 *   <Tabs label="SERP Tracker" tabs={TABS} value={tab} onChange={setTab} />
 *
 * Do not draw tabs with your own buttons or with Segmented: Segmented is the small switch inside a card or a toolbar.
 */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  /** The name of the tab bar for assistive technology (the page's name). */
  label: string;
  className?: string;
}) {
  return (
    <div className={cn(tabsListClass, className)} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          data-state={value === t.id ? "active" : "inactive"}
          disabled={t.disabled}
          onClick={() => onChange(t.id)}
          className={cn(tabsTriggerClass, "disabled:cursor-not-allowed disabled:opacity-50")}
        >
          {t.label}
          {t.count ? <span className="tabular-nums opacity-70">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
