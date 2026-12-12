"""Extract Sany load-chart pages (text PDFs) into plain Python records.

Two page layouts are handled here:
  * truck_main(): Sany truck crane, main boom, radius down the side, one column per boom length
    (header carries the counterweight and, below the table, parts of line + telescoping %).
  * crawler_h():  Sany crawler, 'H' (main boom) configuration, radius down the side, columns =
    boom length x counterweight combination such as '55+20' (rear + carbody).

Every number is assigned to a column by x position. Nothing is interpolated or filled in.
"""
import re

from pdf_tables import NUM, nearest, num, page_lines

INT = re.compile(r"^\d+$")


def _is_num(t):
    return bool(NUM.match(t))


def _col_pitch(cols):
    d = [b - a for a, b in zip(cols, cols[1:])]
    return min(d) if d else 30.0


def _radius_rows(lines, cols, start_y, label_max_x=None):
    """Rows whose first and last token are the same number (left and right radius labels)."""
    lo, hi = min(cols) - 14, max(cols) + 14
    rows = []
    for ln in lines:
        if ln["y"] <= start_y:
            continue
        w = ln["w"]
        if len(w) >= 2 and _is_num(w[0][3]) and w[0][3] == w[-1][3] and w[0][0] < lo and w[-1][0] > hi:
            cells = [(xc, t) for xc, _, _, t in w[1:-1]]
            rows.append({"y": ln["y"], "radius": num(w[0][3]), "cells": cells})
    return rows


def _assign(cells, cols, pitch, where):
    out = {}
    for xc, t in cells:
        i = nearest(xc, cols, pitch * 0.48)
        if i is None:
            raise ValueError(f"{where}: value {t} at x={xc:.0f} is not under any column")
        if i in out:
            raise ValueError(f"{where}: two values fall in column {i}")
        out[i] = t
    return out


def truck_main(page, label):
    lines = page_lines(page)
    txt = "\n".join(l["text"] for l in lines)
    m = re.search(r"([\d.]+)\s*t\b", next((l["text"] for l in lines if re.fullmatch(r"[\d.]+ t", l["text"])), ""))
    cw = float(m.group(1)) if m else None
    unit = next((l["text"] for l in lines if l["text"].startswith("Unit:")), "")
    pct = re.search(r"(\d+)%", unit)
    slew = re.search(r"(\d+)°", unit)

    # boom-length header: first line after 'Unit:' made only of numbers (>= 5 of them)
    uy = next(l["y"] for l in lines if l["text"].startswith("Unit:"))
    hdr = next(l for l in lines if l["y"] > uy and len(l["w"]) >= 5 and all(_is_num(t[3]) for t in l["w"]))
    cols = [t[0] for t in hdr["w"]]
    booms = [num(t[3]) for t in hdr["w"]]
    pitch = _col_pitch(cols)
    rows = _radius_rows(lines, cols, hdr["y"])
    if not rows:
        raise ValueError(f"{label}: no radius rows found")

    data = []   # (radius, boom_idx, value)
    for r in rows:
        for i, t in _assign(r["cells"], cols, pitch, f"{label} R={r['radius']}").items():
            data.append((r["radius"], i, num(t), t))

    # footer: parts of line + telescoping %
    last_y = rows[-1]["y"]
    parts, tele = {}, {}
    for ln in lines:
        if ln["y"] <= last_y:
            continue
        w = ln["w"]
        toks = [t[3] for t in w]
        if all(INT.match(t) for t in toks) and len(toks) == len(cols) and not parts:
            parts = {i: int(toks[i]) for i in range(len(cols))}
        elif len(w) >= 3 and re.fullmatch(r"\d#", toks[0]) and toks[0] == toks[-1]:
            tele[toks[0]] = [int(t[3]) for t in w[1:-1]]
    return {"cw": cw, "pct": int(pct.group(1)) if pct else None, "slew": slew.group(1) if slew else None,
            "booms": booms, "data": data, "parts": parts, "tele": tele, "ncols": len(cols)}


def crawler_h(page, label):
    lines = page_lines(page)
    # boom lengths: line that starts with 'length (m)'
    # counterweight combinations
    cwl = next(l for l in lines if any(re.fullmatch(r"\d+\+\d+", t[3]) for t in l["w"]))
    # boom lengths: the numbers-only line just above the counterweight line (printed between 'Boom' and 'length (m)')
    cand = [l for l in lines if cwl["y"] - 40 < l["y"] < cwl["y"] and l["w"] and all(INT.match(t[3]) for t in l["w"])]
    if not cand:
        raise ValueError(f"{label}: boom length row not found")
    booms_hdr = [(t[0], num(t[3])) for t in cand[-1]["w"]]
    cwt = [(t[0], t[3]) for t in cwl["w"] if re.fullmatch(r"\d+\+\d+", t[3])]
    cols = [c[0] for c in cwt]
    pitch = _col_pitch(cols)
    # Each boom's counterweight list runs from the heaviest option downwards, so a new boom group
    # starts whenever the rear weight stops decreasing. (Longer booms offer fewer combinations.)
    rear = [int(c[1].split("+")[0]) for c in cwt]
    groups, cur = [], [0]
    for k in range(1, len(cols)):
        if rear[k] < rear[k - 1]:
            cur.append(k)
        else:
            groups.append(cur); cur = [k]
    groups.append(cur)
    if len(groups) != len(booms_hdr):
        raise ValueError(f"{label}: found {len(groups)} counterweight groups but {len(booms_hdr)} boom labels")
    col_boom = [None] * len(cols)
    for g, idx in enumerate(groups):
        mid = sum(cols[k] for k in idx) / len(idx)
        if abs(mid - booms_hdr[g][0]) > pitch * 0.8:
            raise ValueError(f"{label}: boom label {booms_hdr[g][1]} is not centred over its columns")
        for k in idx:
            col_boom[k] = booms_hdr[g][1]

    rows = _radius_rows(lines, cols, cwl["y"])
    if not rows:
        raise ValueError(f"{label}: no radius rows found")
    data = []
    for r in rows:
        for i, t in _assign(r["cells"], cols, pitch, f"{label} R={r['radius']}").items():
            data.append((r["radius"], i, num(t), t))
    parts = {}
    for ln in lines:
        if ln["y"] <= rows[-1]["y"]:
            continue
        toks = [t[3] for t in ln["w"]]
        if len(toks) == len(cols) and all(INT.match(t) for t in toks):
            parts = {i: int(toks[i]) for i in range(len(cols))}
            break
    note = next((l["text"] for l in lines if l["text"].startswith("With ")), None)
    return {"cw_labels": [c[1] for c in cwt], "col_boom": col_boom, "data": data, "parts": parts,
            "ncols": len(cols), "hook": note}
