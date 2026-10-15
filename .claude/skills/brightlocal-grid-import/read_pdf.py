"""Read the text layer of a BrightLocal "Local Search Grid report" PDF (docs/PROMPT-GRID-IMPORT.md).

Run from an EMPTY folder, with this file kept elsewhere:   python3 -I <this file> "<the pdf>"
Prints ONE JSON object: the client title, the scan date, and for every keyword its grid page, its printed average map rank and its
competitor table (read by position, because the PDF's text comes out in blocks). Reads nothing but the PDF; writes nothing.
The ranks at each grid point are NOT in the text (they are in the map image): read_grid.py handles those.
"""
import json
import re
import site
import sys

sys.path.append(site.getusersitepackages())  # PyMuPDF is installed for the user; -I hides that folder, so add it back
import fitz  # noqa: E402

MONTHS = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}


def day_of(text):
    """'10th Aug 2026' or '10th August 2026' -> '2026-08-10'; None when there is no such date."""
    m = re.search(r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[A-Za-z]*\.?,?\s+(\d{4})", text)
    if not m or m.group(2).lower() not in MONTHS:
        return None
    return f"{int(m.group(3)):04d}-{MONTHS[m.group(2).lower()]:02d}-{int(m.group(1)):02d}"


def num(s):
    """'3.93k' -> 3930, '164.77k' -> 164770, '1,204' -> 1204, 'N/A' -> None."""
    s = s.strip().replace(",", "")
    if not s or s.upper() == "N/A":
        return None
    m = re.fullmatch(r"([\d.]+)\s*([kKmM]?)", s)
    if not m:
        return None
    v = float(m.group(1)) * {"": 1, "k": 1e3, "m": 1e6}[m.group(2).lower()]
    return int(round(v)) if v == int(round(v)) else v


def lines_of(words, gap=12.5):
    """Words (x0, y0, x1, y1, text) -> text lines top to bottom, a line that wraps (a small gap under the one above) joined to it."""
    rows = []
    for w in sorted(words, key=lambda w: (round(w[1]), w[0])):
        if rows and abs(w[1] - rows[-1]["y"]) < 3:
            rows[-1]["w"].append(w)
        else:
            rows.append({"y": w[1], "w": [w]})
    out = []
    for r in rows:
        t = " ".join(x[4] for x in sorted(r["w"], key=lambda w: w[0]))
        if out and r["y"] - out[-1]["y"] < gap:
            out[-1]["t"] += " " + t
            out[-1]["y"] = r["y"]
        else:
            out.append({"y": r["y"], "t": t})
    return [o["t"] for o in out]


def competitors(page):
    """The table of 'Overall Top Ranking Competitors': one dict per row, by the x position of each column."""
    words = page.get_text("words")
    head = [w for w in words if w[4] == "Business"]
    if not head:
        return []
    top = max(w[3] for w in words if w[4] in ("Business", "Name", "Avg.Rank", "Links", "Authority", "Reviews", "Rating", "Primary", "Category", "Additional", "Categories") and abs(w[1] - head[0][1]) < 30)
    # Every row has an Avg.Rank value (a number or N/A); the client's own row under the top 10 has no position number, so rows are
    # found by that column, not by the position digits (2026-10-15: 'PPF Near Me' put the client's 11th row inside row 10).
    anchors = sorted([w for w in words if 158 <= w[0] < 205 and re.fullmatch(r"[\d.]+|N/A", w[4]) and w[1] > top - 2], key=lambda w: w[1])
    out = []
    for i, a in enumerate(anchors):
        y0 = a[1] - 8
        y1 = anchors[i + 1][1] - 8 if i + 1 < len(anchors) else 750
        inrow = [w for w in words if y0 <= w[1] < y1]
        col = lambda lo, hi: [w for w in inrow if lo <= w[0] < hi]  # noqa: E731
        name = " ".join(lines_of(col(50, 158)))
        cats = lines_of(col(483, 700))
        pos = [w for w in col(0, 50) if re.fullmatch(r"\d{1,2}", w[4])]
        out.append(
            {
                "position": int(pos[0][4]) if pos else None,
                "name": name,
                "averageRank": num(" ".join(w[4] for w in col(158, 205))),
                "links": num(" ".join(w[4] for w in col(205, 242))),
                "authority": num(" ".join(w[4] for w in col(242, 292)).split("/")[0]),
                "reviews": num(" ".join(w[4] for w in col(292, 336))),
                "rating": num(" ".join(w[4] for w in col(385, 402))),
                "primaryCategory": " ".join(lines_of(col(402, 483))) or None,
                "categories": cats,
            }
        )
    return out


def main():
    doc = fitz.open(sys.argv[1])
    first = doc[0].get_text()
    title = [l.strip() for l in first.splitlines() if l.strip()]
    client = title[title.index("Local Search Grid report for:") + 1] if "Local Search Grid report for:" in title else None
    gen = re.search(r"Generated:\s*(.+)", first)
    out = {"file": sys.argv[1].split("/")[-1], "pages": doc.page_count, "client": client, "scanDate": day_of(gen.group(1)) if gen else None, "scanDateText": gen.group(1).strip() if gen else None, "keywords": [], "problems": []}
    by_kw = {}
    for n in range(doc.page_count):
        raw = doc[n].get_text()
        flat = re.sub(r"\s+", " ", raw)  # a long keyword wraps onto a second line in the heading
        m = re.search(r"Results for '(.*?)' Generated", flat)
        if m:
            ls = [l.strip() for l in raw.splitlines() if l.strip()]
            i = ls.index("Average Map Rank") if "Average Map Rank" in ls else -1
            printed = ls[i - 1] if i > 0 else None
            avg = num(printed) if printed and re.fullmatch(r"[\d.]+", printed) else None
            timeline = [day_of(x.replace("\n", " ")) for x in re.findall(r"\d{1,2}(?:st|nd|rd|th)\s+[A-Za-z]{3}\n\d{4}", raw)]
            by_kw[m.group(1)] = {"keyword": m.group(1), "gridPage": n + 1, "printedAverageRank": avg, "printedAverageText": printed, "timeline": [t for t in timeline if t], "competitorPage": None, "competitors": []}
        m2 = re.search(r"Overall Top Ranking Competitors for '(.*?)' Generated", flat)
        if m2 and "Business Name" in raw and m2.group(1) in by_kw:
            k = by_kw[m2.group(1)]
            k["competitorPage"] = n + 1
            k["competitors"] = competitors(doc[n])
    out["keywords"] = list(by_kw.values())
    for k in out["keywords"]:
        if not k["competitorPage"]:
            out["problems"].append(f"'{k['keyword']}': no competitor table found")
        if k["printedAverageText"] is None:
            out["problems"].append(f"'{k['keyword']}': no 'Average Map Rank' number found on page {k['gridPage']}")
        # The client is one row of its own table: found by its name (BrightLocal cuts it with "…": the printed part must start the
        # location's name on page 1), else by its Avg.Rank equal to the grid's average when exactly one row has it. Two rows can share
        # an average (2026-10-15: 'tint wilmington nc', Tint World and the client both 3), so the name comes first.
        def norm(t):
            return re.sub(r"\s+", " ", (t or "").replace("…", "").strip()).lower()
        named = [c for c in k["competitors"] if client and norm(c["name"]) and norm(client).startswith(norm(c["name"]))]
        mine = named or [c for c in k["competitors"] if c["averageRank"] is not None and k["printedAverageRank"] is not None and c["averageRank"] == k["printedAverageRank"]]
        k["clientRow"] = mine[0]["name"] if len(mine) == 1 else None
        if len(mine) > 1:
            out["problems"].append(f"'{k['keyword']}': more than one row could be the client ({', '.join(c['name'] for c in mine)}): ask the owner")
    if not out["scanDate"]:
        out["problems"].append("no 'Generated: <date>' on page 1: ask the owner for the scan date")
    print(json.dumps(out, indent=1, ensure_ascii=False))


main()
