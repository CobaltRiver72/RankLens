// The placement kit for one planned link: the article, the link, the images
// and the author, the pre-order checks, and a copy button on every field.
//
// Warnings are shown and never stop an order. Three rules are hard blocks the
// server enforces as well: the agency's name anywhere in what goes out, an
// author who isn't one of the client's saved profiles, and "disavow".

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ImagePlus } from "lucide-react";
import { db, type LinkPlanItem } from "@/lib/db";
import { pageId, runPlacementChecks, storageBlocks, type PlacementCheckInput, type PlacementCheckResult } from "@/lib/placement/checks";
import { copyBoth, copyFields, kitId, patchKit, planPressure } from "@/lib/placement/kit";
import { PLAN_ANCHOR_TYPES } from "@/lib/linkplan/model";
import { lmDecideRevision, type LmRevision } from "@/lib/linkmap/client";
import type { PlacementKit } from "@/lib/placement/types";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useClassifier, useReportLinks } from "@/views/backlinks/Anchors";
import { ChecksList } from "./ChecksList";
import { LinkCosts } from "./LinkCosts";
import { PlannedPlacementField } from "./PlannedPlacementField";
import { LinkResults } from "./LinkResults";
import { PlacementScoreCard } from "@/components/LinkmapScore";
import { KitAuthors, AuthorForm, useAuthors } from "./KitAuthors";
import { KitCopyFields } from "./KitCopy";
import { LinkmapRevisions } from "./LinkmapRevisions";
import { advanceKit, blankKit, fileUrl, loadCheckInput, pendingImage, saveKit, type DraftImage } from "./KitData";

export function KitPanel({ item, onClose }: { item: LinkPlanItem; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-2xl" aria-describedby={undefined}>
        <div className="flex-1 overflow-y-auto p-5">
          <KitEditor item={item} />
          <div className="mt-6 space-y-6 border-t pr-4 pt-5">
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

function KitEditor({ item }: { item: LinkPlanItem }) {
  const stored = useLiveQuery(() => db.placementKit.get(kitId(item.id)), [item.id]);
  const loaded = stored !== undefined || false;
  const authors = useAuthors(item.projectId);
  const [addingAuthor, setAddingAuthor] = React.useState(false);

  // The draft: what is on screen, before it is saved.
  const [title, setTitle] = React.useState("");
  const [html, setHtml] = React.useState("");
  const [anchor, setAnchor] = React.useState(item.anchorText ?? "");
  const [target, setTarget] = React.useState(item.targetPage);
  const [authorId, setAuthorId] = React.useState(NONE);
  const [byline, setByline] = React.useState("");
  const [images, setImages] = React.useState<DraftImage[]>([]);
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
    setAnchor(stored?.link.anchorText ?? item.anchorText ?? "");
    setTarget(stored?.link.targetUrl ?? item.targetPage);
    setAuthorId(stored?.authorProfileId ?? NONE);
    setByline(stored?.byline ?? "");
    setImages(stored?.images ?? []);
    // A kit can carry its own anchor type; save must not overwrite it with the plan's.
    setAnchorType(stored?.link.anchorType ?? item.anchorType);
  }, [stored, loaded, item.anchorText, item.targetPage, item.anchorType]);

  const locked = stored?.status === "sent";

  // The draft as a kit, for the live checks.
  const draft = React.useMemo<PlacementKit>(() => {
    const base = stored ?? blankKit(item);
    const { copyHtml, copyText } = copyBoth(html, undefined);
    try {
      return { ...patchKit({ ...base, status: "draft" }, { title, copyHtml: html, anchorText: anchor, anchorType, targetUrl: target, images: images.map(({ pending: _p, ...im }) => im), authorProfileId: authorId || null, byline: byline || null }, base.updatedAt, "operator"), copyHtml, copyText, updatedAt: base.updatedAt };
    } catch {
      return base;
    }
  }, [stored, item, title, html, anchor, anchorType, target, images, authorId, byline]);

  // Picked files are previewed from memory until the kit is saved.
  const previews = React.useMemo(() => new Map(images.filter((i) => i.pending).map((i) => [i, URL.createObjectURL(i.pending!)])), [images]);
  React.useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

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
    const patch = { title, copyHtml: html, anchorText: anchor, anchorType, targetUrl: target, images, authorProfileId: authorId || null, byline: byline || null };
    try {
      const out = await saveKit(
        stored,
        { projectId: item.projectId, linkPlanItemId: item.id, title, copyHtml: html, anchorText: anchor, anchorType, targetUrl: target, authorProfileId: authorId || undefined, byline: byline || undefined, images },
        patch,
        ctxFor,
      );
      if (out.kit) setImages(out.kit.images);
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
      { projectId: item.projectId, linkPlanItemId: item.id, title: nextTitle, copyHtml: nextHtml, anchorText: nextAnchor, anchorType, targetUrl: target, authorProfileId: authorId || undefined, byline: byline || undefined, images },
      { title: nextTitle, copyHtml: nextHtml, anchorText: nextAnchor, anchorType, targetUrl: target, images, authorProfileId: authorId || null, byline: byline || null },
      ctxFor,
    );
    if (out.refused) return `Not used: ${out.refused.join(" ")}`;
    if (out.kit) setImages(out.kit.images);
    setTitle(nextTitle);
    setHtml(nextHtml);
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
  const dirty = !stored || JSON.stringify([stored.title, stored.copyHtml, stored.link.anchorText, stored.link.targetUrl, stored.authorProfileId ?? "", stored.byline ?? "", stored.images]) !== JSON.stringify([title, draft.copyHtml, anchor, target, authorId, byline, images]);
  const cantSave = !title.trim() || !html.trim() || !anchor.trim() || (result ? storageBlocks(result).length > 0 : true) || locked;

  return (
    <div className="space-y-5 pr-4 text-sm">
      <header>
        <h2 className="text-base font-semibold">Placement kit</h2>
        <p className="text-xs text-muted-foreground">
          {item.vendorDomain ?? "No vendor yet"} → {item.targetPage.replace(/^https?:\/\//, "")} · {item.month}
          {stored ? ` · ${stored.status}` : " · not started"}
        </p>
        {locked && <p className="mt-1 text-xs text-amber-700">This kit was sent. What was sent is a record and can't be edited; make a new kit for a changed version.</p>}
      </header>

      <LinkmapRevisions projectId={item.projectId} itemId={item.id} targetUrl={target} currentAnchor={anchor} currentWords={draft.wordCount} locked={locked} onUse={applyRevision} />

      <div className="space-y-3">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Title</span>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={locked} />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Article (HTML, with the link in it)</span>
          <textarea value={html} onChange={(e) => setHtml(e.target.value)} disabled={locked} rows={10} className="w-full rounded-md border bg-background p-2 font-mono text-xs" spellCheck={false} />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Anchor type</span>
            <select value={anchorType} onChange={(e) => setAnchorType(e.target.value)} disabled={locked} className="h-9 w-full rounded-md border bg-background px-2 text-sm" aria-label="Anchor type">
              {PLAN_ANCHOR_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Anchor text</span>
            <Input value={anchor} onChange={(e) => setAnchor(e.target.value)} disabled={locked} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Target URL</span>
            <Input value={target} onChange={(e) => setTarget(e.target.value)} disabled={locked} />
          </label>
        </div>
        {draft.link.paragraph != null && (
          <p className="text-xs text-muted-foreground">
            The link is in paragraph {draft.link.paragraph}: “{draft.link.sentence}” · {draft.wordCount} words
          </p>
        )}
      </div>

      <section className="space-y-2" aria-label="Author">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Author (a saved profile)</span>
            <select value={authorId} onChange={(e) => setAuthorId(e.target.value)} disabled={locked} className="h-9 w-full rounded-md border bg-background px-2 text-sm" aria-label="Author">
              <option value={NONE}>— pick an author —</option>
              {authors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Byline (only if it differs from the profile's name)</span>
            <Input value={byline} onChange={(e) => setByline(e.target.value)} placeholder={profile?.name ?? ""} disabled={locked} />
          </label>
        </div>
        {profile && <p className="text-xs text-muted-foreground">Bio used on every placement: {profile.bio}</p>}
        {authors.length === 0 && !addingAuthor && <p className="text-xs text-amber-700">This client has no saved author yet. Add the real person below; a link can't be ordered without one.</p>}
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
      </section>

      <section className="space-y-2" aria-label="Images">
        <h3 className="text-sm font-semibold">Images</h3>
        {images.map((im, i) => (
          <div key={im.file.sha256 + i} className="grid gap-1.5 rounded-md border p-2 sm:grid-cols-[4rem_1fr_auto]">
            {im.file.contentType.startsWith("image/") ? <img src={previews.get(im) ?? fileUrl(im.file)} alt="" className="h-16 w-16 rounded object-cover" /> : <div className="h-16 w-16" />}
            <div className="space-y-1">
              <Input value={im.alt} onChange={(e) => setImages(images.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} placeholder="Alt text (required)" aria-label="Alt text" disabled={locked} />
              <Input value={im.caption ?? ""} onChange={(e) => setImages(images.map((x, j) => (j === i ? { ...x, caption: e.target.value || undefined } : x)))} placeholder="Caption" aria-label="Caption" disabled={locked} />
              <Input value={im.source ?? ""} onChange={(e) => setImages(images.map((x, j) => (j === i ? { ...x, source: e.target.value || undefined } : x)))} placeholder="Source or credit" aria-label="Source" disabled={locked} />
              <Input value={im.license ?? ""} onChange={(e) => setImages(images.map((x, j) => (j === i ? { ...x, license: e.target.value || undefined } : x)))} placeholder="Licence" aria-label="Licence" disabled={locked} />
            </div>
            <Button size="sm" variant="outline" disabled={locked} onClick={() => setImages(images.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </div>
        ))}
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-muted">
          <ImagePlus className="h-3.5 w-3.5" /> Add an image
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            disabled={locked}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setImages((cur) => [...cur, pendingImage(f)]);
            }}
          />
        </label>
        {images.some((i) => !i.alt.trim()) && <p className="text-xs text-amber-700">Every image needs alt text.</p>}
      </section>

      {result ? <ChecksList result={result} stale={dirty} /> : <p className="text-xs text-muted-foreground">Checking…</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={cantSave || images.some((i) => !i.alt.trim())} onClick={() => void save()}>
          Save kit
        </Button>
        <Button variant="outline" disabled={!stored || dirty || stored.status !== "draft" || !result?.canOrder} onClick={() => void advance("ready")}>
          Mark ready
        </Button>
        <Button variant="outline" disabled={!stored || dirty || stored.status === "sent" || stored.status === "draft" || !result?.canOrder} onClick={() => void advance("sent")}>
          Mark sent
        </Button>
        {msg && (
          <span role="status" className={msg.tone === "ok" ? "text-xs text-emerald-700" : "text-xs text-rose-700"}>
            {msg.text}
          </span>
        )}
      </div>

      <KitCopyFields fields={fields} />
      <KitAuthors projectId={item.projectId} />
    </div>
  );
}

