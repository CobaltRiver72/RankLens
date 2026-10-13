// "LinkMap's edit, use it?" (docs/LINKMAP-API-CONTRACT.md §15.3): an edited version of this backlink article that LinkMap wrote back. It is kept as its
// own revision and never written over the article; the owner reads it here and uses it or not. Using it makes it the kit's text (the planned link is put on
// the first mention of the anchor); the text it replaced stays in the revision's history on the server. The kit's own checks run on it as on any save.

import * as React from "react";
import { lmDecideRevision, lmRevisions, type LmRevision } from "@/lib/linkmap/client";
import { revisionToHtml } from "@/lib/linkmap/revisionHtml";
import { Button } from "@/components/ui/button";

const fmt = (n: number | null | undefined) => (typeof n === "number" ? n.toFixed(2) : "—");

export function LinkmapRevisions({
  projectId,
  itemId,
  targetUrl,
  currentAnchor,
  currentWords,
  locked,
  onUse,
}: {
  projectId: string;
  itemId: string;
  targetUrl: string;
  currentAnchor: string;
  currentWords: number;
  /** A sent kit is a record: nothing replaces it. */
  locked: boolean;
  /** Save the kit with this title, anchor and HTML; returns why it was refused, or null when it was saved. */
  onUse: (rev: LmRevision, html: string) => Promise<string | null>;
}) {
  const [revs, setRevs] = React.useState<LmRevision[]>([]);
  const [msg, setMsg] = React.useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(async () => {
    try {
      setRevs((await lmRevisions(projectId, itemId)).revisions.filter((r) => r.state === "open"));
    } catch {
      setRevs([]);
    }
  }, [projectId, itemId]);
  React.useEffect(() => {
    void load();
  }, [load]);

  if (!revs.length && !msg) return null;
  const rev = revs[0];

  async function use(r: LmRevision) {
    setBusy(true);
    setMsg(null);
    try {
      const html = revisionToHtml(r.text ?? "", r.anchor || currentAnchor, targetUrl);
      if (!html.ok) return setMsg({ tone: "bad", text: html.reason });
      const refused = await onUse(r, html.html);
      if (refused) return setMsg({ tone: "bad", text: refused });
      setMsg({ tone: "ok", text: "Used. LinkMap's edit is now the kit's text, and the text it replaced is kept in the revision's history." });
      await load();
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }
  async function dismiss(r: LmRevision) {
    setBusy(true);
    setMsg(null);
    try {
      await lmDecideRevision(projectId, r.id, "dismissed");
      await load();
    } catch (e) {
      setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm dark:border-sky-500/40 dark:bg-sky-500/10" aria-label="LinkMap's edit">
      {rev && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-semibold">LinkMap's edit, use it?</h3>
            <span className="text-xs text-muted-foreground">
              {rev.wordCount} words (now {currentWords})
              {rev.scores && (rev.scores.before != null || rev.scores.after != null) ? ` · LinkMap's score ${fmt(rev.scores.before)} → ${fmt(rev.scores.after)}` : ""}
              {revs.length > 1 ? ` · ${revs.length - 1} older edit${revs.length === 2 ? "" : "s"} waiting` : ""}
            </span>
          </div>
          {rev.note && <p className="text-xs [overflow-wrap:anywhere]">{rev.note}</p>}
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Read LinkMap's edit{rev.title ? `: ${rev.title}` : ""}</summary>
            <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-sans [overflow-wrap:anywhere]">{rev.text}</pre>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy || locked} onClick={() => void use(rev)}>
              Use LinkMap's edit
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void dismiss(rev)}>
              Not now
            </Button>
            {locked && <span className="text-xs text-amber-700">This kit was sent. What was sent is a record; make a new kit to use an edit.</span>}
          </div>
          <p className="text-[11px] text-muted-foreground">Your article stays as it is until you use this. The old text is kept either way.</p>
        </>
      )}
      {msg && <p className={msg.tone === "ok" ? "text-xs text-emerald-700" : "text-xs text-amber-700 [overflow-wrap:anywhere]"}>{msg.text}</p>}
    </section>
  );
}
