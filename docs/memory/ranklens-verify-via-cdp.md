---
name: ranklens-verify-via-cdp
description: How to visually verify the RankLens browser app without a test framework
metadata: 
  node_type: memory
  type: reference
  originSessionId: 8a5e14f4-4e6e-4ea6-8cf7-fb9f9f718b36
---

To verify RankLens UI/behavior, drive headless Chrome over the DevTools Protocol using Node 22's global `WebSocket` (no puppeteer needed):

1. Launch: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=PORT --user-data-dir=/tmp/PROFILE "http://localhost:5173/"`
2. Get the page ws URL from `http://localhost:PORT/json`.
3. Connect, `Page.enable`/`Runtime.enable`, then `Runtime.evaluate` to click by text or set React-controlled inputs (use the native value setter + dispatch `input` event). `Page.captureScreenshot` → save PNG → Read it.

Gotchas: `--virtual-time-budget` freezes on "Loading your workspace…" because it doesn't advance IndexedDB callbacks — use real `setTimeout` waits instead. To import a file, use `DOM.setFileInputFiles` on the hidden `input[type=file]`. Pure logic (parsing/detect/enrich/search/CSV) can be checked faster in Node by bundling a `test/*.ts` harness with `npx esbuild --bundle --platform=node --format=esm` then `node`. Part of [[ranklens-project]].
