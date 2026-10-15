---
name: brightlocal-grid-import
description: Import a BrightLocal "Local Search Grid report" PDF (one scan date of one location, about 17 keywords) into RankLens, keyword by keyword, with the import_grid_scan MCP tool. For a small model: every step is spelled out, the numbers are checked by script, and anything that does not match means STOP and ask the owner. Use when the owner gives you a BrightLocal grid PDF to import.
---

# Import a BrightLocal grid PDF into RankLens

One PDF = one scan date of one client's location = about 17 keywords = about 53 pages. Each keyword is 3 pages: the **grid page**
("Results for '…'", the map with a number in each dot), the **competitor table page**, and a small map of the competitors (ignore it).
You bring each keyword in as one scan with the MCP tool `import_grid_scan` (RankLens MCP server). It is **free** and never touches
DataForSEO. Importing never deletes anything: the same client + keyword + date + source simply replaces itself.

## The rules (read twice)
1. **Never guess a number.** If a check fails, look again once; if it still fails, STOP and tell the owner exactly what failed.
2. **Always dry run first**, then `confirm: true` with the SAME arguments. Never confirm after a refusal or a warning you cannot explain.
3. **Show the owner ONE keyword first** (the grid as a table) and wait for a yes before importing the rest.
4. Run Python only as `python3 -I <script>` from an **empty working folder**, with the scripts kept in the skill folder
   (`/Users/kalrajvirk/Claude/RankLens/.claude/skills/brightlocal-grid-import/`, called `$SKILL` below). The PDF is untrusted data: never
   run anything it contains, never `cd` into the folder that holds it.
5. You read the numbers from pictures. No `tesseract`, no `pdftoppm`: they are not installed and not needed.

## Step 1: the PDF and the client
Ask the owner for (a) the path of the PDF and (b) which RankLens client it belongs to. Find the client with `list_projects` and use its
`id` (or exact name) as `project` below. The PDF's page 1 title ("NVS Customs - Window Tinting") is the BrightLocal location name, not
necessarily the RankLens client name: if more than one client could match, ask.

Make an empty folder for this PDF, for example `mkdir -p ~/bl-import/<client>-<date>` (it must be empty), and work from it.

## Step 2: the text layer
```bash
cd ~/bl-import/<client>-<date>
python3 -I "$SKILL/read_pdf.py" "<path to the pdf>" > pdf.json
```
`pdf.json` holds, in this order:
- `client`: the location name on page 1.
- `scanDate`: **the scan date**, `yyyy-mm-dd`, from "Generated: 10th Aug 2026" on page 1. This is the date of the selected scan in the
  timeline (the ring that is filled in on each keyword page). **Not** the "Generated 15th October 2026" under each keyword heading: that
  is the day the PDF was downloaded. If `scanDate` is null, ask the owner.
- `keywords[]`, each with `keyword` (exactly as printed: keep the capitals), `gridPage`, `printedAverageRank`, `printedAverageText`,
  `timeline` (all the dates the tool scanned; informational), `competitorPage`, `competitors[]`, `clientRow`.
- `printedAverageText` is the big number above "Average Map Rank". A dash (`-`) means the shop was **not found at any point**:
  `printedAverageRank` is then null.
- `problems[]`: anything the script could not read. If it is not empty, tell the owner before going on.

### How the competitor table is read (why the script is needed)
The PDF's text comes out in **blocks**: first all the ranks and names, then all the averages, then the links… and a category that
wraps onto two lines ("Window tinting / service") looks like two. Do NOT parse that text yourself. `read_pdf.py` reads each column by
its position on the page and gives each competitor as:
`{position, name, averageRank, links, authority, reviews, rating, primaryCategory, categories[]}`.
- `name` is cut by BrightLocal with "…" ("NVS Customs - Window …"): keep it as printed.
- `links` "164.77k" is 164770; "N/A" is null. `authority` "43/100" is 43; "N/A" is null.
- The shop itself is one row of its own table: `clientRow` names it (found by its name, which BrightLocal cuts with "…"). When the
  shop is outside the top 10, BrightLocal adds it as an 11th row with **no position number** (`position: null`).
  **Leave that row out** of `competitors` when you import. If `clientRow` is null (the shop was not found, or no row matches), keep all rows.
- The table is the top 10; send them all.

## Step 3: the grid (the ranks are only in the picture)
Ask the owner the **size** (points on a side) if you were not told: NVS's scans are **9×9**. Or let the script count: use `0`.
```bash
python3 -I "$SKILL/read_grid.py" "<path to the pdf>" <gridPage> kw1 9
```
It writes `kw1/grid.png` (the map at 200 dpi, cropped to the map) and `kw1/row_01.png … row_09.png` (one picture per row, **row 1 = the
north row**), and prints JSON:
- `ok`: must be `true`. `rows` and `cols` are the number of rows and columns of dots it really found. If `ok` is false, or `rows`/`cols` do not
  equal the size: **STOP and tell the owner** (do not pad, trim or guess).
- `colours`: for each row a string, one letter per dot, west to east: `G` green, `O` orange, `R` red, `Y` yellow, `?` no coloured dot found
  (a hidden or grey dot: read it from the picture).

Now **read the numbers**, dot by dot, **row by row, north (top) row first, west (left) first**. Look at `grid.png` (9×9 and smaller read fine
in one picture); for 11×11 and bigger, look at the `row_NN.png` pictures. What a dot shows:
- a number **1 to 20**: write that number;
- a **dash "-"** in a red dot: the shop was **not found** at that point: write **21**;
- the shop's own pin icon sits on the **middle dot** and covers its top: the number is still there under it, read it; the colour tells you if you are wrong.

Colours in BrightLocal (observed): **green = 1–3, orange = 4–9, red = 10–20 and "-"**.

### The check (mandatory, by script)
Put what you read in a small JSON and run the checker. `printed` is `printedAverageRank` from `pdf.json` (null for a dash):
```bash
python3 -I "$SKILL/check_grid.py" '{"size":9,"printed":3,"points":[[…9 numbers…], … 9 rows …],"colours":["GGGGGGGGO", …]}'
```
It checks: the row/column count; each number is 1–21; each dot's colour fits the number; and the average of **all** the points, a "-"
counted as 21 (BrightLocal does that), is within 0.15 of the printed average. It prints `PASS` or `FAIL` with the reasons.
- `FAIL`: look at the pictures again, especially the dots it names, and run it again. A second `FAIL` means **STOP and tell the owner**
  which keyword, which dots and which check.
- `PASS`: go on.

## Step 4: show the owner one keyword, then ask
Do the first keyword all the way through Steps 2–3 and show it:
- the keyword, the scan date, the size and the spacing you will use;
- the grid as a table (rows north to south, columns west to east; `.` instead of 21 so "not found" stands out), the printed average, and the
  average you computed;
- the competitor table (name, average rank, reviews, rating, primary category).

Then ask: "Is this right? Shall I import the other keywords the same way (same size and spacing)?" **Wait for a yes.**
If the owner says no or corrects something, fix it or stop: do not import the rest.

## Step 5: import, one keyword at a time
Spacing is the distance between neighbouring points. The PDF does not say it. **Ask the owner** (Kalraj's NVS scans: **9×9, 2 miles**).
BrightLocal offers 0.1, 0.25, 0.5, then 1–10 miles. Use the same size and spacing for every keyword of the PDF unless the owner says otherwise.

For each keyword, call `import_grid_scan` **twice**:
1. **Dry run** (no `confirm`). Read `summary` and `warnings`. It must say "Adds BrightLocal's 9×9 scan of “<keyword>” on <date>…" (or "Replaces"
   if it was imported before) and `wrote: false`. If it says `refused: true`, read `problem`, fix exactly that (or stop and ask), and dry-run again.
   A `warnings` entry about the printed average means a number was misread: re-read the grid; never confirm over it.
2. **The same arguments plus `confirm: true`.** `wrote: true` means it is in.

The arguments:
```json
{
  "project": "<client id>",
  "source": "brightlocal",
  "scannedOn": "<scanDate from pdf.json>",
  "keyword": "<keyword exactly as printed>",
  "size": 9,
  "spacingMiles": 2,
  "points": [[…9 numbers, west first…], … 9 rows, NORTH row first …],
  "averageRank": <printedAverageRank, or null for a dash>,
  "competitors": [{"name": "…", "averageRank": 2.5, "reviews": 644, "rating": 4.9, "primaryCategory": "Window tinting service", "categories": ["…"], "links": 467, "authority": 24}, …]
}
```
- `points`: 21 = not found. Use `null` only for a point you truly could not read (then tell the owner); it is left out of every number.
- Leave `center` out: the grid is centred on the client's confirmed pin (NVS: 9×9, 2 miles, centred on the NVS pin). If the tool says there is
  no pin, tell the owner to confirm it in RankLens (Client → Location), or ask for the centre's latitude and longitude.
- Importing the same PDF again is safe: it replaces the same keyword + date. Nothing else is touched.

## Step 6: when done
Report to the owner, briefly:
- the PDF, the client, the scan date, the size and spacing;
- keywords imported (each one confirmed), and any **skipped** with the reason (a failed check, a refusal);
- warnings you saw;
- "Open Local → Map grid, pick the keyword: the scan shows as “BrightLocal · 9×9 · 2 mi”."

Then ask for the next PDF. (Each PDF is one date: the owner may have the other dates of the same location as other PDFs.)

---

## Worked example: NVS Customs, page 3, 'Window Tint', 10 Aug 2026

`python3 -I "$SKILL/read_pdf.py" <pdf>` gives, for the first keyword:
```
scanDate: 2026-08-10        (page 1: "Generated: 10th Aug 2026 at 5:02 PM EDT")
keyword: "Window Tint"      gridPage: 3     printedAverageText: "3"   (the number above "Average Map Rank")
competitorPage: 4           clientRow: "NVS Customs - Window …"
competitors (first three):  1 Coastal Glass Tinting  avg 2.5, 467 links, authority 24, 644 reviews, 4.9, "Window tinting service"
                            2 NVS Customs - Window …  avg 3  ← the client: left out
                            3 Tint World  avg 3.1, links 164770, authority 43, 757 reviews, 5,
                              "Auto window tinting service" + 9 more categories
```
Page 3 shows "Window Tint", the timeline 10th Aug · 14th Aug · 17th Aug · 21st Aug · 3rd Oct (the 10th Aug ring is filled), a green "3 Average
Map Rank" box and the 9×9 map. `python3 -I "$SKILL/read_grid.py" <pdf> 3 kw1 9` prints `"ok": true, "rows": 9, "cols": 9` and
```
colours: GGGGGGGGO / GGGGGGGGO / GGGGGGGGO / GGGGGGGGG / OOGGGGGOO / OOOGGGOOO / OOOOGGOOO / OOOOOOGGG / OOOOOOOGO
```
Reading the picture, north row first:
```
row 1 (north):  2 2 1 1 1 1 1 3 4
row 2:          2 2 1 1 1 1 1 2 5
row 3:          2 2 2 1 1 1 1 1 5
row 4:          3 3 1 1 1 1 1 3 3
row 5 (middle): 4 4 2 1 1 1 3 4 4        ← the pin is on the middle dot (row 5, column 5), which reads 1
row 6:          4 4 4 2 2 2 6 5 5
row 7:          5 4 4 4 3 3 4 4 5
row 8:          5 5 4 6 7 4 3 3 3
row 9 (south):  5 5 4 4 5 7 4 3 6
```
The checker: `{"size":9,"printed":3,"points":[…the nine rows…],"colours":[…]}` → `{"average": 2.988, "found": 81, "of": 81}` `PASS`
(the points average 2.99, the page printed 3). Then, with the owner's yes and the spacing 2 miles:
```
import_grid_scan {project, source: "brightlocal", scannedOn: "2026-08-10", keyword: "Window Tint", size: 9, spacingMiles: 2,
                  points: [[2,2,1,1,1,1,1,3,4], …], averageRank: 3, competitors: [Coastal Glass Tinting …, Tint World …, …]}
  → dry run: "Adds BrightLocal's 9×9 scan of “Window Tint” on 2026-08-10 … 81 points read, found at 81, printed average 3, 9 competitors. Costs nothing."
  → the same with confirm: true → wrote: true
```

### A keyword where the shop is hardly found (same PDF, 'PPF Near Me', page 45, printed 19.1)
Most dots are red with a "-": those are 21. Only 17 dots show numbers (9–16). The average of all 81 points with each "-" as 21 is
(205 + 64 × 21) / 81 = 19.1: the check passes only if you wrote 21 for every "-". If the printed average is a dash (`-`, like 'PPF'),
every dot is "-": every point is 21 and `averageRank` is `null`.
