/* PDF-комбайн: вкладка «Страницы» — поворот, перестановка, удаление, диапазоны, разделение. */
"use strict";

const pagesState = { file: null, doc: null, list: [], nextId: 1, busy: false };
let pagesCache = new Map();

function formatSet(set) {
  return Array.from(set).sort((a, b) => a - b).join(", ");
}

function renderThumb(doc, src, rot, targetWidth) {
  return doc.getPage(src + 1).then((page) => {
    const rotAbs = ((((page.rotate || 0) + rot) % 360) + 360) % 360;
    const base = page.getViewport({ scale: 1, rotation: rotAbs });
    const scale = Math.min((targetWidth * 1.7) / base.width, 3);
    const viewport = page.getViewport({ scale: scale, rotation: rotAbs });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return page.render({ canvasContext: ctx, viewport: viewport, background: "#ffffff" }).promise.then(() => {
      const url = canvas.toDataURL("image/jpeg", 0.82);
      canvas.width = 0; canvas.height = 0;
      return url;
    });
  });
}

function updateTileThumb(p) {
  const grid = document.getElementById("pages-grid");
  if (!grid) return;
  const tile = grid.querySelector('.ptile[data-id="' + p.id + '"]');
  if (!tile || !p.thumb) return;
  const box = tile.querySelector(".pthumb");
  if (!box) return;
  let img = box.querySelector("img");
  if (!img) {
    img = document.createElement("img");
    img.draggable = false;
    const sp = box.querySelector(".pspin");
    if (sp) sp.remove();
    box.insertBefore(img, box.firstChild);
  }
  img.alt = "Страница " + (p.src + 1);
  img.src = p.thumb;
}

async function ensurePageThumb(p, doc) {
  const keyOf = () => p.src + ":" + p.rot;
  if (pagesCache.has(keyOf())) { p.thumb = pagesCache.get(keyOf()); updateTileThumb(p); return; }
  if (p.rendering) return;
  p.rendering = true;
  try {
    while (pagesState.doc === doc && !pagesCache.has(keyOf())) {
      const wantKey = keyOf();
      const wantRot = p.rot;
      const url = await renderThumb(doc, p.src, wantRot, 160);
      pagesCache.set(wantKey, url);
      if (pagesState.doc === doc && keyOf() === wantKey) { p.thumb = url; updateTileThumb(p); }
    }
  } catch (e) {
    /* миниатюра не критична для работы инструмента */
  } finally {
    p.rendering = false;
  }
}

function syncPagesButtons() {
  const s = pagesState;
  const loaded = !!(s.file && s.doc);
  const kept = s.list.filter((p) => !p.deleted).length;
  const dis = !loaded || s.busy;
  ["btn-pages-save", "btn-pages-split"].forEach((id) => { document.getElementById(id).disabled = dis || kept === 0; });
  ["btn-pages-rot-left", "btn-pages-rot-right", "btn-pages-reset", "btn-range-keep", "btn-range-extract"].forEach((id) => { document.getElementById(id).disabled = dis; });
  const grid = document.getElementById("pages-grid");
  grid.classList.toggle("is-busy", !!s.busy);
  grid.setAttribute("aria-busy", s.busy ? "true" : "false");
}

function renderPages(focus) {
  const s = pagesState;
  const grid = document.getElementById("pages-grid");
  grid.innerHTML = "";
  s.list.forEach((p, idx) => {
    const tile = document.createElement("div");
    tile.className = "ptile" + (p.deleted ? " is-deleted" : "");
    tile.dataset.id = String(p.id);
    const box = document.createElement("div");
    box.className = "pthumb";
    if (p.thumb) {
      const img = document.createElement("img");
      img.src = p.thumb; img.alt = "Страница " + (p.src + 1); img.draggable = false;
      box.append(img);
    } else {
      const sp = document.createElement("span");
      sp.className = "pspin"; sp.textContent = "…";
      box.append(sp);
    }
    const num = document.createElement("span");
    num.className = "pnum"; num.textContent = "#" + (idx + 1);
    box.append(num);
    const meta = document.createElement("div");
    meta.className = "pmeta";
    meta.textContent = "исх. " + (p.src + 1) + (p.rot ? " · поворот " + p.rot + "°" : "") + (p.deleted ? " · удалена" : "");
    const acts = document.createElement("div");
    acts.className = "pactions";
    const defs = [
      ["left", "←", "Сдвинуть влево", idx === 0 || p.deleted],
      ["right", "→", "Сдвинуть вправо", idx === s.list.length - 1 || p.deleted],
      ["rotl", "↺", "Повернуть на 90° против часовой", p.deleted],
      ["rotr", "↻", "Повернуть на 90° по часовой", p.deleted]
    ];
    defs.forEach(([act, txt, title, dis]) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "icon-btn";
      b.dataset.act = act; b.dataset.id = String(p.id);
      b.textContent = txt; b.title = title;
      b.setAttribute("aria-label", title + " — страница " + (idx + 1));
      b.disabled = !!dis;
      acts.append(b);
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn" + (p.deleted ? "" : " danger");
    del.dataset.act = p.deleted ? "restore" : "delete";
    del.dataset.id = String(p.id);
    del.textContent = p.deleted ? "↩" : "✕";
    del.title = p.deleted ? "Вернуть страницу" : "Удалить страницу";
    del.setAttribute("aria-label", del.title + " — страница " + (idx + 1));
    acts.append(del);
    tile.append(box, meta, acts);
    grid.append(tile);
  });
  syncPagesButtons();
  if (focus) {
    const tile = grid.querySelector('.ptile[data-id="' + focus.id + '"]');
    let el = tile ? tile.querySelector('button[data-act="' + focus.act + '"]') : null;
    if (el && el.disabled) el = null;
    if (!el && tile) el = tile.querySelector("button:not([disabled])");
    if (!el) el = grid.querySelector("button:not([disabled])");
    if (!el && s.file) el = document.getElementById("pages-range");
    if (el) el.focus();
  }
}

async function withPagesBusy(fn) {
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  s.busy = true;
  syncPagesButtons();
  try {
    await fn();
  } catch (err) {
    setStatus("pages", humanError(err), "error");
  } finally {
    s.busy = false;
    syncPagesButtons();
  }
}

async function exportPagesSnapshot(keep) {
  const ref = window.PDFLib;
  if (!ref || !ref.PDFDocument) throw new Error("Библиотека pdf-lib не загрузилась.");
  const srcDoc = await ref.PDFDocument.load(await pagesState.file.arrayBuffer());
  const out = await ref.PDFDocument.create();
  const copied = await out.copyPages(srcDoc, keep.map((k) => k.src));
  copied.forEach((pg, i) => {
    const rot = keep[i].rot || 0;
    if (rot) {
      const base = pg.getRotation().angle || 0;
      pg.setRotation(ref.degrees((((base + rot) % 360) + 360) % 360));
    }
    out.addPage(pg);
  });
  return await out.save();
}

function parseRange(text, max) {
  const value = String(text || "").trim();
  if (!value) throw new Error("Укажите страницы, например: 1-3, 5.");
  const parts = value.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error("Укажите страницы, например: 1-3, 5.");
  const out = new Set();
  for (const part of parts) {
    const m = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/) || part.match(/^(\d+)$/);
    if (!m) throw new Error("Не понимаю диапазон «" + part + "». Пример: 1-3, 5.");
    let a = parseInt(m[1], 10);
    let b = m[2] ? parseInt(m[2], 10) : a;
    if (a > b) { const t = a; a = b; b = t; }
    if (a < 1 || b > max) throw new Error("Страницы должны быть в диапазоне от 1 до " + max + ".");
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out;
}

async function loadPagesFile(file) {
  const s = pagesState;
  if (s.busy) { setStatus("pages", "Дождитесь завершения текущей операции.", "warn"); return; }
  if (!isPdfFile(file)) { setStatus("pages", "Это не PDF-файл. Выберите файл с расширением .pdf.", "error"); return; }
  const token = (s.token = (s.token || 0) + 1);
  const oldDoc = s.doc;
  s.doc = null; s.file = null; s.list = []; s.busy = false;
  pagesCache = new Map();
  hideResult($("#result-pages"));
  $("#pages-workspace").hidden = true;
  $("#pages-grid").innerHTML = "";
  if (oldDoc) { try { await oldDoc.destroy(); } catch (e) {} }
  setStatus("pages", "Открываю «" + file.name + "»…");
  try {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    if (token !== s.token) { try { await doc.destroy(); } catch (e) {} return; }
    s.doc = doc;
    s.file = file;
    s.list = [];
    for (let i = 0; i < doc.numPages; i++) {
      s.list.push({ id: i + 1, src: i, rot: 0, deleted: false, thumb: null, rendering: false });
    }
    s.nextId = doc.numPages + 1;
    $("#pages-range").value = "";
    $("#pages-workspace").hidden = false;
    renderPages();
    setStatus("pages", "Загружено: " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size) + ". Готовлю миниатюры…");
    for (let i = 0; i < s.list.length; i++) {
      if (s.doc !== doc) return;
      await ensurePageThumb(s.list[i], doc);
    }
    if (s.doc === doc) {
      setStatus("pages", "Готово: " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size) + ". Переставляйте, поворачивайте и удаляйте страницы, затем скачайте PDF.");
    }
  } catch (err) {
    if (token !== s.token) return;
    if (s.doc) { try { await s.doc.destroy(); } catch (e) {} }
    s.doc = null; s.file = null; s.list = [];
    $("#pages-workspace").hidden = true;
    setStatus("pages", "Не удалось открыть PDF: " + humanError(err), "error");
  }
}

function rotateAllPages(delta) {
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  let changed = 0;
  s.list.forEach((p) => {
    if (p.deleted) return;
    p.rot = (((p.rot + delta) % 360) + 360) % 360;
    changed++;
    p.thumb = pagesCache.get(p.src + ":" + p.rot) || null;
    ensurePageThumb(p, s.doc);
  });
  if (!changed) { setStatus("pages", "Нет страниц для поворота.", "warn"); return; }
  hideResult($("#result-pages"));
  renderPages();
  setStatus("pages", "Повёрнуто страниц: " + changed + " " + (delta > 0 ? "по часовой стрелке." : "против часовой стрелки."));
}

function resetPagesEdits() {
  const s = pagesState;
  if (s.busy || !s.doc) return;
  s.list.sort((a, b) => a.src - b.src);
  s.list.forEach((p) => {
    p.rot = 0; p.deleted = false;
    p.thumb = pagesCache.get(p.src + ":0") || null;
    ensurePageThumb(p, s.doc);
  });
  hideResult($("#result-pages"));
  renderPages();
  setStatus("pages", "Правки сброшены: исходный порядок, без поворотов и удалений.");
}

$("#pages-grid").addEventListener("click", (e) => {
  const btn = e.target.closest ? e.target.closest("button[data-act]") : null;
  if (!btn) return;
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  const id = Number(btn.dataset.id);
  const idx = s.list.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const p = s.list[idx];
  const act = btn.dataset.act;
  const focus = { id: id, act: act };
  if (act === "left" && idx > 0) {
    const t = s.list[idx - 1]; s.list[idx - 1] = s.list[idx]; s.list[idx] = t;
  } else if (act === "right" && idx < s.list.length - 1) {
    const t = s.list[idx + 1]; s.list[idx + 1] = s.list[idx]; s.list[idx] = t;
  } else if (act === "rotl" || act === "rotr") {
    p.rot = (((p.rot + (act === "rotl" ? -90 : 90)) % 360) + 360) % 360;
    p.thumb = pagesCache.get(p.src + ":" + p.rot) || null;
    ensurePageThumb(p, s.doc);
  } else if (act === "delete") {
    p.deleted = true; focus.act = "restore";
  } else if (act === "restore") {
    p.deleted = false; focus.act = "delete";
  } else {
    return;
  }
  hideResult($("#result-pages"));
  renderPages(focus);
});

$("#btn-pages-rot-left").addEventListener("click", () => rotateAllPages(-90));
$("#btn-pages-rot-right").addEventListener("click", () => rotateAllPages(90));
$("#btn-pages-reset").addEventListener("click", resetPagesEdits);

$("#btn-range-keep").addEventListener("click", () => {
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  let set;
  try { set = parseRange($("#pages-range").value, s.doc.numPages); }
  catch (err) { setStatus("pages", err.message, "error"); return; }
  s.list.forEach((p) => { p.deleted = !set.has(p.src + 1); });
  hideResult($("#result-pages"));
  renderPages();
  setStatus("pages", "Оставлено " + pagesWord(set.size) + " (исходные номера: " + formatSet(set) + "). Порядок страниц сохранён.");
});

$("#btn-range-extract").addEventListener("click", () => {
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  let set;
  try { set = parseRange($("#pages-range").value, s.doc.numPages); }
  catch (err) { setStatus("pages", err.message, "error"); return; }
  const keep = s.list.filter((p) => set.has(p.src + 1)).sort((a, b) => a.src - b.src).map((p) => ({ src: p.src, rot: p.rot }));
  if (!keep.length) { setStatus("pages", "В диапазоне нет страниц.", "error"); return; }
  withPagesBusy(async () => {
    setStatus("pages", "Извлекаю " + pagesWord(keep.length) + "…");
    const data = await exportPagesSnapshot(keep);
    const blob = new Blob([data], { type: "application/pdf" });
    const name = safeBase(s.file.name) + "-pages.pdf";
    showResult($("#result-pages"), { name: name, blob: blob, note: pagesWord(keep.length) + " · диапазон " + formatSet(set) });
    setStatus("pages", "Готово: " + name + " · " + pagesWord(keep.length) + " · " + fmtBytes(blob.size) + ".", "ok");
  });
});

$("#btn-pages-save").addEventListener("click", () => {
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  const keep = s.list.filter((p) => !p.deleted).map((p) => ({ src: p.src, rot: p.rot }));
  if (!keep.length) { setStatus("pages", "Не осталось ни одной страницы.", "error"); return; }
  withPagesBusy(async () => {
    setStatus("pages", "Собираю PDF: " + pagesWord(keep.length) + "…");
    const data = await exportPagesSnapshot(keep);
    const blob = new Blob([data], { type: "application/pdf" });
    const name = safeBase(s.file.name) + "-edited.pdf";
    showResult($("#result-pages"), { name: name, blob: blob, note: pagesWord(keep.length) });
    setStatus("pages", "Готово: " + name + " · " + pagesWord(keep.length) + " · " + fmtBytes(blob.size) + ".", "ok");
  });
});

$("#btn-pages-split").addEventListener("click", () => {
  const s = pagesState;
  if (s.busy || !s.file || !s.doc) return;
  const keep = s.list.filter((p) => !p.deleted).map((p) => ({ src: p.src, rot: p.rot }));
  if (!keep.length) { setStatus("pages", "Не осталось ни одной страницы.", "error"); return; }
  withPagesBusy(async () => {
    if (!window.JSZip) throw new Error("Библиотека JSZip не загрузилась.");
    const zip = new window.JSZip();
    const base = safeBase(s.file.name);
    const width = Math.max(2, String(keep.length).length);
    for (let i = 0; i < keep.length; i++) {
      setStatus("pages", "Готовлю отдельные PDF: " + (i + 1) + " из " + keep.length + "…");
      const data = await exportPagesSnapshot([keep[i]]);
      zip.file(base + "-" + String(i + 1).padStart(width, "0") + ".pdf", data);
      await tick();
    }
    setStatus("pages", "Собираю ZIP-архив…");
    const blob = await zip.generateAsync({ type: "blob" });
    const name = base + "-pages.zip";
    showResult($("#result-pages"), { name: name, blob: blob, note: keep.length + " PDF · " + pagesWord(keep.length) });
    setStatus("pages", "Готово: " + name + " · " + pagesWord(keep.length) + " · " + fmtBytes(blob.size) + ".", "ok");
  });
});

$("#pages-range").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("#btn-range-keep").click(); }
});

$("#file-pages").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (!files.length) return;
  loadPagesFile(files.find(isPdfFile) || files[0]);
});
bindDrop("dz-pages", (files) => loadPagesFile(files.find(isPdfFile) || files[0]));

syncPagesButtons();
