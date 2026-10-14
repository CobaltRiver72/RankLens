import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronsUpDown, Search, Globe, Link2 } from "lucide-react";
import type { SiteEntry } from "@/lib/gsc/api";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function label(siteUrl: string): string {
  return siteUrl.startsWith("sc-domain:") ? siteUrl.slice("sc-domain:".length) : siteUrl;
}

/** Searchable property combobox — usable with dozens/hundreds of GSC properties. */
export function PropertyPicker({
  value,
  onChange,
  options,
  id,
}: {
  /** The id a Field's label points at. */
  id?: string;
  value: string;
  onChange: (siteUrl: string) => void;
  options: SiteEntry[];
}) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");

  // Domain properties first (they aggregate www/http), then URL-prefix; filtered by query.
  const sorted = React.useMemo(() => {
    const rank = (s: SiteEntry) => (s.siteUrl.startsWith("sc-domain:") ? 0 : 1);
    return [...options].sort((a, b) => rank(a) - rank(b) || a.siteUrl.localeCompare(b.siteUrl));
  }, [options]);
  const filtered = React.useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? sorted.filter((s) => s.siteUrl.toLowerCase().includes(n)) : sorted;
  }, [sorted, q]);

  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) setQ(""); }}>
      <Popover.Trigger asChild>
        <button
          type="button"
          id={id}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-sm shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn("flex min-w-0 items-center gap-2", !value && "text-muted-foreground")}>
            {value &&
              (value.startsWith("sc-domain:") ? (
                <Globe className="h-3.5 w-3.5 shrink-0 text-primary" />
              ) : (
                <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              ))}
            <span className="truncate">{value ? label(value) : "Select a property…"}</span>
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-50 w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${options.length} properties…`}
              className="mb-1 h-8 pl-8 text-sm"
            />
          </div>
          <div role="listbox" aria-label="Search Console properties" className="max-h-72 overflow-auto scrollbar-thin">
            {filtered.length === 0 && (
              <div className="px-2 py-3 text-center text-xs text-muted-foreground">No match.</div>
            )}
            {filtered.map((s) => {
              const isDomain = s.siteUrl.startsWith("sc-domain:");
              return (
                <button
                  key={s.siteUrl}
                  type="button"
                  role="option"
                  aria-selected={s.siteUrl === value}
                  onClick={() => {
                    onChange(s.siteUrl);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent",
                    s.siteUrl === value && "bg-accent",
                  )}
                >
                  {isDomain ? (
                    <Globe className="h-3.5 w-3.5 shrink-0 text-primary" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate" title={s.siteUrl}>
                    {label(s.siteUrl)}
                  </span>
                  {isDomain && <Chip variant="neutral">domain</Chip>}
                  {s.siteUrl === value && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                </button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
