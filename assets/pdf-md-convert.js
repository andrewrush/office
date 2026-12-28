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
    const images = store.images.map((im) => ({ name: im.name, blob: im.blob, w: im.w, h: im.h, ext: im.ext }));
    return {
      markdown: markdown,
      images: images,
      stats: {
        pages: doc.numPages, images: images.length,
        chars: markdown.length, textChars: textChars, bodySize: bodySize
      }
    };
  }

  /*
   * Собирает части Markdown с встроенными (base64) картинками для Blob.
   * Не склеивает всё в одну гигантскую строку: возвращает массив частей,
   * из которого Blob собирается браузером напрямую.
   */
  async function buildEmbeddedParts(markdown, images, onProgress, isCancelled) {
    const byName = new Map();
    for (const im of images) byName.set(im.name, im);
    const cache = new Map();
    const parts = [];
    const re = /\]\((images\/[^)]+)\)/g;
    const total = images.length;
    let last = 0, m;
    while ((m = re.exec(markdown))) {
      const im = byName.get(m[1]);
      if (!im) continue;
      parts.push(markdown.slice(last, m.index) + "](");
      let url = cache.get(im.name);
      if (!url) {
        if (onProgress) onProgress(cache.size + 1, total);
        url = await U.blobToDataUrl(im.blob);
        if (isCancelled && isCancelled()) return null;
        cache.set(im.name, url);
      }
      parts.push(url, ")");
      last = re.lastIndex;
    }
    parts.push(markdown.slice(last));
    let chars = 0;
    for (const p of parts) chars += p.length;
    return { parts: parts, chars: chars };
  }

  NS.convert = convert;
  NS.buildEmbeddedParts = buildEmbeddedParts;
})();
