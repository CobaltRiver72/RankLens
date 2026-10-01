---
name: ranklens-ui-sweep-recipe
description: How to check RankLens screens at phone/1024 widths on realistic throwaway data without touching the real vault
metadata:
  node_type: memory
  type: reference
  originSessionId: c75251fa-6a4b-4eeb-a69f-82a253b7d118
  modified: 2026-09-28T20:37:45.693Z
---

**Realistic data without the real vault.** Run a scratchpad copy of `test/mcp_write_check.mjs` with:
- absolute import paths;
- `mkdtemp` in the scratchpad;
- the final `rmSync` removed.

It writes clients, work items, issues, Link Plan items, a budget, tracked keywords and `activity.jsonl` through the real MCP tools. Serve that folder with a `.claude/launch.json` entry that runs `/usr/bin/env RANKLENS_VAULT_DIR=<state>/vault npx vite --port <new port> --strictPort`. The vite vault plugin honours `RANKLENS_VAULT_DIR`.

**Use a port not used before.** A new port is a new origin, so IndexedDB starts empty and nothing leaks in from an earlier vault. Another chat's server may hold a port. Restore `launch.json` before committing.

**What counts as a layout break.** A sweep only for "past the screen edge" misses two:
- **The page itself scrolls sideways.** A scroll container that contains `main h1` has `scrollWidth > clientWidth`.
- **Content drawn past the card it sits in.** An element's right edge is beyond its nearest bordered, non-scrolling ancestor.

Both were found on 2026-09-25 after a looser pass had said "clean". A table scrolling inside its own box is fine.

On 2026-09-28 three more checks each found a break:
- **The top bar, separately.** `header` scrollWidth vs clientWidth. A client with a GSC property shows the wider date picker, which pushed Import off a 375px screen.
- **Squeezed text.** A text block over 40 characters, narrower than 150px and running over four lines, outside tables. This catches a title crushed beside a button, which never overflows.
- **A long option in every `<select>`.** A select is as wide as its longest option. Only selects whose options come from user data matter.

Also check the states behind a click: an open sheet (test it at rest, not mid slide-in), an expanded panel, an inline editor.

**There is no dark mode** (`darkMode: ["class"]`, and nothing sets the class), so a "dark" sweep renders the same as light.

**Coordinates.** The pane scales an emulated viewport into the screenshot. Click by ref, or focus from JS and then `type`. A JS `.click()` does not blur the focused input, and the Client form commits on blur.

Related: [[ranklens-parallel-sessions]]
