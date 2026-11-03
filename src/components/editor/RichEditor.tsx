// The rich editor for press releases and link articles (docs/PR-EDITOR-PLAN.md). One component, used by Monthly PR and the placement
// kit screen. It loads lazily (RichEditorLazy): TipTap is a chunk of its own, never part of the main bundle.
//
// What it hands back is always sanitized (src/lib/html/sanitize.ts), so a host can store it as it is.
import * as React from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { Bold, Building2, CircleHelp, Heading2, Heading3, ImagePlus, Info, Italic, Link2, List, ListOrdered, MapPin, Minus, MousePointerClick, Navigation, Phone, Quote, MessageSquareQuote, Redo2, Table2, Undo2, UserRound, Youtube } from "lucide-react";
import { Note } from "@/components/ui/note";
import { aboutBlock, authorBioBlock, contactBlock, ctaBlock, embedBlock, faqBlock, napBlock, pullQuoteBlock } from "@/lib/html/blocks";
import { safeLinkUrl, sanitizeHtml } from "@/lib/html/sanitize";
import type { FileRef } from "@/lib/placement/types";
import { cn } from "@/lib/utils";
import { EDITOR_EXTENSIONS } from "./extensions";
import { CtaPanel, EmbedPanel, FaqPanel, ImagePanel, LinkPanel, QuotePanel, TablePanel, type EmbedPanelKind, type LinkValues, type PictureValues } from "./Panels";
import type { EditorChange, EditorContext } from "./types";

type Panel = null | "link" | "image" | EmbedPanelKind | "quote" | "faq" | "cta" | "table";

export interface RichEditorProps {
  /** The HTML to open with (already sanitized, or plain paragraphs). Changing it does not reload the editor: give the editor a new `key`. */
  html: string;
  onChange: (change: EditorChange) => void;
  /** False for an approved release: the text is shown, the toolbar is not. */
  editable?: boolean;
  context: EditorContext;
  /** Pictures the host already knows, so a picture inserted again keeps its file reference. */
  knownFiles?: FileRef[];
  className?: string;
  /** The editor's label for assistive technology. */
  label?: string;
}

function Tb({ label, active, disabled, onClick, children }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // The editor keeps its selection: a toolbar button must not take focus from it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4", active && "bg-accent text-foreground")}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="mx-1 hidden h-5 w-px bg-border sm:inline-block" aria-hidden />;

const isImageFile = (f: File | null | undefined): f is File => !!f && /^image\/(png|jpe?g|webp|gif)$/.test(f.type);

export default function RichEditor({ html, onChange, editable = true, context, knownFiles = [], className, label = "Body" }: RichEditorProps) {
  const [panel, setPanel] = React.useState<Panel>(null);
  const [picked, setPicked] = React.useState<File | null>(null);
  const [message, setMessage] = React.useState<{ tone: "warning" | "bad"; text: string } | null>(null);
  // The values the link and picture forms open with: what is selected or clicked in the text.
  const [linkInit, setLinkInit] = React.useState<{ values: LinkValues; editing: boolean }>({ values: { url: "", anchor: "", rel: "", newTab: false, anchorType: "" }, editing: false });
  const [imageInit, setImageInit] = React.useState<PictureValues | undefined>(undefined);
  const files = React.useRef<FileRef[]>([...knownFiles]);
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const ctxRef = React.useRef(context);
  ctxRef.current = context;

  const report = React.useCallback((ed: Editor, initial = false) => {
    const out = ed.isEmpty ? "" : sanitizeHtml(ed.getHTML());
    onChangeRef.current({ html: out, files: files.current, ...(initial ? { initial: true } : {}) });
  }, []);

  const editor = useEditor({
    extensions: EDITOR_EXTENSIONS,
    content: html,
    editable,
    editorProps: {
      attributes: { class: "rl-prose min-h-[16rem] px-3 py-2 outline-none", role: "textbox", "aria-multiline": "true", "aria-label": label },
      handlePaste: (_view, event) => {
        const f = [...(event.clipboardData?.files ?? [])].find(isImageFile);
        if (!f) return false;
        event.preventDefault();
        openImage(f);
        return true;
      },
      handleDrop: (_view, event) => {
        const f = [...((event as DragEvent).dataTransfer?.files ?? [])].find(isImageFile);
        if (!f) return false;
        event.preventDefault();
        openImage(f);
        return true;
      },
      // A click on a link or a picture opens its form.
      handleClickOn: (_v, _pos, node, _np, _e, direct) => {
        if (direct && node.type.name === "rlImage" && ctxRef.current) {
          setImageInit(pictureOf(node.attrs));
          setPicked(null);
          setPanel("image");
        }
        return false;
      },
    },
    onCreate: ({ editor: ed }) => report(ed, true),
    onUpdate: ({ editor: ed }) => report(ed),
  });

  React.useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  const pictureOf = (a: Record<string, unknown>): PictureValues | undefined => {
    const file = files.current.find((f) => f.sha256 === a.sha256) ?? context.library.find((l) => l.file.sha256 === a.sha256)?.file;
    if (!file) return undefined;
    return { file, sha256: String(a.sha256), alt: String(a.alt ?? ""), caption: String(a.caption ?? ""), source: String(a.source ?? ""), license: String(a.license ?? ""), size: a.size === "half" ? "half" : "full", align: a.align === "left" || a.align === "right" ? a.align : "center", featured: !!a.featured };
  };

  function openImage(f: File | null) {
    setImageInit(undefined);
    setPicked(f);
    setPanel("image");
  }

  const run = (fn: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => {
    if (!editor) return;
    fn(editor.chain().focus()).run();
  };

  // After a block that holds text (a quote, a business block, a table) the cursor must leave it: the next thing added would go inside.
  const leaveBlock = () => {
    if (!editor) return;
    const $from = editor.state.selection.$from;
    if ($from.depth < 1) return;
    const top = $from.node(1);
    if (!["blockquote", "rlBlock", "table"].includes(top.type.name)) return;
    const end = $from.after(1);
    editor.chain().insertContentAt(end, { type: "paragraph" }).focus(end + 1).run();
  };

  const insertHtml = (h: string | null, why: string) => {
    if (!h) {
      setMessage({ tone: "warning", text: why });
      return;
    }
    setMessage(null);
    leaveBlock(); // a block added while the cursor is in a quote or another block goes after it, not inside it
    run((c) => c.insertContent(h));
    leaveBlock();
    setPanel(null);
  };

  const openLink = () => {
    if (!editor) return;
    const editing = editor.isActive("link");
    if (editing) editor.chain().focus().extendMarkRange("link").run();
    const { from, to } = editor.state.selection;
    const a = editor.getAttributes("link");
    const rels = String(a.rel ?? "");
    setLinkInit({
      editing,
      values: {
        url: String(a.href ?? ""),
        anchor: editor.state.doc.textBetween(from, to, " "),
        rel: rels.includes("sponsored") ? "sponsored" : rels.includes("ugc") ? "ugc" : rels.includes("nofollow") ? "nofollow" : "",
        newTab: a.target === "_blank",
        anchorType: String(a.anchorType ?? ""),
      },
    });
    setPanel("link");
  };

  const applyLink = (v: LinkValues) => {
    if (!editor) return;
    const href = safeLinkUrl(v.url.trim());
    if (!href) return;
    const attrs = { href, rel: v.rel || null, target: v.newTab ? "_blank" : null, anchorType: v.anchorType || null, class: null };
    const { from, to } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, " ");
    if (selected && selected === v.anchor) editor.chain().focus().setMark("link", attrs).run();
    else editor.chain().focus().insertContent({ type: "text", text: v.anchor, marks: [{ type: "link", attrs }] }).run();
    setPanel(null);
  };

  const insertPicture = (p: PictureValues) => {
    if (!editor) return;
    if (!files.current.some((f) => f.sha256 === p.file.sha256)) files.current = [...files.current, p.file];
    const attrs = { sha256: p.file.sha256, alt: p.alt, caption: p.caption ?? "", source: p.source ?? "", license: p.license ?? "", size: p.size ?? "full", align: p.align ?? "center", featured: !!p.featured };
    const chain = editor.chain().focus();
    // Only one featured picture: taking the flag turns it off on the others.
    if (attrs.featured) {
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "rlImage" && node.attrs.featured && node.attrs.sha256 !== attrs.sha256) chain.command(({ tr }) => (tr.setNodeMarkup(pos, undefined, { ...node.attrs, featured: false }), true));
      });
    }
    // Editing a picture that is selected replaces it; otherwise a new one goes in at the cursor.
    const sel = editor.state.selection as unknown as { node?: { type: { name: string } } };
    if (sel.node?.type.name === "rlImage") chain.updateAttributes("rlImage", attrs).run();
    else chain.insertContent({ type: "rlImage", attrs }).run();
    setPanel(null);
    setPicked(null);
  };

  const client = context.client;
  const noName = "Add the business name in Client → Business first.";
  const inTable = !!editor?.isActive("table");

  if (!editor) return <div className="h-64 animate-pulse rounded-md border bg-muted/40" aria-hidden />;

  return (
    <div className={cn("rounded-md border bg-card", className)}>
      {editable && (
        <div className="space-y-2 border-b bg-muted/20 p-2">
          <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label="Formatting">
            <Tb label="Heading" active={editor.isActive("heading", { level: 2 })} onClick={() => run((c) => c.toggleHeading({ level: 2 }))}>
              <Heading2 />
            </Tb>
            <Tb label="Subheading" active={editor.isActive("heading", { level: 3 })} onClick={() => run((c) => c.toggleHeading({ level: 3 }))}>
              <Heading3 />
            </Tb>
            <Tb label="Bold" active={editor.isActive("bold")} onClick={() => run((c) => c.toggleBold())}>
              <Bold />
            </Tb>
            <Tb label="Italic" active={editor.isActive("italic")} onClick={() => run((c) => c.toggleItalic())}>
              <Italic />
            </Tb>
            <Sep />
            <Tb label="Bulleted list" active={editor.isActive("bulletList")} onClick={() => run((c) => c.toggleBulletList())}>
              <List />
            </Tb>
            <Tb label="Numbered list" active={editor.isActive("orderedList")} onClick={() => run((c) => c.toggleOrderedList())}>
              <ListOrdered />
            </Tb>
            <Tb label="Block quote" active={editor.isActive("blockquote") && !editor.isActive("blockquote", { pull: true })} onClick={() => run((c) => c.toggleBlockquote())}>
              <Quote />
            </Tb>
            <Tb label="Divider" onClick={() => run((c) => c.setHorizontalRule())}>
              <Minus />
            </Tb>
            <Tb label="Table" active={panel === "table"} onClick={() => setPanel(panel === "table" ? null : "table")}>
              <Table2 />
            </Tb>
            <Sep />
            <Tb label="Link" active={editor.isActive("link") || panel === "link"} onClick={openLink}>
              <Link2 /> <span className="hidden sm:inline">Link</span>
            </Tb>
            <Tb label="Picture" active={panel === "image"} onClick={() => openImage(null)}>
              <ImagePlus /> <span className="hidden sm:inline">Picture</span>
            </Tb>
            <Sep />
            <Tb label="Business Profile map" active={panel === "gbp"} onClick={() => setPanel(panel === "gbp" ? null : "gbp")}>
              <MapPin /> <span className="hidden md:inline">Map</span>
            </Tb>
            <Tb label="YouTube video" active={panel === "youtube"} onClick={() => setPanel(panel === "youtube" ? null : "youtube")}>
              <Youtube />
            </Tb>
            <Tb label="Directions to the shop" active={panel === "directions"} onClick={() => setPanel(panel === "directions" ? null : "directions")}>
              <Navigation />
            </Tb>
            <Sep />
            <Tb label="Business details block (name, address, phone, hours)" onClick={() => insertHtml(napBlock(client), noName)}>
              <Building2 /> <span className="hidden md:inline">Details</span>
            </Tb>
            <Tb label="About the business" onClick={() => insertHtml(aboutBlock(client), "The client record has no business description yet: add it in Client → Business.")}>
              <Info /> <span className="hidden md:inline">About</span>
            </Tb>
            {context.author && (
              <Tb label="About the author" onClick={() => insertHtml(authorBioBlock(context.author!.name, context.author!.bio), "This author has no bio saved yet.")}>
                <UserRound /> <span className="hidden md:inline">Author</span>
              </Tb>
            )}
            <Tb label="Media contact" onClick={() => insertHtml(contactBlock(client), "The client record has no owner, phone or email to name as the contact.")}>
              <Phone /> <span className="hidden md:inline">Contact</span>
            </Tb>
            <Tb label="Call to action button" active={panel === "cta"} onClick={() => setPanel(panel === "cta" ? null : "cta")}>
              <MousePointerClick />
            </Tb>
            <Tb label="Pull quote from the owner" active={panel === "quote"} onClick={() => setPanel(panel === "quote" ? null : "quote")}>
              <MessageSquareQuote />
            </Tb>
            <Tb label="Questions and answers" active={panel === "faq"} onClick={() => setPanel(panel === "faq" ? null : "faq")}>
              <CircleHelp />
            </Tb>
            <Sep />
            <Tb label="Undo" disabled={!editor.can().undo()} onClick={() => run((c) => c.undo())}>
              <Undo2 />
            </Tb>
            <Tb label="Redo" disabled={!editor.can().redo()} onClick={() => run((c) => c.redo())}>
              <Redo2 />
            </Tb>
          </div>
          {inTable && (
            <div className="flex flex-wrap items-center gap-1 text-xs" role="toolbar" aria-label="Table">
              <span className="text-muted-foreground">Table:</span>
              <button type="button" className="rounded px-2 py-1 hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.addRowAfter())}>
                Add row
              </button>
              <button type="button" className="rounded px-2 py-1 hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.addColumnAfter())}>
                Add column
              </button>
              <button type="button" className="rounded px-2 py-1 hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.deleteRow())}>
                Remove row
              </button>
              <button type="button" className="rounded px-2 py-1 hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.deleteColumn())}>
                Remove column
              </button>
              <button type="button" className="rounded px-2 py-1 hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.deleteTable())}>
                Remove table
              </button>
            </div>
          )}
          {message && <Note tone={message.tone}>{message.text}</Note>}
          {panel === "link" && <LinkPanel key={JSON.stringify(linkInit)} initial={linkInit.values} editing={linkInit.editing} ctx={context} onApply={applyLink} onRemove={() => (run((c) => c.extendMarkRange("link").unsetMark("link")), setPanel(null))} onClose={() => setPanel(null)} />}
          {panel === "image" && <ImagePanel key={`${imageInit?.sha256 ?? "new"}|${picked?.name ?? ""}`} picked={picked} initial={imageInit} editing={!!imageInit} ctx={context} onFile={setPicked} onInsert={insertPicture} onClose={() => (setPanel(null), setPicked(null))} />}
          {(panel === "gbp" || panel === "youtube" || panel === "directions") && (
            <EmbedPanel
              key={panel}
              kind={panel}
              ctx={context}
              onClose={() => setPanel(null)}
              onInsert={(url, title, kind) => insertHtml(embedBlock(kind, url, title, kind === "youtube" ? 340 : 360), "That address can't be embedded.")}
            />
          )}
          {panel === "quote" && <QuotePanel ctx={context} onClose={() => setPanel(null)} onInsert={(q, name, title) => insertHtml(pullQuoteBlock(q, name, title), "")} />}
          {panel === "faq" && <FaqPanel onClose={() => setPanel(null)} onInsert={(pairs) => insertHtml(faqBlock(pairs), "")} />}
          {panel === "cta" && <CtaPanel ctx={context} onClose={() => setPanel(null)} onInsert={(label, url) => insertHtml(ctaBlock(label, url), "That address can't be a link.")} />}
          {panel === "table" && (
            <TablePanel
              onClose={() => setPanel(null)}
              onInsert={(rows, cols) => {
                leaveBlock();
                run((c) => c.insertTable({ rows, cols, withHeaderRow: true }));
                setPanel(null);
              }}
            />
          )}
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}

