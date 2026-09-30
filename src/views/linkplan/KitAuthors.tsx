// A client's saved author profiles: the real people its placements are written
// as. Every placement picks from this list, so the same person always shows the
// same name and bio. Nothing is invented: a social profile needs the evidence
// that it is the person's own. Profiles are archived, never deleted.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Archive, ArchiveRestore, Pencil, Plus, UserRound } from "lucide-react";
import { db } from "@/lib/db";
import type { AuthorProfile } from "@/lib/placement/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fileUrl, saveAuthor, setAuthorArchived, uploadFile } from "./KitData";
import { CopyButton } from "./KitCopy";

type SocialDraft = { url: string; network: string; evidence: string };

export function useAuthors(projectId: string, includeArchived = false): AuthorProfile[] {
  const rows = useLiveQuery(() => db.authorProfile.where("projectId").equals(projectId).toArray(), [projectId]);
  return React.useMemo(() => (rows ?? []).filter((p) => includeArchived || !p.archived).sort((a, b) => a.name.localeCompare(b.name)), [rows, includeArchived]);
}

export function AuthorForm({ projectId, cur, onDone }: { projectId: string; cur?: AuthorProfile; onDone: (saved?: AuthorProfile) => void }) {
  const [name, setName] = React.useState(cur?.name ?? "");
  const [bio, setBio] = React.useState(cur?.bio ?? "");
  const [evidence, setEvidence] = React.useState(cur?.evidence ?? "");
  const [headshot, setHeadshot] = React.useState(cur?.headshot);
  const [socials, setSocials] = React.useState<SocialDraft[]>((cur?.socials ?? []).map((s) => ({ url: s.url, network: s.network ?? "", evidence: s.evidence })));
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const save = async () => {
    setErr(null);
    setBusy(true);
    try {
      const saved = await saveAuthor(
        { projectId, name, bio, headshot: headshot ?? null, evidence, socials: socials.filter((s) => s.url.trim()).map((s) => ({ url: s.url, network: s.network || undefined, evidence: s.evidence })) },
        cur,
      );
      onDone(saved);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border bg-card p-3 text-sm">
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Name (a real person)</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Bio (used word for word on every placement)</span>
        <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={3} className="w-full rounded-md border bg-background p-2 text-sm" />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Where this person was confirmed as the client's owner or expert</span>
        <Input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. the intake form, or the About page URL" />
      </label>
      <div className="space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Headshot</span>
        <div className="flex items-center gap-3">
          {headshot ? <img src={fileUrl(headshot)} alt="" className="h-12 w-12 rounded-full object-cover" /> : <UserRound className="h-12 w-12 text-muted-foreground" />}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Upload a headshot"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                setHeadshot(await uploadFile(f));
              } catch (x) {
                setErr(x instanceof Error ? x.message : String(x));
              }
            }}
          />
        </div>
      </div>
      <div className="space-y-2">
        <span className="text-xs font-medium text-muted-foreground">Social profiles. Each needs proof it is this person's own; never guess one.</span>
        {socials.map((s, i) => (
          <div key={i} className="grid grid-cols-1 gap-1.5 rounded-md border p-2 sm:grid-cols-[1fr_7rem_1fr_auto]">
            <Input value={s.url} onChange={(e) => setSocials(socials.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https://…" aria-label="Profile URL" />
            <Input value={s.network} onChange={(e) => setSocials(socials.map((x, j) => (j === i ? { ...x, network: e.target.value } : x)))} placeholder="linkedin" aria-label="Network" />
            <Input value={s.evidence} onChange={(e) => setSocials(socials.map((x, j) => (j === i ? { ...x, evidence: e.target.value } : x)))} placeholder="Evidence: where the client links to it" aria-label="Evidence" />
            <Button variant="outline" size="sm" onClick={() => setSocials(socials.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => setSocials([...socials, { url: "", network: "", evidence: "" }])}>
          <Plus className="h-3.5 w-3.5" /> Add a profile
        </Button>
      </div>
      {err && (
        <p role="alert" className="text-xs text-rose-700">
          {err}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !name.trim() || !bio.trim()} onClick={() => void save()}>
          Save author
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDone()}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The client's saved authors, with add, edit and archive. */
export function KitAuthors({ projectId }: { projectId: string }) {
  const authors = useAuthors(projectId, true);
  const [editing, setEditing] = React.useState<AuthorProfile | "new" | null>(null);
  return (
    <section aria-label="Author profiles" className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Author profiles</h3>
        {editing === null && (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" /> Add an author
          </Button>
        )}
      </div>
      {editing !== null && <AuthorForm projectId={projectId} cur={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
      {authors.length === 0 && editing === null && <p className="text-xs text-muted-foreground">No saved authors yet. A link can't be ordered without one: add the real person these placements are written as.</p>}
      <ul className="space-y-1.5">
        {authors.map((p) => (
          <li key={p.id} className="flex items-start gap-2 rounded-md border p-2 text-xs">
            {p.headshot ? <img src={fileUrl(p.headshot)} alt="" className="h-9 w-9 rounded-full object-cover" /> : <UserRound className="h-9 w-9 text-muted-foreground" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {p.name}
                {p.archived ? <span className="ml-1.5 text-muted-foreground">(archived)</span> : null}
              </div>
              <div className="line-clamp-2 text-muted-foreground">{p.bio}</div>
              {p.socials.length > 0 && <div className="truncate text-muted-foreground">{p.socials.map((s) => s.network || new URL(s.url).hostname).join(" · ")}</div>}
            </div>
            <CopyButton value={p.bio} label="bio" />
            <Button size="sm" variant="outline" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" aria-label={p.archived ? `Restore ${p.name}` : `Archive ${p.name}`} title={p.archived ? "Restore" : "Archive (kept, not deleted)"} onClick={() => void setAuthorArchived(p, !p.archived)}>
              {p.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
