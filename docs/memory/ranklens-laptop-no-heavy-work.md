---
name: ranklens-laptop-no-heavy-work
description: "Laptop session prompts must never ask for tests, tsc, dev servers or browsers: they write code and push a branch; this Mac tests and deploys"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 2c9bcf7a-977b-4fef-aa3b-7c24034c18c0
  modified: 2026-10-09T18:18:17.926Z
---

Prompts for the user's laptop sessions: write code (and test files) only, commit, push to a branch named after the session, never
to `main` / `claude/github-repo-push-84767e`. No full test suite, no tsc, no dev server, no browser, nothing RAM-heavy.

**Why:** 2026-10-09 the user runs ~16 sessions on the laptop (half running Python) and it froze; the test suites were part of it.
**How to apply:** I (the PM session on this Mac) fetch their branch, run the suite + tsc, fix, merge to main and deploy, then test
live. Related: [[ranklens-mcp-parity]], [[ranklens-parallel-sessions]].
