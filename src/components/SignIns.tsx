// ---------------------------------------------------------------------------
// Imports → Keys and tokens → API connections → Sign-ins: every time someone signed in to RankLens or
// tried to (time, result, where from, which browser), and "Sign out every device".
// The server keeps the last 300 (server/signins.mjs). A new password in hPanel also
// signs every device out.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { fmtDateTime } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";

interface SignInEvent {
  at: number;
  result: "ok" | "wrong-password" | "throttled";
  from: string;
  ua: string;
  device: string | null;
  count?: number;
}
const RESULT: Record<SignInEvent["result"], { label: string; variant: "good" | "bad" | "warning" }> = {
  ok: { label: "Signed in", variant: "good" },
  "wrong-password": { label: "Wrong password", variant: "bad" },
  throttled: { label: "Blocked", variant: "warning" },
};
const DAY = 24 * 60 * 60 * 1000;
const SHOWN = 15;

/** "Chrome on Mac", "Claude's MCP (Node)": enough to tell your own browsers from a stranger's. */
function browserOf(ua: string): string {
  if (!ua) return "unknown browser";
  if (/^node|undici/i.test(ua)) return "a script (Node, e.g. Claude's MCP)";
  if (/curl|wget|python|go-http|java\//i.test(ua)) return "a script";
  const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "a browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${b} on ${os}` : b;
}

async function api(method: "GET" | "POST", path = "") {
  const res = await fetch(`/api/settings/signins${path}`, { method, cache: "no-store" });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `HTTP ${res.status}`);
  return out as { events: SignInEvent[]; revokedAt: number | null };
}

export function SignIns() {
  const [events, setEvents] = React.useState<SignInEvent[] | null>(null);
  const [revokedAt, setRevokedAt] = React.useState<number | null>(null);
  const [all, setAll] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);

  React.useEffect(() => {
    api("GET").then(
      (out) => {
        setEvents(out.events);
        setRevokedAt(out.revokedAt);
      },
      () => setError("The sign-ins could not be read. Reload the page to try again."),
    );
  }, []);

  async function signOutAll() {
    setError(null);
    setDone(false);
    try {
      const out = await api("POST", "/sign-out-everywhere");
      setEvents(out.events);
      setRevokedAt(out.revokedAt);
      setDone(true);
    } catch (e) {
      setError(`Nothing was signed out.${e instanceof Error && e.message ? ` ${e.message}` : ""}`);
    }
  }

  const now = Date.now();
  const recent = (events ?? []).filter((e) => now - e.at < 30 * DAY);
  const ok = recent.filter((e) => e.result === "ok").length;
  const failed = recent.filter((e) => e.result !== "ok").reduce((n, e) => n + (e.count ?? 1), 0);
  const shown = all ? (events ?? []) : (events ?? []).slice(0, SHOWN);

  return (
    <Card className="space-y-3 p-4" aria-label="Sign-ins">
      <div className="flex items-start gap-2">
        <ShieldCheck className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Sign-ins</h3>
          <p className="text-xs text-muted-foreground">
            Every sign-in to RankLens and every wrong password, newest first. If you see one that isn't you, sign out every device, then change the password in hPanel (a new password also signs every device out).
          </p>
        </div>
        <ConfirmCost size="sm" variant="destructive" label="Sign out every device" title="Every browser and Claude's MCP must sign in again. This browser stays signed in." onConfirm={signOutAll} />
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {done && <Note tone="good">Every other device is signed out. This browser stays signed in; Claude's MCP signs in again on its own with its saved password.</Note>}
      {events && (
        <p className="text-xs text-muted-foreground">
          Last 30 days: {ok} sign-in{ok === 1 ? "" : "s"}, {failed} failed tr{failed === 1 ? "y" : "ies"}.
          {revokedAt ? ` Every device was last signed out ${fmtDateTime(revokedAt)}.` : ""}
        </p>
      )}
      {events && events.length === 0 && <p className="text-sm text-muted-foreground">No sign-ins recorded yet. The list starts from this update.</p>}
      {shown.length > 0 && (
        <ul className="divide-y">
          {shown.map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0">
              <Chip variant={RESULT[e.result]?.variant ?? "neutral"}>
                {RESULT[e.result]?.label ?? e.result}
                {e.count && e.count > 1 ? ` ×${e.count}` : ""}
              </Chip>
              <span className="text-sm tabular-nums">{fmtDateTime(e.at)}</span>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {browserOf(e.ua)} · from {e.from}
                {e.device ? " · a browser that signed in before" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {events && events.length > SHOWN && (
        <Button size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${events.length}`}
        </Button>
      )}
    </Card>
  );
}
