/* PDF-комбайн: общие помощники, вкладки, объединение PDF. */
"use strict";

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fmtBytes(n) {
  if (n < 1024) return n + " Б";
  if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0).replace(".", ",") + " КБ";
  return (n / 1048576).toFixed(n < 10485760 ? 2 : 1).replace(".", ",") + " МБ";
}

function plural(n, one, few, many) {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

function pagesWord(n) { return n + " " + plural(n, "страница", "страницы", "страниц"); }
function filesWord(n) { return n + " " + plural(n, "файл", "файла", "файлов"); }

function safeBase(name) {
  return String(name || "").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "_").trim() || "file";
}

function isPdfFile(f) {
  return !!f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
}

function isImageFile(f) {
  return !!f && ((f.type && f.type.indexOf("image/") === 0) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name || ""));
}

function humanError(err) {
  const name = (err && err.name) || "";
  const msg = String((err && err.message) || err || "");
  if (name === "PasswordException" || /password|encrypt/i.test(msg)) return "PDF защищён паролем — снимите защиту и попробуйте снова.";
  if (name === "InvalidPDFException" || /No PDF header|Failed to parse|Invalid PDF|not a PDF/i.test(msg)) return "Не удалось прочитать PDF: файл повреждён или не является PDF.";
  if (name === "TimeoutException") return "Операция заняла слишком много времени.";
  if (/out of memory|allocation/i.test(msg)) return "Не хватило памяти — попробуйте файл меньшего размера или меньшее разрешение.";
  return msg || "Неизвестная ошибка.";
}

function setStatus(kind, text, cls) {
  const el = document.getElementById("status-" + kind);
  if (!el) return;
  el.textContent = text || "";
  el.className = "status" + (cls ? " " + cls : "");
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Браузер не смог закодировать изображение (возможно, не хватило памяти)."));
    }, type, quality);
  });
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* ---------- Карточки результата ---------- */

const resultUrls = new WeakMap();

function hideResult(container) {
  const prev = resultUrls.get(container);
  if (prev) { URL.revokeObjectURL(prev); resultUrls.delete(container); }
  container.hidden = true;
  container.innerHTML = "";
}

function showResult(container, info) {
  const prev = resultUrls.get(container);
  if (prev) URL.revokeObjectURL(prev);
  const url = URL.createObjectURL(info.blob);
  resultUrls.set(container, url);
  container.innerHTML = "";
  const card = document.createElement("div");
  card.className = "result-card" + (info.warn ? " warn" : "");
  const meta = document.createElement("div");
  meta.className = "result-meta";
  const b = document.createElement("b");
  b.textContent = info.name;
  const span = document.createElement("span");
  span.textContent = fmtBytes(info.blob.size) + (info.note ? " · " + info.note : "");
  meta.append(b, span);
  const a = document.createElement("a");
  a.className = "btn primary";
  a.href = url; a.download = info.name; a.textContent = "Скачать";
  card.append(meta, a);
  container.append(card);
  container.hidden = false;
}

/* ---------- PDF.js (загружается лениво, worker — локальный) ---------- */

let pdfjsPromise = null;
function loadPdfJs() {
  if (!pdfjsPromise) {
    const moduleUrl = new URL("vendor/pdf.min.mjs", location.href).href;
    pdfjsPromise = import(moduleUrl).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", location.href).href;
      return lib;
    }).catch((err) => { pdfjsPromise = null; throw err; });
  }
  return pdfjsPromise;
}

/* ---------- Вкладки ---------- */

const TAB_NAMES = ["merge", "pages", "img2pdf", "pdf2img", "compress", "text", "pdf2md", "md2pdf"];

function activateTab(name, remember) {
  if (TAB_NAMES.indexOf(name) === -1) name = "merge";
  $$(".tab").forEach((b) => {
    const on = b.dataset.tab === name;
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  $$(".panel").forEach((p) => { p.hidden = p.dataset.panel !== name; });
  if (remember) {
    try { history.replaceState(null, "", "#" + name); } catch (e) { location.hash = name; }
  }
}

$$(".tab").forEach((b) => b.addEventListener("click", () => activateTab(b.dataset.tab, true)));
$(".tabs").addEventListener("keydown", (e) => {
  const cur = e.target.closest ? e.target.closest(".tab") : null;
  if (!cur) return;
  const i = TAB_NAMES.indexOf(cur.dataset.tab);
  let ni = -1;
  if (e.key === "ArrowRight") ni = (i + 1) % TAB_NAMES.length;
  else if (e.key === "ArrowLeft") ni = (i - 1 + TAB_NAMES.length) % TAB_NAMES.length;
  else if (e.key === "Home") ni = 0;
  else if (e.key === "End") ni = TAB_NAMES.length - 1;
  if (ni >= 0) {
    e.preventDefault();
    activateTab(TAB_NAMES[ni], true);
    const el = document.getElementById("tab-" + TAB_NAMES[ni]);
    if (el) el.focus();
  }
});
window.addEventListener("hashchange", () => activateTab((location.hash || "").replace(/^#/, ""), false));
activateTab((location.hash || "").replace(/^#/, ""), false);

/* ---------- Drag & drop ---------- */

function bindDrop(zoneId, onFiles) {
  const zone = document.getElementById(zoneId);
  if (!zone) return;
  zone.addEventListener("dragenter", (e) => {
    e.preventDefault(); e.stopPropagation(); zone.classList.add("is-drag");
  });
  zone.addEventListener("dragover", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    zone.classList.add("is-drag");
  });
  zone.addEventListener("dragleave", (e) => {
    if (!zone.contains(e.relatedTarget)) zone.classList.remove("is-drag");
  });
  zone.addEventListener("drop", (e) => {
    e.preventDefault(); e.stopPropagation(); zone.classList.remove("is-drag");
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length) onFiles(files);
  });
}
["dragover", "drop"].forEach((ev) => window.addEventListener(ev, (e) => {
  const z = e.target && e.target.closest ? e.target.closest(".dropzone") : null;
  if (!z) e.preventDefault();
}));

/* ---------- 1. Объединение PDF ---------- */

const mergeState = { files: [] };

function mergeTotal() {
  return mergeState.files.reduce((sum, f) => sum + f.size, 0);
}

function renderMerge(focus) {
  const ul = $("#list-merge");
  ul.innerHTML = "";
  mergeState.files.forEach((f, i) => {
    const li = document.createElement("li");
    li.className = "file-item";
    const ic = document.createElement("span");
    ic.className = "ficon"; ic.setAttribute("aria-hidden", "true"); ic.textContent = "📄";
    const meta = document.createElement("span");
    meta.className = "fmeta";
    const nm = document.createElement("span");
    nm.className = "fname"; nm.textContent = f.name; nm.title = f.name;
    const sz = document.createElement("span");
    sz.className = "fsize"; sz.textContent = fmtBytes(f.size);
    meta.append(nm, sz);
    const btns = document.createElement("span");
    btns.className = "fbtns";
    const defs = [
      ["up", "↑", "Выше", i === 0],
      ["down", "↓", "Ниже", i === mergeState.files.length - 1],
      ["remove", "✕", "Убрать из списка", false]
    ];
    defs.forEach(([act, txt, title, dis]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon-btn" + (act === "remove" ? " danger" : "");
      b.dataset.act = act; b.dataset.i = String(i);
      b.textContent = txt; b.title = title;
      b.setAttribute("aria-label", title + ": " + f.name);
      b.disabled = dis;
      btns.append(b);
    });
    li.append(ic, meta, btns);
    ul.append(li);
  });
  const n = mergeState.files.length;
  $("#btn-merge").disabled = n < 2;
  $("#btn-merge-clear").disabled = n === 0;
  if (focus) {
    const same = ul.querySelector('button[data-i="' + focus.i + '"][data-act="' + focus.act + '"]');
    const target = (same && !same.disabled) ? same : ul.querySelector('button[data-act="remove"]:not([disabled])');
    if (target) target.focus();
  }
}

function mergeStatus() {
  const n = mergeState.files.length;
  if (!n) { setStatus("merge", ""); return; }
  setStatus("merge", "Выбрано: " + filesWord(n) + " · " + fmtBytes(mergeTotal()) + ". Порядок объединения можно менять кнопками ↑ и ↓.");
}

function addMergeFiles(files) {
  const pdfs = files.filter(isPdfFile);
  const skipped = files.length - pdfs.length;
  if (!pdfs.length) {
    setStatus("merge", "Нужны PDF-файлы (.pdf) — выбранные файлы не подходят.", "error");
    return;
  }
  mergeState.files.push.apply(mergeState.files, pdfs);
  hideResult($("#result-merge"));
  renderMerge();
  mergeStatus();
  if (skipped) {
    setStatus("merge", "Выбрано: " + filesWord(mergeState.files.length) + " · " + fmtBytes(mergeTotal()) + ". Пропущено неподходящих файлов: " + skipped + ".", "warn");
  }
}

$("#file-merge").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (files.length) addMergeFiles(files);
});
bindDrop("dz-merge", addMergeFiles);

$("#list-merge").addEventListener("click", (e) => {
  const b = e.target.closest ? e.target.closest("button[data-act]") : null;
  if (!b) return;
  const i = Number(b.dataset.i);
  const act = b.dataset.act;
  const files = mergeState.files;
  if (!(i >= 0 && i < files.length)) return;
  if (act === "remove") files.splice(i, 1);
  else if (act === "up" && i > 0) { const t = files[i - 1]; files[i - 1] = files[i]; files[i] = t; }
  else if (act === "down" && i < files.length - 1) { const t = files[i + 1]; files[i + 1] = files[i]; files[i] = t; }
  else return;
  hideResult($("#result-merge"));
  const ni = act === "up" ? i - 1 : act === "down" ? i + 1 : Math.min(i, files.length - 1);
  if (files.length) renderMerge({ i: ni, act: act });
  else renderMerge();
  mergeStatus();
});

$("#btn-merge-clear").addEventListener("click", () => {
  mergeState.files = [];
  hideResult($("#result-merge"));
  renderMerge();
  mergeStatus();
});

$("#btn-merge").addEventListener("click", async () => {
  const btn = $("#btn-merge");
  const files = mergeState.files.slice();
  if (files.length < 2 || btn.disabled) return;
  btn.disabled = true;
  hideResult($("#result-merge"));
  try {
    const PDFDocument = window.PDFLib && window.PDFLib.PDFDocument;
    if (!PDFDocument) throw new Error("Библиотека pdf-lib не загрузилась.");
    const out = await PDFDocument.create();
    let totalPages = 0;
    for (let i = 0; i < files.length; i++) {
      setStatus("merge", "Обрабатываю файл " + (i + 1) + " из " + files.length + ": " + files[i].name + "…");
      const doc = await PDFDocument.load(await files[i].arrayBuffer());
      const pages = await out.copyPages(doc, doc.getPageIndices());
      pages.forEach((p) => out.addPage(p));
      totalPages += pages.length;
      await tick();
    }
    const data = await out.save();
    const blob = new Blob([data], { type: "application/pdf" });
    const name = "merged.pdf";
    showResult($("#result-merge"), { name: name, blob: blob, note: pagesWord(totalPages) + " · из " + filesWord(files.length) });
    setStatus("merge", "Готово: " + name + " · " + pagesWord(totalPages) + " · " + fmtBytes(blob.size) + ".", "ok");
  } catch (err) {
    setStatus("merge", humanError(err), "error");
  } finally {
    btn.disabled = mergeState.files.length < 2;
  }
});
