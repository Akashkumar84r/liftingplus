"""Helpers for pulling load-chart grids out of text-based PDFs by word position.

pdftotext collapses empty cells, so columns are rebuilt from the x position of each number
instead (every number is assigned to the nearest header column).
"""
import re
import pdfplumber

NUM = re.compile(r"^\d+(?:\.\d+)?\*?$")


def page_lines(page, ytol=2.5):
    """Words grouped into visual lines: [{'y': top, 'w': [(xc, x0, x1, text), ...]}, ...] top to bottom."""
    words = page.extract_words(x_tolerance=1.5, y_tolerance=2, keep_blank_chars=False)
    words.sort(key=lambda w: (round(w["top"]), w["x0"]))
    lines = []
    for w in words:
        if lines and abs(lines[-1]["y"] - w["top"]) <= ytol:
            lines[-1]["w"].append(((w["x0"] + w["x1"]) / 2, w["x0"], w["x1"], w["text"]))
        else:
            lines.append({"y": w["top"], "w": [((w["x0"] + w["x1"]) / 2, w["x0"], w["x1"], w["text"])]})
    for ln in lines:
        ln["w"].sort()
        ln["text"] = " ".join(t[3] for t in ln["w"])
    return lines


def nearest(xc, cols, max_dist):
    """Index of the column centre nearest xc, or None if farther than max_dist."""
    best = min(range(len(cols)), key=lambda i: abs(cols[i] - xc))
    return best if abs(cols[best] - xc) <= max_dist else None


def num(t):
    return float(t.rstrip("*"))
