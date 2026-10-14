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
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { fileUrl, saveAuthor, setAuthorArchived, uploadFile } from "./KitData";
import { CopyButton } from "./KitCopy";

type SocialDraft = { url: string; network: string; evidence: string };

/** A profile's network name, or its address's host; a URL typed without https:// is shown as typed, never an error. */
function networkOf(s: { network?: string; url: string }): string {
  if (s.network) return s.network;
  try {
    return new URL(s.url).hostname;
  } catch {
    return s.url;
  }
}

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
  const fileRef = React.useRef<HTMLInputElement>(null);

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
      setErr(`The author wasn't saved (${e instanceof Error ? e.message : String(e)}). Check the fields and try again.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3 p-4 text-sm">
      <Field label="Name" help="A real person.">
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Bio" help="Used word for word on every placement.">
        <Textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={3} />
      </Field>
      <Field label="Where this person was confirmed as the client's owner or expert">
        <Input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. the intake form, or the About page URL" />
      </Field>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Headshot</p>
        <div className="flex items-center gap-3">
          {headshot ? <img src={fileUrl(headshot)} alt="" className="h-12 w-12 rounded-full object-cover" /> : <UserRound className="h-12 w-12 text-muted-foreground" aria-hidden />}
          <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
            {headshot ? "Replace the headshot" : "Upload a headshot"}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Upload a headshot"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                setHeadshot(await uploadFile(f));
              } catch (x) {
                setErr(`The headshot wasn't stored (${x instanceof Error ? x.message : String(x)}). Try a smaller picture.`);
              }
            }}
          />
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Social profiles</p>
        <p className="text-xs text-muted-foreground">Each needs proof it is this person's own; never guess one.</p>
        {socials.map((s, i) => (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_7rem_1fr_auto]">
            <Input value={s.url} onChange={(e) => setSocials(socials.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https://…" aria-label="Profile URL" />
            <Input value={s.network} onChange={(e) => setSocials(socials.map((x, j) => (j === i ? { ...x, network: e.target.value } : x)))} placeholder="linkedin" aria-label="Network" />
            <Input value={s.evidence} onChange={(e) => setSocials(socials.map((x, j) => (j === i ? { ...x, evidence: e.target.value } : x)))} placeholder="Evidence: where the client links to it" aria-label="Evidence" />
            <Button variant="outline" size="sm" onClick={() => setSocials(socials.filter((_, j) => j !== i))}>
              Remove
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => setSocials([...socials, { url: "", network: "", evidence: "" }])}>
          <Plus aria-hidden /> Add a profile
        </Button>
      </div>
      {err && <Note tone="bad">{err}</Note>}
      <div className="flex items-center justify-end gap-2 border-t pt-3">
        <Button variant="ghost" onClick={() => onDone()}>
          Cancel
        </Button>
        <Button disabled={busy || !name.trim() || !bio.trim()} onClick={() => void save()}>
          Save author
        </Button>
      </div>
    </Card>
  );
}

/** The client's saved authors, with add, edit and archive. */
export function KitAuthors({ projectId }: { projectId: string }) {
  const authors = useAuthors(projectId, true);
  const [editing, setEditing] = React.useState<AuthorProfile | "new" | null>(null);
  return (
    <Section
      title="Author profiles"
      actions={
        editing === null && (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus aria-hidden /> Add an author
          </Button>
        )
      }
    >
      {editing !== null && <AuthorForm projectId={projectId} cur={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
      {authors.length === 0 && editing === null && <p className="text-xs text-muted-foreground">No saved authors yet. A link can't be ordered without one: add the real person these placements are written as.</p>}
      {authors.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {authors.map((p) => (
            <li key={p.id} className="flex items-start gap-3 p-3 text-sm">
              {p.headshot ? <img src={fileUrl(p.headshot)} alt="" className="h-9 w-9 rounded-full object-cover" /> : <UserRound className="h-9 w-9 text-muted-foreground" aria-hidden />}
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {p.name}
                  {p.archived ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(archived)</span> : null}
                </div>
                <div className="line-clamp-2 text-xs text-muted-foreground">{p.bio}</div>
                {p.socials.length > 0 && <div className="truncate text-xs text-muted-foreground">{p.socials.map(networkOf).join(" · ")}</div>}
              </div>
              <CopyButton value={p.bio} label="bio" />
              <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} title="Edit" onClick={() => setEditing(p)}>
                <Pencil aria-hidden />
              </Button>
              <Button size="icon" variant="ghost" aria-label={p.archived ? `Restore ${p.name}` : `Archive ${p.name}`} title={p.archived ? "Restore" : "Archive (kept, not deleted)"} onClick={() => void setAuthorArchived(p, !p.archived)}>
                {p.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
