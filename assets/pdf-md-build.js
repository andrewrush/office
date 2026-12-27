/* PDF → Markdown: эвристики и сборка Markdown (заголовки, списки, таблицы, код, абзацы). */
(function () {
  "use strict";
  const NS = (window.PdfMd = window.PdfMd || {});
  const U = NS.util;
  const E = NS.extract;

  function parseListLine(line) {
    const txt = line.plain.trim();
    let m = /^([\u2022\u25cf\u25aa\u25e6\u00b7\u2023\u2219\u25a0\u25a1\u25ab])\s*(.+)$/.exec(txt);
    if (m && m[2] && m[2].trim()) return { ordered: false, marker: m[1], text: m[2] };
    m = /^[-\u2013\u2014*]\s+(.+)$/.exec(txt);
    if (m && m[1].trim()) return { ordered: false, marker: "-", text: m[1] };
    m = /^(\(?\d{1,3}[.)])\s+(.+)$/.exec(txt);
    if (m && m[2].trim()) {
      const num = m[1].replace(/[()]/g, "").replace(/[.)]$/, "");
      return { ordered: true, number: num, marker: m[1], text: m[2] };
    }
    return null;
  }

  function markerPrefixLen(line) {
    const runs = E.lineRuns(line);
    const full = U.runsPlain(runs);
    let i = 0;
    while (i < full.length && /\s/.test(full[i])) i++;
    const rest = full.slice(i);
    const mm = /^([\u2022\u25cf\u25aa\u25e6\u00b7\u2023\u2219\u25a0\u25a1\u25ab]|\(?\d{1,3}[.)]|[-\u2013\u2014*])/.exec(rest);
    if (!mm) return 0;
    i += mm[0].length;
    while (i < full.length && /\s/.test(full[i])) i++;
    return i;
  }

  function headingLevel(line, bodySize) {
    if (!bodySize) return 0;
    const ratio = line.size / bodySize;
    const bold = line.boldRatio >= 0.6;
    const txt = line.plain.trim();
    if (!txt || txt.length > 220) return 0;
    if (ratio >= 1.9) return 1;
    if (ratio >= 1.32) return 2;
    if (ratio >= 1.16) return 3;
    if (ratio >= 1.06) return bold ? 4 : 0;
    if (ratio >= 0.97 && bold && txt.length <= 80 && txt.split(/\s+/).length <= 12 && !/[.!?\u2026;]$/.test(txt)) return 4;
    return 0;
  }

  function tryTable(seq, i, vectors) {
    const first = seq[i];
    if (!first || first.kind !== "line") return null;
    if (first.isCode || first.segments.length < 2 || first.segments.length > 12) return null;
    const cols = first.segments.length;
    const rows = [first];
    let j = i;
    while (j + 1 < seq.length) {
      const nx = seq[j + 1];
      if (!nx || nx.kind !== "line" || nx.isCode || nx.segments.length !== cols) break;
      const prev = rows[rows.length - 1];
      const gap = prev.y - nx.y;
      if (gap <= 0.5 || gap > Math.max(5, 3.4 * Math.max(prev.size, nx.size))) break;
      if (Math.abs(nx.size - first.size) > Math.max(1.4, 0.2 * first.size)) break;
      rows.push(nx);
      j++;
    }
    if (rows.length < 2) return null;
    const xTol = Math.max(14, 2.2 * first.size);
    for (let r = 1; r < rows.length; r++) {
      for (let c = 0; c < cols; c++) {
        if (Math.abs(rows[r].segments[c].x0 - first.segments[c].x0) > xTol) return null;
      }
    }
    let maxLen = 0;
    for (const r of rows) for (const s of r.segments) maxLen = Math.max(maxLen, s.plainTrim.length);
    let x0 = Infinity, x1 = -Infinity, yTop = -Infinity, yBot = Infinity;
    for (const r of rows) {
      for (const s of r.segments) { x0 = Math.min(x0, s.x0); x1 = Math.max(x1, s.x1); }
      yTop = Math.max(yTop, r.y + r.size);
      yBot = Math.min(yBot, r.y - r.size * 0.35);
    }
    const vl = vectors || { h: [], v: [] };
    const w = x1 - x0, hgt = yTop - yBot;
    let hCount = 0, vCount = 0;
    for (const s of vl.h) {
      if (s.y >= yBot - 2 && s.y <= yTop + 2 && Math.min(s.x1, x1) - Math.max(s.x0, x0) >= w * 0.55) hCount++;
    }
    for (const s of vl.v) {
      if (s.x >= x0 - 2 && s.x <= x1 + 2 && Math.min(s.y1, yTop) - Math.max(s.y0, yBot) >= hgt * 0.5) vCount++;
    }
    const grid = hCount >= 2 && vCount >= 2;
    const ruled = hCount >= Math.min(2, rows.length) && maxLen <= 120;
    const spatial = (cols >= 3 && rows.length >= 2 && maxLen <= 80) || (rows.length >= 3 && maxLen <= 45);
    if (!grid && !ruled && !spatial) return null;
    return { rows: rows, end: j };
  }

  function pageLeft(page, bodySize) {
    let min = Infinity;
    for (const l of page.lines) {
      if (l.isCode) continue;
      if (Math.abs(l.size - bodySize) <= 0.22 * bodySize) min = Math.min(min, l.x0);
    }
    if (!isFinite(min)) for (const l of page.lines) min = Math.min(min, l.x0);
    return isFinite(min) ? min : 0;
  }

  function computeNormalGap(pages, bodySize) {
    const gaps = [];
    for (const p of pages) {
      let prev = null;
      for (const l of p.lines) {
        const isBody = Math.abs(l.size - bodySize) <= 0.16 * bodySize;
        if (!isBody || l.isCode || l.segments.length > 1) { prev = null; continue; }
        if (prev) {
          const gap = prev.y - l.y;
          if (gap > bodySize * 0.9 && gap < bodySize * 2.1) gaps.push(gap);
        }
        prev = l;
      }
    }
    if (!gaps.length) return bodySize * 1.42;
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)];
  }

  function buildMarkdown(pages, bodySize, normalGap, opts) {
    opts = opts || {};
    const out = [];
    let listBuf = null;
    let para = null;

    function flushPara() {
      if (!para) return;
      let t = para.text.replace(/[ \t]+/g, " ").trim();
      if (t) {
        if (/^#/.test(t)) t = "\\" + t;
        if (/^[-+]\s/.test(t)) t = "\\" + t;
        out.push(t);
      }
      para = null;
    }
    function flushList() {
      if (listBuf && listBuf.length) out.push(listBuf.join("\n"));
      listBuf = null;
    }
    function pushBlock(s) { flushPara(); flushList(); out.push(s); }

    let fig = 0;
    for (let pi = 0; pi < pages.length; pi++) {
      const page = pages[pi];
      flushPara(); flushList();
      if (pi > 0 && opts.pageBreaks) out.push("---");
      const seq = page.lines.concat(page.images);
      seq.sort((a, b) => {
        const d = b.topY - a.topY;
        if (Math.abs(d) > 0.01) return d;
        const ka = a.kind === "line" ? 0 : 1, kb = b.kind === "line" ? 0 : 1;
        return ka - kb;
      });
      const left = pageLeft(page, bodySize);
      let i = 0;
      while (i < seq.length) {
        const b = seq[i];
        if (b.kind === "image") {
          flushPara(); flushList();
          fig++;
          out.push("![\u0420\u0438\u0441\u0443\u043d\u043e\u043a " + fig + "](" + b.name + ")");
          i++;
          continue;
        }
        const line = b;
        const tbl = tryTable(seq, i, page.vectors);
        if (tbl) {
          const cell = (seg) => U.runsToMd(seg.runs, { table: true }).replace(/\s+/g, " ").trim();
          const header = tbl.rows[0].segments.map(cell);
          const tl = [];
          tl.push("| " + header.join(" | ") + " |");
          tl.push("| " + header.map(() => "---").join(" | ") + " |");
          for (let r = 1; r < tbl.rows.length; r++) tl.push("| " + tbl.rows[r].segments.map(cell).join(" | ") + " |");
          pushBlock(tl.join("\n"));
          i = tbl.end + 1;
          continue;
        }
        const hLevel = headingLevel(line, bodySize);
        if (hLevel) {
          flushPara(); flushList();
          const text = U.runsToMd(E.lineRuns(line), { heading: true }).replace(/\s+/g, " ").trim();
          if (text) out.push("#".repeat(Math.min(6, hLevel)) + " " + text);
          i++;
          continue;
        }
        if (line.isCode) {
          flushPara(); flushList();
          const codeLines = [];
          const baseX = line.x0;
          const addCodeLine = (l, prev) => {
            if (prev) {
              const gap = prev.y - l.y;
              const blank = Math.round(gap / (Math.max(prev.size, l.size) * 1.42)) - 1;
              if (gap > Math.max(prev.size, l.size) * 1.75 && blank > 0) {
                for (let k = 0; k < Math.min(blank, 4); k++) codeLines.push("");
              }
            }
            const sp = Math.max(0, Math.round((l.x0 - baseX) / (l.size * 0.6)));
            codeLines.push(" ".repeat(sp) + String(l.rawPlain || l.plain).replace(/\s+$/, ""));
          };
          addCodeLine(line, null);
          let prev = line;
          i++;
          while (i < seq.length) {
            const nx = seq[i];
            if (nx.kind !== "line" || !nx.isCode) break;
            const gap = prev.y - nx.y;
            if (gap <= 0 || gap > Math.max(prev.size, nx.size) * 3.2) break;
            addCodeLine(nx, prev);
            prev = nx;
            i++;
          }
          const joined = codeLines.join("\n");
          const runs = joined.match(/`+/g) || [];
          let fence = "```";
          for (const r of runs) if (r.length >= fence.length) fence = "`".repeat(r.length + 1);
          out.push(fence + "\n" + joined + "\n" + fence);
          continue;
        }
        const li = parseListLine(line);
        if (li) {
          flushPara();
          if (!listBuf) listBuf = [];
          const runs = E.lineRuns(line);
          const contentRuns = U.sliceRuns(runs, markerPrefixLen(line));
          let content = U.runsToMd(contentRuns).replace(/\s+/g, " ").trim() || li.text;
          const rel = line.x0 - left;
          const level = Math.max(0, Math.min(6, Math.floor((rel - 4) / 16)));
          const indent = "  ".repeat(level);
          const marker = li.ordered ? li.number + ". " : "- ";
          listBuf.push(indent + marker + content);
          i++;
          continue;
        }
        flushList();
        const md = U.runsToMd(E.lineRuns(line)).replace(/\s+/g, " ").trim();
        i++;
        if (!md) continue;
        if (!para) { para = { text: md, first: line, last: line }; continue; }
        const prev = para.last;
        const gap = prev.y - line.y;
        const size = Math.max(prev.size, line.size) || bodySize;
        let brk = false;
        if (gap > Math.max(normalGap * 1.38, size * 1.56)) brk = true;
        if (!brk && line.x0 - para.first.x0 > Math.max(size * 1.2, 10) && line.x0 - left > size * 1.2) brk = true;
        const prevTxt = prev.plain.trim(), curTxt = line.plain.trim();
        if (!brk && /[.!?\u2026]["\u00bb\u201d')\]]?$/.test(prevTxt) && /^[A-Z\u0410-\u042f\u04010-9\u00ab"\u201e(]/.test(curTxt)) brk = true;
        if (brk) {
          flushPara();
          para = { text: md, first: line, last: line };
        } else {
          para.text += " " + md;
          para.last = line;
        }
      }
    }
    flushPara(); flushList();
    return out.join("\n\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim() + "\n";
  }

  NS.build = { buildMarkdown, computeNormalGap, parseListLine, headingLevel };
})();
