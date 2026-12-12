#!/usr/bin/env python3
"""Bundle the site into ONE self-contained HTML file (CSS, JS and data inlined).

Usage: python tools/build_single_file.py [output.html]
Handy for emailing the planner or opening it on a phone without the folder structure.
"""
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
read = lambda p: open(os.path.join(root, p), encoding="utf-8").read()

html = read("index.html")
html = html.replace('<link rel="stylesheet" href="css/style.css">', "<style>\n" + read("css/style.css") + "\n</style>")
html = html.replace('<script src="js/firebase-config.js"></script>', "<script>\n" + read("js/firebase-config.js") + "\n</script>")
html = html.replace('<script src="data/crane_data.js"></script>', "<script>\n" + read("data/crane_data.js") + "\n</script>")
html = html.replace('<script src="js/app.js"></script>', "<script>\n" + read("js/app.js") + "\n</script>")
html = html.replace('<script src="js/auth.js"></script>', "<script>\n" + read("js/auth.js") + "\n</script>")

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, "crane-planner-standalone.html")
with open(out, "w", encoding="utf-8") as f:
    f.write(html)
print("Wrote", os.path.abspath(out))
