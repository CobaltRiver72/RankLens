import {PackageCatalog} from './client/Package';
// ---------------------------------------------------------------------------
// Settings: what the owner runs RankLens with, in one place (Kalraj, 2026-10-29: "keys and limits and everything").
//
//   Daily limits     every paid API's daily ceiling: used today, the usual ceiling (change it), and a raise for today only
//                    (ends at midnight Pacific by itself). The server keeps them (server/companionMount.mjs, /api/spend*).
//   Slack bot        the RankLens bot in Slack: setup steps, the AI model, the Team list (Slack id ↔ name ↔ role). Its keys are in Keys and tokens.
//   Keys and tokens  the API keys, LinkMap's integration tokens, sign-ins and the time zone (the same cards as Imports → Keys).
//   Backups          the off-site backup.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Gauge } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { ApiConnections } from "@/components/ApiConnections";
import { IntegrationTokens } from "@/components/IntegrationTokens";
import { SignIns } from "@/components/SignIns";
import { BackupsCard } from "@/components/BackupsCard";
import { SlackSettings } from "@/components/SlackSettings";
import { TimeZoneCard } from "@/components/TimeZoneCard";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Tabs } from "@/components/ui/tabs";
import { useScreenTab } from "@/store/appState";
import { ICON } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

const TABS = [
  {id:"packages",label:"Client packages"},
  { id: "limits", label: "Daily limits" },
  { id: "keys", label: "Keys and tokens" },
  { id: "slack", label: "Slack bot" },
  { id: "backups", label: "Backups" },
] as const;
type Tab = (typeof TABS)[number]["id"];

interface Limit {
  key: string;
  label: string;
  unit: "usd" | "units" | "rows";
  used: number;
  max: number;
  usual: number;
  serverDefault: number;
  today: number | null;
  hardMax: number;
}
interface SpendStatus {
  limits?: Limit[];
  day: string;
  resets: string;
  error?: string;
}

const amount = (l: Pick<Limit, "unit">, n: number) => (l.unit === "usd" ? fmtMoney(n) : `${fmtInt(Math.round(n))} ${l.unit}`);

async function post(path: string): Promise<SpendStatus> {
  const r = await fetch(path, { method: "POST" });
  const b = await r.json().catch(() => null);
  if (!r.ok || !b?.ok) throw new Error(b?.message || `HTTP ${r.status}`);
  return b as SpendStatus;
}

/** One limit: today's use against the ceiling in force, the usual ceiling, and today's raise. */
function LimitRow({ l, onChanged }: { l: Limit; onChanged: (s: SpendStatus) => void }) {
  const [edit, setEdit] = React.useState<"today" | "usual" | null>(null);
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const pct = l.max > 0 ? Math.min(100, Math.round((l.used / l.max) * 100)) : 0;
  async function run(kind: "today" | "usual", reset = false) {
    setBusy(true);
    setErr(null);
    try {
      const q = new URLSearchParams({ key: l.key, ...(reset ? { reset: "1" } : { value }) });
      onChanged(await post(`/api/spend/${kind}?${q}`));
      setEdit(null);
      setValue("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">{l.label}</div>
          <div className="text-xs text-muted-foreground">
            {amount(l, l.used)} used of {amount(l, l.max)} today
            {l.today ? ` (raised for today; usually ${amount(l, l.usual)})` : l.usual !== l.serverDefault ? ` (your usual limit; the server's default is ${amount(l, l.serverDefault)})` : ""}
          </div>
        </div>
        {pct >= 90 ? <Chip variant="bad">{pct}% used</Chip> : pct >= 70 ? <Chip variant="warning">{pct}% used</Chip> : <Chip variant="neutral">{pct}% used</Chip>}
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={`h-full ${pct >= 90 ? "bg-bad" : pct >= 70 ? "bg-warning" : "bg-primary"}`} style={{ width: `${pct}%` }} />
      </div>
      {edit ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            autoFocus
            type="number"
            min={1}
            max={l.hardMax}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={l.unit === "usd" ? "e.g. 50" : "e.g. 80000"}
            className="w-36"
            aria-label={edit === "today" ? `${l.label}: today's limit` : `${l.label}: usual daily limit`}
          />
          <Button size="sm" disabled={busy || !(Number(value) > 0)} onClick={() => void run(edit)}>
            {edit === "today" ? "Set for today" : "Set as usual"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>
            Cancel
          </Button>
          <span className="text-xs text-muted-foreground">
            {edit === "today" ? "Ends at midnight Pacific." : "Every day from now on."} At most {amount(l, l.hardMax)}.
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => (setEdit("today"), setValue(String(Math.ceil(l.max * 1.5))))}>
            Raise for today
          </Button>
          <Button size="sm" variant="ghost" onClick={() => (setEdit("usual"), setValue(String(l.usual)))}>
            Change usual limit
          </Button>
          {l.today != null && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("today", true)}>
              Undo today's raise
            </Button>
          )}
          {l.usual !== l.serverDefault && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("usual", true)}>
              Back to the server's {amount(l, l.serverDefault)}
            </Button>
          )}
        </div>
      )}
      {err && <Note tone="bad">Not changed. {err}</Note>}
    </li>
  );
}

function DailyLimits() {
  const [st, setSt] = React.useState<SpendStatus | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    const read = () =>
      fetch("/api/spend", { cache: "no-store" })
        .then((r) => r.json())
        .then((b: SpendStatus) => live && (setSt(b), setErr(null)))
        .catch((e) => live && setErr(String(e)));
    void read();
    // Spend moves while you work: read again every 30 seconds.
    const t = setInterval(read, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return (
    <Card className="overflow-hidden p-0" aria-label="Daily limits">
      <div className="flex items-start gap-2 border-b p-4">
        <Gauge className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Daily limits</h3>
          <p className="text-xs text-muted-foreground">
            Every paid API call, by you, Claude or the schedule, stops at its day's limit. A raise for today ends at midnight Pacific by itself; the usual limit holds every day.
            {st ? ` Today is ${st.day}.` : ""}
          </p>
        </div>
      </div>
      {err && <Note tone="bad">Couldn't read today's limits. {err}</Note>}
      {st?.error && <Note tone="bad">The spend count can't be read: {st.error}. Paid calls are paused until it can.</Note>}
      {!st ? (
        <p className="p-4 text-sm text-muted-foreground">Reading today's limits…</p>
      ) : !st.limits ? (
        <p className="p-4 text-sm text-muted-foreground">The server is on an older version: reload once it has restarted.</p>
      ) : (
        <ul className="divide-y text-sm">
          {st.limits.map((l) => (
            <LimitRow key={l.key} l={l} onChanged={setSt} />
          ))}
        </ul>
      )}
    </Card>
  );
}

export function Settings() {
  const [tab, setTab] = useScreenTab<Tab>("limits", TABS.map((t) => t.id));
  return (
    <ScrollView>
      <PageHeader title="Settings" subtitle="What RankLens runs with: daily spend limits, API keys and tokens, sign-ins, backups. For every client." />
      <Tabs label="Settings" tabs={[...TABS]} value={tab} onChange={setTab} />
      {tab === "limits" && <DailyLimits />}
      {tab === "packages" && <PackageCatalog />}
      {tab === "keys" && (
        <>
          <ApiConnections />
          <IntegrationTokens />
          <SignIns />
          <TimeZoneCard />
        </>
      )}
      {tab === "slack" && <SlackSettings />}
      {tab === "backups" && <BackupsCard />}
    </ScrollView>
  );
}
