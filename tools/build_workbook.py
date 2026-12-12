#!/usr/bin/env python3
"""Build the filled load-chart workbook from extracted PDFs + earlier hand-converted data.

Usage: python tools/build_workbook.py TEMPLATE.xlsx OUT.xlsx PDF_DIR [PREVIOUS_FILLED.xlsx]
"""
import glob, os, sys
from openpyxl import load_workbook
from openpyxl.styles import Font, PatternFill
import pdfplumber
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from extract_sany import truck_main, crawler_h

TEMPLATE, OUT, PDFDIR = sys.argv[1:4]
PREV = sys.argv[4] if len(sys.argv) > 4 else None
BASE = Font(name="Arial", size=10); NOFILL = PatternFill(fill_type=None)

cranes, configs, rows = [], [], []


def f(x):
    return int(x) if float(x).is_integer() else x


# ---------------- earlier work (STC800T5, from the xlsx supplied by the user) ----------------
if PREV:
    wb0 = load_workbook(PREV, data_only=True)
    for name, store in (("Cranes", cranes), ("Configurations", configs), ("Load_Chart", rows)):
        ws = wb0[name]
        hdr = [c.value for c in ws[1]]
        for r in ws.iter_rows(min_row=2, values_only=True):
            if r[0] is None or str(r[0]).startswith("SAMPLE"):
                continue
            store.append({h: v for h, v in zip(hdr, r) if h and h != "check"})


def pdf(key):
    return glob.glob(os.path.join(PDFDIR, f"*{key}.pdf"))[0]


def tele_text(r, i):
    return ", ".join(f"{k} {r['tele'][k][i]}%" for k in sorted(r["tele"]))


# ---------------- Sany STC1000T5 (truck, main boom, 12 counterweight pages) ----------------
CID = "SANY-STC1000T5"
with pdfplumber.open(pdf("STC1000T5")) as doc:
    pages = [(pg, truck_main(doc.pages[pg - 1], f"STC1000T5 p{pg}")) for pg in range(15, 27)]
maxcap = max(v for _, r in pages for _, _, v, _ in r["data"])
maxboom = max(b for _, r in pages for b in r["booms"])
cranes.append({"crane_id": CID, "manufacturer": "SANY", "model": "STC1000T5", "crane_type": "Telescopic",
               "max_capacity_t": maxcap, "max_main_boom_m": maxboom, "max_jib_m": None,
               "pivot_offset_m": None, "pivot_height_m": None, "source_pdf": os.path.basename(pdf("STC1000T5")),
               "notes": "Main boom charts only so far (PDF p.15-26). Boom extension + fixed jib charts (p.28-37) not yet loaded. Boom-foot offset/height and outrigger span (8.4 x 6.64 m per spec page) to be added."})
for pg, r in pages:
    cw = f(r["cw"])
    cid = f"STC1000T5-CW{cw}"
    configs.append({"config_id": cid, "crane_id": CID, "config_name": f"Outriggers {r['pct']}%, CW {cw} t, {r['slew']}°",
                    "support_mode": "Outriggers - full" if r["pct"] == 100 else "Other",
                    "outrigger_extension_pct": r["pct"], "counterweight_t": r["cw"], "slew_range": str(r["slew"]),
                    "counterweight_label": f"{cw} t", "source_page": f"p.{pg}",
                    "notes": "Chart header reads 'T 100% 360°'; '100%' read as outrigger extension (not defined in the PDF - confirm)."})
    for rad, i, v, _ in r["data"]:
        rows.append({"crane_id": CID, "config_id": cid, "attachment_type": "Main boom", "boom_length_m": r["booms"][i],
                     "jib_length_m": None, "jib_offset_deg": None, "radius_m": rad, "capacity_t": v,
                     "boom_angle_deg": None, "tip_height_m": None, "parts_of_line": r["parts"].get(i),
                     "source_page": f"p.{pg}", "notes": "Telescoping " + tele_text(r, i)})

# ---------------- Sany SCS1500A (crawler, H configuration main boom, 6 pages) ----------------
CID = "SANY-SCS1500A"
with pdfplumber.open(pdf("SCS1500A")) as doc:
    pages = [(pg, crawler_h(doc.pages[pg - 1], f"SCS1500A p{pg}")) for pg in range(25, 31)]
maxcap = max(v for _, r in pages for _, _, v, _ in r["data"])
maxboom = max(b for _, r in pages for b in r["col_boom"])
cranes.append({"crane_id": CID, "manufacturer": "SANY", "model": "SCS1500A", "crane_type": "Crawler (lattice)",
               "max_capacity_t": maxcap, "max_main_boom_m": maxboom, "max_jib_m": None,
               "pivot_offset_m": None, "pivot_height_m": None, "source_pdf": os.path.basename(pdf("SCS1500A")),
               "notes": "H (main boom) configuration only so far (PDF p.25-30). FJ fixed-jib (p.33-40) and LJ luffing-jib (p.43-52) charts not yet loaded. Grey 'strength-limited' cells are not marked. Boom-foot offset/height to be added."})
seen = {}
for pg, r in pages:
    for lab in r["cw_labels"]:
        if lab in seen:
            continue
        rear, body = (int(x) for x in lab.split("+"))
        seen[lab] = f"SCS1500A-H-CW{rear}p{body}"
        configs.append({"config_id": seen[lab], "crane_id": CID,
                        "config_name": f"H main boom, rear {rear} t + carbody {body} t", "support_mode": "Other",
                        "counterweight_t": rear, "carbody_counterweight_t": body, "counterweight_label": lab,
                        "source_page": "p.25-30",
                        "notes": "Counterweight read as 'rear + carbody' (spec page 10: rear 55 t, carbody 10x2 t)."})
    for rad, i, v, _ in r["data"]:
        rows.append({"crane_id": CID, "config_id": seen[r["cw_labels"][i]], "attachment_type": "Main boom",
                     "boom_length_m": r["col_boom"][i], "jib_length_m": None, "jib_offset_deg": None, "radius_m": rad,
                     "capacity_t": v, "boom_angle_deg": None, "tip_height_m": None, "parts_of_line": r["parts"].get(i),
                     "source_page": f"p.{pg}", "notes": r["hook"] or ""})

# ---------------- write into the template ----------------
wb = load_workbook(TEMPLATE)
for name, store in (("Cranes", cranes), ("Configurations", configs), ("Load_Chart", rows)):
    ws = wb[name]
    hdr = [c.value for c in ws[1]]
    for c in range(1, len(hdr) + 1):              # clear the grey sample row
        cell = ws.cell(row=2, column=c); cell.value = None; cell.fill = NOFILL
    for n, rec in enumerate(store, start=2):
        for c, h in enumerate(hdr, start=1):
            if h == "check":
                continue
            cell = ws.cell(row=n, column=c, value=rec.get(h)); cell.font = BASE; cell.fill = NOFILL
wb.save(OUT)
print(f"{OUT}: {len(cranes)} cranes, {len(configs)} configurations, {len(rows)} chart rows")
