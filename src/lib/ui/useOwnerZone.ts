// The owner's time zone in the app: read once from the server (GET /api/settings/owner), kept in format.ts (so fmtDateTime and the rest use it),
// and a hook so a screen re-draws when it changes. Settings → Time zone (src/components/TimeZoneCard.tsx) is the one place it is set.

import * as React from "react";
import { DEFAULT_ZONE, getOwnerZone, isValidZone, setOwnerZone } from "@/lib/ui/format";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The owner's zone, re-read when it is changed. */
export function useOwnerZone(): string {
  return React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getOwnerZone,
    () => DEFAULT_ZONE,
  );
}

/** Ask the server which zone the owner chose. Quiet on failure: Pacific stays. */
export async function loadOwnerZone(): Promise<void> {
  try {
    const res = await fetch("/api/settings/owner", { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json()) as { timeZone?: string };
    if (isValidZone(body.timeZone) && body.timeZone !== getOwnerZone()) {
      setOwnerZone(body.timeZone);
      emit();
    }
  } catch {
    /* offline: the default */
  }
}

/** Save the zone on the server (once, for the app, the MCP and the reports). Throws the server's sentence on a refusal. */
export async function saveOwnerZone(timeZone: string): Promise<void> {
  const res = await fetch("/api/settings/owner", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ timeZone }) });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; timeZone?: string; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || "The time zone could not be saved. Try again in a minute.");
  setOwnerZone(body.timeZone);
  emit();
}
