// ---------------------------------------------------------------------------
// Search Console history that no client uses (a property that was disconnected,
// or never belonged to a client), listed on Portfolio. Removing it is the user's
// own deliberate step, never automatic: they type the property to confirm, the
// server takes a whole-store backup first (no backup, no delete), and it refuses
// anything a client still uses or that is still being synced. This deletes
// history for good, past Google's 16-month window, so it is hard to do by accident.
// Shows nothing when there is nothing to remove.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { fmtRange } from "@/lib/ui/format";

interface Orphan {
  property: string;
  tracked: boolean;
  stored: { firstDay?: string | null; lastDay?: string | null; daysWithData?: number };
}

export function OrphanGscData() {
  const [orphans, setOrphans] = React.useState<Orphan[] | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);

  const load = React.useCallback(() => {
    fetch("/api/gsc/orphans", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => setOrphans(Array.isArray(b?.orphans) ? b.orphans : []))
      .catch(() => setOrphans([]));
  }, []);
  React.useEffect(load, [load]);

  async function remove(property: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/gsc/orphans?${new URLSearchParams({ property, confirm: typed })}`, { method: "DELETE" });
      const b = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; deletedDays?: number };
      if (!res.ok || !b.ok) {
        setMessage({ tone: "bad", text: `Couldn't remove it. ${b.message ?? "Try again in a minute."}` });
        return;
      }
      setMessage({ tone: "good", text: `Removed ${b.deletedDays ?? 0} stored days of ${property}. A backup of the whole store was taken first.` });
      setPicked(null);
      setTyped("");
      load();
    } catch {
      setMessage({ tone: "bad", text: "Couldn't remove it. Try again in a minute." });
    } finally {
      setBusy(false);
    }
  }

  if (!orphans?.length && !message) return null;
  return (
    <Card className="space-y-3 p-4" role="region" aria-label="Search Console data no client uses">
      <div>
        <h2 className="text-sm font-semibold">Search Console history no client uses</h2>
        <p className="text-xs text-muted-foreground">
          This history belongs to no client and is shown nowhere. Removing it is permanent (a backup of the whole store is taken first). Properties still being synced can't be removed here.
        </p>
      </div>
      {message && <Note tone={message.tone}>{message.text}</Note>}
      <ul className="divide-y border-t">
        {(orphans ?? []).map((o) => (
          <li key={o.property} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{o.property}</div>
                <div className="text-xs text-muted-foreground">
                  {o.stored?.firstDay && o.stored?.lastDay ? fmtRange(o.stored.firstDay, o.stored.lastDay) : "stored days"}
                  {o.stored?.daysWithData ? ` · ${o.stored.daysWithData} days` : ""}
                  {o.tracked ? " · still being synced" : ""}
                </div>
              </div>
              <Button size="sm" variant="outline" disabled={o.tracked} onClick={() => (setPicked(picked === o.property ? null : o.property), setTyped(""))}>
                {picked === o.property ? "Cancel" : "Remove…"}
              </Button>
            </div>
            {picked === o.property && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Field label={`Type the property to confirm: ${o.property}`} className="min-w-0 flex-1">
                  <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
                </Field>
                <Button size="sm" variant="destructive" disabled={busy || typed !== o.property} onClick={() => void remove(o.property)}>
                  {busy && <Loader2 className="animate-spin" />}
                  Remove for good
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
