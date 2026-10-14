import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { PlugZap, RefreshCw, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import {
  checkGscCompanion,
  getGscStatus,
  saveGscOAuthConfig,
  startGscConnect,
  openConsentTab,
  disconnectGsc,
  type GscStatus,
} from "@/lib/gsc/auth";
import { listSites as fetchSites, type SiteEntry } from "@/lib/gsc/api";
import { syncGsc, type Coverage } from "@/lib/gsc/sync";
import { gscDaysAgo } from "@/lib/gsc/range";
import { rangeId, syncClient, useLiveGsc } from "@/lib/gsc/live";
import { setGscProperty } from "@/lib/projects";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Progress } from "@/components/ui/progress";
import { fmtRange } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";
import { PropertyPicker } from "@/components/PropertyPicker";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { cn, fmtInt } from "@/lib/utils";
import type { CompanionStatus } from "@/lib/backlinks/verify";
import { CompanionHttpError, signInAgain } from "@/lib/backlinks/companionClient";
import { isProxiedCompanion } from "@/lib/backlinks/verifyConfig";

type SyncPhase = "idle" | "syncing" | "done" | "error";

/**
 * Connect + sync Google Search Console. Auth now lives in the companion (see
 * companion/gsc.mjs): connect once, and every future request — this tab, a
 * reload, a different project — just works, no reconnect popup. The old
 * in-browser implicit-flow token (gone every reload, dead after ~1hr) is what
 * used to force reconnecting constantly; that flow is retired entirely.
 */
/** The property's site and the client's, when they differ (the client's from its other fields, not the property being replaced). */
function propertyMismatch(project: Parameters<typeof projectDomain>[0], property: string): { property: string; client: string } | null {
  const prop = normalizeDomain(property);
  const client = projectDomain({ ...project, gscProperty: undefined });
  if (!prop || !client || prop === client || prop.endsWith(`.${client}`) || client.endsWith(`.${prop}`)) return null;
  return { property: prop, client };
}

export function GscConnect() {
  const { projectId, setActiveSnapshotId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const { mode } = useLiveGsc(projectId);
  const live = mode === "live";

  const [companion, setCompanion] = React.useState<CompanionStatus | null>(null);
  const [gsc, setGsc] = React.useState<GscStatus | null>(null);
  const [checking, setChecking] = React.useState(true);
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const [savingSetup, setSavingSetup] = React.useState(false);

  const [connecting, setConnecting] = React.useState(false);
  const [connectMsg, setConnectMsg] = React.useState("");

  const [sites, setSites] = React.useState<SiteEntry[]>([]);
  const [site, setSite] = React.useState("");
  const [loadingSites, setLoadingSites] = React.useState(false);
  const [startDate, setStartDate] = React.useState(() => gscDaysAgo(485)); // ~16 months (GSC max)
  const [endDate, setEndDate] = React.useState(() => gscDaysAgo(2));
  const [coverage, setCoverage] = React.useState<Coverage>("querypage");

  const [syncPhase, setSyncPhase] = React.useState<SyncPhase>("idle");
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState("");
  const [error, setError] = React.useState("");

  // The client a sync in flight belongs to. Deliberately NOT reset when the
  // active project changes (syncPhase is): switching client mid-sync used to
  // re-enable "Sync now", so a second pull could start alongside the first,
  // and the first one's snapshot and "Synced: …" banner then landed under
  // whichever client was open when it finished.
  const [syncing, setSyncing] = React.useState<{ projectId: string; name: string } | null>(null);
  const projectIdRef = React.useRef(projectId);
  projectIdRef.current = projectId;
  const mounted = React.useRef(true);
  const connectAbort = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      connectAbort.current?.abort();
    };
  }, []);

  const refreshStatus = React.useCallback(async () => {
    setChecking(true);
    setError("");
    const c = await checkGscCompanion();
    setCompanion(c);
    if (c.available && c.hasToken && c.tokenValid === true) {
      try {
        setGsc(await getGscStatus());
      } catch (e) {
        setGsc(null);
        setError(e instanceof Error ? e.message : String(e));
      }
    } else {
      setGsc(null);
    }
    setChecking(false);
  }, []);

  React.useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const loadSites = React.useCallback(async () => {
    setError("");
    setLoadingSites(true);
    try {
      const list = await fetchSites();
      setSites(list);
      // Restore the project's saved property; otherwise require an explicit
      // choice (never auto-pick — with 60+ properties that would be wrong).
      setSite((prev) => {
        if (prev && list.some((s) => s.siteUrl === prev)) return prev;
        if (project?.gscProperty && list.some((s) => s.siteUrl === project.gscProperty)) return project.gscProperty;
        return "";
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingSites(false);
    }
  }, [project?.gscProperty]);

  // Once connected, populate the property list automatically — no popup needed.
  React.useEffect(() => {
    if (gsc?.connected && sites.length === 0) void loadSites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gsc?.connected]);

  /**
   * Re-point the property picker whenever the ACTIVE PROJECT changes.
   *
   * This is a correctness fix, not a convenience one. `site` is component state
   * and the property list only reloads while `sites` is empty, so after the
   * first load nothing ever re-evaluated the selection: switching client — or
   * creating a new one, which selects it — left the PREVIOUS client's property
   * sitting in the picker. Pressing "Sync now" then called
   * setGscProperty(newProject.id, oldProperty) and pulled the wrong client's
   * Search Console data into the new client, permanently saving the wrong
   * property. A page refresh hid it by resetting this state, which is exactly
   * why it presented as "I have to refresh to see the connect option".
   *
   * Keyed on the loaded record rather than projectId alone: the project arrives
   * asynchronously via useLiveQuery, and acting on the id before the row exists
   * would clear the picker and then never restore the saved property. The ref
   * makes this fire once per project, so a manual choice for the CURRENT project
   * is never clobbered.
   */
  const appliedForProject = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!project) return;
    if (appliedForProject.current === project.id) return;
    appliedForProject.current = project.id;
    setSite(project.gscProperty ?? "");
    // A previous client's "Synced: 922 keywords…" banner under a different
    // client's name is its own small lie.
    setSyncPhase("idle");
    setResult("");
    setError("");
    setPct(0);
    setMsg("");
  }, [project]);

  async function onSaveSetup() {
    setSavingSetup(true);
    setError("");
    try {
      setGsc(await saveGscOAuthConfig(clientId, clientSecret));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingSetup(false);
    }
  }

  /** A fresh abort handle for a connect wait, cancelled if this screen unmounts first. */
  function connectSignal(): AbortSignal {
    connectAbort.current?.abort();
    connectAbort.current = new AbortController();
    return connectAbort.current.signal;
  }

  async function onConnect() {
    // Opened before the first await, for the same user-gesture reason as below.
    const tab = openConsentTab();
    setConnecting(true);
    setError("");
    setConnectMsg("");
    try {
      await startGscConnect((m) => setConnectMsg(m), tab, connectSignal());
      await refreshStatus();
    } catch (e) {
      if (!mounted.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setConnecting(false);
    }
  }

  async function onSwitchAccount() {
    // Opened before the first await, while the click still counts as a user
    // gesture — Safari blocks a tab opened after one.
    const tab = openConsentTab();
    // No disconnect first: the old connection stays until Google actually hands
    // over a new token, so abandoning the consent screen leaves things as they
    // were instead of disconnected.
    const before = gsc?.obtainedAt ?? 0;
    setConnecting(true);
    setError("");
    setConnectMsg("");
    try {
      await startGscConnect((m) => setConnectMsg(m), tab, connectSignal(), (s) => s.connected && (s.obtainedAt ?? 0) > before);
      setSites([]);
      setSite("");
      await refreshStatus();
    } catch (e) {
      if (!mounted.current) return;
      tab?.close();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setConnecting(false);
    }
  }

  async function onDisconnect() {
    // Was unguarded: a failed disconnect surfaced as an unhandled rejection
    // and nothing on screen, so it looked like the click did nothing.
    try {
      await disconnectGsc();
      setSites([]);
      setSite("");
      await refreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function doSync() {
    if (!project || !site || syncing) return;
    // The property is saved here, on Sync, not when it is picked: a mis-pick in the list used to be saved (and vault-synced) at
    // once, and auto-sync could then pull 16 months of another client's site. A change of property, or one on another site than
    // the client's, is confirmed first: the Sync button is then a two-click ConfirmCost under a note that says what would change.
    const forProject = project.id;
    // Everything below is about forProject. The user may be looking at another
    // client by the time it finishes, and must not see it under that one.
    const stillHere = () => mounted.current && projectIdRef.current === forProject;
    setSyncing({ projectId: forProject, name: project.name });
    setError("");
    setSyncPhase("syncing");
    setPct(0);
    try {
      await setGscProperty(project.id, site);
      if (live) {
        // The lifetime store: the first sync fetches all 16 months once;
        // every sync after fetches only new days and updates the last few.
        const stored = await syncClient(forProject, (m) => {
          if (stillHere()) setMsg(m);
        });
        // A first sync takes minutes; by then another client may be open.
        if (!stillHere()) return;
        setActiveSnapshotId(rangeId(forProject, { kind: "last", days: 28 }));
        setResult(
          stored?.firstDay
            ? `${fmtInt(stored.daysWithData)} days stored · ${fmtRange(stored.firstDay, stored.lastDay)}`
            : "Synced. No data came back yet for this property.",
        );
        setSyncPhase("done");
        return;
      }
      const res = await syncGsc({
        project: { ...project, gscProperty: site },
        siteUrl: site,
        startDate,
        endDate,
        coverage,
        onProgress: (p, m) => {
          if (!stillHere()) return;
          setPct(p);
          setMsg(m);
        },
      });
      if (!stillHere()) return;
      setActiveSnapshotId(res.snapshotId);
      setResult(
        `${fmtInt(res.counts.queries)} keywords · ${fmtInt(res.counts.pages)} pages · ${fmtInt(res.counts.dates)} days` +
          (res.counts.queryPages ? ` · ${fmtInt(res.counts.queryPages)} keyword×page` : ""),
      );
      setSyncPhase("done");
    } catch (e) {
      if (!stillHere()) return;
      setError(e instanceof Error ? e.message : String(e));
      setSyncPhase("error");
      // Google refused the stored connection mid-sync: re-read the status so
      // the Reconnect button appears, instead of "Connected" above the error.
      if (e instanceof CompanionHttpError && e.status === 401 && (e.code === "AUTH_EXPIRED" || e.code === "NOT_CONNECTED")) {
        void getGscStatus()
          .then((s) => mounted.current && setGsc(s))
          .catch(() => {});
      }
    } finally {
      if (mounted.current) setSyncing(null);
    }
  }

  const pickedMismatch = project && site ? propertyMismatch(project, site) : null;
  // Switching a client to another property, or to one on another site than the client's, asks once more before it syncs.
  const needsConfirm = !!project && !!site && site !== project.gscProperty && (!!project.gscProperty || !!pickedMismatch);

  // tokenValid is undefined when NO token is configured at all (not "ok, unknown") —
  // treating that as ok caused a blank render: this component would fall through
  // every phase (companionOk true, but the /v1/gsc/status call 401'd so gsc stayed
  // null, and there's no "companionOk but gsc is null" branch below).
  const companionOk = !!companion?.available && !!companion.hasToken && companion.tokenValid === true;

  const syncDisabled = !site || syncPhase === "syncing" || !!syncing;

  return (
    <Card className="space-y-4 p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
          <PlugZap className={ICON.card} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Connect Google Search Console</h3>
          <p className="text-xs text-muted-foreground">
            Pull <span className="font-medium">all</span> keywords for a date range, with no 1,000-row cap. Connect once;
            it refreshes by itself after that.
          </p>
        </div>
      </div>

      {checking && <p className="text-sm text-muted-foreground">Checking the helper app…</p>}

      {/* Signed out of the hosted app: nothing about the companion is wrong,
          and its settings dialog cannot fix it. */}
      {!checking && companion?.sessionExpired && (
        <Note
          tone="warning"
          actions={
            <Button variant="outline" size="sm" onClick={signInAgain}>
              Sign in again
            </Button>
          }
        >
          {companion.error}
        </Note>
      )}

      {/* Companion offline/token issue — same prerequisite Ahrefs/DataForSEO need. */}
      {!checking && !companionOk && !companion?.sessionExpired && (
        <Note
          tone="warning"
          actions={
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              Helper app settings
            </Button>
          }
        >
          {companion?.available ? "The helper app is running, but its token is wrong or missing." : "The helper app isn't running, or can't be reached."}{" "}
          Search Console needs it, the same as Ahrefs and DataForSEO.
        </Note>
      )}

      {/* One-time: paste the OAuth Client ID + Secret. */}
      {!checking && companionOk && gsc && !gsc.configured && (
        <div className="space-y-3">
          <Note tone="neutral">
            <p className="font-medium text-foreground">One-time setup</p>
            {/* Hosted, Google sends the browser back to this site's own HTTPS
                callback, which a Desktop-app client refuses — it only accepts
                loopback redirects. So the client type depends on where the
                companion runs. */}
            {isProxiedCompanion() ? (
              <p className="mt-1 text-xs">
                Create a <span className="font-medium">Web application</span> OAuth client at{" "}
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  Google Cloud Console <ExternalLink className={ICON.chip} aria-hidden />
                </a>{" "}
                (Create credentials, then OAuth client ID, then Application type{" "}
                <span className="font-medium">Web application</span>) and add this exact Authorized redirect URI:{" "}
                <code className="break-all rounded-md bg-muted px-1">{`${window.location.origin}/api/companion/v1/gsc/callback`}</code>.
                Paste the Client ID and Secret below. You won&apos;t need to touch this again.
              </p>
            ) : (
              <p className="mt-1 text-xs">
                Create a <span className="font-medium">Desktop app</span> OAuth client at{" "}
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  Google Cloud Console <ExternalLink className={ICON.chip} aria-hidden />
                </a>{" "}
                (Create credentials, then OAuth client ID, then Application type <span className="font-medium">Desktop app</span>).
                Desktop-app clients don&apos;t need a redirect URI registered (Google allows any loopback port
                automatically), so there&apos;s nothing else to set up there. Paste the Client ID and Secret below.
                You won&apos;t need to touch this again.
              </p>
            )}
          </Note>
          <Field label="Client ID">
            <Input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="xxxxxxxx.apps.googleusercontent.com"
              spellCheck={false}
              autoComplete="off"
            />
          </Field>
          <Field label="Client secret">
            <Input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder="GOCSPX-…"
              spellCheck={false}
              autoComplete="off"
            />
          </Field>
          <Button onClick={onSaveSetup} disabled={!clientId.trim() || !clientSecret.trim() || savingSetup}>
            {savingSetup && <Loader2 className="animate-spin" />}
            {savingSetup ? "Saving…" : "Save"}
          </Button>
        </div>
      )}

      {/* Configured but not yet connected: the actual consent screen. */}
      {!checking && companionOk && gsc?.configured && !gsc.connected && (
        <div className="space-y-3">
          {/* Google turned the saved connection down. Nothing local is missing,
              so say so — every sync (silent ones included) fails until the
              user approves access again. */}
          {gsc.needsReconnect && (
            <Note tone="warning">
              Google stopped accepting RankLens&apos;s saved connection{gsc.lastError ? ` (${gsc.lastError})` : ""}, so
              nothing is syncing. Reconnect to resume. Your data is untouched.
            </Note>
          )}
          <Button onClick={() => void onConnect()} disabled={connecting}>
            {connecting ? <Loader2 className="animate-spin" /> : <PlugZap />}
            {connecting ? "Connecting…" : gsc.needsReconnect ? "Reconnect Google Search Console" : "Connect Google Search Console"}
          </Button>
          {connecting && connectMsg && <p className="text-xs text-muted-foreground">{connectMsg}</p>}
        </div>
      )}

      {/* Connected: property picker + sync, same as before. */}
      {!checking && companionOk && gsc?.connected && (
        <>
          <Note
            tone="good"
            actions={
              <>
                <Button variant="ghost" size="sm" onClick={() => void onSwitchAccount()} disabled={connecting}>
                  Switch account
                </Button>
                <ConfirmCost variant="destructive" size="sm" label="Disconnect" onConfirm={() => void onDisconnect()} />
              </>
            }
          >
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className={ICON.inline} aria-hidden /> Connected. It refreshes by itself, no reconnecting.
            </span>
          </Note>

          {sites.length === 0 && !loadingSites && (
            <Note tone="warning">
              No Search Console properties were found for this Google account. Use{" "}
              <span className="font-medium">Switch account</span> above if this isn&apos;t the right one.
            </Note>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              className="sm:col-span-2"
              label="Property"
              htmlFor="gsc-property"
              help={
                project && site && site !== project.gscProperty && !needsConfirm
                  ? "Saved for this client when you press Sync now."
                  : sites.some((s) => s.siteUrl.startsWith("sc-domain:")) && site !== "" && !site.startsWith("sc-domain:")
                    ? "Tip: a Domain property (sc-domain:…) includes the www and http versions, and usually returns more pages than this URL-prefix property."
                    : undefined
              }
            >
              <div id="gsc-property-box" className="space-y-1">
                <PropertyPicker id="gsc-property" value={site} options={sites} onChange={setSite} />
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {sites.length > 0 && <span>{fmtInt(sites.length)} available</span>}
                  <Button type="button" variant="ghost" size="xs" onClick={() => void loadSites()} disabled={loadingSites}>
                    {loadingSites ? "Refreshing…" : "Refresh properties"}
                  </Button>
                </div>
              </div>
            </Field>
            {!live && (
              <>
                <Field label="Start date">
                  <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </Field>
                <Field label="End date">
                  <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </Field>
                <Field label="Coverage" className="sm:col-span-2">
                  <Select value={coverage} onChange={(e) => setCoverage(e.target.value as Coverage)} className="w-full">
                    <option value="querypage">All keywords + keyword×page join (recommended)</option>
                    <option value="queries">All keywords only (faster)</option>
                  </Select>
                </Field>
              </>
            )}
          </div>
          {needsConfirm && project && (
            <Note tone="warning">
              {project.gscProperty ? `${project.name} is connected to ${project.gscProperty}. Switch it to ${site}?` : `Connect ${project.name} to ${site}?`}
              {pickedMismatch && ` This property is on ${pickedMismatch.property}, but the client's site is ${pickedMismatch.client}. Check it's the right client first.`}
            </Note>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {needsConfirm ? (
              <ConfirmCost label="Sync now" icon={<RefreshCw />} busy={syncPhase === "syncing"} disabled={syncDisabled} onConfirm={() => void doSync()} />
            ) : (
              <Button onClick={() => void doSync()} disabled={syncDisabled}>
                <RefreshCw className={cn(syncPhase === "syncing" && "animate-spin")} /> Sync now
              </Button>
            )}
            {syncing && syncing.projectId !== project?.id && (
              <span className="text-xs text-muted-foreground">Still syncing {syncing.name}. Sync now unlocks when that finishes.</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {live
              ? "The first sync stores all 16 months Google has, once. After that the server adds each new day and updates the last few days Google is still revising, on its own every six hours or when you press Sync. Nothing is stored twice, and the history keeps growing past 16 months."
              : "Search Console data covers the last 16 months and lags 2 to 3 days behind real time (a Google limit, not this app). RankLens also refreshes the trailing 28 days quietly whenever you open a project, so no button is needed for that."}
          </p>
        </>
      )}

      {/* Defensive fallback: companion looks reachable+authed but the GSC
          status call itself failed for some other reason (network blip,
          companion restarted mid-request, …) — never render blank. */}
      {!checking && companionOk && gsc === null && (
        <Note
          tone="warning"
          actions={
            <Button variant="outline" size="sm" onClick={() => void refreshStatus()}>
              Try again
            </Button>
          }
        >
          Couldn&apos;t reach the helper app&apos;s Search Console status just now.{error ? ` ${error}` : ""}
        </Note>
      )}

      {syncPhase === "syncing" && (
        <div className="space-y-1">
          <Progress value={pct} />
          <p className="text-xs text-muted-foreground">{msg}</p>
        </div>
      )}
      {syncPhase === "done" && <Note tone="good">Synced: {result}</Note>}
      {error && !(gsc === null && companionOk && !checking) && (
        <Note tone="bad">
          <span className="font-medium">That didn&apos;t work.</span> {error}
        </Note>
      )}

      <VerifySettings
        open={settingsOpen}
        onOpenChange={(v) => {
          setSettingsOpen(v);
          // Re-check once the dialog closes — a token pasted in there should
          // reflect here immediately, not just on the next full page load.
          if (!v) void refreshStatus();
        }}
      />
    </Card>
  );
}
