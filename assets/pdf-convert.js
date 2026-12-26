/* PDF-комбайн: «Картинки → PDF» и «PDF → картинки». */
"use strict";

/* ===================== 3. Картинки → PDF ===================== */

const img2pdfState = { items: [], nextId: 1, busy: false };

function syncImg2PdfButtons() {
  const dis = img2pdfState.items.length === 0 || img2pdfState.busy;
  document.getElementById("btn-img2pdf").disabled = dis;
  document.getElementById("btn-img2pdf-clear").disabled = dis;
}

function img2pdfStatus() {
  const items = img2pdfState.items;
  if (!items.length) { setStatus("img2pdf", ""); return; }
  const total = items.reduce((a, it) => a + it.file.size, 0);
  setStatus("img2pdf", "Изображений: " + items.length + " · " + fmtBytes(total) + ". Порядок страниц можно менять кнопками ↑ и ↓.");
}

function renderImg2PdfList(focus) {
  const ul = document.getElementById("list-img2pdf");
  ul.innerHTML = "";
  const items = img2pdfState.items;
  items.forEach((it, i) => {
    const li = document.createElement("li");
    li.className = "file-item";
    const ic = document.createElement("span");
    ic.className = "ficon";
    const im = document.createElement("img");
    im.src = it.url; im.alt = ""; im.loading = "lazy";
    ic.append(im);
    const meta = document.createElement("span");
    meta.className = "fmeta";
    const nm = document.createElement("span");
    nm.className = "fname"; nm.textContent = it.file.name; nm.title = it.file.name;
    const sz = document.createElement("span");
    sz.className = "fsize"; sz.textContent = fmtBytes(it.file.size);
    meta.append(nm, sz);
    const btns = document.createElement("span");
    btns.className = "fbtns";
    const defs = [
      ["up", "↑", "Выше", i === 0],
      ["down", "↓", "Ниже", i === items.length - 1],
      ["remove", "✕", "Убрать из списка", false]
    ];
    defs.forEach(([act, txt, title, dis]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon-btn" + (act === "remove" ? " danger" : "");
      b.dataset.act = act; b.dataset.id = String(it.id);
      b.textContent = txt; b.title = title;
      b.setAttribute("aria-label", title + ": " + it.file.name);
      b.disabled = dis;
      btns.append(b);
    });
    li.append(ic, meta, btns);
    ul.append(li);
  });
  syncImg2PdfButtons();
  if (focus && focus.id != null) {
    const same = ul.querySelector('button[data-id="' + focus.id + '"][data-act="' + focus.act + '"]');
    let target = same && !same.disabled ? same : null;
    if (!target) {
      const li = Array.from(ul.children).find((x) => x.querySelector('button[data-id="' + focus.id + '"]'));
      if (li) target = li.querySelector("button:not([disabled])");
    }
    if (!target) target = ul.querySelector('button[data-act="remove"]:not([disabled])');
    if (target) target.focus();
  }
}

function addImg2PdfFiles(files) {
  const imgs = files.filter(isImageFile);
  const skipped = files.length - imgs.length;
  if (!imgs.length) {
    setStatus("img2pdf", "Нужны изображения: PNG, JPEG, WebP, GIF или BMP.", "error");
    return;
  }
  const s = img2pdfState;
  imgs.forEach((f) => { s.items.push({ id: s.nextId++, file: f, url: URL.createObjectURL(f) }); });
  hideResult(document.getElementById("result-img2pdf"));
  renderImg2PdfList();
  img2pdfStatus();
  if (skipped) {
    const total = s.items.reduce((a, it) => a + it.file.size, 0);
    setStatus("img2pdf", "Изображений: " + s.items.length + " · " + fmtBytes(total) + ". Пропущено неподходящих файлов: " + skipped + ".", "warn");
  }
}

$("#file-img2pdf").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (files.length) addImg2PdfFiles(files);
});
bindDrop("dz-img2pdf", addImg2PdfFiles);

$("#list-img2pdf").addEventListener("click", (e) => {
  const b = e.target.closest ? e.target.closest("button[data-act]") : null;
  if (!b) return;
  const s = img2pdfState;
  if (s.busy) return;
  const id = Number(b.dataset.id);
  const i = s.items.findIndex((it) => it.id === id);
  if (i < 0) return;
  const act = b.dataset.act;
  if (act === "remove") {
    URL.revokeObjectURL(s.items[i].url);
    s.items.splice(i, 1);
  } else if (act === "up" && i > 0) {
    const t = s.items[i - 1]; s.items[i - 1] = s.items[i]; s.items[i] = t;
  } else if (act === "down" && i < s.items.length - 1) {
    const t = s.items[i + 1]; s.items[i + 1] = s.items[i]; s.items[i] = t;
  } else {
    return;
  }
  hideResult(document.getElementById("result-img2pdf"));
  const ni = act === "up" ? i - 1 : act === "down" ? i + 1 : Math.min(i, s.items.length - 1);
  renderImg2PdfList(s.items.length ? { id: s.items[ni].id, act: act } : null);
  img2pdfStatus();
});

$("#btn-img2pdf-clear").addEventListener("click", () => {
  const s = img2pdfState;
  if (s.busy) return;
  s.items.forEach((it) => URL.revokeObjectURL(it.url));
  s.items = [];
  hideResult(document.getElementById("result-img2pdf"));
  renderImg2PdfList();
  img2pdfStatus();
});

async function decodeImageFile(file) {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { /* запасной путь */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

async function embedImageForPdf(pdf, file) {
  const type = String(file.type || "").toLowerCase();
  if (type === "image/png" || /\.png$/i.test(file.name || "")) {
    try {
      const png = await pdf.embedPng(await file.arrayBuffer());
      return { img: png, width: png.width, height: png.height };
    } catch (e) { /* попробуем перекодировать через canvas */ }
  }
  const source = await decodeImageFile(file);
  const w = source.width || source.naturalWidth || 0;
  const h = source.height || source.naturalHeight || 0;
  if (!w || !h) throw new Error("Не удалось прочитать изображение «" + file.name + "».");
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  if (source.close) source.close();
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
  canvas.width = 0; canvas.height = 0;
  const img = await pdf.embedJpg(await blob.arrayBuffer());
  return { img: img, width: w, height: h };
}

async function buildImg2PdfBlob(items, sizeMode, marginMm) {
  const ref = window.PDFLib;
  if (!ref || !ref.PDFDocument) throw new Error("Библиотека pdf-lib не загрузилась.");
  const out = await ref.PDFDocument.create();
  const margin = Math.max(0, Number(marginMm) || 0) * 72 / 25.4;
  const A4 = [595.28, 841.89];
  for (let i = 0; i < items.length; i++) {
    setStatus("img2pdf", "Обрабатываю изображение " + (i + 1) + " из " + items.length + ": " + items[i].file.name + "…");
    const emb = await embedImageForPdf(out, items[i].file);
    const iw = emb.width, ih = emb.height;
    let pageW, pageH, x, y, dw, dh;
    if (sizeMode === "fit") {
      dw = iw * 0.75; dh = ih * 0.75;
      pageW = dw + margin * 2; pageH = dh + margin * 2;
      x = margin; y = margin;
    } else {
      const dims = sizeMode === "a4l" ? [A4[1], A4[0]] : A4;
      pageW = dims[0]; pageH = dims[1];
      const availW = Math.max(1, pageW - margin * 2), availH = Math.max(1, pageH - margin * 2);
      const natW = iw * 0.75, natH = ih * 0.75;
      const sc = Math.min(availW / natW, availH / natH, 1);
      dw = natW * sc; dh = natH * sc;
      x = (pageW - dw) / 2; y = (pageH - dh) / 2;
    }
    const page = out.addPage([pageW, pageH]);
    page.drawImage(emb.img, { x: x, y: y, width: dw, height: dh });
    await tick();
  }
  const data = await out.save();
  return new Blob([data], { type: "application/pdf" });
}

$("#btn-img2pdf").addEventListener("click", async () => {
  const s = img2pdfState;
  if (s.busy || !s.items.length) return;
  s.busy = true;
  syncImg2PdfButtons();
  hideResult(document.getElementById("result-img2pdf"));
  try {
    const blob = await buildImg2PdfBlob(s.items.slice(), document.getElementById("img2pdf-size").value, document.getElementById("img2pdf-margin").value);
    const name = "images.pdf";
    showResult(document.getElementById("result-img2pdf"), { name: name, blob: blob, note: pagesWord(s.items.length) });
    setStatus("img2pdf", "Готово: " + name + " · " + pagesWord(s.items.length) + " · " + fmtBytes(blob.size) + ".", "ok");
  } catch (err) {
    setStatus("img2pdf", humanError(err), "error");
  } finally {
    s.busy = false;
    syncImg2PdfButtons();
  }
});

/* ===================== 4. PDF → картинки ===================== */

const pdf2imgState = { file: null, doc: null, items: [], busy: false, token: 0 };

function clearPdf2ImgResults() {
  const s = pdf2imgState;
  s.items.forEach((it) => URL.revokeObjectURL(it.url));
  s.items = [];
  document.getElementById("pdf2img-results").innerHTML = "";
  document.getElementById("btn-pdf2img-zip").hidden = true;
  hideResult(document.getElementById("result-pdf2img"));
}

function resetPdf2ImgUi() {
  clearPdf2ImgResults();
  document.getElementById("pdf2img-workspace").hidden = true;
  document.getElementById("pdf2img-info").textContent = "";
}

function syncPdf2ImgButtons() {
  const s = pdf2imgState;
  const ready = !!(s.file && s.doc) && !s.busy;
  document.getElementById("btn-pdf2img").disabled = !ready;
  document.getElementById("btn-pdf2img-clear").disabled = s.busy;
  document.getElementById("btn-pdf2img-zip").disabled = s.busy || !s.items.length;
  document.getElementById("pdf2img-format").disabled = s.busy;
  document.getElementById("pdf2img-dpi").disabled = s.busy;
}

function appendPdf2ImgTile(item) {
  const cont = document.getElementById("pdf2img-results");
  const tile = document.createElement("div");
  tile.className = "thumb-tile";
  const aImg = document.createElement("a");
  aImg.className = "timg"; aImg.href = item.url; aImg.target = "_blank"; aImg.rel = "noopener"; aImg.title = "Открыть в новой вкладке";
  const img = document.createElement("img");
  img.src = item.url; img.alt = "Страница " + item.page; img.loading = "lazy";
  aImg.append(img);
  const nm = document.createElement("div");
  nm.className = "tname"; nm.textContent = item.name;
  const meta = document.createElement("div");
  meta.className = "tmeta"; meta.textContent = item.w + "×" + item.h + " px · " + fmtBytes(item.blob.size);
  const aDl = document.createElement("a");
  aDl.className = "btn small"; aDl.href = item.url; aDl.download = item.name; aDl.textContent = "Скачать";
  tile.append(aImg, nm, meta, aDl);
  cont.append(tile);
}

async function openPdf2ImgFile(file) {
  const s = pdf2imgState;
  if (s.busy) { setStatus("pdf2img", "Дождитесь завершения конвертации.", "warn"); return; }
  if (!isPdfFile(file)) { setStatus("pdf2img", "Это не PDF-файл. Выберите файл с расширением .pdf.", "error"); return; }
  const token = ++s.token;
  const old = s.doc;
  s.doc = null; s.file = null;
  resetPdf2ImgUi();
  if (old) { try { await old.destroy(); } catch (e) {} }
  setStatus("pdf2img", "Открываю «" + file.name + "»…");
  try {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (token !== s.token) { try { await doc.destroy(); } catch (e) {} return; }
    s.doc = doc; s.file = file;
    document.getElementById("pdf2img-info").textContent = file.name + " · " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size);
    document.getElementById("pdf2img-workspace").hidden = false;
    syncPdf2ImgButtons();
    setStatus("pdf2img", "Файл готов: " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size) + ". Выберите формат и разрешение.");
  } catch (err) {
    if (token !== s.token) return;
    if (s.doc) { try { await s.doc.destroy(); } catch (e) {} }
    s.doc = null; s.file = null;
    resetPdf2ImgUi();
    setStatus("pdf2img", "Не удалось открыть PDF: " + humanError(err), "error");
  }
}

$("#file-pdf2img").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (files.length) openPdf2ImgFile(files[0]);
});
bindDrop("dz-pdf2img", (files) => openPdf2ImgFile(files[0]));

$("#btn-pdf2img-clear").addEventListener("click", () => {
  const s = pdf2imgState;
  if (s.busy) return;
  s.token++;
  const old = s.doc;
  s.doc = null; s.file = null;
  resetPdf2ImgUi();
  if (old) { try { old.destroy().catch(function () {}); } catch (e) {} }
  setStatus("pdf2img", "");
});

$("#btn-pdf2img").addEventListener("click", async () => {
  const s = pdf2imgState;
  if (s.busy || !s.file || !s.doc) return;
  const doc = s.doc;
  const base = safeBase(s.file.name);
  s.busy = true;
  clearPdf2ImgResults();
  syncPdf2ImgButtons();
  const fmt = document.getElementById("pdf2img-format").value === "jpeg" ? "jpeg" : "png";
  const mime = fmt === "jpeg" ? "image/jpeg" : "image/png";
  const ext = fmt === "jpeg" ? "jpg" : "png";
  const dpi = parseInt(document.getElementById("pdf2img-dpi").value, 10) || 150;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      if (s.doc !== doc) throw new Error("Файл был заменён во время конвертации.");
      setStatus("pdf2img", "Рендерю страницу " + n + " из " + doc.numPages + "…");
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      let scale = dpi / 72;
      const maxDim = 6000;
      const biggest = Math.max(vp1.width, vp1.height) * scale;
      if (biggest > maxDim) scale *= maxDim / biggest;
      const viewport = page.getViewport({ scale: scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;
      const blob = await canvasToBlob(canvas, mime, 0.92);
      const item = {
        name: base + "-p" + String(n).padStart(String(doc.numPages).length, "0") + "." + ext,
        blob: blob, url: URL.createObjectURL(blob), page: n, w: canvas.width, h: canvas.height
      };
      canvas.width = 0; canvas.height = 0;
      s.items.push(item);
      appendPdf2ImgTile(item);
      await tick();
    }
    setStatus("pdf2img", "Готово: " + filesWord(s.items.length) + " (" + fmt.toUpperCase() + ", " + dpi + " dpi). Скачивайте по одной или всё ZIP-архивом.", "ok");
  } catch (err) {
    setStatus("pdf2img", humanError(err), "error");
  } finally {
    document.getElementById("btn-pdf2img-zip").hidden = s.items.length === 0;
    s.busy = false;
    syncPdf2ImgButtons();
  }
});

$("#btn-pdf2img-zip").addEventListener("click", async () => {
  const s = pdf2imgState;
  if (s.busy || !s.items.length || !s.file) return;
  if (!window.JSZip) { setStatus("pdf2img", "Библиотека JSZip не загрузилась.", "error"); return; }
  s.busy = true;
  syncPdf2ImgButtons();
  try {
    const zip = new window.JSZip();
    s.items.forEach((it) => zip.file(it.name, it.blob));
    const blob = await zip.generateAsync({ type: "blob" }, (meta) => {
      setStatus("pdf2img", "Собираю ZIP-архив… " + Math.round(meta.percent) + "%");
    });
    const name = safeBase(s.file.name) + "-images.zip";
    showResult(document.getElementById("result-pdf2img"), { name: name, blob: blob, note: filesWord(s.items.length) });
    setStatus("pdf2img", "Готово: " + name + " · " + filesWord(s.items.length) + " · " + fmtBytes(blob.size) + ".", "ok");
  } catch (err) {
    setStatus("pdf2img", humanError(err), "error");
  } finally {
    s.busy = false;
    syncPdf2ImgButtons();
  }
});

syncPdf2ImgButtons();
