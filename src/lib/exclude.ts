import { db, type Project } from "@/lib/db";

export interface Excluder {
  isExcluded: (url: string) => boolean;
  patterns: string[];
  pages: string[];
  active: boolean;
}

/** Build a matcher for a project's excluded URLs + substring patterns. */
export function makeExcluder(project?: Partial<Project>): Excluder {
  const patterns = (project?.excludedPatterns ?? []).map((p) => p.toLowerCase()).filter(Boolean);
  const pages = (project?.excludedPages ?? []).map((u) => u.toLowerCase());
  const pageSet = new Set(pages);
  const isExcluded = (url: string) => {
    const u = url.toLowerCase();
    if (pageSet.has(u)) return true;
    return patterns.some((p) => u.includes(p));
  };
  return { isExcluded, patterns, pages, active: patterns.length > 0 || pages.length > 0 };
}

async function update(id: string, patch: Partial<Project>) {
  await db.project.update(id, { ...patch, updatedAt: Date.now() });
}

export async function addExcludedPattern(id: string, pattern: string) {
  const p = pattern.trim().toLowerCase();
  if (!p) return;
  const proj = await db.project.get(id);
  await update(id, { excludedPatterns: Array.from(new Set([...(proj?.excludedPatterns ?? []), p])) });
}

export async function addExcludedPages(id: string, urls: string[]) {
  const clean = urls.map((u) => u.trim()).filter(Boolean);
  if (!clean.length) return;
  const proj = await db.project.get(id);
  await update(id, { excludedPages: Array.from(new Set([...(proj?.excludedPages ?? []), ...clean])) });
}

export async function removeExcludedPattern(id: string, pattern: string) {
  const proj = await db.project.get(id);
  await update(id, { excludedPatterns: (proj?.excludedPatterns ?? []).filter((p) => p !== pattern) });
}

export async function removeExcludedPage(id: string, url: string) {
  const proj = await db.project.get(id);
  await update(id, { excludedPages: (proj?.excludedPages ?? []).filter((u) => u !== url) });
}
