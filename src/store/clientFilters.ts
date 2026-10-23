// ---------------------------------------------------------------------------
// Which saved screen filters belong to ONE client (appState.setFilter). A filter that holds what was typed or picked for a client (a
// search, a page address, a domain, a filter on its links) is kept per client: stored as "<key>@<projectId>" and read back only for
// that client. The rest (which tab, a view switch, include spam) are the operator's preferences and follow them everywhere.
//
// Keywords' and Pages' search once carried over to the next client and silently filtered its lists; on 2026-10-15 SoFloSuds's page
// showed in 808 Shine's Backlinks → Links to a page. A new filter that holds a client's own text, URL or selection goes in this list.
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

export const PER_CLIENT_FILTERS: ReadonlySet<string> = new Set([
  "keywords", // Search Console keywords: search and preset
  "pages", // Pages: search and preset
  "backlinksPage", // Backlinks → Links to a page: the page address
  "backlinksDomains", // Backlinks → Domains: search and filters
  "backlinksSpam", // Backlinks → Spam: search and filters
  "backlinksSuggested", // Backlinks → Spam → Looks like spam: search and filters
  "backlinksLinks", // Backlinks → All links: search and filters (anchor, domain…)
]);

export const clientFilterKey = (key: string, projectId: string | null): string => (PER_CLIENT_FILTERS.has(key) && projectId ? `${key}@${projectId}` : key);
