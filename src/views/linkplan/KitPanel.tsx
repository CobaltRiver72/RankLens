// The placement kit for one planned link: the article, the link, the images
// and the author, the pre-order checks, and a copy button on every field.
//
// Warnings are shown and never stop an order. Three rules are hard blocks the
// server enforces as well: the agency's name anywhere in what goes out, an
// author who isn't one of the client's saved profiles, and "disavow".

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type LinkPlanItem } from "@/lib/db";
import { pageId, runPlacementChecks, storageBlocks, type PlacementCheckInput, type PlacementCheckResult } from "@/lib/placement/checks";
import { copyBoth, copyFields, kitId, patchKit, planPressure } from "@/lib/placement/kit";
import { PLAN_ANCHOR_TYPES } from "@/lib/linkplan/model";
import { lmDecideRevision, type LmRevision } from "@/lib/linkmap/client";
import type { FileRef, KitImage, PlacementKit } from "@/lib/placement/types";
import { RichEditorLazy, type EditorChange } from "@/components/editor/RichEditorLazy";
import { useEditorContext } from "@/components/editor/useEditorContext";
import { LinksInText, PicturesInText } from "@/components/editor/ReleaseExtras";
import { CopyChecksPanel, useComparisonCopy } from "@/components/editor/CopyChecksPanel";
import { ExportBar } from "@/components/editor/ExportBar";
import { extractImages } from "@/lib/html/extract";
import { kitExtraLinks, mergeImages } from "@/lib/pr/richCopy";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { useAppState } from "@/store/appState";
import { monthLabel } from "@/lib/work/store";
import { useClassifier, useReportLinks } from "@/views/backlinks/Anchors";
import { ChecksList } from "./ChecksList";
import { LinkCosts } from "./LinkCosts";
import { PlannedPlacementField } from "./PlannedPlacementField";
import { PlanItemFields } from "./PlanItemFields";
import { LinkResults } from "./LinkResults";
import { PlacementScoreCard } from "@/components/LinkmapScore";
import { KitAuthors, AuthorForm, useAuthors } from "./KitAuthors";
import { KitCopyFields } from "./KitCopy";
import { LinkmapRevisions } from "./LinkmapRevisions";
import { advanceKit, blankKit, fileUrl, loadCheckInput, saveKit } from "./KitData";

const LEAVE = "Unsaved changes. Leave without saving?";
const cap = (t: string) => (t === "naked" ? "Naked URL" : t.charAt(0).toUpperCase() + t.slice(1));

export function KitPanel({ item, onClose }: { item: LinkPlanItem; onClose: () => void }) {
  const { registerNavGuard } = useAppState();
  // The kit's draft is not saved until Save kit: closing the sheet or leaving the page asks first.
  const [unsaved, setUnsaved] = React.useState(false);
  React.useEffect(() => {
    if (!unsaved) return;
    return registerNavGuard(() => window.confirm(LEAVE));
  }, [unsaved, registerNavGuard]);
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (o) return;
        if (unsaved && !window.confirm(LEAVE)) return;
        onClose();
      }}
    >
      <SheetContent width="max-w-3xl" aria-describedby={undefined}>
        <div className="flex-1 overflow-y-auto p-4">
          <KitEditor item={item} onUnsaved={setUnsaved} />
          <div className="mt-6 space-y-6 border-t pt-4">
            <PlanItemFields item={item} />
            <PlannedPlacementField item={item} />
            <LinkCosts item={item} />
            <PlacementScoreCard projectId={item.projectId} itemId={item.id} live={item.status === "live" || item.status === "verified"} />
            <LinkResults item={item} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

const NONE = "";

/** The stored pictures that are not in the article's text. */
function extrasOf(kit: PlacementKit | undefined): KitImage[] {
  if (!kit) return [];
  const inText = new Set(extractImages(kit.copyHtml).map((i) => i.sha256));
  return kit.images.filter((i) => !inText.has(i.file.sha256));
}

function KitEditor({ item, onUnsaved }: { item: LinkPlanItem; onUnsaved: (unsaved: boolean) => void }) {
  const stored = useLiveQuery(() => db.placementKit.get(kitId(item.id)), [item.id]);
  // Tracking first: a NEW kit is not saved before the client's tracking is ready (a kit already saved can still be edited).
  const tracking = useTrackingLock(item.projectId);
  const loaded = stored !== undefined || false;
  const authors = useAuthors(item.projectId);
  const [addingAuthor, setAddingAuthor] = React.useState(false);

  // The draft: what is on screen, before it is saved.
  const [title, setTitle] = React.useState("");
  const [html, setHtml] = React.useState("");
  // The editor opens with `seedHtml` and reports back; `baseline` is that html as the editor first wrote it (it may tidy what was stored),
  // so an untouched kit is never "unsaved". A new `editorKey` reloads the editor (LinkMap's revision replaces the article).
  const [seedHtml, setSeedHtml] = React.useState("");
  const [baseline, setBaseline] = React.useState<string | null>(null);
  const [editorKey, setEditorKey] = React.useState(0);
  const [editorFiles, setEditorFiles] = React.useState<FileRef[]>([]);
  const [metaTitle, setMetaTitle] = React.useState("");
  const [metaDescription, setMetaDescription] = React.useState("");
  const [wordTarget, setWordTarget] = React.useState("");
  const ctx = useEditorContext(item.projectId);
  const [anchor, setAnchor] = React.useState(item.anchorText ?? "");
  const [target, setTarget] = React.useState(item.targetPage);
  const [authorId, setAuthorId] = React.useState(NONE);
  const [byline, setByline] = React.useState("");
  // Pictures stored on the kit that are not in the article's text (added by hand or by Claude): listed apart, editable.
  const [extras, setExtras] = React.useState<KitImage[]>([]);
  const [anchorType, setAnchorType] = React.useState<string>(item.anchorType);
  const [msg, setMsg] = React.useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const seeded = React.useRef<string | null>(null);

  // Load the stored kit into the draft once per kit (not on each live update, which would wipe typing).
  React.useEffect(() => {
    if (stored === undefined && !loaded) return;
    const key = stored?.id ?? "new";
    if (seeded.current === key) return;
    seeded.current = key;
    setTitle(stored?.title ?? "");
    setHtml(stored?.copyHtml ?? "");
    setSeedHtml(stored?.copyHtml ?? "");
    setBaseline(null);
    setMetaTitle(stored?.metaTitle ?? "");
    setMetaDescription(stored?.metaDescription ?? "");
    setWordTarget(stored?.wordCountTarget ? String(stored.wordCountTarget) : "");
    setAnchor(stored?.link.anchorText ?? item.anchorText ?? "");
    setTarget(stored?.link.targetUrl ?? item.targetPage);
    setAuthorId(stored?.authorProfileId ?? NONE);
    setByline(stored?.byline ?? "");
    setExtras(extrasOf(stored));
    // A kit can carry its own anchor type; save must not overwrite it with the plan's.
    setAnchorType(stored?.link.anchorType ?? item.anchorType);
  }, [stored, loaded, item.anchorText, item.targetPage, item.anchorType]);

  const locked = stored?.status === "sent";

  // The kit's pictures: those in the text (their files from the editor or the stored kit) and the extras listed apart.
  const finalImages = React.useMemo(() => mergeImages(html, extras, [...(stored?.images ?? []).map((i) => i.file), ...editorFiles], ""), [html, extras, stored, editorFiles]);
  const extraLinks = React.useMemo(() => kitExtraLinks(html, target, stored?.extraLinks ?? [], stored?.copyHtml ?? ""), [html, target, stored]);
  const wordCountTarget = Number(wordTarget) > 0 ? Number(wordTarget) : null;
  const comparison = useComparisonCopy(item.projectId, { kind: "article", id: kitId(item.id) });

  // The draft as a kit, for the live checks.
  const draft = React.useMemo<PlacementKit>(() => {
    const base = stored ?? blankKit(item);
    const { copyHtml, copyText } = copyBoth(html, undefined);
    try {
      return { ...patchKit({ ...base, status: "draft" }, { title, copyHtml: html, anchorText: anchor, anchorType, targetUrl: target, images: finalImages, extraLinks, authorProfileId: authorId || null, byline: byline || null, metaTitle: metaTitle || null, metaDescription: metaDescription || null, wordCountTarget }, base.updatedAt, "operator"), copyHtml, copyText, updatedAt: base.updatedAt };
    } catch {
      return base;
    }
  }, [stored, item, title, html, anchor, anchorType, target, finalImages, extraLinks, authorId, byline, metaTitle, metaDescription, wordCountTarget]);

  // Backlink picture of the target page, for the exact-match rule.
  const links = useReportLinks(item.projectId);
  const { classify, ready } = useClassifier(item.projectId);
  const otherItems = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const anchors = React.useMemo(() => {
    if (!links || !ready || !otherItems) return undefined;
    const key = pageId(target);
    const hostKey = (k: string) => pageId(k).split("/")[0];
    const current = links.filter((l) => !l.quarantined && l.linkLive !== "lost" && pageId(l.targetUrlKey ?? l.targetDisplayUrl ?? "") === key);
    const referring = new Set(current.map((l) => hostKey(l.sourceDomainKey)));
    const exactLinks = current.filter((l) => classify(l.anchor) === "exact");
    const referringExact = new Set(exactLinks.map((l) => hostKey(l.sourceDomainKey)));
    const exactFirstSeenThisMonth = new Set(exactLinks.filter((l) => String(l.firstSeen ?? "").slice(0, 7) === item.month).map((l) => pageId(l.displayUrl || l.sourceUrlKey)));
    const imported = new Set(current.map((l) => pageId(l.displayUrl || l.sourceUrlKey)));
    return { referringDomains: referring.size, exactDomains: referringExact.size, ...planPressure(otherItems, { ...item, targetPage: target }, { imported, referring, referringExact, exactFirstSeenThisMonth }) };
  }, [links, ready, otherItems, classify, target, item]);

  // Everything else the checks read comes from tables; reloaded as the draft or the vault changes.
  const [ctxInput, setCtxInput] = React.useState<Omit<PlacementCheckInput, "anchors"> | null>(null);
  const ctxKey = `${item.id}|${authors.length}|${authors.map((a) => a.id).join(",")}`;
  React.useEffect(() => {
    let live = true;
    void loadCheckInput(item.projectId, { ...item, targetPage: item.targetPage }, draft).then((c) => live && setCtxInput(c));
    return () => {
      live = false;
    };
    // The draft's text feeds the footprint check below; only the table data is reloaded here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctxKey, item.projectId, item.id, stored?.updatedAt]);

  const result = React.useMemo<PlacementCheckResult | null>(() => (ctxInput ? runPlacementChecks({ ...ctxInput, kit: draft, anchors }) : null), [ctxInput, draft, anchors]);
  const profile = authors.find((a) => a.id === authorId) ?? null;

  const ctxFor = React.useCallback(async (kit: PlacementKit): Promise<PlacementCheckInput> => ({ ...(await loadCheckInput(item.projectId, item, kit)), kit, anchors }), [item, anchors]);

  const save = async () => {
    setMsg(null);
    const patch = { title, copyHtml: html, anchorText: anchor, anchorType, targetUrl: target, images: finalImages, extraLinks, authorProfileId: authorId || null, byline: byline || null, metaTitle: metaTitle || null, metaDescription: metaDescription || null, wordCountTarget };
    try {
      const out = await saveKit(
        stored,
        { projectId: item.projectId, linkPlanItemId: item.id, title, copyHtml: html, anchorText: anchor, anchorType, targetUrl: target, authorProfileId: authorId || undefined, byline: byline || undefined, images: finalImages, extraLinks, metaTitle: metaTitle || undefined, metaDescription: metaDescription || undefined, wordCountTarget: wordCountTarget ?? undefined },
        patch,
        ctxFor,
      );
      if (out.kit) setExtras(extrasOf(out.kit));
      setMsg(out.refused ? { tone: "bad", text: `Not saved: ${out.refused.join(" ")}` } : { tone: "ok", text: "Saved, with the checks." });
    } catch (e) {
      // A rejected image (too large, store full, no network) must be seen, not swallowed.
      setMsg({ tone: "bad", text: `Not saved: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  // LinkMap's edit of the article (contract §15.3): saved like any edit, with the kit's checks; the draft on screen follows it.
  const applyRevision = async (rev: LmRevision, nextHtml: string): Promise<string | null> => {
    const nextTitle = rev.title.trim() || title;
    const nextAnchor = rev.anchor?.trim() || anchor;
    const out = await saveKit(
      stored,
      { projectId: item.projectId, linkPlanItemId: item.id, title: nextTitle, copyHtml: nextHtml, anchorText: nextAnchor, anchorType, targetUrl: target, authorProfileId: authorId || undefined, byline: byline || undefined, images: finalImages },
      { title: nextTitle, copyHtml: nextHtml, anchorText: nextAnchor, anchorType, targetUrl: target, images: finalImages, authorProfileId: authorId || null, byline: byline || null },
      ctxFor,
    );
    if (out.refused) return `Not used: ${out.refused.join(" ")}`;
    if (out.kit) setExtras(extrasOf(out.kit));
    setTitle(nextTitle);
    // The article on screen is the revision: the editor reloads with it.
    setHtml(nextHtml);
    setSeedHtml(nextHtml);
    setBaseline(null);
    setEditorKey((k) => k + 1);
    setAnchor(nextAnchor);
    // What it replaced stays in the revision's history on the server.
    await lmDecideRevision(item.projectId, rev.id, "accepted", { title: stored?.title ?? "", text: stored?.copyText ?? "" });
    return null;
  };

  const advance = async (status: "ready" | "sent") => {
    setMsg(null);
    if (!stored) return setMsg({ tone: "bad", text: "Save the kit first." });
    try {
      const out = await advanceKit(stored, status, ctxFor);
      setMsg(out.refused ? { tone: "bad", text: `Can't mark it ${status}: ${out.refused.join(" ")}` } : { tone: "ok", text: status === "sent" ? "Marked sent. What was sent is now a record." : "Marked ready." });
    } catch (e) {
      setMsg({ tone: "bad", text: `Can't mark it ${status}: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  const fields = React.useMemo(() => copyFields(draft, profile), [draft, profile]);
  const copyDirty = baseline !== null && html !== baseline;
  const dirty = !stored || copyDirty || JSON.stringify([stored.title, stored.link.anchorText, stored.link.targetUrl, stored.authorProfileId ?? "", stored.byline ?? "", stored.metaTitle ?? "", stored.metaDescription ?? "", stored.wordCountTarget ?? null, extrasOf(stored)]) !== JSON.stringify([title, anchor, target, authorId, byline, metaTitle, metaDescription, wordCountTarget, extras]);
  const cantSave = !title.trim() || !html.trim() || !anchor.trim() || (result ? storageBlocks(result).length > 0 : true) || locked;
  const noAlt = finalImages.some((i) => !i.alt.trim());
  // A stored kit is unsaved when it differs from what is stored; a new one only once something has been typed.
  const unsaved = stored ? dirty : !!(title.trim() || html.trim() || byline.trim() || authorId || finalImages.length);
  React.useEffect(() => {
    onUnsaved(unsaved);
    return () => onUnsaved(false);
  }, [unsaved, onUnsaved]);
  // Why Save is off, in words beside it (a disabled button's title does not show).
  const hint = locked
    ? "This kit was sent, so it can't change."
    : !title.trim()
      ? "Add a title to save."
      : !html.trim()
        ? "Add the article to save."
        : !anchor.trim()
          ? "Add the anchor text to save."
          : noAlt
            ? "Every image needs alt text."
            : result && storageBlocks(result).length > 0
              ? "A check blocks saving: see Before you order."
              : null;

  return (
    <div className="space-y-6 text-sm">
      <header className="pr-8">
        <h2 className="text-base font-semibold tracking-tight">Placement kit</h2>
        <p className="text-xs text-muted-foreground">
          {item.vendorDomain ?? "No vendor yet"} → {item.targetPage.replace(/^https?:\/\//, "")} · {monthLabel(item.month)}
          {stored ? ` · ${cap(stored.status)}` : " · Not started"}
        </p>
        {locked && (
          <Note tone="warning" className="mt-2">
            This kit was sent. What was sent is a record and can't be edited; make a new kit for a changed version.
          </Note>
        )}
      </header>

      <LinkmapRevisions projectId={item.projectId} itemId={item.id} targetUrl={target} currentAnchor={anchor} currentWords={draft.wordCount} locked={locked} onUse={applyRevision} />

      <div className="space-y-3">
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={locked} />
        </Field>
        <Field label="Article" help="Write it here. Links, pictures, the Business Profile map and the business details go in with the toolbar.">
          {ctx && (stored !== undefined || loaded) ? (
            <RichEditorLazy
              key={`${stored?.id ?? "new"}|${editorKey}`}
              html={seedHtml}
              onChange={(c: EditorChange) => {
                if (c.initial) setBaseline(c.html);
                setHtml(c.html);
                setEditorFiles(c.files);
              }}
              editable={!locked}
              context={{ ...ctx, author: profile ? { name: profile.name, bio: profile.bio } : undefined }}
              knownFiles={(stored?.images ?? []).map((i) => i.file)}
              label="Article"
            />
          ) : (
            <div className="h-64 animate-pulse rounded-md border bg-muted/40" />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Anchor type">
            <Select value={anchorType} onChange={(e) => setAnchorType(e.target.value)} disabled={locked} className="w-full">
              {PLAN_ANCHOR_TYPES.map((t) => (
                <option key={t} value={t}>
                  {cap(t)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Anchor text">
            <Input value={anchor} onChange={(e) => setAnchor(e.target.value)} disabled={locked} />
          </Field>
          <Field label="Target URL">
            <Input value={target} onChange={(e) => setTarget(e.target.value)} disabled={locked} />
          </Field>
        </div>
        {draft.link.paragraph != null ? (
          <p className="text-xs text-muted-foreground">
            The link is in paragraph {draft.link.paragraph}: “{draft.link.sentence}” · {draft.link.rel ?? "followed"} · {draft.wordCount} words
            {draft.wordCountTarget ? ` of ${draft.wordCountTarget} asked for` : ""}
          </p>
        ) : (
          html.trim() && (
            <p className="text-xs text-warning">
              The main link to {target.replace(/^https?:\/\//, "") || "the target"} is not in the text yet: select the anchor words and use the Link button · {draft.wordCount} words
            </p>
          )
        )}
      </div>

      <Section title="Author">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Author" help="Pick one of the client's saved profiles.">
            <Select value={authorId} onChange={(e) => setAuthorId(e.target.value)} disabled={locked} className="w-full">
              <option value={NONE}>— pick an author —</option>
              {authors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Byline" help="Only if it differs from the profile's name.">
            <Input value={byline} onChange={(e) => setByline(e.target.value)} placeholder={profile?.name ?? ""} disabled={locked} />
          </Field>
        </div>
        {profile && <p className="text-xs text-muted-foreground">Bio used on every placement: {profile.bio}</p>}
        {authors.length === 0 && !addingAuthor && <Note tone="warning">This client has no saved author yet. Add the real person below; a link can't be ordered without one.</Note>}
        {addingAuthor ? (
          <AuthorForm
            projectId={item.projectId}
            onDone={(saved) => {
              setAddingAuthor(false);
              if (saved) setAuthorId(saved.id);
            }}
          />
        ) : (
          <Button size="sm" variant="outline" onClick={() => setAddingAuthor(true)}>
            Add an author
          </Button>
        )}
      </Section>

      <Section title="Guest post details">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Meta title" help={`${metaTitle.length} characters; about 60 shows in full on Google.`}>
            <Input value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} disabled={locked} />
          </Field>
          <Field label="Words asked for" help="The length the vendor wants. Optional.">
            <Input type="number" min={0} value={wordTarget} onChange={(e) => setWordTarget(e.target.value)} disabled={locked} className="w-32" />
          </Field>
        </div>
        <Field label="Meta description" help={`${metaDescription.length} characters; about 155 shows in full on Google.`}>
          <Textarea value={metaDescription} onChange={(e) => setMetaDescription(e.target.value)} rows={2} disabled={locked} />
        </Field>
      </Section>

      <Section title="Links and pictures">
        <LinksInText html={html} />
        <PicturesInText html={html} files={[...(stored?.images ?? []).map((i) => i.file), ...editorFiles]} />
        {extras.map((im, i) => (
          <div key={im.file.sha256 + i} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[4rem_1fr_auto]">
            {im.file.contentType.startsWith("image/") ? <img src={fileUrl(im.file)} alt="" className="h-16 w-16 rounded-md object-cover" /> : <div className="h-16 w-16" />}
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Saved with the kit, not in the text.</p>
              <Input value={im.alt} onChange={(e) => setExtras(extras.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} placeholder="Alt text (required)" aria-label="Alt text" disabled={locked} />
              <Input value={im.caption ?? ""} onChange={(e) => setExtras(extras.map((x, j) => (j === i ? { ...x, caption: e.target.value || undefined } : x)))} placeholder="Caption" aria-label="Caption" disabled={locked} />
            </div>
            <Button size="sm" variant="outline" disabled={locked} onClick={() => setExtras(extras.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </div>
        ))}
        {noAlt && <Note tone="warning">Every picture needs alt text.</Note>}
      </Section>

      {ctx && (
        <Section title="Copy checks and export">
          <CopyChecksPanel projectId={item.projectId} ctx={ctx} input={{ kind: "article", html, images: finalImages, mainTarget: target, wordTarget: wordCountTarget ?? undefined, others: comparison }} />
          <ExportBar piece={{ title, bodyHtml: html, author: profile ? { name: profile.name, bio: profile.bio } : undefined }} files={[...(stored?.images ?? []).map((i) => i.file), ...editorFiles]} name={title} />
        </Section>
      )}

      {result ? <ChecksList result={result} stale={dirty} /> : <p className="text-xs text-muted-foreground">Checking…</p>}

      {/* The form's one Save bar: it stays at the foot of the sheet while the form is long. */}
      <div className="sticky bottom-0 z-10 -mx-4 space-y-2 border-t bg-card p-3">
        {msg && <Note tone={msg.tone === "ok" ? "good" : "bad"}>{msg.text}</Note>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{[unsaved ? "Unsaved changes" : null, hint].filter(Boolean).join(" · ")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={!stored || dirty || stored.status !== "draft" || !result?.canOrder} onClick={() => void advance("ready")}>
              Mark ready
            </Button>
            <ConfirmCost label="Mark sent" variant="outline" disabled={!stored || dirty || stored.status === "sent" || stored.status === "draft" || !result?.canOrder} onConfirm={() => advance("sent")} />
            <Button disabled={cantSave || noAlt || (tracking.locked && !stored)} title={tracking.locked && !stored ? "Tracking isn't ready for this client yet: finish its setup first (Client → Setup)." : undefined} onClick={() => void save()}>
              Save kit
            </Button>
          </div>
        </div>
      </div>

      <KitCopyFields fields={fields} />
      <KitAuthors projectId={item.projectId} />
    </div>
  );
}
