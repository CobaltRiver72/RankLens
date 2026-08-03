# Link Vault — every account / profile / link a client site should have

The **master checklist** of link and account assets, split into a pre-launch
baseline and an optional expansion list.

Two homes, on purpose:

| Where | What lives there | Why |
|---|---|---|
| **RankLens → Backlinks → Sources** (Source Library) | every item that is a real **linkable domain** | it gap-matches against imported Ahrefs / GSC / Semrush / Mangools data, so each row shows **Present ✓** or **Missing** per client, and links straight to the client's live listing |
| **This file** | the same list **plus** items that can never produce a backlink (ads accounts, the client's own site, internal practice lists) | keeps the pre-launch checklist complete in one readable place without polluting the gap analysis |

Source Library entries carry a priority: **Must-have** (pre-launch baseline) ·
Core · Recommended · Optional. Missing must-have/core items sort to the top of
the Sources tab and drive the "missing" alert.

---

## 1. Must-have — do not launch without these

| Asset | Tracked in Source Library? | Notes |
|---|---|---|
| **Facebook Page** | ✅ `facebook.com` | The Page is the linkable asset. |
| **Facebook Ads Account** | ❌ checklist only | Meta Business Suite. Produces no backlink. |
| **Instagram Page** | ✅ `instagram.com` | |
| **Reddit Page** | ✅ `reddit.com` | |
| **YouTube** | ✅ `youtube.com` | |
| **Squarespace** | ✅ `squarespace.com` | Website platform account — listed for completeness; it won't match a backlink, so it reads "Missing". |
| **Your Website** | ❌ checklist only | The client's own domain — it's the *target*, not a referring domain. |

## 2. Optional — expansion list

| Asset | Tracked in Source Library? | Notes |
|---|---|---|
| **TikTok** (Page + Ads Account) | ✅ `tiktok.com` | One entry covers both; the ads account emits no link. |
| **LinkedIn** (Company / Profile / Public Figure) | ✅ `linkedin.com` | All three page types share one domain → one row. |
| **Instagram** | ✅ (already must-have above) | |
| **Twitter / X** | ✅ `x.com` (alias `twitter.com`) | |
| **Quora** | ✅ `quora.com` | |
| **Snapchat** | ✅ `snapchat.com` | |
| **Pinterest** | ✅ `pinterest.com` | |
| **Twitch** | ✅ `twitch.tv` | |
| **Discord** | ✅ `discord.com` | |
| **Alignable** | ✅ `alignable.com` | Small-business network; local relevance. |
| **Vimeo** | ✅ `vimeo.com` | |
| **Flickr** | ✅ `flickr.com` | |
| **Inside.com** | ✅ `inside.com` | |
| **Medium.com** | ✅ `medium.com` | |
| **Scoop.it** | ✅ `scoop.it` | |
| **Diigo** | ✅ `diigo.com` | |
| **Penzu.com** | ✅ `penzu.com` | |
| **Mixcloud.com** | ✅ `mixcloud.com` | |
| **Evernote.com** | ✅ `evernote.com` | |
| **About.me** | ✅ `about.me` | |
| **Practice Lists** | ❓ needs definition | Not a domain — clarify what this refers to and it can be added properly. |

---

## Why some items aren't in the Source Library

The Sources tab answers one question: *"does this client have a link from this
domain?"* — matched by registrable domain against imported backlink data. Items
that cannot produce a referring link (an ads account, the client's own website)
would sit there permanently marked **Missing**, which is noise rather than
signal. They live in this file instead.

Also note: multiple assets on one domain (Facebook Page + Facebook Ads;
LinkedIn Company + Profile + Public Figure; TikTok Page + TikTok Ads) collapse
to a **single** Source Library row, because backlinks are matched per
registrable domain — one domain can only be present or missing once. The
sub-assets are enumerated in the tables above.

## Editing the list

- **In the app:** Backlinks → Sources → *Manage library* — add/edit/archive any
  entry, set its priority, add aliases. Changes are stored in the local vault
  (`data/ranklens-vault.json`) and therefore shared across every browser that
  opens the app.
- **In code (the seed):** `src/lib/backlinks/sourceSeed.ts` — the curated
  starter set new installs load. Keep this file and the tables above in sync.
