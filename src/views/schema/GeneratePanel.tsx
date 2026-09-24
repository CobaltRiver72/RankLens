// ---------------------------------------------------------------------------
// The generator's face: build it, see what is wrong with it, take it away.
//
// Three things it deliberately does NOT do.
//
// It does not store what it builds. The markup is derived on every press, which
// is why adding a brand or a price makes the next build contain it with nothing
// to "refresh" — and why the tool this replaces needed 225 MB to hold worse
// output than this holds in none.
//
// It does not show a success banner before knowing there is anything to show.
// The old dashboard printed a green "schema preview loaded" over a result of
// zero blocks for eleven clients, which is how a total failure came to look
// exactly like a success.
//
// And it does not offer a download when the validator found errors. An export
// button that works regardless is how broken markup reaches a live site; the
// findings are the thing to act on, and they are listed with the fix implied.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { FileJson, Download, Copy, Check, AlertTriangle, Ban } from "lucide-react";
import { db } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { generateForProject, blockJson, type GenerateResult } from "@/lib/schema/generate";

export function GeneratePanel({ projectId, busy }: { projectId: string; busy: boolean }) {
  const [result, setResult] = React.useState<GenerateResult | null>(null);
  const [working, setWorking] = React.useState(false);
  const [openPage, setOpenPage] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);

  // A result belongs to the client it was built for. Leaving it on screen after
  // a switch would show one business's markup under another's name.
  React.useEffect(() => { setResult(null); setOpenPage(null); }, [projectId]);
  // …and so does a build still running when the switch happens. The effect
  // above clears the screen, then the old build lands on it: one client's
  // blocks under another's name, downloadable with the NEW client's id in the
  // manifest. So a result is only kept if its client is still the one shown.
  const showing = React.useRef(projectId);
  React.useEffect(() => { showing.current = projectId; }, [projectId]);

  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const rankmath = project?.business?.schemaVars === "rankmath";

  async function toggleRankMath(on: boolean) {
    const cur = await db.project.get(projectId);
    if (!cur) return;
    await db.project.update(projectId, {
      business: { ...(cur.business ?? {}), schemaVars: on ? "rankmath" : undefined },
    });
    setResult(null);
  }

  const errors = result?.findings.filter((f) => f.severity === "error") ?? [];

  // Grouped by code, because a site-wide fact produces one finding per page and
  // counting those as separate problems is misleading: two things wrong with the
  // business record read as "112 warnings" across 56 pages. The number that
  // matters is how many DISTINCT problems there are, and how far each one
  // spreads.
  const byCode = React.useMemo(() => {
    const m = new Map<string, { severity: string; message: string; pages: Set<string> }>();
    for (const f of result?.findings ?? []) {
      const e = m.get(f.code) ?? { severity: f.severity, message: f.message, pages: new Set<string>() };
      e.pages.add(f.page ?? "(site)");
      m.set(f.code, e);
    }
    return [...m.entries()]
      .map(([code, v]) => ({ code, severity: v.severity, message: v.message, pages: v.pages.size }))
      .sort((a, b) => (a.severity === b.severity ? b.pages - a.pages : a.severity === "error" ? -1 : 1));
  }, [result]);

  async function build() {
    const pid = projectId;
    setWorking(true);
    try {
      const r = await generateForProject(pid);
      if (showing.current === pid) setResult(r);
    } catch (e) {
      if (showing.current !== pid) return;
      setResult({
        ok: false,
        refusal: { code: "NO_PAGES", message: String((e as Error)?.message || e) },
        blocks: [],
        findings: [],
        gaps: [],
      });
    } finally {
      setWorking(false);
    }
  }

  // Serialized once per build rather than once per block per render — and by
  // blockJson, the one serializer, so the text shown is the text that ships.
  const texts = React.useMemo(
    () => new Map((result?.blocks ?? []).map((b) => [b.page, blockJson(b.node)])),
    [result],
  );

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard refused — the block is on screen to select by hand */
    }
  }

  async function downloadAll() {
    if (!result?.blocks.length) return;
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (const b of result.blocks) zip.file(b.filename, blockJson(b.node));
    // A manifest, because a filename should not be the only record of where a
    // block goes. The old export renamed collisions to name-2.json and 100+
    // files stopped identifying their own page.
    zip.file(
      "manifest.json",
      blockJson({ generatedFor: projectId, blocks: result.blocks.map((b) => ({ file: b.filename, page: b.page, kind: b.kind })) }),
    );
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "schema.zip";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
        <FileJson className="h-3.5 w-3.5 text-muted-foreground" />
        <h3 className="text-xs font-semibold">Generated schema</h3>
        <span className="text-xs text-muted-foreground">
          {!result
            ? "Built from the client record, the confirmed page kinds and the resolved places."
            : result.refusal
              ? "Nothing was built."
              : `${result.blocks.length} block(s) · ${byCode.filter((c) => c.severity === "error").length} error(s) · ${byCode.filter((c) => c.severity === "warning").length} warning(s)`}
        </span>
        <span className="flex-1" />
        {result && result.blocks.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={errors.length > 0}
            title={errors.length > 0 ? "Fix the errors first — this would publish broken markup." : "Download every block plus a manifest"}
            onClick={() => void downloadAll()}
          >
            <Download className="h-3.5 w-3.5" /> Download
          </Button>
        )}
        <Button size="sm" disabled={busy || working} onClick={() => void build()}>
          <FileJson className="h-3.5 w-3.5" /> {working ? "Building…" : "Build schema"}
        </Button>
      </div>

      <label className="flex items-start gap-2 border-b px-3 py-2 text-xs">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={rankmath}
          onChange={(e) => void toggleRankMath(e.target.checked)}
        />
        <span>
          <span className="font-medium">This site runs Rank Math</span>
          <span className="block text-muted-foreground">
            Blog posts then carry <code className="rounded bg-muted px-1">%title%</code>,{" "}
            <code className="rounded bg-muted px-1">%date(c)%</code>,{" "}
            <code className="rounded bg-muted px-1">%modified(c)%</code>,{" "}
            <code className="rounded bg-muted px-1">%name%</code> and{" "}
            <code className="rounded bg-muted px-1">%post_thumbnail%</code>, and the page fills in
            its own title, dates, author and image. Only turn this on if the blocks go into Rank
            Math — pasted into raw HTML the variables publish as literal text.
          </span>
        </span>
      </label>

      {result?.refusal && (
        <div className="flex items-start gap-2 border-b bg-destructive/5 px-3 py-2.5">
          <Ban className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div>
            <p className="text-xs font-medium text-destructive">{result.refusal.code}</p>
            <p className="text-xs text-muted-foreground">{result.refusal.message}</p>
          </div>
        </div>
      )}

      {result && result.gaps.length > 0 && (
        <div className="border-b px-3 py-2">
          <p className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            Facts that would improve this
          </p>
          <ul className="space-y-0.5">
            {result.gaps.map((g, i) => (
              <li key={i} className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
                {g}
              </li>
            ))}
          </ul>
        </div>
      )}

      {result && byCode.length > 0 && (
        <div className="divide-y border-b">
          {byCode.map((c) => (
            <div key={c.code} className="flex items-start gap-2 px-3 py-1.5 text-xs">
              <span
                className={
                  "mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums " +
                  (c.severity === "error" ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-400")
                }
                title={`${c.code} — on ${c.pages} page(s)`}
              >
                {c.pages}
              </span>
              <span className="text-muted-foreground">{c.message}</span>
            </div>
          ))}
        </div>
      )}

      {result && result.blocks.length > 0 && (
        <table className="w-full text-sm">
          <tbody className="divide-y">
            {result.blocks.map((b) => {
              const json = texts.get(b.page) ?? "";
              return (
                <React.Fragment key={b.page}>
                  <tr className="cursor-pointer hover:bg-muted/20" onClick={() => setOpenPage(openPage === b.page ? null : b.page)}>
                    <td className="px-3 py-1.5 text-xs">
                      <span className="break-all">{pathOf(b.page)}</span>
                    </td>
                    <td className="w-28 px-3 py-1.5 text-right text-xs text-muted-foreground">{b.kind}</td>
                    <td className="w-20 px-3 py-1.5 text-right text-xs text-muted-foreground">
                      {(json.length / 1024).toFixed(1)} KB
                    </td>
                    <td className="w-10 px-1 py-1.5">
                      {/* Gated exactly like Download. Copying one block into
                          Rank Math IS publishing it, and a per-block button
                          that ignored the errors made the Download gate a
                          formality. The block stays readable below. */}
                      <button
                        className={
                          "text-muted-foreground " +
                          (errors.length > 0 ? "cursor-not-allowed opacity-40" : "hover:text-foreground")
                        }
                        title={errors.length > 0 ? "Fix the errors first — this would publish broken markup." : "Copy this block"}
                        disabled={errors.length > 0}
                        onClick={(e) => { e.stopPropagation(); void copy(json, b.page); }}
                      >
                        {copied === b.page ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </td>
                  </tr>
                  {openPage === b.page && (
                    <tr>
                      <td colSpan={4} className="bg-muted/20 p-0">
                        <pre className="max-h-96 overflow-auto p-3 text-[11px] leading-relaxed">{json}</pre>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
