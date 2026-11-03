// The editor's context for one client, read from the browser database: its record (for the business blocks), its pages, its saved
// people, the pictures already stored for it, its Google listing id, and the anchor classifier (read against its keywords and brand).
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { clientCid } from "@/lib/client/listingId";
import type { FileRef } from "@/lib/placement/types";
import { useAuthors } from "@/views/linkplan/KitAuthors";
import { useClassifier } from "@/views/backlinks/Anchors";
import type { EditorContext } from "./types";

export function useEditorContext(projectId: string): EditorContext | null {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const pageRows = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const releases = useLiveQuery(() => db.prRelease.where("projectId").equals(projectId).toArray(), [projectId]);
  const kits = useLiveQuery(() => db.placementKit.where("projectId").equals(projectId).toArray(), [projectId]);
  const authors = useAuthors(projectId);
  const { classify } = useClassifier(projectId);
  return React.useMemo<EditorContext | null>(() => {
    if (!project) return null;
    const pages = (pageRows ?? [])
      .map((p) => ({ url: p.url, label: p.url.replace(/^https?:\/\//, "").replace(/\/$/, "") }))
      .sort((a, b) => a.label.localeCompare(b.label))
      .slice(0, 500);
    const seen = new Map<string, { file: FileRef; alt: string }>();
    for (const im of [...(releases ?? []).flatMap((r) => r.images ?? []), ...(kits ?? []).flatMap((k) => k.images ?? [])]) {
      if (im.file.contentType.startsWith("image/") && !seen.has(im.file.sha256)) seen.set(im.file.sha256, { file: im.file, alt: im.alt });
    }
    return {
      projectId,
      client: project,
      pages,
      authors: authors.map((a) => ({ id: a.id, name: a.name })),
      library: [...seen.values()],
      listingCid: clientCid(project),
      classify: (anchor: string) => classify(anchor),
    };
  }, [project, pageRows, releases, kits, authors, classify, projectId]);
}
