/* PDF-комбайн: «Сжать PDF» и «Извлечь текст». */
"use strict";

/* ===================== 5. Сжать PDF ===================== */

const compressState = { file: null, doc: null, busy: false, token: 0 };

function resetCompressUi() {
  document.getElementById("compress-workspace").hidden = true;
  document.getElementById("compress-info").textContent = "";
  hideResult(document.getElementById("result-compress"));
}

function syncCompressButtons() {
  const s = compressState;
  const ready = !!(s.file && s.doc) && !s.busy;
  document.getElementById("btn-compress").disabled = !ready;
  document.getElementById("compress-dpi").disabled = !ready;
  document.getElementById("compress-quality").disabled = !ready;
  document.getElementById("btn-compress-clear").disabled = s.busy;
}

async function openCompressFile(file) {
  const s = compressState;
  if (s.busy) { setStatus("compress", "Дождитесь завершения сжатия.", "warn"); return; }
  if (!isPdfFile(file)) { setStatus("compress", "Это не PDF-файл. Выберите файл с расширением .pdf.", "error"); return; }
  const token = ++s.token;
  const old = s.doc;
  s.doc = null; s.file = null;
  resetCompressUi();
  if (old) { try { await old.destroy(); } catch (e) {} }
  setStatus("compress", "Открываю «" + file.name + "»…");
  try {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (token !== s.token) { try { await doc.destroy(); } catch (e) {} return; }
    s.doc = doc; s.file = file;
    document.getElementById("compress-info").textContent = file.name + " · " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size);
    document.getElementById("compress-workspace").hidden = false;
    syncCompressButtons();
    setStatus("compress", "Файл готов: " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size) + ". Выберите разрешение и качество.");
  } catch (err) {
    if (token !== s.token) return;
    if (s.doc) { try { await s.doc.destroy(); } catch (e) {} }
    s.doc = null; s.file = null;
    resetCompressUi();
    setStatus("compress", "Не удалось открыть PDF: " + humanError(err), "error");
  }
}

$("#file-compress").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (files.length) openCompressFile(files[0]);
});
bindDrop("dz-compress", (files) => openCompressFile(files[0]));

$("#btn-compress-clear").addEventListener("click", () => {
  const s = compressState;
  if (s.busy) return;
  s.token++;
  const old = s.doc;
  s.doc = null; s.file = null;
  resetCompressUi();
  if (old) { try { old.destroy().catch(function () {}); } catch (e) {} }
  setStatus("compress", "");
});

const compQuality = document.getElementById("compress-quality");
const compQualityOut = document.getElementById("compress-quality-out");
function updateCompressQuality() {
  compQualityOut.textContent = Math.round(parseFloat(compQuality.value) * 100) + "%";
}
compQuality.addEventListener("input", updateCompressQuality);
updateCompressQuality();

$("#btn-compress").addEventListener("click", async () => {
  const s = compressState;
  if (s.busy || !s.file || !s.doc) return;
  const doc = s.doc;
  const file = s.file;
  const ref = window.PDFLib;
  if (!ref || !ref.PDFDocument) { setStatus("compress", "Библиотека pdf-lib не загрузилась.", "error"); return; }
  s.busy = true;
  syncCompressButtons();
  hideResult(document.getElementById("result-compress"));
  const dpi = parseInt(document.getElementById("compress-dpi").value, 10) || 150;
  const quality = parseFloat(compQuality.value) || 0.7;
  const base = safeBase(file.name);
  try {
    const out = await ref.PDFDocument.create();
    for (let n = 1; n <= doc.numPages; n++) {
      if (s.doc !== doc) throw new Error("Файл был заменён во время сжатия.");
      setStatus("compress", "Обрабатываю страницу " + n + " из " + doc.numPages + "…");
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      let scale = dpi / 72;
      const maxDim = 4000;
      const biggest = Math.max(vp1.width, vp1.height) * scale;
      if (biggest > maxDim) scale *= maxDim / biggest;
      const viewport = page.getViewport({ scale: scale });
      const pageW = vp1.width, pageH = vp1.height;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;
      const jpg = await canvasToBlob(canvas, "image/jpeg", quality);
      canvas.width = 0; canvas.height = 0;
      const img = await out.embedJpg(await jpg.arrayBuffer());
      const pg = out.addPage([pageW, pageH]);
      pg.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
      await tick();
    }
    setStatus("compress", "Сохраняю PDF…");
    const data = await out.save();
    const blob = new Blob([data], { type: "application/pdf" });
    const name = base + "-compressed.pdf";
    const warn = blob.size >= file.size;
    const pct = Math.round((1 - blob.size / file.size) * 100);
    showResult(document.getElementById("result-compress"), {
      name: name, blob: blob, warn: warn,
      note: fmtBytes(file.size) + " → " + fmtBytes(blob.size) + (warn ? " (не меньше исходного)" : " (−" + pct + "%)")
    });
    if (warn) {
      setStatus("compress", "Результат не меньше исходного файла — лучше оставить оригинал: он уже хорошо сжат (или это текстовый PDF).", "warn");
    } else {
      setStatus("compress", "Готово: " + fmtBytes(file.size) + " → " + fmtBytes(blob.size) + " (−" + pct + "%). Текст в новом файле растровый.", "ok");
    }
  } catch (err) {
    setStatus("compress", humanError(err), "error");
  } finally {
    s.busy = false;
    syncCompressButtons();
  }
});

/* ===================== 6. Извлечь текст ===================== */

const textState = { file: null, doc: null, busy: false, token: 0 };

function resetTextUi() {
  document.getElementById("text-workspace").hidden = true;
  document.getElementById("text-info").textContent = "";
  document.getElementById("text-out").value = "";
}

function syncTextButtons() {
  const s = textState;
  const ready = !!(s.file && s.doc) && !s.busy;
  document.getElementById("btn-text-extract").disabled = !ready;
  ["btn-text-copy", "btn-text-download", "btn-text-clear"].forEach((id) => { document.getElementById(id).disabled = s.busy; });
}

async function openTextFile(file) {
  const s = textState;
  if (s.busy) { setStatus("text", "Дождитесь завершения извлечения текста.", "warn"); return; }
  if (!isPdfFile(file)) { setStatus("text", "Это не PDF-файл. Выберите файл с расширением .pdf.", "error"); return; }
  const token = ++s.token;
  const old = s.doc;
  s.doc = null; s.file = null;
  resetTextUi();
  if (old) { try { await old.destroy(); } catch (e) {} }
  setStatus("text", "Открываю «" + file.name + "»…");
  try {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (token !== s.token) { try { await doc.destroy(); } catch (e) {} return; }
    s.doc = doc; s.file = file;
    document.getElementById("text-info").textContent = file.name + " · " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size);
    document.getElementById("text-workspace").hidden = false;
    syncTextButtons();
    setStatus("text", "Файл готов: " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size) + ". Нажмите «Извлечь текст».");
  } catch (err) {
    if (token !== s.token) return;
    if (s.doc) { try { await s.doc.destroy(); } catch (e) {} }
    s.doc = null; s.file = null;
    resetTextUi();
    setStatus("text", "Не удалось открыть PDF: " + humanError(err), "error");
  }
}

$("#file-text").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (files.length) openTextFile(files[0]);
});
bindDrop("dz-text", (files) => openTextFile(files[0]));

$("#btn-text-clear").addEventListener("click", () => {
  const s = textState;
  if (s.busy) return;
  s.token++;
  const old = s.doc;
  s.doc = null; s.file = null;
  resetTextUi();
  if (old) { try { old.destroy().catch(function () {}); } catch (e) {} }
  setStatus("text", "");
});

$("#btn-text-extract").addEventListener("click", async () => {
  const s = textState;
  if (s.busy || !s.file || !s.doc) return;
  const doc = s.doc;
  const ta = document.getElementById("text-out");
  s.busy = true;
  syncTextButtons();
  ta.value = "";
  setStatus("text", "Извлекаю текст…");
  try {
    const parts = [];
    let total = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      if (s.doc !== doc) throw new Error("Файл был заменён во время извлечения.");
      setStatus("text", "Читаю страницу " + n + " из " + doc.numPages + "…");
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let line = "";
      const lines = [];
      for (const it of tc.items) {
        if (typeof it.str !== "string") continue;
        line += it.str;
        if (it.hasEOL) { lines.push(line); line = ""; }
      }
      if (line) lines.push(line);
      const text = lines.join("\n").replace(/[ \t]+\n/g, "\n").trim();
      if (text) total += text.length;
      parts.push({ n: n, text: text });
      await tick();
    }
    const out = total === 0 ? "" : parts.map((p) => (parts.length > 1 ? "--- Страница " + p.n + " ---\n" : "") + (p.text || "")).join("\n\n");
    if (s.doc !== doc) return;
    ta.value = out;
    if (total === 0) {
      setStatus("text", "Текст не найден: похоже, PDF состоит из изображений (скан). Для таких файлов нужен OCR.", "warn");
    } else {
      setStatus("text", "Готово: " + total + " символов, " + pagesWord(doc.numPages) + ". Текст можно отредактировать, скопировать или скачать как .txt.", "ok");
    }
  } catch (err) {
    setStatus("text", humanError(err), "error");
  } finally {
    s.busy = false;
    syncTextButtons();
  }
});

$("#btn-text-copy").addEventListener("click", async () => {
  const ta = document.getElementById("text-out");
  if (!ta.value) { setStatus("text", "Сначала извлеките текст.", "warn"); return; }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(ta.value);
      setStatus("text", "Текст скопирован в буфер обмена.", "ok");
      return;
    }
    throw new Error("clipboard unavailable");
  } catch (e) {
    try {
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      setStatus("text", ok ? "Текст скопирован в буфер обмена." : "Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", ok ? "ok" : "warn");
    } catch (e2) {
      setStatus("text", "Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", "warn");
    }
  }
});

$("#btn-text-download").addEventListener("click", () => {
  const s = textState;
  if (!s.file) return;
  const ta = document.getElementById("text-out");
  if (!ta.value) { setStatus("text", "Сначала извлеките текст.", "warn"); return; }
  const blob = new Blob([ta.value], { type: "text/plain;charset=utf-8" });
  const name = safeBase(s.file.name) + ".txt";
  saveBlob(blob, name);
  setStatus("text", "Файл " + name + " · " + fmtBytes(blob.size) + " отправлен в загрузки браузера.", "ok");
});

syncCompressButtons();
syncTextButtons();
