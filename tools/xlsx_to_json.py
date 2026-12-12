#!/usr/bin/env python3
"""Convert the filled Excel template into data/crane_data.js for the website.

Usage:
    python tools/xlsx_to_json.py Crane_LoadChart_Template.xlsx
    python tools/xlsx_to_json.py my_data.xlsx --out data/crane_data.js
    python tools/xlsx_to_json.py my_data.xlsx --keep-sample      # keep the grey SAMPLE rows (testing only)

Reads the sheets: Cranes, Configurations, Load_Chart, and any sheet whose name starts
with "Matrix" (radius down the side, boom length across the top).
Rows whose crane_id starts with SAMPLE are skipped unless --keep-sample is given.
Nothing is written if any error is found; warnings do not stop the export.
"""
import argparse
import datetime
import json
import os
import sys

from openpyxl import load_workbook

ATTACHMENTS = {"Main boom", "Tip extension", "Fixed jib", "Offset jib", "Luffing jib", "Other"}
JIB_TYPES = {"Fixed jib", "Offset jib", "Luffing jib"}


def clean(v):
    if v is None:
        return None
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def to_num(v):
    v = clean(v)
    if v is None:
        return None
    if isinstance(v, bool):
        raise ValueError("not a number")
    if isinstance(v, (int, float)):
        return float(v)
    return float(str(v).replace(",", "."))


def sheet_records(ws):
    headers = [clean(c.value) for c in ws[1]]
    for r_idx, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        if all(clean(v) is None for v in row):
            continue
        rec = {h: clean(v) for h, v in zip(headers, row) if h}
        yield r_idx, rec


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("xlsx")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "crane_data.js"))
    ap.add_argument("--keep-sample", action="store_true", help="keep rows whose crane_id starts with SAMPLE")
    args = ap.parse_args()

    wb = load_workbook(args.xlsx, data_only=True)
    errors, warnings = [], []

    def is_sample(cid):
        return (not args.keep_sample) and isinstance(cid, str) and cid.upper().startswith("SAMPLE")

    def num_or_none(rec, key, where, lo=None, hi=None):
        try:
            n = to_num(rec.get(key))
        except ValueError:
            errors.append(f"{where}: '{key}' is not a number ({rec.get(key)!r})")
            return None
        if n is not None and ((lo is not None and n < lo) or (hi is not None and n > hi)):
            errors.append(f"{where}: '{key}' = {n} is outside {lo}..{hi}")
            return None
        return n

    # ---- Cranes
    cranes, crane_ids = [], set()
    for r, rec in sheet_records(wb["Cranes"]):
        where = f"Cranes row {r}"
        cid = rec.get("crane_id")
        if not cid or is_sample(cid):
            continue
        if cid in crane_ids:
            errors.append(f"{where}: duplicate crane_id {cid}")
            continue
        for req in ("manufacturer", "model", "crane_type"):
            if not rec.get(req):
                errors.append(f"{where}: '{req}' is required")
        crane_ids.add(cid)
        cranes.append({
            "crane_id": cid,
            "manufacturer": rec.get("manufacturer"),
            "model": rec.get("model"),
            "crane_type": rec.get("crane_type"),
            "max_capacity_t": num_or_none(rec, "max_capacity_t", where, 0, 5000),
            "max_main_boom_m": num_or_none(rec, "max_main_boom_m", where, 0, 300),
            "max_jib_m": num_or_none(rec, "max_jib_m", where, 0, 200),
            "pivot_offset_m": num_or_none(rec, "pivot_offset_m", where, 0, 100),
            "pivot_height_m": num_or_none(rec, "pivot_height_m", where, 0, 100),
        })

    # ---- Configurations
    configs, cfg_ids = [], {}
    for r, rec in sheet_records(wb["Configurations"]):
        where = f"Configurations row {r}"
        fid, cid = rec.get("config_id"), rec.get("crane_id")
        if not fid or is_sample(cid) or is_sample(fid):
            continue
        if fid in cfg_ids:
            errors.append(f"{where}: duplicate config_id {fid}")
            continue
        if cid not in crane_ids:
            errors.append(f"{where}: crane_id {cid!r} is not on the Cranes sheet")
            continue
        slew = rec.get("slew_range")
        if isinstance(slew, float) and slew.is_integer():
            slew = int(slew)
        cfg_ids[fid] = cid
        configs.append({
            "config_id": fid,
            "crane_id": cid,
            "config_name": rec.get("config_name") or fid,
            "support_mode": rec.get("support_mode"),
            "outrigger_span_m": num_or_none(rec, "outrigger_span_m", where, 0, 100),
            "outrigger_extension_pct": num_or_none(rec, "outrigger_extension_pct", where, 0, 100),
            "counterweight_t": num_or_none(rec, "counterweight_t", where, 0, 5000),
            "carbody_counterweight_t": num_or_none(rec, "carbody_counterweight_t", where, 0, 5000),
            "superlift_counterweight_t": num_or_none(rec, "superlift_counterweight_t", where, 0, 5000),
            "counterweight_label": rec.get("counterweight_label"),
            "notes": rec.get("notes"),
            "track_gauge_m": num_or_none(rec, "track_gauge_m", where, 0, 100),
            "slew_range": str(slew) if slew is not None else None,
            "parts_of_line": num_or_none(rec, "parts_of_line", where, 1, 40),
        })

    # ---- Load chart rows (long format + Matrix sheets)
    rows, seen = [], {}

    def add_row(where, crane_id, config_id, att, boom, jib, off, radius, cap, ang=None, h=None,
                parts=None, page=None, note=None):
        if crane_id not in crane_ids:
            errors.append(f"{where}: crane_id {crane_id!r} is not on the Cranes sheet")
            return
        if cfg_ids.get(config_id) != crane_id:
            errors.append(f"{where}: config_id {config_id!r} not found for crane {crane_id}")
            return
        if att not in ATTACHMENTS:
            errors.append(f"{where}: attachment_type {att!r} is not one of {sorted(ATTACHMENTS)}")
            return
        if boom is None or cap is None:
            errors.append(f"{where}: boom_length_m and capacity_t are required")
            return
        if radius is None and ang is None:
            errors.append(f"{where}: needs radius_m or boom_angle_deg (angle-indexed charts use boom_angle_deg only)")
            return
        if cap <= 0:
            errors.append(f"{where}: capacity must be > 0 (leave blank where the chart shows no value)")
            return
        if att in JIB_TYPES and not jib:
            errors.append(f"{where}: {att} needs jib_length_m")
            return
        key = (config_id, att, boom, jib or 0.0, off if off is not None else -1, radius, ang if radius is None else None)
        if key in seen:
            warnings.append(f"{where}: duplicate of {seen[key]} (same setup and radius) - skipped")
            return
        seen[key] = where
        rows.append({
            "crane_id": crane_id, "config_id": config_id, "attachment_type": att,
            "boom_length_m": boom, "jib_length_m": jib or None,
            "jib_offset_deg": off, "radius_m": radius, "capacity_t": cap,
            "boom_angle_deg": ang, "tip_height_m": h,
            "parts_of_line": parts, "source_page": page, "notes": note,
        })

    for r, rec in sheet_records(wb["Load_Chart"]):
        where = f"Load_Chart row {r}"
        if is_sample(rec.get("crane_id")) or is_sample(rec.get("config_id")):
            continue
        add_row(
            where, rec.get("crane_id"), rec.get("config_id"), rec.get("attachment_type"),
            num_or_none(rec, "boom_length_m", where, 0, 300),
            num_or_none(rec, "jib_length_m", where, 0, 200),
            num_or_none(rec, "jib_offset_deg", where, 0, 90),
            num_or_none(rec, "radius_m", where, 0, 300),
            num_or_none(rec, "capacity_t", where, 0, 5000),
            num_or_none(rec, "boom_angle_deg", where, 0, 90),
            num_or_none(rec, "tip_height_m", where, 0, 400),
            num_or_none(rec, "parts_of_line", where, 1, 40),
            rec.get("source_page"), rec.get("notes"),
        )

    for name in wb.sheetnames:
        if not name.lower().startswith("matrix"):
            continue
        ws = wb[name]
        meta = {clean(ws.cell(row=i, column=1).value): clean(ws.cell(row=i, column=2).value) for i in range(2, 8)}
        if is_sample(meta.get("crane_id")) or is_sample(meta.get("config_id")):
            continue
        where0 = f"{name}"
        try:
            jib = to_num(meta.get("jib_length_m"))
            off = to_num(meta.get("jib_offset_deg"))
        except ValueError:
            errors.append(f"{where0}: jib_length_m / jib_offset_deg must be numbers")
            continue
        header_row = 9
        booms = {}
        for c in range(2, ws.max_column + 1):
            v = ws.cell(row=header_row, column=c).value
            if isinstance(v, (int, float)):
                booms[c] = float(v)
        r = header_row + 1
        while isinstance(ws.cell(row=r, column=1).value, (int, float)):
            radius = float(ws.cell(row=r, column=1).value)
            for c, boom in booms.items():
                v = ws.cell(row=r, column=c).value
                if v is None or (isinstance(v, str) and not v.strip()):
                    continue
                try:
                    cap = to_num(v)
                except ValueError:
                    errors.append(f"{name}!{ws.cell(row=r, column=c).coordinate}: not a number ({v!r})")
                    continue
                add_row(f"{name}!{ws.cell(row=r, column=c).coordinate}", meta.get("crane_id"), meta.get("config_id"),
                        meta.get("attachment_type"), boom, jib, off, radius, cap)
            r += 1

    # ---- Sanity check: capacity should never increase as the radius grows (or the boom angle falls)
    groups = {}
    for r in rows:
        k = (r["config_id"], r["attachment_type"], r["boom_length_m"], r["jib_length_m"], r["jib_offset_deg"])
        groups.setdefault(k, []).append(r)
    for k, g in groups.items():
        by_radius = all(r["radius_m"] is not None for r in g)
        g.sort(key=(lambda r: r["radius_m"]) if by_radius else (lambda r: -(r["boom_angle_deg"] or 0)))
        for prev, nxt in zip(g, g[1:]):
            if nxt["capacity_t"] > prev["capacity_t"] + 1e-9:
                at = f"radius {prev['radius_m']} -> {nxt['radius_m']} m" if by_radius else f"angle {prev['boom_angle_deg']} -> {nxt['boom_angle_deg']} deg"
                warnings.append(f"Capacity rises with reach: {k[0]} / {k[1]} boom {k[2]} jib {k[3]} off {k[4]}: "
                                f"{prev['capacity_t']} -> {nxt['capacity_t']} t at {at}. Check the transcription.")

    # ---- Report
    used = {r["crane_id"] for r in rows}
    for c in cranes:
        if c["crane_id"] not in used:
            warnings.append(f"Crane {c['crane_id']} has no load chart rows - it will not be useful in the app yet")

    for w in warnings:
        print("WARNING:", w)
    if errors:
        for e in errors:
            print("ERROR:  ", e)
        print(f"\n{len(errors)} error(s) - nothing written. Fix the Excel file and run again.")
        sys.exit(1)
    if not rows:
        print("No data rows found (sample rows are skipped). Nothing written.")
        sys.exit(1)

    data = {
        "meta": {"demo": False, "source": os.path.basename(args.xlsx),
                 "generated": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), "units": "m, t, deg"},
        "cranes": cranes, "configs": configs, "rows": rows,
    }
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write("/* Generated by tools/xlsx_to_json.py - do not edit by hand. */\nwindow.CRANE_DATA = ")
        f.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        f.write(";\n")
    print(f"Wrote {out}: {len(cranes)} crane(s), {len(configs)} configuration(s), {len(rows)} chart rows.")


if __name__ == "__main__":
    main()
