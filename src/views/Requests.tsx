// ---------------------------------------------------------------------------
// Requests: what the team asks for in Slack that Kalraj has to do (server/slackBot.mjs). The Slack bot only LOGS a request; it changes nothing.
// Here Kalraj filters them by person, status and client, accepts one, finishes it or declines it, with a note. Done and declined are posted back
// in the Slack thread the request was asked in (with the note). A request is never deleted. The server keeps them (server/slackStore.mjs).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Check, Inbox, Loader2, X } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Textarea } from "@/components/ui/textarea";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";

type Status = "new" | "accepted" | "done" | "declined";
interface RequestRow {
  id: number;
  from: { name: string; slackId: string };
  for: string;
  client: { id: string | null; name: string | null } | null;
  what: string;
  summary: string;
  missing?: string[];
  supplied?: Record<string,{detail:string;source:string}>;
  status: Status;
  note: string | null;
  slack: { channel: string | null; threadTs: string | null };
  createdAt: number;
  updatedAt: number;
  updatedBy: string | null;
  notifiedStatus: string | null;
}
interface Listing {
  total: number;
  requests: RequestRow[];
  counts: Record<Status, number>;
}

const STATUS_LABEL: Record<Status, string> = { new: "New", accepted: "Accepted", done: "Done", declined: "Declined" };
const STATUS_CHIP: Record<Status, "info" | "warning" | "good" | "neutral"> = { new: "info", accepted: "warning", done: "good", declined: "neutral" };

async function call(path: string, init?: RequestInit) {
  const res = await fetch(path, { cache: "no-store", ...init, headers: init?.body ? { "content-type": "application/json" } : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `HTTP ${res.status}`);
  return out;
}

function RequestCard({ r, onChanged }: { r: RequestRow; onChanged: () => void }) {
  const [note, setNote] = React.useState(r.note ?? "");
  const [busy, setBusy] = React.useState<Status | "note" | null>(null);
  const [msg, setMsg] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const inSlack = !!r.slack.channel;

  async function change(status: Status | undefined) {
    setBusy(status ?? "note");
    setMsg(null);
    try {
      const out = await call(`/api/requests/update?id=${r.id}`, { method: "POST", body: JSON.stringify({ ...(status ? { status } : {}), note }) });
      const told = out.slackNotified === true ? " Slack has been told." : out.slackNotified === false ? " The change is saved, but Slack could not be told yet: RankLens tries again every minute." : "";
      setMsg({ tone: "good", text: `Saved.${told}` });
      onChanged();
    } catch (e) {
      setMsg({ tone: "bad", text: `Not saved. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  }

  const closed = r.status === "done" || r.status === "declined";
  return (
    <Card className="space-y-3 p-4" aria-label={`Request ${r.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">#{r.id}</span>
            <Chip variant={STATUS_CHIP[r.status]}>{STATUS_LABEL[r.status]}</Chip>
            {r.client?.name && <Chip variant="tag">{r.client.name}</Chip>}
          </div>
          <p className="mt-1 text-sm font-medium [overflow-wrap:anywhere]">{r.summary}</p>
          {!!r.missing?.length && <p className="mt-1 text-xs text-muted-foreground">Still needed: {r.missing.join("; ")}</p>}
          {Object.entries(r.supplied ?? {}).map(([item,value])=><p key={item} className="mt-1 text-xs text-muted-foreground">{item}: {value.detail} (from Slack; please check)</p>)}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {r.from.name} asked {fmtAgo(r.createdAt)} ({fmtDateTime(r.createdAt)}) · for {r.for}
            {inSlack ? " · in Slack" : ""}
          </p>
        </div>
      </div>
      <blockquote className="rounded-md border-l-2 bg-muted/40 px-3 py-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{r.what}</blockquote>
      <Field label="Note" help={inSlack ? "Posted in the Slack thread when you mark it done or declined." : "Kept with the request."}>
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional: what was done, or why not" maxLength={1000} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        {r.status !== "accepted" && !closed && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void change("accepted")}>
            {busy === "accepted" && <Loader2 className="animate-spin" />}Accept
          </Button>
        )}
        {r.status !== "done" && (
          <Button size="sm" disabled={!!busy} onClick={() => void change("done")}>
            {busy === "done" ? <Loader2 className="animate-spin" /> : <Check />}Mark done
          </Button>
        )}
        {r.status !== "declined" && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void change("declined")}>
            {busy === "declined" ? <Loader2 className="animate-spin" /> : <X />}Decline
          </Button>
        )}
        {closed && r.status !== "new" && (
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void change("new")}>
            Reopen
          </Button>
        )}
        {note !== (r.note ?? "") && (
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void change(undefined)}>
            {busy === "note" && <Loader2 className="animate-spin" />}Save note only
          </Button>
        )}
        {r.updatedBy && r.status !== "new" && <span className="text-xs text-muted-foreground">Last changed by {r.updatedBy} {fmtAgo(r.updatedAt)}</span>}
      </div>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
    </Card>
  );
}

export function Requests() {
  const [data, setData] = React.useState<Listing | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<"open" | "all" | Status>("open");
  const [person, setPerson] = React.useState("");
  const [client, setClient] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      setData(await call("/api/requests?limit=500"));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const people = React.useMemo(() => [...new Set((data?.requests ?? []).map((r) => r.from.name))].sort(), [data]);
  const clients = React.useMemo(() => [...new Set((data?.requests ?? []).map((r) => r.client?.name).filter((n): n is string => !!n))].sort(), [data]);
  const rows = (data?.requests ?? []).filter(
    (r) => (status === "all" ? true : status === "open" ? r.status === "new" || r.status === "accepted" : r.status === status) && (!person || r.from.name === person) && (!client || r.client?.name === client),
  );
  const c = data?.counts;

  return (
    <ScrollView>
      <PageHeader title="Requests" subtitle="What the team asked for in Slack. The bot only logs them: nothing is done until you do it. Done and declined are posted back in the Slack thread." />
      {err && <Note tone="bad">Couldn't read the requests. {err}</Note>}
      <Card className="flex flex-wrap items-end gap-3 p-4" aria-label="Filters">
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="open">Open ({(c?.new ?? 0) + (c?.accepted ?? 0)})</option>
            <option value="new">New ({c?.new ?? 0})</option>
            <option value="accepted">Accepted ({c?.accepted ?? 0})</option>
            <option value="done">Done ({c?.done ?? 0})</option>
            <option value="declined">Declined ({c?.declined ?? 0})</option>
            <option value="all">All</option>
          </Select>
        </Field>
        <Field label="Asked by">
          <Select value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Client">
          <Select value={client} onChange={(e) => setClient(e.target.value)}>
            <option value="">All clients</option>
            {clients.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </Field>
      </Card>
      {!data && !err && <p className="text-sm text-muted-foreground">Reading the requests…</p>}
      {data && rows.length === 0 && (
        <Card className="flex items-center gap-3 p-6 text-sm text-muted-foreground">
          <Inbox className={`${ICON.card} shrink-0`} aria-hidden />
          <span>{data.total === 0 ? "Nothing yet. When someone asks @RankLens in Slack to do something, it shows up here." : "No requests match these filters."}</span>
        </Card>
      )}
      <div className="space-y-3">
        {rows.map((r) => (
          <RequestCard key={`${r.id}-${r.updatedAt}`} r={r} onChanged={() => void load()} />
        ))}
      </div>
    </ScrollView>
  );
}
