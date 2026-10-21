// ---------------------------------------------------------------------------
// Client → the pinned links row, above the tabs so it shows on every tab (2026-10-19: "a pinned row where I can add the links to
// important stuff", first the Google Drive folders of GBP photos). Each link opens in a new tab; "Pin a link" adds one (name, link,
// what it is, a note); a link's menu edits or unpins it. Unpinned links are kept under "Unpinned" and can be pinned again: nothing is
// deleted. Saves straight away (no Save bar). The rules are lib/client/pinnedLinks.ts, shared with the MCP's pin_link.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ExternalLink, FileSpreadsheet, FileText, Folder, Globe, Image, Link2, MoreHorizontal, Pin, Plus, Video } from "lucide-react";
import { db, uid, type Project } from "@/lib/db";
import {
  cleanUrl,
  editLink,
  guessKind,
  KIND_LABEL,
  KINDS,
  NAME_MAX,
  NOTE_MAX,
  pinLink,
  pinnedOf,
  problemWith,
  setPinned,
  unpinnedOf,
  type PinnedLink,
  type PinnedLinkKind,
} from "@/lib/client/pinnedLinks";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fmtDateTime } from "@/lib/ui/format";
import { safeHref } from "@/lib/safeHref";

const ICON: Record<PinnedLinkKind, typeof Folder> = { folder: Folder, photos: Image, doc: FileText, sheet: FileSpreadsheet, video: Video, site: Globe, other: Link2 };
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

export function PinnedLinks({ project }: { project: Project }) {
  const links = project.pinnedLinks;
  const pinned = pinnedOf(links);
  const unpinned = unpinnedOf(links);
  const [editing, setEditing] = React.useState<PinnedLink | "new" | null>(null);
  const [showUnpinned, setShowUnpinned] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function write(next: PinnedLink[]) {
    setError(null);
    try {
      await db.project.update(project.id, { pinnedLinks: next, updatedAt: Date.now() });
    } catch {
      setError("Couldn't save. Try again.");
    }
  }
  const act = (fn: () => PinnedLink[]) => {
    try {
      void write(fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Card className="p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 inline-flex items-center gap-1.5 text-sm font-medium">
          <Pin className="h-4 w-4 text-muted-foreground" aria-hidden /> Pinned links
        </span>
        {pinned.length === 0 && <span className="text-sm text-muted-foreground">None yet: pin a Drive folder, a doc or any page you keep going back to.</span>}
        {pinned.map((l) => (
          <LinkPill key={l.id} link={l} onEdit={() => setEditing(l)} onUnpin={() => act(() => setPinned(links, l.id, false, Date.now()))} />
        ))}
        <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
          <Plus aria-hidden /> Pin a link
        </Button>
        {unpinned.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowUnpinned((v) => !v)} aria-expanded={showUnpinned}>
            Unpinned ({unpinned.length})
          </Button>
        )}
      </div>
      {error && (
        <p className="mt-2 text-xs text-bad" role="alert">
          {error}
        </p>
      )}
      {showUnpinned && unpinned.length > 0 && (
        <ul className="mt-3 divide-y rounded-lg border text-sm">
          {unpinned.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <a href={safeHref(l.url)} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:underline" title={l.url}>
                {l.name}
              </a>
              <span className="text-xs text-muted-foreground">unpinned {fmtDateTime(l.archivedAt!)}</span>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => act(() => setPinned(links, l.id, true, Date.now()))}>
                <Pin aria-hidden /> Pin again
              </Button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <LinkDialog
          link={editing === "new" ? null : editing}
          links={links}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const now = Date.now();
            const next = editing === "new" ? pinLink(links, input, uid(), now, "operator") : editLink(links, editing.id, input, now);
            await write(next);
            setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

/** One pinned link: a real link (a click opens it in a new tab), and a menu to edit or unpin it. */
function LinkPill({ link, onEdit, onUnpin }: { link: PinnedLink; onEdit: () => void; onUnpin: () => void }) {
  const Icon = ICON[link.kind] ?? Link2;
  return (
    <span className="inline-flex max-w-full items-center rounded-lg border bg-card text-sm shadow-sm">
      <a
        href={safeHref(link.url)}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-w-0 items-center gap-1.5 rounded-l-lg py-1.5 pl-2.5 pr-2 hover:bg-accent"
        title={`${link.note ? `${link.note}\n` : ""}${link.url}`}
      >
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{link.name}</span>
        <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
      </a>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="rounded-r-lg border-l px-1.5 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`More for ${link.name}`}>
            <MoreHorizontal className="h-4 w-4" aria-hidden />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-40 rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-md">
            <DropdownMenu.Item onSelect={onEdit} className="cursor-pointer rounded-md px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent">
              Edit
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={onUnpin} className="cursor-pointer rounded-md px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent">
              Unpin (kept under Unpinned)
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  );
}

function LinkDialog({
  link,
  links,
  onClose,
  onSave,
}: {
  link: PinnedLink | null;
  links: PinnedLink[] | undefined;
  onClose: () => void;
  onSave: (input: { name: string; url: string; kind: PinnedLinkKind; note: string }) => Promise<void>;
}) {
  const [name, setName] = React.useState(link?.name ?? "");
  const [url, setUrl] = React.useState(link?.url ?? "");
  // Guessed from the link until the user picks one.
  const [kind, setKind] = React.useState<PinnedLinkKind | null>(link?.kind ?? null);
  const [note, setNote] = React.useState(link?.note ?? "");
  const [tried, setTried] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const shownKind = kind ?? (cleanUrl(url) ? guessKind(cleanUrl(url)!, name) : "site");
  const problem = problemWith({ name, url, note }, links, link?.id);

  async function save() {
    setTried(true);
    if (problem) return;
    try {
      await onSave({ name, url, kind: shownKind, note });
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{link ? "Edit the link" : "Pin a link"}</DialogTitle>
          <DialogDescription>It shows at the top of this client's page and opens in a new tab. Claude can read it too.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Link" required help={url && cleanUrl(url) ? hostOf(cleanUrl(url)!) : "Paste it from the browser's address bar."}>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" autoFocus={!link} inputMode="url" />
          </Field>
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Coating photos, Oct 2026" maxLength={NAME_MAX} />
          </Field>
          <Field label="What it is">
            <Select value={shownKind} onChange={(e) => setKind(e.target.value as PinnedLinkKind)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Note" help="Optional: what's in it, or what it's for.">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={NOTE_MAX} />
          </Field>
          {((tried && problem) || failed) && (
            <p className="text-sm text-bad" role="alert">
              {failed ?? problem}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{link ? "Save" : "Pin it"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
