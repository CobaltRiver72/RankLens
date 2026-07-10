import * as React from "react";
import { PlugZap, CheckCircle2, AlertCircle, Loader2, ShieldCheck } from "lucide-react";
import {
  getVerifyConfig,
  setVerifyConfig,
  getCompanionToken,
  setCompanionToken,
  DEFAULT_COMPANION_URL,
  type VerifyConfig,
} from "@/lib/backlinks/verifyConfig";
import { checkCompanion, type CompanionStatus } from "@/lib/backlinks/verify";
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

  // Re-read the stored config/token each time the dialog opens (another tab or a
  // prior session may have changed them) and clear any stale test result.
  React.useEffect(() => {
    if (open) {
      setCfg(getVerifyConfig());
      setToken(getCompanionToken());
      setStatus(null);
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Verification settings</DialogTitle>
          <DialogDescription>
            Verification uses a small companion process on your own machine to check whether linking pages are
            indexed by Google and still carry your link. Everything below stays on this device.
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

              {status?.available && (
                <div className="mt-2 flex items-start gap-2 text-xs text-emerald-700">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Connected
                    {status.capabilities.length > 0 && (
                      <> · {status.capabilities.join(", ")}</>
                    )}
                  </span>
                </div>
              )}

              {status && !status.available && (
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
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Companion token</span>
              <Input
                type="password"
                value={token}
                onChange={(e) => updateToken(e.target.value)}
                placeholder="Bearer token printed on startup"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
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
                  <Input
                    value={cfg.dataforseoLogin ?? ""}
                    onChange={(e) => update({ dataforseoLogin: e.target.value })}
                    placeholder="DataForSEO login (email)"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Password</span>
                  <Input
                    type="password"
                    value={cfg.dataforseoPassword ?? ""}
                    onChange={(e) => update({ dataforseoPassword: e.target.value })}
                    placeholder="DataForSEO API password"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Mode</span>
                  <select
                    value={cfg.dataforseoMode ?? "standard"}
                    onChange={(e) => update({ dataforseoMode: e.target.value as "standard" | "live" })}
                    className={selectClass}
                  >
                    <option value="standard">Standard (queued, cheaper — ~$0.0006/query)</option>
                    <option value="live">Live (instant — ~$0.002/query)</option>
                  </select>
                </label>
              </>
            )}

            {cfg.provider === "serper" && (
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">API key</span>
                <Input
                  type="password"
                  value={cfg.serperApiKey ?? ""}
                  onChange={(e) => update({ serperApiKey: e.target.value })}
                  placeholder="Serper API key"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            Stored only in this browser. Never included in exports. Index checks cost money (DataForSEO ~$0.60
            per 1,000 URLs on standard); live link checks are free.
          </span>
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
