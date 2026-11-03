# PR and link-article editor — plan (2026-11-02)

Kalraj: "I can't add links, images or embed the GMB in the Monthly PR page, I can only add text. I need a real PR editor where I
can store the links, images and the GMB embed — for the monthly PR and for link articles."

## What is there today

- `PrRelease` (`src/lib/placement/types.ts`) already has `links[]` and `images: KitImage[]`, but the Monthly PR page
  (`src/views/PrReleases.tsx`) shows only plain text boxes: Headline, Body, Boilerplate and "Links: one per line url | anchor".
  No images, no embeds, no formatting, no subheadline / dateline / contact on screen.
- `PlacementKit` (link articles) already stores `copyHtml`, `copyText`, the main `link`, `extraLinks`, `images` and the author.
- Files: `/api/files` (R2 file store, `server/filesApi.mjs`), `FileRef`, MCP `upload_file`.
- Approved releases are locked (`PR_LOCKED_FIELDS`, `PR_LOCKED_STATUSES`): an edit is a new version. Keep that.

## The goal

One rich editor component, used by the Monthly PR page AND the placement kit (link article) screen. Claude (MCP) can do
everything the editor can. What is stored stays readable by everything that reads it today.

## What a PR or link article needs (the editor's toolbar and blocks)

Text
- Headings (H2, H3), paragraphs, bold, italic, bulleted and numbered lists, block quote, horizontal rule.
- A pull quote from the owner (pick the client's AuthorProfile: name and title filled in).
- A table (price lists, package comparisons).
- An FAQ block (question + answer pairs).

Links
- Insert a link on selected text: URL, anchor (the selected text), rel (dofollow / nofollow / sponsored / ugc), open in new tab.
- Pick the target from the client's own pages (site inventory / service pages), or type any URL.
- Anchor type tag (exact, partial, brand, naked URL, generic), read against the client's anchor plan (`anchor_plan_check`).
- A "links in this article" panel: every link, its anchor, target, rel, and whether the target answers (a free HEAD request).

Images
- Upload (drag and drop or paste) into the R2 file store; or pick one already uploaded for the client.
- Alt text (required), caption, credit / source, licence, size (full / half), alignment.
- A featured image for the release.

Embeds
- The client's Google Business Profile map: built from the client's listing id (`clientCid` in
  `src/lib/client/listingId.ts`, i.e. the pin's cid or the saved listing link), `https://www.google.com/maps?cid=<cid>&output=embed`.
  For a client with several locations, pick which listing.
- YouTube video (by URL), Google Maps directions to the shop.
- Only these hosts are allowed as iframes (sanitizer allow-list); the app's CSP meta tag needs `frame-src` for them.

Business blocks (filled from the client record, never typed by hand, so they match the Google listing)
- NAP block: business name, address, phone, website, hours.
- "About <client>" boilerplate (Client → Business), media contact.
- Call to action: a button-style link (book / call / get a quote).

PR-only fields on screen: headline, subheadline, dateline (city, state, date), body, boilerplate, media contact, the release's
target keyword and service / city focus.

Link-article-only fields: title, meta title and meta description (guest posts), byline + author bio (AuthorProfile), the main link
(anchor, target, the paragraph it sits in), word count target.

## Checks shown beside the editor (free, no spend)

- Word count; link count (PR distribution services usually allow 1 to 3 links: warn above the set limit).
- Every image has alt text; images not too large.
- Every link target answers; the main target is one of the client's pages.
- NAP in the text matches the client record.
- Anchor mix against the anchor plan.
- How similar it is to the client's earlier releases / articles (the shingle similarity already used for placement versions).
- The existing fact check stays required before Approve.

## Storage

- Add `bodyHtml` (sanitized HTML, the editor's source of truth) to `PrRelease`; keep `body` as the plain text made from it, so
  reports, the MCP and anything else that reads `body` keep working. `links[]` and `images[]` are kept in sync from the HTML
  (plus any added by hand). `PlacementKit.copyHtml` / `copyText` / `extraLinks` / `images` the same way.
- Sanitize on save, in the browser and on the server (one allow-list in `src/lib/`): allowed tags, `rel` values, iframe hosts.
- Add fields only. Old releases without `bodyHtml` open with their text as paragraphs.

## Export

- Copy as HTML, copy as plain text, download .html and .docx (for the distribution service or the vendor), Markdown.

## Claude (MCP)

- `create_pr_release` / `update_pr_release` and `create_placement_kit` / `update_placement_kit` accept `bodyHtml` (sanitized the
  same way) plus helpers: add a link (anchor text, url, rel), add an image (file id + alt), add the GBP embed, add the NAP block.
- `get_placement_kit` / the PR reads return `bodyHtml`, the links and images. Add fields only.
- Claude never approves or sends a release (unchanged).

## Build notes

- Editor library: TipTap (ProseMirror) or similar, as a ROOT dependency (Hostinger installs root deps only). Lazy-load the
  editor's chunk: the main bundle is already 844 kB and the Hostinger build is near its memory limit.
- The build must stay `vite build` only.
- Tests: sanitizer (allowed / stripped), HTML → text / links / images sync, old releases open, locked versions stay locked,
  MCP create/update round trip.

## Phases

A. The editor component + sanitizer + storage fields; the Monthly PR page uses it (links, images, GBP embed, NAP, quote).
B. Placement kit (link article) screen uses it; author byline, meta fields, main link.
C. MCP tools: bodyHtml and the helpers.
D. Checks panel and exports.

## Status (built on branch claude/pr-editor-8b202a)

All four phases are built; the page sections are in docs/RANKLENS-BLUEPRINT.md (Monthly PR, Link Plan → placement kit sheet).

Where the build differs from, or adds to, the plan:

- **One sanitizer**, `src/lib/html/sanitize.ts`, no dependencies and erasable TypeScript only (the server loads it from `src/`). Pictures are
  allowed from the file store only (`/api/files/<sha256>`), never an outside URL: the CSP shows nothing else. The server refuses a new or changed
  `bodyHtml` / `copyHtml` that is not already clean (`unsafe-html`, in `guards.ts`); rows that did not change are left alone.
- **CSP**: `frame-src` for google.com, maps.google.com, youtube.com and youtube-nocookie.com (`server/csp.mjs`, kept equal to the sanitizer's
  list by a test).
- **Phone and email links** stay in the HTML but are not counted in `links[]`, the link count or the extra links.
- **Link check** is a new route, `POST /api/links/check` (`server/linkCheckApi.mjs`): HEAD, then GET, public hosts only, 12 URLs a call.
  **Picture bytes** for exports come from `GET /api/files/<sha256>?raw=1` (pictures only): the browser's CSP can't read the signed R2 link.
- **MCP**: `bodyHtml` / `copyHtml` plus a `blocks` list on create and update (`mcp/tools/richBlocks.mjs`) instead of separate "add a link"
  tools: the same write path, lock, hard rules and fact-check drop. Block `image` takes the reference `upload_file` returned (or the id of a
  file already on one of the client's records).
- **Full access for Claude** (added after phase C, from Kalraj): `get_pr_release` and `get_placement_kit` return everything in one call plus an outline and the editor's checks; `update_pr_release` / `update_placement_kit` take `edits` (set_link, remove_link, set_image, remove, replace) beside `blocks`, and answer with the updated outline and checks. Ids are not stored in the HTML (that would have to survive the editor's round trip): they are the nth thing of its kind (`nap1`, `p3`, `link2`, a picture also by file id) and every answer lists them again. Locked versions refuse every edit and `get_pr_release` says to start the next version with `create_pr_release`. The classifier-based anchor check is in the reads only (a write would read the whole vault); `RANKLENS_VAULT_API_LIMIT_SCALE` (default 1) scales the vault read/patch rate limits, which the MCP round-trip test raises.
- Not built: the plan's "pick which listing" for a client with several locations is a pasted Google Maps link or id (the client record holds one
  listing id); exports do not include a distribution service's own template.
