/* PDF → Markdown: общие помощники (текст, экранирование, матрицы, картинки). */
(function () {
  "use strict";
  const NS = (window.PdfMd = window.PdfMd || {});
  const LIGATURES = { "\uFB00": "ff", "\uFB01": "fi", "\uFB02": "fl", "\uFB03": "ffi", "\uFB04": "ffl", "\uFB05": "st", "\uFB06": "st" };

  function normText(s) {
    return String(s || "")
      .replace(/[\uFB00-\uFB06]/g, (c) => LIGATURES[c] || c)
      .replace(/[\u00a0\u2007\u202f\t]/g, " ")
      .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "");
  }

  function escMd(s, inTable) {
    let out = String(s).replace(/([\\`*_{}\[\]<>])/g, "\\$1");
    if (inTable) out = out.replace(/\|/g, "\\|");
    return out;
  }

  function codeSpan(s) {
    const t = String(s);
    if (t.indexOf("`") === -1) return "`" + t + "`";
    const runs = t.match(/`+/g) || [];
    const n = Math.max.apply(null, runs.map((r) => r.length)) + 1;
    const f = "`".repeat(n);
    return f + " " + t + " " + f;
  }

  function encodeUrl(u) {
    return String(u).replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  }

  function styleKey(r) {
    return (r.bold ? "b" : "") + (r.italic ? "i" : "") + (r.mono ? "m" : "") + "|" + (r.link || "");
  }

  function matMul(m1, m2) {
    return [
      m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
      m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
      m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5]
    ];
  }

  function applyMat(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  function weightedMedian(map) {
    const keys = Array.from(map.keys()).sort((a, b) => a - b);
    let total = 0;
    keys.forEach((k) => { total += map.get(k); });
    if (!total) return 0;
    let acc = 0;
    for (const k of keys) {
      acc += map.get(k);
      if (acc >= total / 2) return k;
    }
    return keys[keys.length - 1];
  }

  /* Runs: [{text, bold, italic, mono, link, size}] */

  function addRun(seg, run) {
    if (!run.text) return;
    const last = seg.runs[seg.runs.length - 1];
    if (last && styleKey(last) === styleKey(run) && Math.abs((last.size || 0) - (run.size || 0)) < 0.8) last.text += run.text;
    else seg.runs.push(run);
  }

  /* Удаляет первые n символов из массива runs. */
  function sliceRuns(runs, n) {
    const out = [];
    let skip = n;
    for (const r of runs) {
      if (skip <= 0) { out.push(Object.assign({}, r)); continue; }
      if (r.text.length <= skip) { skip -= r.text.length; continue; }
      out.push(Object.assign({}, r, { text: r.text.slice(skip) }));
      skip = 0;
    }
    return out;
  }

  function runsPlain(runs) {
    return runs.map((r) => r.text).join("");
  }

  /* Итоговый Markdown из runs с учётом жирного, курсива, кода и ссылок. */
  function runsToMd(runs, opts) {
    opts = opts || {};
    const heading = !!opts.heading;
    const inTable = !!opts.table;
    let s = "";
    for (const r of runs) {
      const t = r.text;
      if (!t) continue;
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(t);
      const lead = m[1].replace(/\s+/g, " ");
      const core = m[2];
      const trail = m[3].replace(/\s+/g, " ");
      if (!core) {
        if (s && !/\s$/.test(s)) s += " ";
        continue;
      }
      let inner = r.mono ? codeSpan(core) : escMd(core, inTable);
      let styled;
      if (heading) {
        styled = inner;
      } else if (r.bold && r.italic) {
        styled = "***" + inner + "***";
      } else if (r.bold) {
        styled = "**" + inner + "**";
      } else if (r.italic) {
        styled = "*" + inner + "*";
      } else {
        styled = inner;
      }
      if (r.link) styled = "[" + styled + "](" + encodeUrl(r.link) + ")";
      if (s) s += lead;
      s += styled + trail;
    }
    return s.replace(/ {2,}/g, " ");
  }

  /* ---------- Картинки: объект PDF.js → canvas → blob ---------- */

  function dataToCanvas(data, w, h, kind) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    const src = data;
    if (kind === 3) {
      const copy = new Uint8ClampedArray(w * h * 4);
      copy.set(src.subarray ? src.subarray(0, copy.length) : src.slice(0, copy.length));
      ctx.putImageData(new ImageData(copy, w, h), 0, 0);
      return c;
    }
    if (kind === 2) {
      const img = ctx.createImageData(w, h);
      const d = img.data;
      for (let i = 0, j = 0, k = 0; i < w * h; i++, j += 3, k += 4) {
        d[k] = src[j]; d[k + 1] = src[j + 1]; d[k + 2] = src[j + 2]; d[k + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }
    if (kind === 1) {
      const img = ctx.createImageData(w, h);
      const d = img.data;
      const rowBytes = (w + 7) >> 3;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const byte = src[y * rowBytes + (x >> 3)] || 0;
          const bit = (byte >> (7 - (x & 7))) & 1;
          const v = bit ? 255 : 0;
          const k = (y * w + x) * 4;
          d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }
    return null;
  }

  function objToCanvas(obj) {
    if (!obj || typeof obj !== "object") return null;
    const w = obj.width | 0, h = obj.height | 0;
    if (!(w > 0 && h > 0) || w > 12000 || h > 12000) return null;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    if (obj.bitmap) {
      try { ctx.drawImage(obj.bitmap, 0, 0, w, h); return c; } catch (e) { /* пробуем data */ }
    }
    if (obj.data && obj.data.length) {
      try {
        const c2 = dataToCanvas(obj.data, w, h, obj.kind);
        if (c2) return c2;
      } catch (e) { return null; }
    }
    return null;
  }

  function canvasHasAlpha(c) {
    try {
      const ctx = c.getContext("2d");
      const w = c.width, h = c.height;
      const d = ctx.getImageData(0, 0, w, h).data;
      const step = (w * h > 2500000) ? 8 : 1;
      for (let i = 3; i < d.length; i += 4 * step) if (d[i] < 250) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  async function imageToBlob(obj) {
    const c = objToCanvas(obj);
    if (!c) return null;
    const w = c.width, h = c.height;
    const alpha = canvasHasAlpha(c);
    let blob;
    if (alpha) blob = await canvasToBlob(c, "image/png");
    else blob = await canvasToBlob(c, "image/jpeg", 0.92);
    c.width = 0; c.height = 0;
    return { blob: blob, ext: alpha ? "png" : "jpg", w: w, h: h };
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error || new Error("read error"));
      fr.readAsDataURL(blob);
    });
  }

  NS.util = {
    normText, escMd, codeSpan, encodeUrl, styleKey, matMul, applyMat, weightedMedian,
    addRun, sliceRuns, runsPlain, runsToMd, objToCanvas, imageToBlob, blobToDataUrl
  };
})();
