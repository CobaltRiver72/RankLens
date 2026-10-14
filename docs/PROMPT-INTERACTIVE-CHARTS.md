# Prompt: every chart, graph and bar in RankLens is interactive (session "CHARTS")

Kalraj: "Why isn't the Position over time chart interactive? I don't think any chart, graph or bar in RankLens is interactive.
Make them all interactive." Today some recharts charts have a tooltip (PerformanceChart, Market → Did it work?, Timeline); the
hand-drawn SVG charts and the div bars have none.

Repo: `/Users/kalrajvirk/Claude/RankLens` (React + Vite + Tailwind/shadcn, `recharts` 2.13 is installed). Pull `main` first. Read
`docs/RANKLENS-BLUEPRINT.md` to see where each chart lives. The RankLens PM is **"RankLens General Builder"**: it tests, merges
and deploys, and you report to it with SendMessage.

## What "interactive" means (the same everywhere)
1. **Hover or tap shows a tooltip** with the exact numbers for that point or bar:
   - the date in words ("Tue 14 Oct 2026");
   - each series' value with its unit ("Search Console avg #3.2", "Google check #7, Wilmington, desktop").
   - What the point is when that helps ("checked from the shop", "3 clicks · 41 impressions").
2. **A crosshair or highlighted bar** under the pointer. On a line chart with two series, the tooltip shows both at that date.
3. **Phones:** tap shows the tooltip, tapping elsewhere hides it, and nothing needs hover. Keyboard: the chart can be focused, and
   left/right arrows move through the points.
4. **Toggle series:** where a chart has more than one series, clicking the legend shows or hides one.
5. **Range:** on time charts with more than ~60 days, offer 30 d / 90 d / 6 m / 1 y / All buttons (or a brush), with the range
   kept for that chart while the page is open.
6. **Click-through where it means something.** Clicking a point or bar opens the thing it is about, wherever that's simple:
   - a Google check point → that check in SERP Explorer;
   - a bar for a domain → that domain's row;
   - a Timeline event → the event.
   Otherwise just the tooltip.
7. **Nothing else changes:** the same data, colours, light and dark mode, and no sideways page scroll at 375 px.

## Build it once
Make one small shared layer, so every chart behaves the same:
- `src/components/charts/ChartTooltip.tsx`: the tooltip box, styled with the app's tokens.
- `src/components/charts/useChartPointer.ts`: pointer, touch and keyboard → the nearest point, for the hand-drawn SVG charts.
- `src/components/charts/RangeButtons.tsx`.

Where a hand-drawn SVG chart is a plain time series, moving it to recharts (with the shared tooltip) is fine if that's simpler,
as long as it looks the same. Sparklines in table cells stay small: a tooltip on hover/tap only, with no axes and no range.

## Charts and bars to cover (search for more; this list is a start)
- **Line and time charts:**
  - `src/views/rank/PositionChart.tsx` (SERP Tracker keyword panel, "Position over time": GSC avg line + Google check dots; do
    this one first);
  - `src/components/PerformanceChart.tsx`;
  - `src/views/market/DidItWork.tsx`;
  - `src/views/timeline/Timeline.tsx`;
  - `src/components/DetailDrawer.tsx`.
- **Sparklines:**
  - `src/components/Sparkline.tsx`, used in `KpiCard.tsx`, `TodaysFocus.tsx` and `CommandBar.tsx`;
  - `src/views/rank/columns.tsx` and `src/views/RankTracker.tsx` (the trend line in the Google column);
  - `src/views/rank/CompetitorsSheet.tsx`.
- **Bars and meters drawn with divs:**
  - `src/views/TodaysFocus.tsx`, `LinkPlan.tsx`, `columns.tsx`, `Schema.tsx`, `workplan/Progress.tsx`,
    `marketplace/ImportRunPanel.tsx`;
  - `ai/Overview.tsx`;
  - `backlinks/Sources.tsx`, `Overview.tsx`, `PageLinks.tsx`, `Overlap.tsx`, `Anchors.tsx`, `badges.tsx`, `Compare.tsx`;
  - `competitors/BusinessDrawer.tsx`.

  These get a tooltip with the number and what it is a share of ("38 of 120 links · 32%").
- **The map grid** (`src/views/local/MapGrid.tsx`): each point shows the rank there, its distance and direction from the shop,
  and who holds #1 there. Clicking a point lists that point's top 10.
- **Anything else** that draws data. Make a list at the end of what you covered and anything you left as is, with the reason.

## Rules
- No new paid calls, no data changes, no API or MCP changes.
- Keep each chart's existing labels and the legend text.
- Write tests for the pure parts: nearest point by x, the range filter, the tooltip text formatters.
- **Do not run** the full test suite, tsc, a dev server or a browser; the PM does that.
- Commit to branch `claude/charts` and push it (never to `main` or `claude/github-repo-push-84767e`).
- When done, SendMessage to "RankLens General Builder": the branch, the list of charts covered, and anything left out and why.
