// The page watch (server/pageWatch.mjs, docs/DATA-PLAN.md §4), read-only:
//   page_changes   READ. What changed on a client's tracked pages (title, meta description, H1, content, schema, canonical, internal
//                  links, noindex, gone, redirect), with before → after and the day, from the weekly free reads of its target pages
//                  and top pages; and which pages are watched, with the last good read of each.
// Nothing here fetches a page: the server reads each page once a week, politely, and keeps every read.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";

async function watch(pathAndQuery) {
  const res = await authedFetch(`/api/watch/${pathAndQuery}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Page watch: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

export function registerPageWatchTools(server) {
  server.registerTool(
    "page_changes",
    {
      title: "What changed on the client's pages",
      description:
        "Read-only. Changes the page watch found on a client's tracked pages (its target pages and top pages, each read once a week, free): a title, meta description, H1, canonical or noindex difference, schema types added or removed, content growing or shrinking by 20%, internal links moving by 10%, a page gone (404 twice) or redirecting — each with before → after and the day it was seen. A change is seen within a week of being made, not on the day. The first read of a page is its baseline: no change is claimed for it. Also lists the pages watched, with the last good read of each. Never fetches anything itself.",
      inputSchema: { project: PROJECT, since: DAY.optional(), until: DAY.optional(), url: z.string().max(2000).optional().describe("Only this page."), pages: z.boolean().optional().describe("Also list the watched pages with their last good read (default false).") },
    },
    guarded(async ({ project, since, until, url, pages }) => {
      const p = await resolveProject(project);
      const from = since ? Date.parse(`${since}T00:00:00Z`) : 0;
      const to = until ? Date.parse(`${until}T23:59:59Z`) : Date.now() + 1;
      // The server answers the newest 2,000 at most (500 by default): ask for all of them, and say so when that cuts the list.
      const CAP = 2000;
      const q = `client=${encodeURIComponent(p.id)}&from=${from}&to=${to}&limit=${CAP}${url ? `&url=${encodeURIComponent(url)}` : ""}`;
      const { changes } = await watch(`changes?${q}`);
      const out = { project: projectRef(p), total: changes.length, ...(changes.length >= CAP ? { truncated: true, note: `Only the newest ${CAP} changes: narrow since/until or url for older ones.` } : {}), changes: changes.map((c) => ({ day: c.day, url: c.url, field: c.field, kind: c.kind, before: c.before, after: c.after, summary: c.summary })) };
      if (pages) {
        const list = (await watch(`pages?client=${encodeURIComponent(p.id)}`)).pages;
        out.watched = list.map((x) => ({ url: x.url, changes: x.changes, lastRead: x.attempt ? { at: new Date(x.attempt.fetchedAt).toISOString(), status: x.attempt.status, error: x.attempt.error ?? undefined } : null, lastGood: x.good ? { at: new Date(x.good.fetchedAt).toISOString(), title: x.good.title, meta: x.good.meta, h1: x.good.h1, words: x.good.words, schema: x.good.schema, canonical: x.good.canonical, internalLinks: x.good.internalLinks } : null }));
      }
      return json(out);
    }),
  );
}
