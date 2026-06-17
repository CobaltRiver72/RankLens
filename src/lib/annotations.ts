import { db, uid, type Annotation } from "@/lib/db";

export async function addAnnotation(projectId: string, date: string, label: string, kind = "note"): Promise<void> {
  if (!date || !label.trim()) return;
  const a: Annotation = { id: uid(), projectId, date, label: label.trim(), kind };
  await db.annotation.add(a);
}

export async function removeAnnotation(id: string): Promise<void> {
  await db.annotation.delete(id);
}
