"""Check a grid you have read, before importing it (docs/PROMPT-GRID-IMPORT.md). Nothing is written anywhere.

Run:  python3 -I <this file> '<json>'      (or the json on stdin with "-")
  json = {"size": 9, "printed": 3, "points": [[2,2,1,...], ...], "colours": ["GGGGGGGGO", ...]}
    size     points on a side
    printed  the average map rank printed on the page (a number), or null when the page printed a dash
    points   size rows, NORTH row first, each size numbers, WEST first: 1-20, or 21 for a dot showing "-" (not found)
    colours  the "colours" read_grid.py printed (optional, but always give it)
Checks: the row and column count; every number 1-21; the dot colour fits the number (green 1-3, orange 4-9, red 10-20 or "-"); and the
average of ALL the points (a "-" counts as 21, as BrightLocal does) is within 0.15 of the printed one (a printed dash needs every point 21).
Prints PASS or FAIL and every reason. On FAIL: look at the row pictures again; if it still fails, STOP and tell the owner.
"""
import json
import sys

d = json.loads(sys.stdin.read() if sys.argv[1] == "-" else sys.argv[1])
size, printed, pts, colours = d["size"], d.get("printed"), d["points"], d.get("colours")
why = []
if len(pts) != size:
    why.append(f"{len(pts)} rows but the grid has {size}")
for i, r in enumerate(pts):
    if len(r) != size:
        why.append(f"row {i + 1} has {len(r)} numbers but the grid has {size} per row")
    for j, v in enumerate(r):
        if not isinstance(v, int) or isinstance(v, bool) or not 1 <= v <= 21:
            why.append(f"row {i + 1} column {j + 1}: {v!r} is not a rank 1-21")
if colours:
    if len(colours) != len(pts) or any(len(c) != len(r) for c, r in zip(colours, pts)):
        why.append("the colours grid is not the same shape as the points")
    else:
        for i, (c, r) in enumerate(zip(colours, pts)):
            for j, (col, v) in enumerate(zip(c, r)):
                if col == "?":
                    continue  # no coloured dot found there (e.g. hidden by the pin): nothing to compare
                want = "G" if 1 <= v <= 3 else "O" if 4 <= v <= 9 else "R" if v >= 10 else None
                if col != want:
                    why.append(f"row {i + 1} column {j + 1}: you read {v} but the dot is {col} (green = 1-3, orange = 4-9, red = 10-20 or '-')")
flat = [v for r in pts for v in r if isinstance(v, int)]
if flat and not why:
    avg = sum(flat) / len(flat)
    if printed is None:
        if any(v != 21 for v in flat):
            why.append("the page printed a dash (the shop was found nowhere) but you read some ranks below 21")
    elif abs(avg - printed) > 0.15:
        why.append(f"the points average {avg:.2f} (a '-' counted as 21) but the page printed {printed}")
    print(json.dumps({"average": round(avg, 3), "found": sum(1 for v in flat if v < 21), "of": len(flat)}))
print("PASS" if not why else "FAIL")
for w in why:
    print(" -", w)
