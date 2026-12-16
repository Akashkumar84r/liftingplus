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

  function updateMini(d) {
    var set = function (id, v) {
      var el = $(id);
      if (el) el.textContent = v;
    };
    if (!d) d = {};
    set("mbSwl", d.swl || "–");
    var loadEl = $("mbLoad");
    if (loadEl) {
      loadEl.textContent = d.load || "–";
      loadEl.className = d.loadBand || "";
    }
    set("mbR", d.r || "–");
    set("mbH", d.h || "–");
    set("mbB", d.b || "–");
    set("mbJ", d.j || "None");
    set("mbA", d.a || "–");
    set("mbE", d.e || "–");
    var st = $("mbStatus");
    if (st) {
      if (d.statusTxt) {
        st.textContent = d.statusTxt;
        st.className = "mb-status " + (d.statusCls || "safe");
        st.hidden = false;
      } else {
        st.hidden = true;
      }
    }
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
    loadWeight: $("loadWeight"),
    loadToggleBtn: $("loadToggleBtn"),
    loadBadge: $("loadBadge"),
    loadPanel: $("loadPanel"),
    loadType: $("loadType"),
    loadLen: $("loadLen"),
    loadWid: $("loadWid"),
    loadHei: $("loadHei"),
    loadDia: $("loadDia"),
    loadDiaUnit: $("loadDiaUnit"),
    pipeCount: $("pipeCount"),
    loadLenWrap: $("loadLenWrap"),
    loadWidWrap: $("loadWidWrap"),
    loadHeiWrap: $("loadHeiWrap"),
    loadDiaWrap: $("loadDiaWrap"),
    loadUnitWrap: $("loadUnitWrap"),
    pipeCountWrap: $("pipeCountWrap"),
    envToggleBtn: $("envToggleBtn"),
    envBadge: $("envBadge"),
    envPanel: $("envPanel"),
    envType: $("envType"),
    envHeight: $("envHeight"),
    envWidth: $("envWidth"),
    envRadius: $("envRadius"),
    envPickRadius: $("envPickRadius"),
    envSaveBtn: $("envSaveBtn"),
    envClearBtn: $("envClearBtn"),
    reset: $("reset"),
    resetModal: $("resetModal"),
    resetConfirmBtn: $("resetConfirmBtn"),
    resetCancelBtn: $("resetCancelBtn"),
    play: $("play"),
    playLift: $("playLift"),
    printPlan: $("printPlan"),
    printSheet: $("printSheet"),
    slider: $("slider"),
    sliderOut: $("sliderOut"),
    hoistTrack: $("hoistTrack"),
    hoistFill: $("hoistFill"),
    hoistKnob: $("hoistKnob"),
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
    liftRaf: null,
    liftPhase: null,
    liftBottomY: null,
    liftElevText: "",
    manualHoistY: null,
    hoistBounds: { minY: 0, maxY: 20, curY: 2 },
    worldCrane: null,
    sliderKey: null,
    userR: null,
    userA: null,
    tableTimer: null,
    env: null,
    lastReport: null,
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
  /* Load spec, Utilization & Site Environment                           */
  /* ------------------------------------------------------------------ */
  var LOAD_LABELS = {
    box: "Box",
    pipe: "Pipe",
    duct: "Duct",
    tank: "Cylinder / Tank",
    beam: "Steel Beam",
    container: "Container / Skid",
  };
  var ENV_DEFAULTS = {
    building: { label: "Building", w: 12 },
    tower: { label: "Tower / Vessel", w: 5 },
    rack: { label: "Pipe Rack / Bridge", w: 10 },
    wall: { label: "Wall / Parapet", w: 1.5 },
  };

  function isCylLoad(t) {
    return t === "pipe" || t === "duct" || t === "tank";
  }

  function syncLoadDimVisibility(prevType) {
    if (!E.loadType) return;
    var t = E.loadType.value || "box";
    var cyl = isCylLoad(t);
    if (E.loadWidWrap) E.loadWidWrap.hidden = cyl;
    if (E.loadHeiWrap) E.loadHeiWrap.hidden = cyl;
    if (E.loadDiaWrap) E.loadDiaWrap.hidden = !cyl;
    if (E.loadUnitWrap) E.loadUnitWrap.hidden = !cyl;
    if (E.pipeCountWrap) E.pipeCountWrap.hidden = t !== "pipe";
    if (
      t === "pipe" &&
      prevType !== "pipe" &&
      E.loadLen &&
      !E.loadLen.value.trim()
    ) {
      E.loadLen.value = "12";
    }
    if (E.loadLen) {
      E.loadLen.placeholder =
        t === "pipe"
          ? "12"
          : t === "duct" || t === "tank"
            ? "e.g. 4.0"
            : t === "beam" || t === "container"
              ? "e.g. 6.0"
              : "e.g. 2.4";
    }
    if (E.loadDia && E.loadDiaUnit) {
      E.loadDia.placeholder =
        E.loadDiaUnit.value === "inch" ? "e.g. 24" : "e.g. 600";
    }
  }

  function getLoadSpec() {
    var t = (E.loadType && E.loadType.value) || "box";
    var cyl = isCylLoad(t);
    var wRaw = E.loadWeight ? parse(E.loadWeight.value) : null;
    var weight = wRaw != null && wRaw > 0 ? wRaw : null;
    var unit = (E.loadDiaUnit && E.loadDiaUnit.value) || "mm";
    var lRaw = E.loadLen ? parse(E.loadLen.value) : null;
    var lenM =
      lRaw != null && lRaw > 0
        ? lRaw
        : t === "pipe"
          ? 12
          : t === "beam" || t === "container"
            ? 6.0
            : cyl
              ? 4.0
              : 2.2;

    var widRaw = E.loadWid ? parse(E.loadWid.value) : null;
    var heiRaw = E.loadHei ? parse(E.loadHei.value) : null;
    var diaRaw = E.loadDia ? parse(E.loadDia.value) : null;

    var widM = widRaw != null && widRaw > 0 ? widRaw : 1.6;
    var heiM =
      heiRaw != null && heiRaw > 0
        ? heiRaw
        : t === "beam"
          ? 0.65
          : t === "container"
            ? 2.6
            : 1.5;
    var diaM =
      diaRaw != null && diaRaw > 0
        ? diaRaw * (unit === "inch" ? 0.0254 : 0.001)
        : 0.6;
    var count =
      t === "pipe" && E.pipeCount
        ? Math.max(1, Math.round(parse(E.pipeCount.value) || 1))
        : 1;
    var pipeRows = t === "pipe" ? Math.min(4, Math.ceil(Math.sqrt(count))) : 1;
    var loadH = cyl ? (t === "pipe" ? diaM * pipeRows : diaM) : heiM;

    var summary = (LOAD_LABELS[t] || t) + " · ";
    if (cyl) {
      var diaDisp =
        diaRaw != null && diaRaw > 0
          ? diaRaw + " " + unit
          : unit === "inch"
            ? "24 inch"
            : "600 mm";
      summary +=
        f1(lenM) +
        " m L × " +
        diaDisp +
        " dia" +
        (t === "pipe" && count > 1 ? " (×" + count + ")" : "");
    } else {
      summary += f1(lenM) + " × " + f1(widM) + " × " + f1(heiM) + " m";
    }

    return {
      type: t,
      label: LOAD_LABELS[t] || t,
      cyl: cyl,
      weight: weight,
      lenM: lenM,
      widM: widM,
      heiM: heiM,
      diaM: diaM,
      diaRaw: diaRaw,
      unit: unit,
      count: count,
      pipeRows: pipeRows,
      loadH: loadH,
      halfSpanX: lenM / 2,
      summary: summary,
    };
  }

  function computeLoadMetrics(swl, spec) {
    if (swl == null || swl <= 0) {
      return {
        band: "risky",
        pct: null,
        safe75: null,
        title: "No chart capacity",
        detail: "Out of chart",
        barPct: 100,
        hookText: "No SWL",
        hookColor: "#b42318",
      };
    }
    var safe75 = swl * 0.75;
    if (spec.weight == null) {
      return {
        band: "safe",
        pct: null,
        safe75: safe75,
        title: "< " + f1(safe75) + " t (75% max)",
        detail: "<75% safe standard limit",
        barPct: 75,
        hookText: f1(swl) + " t SWL",
        hookColor: "#17803d",
      };
    }
    var pct = (spec.weight / swl) * 100;
    var band, statusTxt, color;
    if (pct <= 75 + EPS) {
      band = "safe";
      statusTxt = "In Range";
      color = "#17803d";
    } else if (pct <= 90 + EPS) {
      band = "critical";
      statusTxt = "Critical Load";
      color = "#b45309";
    } else if (pct <= 100 + EPS) {
      band = "overload";
      statusTxt = "Overload Caution";
      color = "#c2410c";
    } else {
      band = "risky";
      statusTxt = "Risky Lift (>SWL)";
      color = "#b42318";
    }
    return {
      band: band,
      pct: pct,
      safe75: safe75,
      title: pct.toFixed(1) + "% · " + statusTxt,
      detail: f1(spec.weight) + " / " + f1(swl) + " t SWL",
      barPct: clamp(pct, 0, 100),
      hookText:
        f1(spec.weight) +
        " t (" +
        Math.round(pct) +
        "%" +
        (band === "risky"
          ? " RISKY"
          : band === "overload"
            ? " OVERLOAD"
            : band === "critical"
              ? " CRIT"
              : "") +
        ")",
      hookColor: color,
    };
  }

  function ptToSegDist(qx, qy, x1, y1, x2, y2) {
    var dx = x2 - x1,
      dy = y2 - y1;
    var l2 = dx * dx + dy * dy;
    var t = l2 > 1e-9 ? clamp(((qx - x1) * dx + (qy - y1) * dy) / l2, 0, 1) : 0;
    var px = x1 + t * dx,
      py = y1 + t * dy;
    return { d: Math.hypot(qx - px, qy - py), sx: px, sy: py, bx: qx, by: qy };
  }

  function ptToRectDist(px, py, rx1, ry1, rx2, ry2) {
    var bx = clamp(px, rx1, rx2),
      by = clamp(py, ry1, ry2);
    return { d: Math.hypot(px - bx, py - by), sx: px, sy: py, bx: bx, by: by };
  }

  function segBoxClearance(x1, y1, x2, y2, rx1, ry1, rx2, ry2, halfThick) {
    // Parametric Liang-Barsky check for exact segment-box intersection
    var dx = x2 - x1,
      dy = y2 - y1;
    var p = [-dx, dx, -dy, dy],
      q = [x1 - rx1, rx2 - x1, y1 - ry1, ry2 - y1];
    var u0 = 0,
      u1 = 1,
      hit = true;
    for (var i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-9) {
        if (q[i] < 0) {
          hit = false;
          break;
        }
      } else {
        var t = q[i] / p[i];
        if (p[i] < 0) {
          if (t > u1) {
            hit = false;
            break;
          }
          if (t > u0) u0 = t;
        } else {
          if (t < u0) {
            hit = false;
            break;
          }
          if (t < u1) u1 = t;
        }
      }
    }
    if (hit && u0 <= u1) {
      var uMid = (u0 + u1) / 2;
      var ix = x1 + uMid * dx,
        iy = y1 + uMid * dy;
      return { gap: -halfThick, sx: ix, sy: iy, bx: ix, by: iy };
    }

    var best = ptToRectDist(x1, y1, rx1, ry1, rx2, ry2);
    var cands = [
      ptToRectDist(x2, y2, rx1, ry1, rx2, ry2),
      ptToSegDist(rx1, ry1, x1, y1, x2, y2),
      ptToSegDist(rx1, ry2, x1, y1, x2, y2),
      ptToSegDist(rx2, ry1, x1, y1, x2, y2),
      ptToSegDist(rx2, ry2, x1, y1, x2, y2),
    ];
    cands.forEach(function (c) {
      if (c.d < best.d) best = c;
    });
    return {
      gap: best.d - halfThick,
      sx: best.sx,
      sy: best.sy,
      bx: best.bx,
      by: best.by,
    };
  }

  function checkStructureClearance(geom, env, spec) {
    if (!env) return null;
    var tx = geom.tx,
      ty = geom.ty,
      fx = geom.fx,
      fy = geom.fy;
    var boomRes = segBoxClearance(
      geom.off,
      geom.ph,
      tx,
      ty,
      env.xFront,
      0,
      env.xBack,
      env.H,
      geom.lattice ? 0.62 : 0.45,
    );
    var worst = boomRes;
    var part = "boom";
    if (geom.J > 0.2) {
      var jibRes = segBoxClearance(
        tx,
        ty,
        fx,
        fy,
        env.xFront,
        0,
        env.xBack,
        env.H,
        0.38,
      );
      if (jibRes.gap < worst.gap) {
        worst = jibRes;
        part = "jib";
      }
    }
    var reqTipH = env.H + spec.loadH + 1.4;
    var headroom = fy - reqTipH;
    return {
      gap: worst.gap,
      fouls: worst.gap <= 0,
      tight: worst.gap > 0 && worst.gap < 1.0,
      part: part,
      sx: worst.sx,
      sy: worst.sy,
      bx: worst.bx,
      by: worst.by,
      headroom: headroom,
      lowTip: headroom < 0,
    };
  }

  function calcPickRadius(env, crane, g, spec) {
    if (!env) return null;
    if (env.rPickOverride != null && env.rPickOverride > 0) {
      return { r: env.rPickOverride, narrow: false, manual: true };
    }
    var off = (crane && crane.pivot_offset_m) || 0;
    var rMinChart =
      g && g.mode === "radius" && g.pts.length ? g.pts[0].radius_m : 3.5;
    var rSafeMin = Math.max(rMinChart, off + 4.5);
    var rSafeMax = env.xFront - (spec.halfSpanX + 0.9);
    if (rSafeMax >= rSafeMin) {
      // Pick cleanly in the front laydown zone, with a little buffer away from the wall
      var rPick = clamp(
        (rSafeMin + rSafeMax) / 2,
        rSafeMin,
        Math.max(rSafeMin, env.xFront - Math.max(2.0, spec.halfSpanX + 1.2)),
      );
      return { r: Number(rPick.toFixed(1)), narrow: false, manual: false };
    }
    return {
      r: Number(
        Math.max(rSafeMin, Math.min(env.rPlace, env.xFront - 0.8)).toFixed(1),
      ),
      narrow: true,
      manual: false,
    };
  }

  function syncLoadBadge() {
    if (!E.loadBadge) return;
    var spec = getLoadSpec();
    var hasCustomDims =
      (E.loadLen && E.loadLen.value.trim() !== "") ||
      (E.loadWid && E.loadWid.value.trim() !== "") ||
      (E.loadHei && E.loadHei.value.trim() !== "") ||
      (E.loadDia && E.loadDia.value.trim() !== "") ||
      (spec.type === "pipe" && spec.count > 1);
    E.loadBadge.textContent =
      spec.type === "box" && !hasCustomDims ? "Box" : spec.summary;
    E.loadBadge.className =
      "env-badge" + (spec.type !== "box" || hasCustomDims ? " is-active" : "");
  }

  function calcLoadBounds(fy, fx, spec, env) {
    var visualH = spec.loadH;
    var minY = 0;
    if (
      env &&
      fx >= env.xFront - spec.halfSpanX &&
      fx <= env.xBack + spec.halfSpanX
    ) {
      minY = env.H;
    }
    var maxY = Math.max(minY, fy - visualH - 0.5);
    return { minY: minY, maxY: maxY };
  }

  function resolveLoadBottomY(fy, fx, spec, env, explicitY) {
    var b = calcLoadBounds(fy, fx, spec, env);
    if (explicitY != null) {
      return clamp(explicitY, b.minY, b.maxY);
    }
    var slingH = clamp(spec.lenM * 0.22, 0.9, 2.2);
    var hyDefault = Math.max(3.4, fy - Math.min(10, Math.max(3, fy * 0.45)));
    if (hyDefault > fy - 0.6) hyDefault = fy - 0.6;
    var autoY = clamp(hyDefault - slingH - spec.loadH - 0.2, b.minY, b.maxY);
    if (b.minY > 0) {
      autoY = clamp(Math.max(autoY, b.minY + 0.8), b.minY, b.maxY);
    }
    return autoY;
  }

  function checkLoadBoomCollision(geom, spec, loadBottomY) {
    var lx1 = geom.fx - spec.halfSpanX,
      lx2 = geom.fx + spec.halfSpanX;
    var ly1 = loadBottomY,
      ly2 = loadBottomY + spec.loadH;
    var boomRes = segBoxClearance(
      geom.off,
      geom.ph,
      geom.tx,
      geom.ty,
      lx1,
      ly1,
      lx2,
      ly2,
      geom.lattice ? 0.62 : 0.45,
    );
    var worst = boomRes;
    var part = "main boom";
    if (geom.J > 0.2) {
      var jibRes = segBoxClearance(
        geom.tx,
        geom.ty,
        geom.fx,
        geom.fy,
        lx1,
        ly1,
        lx2,
        ly2,
        0.38,
      );
      if (jibRes.gap < worst.gap) {
        worst = jibRes;
        part = "jib";
      }
    }
    return {
      gap: worst.gap,
      fouls: worst.gap <= 0.15,
      tight: worst.gap > 0.15 && worst.gap < 0.7,
      part: part,
      sx: worst.sx,
      sy: worst.sy,
      bx: worst.bx,
      by: worst.by,
    };
  }

  function syncEnvBadge(clr, loadBoomClr) {
    if (!E.envBadge) return;
    if (!S.env) {
      E.envBadge.textContent = "Open site";
      E.envBadge.className = "env-badge";
      if (E.envClearBtn) E.envClearBtn.hidden = true;
      return;
    }
    if (E.envClearBtn) E.envClearBtn.hidden = false;
    if ((clr && clr.fouls) || (loadBoomClr && loadBoomClr.fouls)) {
      E.envBadge.textContent =
        clr && clr.fouls ? "Boom fouls!" : "Load hits boom!";
      E.envBadge.className = "env-badge is-foul";
    } else {
      E.envBadge.textContent = S.env.label + " " + f1(S.env.H) + " m";
      E.envBadge.className = "env-badge is-active";
    }
  }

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
    W.xmin = derrick ? -21 : -12;
    W.xmax = Math.max(
      reach + Math.max(9, reach * 0.14),
      S.env ? S.env.xBack + 5 : 0,
    );
    W.S = 1000 / (W.xmax - W.xmin);
    W.ymin = -134 / W.S; // fixed strip below the ground for dimensions + ruler
    W.ymax = Math.max(hmax + 3.5, S.env ? S.env.H + 8 : 0, 12);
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
    var px = 1 / W.S;
    var top,
      cwTxt = "";
    if (cfg.counterweight_t != null && cfg.counterweight_t > 0) {
      cwTxt = "CW " + f1(cfg.counterweight_t) + " t";
    } else if (cfg.counterweight_label) {
      var lab = String(cfg.counterweight_label).trim();
      if (lab.length > 16) lab = lab.slice(0, 15).trim() + "…";
      cwTxt = "CW " + lab + (/\bt\b|t$/i.test(lab) ? "" : " t");
    }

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
            -3.0,
            top + 12 * px,
            cwTxt,
            'font-size="13" font-weight="700" text-anchor="end" fill="#1b2430" ' +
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
            -2.4,
            top + 12 * px,
            cwTxt,
            'font-size="13" font-weight="700" text-anchor="end" fill="#1b2430" ' +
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

    if (m.env) {
      drawEnvironment(o, m.env, m.pickR, px);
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
              -22 * px,
              "SL " + f1(cfg.superlift_counterweight_t) + " t",
              'font-size="13" font-weight="700" text-anchor="middle" fill="#1b2430" ' +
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

    drawHookAndLoad(o, fx, fy, m, px);

    var curSpec = m.loadSpec || getLoadSpec();
    var curBottomY = resolveLoadBottomY(fy, fx, curSpec, m.env, m.liftBottomY);
    var liveClr = m.env
      ? checkStructureClearance(
          {
            off: off,
            ph: ph,
            tx: tx,
            ty: ty,
            fx: fx,
            fy: fy,
            J: J,
            lattice: lattice,
          },
          m.env,
          curSpec,
        )
      : null;
    var loadBoomClr = checkLoadBoomCollision(
      {
        off: off,
        ph: ph,
        tx: tx,
        ty: ty,
        fx: fx,
        fy: fy,
        J: J,
        lattice: lattice,
      },
      curSpec,
      curBottomY,
    );
    if (liveClr) drawClearanceOverlay(o, liveClr, m.env, px, "BOOM FOULS!");
    if (loadBoomClr && (loadBoomClr.fouls || loadBoomClr.tight)) {
      drawClearanceOverlay(o, loadBoomClr, null, px, "LOAD TOUCHES BOOM!");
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

  function drawEnvironment(o, env, pickR, px) {
    var x1 = env.xFront,
      x2 = env.xBack,
      H = env.H,
      w = x2 - x1;
    if (env.type === "tower") {
      o.push(
        rect(
          x1,
          0,
          x2,
          Math.max(0.6, H * 0.08),
          'fill="#a7b4ac" stroke="#627368"',
        ),
      );
      o.push(
        rect(
          x1 + w * 0.08,
          0,
          x2 - w * 0.08,
          H,
          'fill="#dbe5df" stroke="#627368" stroke-width="1.5"',
        ),
      );
      var ringStep = Math.max(3, H / 5);
      for (var ry = ringStep; ry < H - 0.4; ry += ringStep) {
        o.push(
          line(
            x1 + w * 0.08,
            ry,
            x2 - w * 0.08,
            ry,
            'stroke="#94a89c" stroke-width="1.2"',
          ),
        );
      }
      o.push(rect(x1, H - 0.35, x2, H, 'fill="#8fa397" stroke="#53655a"'));
    } else if (env.type === "rack") {
      var cols = Math.max(2, Math.min(4, Math.round(w / 4) + 1));
      var beamH = Math.max(0.45, Math.min(0.8, H * 0.08));
      for (var c = 0; c < cols; c++) {
        var cx = x1 + (w - 0.4) * (cols === 1 ? 0.5 : c / (cols - 1));
        o.push(rect(cx, 0, cx + 0.4, H, 'fill="#87988d" stroke="#4f6055"'));
      }
      var levels = H > 9 ? 2 : 1;
      for (var lv = 1; lv <= levels; lv++) {
        var ly = (H * lv) / levels;
        o.push(
          rect(
            x1 - 0.15,
            ly - beamH,
            x2 + 0.15,
            ly,
            'fill="#b6c7bd" stroke="#55675c" stroke-width="1.4"',
          ),
        );
      }
    } else if (env.type === "wall") {
      o.push(
        rect(
          x1,
          0,
          x2,
          H,
          'fill="#d1dcd5" stroke="#607166" stroke-width="1.6"',
        ),
      );
      o.push(
        rect(
          x1 - 0.15,
          H - 0.35,
          x2 + 0.15,
          H,
          'fill="#8ca194" stroke="#4e5f55"',
        ),
      );
    } else {
      // Building with floors & subtle window bands
      o.push(
        rect(
          x1,
          0,
          x2,
          H,
          'fill="#dfe9e2" stroke="#62756a" stroke-width="1.5"',
        ),
      );
      var floorH = 3.6;
      for (var fy = floorH; fy < H - 1.0; fy += floorH) {
        o.push(line(x1, fy, x2, fy, 'stroke="#b4c8bc" stroke-width="1.1"'));
        if (w >= 4) {
          var winCols = Math.min(5, Math.max(2, Math.floor(w / 2.6)));
          var margin = w * 0.12;
          var slotW = (w - 2 * margin) / winCols;
          for (var wc = 0; wc < winCols; wc++) {
            var wx = x1 + margin + wc * slotW + slotW * 0.18;
            o.push(
              rect(
                wx,
                fy - floorH * 0.65,
                wx + slotW * 0.64,
                fy - floorH * 0.22,
                'fill="#c4d9ce" stroke="#99b3a3" stroke-width="0.8"',
              ),
            );
          }
        }
      }
      o.push(
        rect(
          x1 - 0.15,
          H - 0.45,
          x2 + 0.15,
          H,
          'fill="#97ab9f" stroke="#54665b"',
        ),
      );
    }

    // Target landing spot on top + structure height label
    o.push(
      line(
        env.rPlace - 0.7,
        H + 0.08,
        env.rPlace + 0.7,
        H + 0.08,
        'stroke="#23643f" stroke-width="3"',
      ),
    );
    o.push(
      text(
        (x1 + x2) / 2,
        Math.max(1.0, H * 0.5),
        esc(env.label) + " (" + f1(H) + " m)",
        'font-size="14" font-weight="700" text-anchor="middle" fill="#31493a" ' +
          HALO,
      ),
    );

    if (pickR != null && pickR > 0) {
      o.push(
        line(
          pickR - 0.8,
          0.08,
          pickR + 0.8,
          0.08,
          'stroke="#23643f" stroke-width="3" stroke-dasharray="4 3"',
        ),
      );
      o.push(
        text(
          pickR,
          -34 * px,
          "Pick",
          'font-size="12" font-weight="700" text-anchor="middle" fill="#23643f" ' +
            HALO,
        ),
      );
    }
  }

  function drawHookAndLoad(o, fx, fy, m, px) {
    var spec = m.loadSpec || {
      type: "box",
      lenM: 1.8,
      widM: 1.4,
      heiM: 1.2,
      diaM: 0.6,
      count: 1,
      pipeRows: 1,
      loadH: 1.2,
      halfSpanX: 0.9,
      summary: "",
    };
    var visualH = Math.max(spec.loadH, 10 * px);
    var visualW = Math.max(spec.lenM, 14 * px);
    var slingH = clamp(visualW * 0.22, 0.9, 2.2);
    var blockH = 0.85;

    var loadBottomY = resolveLoadBottomY(fy, fx, spec, m.env, m.liftBottomY);
    var loadTopY = loadBottomY + visualH;
    var hy = Math.min(fy - blockH - 0.15, loadTopY + slingH + 0.25);

    // Hoist wire + hook block + hook
    o.push(line(fx, fy, fx, hy + blockH, 'stroke="#222" stroke-width="2"'));
    o.push(rect(fx - 0.4, hy, fx + 0.4, hy + blockH, 'fill="#222" rx="3"'));
    o.push(
      circ(fx, hy - 0.18, 0.2, 'fill="none" stroke="#222" stroke-width="2.8"'),
    );

    // Two-leg bridle slings to load top corners / spreader
    var attachHalf = Math.min(visualW * 0.42, Math.max(0.2, visualW * 0.34));
    o.push(
      line(
        fx,
        hy - 0.36,
        fx - attachHalf,
        loadTopY,
        'stroke="#49545e" stroke-width="1.5"',
      ),
    );
    o.push(
      line(
        fx,
        hy - 0.36,
        fx + attachHalf,
        loadTopY,
        'stroke="#49545e" stroke-width="1.5"',
      ),
    );

    var lx1 = fx - visualW / 2,
      lx2 = fx + visualW / 2;
    var strokeCol = m.loadBadgeColor || "#334155";
    if (spec.type === "pipe") {
      var rows = spec.pipeRows || 1;
      var rowH = visualH / rows;
      var rRad = Math.max(rowH * 0.46, 2.5 * px);
      for (var r = 0; r < rows; r++) {
        var py1 = loadBottomY + r * rowH;
        var py2 = py1 + rowH;
        o.push(
          rect(
            lx1,
            py1,
            lx2,
            py2,
            'fill="#7c8b99" stroke="#2f3b47" stroke-width="1.2" rx="2"',
          ),
        );
        o.push(
          circ(
            lx1 + rRad * 0.3,
            (py1 + py2) / 2,
            rRad * 0.8,
            'fill="#cbd5e1" stroke="#334155" stroke-width="1"',
          ),
        );
      }
    } else if (spec.type === "duct") {
      o.push(
        rect(
          lx1,
          loadBottomY,
          lx2,
          loadTopY,
          'fill="#9aa9b8" stroke="#3b4856" stroke-width="1.3" rx="' +
            (Math.min(visualH, visualW) * 0.18 * W.S).toFixed(1) +
            '"',
        ),
      );
      var ribs = Math.max(2, Math.min(6, Math.round(visualW / 1.5)));
      for (var ri = 1; ri < ribs; ri++) {
        var rx = lx1 + (visualW * ri) / ribs;
        o.push(
          line(
            rx,
            loadBottomY,
            rx,
            loadTopY,
            'stroke="#586776" stroke-width="1.1"',
          ),
        );
      }
    } else if (spec.type === "tank") {
      var capR = Math.min(visualH * 0.48, visualW * 0.22);
      o.push(
        rect(
          lx1,
          loadBottomY,
          lx2,
          loadTopY,
          'fill="#8c9ba8" stroke="#334155" stroke-width="1.4" rx="' +
            (capR * W.S).toFixed(1) +
            '"',
        ),
      );
    } else if (spec.type === "beam") {
      o.push(
        rect(
          lx1,
          loadBottomY,
          lx2,
          loadTopY,
          'fill="#5d6b78" stroke="#26313c" stroke-width="1.3"',
        ),
      );
      o.push(
        line(
          lx1,
          loadBottomY + visualH * 0.22,
          lx2,
          loadBottomY + visualH * 0.22,
          'stroke="#cbd5e1" stroke-width="1.1"',
        ),
      );
      o.push(
        line(
          lx1,
          loadTopY - visualH * 0.22,
          lx2,
          loadTopY - visualH * 0.22,
          'stroke="#cbd5e1" stroke-width="1.1"',
        ),
      );
    } else {
      // Box or Container
      o.push(
        rect(
          lx1,
          loadBottomY,
          lx2,
          loadTopY,
          'fill="#6b7785" stroke="' +
            (m.loadBand === "risky" ? "#b42318" : "#334155") +
            '" stroke-width="1.5"',
        ),
      );
      if (spec.type === "container" && visualW > 1.5) {
        var ribsC = Math.max(3, Math.min(10, Math.round(visualW * 1.4)));
        for (var ci = 1; ci < ribsC; ci++) {
          var cx = lx1 + (visualW * ci) / ribsC;
          o.push(
            line(
              cx,
              loadBottomY + 0.08,
              cx,
              loadTopY - 0.08,
              'stroke="#4f5b66" stroke-width="1"',
            ),
          );
        }
      }
    }

    var badgeText = m.loadBadgeTxt || m.capTxt;
    var labelX = lx1 - 8 * px;
    var align = "end";
    if (labelX < W.xmin + 90 * px) {
      labelX = lx2 + 8 * px;
      align = "start";
    }
    o.push(
      text(
        labelX,
        (loadBottomY + loadTopY) / 2,
        badgeText,
        'font-size="16" font-weight="700" text-anchor="' +
          align +
          '" fill="' +
          strokeCol +
          '" ' +
          HALO,
      ),
    );
    if (m.liftElevText) {
      o.push(
        text(
          fx,
          loadBottomY - 16 * px,
          m.liftElevText,
          'font-size="14" font-weight="700" text-anchor="middle" fill="#23643f" ' +
            HALO,
        ),
      );
    }
  }

  function drawClearanceOverlay(o, clr, env, px, foulTxt) {
    if (clr.fouls) {
      o.push(
        circ(
          clr.sx,
          clr.sy,
          0.95,
          'fill="rgba(180,35,24,0.18)" stroke="#b42318" stroke-width="2.5" stroke-dasharray="4 3"',
        ),
      );
      o.push(
        text(
          clr.sx,
          clr.sy + 1.4,
          foulTxt || "BOOM FOULS!",
          'font-size="16" font-weight="800" text-anchor="middle" fill="#b42318" ' +
            HALO,
        ),
      );
    } else if (clr.tight) {
      o.push(
        line(
          clr.sx,
          clr.sy,
          clr.bx,
          clr.by,
          'stroke="#d97706" stroke-width="2" stroke-dasharray="3 2"',
        ),
      );
      o.push(
        text(
          (clr.sx + clr.bx) / 2,
          (clr.sy + clr.by) / 2 + 1.1,
          "Clearance +" + f1(clr.gap) + " m",
          'font-size="14" font-weight="700" text-anchor="middle" fill="#b45309" ' +
            HALO,
        ),
      );
    }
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
          "</b>" +
          (i.sub ? "<small>" + esc(i.sub) + "</small>" : "") +
          (i.barPct != null
            ? '<span class="load-bar"><span class="load-bar-fill" style="width:' +
              clamp(i.barPct, 0, 100).toFixed(1) +
              '%"></span></span>'
            : "") +
          "</div>"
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
      updateMini(null);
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
      var stepVal = byAngle ? 0.5 : 0.1;
      var midVal = clamp(
        Number((Math.round((kFirst + kLast) / 2 / stepVal) * stepVal).toFixed(1)),
        kFirst,
        kLast,
      );
      E.slider.step = stepVal;
      E.slider.value = key != null ? clamp(key, kFirst, kLast) : midVal;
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

    var swlVal = lk.pt ? lk.pt.capacity_t : null;
    var spec = getLoadSpec();
    syncLoadBadge();
    var loadM = computeLoadMetrics(swlVal, spec);
    var lattice = /^Crawler|Lattice/.test(crane.crane_type || "");
    var oEff = g.j > 0.2 ? (isLuff ? visO : rad(g.o)) : 0;
    var txPt = off + g.b * Math.cos(rad(ang)),
      tyPt = ph + g.b * Math.sin(rad(ang));
    var fxPt = g.j > 0.2 ? txPt + g.j * Math.cos(rad(ang) - oEff) : txPt;
    var fyPt = g.j > 0.2 ? tyPt + g.j * Math.sin(rad(ang) - oEff) : tyPt;

    var hoistBounds = calcLoadBounds(fyPt, fxPt, spec, S.env);
    var explicitBottomY =
      S.liftBottomY != null ? S.liftBottomY : S.manualHoistY;
    var resolvedBottomY = resolveLoadBottomY(
      fyPt,
      fxPt,
      spec,
      S.env,
      explicitBottomY,
    );
    if (S.manualHoistY != null) S.manualHoistY = resolvedBottomY;
    S.hoistBounds = {
      minY: hoistBounds.minY,
      maxY: hoistBounds.maxY,
      curY: resolvedBottomY,
    };
    var hoistSpan = hoistBounds.maxY - hoistBounds.minY;
    var hoistPct =
      hoistSpan > 1e-4
        ? clamp(
            ((resolvedBottomY - hoistBounds.minY) / hoistSpan) * 100,
            0,
            100,
          )
        : 0;
    if (E.hoistTrack) {
      E.hoistTrack.setAttribute("aria-valuemin", hoistBounds.minY.toFixed(1));
      E.hoistTrack.setAttribute("aria-valuemax", hoistBounds.maxY.toFixed(1));
      E.hoistTrack.setAttribute("aria-valuenow", resolvedBottomY.toFixed(1));
    }
    if (E.hoistFill) E.hoistFill.style.height = hoistPct.toFixed(1) + "%";
    if (E.hoistKnob) E.hoistKnob.style.bottom = hoistPct.toFixed(1) + "%";

    var clr = S.env
      ? checkStructureClearance(
          {
            off: off,
            ph: ph,
            tx: txPt,
            ty: tyPt,
            fx: fxPt,
            fy: fyPt,
            J: g.j,
            lattice: lattice,
          },
          S.env,
          spec,
        )
      : null;
    var loadBoomClr = checkLoadBoomCollision(
      {
        off: off,
        ph: ph,
        tx: txPt,
        ty: tyPt,
        fx: fxPt,
        fy: fyPt,
        J: g.j,
        lattice: lattice,
      },
      spec,
      resolvedBottomY,
    );
    var pickInfo = S.env ? calcPickRadius(S.env, crane, g, spec) : null;
    syncEnvBadge(clr, loadBoomClr);

    if (loadBoomClr && loadBoomClr.fouls) {
      notes.push({
        t:
          "LOAD TOUCHES BOOM! The load clashes with the " +
          loadBoomClr.part +
          " — lower the sling, extend radius, or reduce load length.",
        bad: true,
      });
    } else if (loadBoomClr && loadBoomClr.tight) {
      notes.push({
        t:
          "Load close to " +
          loadBoomClr.part +
          " (clearance +" +
          f1(loadBoomClr.gap) +
          " m).",
      });
    }

    if (loadM.band === "overload") {
      notes.push({
        t: "Overload caution (90–100% of SWL): " + loadM.detail + ".",
        bad: true,
      });
    } else if (loadM.band === "risky") {
      notes.push({
        t:
          "RISKY LIFT: Total load exceeds rated SWL (" +
          loadM.detail +
          "). Do not lift!",
        bad: true,
      });
    }
    if (clr) {
      if (clr.fouls) {
        notes.push({
          t:
            "BOOM FOULS STRUCTURE: Crane " +
            clr.part +
            " interferes with " +
            S.env.label +
            " (" +
            f1(S.env.H) +
            " m). Increase boom length, adjust radius, or use a jib.",
          bad: true,
        });
      } else if (clr.tight) {
        notes.push({
          t:
            "Tight " +
            clr.part +
            " clearance: +" +
            f1(clr.gap) +
            " m from " +
            S.env.label +
            " edge.",
        });
      }
      if (clr.lowTip) {
        notes.push({
          t:
            "Insufficient tip height (" +
            f1(H) +
            " m) to clear " +
            f1(S.env.H) +
            " m structure + " +
            f1(spec.loadH) +
            " m load + rigging headroom.",
          bad: true,
        });
      }
      if (pickInfo && pickInfo.narrow) {
        notes.push({
          t:
            "Narrow space between crane and structure wall (" +
            f1(S.env.xFront) +
            " m) for automatic ground pick; enter a manual Pick radius if needed.",
        });
      }
    }
    if (S.liftPhase) {
      notes.unshift({ t: "Lift simulation: " + S.liftPhase });
    }

    var safeBand = "safe",
      safeVal = "",
      safeSub = "";
    if (loadBoomClr && loadBoomClr.fouls) {
      safeBand = "risky";
      safeVal = "LOAD TOUCHES BOOM!";
      safeSub = "Clashes with " + loadBoomClr.part;
    } else if (clr && clr.fouls) {
      safeBand = "risky";
      safeVal = "BOOM FOULS STRUCTURE!";
      safeSub = S.env.label + " (" + f1(S.env.H) + " m)";
    } else if (clr && clr.lowTip) {
      safeBand = "risky";
      safeVal = "LOW TIP HEIGHT!";
      safeSub = "Need +" + f1(-clr.headroom) + " m headroom";
    } else if ((clr && clr.tight) || (loadBoomClr && loadBoomClr.tight)) {
      safeBand = "critical";
      var minGap =
        clr &&
        clr.tight &&
        (!loadBoomClr || !loadBoomClr.tight || clr.gap <= loadBoomClr.gap)
          ? { g: clr.gap, src: S.env.label }
          : { g: loadBoomClr.gap, src: loadBoomClr.part };
      safeVal = "Tight (+" + f1(minGap.g) + " m)";
      safeSub = "Close to " + minGap.src;
    } else if (clr) {
      var minSafe =
        loadBoomClr && loadBoomClr.gap < clr.gap ? loadBoomClr.gap : clr.gap;
      safeVal = "Safe (+" + f1(minSafe) + " m OK)";
      safeSub = "Clear of " + S.env.label + " & boom";
    } else {
      safeVal = "Safe (+" + f1(loadBoomClr.gap) + " m)";
      safeSub = "Clear of boom & ground";
    }

    var capTxt = lk.pt ? f1(lk.pt.capacity_t) + " t" : "–";
    var tiles = [
      {
        k: "Rated capacity (SWL)",
        v: lk.pt ? f1(lk.pt.capacity_t) + " t" : "No chart value",
        cls: "swl" + (lk.pt ? "" : " none"),
      },
      {
        k: "Load indicator",
        v: loadM.title,
        sub: loadM.detail,
        cls: "load-ind " + loadM.band,
        barPct: loadM.barPct,
      },
      {
        k: "Safe distance",
        v: safeVal,
        sub: safeSub,
        cls: "load-ind " + safeBand,
      },
      { k: byAngle ? "Radius (calculated)" : "Radius", v: f1(R) + " m" },
      { k: "Boom length", v: f1(g.b) + " m" },
      { k: "Jib", v: g.j ? f1(g.j) + " m @ " + f1(g.o) + "°" : "None" },
      { k: "Boom angle", v: f1(ang) + "°" },
      { k: "Tip height", v: f1(H) + " m" },
      { k: "Load elevation", v: f1(resolvedBottomY) + " m" },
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
    var miniLoad =
      loadM.pct != null
        ? Math.round(loadM.pct) + "%"
        : loadM.safe75 != null
          ? "<" + f1(loadM.safe75) + "t"
          : "–";
    var miniStatusTxt = "",
      miniStatusCls = "safe";
    if (loadBoomClr && loadBoomClr.fouls) {
      miniStatusTxt = "LOAD FOUL!";
      miniStatusCls = "risky";
    } else if (clr && clr.fouls) {
      miniStatusTxt = "BOOM FOUL!";
      miniStatusCls = "risky";
    } else if (loadM.band === "risky" || loadM.band === "overload") {
      miniStatusTxt = loadM.band === "risky" ? "RISKY!" : "OVERLOAD";
      miniStatusCls = "risky";
    } else if (clr) {
      miniStatusTxt = "+" + f1(clr.gap) + " m";
      miniStatusCls = clr.tight ? "critical" : "safe";
    }
    updateMini({
      swl: lk.pt ? f1(lk.pt.capacity_t) + " t" : "n/a",
      load: miniLoad,
      loadBand: loadM.band,
      r: f1(R) + " m",
      h: f1(H) + " m",
      b: f1(g.b) + " m",
      j: g.j ? f1(g.j) + " m" : "None",
      a: f1(ang) + "°",
      e: f1(resolvedBottomY) + " m",
      statusTxt: miniStatusTxt,
      statusCls: miniStatusCls,
    });
    setNotes(notes);

    S.lastReport = {
      crane: crane,
      cfg: cfg,
      g: g,
      R: R,
      ang: ang,
      H: H,
      swl: swlVal,
      loadM: loadM,
      spec: spec,
      env: S.env,
      clr: clr,
      loadBoomClr: loadBoomClr,
      pickInfo: pickInfo,
      elevM: resolvedBottomY,
      byAngle: byAngle,
    };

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
          loadSpec: spec,
          loadBadgeTxt: loadM.hookText,
          loadBadgeColor: loadM.hookColor,
          loadBand: loadM.band,
          env: S.env,
          pickR: pickInfo ? pickInfo.r : null,
          liftBottomY: explicitBottomY,
          liftElevText:
            S.liftElevText ||
            (S.manualHoistY != null ? "E = " + f1(resolvedBottomY) + " m" : ""),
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

  function stopPlayLift(keepPos) {
    if (S.liftRaf) {
      cancelAnimationFrame(S.liftRaf);
      S.liftRaf = null;
    }
    if (!keepPos) {
      S.liftBottomY = null;
      S.liftElevText = "";
      S.liftPhase = null;
    }
    if (E.playLift) E.playLift.innerHTML = "&#9654; Play lift";
  }

  function stopPlay() {
    clearTimeout(S.tableTimer);
    if (S.timer) {
      clearInterval(S.timer);
      S.timer = null;
    }
    E.play.innerHTML = "&#9654; Play chart";
  }

  function easeIO(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function stepHoistBy(deltaM) {
    stopPlay();
    stopPlayLift(false);
    var b = S.hoistBounds || { minY: 0, maxY: 30, curY: 2 };
    var start = S.manualHoistY != null ? S.manualHoistY : b.curY;
    S.manualHoistY = clamp(Number((start + deltaM).toFixed(2)), b.minY, b.maxY);
    update({ instant: true, skipTable: true });
  }

  function togglePlayLift() {
    if (S.liftRaf) {
      stopPlayLift(false);
      update({ instant: true });
      return;
    }
    stopPlay();
    S.manualHoistY = null;
    var g = selectedGroup();
    if (!g) return;
    var crane = craneMap[g.crane];
    var spec = getLoadSpec();
    var env = S.env;
    var off = (crane && crane.pivot_offset_m) || 0;

    if (!env) {
      // Open site: hoist load smoothly from 0 m elevation to suspended hook elevation
      var curR =
        S.userR != null
          ? S.userR
          : parseFloat(E.slider.value) || g.pts[0].radius_m;
      var curA =
        S.userA != null ? S.userA : solveAngle(curR, g.b, g.j, rad(g.o), off).a;
      var tipH = geomHeight(
        rad(curA),
        g.b,
        g.j,
        rad(g.o),
        crane.pivot_height_m || 3,
      );
      var maxLiftY = Math.max(1.5, tipH - spec.loadH - 3.2);
      var durOpen = 2200;
      var t0Open = performance.now();
      E.playLift.innerHTML = "&#9632; Stop lift";
      var stepOpen = function (now) {
        var u = Math.min(1, (now - t0Open) / durOpen);
        var y = maxLiftY * easeIO(u);
        S.liftBottomY = y;
        S.liftElevText = "E = " + f1(y) + " m";
        S.liftPhase =
          u < 1
            ? "Hoisting from 0.0 m ground..."
            : "Elevated at " + f1(y) + " m";
        update({ instant: true, skipTable: true });
        if (u < 1) {
          S.liftRaf = requestAnimationFrame(stepOpen);
        } else {
          stopPlayLift(true);
          renderTable(computeAll());
          update({ instant: true, skipTable: true });
        }
      };
      S.liftRaf = requestAnimationFrame(stepOpen);
      return;
    }

    var pickInfo = calcPickRadius(env, crane, g, spec);
    var rPick = pickInfo ? pickInfo.r : env.rPlace;
    var rPlace = env.rPlace;
    var liftClearY = env.H + 1.6;
    var d1 = 1800,
      d2 = 2400,
      d3 = 1600,
      total = d1 + d2 + d3;
    var t0 = performance.now();
    if (E.playLift) E.playLift.innerHTML = "&#9632; Stop lift";

    var stepLift = function (now) {
      var elap = Math.min(total, now - t0);
      var rCur, yCur;
      if (elap <= d1) {
        var p1 = easeIO(elap / d1);
        rCur = rPick;
        yCur = liftClearY * p1;
        S.liftPhase =
          "Stage 1/3 · Hoisting from 0.0 m at R = " + f1(rPick) + " m";
      } else if (elap <= d1 + d2) {
        var p2 = easeIO((elap - d1) / d2);
        rCur = rPick + (rPlace - rPick) * p2;
        yCur = liftClearY;
        S.liftPhase =
          "Stage 2/3 · Booming out to R = " + f1(rPlace) + " m above roof";
      } else {
        var p3 = easeIO((elap - d1 - d2) / d3);
        rCur = rPlace;
        yCur = liftClearY + (env.H - liftClearY) * p3;
        S.liftPhase =
          elap < total
            ? "Stage 3/3 · Landing onto " + env.label
            : "Landed at " + f1(env.H) + " m elevation";
      }

      var rRound = Number(rCur.toFixed(1));
      S.liftBottomY = yCur;
      S.liftElevText = "E = " + f1(yCur) + " m";
      E.radius.value = String(rRound);
      E.angle.value = "";
      S.userR = rRound;
      S.userA = null;
      update({ instant: true, skipTable: true });

      if (elap < total) {
        S.liftRaf = requestAnimationFrame(stepLift);
      } else {
        stopPlayLift(true);
        renderTable(computeAll());
        update({ instant: true, skipTable: true });
      }
    };
    S.liftRaf = requestAnimationFrame(stepLift);
  }

  function saveEnvironment() {
    var h = E.envHeight ? parse(E.envHeight.value) : null;
    if (h == null || h <= 0) {
      if (window.CraneAuth && window.CraneAuth.showSidePopup) {
        window.CraneAuth.showSidePopup(
          "Structure height required",
          "Enter the building or structure height (m) before saving.",
          "warning",
        );
      }
      if (E.envHeight) E.envHeight.focus();
      return;
    }

    var rTarget = E.envRadius ? parse(E.envRadius.value) : null;
    if (rTarget == null || rTarget <= 0) rTarget = parse(E.radius.value);
    if (rTarget == null || rTarget <= 0) {
      if (window.CraneAuth && window.CraneAuth.showSidePopup) {
        window.CraneAuth.showSidePopup(
          "Target radius required",
          "Enter the target landing radius (m) so the structure is placed safely under the load.",
          "warning",
        );
      }
      if (E.envRadius) E.envRadius.focus();
      return;
    }

    if (E.envRadius) E.envRadius.value = String(rTarget);
    E.radius.value = String(rTarget);
    E.angle.value = "";
    S.userR = rTarget;
    S.userA = null;

    var t = (E.envType && E.envType.value) || "building";
    var def = ENV_DEFAULTS[t] || ENV_DEFAULTS.building;
    var w = E.envWidth ? parse(E.envWidth.value) : null;
    if (w == null || w <= 0) w = def.w;
    var rPickOv = E.envPickRadius ? parse(E.envPickRadius.value) : null;
    var spec = getLoadSpec();

    var xFront;
    if (t === "wall" || w < 3) {
      xFront = Math.max(4.0, rTarget - w / 2);
    } else {
      var inset = clamp(
        Math.max(spec.halfSpanX + 1.2, w * 0.42),
        1.4,
        Math.max(1.4, w - 1.4),
      );
      xFront = Math.max(4.5, rTarget - inset);
    }
    var xBack = xFront + w;

    S.env = {
      type: t,
      label: def.label,
      H: h,
      W: w,
      xFront: xFront,
      xBack: xBack,
      rPlace: rTarget,
      rPickOverride: rPickOv != null && rPickOv > 0 ? rPickOv : null,
    };
    S.worldKey = null;
    stopPlayLift(false);
    stopPlay();

    if (E.envPanel && E.envToggleBtn) {
      E.envPanel.hidden = true;
      E.envToggleBtn.setAttribute("aria-expanded", "false");
    }
    update();
    if (window.CraneAuth && window.CraneAuth.showSidePopup) {
      window.CraneAuth.showSidePopup(
        "Environment saved",
        def.label +
          " (" +
          f1(h) +
          " m) fixed for landing at R = " +
          f1(rTarget) +
          " m.",
        "success",
      );
    }
  }

  function clearEnvironment() {
    S.env = null;
    S.worldKey = null;
    stopPlayLift(false);
    if (E.envHeight) E.envHeight.value = "";
    if (E.envWidth) E.envWidth.value = "";
    if (E.envRadius) E.envRadius.value = "";
    if (E.envPickRadius) E.envPickRadius.value = "";
    update();
    if (window.CraneAuth && window.CraneAuth.showSidePopup) {
      window.CraneAuth.showSidePopup(
        "Environment cleared",
        "Returned to open site mode.",
        "info",
      );
    }
  }

  function buildAndPrintPlan() {
    var rep = S.lastReport;
    if (!rep || !E.printSheet) return;
    var opEl = $("profileUser");
    var opName = opEl ? opEl.textContent : "Operator";
    var nowTxt = new Date().toLocaleString();
    var craneName =
      (rep.crane.manufacturer ? rep.crane.manufacturer + " " : "") +
      (rep.crane.model || rep.crane.crane_id);
    var cfgName = rep.cfg
      ? rep.cfg.config_name || rep.g.config_id
      : rep.g.config_id;
    var clrTxt = "Open site (No obstacle)";
    var clrCls = "safe";
    if (rep.clr) {
      if (rep.clr.fouls) {
        clrTxt = "BOOM FOULS STRUCTURE!";
        clrCls = "foul";
      } else if (rep.clr.tight) {
        clrTxt = "+" + f1(rep.clr.gap) + " m (Tight clearance)";
        clrCls = "critical";
      } else {
        clrTxt = "+" + f1(rep.clr.gap) + " m (Clear)";
        clrCls = "safe";
      }
    }

    var row = function (k, v) {
      return (
        '<div class="ps-row"><span>' +
        esc(k) +
        "</span><b>" +
        esc(v) +
        "</b></div>"
      );
    };

    var svgClone = E.svg.cloneNode(true);
    svgClone.removeAttribute("id");
    var innerG = svgClone.querySelector("[id]");
    if (innerG) innerG.removeAttribute("id");

    E.printSheet.innerHTML =
      '<div class="ps-head">' +
      "<div><h1>Crane Lift Plan Summary</h1><div>" +
      esc(craneName) +
      " &middot; " +
      esc(rep.g.att) +
      "</div></div>" +
      '<div class="ps-meta"><div>Generated: ' +
      esc(nowTxt) +
      "</div><div>Operator: " +
      esc(opName) +
      "</div></div>" +
      "</div>" +
      '<div class="ps-grid">' +
      '<div class="ps-card"><h3>Crane &amp; Rigging Setup</h3>' +
      row("Crane model", craneName) +
      row("Configuration", cfgName) +
      row("Main boom", f1(rep.g.b) + " m") +
      row("Jib", rep.g.j ? f1(rep.g.j) + " m @ " + f1(rep.g.o) + "°" : "None") +
      row(
        "Counterweight",
        rep.cfg &&
          (rep.cfg.counterweight_label || rep.cfg.counterweight_t != null)
          ? String(
              rep.cfg.counterweight_label || f1(rep.cfg.counterweight_t) + " t",
            )
          : "–",
      ) +
      "</div>" +
      '<div class="ps-card"><h3>Geometry &amp; Chart SWL</h3>' +
      row(
        "Rated SWL",
        rep.swl != null ? f1(rep.swl) + " t" : "No chart value",
      ) +
      row("Working radius", f1(rep.R) + " m") +
      row("Boom angle", f1(rep.ang) + "°") +
      row("Tip height", f1(rep.H) + " m") +
      row("Lookup mode", rep.byAngle ? "By Boom Angle" : "By Radius") +
      "</div>" +
      '<div class="ps-card"><h3>Load &amp; Utilization</h3>' +
      row(
        "Total load (incl. rigging)",
        rep.spec.weight != null ? f1(rep.spec.weight) + " t" : "Not entered",
      ) +
      row("Load type &amp; size", rep.spec.summary) +
      row("Load elevation", rep.elevM != null ? f1(rep.elevM) + " m" : "–") +
      '<div class="ps-row"><span>Load indicator</span><b><span class="ps-status ' +
      esc(rep.loadM.band) +
      '">' +
      esc(rep.loadM.title) +
      "</span></b></div>" +
      '<div class="ps-row"><span>Load vs boom</span><b><span class="ps-status ' +
      (rep.loadBoomClr && rep.loadBoomClr.fouls
        ? "foul"
        : rep.loadBoomClr && rep.loadBoomClr.tight
          ? "critical"
          : "safe") +
      '">' +
      (rep.loadBoomClr && rep.loadBoomClr.fouls
        ? "LOAD TOUCHES BOOM!"
        : rep.loadBoomClr && rep.loadBoomClr.tight
          ? "+" + f1(rep.loadBoomClr.gap) + " m (Tight)"
          : "Clear") +
      "</span></b></div>" +
      "</div>" +
      '<div class="ps-card"><h3>Environment &amp; Clearance</h3>' +
      row(
        "Structure",
        rep.env
          ? rep.env.label +
              " (" +
              f1(rep.env.H) +
              " m H × " +
              f1(rep.env.W) +
              " m W)"
          : "Open site",
      ) +
      row(
        "Landing / Pick radius",
        rep.env
          ? f1(rep.env.rPlace) +
              " m / " +
              (rep.pickInfo ? f1(rep.pickInfo.r) + " m" : "–")
          : "–",
      ) +
      '<div class="ps-row"><span>Boom clearance</span><b><span class="ps-status ' +
      esc(clrCls) +
      '">' +
      esc(clrTxt) +
      "</span></b></div>" +
      (rep.clr
        ? row(
            "Tip height headroom",
            rep.clr.lowTip
              ? "Insufficient height!"
              : "+" + f1(rep.clr.headroom) + " m OK",
          )
        : "") +
      "</div>" +
      "</div>" +
      '<div class="ps-diag"></div>' +
      '<div class="ps-signs">' +
      '<div class="ps-sign">Prepared by (Operator / Rigger)</div>' +
      '<div class="ps-sign">Checked by (Lift Supervisor)</div>' +
      '<div class="ps-sign">Site Approval &amp; Date</div>' +
      "</div>" +
      '<div class="ps-warn"><strong>Planning aid only.</strong> Verify final lift against the manufacturer\'s official load chart, crane LMI, ground bearing pressure, and wind limits before lifting. &copy; 2026 Akash Kumar Sahu</div>';

    var slot = E.printSheet.querySelector(".ps-diag");
    if (slot) slot.appendChild(svgClone);
    if (document.body) document.body.click();
    window.print();
  }

  function togglePlay() {
    if (S.timer) {
      stopPlay();
      return;
    }
    stopPlayLift(false);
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
    stopPlayLift(false);
    S.manualHoistY = null;
    ["config", "att", "boom", "jib", "off"].forEach(function (k) {
      E[k].value = "";
      if (E[k].options.length) E[k].selectedIndex = 0;
      syncCustomSelect(E[k]);
    });
    E.radius.value = "";
    E.angle.value = "";
    if (E.loadWeight) E.loadWeight.value = "";
    if (E.loadType) {
      E.loadType.value = "box";
      syncCustomSelect(E.loadType);
    }
    if (E.loadLen) E.loadLen.value = "";
    if (E.loadWid) E.loadWid.value = "";
    if (E.loadHei) E.loadHei.value = "";
    if (E.loadDia) E.loadDia.value = "";
    if (E.loadDiaUnit) {
      E.loadDiaUnit.value = "mm";
      syncCustomSelect(E.loadDiaUnit);
    }
    if (E.pipeCount) E.pipeCount.value = "1";
    if (E.loadPanel && E.loadToggleBtn) {
      E.loadPanel.hidden = true;
      E.loadToggleBtn.setAttribute("aria-expanded", "false");
    }
    syncLoadDimVisibility("box");
    syncLoadBadge();

    S.env = null;
    if (E.envType) {
      E.envType.value = "building";
      syncCustomSelect(E.envType);
    }
    if (E.envHeight) E.envHeight.value = "";
    if (E.envWidth) E.envWidth.value = "";
    if (E.envRadius) E.envRadius.value = "";
    if (E.envPickRadius) E.envPickRadius.value = "";
    if (E.envPanel && E.envToggleBtn) {
      E.envPanel.hidden = true;
      E.envToggleBtn.setAttribute("aria-expanded", "false");
    }
    syncEnvBadge(null);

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

    if (targetCollapsed && fromH <= 0.5) {
      E.inputs.classList.add("no-body-anim");
      clearBodyInline();
      E.inputs.classList.add("is-collapsed");
      void E.inputs.offsetHeight;
      requestAnimationFrame(function () {
        if (E.inputs) E.inputs.classList.remove("no-body-anim");
      });
      if (mobileInputs.fixed && E.inputs) {
        mobileInputs.collapsedH =
          E.inputs.offsetHeight || mobileInputs.collapsedH;
      }
      return;
    }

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
    if (opts.openOverlay) {
      shouldBeFixed = true;
      mobileInputs.collapsed = false;
      mobileInputs.userPinned = false;
    } else if (!mobileInputs.fixed) {
      var enterY =
        slotTop + (mobileInputs.userPinned ? 14 : mobileInputs.dockedH || 420);
      shouldBeFixed = window.scrollY > enterY;
    } else if (!mobileInputs.collapsed) {
      shouldBeFixed = window.scrollY > slotTop + 8;
    } else if (mobileInputs.userPinned) {
      shouldBeFixed = window.scrollY > slotTop + 8;
    } else {
      var ph =
        parseFloat(E.inputsSlot.style.minHeight) || mobileInputs.dockedH || 420;
      var exitY = Math.max(slotTop + 8, slotTop + ph - colH);
      shouldBeFixed = window.scrollY > exitY;
    }

    if (shouldBeFixed && !mobileInputs.fixed) {
      var phEnter = mobileInputs.userPinned
        ? E.inputs.offsetHeight || colH
        : mobileInputs.dockedH || E.inputs.offsetHeight || 480;
      E.inputsSlot.style.minHeight = phEnter + "px";
      mobileInputs.fixed = true;
      if (opts.openOverlay) {
        mobileInputs.collapsed = false;
        E.inputs.classList.add("is-fixed");
        setInputsCollapsed(false, { forceAnim: true });
      } else {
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
      }
    } else if (!shouldBeFixed && mobileInputs.fixed) {
      var prevMinH = parseFloat(E.inputsSlot.style.minHeight) || 0;
      mobileInputs.fixed = false;
      mobileInputs.userPinned = true;
      mobileInputs.collapsed = true;
      clearTimeout(mobileInputs.enterTimer);
      E.inputs.classList.remove("is-fixed", "is-entering");
      setInputsCollapsed(true, { instant: true });
      E.inputsSlot.style.minHeight = "";
      var nowH = E.inputs.offsetHeight || colH;
      if (prevMinH > nowH + 8) {
        var htmlStyle2 = document.documentElement.style;
        var prevSB2 = htmlStyle2.scrollBehavior;
        htmlStyle2.scrollBehavior = "auto";
        window.scrollTo(0, Math.max(0, window.scrollY - (prevMinH - nowH)));
        htmlStyle2.scrollBehavior = prevSB2;
      }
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
      var showMini =
        !(shell && shell.hidden) &&
        mobileInputs.fixed &&
        mobileInputs.collapsed;
      mini.hidden = !!(shell && shell.hidden);
      mini.classList.toggle("is-hidden", !showMini);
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
      if (
        targetCollapsed &&
        E.inputsBody &&
        E.inputsBody.style.height === "0.0px"
      ) {
        E.inputsBody.style.height = "0px";
      }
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

  function onResetCurrentCrane() {
    stopPlay();
    stopPlayLift(false);
    closeAllCustomSelects();
    resetFiltersAndInputs();
    if (isMobile()) syncMobileInputsUI({ instant: true });
    if (window.CraneAuth && window.CraneAuth.showSidePopup) {
      window.CraneAuth.showSidePopup(
        "Inputs reset",
        "Cleared all fields for the selected crane.",
        "info",
      );
    }
  }

  function closeResetModal() {
    if (E.resetModal) E.resetModal.hidden = true;
  }

  function openResetModal() {
    if (!E.resetModal) {
      onResetCurrentCrane();
      return;
    }
    closeAllCustomSelects();
    E.resetModal.hidden = false;
  }

  function onResetAll() {
    closeResetModal();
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
    stopPlayLift(false);
    S.sliderKey = null;
    refreshOptions();
    update();
  }
  function onNumberChange() {
    stopPlay();
    stopPlayLift(false);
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
    [
      "crane",
      "config",
      "att",
      "boom",
      "jib",
      "off",
      "loadType",
      "loadDiaUnit",
      "envType",
    ].forEach(function (k) {
      if (E[k]) enhanceSelect(E[k], k === "config");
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

    if (E.loadToggleBtn && E.loadPanel) {
      E.loadToggleBtn.addEventListener("click", function () {
        var open = E.loadPanel.hidden;
        E.loadPanel.hidden = !open;
        E.loadToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
        if (isMobile() && !mobileInputs.fixed && !mobileInputs.collapsed) {
          mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
        }
      });
    }

    var prevLoadType = (E.loadType && E.loadType.value) || "box";
    if (E.loadType) {
      E.loadType.addEventListener("change", function () {
        stopPlayLift(false);
        syncLoadDimVisibility(prevLoadType);
        prevLoadType = E.loadType.value || "box";
        update({ skipTable: true });
      });
    }
    if (E.loadDiaUnit) {
      E.loadDiaUnit.addEventListener("change", function () {
        stopPlayLift(false);
        syncLoadDimVisibility(prevLoadType);
        update({ skipTable: true });
      });
    }
    [
      E.loadWeight,
      E.loadLen,
      E.loadWid,
      E.loadHei,
      E.loadDia,
      E.pipeCount,
    ].forEach(function (inp) {
      if (!inp) return;
      inp.addEventListener("input", function () {
        stopPlayLift(false);
        update({ skipTable: true });
      });
    });

    if (E.envToggleBtn && E.envPanel) {
      E.envToggleBtn.addEventListener("click", function () {
        var open = E.envPanel.hidden;
        E.envPanel.hidden = !open;
        E.envToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
        if (
          open &&
          E.envRadius &&
          !E.envRadius.value &&
          E.radius &&
          E.radius.value
        ) {
          E.envRadius.value = E.radius.value;
        }
        if (isMobile() && !mobileInputs.fixed && !mobileInputs.collapsed) {
          mobileInputs.dockedH = E.inputs.offsetHeight || mobileInputs.dockedH;
        }
      });
    }
    if (E.envSaveBtn) E.envSaveBtn.addEventListener("click", saveEnvironment);
    if (E.envClearBtn)
      E.envClearBtn.addEventListener("click", clearEnvironment);

    E.slider.addEventListener("input", function () {
      stopPlay();
      stopPlayLift(false);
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
    if (E.playLift) E.playLift.addEventListener("click", togglePlayLift);
    if (E.printPlan) E.printPlan.addEventListener("click", buildAndPrintPlan);
    if (E.hoistTrack) {
      var trackDrag = null;
      var applyHoistClientY = function (clientY) {
        var r = E.hoistTrack.getBoundingClientRect();
        if (!r || r.height < 4) return;
        var pct = clamp((r.bottom - clientY) / r.height, 0, 1);
        var b = S.hoistBounds || { minY: 0, maxY: 30 };
        stopPlay();
        stopPlayLift(false);
        S.manualHoistY = Number((b.minY + (b.maxY - b.minY) * pct).toFixed(2));
        update({ instant: true, skipTable: true });
      };
      E.hoistTrack.addEventListener("pointerdown", function (ev) {
        if (ev.button && ev.button !== 0) return;
        trackDrag = ev.pointerId;
        E.hoistTrack.classList.add("is-active");
        try {
          E.hoistTrack.setPointerCapture(ev.pointerId);
        } catch (_) {}
        applyHoistClientY(ev.clientY);
      });
      E.hoistTrack.addEventListener("pointermove", function (ev) {
        if (trackDrag !== ev.pointerId) return;
        applyHoistClientY(ev.clientY);
      });
      var endTrack = function (ev) {
        if (trackDrag !== ev.pointerId) return;
        trackDrag = null;
        E.hoistTrack.classList.remove("is-active");
        try {
          if (E.hoistTrack.hasPointerCapture(ev.pointerId))
            E.hoistTrack.releasePointerCapture(ev.pointerId);
        } catch (_) {}
      };
      E.hoistTrack.addEventListener("pointerup", endTrack);
      E.hoistTrack.addEventListener("pointercancel", endTrack);
      E.hoistTrack.addEventListener("keydown", function (ev) {
        if (ev.key === "ArrowUp" || ev.key === "PageUp") {
          ev.preventDefault();
          stepHoistBy(ev.key === "PageUp" ? 2.0 : 0.5);
        } else if (ev.key === "ArrowDown" || ev.key === "PageDown") {
          ev.preventDefault();
          stepHoistBy(ev.key === "PageDown" ? -2.0 : -0.5);
        }
      });
    }
    E.reset.addEventListener("click", openResetModal);
    if (E.resetConfirmBtn) {
      E.resetConfirmBtn.addEventListener("click", function () {
        closeResetModal();
        onResetCurrentCrane();
      });
    }
    if (E.resetCancelBtn) {
      E.resetCancelBtn.addEventListener("click", closeResetModal);
    }
    if (E.resetModal) {
      E.resetModal.addEventListener("click", function (ev) {
        if (ev.target === E.resetModal) closeResetModal();
      });
    }
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && E.resetModal && !E.resetModal.hidden) {
        closeResetModal();
      }
    });
    E.tbody.addEventListener("click", function (ev) {
      var tr = ev.target.closest("tr");
      if (!tr || !tr.dataset.key) return;
      stopPlay();
      stopPlayLift(false);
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
        if (!isMobile()) return;
        syncMobileInputsUI({ forceAnim: true, openOverlay: true });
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
