/* Документы Microsoft Office — интерфейс: открытие .docx/.xlsx/.pptx,
   отрисовка, правка текста и ячеек, примеры, скачивание. */
(function () {
  "use strict";
  var O = window.OfficeOoxml;
  var Docx = window.OfficeDocx;
  var Xlsx = window.OfficeXlsx;
  var Pptx = window.OfficePptx;
  var Samples = window.OfficeSamples;
  var $ = function (id) { return document.getElementById(id); };
  var MAX_FILE = 40 * 1024 * 1024;
  var OLD_FORMAT = { doc: "docx", xls: "xlsx", ppt: "pptx" };
  var LABELS = { docx: "DOCX", xlsx: "XLSX", pptx: "PPTX" };

  var state = {
    doc: null, kind: null, name: "", base: "", size: 0,
    sheetIndex: 0, slideIndex: 0, selectedRef: "A1",
    blobUrls: [], busy: false, saving: false, fitRaf: 0
  };

  /* ---------- вспомогательное ---------- */
  function extOf(name) {
    var s = String(name || ""), d = s.lastIndexOf(".");
    return d > 0 ? s.slice(d + 1).toLowerCase() : "";
  }
  function baseName(name) {
    var s = String(name || "документ"), d = s.lastIndexOf(".");
    return (d > 0 ? s.slice(0, d) : s) || "документ";
  }
  function setStatus(text, kind) {
    var el = $("status-doc");
    el.textContent = text || "";
    el.className = "status" + (kind ? " " + kind : "");
  }
  function friendlyError(e) {
    var m = e && e.message ? String(e.message) : String(e || "неизвестная ошибка");
    return m.replace(/^Error:\s*/i, "");
  }

  function updateEditInfo() {
    var d = state.doc, n = 0;
    if (d) {
      if (state.kind === "docx") n = Docx.editCount(d);
      else if (state.kind === "xlsx") n = Xlsx.editCount(d);
      else if (state.kind === "pptx") n = Pptx.editCount(d);
    }
    var el = $("edit-info");
    if (!d || !n) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false;
    el.textContent = "Изменено: " + n;
  }

  function updateDocInfo() {
    var d = state.doc, el = $("doc-info");
    if (!d) { el.textContent = ""; return; }
    if (state.kind === "docx") {
      var s = d.stats;
      el.textContent = "Абзацев: " + s.paragraphs + " · Таблиц: " + s.tables + " · Изображений: " + s.images + " · Слов: " + s.words;
    } else if (state.kind === "xlsx") {
      var sh = d.sheets[state.sheetIndex];
      var cells = 0;
      d.sheets.forEach(function (x) { cells += Object.keys(x.cells).length; });
      var range = "A1";
      if (sh && sh.maxRow > 0 && sh.maxCol > 0) range = "A1:" + Xlsx.colName(sh.maxCol - 1) + sh.maxRow;
      el.textContent = "Листов: " + d.stats.sheets + " · Ячеек: " + cells + " · Диапазон: " + range;
    } else if (state.kind === "pptx") {
      var w = Math.round(d.slideW / 9525), h = Math.round(d.slideH / 9525);
      el.textContent = "Слайдов: " + d.stats.slides + " · Размер: " + w + "×" + h + " px";
    }
  }

  function updateFormulaBar(ref) {
    var d = state.doc;
    if (!d || state.kind !== "xlsx") return;
    state.selectedRef = ref;
    $("xl-ref").textContent = ref;
    var info = Xlsx.cellInfo(d, state.sheetIndex, ref);
    $("xl-formula").value = info.formula ? info.formula : info.display;
    $("xl-formula").title = info.formula ? "Формула ячейки " + ref : "Значение ячейки " + ref;
  }

  function clearEditedMarks() {
    var marks = $("viewer").querySelectorAll(".is-edited");
    Array.prototype.forEach.call(marks, function (el) { el.classList.remove("is-edited"); });
  }

  function disposeCurrent() {
    var d = state.doc;
    if (d) {
      try {
        if (state.kind === "docx") Docx.dispose(d);
        else if (state.kind === "xlsx") Xlsx.dispose(d);
        else if (state.kind === "pptx") Pptx.dispose(d);
      } catch (e) { /* ignore */ }
    }
    state.doc = null; state.kind = null; state.name = ""; state.base = ""; state.size = 0;
  }

  function resetView() {
    $("viewer").textContent = "";
    $("viewer").hidden = true;
    $("viewer-empty").hidden = false;
    $("xl-bar").hidden = true;
    $("slide-nav").hidden = true;
    $("sheet-tabs").hidden = true;
    $("sheet-tabs").textContent = "";
    $("slide-list").textContent = "";
    $("doc-info").textContent = "";
    $("edit-info").hidden = true;
    $("edit-info").textContent = "";
    $("btn-download").disabled = true;
    $("xl-ref").textContent = "A1";
    $("xl-formula").value = "";
    $("xl-formula").title = "";
    $("slide-label").textContent = "Слайд 1 из 1";
    state.sheetIndex = 0; state.slideIndex = 0; state.selectedRef = "A1";
  }

  /* ---------- XLSX: листы ---------- */
  function renderSheetTabs() {
    var wrap = $("sheet-tabs"), d = state.doc;
    wrap.textContent = "";
    d.sheets.forEach(function (sh, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sheet-tab" + (i === state.sheetIndex ? " is-active" : "");
      b.textContent = sh.name;
      b.dataset.sheet = String(i);
      b.setAttribute("aria-pressed", i === state.sheetIndex ? "true" : "false");
      b.addEventListener("click", function () { selectSheet(i); });
      wrap.appendChild(b);
    });
  }

  function renderActiveSheet() {
    var d = state.doc, viewer = $("viewer"), sh = d.sheets[state.sheetIndex];
    var info = Xlsx.renderSheet(d, state.sheetIndex, viewer);
    if (sh && !sh.error && info && info.truncated) {
      var p = document.createElement("p");
      p.className = "xlsx-truncated";
      p.textContent = "Показаны первые " + info.shownRows + " строк × " + info.shownCols + " столбцов (всего " + info.rows + " × " + info.cols + "). Остальные данные сохранятся в файле без изменений.";
      viewer.appendChild(p);
    }
    updateFormulaBar("A1");
    updateDocInfo();
  }

  function selectSheet(i) {
    if (!state.doc || state.kind !== "xlsx") return;
    if (i < 0 || i >= state.doc.sheets.length) return;
    state.sheetIndex = i;
    var tabs = $("sheet-tabs").querySelectorAll(".sheet-tab");
    Array.prototype.forEach.call(tabs, function (b, idx) {
      b.classList.toggle("is-active", idx === i);
      b.setAttribute("aria-pressed", idx === i ? "true" : "false");
    });
    renderActiveSheet();
    setStatus("Лист: " + state.doc.sheets[i].name + ".", "ok");
  }

  /* ---------- PPTX: слайды ---------- */
  function renderSlideNav() {
    var d = state.doc, list = $("slide-list");
    list.textContent = "";
    d.slides.forEach(function (sl, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "slide-btn" + (i === state.slideIndex ? " is-active" : "");
      b.textContent = String(i + 1);
      b.dataset.slide = String(i);
      b.setAttribute("aria-label", "Слайд " + (i + 1));
      b.addEventListener("click", function () { selectSlide(i); });
      list.appendChild(b);
    });
  }

  function updateSlideNav() {
    var d = state.doc, n = d.slides.length, i = state.slideIndex;
    $("slide-label").textContent = "Слайд " + (i + 1) + " из " + n;
    $("btn-prev").disabled = i <= 0;
    $("btn-next").disabled = i >= n - 1;
    var btns = $("slide-list").querySelectorAll(".slide-btn");
    Array.prototype.forEach.call(btns, function (b, idx) { b.classList.toggle("is-active", idx === i); });
  }

  function renderActiveSlide() {
    Pptx.renderSlide(state.doc, state.slideIndex, $("viewer"));
    updateSlideNav();
  }

  function selectSlide(i) {
    if (!state.doc || state.kind !== "pptx") return;
    var n = state.doc.slides.length;
    if (i < 0 || i >= n) return;
    state.slideIndex = i;
    renderActiveSlide();
    setStatus("Слайд " + (i + 1) + " из " + n + ".", "ok");
  }

  function scheduleFit() {
    if (state.kind !== "pptx" || !state.doc || state.fitRaf) return;
    state.fitRaf = requestAnimationFrame(function () {
      state.fitRaf = 0;
      if (state.kind !== "pptx" || !state.doc) return;
      var sl = state.doc.slides[state.slideIndex];
      if (sl) Pptx.fitSlide(sl);
    });
  }

  /* ---------- отрисовка текущего документа ---------- */
  function renderCurrent() {
    var d = state.doc, viewer = $("viewer");
    if (!d) return;
    $("viewer-empty").hidden = true;
    viewer.hidden = false;
    if (state.kind === "docx") {
      $("xl-bar").hidden = true; $("slide-nav").hidden = true; $("sheet-tabs").hidden = true;
      Docx.render(d, viewer);
    } else if (state.kind === "xlsx") {
      $("slide-nav").hidden = true; $("xl-bar").hidden = false; $("sheet-tabs").hidden = false;
      renderSheetTabs();
      renderActiveSheet();
    } else {
      $("xl-bar").hidden = true; $("sheet-tabs").hidden = true; $("slide-nav").hidden = false;
      renderSlideNav();
      renderActiveSlide();
    }
    updateDocInfo();
    updateEditInfo();
    $("btn-download").disabled = false;
  }

  async function loadDoc(bytes, kind, name) {
    var doc;
    if (kind === "docx") doc = await Docx.load(bytes);
    else if (kind === "xlsx") doc = await Xlsx.load(bytes);
    else doc = await Pptx.load(bytes);
    disposeCurrent();
    state.doc = doc; state.kind = kind; state.name = name;
    state.base = baseName(name); state.size = doc.size || bytes.length;
    state.sheetIndex = 0; state.slideIndex = 0; state.selectedRef = "A1";
    renderCurrent();
    setStatus("Открыто: " + name + " (" + O.formatBytes(state.size) + ").", "ok");
  }

  /* ---------- открытие файла ---------- */
  async function openFile(file) {
    if (!file || state.busy) return;
    var name = file.name || "документ";
    var ext = extOf(name);
    if (OLD_FORMAT[ext]) {
      setStatus("Старый формат ." + ext + " не поддерживается — сохраните как ." + OLD_FORMAT[ext] + ".", "error");
      return;
    }
    if (ext !== "docx" && ext !== "xlsx" && ext !== "pptx") {
      setStatus("Формат" + (ext ? " ." + ext : "") + " не поддерживается — откройте .docx, .xlsx или .pptx.", "error");
      return;
    }
    if (file.size > MAX_FILE) {
      setStatus("Файл больше 40 МБ — откройте файл меньшего размера.", "error");
      return;
    }
    state.busy = true;
    setStatus("Открываю «" + name + "»…");
    try {
      var buf = await file.arrayBuffer();
      await loadDoc(new Uint8Array(buf), ext, name);
    } catch (e) {
      setStatus("Не удалось открыть «" + name + "»: " + friendlyError(e), "error");
    } finally { state.busy = false; }
  }

  async function openSample() {
    if (state.busy) return;
    var kind = $("sample-select").value;
    if (!Samples || typeof Samples[kind] !== "function") { setStatus("Пример недоступен.", "error"); return; }
    state.busy = true;
    setStatus("Готовлю пример " + (LABELS[kind] || kind) + "…");
    try {
      var bytes = await Samples[kind]();
      await loadDoc(bytes, kind, "пример." + kind);
    } catch (e) {
      setStatus("Не удалось собрать пример: " + friendlyError(e), "error");
    } finally { state.busy = false; }
  }

  function clearAll() {
    if (state.busy) return;
    disposeCurrent();
    state.blobUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    state.blobUrls = [];
    var a = $("dl-doc");
    a.removeAttribute("href"); a.removeAttribute("download");
    resetView();
    setStatus("Всё очищено.", "ok");
  }

  /* ---------- правка ---------- */
  function insertPlainText(el, text) {
    if (!text) return;
    var ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (e) { ok = false; }
    if (ok) return;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    var range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    var node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node); range.collapse(true);
    sel.removeAllRanges(); sel.addRange(range);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function onViewerInput(ev) {
    var el = ev.target, d = state.doc;
    if (!d || !el || el.nodeType !== 1) return;
    if (state.kind === "docx" && el.classList.contains("docx-p") && el.dataset.pi != null) {
      var text = Docx.readEditableText(el);
      var edited = Docx.setEdit(d, parseInt(el.dataset.pi, 10), text);
      el.classList.toggle("is-edited", edited);
      updateEditInfo();
    } else if (state.kind === "xlsx" && el.tagName === "TD" && el.dataset.ref) {
      var xtext = Xlsx.readEditableText(el);
      var xedited = Xlsx.setCellEdit(d, state.sheetIndex, el.dataset.ref, xtext);
      el.classList.toggle("is-edited", xedited);
      if (xedited) {
        var norm = Xlsx.normalizeEdit(xtext);
        el.classList.remove("xlsx-err", "xlsx-formula");
        el.classList.toggle("xlsx-num", norm.kind === "number");
        el.classList.toggle("xlsx-bool", norm.kind === "bool");
      }
      updateFormulaBar(el.dataset.ref);
      updateEditInfo();
    } else if (state.kind === "pptx" && el.classList.contains("pptx-p") && el.dataset.shi != null && el.dataset.pi != null) {
      var ptext = Pptx.readEditableText(el);
      var pedited = Pptx.setParagraphEdit(d, state.slideIndex, parseInt(el.dataset.shi, 10), parseInt(el.dataset.pi, 10), ptext);
      el.classList.toggle("is-edited", pedited);
      updateEditInfo();
    }
  }

  function onViewerFocusIn(ev) {
    var el = ev.target;
    if (!el || el.nodeType !== 1) return;
    if (state.kind === "xlsx" && el.tagName === "TD" && el.dataset.ref) updateFormulaBar(el.dataset.ref);
  }

  function focusCellEnd(td) {
    if (!td) return;
    td.focus();
    var sel = window.getSelection();
    if (!sel) return;
    var range = document.createRange();
    range.selectNodeContents(td);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function onViewerKeyDown(ev) {
    var el = ev.target, d = state.doc;
    if (!d || !el || el.nodeType !== 1) return;
    if (ev.key === "Enter" && !ev.isComposing) {
      if (state.kind === "xlsx" && el.tagName === "TD" && el.dataset.ref) {
        ev.preventDefault();
        var r = parseInt(el.dataset.r, 10), c = parseInt(el.dataset.c, 10);
        var viewer = $("viewer");
        var next = viewer.querySelector('td[data-ref="' + Xlsx.refOf(r + 1, c) + '"]');
        if (!next) {
          var rows = viewer.querySelectorAll("tbody tr");
          var rowEl = rows[r];
          if (rowEl) next = rowEl.querySelector("td[data-ref]");
        }
        if (next) focusCellEnd(next);
        return;
      }
      if ((state.kind === "docx" && el.classList.contains("docx-p")) || (state.kind === "pptx" && el.classList.contains("pptx-p"))) {
        ev.preventDefault();
        return;
      }
    }
    if (ev.key === "Escape" && el.isContentEditable) el.blur();
  }

  function onViewerPaste(ev) {
    var el = ev.target, d = state.doc;
    if (!d || !el || el.nodeType !== 1 || !el.isContentEditable) return;
    if (state.kind === "xlsx" && el.tagName !== "TD") return;
    if (state.kind === "docx" && !el.classList.contains("docx-p")) return;
    if (state.kind === "pptx" && !el.classList.contains("pptx-p")) return;
    ev.preventDefault();
    var text = "";
    try { if (ev.clipboardData && ev.clipboardData.getData) text = ev.clipboardData.getData("text/plain") || ""; } catch (e) { text = ""; }
    if (!text) return;
    text = text.replace(/\r\n?/g, "\n").replace(/\n+/g, " ");
    insertPlainText(el, text);
  }

  /* ---------- скачивание ---------- */
  function triggerDownload(blob, name) {
    var a = $("dl-doc");
    var url = URL.createObjectURL(blob);
    state.blobUrls.push(url);
    a.href = url; a.download = name;
    a.click();
    if (state.blobUrls.length > 12) {
      var old = state.blobUrls.shift();
      try { URL.revokeObjectURL(old); } catch (e) { /* ignore */ }
    }
  }

  async function downloadDoc() {
    var d = state.doc;
    if (!d || state.saving) return;
    state.saving = true;
    state.busy = true;
    $("btn-download").disabled = true;
    setStatus("Сохраняю " + state.name + "…");
    try {
      var res;
      if (state.kind === "docx") res = await Docx.save(d);
      else if (state.kind === "xlsx") res = await Xlsx.save(d);
      else res = await Pptx.save(d);
      var bytes = res instanceof Uint8Array ? res : new Uint8Array(res);
      var blob = new Blob([bytes], { type: d.mime });
      var name = (state.base || "документ") + "-out." + state.kind;
      triggerDownload(blob, name);
      clearEditedMarks();
      updateEditInfo();
      updateDocInfo();
      setStatus("Скачано: " + name + " (" + O.formatBytes(bytes.length) + ").", "ok");
    } catch (e) {
      setStatus("Не удалось сохранить: " + friendlyError(e), "error");
    } finally {
      state.saving = false;
      state.busy = false;
      if (state.doc) $("btn-download").disabled = false;
    }
  }

  /* ---------- события ---------- */
  function hasFiles(ev) {
    var dt = ev.dataTransfer;
    if (!dt) return false;
    if (dt.types && Array.prototype.indexOf.call(dt.types, "Files") !== -1) return true;
    return !!(dt.files && dt.files.length);
  }

  function bindEvents() {
    $("btn-open").addEventListener("click", function () { $("file-input").click(); });
    $("file-input").addEventListener("change", function () {
      var f = this.files && this.files[0];
      this.value = "";
      if (f) openFile(f);
    });
    $("btn-sample").addEventListener("click", openSample);
    $("btn-clear").addEventListener("click", clearAll);
    $("btn-download").addEventListener("click", downloadDoc);
    $("btn-prev").addEventListener("click", function () { selectSlide(state.slideIndex - 1); });
    $("btn-next").addEventListener("click", function () { selectSlide(state.slideIndex + 1); });

    var viewer = $("viewer");
    viewer.addEventListener("input", onViewerInput);
    viewer.addEventListener("focusin", onViewerFocusIn);
    viewer.addEventListener("keydown", onViewerKeyDown);
    viewer.addEventListener("paste", onViewerPaste);
    window.addEventListener("resize", scheduleFit);

    var dragDepth = 0;
    document.addEventListener("dragenter", function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault(); dragDepth++;
      $("tool").classList.add("is-drag");
    });
    document.addEventListener("dragover", function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    });
    document.addEventListener("dragleave", function (ev) {
      if (!hasFiles(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $("tool").classList.remove("is-drag");
    });
    document.addEventListener("drop", function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      dragDepth = 0;
      $("tool").classList.remove("is-drag");
      var files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length) openFile(files[0]);
    });

    window.addEventListener("beforeunload", function () {
      disposeCurrent();
      state.blobUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
      state.blobUrls = [];
    });
  }

  function init() {
    bindEvents();
    resetView();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
