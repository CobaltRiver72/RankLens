---
name: ranklens-gsc-storage-decision
description: GSC store stays on Hostinger SQLite (decided 2026-09-28); R2 off-server backup built 2026-09-29 at the user's request
metadata:
  node_type: memory
  type: project
  originSessionId: 2118ef89-8d2c-41a2-86e8-b8c303f431cc
  modified: 2026-09-29T05:15:33.085Z
---

On 2026-09-28 the user decided to keep the lifetime GSC store on SQLite on the Hostinger server, not move it to Cloudflare. The comparison is in `docs/STORAGE-COMPARISON-2026-09-28.md`.

The plan is Cloud Startup: 100 GB disk, 4 GB memory, 20 MB/s disk throughput and 1,024 IOPS, shared by 3 websites.

**Order of work:**
1. Build the Hostinger hardening:
   - worker-thread reads;
   - paced `sqlite.backup()`;
   - incremental vacuum;
   - the 60-synthetic-site test on the real host.
2. Only after that passes: "Track all" and the lifetime backfill for every client.
3. Cloudflare R2 off-server backups: the user asked for them early and they were built on 2026-09-29 (commit b97ae4a).
   - Bucket `ranklens-backups` (Standard class), RankLens's alone. The account's other projects (setup-kit, cloudpush, nvscustoms) must never be mixed in.
   - The user must keep the monthly bill at $5/mo. The code caps the bucket at 8 GB (hard max 9.5) to stay inside R2's 10 GB free tier.
   - The user creates the bucket-scoped token and sets `RANKLENS_R2_*` in hPanel themselves.
   - Went live 2026-09-29. The first set was 94.6 MB raw, 17.5 MB in R2, and passed verify.
   - Check it at `GET /api/backup/offsite` and `POST /api/backup/offsite/verify?date=latest`. Both need a signed-in session; the user signs in themselves in the in-app browser pane.

**Why:** capacity is ample. The one serious risk was that the only copy lived on one disk, which R2 now covers.

**How to apply:**
- Don't propose moving to Cloudflare D1.
- Don't load every client's history until the Hostinger test passes.
- Pace heavy disk work: 20 MB/s is the binding limit.

Related: [[ranklens-hosted-vault-size]], [[ranklens-hostinger-deploy]].
