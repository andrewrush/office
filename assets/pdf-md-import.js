/* Markdown → PDF: интерфейс вкладки, загрузка .md/.zip/картинок, шрифты DejaVu. */
(function () {
  "use strict";
  const FONT_FILES = {
    regular: "vendor/fonts/DejaVuSans.ttf",
    bold: "vendor/fonts/DejaVuSans-Bold.ttf",
    italic: "vendor/fonts/DejaVuSans-Oblique.ttf",
    boldItalic: "vendor/fonts/DejaVuSans-BoldOblique.ttf",
    mono: "vendor/fonts/DejaVuSansMono.ttf"
  };
  const state = { busy: false, token: 0, images: new Map(), baseName: "document", fontsPromise: null };
  const el = (id) => document.getElementById(id);

  function loadFonts() {
    if (!state.fontsPromise) {
      state.fontsPromise = (async () => {
        const out = {};
        for (const k of Object.keys(FONT_FILES)) {
          const r = await fetch(new URL(FONT_FILES[k], location.href).href);
          if (!r.ok) throw new Error("Не удалось загрузить шрифт " + FONT_FILES[k] + " (" + r.status + ").");
          out[k] = new Uint8Array(await r.arrayBuffer());
        }
        return out;
      })().catch((e) => { state.fontsPromise = null; throw e; });
    }
    return state.fontsPromise;
  }

  function normKey(p) {
    let s = String(p || "").replace(/\\/g, "/").replace(/^\.?\//, "");
    try { s = decodeURIComponent(s); } catch (e) {}
    return s.toLowerCase();
  }

  function addImage(name, blob) {
    const clean = String(name || "").replace(/\\/g, "/").replace(/^\.?\//, "");
    if (!clean) return;
    const rec = { name: clean, blob: blob };
    state.images.set(clean.toLowerCase(), rec);
    const base = clean.replace(/^.*\//, "");
    state.images.set(base.toLowerCase(), rec);
  }

  function syncButtons() {
    el("btn-md2pdf").disabled = state.busy || !el("md2pdf-input").value.trim();
    el("btn-md2pdf-clear").disabled = state.busy;
  }

  function resetInputs() {
    state.images = new Map();
    state.baseName = "document";
    el("md2pdf-input").value = "";
    el("md2pdf-info").textContent = "";
    hideResult(el("result-md2pdf"));
    syncButtons();
  }

  async function loadInputFiles(files) {
    const token = ++state.token;
    state.baseName = "document";
    hideResult(el("result-md2pdf"));
    setStatus("md2pdf", "Читаю файлы…");
    let mdText = null, mdName = null, imgCount = 0, skipped = 0;
    const list = Array.from(files || []);
    const hasZip = list.some((f) => /\.zip$/i.test(f.name || ""));
    // ZIP — это готовый набор «md + картинки», начинаем с чистого листа.
    // Одиночные файлы можно добавлять по частям: сначала .md, потом картинки, или наоборот.
    if (hasZip) state.images = new Map();
    for (const f of list) {
      if (token !== state.token) return;
      if (/\.zip$/i.test(f.name || "")) {
        let zip;
        try { zip = await JSZip.loadAsync(await f.arrayBuffer()); }
        catch (e) { setStatus("md2pdf", "Не удалось открыть ZIP «" + f.name + "»: файл повреждён.", "error"); return; }
        const entries = Object.keys(zip.files).map((k) => zip.files[k]).filter((e) => !e.dir);
        const mds = entries.filter((e) => /\.(md|markdown|txt)$/i.test(e.name)).sort((a, b) => a.name.length - b.name.length);
        for (const e of mds) {
          if (mdText !== null) continue;
          mdText = await e.async("string");
          mdName = e.name.replace(/^.*\//, "");
          if (!/\.(md|markdown)$/i.test(mdName)) mdName = mdName.replace(/\.txt$/i, ".md");
        }
        for (const e of entries) {
          if (/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(e.name)) {
            addImage(e.name, await e.async("blob"));
            imgCount++;
          }
        }
      } else if (/\.(md|markdown|txt)$/i.test(f.name || "")) {
        if (mdText === null) { mdText = await f.text(); mdName = f.name; }
      } else if (isImageFile(f) || /\.svg$/i.test(f.name || "")) {
        addImage(f.name, f);
        imgCount++;
      } else {
        skipped++;
      }
    }
    if (token !== state.token) return;
    if (mdText === null) {
      el("md2pdf-info").textContent = imgCount ? "Картинки загружены: " + imgCount + " · .md не найден" : "";
      syncButtons();
      if (imgCount) setStatus("md2pdf", "Картинки загружены (" + imgCount + "). Теперь выберите .md или вставьте Markdown в поле ниже — картинки подхватятся по имени файла.", "warn");
      else setStatus("md2pdf", "Не найден файл .md внутри выбранных файлов. Вставьте Markdown в поле ниже или выберите .md/.zip.", "warn");
      return;
    }
    el("md2pdf-input").value = mdText;
    state.baseName = safeBase(mdName || "document");
    const info = (mdName || "document.md") + " · " + imgCount + " " + plural(imgCount, "картинка", "картинки", "картинок") + (skipped ? " · пропущено файлов: " + skipped : "");
    el("md2pdf-info").textContent = info;
    syncButtons();
    setStatus("md2pdf", "Загружено: " + (mdName || "document.md") + (imgCount ? ", картинок: " + imgCount : "") + ". Можно отредактировать текст и нажать «Собрать PDF».", "ok");
  }

  async function convertBlobToPng(blob, name) {
    let src = null;
    try { src = await createImageBitmap(blob); } catch (e) {
      try {
        src = await new Promise((resolve, reject) => {
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
          img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
          img.src = url;
        });
      } catch (e2) { return null; }
    }
    const w = src.width || src.naturalWidth || 300;
    const h = src.height || src.naturalHeight || 200;
    if (!w || !h) return null;
    const c = document.createElement("canvas");
    c.width = Math.min(w, 6000); c.height = Math.min(h, 6000);
    const ctx = c.getContext("2d");
    ctx.drawImage(src, 0, 0, c.width, c.height);
    if (src.close) { try { src.close(); } catch (e) {} }
    const png = await canvasToBlob(c, "image/png");
    c.width = 0; c.height = 0;
    return { bytes: new Uint8Array(await png.arrayBuffer()), kind: "png", width: c.width || w, height: c.height || h };
  }

  async function bytesToResult(bytes, mime, name) {
    if (mime === "image/png") return { bytes: bytes, kind: "png" };
    if (mime === "image/jpeg" || mime === "image/jpg") return { bytes: bytes, kind: "jpg" };
    return convertBlobToPng(new Blob([bytes], { type: mime || "application/octet-stream" }), name);
  }

  async function loadImage(src) {
    src = String(src || "").trim();
    if (!src) return null;
    if (/^data:/i.test(src)) {
      const m = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(src);
      if (!m) return null;
      const mime = (m[1] || "image/png").toLowerCase();
      let bytes;
      if (m[2]) {
        const bin = atob(m[3].replace(/\s+/g, ""));
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } else {
        bytes = new TextEncoder().encode(decodeURIComponent(m[3]));
      }
      return bytesToResult(bytes, mime, "data");
    }
    if (/^(blob:|https?:)/i.test(src)) {
      try {
        const r = await fetch(src);
        if (!r.ok) return null;
        const blob = await r.blob();
        return bytesToResult(new Uint8Array(await blob.arrayBuffer()), (blob.type || "").toLowerCase(), src);
      } catch (e) { return null; }
    }
    const clean = normKey(src.split(/[?#]/)[0]);
    const base = clean.replace(/^.*\//, "");
    const rec = state.images.get(clean) || state.images.get(base);
    if (!rec) return null;
    const blob = rec.blob;
    const mime = (blob.type || "").toLowerCase();
    const name = rec.name || src;
    let kind = "";
    if (mime === "image/png") kind = "png";
    else if (mime === "image/jpeg" || mime === "image/jpg") kind = "jpg";
    else if (!mime) {
      if (/\.png$/i.test(name)) kind = "png";
      else if (/\.jpe?g$/i.test(name)) kind = "jpg";
    }
    if (kind) return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: kind };
    return convertBlobToPng(blob, name);
  }

  el("file-md2pdf").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length) loadInputFiles(files);
  });
  bindDrop("dz-md2pdf", (files) => { if (files.length) loadInputFiles(files); });

  el("md2pdf-input").addEventListener("input", syncButtons);

  el("btn-md2pdf-clear").addEventListener("click", () => {
    if (state.busy) return;
    state.token++;
    resetInputs();
    setStatus("md2pdf", "");
  });

  el("btn-md2pdf").addEventListener("click", async () => {
    const md = el("md2pdf-input").value;
    if (state.busy) return;
    if (!md.trim()) { setStatus("md2pdf", "Вставьте Markdown или выберите файл .md/.zip.", "warn"); return; }
    const token = ++state.token;
    state.busy = true;
    syncButtons();
    hideResult(el("result-md2pdf"));
    const missing = [];
    const missingSet = new Set();
    try {
      setStatus("md2pdf", "Загружаю шрифты…");
      const fonts = await loadFonts();
      if (token !== state.token) return;
      setStatus("md2pdf", "Собираю PDF…");
      const res = await MdPdf.render(md, {
        fonts: fonts,
        loadImage: loadImage,
        onMissing: (src) => { if (!missingSet.has(src)) { missingSet.add(src); missing.push(src); } },
        onProgress: (msg) => { if (token === state.token) setStatus("md2pdf", msg); }
      });
      if (token !== state.token) return;
      const blob = new Blob([res.bytes], { type: "application/pdf" });
      const name = (state.baseName || "document") + ".pdf";
      showResult(el("result-md2pdf"), { name: name, blob: blob, note: pagesWord(res.pages) + " · " + fmtBytes(blob.size), warn: missing.length > 0 });
      if (missing.length) {
        const listTxt = missing.slice(0, 4).join(", ") + (missing.length > 4 ? " и ещё " + (missing.length - 4) : "");
        setStatus("md2pdf", "PDF готов, но не найдены картинки: " + listTxt + ". Вместо них — текст-заглушка. Выберите картинки вместе с .md или ZIP из PDF → Markdown.", "warn");
      } else {
        setStatus("md2pdf", "Готово: " + name + " · " + pagesWord(res.pages) + " · " + fmtBytes(blob.size) + ".", "ok");
      }
    } catch (err) {
      if (token === state.token) setStatus("md2pdf", "Не удалось собрать PDF: " + humanError(err), "error");
    } finally {
      if (token === state.token) { state.busy = false; syncButtons(); }
    }
  });

  syncButtons();
  window.MdPdfImport = { loadImage: loadImage };
})();
