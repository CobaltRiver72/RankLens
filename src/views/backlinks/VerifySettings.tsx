import * as React from "react";
import { PlugZap, CheckCircle2, AlertCircle, Loader2, ShieldCheck, Eye, EyeOff, X, Gauge, Lock } from "lucide-react";
import { getVerifyConfig, setVerifyConfig, getCompanionToken, setCompanionToken, DEFAULT_COMPANION_URL, type VerifyConfig, SERVER_MANAGED, isProxiedCompanion } from "@/lib/backlinks/verifyConfig";
import { checkCompanion, type CompanionStatus } from "@/lib/backlinks/verify";
import { getAhrefsUsage, type AhrefsUsage } from "@/lib/backlinks/domainMetrics";
import { fmtInt } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A secret field that is ALWAYS re-editable: masked by default, with an
 * eye toggle to reveal the stored value and an X to clear it outright.
 * (Born from real feedback — a masked field with no reveal/clear reads as
 * "locked" once something has been saved.)
 */
function SecretInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  const [show, setShow] = React.useState(false);

  // The server holds this one. Showing an input would invite pasting a key that
  // is then ignored (the server's env var wins on purpose), so say so instead —
  // and handle every credential field with one branch rather than five.
  if (value === SERVER_MANAGED) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        <span>Configured on the server — this browser never sees the key.</span>
      </div>
    );
  }

  return (
    <div className="relative">
      <Input
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className="pr-16"
      />
      <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
        <button
          type="button"
          title={show ? "Hide" : "Show"}
          onClick={() => setShow((s) => !s)}
          className="rounded p-1 text-muted-foreground hover:text-foreground"
        >
          {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
        {value && (
          <button
            type="button"
            title="Clear"
            onClick={() => onChange("")}
            className="rounded p-1 text-muted-foreground hover:text-destructive"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Verification settings dialog — configures the (optional) local companion and
 * SERP provider used for index checks. Everything here is machine-local: the
 * provider config persists to localStorage, the companion token to sessionStorage.
 * Nothing here is ever included in exports (see verifyConfig.ts).
 *
 * Changes are persisted immediately (save-on-change) so "Test connection" always
 * probes the URL currently in the form.
 */
export function VerifySettings({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [cfg, setCfg] = React.useState<VerifyConfig>(getVerifyConfig);
  const [token, setToken] = React.useState<string>(getCompanionToken);
  const [testing, setTesting] = React.useState(false);
  const [status, setStatus] = React.useState<CompanionStatus | null>(null);
  const [ahrefsUsage, setAhrefsUsage] = React.useState<AhrefsUsage | null>(null);
  const [ahrefsUsageError, setAhrefsUsageError] = React.useState("");
  const [checkingUsage, setCheckingUsage] = React.useState(false);

  // Re-read the stored config/token each time the dialog opens (another tab or a
  // prior session may have changed them) and clear any stale test result.
  React.useEffect(() => {
    if (open) {
      setCfg(getVerifyConfig());
      setToken(getCompanionToken());
      setStatus(null);
      setAhrefsUsage(null);
      setAhrefsUsageError("");
    }
  }, [open]);

  // Persist a config change immediately.
  function update(patch: Partial<VerifyConfig>) {
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      setVerifyConfig(next);
      return next;
    });
  }

  function updateToken(v: string) {
    setToken(v);
    setCompanionToken(v);
  }

  async function testConnection() {
    setTesting(true);
    setStatus(null);
    try {
      const result = await checkCompanion();
      setStatus(result);
    } finally {
      setTesting(false);
    }
  }

  // Through the app server there is no local process, no terminal and no
  // token to paste — the server injects its own — so none of that is offered.
  const proxied = isProxiedCompanion(cfg.companionUrl);

  async function checkAhrefsUsage() {
    setCheckingUsage(true);
    setAhrefsUsageError("");
    setAhrefsUsage(null);
    try {
      setAhrefsUsage(await getAhrefsUsage());
    } catch (e) {
      setAhrefsUsageError(e instanceof Error ? e.message : String(e));
    } finally {
      setCheckingUsage(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Verification settings</DialogTitle>
          <DialogDescription>
            {proxied
              ? "Verification runs through the RankLens server, which checks whether linking pages are indexed by Google and still carry your link."
              : "Verification uses a small companion process on your own machine to check whether linking pages are indexed by Google and still carry your link. Everything below stays on this device."}
          </DialogDescription>
        </DialogHeader>

        {/* Companion status + test */}
        <div className="rounded-xl border bg-card p-4 shadow-soft">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
              <PlugZap className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold leading-tight">Local companion</h3>
                <Button variant="outline" size="sm" onClick={testConnection} disabled={testing}>
                  {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
                  {testing ? "Testing…" : "Test connection"}
                </Button>
              </div>

              {status?.available && status.tokenValid === false && (
                <div className="mt-2 flex items-start gap-2 text-xs text-amber-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Companion is running, but the <strong>token is wrong</strong> — verification jobs will be
                    rejected. Copy the token from the companion&apos;s terminal output and paste it below.
                  </span>
                </div>
              )}

              {status?.available && status.tokenValid !== false && (
                <div className="mt-2 flex items-start gap-2 text-xs text-emerald-700">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Connected{status.tokenValid === true ? " · token OK" : ""}
                    {status.capabilities.length > 0 && (
                      <> · {status.capabilities.join(", ")}</>
                    )}
                    {status.tokenValid === undefined && (
                      <>
                        {" · "}
                        {token
                          ? "token not validated — companion is an older build, restart it"
                          : "paste the token below to validate it"}
                      </>
                    )}
                  </span>
                </div>
              )}

              {status && !status.available && proxied && (
                <div className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <span>{status.error ?? "The RankLens server didn't answer."}</span>
                </div>
              )}

              {status && !status.available && !proxied && (
                <div className="mt-2 space-y-2 text-xs text-muted-foreground">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    <span>Not running{status.error ? ` (${status.error})` : ""}. Start it in a terminal:</span>
                  </div>
                  <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 text-[11px] leading-relaxed">
                    <code>node companion/server.mjs</code>
                    {"\n"}
                    <code># or: npx ranklens-companion</code>
                  </pre>
                  <p>It prints a bearer token on startup — paste it below.</p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 grid gap-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Companion URL</span>
              <Input
                value={cfg.companionUrl}
                onChange={(e) => update({ companionUrl: e.target.value })}
                placeholder={DEFAULT_COMPANION_URL}
                spellCheck={false}
              />
            </label>
            {!proxied && (
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Companion token</span>
                <SecretInput
                  value={token}
                  onChange={updateToken}
                  placeholder="Bearer token printed on startup"
                />
                <span className="block text-[11px] text-muted-foreground">
                  The companion prints a <em>new</em> token every time it starts — always paste the latest one.
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Provider */}
        <div className="rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="font-semibold leading-tight">Index-check provider</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            A SERP provider is only needed for index checks (does the page appear in Google?). Live link checks
            work without one.
          </p>

          <div className="mt-3 grid gap-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Provider</span>
              <select
                value={cfg.provider}
                onChange={(e) => update({ provider: e.target.value as VerifyConfig["provider"] })}
                className={selectClass}
              >
                <option value="none">None (live link checks only)</option>
                <option value="dataforseo">DataForSEO</option>
                <option value="serper">Serper</option>
              </select>
            </label>

            {cfg.provider === "dataforseo" && (
              <>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Login</span>
                  {cfg.dataforseoLogin === SERVER_MANAGED ? (
                    <SecretInput value={SERVER_MANAGED} onChange={() => {}} placeholder="" />
                  ) : (
                    <Input
                      value={cfg.dataforseoLogin ?? ""}
                      onChange={(e) => update({ dataforseoLogin: e.target.value })}
                      placeholder="DataForSEO login (email)"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  )}
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">API password</span>
                  <SecretInput
                    value={cfg.dataforseoPassword ?? ""}
                    onChange={(v) => update({ dataforseoPassword: v })}
                    placeholder="DataForSEO API password"
                  />
                  <span className="block text-[11px] text-muted-foreground">
                    This is the generated password from{" "}
                    <a
                      href="https://app.dataforseo.com/api-access"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-foreground"
                    >
                      app.dataforseo.com → API Access
                    </a>{" "}
                    — not your dashboard login password.
                  </span>
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Mode</span>
                  <select
                    value={cfg.dataforseoMode ?? "standard"}
                    onChange={(e) => update({ dataforseoMode: e.target.value as "standard" | "live" })}
                    className={selectClass}
                  >
                    <option value="standard">Standard (queued, cheaper — ~$0.003/query)</option>
                    <option value="live">Live (instant — ~$0.01/query)</option>
                  </select>
                </label>
              </>
            )}

            {cfg.provider === "serper" && (
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">API key</span>
                <SecretInput
                  value={cfg.serperApiKey ?? ""}
                  onChange={(v) => update({ serperApiKey: v })}
                  placeholder="Serper API key"
                />
              </label>
            )}
          </div>
        </div>

        {/* Ahrefs domain metrics */}
        <div className="rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="font-semibold leading-tight">Domain metrics (Ahrefs)</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Powers the Domain Rating and traffic checks on the Domains tab. Separate from the index-check
            provider above — this is domain-level authority/traffic, not page indexation.
          </p>

          <div className="mt-3 grid gap-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Ahrefs API key</span>
              <SecretInput
                value={cfg.ahrefsApiKey ?? ""}
                onChange={(v) => update({ ahrefsApiKey: v })}
                placeholder="Ahrefs API v3 key"
              />
              <span className="block text-[11px] text-muted-foreground">
                From Ahrefs Account settings → API keys (
                <a
                  href="https://docs.ahrefs.com/en/api/docs/api-keys-creation-and-management"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-foreground"
                >
                  how to find it
                </a>
                ). Domain Rating checks are free (0 units); the traffic check costs 10 units/domain from your
                account&apos;s shared monthly pool.
              </span>
            </label>

            <div className="flex items-center justify-between gap-2">
              <Button variant="outline" size="sm" onClick={checkAhrefsUsage} disabled={checkingUsage}>
                {checkingUsage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />}
                {checkingUsage ? "Checking…" : "Check plan usage"}
              </Button>
              {ahrefsUsage && (
                <span className="min-w-0 truncate text-right text-xs text-muted-foreground">
                  {ahrefsUsage.subscription ?? "Ahrefs"}
                  {ahrefsUsage.unitsLimitWorkspace != null && (
                    <>
                      {" · "}
                      {fmtInt(ahrefsUsage.unitsUsageWorkspace ?? 0)}/{fmtInt(ahrefsUsage.unitsLimitWorkspace)} units
                      used
                    </>
                  )}
                  {ahrefsUsage.usageResetDate && <> · resets {ahrefsUsage.usageResetDate.slice(0, 10)}</>}
                </span>
              )}
            </div>
            {ahrefsUsageError && <p className="text-xs text-amber-700">{ahrefsUsageError}</p>}
          </div>
        </div>

        {/* Link Marketplace lookups */}
        <div className="rounded-xl border bg-card p-4 shadow-soft">
          <h3 className="font-semibold leading-tight">Link Marketplace (LinkDetective)</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Powers "Look up domains" and "Refresh from LinkDetective" on the Link Marketplace page — live
            price/DR/traffic and seller contacts, no CSV export needed.
          </p>

          <div className="mt-3 grid gap-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">LinkDetective API token</span>
              <SecretInput
                value={cfg.linkDetectiveApiKey ?? ""}
                onChange={(v) => update({ linkDetectiveApiKey: v })}
                placeholder="LinkDetective Bearer token"
              />
              <span className="block text-[11px] text-muted-foreground">
                Generate one on your LinkDetective Profile page (requires a paid plan with API access — their
                v2 endpoint returns 403 otherwise).
              </span>
            </label>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            {proxied
              ? "Keys typed here are stored in this browser and sent to the RankLens server only to run a check; keys marked “configured on the server” never reach the browser. Never included in exports."
              : "Stored only in this browser. Never included in exports."}{" "}
            Index checks cost money (DataForSEO ~$3 per 1,000 URLs on standard — site: queries carry a 5×
            operator surcharge); live link checks are free. Results are cached for 30 days, so pages aren&apos;t
            re-billed unless you force a re-check.
          </span>
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
