/* Crane Lift Planner
 * Load chart lookup + animated side-view crane diagram.
 * Units: metres, tonnes, degrees.
 *
 * GEOMETRY ASSUMPTIONS (check against each manufacturer's chart):
 *  - Boom foot pin sits at (pivot_offset_m, pivot_height_m) from the slew centre / ground.
 *  - Radius is measured from the slew centre to the hook (load line) at the tip.
 *  - A fixed / offset / luffing jib points along (boom angle - jib offset angle).
 *    If a manufacturer defines the luffing jib angle differently, only drawGeometry()
 *    and tipPoint() need adjusting.
 *  - Capacity lookup NEVER interpolates: a radius is rounded UP to the next chart radius.
 */
(function () {
  "use strict";

  var D = window.CRANE_DATA || { meta: {}, cranes: [], configs: [], rows: [] };
  var $ = function (id) {
    return document.getElementById(id);
  };
  var EPS = 1e-6;

  function eq(a, b) {
    return a != null && b != null && Math.abs(a - b) < EPS;
  }
  function f1(n) {
    if (n == null || isNaN(n)) return "–";
    return Number(n)
      .toFixed(2)
      .replace(/(\.\d)0$/, "$1");
  }
  function parse(v) {
    if (v === "" || v == null) return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }
  function rad(d) {
    return (d * Math.PI) / 180;
  }
  function deg(r) {
    return (r * 180) / Math.PI;
  }
  function clamp(x, lo, hi) {
    return Math.max(lo, Math.min(hi, x));
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[c];
    });
  }
  var JIB_TYPES = ["Fixed jib", "Offset jib", "Luffing jib"];

  // On narrow screens the SVGs shrink, so their text is scaled up to stay readable.
  function scaleFonts(html, el, ref, hi) {
    var w = el.clientWidth || ref,
      k = clamp(ref / w, 1, hi);
    if (k < 1.03) return html;
    return html.replace(/font-size="(\d+(?:\.\d+)?)"/g, function (m, n) {
      return 'font-size="' + (n * k).toFixed(1) + '"';
    });
  }

  function updateMini(swl, r, b, a) {
    var set = function (id, v) {
      var el = $(id);
      if (el) el.textContent = v;
    };
    set("mbSwl", swl);
    set("mbR", r);
    set("mbB", b);
    set("mbA", a);
  }

  var craneMap = {},
    cfgMap = {},
    cfgOrder = {};
  D.cranes.forEach(function (c) {
    craneMap[c.crane_id] = c;
  });
  D.configs.forEach(function (c, i) {
    cfgMap[c.config_id] = c;
    cfgOrder[c.config_id] = i;
  });

  var E = {
    crane: $("crane"),
    config: $("config"),
    att: $("att"),
    boom: $("boom"),
    jib: $("jib"),
    off: $("off"),
    radius: $("radius"),
    angle: $("angle"),
    reset: $("reset"),
    play: $("play"),
    slider: $("slider"),
    sliderOut: $("sliderOut"),
    notes: $("notes"),
    readout: $("readout"),
    svg: $("diagram"),
    scene: $("scene"),
    curve: $("curve"),
    craneSummary: $("craneSummary"),
    inputsSlot: $("inputsSlot"),
    inputs: $("inputs"),
    inputsHead: $("inputsHead"),
    inputsToggle: $("inputsToggle"),
    inputsBody: $("inputsBody"),
    inputsBodyInner: document.querySelector("#inputsBody .inputs-body-inner"),
    inputsDragger: $("inputsDragger"),
    inputsBackdrop: $("inputsBackdrop"),
    thead: document.querySelector("#resTable thead"),
    tbody: document.querySelector("#resTable tbody"),
    count: $("resCount"),
  };

  var S = {
    selKey: null,
    timer: null,
    worldCrane: null,
    sliderKey: null,
    userR: null,
    userA: null,
    tableTimer: null,
  };
  var mobileInputs = {
    collapsed: false,
    fixed: false,
    userPinned: false,
    dockedH: 0,
    collapsedH: 76,
    dragging: false,
    animTimer: null,
    enterTimer: null,
  };
  var reduceMotion =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------------ */
  /* Selection + dependent dropdowns                                     */
  /* ------------------------------------------------------------------ */
  function sel() {
    return {
      crane: E.crane.value,
      config: E.config.value,
      att: E.att.value,
      boom: E.boom.value,
      jib: E.jib.value,
      off: E.off.value,
    };
  }

  function rowMatches(r, s, skip) {
    if (r.crane_id !== s.crane) return false;
    if (skip !== "config" && s.config && r.config_id !== s.config) return false;
    if (skip !== "att" && s.att && r.attachment_type !== s.att) return false;
    if (
      skip !== "boom" &&
      s.boom !== "" &&
      !eq(r.boom_length_m, parseFloat(s.boom))
    )
      return false;
    if (skip !== "jib" && s.jib !== "") {
      if (s.jib === "none") {
        if (r.jib_length_m) return false;
      } else if (!eq(r.jib_length_m, parseFloat(s.jib))) return false;
    }
    if (
      skip !== "off" &&
      s.off !== "" &&
      !eq(r.jib_offset_deg, parseFloat(s.off))
    )
      return false;
    return true;
  }

  var cselMap = {};

  function closeAllCustomSelects(exceptEl) {
    Object.keys(cselMap).forEach(function (id) {
      var c = cselMap[id];
      if (!c || c.el === exceptEl) return;
      c.wrap.classList.remove("open");
      c.panel.hidden = true;
      c.btn.setAttribute("aria-expanded", "false");
    });
  }

  function configParts(id) {
    var cfg = cfgMap[id];
    if (!cfg) return { title: id, badges: [], btnText: id, search: id };
    var raw = cfg.config_name || id;
    var badges = [];
    if (cfg.outrigger_span_m || cfg.outrigger_extension_pct != null) {
      var oTxt = "Outriggers";
      if (cfg.outrigger_span_m) oTxt += " " + f1(cfg.outrigger_span_m) + " m";
      if (cfg.outrigger_extension_pct != null)
        oTxt += " (" + f1(cfg.outrigger_extension_pct) + "%)";
      badges.push({ cls: "", text: oTxt });
    } else if (cfg.track_gauge_m) {
      badges.push({ cls: "", text: "Tracks " + f1(cfg.track_gauge_m) + " m" });
    } else if (cfg.support_mode && cfg.support_mode !== "Other") {
      badges.push({ cls: "", text: cfg.support_mode });
    }

    if (cfg.counterweight_t != null && cfg.carbody_counterweight_t != null) {
      badges.push({
        cls: "cw",
        text:
          "CW " +
          f1(cfg.counterweight_t) +
          " + " +
          f1(cfg.carbody_counterweight_t) +
          " t",
      });
    } else if (cfg.counterweight_label) {
      var cl = String(cfg.counterweight_label);
      badges.push({
        cls: "cw",
        text: "CW " + cl + (/t$/i.test(cl) ? "" : " t"),
      });
    } else if (cfg.counterweight_t != null) {
      badges.push({ cls: "cw", text: "CW " + f1(cfg.counterweight_t) + " t" });
    }

    if (cfg.superlift_counterweight_t > 0) {
      badges.push({
        cls: "sl",
        text: "SL " + f1(cfg.superlift_counterweight_t) + " t",
      });
    }
    if (cfg.slew_range) {
      badges.push({
        cls: "slew",
        text: cfg.slew_range === "360" ? "360°" : String(cfg.slew_range),
      });
    }

    var title = raw
      .replace(/,\s*360°/gi, "")
      .replace(/,\s*CW\s+[\d.+]+\s*t(?=\s*,|\s*$)/gi, "")
      .replace(/^\s*[,·-]+\s*|\s*[,·-]+\s*$/g, "")
      .trim();
    if (!title || title.length < 3) title = raw;
    var shortBtn = raw;
    return {
      title: title,
      badges: badges,
      btnText: shortBtn,
      search: (
        raw +
        " " +
        badges
          .map(function (b) {
            return b.text;
          })
          .join(" ")
      ).toLowerCase(),
    };
  }

  function enhanceSelect(el, isCfg) {
    if (!el || cselMap[el.id]) return;
    el.classList.add("native-select");
    el.setAttribute("tabindex", "-1");
    el.setAttribute("aria-hidden", "true");

    var wrap = document.createElement("div");
    wrap.className = "csel";
    el.parentNode.insertBefore(wrap, el);
    wrap.appendChild(el);

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = el.id + "_btn";
    btn.className = "csel-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML =
      '<span class="csel-val"></span><svg class="csel-chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    var parentLbl = el.closest("label");
    if (parentLbl) parentLbl.htmlFor = btn.id;

    var panel = document.createElement("div");
    panel.className = "csel-panel";
    panel.hidden = true;

    var searchWrap = document.createElement("div");
    searchWrap.className = "csel-search-wrap";
    searchWrap.hidden = true;
    var searchInp = document.createElement("input");
    searchInp.type = "text";
    searchInp.className = "csel-search";
    searchInp.autocomplete = "off";
    searchInp.placeholder = isCfg
      ? "Filter configurations..."
      : "Filter options...";
    searchWrap.appendChild(searchInp);

    var list = document.createElement("div");
    list.className = "csel-list";
    list.setAttribute("role", "listbox");

    panel.appendChild(searchWrap);
    panel.appendChild(list);
    wrap.appendChild(btn);
    wrap.appendChild(panel);

    var ctx = {
      el: el,
      wrap: wrap,
      btn: btn,
      valSpan: btn.querySelector(".csel-val"),
      panel: panel,
      searchWrap: searchWrap,
      searchInp: searchInp,
      list: list,
      isCfg: !!isCfg,
      activeIdx: -1,
    };
    cselMap[el.id] = ctx;

    function positionPanel() {
      var r = btn.getBoundingClientRect();
      var vw = window.innerWidth,
        vh = window.innerHeight;
      var w = Math.min(vw - 20, Math.max(r.width, isCfg ? 360 : r.width));
      var left = clamp(r.left, 10, Math.max(10, vw - w - 10));
      panel.style.width = w + "px";
      panel.style.left = left + "px";
      var spaceBelow = vh - r.bottom - 12;
      var spaceAbove = r.top - 12;
      if (spaceBelow < 220 && spaceAbove > spaceBelow) {
        panel.style.top = "auto";
        panel.style.bottom = vh - r.top + 4 + "px";
        list.style.maxHeight =
          Math.min(300, Math.max(140, spaceAbove - 50)) + "px";
      } else {
        panel.style.bottom = "auto";
        panel.style.top = r.bottom + 4 + "px";
        list.style.maxHeight =
          Math.min(300, Math.max(140, spaceBelow - 50)) + "px";
      }
    }

    function openPanel() {
      closeAllCustomSelects(el);
      var pm = $("profileMenu"),
        pb = $("profileBtn");
      if (pm && !pm.hidden) {
        pm.hidden = true;
        if (pb) pb.setAttribute("aria-expanded", "false");
      }
      wrap.classList.add("open");
      panel.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      searchInp.value = "";
      renderCustomOptions(ctx, "");
      positionPanel();
      if (!searchWrap.hidden && window.innerWidth > 900) searchInp.focus();
    }

    btn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (panel.hidden) openPanel();
      else closeAllCustomSelects();
    });

    btn.addEventListener("keydown", function (ev) {
      if (ev.key === "ArrowDown" || ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        if (panel.hidden) openPanel();
      }
    });

    searchInp.addEventListener("input", function () {
      renderCustomOptions(ctx, searchInp.value);
    });
    searchInp.addEventListener("click", function (ev) {
      ev.stopPropagation();
    });
    panel.addEventListener("click", function (ev) {
      ev.stopPropagation();
    });
    panel.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        closeAllCustomSelects();
        btn.focus();
        return;
      }
      var opts = Array.prototype.slice.call(list.querySelectorAll(".csel-opt"));
      if (!opts.length) return;
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        ctx.activeIdx = (ctx.activeIdx + 1) % opts.length;
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        ctx.activeIdx = (ctx.activeIdx - 1 + opts.length) % opts.length;
      } else if (
        ev.key === "Enter" &&
        ctx.activeIdx >= 0 &&
        opts[ctx.activeIdx]
      ) {
        ev.preventDefault();
        opts[ctx.activeIdx].click();
        return;
      } else return;
      opts.forEach(function (o, idx) {
        o.classList.toggle("active", idx === ctx.activeIdx);
      });
      if (opts[ctx.activeIdx])
        opts[ctx.activeIdx].scrollIntoView({ block: "nearest" });
    });
  }

  function renderCustomOptions(ctx, query) {
    var q = String(query || "")
      .trim()
      .toLowerCase();
    var opts = Array.prototype.slice.call(ctx.el.options);
    ctx.searchWrap.hidden = opts.length <= 8;
    ctx.list.innerHTML = "";
    ctx.activeIdx = -1;
    var count = 0;

    opts.forEach(function (opt) {
      var val = opt.value;
      var parts = ctx.isCfg && val ? configParts(val) : null;
      var hay = parts ? parts.search : opt.textContent.toLowerCase();
      if (q && val !== "" && hay.indexOf(q) === -1) return;

      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "option");
      var isSel = ctx.el.value === val;
      b.setAttribute("aria-selected", isSel ? "true" : "false");
      b.className =
        "csel-opt" +
        (isSel ? " selected" : "") +
        (val === "" ? " is-any-opt" : "") +
        (parts ? " is-cfg" : "");

      var main = document.createElement("span");
      main.className = "csel-opt-main";
      var t = document.createElement("span");
      t.className = "csel-opt-title";
      t.textContent = parts
        ? parts.title
        : val === "" && ctx.isCfg
          ? opt.textContent + " (" + Math.max(0, opts.length - 1) + " setups)"
          : opt.textContent;
      main.appendChild(t);

      if (parts && parts.badges.length) {
        var bg = document.createElement("span");
        bg.className = "csel-badges";
        parts.badges.forEach(function (bd) {
          var sp = document.createElement("span");
          sp.className = "csel-badge " + bd.cls;
          sp.textContent = bd.text;
          bg.appendChild(sp);
        });
        main.appendChild(bg);
      }

      b.appendChild(main);
      if (isSel) {
        var chk = document.createElement("span");
        chk.className = "csel-check";
        chk.innerHTML = "&#10003;";
        b.appendChild(chk);
      }

      b.addEventListener("click", function () {
        var changed = ctx.el.value !== val;
        ctx.el.value = val;
        syncCustomSelect(ctx.el);
        closeAllCustomSelects();
        ctx.btn.focus();
        if (changed)
          ctx.el.dispatchEvent(new Event("change", { bubbles: true }));
      });

      ctx.list.appendChild(b);
      count++;
    });

    if (!count) {
      var emp = document.createElement("div");
      emp.className = "csel-empty";
      emp.textContent = "No matching options";
      ctx.list.appendChild(emp);
    }
  }

  function syncCustomSelect(el) {
    var ctx = el && cselMap[el.id];
    if (!ctx) return;
    var opt = el.options[el.selectedIndex] || el.options[0];
    var val = opt ? opt.value : "";
    var txt = opt ? opt.textContent : "";
    if (ctx.isCfg && val) txt = configParts(val).btnText;
    ctx.valSpan.textContent = txt;
    ctx.btn.classList.toggle("is-any", val === "");
    if (!ctx.panel.hidden) renderCustomOptions(ctx, ctx.searchInp.value);
  }

  function fillSelect(el, items, anyLabel) {
    var prev = el.value;
    el.innerHTML = "";
    el.appendChild(new Option(anyLabel, ""));
    items.forEach(function (it) {
      el.appendChild(new Option(it.label, it.value));
    });
    el.value = items.some(function (i) {
      return i.value === prev;
    })
      ? prev
      : "";
    syncCustomSelect(el);
  }

  function uniq(arr) {
    return arr.filter(function (v, i) {
      return arr.indexOf(v) === i;
    });
  }
  function numSort(a, b) {
    return a - b;
  }

  function cfgLabel(id) {
    var c = cfgMap[id];
    return c ? c.config_name || id : id;
  }

  function refreshOptions() {
    for (var pass = 0; pass < 2; pass++) {
      var s = sel();
      var pool = function (skip) {
        return D.rows.filter(function (r) {
          return rowMatches(r, s, skip);
        });
      };

      var cfgIds = uniq(
        pool("config").map(function (r) {
          return r.config_id;
        }),
      ).sort(function (a, b) {
        return (cfgOrder[a] || 0) - (cfgOrder[b] || 0);
      });
      fillSelect(
        E.config,
        cfgIds.map(function (id) {
          return { value: id, label: cfgLabel(id) };
        }),
        "Any / not known",
      );

      var atts = uniq(
        pool("att").map(function (r) {
          return r.attachment_type;
        }),
      );
      fillSelect(
        E.att,
        atts.map(function (a) {
          return { value: a, label: a };
        }),
        "Any / not known",
      );

      var booms = uniq(
        pool("boom").map(function (r) {
          return r.boom_length_m;
        }),
      ).sort(numSort);
      fillSelect(
        E.boom,
        booms.map(function (b) {
          return { value: String(b), label: f1(b) + " m" };
        }),
        "Any / not known",
      );

      var jr = pool("jib");
      var jibs = uniq(
        jr
          .filter(function (r) {
            return r.jib_length_m;
          })
          .map(function (r) {
            return r.jib_length_m;
          }),
      ).sort(numSort);
      var jitems = [];
      if (
        jr.some(function (r) {
          return !r.jib_length_m;
        })
      )
        jitems.push({ value: "none", label: "No jib" });
      jibs.forEach(function (j) {
        jitems.push({ value: String(j), label: f1(j) + " m" });
      });
      fillSelect(E.jib, jitems, "Any / not known");

      var offs = uniq(
        pool("off")
          .filter(function (r) {
            return r.jib_offset_deg != null;
          })
          .map(function (r) {
            return r.jib_offset_deg;
          }),
      ).sort(numSort);
      fillSelect(
        E.off,
        offs.map(function (o) {
          return { value: String(o), label: f1(o) + "°" };
        }),
        "Any / not known",
      );
    }
  }

  /* ------------------------------------------------------------------ */
  /* Geometry                                                            */
  /* ------------------------------------------------------------------ */
  function geomRadius(a, L, J, o, off) {
    // a, o in radians
    return off + L * Math.cos(a) + (J ? J * Math.cos(a - o) : 0);
  }
  function geomHeight(a, L, J, o, ph) {
    return ph + L * Math.sin(a) + (J ? J * Math.sin(a - o) : 0);
  }
  function solveAngle(R, L, J, o, off) {
    // returns degrees + limit flag
    var lo = 0,
      hi = rad(89);
    var rMax = geomRadius(lo, L, J, o, off),
      rMin = geomRadius(hi, L, J, o, off);
    if (R >= rMax) return { a: 0, limited: R > rMax + 0.05 ? "far" : null };
    if (R <= rMin) return { a: 89, limited: R < rMin - 0.05 ? "near" : null };
    for (var i = 0; i < 60; i++) {
      var mid = (lo + hi) / 2;
      if (geomRadius(mid, L, J, o, off) > R) lo = mid;
      else hi = mid;
    }
    return { a: deg((lo + hi) / 2), limited: null };
  }

  /* ------------------------------------------------------------------ */
  /* Lookup                                                              */
  /* ------------------------------------------------------------------ */
  function buildGroups(rows) {
    var m = {},
      order = [];
    rows.forEach(function (r) {
      var k = [
        r.config_id,
        r.attachment_type,
        r.boom_length_m,
        r.jib_length_m || 0,
        r.jib_offset_deg == null ? "" : r.jib_offset_deg,
      ].join("|");
      if (!m[k]) {
        m[k] = {
          key: k,
          crane: r.crane_id,
          config_id: r.config_id,
          att: r.attachment_type,
          b: r.boom_length_m,
          j: r.jib_length_m || 0,
          o: r.jib_offset_deg == null ? 0 : r.jib_offset_deg,
          pts: [],
        };
        order.push(k);
      }
      m[k].pts.push(r);
    });
    var arr = order.map(function (k) {
      return m[k];
    });
    arr.forEach(function (g) {
      g.mode = g.pts.every(function (p) {
        return p.radius_m != null;
      })
        ? "radius"
        : "angle";
      if (g.mode === "angle")
        g.pts = g.pts.filter(function (p) {
          return p.boom_angle_deg != null;
        });
      g.pts.sort(function (x, y) {
        return g.mode === "angle"
          ? x.boom_angle_deg - y.boom_angle_deg
          : x.radius_m - y.radius_m;
      });
    });
    arr.sort(function (x, y) {
      return (
        (cfgOrder[x.config_id] || 0) - (cfgOrder[y.config_id] || 0) ||
        String(x.att).localeCompare(String(y.att)) ||
        x.b - y.b ||
        x.j - y.j ||
        x.o - y.o
      );
    });
    return arr;
  }

  // Never interpolated. A radius (or boom angle) that falls between two chart entries takes the LOWER of the
  // two neighbouring capacities. Normally that is the next larger radius, but some charts rise slightly at
  // very short radii (structure-limited), where rounding up would give a higher, unsafe value.
  function lookup(g, key) {
    var pts = g.pts,
      n = pts.length;
    if (key == null) return { pt: null, status: "none" };
    var kv = function (p) {
      return g.mode === "angle" ? p.boom_angle_deg : p.radius_m;
    };
    var first = kv(pts[0]),
      last = kv(pts[n - 1]),
      i;
    var lower = function (a, b) {
      return a.capacity_t <= b.capacity_t ? a : b;
    };
    if (g.mode === "radius") {
      if (key > last + EPS) return { pt: null, status: "beyond" };
      if (key <= first + EPS)
        return { pt: pts[0], status: key < first - EPS ? "below" : "ok" };
      for (i = 1; i < n; i++) {
        if (eq(kv(pts[i]), key)) return { pt: pts[i], status: "ok" };
        if (kv(pts[i]) > key)
          return {
            pt: lower(pts[i - 1], pts[i]),
            a: pts[i - 1],
            b: pts[i],
            status: "between",
          };
      }
    }
    if (key < first - EPS) return { pt: null, status: "beyond" }; // angle below chart = radius beyond chart
    if (key > last + EPS) return { pt: null, status: "above" };
    for (i = 0; i < n; i++) {
      if (eq(kv(pts[i]), key)) return { pt: pts[i], status: "ok" };
      if (kv(pts[i]) > key)
        return {
          pt: lower(pts[i - 1], pts[i]),
          a: pts[i - 1],
          b: pts[i],
          status: "between",
        };
    }
    return { pt: pts[n - 1], status: "ok" };
  }

  // The value that indexes this group's chart (radius or angle), from whatever the user entered.
  function effKey(g, c) {
    var off = craneMap[g.crane].pivot_offset_m || 0;
    if (g.mode === "radius") {
      if (c.R != null) return c.R;
      if (c.A != null) return geomRadius(rad(c.A), g.b, g.j, rad(g.o), off);
      return null;
    }
    if (c.A != null) return c.A;
    if (c.R != null) return solveAngle(c.R, g.b, g.j, rad(g.o), off).a;
    return null;
  }

  function computeAll() {
    var s = sel();
    var R = parse(E.radius.value),
      A = parse(E.angle.value);
    var crane = craneMap[s.crane];
    var notes = [];
    var rows = D.rows.filter(function (r) {
      return rowMatches(r, s, null);
    });

    // Radius + angle known, boom unknown -> estimate the boom length, use the next longer chart boom.
    if (
      s.boom === "" &&
      R != null &&
      A != null &&
      A > 0 &&
      A < 90 &&
      (s.jib === "" || s.jib === "none") &&
      (s.att === "" || JIB_TYPES.indexOf(s.att) < 0)
    ) {
      var need = (R - (crane.pivot_offset_m || 0)) / Math.cos(rad(A));
      var booms = uniq(
        rows
          .filter(function (r) {
            return !r.jib_length_m;
          })
          .map(function (r) {
            return r.boom_length_m;
          }),
      ).sort(numSort);
      var pick = null;
      for (var i = 0; i < booms.length; i++) {
        if (booms[i] >= need - 0.05) {
          pick = booms[i];
          break;
        }
      }
      if (pick != null) {
        rows = rows.filter(function (r) {
          return !r.jib_length_m && eq(r.boom_length_m, pick);
        });
        notes.push({
          t:
            "Boom length needed for " +
            f1(R) +
            " m at " +
            f1(A) +
            "° ≈ " +
            f1(need) +
            " m. Next longer chart boom (" +
            f1(pick) +
            " m) is shown.",
        });
      } else {
        notes.push({
          t:
            "Boom length needed for " +
            f1(R) +
            " m at " +
            f1(A) +
            "° ≈ " +
            f1(need) +
            " m, which is longer than any chart boom.",
          bad: true,
        });
      }
    }
    return {
      s: s,
      R: R,
      A: A,
      crane: crane,
      rows: rows,
      groups: buildGroups(rows),
      notes: notes,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Results table                                                       */
  /* ------------------------------------------------------------------ */
  function renderTable(c) {
    var hasKey = c.R != null || c.A != null;
    var heads = [
      "Configuration",
      "Attachment",
      "Boom (m)",
      "Jib (m)",
      "Offset (°)",
      hasKey ? "Chart point" : "Chart range",
      hasKey ? "SWL (t)" : "SWL range (t)",
      "Note",
    ];
    var numCols = { 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 };
    E.thead.innerHTML =
      "<tr>" +
      heads
        .map(function (h, i) {
          return (
            '<th class="' + (numCols[i] ? "num" : "") + '">' + esc(h) + "</th>"
          );
        })
        .join("") +
      "</tr>";

    var LIMIT = 400;
    var html = "";
    c.groups.slice(0, LIMIT).forEach(function (g) {
      var byAngle = g.mode === "angle",
        unit = byAngle ? "°" : " m";
      var kv = function (p) {
        return byAngle ? p.boom_angle_deg : p.radius_m;
      };
      var first = g.pts[0],
        last = g.pts[g.pts.length - 1];
      var qs = g.pts.map(function (p) {
        return p.capacity_t;
      });
      var head = [
        esc(cfgLabel(g.config_id)),
        esc(g.att),
        f1(g.b),
        g.j ? f1(g.j) : "–",
        JIB_TYPES.indexOf(g.att) >= 0 ? f1(g.o) : "–",
      ];
      var cells,
        capCls = "cap";
      if (hasKey) {
        var key = effKey(g, c),
          lk = lookup(g, key),
          note = "";
        if (lk.status === "below")
          note = "Below chart minimum – value for " + f1(kv(first)) + unit;
        else if (lk.status === "beyond")
          note = byAngle
            ? "Angle below chart minimum (" +
              f1(kv(first)) +
              "°): radius beyond chart"
            : "Beyond chart (max " + f1(kv(last)) + " m)";
        else if (lk.status === "above")
          note = "Angle above chart maximum (" + f1(kv(last)) + "°)";
        else if (lk.status === "between")
          note =
            "Between " +
            f1(kv(lk.a)) +
            " and " +
            f1(kv(lk.b)) +
            unit +
            ": lower value used";
        if (byAngle && c.A == null)
          note += (note ? "; " : "") + "angle calculated from radius";
        cells = head.concat([
          lk.pt ? f1(kv(lk.pt)) + unit : "–",
          lk.pt ? "<b>" + f1(lk.pt.capacity_t) + "</b>" : "n/a",
          esc(note),
        ]);
        if (!lk.pt) capCls = "cap none";
      } else {
        cells = head.concat([
          f1(kv(first)) + " – " + f1(kv(last)) + unit,
          f1(Math.max.apply(null, qs)) + " → " + f1(Math.min.apply(null, qs)),
          g.pts.length + " chart points" + (byAngle ? " (by boom angle)" : ""),
        ]);
      }
      html +=
        '<tr data-key="' +
        esc(g.key) +
        '" tabindex="0" class="' +
        (g.key === S.selKey ? "sel" : "") +
        '">' +
        cells
          .map(function (v, i) {
            var cls = numCols[i] ? "num" : "";
            if (i === 6) cls += " " + capCls;
            if (i === 7) cls += " note";
            return '<td class="' + cls + '">' + v + "</td>";
          })
          .join("") +
        "</tr>";
    });
    E.tbody.innerHTML =
      html ||
      '<tr><td colspan="8" class="note">No chart entries match these inputs.</td></tr>';
    E.count.textContent =
      c.groups.length +
      " matching setup" +
      (c.groups.length === 1 ? "" : "s") +
      (c.groups.length > LIMIT ? " (showing first " + LIMIT + ")" : "");
  }

  /* ------------------------------------------------------------------ */
  /* World / drawing                                                     */
  /* ------------------------------------------------------------------ */
  var W = { xmin: -11, xmax: 60, ymin: -4.2, ymax: 30, S: 14, vbH: 500 };

  // The picture is fitted to the selected setup (its boom + jib), so short booms are drawn large.
  function hasDerrickMast(crane, cfg) {
    if (!/^Crawler/.test(crane.crane_type || "") || !cfg) return false;
    if (cfg.superlift_counterweight_t > 0) return true;
    return /\b(SSL|HSSL|LSL|SWSL|HSWSL|SFSL|SFVL|LFVL|SLD|SLDB|SD|SDB|SDWB|SDWV|SDWVB)\b/i.test(
      (cfg.config_id || "") + " " + (cfg.config_name || ""),
    );
  }

  function setupWorld(g, cfg) {
    var crane = craneMap[g.crane];
    var off = crane.pivot_offset_m || 0,
      ph = crane.pivot_height_m || 3;
    var L = Math.max(g.b || 0, 10),
      J = g.j || 0;
    var reach = off + L + J;
    var derrick = hasDerrickMast(crane, cfg);
    var hmax = Math.max(
      ph + (L + J) * 0.98,
      derrick ? ph + clamp(L * 0.42, 15, 30) : 0,
      J > 0.2 ? ph + L + clamp(J * 0.26, 4, 11) : 0,
    );
    W.xmin = derrick ? -17 : -11;
    W.xmax = reach + Math.max(9, reach * 0.14);
    W.S = 1000 / (W.xmax - W.xmin);
    W.ymin = -134 / W.S; // fixed strip below the ground for dimensions + ruler
    W.ymax = Math.max(hmax + 3.5, 12);
    W.vbH = (W.ymax - W.ymin) * W.S;
    E.svg.setAttribute("viewBox", "0 0 1000 " + Math.round(W.vbH));
  }

  function P(x, y) {
    return [(x - W.xmin) * W.S, (W.ymax - y) * W.S];
  }
  function pt2(x, y) {
    var p = P(x, y);
    return p[0].toFixed(1) + "," + p[1].toFixed(1);
  }
  function line(x1, y1, x2, y2, a) {
    var A = P(x1, y1),
      B = P(x2, y2);
    return (
      '<line x1="' +
      A[0].toFixed(1) +
      '" y1="' +
      A[1].toFixed(1) +
      '" x2="' +
      B[0].toFixed(1) +
      '" y2="' +
      B[1].toFixed(1) +
      '" ' +
      (a || "") +
      "/>"
    );
  }
  function rect(x1, y1, x2, y2, a) {
    var A = P(x1, y2),
      B = P(x2, y1);
    return (
      '<rect x="' +
      A[0].toFixed(1) +
      '" y="' +
      A[1].toFixed(1) +
      '" width="' +
      (B[0] - A[0]).toFixed(1) +
      '" height="' +
      (B[1] - A[1]).toFixed(1) +
      '" ' +
      (a || "") +
      "/>"
    );
  }
  function circ(x, y, r, a) {
    var A = P(x, y);
    return (
      '<circle cx="' +
      A[0].toFixed(1) +
      '" cy="' +
      A[1].toFixed(1) +
      '" r="' +
      (r * W.S).toFixed(1) +
      '" ' +
      (a || "") +
      "/>"
    );
  }
  function text(x, y, s, a) {
    var A = P(x, y);
    return (
      '<text x="' +
      A[0].toFixed(1) +
      '" y="' +
      A[1].toFixed(1) +
      '" ' +
      (a || "") +
      ">" +
      s +
      "</text>"
    );
  }
  function poly(pts, a) {
    return (
      '<polygon points="' +
      pts
        .map(function (p) {
          return pt2(p[0], p[1]);
        })
        .join(" ") +
      '" ' +
      (a || "") +
      "/>"
    );
  }
  function polyline(pts, a) {
    return (
      '<polyline points="' +
      pts
        .map(function (p) {
          return pt2(p[0], p[1]);
        })
        .join(" ") +
      '" fill="none" ' +
      (a || "") +
      "/>"
    );
  }

  var YEL = "#f2b705",
    YELD = "#b88a00",
    DARK = "#2f343b",
    MID = "#4a515a";
  var HALO =
    'stroke="#fff" stroke-width="4" paint-order="stroke" stroke-linejoin="round"';

  function drawBase(o, m) {
    var cr = m.crane,
      cfg = m.cfg || {},
      crawler = /^Crawler/.test(cr.crane_type || "");
    var ph = cr.pivot_height_m || (crawler ? 3.6 : 3.0),
      off = cr.pivot_offset_m || 0;
    var top,
      cwTxt = "";
    if (cfg.counterweight_label) {
      var lab = String(cfg.counterweight_label);
      cwTxt = "CW " + lab + (/t$/i.test(lab) ? "" : " t");
    } else if (cfg.counterweight_t)
      cwTxt = "CW " + f1(cfg.counterweight_t) + " t";

    if (!crawler) {
      var out = /outrigger/i.test(
        (cfg.support_mode || "") + " " + (cfg.config_name || ""),
      );
      o.push(rect(-6.8, 1.0, 5.2, 2.0, 'fill="' + MID + '" rx="4"'));
      o.push(
        poly(
          [
            [-6.8, 2.0],
            [-6.8, 3.4],
            [-5.5, 3.4],
            [-4.9, 2.0],
          ],
          'fill="' + YEL + '" stroke="' + YELD + '"',
        ),
      );
      o.push(
        poly(
          [
            [-6.5, 2.2],
            [-6.5, 3.2],
            [-5.7, 3.2],
            [-5.3, 2.2],
          ],
          'fill="#bcd7ee"',
        ),
      );
      var wy = out ? 0.95 : 0.75;
      [-5.6, -4.2, -0.4, 1.0, 4.2].forEach(function (x) {
        o.push(circ(x, wy, 0.75, 'fill="' + DARK + '" stroke="#111"'));
        o.push(circ(x, wy, 0.3, 'fill="#9aa1a9"'));
      });
      if (out) {
        [-6.3, 4.9].forEach(function (x) {
          o.push(
            rect(x - 0.17, 0.15, x + 0.17, 1.0, 'fill="#9aa1a9" stroke="#555"'),
          );
          o.push(rect(x - 0.85, 0, x + 0.85, 0.2, 'fill="' + DARK + '"'));
        });
      }
      top = Math.max(3.6, ph + 0.5);
      o.push(rect(-2.8, 2.0, 2.8, 2.45, 'fill="' + DARK + '"'));
      o.push(
        rect(-3.6, 2.45, 2.4, top, 'fill="' + YEL + '" stroke="' + YELD + '"'),
      );
      o.push(
        poly(
          [
            [2.4, 2.45],
            [2.4, top + 0.3],
            [3.9, top + 0.3],
            [4.4, 2.45],
          ],
          'fill="' + YEL + '" stroke="' + YELD + '"',
        ),
      );
      o.push(
        poly(
          [
            [2.65, 2.9],
            [2.65, top + 0.1],
            [3.75, top + 0.1],
            [4.05, 2.9],
          ],
          'fill="#bcd7ee"',
        ),
      );
      o.push(rect(-4.9, 2.45, -3.6, top - 0.3, 'fill="' + DARK + '"'));
      if (cwTxt)
        o.push(
          text(
            -4.25,
            top + 0.5,
            cwTxt,
            'font-size="17" font-weight="700" text-anchor="middle" fill="#1b2430" ' +
              HALO,
          ),
        );
    } else {
      o.push(rect(-4.4, 0, 4.4, 1.7, 'fill="' + DARK + '" rx="14"'));
      for (var i = 0; i < 5; i++)
        o.push(circ(-3.2 + i * 1.6, 0.85, 0.5, 'fill="#5b636d" stroke="#222"'));
      o.push(
        circ(-3.7, 0.85, 0.85, 'fill="none" stroke="#6b737d" stroke-width="3"'),
      );
      o.push(
        circ(3.7, 0.85, 0.85, 'fill="none" stroke="#6b737d" stroke-width="3"'),
      );
      o.push(rect(-3.2, 1.7, 3.2, 2.3, 'fill="' + MID + '"'));
      top = Math.max(4.0, ph + 0.6);
      o.push(
        rect(-3.4, 2.3, 2.6, top, 'fill="' + YEL + '" stroke="' + YELD + '"'),
      );
      o.push(
        poly(
          [
            [2.6, 2.3],
            [2.6, top + 0.25],
            [4.1, top + 0.25],
            [4.5, 2.3],
          ],
          'fill="' + YEL + '" stroke="' + YELD + '"',
        ),
      );
      o.push(
        poly(
          [
            [2.85, 2.8],
            [2.85, top + 0.05],
            [3.95, top + 0.05],
            [4.2, 2.8],
          ],
          'fill="#bcd7ee"',
        ),
      );
      o.push(rect(-6.2, 2.3, -3.4, top - 0.5, 'fill="' + DARK + '"'));
      if (cwTxt)
        o.push(
          text(
            -4.8,
            top + 0.55,
            cwTxt,
            'font-size="16" font-weight="700" text-anchor="middle" fill="#1b2430" ' +
              HALO,
          ),
        );
    }
    o.push(
      circ(off, ph, 0.3, 'fill="' + DARK + '" stroke="#fff" stroke-width="2"'),
    );
  }

  function drawTeleBoom(o, x0, y0, a, L) {
    var u = [Math.cos(a), Math.sin(a)];
    var secs = [
      { e: 1.0, w: 0.34, c: "#f7cf3d" },
      { e: 0.8, w: 0.5, c: "#f4bf17" },
      { e: 0.6, w: 0.66, c: "#f2b705" },
      { e: 0.4, w: 0.82, c: "#e5a900" },
    ];
    secs.forEach(function (s) {
      var x2 = x0 + u[0] * L * s.e,
        y2 = y0 + u[1] * L * s.e;
      o.push(
        line(
          x0,
          y0,
          x2,
          y2,
          'stroke="' +
            YELD +
            '" stroke-width="' +
            (s.w * W.S + 3).toFixed(1) +
            '" stroke-linecap="butt"',
        ),
      );
      o.push(
        line(
          x0,
          y0,
          x2,
          y2,
          'stroke="' +
            s.c +
            '" stroke-width="' +
            (s.w * W.S).toFixed(1) +
            '" stroke-linecap="butt"',
        ),
      );
    });
  }

  function drawLattice(o, x0, y0, a, L, w0, w1, col) {
    if (L < 0.2) return;
    var u = [Math.cos(a), Math.sin(a)],
      n = [-Math.sin(a), Math.cos(a)];
    var N = Math.max(3, Math.round(L / 1.5));
    var up = [],
      lo = [];
    for (var k = 0; k <= N; k++) {
      var t = k / N,
        w = w0 + (w1 - w0) * t,
        cx = x0 + u[0] * L * t,
        cy = y0 + u[1] * L * t;
      up.push([cx + (n[0] * w) / 2, cy + (n[1] * w) / 2]);
      lo.push([cx - (n[0] * w) / 2, cy - (n[1] * w) / 2]);
    }
    o.push(
      poly(
        up.concat(lo.slice().reverse()),
        'fill="' + col + '" fill-opacity="0.22"',
      ),
    );
    var d = "";
    for (k = 0; k < N; k++) {
      d +=
        "M" + pt2(up[k][0], up[k][1]) + "L" + pt2(lo[k + 1][0], lo[k + 1][1]);
      d +=
        "M" + pt2(lo[k][0], lo[k][1]) + "L" + pt2(up[k + 1][0], up[k + 1][1]);
    }
    d += "M" + pt2(up[N][0], up[N][1]) + "L" + pt2(lo[N][0], lo[N][1]);
    o.push(
      '<path d="' +
        d +
        '" fill="none" stroke="' +
        col +
        '" stroke-width="1.6"/>',
    );
    o.push(polyline(up, 'stroke="' + YELD + '" stroke-width="3.2"'));
    o.push(polyline(lo, 'stroke="' + YELD + '" stroke-width="3.2"'));
  }

  function draw(c) {
    var m = c.meta,
      cr = m.crane,
      o = [];
    var off = cr.pivot_offset_m || 0,
      ph =
        cr.pivot_height_m || (/^Crawler/.test(cr.crane_type || "") ? 3.6 : 3.0);
    var lattice = /lattice/i.test(cr.crane_type || "");
    var a = c.a,
      L = c.L,
      J = c.J,
      jo = c.o;

    o.push(
      '<rect width="1000" height="' +
        Math.round(W.vbH) +
        '" fill="url(#sky)"/>',
    );
    var gy = P(0, 0)[1];
    o.push(
      '<rect x="0" y="' +
        gy.toFixed(1) +
        '" width="1000" height="' +
        Math.max(0, W.vbH - gy).toFixed(1) +
        '" fill="#d6cbb9"/>',
    );
    o.push(line(W.xmin, 0, W.xmax, 0, 'stroke="#7a6a58" stroke-width="2"'));
    var px = 1 / W.S; // one pixel in metres
    var narrow = (E.svg.clientWidth || 900) < 600;
    var rstep = (W.xmax > 60 ? 10 : 5) * (narrow ? 2 : 1);
    for (var x = 0; x <= W.xmax; x += rstep) {
      o.push(line(x, 0, x, -8 * px, 'stroke="#7a6a58" stroke-width="1.5"'));
      if (x > 0)
        o.push(
          text(
            x,
            -120 * px,
            x + " m",
            'font-size="14" text-anchor="middle" fill="#7a6a58"',
          ),
        );
    }

    drawBase(o, m);

    var rope =
      'stroke="#2b343d" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
    var top = Math.max(4.0, ph + 0.6);
    var cfg = m.cfg || {};
    var derrick = hasDerrickMast(cr, cfg);

    // Lower mast (rear A-frame gantry) + Upper mast / Superlift mast + single rigging rope
    var tx = off + L * Math.cos(a),
      ty = ph + L * Math.sin(a);
    if (lattice) {
      // Lower mast (A-frame gantry on superstructure)
      var gx = -2.6,
        gy = top + clamp(L * 0.11, 2.8, 5.2);
      o.push(
        line(
          -0.4,
          top,
          gx,
          gy,
          'stroke="' + DARK + '" stroke-width="3.2" stroke-linecap="round"',
        ),
      );
      o.push(
        line(
          -3.2,
          top,
          gx,
          gy,
          'stroke="' + DARK + '" stroke-width="3.2" stroke-linecap="round"',
        ),
      );
      o.push(
        circ(
          gx,
          gy,
          0.22,
          'fill="' + DARK + '" stroke="#fff" stroke-width="1.5"',
        ),
      );

      if (derrick) {
        // Upper mast = tall Superlift / Derrick lattice mast leaning rearward
        var smAng = rad(107),
          smL = clamp(L * 0.4, 14, 28);
        var sx0 = -0.5,
          sy0 = top;
        var smx = sx0 + smL * Math.cos(smAng),
          smy = sy0 + smL * Math.sin(smAng);
        drawLattice(o, sx0, sy0, smAng, smL, 0.78, 0.42, "#b88a00");
        o.push(
          circ(
            smx,
            smy,
            0.24,
            'fill="' + DARK + '" stroke="#fff" stroke-width="1.8"',
          ),
        );
        // Single rope: rear winch -> lower mast -> upper/SL mast -> boom tip
        o.push(
          polyline(
            [
              [-3.8, top - 0.3],
              [gx, gy],
              [smx, smy],
              [tx, ty],
            ],
            rope,
          ),
        );

        if (cfg.superlift_counterweight_t > 0) {
          var slx = -12.5,
            sly = 1.65;
          o.push(line(smx, smy, slx, sly + 1.0, rope));
          o.push(
            line(
              slx,
              sly + 1.0,
              slx - 1.2,
              sly,
              'stroke="#2b343d" stroke-width="1.5"',
            ),
          );
          o.push(
            line(
              slx,
              sly + 1.0,
              slx + 1.2,
              sly,
              'stroke="#2b343d" stroke-width="1.5"',
            ),
          );
          o.push(
            line(
              -6.2,
              top - 0.7,
              slx + 1.7,
              0.9,
              'stroke="' + DARK + '" stroke-width="2.2"',
            ),
          );
          o.push(
            rect(
              slx - 1.7,
              0.15,
              slx + 1.7,
              sly,
              'fill="' + DARK + '" stroke="#111"',
            ),
          );
          o.push(
            text(
              slx,
              sly + 1.55,
              "SL " + f1(cfg.superlift_counterweight_t) + " t",
              'font-size="16" font-weight="700" text-anchor="middle" fill="#1b2430" ' +
                HALO,
            ),
          );
        }
      } else {
        // Upper mast = live mast above boom foot
        var umAng = clamp(a + rad(26), rad(98), rad(116)),
          umL = clamp(L * 0.18, 4.2, 10.5);
        var ux0 = off - 0.35,
          uy0 = ph + 0.35;
        var umx = ux0 + umL * Math.cos(umAng),
          umy = uy0 + umL * Math.sin(umAng);
        drawLattice(o, ux0, uy0, umAng, umL, 0.55, 0.32, "#b88a00");
        o.push(
          circ(
            umx,
            umy,
            0.2,
            'fill="' + DARK + '" stroke="#fff" stroke-width="1.5"',
          ),
        );
        // Single rope: rear winch -> lower mast -> upper mast -> boom tip
        o.push(
          polyline(
            [
              [-3.6, top - 0.3],
              [gx, gy],
              [umx, umy],
              [tx, ty],
            ],
            rope,
          ),
        );
      }
    }

    // main boom
    if (lattice) drawLattice(o, off, ph, a, L, 1.1, 0.55, "#d9a400");
    else drawTeleBoom(o, off, ph, a, L);

    // jib + luffing struts + single rope around them
    var fx = tx,
      fy = ty,
      ja = a - jo;
    if (J > 0.2) {
      fx = tx + J * Math.cos(ja);
      fy = ty + J * Math.sin(ja);
      if (m.isLuffing) {
        var stL = clamp(J * 0.25, 3.8, 10.0);
        var rsAng = clamp(a + rad(32), rad(95), rad(128));
        var fsAng = Math.min(
          rsAng - rad(16),
          Math.max(ja + rad(28), (a + ja) / 2 + rad(24)),
        );
        var rsx = tx + stL * Math.cos(rsAng),
          rsy = ty + stL * Math.sin(rsAng);
        var fsx = tx + stL * 0.92 * Math.cos(fsAng),
          fsy = ty + stL * 0.92 * Math.sin(fsAng);
        // Backstay single rope from rear chord of boom -> rear strut -> front strut -> jib tip
        var bxMid = off + L * 0.5 * Math.cos(a) - Math.sin(a) * 0.45;
        var byMid = ph + L * 0.5 * Math.sin(a) + Math.cos(a) * 0.45;
        if (lattice)
          o.push(
            polyline(
              [
                [bxMid, byMid],
                [rsx, rsy],
                [fsx, fsy],
                [fx, fy],
              ],
              rope,
            ),
          );
        else
          o.push(
            polyline(
              [
                [tx, ty],
                [rsx, rsy],
                [fsx, fsy],
                [fx, fy],
              ],
              rope,
            ),
          );
        drawLattice(o, tx, ty, rsAng, stL, 0.42, 0.24, "#6b737d");
        drawLattice(o, tx, ty, fsAng, stL * 0.92, 0.42, 0.24, "#6b737d");
        o.push(
          circ(
            rsx,
            rsy,
            0.18,
            'fill="' + DARK + '" stroke="#fff" stroke-width="1.5"',
          ),
        );
        o.push(
          circ(
            fsx,
            fsy,
            0.18,
            'fill="' + DARK + '" stroke="#fff" stroke-width="1.5"',
          ),
        );
      } else if (J >= 4) {
        var jmL = clamp(J * 0.22, 2.2, 5.2);
        var jmAng = (a + ja) / 2 + rad(36);
        var jmx = tx + jmL * Math.cos(jmAng),
          jmy = ty + jmL * Math.sin(jmAng);
        var bxStay = off + L * 0.62 * Math.cos(a) - Math.sin(a) * 0.35;
        var byStay = ph + L * 0.62 * Math.sin(a) + Math.cos(a) * 0.35;
        o.push(
          polyline(
            [
              [bxStay, byStay],
              [jmx, jmy],
              [fx, fy],
            ],
            rope,
          ),
        );
        o.push(
          line(
            tx,
            ty,
            jmx,
            jmy,
            'stroke="' + DARK + '" stroke-width="2.6" stroke-linecap="round"',
          ),
        );
        o.push(
          circ(
            jmx,
            jmy,
            0.16,
            'fill="' + DARK + '" stroke="#fff" stroke-width="1.3"',
          ),
        );
      }
      drawLattice(o, tx, ty, ja, J, 0.7, 0.35, "#d9a400");
      o.push(
        circ(
          tx,
          ty,
          0.22,
          'fill="' + DARK + '" stroke="#fff" stroke-width="2"',
        ),
      );
    }
    o.push(
      circ(fx, fy, 0.22, 'fill="' + DARK + '" stroke="#fff" stroke-width="2"'),
    );

    // hook + load
    var hy = Math.max(3.4, fy - Math.min(10, Math.max(3, fy * 0.45)));
    if (hy > fy - 0.6) hy = fy - 0.6;
    o.push(line(fx, fy, fx, hy + 0.9, 'stroke="#222" stroke-width="2"'));
    o.push(rect(fx - 0.4, hy, fx + 0.4, hy + 0.9, 'fill="#222" rx="3"'));
    o.push(
      circ(fx, hy - 0.2, 0.22, 'fill="none" stroke="#222" stroke-width="3"'),
    );
    if (hy >= 2.7) {
      o.push(
        line(
          fx,
          hy - 0.4,
          fx - 0.8,
          hy - 1.4,
          'stroke="#555" stroke-width="1.5"',
        ),
      );
      o.push(
        line(
          fx,
          hy - 0.4,
          fx + 0.8,
          hy - 1.4,
          'stroke="#555" stroke-width="1.5"',
        ),
      );
      o.push(
        rect(
          fx - 0.8,
          hy - 2.6,
          fx + 0.8,
          hy - 1.4,
          'fill="#6b7785" stroke="#333"',
        ),
      );
      o.push(
        text(
          fx - 1.3,
          hy - 1.7,
          m.capTxt,
          'font-size="19" font-weight="700" text-anchor="end" fill="#17803d" ' +
            HALO,
        ),
      );
    }

    // dimensions
    var dim = 'stroke="#246b45" stroke-width="1.6"';
    var dash = 'stroke="#246b45" stroke-width="1.2" stroke-dasharray="6 5"';
    var yR = -26 * px,
      tk = 7 * px;
    o.push(
      line(
        0,
        0,
        0,
        5.0,
        'stroke="#555" stroke-width="1.2" stroke-dasharray="10 4 2 4"',
      ),
    );
    o.push(line(0, yR, fx, yR, dim));
    o.push(line(0, yR - tk, 0, yR + tk, dim));
    o.push(line(fx, yR - tk, fx, yR + tk, dim));
    o.push(line(fx, 0, fx, yR - tk, dash));
    o.push(
      text(
        fx / 2,
        -68 * px,
        "R = " + f1(c.R) + " m",
        'font-size="18" font-weight="700" text-anchor="middle" fill="#246b45" ' +
          HALO,
      ),
    );

    var xh = fx + 26 * px;
    o.push(line(xh, 0, xh, fy, dim));
    o.push(line(xh - tk, 0, xh + tk, 0, dim));
    o.push(line(xh - tk, fy, xh + tk, fy, dim));
    o.push(line(fx, fy, xh + tk, fy, dash));
    o.push(
      text(
        xh + 12 * px,
        fy / 2,
        "H = " + f1(c.H) + " m",
        'font-size="18" font-weight="700" fill="#246b45" ' + HALO,
      ),
    );

    // angle arc
    var ar = Math.min(5, Math.max(2.2, L * 0.28));
    if (a > 0.02) {
      o.push(
        line(
          off,
          ph,
          off + ar + 1.5,
          ph,
          'stroke="#444" stroke-width="1.2" stroke-dasharray="6 5"',
        ),
      );
      var A1 = P(off + ar, ph),
        A2 = P(off + ar * Math.cos(a), ph + ar * Math.sin(a));
      o.push(
        '<path d="M' +
          A1[0].toFixed(1) +
          "," +
          A1[1].toFixed(1) +
          " A" +
          (ar * W.S).toFixed(1) +
          "," +
          (ar * W.S).toFixed(1) +
          " 0 0 0 " +
          A2[0].toFixed(1) +
          "," +
          A2[1].toFixed(1) +
          '" fill="none" stroke="#b42318" stroke-width="2.2"/>',
      );
      o.push(
        text(
          off + (ar + 0.8) * Math.cos(a / 2) + 0.6,
          ph + (ar + 0.8) * Math.sin(a / 2) - 0.2,
          f1(deg(a)) + "°",
          'font-size="17" font-weight="700" fill="#b42318" ' + HALO,
        ),
      );
    }

    // length labels along boom / jib
    function along(x0, y0, ang, len, label) {
      var gap = 0.5 + 16 * px;
      var cx = x0 + (Math.cos(ang) * len) / 2 - Math.sin(ang) * gap,
        cy = y0 + (Math.sin(ang) * len) / 2 + Math.cos(ang) * gap;
      var Pp = P(cx, cy);
      return (
        '<text x="' +
        Pp[0].toFixed(1) +
        '" y="' +
        Pp[1].toFixed(1) +
        '" font-size="16" font-weight="700" text-anchor="middle" fill="#1b2430" ' +
        HALO +
        ' transform="rotate(' +
        (-deg(ang)).toFixed(1) +
        " " +
        Pp[0].toFixed(1) +
        " " +
        Pp[1].toFixed(1) +
        ')">' +
        label +
        "</text>"
      );
    }
    if (L > 3) o.push(along(off, ph, a, L, "Boom " + f1(L) + " m"));
    if (J > 2) {
      var jLbl = "Jib " + f1(J) + " m";
      if (!m.isLuffing && m.jibOffDeg) jLbl += " @ " + f1(m.jibOffDeg) + "°";
      o.push(along(tx, ty, ja, J, jLbl));
    }

    E.scene.innerHTML = scaleFonts(o.join(""), E.svg, 700, 2.0);
  }

  /* ------------------------------------------------------------------ */
  /* Animation                                                           */
  /* ------------------------------------------------------------------ */
  var cur = null,
    raf = null;
  var KEYS = ["a", "L", "J", "o", "R", "H"];

  function animateTo(t, ms) {
    if (raf) cancelAnimationFrame(raf);
    if (!cur || reduceMotion || !ms) {
      cur = {};
      KEYS.forEach(function (k) {
        cur[k] = t[k];
      });
      cur.meta = t.meta;
      draw(cur);
      return;
    }
    var from = {};
    KEYS.forEach(function (k) {
      from[k] = cur[k];
    });
    cur.meta = t.meta;
    var t0 = performance.now();
    function step(now) {
      var k = Math.min(1, (now - t0) / ms);
      k = 1 - Math.pow(1 - k, 3);
      KEYS.forEach(function (key) {
        cur[key] = from[key] + (t[key] - from[key]) * k;
      });
      draw(cur);
      if (k < 1) raf = requestAnimationFrame(step);
    }
    raf = requestAnimationFrame(step);
  }

  /* ------------------------------------------------------------------ */
  /* Stage (readout + diagram + curve)                                   */
  /* ------------------------------------------------------------------ */
  function setReadout(items) {
    E.readout.innerHTML = items
      .map(function (i) {
        return (
          '<div class="tile ' +
          (i.cls || "") +
          '"><span>' +
          esc(i.k) +
          "</span><b>" +
          esc(i.v) +
          "</b></div>"
        );
      })
      .join("");
  }

  function setNotes(list) {
    E.notes.innerHTML = list
      .map(function (n) {
        return '<p class="' + (n.bad ? "bad" : "") + '">' + esc(n.t) + "</p>";
      })
      .join("");
  }

  function selectedGroup() {
    var r = null;
    (S.groups || []).forEach(function (x) {
      if (x.key === S.selKey) r = x;
    });
    return r;
  }

  function smoothChartAngle(g, key, off, isLuff) {
    var angPts = g.pts.filter(function (p) {
      return p.boom_angle_deg != null;
    });
    if (angPts.length) {
      if (
        isLuff &&
        angPts.every(function (p) {
          return eq(p.boom_angle_deg, angPts[0].boom_angle_deg);
        })
      ) {
        return { a: angPts[0].boom_angle_deg, limited: null };
      }
      if (key <= angPts[0].radius_m + EPS)
        return { a: angPts[0].boom_angle_deg, limited: null };
      var last = angPts[angPts.length - 1];
      if (key >= last.radius_m - EPS)
        return { a: last.boom_angle_deg, limited: null };
      for (var i = 1; i < angPts.length; i++) {
        var p0 = angPts[i - 1],
          p1 = angPts[i];
        if (key <= p1.radius_m + EPS) {
          var span = p1.radius_m - p0.radius_m;
          var t = span > EPS ? (key - p0.radius_m) / span : 0;
          return {
            a:
              p0.boom_angle_deg +
              (p1.boom_angle_deg - p0.boom_angle_deg) * clamp(t, 0, 1),
            limited: null,
          };
        }
      }
    }
    return solveAngle(key, g.b, g.j, isLuff ? rad(22) : rad(g.o), off);
  }

  function updateStage(c, opts) {
    var g = selectedGroup();
    if (!g) {
      setReadout([]);
      setNotes(
        c.notes.concat([
          { t: "No chart data matches these inputs.", bad: true },
        ]),
      );
      E.scene.innerHTML = "";
      E.curve.innerHTML = "";
      E.sliderOut.textContent = "–";
      updateMini("–", "–", "–", "–");
      return;
    }
    var crane = craneMap[g.crane],
      cfg = cfgMap[g.config_id] || {};
    var off = crane.pivot_offset_m || 0,
      ph =
        crane.pivot_height_m ||
        (/^Crawler/.test(crane.crane_type || "") ? 3.6 : 3.0);
    var notes = c.notes.slice();
    var byAngle = g.mode === "angle";
    $("sliderLbl").textContent = byAngle ? "Boom angle" : "Radius";
    $("curveTitle").textContent = byAngle
      ? "Capacity vs boom angle"
      : "Capacity vs radius";
    var kv = function (p) {
      return byAngle ? p.boom_angle_deg : p.radius_m;
    };
    var kFirst = kv(g.pts[0]),
      kLast = kv(g.pts[g.pts.length - 1]);

    // the slider walks the chart's own index: radius for radius charts, boom angle for angle charts
    var key = effKey(g, c);
    if (S.sliderKey !== g.key) {
      E.slider.min = kFirst;
      E.slider.max = kLast;
      E.slider.step = byAngle ? 0.5 : 0.1;
      E.slider.value =
        key != null ? clamp(key, kFirst, kLast) : byAngle ? kLast : kFirst;
      S.sliderKey = g.key;
    }
    if (key == null) key = parseFloat(E.slider.value);
    else E.slider.value = clamp(key, kFirst, kLast);
    E.sliderOut.textContent = f1(key) + (byAngle ? "°" : " m");

    var lk = lookup(g, key);
    var exact = !!(lk.pt && eq(kv(lk.pt), key));
    var isLuff = g.att === "Luffing jib" && g.j > 0.2;
    var R,
      ang,
      limited = null,
      visO = rad(g.o);
    if (byAngle) {
      ang = key;
      R = geomRadius(rad(ang), g.b, g.j, rad(g.o), off);
    } else {
      R = key;
      var sol = smoothChartAngle(g, R, off, isLuff);
      ang = sol.a;
      limited = sol.limited;
    }
    if (g.j > 0.2) {
      if (isLuff) {
        var dx = R - (off + g.b * Math.cos(rad(ang)));
        var jaRad = Math.acos(clamp(dx / g.j, -0.35, 0.99));
        visO = Math.max(rad(15), rad(ang) - jaRad);
      } else if (Math.abs(g.o) < 8) {
        // Visually separate 0-degree jibs/extensions so boom and jib never look parallel
        visO = rad(14);
      }
    }
    var H =
      exact && lk.pt.tip_height_m != null
        ? lk.pt.tip_height_m
        : geomHeight(rad(ang), g.b, g.j, isLuff ? visO : rad(g.o), ph);

    if (lk.status === "below")
      notes.push({
        t:
          "Radius " +
          f1(R) +
          " m is below the smallest chart radius; the value for " +
          f1(kFirst) +
          " m is shown.",
      });
    if (lk.status === "beyond")
      notes.push(
        byAngle
          ? {
              t:
                "Boom angle " +
                f1(key) +
                "° is below the chart minimum (" +
                f1(kFirst) +
                "°), i.e. a radius beyond the chart: no rated capacity.",
              bad: true,
            }
          : {
              t:
                "Radius " +
                f1(R) +
                " m is beyond the chart (max " +
                f1(kLast) +
                " m): no rated capacity.",
              bad: true,
            },
      );
    if (lk.status === "above")
      notes.push({
        t:
          "Boom angle " +
          f1(key) +
          "° is above the highest chart angle (" +
          f1(kLast) +
          "°): no rated capacity listed.",
        bad: true,
      });
    if (limited === "far")
      notes.push({
        t: "This radius is beyond the geometric reach of this boom/jib (boom drawn horizontal).",
        bad: true,
      });
    if (limited === "near")
      notes.push({
        t: "This radius needs a boom angle above 89° for this boom/jib (drawn at 89°).",
        bad: true,
      });
    if (lk.status === "between")
      notes.push({
        t:
          (byAngle
            ? "Boom angle " + f1(key) + "°"
            : "Radius " + f1(key) + " m") +
          " is between chart entries " +
          f1(kv(lk.a)) +
          (byAngle ? "°" : " m") +
          " (" +
          f1(lk.a.capacity_t) +
          " t) and " +
          f1(kv(lk.b)) +
          (byAngle ? "°" : " m") +
          " (" +
          f1(lk.b.capacity_t) +
          " t). The lower value, " +
          f1(lk.pt.capacity_t) +
          " t, is shown; nothing is interpolated.",
      });
    var converted = byAngle
      ? c.A == null && c.R != null
      : c.R == null && c.A != null;
    if (converted)
      notes.push({
        t:
          (byAngle
            ? "Boom angle calculated from the radius"
            : "Radius calculated from the boom angle") +
          " using assumed geometry" +
          (crane.pivot_offset_m == null
            ? " (boom-foot offset is not set for this crane, so this is approximate)."
            : "."),
      });
    else if (byAngle && crane.pivot_offset_m == null)
      notes.push({
        t: "Radius shown is calculated from the boom angle; the boom-foot offset is not set for this crane, so it is approximate.",
      });
    if (c.R != null && c.A != null && c.s.boom !== "")
      notes.push({
        t:
          "Both radius and boom angle were entered; this chart is indexed by " +
          (byAngle ? "angle, so the angle" : "radius, so the radius") +
          " is used.",
      });
    var chartNote = (lk.pt && lk.pt.notes) || g.pts[0].notes;
    if (chartNote) notes.push({ t: "Chart note: " + chartNote });
    if (cfg.notes) notes.push({ t: "Setup note: " + cfg.notes });

    var capTxt = lk.pt ? f1(lk.pt.capacity_t) + " t" : "–";
    var tiles = [
      {
        k: "Rated capacity (SWL)",
        v: lk.pt ? f1(lk.pt.capacity_t) + " t" : "No chart value",
        cls: "swl" + (lk.pt ? "" : " none"),
      },
      { k: byAngle ? "Radius (calculated)" : "Radius", v: f1(R) + " m" },
      { k: "Boom length", v: f1(g.b) + " m" },
      { k: "Jib", v: g.j ? f1(g.j) + " m @ " + f1(g.o) + "°" : "None" },
      { k: "Boom angle", v: f1(ang) + "°" },
      { k: "Tip height", v: f1(H) + " m" },
    ];
    if (
      g.pts.some(function (p) {
        return p.parts_of_line != null;
      })
    ) {
      tiles.push({
        k: "Max parts of line",
        v: lk.pt && lk.pt.parts_of_line ? String(lk.pt.parts_of_line) : "–",
      });
    }
    if (cfg.counterweight_label || cfg.counterweight_t != null) {
      var cl = cfg.counterweight_label
        ? String(cfg.counterweight_label)
        : f1(cfg.counterweight_t);
      tiles.push({ k: "Counterweight", v: cl + (/t$/i.test(cl) ? "" : " t") });
    }
    if (cfg.counterweight_t != null && cfg.carbody_counterweight_t != null)
      tiles.push({
        k: "Rear / carbody CW",
        v:
          f1(cfg.counterweight_t) +
          " / " +
          f1(cfg.carbody_counterweight_t) +
          " t",
      });
    if (cfg.superlift_counterweight_t)
      tiles.push({
        k: "Superlift CW",
        v: f1(cfg.superlift_counterweight_t) + " t",
      });
    if (cfg.outrigger_extension_pct != null)
      tiles.push({
        k: "Outrigger ext.",
        v: f1(cfg.outrigger_extension_pct) + " %",
      });
    if (cfg.support_mode && cfg.support_mode !== "Other")
      tiles.push({ k: "Support", v: cfg.support_mode });
    if (cfg.outrigger_span_m)
      tiles.push({ k: "Outrigger span", v: f1(cfg.outrigger_span_m) + " m" });
    if (cfg.slew_range)
      tiles.push({ k: "Slew range", v: String(cfg.slew_range) });
    setReadout(tiles);
    updateMini(
      lk.pt ? f1(lk.pt.capacity_t) + " t" : "n/a",
      f1(R) + " m",
      f1(g.b) + " m",
      f1(ang) + "°",
    );
    setNotes(notes);

    if (S.worldKey !== g.key) {
      if (S.worldCrane !== g.crane) cur = null; // new crane: redraw instantly, no tween from the old one
      setupWorld(g, cfg);
      S.worldCrane = g.crane;
      S.worldKey = g.key;
    }
    var ms = opts && opts.instant ? 0 : 420;
    animateTo(
      {
        a: rad(ang),
        L: g.b,
        J: g.j,
        o: visO,
        R: R,
        H: H,
        meta: {
          crane: crane,
          cfg: cfg,
          capTxt: capTxt,
          jibOffDeg: g.o,
          isLuffing: isLuff,
        },
      },
      ms,
    );
    renderCurve(g, key, lk);
  }

  function niceStep(x) {
    var p = Math.pow(10, Math.floor(Math.log(x) / Math.LN10)),
      f = x / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }

  function renderCurve(g, key, lk) {
    var Wd = 640,
      Ht = 262,
      mg = { l: 48, r: 16, t: 14, b: 62 };
    var byAngle = g.mode === "angle";
    var pts = g.pts;
    var kv = function (p) {
      return byAngle ? p.boom_angle_deg : p.radius_m;
    };
    var xs = pts.map(kv);
    var xmin = byAngle ? Math.floor((Math.min.apply(null, xs) - 2) / 5) * 5 : 0;
    var xmax = byAngle
      ? Math.ceil((Math.max.apply(null, xs) + 2) / 5) * 5
      : Math.max.apply(null, xs) * 1.04;
    var qmax =
      Math.max.apply(
        null,
        pts.map(function (p) {
          return p.capacity_t;
        }),
      ) * 1.1;
    var X = function (v) {
      return mg.l + ((v - xmin) / (xmax - xmin)) * (Wd - mg.l - mg.r);
    };
    var Y = function (q) {
      return Ht - mg.b - (q / qmax) * (Ht - mg.t - mg.b);
    };
    var o = [];
    var sx = niceStep((xmax - xmin) / 6),
      sy = niceStep(qmax / 5);
    for (var v = Math.ceil(xmin / sx) * sx; v <= xmax + 1e-9; v += sx) {
      o.push(
        '<line x1="' +
          X(v) +
          '" y1="' +
          Y(0) +
          '" x2="' +
          X(v) +
          '" y2="' +
          Y(qmax) +
          '" stroke="#dfede3"/>',
      );
      o.push(
        '<text x="' +
          X(v) +
          '" y="' +
          (Ht - mg.b + 15) +
          '" font-size="11" text-anchor="middle" fill="#4b6857">' +
          +v.toFixed(2) +
          "</text>",
      );
    }
    for (v = 0; v <= qmax; v += sy) {
      o.push(
        '<line x1="' +
          X(xmin) +
          '" y1="' +
          Y(v) +
          '" x2="' +
          X(xmax) +
          '" y2="' +
          Y(v) +
          '" stroke="#dfede3"/>',
      );
      o.push(
        '<text x="' +
          (mg.l - 6) +
          '" y="' +
          (Y(v) + 4) +
          '" font-size="11" text-anchor="end" fill="#4b6857">' +
          +v.toFixed(2) +
          "</text>",
      );
    }
    o.push(
      '<text x="' +
        Wd / 2 +
        '" y="' +
        (Ht - 8) +
        '" font-size="12" text-anchor="middle" fill="#4b6857">' +
        (byAngle ? "Boom angle (°)" : "Radius (m)") +
        "</text>",
    );
    o.push(
      '<text x="12" y="' +
        Ht / 2 +
        '" font-size="12" text-anchor="middle" fill="#4b6857" transform="rotate(-90 12 ' +
        Ht / 2 +
        ')">SWL (t)</text>',
    );
    // Stepped line that matches the lookup rule: between two chart entries the lower capacity applies.
    var d = "M" + X(kv(pts[0])) + "," + Y(pts[0].capacity_t);
    for (var i = 1; i < pts.length; i++) {
      var mn = Math.min(pts[i - 1].capacity_t, pts[i].capacity_t); // value used between two chart entries
      d +=
        "L" +
        X(kv(pts[i - 1])) +
        "," +
        Y(mn) +
        "L" +
        X(kv(pts[i])) +
        "," +
        Y(mn) +
        "L" +
        X(kv(pts[i])) +
        "," +
        Y(pts[i].capacity_t);
    }
    o.push(
      '<path d="' + d + '" fill="none" stroke="#2e7d4f" stroke-width="2"/>',
    );
    pts.forEach(function (p) {
      o.push(
        '<circle cx="' +
          X(kv(p)) +
          '" cy="' +
          Y(p.capacity_t) +
          '" r="2.8" fill="#2e7d4f"/>',
      );
    });
    if (key != null && key >= xmin && key <= xmax) {
      o.push(
        '<line x1="' +
          X(key) +
          '" y1="' +
          Y(0) +
          '" x2="' +
          X(key) +
          '" y2="' +
          Y(qmax) +
          '" stroke="#b42318" stroke-dasharray="5 4"/>',
      );
      if (lk && lk.pt)
        o.push(
          '<circle cx="' +
            X(key) +
            '" cy="' +
            Y(lk.pt.capacity_t) +
            '" r="5" fill="#b42318" stroke="#fff" stroke-width="1.5"/>',
        );
    }
    E.curve.innerHTML = scaleFonts(o.join(""), E.curve, 560, 1.7);
  }

  /* ------------------------------------------------------------------ */
  /* Update cycle + events                                               */
  /* ------------------------------------------------------------------ */
  function update(opts) {
    var c = computeAll();
    S.groups = c.groups;
    if (
      !c.groups.some(function (g) {
        return g.key === S.selKey;
      })
    )
      S.selKey = c.groups.length ? c.groups[0].key : null;
    updateCraneSummary();
    if (!(opts && opts.skipTable)) renderTable(c);
    updateStage(c, opts);
  }

  function stopPlay() {
    clearTimeout(S.tableTimer);
    if (S.timer) {
      clearInterval(S.timer);
      S.timer = null;
    }
    E.play.innerHTML = "&#9654; Play chart";
  }

  function togglePlay() {
    if (S.timer) {
      stopPlay();
      return;
    }
    var g = selectedGroup();
    if (!g) return;
    var byAngle = g.mode === "angle";
    var off = (craneMap[g.crane] && craneMap[g.crane].pivot_offset_m) || 0;
    var targetR = S.userR,
      targetA = S.userA;
    var hasTarget = targetR != null || targetA != null;
    var seq = [];

    if (byAngle) {
      var allAng = g.pts.slice().reverse(); // steep (short radius) -> flat (long radius)
      if (hasTarget) {
        var goalA =
          targetA != null
            ? targetA
            : solveAngle(targetR, g.b, g.j, rad(g.o), off).a;
        allAng.forEach(function (p) {
          if (p.boom_angle_deg > goalA + EPS)
            seq.push({ a: p.boom_angle_deg, r: null });
        });
        seq.push(
          targetA != null ? { a: targetA, r: null } : { a: null, r: targetR },
        );
      } else {
        allAng.forEach(function (p) {
          seq.push({ a: p.boom_angle_deg, r: null });
        });
      }
    } else {
      if (hasTarget) {
        var goalR =
          targetR != null
            ? targetR
            : geomRadius(rad(targetA), g.b, g.j, rad(g.o), off);
        g.pts.forEach(function (p) {
          if (p.radius_m < goalR - EPS) seq.push({ r: p.radius_m, a: null });
        });
        seq.push(
          targetR != null ? { r: targetR, a: null } : { r: null, a: targetA },
        );
      } else {
        g.pts.forEach(function (p) {
          seq.push({ r: p.radius_m, a: null });
        });
      }
    }

    if (!seq.length) return;
    var i = 0;
    E.play.innerHTML = "&#9632; Stop";
    var tick = function () {
      if (i >= seq.length) {
        stopPlay();
        return;
      }
      var step = seq[i++];
      E.radius.value = step.r != null ? step.r : "";
      E.angle.value = step.a != null ? step.a : "";
      update();
    };
    tick();
    S.timer = setInterval(tick, 750);
  }

  function resetFiltersAndInputs() {
    ["config", "att", "boom", "jib", "off"].forEach(function (k) {
      E[k].value = "";
      if (E[k].options.length) E[k].selectedIndex = 0;
      syncCustomSelect(E[k]);
    });
    E.radius.value = "";
    E.angle.value = "";
    S.userR = null;
    S.userA = null;
    S.selKey = null;
    S.sliderKey = null;
    S.worldCrane = null;
    S.worldKey = null;
    cur = null;
    refreshOptions();
    update();
  }

  function onCraneChange() {
    stopPlay();
    resetFiltersAndInputs();
  }

  function updateCraneSummary() {
    if (!E.craneSummary) return;
    var cr = craneMap[E.crane.value];
    if (!cr) {
      E.craneSummary.innerHTML = "";
      return;
    }
    var cfgCount = D.configs.filter(function (c) {
      return c.crane_id === cr.crane_id;
    }).length;
    E.craneSummary.innerHTML =
      '<div class="csum-head">Selected crane specs</div>' +
      '<div class="csum-grid">' +
      '<div class="csum-item"><span>Type</span><b>' +
      esc(cr.crane_type || "–") +
      "</b></div>" +
      '<div class="csum-item"><span>Max SWL</span><b>' +
      (cr.max_capacity_t != null ? f1(cr.max_capacity_t) + " t" : "–") +
      "</b></div>" +
      '<div class="csum-item"><span>Max boom</span><b>' +
      (cr.max_main_boom_m != null ? f1(cr.max_main_boom_m) + " m" : "–") +
      "</b></div>" +
      '<div class="csum-item"><span>Max jib</span><b>' +
      (cr.max_jib_m != null ? f1(cr.max_jib_m) + " m" : "None") +
      "</b></div>" +
      "</div>" +
      '<p class="csum-src">' +
      cfgCount +
      " configuration" +
      (cfgCount === 1 ? "" : "s") +
      " available</p>";
  }

  function isMobile() {
    return window.innerWidth <= 900;
  }

  function maxFixedBodyH() {
    return Math.max(180, window.innerHeight - 108);
  }

  function measureFullBodyH() {
    var inner = E.inputsBodyInner;
    var h =
      (inner ? inner.offsetHeight : 0) ||
      (E.inputsBody ? E.inputsBody.scrollHeight : 0) ||
      420;
    return mobileInputs.fixed ? Math.min(h, maxFixedBodyH()) : h;
  }

  function clearBodyInline() {
    if (!E.inputsBody) return;
    E.inputsBody.style.height = "";
    E.inputsBody.style.opacity = "";
    E.inputsBody.style.marginTop = "";
    E.inputsBody.style.overflow = "";
  }

  function setInputsCollapsed(targetCollapsed, opts) {
    if (!E.inputs || !E.inputsBody) return;
    opts = opts || {};
    clearTimeout(mobileInputs.animTimer);
    if (opts.instant || reduceMotion) {
      E.inputs.classList.add("no-body-anim");
      clearBodyInline();
      E.inputs.classList.toggle("is-collapsed", targetCollapsed);
      void E.inputs.offsetHeight;
      requestAnimationFrame(function () {
        if (E.inputs) E.inputs.classList.remove("no-body-anim");
      });
      if (!mobileInputs.fixed && !targetCollapsed) {
        mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
      }
      return;
    }

    var hasInlineH = E.inputsBody.style.height !== "";
    var domCollapsed = E.inputs.classList.contains("is-collapsed");
    if (!opts.forceAnim && !hasInlineH && domCollapsed === targetCollapsed)
      return;

    var fromH = hasInlineH
      ? parseFloat(E.inputsBody.style.height) || 0
      : domCollapsed
        ? 0
        : E.inputsBody.getBoundingClientRect().height || measureFullBodyH();
    var toH = targetCollapsed ? 0 : measureFullBodyH();

    E.inputs.classList.add("no-body-anim");
    E.inputsBody.style.overflow = "hidden";
    E.inputsBody.style.height = fromH + "px";
    if (!hasInlineH) {
      E.inputsBody.style.marginTop = fromH > 0 ? "8px" : "0px";
      E.inputsBody.style.opacity = fromH > 0 ? "1" : "0";
    }
    if (!targetCollapsed) E.inputs.classList.remove("is-collapsed");
    void E.inputsBody.offsetHeight;
    E.inputs.classList.remove("no-body-anim");

    if (targetCollapsed) E.inputs.classList.add("is-collapsed");
    E.inputsBody.style.height = toH + "px";
    E.inputsBody.style.marginTop = targetCollapsed ? "0px" : "8px";
    E.inputsBody.style.opacity = targetCollapsed ? "0" : "1";

    mobileInputs.animTimer = setTimeout(function () {
      if (mobileInputs.dragging) return;
      clearBodyInline();
      if (!mobileInputs.fixed && !mobileInputs.collapsed && E.inputs) {
        mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
      } else if (mobileInputs.fixed && mobileInputs.collapsed && E.inputs) {
        mobileInputs.collapsedH =
          E.inputs.offsetHeight || mobileInputs.collapsedH;
      }
    }, 310);
  }

  function syncMobileInputsUI(opts) {
    if (!E.inputs || !E.inputsSlot || mobileInputs.dragging) return;
    opts = opts || {};
    var mini = $("miniBar"),
      shell = $("appShell");
    if (!isMobile() || (shell && shell.hidden)) {
      mobileInputs.collapsed = false;
      mobileInputs.fixed = false;
      mobileInputs.userPinned = false;
      clearTimeout(mobileInputs.enterTimer);
      E.inputs.classList.remove("is-fixed", "is-entering");
      setInputsCollapsed(false, { instant: true });
      E.inputsSlot.style.minHeight = "";
      if (E.inputsToggle) E.inputsToggle.setAttribute("aria-expanded", "true");
      if (E.inputsBackdrop) {
        E.inputsBackdrop.classList.remove("is-visible");
        E.inputsBackdrop.style.opacity = "";
        E.inputsBackdrop.hidden = true;
      }
      if (mini && shell && shell.hidden) mini.hidden = true;
      return;
    }

    if (
      !mobileInputs.fixed &&
      !mobileInputs.collapsed &&
      E.inputsBody &&
      E.inputsBody.style.height === ""
    ) {
      mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
    }

    var slotTop = E.inputsSlot.offsetTop;
    var colH =
      mobileInputs.collapsedH ||
      (E.inputsHead ? E.inputsHead.offsetHeight : 40) + 26;
    if (
      mobileInputs.fixed &&
      mobileInputs.collapsed &&
      mobileInputs.userPinned
    ) {
      var curMinH = parseFloat(E.inputsSlot.style.minHeight) || 0;
      var targetColH =
        !E.inputsBody.style.height &&
        E.inputs.classList.contains("is-collapsed")
          ? E.inputs.offsetHeight || colH
          : (E.inputsHead ? E.inputsHead.offsetHeight : 40) + 26;
      if (curMinH > targetColH + 8) {
        var diffH = curMinH - targetColH;
        E.inputsSlot.style.minHeight = targetColH + "px";
        mobileInputs.collapsedH = targetColH;
        colH = targetColH;
        if (window.scrollY > slotTop + 6) {
          var htmlStyle = document.documentElement.style;
          var prevSB = htmlStyle.scrollBehavior;
          htmlStyle.scrollBehavior = "auto";
          window.scrollTo(0, Math.max(0, window.scrollY - diffH));
          htmlStyle.scrollBehavior = prevSB;
        }
      }
    }

    var shouldBeFixed;
    if (!mobileInputs.fixed) {
      var enterY =
        slotTop + (mobileInputs.userPinned ? 14 : mobileInputs.dockedH || 420);
      shouldBeFixed = window.scrollY > enterY;
    } else if (!mobileInputs.collapsed) {
      shouldBeFixed = window.scrollY > slotTop + 12;
    } else if (mobileInputs.userPinned) {
      shouldBeFixed = window.scrollY > slotTop + 6;
    } else {
      var ph =
        parseFloat(E.inputsSlot.style.minHeight) || mobileInputs.dockedH || 420;
      var exitY = Math.max(slotTop + 12, slotTop + ph - colH);
      shouldBeFixed = window.scrollY > exitY;
    }

    if (shouldBeFixed && !mobileInputs.fixed) {
      var phEnter = mobileInputs.userPinned
        ? E.inputs.offsetHeight || colH
        : mobileInputs.dockedH || E.inputs.offsetHeight || 480;
      E.inputsSlot.style.minHeight = phEnter + "px";
      mobileInputs.fixed = true;
      mobileInputs.collapsed = true;
      E.inputs.classList.add("is-fixed");
      if (!mobileInputs.userPinned && !reduceMotion) {
        E.inputs.classList.remove("is-entering");
        void E.inputs.offsetWidth;
        E.inputs.classList.add("is-entering");
        clearTimeout(mobileInputs.enterTimer);
        mobileInputs.enterTimer = setTimeout(function () {
          if (E.inputs) E.inputs.classList.remove("is-entering");
        }, 260);
      }
      setInputsCollapsed(true, { instant: true });
      mobileInputs.collapsedH =
        E.inputs.offsetHeight || mobileInputs.collapsedH;
    } else if (!shouldBeFixed && mobileInputs.fixed) {
      mobileInputs.fixed = false;
      mobileInputs.collapsed = !!mobileInputs.userPinned;
      clearTimeout(mobileInputs.enterTimer);
      E.inputs.classList.remove("is-fixed", "is-entering");
      setInputsCollapsed(mobileInputs.collapsed, { instant: true });
      E.inputsSlot.style.minHeight = "";
    } else {
      E.inputs.classList.toggle("is-fixed", mobileInputs.fixed);
      if (!mobileInputs.fixed && mobileInputs.collapsed)
        E.inputsSlot.style.minHeight = "";
      setInputsCollapsed(mobileInputs.collapsed, {
        instant: !!opts.instant,
        forceAnim: !!opts.forceAnim,
      });
    }

    if (E.inputsToggle)
      E.inputsToggle.setAttribute(
        "aria-expanded",
        mobileInputs.collapsed ? "false" : "true",
      );

    var showOverlay = mobileInputs.fixed && !mobileInputs.collapsed;
    if (E.inputsBackdrop) {
      E.inputsBackdrop.style.opacity = "";
      E.inputsBackdrop.hidden = !showOverlay;
      if (showOverlay) {
        requestAnimationFrame(function () {
          if (E.inputsBackdrop && !E.inputsBackdrop.hidden)
            E.inputsBackdrop.classList.add("is-visible");
        });
      } else {
        E.inputsBackdrop.classList.remove("is-visible");
      }
    }

    if (mini) {
      mini.hidden = !!(shell && shell.hidden);
      mini.classList.toggle(
        "is-hidden",
        showOverlay || (!shouldBeFixed && !mobileInputs.collapsed),
      );
    }
  }

  function toggleMobileInputs(ev) {
    if (!isMobile()) return;
    if (
      ev &&
      ev.target &&
      ev.target.closest &&
      ev.target.closest("#profileWrap")
    )
      return;
    closeAllCustomSelects();
    if (
      !mobileInputs.fixed &&
      !mobileInputs.collapsed &&
      E.inputsBody &&
      E.inputsBody.style.height === ""
    ) {
      mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
    }
    if (mobileInputs.collapsed) {
      mobileInputs.collapsed = false;
      mobileInputs.userPinned = false;
    } else {
      mobileInputs.collapsed = true;
      mobileInputs.userPinned = true;
    }
    syncMobileInputsUI({ forceAnim: true });
  }

  function closeMobileOverlay() {
    if (!isMobile() || !mobileInputs.fixed || mobileInputs.collapsed) return;
    closeAllCustomSelects();
    mobileInputs.collapsed = true;
    mobileInputs.userPinned = true;
    syncMobileInputsUI({ forceAnim: true });
  }

  function setupTopPullToOpen() {
    var pull = null;
    function hasScrolledAncestor(target) {
      var el = target && target.nodeType === 1 ? target : null;
      while (el && el !== document.body && el !== document.documentElement) {
        if (el.scrollHeight > el.clientHeight + 2 && el.scrollTop > 0)
          return true;
        el = el.parentElement;
      }
      return false;
    }

    document.addEventListener(
      "touchstart",
      function (ev) {
        pull = null;
        if (!ev.touches || ev.touches.length !== 1) return;
        if (window.scrollY > 4) return;
        var t = ev.target;
        if (
          t &&
          t.closest &&
          (t.closest(
            "input, textarea, select, #inputsDragger, #profileMenu, .csel-panel",
          ) ||
            hasScrolledAncestor(t))
        ) {
          return;
        }
        pull = {
          startX: ev.touches[0].clientX,
          startY: ev.touches[0].clientY,
          opened: false,
          skip: false,
        };
      },
      { passive: true },
    );

    document.addEventListener(
      "touchmove",
      function (ev) {
        if (!pull || pull.skip || !ev.touches || ev.touches.length !== 1)
          return;
        if (window.scrollY > 4) {
          pull.skip = true;
          return;
        }
        var dx = ev.touches[0].clientX - pull.startX;
        var dy = ev.touches[0].clientY - pull.startY;
        if (Math.abs(dx) > Math.abs(dy) + 4 && Math.abs(dy) < 12) {
          pull.skip = true;
          return;
        }
        if (dy > 4) {
          if (ev.cancelable) ev.preventDefault();
          var shell = $("appShell");
          if (
            !pull.opened &&
            dy >= 38 &&
            !(shell && shell.hidden) &&
            isMobile() &&
            !mobileInputs.fixed &&
            mobileInputs.collapsed
          ) {
            pull.opened = true;
            closeAllCustomSelects();
            mobileInputs.collapsed = false;
            mobileInputs.userPinned = false;
            syncMobileInputsUI({ forceAnim: true });
          }
        }
      },
      { passive: false },
    );

    document.addEventListener(
      "touchend",
      function () {
        pull = null;
      },
      { passive: true },
    );
    document.addEventListener(
      "touchcancel",
      function () {
        pull = null;
      },
      { passive: true },
    );

    window.addEventListener(
      "wheel",
      function (ev) {
        if (!isMobile() || mobileInputs.fixed || !mobileInputs.collapsed)
          return;
        if (window.scrollY > 2 || ev.deltaY >= -28) return;
        if (hasScrolledAncestor(ev.target)) return;
        var shell = $("appShell");
        if (shell && shell.hidden) return;
        closeAllCustomSelects();
        mobileInputs.collapsed = false;
        mobileInputs.userPinned = false;
        syncMobileInputsUI({ forceAnim: true });
      },
      { passive: true },
    );
  }

  function setupInputsDragger() {
    if (!E.inputsDragger || !E.inputs || !E.inputsBody) return;
    var drag = null;

    E.inputsDragger.addEventListener("pointerdown", function (ev) {
      if (!isMobile()) return;
      if (ev.button && ev.button !== 0) return;
      if (
        !mobileInputs.fixed &&
        !mobileInputs.collapsed &&
        E.inputsBody.style.height === ""
      ) {
        mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
      }
      var wasCollapsed = mobileInputs.collapsed;
      var fullH = wasCollapsed
        ? measureFullBodyH()
        : E.inputsBody.getBoundingClientRect().height || measureFullBodyH();
      drag = {
        id: ev.pointerId,
        startY: ev.clientY,
        lastY: ev.clientY,
        lastT: performance.now(),
        vy: 0,
        wasCollapsed: wasCollapsed,
        fullH: Math.max(80, fullH),
        curH: wasCollapsed ? 0 : fullH,
        moved: false,
      };
      try {
        E.inputsDragger.setPointerCapture(ev.pointerId);
      } catch (_) {}
    });

    E.inputsDragger.addEventListener("pointermove", function (ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      var dy = ev.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.abs(dy) < 5) return;
        drag.moved = true;
        mobileInputs.dragging = true;
        E.inputs.classList.add("is-dragging");
        clearTimeout(mobileInputs.animTimer);
        closeAllCustomSelects();
      }
      var now = performance.now();
      var dt = now - drag.lastT;
      if (dt > 4) {
        var v = (ev.clientY - drag.lastY) / dt;
        drag.vy = 0.65 * v + 0.35 * drag.vy;
        drag.lastY = ev.clientY;
        drag.lastT = now;
      }
      drag.curH = clamp(
        drag.wasCollapsed ? dy : drag.fullH + dy,
        0,
        drag.fullH,
      );
      var pct = drag.fullH > 0 ? clamp(drag.curH / drag.fullH, 0, 1) : 0;

      E.inputsBody.style.overflow = "hidden";
      E.inputsBody.style.height = drag.curH.toFixed(1) + "px";
      E.inputsBody.style.marginTop = (8 * pct).toFixed(2) + "px";
      E.inputsBody.style.opacity = String(clamp(pct * 1.15, 0, 1).toFixed(3));
      E.inputs.classList.toggle("is-collapsed", pct <= 0.02);
      if (E.inputsToggle)
        E.inputsToggle.setAttribute(
          "aria-expanded",
          pct > 0.02 ? "true" : "false",
        );

      if (mobileInputs.fixed && E.inputsBackdrop) {
        E.inputsBackdrop.hidden = pct <= 0.02;
        E.inputsBackdrop.style.opacity = String(pct.toFixed(3));
        E.inputsBackdrop.classList.toggle("is-visible", pct > 0.02);
      }
    });

    function finishDrag(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      var d = drag;
      drag = null;
      try {
        if (E.inputsDragger.hasPointerCapture(ev.pointerId))
          E.inputsDragger.releasePointerCapture(ev.pointerId);
      } catch (_) {}
      mobileInputs.dragging = false;
      E.inputs.classList.remove("is-dragging");
      if (E.inputsBackdrop) E.inputsBackdrop.style.opacity = "";

      if (!d.moved) {
        if (ev.type === "pointerup") toggleMobileInputs(ev);
        return;
      }

      var targetCollapsed;
      if (d.vy < -0.26) targetCollapsed = true;
      else if (d.vy > 0.26) targetCollapsed = false;
      else if (!d.wasCollapsed) {
        targetCollapsed = d.curH < d.fullH - Math.min(72, d.fullH * 0.24);
      } else {
        targetCollapsed = d.curH <= Math.min(72, d.fullH * 0.22);
      }

      mobileInputs.collapsed = targetCollapsed;
      mobileInputs.userPinned = targetCollapsed;
      syncMobileInputsUI({ forceAnim: true });
    }

    E.inputsDragger.addEventListener("pointerup", finishDrag);
    E.inputsDragger.addEventListener("pointercancel", finishDrag);
    E.inputsDragger.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        toggleMobileInputs(ev);
      }
    });
  }

  function onResetAll() {
    stopPlay();
    closeAllCustomSelects();
    if (D.cranes.length) {
      E.crane.value = D.cranes[0].crane_id;
      syncCustomSelect(E.crane);
    }
    mobileInputs.userPinned = false;
    mobileInputs.collapsed = false;
    mobileInputs.fixed = false;
    resetFiltersAndInputs();
    syncMobileInputsUI({ instant: true });
  }

  function onFilterChange() {
    stopPlay();
    S.sliderKey = null;
    refreshOptions();
    update();
  }
  function onNumberChange() {
    stopPlay();
    S.userR = parse(E.radius.value);
    S.userA = parse(E.angle.value);
    update();
  }

  function init() {
    if (D.meta && D.meta.demo) $("demoBanner").hidden = false;
    if (!D.cranes.length) {
      E.notes.innerHTML =
        '<p class="bad">No crane data found. Run tools/xlsx_to_json.py (or tools/make_demo_data.py) to create data/crane_data.js.</p>';
      return;
    }
    ["crane", "config", "att", "boom", "jib", "off"].forEach(function (k) {
      enhanceSelect(E[k], k === "config");
    });
    fillSelect(
      E.crane,
      D.cranes.map(function (c) {
        return {
          value: c.crane_id,
          label:
            (c.manufacturer ? c.manufacturer + " " : "") +
            (c.model || c.crane_id),
        };
      }),
      "",
    );
    E.crane.remove(0); // crane is required: no "Any" entry
    E.crane.value = D.cranes[0].crane_id;
    syncCustomSelect(E.crane);

    document.addEventListener("click", function () {
      closeAllCustomSelects();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") closeAllCustomSelects();
    });
    window.addEventListener(
      "scroll",
      function (ev) {
        if (!document.querySelector(".csel.open")) return;
        if (ev.target && ev.target.closest && ev.target.closest(".csel-panel"))
          return;
        closeAllCustomSelects();
      },
      true,
    );
    window.addEventListener("resize", function () {
      closeAllCustomSelects();
    });

    E.crane.addEventListener("change", onCraneChange);
    ["config", "att", "boom", "jib", "off"].forEach(function (k) {
      E[k].addEventListener("change", onFilterChange);
    });
    E.radius.addEventListener("input", onNumberChange);
    E.angle.addEventListener("input", onNumberChange);
    E.slider.addEventListener("input", function () {
      stopPlay();
      var g = selectedGroup();
      if (g && g.mode === "angle") {
        E.angle.value = E.slider.value;
        E.radius.value = "";
        S.userA = parse(E.angle.value);
        S.userR = null;
      } else {
        E.radius.value = E.slider.value;
        S.userR = parse(E.radius.value);
        S.userA = null;
      }
      update({ instant: true, skipTable: true });
      clearTimeout(S.tableTimer);
      S.tableTimer = setTimeout(function () {
        renderTable(computeAll());
      }, 140);
    });
    E.slider.addEventListener("change", function () {
      clearTimeout(S.tableTimer);
      renderTable(computeAll());
    });
    E.play.addEventListener("click", togglePlay);
    E.reset.addEventListener("click", onResetAll);
    E.tbody.addEventListener("click", function (ev) {
      var tr = ev.target.closest("tr");
      if (!tr || !tr.dataset.key) return;
      stopPlay();
      S.selKey = tr.dataset.key;
      update();
    });
    E.tbody.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      var tr = ev.target.closest("tr");
      if (!tr || !tr.dataset.key) return;
      ev.preventDefault();
      stopPlay();
      S.selKey = tr.dataset.key;
      update();
    });

    // mobile: collapsible Lift inputs bar pinned on scroll + bottom dragger + pull-to-open + summary bar
    if (E.inputsHead)
      E.inputsHead.addEventListener("click", toggleMobileInputs);
    setupInputsDragger();
    setupTopPullToOpen();
    if (E.inputsBackdrop)
      E.inputsBackdrop.addEventListener("click", closeMobileOverlay);
    window.addEventListener(
      "scroll",
      function () {
        if (isMobile()) syncMobileInputsUI();
      },
      { passive: true },
    );
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") closeMobileOverlay();
    });

    var mini = $("miniBar");
    if (mini) {
      mini.addEventListener("click", function () {
        if (isMobile() && mobileInputs.fixed) {
          mobileInputs.collapsed = false;
          mobileInputs.userPinned = false;
          syncMobileInputsUI({ forceAnim: true });
        } else {
          if (isMobile() && mobileInputs.collapsed) {
            mobileInputs.collapsed = false;
            mobileInputs.userPinned = false;
            syncMobileInputsUI({ forceAnim: true });
          }
          $("inputs").scrollIntoView({
            behavior: reduceMotion ? "auto" : "smooth",
            block: "start",
          });
        }
      });
    }
    var rt = null,
      lastW = window.innerWidth;
    window.addEventListener("resize", function () {
      if (window.innerWidth === lastW) return; // ignore mobile address-bar height changes
      lastW = window.innerWidth;
      syncMobileInputsUI();
      clearTimeout(rt);
      rt = setTimeout(function () {
        update();
        syncMobileInputsUI();
      }, 150);
    });

    onCraneChange();
    syncMobileInputsUI();
  }

  window.CraneApp = {
    onShow: function () {
      mobileInputs.userPinned = false;
      mobileInputs.collapsed = false;
      mobileInputs.fixed = false;
      update();
      syncMobileInputsUI({ instant: true });
    },
    resetAll: function () {
      onResetAll();
    },
  };

  init();
})();
