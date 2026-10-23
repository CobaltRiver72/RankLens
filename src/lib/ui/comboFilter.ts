// The filter and the keyboard of the Combobox (src/components/ui/combobox.tsx): a typed search over a long list of options. Pure, so the
// tests load it without a browser.

export interface ComboOption {
  /** What onChange hands back. */
  value: string;
  /** The text the box shows when this option is picked, and the first line in the list. */
  label: string;
  /** A second, quieter line or tail ("weekly · last 15 Oct"); searched too. */
  detail?: string;
  /** The heading the option sits under; options of one group are kept together, in the order given. */
  group?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The options that match what was typed: every word typed must appear in the option's label or detail (any order, any case), so "tint alph"
 * finds "window tint alpharetta". Nothing typed keeps them all. The order, and so the groups, stay as given.
 */
export function filterOptions<T extends ComboOption>(options: readonly T[], query: string): T[] {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return [...options];
  return options.filter((o) => {
    const hay = norm(`${o.label} ${o.detail ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

/** The options in their groups (a group heading once, ungrouped options first), in the order of first appearance. */
export function groupOptions<T extends ComboOption>(options: readonly T[]): { group: string | null; options: T[] }[] {
  const out: { group: string | null; options: T[] }[] = [];
  for (const o of options) {
    const g = o.group ?? null;
    const hit = out.find((x) => x.group === g);
    if (hit) hit.options.push(o);
    else out.push({ group: g, options: [o] });
  }
  return out;
}

/** The list order the keyboard walks: the options as they are drawn, grouped. */
export const drawnOrder = <T extends ComboOption>(options: readonly T[]): T[] => groupOptions(options).flatMap((g) => g.options);

/** Where the highlight goes for a key (ArrowDown/ArrowUp wrap round, Home/End jump), or `current` for any other key. -1 = none yet. */
export function stepActive(current: number, key: string, count: number): number {
  if (count <= 0) return -1;
  switch (key) {
    case "ArrowDown":
      return current < 0 || current >= count - 1 ? 0 : current + 1;
    case "ArrowUp":
      return current <= 0 ? count - 1 : current - 1;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return current;
  }
}
