/* Markdown → PDF: вывод на страницы, шрифты и перенос строк. */
(function () {
  "use strict";
  const NS = (window.MdPdf = window.MdPdf || {});

  const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 56, LINE_H = 1.5, BASE_OFF = 1.096;

  const RGB = {
    text: [26, 34, 48], muted: [91, 107, 127], accent: [31, 95, 174],
    codeBg: [241, 244, 248], border: [219, 227, 236], headBg: [232, 240, 250],
    quoteBar: [185, 205, 230], link: [31, 95, 174], white: [255, 255, 255]
  };

  function makeColors(pdfLib) {
    const out = {};
    for (const k of Object.keys(RGB)) out[k] = pdfLib.rgb(RGB[k][0] / 255, RGB[k][1] / 255, RGB[k][2] / 255);
    return out;
  }

  class Writer {
    constructor(doc, pdfLib, fonts, colors) {
      this.doc = doc;
      this.pdfLib = pdfLib;
      this.fonts = fonts;
      this.colors = colors;
      this.W = PAGE_W; this.H = PAGE_H; this.M = MARGIN;
      this.contentW = PAGE_W - 2 * MARGIN;
      this.bottom = PAGE_H - MARGIN;
      this.pages = [];
      this.links = [];
      this.page = null;
      this.y = this.M;
      this.newPage();
    }
    newPage() {
      this.page = this.doc.addPage([this.W, this.H]);
      this.pages.push(this.page);
      this.y = this.M;
      return this.page;
    }
    remain() { return this.bottom - this.y; }
    ensure(h) { if (this.y + h > this.bottom + 0.01) { this.newPage(); return true; } return false; }
    rect(x, top, w, h, color, opacity) {
      if (w <= 0 || h <= 0) return;
      this.page.drawRectangle({ x: x, y: this.H - top - h, width: w, height: h, color: color, opacity: opacity === undefined ? 1 : opacity });
    }
    line(x1, top1, x2, top2, color, thickness, opacity) {
      this.page.drawLine({ start: { x: x1, y: this.H - top1 }, end: { x: x2, y: this.H - top2 }, thickness: thickness || 0.7, color: color, opacity: opacity === undefined ? 1 : opacity });
    }
    drawBaseline(text, x, baseline, size, font, color) {
      if (!text) return;
      this.page.drawText(String(text), { x: x, y: this.H - baseline, size: size, font: font, color: color });
    }
    addLink(x1, top1, x2, top2, url) {
      if (!this.page || !url) return;
      const y1 = this.H - top2, y2 = this.H - top1;
      this.links.push({ page: this.page, rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)], url: String(url) });
    }
  }

  function measure(font, text, size) {
    try { return font.widthOfTextAtSize(String(text), size); } catch (e) { return String(text).length * size * 0.55; }
  }

  function styleFont(style, fonts) {
    if (style && style.code) return fonts.mono;
    if (style && style.bold && style.italic) return fonts.boldItalic;
    if (style && style.bold) return fonts.bold;
    if (style && style.italic) return fonts.italic;
    return fonts.regular;
  }

  function styleSize(style, baseSize) {
    return (style && style.code) ? baseSize * 0.9 : baseSize;
  }

  function cleanText(s) {
    return String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\t/g, "    ");
  }

  /* Разбивает runs на строки: [{items:[{text, style, width, size, font}], width}] */
  function layoutInline(runs, maxWidth, baseSize, fonts) {
    const tokens = [];
    for (const r of runs || []) {
      if (r.br) { tokens.push({ type: "br" }); continue; }
      const st = { bold: !!r.bold, italic: !!r.italic, code: !!r.code, strike: !!r.strike, link: r.link || null, image: !!r.image };
      if (r.image) st.italic = true;
      let text = cleanText(r.text);
      if (!text) continue;
      const parts = text.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) tokens.push({ type: "space", style: st });
        else tokens.push({ type: "word", text: part, style: st });
      }
    }
    const lines = [];
    let cur = { items: [], width: 0 };
    let pendingSpace = null;
    const pushLine = () => {
      lines.push(cur);
      cur = { items: [], width: 0 };
      pendingSpace = null;
    };
    const addPiece = (text, st, width) => {
      const size = styleSize(st, baseSize);
      cur.items.push({ text: text, style: st, width: width, size: size, font: styleFont(st, fonts) });
      cur.width += width;
    };
    for (const tk of tokens) {
      if (tk.type === "br") { pushLine(); continue; }
      if (tk.type === "space") {
        if (cur.items.length) pendingSpace = measure(fonts.regular, " ", baseSize);
        continue;
      }
      const st = tk.style;
      const size = styleSize(st, baseSize);
      const font = styleFont(st, fonts);
      let word = tk.text;
      let w = measure(font, word, size);
      if (w > maxWidth) {
        // длинное слово/токен режем по символам
        if (cur.items.length) pushLine();
        while (word.length) {
          let lo = 1, hi = Math.min(word.length, 400);
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (measure(font, word.slice(0, mid), size) <= maxWidth + 0.01) lo = mid; else hi = mid - 1;
          }
          const take = Math.max(1, lo);
          const chunk = word.slice(0, take);
          word = word.slice(take);
          addPiece(chunk, st, measure(font, chunk, size));
          if (word.length) pushLine();
        }
        continue;
      }
      const sp = cur.items.length && pendingSpace !== null ? pendingSpace : 0;
      if (cur.items.length && cur.width + sp + w > maxWidth + 0.01) pushLine();
      if (cur.items.length && pendingSpace !== null) {
        addPiece(" ", { bold: false, italic: false, code: false, strike: false, link: null }, pendingSpace);
      }
      pendingSpace = null;
      addPiece(word, st, w);
    }
    if (cur.items.length || !lines.length) lines.push(cur);
    return lines;
  }

  function inlineNaturalWidth(runs, baseSize, fonts) {
    let w = 0;
    for (const r of runs || []) {
      if (r.br) { w += measure(fonts.regular, " ", baseSize); continue; }
      const st = { bold: !!r.bold, italic: !!r.italic, code: !!r.code, link: r.link || null, image: !!r.image };
      const size = styleSize(st, baseSize);
      w += measure(styleFont(st, fonts), cleanText(r.text), size);
    }
    return w;
  }

  function drawInlineLine(writer, line, x, top, baseSize, opts) {
    opts = opts || {};
    const align = opts.align || "left";
    const areaW = opts.width === undefined ? 0 : opts.width;
    const startX = x + (align === "center" ? Math.max(0, (areaW - line.width) / 2) : (align === "right" ? Math.max(0, areaW - line.width) : 0));
    const baseline = top + baseSize * BASE_OFF;
    let cx = startX;
    for (const p of line.items) {
      const st = p.style;
      if (st.code && p.text.trim()) {
        const pad = 1.5;
        writer.rect(cx - pad, top + baseSize * 0.08, p.width + pad * 2, p.size * 1.32, writer.colors.codeBg);
      }
      let color = opts.color || writer.colors.text;
      if (st.link) color = writer.colors.link;
      if (st.image) color = writer.colors.muted;
      try {
        writer.drawBaseline(p.text, cx, baseline, p.size, p.font, color);
      } catch (e) {
        try { writer.drawBaseline(p.text.replace(/[^\x20-\x7e\u0400-\u04ff]/g, "?"), cx, baseline, p.size, p.font, color); } catch (e2) {}
      }
      if (st.link) {
        writer.line(cx, baseline + p.size * 0.13, cx + p.width, baseline + p.size * 0.13, color, 0.55, 0.85);
        writer.addLink(cx, baseline - p.size * 0.95, cx + p.width, baseline + p.size * 0.25, st.link);
      }
      if (st.strike) writer.line(cx, baseline - p.size * 0.3, cx + p.width, baseline - p.size * 0.3, color, 0.55);
      cx += p.width;
    }
    return line.width;
  }

  function wrapMonoLine(font, text, size, maxW) {
    if (!text) return [""];
    const out = [];
    let rest = cleanText(text);
    const fits = (s) => measure(font, s, size) <= maxW + 0.01;
    let guard = 0;
    while (rest.length && guard++ < 500) {
      if (fits(rest)) { out.push(rest); break; }
      let lo = 1, hi = Math.min(rest.length, 2000);
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits(rest.slice(0, mid))) lo = mid; else hi = mid - 1;
      }
      const cut = Math.max(1, lo);
      let chunk = rest.slice(0, cut);
      let nxt = rest.slice(cut);
      const sp = chunk.lastIndexOf(" ");
      if (sp > 0 && sp >= Math.floor(cut * 0.45)) { chunk = rest.slice(0, sp); nxt = rest.slice(sp + 1); }
      out.push(chunk);
      rest = "  " + nxt.replace(/^\s+/, "");
    }
    if (!out.length) out.push("");
    return out;
  }

  NS.util = {
    PAGE_W, PAGE_H, MARGIN, LINE_H, BASE_OFF, makeColors, Writer,
    measure, styleFont, styleSize, cleanText, layoutInline, inlineNaturalWidth, drawInlineLine, wrapMonoLine
  };
})();
