# RankLens MCP server

Exposes a RankLens project's GSC data (read-only) to any MCP client — Claude Desktop, Claude Code, etc. — so you can ask Claude things like *"what are the top quick-win keywords for Test Detailer?"* or *"which keywords does /ceramic-coating rank for?"*.

It runs **locally** and reads JSON files you export from RankLens. Nothing leaves your machine.

## Why the export step?

RankLens stores everything in the browser's IndexedDB, which a separate process can't read. So the bridge is: **RankLens → export JSON → this server reads it.**

## Setup

1. **Install** (once):
   ```bash
   cd mcp
   npm install
   ```
2. **Pick a data folder**, e.g. `~/RankLensData`, and **export your project(s)** into it:
   in RankLens → sidebar project menu (▾) → **Export for MCP (JSON)** → save the file into that folder. Re-export anytime to refresh; the server always reads the latest file (no restart needed). One file per project.
3. **Register the server** with your MCP client.

   **Claude Code:**
   ```bash
   claude mcp add ranklens -- node /ABSOLUTE/PATH/RankLens/mcp/server.mjs /ABSOLUTE/PATH/RankLensData
   ```

   **Claude Desktop** — add to `claude_desktop_config.json`:
   ```json
   {
     "mcpServers": {
       "ranklens": {
         "command": "node",
         "args": ["/ABSOLUTE/PATH/RankLens/mcp/server.mjs", "/ABSOLUTE/PATH/RankLensData"]
       }
     }
   }
   ```
   (Restart the client after editing.)

The data folder can also come from the `RANKLENS_DATA_DIR` env var instead of the argument.

## Tools

| Tool | What it returns |
|---|---|
| `list_projects` | Projects in the folder (snapshots/keywords/pages counts) |
| `list_snapshots` | Snapshots (date ranges, source) for a project |
| `search_keywords` | Typo-tolerant ranked keyword search in the latest snapshot |
| `top_opportunities` | Ranked opportunities; `preset`: quickwins / lowctr / zeroclick / branded / local / all |
| `pages_for_keyword` | Pages a keyword ranks on (needs GSC API query×page data) |
| `keywords_for_page` | All keywords a page ranks for (needs query×page data) |
| `keywords_by_city` | Local keywords grouped by detected city (or filtered to one) |
| `game_plan` | The project's game-plan items |
| `summary` | KPI totals (clicks/impr/CTR/avg position) for the latest snapshot |

Most tools take an optional `project` (name or substring). If the folder has only one project, it's used automatically.

Notes: results use the **latest** snapshot of each project, honor the project's **URL exclusions** (spam pages and keywords that only rank via them are hidden), and reuse RankLens's opportunity scoring. `pages_for_keyword` / `keywords_for_page` only return data when you've synced with the GSC API (query×page coverage).
