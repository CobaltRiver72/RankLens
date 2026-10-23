import * as React from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { drawnOrder, filterOptions, groupOptions, stepActive, type ComboOption } from "@/lib/ui/comboFilter";

/**
 * A drop-down you can search (docs/DESIGN-SYSTEM.md §6): for a list too long to scroll through, like a client's keywords. It looks like
 * `Select` (h-9, same border), shows the picked option's text, and opens a list under it; typing filters the list (every word typed must
 * be in an option, in any order), the arrow keys walk it, Enter picks, Escape closes and puts the picked text back. A tap on a phone opens
 * the list with the keyboard up. Options may carry a `group` (a heading with its count) and a `detail` (a quiet second line, searched too).
 * For two or three options use `Segmented`; for a short list `Select`.
 *
 *   <Field label="Keyword"><Combobox value={kw} onChange={setKw} options={opts} placeholder="Search keywords…" /></Field>
 */
export function Combobox({
  value,
  onChange,
  options,
  id,
  placeholder = "Search…",
  emptyText = "Nothing matches.",
  label,
  className,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly ComboOption[];
  /** The id the Field's label points at. */
  id?: string;
  placeholder?: string;
  emptyText?: string;
  /** For assistive technology when no Field labels it. */
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  const auto = React.useId();
  const inputId = id ?? `${auto}-input`;
  const listId = `${auto}-list`;
  const picked = options.find((o) => o.value === value) ?? null;
  const [open, setOpen] = React.useState(false);
  // What is typed, or null while the box just shows the picked option.
  const [typed, setTyped] = React.useState<string | null>(null);
  const [active, setActive] = React.useState(-1);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);

  const shown = React.useMemo(() => filterOptions(options, typed ?? ""), [options, typed]);
  const groups = React.useMemo(() => groupOptions(shown), [shown]);
  const order = React.useMemo(() => drawnOrder(shown), [shown]);

  const close = () => {
    setOpen(false);
    setTyped(null);
    setActive(-1);
  };
  // A tap or click leaves the box (a phone's keyboard goes down); Enter keeps the focus where the keyboard user is.
  const pick = (o: ComboOption, leave = false) => {
    onChange(o.value);
    close();
    if (leave) input.current?.blur();
  };
  const openList = () => {
    if (disabled) return;
    setOpen(true);
    // The picked option is the one highlighted when the whole list opens.
    setActive(Math.max(0, order.findIndex((o) => o.value === value)));
  };
  // The highlighted option stays in view as the arrow keys walk the list.
  React.useEffect(() => {
    if (!open || active < 0) return;
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  // A tap or click outside closes it.
  React.useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const root = input.current?.parentElement;
      if (root && !root.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
      setActive((cur) => stepActive(cur, e.key, order.length));
    } else if (e.key === "Enter") {
      if (open && active >= 0 && order[active]) {
        e.preventDefault();
        pick(order[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    } else if (e.key === "Tab") {
      close();
    }
  };

  const optionId = (i: number) => `${listId}-${i}`;
  let index = -1;
  return (
    <div className={cn("relative min-w-0 max-w-full", className)}>
      <input
        ref={input}
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-label={label}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={disabled}
        placeholder={typed === "" || !picked ? placeholder : undefined}
        value={typed ?? picked?.label ?? ""}
        title={picked?.label}
        onChange={(e) => {
          setTyped(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={(e) => {
          openList();
          // The picked text is shown, not typed: typing replaces it.
          e.currentTarget.select();
        }}
        onClick={() => !open && openList()}
        onKeyDown={onKeyDown}
        className="h-9 w-full truncate rounded-md border border-input bg-card pl-3 pr-8 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      />
      <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
      {open && (
        // A menu scrolls its own body (§2.5). The mousedown keeps the focus in the box, so a click on an option is not a blur.
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 min-w-[min(20rem,calc(100vw-2rem))] overflow-auto rounded-md border bg-popover py-1 text-sm text-popover-foreground shadow-md scrollbar-thin"
        >
          {order.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">{emptyText}</p>}
          {groups.map((g) => (
            <div key={g.group ?? "_"} role="group" aria-label={g.group ?? undefined}>
              {g.group && <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{`${g.group} (${g.options.length})`}</p>}
              {g.options.map((o) => {
                index += 1;
                const i = index;
                const selected = o.value === value;
                return (
                  <div
                    key={o.value}
                    id={optionId(i)}
                    data-index={i}
                    role="option"
                    aria-selected={selected}
                    onClick={() => pick(o, true)}
                    onMouseMove={() => active !== i && setActive(i)}
                    className={cn("flex min-h-9 cursor-pointer items-center gap-2 px-3 py-1.5", active === i && "bg-accent text-accent-foreground")}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate", selected && "font-medium")}>{o.label}</span>
                      {o.detail && <span className="block truncate text-xs text-muted-foreground">{o.detail}</span>}
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
