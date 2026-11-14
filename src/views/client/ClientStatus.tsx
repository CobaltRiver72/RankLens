// Client status, in Client → Business. One of five: Active SEO, Website only, Off-boarded, Paused, Sample.
// It is the one place that says whether a client gets monthly SEO reports, and the Slack bot reads it too (it never picks a client that is not Active
// SEO by itself). Changing it takes a reason and goes through the existing preview-then-apply route: a preview of exactly what would change, then
// "Yes, change it". Nothing is deleted; every change is kept in the client's history.

import * as React from "react";
import { Loader2 } from "lucide-react";
import type { Project } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { CLIENT_KIND_LABELS, clientStatusApply, clientStatusPreview, clientStatusRead, type ClientKind, type ClientStatusRead } from "@/lib/reports/client";

const KINDS = Object.keys(CLIENT_KIND_LABELS) as ClientKind[];
type Say = { tone: "good" | "info" | "warning" | "bad"; text: string };

export function ClientStatus({ project }: { project: Project }) {
  const [now, setNow] = React.useState<ClientStatusRead | null>(null);
  const [kind, setKind] = React.useState<ClientKind>("active");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [say, setSay] = React.useState<Say | null>(null);
  // The preview waiting for "Yes, change it".
  const [pending, setPending] = React.useState<{ token: string; kind: ClientKind; reason: string } | null>(null);

  const load = React.useCallback(async () => {
    try {
      const r = await clientStatusRead(project.id);
      setNow(r);
      setKind(r.kind ?? "active");
      setReason(r.included ? "" : (r.reason ?? ""));
    } catch {
      setNow(null);
    }
  }, [project.id]);
  React.useEffect(() => {
    setSay(null);
    setPending(null);
    void load();
  }, [load]);

  const needsReason = kind !== "active";
  const current = now ? (now.undecided ? "Not set up yet (no monthly report until you pick one)" : (now.label ?? "Left out")) : "…";
  const same = !!now && now.decided && now.kind === kind && (now.reason ?? "") === reason.trim();

  async function preview() {
    setBusy(true);
    setSay(null);
    try {
      const r = await clientStatusPreview(project.id, kind, reason.trim());
      setPending({ token: r.reviewToken, kind, reason: reason.trim() });
    } catch (e) {
      setSay({ tone: "bad", text: e instanceof Error ? e.message : "Couldn't preview the change. Try again." });
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!pending) return;
    setBusy(true);
    try {
      await clientStatusApply(project.id, pending.kind, pending.reason, pending.token);
      setPending(null);
      setSay({ tone: "good", text: pending.kind === "active" ? "Saved. This client gets monthly SEO reports." : `Saved. ${CLIENT_KIND_LABELS[pending.kind]}: no monthly SEO report, and the Slack bot leaves it out.` });
      await load();
    } catch (e) {
      setPending(null);
      setSay({ tone: "bad", text: e instanceof Error ? e.message : "Couldn't save. Preview the change again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Client status</h3>
      <p className="text-sm text-muted-foreground">
        Now: <span className="font-medium text-foreground">{current}</span>.
        {now && !now.included && now.reason ? ` Reason kept: ${now.reason}.` : ""}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Status" help="Active SEO gets a monthly report. The others are left out of reports, and of the Slack bot's alerts and digests. Nothing is deleted." className="min-w-0 basis-56">
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ClientKind);
              setPending(null);
              setSay(null);
            }}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {CLIENT_KIND_LABELS[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={needsReason ? "Reason (required)" : "Reason (optional)"} className="min-w-0 flex-1 basis-72">
          <Input
            value={reason}
            maxLength={300}
            placeholder={needsReason ? "Why, in a few words (for example: contract ended Nov 2026)" : "Optional note"}
            onChange={(e) => {
              setReason(e.target.value);
              setPending(null);
            }}
          />
        </Field>
        <Button variant="outline" disabled={busy || same || (needsReason && !reason.trim())} onClick={() => void preview()}>
          {busy && !pending && <Loader2 className="animate-spin" aria-hidden />}
          Preview change
        </Button>
      </div>
      {pending && (
        <Note
          tone="warning"
          actions={
            <>
              <Button size="sm" disabled={busy} onClick={() => void apply()}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                Yes, change it
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                Cancel
              </Button>
            </>
          }
        >
          Change from {current} to {CLIENT_KIND_LABELS[pending.kind]}
          {pending.reason ? ` (“${pending.reason}”)` : ""}? Nothing is deleted and the change is kept in the client's history.
        </Note>
      )}
      {say && <Note tone={say.tone}>{say.text}</Note>}
    </Card>
  );
}
