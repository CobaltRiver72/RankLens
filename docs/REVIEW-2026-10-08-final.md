# Final verification (47801e1, cc4dfca, 1d164c8) and the Web 2.0 host list, 2026-10-08

Most fixes verified FIXED: site plan #3, #4, #8, #9 and its minors; volumes #2, #3, #5, #7, #9, #12; and the grid
restart work (never buys twice, deadline handling, double resume is harmless, progress, migration). The remaining
items below are the last RankLens fixes before v1 is done. Each comes with a test.

## Must fix

**1. A redirect chain still gets through (site plan #1/#2 PARTIAL).** `src/lib/siteplan/plan.ts:278, :320`.
- **Repro:** A→B approved and done; a newer plan re-sends A with a changed target, or "keep"/"improve". B→D then
  shows no warning, can be approved and is copied, so A→B→D is live.
- **Why:** `incoming` only reads current cards in their current state.
- **Fix:** also fill `incoming` from the client's `redirect` work items that are not dropped (target =
  `evidenceUrls[0]`), whether or not their card is still current.
- **Also:**
  - `removedKeys` (:274) counts REJECTED removals, so a rejected B→C blocks A→B forever: only count
    pending/approved/done/verified.
  - Check `newTarget` on every card kind, not only merge/delete.

**2. A grid scan can stay "running" forever** (new, from 1d164c8). `server/gridScanner.mjs:217`, `index.mjs:904`.
- **Why:** `sweepStale` is no longer called. With no key at start-up, or all 8 resume attempts failed, the scan stays
  "running", the UI shows "Scanning…", and `weeklyDue` skips the keyword forever.
- **Fix:** retry `resume()` from the scheduler pass, and fail scans whose open tasks are more than 30 days old (keep
  the answers already saved).

**3. An empty vault read fails every resumed scan** (new). `index.mjs:904`.
- **Why:** `readProjects` turns a null (404) vault read into `[]`, so every resumed scan fails as "client is gone"
  and its paid answers are thrown away.
- **Fix:** throw on null so the retry handles it. Also mark a resumed scan busy before any manual start can buy the
  same keyword (`gridScanner.mjs:268`), and treat a missing `status_code` in `postDurable` as an error
  (`dataforseo.mjs:688`).

**4. "Stop after 2 failures" for volumes counts task rows, not passes** (new). `server/volumes.mjs:177`.
- **Why:** a client with 2+ places has a streak of 2 after one outage and stops for good.
- **Fix:** count failures per pass (group by `posted_at`).
- **Also:** "too long" rows written with `fetchedAt = now` make `due` false, so a failed rest-of-post isn't retried
  for 30 days. Don't let those rows count for `due`.

**5. Volumes by place, the rest of #6.**
- `shots.mjs:74` builds its worth map by keyword only: key it by (keyword, place).
- The MCP `keyword_volumes` output (`mcp/tools/volumes.mjs:42`) should include `place`.

**6. An LSA box with only a heading still becomes one advertiser** (`dataforseo.mjs:426`): treat it as "not listed".

## The Web 2.0 host list (from tools/web2_scan.mjs over all 41 clients, 2026-10-08)

**Add these to `WEB2_HOSTS`** in `src/lib/backlinks/web2Hosts.ts`. They are all the same spun-blog network, or free
hosts where every user gets a subdomain; the scan shows keyword-plus-number subdomains and spun post titles for
SFSC and Auto Protection Studio:

blogolize.com pages10.com blogocial.com onesmablog.com bloguetechno.com full-design.com tinyblogging.com pointblog.net tribunablog.com ampblogs.com ampedpages.com diowebhost.com canariblogs.com blogprodesign.com mybloglicious.com creacionblog.com blogkoo.com uzblog.net blog2news.com idblogz.com blogrenanda.com blogunok.com madmouseblog.com snack-blog.com suomiblog.com thenerdsblog.com worldblogged.com blazingblog.com blog-eye.com blogdigy.com blogolenta.com blogpayz.com blogpostie.com bluxeblog.com like-blogs.com tokka-blog.com ttblogs.com amoblog.com blogdosaga.com blogoscience.com blogrelation.com fitnell.com smblogsites.com theobloggers.com blogitright.com digitollblog.com fare-blog.com isblog.net izrablog.com mybjjblog.com newbigblog.com sharebyblog.com anchor-blog.com blogdon.net blogsidea.com educationalimpactblog.com eedblog.com liberty-blog.com livebloggs.com total-blog.com vblogetin.com activosblog.com alltdesign.com blog4youth.com blog5.net bloggazza.com blogsmine.com post-blogs.com articlesblogger.com bloggin-ads.com ivasdesign.com ja-blog.com mybuzzblog.com targetblogs.com tblogz.com blogars.com bloggerchest.com shotblogs.com wssblogs.com blogsvirals.com designertoblog.com thekatyblog.com bleepblogs.com blogdomago.com blogsvila.com blogtov.com aboutyoublog.com ageeksblog.com blogcudinti.com iyublog.com azzablog.com bloggadores.com pages.dev blogdemls.com bloggactivo.com verybigblog.com aioblogs.com dsiblogger.com imblogs.net qowap.com techionblog.com blogchaat.com blogdeazar.com bloggazzo.com blogscribble.com blogsuperapp.com buyoutblog.com estate-blog.com fireblogz.com mdkblog.com nizarblog.com timeblog.net tusblogos.com webbuzzfeed.com xzblogs.com epic-syndicate-link-baron-keyword.store seoexpress-master-digital-portal.store verified-digital-firm-seoexpress.store 

**Do NOT add** (not blog hosts, or tracked elsewhere):
- `marketminute.com`, `newsnetmedia.com`, `mybluehost.me`: press-release syndication copies, tracked as PR.
- `gravatar.com`, `dreamstime.com`: profile pages.
- `selfgrowth.com`: an article directory.
- `bizlistusa.com`, `businesslistus.com`, `us.com`: directories and a registry.
- `itxoft.com`, `simplywebshop.shop`, `review-link-system-link-baron.store`, `seoexpress-keyword-network.store`:
  SEO-sales spam, which the spam rules handle.

Ask the LinkMap PM to mirror the list in LinkMap's local fallback.
