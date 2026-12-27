/* PDF → Markdown: извлечение строк, шрифтов, ссылок, линий таблиц и картинок. */
(function () {
  "use strict";
  const NS = (window.PdfMd = window.PdfMd || {});
  const U = NS.util;
  const MARKER_RE = /^([•●▪◦·‣∙■□▫]|\(?\d{1,3}[.)])$/;

  function resolveFonts(page, styles) {
    const map = {};
    for (const key of Object.keys(styles || {})) {
      const st = styles[key] || {};
      let co = null;
      try { co = page.commonObjs.has(key) ? page.commonObjs.get(key) : null; } catch (e) { co = null; }
      const name = String((co && (co.name || co.loadedName)) || "");
      const fam = String(st.fontFamily || "");
      const bold = !!((co && (co.bold || co.black)) || /bold|black|heavy|semibold|demi|extrabold|ultrabold/i.test(name));
      const italic = !!((co && co.italic) || /italic|oblique/i.test(name));
      const mono = !!((co && co.isMonospace) || /monospace/i.test(fam) || /courier|consolas|menlo|monaco|inconsolata|mono/i.test(name));
      map[key] = { bold, italic, mono };
    }
    return map;
  }

  function collectLinks(annots) {
    const out = [];
    for (const a of annots || []) {
      if (!a || a.subtype !== "Link" || !a.rect) continue;
      const url = a.url || a.unsafeUrl;
      if (!url) continue;
      const r = a.rect;
      out.push({
        url: String(url),
        x0: Math.min(r[0], r[2]), x1: Math.max(r[0], r[2]),
        y0: Math.min(r[1], r[3]), y1: Math.max(r[1], r[3])
      });
    }
    return out;
  }

  function extractItems(tc, fontMap, linkRects) {
    const items = [];
    for (const it of tc.items || []) {
      if (typeof it.str !== "string") continue;
      const text = U.normText(it.str);
      if (!text.trim()) continue;
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      let size = Math.hypot(tr[2], tr[3]);
      if (!(size > 0.5)) size = it.height || it.transform && Math.abs(tr[3]) || 10;
      if (!(size > 0.5)) size = 10;
      const x = tr[4] || 0, y = tr[5] || 0, w = it.width || 0;
      const f = fontMap[it.fontName] || { bold: false, italic: false, mono: false };
      let link = null;
      for (const lr of linkRects) {
        const cx = x + w * 0.5, cy = y + size * 0.3;
        if (cx >= lr.x0 - 2 && cx <= lr.x1 + 2 && cy >= lr.y0 - 1.5 && cy <= lr.y1 + 1.5) { link = lr.url; break; }
      }
      items.push({ text: text, x: x, y: y, w: w, size: size, bold: f.bold, italic: f.italic, mono: f.mono, link: link });
    }
    return items;
  }

  function segMetrics(seg) {
    let total = 0, bold = 0, mono = 0;
    for (const r of seg.runs) {
      const n = r.text.replace(/\s+/g, "").length;
      total += n;
      if (r.bold) bold += n;
      if (r.mono) mono += n;
    }
    seg.plain = U.runsPlain(seg.runs);
    seg.plainTrim = seg.plain.trim();
    seg.chars = total;
    seg.boldRatio = total ? bold / total : 0;
    seg.monoRatio = total ? mono / total : 0;
    return seg;
  }

  function newSeg(item) {
    const seg = {
      x0: item.x, x1: item.x + item.w, y: item.y, size: item.size,
      runs: [{ text: item.text, bold: item.bold, italic: item.italic, mono: item.mono, link: item.link, size: item.size }]
    };
    return segMetrics(seg);
  }

  function appendItem(seg, item) {
    const gap = item.x - seg.x1;
    const lastRun = seg.runs[seg.runs.length - 1];
    const prevText = lastRun ? lastRun.text : "";
    const nextText = item.text;
    const needSpace = (gap > Math.max(0.15 * item.size, 0.8) || gap < -0.55 * item.size) &&
      !/\s$/.test(prevText) && !/^\s/.test(nextText) &&
      !/^[,.;:!?)\]}]/.test(nextText) && !/[(\[{]$/.test(prevText);
    if (needSpace) {
      U.addRun(seg, { text: " ", bold: false, italic: false, mono: false, link: lastRun ? lastRun.link : null, size: item.size });
    }
    U.addRun(seg, { text: nextText, bold: item.bold, italic: item.italic, mono: item.mono, link: item.link, size: item.size });
    seg.x1 = Math.max(seg.x1, item.x + item.w);
    seg.y = Math.min(seg.y, item.y);
    return segMetrics(seg);
  }

  function buildLines(items) {
    const sorted = items.slice().sort((a, b) => (b.y - a.y) || (a.x - b.x));
    const groups = [];
    for (const it of sorted) {
      const tol = Math.max(2.2, 0.32 * it.size);
      let found = null;
      for (let k = groups.length - 1; k >= 0 && k >= groups.length - 8; k--) {
        if (Math.abs(groups[k].y - it.y) <= Math.max(tol, groups[k].tol)) { found = groups[k]; break; }
      }
      if (!found) { found = { y: it.y, tol: tol, items: [] }; groups.push(found); }
      found.items.push(it);
      found.tol = Math.max(found.tol, tol);
    }
    groups.sort((a, b) => b.y - a.y);
    const lines = [];
    for (const g of groups) {
      const arr = g.items.slice().sort((a, b) => a.x - b.x);
      const segs = [];
      let last = null;
      for (const it of arr) {
        if (last) {
          const gap = it.x - last.x1;
          const splitGap = Math.max(7, 1.35 * Math.max(it.size, last.size));
          const crosses = it.x + it.w < last.x0;
          if (gap <= splitGap && !crosses) { appendItem(last, it); continue; }
        }
        last = newSeg(it);
        segs.push(last);
      }
      // Склеиваем отдельный маркер списка («•», «1.») со следующим сегментом.
      if (segs.length >= 2 && MARKER_RE.test(segs[0].plainTrim) && segs[1].plainTrim) {
        const m = segs[0].plainTrim;
        const s2 = segs[1];
        const markerRun = { text: m + " ", bold: false, italic: false, mono: false, link: null, size: segs[0].size };
        const comb = { x0: segs[0].x0, x1: s2.x1, y: Math.min(segs[0].y, s2.y), size: Math.max(segs[0].size, s2.size), runs: [markerRun] };
        for (const r of s2.runs) U.addRun(comb, Object.assign({}, r));
        segs.splice(0, 2, segMetrics(comb));
      }
      if (!segs.length) continue;
      const maxSize = Math.max.apply(null, segs.map((s) => s.size));
      let total = 0, bold = 0, mono = 0;
      let x0 = Infinity, x1 = -Infinity;
      for (const s of segs) {
        x0 = Math.min(x0, s.x0); x1 = Math.max(x1, s.x1);
        total += s.chars; bold += s.boldRatio * s.chars; mono += s.monoRatio * s.chars;
      }
      const plain = segs.map((s) => s.plainTrim).filter(Boolean).join(" ");
      const rawPlain = segs.map((s) => s.plain).join("");
      // Если строка состоит из нескольких колонок, но это не таблица, inline-сборка идёт по runs.
      const size = maxSize;
      const line = {
        kind: "line", y: g.y, size: size, x0: x0, x1: x1, topY: g.y + size * 0.82,
        segments: segs, plain: plain, rawPlain: rawPlain, chars: total,
        boldRatio: total ? bold / total : 0, monoRatio: total ? mono / total : 0
      };
      line.isCode = total > 0 && line.monoRatio >= 0.72 && plain.length > 0;
      lines.push(line);
    }
    return lines;
  }

  function lineRuns(line) {
    if (line.segments.length === 1) return line.segments[0].runs;
    const runs = [];
    line.segments.forEach((seg, i) => {
      if (i) runs.push({ text: " ", bold: false, italic: false, mono: false, link: null, size: seg.size });
      for (const r of seg.runs) runs.push(r);
    });
    return runs;
  }

  /* ---------- Векторные линии (для определения таблиц) ---------- */

  function collectVectorLines(ops, OPS) {
    const h = [], v = [];
    const fn = ops.fnArray, args = ops.argsArray;
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const addSeg = (p1, p2) => {
      const dx = Math.abs(p1[0] - p2[0]), dy = Math.abs(p1[1] - p2[1]);
      if (dy <= 0.9 && dx >= 1.5 && h.length < 3000) {
        h.push({ x0: Math.min(p1[0], p2[0]), x1: Math.max(p1[0], p2[0]), y: (p1[1] + p2[1]) / 2 });
      } else if (dx <= 0.9 && dy >= 1.5 && v.length < 3000) {
        v.push({ x: (p1[0] + p2[0]) / 2, y0: Math.min(p1[1], p2[1]), y1: Math.max(p1[1], p2[1]) });
      }
    };
    for (let i = 0; i < fn.length; i++) {
      const op = fn[i];
      if (op === OPS.save) stack.push(ctm.slice());
      else if (op === OPS.restore) { const p = stack.pop(); if (p) ctm = p; }
      else if (op === OPS.transform) { if (args[i] && args[i].length === 6) ctm = U.matMul(ctm, args[i]); }
      else if (op === OPS.paintFormXObjectBegin) {
        stack.push(ctm.slice());
        const m = args[i] && args[i][0];
        if (m && m.length === 6) ctm = U.matMul(ctm, m);
      } else if (op === OPS.paintFormXObjectEnd) { const p = stack.pop(); if (p) ctm = p; }
      else if (op === OPS.constructPath) {
        const a = args[i];
        if (!a || !a[0] || !a[1]) continue;
        const pops = a[0], coords = a[1];
        let ci = 0, cur = null, start = null;
        const rd = () => [U.applyMat(ctm, coords[ci], coords[ci + 1]), (ci += 2)];
        for (let k = 0; k < pops.length; k++) {
          const code = pops[k];
          try {
            if (code === 13) { cur = rd()[0]; start = cur; }
            else if (code === 14) { const nxt = rd()[0]; if (cur) addSeg(cur, nxt); cur = nxt; }
            else if (code === 15) { ci += 6; cur = [coords[ci - 2], coords[ci - 1]]; cur = U.applyMat(ctm, cur[0], cur[1]); }
            else if (code === 16 || code === 17) { ci += 4; cur = [coords[ci - 2], coords[ci - 1]]; cur = U.applyMat(ctm, cur[0], cur[1]); }
            else if (code === 18) { if (cur && start) addSeg(cur, start); cur = start; }
            else if (code === 19) {
              const x = coords[ci], y = coords[ci + 1], w = coords[ci + 2], hh = coords[ci + 3];
              ci += 4;
              const p = [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]].map((q) => U.applyMat(ctm, q[0], q[1]));
              addSeg(p[0], p[1]); addSeg(p[1], p[2]); addSeg(p[2], p[3]); addSeg(p[3], p[0]);
              cur = null;
            }
          } catch (e) { break; }
        }
      }
    }
    return { h: h, v: v };
  }

  /* ---------- Картинки ---------- */

  async function extractImages(lib, page, ops, OPS, store) {
    const fn = ops.fnArray, args = ops.argsArray;
    const opPaint = OPS.paintImageXObject, opRepeat = OPS.paintImageXObjectRepeat, opInline = OPS.paintInlineImageXObject, opMask = OPS.paintImageMaskXObject;
    let hasAny = false;
    for (let i = 0; i < fn.length; i++) {
      const op = fn[i];
      if (op === opPaint || op === opRepeat || op === opInline || op === opMask) { hasAny = true; break; }
    }
    if (!hasAny) return [];
    // Маленький рендер заставляет PDF.js декодировать и объекты картинок (page.objs).
    try {
      const vp = page.getViewport({ scale: 0.12 });
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.ceil(vp.width));
      c.height = Math.max(1, Math.ceil(vp.height));
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      c.width = 0; c.height = 0;
    } catch (e) { /* попробуем прочитать то, что уже есть */ }

    const placements = [];
    const cache = new Map();
    const seenBox = new Set();
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const handle = async (op, a) => {
      let obj = null, key = null;
      if (op === opPaint || op === opRepeat) {
        if (!a || typeof a[0] !== "string") return;
        key = "x:" + a[0];
        if (cache.has(key)) obj = cache.get(key);
        else {
          try { obj = page.objs.has(a[0]) ? page.objs.get(a[0]) : null; } catch (e) { obj = null; }
          if (obj) cache.set(key, obj);
        }
      } else {
        obj = a ? a[0] : null;
      }
      if (!obj || typeof obj !== "object") return;
      const pw = (obj.width | 0) || (a && a[1] | 0), ph = (obj.height | 0) || (a && a[2] | 0);
      if (pw < 8 || ph < 8) return;
      const p00 = U.applyMat(ctm, 0, 0), p10 = U.applyMat(ctm, 1, 0), p01 = U.applyMat(ctm, 0, 1), p11 = U.applyMat(ctm, 1, 1);
      const xs = [p00[0], p10[0], p01[0], p11[0]], ys = [p00[1], p10[1], p01[1], p11[1]];
      const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
      const y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      if (x1 - x0 < 5 || y1 - y0 < 5) return;
      const boxKey = (key || ("o" + store.images.length)) + ":" + Math.round(x0) + ":" + Math.round(y0) + ":" + Math.round(x1) + ":" + Math.round(y1);
      if (seenBox.has(boxKey)) return;
      seenBox.add(boxKey);
      let entry = null;
      if (key && store.byKey.has(key)) entry = store.byKey.get(key);
      else {
        try { entry = await U.imageToBlob(obj); } catch (e) { entry = null; }
        if (!entry) return;
        const name = "images/img-" + (store.images.length + 1) + "." + entry.ext;
        entry.name = name;
        store.images.push(entry);
        if (key) store.byKey.set(key, entry);
      }
      placements.push({
        kind: "image", name: entry.name, topY: y1, ymin: y0, ymax: y1, x0: x0, x1: x1,
        pixelW: entry.w, pixelH: entry.h, size: 10
      });
    };
    for (let i = 0; i < fn.length; i++) {
      const op = fn[i];
      if (op === OPS.save) stack.push(ctm.slice());
      else if (op === OPS.restore) { const p = stack.pop(); if (p) ctm = p; }
      else if (op === OPS.transform) { if (args[i] && args[i].length === 6) ctm = U.matMul(ctm, args[i]); }
      else if (op === OPS.paintFormXObjectBegin) {
        stack.push(ctm.slice());
        const m = args[i] && args[i][0];
        if (m && m.length === 6) ctm = U.matMul(ctm, m);
      } else if (op === OPS.paintFormXObjectEnd) { const p = stack.pop(); if (p) ctm = p; }
      else if (op === opPaint || op === opRepeat || op === opInline || op === opMask) {
        try { await handle(op, args[i]); } catch (e) { /* пропускаем проблемную картинку */ }
      }
    }
    return placements;
  }

  NS.extract = { resolveFonts, collectLinks, extractItems, buildLines, lineRuns, collectVectorLines, extractImages, segMetrics };
})();
