#!/usr/bin/env python3
"""Write DUMMY demo data to data/crane_data.js so the site can be tried before real charts are loaded.

All capacities are made-up numbers from a simple formula. They are NOT real crane data.
Replace by running tools/xlsx_to_json.py on your filled Excel template.
"""
import json
import math
import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "crane_data.js")

cranes = [
    {"crane_id": "DEMO-TELE-100", "manufacturer": "Demo Maker", "model": "DT-100 (dummy telescopic)", "crane_type": "Telescopic",
     "max_capacity_t": 100, "max_main_boom_m": 48, "max_jib_m": 9, "pivot_offset_m": 1.4, "pivot_height_m": 3.0},
    {"crane_id": "DEMO-CRAWLER-200", "manufacturer": "Demo Maker", "model": "DC-200 (dummy crawler)", "crane_type": "Crawler (lattice)",
     "max_capacity_t": 200, "max_main_boom_m": 66, "max_jib_m": 18, "pivot_offset_m": 1.2, "pivot_height_m": 3.6},
]

configs = [
    {"config_id": "DT100-OUT-CW20", "crane_id": "DEMO-TELE-100", "config_name": "Outriggers full, CW 20 t, 360°",
     "support_mode": "Outriggers - full", "outrigger_span_m": 8.0, "counterweight_t": 20, "superlift_counterweight_t": None,
     "track_gauge_m": None, "slew_range": "360", "parts_of_line": 8},
    {"config_id": "DT100-OUT-CW12", "crane_id": "DEMO-TELE-100", "config_name": "Outriggers full, CW 12 t, 360°",
     "support_mode": "Outriggers - full", "outrigger_span_m": 8.0, "counterweight_t": 12, "superlift_counterweight_t": None,
     "track_gauge_m": None, "slew_range": "360", "parts_of_line": 8},
    {"config_id": "DC200-CW40", "crane_id": "DEMO-CRAWLER-200", "config_name": "Tracks extended, CW 40 t",
     "support_mode": "Crawler - tracks extended", "outrigger_span_m": None, "counterweight_t": 40, "superlift_counterweight_t": None,
     "track_gauge_m": 6.0, "slew_range": "360", "parts_of_line": 6},
    {"config_id": "DC200-CW40-SL60", "crane_id": "DEMO-CRAWLER-200", "config_name": "Tracks extended, CW 40 t + Superlift 60 t",
     "support_mode": "Crawler - tracks extended", "outrigger_span_m": None, "counterweight_t": 40, "superlift_counterweight_t": 60,
     "track_gauge_m": 6.0, "slew_range": "360", "parts_of_line": 6},
]

rows = []


def add(crane, cfg, att, boom, radius, cap, jib=None, off=None, ang=None, h=None):
    rows.append({"crane_id": crane, "config_id": cfg, "attachment_type": att, "boom_length_m": boom,
                 "jib_length_m": jib, "jib_offset_deg": off, "radius_m": radius, "capacity_t": cap,
                 "boom_angle_deg": ang, "tip_height_m": h})


def cap_formula(L, r, k, scale, maxc):
    return round(min(maxc, k * (1 - L / scale[0]) * scale[1] / (r + scale[2])), 1)


def main_rows(crane, cfg, booms, radii, k, scale, maxc, off, ph, rmin_deg=80, rmax_deg=18):
    for L in booms:
        for r in radii:
            lo = off + L * math.cos(math.radians(rmin_deg))
            hi = off + L * math.cos(math.radians(rmax_deg))
            if r < lo or r > hi:
                continue
            ang = math.degrees(math.acos((r - off) / L))
            add(crane, cfg, "Main boom", float(L), float(r), cap_formula(L, r, k, scale, maxc),
                ang=round(ang, 1), h=round(ph + L * math.sin(math.radians(ang)), 1))


def jib_rows(crane, cfg, att, booms, jib, offsets, k, scale, maxc, off, ph, factor):
    for L in booms:
        for o in offsets:
            for a in range(80, 19, -6):
                ar, orad = math.radians(a), math.radians(o)
                R = off + L * math.cos(ar) + jib * math.cos(ar - orad)
                h = ph + L * math.sin(ar) + jib * math.sin(ar - orad)
                q = round(cap_formula(L, R, k, scale, maxc) * factor * (1 - o / 120.0), 1)
                if q > 0:
                    add(crane, cfg, att, float(L), round(R, 1), q, jib=float(jib), off=float(o), ang=float(a), h=round(h, 1))


T_RADII = [3, 3.5, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46]
T_BOOMS = [12, 21, 30, 39, 48]
for cfg, k in (("DT100-OUT-CW20", 6.0), ("DT100-OUT-CW12", 4.6)):
    main_rows("DEMO-TELE-100", cfg, T_BOOMS, T_RADII, k, (75, 70, 1), 100, 1.4, 3.0)
    jib_rows("DEMO-TELE-100", cfg, "Offset jib", [30, 39, 48], 9, [0, 20, 40], k, (75, 70, 1), 100, 1.4, 3.0, 0.28)

C_RADII = [4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]
C_BOOMS = [30, 42, 54, 66]
for cfg, k in (("DC200-CW40", 2.2), ("DC200-CW40-SL60", 3.2)):
    main_rows("DEMO-CRAWLER-200", cfg, C_BOOMS, C_RADII, k, (110, 300, 2), 200, 1.2, 3.6, rmin_deg=78, rmax_deg=20)
    jib_rows("DEMO-CRAWLER-200", cfg, "Luffing jib", [42, 54, 66], 18, [15, 30], k, (110, 300, 2), 200, 1.2, 3.6, 0.3)

data = {"meta": {"demo": True, "source": "make_demo_data.py (dummy numbers)", "units": "m, t, deg"},
        "cranes": cranes, "configs": configs, "rows": rows}

out = os.path.abspath(OUT)
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as f:
    f.write("/* DEMO DATA - dummy numbers only. Generated by tools/make_demo_data.py */\nwindow.CRANE_DATA = ")
    f.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    f.write(";\n")
print(f"Wrote {out}: {len(cranes)} cranes, {len(configs)} configs, {len(rows)} rows (DEMO)")
