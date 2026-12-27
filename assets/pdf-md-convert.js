/* PDF → Markdown: точка входа — разбор страниц и сборка результата. */
(function () {
  "use strict";
  const NS = (window.PdfMd = window.PdfMd || {});
  const U = NS.util;
  const E = NS.extract;
  const B = NS.build;

  async function convert(doc, lib, opts, onProgress) {
    opts = opts || {};
    const OPS = lib.OPS || {};
    const store = { images: [], byKey: new Map() };
    const pages = [];
    const sizeStats = new Map();
    for (let n = 1; n <= doc.numPages; n++) {
      if (onProgress) onProgress("Анализирую страницу " + n + " из " + doc.numPages + "…");
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let annots = [];
      try { annots = await page.getAnnotations({ intent: "display" }); } catch (e) { annots = []; }
      let ops = { fnArray: [], argsArray: [] };
      try { ops = await page.getOperatorList(); } catch (e) { ops = { fnArray: [], argsArray: [] }; }
      const fontMap = E.resolveFonts(page, tc.styles);
      const items = E.extractItems(tc, fontMap, E.collectLinks(annots));
      for (const it of items) {
        const key = Math.round(it.size * 2) / 2;
        sizeStats.set(key, (sizeStats.get(key) || 0) + Math.max(1, it.text.replace(/\s+/g, "").length));
      }
      const lines = E.buildLines(items);
      let vectors = { h: [], v: [] };
      try { vectors = E.collectVectorLines(ops, OPS); } catch (e) { vectors = { h: [], v: [] }; }
      let images = [];
      try { images = await E.extractImages(lib, page, ops, OPS, store); } catch (e) { images = []; }
      pages.push({ n: n, lines: lines, images: images, vectors: vectors });
      await tick();
    }
    let bodySize = U.weightedMedian(sizeStats);
    if (!(bodySize > 0)) bodySize = 11;
    bodySize = Math.round(bodySize * 2) / 2 || bodySize;
    const normalGap = B.computeNormalGap(pages, bodySize);
    const markdown = B.buildMarkdown(pages, bodySize, normalGap, opts);
    let textChars = 0;
    for (const pg of pages) for (const l of pg.lines) textChars += String(l.plain || "").replace(/\s+/g, "").length;
    const images = store.images.map((im) => ({ name: im.name, blob: im.blob, w: im.w, h: im.h }));
    let finalMarkdown = markdown;
    if (opts.embed && images.length) {
      const dataUrls = {};
      for (const im of images) dataUrls[im.name] = await U.blobToDataUrl(im.blob);
      finalMarkdown = markdown.replace(/\]\((images\/[^)]+)\)/g, (m, p) => (dataUrls[p] ? "](" + dataUrls[p] + ")" : m));
    }
    return {
      markdown: markdown,
      finalMarkdown: finalMarkdown,
      images: images,
      stats: {
        pages: doc.numPages, images: images.length,
        chars: finalMarkdown.length, textChars: textChars, bodySize: bodySize
      }
    };
  }

  NS.convert = convert;
})();
