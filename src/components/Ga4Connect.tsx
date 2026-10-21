import * as React from "react";
import { BarChart3, CheckCircle2, Loader2, PlugZap, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Ga4Health } from "@/components/Ga4Health";
import { ga4, forgetGa4, type Ga4ConnectPreview, type Ga4KeyEvents, type Ga4PropertyRow, type Ga4Status, type Ga4StatusClient } from "@/lib/ga4/client";
import { getGscStatus, openConsentTab, startGscConnect } from "@/lib/gsc/auth";
import { setGa4LeadEvents, setGa4Property } from "@/lib/projects";
import { fmtAgo, fmtDate, fmtRange } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Google Analytics (GA4) on Imports, under the Search Console card (docs/GA4-PLAN.md §9). One Google login covers both: this card only
 * says whether the Analytics permission came with it (and offers Reconnect Google when it did not), lists every client with the property
 * matched by domain, and lets the owner connect each one (a preview first, and only the owner's click connects), choose what counts as a
 * lead, and see when the server last fetched. Nothing here deletes anything.
 */
export function Ga4Connect() {
  const [status, setStatus] = React.useState<Ga4Status | null>(null);
  const [props, setProps] = React.useState<Ga4PropertyRow[]>([]);
  const [propsNote, setPropsNote] = React.useState("");
  const [error, setError] = React.useState("");
  const [reconnecting, setReconnecting] = React.useState(false);
  const [reconnectMsg, setReconnectMsg] = React.useState("");
  // Clients connected a moment ago, before the server's copy of the vault has them.
  const [pending, setPending] = React.useState<Set<string>>(new Set());
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = React.useCallback(async () => {
    try {
      const s = await ga4.status();
      if (!mounted.current) return;
      setStatus(s);
      setError("");
      setPending((p) => new Set([...p].filter((id) => !s.clients.find((c) => c.client === id)?.connected)));
      if (s.google.analytics.granted) {
        const r = await ga4.properties();
        if (!mounted.current) return;
        setProps(r.properties);
        setPropsNote(r.problem ?? "");
      } else {
        setProps([]);
      }
    } catch (e) {
      if (mounted.current) setError(errText(e));
    }
  }, []);

  React.useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function reconnect() {
    const tab = openConsentTab();
    setReconnecting(true);
    setError("");
    setReconnectMsg("");
    try {
      const before = (await getGscStatus().catch(() => null))?.obtainedAt ?? 0;
      await startGscConnect((m) => setReconnectMsg(m), tab, undefined, (s) => s.connected && (s.obtainedAt ?? 0) > before);
      forgetGa4();
      await load();
    } catch (e) {
      tab?.close();
      if (mounted.current) setError(errText(e));
    } finally {
      if (mounted.current) setReconnecting(false);
    }
  }

  const google = status?.google;
  const granted = !!google?.analytics.granted;

  return (
    <Card className="space-y-4 p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
          <BarChart3 className={ICON.card} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Google Analytics</h3>
          <p className="text-xs text-muted-foreground">
            What happens after the click: visits, and the calls, forms and bookings that follow. It uses the same Google login as Search Console, with one more
            permission, and the server fetches each connected client by itself.
          </p>
        </div>
      </div>

      {!status && !error && <p className="text-sm text-muted-foreground">Checking Analytics…</p>}
      {error && (
        <Note tone="bad" actions={<Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>}>
          <span className="font-medium">That didn&apos;t work.</span> {error}
        </Note>
      )}

      {status && !status.available && <Note tone="warning">The Analytics store is not available on this server right now, so nothing is fetched or shown.</Note>}

      {status && !google?.connected && (
        <Note tone="neutral">
          {google?.needsReconnect ? "Google needs reconnecting: use the Search Console card above." : "Connect Google in the Search Console card above first. Analytics uses that login."}
        </Note>
      )}

      {status && google?.connected && !granted && (
        <Note
          tone="warning"
          actions={
            <Button size="sm" onClick={() => void reconnect()} disabled={reconnecting}>
              {reconnecting ? <Loader2 className="animate-spin" /> : <PlugZap />}
              {reconnecting ? "Reconnecting…" : "Reconnect Google"}
            </Button>
          }
        >
          Analytics permission not granted. Reconnect Google and leave both permissions ticked (Search Console and Analytics). Search Console keeps working whatever you
          tick. {reconnecting && reconnectMsg ? <span className="block text-xs">{reconnectMsg}</span> : null}
        </Note>
      )}

      {status && granted && (
        <Note tone="good">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className={ICON.inline} aria-hidden /> Analytics permission granted.
          </span>
        </Note>
      )}
      {status && granted && propsNote && <Note tone="warning">{propsNote}</Note>}
      {status && status.ingest?.blocked && google?.connected && granted && <Note tone="warning">Not fetching: {status.ingest.blocked}.</Note>}

      {status && status.clients.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {status.clients.map((c) => (
            <ClientRow key={c.client} c={c} granted={granted} props={props} pending={pending.has(c.client)} onChanged={() => void load()} onConnected={(id) => setPending((p) => new Set(p).add(id))} />
          ))}
        </ul>
      )}
      {status && granted && status.clients.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Days are the property&apos;s own (its time zone), so a day can differ from Search Console&apos;s Pacific day. The server fetches every six hours: all of a
          property&apos;s history the first time, then each new day and the last few days Google is still revising. Add this Google login as <span className="font-medium">Viewer</span> on each
          client&apos;s Google Analytics first.
        </p>
      )}
    </Card>
  );
}

function ClientRow({ c, granted, props, pending, onChanged, onConnected }: { c: Ga4StatusClient; granted: boolean; props: Ga4PropertyRow[]; pending: boolean; onChanged: () => void; onConnected: (id: string) => void }) {
  const [open, setOpen] = React.useState<"" | "connect" | "leads">("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState("");

  async function refresh() {
    setBusy(true);
    setMsg("");
    try {
      await ga4.refresh(c.client);
      forgetGa4(c.client);
      setMsg("Fetching now. New days appear in a minute or two.");
      window.setTimeout(onChanged, 1500);
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const lp = c.lastPass;
  const st = c.stored;
  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{c.name}</p>
          <p className="text-xs text-muted-foreground">{c.domain ?? "No domain set"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {c.connected && c.syncing && <Chip variant="info">Fetching…</Chip>}
          {c.connected && !c.syncing && lp && lp.ok && <Chip variant="good">Up to date</Chip>}
          {c.connected && !c.syncing && lp && !lp.ok && <Chip variant="bad">Needs a look</Chip>}
          {c.connected && !lp && <Chip variant="neutral">Waiting for the first fetch</Chip>}
          {!c.connected && pending && <Chip variant="info">Connected: fetching starts shortly</Chip>}
          {c.connected && (
            <>
              <Button variant="outline" size="sm" onClick={() => setOpen(open === "leads" ? "" : "leads")}>
                What counts as a lead
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={busy || !granted}>
                <RefreshCw className={busy ? "animate-spin" : undefined} /> Refresh
              </Button>
            </>
          )}
          {!c.connected && !pending && granted && (
            <Button variant="outline" size="sm" onClick={() => setOpen(open === "connect" ? "" : "connect")}>
              Connect
            </Button>
          )}
        </div>
      </div>

      {c.connected && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">{c.ga4?.name || "Property"}</span> ({c.ga4?.propertyId}){c.timeZone ? `, days in ${c.timeZone}` : ""}
          </p>
          <p>
            {st?.firstDay ? (
              <>
                Stored {fmtRange(st.firstDay, st.lastDay)} ({fmtInt(st.daysFetched)} days){c.daysMissing ? `, ${fmtInt(c.daysMissing)} days still to fetch` : ""}
                {st.daysFlagged ? `, ${fmtInt(st.daysFlagged)} approximate` : ""}
              </>
            ) : (
              "Nothing stored yet."
            )}
            {lp?.lastOkAt ? ` Last fetched ${fmtAgo(lp.lastOkAt)}.` : ""}
          </p>
          <p>
            Leads count: {c.leadSource === "owner" ? "your choice" : "the property's key events"}
            {c.leadEvents && c.leadEvents.length ? ` (${c.leadEvents.join(", ")})` : c.leadEvents ? " (none set in Google Analytics yet: visits show, leads stay 0)" : ""}
          </p>
          {lp && !lp.ok && lp.error && <p className="text-bad">{lp.error}</p>}
          {lp?.quotaStop && <p className="text-warning">Google&apos;s daily limit for this property is nearly used: the fetch resumes tomorrow.</p>}
        </div>
      )}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}

      {open === "connect" && !c.connected && <ConnectPanel c={c} props={props} onDone={() => { setOpen(""); onConnected(c.client); onChanged(); }} />}
      {open === "leads" && c.connected && <LeadPanel c={c} onDone={() => { setOpen(""); onChanged(); }} />}
      {c.connected && <Ga4Health projectId={c.client} />}
    </li>
  );
}

function ConnectPanel({ c, props, onDone }: { c: Ga4StatusClient; props: Ga4PropertyRow[]; onDone: () => void }) {
  const matched = props.find((p) => p.matchedClient?.client === c.client && !p.usedBy);
  const [property, setProperty] = React.useState(matched?.propertyId ?? "");
  const [preview, setPreview] = React.useState<Ga4ConnectPreview | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function check() {
    setBusy(true);
    setError("");
    setPreview(null);
    try {
      setPreview(await ga4.connectPreview(c.client, property));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function connect() {
    setBusy(true);
    setError("");
    try {
      // The owner's click is the yes. The server checks once more and answers the object; the app writes it into the client (it syncs to the server).
      const r = await ga4.connect(c.client, property, "operator");
      await setGa4Property(c.client, r.ga4);
      forgetGa4(c.client);
      onDone();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }

  const free = props.filter((p) => !p.usedBy || p.usedBy.client === c.client);
  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <Field label="Google Analytics property" help={matched ? `Matched to ${c.domain} by its website address.` : free.length ? "Pick the property this client's website reports into." : "No property is visible to this Google login. Ask for Viewer access on the client's Google Analytics, then press Refresh properties."}>
        <Select value={property} onChange={(e) => { setProperty(e.target.value); setPreview(null); }} className="w-full">
          <option value="">Choose a property…</option>
          {free.map((p) => (
            <option key={p.propertyId} value={p.propertyId}>
              {p.name} ({p.propertyId}){p.hosts.length ? `: ${p.hosts.join(", ")}` : ""}
            </option>
          ))}
        </Select>
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => void check()} disabled={!property || busy}>
          {busy && !preview ? <Loader2 className="animate-spin" /> : null} Check it
        </Button>
        <Button size="sm" variant="ghost" onClick={async () => { await ga4.properties(true); onDone(); }}>
          Refresh properties
        </Button>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {preview && !preview.ok && <Note tone="bad">{preview.problem?.message}</Note>}
      {preview?.ok && (
        <div className="space-y-2">
          <Note tone="info">
            <p className="font-medium">
              Connect {preview.clientName} to {preview.property.name} ({preview.property.propertyId})?
            </p>
            <p className="text-xs">
              {preview.willFetch} The site on it: {preview.hosts?.join(", ") || "not listed"}. Days are in {preview.property.timeZone}. Key events: {preview.keyEvents?.length ? preview.keyEvents.join(", ") : "none"}. Created {fmtDate(preview.property.createdAt)}.
            </p>
          </Note>
          {preview.warnings?.map((w) => (
            <Note key={w} tone="warning">
              {w}
            </Note>
          ))}
          <Button size="sm" onClick={() => void connect()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <PlugZap />} Yes, connect {preview.clientName}
          </Button>
        </div>
      )}
    </div>
  );
}

function LeadPanel({ c, onDone }: { c: Ga4StatusClient; onDone: () => void }) {
  const [data, setData] = React.useState<Ga4KeyEvents | null>(null);
  const [custom, setCustom] = React.useState(c.leadSource === "owner");
  const [picked, setPicked] = React.useState<Set<string>>(new Set(c.leadEvents ?? []));
  const [effect, setEffect] = React.useState<{ before: number; after: number; visits: number; warnings: string[] } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let live = true;
    ga4
      .keyEvents(c.client)
      .then((r) => live && "propertyKeyEvents" in r && setData(r))
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [c.client]);

  const names = React.useMemo(() => {
    if (!data) return [] as Array<{ event: string; count: number | null; key: boolean }>;
    const seen = new Map(data.candidates.map((x) => [x.event, x]));
    const out = data.propertyKeyEvents.map((k) => ({ event: k.eventName, count: seen.get(k.eventName)?.count ?? null, key: true }));
    for (const x of data.candidates) if (x.looksLikeLead && !x.isKeyEvent) out.push({ event: x.event, count: x.count, key: false });
    for (const e of picked) if (!out.some((o) => o.event === e)) out.push({ event: e, count: null, key: false });
    return out;
  }, [data, picked]);

  const chosen = custom ? [...picked] : null;
  async function preview() {
    setBusy(true);
    setError("");
    try {
      const r = await ga4.leadEventsEffect(c.client, chosen);
      setEffect({ before: r.effect?.leadsBefore ?? 0, after: r.effect?.leadsAfter ?? 0, visits: r.effect?.visits ?? 0, warnings: r.warnings });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await setGa4LeadEvents(c.client, chosen);
      forgetGa4(c.client);
      onDone();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <p className="text-sm font-medium">What counts as a lead for {c.name}</p>
      {!data && !error && <p className="text-xs text-muted-foreground">Reading the property&apos;s events…</p>}
      {error && <Note tone="bad">{error}</Note>}
      {data && (
        <>
          <CheckRow type="radio" checked={!custom} onChange={() => { setCustom(false); setEffect(null); }} label="The property's key events" help={`${data.propertyKeyEvents.length ? data.propertyKeyEvents.map((k) => k.eventName).join(", ") : "None set in Google Analytics yet"}. Follows any change made in Google Analytics.`} />
          <CheckRow type="radio" checked={custom} onChange={() => { setCustom(true); setEffect(null); }} label="Only the events I tick" />
          {custom && (
            <div className="space-y-2 pl-6">
              {names.length === 0 && <p className="text-xs text-muted-foreground">No call, form or booking events found in the last {data.days} days.</p>}
              {names.map((n) => (
                <CheckRow
                  key={n.event}
                  checked={picked.has(n.event)}
                  onChange={(on) => {
                    setEffect(null);
                    setPicked((p) => {
                      const next = new Set(p);
                      if (on) next.add(n.event);
                      else next.delete(n.event);
                      return next;
                    });
                  }}
                  label={n.event}
                  help={`${n.key ? "Key event" : "Looks like a lead"}${n.count !== null ? `, ${fmtInt(n.count)} in the last ${data.days} days` : ""}`}
                />
              ))}
            </div>
          )}
          {effect && (
            <Note tone="info">
              In the last 90 days this would count {fmtInt(effect.after)} leads (now {fmtInt(effect.before)}) on {fmtInt(effect.visits)} visits. Every past number follows the change.
              {effect.warnings.map((w) => (
                <span key={w} className="mt-1 block text-xs">{w}</span>
              ))}
            </Note>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void preview()} disabled={busy}>
              See the effect
            </Button>
            <Button size="sm" onClick={() => void save()} disabled={busy || !effect}>
              Save
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
