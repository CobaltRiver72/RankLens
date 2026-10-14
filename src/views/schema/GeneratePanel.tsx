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
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { FileJson, Download, Copy, Check, AlertTriangle } from "lucide-react";
import { db } from "@/lib/db";
import type { ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { CheckRow } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { COL_W, ICON } from "@/lib/ui/sizes";
import { cn, fmtInt } from "@/lib/utils";
import { generateForProject, blockJson, type GeneratedBlock, type GenerateResult } from "@/lib/schema/generate";
import { PAGE_KIND_LABEL } from "@/lib/schema/pageKinds";
import { SmallTable } from "@/views/schema/SmallTable";

const plural = (n: number, word: string) => `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;

/** The distinct problems, commonest first: how many pages each is on, and what it says. Shared with the live-site check. */
export function ProblemList({ items }: { items: { code: string; severity: string; message: string; pages: number }[] }) {
  return (
    <ul className="space-y-2">
      {items.map((c) => (
        <li key={c.code} className="flex items-start gap-2 text-sm">
          <Chip variant={c.severity === "error" ? "bad" : "warning"} className="mt-0.5" title={c.code}>
            {plural(c.pages, "page")}
          </Chip>
          <span className="min-w-0 flex-1 text-muted-foreground [overflow-wrap:anywhere]">{c.message}</span>
        </li>
      ))}
    </ul>
  );
}

export function GeneratePanel({ projectId, busy }: { projectId: string; busy: boolean }) {
  const [result, setResult] = React.useState<GenerateResult | null>(null);
  const [working, setWorking] = React.useState(false);
  const [openBlock, setOpenBlock] = React.useState<GeneratedBlock | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const copyTimer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  // A "Saved" note clears itself (docs/DESIGN-SYSTEM.md §13).
  React.useEffect(() => {
    if (notice?.tone !== "good") return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // A result belongs to the client it was built for. Leaving it on screen after
  // a switch would show one business's markup under another's name.
  React.useEffect(() => {
    setResult(null);
    setOpenBlock(null);
    setNotice(null);
  }, [projectId]);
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
    setNotice({ tone: "good", text: "Saved. Build the schema again to see the change." });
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
    setNotice(null);
    try {
      const r = await generateForProject(pid);
      if (showing.current === pid) setResult(r);
    } catch {
      if (showing.current !== pid) return;
      setResult({
        ok: false,
        refusal: { code: "NO_PAGES", message: "The schema could not be built. Try again; if it keeps failing, crawl the site again first." },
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
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(null), 1500);
    } catch {
      setNotice({ tone: "bad", text: "Couldn't copy. Open the block, select the text and copy it by hand." });
    }
  }

  async function downloadAll() {
    if (!result?.blocks.length) return;
    try {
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
    } catch {
      setNotice({ tone: "bad", text: "Couldn't make the zip file. Try again." });
    }
  }

  const blocks = result?.blocks ?? [];
  const kb = (b: GeneratedBlock) => `${((texts.get(b.page) ?? "").length / 1024).toFixed(1)} KB`;
  const kindOf = (b: GeneratedBlock) => PAGE_KIND_LABEL[b.kind] ?? b.kind;

  // Copying one block into Rank Math IS publishing it, so the button is gated exactly like Download:
  // a per-block button that ignored the errors made the Download gate a formality. The block stays readable.
  const columns = React.useMemo<ColumnDef<GeneratedBlock, unknown>[]>(
    () => [
      {
        id: "page",
        header: "Page",
        size: COL_W.primary,
        accessorFn: (b) => pathOf(b.page),
        cell: ({ row }) => (
          <span className="block truncate font-medium" title={row.original.page}>
            {pathOf(row.original.page)}
          </span>
        ),
        meta: { label: "Page" } satisfies ColumnMetaRL,
      },
      { id: "kind", header: "Kind", size: COL_W.status, accessorFn: (b) => kindOf(b), meta: { label: "Kind" } satisfies ColumnMetaRL },
      {
        id: "size",
        header: "Size",
        size: COL_W.number,
        accessorFn: (b) => (texts.get(b.page) ?? "").length,
        cell: ({ row }) => kb(row.original),
        meta: { label: "Size", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "copy",
        header: "Copy",
        size: COL_W.narrow,
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Copy this block"
            title={errors.length > 0 ? "Fix the errors first: this would publish broken markup." : "Copy this block"}
            disabled={errors.length > 0}
            onClick={(e) => {
              e.stopPropagation();
              void copy(texts.get(row.original.page) ?? "", row.original.page);
            }}
          >
            {copied === row.original.page ? <Check className="text-good" /> : <Copy />}
          </Button>
        ),
        meta: { label: "Copy", exportSkip: true } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [texts, errors.length, copied],
  );

  const description = !result
    ? "Built from the client record, the confirmed page kinds and the resolved places."
    : result.refusal
      ? "Nothing was built."
      : `${plural(blocks.length, "block")} · ${plural(byCode.filter((c) => c.severity === "error").length, "error")} · ${plural(byCode.filter((c) => c.severity === "warning").length, "warning")}`;

  const openJson = openBlock ? (texts.get(openBlock.page) ?? "") : "";

  return (
    <Section
      title="Generated schema"
      description={description}
      actions={
        <>
          {blocks.length > 0 && (
            <Button variant="outline" size="sm" disabled={errors.length > 0} title="Download every block plus a manifest" onClick={() => void downloadAll()}>
              <Download /> Download
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={busy || working} onClick={() => void build()}>
            <FileJson /> {working ? "Building…" : "Build schema"}
          </Button>
        </>
      }
    >
      <CheckRow
        checked={rankmath}
        onChange={(on) => void toggleRankMath(on)}
        label={<span className="font-medium">This site runs Rank Math</span>}
        help={
          <>
            Blog posts then carry <code className="rounded-md bg-muted px-1">%title%</code>, <code className="rounded-md bg-muted px-1">%date(c)%</code>,{" "}
            <code className="rounded-md bg-muted px-1">%modified(c)%</code>, <code className="rounded-md bg-muted px-1">%name%</code> and{" "}
            <code className="rounded-md bg-muted px-1">%post_thumbnail%</code>, and the page fills in its own title, dates, author and image. Only turn this on if the
            blocks go into Rank Math: pasted into raw HTML the variables publish as literal text.
          </>
        }
      />

      {notice && <Note tone={notice.tone}>{notice.text}</Note>}
      {result?.refusal && <Note tone="bad">{result.refusal.message}</Note>}
      {blocks.length > 0 && errors.length > 0 && <p className="text-xs text-muted-foreground">Download and Copy wait until the errors below are fixed: they would publish broken markup.</p>}

      {result && result.gaps.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium">Facts that would improve this</p>
          <ul className="space-y-1">
            {result.gaps.map((g, i) => (
              <li key={i} className="flex items-start gap-1.5 text-sm text-muted-foreground">
                <AlertTriangle className={cn(ICON.inline, "mt-0.5 shrink-0 text-warning")} aria-hidden />
                {g}
              </li>
            ))}
          </ul>
        </div>
      )}

      {result && byCode.length > 0 && <ProblemList items={byCode} />}

      {blocks.length > 0 && (
        <SmallTable<GeneratedBlock>
          rows={blocks}
          getId={(b) => b.page}
          columns={columns}
          searchText={(b) => `${pathOf(b.page)} ${kindOf(b)}`}
          searchPlaceholder="Search blocks…"
          exportName="ranklens-schema-blocks"
          title={(b) => (
            <span className="block truncate font-medium" title={b.page}>
              {pathOf(b.page)}
            </span>
          )}
          stats={(b) => [
            { label: "Kind", value: kindOf(b) },
            { label: "Size", value: kb(b) },
          ]}
          onOpen={setOpenBlock}
          openLabel="Show the markup"
          noun="blocks"
          hint="Click a row to read the markup."
        />
      )}

      <Sheet open={!!openBlock} onOpenChange={(o) => !o && setOpenBlock(null)}>
        <SheetContent width="max-w-2xl">
          {openBlock && (
            <div className="flex h-full min-h-0 flex-col">
              <div className="border-b p-4 pr-12">
                <DialogPrimitive.Title className="break-words text-base font-semibold">{pathOf(openBlock.page)}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1 text-xs text-muted-foreground">
                  {kindOf(openBlock)} · {kb(openBlock)}
                </DialogPrimitive.Description>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 scrollbar-thin">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={errors.length > 0}
                    onClick={() => void copy(openJson, openBlock.page)}
                  >
                    {copied === openBlock.page ? <Check className="text-good" /> : <Copy />} Copy this block
                  </Button>
                  {errors.length > 0 && <span className="text-xs text-muted-foreground">Fix the errors first: this would publish broken markup.</span>}
                </div>
                <pre className="overflow-x-auto rounded-md border bg-muted/30 p-3 text-[11px] leading-relaxed">{openJson}</pre>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </Section>
  );
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
