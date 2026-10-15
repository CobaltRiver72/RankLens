"""Cut one keyword's map grid out of a BrightLocal PDF page, count its dots, and cut it into one picture per row (docs/PROMPT-GRID-IMPORT.md).

Run from an EMPTY folder, with this file kept elsewhere:   python3 -I <this file> "<the pdf>" <grid page number> <out folder> <size>
  <size> = the number of points on a side the owner gave you (BrightLocal: 3, 5, 7, 9, 11, 13 or 15), or 0 to just count them.
Writes <out folder>/grid.png (the map, 200 dpi) and row_01.png ... (row 1 = north). Prints ONE JSON object:
  rows, cols      how many rows and columns of dots the picture really has (checked against <size>)
  colours         per row, per dot: G green, Y yellow, O orange, R red, ? no coloured dot found (grey / missing: look at the picture)
  ok              true only when rows == cols == size
The numbers inside the dots are NOT read here: you read them from the row pictures. A rank 1-3 is always a green dot (BrightLocal).
"""
import colorsys
import json
import os
import site
import sys

sys.path.append(site.getusersitepackages())
import fitz  # noqa: E402

pdf, page_no, outdir, size = sys.argv[1], int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
os.makedirs(outdir, exist_ok=True)
page = fitz.open(pdf)[page_no - 1]
imgs = page.get_images()
if not imgs:
    print(json.dumps({"ok": False, "problem": f"page {page_no} has no map image: it is not a grid page"}))
    sys.exit(0)
rect = page.get_image_rects(imgs[0][0])[0]
pix = page.get_pixmap(dpi=200, clip=rect)
grid_png = os.path.join(outdir, "grid.png")
pix.save(grid_png)
res = {"gridImage": grid_png, "width": pix.width, "height": pix.height, "expectedSize": size}

try:
    import numpy as np
    from PIL import Image
except Exception as e:  # without them the dots cannot be counted: read the picture and count by eye
    res.update(ok=None, problem=f"numpy/PIL missing ({e}): count the rows and columns of dots in grid.png yourself")
    print(json.dumps(res))
    sys.exit(0)

img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
a = np.asarray(img).astype(int)
mx, mn = a.max(2), a.min(2)
mask = (mx - mn > 110) & (mx < 215)  # the dots are saturated and dark; the map behind them is pale


def peaks(p, thr):
    out, i = [], 0
    while i < len(p):
        if p[i] > thr:
            j = i
            while j < len(p) and p[j] > thr:
                j += 1
            out.append((i + j - 1) // 2)
            i = j
        else:
            i += 1
    return out


xs, ys = peaks(mask.sum(0), mask.sum(0).max() * 0.45), peaks(mask.sum(1), mask.sum(1).max() * 0.45)
res.update(cols=len(xs), rows=len(ys), ok=len(xs) == len(ys) and len(xs) in (3, 5, 7, 9, 11, 13, 15) and size in (0, len(xs)))
if not res["ok"]:
    res["problem"] = f"found {len(ys)} rows and {len(xs)} columns of dots but the grid is {size}x{size}: STOP, tell the owner (do not guess)" if size else f"found {len(ys)} rows and {len(xs)} columns of dots: not a 3, 5, 7, 9, 11, 13 or 15 square: STOP, tell the owner (do not guess)"
    print(json.dumps(res))
    sys.exit(0)

half = int(min(np.diff(xs).min(), np.diff(ys).min()) * 0.3)
colours = []
for y in ys:
    row = []
    for x in xs:
        win = a[max(0, y - half): y + half, max(0, x - half): x + half]
        m = mask[max(0, y - half): y + half, max(0, x - half): x + half]
        if m.sum() < 0.1 * m.size:
            row.append("?")
            continue
        r, g, b = (win[m].mean(0) / 255).tolist()
        h = colorsys.rgb_to_hsv(r, g, b)[0] * 360
        row.append("G" if 70 <= h < 170 else "Y" if 40 <= h < 70 else "O" if 15 <= h < 40 else "R" if (h < 15 or h >= 340) else "?")
    colours.append(row)
res["colours"] = ["".join(r) for r in colours]
pad = int((xs[1] - xs[0]) * 0.6)
files = []
for i, y in enumerate(ys):
    strip = img.crop((max(0, xs[0] - pad), max(0, y - pad), min(pix.width, xs[-1] + pad), min(pix.height, y + pad)))
    f = os.path.join(outdir, f"row_{i + 1:02d}.png")
    strip.save(f)
    files.append(f)
res["rowImages"] = files
print(json.dumps(res, indent=1))
