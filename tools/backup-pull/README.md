# The third copy: RankLens's backup, pulled to this Mac every week

RankLens already copies everything to Cloudflare R2 every night (server → R2). This brings the newest set down to a Mac once a week,
so the history survives losing both the Hostinger disk and the Cloudflare account. It is free. It is **not installed by the repo**:
you install it, once, on the Mac that runs the LinkMap worker.

What it keeps in `~/RankLens-backups/`: the newest 8 sets, every first-of-the-month set, and the archives of any deleted client.
It only reads from R2. It never writes or deletes there.

## Install (about five minutes)

1. **Make a read-only R2 token.** Cloudflare → R2 → *Manage API tokens* → *Create API token* → permission **Object Read only** →
   apply to the bucket **ranklens-backups** only. Copy the Access Key ID and Secret Access Key. (Your account id is on the R2
   overview page.) A token that can only read means a bug here can never touch the bucket.
2. **Save the settings** in `~/.ranklens-backup-pull.env` (only you can read it):

   ```bash
   cat > ~/.ranklens-backup-pull.env <<'ENV'
   RANKLENS_R2_ACCOUNT_ID=<your 32-character account id>
   RANKLENS_R2_ACCESS_KEY_ID=<the read-only token's access key id>
   RANKLENS_R2_SECRET_ACCESS_KEY=<the read-only token's secret>
   RANKLENS_R2_BUCKET=ranklens-backups
   ENV
   chmod 600 ~/.ranklens-backup-pull.env
   ```

3. **Try it without downloading anything:**

   ```bash
   set -a; source ~/.ranklens-backup-pull.env; set +a
   node tools/backup-pull/pull.mjs --dry-run
   ```

   It should say which set it would pull. Then run it for real once (no `--dry-run`) and look in `~/RankLens-backups/sets/`.

4. **Install the weekly schedule** (Sundays 04:30; if the Mac is asleep it runs when it wakes). From the repo folder:

   ```bash
   sed -e "s#__REPO__#$PWD#g" -e "s#__HOME__#$HOME#g" tools/backup-pull/com.ranklens.backup-pull.plist > ~/Library/LaunchAgents/com.ranklens.backup-pull.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.ranklens.backup-pull.plist
   ```

   To run it right now through launchd: `launchctl kickstart gui/$(id -u)/com.ranklens.backup-pull`.
   The log is `~/RankLens-backups/pull.log`.

## Take it off

```bash
launchctl bootout gui/$(id -u)/com.ranklens.backup-pull
rm ~/Library/LaunchAgents/com.ranklens.backup-pull.plist
```

## Reading a pulled set

Each `sets/<date>/` holds the same files as R2 (`gsc.sqlite.gz`, `market.sqlite.gz`, `vault.json.gz`, …) and `manifest.json`, which
lists each file's sha256 and, for databases, the row count of every table. `gunzip -k` a file and open it with `sqlite3`.
`docs/RESTORE.md` has the full steps to bring the whole server back from a set.
