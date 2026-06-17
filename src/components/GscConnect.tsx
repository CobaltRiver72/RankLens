import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { PlugZap, RefreshCw, CheckCircle2, AlertCircle, ExternalLink } from "lucide-react";
import { db } from "@/lib/db";
import { getClientId, setClientId, connect, isConnected } from "@/lib/gsc/auth";
import { listSites as fetchSites, type SiteEntry } from "@/lib/gsc/api";
import { syncGsc, type Coverage } from "@/lib/gsc/sync";
import { setGscProperty } from "@/lib/projects";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { PropertyPicker } from "@/components/PropertyPicker";
import { fmtInt } from "@/lib/utils";

function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

type Phase = "idle" | "connecting" | "ready" | "syncing" | "done" | "error";

export function GscConnect() {
  const { projectId, setActiveSnapshotId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);

  const [clientId, setClientIdState] = React.useState(getClientId());
  const [editingId, setEditingId] = React.useState(!getClientId());
  const [phase, setPhase] = React.useState<Phase>(isConnected() ? "ready" : "idle");
  const [sites, setSites] = React.useState<SiteEntry[]>([]);
  const [site, setSite] = React.useState("");
  const [startDate, setStartDate] = React.useState(isoDaysAgo(485)); // ~16 months (GSC max)
  const [endDate, setEndDate] = React.useState(isoDaysAgo(2));
  const [coverage, setCoverage] = React.useState<Coverage>("querypage");
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState("");
  const [loadingSites, setLoadingSites] = React.useState(false);

  // Populate the property list. Re-auths only if not already connected.
  const loadSites = React.useCallback(
    async (forceConnect: boolean, prompt?: "consent" | "select_account") => {
      setError("");
      setLoadingSites(true);
      try {
        if (forceConnect || !isConnected()) {
          setPhase("connecting");
          await connect(prompt);
        }
        const list = await fetchSites();
        setSites(list);
        // Restore the project's saved property; otherwise require an explicit
        // choice (never auto-pick — with 60+ properties that would be wrong).
        setSite((prev) => {
          if (prev && list.some((s) => s.siteUrl === prev)) return prev;
          if (project?.gscProperty && list.some((s) => s.siteUrl === project.gscProperty)) return project.gscProperty;
          return "";
        });
        setPhase("ready");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setPhase("error");
      } finally {
        setLoadingSites(false);
      }
    },
    [project?.gscProperty],
  );

  // On mount/remount: if a valid token is still in memory, repopulate the
  // property dropdown without forcing the user to re-authorize. (Fixes the
  // "No verified properties found" + can't-sync-again-after-navigating bug.)
  React.useEffect(() => {
    if (isConnected() && sites.length === 0) void loadSites(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function doSync() {
    if (!project || !site) return;
    setError("");
    setPhase("syncing");
    setPct(0);
    try {
      await setGscProperty(project.id, site);
      const res = await syncGsc({
        project: { ...project, gscProperty: site },
        siteUrl: site,
        startDate,
        endDate,
        coverage,
        onProgress: (p, m) => {
          setPct(p);
          setMsg(m);
        },
      });
      setActiveSnapshotId(res.snapshotId);
      setResult(
        `${fmtInt(res.counts.queries)} keywords · ${fmtInt(res.counts.pages)} pages · ${fmtInt(res.counts.dates)} days` +
          (res.counts.queryPages ? ` · ${fmtInt(res.counts.queryPages)} keyword×page` : ""),
      );
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  const connected = phase === "ready" || phase === "syncing" || phase === "done";

  return (
    <div className="rounded-xl border bg-card p-5 shadow-soft">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
          <PlugZap className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold leading-tight">Connect Google Search Console</h3>
          <p className="text-xs text-muted-foreground">
            Pull <span className="font-medium">all</span> keywords for a date range — no 1,000-row cap — straight from
            your own GSC account. Stays on this device.
          </p>
        </div>
      </div>

      {/* Client ID */}
      <div className="mt-4 space-y-1.5">
        <label className="flex items-center justify-between text-sm font-medium">
          OAuth Client ID
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-normal text-primary hover:underline"
          >
            Google Cloud Console <ExternalLink className="h-3 w-3" />
          </a>
        </label>
        {editingId ? (
          <div className="flex gap-2">
            <Input
              value={clientId}
              onChange={(e) => setClientIdState(e.target.value)}
              placeholder="xxxxxxxx.apps.googleusercontent.com"
            />
            <Button
              variant="outline"
              onClick={() => {
                setClientId(clientId);
                setEditingId(false);
              }}
              disabled={!clientId.trim()}
            >
              Save
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <code className="truncate rounded bg-muted px-2 py-1 text-xs">{clientId}</code>
            <button className="text-xs text-primary hover:underline" onClick={() => setEditingId(true)}>
              change
            </button>
          </div>
        )}
      </div>

      {/* Connect */}
      {!connected ? (
        <Button className="mt-4" onClick={() => loadSites(true)} disabled={!getClientId() || phase === "connecting"}>
          <PlugZap className="h-4 w-4" /> {phase === "connecting" ? "Connecting…" : "Connect & authorize"}
        </Button>
      ) : (
        <>
          <div className="mt-3 flex items-center gap-3 text-xs">
            <button className="text-primary hover:underline" onClick={() => loadSites(false)} disabled={loadingSites}>
              {loadingSites ? "Refreshing…" : "Refresh properties"}
            </button>
            <button className="text-muted-foreground hover:underline" onClick={() => loadSites(true, "select_account")}>
              Switch Google account
            </button>
          </div>
          {sites.length === 0 && !loadingSites && (
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              No Search Console properties were found for this Google account. Make sure you authorized the account that
              has access to your GSC properties — use <span className="font-medium">Switch Google account</span> above.
            </p>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2">
              <span className="flex items-center justify-between text-xs text-muted-foreground">
                Property
                {sites.length > 0 && <span>{sites.length} available</span>}
              </span>
              <PropertyPicker
                value={site}
                options={sites}
                onChange={(v) => {
                  setSite(v);
                  if (project) void setGscProperty(project.id, v);
                }}
              />
              {sites.some((s) => s.siteUrl.startsWith("sc-domain:")) && site !== "" && !site.startsWith("sc-domain:") && (
                <span className="text-[11px] text-amber-700">
                  Tip: a <span className="font-medium">Domain property (sc-domain:…)</span> includes www/http variants
                  and usually returns more pages than this URL-prefix property.
                </span>
              )}
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Start date</span>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">End date</span>
              <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-muted-foreground">Coverage</span>
              <select
                value={coverage}
                onChange={(e) => setCoverage(e.target.value as Coverage)}
                className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="querypage">All keywords + keyword×page join (recommended)</option>
                <option value="queries">All keywords only (faster)</option>
              </select>
            </label>
          </div>
          <Button className="mt-3" onClick={doSync} disabled={!site || phase === "syncing"}>
            <RefreshCw className={`h-4 w-4 ${phase === "syncing" ? "animate-spin" : ""}`} /> Sync now
          </Button>
          <p className="mt-2 text-[11px] text-muted-foreground">
            GSC data covers the last 16 months. Each sync creates a dated API snapshot.
          </p>
        </>
      )}

      {phase === "syncing" && (
        <div className="mt-4">
          <Progress value={pct} />
          <p className="mt-1 text-xs text-muted-foreground">{msg}</p>
        </div>
      )}
      {phase === "done" && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Synced: {result}</span>
        </div>
      )}
      {phase === "error" && error && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
