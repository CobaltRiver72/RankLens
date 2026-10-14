// A tracked keyword's city, device and priority, set in the app (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 3). Until now only the
// MCP (update_tracked_keyword) could set the city, and a keyword without one is skipped by every scheduled check.
//
// The city is read the way the checks read it (lib/serp/location.ts, toSerpLocation): "Wilmington, NC", a state, or DataForSEO's
// own "Wilmington,North Carolina,United States". Saving moves the next check there; the change log starts a new baseline at the
// new place (it compares a check only with the one before it at the same place and device), the same rule as "Checked from".

import * as React from "react";
import { db, type TrackedKeyword } from "@/lib/db";
import { toSerpLocation } from "@/lib/serp/location";
import { Button } from "@/components/ui/button";

export function KeywordLocationEditor({ keyword, autoFocus = false }: { keyword: TrackedKeyword; autoFocus?: boolean }) {
  const [city, setCity] = React.useState(keyword.location ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [saved, setSaved] = React.useState("");
  const input = React.useRef<HTMLInputElement>(null);
  const box = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    setCity(keyword.location ?? "");
    setError("");
    setSaved("");
  }, [keyword.id, keyword.location]);
  // Opened from "Review keyword": bring the box into view and put the cursor in it.
  React.useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => {
      box.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      input.current?.focus();
    }, 150);
    return () => window.clearTimeout(t);
  }, [autoFocus, keyword.id]);

  const typed = city.trim();
  const parsed = typed ? toSerpLocation(typed) : null;
  const changed = typed !== (keyword.location ?? "");
  const unreadable = !!typed && !parsed;

  async function patch(p: Partial<TrackedKeyword>, msg: string) {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      await db.trackedKeyword.update(keyword.id, { ...p, updatedAt: Date.now() });
      setSaved(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveCity() {
    if (unreadable) return;
    await patch({ location: typed || undefined }, typed ? `Saved: the next check runs in ${parsed?.locationName ?? typed}.` : "Location removed: automatic checks skip this keyword.");
  }

  return (
    <div ref={box} className="space-y-2 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
          City
          <input
            ref={input}
            value={city}
            onChange={(e) => (setCity(e.target.value), setError(""), setSaved(""))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && changed && !unreadable && !busy) void saveCity();
            }}
            placeholder="Wilmington, NC"
            aria-invalid={unreadable || undefined}
            className="h-8 w-56 max-w-full rounded-md border bg-background px-2 text-sm text-foreground"
          />
        </label>
        <Button size="sm" variant={changed && !unreadable ? "default" : "outline"} disabled={busy || !changed || unreadable} onClick={() => void saveCity()}>
          Save
        </Button>
        <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          Device
          <select
            value={keyword.device ?? ""}
            disabled={busy}
            onChange={(e) => void patch({ device: (e.target.value || undefined) as TrackedKeyword["device"] }, "Device saved: the next check uses it.")}
            className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
          >
            <option value="">The client's default</option>
            <option value="desktop">Computer</option>
            <option value="mobile">Phone</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          Priority
          <select
            value={keyword.priority ?? ""}
            disabled={busy}
            onChange={(e) => void patch({ priority: (e.target.value || undefined) as TrackedKeyword["priority"] }, "Priority saved.")}
            className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
          >
            <option value="">None</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {unreadable ? (
          <span role="alert" className="text-destructive">
            “{typed}” can't be read as a place: use “City, ST” (“Wilmington, NC”), a state, or “Wilmington,North Carolina,United States”.
          </span>
        ) : parsed ? (
          <>Checked in {parsed.locationName.replace(/,/g, ", ")}{parsed.scope === "state" ? " (the whole state)" : ""}.</>
        ) : (
          <span className="text-amber-700 dark:text-amber-400">No location: automatic checks skip this keyword.</span>
        )}{" "}
        A new city or device starts a new baseline in the change log: positions from two places aren't compared.
      </p>
      {saved && <p className="text-xs text-emerald-700 dark:text-emerald-300">{saved}</p>}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
