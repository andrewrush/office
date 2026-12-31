/* OCR → Markdown: сборка Markdown из структурированных блоков Tesseract
   (строки/слова с координатами и высотой шрифта): заголовки по размеру и
   жирности, абзацы, маркированные и нумерованные списки, таблицы по колонкам,
   выделение жирным по плотности штриха, горизонтальные линии, переносы слов.
   Плюс безопасный рендерер Markdown для предпросмотра (HTML экранируется).
   UMD: в браузере window.OcrMarkdown, в Node — module.exports. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OcrMarkdown = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const BULLET_HARD = "•·●○◦▪▫■□►▶▸‣∙";
  const BULLET_SOFT = "©®¢°◊";

  function normText(s) {
    return String(s == null ? "" : s)
      .replace(/[\u00a0\u2007\u202f\t]/g, " ")
      .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function countLetters(s) {
    const m = String(s || "").match(/[A-Za-zА-Яа-яЁё]/g);
    return m ? m.length : 0;
  }
  function isAllCaps(s) {
    const letters = String(s || "").match(/[A-Za-zА-Яа-яЁё]/g);
    if (!letters || letters.length < 2) return false;
    return letters.every(function (ch) { return ch === ch.toUpperCase() && ch !== ch.toLowerCase(); });
  }
  function escMd(s, inTable) {
    let out = String(s == null ? "" : s).replace(/([\\`*_{}\[\]<>])/g, "\\$1");
    if (inTable) out = out.replace(/\|/g, "\\|");
    return out;
  }
  function escapeLineStart(t) {
    if (/^(#{1,6}(\s|$)|[-+]\s|\d{1,9}[.)]\s|=+\s*$)/.test(t)) return "\\" + t;
    return t;
  }
  function weightedMedian(values, weights) {
    const pairs = [];
    for (let i = 0; i < values.length; i++) {
      if (isFinite(values[i])) pairs.push([values[i], weights ? Math.max(1e-6, weights[i]) : 1]);
    }
    if (!pairs.length) return 0;
    pairs.sort(function (a, b) { return a[0] - b[0]; });
    let total = 0;
    for (let i = 0; i < pairs.length; i++) total += pairs[i][1];
    let acc = 0;
    for (let i = 0; i < pairs.length; i++) {
      acc += pairs[i][1];
      if (acc >= total / 2) return pairs[i][0];
    }
    return pairs[pairs.length - 1][0];
  }

  /* ---------- Извлечение строк из блоков Tesseract ---------- */
  function extractLines(blocks) {
    const lines = [];
    if (!blocks || !blocks.length) return lines;
    for (let bi = 0; bi < blocks.length; bi++) {
      const block = blocks[bi];
      const paras = block && block.paragraphs ? block.paragraphs : [];
      for (let pi = 0; pi < paras.length; pi++) {
        const para = paras[pi];
        const lns = para && para.lines ? para.lines : [];
        for (let li = 0; li < lns.length; li++) {
          const l = lns[li];
          const words = [];
          const rawWords = l && l.words ? l.words : [];
          for (let wi = 0; wi < rawWords.length; wi++) {
            const w = rawWords[wi];
            const text = normText(w && w.text);
            if (!text) continue;
            const bb = w.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
            words.push({
              text: text, x0: Number(bb.x0) || 0, y0: Number(bb.y0) || 0,
              x1: Number(bb.x1) || 0, y1: Number(bb.y1) || 0,
              confidence: w.confidence == null ? 100 : Number(w.confidence),
              bold: false, _dens: null, _letters: countLetters(text)
            });
          }
          if (!words.length) continue;
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (let wi = 0; wi < words.length; wi++) {
            const w = words[wi];
            if (w.x0 < x0) x0 = w.x0;
            if (w.y0 < y0) y0 = w.y0;
            if (w.x1 > x1) x1 = w.x1;
            if (w.y1 > y1) y1 = w.y1;
          }
          if (l.bbox) {
            x0 = Number(l.bbox.x0); y0 = Number(l.bbox.y0);
            x1 = Number(l.bbox.x1); y1 = Number(l.bbox.y1);
          }
          const ra = l.rowAttributes || {};
          let h = Number(ra.rowHeight);
          if (!isFinite(h) || h <= 0) h = (y1 - y0) || 1;
          lines.push({
            block: bi, idx: lines.length, words: words,
            text: words.map(function (w) { return w.text; }).join(" "),
            x0: x0, y0: y0, x1: x1, y1: y1, h: h,
            confidence: l.confidence == null ? 100 : Number(l.confidence),
            rule: false, list: null, headingLevel: 0, boldFrac: 0
          });
        }
      }
    }
    return lines;
  }

  /* ---------- Статистика страницы ---------- */
  // основной кегль: кластер высот строк с наибольшим суммарным числом символов
  function dominantHeight(lines) {
    const items = [];
    lines.forEach(function (l) {
      if (l.h > 0 && isFinite(l.h)) items.push({ h: l.h, w: Math.max(1, l.text.length) });
    });
    if (!items.length) return 1;
    items.sort(function (a, b) { return a.h - b.h; });
    const clusters = [];
    items.forEach(function (it) {
      const last = clusters[clusters.length - 1];
      if (last && it.h - last.max <= Math.max(1.2, last.max * 0.08)) {
        last.max = it.h; last.items.push(it); last.weight += it.w;
      } else {
        clusters.push({ max: it.h, items: [it], weight: it.w });
      }
    });
    // основной текст — самый многочисленный по строкам кластер высот;
    // при равенстве (короткий документ) берём более мелкий шрифт
    let best = clusters[0];
    clusters.forEach(function (c) { if (c.items.length > best.items.length) best = c; });
    const hs = [], ws = [];
    best.items.forEach(function (it) { hs.push(it.h); ws.push(it.w); });
    return weightedMedian(hs, ws) || 1;
  }
  function computeStats(lines) {
    const bodyH = dominantHeight(lines);
    // ширина обычного пробела — нижний квартиль промежутков между соседними словами
    // (большие отступы после маркеров списков не должны его завышать)
    const gaps = [];
    lines.forEach(function (l) {
      if (l.words.length < 2) return;
      const cap = l.h * 1.45;
      for (let i = 1; i < l.words.length; i++) {
        const g = l.words[i].x0 - l.words[i - 1].x1;
        if (g > 0 && g <= cap) gaps.push(g);
      }
    });
    let spaceW = bodyH * 0.3;
    if (gaps.length) {
      gaps.sort(function (a, b) { return a - b; });
      spaceW = gaps[Math.floor((gaps.length - 1) * 0.33)] || spaceW;
    }
    let pageWidth = 0;
    lines.forEach(function (l) { if (l.x1 > pageWidth) pageWidth = l.x1; });
    return { bodyH: bodyH, spaceW: Math.max(1, spaceW), pageWidth: pageWidth };
  }

  /* ---------- Списки ---------- */
  function parseListLine(line, spaceW, avgH) {
    const ws = line.words;
    if (!ws || !ws.length) return null;
    const h = line.h || avgH || 1;
    const sp = spaceW || h * 0.3;
    const first = ws[0];
    // маркер слипся с текстом: «•Пункт»
    if (first.text.length > 1 && BULLET_HARD.indexOf(first.text[0]) >= 0) {
      const rest = first.text.slice(1).trim();
      const words = [];
      if (rest) {
        words.push({ text: rest, x0: first.x0, y0: first.y0, x1: first.x1, y1: first.y1,
          confidence: first.confidence, bold: false, _dens: first._dens, _letters: countLetters(rest) });
      }
      for (let i = 1; i < ws.length; i++) words.push(ws[i]);
      if (words.length) return { ordered: false, marker: "-", number: null, words: words };
    }
    if (ws.length < 2) return null;
    const gap = ws[1].x0 - first.x1;
    // маркированный список: отдельный символ-маркер и увеличенный пробел после него
    if (first.text.length === 1 && (BULLET_HARD + BULLET_SOFT).indexOf(first.text) >= 0) {
      if (gap >= Math.max(sp * 1.35, h * 0.42)) {
        return { ordered: false, marker: "-", number: null, words: ws.slice(1) };
      }
      return null;
    }
    // нумерованный список: 1. / 1) / (1)
    let m = /^\(?(\d{1,3})[.)]$/.exec(first.text);
    if (m && gap >= sp * 0.6) {
      return { ordered: true, marker: m[1] + ".", number: m[1], words: ws.slice(1) };
    }
    // «1.Пункт» — номер слипся со словом
    m = /^\(?(\d{1,3})[.)](.+)$/.exec(first.text);
    if (m && m[2] && /[A-Za-zА-Яа-яЁё]/.test(m[2])) {
      const w0 = { text: m[2], x0: first.x0, y0: first.y0, x1: first.x1, y1: first.y1,
        confidence: first.confidence, bold: false, _dens: first._dens, _letters: countLetters(m[2]) };
      return { ordered: true, marker: m[1] + ".", number: m[1], words: [w0].concat(ws.slice(1)) };
    }
    return null;
  }

  /* ---------- Таблицы ---------- */
  function splitCells(line, spaceW, avgH) {
    const ws = line.words || [];
    if (!ws.length) return [];
    const thr = Math.max(spaceW * 2.8, (line.h || avgH || 10) * 1.5);
    const cells = [];
    let cur = null;
    for (let k = 0; k < ws.length; k++) {
      const w = ws[k];
      const prev = ws[k - 1];
      if (!cur || (prev && w.x0 - prev.x1 > thr)) {
        cur = { words: [w], x0: w.x0, x1: w.x1 };
        cells.push(cur);
      } else {
        cur.words.push(w);
        cur.x1 = w.x1;
      }
    }
    cells.forEach(function (c) {
      c.text = c.words.map(function (w) { return w.text; }).join(" ");
    });
    return cells;
  }
  function tryTableAt(lines, start, stats) {
    const first = lines[start];
    if (!first || first.rule) return null;
    const c0 = splitCells(first, stats.spaceW, stats.bodyH);
    if (c0.length < 2 || c0.length > 12) return null;
    const run = [{ line: first, cells: c0 }];
    let j = start + 1;
    while (j < lines.length) {
      const l = lines[j];
      if (l.rule) break;
      const prev = run[run.length - 1].line;
      const gap = l.y0 - prev.y1;
      const maxGap = Math.max(prev.h, l.h) * 1.7;
      if (gap < -Math.max(prev.h, l.h) * 0.6 || gap > maxGap) break;
      const cells = splitCells(l, stats.spaceW, stats.bodyH);
      if (cells.length < 2 || cells.length > 12) break;
      run.push({ line: l, cells: cells });
      j++;
    }
    if (run.length < 2) return null;
    const tol = Math.max(stats.spaceW * 1.8, stats.bodyH * 0.7);
    const all = [];
    run.forEach(function (r) { r.cells.forEach(function (c) { all.push(c); }); });
    all.sort(function (a, b) { return a.x0 - b.x0; });
    const cols = [];
    all.forEach(function (c) {
      const last = cols[cols.length - 1];
      if (last && c.x0 - last.max <= tol) {
        last.max = c.x0; last.n++; last.sum += c.x0;
      } else {
        cols.push({ min: c.x0, max: c.x0, sum: c.x0, n: 1 });
      }
    });
    if (cols.length < 2 || cols.length > 12) return null;
    cols.forEach(function (c) { c.mean = c.sum / c.n; });
    const maxOff = tol * 1.6;
    const grid = [];
    let filled = 0;
    for (let r = 0; r < run.length; r++) {
      const row = [];
      for (let ci = 0; ci < cols.length; ci++) row.push("");
      const used = [];
      for (let ci = 0; ci < cols.length; ci++) used.push(false);
      const cells = run[r].cells;
      for (let k = 0; k < cells.length; k++) {
        const cell = cells[k];
        let best = -1, bestD = Infinity;
        for (let ci = 0; ci < cols.length; ci++) {
          const d = Math.abs(cell.x0 - cols[ci].mean);
          if (d < bestD) { bestD = d; best = ci; }
        }
        if (best < 0 || bestD > maxOff || used[best]) return null;
        used[best] = true;
        row[best] = normText(cell.text);
        if (row[best]) filled++;
      }
      let nonEmpty = 0;
      for (let ci = 0; ci < row.length; ci++) if (row[ci]) nonEmpty++;
      if (nonEmpty < 2) return null;
      grid.push(row);
    }
    if (grid.length < 2 || filled < grid.length * 2) return null;
    const rows = grid.map(function (row) {
      return row.map(function (t) { return escMd(t, true); });
    });
    const out = [];
    out.push("| " + rows[0].join(" | ") + " |");
    out.push("| " + rows[0].map(function () { return "---"; }).join(" | ") + " |");
    for (let r = 1; r < rows.length; r++) out.push("| " + rows[r].join(" | ") + " |");
    return { md: out.join("\n"), end: j - 1 };
  }

  /* ---------- Жирность по плотности штриха ---------- */
  function measureInk(canvas, lines) {
    if (!canvas || typeof canvas.getContext !== "function") return null;
    let ctx;
    try { ctx = canvas.getContext("2d", { willReadFrequently: true }); } catch (e) { ctx = null; }
    if (!ctx || typeof ctx.getImageData !== "function") return null;
    const cw = canvas.width, chh = canvas.height;
    const result = [];
    try {
      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        const arr = [];
        result.push(arr);
        const lh = Math.max(1, line.h);
        for (let wi = 0; wi < line.words.length; wi++) {
          const w = line.words[wi];
          const x0 = Math.max(0, Math.floor(w.x0));
          const y0 = Math.max(0, Math.floor(w.y0));
          const x1 = Math.min(cw, Math.ceil(w.x1));
          const y1 = Math.min(chh, Math.ceil(w.y1));
          if (x1 - x0 < 2 || y1 - y0 < 2) { arr.push(null); continue; }
          const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
          let dark = 0;
          for (let p = 0; p < data.length; p += 4) {
            const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
            if (lum < 128) dark++;
          }
          arr.push(dark / ((x1 - x0) * lh));
        }
      }
    } catch (e) {
      return null;
    }
    return result;
  }
  function applyBold(lines, ink, stats) {
    lines.forEach(function (l) {
      l.boldFrac = 0;
      l.words.forEach(function (w) { w.bold = false; w._dens = null; });
    });
    if (!ink) return;
    const dens = [];
    lines.forEach(function (l, li) {
      const arr = ink[li];
      if (!arr) return;
      const ratio = l.h / stats.bodyH;
      const likelyHeading = ratio >= 1.18;
      l.words.forEach(function (w, wi) {
        const d = arr[wi];
        if (d == null || !isFinite(d)) return;
        w._dens = d;
        if (!likelyHeading && !l.rule && w._letters >= 4 && w.confidence >= 55) dens.push(d);
      });
    });
    if (dens.length < 3) return;
    dens.sort(function (a, b) { return a - b; });
    const base = dens[Math.floor(dens.length / 2)];
    if (!(base > 0)) return;
    const THR = 1.38;
    lines.forEach(function (l, li) {
      const arr = ink[li];
      if (!arr) return;
      let total = 0, bolded = 0;
      l.words.forEach(function (w) {
        if (w._dens != null && w._letters >= 4 && w.confidence >= 55 && w._dens >= base * THR) w.bold = true;
        if (w._letters >= 4 && w._dens != null) {
          total += w._letters;
          if (w.bold) bolded += w._letters;
        }
      });
      l.boldFrac = total > 0 ? bolded / total : 0;
    });
  }

  /* ---------- Подготовка строк: правила, списки, заголовки ---------- */
  function prepareLines(lines, stats) {
    lines.forEach(function (l) {
      const compact = l.text.replace(/\s+/g, "");
      if (l.words.length <= 2 && compact.length >= 3 && /^[—–\-_=*~]+$/.test(compact) && /[—–\-_=*~]{3}/.test(compact)) {
        l.rule = true;
        return;
      }
      l.rule = false;
    });
    lines.forEach(function (l) {
      l.list = l.rule ? null : parseListLine(l, stats.spaceW, stats.bodyH);
    });
  }
  function headingCandidate(line, stats) {
    if (line.rule || line.list) return false;
    const ratio = line.h / stats.bodyH;
    const txt = line.text;
    const words = line.words.length;
    if (!txt || txt.length > 180 || words > 18) return false;
    const noPunct = !/[.!?…;:,]$/.test(txt);
    if (ratio >= 1.85) return true;
    if (ratio >= 1.15 && noPunct && words <= 12 && txt.length <= 150) return true;
    if (ratio >= 1.45 && words <= 12) return true;
    if (ratio >= 1.25 && words <= 10) return true;
    if (ratio >= 1.08 && line.boldFrac >= 0.6 && words <= 12 && txt.length <= 140 && noPunct) return true;
    if (ratio >= 1.06 && isAllCaps(txt) && words <= 8 && txt.length <= 80 && noPunct) return true;
    return false;
  }
  function markHeadings(lines, stats) {
    const cands = [];
    lines.forEach(function (l) {
      if (headingCandidate(l, stats)) cands.push(l);
    });
    if (!cands.length) return;
    // кластеры по высоте шрифта: самый крупный — h1, следующий — h2 и т. д.
    const hs = cands.map(function (l) { return l.h; }).sort(function (a, b) { return b - a; });
    const clusters = [];
    const merge = Math.max(2.5, stats.bodyH * 0.12);
    hs.forEach(function (h) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(last.mean - h) <= merge) { last.sum += h; last.n++; last.mean = last.sum / last.n; }
      else clusters.push({ mean: h, sum: h, n: 1 });
    });
    const single = clusters.length === 1;
    cands.forEach(function (l) {
      let level;
      if (single) {
        const ratio = l.h / stats.bodyH;
        level = ratio >= 1.75 ? 1 : ratio >= 1.35 ? 2 : 3;
      } else {
        let best = 0, bestD = Infinity;
        for (let ci = 0; ci < clusters.length; ci++) {
          const d = Math.abs(l.h - clusters[ci].mean);
          if (d < bestD) { bestD = d; best = ci; }
        }
        level = Math.min(4, best + 1);
      }
      l.headingLevel = Math.max(1, Math.min(4, level));
    });
  }

  /* ---------- Инлайн-сборка слов ---------- */
  function inlineWords(words, opts) {
    opts = opts || {};
    const useBold = opts.bold !== false && !opts.table;
    let out = "", open = false;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const t = escMd(w.text, !!opts.table);
      if (!t) continue;
      const had = out.length > 0;
      if (useBold && w.bold) {
        if (!open) { if (had) out += " "; out += "**"; open = true; }
        else out += " ";
        out += t;
      } else {
        if (open) { out += "**"; open = false; }
        if (had) out += " ";
        out += t;
      }
    }
    if (open) out += "**";
    return out;
  }
  function joinMdParts(parts) {
    let out = "";
    for (let i = 0; i < parts.length; i++) {
      const next = parts[i].md, nextPlain = parts[i].plain;
      if (!next) continue;
      if (!out) { out = next; continue; }
      const hyphen = /[A-Za-zА-Яа-яЁё]-$/.test(out) && /^[a-zа-яё]/.test(nextPlain);
      out = (hyphen ? out.replace(/-$/, "") : out + " ") + next;
    }
    return out;
  }

  /* ---------- Сборка Markdown ---------- */
  function render(lines, stats) {
    const out = [];
    let para = null;
    let listState = null;

    function flushPara() {
      if (!para) return;
      const t = para.text.replace(/[ \t]+/g, " ").trim();
      if (t) out.push(escapeLineStart(t));
      para = null;
    }
    function flushList() {
      if (!listState || !listState.items.length) { listState = null; return; }
      const unit = Math.max(stats.spaceW * 2.2, stats.bodyH * 0.9, 1);
      let baseX = Infinity;
      listState.items.forEach(function (it) { if (it.x0 < baseX) baseX = it.x0; });
      if (!isFinite(baseX)) baseX = 0;
      const rows = listState.items.map(function (it) {
        const rel = Math.max(0, it.x0 - baseX);
        const level = Math.max(0, Math.min(5, Math.floor((rel + unit * 0.35) / unit)));
        const indent = "  ".repeat(level);
        const marker = listState.ordered ? (it.number ? it.number + ". " : "1. ") : "- ";
        return indent + marker + it.text;
      });
      out.push(rows.join("\n"));
      listState = null;
    }
    function pushBlock(s) {
      flushPara();
      flushList();
      if (s) out.push(s);
    }
    function startPara(mdLine, line) {
      para = { text: mdLine, first: line, last: line, block: line.block };
    }
    function paraPartsOf(line) {
      return { md: inlineWords(line.words, { bold: true }), plain: line.text };
    }

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line.rule) {
        pushBlock("---");
        i++;
        continue;
      }
      const tbl = tryTableAt(lines, i, stats);
      if (tbl) {
        pushBlock(tbl.md);
        i = tbl.end + 1;
        continue;
      }
      if (line.headingLevel) {
        pushBlock("#".repeat(line.headingLevel) + " " + inlineWords(line.words, { bold: false }));
        i++;
        continue;
      }
      if (line.list) {
        flushPara();
        const info = line.list;
        if (!listState || listState.ordered !== info.ordered) {
          flushList();
          listState = { ordered: info.ordered, items: [] };
        }
        const contentX0 = info.words.length ? info.words[0].x0 : line.x0 + stats.spaceW * 2;
        const parts = [];
        const firstPart = info.words.slice();
        parts.push(firstPart);
        let last = line;
        i++;
        // продолжение пункта списка на следующих строках (висячий отступ)
        while (i < lines.length) {
          const nx = lines[i];
          if (nx.rule || nx.list || nx.headingLevel) break;
          if (splitCells(nx, stats.spaceW, stats.bodyH).length >= 2) break;
          const gap = nx.y0 - last.y1;
          const minH = Math.min(last.h, nx.h) || 1;
          if (gap > minH * 0.85 || gap < -minH * 0.5) break;
          if (Math.abs(nx.x0 - contentX0) > Math.max(stats.spaceW * 1.6, stats.bodyH * 0.6)) break;
          parts.push(nx.words);
          last = nx;
          i++;
        }
        const joined = joinMdParts(parts.map(function (ws) {
          return { md: inlineWords(ws, { bold: true }), plain: ws.map(function (w) { return w.text; }).join(" ") };
        }));
        listState.items.push({ x0: line.x0, number: info.number, text: joined });
        continue;
      }
      // обычная строка абзаца
      flushList();
      const mdLine = inlineWords(line.words, { bold: true });
      if (!mdLine) { i++; continue; }
      if (!para) { startPara(mdLine, line); i++; continue; }
      const prev = para.last;
      const gap = line.y0 - prev.y1;
      const minH = Math.min(prev.h, line.h) || 1;
      let brk = false;
      if (gap > minH * 0.95) brk = true;
      if (line.block !== para.block && gap > minH * 0.8) brk = true;
      if (line.block !== para.block && Math.abs(line.x0 - para.first.x0) > Math.max(stats.spaceW * 3, minH * 1.5)) brk = true;
      if (!brk && gap > minH * 0.72 && /[.!?…]["»”')\]]?$/.test(prev.text) && /^[A-ZА-ЯЁ0-9«"„(]/.test(line.text)) brk = true;
      if (brk) {
        flushPara();
        startPara(mdLine, line);
      } else {
        const hyphen = /[A-Za-zА-Яа-яЁё]-$/.test(para.text) && /^[a-zа-яё]/.test(line.text);
        para.text = (hyphen ? para.text.replace(/-$/, "") : para.text + " ") + mdLine;
        para.last = line;
        para.block = line.block;
      }
      i++;
    }
    flushPara();
    flushList();
    return out.join("\n\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim();
  }

  function build(blocks, opts) {
    opts = opts || {};
    const fallback = opts.fallback != null ? String(opts.fallback) : "";
    const lines = extractLines(blocks);
    if (!lines.length) return fallback;
    const stats = computeStats(lines);
    prepareLines(lines, stats);
    const ink = opts.canvas ? measureInk(opts.canvas, lines) : null;
    applyBold(lines, ink, stats);
    markHeadings(lines, stats);
    const md = render(lines, stats);
    return md || fallback;
  }

  /* ---------- Безопасный рендерер Markdown → HTML для предпросмотра ---------- */
  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function inlineHtml(s) {
    let out = "", buf = "", i = 0;
    function flush() { if (buf) { out += escHtml(buf); buf = ""; } }
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\\" && i + 1 < s.length && /[\\`*_{}\[\]()#+\-.!|<>]/.test(s[i + 1])) {
        buf += s[i + 1]; i += 2; continue;
      }
      if (ch === "`") {
        const j = s.indexOf("`", i + 1);
        if (j > i) { flush(); out += "<code>" + escHtml(s.slice(i + 1, j)) + "</code>"; i = j + 1; continue; }
      }
      if (ch === "*" && s[i + 1] === "*" && s[i + 2] && s[i + 2] !== " ") {
        const j = s.indexOf("**", i + 2);
        if (j > i + 2) { flush(); out += "<strong>" + inlineHtml(s.slice(i + 2, j)) + "</strong>"; i = j + 2; continue; }
      }
      if (ch === "*" && s[i + 1] && s[i + 1] !== " ") {
        const j = s.indexOf("*", i + 1);
        if (j > i + 1) { flush(); out += "<em>" + inlineHtml(s.slice(i + 1, j)) + "</em>"; i = j + 1; continue; }
      }
      buf += ch; i++;
    }
    flush();
    return out;
  }
  function splitTableRow(line) {
    let s = String(line).trim();
    if (s.charAt(0) === "|") s = s.slice(1);
    if (s.length && s.charAt(s.length - 1) === "|" && s.charAt(s.length - 2) !== "\\") s = s.slice(0, -1);
    const cells = [];
    let cur = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "\\" && s[i + 1] === "|") { cur += "\\|"; i++; continue; }
      if (ch === "|") { cells.push(cur.trim()); cur = ""; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }
  const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
  const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  function toHtml(md) {
    const lines = String(md == null ? "" : md).replace(/\r\n?/g, "\n").split("\n");
    const html = [];
    let i = 0;
    let listStack = null; // [{tag, indent}]
    function closeLists() {
      if (!listStack) return;
      while (listStack.length) html.push("</li></" + listStack.pop().tag + ">");
      listStack = null;
    }
    function isBlockStart(k) {
      const l = lines[k];
      if (l == null) return true;
      const t = l.trim();
      if (!t) return true;
      if (/^<!--/.test(t)) return true;
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return true;
      if (/^#{1,6}\s/.test(t)) return true;
      if (LIST_RE.test(l)) return true;
      if (t.charAt(0) === "|" && lines[k + 1] != null && TABLE_SEP_RE.test(lines[k + 1])) return true;
      return false;
    }
    while (i < lines.length) {
      const raw = lines[i];
      const t = raw.trim();
      if (!t) { closeLists(); i++; continue; }
      const cm = /^<!--\s*([\s\S]*?)\s*-->$/.exec(t);
      if (cm) {
        closeLists();
        html.push('<div class="md-note">' + escHtml(cm[1]) + "</div>");
        i++;
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
        closeLists();
        html.push("<hr>");
        i++;
        continue;
      }
      const hm = /^(#{1,6})\s+(.*)$/.exec(t);
      if (hm) {
        closeLists();
        const lv = hm[1].length;
        html.push("<h" + lv + ">" + inlineHtml(hm[2]) + "</h" + lv + ">");
        i++;
        continue;
      }
      // таблица
      if (t.charAt(0) === "|" && lines[i + 1] != null && TABLE_SEP_RE.test(lines[i + 1])) {
        closeLists();
        const head = splitTableRow(raw);
        html.push("<table><thead><tr>" + head.map(function (c) { return "<th>" + inlineHtml(c) + "</th>"; }).join("") + "</tr></thead><tbody>");
        i += 2;
        while (i < lines.length && lines[i].trim().charAt(0) === "|") {
          const cells = splitTableRow(lines[i]);
          html.push("<tr>" + cells.map(function (c) { return "<td>" + inlineHtml(c) + "</td>"; }).join("") + "</tr>");
          i++;
        }
        html.push("</tbody></table>");
        continue;
      }
      // список
      const lm = LIST_RE.exec(raw);
      if (lm) {
        const indent = lm[1].replace(/\t/g, "  ").length;
        const ordered = /\d/.test(lm[2]);
        const tag = ordered ? "ol" : "ul";
        const content = inlineHtml(lm[3]);
        if (!listStack) {
          listStack = [{ tag: tag, indent: indent }];
          html.push("<" + tag + "><li>" + content);
        } else {
          while (listStack.length && indent < listStack[listStack.length - 1].indent - 1) {
            html.push("</li></" + listStack.pop().tag + ">");
          }
          const top = listStack[listStack.length - 1];
          if (indent > top.indent + 1) {
            listStack.push({ tag: tag, indent: indent });
            html.push("<" + tag + "><li>" + content);
          } else if (tag === top.tag) {
            html.push("</li><li>" + content);
          } else {
            html.push("</li></" + top.tag + ">");
            listStack.pop();
            if (!listStack.length) {
              listStack = [{ tag: tag, indent: indent }];
              html.push("<" + tag + "><li>" + content);
            } else {
              const cur = listStack[listStack.length - 1];
              if (indent > cur.indent + 1) {
                listStack.push({ tag: tag, indent: indent });
                html.push("<" + tag + "><li>" + content);
              } else if (tag === cur.tag) {
                html.push("</li><li>" + content);
              } else {
                // редкая смена типа списка на том же уровне — начинаем новый список
                html.push("</li></" + cur.tag + ">");
                listStack.pop();
                listStack.push({ tag: tag, indent: indent });
                html.push("<" + tag + "><li>" + content);
              }
            }
          }
        }
        i++;
        continue;
      }
      // параграф
      closeLists();
      const parts = [inlineHtml(t)];
      i++;
      while (i < lines.length && !isBlockStart(i)) {
        parts.push(inlineHtml(lines[i].trim()));
        i++;
      }
      html.push("<p>" + parts.join("<br>") + "</p>");
    }
    closeLists();
    return html.join("");
  }

  return {
    build: build,
    toHtml: toHtml,
    parseListLine: parseListLine,
    splitCells: splitCells,
    escMd: escMd,
    escapeLineStart: escapeLineStart,
    normText: normText,
    inlineWords: inlineWords
  };
});
