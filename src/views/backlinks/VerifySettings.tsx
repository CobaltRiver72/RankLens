import * as React from "react";
import { PlugZap, Loader2, Eye, EyeOff, X, Gauge, Lock } from "lucide-react";
import { getVerifyConfig, setVerifyConfig, getCompanionToken, setCompanionToken, DEFAULT_COMPANION_URL, type VerifyConfig, SERVER_MANAGED, isProxiedCompanion } from "@/lib/backlinks/verifyConfig";
import { checkCompanion, type CompanionStatus } from "@/lib/backlinks/verify";
import { getAhrefsUsage, type AhrefsUsage } from "@/lib/backlinks/domainMetrics";
import { fmtInt } from "@/lib/utils";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";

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
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  /** Set by `Field`, so its label points at this input. */
  id?: string;
}) {
  const [show, setShow] = React.useState(false);

  // The server holds this one. Showing an input would invite pasting a key that
  // is then ignored (the server's env var wins on purpose), so say so instead —
  // and handle every credential field with one branch rather than five.
  if (value === SERVER_MANAGED) {
    return (
      <Note tone="good">
        <span className="inline-flex items-center gap-2">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>Set up on the server. This browser never sees the key.</span>
        </span>
      </Note>
    );
  }

  return (
    <div className="relative">
      <Input
        id={id}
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
          aria-label={show ? "Hide the value" : "Show the value"}
          onClick={() => setShow((s) => !s)}
          className="rounded p-1 text-muted-foreground hover:text-foreground"
        >
          {show ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
        </button>
        {value && (
          <button
            type="button"
            title="Clear"
            aria-label="Clear the value"
            onClick={() => onChange("")}
            className="rounded p-1 text-muted-foreground hover:text-bad"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Verification settings dialog — configures the (optional) helper app ("companion") and
 * SERP provider used for index checks. Everything here is machine-local: the
 * provider config persists to localStorage, the companion token to sessionStorage.
 * Nothing here is ever included in exports (see verifyConfig.ts).
 *
 * Changes are persisted immediately (save-on-change, with a small "Saved" note that clears itself) so
 * "Test connection" always probes the URL currently in the form.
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
  const [ahrefsUsageError, setAhrefsUsageError] = React.useState<{ text: string; detail: string } | null>(null);
  const [checkingUsage, setCheckingUsage] = React.useState(false);
  // "Saved" after a change, cleared on its own a moment later.
  const [saved, setSaved] = React.useState(0);
  React.useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(0), 2000);
    return () => clearTimeout(t);
  }, [saved]);

  // Re-read the stored config/token each time the dialog opens (another tab or a
  // prior session may have changed them) and clear any stale test result.
  React.useEffect(() => {
    if (open) {
      setCfg(getVerifyConfig());
      setToken(getCompanionToken());
      setStatus(null);
      setAhrefsUsage(null);
      setAhrefsUsageError(null);
      setSaved(0);
    }
  }, [open]);

  // Persist a config change immediately.
  function update(patch: Partial<VerifyConfig>) {
    // Saved from the handler, not from inside the state updater (an updater runs twice in StrictMode).
    const next = { ...cfg, ...patch };
    setCfg(next);
    setVerifyConfig(next);
    setSaved((n) => n + 1);
  }

  function updateToken(v: string) {
    setToken(v);
    setCompanionToken(v);
    setSaved((n) => n + 1);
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
    setAhrefsUsageError(null);
    setAhrefsUsage(null);
    try {
      setAhrefsUsage(await getAhrefsUsage());
    } catch (e) {
      setAhrefsUsageError({ text: "Couldn't read the plan usage. Check the Ahrefs key and try again.", detail: e instanceof Error ? e.message : String(e) });
    } finally {
      setCheckingUsage(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Verification settings</DialogTitle>
          <DialogDescription>
            {proxied
              ? "Checks run through the RankLens server. They look at whether linking pages are in Google and still carry your link."
              : "Checks use a small helper app on your own computer to look at whether linking pages are in Google and still carry your link. Everything below stays on this device."}
          </DialogDescription>
        </DialogHeader>

        {saved > 0 && <Note tone="good">Saved</Note>}

        {/* Helper app status + test */}
        <Card className="p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
              <PlugZap className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Helper app</h3>
                <Button variant="outline" size="sm" onClick={testConnection} disabled={testing}>
                  {testing ? <Loader2 className="animate-spin" /> : <PlugZap />}
                  {testing ? "Testing…" : "Test connection"}
                </Button>
              </div>

              {status?.available && status.tokenValid === false && (
                <Note tone="warning">
                  The helper app is running, but its <strong>code is wrong</strong>, so checks will be turned away. Copy the code the helper app prints when it starts and paste it below.
                </Note>
              )}

              {status?.available && status.tokenValid !== false && (
                <Note tone="good">
                  <span title={status.capabilities.join(", ")}>
                    Connected{status.tokenValid === true ? " · code accepted" : ""}
                    {status.tokenValid === undefined && (
                      <>
                        {" · "}
                        {token ? "code not checked: the helper app is an older version, restart it" : "paste the code below to check it"}
                      </>
                    )}
                  </span>
                </Note>
              )}

              {status && !status.available && proxied && <Note tone="warning">{status.error ?? "The RankLens server didn't answer. Try again in a minute."}</Note>}

              {status && !status.available && !proxied && (
                <div className="space-y-2">
                  <Note tone="warning">Not running{status.error ? ` (${status.error})` : ""}. Start it in a terminal:</Note>
                  <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 text-xs leading-relaxed">
                    <code>node companion/server.mjs</code>
                    {"\n"}
                    <code># or: npx ranklens-companion</code>
                  </pre>
                  <p className="text-xs text-muted-foreground">It prints a code when it starts. Paste it below.</p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 grid gap-3">
            <Field label="Helper app address">
              <Input value={cfg.companionUrl} onChange={(e) => update({ companionUrl: e.target.value })} placeholder={DEFAULT_COMPANION_URL} spellCheck={false} />
            </Field>
            {!proxied && (
              <Field label="Helper app code" help="The helper app prints a new code every time it starts, so paste the latest one.">
                <SecretInput value={token} onChange={updateToken} placeholder="The code it prints when it starts" />
              </Field>
            )}
          </div>
        </Card>

        {/* Index check service */}
        <Card className="space-y-3 p-4">
          <div>
            <h3 className="text-sm font-semibold">Index check service</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">A search data service is only needed to check whether a page is in Google. Live link checks work without one.</p>
          </div>

          <div className="grid gap-3">
            <Field label="Service">
              <Select className="w-full" value={cfg.provider} onChange={(e) => update({ provider: e.target.value as VerifyConfig["provider"] })}>
                <option value="none">None (live link checks only)</option>
                <option value="dataforseo">DataForSEO</option>
                <option value="serper">Serper</option>
              </Select>
            </Field>

            {cfg.provider === "dataforseo" && (
              <>
                <Field label="Login">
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
                </Field>
                <Field
                  label="API password"
                  help={
                    <>
                      This is the generated password from{" "}
                      <a href="https://app.dataforseo.com/api-access" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
                        app.dataforseo.com → API Access
                      </a>
                      , not your dashboard login password.
                    </>
                  }
                >
                  <SecretInput value={cfg.dataforseoPassword ?? ""} onChange={(v) => update({ dataforseoPassword: v })} placeholder="DataForSEO API password" />
                </Field>
                <Field label="Speed">
                  <Select className="w-full" value={cfg.dataforseoMode ?? "standard"} onChange={(e) => update({ dataforseoMode: e.target.value as "standard" | "live" })}>
                    <option value="standard">Standard (queued, cheaper) · about {fmtMoney(0.003)} a check</option>
                    <option value="live">Live (instant) · about {fmtMoney(0.01)} a check</option>
                  </Select>
                </Field>
              </>
            )}

            {cfg.provider === "serper" && (
              <Field label="API key">
                <SecretInput value={cfg.serperApiKey ?? ""} onChange={(v) => update({ serperApiKey: v })} placeholder="Serper API key" />
              </Field>
            )}
          </div>
        </Card>

        {/* Ahrefs domain data */}
        <Card className="space-y-3 p-4">
          <div>
            <h3 className="text-sm font-semibold">Ahrefs domain data</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Powers the domain rating and traffic checks on the Domains tab. Separate from the index check service above: this is how strong and busy a whole site is, not whether a page is in Google.
            </p>
          </div>

          <div className="grid gap-3">
            <Field
              label="Ahrefs API key"
              help={
                <>
                  From Ahrefs account settings → API keys (
                  <a href="https://docs.ahrefs.com/en/api/docs/api-keys-creation-and-management" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
                    how to find it
                  </a>
                  ). Domain rating checks are free; a traffic check uses 10 units a domain from your account&apos;s shared monthly pool.
                </>
              }
            >
              <SecretInput value={cfg.ahrefsApiKey ?? ""} onChange={(v) => update({ ahrefsApiKey: v })} placeholder="Ahrefs API v3 key" />
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="outline" size="sm" onClick={checkAhrefsUsage} disabled={checkingUsage}>
                {checkingUsage ? <Loader2 className="animate-spin" /> : <Gauge />}
                {checkingUsage ? "Checking…" : "Check plan usage"}
              </Button>
              {ahrefsUsage && (
                <span className="min-w-0 truncate text-right text-xs text-muted-foreground">
                  {ahrefsUsage.subscription ?? "Ahrefs"}
                  {ahrefsUsage.unitsLimitWorkspace != null && (
                    <>
                      {" · "}
                      {fmtInt(ahrefsUsage.unitsUsageWorkspace ?? 0)} of {fmtInt(ahrefsUsage.unitsLimitWorkspace)} units used
                    </>
                  )}
                  {ahrefsUsage.usageResetDate && <> · resets {fmtDate(ahrefsUsage.usageResetDate)}</>}
                </span>
              )}
            </div>
            {ahrefsUsageError && (
              <Note tone="bad">
                <span title={ahrefsUsageError.detail}>{ahrefsUsageError.text}</span>
              </Note>
            )}
          </div>
        </Card>

        {/* Link Marketplace lookups */}
        <Card className="space-y-3 p-4">
          <div>
            <h3 className="text-sm font-semibold">Link Marketplace (LinkDetective)</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Powers “Look up domains” and “Refresh from LinkDetective” on the Link Marketplace page: live price, rating, traffic and seller contacts, no file needed.
            </p>
          </div>

          <Field label="LinkDetective API token" help="Make one on your LinkDetective Profile page. It needs a paid plan with API access; without it LinkDetective refuses the request.">
            <SecretInput value={cfg.linkDetectiveApiKey ?? ""} onChange={(v) => update({ linkDetectiveApiKey: v })} placeholder="LinkDetective API token" />
          </Field>
        </Card>

        <Note tone="neutral">
          {proxied
            ? "Keys typed here are kept in this browser and sent to the RankLens server only to run a check; keys marked “set up on the server” never reach the browser. They are never included in exports."
            : "Kept only in this browser. Never included in exports."}{" "}
          Index checks cost money (DataForSEO about {fmtMoney(3)} per 1,000 pages on standard; a search for a whole site costs 5 times more). Live link checks are free. Results are kept for 30 days, so pages aren&apos;t paid for again unless you force a new check.
        </Note>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
