/* PPTX (PowerPoint): разбор слайдов (фигуры, текст, картинки, таблицы, группы),
   отрисовка, правка текста абзацев и сборка обратно в .pptx. Без внешних библиотек. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./office-ooxml.js"));
  else root.OfficePptx = factory(root.OfficeOoxml);
})(typeof self !== "undefined" ? self : this, function (O) {
  "use strict";

  var IMG_MIME = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml"
  };
  var SCHEME_MAP = { tx1: "dk1", tx2: "dk2", bg1: "lt1", bg2: "lt2" };
  var DEFAULT_THEME = {
    dk1: "000000", lt1: "ffffff", dk2: "44546a", lt2: "e7e6e6",
    accent1: "4472c4", accent2: "ed7d31", accent3: "a5a5a5", accent4: "ffc000",
    accent5: "5b9bd5", accent6: "70ad47", hlink: "0563c1", folHlink: "954f72"
  };
  var PRST = {
    black: "000000", white: "ffffff", red: "ff0000", green: "008000", blue: "0000ff",
    yellow: "ffff00", gray: "808080", grey: "808080", orange: "ffa500", purple: "800080"
  };
  var CLIP = {
    triangle: "polygon(50% 0%, 100% 100%, 0% 100%)",
    rtTriangle: "polygon(0% 0%, 100% 100%, 0% 100%)",
    diamond: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)",
    parallelogram: "polygon(25% 0%, 100% 0%, 75% 100%, 0% 100%)",
    trapezoid: "polygon(20% 0%, 80% 0%, 100% 100%, 0% 100%)",
    pentagon: "polygon(50% 0%, 100% 38%, 82% 100%, 18% 100%, 0% 38%)",
    hexagon: "polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)",
    octagon: "polygon(30% 0%, 70% 0%, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0% 70%, 0% 30%)",
    chevron: "polygon(0% 0%, 75% 0%, 100% 50%, 75% 100%, 0% 100%, 25% 50%)",
    plus: "polygon(35% 0%, 65% 0%, 65% 35%, 100% 35%, 100% 65%, 65% 65%, 65% 100%, 35% 100%, 35% 65%, 0% 65%, 0% 35%, 35% 35%)"
  };

  function extOf(name) {
    var s = String(name || ""), d = s.lastIndexOf(".");
    return d > 0 ? s.slice(d + 1).toLowerCase() : "";
  }
  function isExternalTarget(t) { return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(t || "")); }
  function px(emu) { return (parseFloat(emu) || 0) / 9525; }
  function parseHex(hex) {
    var h = String(hex || "").replace("#", "");
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgba(hex, alpha) {
    var c = parseHex(hex);
    if (!c) return hex || "#000000";
    if (alpha == null || alpha >= 1) return "#" + hex.replace("#", "").toLowerCase();
    return "rgba(" + c[0] + ", " + c[1] + ", " + c[2] + ", " + (Math.round(alpha * 1000) / 1000) + ")";
  }
  function blendWhite(hex, alpha) {
    var c = parseHex(hex);
    if (!c) return "#ffffff";
    var a = alpha == null ? 1 : alpha;
    var out = c.map(function (v) { return Math.round(v * a + 255 * (1 - a)); });
    return "#" + out.map(function (v) { return (v < 16 ? "0" : "") + v.toString(16); }).join("");
  }

  function colorFromNode(colEl, theme) {
    if (!colEl) return null;
    var hex = null;
    if (colEl.localName === "srgbClr") hex = colEl.getAttribute("val");
    else if (colEl.localName === "schemeClr") {
      var v = colEl.getAttribute("val");
      var key = SCHEME_MAP[v] || v;
      hex = (theme && theme[key]) || DEFAULT_THEME[key] || null;
    } else if (colEl.localName === "sysClr") hex = colEl.getAttribute("lastClr") || (colEl.getAttribute("val") === "window" ? "ffffff" : "000000");
    else if (colEl.localName === "prstClr") hex = PRST[colEl.getAttribute("val")] || null;
    if (!hex || !/^[0-9a-fA-F]{6}$/.test(hex)) return null;
    var alpha = 1;
    var al = O.first(colEl, "alpha");
    if (al) {
      var a = parseInt(al.getAttribute("val"), 10);
      if (isFinite(a)) alpha = Math.max(0, Math.min(1, a / 100000));
    }
    // Модификаторы tint/shade (например, цвет подзаголовка tx1 + tint 75000).
    var tintEl = O.first(colEl, "tint"), shadeEl = O.first(colEl, "shade");
    if (tintEl || shadeEl) {
      var ch = parseHex(hex), k;
      if (tintEl) {
        k = Math.max(0, Math.min(1, (parseInt(tintEl.getAttribute("val"), 10) || 0) / 100000));
        ch = ch.map(function (v) { return Math.round(v * k + 255 * (1 - k)); });
      }
      if (shadeEl) {
        k = Math.max(0, Math.min(1, (parseInt(shadeEl.getAttribute("val"), 10) || 0) / 100000));
        ch = ch.map(function (v) { return Math.round(v * k); });
      }
      hex = ch.map(function (v) { return (v < 16 ? "0" : "") + v.toString(16); }).join("");
    }
    return { color: "#" + hex.toLowerCase(), alpha: alpha };
  }
  function colorFromFill(fillEl, theme) {
    if (!fillEl) return null;
    return colorFromNode(O.kids(fillEl)[0], theme);
  }

  function parseTheme(xmlText) {
    var theme = {};
    try {
      var doc = O.parseXml(xmlText, "theme");
      var scheme = O.all(doc, "clrScheme")[0];
      if (!scheme) return theme;
      O.kids(scheme).forEach(function (slot) {
        var c = O.kids(slot)[0];
        if (!c) return;
        var hex = c.localName === "srgbClr" ? c.getAttribute("val") : (c.localName === "sysClr" ? (c.getAttribute("lastClr") || "000000") : null);
        if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) theme[slot.localName] = hex.toLowerCase();
      });
    } catch (e) { /* тема необязательна */ }
    return theme;
  }

  /* ---------- загрузка ---------- */
  async function load(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var entries = await O.readZip(bytes);
    var map = {};
    entries.forEach(function (e) { map[e.name] = e; });
    var presEntry = map["ppt/presentation.xml"];
    if (!presEntry) throw new Error("Это не презентация PowerPoint (.pptx): в архиве нет ppt/presentation.xml");
    var presXml = O.utf8Decode(presEntry.data);
    var presDoc = O.parseXml(presXml, "ppt/presentation.xml");
    var presRels = map["ppt/_rels/presentation.xml.rels"] ? O.relsMap(O.utf8Decode(map["ppt/_rels/presentation.xml.rels"].data)) : {};
    var theme = {};
    var themeEntry = null;
    Object.keys(map).forEach(function (n) { if (!themeEntry && /^ppt\/theme\/theme\d+\.xml$/.test(n)) themeEntry = map[n]; });
    if (themeEntry) theme = parseTheme(O.utf8Decode(themeEntry.data));
    var sldSz = O.first(presDoc.documentElement, "sldSz");
    var slideW = sldSz ? (parseFloat(sldSz.getAttribute("cx")) || 0) : 0;
    var slideH = sldSz ? (parseFloat(sldSz.getAttribute("cy")) || 0) : 0;
    if (!(slideW > 0)) slideW = 12192000;
    if (!(slideH > 0)) slideH = 6858000;

    var mediaUrls = {}, blobUrls = [];
    entries.forEach(function (e) {
      if (e.dir || e.name.indexOf("ppt/media/") !== 0) return;
      var mime = IMG_MIME[extOf(e.name)];
      if (!mime || typeof URL === "undefined" || !URL.createObjectURL) return;
      try {
        var url = URL.createObjectURL(new Blob([e.data], { type: mime }));
        mediaUrls[e.name] = url; blobUrls.push(url);
      } catch (err) { /* пропускаем */ }
    });

    var layouts = makeLayouts(map, theme);
    var slides = [];
    O.all(presDoc, "sldId").forEach(function (sid) {
      var rid = O.attr(sid, "r:id");
      var target = presRels[rid];
      if (!target || isExternalTarget(target)) return;
      var path = O.resolvePath("ppt/presentation.xml", target);
      var entry = map[path];
      if (!entry) return;
      var xmlText = O.utf8Decode(entry.data);
      var fileName = path.split("/").pop();
      var relsPath = "ppt/slides/_rels/" + fileName + ".rels";
      var rels = map[relsPath] ? O.relsMap(O.utf8Decode(map[relsPath].data)) : {};
      var slide = parseSlide(xmlText, path, rels, theme, mediaUrls, layouts);
      slide.index = slides.length;
      slides.push(slide);
    });
    var shapesCount = 0;
    slides.forEach(function (s) { shapesCount += s.shapes.length; });
    return {
      kind: "pptx", ext: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      size: bytes.byteLength, entries: entries, slides: slides, slideW: slideW, slideH: slideH,
      mediaUrls: mediaUrls, blobUrls: blobUrls, edits: new Map(),
      stats: { slides: slides.length, shapes: shapesCount, edits: 0 }
    };
  }

  function dispose(doc) {
    if (!doc || !doc.blobUrls) return;
    doc.blobUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    doc.blobUrls = [];
  }

  /* ---------- разбор слайда ---------- */
  function parseXfrm(xf) {
    if (!xf) return null;
    var off = O.first(xf, "off"), ext = O.first(xf, "ext");
    if (!off || !ext) return null;
    var rot = parseFloat(xf.getAttribute("rot")) || 0;
    return {
      x: parseFloat(off.getAttribute("x")) || 0, y: parseFloat(off.getAttribute("y")) || 0,
      w: parseFloat(ext.getAttribute("cx")) || 0, h: parseFloat(ext.getAttribute("cy")) || 0,
      rot: rot / 60000,
      flipH: xf.getAttribute("flipH") === "1" || xf.getAttribute("flipH") === "true",
      flipV: xf.getAttribute("flipV") === "1" || xf.getAttribute("flipV") === "true"
    };
  }

  function parseRunProps(rPr, theme) {
    var st = { szPt: 0, b: false, i: false, u: false, strike: false, color: null, alpha: 1 };
    if (!rPr) return st;
    var sz = parseFloat(rPr.getAttribute("sz"));
    if (sz > 0) st.szPt = sz / 100;
    st.b = rPr.getAttribute("b") === "1" || rPr.getAttribute("b") === "true";
    st.i = rPr.getAttribute("i") === "1" || rPr.getAttribute("i") === "true";
    var u = rPr.getAttribute("u");
    st.u = !!u && u !== "none";
    var strike = rPr.getAttribute("strike");
    st.strike = !!strike && strike !== "noStrike";
    var fill = O.first(rPr, "solidFill");
    if (fill) { var c = colorFromFill(fill, theme); if (c) { st.color = c.color; st.alpha = c.alpha; } }
    return st;
  }

  /* Частично заданные свойства из defRPr (null — свойство не задано на этом уровне). */
  function parseDefRPr(defRPr, theme) {
    var out = { szPt: null, b: null, i: null, u: null, strike: null, color: null, alpha: 1 };
    if (!defRPr) return out;
    var sz = parseFloat(defRPr.getAttribute("sz"));
    if (sz > 0) out.szPt = sz / 100;
    var b = defRPr.getAttribute("b"); if (b != null) out.b = b === "1" || b === "true";
    var i = defRPr.getAttribute("i"); if (i != null) out.i = i === "1" || i === "true";
    var u = defRPr.getAttribute("u"); if (u != null) out.u = !!u && u !== "none";
    var strike = defRPr.getAttribute("strike"); if (strike != null) out.strike = !!strike && strike !== "noStrike";
    var fill = O.first(defRPr, "solidFill");
    if (fill) { var c = colorFromFill(fill, theme); if (c) { out.color = c.color; out.alpha = c.alpha; } }
    return out;
  }
  function mergeDef(dst, src) {
    if (!src) return dst;
    ["szPt", "b", "i", "u", "strike"].forEach(function (k) { if (dst[k] == null && src[k] != null) dst[k] = src[k]; });
    if (dst.color == null && src.color != null) { dst.color = src.color; dst.alpha = src.alpha; }
    return dst;
  }
  /* Свойства фрагмента: явные атрибуты rPr важнее унаследованных def. */
  function readRun(rPr, def, theme) {
    var st = parseRunProps(rPr, theme);
    var sz = rPr ? parseFloat(rPr.getAttribute("sz")) : NaN;
    if (!(sz > 0) && def.szPt) st.szPt = def.szPt;
    if (!rPr) {
      st.b = def.b === true; st.i = def.i === true; st.u = def.u === true; st.strike = def.strike === true;
      if (def.color) { st.color = def.color; st.alpha = def.alpha; }
      return st;
    }
    if (rPr.getAttribute("b") == null && def.b != null) st.b = def.b;
    if (rPr.getAttribute("i") == null && def.i != null) st.i = def.i;
    if (rPr.getAttribute("u") == null && def.u != null) st.u = def.u;
    if (rPr.getAttribute("strike") == null && def.strike != null) st.strike = def.strike;
    if (!O.first(rPr, "solidFill") && def.color) { st.color = def.color; st.alpha = def.alpha; }
    return st;
  }

  function bulletFlag(el) {
    if (!el) return null;
    if (O.first(el, "buNone")) return false;
    if (O.first(el, "buChar") || O.first(el, "buAutoNum")) return true;
    return null;
  }
  function readSpcPair(node) {
    if (!node) return null;
    var pts = O.first(node, "spcPts"), pct = O.first(node, "spcPct");
    if (pts) return { pts: (parseFloat(pts.getAttribute("val")) || 0) / 100, pct: null };
    if (pct) return { pts: null, pct: (parseFloat(pct.getAttribute("val")) || 0) / 100000 };
    return null;
  }
  function spacingOf(el) {
    if (!el) return null;
    var out = null;
    function put(key, v) { if (v != null) { if (!out) out = {}; if (out[key] == null) out[key] = v; } }
    put("before", readSpcPair(O.first(el, "spcBef")));
    put("after", readSpcPair(O.first(el, "spcAft")));
    var ln = O.first(el, "lnSpc"), pc = ln ? O.first(ln, "spcPct") : null;
    if (pc) put("line", (parseFloat(pc.getAttribute("val")) || 0) / 100000);
    return out;
  }
  function lvlPrOf(container, lvl) {
    if (!container) return null;
    return O.first(container, "lvl" + Math.min(9, Math.max(1, lvl + 1)) + "pPr");
  }

  /* Наследование: lstStyle фигуры → placeholder макета → placeholder образца → p:txStyles образца. */
  function parseParagraphs(txBody, ctx, shapeDefaults, phInfo) {
    var out = [];
    if (!txBody) return out;
    var lst = O.first(txBody, "lstStyle");
    var lvl1 = lst ? O.first(lst, "lvl1pPr") : null;
    var lvlDef = lvl1 ? O.first(lvl1, "defRPr") : null;
    var chainContainers = [];
    if (lst) chainContainers.push(lst);
    if (phInfo) {
      if (phInfo.layoutPh && phInfo.layoutPh.lstStyle) chainContainers.push(phInfo.layoutPh.lstStyle);
      if (phInfo.masterPh && phInfo.masterPh.lstStyle) chainContainers.push(phInfo.masterPh.lstStyle);
      var mstyle = ctx.master && ctx.master.styles ? ctx.master.styles[phInfo.styleCat] : null;
      if (mstyle) chainContainers.push(mstyle);
    }
    O.kids(txBody, "p").forEach(function (pEl) {
      var pPr = O.first(pEl, "pPr");
      var lvl = pPr ? (parseInt(pPr.getAttribute("lvl"), 10) || 0) : 0;
      var chain = [];
      chainContainers.forEach(function (c) { var lp = lvlPrOf(c, lvl); if (lp) chain.push(lp); });
      function pAttr(name, def) {
        if (pPr && pPr.getAttribute(name) != null) return pPr.getAttribute(name);
        for (var i = 0; i < chain.length; i++) if (chain[i].getAttribute(name) != null) return chain[i].getAttribute(name);
        return def;
      }
      var align = pAttr("algn", "l");
      var b = bulletFlag(pPr);
      for (var bi = 0; b == null && bi < chain.length; bi++) b = bulletFlag(chain[bi]);
      var bullet = b === true;
      var marL = parseFloat(pAttr("marL", "0")) || 0;
      var indent = parseFloat(pAttr("indent", "0")) || 0;
      var spc = null;
      function mergeSpc(s) {
        if (!s) return;
        if (!spc) { spc = { before: s.before || null, after: s.after || null, line: s.line != null ? s.line : null }; return; }
        if (!spc.before && s.before) spc.before = s.before;
        if (!spc.after && s.after) spc.after = s.after;
        if (spc.line == null && s.line != null) spc.line = s.line;
      }
      mergeSpc(spacingOf(pPr));
      chain.forEach(function (c) { mergeSpc(spacingOf(c)); });
      var def = { szPt: null, b: null, i: null, u: null, strike: null, color: null, alpha: 1 };
      mergeDef(def, parseDefRPr(pPr ? O.first(pPr, "defRPr") : null, ctx.theme));
      chain.forEach(function (c) { mergeDef(def, parseDefRPr(O.first(c, "defRPr"), ctx.theme)); });
      mergeDef(def, parseDefRPr(lvlDef, ctx.theme));
      var runs = [];
      var orig = "";
      O.kids(pEl).forEach(function (ch) {
        var ln = ch.localName;
        if (ln === "r" || ln === "fld") {
          var st = readRun(O.first(ch, "rPr"), def, ctx.theme);
          if (!st.szPt) st.szPt = shapeDefaults.szPt || 18;
          var tEl = O.first(ch, "t");
          var txt = tEl ? (tEl.textContent || "") : "";
          runs.push({ text: txt, st: st });
          orig += txt;
        } else if (ln === "br") {
          runs.push({ text: "", br: true, st: {} });
          orig += "\n";
        }
      });
      orig = orig.replace(/\r/g, "").replace(/\n+/g, " ");
      var baseSz = 0;
      for (var ri = 0; ri < runs.length; ri++) { if (runs[ri].st && runs[ri].st.szPt) { baseSz = runs[ri].st.szPt; break; } }
      if (!baseSz) baseSz = def.szPt || shapeDefaults.szPt || 18;
      function toPt(v) { if (!v) return 0; return v.pts != null ? v.pts : (v.pct || 0) * baseSz * 1.2; }
      out.push({
        node: pEl, index: out.length, align: align, lvl: lvl, bullet: bullet,
        marLpx: Math.max(0, marL + (indent < 0 ? indent : 0)) / 9525,
        spaceBefore: spc && spc.before ? toPt(spc.before) : 0,
        spaceAfter: spc && spc.after ? toPt(spc.after) : 0,
        lineHeight: spc && spc.line ? spc.line : 0,
        runs: runs, origText: orig, edited: undefined
      });
    });
    return out;
  }

  function pickAttr(el, name) {
    return el && el.getAttribute(name) != null ? el.getAttribute(name) : null;
  }
  function phOf(nv) {
    var nvPr = nv ? O.first(nv, "nvPr") : null;
    return nvPr ? O.first(nvPr, "ph") : null;
  }
  function findPh(host, type, idx, preferType) {
    if (!host || !host.placeholders.length) return null;
    var list = host.placeholders, i;
    function byIdx() {
      if (idx === "") return null;
      for (i = 0; i < list.length; i++) if (list[i].idx === idx) return list[i];
      return null;
    }
    function byType(t) {
      if (!t) return null;
      for (i = 0; i < list.length; i++) if (list[i].type === t) return list[i];
      return null;
    }
    var GROUP = { ctrTitle: ["title"], title: ["ctrTitle"], subTitle: ["obj", "body"], obj: ["body"], body: ["obj"], "": ["body", "obj"] };
    function byCompat(t) {
      var g = GROUP[t] || [];
      for (var j = 0; j < g.length; j++) { var res = byType(g[j]); if (res) return res; }
      return null;
    }
    if (preferType) return byType(type) || byCompat(type) || byIdx();
    return byIdx() || byType(type) || byCompat(type);
  }

  function parseSp(sp, ctx) {
    var nv = O.first(sp, "nvSpPr");
    var cNvPr = nv ? O.first(nv, "cNvPr") : null;
    var name = cNvPr ? (cNvPr.getAttribute("name") || "") : "";
    var ph = phOf(nv);
    var phInfo = null;
    if (ph) {
      var ptype = ph.getAttribute("type") || "", pidx = ph.getAttribute("idx") || "";
      var layoutPh = ctx.layout ? findPh(ctx.layout, ptype, pidx, false) : null;
      var ltype = (layoutPh && layoutPh.type) || ptype;
      var lidx = (layoutPh && layoutPh.idx) || pidx;
      if (!ltype && lidx === "1") ltype = "body";
      var masterPh = ctx.master ? findPh(ctx.master, ltype || "body", lidx, true) : null;
      var t = ptype || (layoutPh && layoutPh.type) || ltype;
      var styleCat = (t === "title" || t === "ctrTitle") ? "title" : (t === "dt" || t === "ftr" || t === "sldNum" || t === "hdr") ? "other" : "body";
      phInfo = { type: t, idx: pidx, layoutPh: layoutPh, masterPh: masterPh, styleCat: styleCat };
    }
    var spPr = O.first(sp, "spPr");
    var r = parseXfrm(O.first(spPr, "xfrm"));
    if (!r && phInfo) r = (phInfo.layoutPh && phInfo.layoutPh.xfrm) || (phInfo.masterPh && phInfo.masterPh.xfrm) || null;
    if (!r) return null;
    var fill = null, fillAlpha = 1;
    var solid = O.first(spPr, "solidFill");
    if (solid) {
      var c = colorFromFill(solid, ctx.theme);
      if (c) { fill = c.color; fillAlpha = c.alpha; }
    } else {
      var grad = O.first(spPr, "gradFill");
      if (grad) {
        var gs = O.first(grad, "gs");
        if (gs) { var gc = colorFromNode(O.kids(gs)[0], ctx.theme); if (gc) { fill = gc.color; fillAlpha = gc.alpha; } }
      }
    }
    var line = null;
    var lnEl = O.first(spPr, "ln");
    if (lnEl && !O.first(lnEl, "noFill")) {
      var lnFill = O.first(lnEl, "solidFill");
      if (lnFill) {
        var lc = colorFromFill(lnFill, ctx.theme);
        if (lc) line = { color: rgba(lc.color, lc.alpha), width: Math.max(1, Math.round((parseFloat(lnEl.getAttribute("w")) || 12700) / 9525 * 10) / 10) };
      }
    }
    var prstGeom = O.first(spPr, "prstGeom");
    var geom = prstGeom ? (prstGeom.getAttribute("prst") || "rect") : "rect";
    var txBody = O.first(sp, "txBody");
    var bodyPr = txBody ? O.first(txBody, "bodyPr") : null;
    var lBodyPr = phInfo && phInfo.layoutPh ? phInfo.layoutPh.bodyPr : null;
    var mBodyPr = phInfo && phInfo.masterPh ? phInfo.masterPh.bodyPr : null;
    var anchor = pickAttr(bodyPr, "anchor") || pickAttr(lBodyPr, "anchor") || pickAttr(mBodyPr, "anchor") || "t";
    function inset(attr, def) {
      var v = pickAttr(bodyPr, attr);
      if (v == null) v = pickAttr(lBodyPr, attr);
      if (v == null) v = pickAttr(mBodyPr, attr);
      return px(v != null ? v : def);
    }
    var insets = { l: inset("lIns", 91440), r: inset("rIns", 91440), t: inset("tIns", 45720), b: inset("bIns", 45720) };
    var paragraphs = parseParagraphs(txBody, ctx, { szPt: 18 }, phInfo);
    return {
      kind: "shape", name: name, x: r.x, y: r.y, w: r.w, h: r.h, rot: r.rot, flipH: r.flipH, flipV: r.flipV,
      geom: geom, fill: fill, fillAlpha: fillAlpha, line: line, anchor: anchor, insets: insets, paragraphs: paragraphs
    };
  }

  function parsePic(pic, ctx) {
    var spPr = O.first(pic, "spPr");
    var r = parseXfrm(O.first(spPr, "xfrm"));
    if (!r) return null;
    var blipFill = O.first(pic, "blipFill");
    var blip = blipFill ? O.first(blipFill, "blip") : null;
    var rid = blip ? (O.attr(blip, "r:embed") || O.attr(blip, "r:link")) : null;
    var target = rid ? ctx.rels[rid] : null;
    var src = null, missing = "";
    if (target && !isExternalTarget(target)) {
      var p = O.resolvePath(ctx.slidePath, target);
      src = ctx.mediaUrls[p] || null;
      if (!src) missing = p.split("/").pop() || "изображение";
    } else if (target) missing = "внешняя ссылка";
    else missing = "нет ссылки";
    var prstGeom = O.first(spPr, "prstGeom");
    var geom = prstGeom ? (prstGeom.getAttribute("prst") || "rect") : "rect";
    return { kind: "image", x: r.x, y: r.y, w: r.w, h: r.h, rot: r.rot, flipH: r.flipH, flipV: r.flipV, geom: geom, src: src, missing: missing };
  }

  function parseGraphicFrame(gf, ctx) {
    var r = parseXfrm(O.first(gf, "xfrm"));
    if (!r) return null;
    var tbl = O.all(gf, "tbl")[0];
    if (!tbl) return null;
    var grid = O.first(tbl, "tblGrid");
    var cols = O.kids(grid, "gridCol").map(function (c) { return parseFloat(c.getAttribute("w")) || 0; });
    var rows = O.kids(tbl, "tr").map(function (tr) {
      var h = parseFloat(tr.getAttribute("h")) || 0;
      var cells = O.kids(tr, "tc").map(function (tc) {
        var txBody = O.first(tc, "txBody");
        var text = txBody ? O.kids(txBody, "p").map(function (p) {
          return O.all(p, "t").map(function (t) { return t.textContent || ""; }).join("");
        }).join("\n") : "";
        var tcPr = O.first(tc, "tcPr");
        var fill = null;
        var sf = tcPr ? O.first(tcPr, "solidFill") : null;
        if (sf) { var c = colorFromFill(sf, ctx.theme); if (c) fill = rgba(c.color, c.alpha); }
        var span = tcPr ? (parseInt(tcPr.getAttribute("gridSpan"), 10) || 1) : 1;
        var vMerge = tcPr ? tcPr.getAttribute("vMerge") === "1" : false;
        return { text: text, fill: fill, span: span, vMerge: vMerge };
      });
      return { h: h, cells: cells };
    });
    return { kind: "table", x: r.x, y: r.y, w: r.w, h: r.h, rot: r.rot, flipH: r.flipH, flipV: r.flipV, cols: cols, rows: rows };
  }

  var IDENTITY = { ox: 0, oy: 0, sx: 1, sy: 1, cx: 0, cy: 0 };

  function applyTransform(sh, T) {
    if (T === IDENTITY || (T.ox === 0 && T.oy === 0 && T.sx === 1 && T.sy === 1 && T.cx === 0 && T.cy === 0)) return sh;
    return Object.assign({}, sh, {
      x: T.ox + (sh.x - T.cx) * T.sx, y: T.oy + (sh.y - T.cy) * T.sy,
      w: sh.w * T.sx, h: sh.h * T.sy
    });
  }

  function collectShapes(node, ctx, out, T) {
    for (var ch = node.firstChild; ch; ch = ch.nextSibling) {
      if (ch.nodeType !== 1) continue;
      var ln = ch.localName;
      if (ln === "sp") { var s = parseSp(ch, ctx); if (s) out.push(applyTransform(s, T)); }
      else if (ln === "pic") { var p = parsePic(ch, ctx); if (p) out.push(applyTransform(p, T)); }
      else if (ln === "graphicFrame") { var g = parseGraphicFrame(ch, ctx); if (g) out.push(applyTransform(g, T)); }
      else if (ln === "grpSp") {
        var nt = T;
        var grpPr = O.first(ch, "grpSpPr");
        var xf = grpPr ? O.first(grpPr, "xfrm") : null;
        if (xf) {
          var off = O.first(xf, "off"), ext = O.first(xf, "ext"), chOff = O.first(xf, "chOff"), chExt = O.first(xf, "chExt");
          if (off && ext && chOff && chExt) {
            var gx = parseFloat(off.getAttribute("x")) || 0, gy = parseFloat(off.getAttribute("y")) || 0;
            var gw = parseFloat(ext.getAttribute("cx")) || 0, gh = parseFloat(ext.getAttribute("cy")) || 0;
            var cx = parseFloat(chOff.getAttribute("x")) || 0, cy = parseFloat(chOff.getAttribute("y")) || 0;
            var cw = parseFloat(chExt.getAttribute("cx")) || 0, chh = parseFloat(chExt.getAttribute("cy")) || 0;
            if (cw > 0 && chh > 0) {
              var L = { ox: gx, oy: gy, sx: gw / cw, sy: gh / chh, cx: cx, cy: cy };
              nt = {
                ox: T.ox + (L.ox - T.cx) * T.sx, oy: T.oy + (L.oy - T.cy) * T.sy,
                sx: L.sx * T.sx, sy: L.sy * T.sy, cx: L.cx, cy: L.cy
              };
            }
          }
        }
        collectShapes(ch, ctx, out, nt);
      } else if (ln === "AlternateContent") {
        var k = O.kids(ch)[0];
        if (k) collectShapes(k, ctx, out, T);
      }
    }
  }

  /* ---------- макеты и образцы: наследование placeholder'ов ---------- */
  function readBg(bgEl, theme) {
    if (!bgEl) return null;
    var bgPr = O.first(bgEl, "bgPr");
    var sf = bgPr ? O.first(bgPr, "solidFill") : null;
    var col = colorFromFill(sf, theme);
    if (!col) {
      var ref = O.first(bgEl, "bgRef");
      if (ref) col = colorFromNode(O.kids(ref)[0], theme);
    }
    return col ? blendWhite(col.color, col.alpha) : null;
  }
  function readPhHost(xmlText, path, theme) {
    var xmlDoc = O.parseXml(xmlText, path);
    var rootEl = xmlDoc.documentElement;
    var cSld = O.first(rootEl, "cSld");
    var spTree = cSld ? O.first(cSld, "spTree") : null;
    var placeholders = [];
    if (spTree) {
      O.kids(spTree, "sp").forEach(function (sp) {
        var nv = O.first(sp, "nvSpPr");
        var ph = phOf(nv);
        if (!ph) return;
        var spPr = O.first(sp, "spPr");
        var txBody = O.first(sp, "txBody");
        placeholders.push({
          type: ph.getAttribute("type") || "",
          idx: ph.getAttribute("idx") || "",
          xfrm: parseXfrm(O.first(spPr, "xfrm")),
          bodyPr: txBody ? O.first(txBody, "bodyPr") : null,
          lstStyle: txBody ? O.first(txBody, "lstStyle") : null
        });
      });
    }
    var styles = null;
    var tx = O.first(rootEl, "txStyles");
    if (tx) styles = { title: O.first(tx, "titleStyle"), body: O.first(tx, "bodyStyle"), other: O.first(tx, "otherStyle") };
    var bgEl = cSld ? O.first(cSld, "bg") : null;
    return { doc: xmlDoc, xmlText: xmlText, path: path, placeholders: placeholders, styles: styles, bgColor: readBg(bgEl, theme) };
  }
  function makeLayouts(map, theme) {
    var layouts = {}, masters = {};
    function getMaster(path) {
      if (!path || !map[path]) return null;
      if (!masters[path]) masters[path] = readPhHost(O.utf8Decode(map[path].data), path, theme);
      return masters[path];
    }
    function masterOf(layoutPath) {
      var fileName = layoutPath.split("/").pop();
      var dir = layoutPath.slice(0, layoutPath.length - fileName.length);
      var relsPath = dir + "_rels/" + fileName + ".rels";
      var rels = map[relsPath] ? O.relsMap(O.utf8Decode(map[relsPath].data)) : {};
      var target = null;
      Object.keys(rels).forEach(function (rid) {
        var t = rels[rid];
        if (!target && t && !isExternalTarget(t) && /slideMaster/.test(t)) target = t;
      });
      if (target) return getMaster(O.resolvePath(layoutPath, target));
      var fallback = null;
      Object.keys(map).some(function (n) {
        if (/^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(n)) { fallback = n; return true; }
        return false;
      });
      return fallback ? getMaster(fallback) : null;
    }
    function layoutOf(slidePath, slideRels) {
      var target = null;
      Object.keys(slideRels || {}).forEach(function (rid) {
        var t = slideRels[rid];
        if (!target && t && !isExternalTarget(t) && /slideLayout/.test(t)) target = t;
      });
      if (!target) return null;
      var path = O.resolvePath(slidePath, target);
      if (!map[path]) return null;
      if (!layouts[path]) {
        var host = readPhHost(O.utf8Decode(map[path].data), path, theme);
        host.master = masterOf(path);
        layouts[path] = host;
      }
      return layouts[path];
    }
    return { layoutOf: layoutOf };
  }

  function parseSlide(xmlText, path, rels, theme, mediaUrls, layouts) {
    var xmlDoc = O.parseXml(xmlText, path);
    var rootEl = xmlDoc.documentElement;
    var cSld = O.first(rootEl, "cSld");
    var layout = layouts ? layouts.layoutOf(path, rels) : null;
    var master = layout ? layout.master : null;
    var bg = readBg(cSld ? O.first(cSld, "bg") : null, theme);
    if (!bg && layout && layout.bgColor) bg = layout.bgColor;
    if (!bg && master && master.bgColor) bg = master.bgColor;
    if (!bg) bg = "#ffffff";
    var shapes = [];
    var spTree = cSld ? O.first(cSld, "spTree") : null;
    if (spTree) collectShapes(spTree, { slidePath: path, rels: rels, theme: theme, mediaUrls: mediaUrls, layout: layout, master: master }, shapes, IDENTITY);
    return { xmlDoc: xmlDoc, xmlText: xmlText, path: path, rels: rels, shapes: shapes, bg: bg, wrapEl: null, stageEl: null };
  }

  /* ---------- отрисовка ---------- */
  function runStyleCss(el, st) {
    if (st.b) el.style.fontWeight = "700";
    if (st.i) el.style.fontStyle = "italic";
    var deco = [];
    if (st.u) deco.push("underline");
    if (st.strike) deco.push("line-through");
    if (deco.length) el.style.textDecoration = deco.join(" ");
    if (st.szPt) el.style.fontSize = st.szPt + "pt";
    if (st.color) el.style.color = rgba(st.color, st.alpha);
  }

  function appendRunSpan(parent, text, st) {
    var span = document.createElement("span");
    span.className = "pptx-run";
    runStyleCss(span, st || {});
    span.textContent = text;
    parent.appendChild(span);
  }

  function renderParagraphEl(para, shi) {
    var el = document.createElement("div");
    el.className = "pptx-p";
    if (para.bullet) el.classList.add("pptx-bullet");
    else el.classList.add("pptx-nobullet");
    if (para.marLpx > 0) el.style.marginLeft = para.marLpx.toFixed(1) + "px";
    else if (para.lvl > 0) el.style.marginLeft = (para.lvl * 20) + "px";
    if (para.align === "ctr") el.style.textAlign = "center";
    else if (para.align === "r") el.style.textAlign = "right";
    else if (para.align === "just") el.style.textAlign = "justify";
    if (para.lineHeight > 0) el.style.lineHeight = String(Math.round(para.lineHeight * 120) / 100);
    if (para.spaceBefore > 0) el.style.marginTop = Math.round(para.spaceBefore * 96 / 72) + "px";
    if (para.spaceAfter > 0) el.style.marginBottom = Math.round(para.spaceAfter * 96 / 72) + "px";
    if (para.edited !== undefined) {
      el.classList.add("is-edited");
      var st = para.runs[0] ? para.runs[0].st : { szPt: 18 };
      if (para.edited) appendRunSpan(el, para.edited, st);
      else { el.appendChild(document.createElement("br")); el.classList.add("pptx-empty"); }
    } else if (!para.runs.length) {
      el.appendChild(document.createElement("br"));
      el.classList.add("pptx-empty");
    } else {
      para.runs.forEach(function (run) {
        if (run.br) el.appendChild(document.createElement("br"));
        else appendRunSpan(el, run.text, run.st);
      });
    }
    el.contentEditable = "true";
    el.spellcheck = false;
    el.dataset.pi = String(para.index);
    el.dataset.shi = String(shi);
    el.setAttribute("role", "textbox");
    el.setAttribute("aria-label", "Текст фигуры, абзац " + (para.index + 1));
    return el;
  }

  function placeEl(el, sh) {
    el.style.left = (px(sh.x)).toFixed(2) + "px";
    el.style.top = (px(sh.y)).toFixed(2) + "px";
    el.style.width = Math.max(0, px(sh.w)).toFixed(2) + "px";
    el.style.height = Math.max(0, px(sh.h)).toFixed(2) + "px";
    var tr = [];
    if (sh.rot) tr.push("rotate(" + sh.rot + "deg)");
    if (sh.flipH) tr.push("scaleX(-1)");
    if (sh.flipV) tr.push("scaleY(-1)");
    if (tr.length) el.style.transform = tr.join(" ");
  }

  function renderShape(sh, shi, doc) {
    var el = document.createElement("div");
    el.className = "pptx-shape";
    el.dataset.shi = String(shi);
    placeEl(el, sh);
    if (sh.kind === "image") {
      if (sh.src) {
        var img = document.createElement("img");
        img.className = "pptx-img";
        img.src = sh.src;
        img.alt = "";
        img.draggable = false;
        if (sh.geom === "ellipse") img.style.borderRadius = "50%";
        el.appendChild(img);
      } else {
        el.classList.add("pptx-img-missing");
        el.textContent = "Изображение: " + (sh.missing || "недоступно") + " (формат не отображается в браузере)";
      }
      return el;
    }
    if (sh.kind === "table") {
      el.classList.add("pptx-table");
      var table = document.createElement("table");
      var totalW = doc && doc.slideW ? px(doc.slideW) : 960;
      var colSum = sh.cols.reduce(function (a, b) { return a + b; }, 0) || sh.w || 1;
      var cg = document.createElement("colgroup");
      sh.cols.forEach(function (w) {
        var col = document.createElement("col");
        col.style.width = ((w / colSum) * 100).toFixed(2) + "%";
        cg.appendChild(col);
      });
      table.appendChild(cg);
      sh.rows.forEach(function (row) {
        var tr = document.createElement("tr");
        row.cells.forEach(function (cell) {
          var td = document.createElement("td");
          if (cell.span > 1) td.colSpan = cell.span;
          if (cell.fill) td.style.background = cell.fill;
          td.textContent = cell.text;
          tr.appendChild(td);
        });
        table.appendChild(tr);
      });
      if (!sh.cols.length && sh.w > 0) table.style.width = "100%";
      el.appendChild(table);
      return el;
    }
    // фигура
    var isLine = sh.geom === "line" || sh.geom === "straightConnector1";
    if (isLine) {
      el.classList.add("pptx-line");
      if (sh.line) {
        el.style.borderTop = sh.line.width + "px solid " + sh.line.color;
        el.style.top = (px(sh.y) + px(sh.h) / 2).toFixed(2) + "px";
      }
      return el;
    }
    if (sh.fill) el.style.background = rgba(sh.fill, sh.fillAlpha);
    else el.classList.add("pptx-nofill");
    if (sh.line) el.style.border = sh.line.width + "px solid " + sh.line.color;
    if (sh.geom === "ellipse") el.style.borderRadius = "50%";
    else if (sh.geom === "roundRect") el.style.borderRadius = Math.max(4, Math.min(24, Math.round(Math.min(px(sh.w), px(sh.h)) * 0.16))) + "px";
    if (CLIP[sh.geom]) el.style.clipPath = CLIP[sh.geom];
    if (sh.paragraphs && sh.paragraphs.length) {
      var textEl = document.createElement("div");
      textEl.className = "pptx-text";
      if (sh.anchor === "ctr") textEl.classList.add("pptx-anchor-ctr");
      else if (sh.anchor === "b") textEl.classList.add("pptx-anchor-b");
      textEl.style.padding = sh.insets.t.toFixed(1) + "px " + sh.insets.r.toFixed(1) + "px " + sh.insets.b.toFixed(1) + "px " + sh.insets.l.toFixed(1) + "px";
      sh.paragraphs.forEach(function (para) {
        textEl.appendChild(renderParagraphEl(para, shi));
      });
      el.appendChild(textEl);
    }
    return el;
  }

  function fitSlide(slide) {
    if (!slide || !slide.wrapEl || !slide.stageEl) return 0;
    var wrap = slide.wrapEl;
    var avail = wrap.clientWidth;
    if (!avail) return 0;
    var k = Math.min(1, avail / slide._wpx);
    slide.stageEl.style.transform = "scale(" + k + ")";
    wrap.style.height = Math.round(slide._hpx * k) + "px";
    slide.scale = k;
    return k;
  }

  function renderSlide(doc, slideIndex, container) {
    container.textContent = "";
    var slide = doc.slides[slideIndex];
    if (!slide) return null;
    var wpx = px(doc.slideW), hpx = px(doc.slideH);
    slide._wpx = wpx; slide._hpx = hpx;
    var wrap = document.createElement("div");
    wrap.className = "pptx-wrap";
    wrap.style.height = Math.round(hpx) + "px";
    var stage = document.createElement("div");
    stage.className = "pptx-stage";
    stage.style.width = wpx.toFixed(2) + "px";
    stage.style.height = hpx.toFixed(2) + "px";
    stage.style.background = slide.bg || "#ffffff";
    slide.shapes.forEach(function (sh, shi) {
      stage.appendChild(renderShape(sh, shi, doc));
    });
    wrap.appendChild(stage);
    container.appendChild(wrap);
    slide.wrapEl = wrap; slide.stageEl = stage;
    fitSlide(slide);
    return { width: Math.round(wpx), height: Math.round(hpx) };
  }

  /* ---------- правка ---------- */
  function readEditableText(el) {
    var t = typeof el.innerText === "string" ? el.innerText : (el.textContent || "");
    return t.replace(/\r/g, "").replace(/\u00A0/g, " ").replace(/\n+/g, " ").replace(/[ \t]+$/g, "");
  }

  function setParagraphEdit(doc, si, shi, pi, text) {
    var slide = doc.slides[si];
    var shape = slide && slide.shapes[shi];
    var para = shape && shape.paragraphs && shape.paragraphs[pi];
    if (!para) return false;
    var key = si + "|" + shi + "|" + pi;
    if (text === para.origText) {
      para.edited = undefined;
      doc.edits.delete(key);
    } else {
      para.edited = text;
      doc.edits.set(key, { si: si, shi: shi, pi: pi, text: text });
    }
    doc.stats.edits = doc.edits.size;
    return doc.edits.has(key);
  }

  function editCount(doc) { return doc ? doc.edits.size : 0; }

  function applyParaText(pEl, text) {
    var ns = pEl.namespaceURI;
    var prefix = pEl.prefix || "a";
    var xmlDoc = pEl.ownerDocument;
    O.kids(pEl, "br").forEach(function (b) { pEl.removeChild(b); });
    var runs = O.kids(pEl, "r");
    if (!runs.length) {
      if (!text) return;
      var r = xmlDoc.createElementNS(ns, prefix + ":r");
      var t = xmlDoc.createElementNS(ns, prefix + ":t");
      t.textContent = text;
      r.appendChild(t);
      var end = O.first(pEl, "endParaRPr");
      if (end) pEl.insertBefore(r, end); else pEl.appendChild(r);
      return;
    }
    runs.forEach(function (run, i) {
      var tEl = O.first(run, "t");
      if (!tEl) {
        if (i === 0 && text) {
          tEl = xmlDoc.createElementNS(ns, prefix + ":t");
          run.appendChild(tEl);
        } else return;
      }
      tEl.textContent = i === 0 ? text : "";
    });
  }

  function applyEdits(doc) {
    var touched = new Set();
    if (!doc.edits.size) return touched;
    doc.edits.forEach(function (ed) {
      var slide = doc.slides[ed.si];
      if (!slide) return;
      var shape = slide.shapes[ed.shi];
      if (!shape || !shape.paragraphs) return;
      var para = shape.paragraphs[ed.pi];
      if (!para) return;
      applyParaText(para.node, ed.text);
      para.runs = ed.text ? [{ text: ed.text, st: para.runs[0] ? para.runs[0].st : { szPt: 18, b: false, i: false, u: false, strike: false, color: null, alpha: 1 } }] : [];
      para.origText = ed.text;
      para.edited = undefined;
      touched.add(ed.si);
    });
    doc.edits.clear();
    doc.stats.edits = 0;
    return touched;
  }

  async function save(doc) {
    var touched = applyEdits(doc);
    var repl = {};
    touched.forEach(function (si) {
      var slide = doc.slides[si];
      if (!slide) return;
      repl[slide.path] = O.utf8Encode(O.serializeXmlPreserve(slide.xmlDoc, slide.xmlText));
    });
    var list = doc.entries.map(function (e) {
      return repl[e.name] ? { name: e.name, data: repl[e.name] } : { name: e.name, data: e.data };
    });
    return O.writeZip(list);
  }

  return {
    load: load, dispose: dispose, renderSlide: renderSlide, fitSlide: fitSlide,
    readEditableText: readEditableText, setParagraphEdit: setParagraphEdit, editCount: editCount,
    applyEdits: applyEdits, save: save
  };
});
