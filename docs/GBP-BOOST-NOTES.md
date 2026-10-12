# After a Google Business Profile change: the cloud-blog drip and the G-Stack (2026-10-12)

What Kalraj does after he changes a client's Google Business Profile (GBP), to make Google notice and trust the change sooner.
**These are notes only.** CloudPush, RankLens and LinkMap stay separate; nothing is connected.

## The order
1. **The gap:** RankLens compares the client's profile with 5 map-pack competitors per main keyword. Jev suggests what to add.
2. **The change:** Kalraj makes the change on the profile (a category, a service, attributes…) and marks the work item done in
   RankLens.
3. **The drip:** the cloud-blog drip starts in CloudPush.
4. **The stack:** the VAs build or refresh the client's G-Stack / entity stack.
5. **The check:** RankLens watches the map ranks, the map grid and the profile over the following weeks.

## The cloud-blog drip (CloudPush)
**What it is.** CloudPush has the client's cloud sites, small sites on the 17 cloud providers (Amazon S3, Azure Storage,
Firebase, DigitalOcean Spaces, Vultr, Cloudflare Pages, Netlify, GitHub Pages and others). After a GBP change, new blog posts go
out on those sites slowly. That's the "drip": a few posts a week spread over several weeks, never all on one day.

**What each post carries.**
- **The Google Map embed** of the client's own listing: its CID / Maps place URL, the business itself, not just the city.
- **The business facts,** exactly as on the GBP: name, address, phone, hours, website, the GBP link.
- **The change itself:**
  - a new category gets a post about that kind of work;
  - a new service gets a post about that service.
- **Local relevance:**
  - the city and the neighbourhoods or nearby towns the shop serves;
  - local landmarks and roads;
  - the services described the way people around there search for them;
  - an FAQ.
- **Links:** to the matching page on the client's website and to the GBP. One post per service or city, and no two posts alike.

**Why.** Every post repeats the same business facts and shows the same map listing, all tied to the change just made. That gives
Google more signals that the business is real, local, and does what its profile now says. It backs up the change instead of
leaving it on the profile alone.

**Who does it.** Claude does it through the CloudPush MCP:
- fills in the client's facts, places, services and the map listing;
- writes the pages and posts;
- sets the drip schedule.

Kalraj approves in CloudPush. Approving, recording a release and publishing stay separate steps there.

**Needed first.** The MCP grant for Claude today is read-only and covers one client (NVS Customs). It has no publication or
campaign permissions and no generation allowance. To let Claude add clients, content and pages, Kalraj widens the grant in
CloudPush: clients, content, campaign or publication permissions, and a generation allowance.

## The G-Stack / entity stack (VAs)
**What it is.** A set of Google's own properties for the client, all linked to each other and to the GBP and website, all saying
the same facts:
- Google Sites;
- Google Docs, Sheets and Slides;
- a Drive folder;
- My Maps with the listing pinned;
- Blogger;
- the YouTube channel, when there is one.

**After a profile change,** the VAs add the change to the stack: a new service or category gets its own doc and page, and the
map, facts and links stay the same everywhere.

**Who does it.** The VAs, from a checklist. Kalraj checks the result.

## What RankLens keeps
Plan, part D (not built yet): when a `gmb-*` work item is marked done, RankLens offers "Add the follow-ups". The owner clicks; it
is never automatic. That adds two Work Plan items:
- "Cloud-blog drip", for Claude;
- "G-Stack", for the VAs.

Each holds what changed. Their dates go on the client's timeline, so the monthly report and "what Google did after" can be read
against them. RankLens sends nothing to CloudPush.
