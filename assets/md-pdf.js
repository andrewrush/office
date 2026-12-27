/* Markdown → PDF: сборка PDF-документа (шрифты DejaVu, блоки, картинки, номера страниц). */
(function () {
  "use strict";
  const NS = (window.MdPdf = window.MdPdf || {});
  const U = NS.util;
  const B = NS.blocks;

  function collectImageSrcs(blocks, out) {
    for (const b of blocks || []) {
      if (!b) continue;
      if (b.type === "image" && b.src) out.add(b.src);
      if (b.type === "quote") collectImageSrcs(b.blocks, out);
    }
  }

  function renderImageBlock(ctx, block, box) {
    const w = ctx.writer;
    const entry = ctx.images.get(block.src);
    if (!entry) {
      if (ctx.onMissing) { try { ctx.onMissing(block.src); } catch (e) {} }
      const runs = MdParse.parseInline("[\u0418\u0437\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0438\u0435: " + (block.alt || block.src) + "]")
        .map((r) => Object.assign({}, r, { italic: true, link: null }));
      B.flowInline(ctx, runs, { x: box.x, width: box.width, size: 11, marginTop: 2, marginBottom: 8, color: w.colors.muted, align: "center" });
      return;
    }
    const iw = entry.width || 1, ih = entry.height || 1;
    const maxW = box.width;
    const maxH = Math.min(520, w.H - 2 * w.M - 24);
    const scale = Math.min(1, maxW / iw, maxH / ih);
    const dw = iw * scale, dh = ih * scale;
    w.y += 6;
    if (w.remain() < dh + 0.5) w.newPage();
    const x = box.x + (box.width - dw) / 2;
    w.page.drawImage(entry.image, { x: x, y: w.H - w.y - dh, width: dw, height: dh });
    w.y += dh + 10;
  }

  function renderBlocks(ctx, blocks, box) {
    for (const block of blocks || []) {
      if (!block) continue;
      switch (block.type) {
        case "heading": B.renderHeading(ctx, block, box); break;
        case "paragraph": B.renderParagraph(ctx, block, box); break;
        case "code": B.renderCode(ctx, block, box); break;
        case "list": B.renderList(ctx, block, box); break;
        case "quote": B.renderQuote(ctx, block, box); break;
        case "table": B.renderTable(ctx, block, box); break;
        case "hr": B.renderHr(ctx, block, box); break;
        case "image": renderImageBlock(ctx, block, box); break;
        default: break;
      }
    }
  }

  async function render(markdown, opts) {
    opts = opts || {};
    const lib = window.PDFLib;
    if (!lib || !lib.PDFDocument) throw new Error("\u0411\u0438\u0431\u043b\u0438\u043e\u0442\u0435\u043a\u0430 pdf-lib \u043d\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043b\u0430\u0441\u044c.");
    if (!window.fontkit) throw new Error("\u0428\u0440\u0438\u0444\u0442\u043e\u0432\u044b\u0439 \u0434\u0432\u0438\u0436\u043e\u043a fontkit \u043d\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043b\u0441\u044f.");
    const fb = opts.fonts;
    if (!fb || !fb.regular || !fb.bold || !fb.italic || !fb.boldItalic || !fb.mono) throw new Error("\u0428\u0440\u0438\u0444\u0442\u044b DejaVu \u043d\u0435 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043d\u044b.");
    const doc = await lib.PDFDocument.create();
    doc.registerFontkit(window.fontkit);
    const fonts = {
      regular: await doc.embedFont(fb.regular, { subset: true }),
      bold: await doc.embedFont(fb.bold, { subset: true }),
      italic: await doc.embedFont(fb.italic, { subset: true }),
      boldItalic: await doc.embedFont(fb.boldItalic, { subset: true }),
      mono: await doc.embedFont(fb.mono, { subset: true })
    };
    const blocks = MdParse.parseBlocks(markdown);
    const srcs = new Set();
    collectImageSrcs(blocks, srcs);
    const images = new Map();
    for (const src of srcs) {
      if (opts.onProgress) opts.onProgress("\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u044e \u043a\u0430\u0440\u0442\u0438\u043d\u043a\u0443 " + src + "\u2026");
      let res = null;
      try { res = opts.loadImage ? await opts.loadImage(src) : null; } catch (e) { res = null; }
      if (!res || !res.bytes) continue;
      try {
        let embedded;
        if (res.kind === "png") embedded = await doc.embedPng(res.bytes);
        else if (res.kind === "jpg" || res.kind === "jpeg") embedded = await doc.embedJpg(res.bytes);
        else continue;
        images.set(src, { image: embedded, width: embedded.width || res.width || 300, height: embedded.height || res.height || 200 });
      } catch (e) { images.set(src, null); }
    }
    const colors = U.makeColors(lib);
    const writer = new U.Writer(doc, lib, fonts, colors);
    const ctx = {
      writer: writer, fonts: fonts, colors: colors, images: images,
      onMissing: opts.onMissing, renderBlocks: null
    };
    ctx.renderBlocks = (blks, bx) => renderBlocks(ctx, blks, bx);
    const box = { x: writer.M, width: writer.contentW, color: null };
    renderBlocks(ctx, blocks, box);

    // Кликабельные ссылки-аннотации
    for (const lk of writer.links) {
      try {
        const ctx = doc.context;
        const uri = encodeURI(lk.url);
        const action = ctx.obj({ Type: "Action", S: "URI", URI: lib.PDFString.of(uri) });
        const annot = ctx.obj({ Type: "Annot", Subtype: "Link", Rect: lk.rect, Border: [0, 0, 0], A: ctx.register(action) });
        lk.page.node.addAnnot(ctx.register(annot));
      } catch (e) { /* ссылка останется только визуальной */ }
    }

    // Номера страниц в нижнем поле
    const total = writer.pages.length;
    for (let i = 0; i < total; i++) {
      const pg = writer.pages[i];
      const label = (i + 1) + " / " + total;
      const tw = U.measure(fonts.regular, label, 8.5);
      try {
        pg.drawText(label, { x: (writer.W - tw) / 2, y: 30, size: 8.5, font: fonts.regular, color: colors.muted });
      } catch (e) {}
    }

    let title = "\u0414\u043e\u043a\u0443\u043c\u0435\u043d\u0442";
    for (const b of blocks) {
      if (b.type === "heading" && b.level === 1) {
        const t = MdParse.plainInline(b.inline).trim();
        if (t) title = t.slice(0, 120);
        break;
      }
    }
    doc.setTitle(title);
    doc.setCreator("andrewrush PDF toolbox");
    doc.setProducer("andrewrush PDF toolbox (pdf-lib, fontkit)");
    const bytes = await doc.save();
    return { bytes: bytes, pages: total, title: title };
  }

  NS.render = render;
})();
