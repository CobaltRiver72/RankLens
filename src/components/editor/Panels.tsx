// The small forms under the editor's toolbar: link, picture, embeds, pull quote, FAQ, call to action, table. One is open at a time;
// each hands the editor what to insert. They are plain controls (no dialogs), so the text selection the link and picture forms read
// is still the editor's.
import * as React from "react";
import { ImagePlus, Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Textarea } from "@/components/ui/textarea";
import { safeLinkUrl } from "@/lib/html/sanitize";
import { directionsEmbedUrl, gbpEmbedUrl, youtubeEmbedUrl, type FigureInput } from "@/lib/html/blocks";
import { cidFromMapsUrl } from "@/lib/client/listingId";
import { fileUrl, uploadFile } from "@/lib/files/files";
import type { FileRef } from "@/lib/placement/types";
import type { EditorContext } from "./types";

const ANCHOR_CHOICES: [string, string][] = [
  ["", "Auto (read from the client's keywords)"],
  ["exact", "Exact match"],
  ["partial", "Partial match"],
  ["branded", "Brand"],
  ["naked", "Naked URL"],
  ["generic", "Generic"],
];

export interface LinkValues {
  url: string;
  anchor: string;
  rel: "" | "nofollow" | "sponsored" | "ugc";
  newTab: boolean;
  anchorType: string;
}

export function PanelFrame({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3" role="group" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        <Button type="button" variant="ghost" size="xs" onClick={onClose}>
          Close
        </Button>
      </div>
      {children}
    </div>
  );
}

/** A page of the client's, or any URL typed. */
function UrlField({ value, onChange, pages, id }: { value: string; onChange: (v: string) => void; pages: EditorContext["pages"]; id?: string }) {
  return (
    <div className="space-y-2">
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://" inputMode="url" aria-label="URL" />
      {pages.length > 0 && (
        <Select value="" onChange={(e) => e.target.value && onChange(e.target.value)} size="sm" className="w-full" aria-label="Pick one of the client's pages">
          <option value="">Or pick one of the client's pages…</option>
          {pages.map((p) => (
            <option key={p.url} value={p.url}>
              {p.label}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

export function LinkPanel({ initial, editing, ctx, onApply, onRemove, onClose }: { initial: LinkValues; editing: boolean; ctx: EditorContext; onApply: (v: LinkValues) => void; onRemove: () => void; onClose: () => void }) {
  const [v, setV] = React.useState(initial);
  const guess = v.anchor.trim() ? ctx.classify?.(v.anchor.trim()) : undefined;
  const bad = v.url.trim() && !safeLinkUrl(v.url.trim());
  return (
    <PanelFrame title={editing ? "Edit link" : "Add a link"} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Link to" help="A page of the client's, or any web address.">
          <UrlField value={v.url} onChange={(url) => setV({ ...v, url })} pages={ctx.pages} />
        </Field>
        <Field label="Anchor text" help="The words that carry the link. With text selected, this is that text.">
          <Input value={v.anchor} onChange={(e) => setV({ ...v, anchor: e.target.value })} />
        </Field>
        <Field label="Link type (rel)">
          <Select value={v.rel} onChange={(e) => setV({ ...v, rel: e.target.value as LinkValues["rel"] })} className="w-full">
            <option value="">Followed (dofollow)</option>
            <option value="nofollow">nofollow</option>
            <option value="sponsored">sponsored</option>
            <option value="ugc">ugc</option>
          </Select>
        </Field>
        <Field label="Anchor type" help={guess && !v.anchorType ? `Reads as: ${guess}.` : undefined}>
          <Select value={v.anchorType} onChange={(e) => setV({ ...v, anchorType: e.target.value })} className="w-full">
            {ANCHOR_CHOICES.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <CheckRow checked={v.newTab} onChange={(newTab) => setV({ ...v, newTab })} label="Open in a new tab" />
      {bad && <Note tone="bad">That address can't be a link: use http(s)://, mailto: or tel:.</Note>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!v.url.trim() || !!bad || !v.anchor.trim()} onClick={() => onApply({ ...v, anchorType: v.anchorType || (guess && ANCHOR_CHOICES.some(([k]) => k === guess) ? guess : "") })}>
          {editing ? "Update link" : "Add link"}
        </Button>
        {editing && (
          <Button type="button" size="sm" variant="outline" onClick={onRemove}>
            Remove the link, keep the text
          </Button>
        )}
      </div>
    </PanelFrame>
  );
}

export interface PictureValues extends FigureInput {
  file: FileRef;
}

/** A picture: choose a file (or one stored already), say what it shows, and how it sits. The file is uploaded when it is inserted. */
export function ImagePanel({ picked, initial, ctx, onInsert, onFile, onClose, editing }: { picked: File | null; initial?: PictureValues; ctx: EditorContext; onInsert: (p: PictureValues) => void; onFile: (f: File | null) => void; onClose: () => void; editing: boolean }) {
  const [file, setFile] = React.useState<FileRef | null>(initial?.file ?? null);
  const [alt, setAlt] = React.useState(initial?.alt ?? "");
  const [caption, setCaption] = React.useState(initial?.caption ?? "");
  const [source, setSource] = React.useState(initial?.source ?? "");
  const [license, setLicense] = React.useState(initial?.license ?? "");
  const [size, setSize] = React.useState<"full" | "half">(initial?.size ?? "full");
  const [align, setAlign] = React.useState<"left" | "center" | "right">(initial?.align ?? "center");
  const [featured, setFeatured] = React.useState(!!initial?.featured);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const preview = React.useMemo(() => (picked ? URL.createObjectURL(picked) : null), [picked]);
  React.useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const ready = (picked || file) && alt.trim();
  const insert = async () => {
    setError(null);
    setBusy(true);
    try {
      const f = picked ? await uploadFile(picked) : file!;
      onInsert({ file: f, sha256: f.sha256, alt: alt.trim(), caption: caption.trim() || undefined, source: source.trim() || undefined, license: license.trim() || undefined, size, align, featured });
    } catch (e) {
      setError(`Not added: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PanelFrame title={editing ? "Edit picture" : "Add a picture"} onClose={onClose}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-card">
          {preview || file ? <img src={preview ?? fileUrl(file!)} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-6 w-6 text-muted-foreground" aria-hidden />}
        </div>
        <div className="space-y-2">
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = "";
            if (f) {
              setFile(null);
              onFile(f);
            }
          }} />
          <Button type="button" size="sm" variant="outline" onClick={() => inputRef.current?.click()} disabled={editing}>
            <ImagePlus aria-hidden /> {picked || file ? "Choose another file" : "Choose a file"}
          </Button>
          <p className="text-xs text-muted-foreground">Or drop or paste a picture into the text. {picked ? picked.name : file?.name ?? ""}</p>
        </div>
      </div>
      {!editing && ctx.library.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Already uploaded for this client</p>
          <div className="flex flex-wrap gap-2">
            {ctx.library.slice(0, 24).map((im) => (
              <button
                key={im.file.sha256}
                type="button"
                title={im.alt || im.file.name || "Use this picture"}
                className={`h-14 w-14 overflow-hidden rounded-md border ${file?.sha256 === im.file.sha256 ? "ring-2 ring-primary" : ""}`}
                onClick={() => {
                  onFile(null);
                  setFile(im.file);
                  if (!alt) setAlt(im.alt);
                }}
              >
                <img src={fileUrl(im.file)} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Alt text" required help="What the picture shows, for people who can't see it.">
          <Input value={alt} onChange={(e) => setAlt(e.target.value)} />
        </Field>
        <Field label="Caption">
          <Input value={caption} onChange={(e) => setCaption(e.target.value)} />
        </Field>
        <Field label="Credit or source">
          <Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Who took it" />
        </Field>
        <Field label="Licence">
          <Input value={license} onChange={(e) => setLicense(e.target.value)} placeholder="Ours, CC BY, …" />
        </Field>
        <Field label="Size">
          <Select value={size} onChange={(e) => setSize(e.target.value as "full" | "half")} className="w-full">
            <option value="full">Full width</option>
            <option value="half">Half width</option>
          </Select>
        </Field>
        <Field label="Alignment">
          <Select value={align} onChange={(e) => setAlign(e.target.value as "left" | "center" | "right")} className="w-full">
            <option value="center">Centre</option>
            <option value="left">Left, text wraps</option>
            <option value="right">Right, text wraps</option>
          </Select>
        </Field>
      </div>
      <CheckRow checked={featured} onChange={setFeatured} label={<span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5" aria-hidden /> Use as the featured picture</span>} />
      {error && <Note tone="bad">{error}</Note>}
      <Button type="button" size="sm" disabled={!ready || busy} onClick={() => void insert()}>
        {busy && <Loader2 className="animate-spin" aria-hidden />} {editing ? "Update picture" : "Add picture"}
      </Button>
      {!alt.trim() && (picked || file) && <p className="text-xs text-muted-foreground">Alt text is required before the picture is added.</p>}
    </PanelFrame>
  );
}

export type EmbedPanelKind = "gbp" | "youtube" | "directions";

export function EmbedPanel({ kind, ctx, onInsert, onClose }: { kind: EmbedPanelKind; ctx: EditorContext; onInsert: (url: string, title: string, kind: EmbedPanelKind) => void; onClose: () => void }) {
  const addr = [ctx.client.business?.streetAddress, ctx.client.business?.addressLocality, ctx.client.business?.addressRegion, ctx.client.business?.postalCode].filter(Boolean).join(", ");
  const [value, setValue] = React.useState(kind === "gbp" ? (ctx.listingCid ?? "") : kind === "directions" ? addr : "");
  const name = ctx.client.business?.gmbName || ctx.client.name || "the shop";
  let url: string | null = null;
  if (kind === "gbp") url = gbpEmbedUrl(/^\d{5,}$/.test(value.trim()) ? value.trim() : (cidFromMapsUrl(value) ?? ""));
  else if (kind === "youtube") url = youtubeEmbedUrl(value);
  else url = directionsEmbedUrl(value);
  const title = kind === "gbp" ? `${name} on Google Maps` : kind === "youtube" ? "Video" : `Directions to ${name}`;
  const label = kind === "gbp" ? "Business Profile map" : kind === "youtube" ? "YouTube video" : "Directions to the shop";
  return (
    <PanelFrame title={`Add: ${label}`} onClose={onClose}>
      <Field
        label={kind === "gbp" ? "Google listing (id or link)" : kind === "youtube" ? "YouTube link" : "Address"}
        help={
          kind === "gbp"
            ? ctx.listingCid
              ? "Filled from the client's confirmed listing. For another location, paste its Google Maps link (…?cid=…) or id."
              : "This client has no listing id saved (Client → Location pin). Paste the listing's Google Maps link (…?cid=…) or id."
            : kind === "youtube"
              ? "A youtube.com or youtu.be link."
              : "Filled from the client's address."
        }
      >
        <Input value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      {value.trim() && !url && <Note tone="warning">{kind === "gbp" ? "No listing id found there: it needs …?cid=<digits> or the digits themselves." : kind === "youtube" ? "That isn't a YouTube video link." : "Add an address."}</Note>}
      <Button type="button" size="sm" disabled={!url} onClick={() => url && onInsert(url, title, kind)}>
        Add to the text
      </Button>
    </PanelFrame>
  );
}

export function QuotePanel({ ctx, onInsert, onClose }: { ctx: EditorContext; onInsert: (quote: string, name: string, title: string) => void; onClose: () => void }) {
  const o = ctx.client.owner ?? {};
  const ownerName = (o.displayName || [o.firstName, o.lastName].filter(Boolean).join(" ")).trim();
  const ownerTitle = (o.roleLabel || (o.role && o.role !== "other" ? o.role[0].toUpperCase() + o.role.slice(1) : "")).trim();
  const people = React.useMemo(() => {
    const out = ctx.authors.map((a) => ({ id: a.id, name: a.name, title: a.name === ownerName ? ownerTitle : "" }));
    if (ownerName && !out.some((p) => p.name === ownerName)) out.unshift({ id: "owner", name: ownerName, title: ownerTitle });
    return out;
  }, [ctx.authors, ownerName, ownerTitle]);
  const [who, setWho] = React.useState(people[0]?.id ?? "");
  const [title, setTitle] = React.useState(people[0]?.title ?? "");
  const [quote, setQuote] = React.useState("");
  const person = people.find((p) => p.id === who);
  return (
    <PanelFrame title="Add a pull quote" onClose={onClose}>
      <Field label="The quote" help="Their own words. Quotation marks are added.">
        <Textarea value={quote} onChange={(e) => setQuote(e.target.value)} rows={3} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who said it" help={people.length ? "The client's saved people, and the owner from the client record." : "No saved person yet: add the owner in Client → Business, or an author in the Link Plan."}>
          <Select
            value={who}
            onChange={(e) => {
              setWho(e.target.value);
              setTitle(people.find((p) => p.id === e.target.value)?.title ?? "");
            }}
            className="w-full"
          >
            {people.length === 0 && <option value="">—</option>}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Owner" />
        </Field>
      </div>
      <Button type="button" size="sm" disabled={!quote.trim() || !person} onClick={() => person && onInsert(quote, person.name, title)}>
        Add quote
      </Button>
    </PanelFrame>
  );
}

export function FaqPanel({ onInsert, onClose }: { onInsert: (pairs: { q: string; a: string }[]) => void; onClose: () => void }) {
  const [pairs, setPairs] = React.useState([{ q: "", a: "" }]);
  const filled = pairs.filter((p) => p.q.trim() && p.a.trim());
  return (
    <PanelFrame title="Add questions and answers" onClose={onClose}>
      {pairs.map((p, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-2">
          <Input value={p.q} onChange={(e) => setPairs(pairs.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} placeholder={`Question ${i + 1}`} aria-label={`Question ${i + 1}`} />
          <Input value={p.a} onChange={(e) => setPairs(pairs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} placeholder="Answer" aria-label={`Answer ${i + 1}`} />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setPairs([...pairs, { q: "", a: "" }])}>
          Another question
        </Button>
        <Button type="button" size="sm" disabled={!filled.length} onClick={() => onInsert(filled)}>
          Add to the text
        </Button>
      </div>
    </PanelFrame>
  );
}

export function CtaPanel({ ctx, onInsert, onClose }: { ctx: EditorContext; onInsert: (label: string, url: string) => void; onClose: () => void }) {
  const [label, setLabel] = React.useState("Book now");
  const [url, setUrl] = React.useState(ctx.pages[0]?.url ?? "");
  const bad = url.trim() && !safeLinkUrl(url.trim());
  return (
    <PanelFrame title="Add a call to action" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Button words" help="Book now, Call us, Get a quote.">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Links to">
          <UrlField value={url} onChange={setUrl} pages={ctx.pages} />
        </Field>
      </div>
      {bad && <Note tone="bad">That address can't be a link: use http(s)://, mailto: or tel:.</Note>}
      <Button type="button" size="sm" disabled={!label.trim() || !url.trim() || !!bad} onClick={() => onInsert(label, url.trim())}>
        Add button
      </Button>
    </PanelFrame>
  );
}

export function TablePanel({ onInsert, onClose }: { onInsert: (rows: number, cols: number) => void; onClose: () => void }) {
  const [rows, setRows] = React.useState(3);
  const [cols, setCols] = React.useState(3);
  return (
    <PanelFrame title="Add a table" onClose={onClose}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Rows (with the header)" className="w-32">
          <Input type="number" min={2} max={20} value={rows} onChange={(e) => setRows(Math.max(2, Math.min(20, Number(e.target.value) || 2)))} />
        </Field>
        <Field label="Columns" className="w-32">
          <Input type="number" min={1} max={8} value={cols} onChange={(e) => setCols(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
        </Field>
        <Button type="button" size="sm" onClick={() => onInsert(rows, cols)}>
          Add table
        </Button>
      </div>
    </PanelFrame>
  );
}
