import { db, uid, type Annotation } from "@/lib/db";
import { changeLabel, parseKeywords, type LoggedChange } from "@/lib/timeline/changeKinds";

export async function addAnnotation(projectId: string, date: string, label: string, kind = "note"): Promise<void> {
  if (!date || !label.trim()) return;
  const a: Annotation = { id: uid(), projectId, date, label: label.trim(), kind };
  await db.annotation.add(a);
}

export async function removeAnnotation(id: string): Promise<void> {
  await db.annotation.delete(id);
}

/** A change logged by hand: what changed, the page, the keywords it was for and a note. Written to the existing annotation table. */
export async function logChange(projectId: string, c: LoggedChange): Promise<Annotation> {
  const kw = parseKeywords(c.keywords ?? []);
  const a: Annotation = {
    id: uid(),
    projectId,
    date: c.date,
    kind: c.kind,
    label: changeLabel(c),
    ...(c.url?.trim() ? { url: c.url.trim() } : {}),
    ...(kw.length ? { keywords: kw } : {}),
    ...(c.note?.trim() ? { note: c.note.trim().slice(0, 1000) } : {}),
    source: "log-a-change",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await db.annotation.add(a);
  return a;
}
