---
name: ranklens-linkmap-frozen-shapes
description: "14 RankLens MCP read tools are read by LinkMap's pull; never rename/remove fields or wrap lists without telling the LinkMap PM first (contract §18)"
metadata:
  node_type: memory
  type: project
  originSessionId: 3be60b25-605b-46fc-97b9-39498e60ceb9
  modified: 2026-10-15T07:01:56.963Z
---

LinkMap's RankLens pull (seo/snapshot.py) reads these MCP tools: list_tracked_keywords, summary, top_opportunities,
keywords_for_page, top_pages, list_site_pages, local_grid, keywords_by_city, search_keywords, cannibalisation_report,
serp_snapshot, game_plan, list_backlinks, links_to_page, plus the /api/v1 routes. On 2026-10-15 the round-8 change of game_plan
(bare list → {project, archivedHidden, items}) broke So Fresh So Clean's pull. Written down as contract §18 (docs/LINKMAP-API-CONTRACT.md).

**Why:** LinkMap parses these answers directly; a changed shape stops its pull and the owner loses fresh data.

**How to apply:** when reviewing or merging any branch, check those tools' answers: adding fields is fine, but renaming or removing a
field, changing a type, wrapping/unwrapping a list, or changing a filtering default needs a SendMessage to JEV-Main-Guider first.
Related: [[ranklens-talk-to-sessions-directly]], [[ranklens-mcp-parity]].
