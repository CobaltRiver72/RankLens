// Export for a distribution service or a vendor (src/lib/html/exportDoc.ts): copy as HTML or plain text; download .html (pictures inside),
// .docx (pictures inside) and Markdown (a .zip with the pictures when there are any). The pictures' bytes come from the server
// (/api/files/<sha>?raw=1): the browser can't read the signed storage link.
import * as React from "react";
import { Check, ClipboardCopy, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { extractImages } from "@/lib/html/extract";
import { fragmentHtml, pictureName, plainText, standaloneHtml, toMarkdown, type ExportPicture, type ExportPiece } from "@/lib/html/exportDoc";
import type { FileRef } from "@/lib/placement/types";

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "release";

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function ExportBar({ piece, files, name }: { piece: ExportPiece; files: readonly FileRef[]; name: string }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<{ tone: "warning" | "bad"; text: string } | null>(null);
  const base = slug(name || piece.title);
  const inText = React.useMemo(() => {
    const shas = new Set(extractImages(piece.bodyHtml).map((i) => i.sha256));
    return files.filter((f) => shas.has(f.sha256));
  }, [piece.bodyHtml, files]);
  const ready = piece.bodyHtml.trim().length > 0 && piece.title.trim().length > 0;

  /** The bytes of every picture in the text. A picture that can't be read is left out, and said. */
  const pictures = async (): Promise<ExportPicture[]> => {
    const got = await Promise.all(
      inText.map(async (file): Promise<ExportPicture | null> => {
        try {
          const res = await fetch(`/api/files/${file.sha256}?raw=1`);
          return res.ok ? { file, bytes: new Uint8Array(await res.arrayBuffer()) } : null;
        } catch {
          return null;
        }
      }),
    );
    const ok = got.filter((x) => x !== null) as ExportPicture[];
    if (ok.length < inText.length) setNote({ tone: "warning", text: `${inText.length - ok.length} of ${inText.length} pictures could not be read from the file store, so they are not in this file.` });
    return ok;
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setNote(null);
    try {
      await fn();
      setDone(key);
      setTimeout(() => setDone((d) => (d === key ? null : d)), 2500);
    } catch (e) {
      setNote({ tone: "bad", text: `Not exported: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  };

  const copyHtml = () =>
    run("copy-html", async () => {
      const html = fragmentHtml(piece, files);
      // The clipboard gets both: a rich paste (a CMS, Word, Google Docs) and the markup itself for an HTML box.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([html], { type: "text/plain" }) })]);
      } else await navigator.clipboard.writeText(html);
    });
  const copyText = () => run("copy-text", () => navigator.clipboard.writeText(plainText(piece)));
  const downloadHtml = () => run("html", async () => save(`${base}.html`, standaloneHtml(piece, await pictures()), "text/html;charset=utf-8"));
  const downloadDocx = () =>
    run("docx", async () => {
      const [{ default: JSZip }, { buildDocx }] = await Promise.all([import("jszip"), import("@/lib/html/exportDoc")]);
      save(`${base}.docx`, (await buildDocx(JSZip as never, piece, await pictures())) as BlobPart, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    });
  const downloadMarkdown = () =>
    run("md", async () => {
      const md = toMarkdown(piece, files);
      if (!inText.length) return save(`${base}.md`, md, "text/markdown;charset=utf-8");
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      zip.file(`${base}.md`, md);
      for (const p of await pictures()) zip.file(`images/${pictureName(p.file)}`, p.bytes);
      save(`${base}-markdown.zip`, (await zip.generateAsync({ type: "uint8array" })) as BlobPart, "application/zip");
    });

  const btn = (key: string, label: string, icon: React.ReactNode, fn: () => void) => (
    <Button type="button" size="sm" variant="outline" disabled={!ready || !!busy} onClick={fn}>
      {busy === key ? <Loader2 className="animate-spin" aria-hidden /> : done === key ? <Check aria-hidden /> : icon} {label}
    </Button>
  );
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Export</h3>
      <div className="flex flex-wrap gap-2">
        {btn("copy-html", "Copy as HTML", <ClipboardCopy aria-hidden />, copyHtml)}
        {btn("copy-text", "Copy as text", <ClipboardCopy aria-hidden />, copyText)}
        {btn("html", ".html", <Download aria-hidden />, downloadHtml)}
        {btn("docx", ".docx", <Download aria-hidden />, downloadDocx)}
        {btn("md", inText.length ? "Markdown (.zip)" : "Markdown", <Download aria-hidden />, downloadMarkdown)}
      </div>
      <p className="text-xs text-muted-foreground">{inText.length ? `${inText.length} picture${inText.length === 1 ? "" : "s"}: the downloads carry them; Copy as HTML points at images/<name>.` : "Save the draft first if you changed the text: the export is of what is on screen."}</p>
      {note && <Note tone={note.tone}>{note.text}</Note>}
    </div>
  );
}

