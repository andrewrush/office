/* Markdown → PDF: отрисовка блоков (заголовки, абзацы, код, списки, цитаты, таблицы). */
(function () {
  "use strict";
  const NS = (window.MdPdf = window.MdPdf || {});
  const U = NS.util;

  const HEAD_SIZE = [0, 23, 17.5, 14.5, 12.8, 11.8, 11.2];
  const HEAD_BEFORE = [0, 6, 14, 11, 9, 7, 5];
  const HEAD_AFTER = [0, 8, 6, 4, 3, 2, 2];

  function sel(color, fallback) { return color || fallback; }

  function drawSafe(w, text, x, baseline, size, font, color, fallback) {
    try { w.drawBaseline(text, x, baseline, size, font, color); }
    catch (e) {
      try { w.drawBaseline(fallback || "?", x, baseline, size, font, color); } catch (e2) {}
    }
  }

  function flowInline(ctx, runs, opts) {
    const w = ctx.writer;
    const base = opts.size || 11;
    const lh = base * U.LINE_H;
    w.y += opts.marginTop || 0;
    const lines = U.layoutInline(runs, opts.width, base, ctx.fonts);
    for (const line of lines) {
      if (w.remain() < lh - 0.01) w.newPage();
      U.drawInlineLine(w, line, opts.x, w.y, base, { color: sel(opts.color, w.colors.text), align: opts.align || "left", width: opts.width });
      w.y += lh;
    }
    w.y += opts.marginBottom || 0;
  }

  function renderParagraph(ctx, block, box) {
    flowInline(ctx, block.inline, { x: box.x, width: box.width, size: 11, marginTop: 0, marginBottom: 8, color: box.color });
  }

  function renderHeading(ctx, block, box) {
    const w = ctx.writer;
    const lvl = Math.max(1, Math.min(6, block.level || 1));
    const size = HEAD_SIZE[lvl] || 11;
    const runs = (block.inline || []).map((r) => Object.assign({}, r, { bold: true }));
    const lines = U.layoutInline(runs, box.width, size, ctx.fonts);
    const lh = size * 1.38;
    const before = (w.y <= w.M + 1) ? 2 : HEAD_BEFORE[lvl];
    const after = HEAD_AFTER[lvl];
    const totalH = lines.length * lh;
    w.y += before;
    if (w.remain() < totalH + after + 44 && w.y > w.M + before + 1) w.newPage();
    for (const line of lines) {
      if (w.remain() < lh) w.newPage();
      U.drawInlineLine(w, line, box.x, w.y, size, { color: sel(box.color, w.colors.text), width: box.width });
      w.y += lh;
    }
    if (lvl === 1) {
      w.line(box.x, w.y + 2, box.x + box.width, w.y + 2, w.colors.border, 1);
      w.y += 4;
    }
    w.y += after;
  }

  function renderHr(ctx, block, box) {
    const w = ctx.writer;
    w.y += 8;
    if (w.remain() < 6) w.newPage();
    w.line(box.x, w.y, box.x + box.width, w.y, w.colors.border, 0.9);
    w.y += 12;
  }

  function renderCode(ctx, block, box) {
    const w = ctx.writer;
    const size = 9.5, lh = size * 1.48, pad = 9;
    const font = ctx.fonts.mono;
    const x = box.x, width = box.width;
    w.y += 2;
    const srcLines = String(block.text == null ? "" : block.text).split("\n");
    const all = [];
    for (const ln of srcLines) {
      const parts = U.wrapMonoLine(font, ln, size, width - pad * 2 - 2);
      for (const p of parts) all.push(p);
    }
    if (!all.length) all.push("");
    w.y += 6;
    let idx = 0;
    while (idx < all.length) {
      let maxLines = Math.floor((w.remain() - pad * 2 - 2) / lh);
      if (maxLines < 1) {
        if (w.y > w.M + 0.5) w.newPage();
        maxLines = Math.floor((w.remain() - pad * 2 - 2) / lh);
        if (maxLines < 1) maxLines = 1;
      }
      const take = Math.min(maxLines, all.length - idx);
      const blockH = take * lh + pad * 2;
      w.rect(x, w.y, width, blockH, w.colors.codeBg);
      w.rect(x, w.y, 2.5, blockH, w.colors.quoteBar);
      for (let k = 0; k < take; k++) {
        const top = w.y + pad + k * lh;
        drawSafe(w, all[idx + k], x + pad + 2, top + size * U.BASE_OFF, size, font, w.colors.text, "");
      }
      w.y += blockH;
      idx += take;
      if (idx < all.length) w.newPage();
    }
    w.y += 9;
  }

  function renderList(ctx, block, box) {
    const w = ctx.writer;
    const base = 11, lh = base * U.LINE_H;
    w.y += 3;
    for (const item of block.items || []) {
      const level = Math.max(0, Math.min(6, item.level || 0));
      const indent = level * 18;
      const isTask = item.task !== null && item.task !== undefined;
      const ordered = !!item.ordered && !isTask;
      const markerW = ordered ? 24 : 16;
      const markerX = box.x + indent;
      const cx = markerX + markerW;
      const cw = Math.max(40, box.width - indent - markerW);
      const runs = MdParse.parseInline(item.text || "");
      const lines = U.layoutInline(runs, cw, base, ctx.fonts);
      for (let li = 0; li < lines.length; li++) {
        if (w.remain() < lh - 0.01) w.newPage();
        if (li === 0) {
          const baseline = w.y + base * U.BASE_OFF;
          if (isTask) drawSafe(w, item.task ? "☑" : "☐", markerX + 2, baseline, base, ctx.fonts.regular, sel(box.color, w.colors.text), item.task ? "[x]" : "[ ]");
          else if (ordered) {
            const num = (item.number || 1) + ".";
            const nw = U.measure(ctx.fonts.regular, num, base);
            drawSafe(w, num, markerX + markerW - 6 - nw, baseline, base, ctx.fonts.regular, sel(box.color, w.colors.text));
          } else {
            drawSafe(w, "•", markerX + 3, baseline, base, ctx.fonts.regular, sel(box.color, w.colors.text), "-");
          }
        }
        U.drawInlineLine(w, lines[li], cx, w.y, base, { color: sel(box.color, w.colors.text), width: cw });
        w.y += lh;
      }
      w.y += 3;
    }
    w.y += 5;
  }

  function renderQuote(ctx, block, box) {
    const w = ctx.writer;
    const off = 16;
    w.y += 3;
    const startPage = w.pages.length - 1;
    const startTop = w.y;
    const inner = { x: box.x + off, width: box.width - off, color: w.colors.muted };
    ctx.renderBlocks(block.blocks || [], inner);
    w.y += 4;
    const endPage = w.pages.length - 1;
    const endBottom = w.y;
    for (let pi = startPage; pi <= endPage; pi++) {
      const pg = w.pages[pi];
      const top = pi === startPage ? startTop : w.M;
      const bot = pi === endPage ? endBottom : w.bottom;
      if (bot > top) pg.drawRectangle({ x: box.x + 3, y: w.H - bot, width: 2.5, height: bot - top, color: w.colors.quoteBar });
    }
  }

  function renderTable(ctx, block, box) {
    const w = ctx.writer;
    const base = 10, lh = base * U.LINE_H, padX = 5, padY = 5;
    const header = block.header || [];
    const cols = header.length;
    if (!cols) return;
    const bodyRows = block.rows || [];
    const cellRuns = [header].concat(bodyRows).map((row) => {
      const arr = [];
      for (let c = 0; c < cols; c++) arr.push(row[c] || []);
      return arr;
    });
    const natural = new Array(cols).fill(36), minW = new Array(cols).fill(30);
    for (let c = 0; c < cols; c++) {
      let maxNat = 0, maxWord = 0;
      for (const row of cellRuns) {
        const runs = row[c];
        maxNat = Math.max(maxNat, U.inlineNaturalWidth(runs, base, ctx.fonts) + padX * 2);
        for (const r of runs) {
          if (r.br) continue;
          for (const word of String(r.text || "").split(/\s+/)) {
            if (!word) continue;
            const st = { bold: !!r.bold || row === cellRuns[0], italic: !!r.italic, code: !!r.code };
            maxWord = Math.max(maxWord, U.measure(U.styleFont(st, ctx.fonts), word, U.styleSize(st, base)));
          }
        }
      }
      natural[c] = Math.max(38, maxNat);
      minW[c] = Math.max(26, maxWord + padX * 2 + 2);
    }
    const avail = box.width;
    const sumNat = natural.reduce((a, b) => a + b, 0);
    const sumMin = minW.reduce((a, b) => a + b, 0);
    let widths;
    if (sumNat <= avail) {
      const extra = avail - sumNat;
      widths = natural.map((n) => n + extra * (n / sumNat));
    } else if (sumMin <= avail) {
      const remaining = avail - sumMin;
      const weights = natural.map((n, i) => Math.max(0, n - minW[i]));
      const sumW = weights.reduce((a, b) => a + b, 0) || 1;
      widths = minW.map((m, i) => m + remaining * (weights[i] / sumW));
    } else {
      widths = minW.map((m) => m * (avail / sumMin));
    }
    const sumW2 = widths.reduce((a, b) => a + b, 0) || 1;
    widths = widths.map((x) => x * avail / sumW2);
    const xPos = [box.x];
    for (let c = 1; c < cols; c++) xPos.push(xPos[c - 1] + widths[c - 1]);

    const prepared = cellRuns.map((row, ri) => {
      const cells = row.map((runs, c) => {
        const r2 = ri === 0 ? runs.map((r) => Object.assign({}, r, { bold: true })) : runs;
        return U.layoutInline(r2, Math.max(10, widths[c] - padX * 2), base, ctx.fonts);
      });
      let maxLines = 1;
      for (const l of cells) maxLines = Math.max(maxLines, l.length || 1);
      return { cells: cells, height: maxLines * lh + padY * 2, isHeader: ri === 0 };
    });

    function drawRow(row, top) {
      const x = box.x;
      if (row.isHeader) w.rect(x, top, avail, row.height, w.colors.headBg);
      for (let c = 0; c < cols; c++) {
        const cx = xPos[c], cw = widths[c];
        w.line(cx, top, cx, top + row.height, w.colors.border, 0.55);
        if (c === cols - 1) w.line(cx + cw, top, cx + cw, top + row.height, w.colors.border, 0.55);
        const lines = row.cells[c] || [];
        for (let li = 0; li < lines.length; li++) {
          if (!lines[li].items.length) continue;
          const ltop = top + padY + li * lh;
          U.drawInlineLine(w, lines[li], cx + padX, ltop, base, {
            color: w.colors.text, align: (block.align && block.align[c]) || "left", width: cw - padX * 2
          });
        }
      }
      w.line(x, top, x + avail, top, w.colors.border, 0.55);
      w.line(x, top + row.height, x + avail, top + row.height, w.colors.border, 0.55);
    }

    w.y += 4;
    let idx = 0;
    while (idx < prepared.length) {
      const row = prepared[idx];
      if (idx === 0) {
        const need = row.height + (prepared[1] ? Math.min(prepared[1].height, 70) : 0);
        if (w.remain() < need && w.y > w.M + 0.5) w.newPage();
        drawRow(row, w.y);
        w.y += row.height;
        idx++;
        continue;
      }
      if (w.remain() < row.height + 0.5) {
        w.newPage();
        drawRow(prepared[0], w.y);
        w.y += prepared[0].height;
      }
      drawRow(row, w.y);
      w.y += row.height;
      idx++;
    }
    w.y += 10;
  }

  NS.blocks = { flowInline, renderParagraph, renderHeading, renderHr, renderCode, renderList, renderQuote, renderTable };
})();
