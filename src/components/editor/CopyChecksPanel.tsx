// The checks beside the editor (src/lib/html/copyChecks.ts), with the one that needs the network: do the links' targets answer. That is a
// free request the server makes (POST /api/links/check: the browser can't ask other sites), made when the button is pressed, never on its own.
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { db } from "@/lib/db";
import { copyChecks, type CopyCheckInput, type CopyFinding, type LinkAnswer } from "@/lib/html/copyChecks";
import { extractLinks, htmlToPlain } from "@/lib/html/extract";
import { projectDomain } from "@/lib/projectDomain";
import { cn } from "@/lib/utils";
import type { EditorContext } from "./types";

const ICON: Record<CopyFinding["level"], { Icon: typeof Info; className: string }> = {
  ok: { Icon: CheckCircle2, className: "text-good" },
  warn: { Icon: AlertTriangle, className: "text-warning" },
  bad: { Icon: XCircle, className: "text-bad" },
  info: { Icon: Info, className: "text-muted-foreground" },
};

/** The client's other releases and articles, as text to compare with. A release is compared with other months, an article with every other article and release. */
export function useComparisonCopy(projectId: string, self: { kind: "release"; id: string; month: string } | { kind: "article"; id: string }) {
  const releases = useLiveQuery(() => db.prRelease.where("projectId").equals(projectId).toArray(), [projectId]);
  const kits = useLiveQuery(() => db.placementKit.where("projectId").equals(projectId).toArray(), [projectId]);
  return React.useMemo(() => {
    const out: { label: string; text: string }[] = [];
    for (const r of releases ?? []) {
      if (self.kind === "release" && r.month === self.month) continue; // another version of the same month is meant to be close
      if (self.kind === "article" || r.id !== self.id) out.push({ label: `the ${r.month} release`, text: r.body });
    }
    for (const k of kits ?? []) if (self.kind === "release" || k.id !== self.id) out.push({ label: `the article “${k.title}”`, text: k.copyText });
    return out;
  }, [releases, kits, self.kind, self.id, self.kind === "release" ? self.month : ""]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function CopyChecksPanel({ input, ctx, projectId }: { input: Omit<CopyCheckInput, "client" | "clientDomain" | "pages" | "classify">; ctx: EditorContext; projectId: string }) {
  const [answers, setAnswers] = React.useState<Record<string, LinkAnswer>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const links = React.useMemo(() => [...new Set(extractLinks(input.html).map((l) => l.url).filter((u) => /^https?:\/\//i.test(u)))], [input.html]);
  const findings = React.useMemo(
    () => copyChecks({ ...input, client: ctx.client, clientDomain: project ? (projectDomain(project) ?? undefined) : undefined, pages: ctx.pages.map((p) => p.url), classify: ctx.classify, answers }),
    [input, ctx, project, answers],
  );
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const got: Record<string, LinkAnswer> = {};
      for (let i = 0; i < links.length; i += 12) {
        const res = await fetch("/api/links/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: links.slice(i, i + 12) }) });
        const body = (await res.json().catch(() => null)) as { ok?: boolean; results?: (LinkAnswer & { url: string })[]; message?: string } | null;
        if (!res.ok || !body?.results) throw new Error(body?.message ?? `HTTP ${res.status}`);
        for (const r of body.results) got[r.url] = r;
      }
      setAnswers(got);
    } catch (e) {
      setError(`The links could not be checked: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const words = htmlToPlain(input.html).length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Checks</h3>
        <Button type="button" size="xs" variant="outline" disabled={busy || !links.length} onClick={() => void check()} title="A free request to each link's address (the server asks, nothing is spent)">
          {busy && <Loader2 className="animate-spin" aria-hidden />} Check that the links answer
        </Button>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {words === 0 ? (
        <p className="text-xs text-muted-foreground">Write something and the checks appear.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {findings.map((f) => {
            const { Icon, className } = ICON[f.level];
            return (
              <li key={f.id} className="flex items-start gap-2">
                <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", className)} aria-hidden />
                <span className="min-w-0">
                  <span className="font-medium">{f.label}</span>
                  {f.detail && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{f.detail}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
