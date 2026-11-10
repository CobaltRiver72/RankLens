# Client packages

The catalog starts empty. Client assignments start as **Package not set**. No real packages, quantities, budgets or dates are seeded.

In **Settings → Client packages**, enter the owner's package name, monthly allowances, technical unit, dollar budget, hard cap, report type, optional sections and notes. Preview the exact change, then save. Blank means unknown; zero means none. Archive a package to stop new assignments while keeping its history and existing clients.

In **Client → Package**, select a saved package and its actual start date. Enter any client overrides and notes. Blank overrides inherit the package. Preview before saving. Every change keeps its timestamp, actor and full before/after record. Effective dates determine which package applies to a report or planning month; recording a backdated note does not cancel a later scheduled change.

The fleet has a package column and filter. Work Plan shows the month's saved allowances and drafts only positive known quantities. Existing work is reused; a quantity change is flagged for review. New rows remain proposals, and the existing tracking gate still applies. Drafting and adding work re-check the package so stale quantities are not added.

Link Plan, Marketplace planning and Link spend show package budgets. A soft budget produces a warning. The hard cap is enforced by the server for record updates and full browser syncs, including new orders. Missing, invalid or non-USD prices cannot satisfy a dollar cap. Prices and fees are counted; no purchase is performed by package planning.

Monthly reports use the package's full/short format and selected sections. Next priorities use the next month's effective allowances. Completed work, measurements, owner source edits and goal values remain intact. A no-report package prevents new monthly builds and sharing; existing drafts remain available for internal review. Missing-package warnings stay in owner screens and internal data.

## MCP tools

- `list_packages`: read the owner-defined catalog.
- `save_package`: create, edit or archive a definition.
- `get_client_package`: read one client and history, or all with `summary: true`.
- `set_client_package`: assign or change only supplied client fields.
- `draft_package_plan`: read package-based monthly proposals and existing tasks.
- `check_package_link_budget`: preview a candidate against the monthly budget and cap.

Catalog and assignment writes default to `dryRun: true`. Read the before/after preview, then pass its `previewToken` with `dryRun: false`. A changed revision or changed proposal requires a new preview. Null override fields clear back to inheritance. Existing MCP sessions may need reconnecting to load new tool definitions.

Package state and append-only history live in `client-packages.json` inside the vault directory, with atomic writes and inclusion in offsite backups. It contains no seeded catalog. Tests use temporary fictional clients only.
