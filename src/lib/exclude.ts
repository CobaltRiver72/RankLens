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

/**
 * Read-modify-write of one project's exclusion lists, inside one transaction.
 *
 * As a separate get() and update(), two excludes in flight together both read
 * the same list and the second write dropped the first one's URL.
 */
async function edit(id: string, next: (p: Project | undefined) => Partial<Project>) {
  await db.transaction("rw", db.project, async () => {
    const proj = await db.project.get(id);
    await db.project.update(id, { ...next(proj), updatedAt: Date.now() });
  });
}

export async function addExcludedPattern(id: string, pattern: string) {
  const p = pattern.trim().toLowerCase();
  if (!p) return;
  await edit(id, (proj) => ({ excludedPatterns: Array.from(new Set([...(proj?.excludedPatterns ?? []), p])) }));
}

export async function addExcludedPages(id: string, urls: string[]) {
  const clean = urls.map((u) => u.trim()).filter(Boolean);
  if (!clean.length) return;
  await edit(id, (proj) => ({ excludedPages: Array.from(new Set([...(proj?.excludedPages ?? []), ...clean])) }));
}

export async function removeExcludedPattern(id: string, pattern: string) {
  await edit(id, (proj) => ({ excludedPatterns: (proj?.excludedPatterns ?? []).filter((p) => p !== pattern) }));
}

export async function removeExcludedPage(id: string, url: string) {
  await edit(id, (proj) => ({ excludedPages: (proj?.excludedPages ?? []).filter((u) => u !== url) }));
}
