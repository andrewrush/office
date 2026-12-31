/* OCR: текст с изображений и PDF. Tesseract.js (WASM) и PDF.js загружаются
   из локальной папки vendor/, файлы обрабатываются только в браузере. */
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  function errMsg(e) { return e && e.message ? e.message : String(e); }

  const MAX_IMAGE_SIDE = 3600;
  const PDF_RENDER_SCALE = 2.2;
  const MAX_FILE_BYTES = 60 * 1024 * 1024;
  const IMAGE_RE = /\.(png|jpe?g|webp|bmp|gif|avif)$/i;
  const INIT_SHARE = 0.12;

  const state = {
    files: [],
    nextId: 1,
    running: false,
    cancelRequested: false,
    worker: null,
    workerLang: "",
    logCb: null,
    pdfjs: null,
    dlUrl: null,
    format: "md",
    cancelSignal: null,
    cancelResolve: null
  };

  /* ---------- Вспомогательные ---------- */
  function setStatus(text, kind) {
    const el = $("status-ocr");
    el.textContent = text;
    el.className = "status" + (kind ? " " + kind : "");
  }
  function baseName(name) {
    return String(name || "").replace(/\.[^./\\]+$/, "");
  }
  function formatSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " Б";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(".", ",") + " КБ";
    return (n / (1024 * 1024)).toFixed(1).replace(".", ",") + " МБ";
  }
  function plural(n, one, few, many) {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few;
    return many;
  }
  function cleanText(t) {
    return String(t || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /* ---------- Прогресс ---------- */
  function setProgress(pct, text) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    $("progress-bar").style.width = p.toFixed(1) + "%";
    $("progress-track").setAttribute("aria-valuenow", String(Math.round(p)));
    if (text != null) $("progress-text").textContent = text;
  }
  function showProgress(show) {
    $("progress").hidden = !show;
  }
  function mapPhase(status) {
    const s = String(status || "");
    if (/loading tesseract core/i.test(s)) return "Загрузка OCR-движка…";
    if (/loading language/i.test(s)) return "Загрузка языковых данных…";
    if (/initializing/i.test(s)) return "Инициализация OCR…";
    if (/recognizing/i.test(s)) return "Распознавание текста…";
    return s || "Подготовка…";
  }

  /* ---------- Tesseract worker ---------- */
  async function terminateWorker() {
    const w = state.worker;
    state.worker = null;
    state.workerLang = "";
    if (w) {
      try { await w.terminate(); } catch (e) { /* уже остановлен */ }
    }
  }
  async function getWorker(lang) {
    if (state.worker && state.workerLang === lang) return state.worker;
    await terminateWorker();
    if (!window.Tesseract || typeof window.Tesseract.createWorker !== "function") {
      throw new Error("библиотека OCR не загрузилась — обновите страницу");
    }
    const dir = new URL("vendor/tesseract/", location.href).href.replace(/\/$/, "");
    const worker = await window.Tesseract.createWorker(lang, 1, {
      workerPath: dir + "/worker.min.js",
      corePath: dir,
      langPath: dir + "/tessdata",
      workerBlobURL: false,
      logger: function (m) { if (state.logCb) state.logCb(m); },
      errorHandler: function (e) { if (window.console) console.error("OCR worker:", e); }
    });
    // явно задаём режим сегментации страницы (PSM 3 — автоматический): так Tesseract
    // стабильно выделяет заголовки и абзацы в отдельные блоки, а не одну сплошную область
    try { await worker.setParameters({ tessedit_pageseg_mode: "3" }); } catch (e) { /* необязательно */ }
    state.worker = worker;
    state.workerLang = lang;
    return worker;
  }

  /* ---------- PDF.js ---------- */
  function loadPdfJs() {
    if (!state.pdfjs) {
      const moduleUrl = new URL("vendor/pdf.min.mjs", location.href).href;
      state.pdfjs = import(moduleUrl).then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", location.href).href;
        return lib;
      }).catch(function (e) {
        state.pdfjs = null;
        throw e;
      });
    }
    return state.pdfjs;
  }
  async function renderPdfPage(doc, pageNum) {
    const page = await doc.getPage(pageNum);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.max(0.5, Math.min(PDF_RENDER_SCALE, MAX_IMAGE_SIDE / Math.max(base.width, base.height)));
    const viewport = page.getViewport({ scale: scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: viewport, background: "#ffffff" }).promise;
    try { page.cleanup(); } catch (e) { /* необязательно */ }
    return canvas;
  }

  /* ---------- Изображения ---------- */
  async function imageToCanvas(file) {
    let source = null, w = 0, h = 0, closeFn = null;
    if (typeof createImageBitmap === "function") {
      try {
        source = await createImageBitmap(file);
        w = source.width;
        h = source.height;
        closeFn = function () { if (source && source.close) source.close(); };
      } catch (e) {
        source = null;
      }
    }
    if (!source) {
      const url = URL.createObjectURL(file);
      try {
        source = await new Promise(function (resolve, reject) {
          const img = new Image();
          img.onload = function () { resolve(img); };
          img.onerror = function () { reject(new Error("не удалось декодировать изображение")); };
          img.src = url;
        });
        w = source.naturalWidth;
        h = source.naturalHeight;
        closeFn = function () { URL.revokeObjectURL(url); };
      } catch (e) {
        URL.revokeObjectURL(url);
        throw e;
      }
    }
    try {
      if (!w || !h) throw new Error("пустое изображение");
      const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      if (closeFn) closeFn();
    }
  }
  function freeCanvas(canvas) {
    if (!canvas) return;
    try { canvas.width = 1; canvas.height = 1; } catch (e) { /* пусто */ }
  }

  /* ---------- Файлы ---------- */
  function detectKind(file) {
    const name = file.name || "";
    const type = file.type || "";
    if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
    if (type.indexOf("image/") === 0 || IMAGE_RE.test(name)) return "image";
    return "other";
  }
  function preparePdfItem(item) {
    item.pdfLoading = true;
    item.ready = loadPdfJs().then(function (lib) {
      return item.file.arrayBuffer().then(function (buf) {
        return lib.getDocument({ data: new Uint8Array(buf) }).promise;
      });
    }).then(function (doc) {
      const pages = doc.numPages;
      item.pdfPages = pages;
      item.pdfLoading = false;
      try { doc.destroy(); } catch (e) { /* пусто */ }
      renderFiles();
      updateControls();
    }).catch(function (e) {
      item.pdfLoading = false;
      item.status = "error";
      item.error = "не удалось открыть PDF: " + errMsg(e);
      renderFiles();
      updateControls();
    });
  }
  function addFiles(list) {
    if (state.running) {
      setStatus("Дождитесь окончания распознавания или нажмите «Отменить».", "warn");
      return;
    }
    const arr = Array.from(list || []);
    if (!arr.length) return;
    let added = 0, errors = 0;
    arr.forEach(function (file) {
      if (!file) return;
      const name = file.name || "файл";
      if (file.size > MAX_FILE_BYTES) {
        state.files.push({ id: state.nextId++, name: name, size: file.size, kind: "other", file: null,
          status: "error", error: "файл больше " + formatSize(MAX_FILE_BYTES), pdfPages: 0, pages: [], donePages: 0, planPages: 0 });
        added++; errors++;
        return;
      }
      const kind = detectKind(file);
      const item = {
        id: state.nextId++, name: name, size: file.size, kind: kind, file: file,
        status: kind === "other" ? "error" : "queued",
        error: kind === "other" ? "формат не поддерживается" : "",
        pdfPages: 0, pdfLoading: false, ready: null,
        pages: [], donePages: 0, planPages: 0
      };
      state.files.push(item);
      added++;
      if (kind === "other") errors++;
      if (kind === "pdf") preparePdfItem(item);
    });
    renderFiles();
    updateControls();
    if (added) {
      if (errors) setStatus("Добавлено файлов: " + added + ", с ошибками: " + errors + ".", "warn");
      else setStatus("Добавлено файлов: " + added + ". Нажмите «Распознать».", "ok");
    }
  }
  function removeFile(id) {
    if (state.running) return;
    const idx = state.files.findIndex(function (f) { return f.id === id; });
    if (idx < 0) return;
    state.files.splice(idx, 1);
    renderFiles();
    updateResult();
    setStatus("Файл убран из списка.", "ok");
  }
  function statusLabel(status) {
    if (status === "working") return "распознаю…";
    if (status === "done") return "готово";
    if (status === "error") return "ошибка";
    return "ожидает";
  }
  function renderFiles() {
    const box = $("file-list");
    box.textContent = "";
    if (!state.files.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    state.files.forEach(function (f) {
      const li = document.createElement("li");
      li.className = "file-item is-" + f.status;
      li.dataset.id = String(f.id);

      const icon = document.createElement("span");
      icon.className = "file-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = f.kind === "pdf" ? "📄" : f.kind === "image" ? "🖼️" : "❔";

      const main = document.createElement("div");
      main.className = "file-main";
      const nameEl = document.createElement("div");
      nameEl.className = "file-name";
      nameEl.textContent = f.name;
      nameEl.title = f.name;
      const meta = document.createElement("div");
      meta.className = "file-meta";
      const parts = [formatSize(f.size)];
      if (f.kind === "pdf") {
        let t = "PDF";
        if (f.pdfLoading) t += " · читаю…";
        else if (f.pdfPages) {
          t += " · " + f.pdfPages + " " + plural(f.pdfPages, "страница", "страницы", "страниц");
        }
        parts.push(t);
      } else if (f.kind === "image") {
        parts.push("изображение");
      }
      if (f.status === "working" && f.planPages > 0) parts.push("страниц: " + f.donePages + " из " + f.planPages);
      if (f.status === "done") parts.push("распознано страниц: " + f.pages.length);
      if (f.error) parts.push(f.error);
      meta.textContent = parts.join(" · ");
      main.append(nameEl, meta);

      const badge = document.createElement("span");
      badge.className = "file-badge";
      badge.textContent = statusLabel(f.status);

      const del = document.createElement("button");
      del.type = "button";
      del.className = "file-del";
      del.textContent = "×";
      del.title = "Убрать из списка";
      del.setAttribute("aria-label", "Убрать файл " + f.name);
      del.disabled = state.running;
      del.addEventListener("click", function (e) {
        e.stopPropagation();
        removeFile(f.id);
      });

      li.append(icon, main, badge, del);
      box.append(li);
    });
  }

  /* ---------- Результат ---------- */
  function pageMd(p) {
    return p && p.md != null && p.md !== "" ? p.md : (p ? p.text : "");
  }
  function buildResultText() {
    const pages = [];
    state.files.forEach(function (f) {
      if (f.pages && f.pages.length) pages.push.apply(pages, f.pages);
    });
    if (!pages.length) return "";
    const mdMode = state.format !== "plain";
    if (pages.length === 1) return mdMode ? pageMd(pages[0]) : pages[0].text;
    if (mdMode) {
      // страницы разделяются горизонтальной линией, подпись страницы — HTML-комментарий
      return pages.map(function (p, idx) {
        const label = String(p.label || "").replace(/--+/g, "-");
        return (idx ? "\n\n---\n\n" : "") + "<!-- " + label + " -->\n\n" + pageMd(p);
      }).join("");
    }
    return pages.map(function (p) { return "--- " + p.label + " ---\n" + p.text; }).join("\n\n");
  }
  function updateFormatUi() {
    const mdMode = state.format !== "plain";
    const dl = $("btn-download");
    if (dl) dl.textContent = mdMode ? "Скачать .md" : "Скачать .txt";
    const sel = $("format-select");
    if (sel && sel.value !== (mdMode ? "md" : "plain")) sel.value = mdMode ? "md" : "plain";
  }
  function renderPreview() {
    const wrap = $("preview-wrap"), box = $("result-preview");
    if (!wrap || !box) return;
    const text = $("result-text").value;
    const canShow = state.format !== "plain" && !!text && !!(window.OcrMarkdown && typeof window.OcrMarkdown.toHtml === "function");
    wrap.hidden = !canShow;
    if (!canShow) { box.innerHTML = ""; return; }
    let html = "";
    try { html = window.OcrMarkdown.toHtml(text); } catch (e) { html = ""; }
    box.innerHTML = html;
  }
  function updateResultStats() {
    const text = $("result-text").value;
    const el = $("result-stats");
    if (!text) { el.textContent = ""; return; }
    const chars = text.length;
    const words = (text.match(/[A-Za-zА-Яа-яЁё0-9]+(?:[-'’][A-Za-zА-Яа-яЁё0-9]+)*/g) || []).length;
    const pages = state.files.reduce(function (n, f) { return n + (f.pages ? f.pages.length : 0); }, 0);
    el.textContent = "· " + pages + " " + plural(pages, "страница", "страницы", "страниц")
      + " · " + chars + " " + plural(chars, "символ", "символа", "символов")
      + " · " + words + " " + plural(words, "слово", "слова", "слов");
  }
  function updateResult() {
    $("result-text").value = buildResultText();
    updateFormatUi();
    renderPreview();
    updateResultStats();
    updateControls();
  }
  function updateControls() {
    const running = state.running;
    const queued = state.files.some(function (f) { return (f.kind === "image" || f.kind === "pdf") && f.status === "queued" && !f.pdfLoading; });
    const loading = state.files.some(function (f) { return f.kind === "pdf" && f.pdfLoading; });
    const hasText = $("result-text").value.length > 0;
    $("btn-recognize").disabled = running || !queued || loading;
    $("btn-cancel").hidden = !running;
    $("btn-cancel").disabled = !running || state.cancelRequested;
    $("btn-choose").disabled = running;
    $("lang-select").disabled = running;
    $("btn-clear").disabled = running || (!state.files.length && !hasText);
    $("btn-copy").disabled = !hasText;
    $("btn-download").disabled = !hasText;
  }

  async function copyResult() {
    const ta = $("result-text");
    const text = ta.value;
    if (!text) { setStatus("Нечего копировать — сначала распознайте текст.", "warn"); return; }
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        ta.focus();
        ta.select();
        ok = document.execCommand("copy");
      } catch (e2) { ok = false; }
    }
    if (ok) setStatus("Текст скопирован в буфер обмена (" + text.length + " " + plural(text.length, "символ", "символа", "символов") + ").", "ok");
    else setStatus("Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", "warn");
  }
  function downloadResult() {
    const text = $("result-text").value;
    if (!text) { setStatus("Нечего скачивать — сначала распознайте текст.", "warn"); return; }
    const mdMode = state.format !== "plain";
    const names = state.files.filter(function (f) { return f.kind === "image" || f.kind === "pdf"; }).map(function (f) { return f.name; });
    const base = names.length === 1 ? baseName(names[0]) : "ocr";
    const filename = (base || "ocr") + (mdMode ? ".md" : ".txt");
    if (state.dlUrl) {
      try { URL.revokeObjectURL(state.dlUrl); } catch (e) { /* пусто */ }
    }
    state.dlUrl = URL.createObjectURL(mdMode
      ? new Blob([text], { type: "text/markdown;charset=utf-8" })
      : new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" }));
    const a = $("dl-ocr");
    a.href = state.dlUrl;
    a.download = filename;
    a.click();
    setStatus("Скачан " + filename + " (" + text.length + " " + plural(text.length, "символ", "символа", "символов") + ").", "ok");
  }
  async function clearAll() {
    if (state.running) return;
    state.files = [];
    $("result-text").value = "";
    $("file-input").value = "";
    showProgress(false);
    renderFiles();
    renderPreview();
    updateResultStats();
    updateControls();
    setStatus("Список файлов и результат очищены.", "ok");
  }

  /* ---------- Запуск OCR ---------- */
  function cancelRun() {
    if (!state.running) return;
    state.cancelRequested = true;
    $("btn-cancel").disabled = true;
    setStatus("Останавливаю распознавание…", "warn");
    if (state.cancelResolve) {
      try { state.cancelResolve(); } catch (e) { /* пусто */ }
    }
    // не ждём завершения воркера: распознавание уже прервано сигналом отмены
    terminateWorker();
  }
  async function runOcr() {
    if (state.running) return;
    if (!state.files.length) { setStatus("Сначала добавьте изображения или PDF.", "warn"); return; }
    const waiting = state.files.filter(function (f) { return f.kind === "pdf" && f.pdfLoading; });
    const queued = state.files.filter(function (f) { return (f.kind === "image" || f.kind === "pdf") && f.status === "queued" && !f.pdfLoading; });
    if (!queued.length && !waiting.length) {
      const anyDone = state.files.some(function (f) { return f.status === "done"; });
      setStatus(anyDone ? "Все файлы уже распознаны. Добавьте новые файлы или измените язык." : "Нет файлов, готовых к распознаванию.", "warn");
      return;
    }
    state.running = true;
    state.cancelRequested = false;
    state.cancelSignal = new Promise(function (resolve) { state.cancelResolve = resolve; });
    updateControls();
    renderFiles();
    showProgress(true);
    setProgress(0, "Подготовка…");
    const t0 = performance.now();
    let pagesDone = 0, pagesTotal = 0, errors = 0;
    let cancelled = false, errorText = "", infoText = "";
    const lang = $("lang-select").value || "rus+eng";
    try {
      if (waiting.length) await Promise.all(waiting.map(function (f) { return f.ready || Promise.resolve(); }));
      const list = state.files.filter(function (f) { return (f.kind === "image" || f.kind === "pdf") && f.status === "queued" && !f.pdfLoading; });
      if (!list.length) {
        infoText = "Нет файлов, готовых к распознаванию.";
      } else {
        list.forEach(function (f) {
          f.pages = [];
          f.donePages = 0;
          f.error = "";
          f.planPages = f.kind === "pdf" ? (f.pdfPages || 0) : 1;
        });
        pagesTotal = list.reduce(function (n, f) { return n + (f.planPages || 0); }, 0);
        if (!pagesTotal) {
          infoText = "Не удалось определить страницы для распознавания.";
        } else {
          state.logCb = function (m) {
            if (!m) return;
            const p = Math.max(0, Math.min(1, Number(m.progress) || 0));
            const st = String(m.status || "");
            if (st === "recognizing text") {
              const overall = (INIT_SHARE + ((pagesDone + p) / pagesTotal) * (1 - INIT_SHARE)) * 100;
              setProgress(overall, "Распознавание: страница " + Math.min(pagesTotal, pagesDone + 1) + " из " + pagesTotal + " (" + Math.round(p * 100) + "%)");
            } else {
              setProgress(p * INIT_SHARE * 100, mapPhase(st) + " (" + Math.round(p * 100) + "%)");
            }
          };
          setProgress(0, "Загрузка OCR-движка и языковых данных…");
          const worker = await getWorker(lang);
          if (state.cancelRequested) {
            cancelled = true;
          } else {
            filesLoop:
            for (let fi = 0; fi < list.length; fi++) {
              const f = list[fi];
              if (state.cancelRequested) { cancelled = true; break; }
              f.status = "working";
              renderFiles();
              let doc = null;
              try {
                const n = f.planPages;
                if (f.kind === "pdf") {
                  const lib = await loadPdfJs();
                  const buf = new Uint8Array(await f.file.arrayBuffer());
                  doc = await lib.getDocument({ data: buf }).promise;
                }
                for (let i = 0; i < n; i++) {
                  if (state.cancelRequested) { cancelled = true; break; }
                  let canvas;
                  if (f.kind === "pdf") {
                    setProgress((pagesDone / pagesTotal) * 100, "Отрисовка страницы " + (i + 1) + " из " + n + " («" + f.name + "»)…");
                    canvas = await renderPdfPage(doc, i + 1);
                  } else {
                    setProgress((pagesDone / pagesTotal) * 100, "Подготовка изображения «" + f.name + "»…");
                    canvas = await imageToCanvas(f.file);
                  }
                  if (state.cancelRequested) { freeCanvas(canvas); cancelled = true; break; }
                  let res;
                  // blocks: true — нужны строки/слова с координатами и высотой шрифта для Markdown
                  const recPromise = worker.recognize(canvas, {}, { blocks: true, text: true });
                  recPromise.catch(function () { /* ошибка придёт через race или при отмене */ });
                  try {
                    res = await Promise.race([recPromise, state.cancelSignal]);
                  } catch (errRec) {
                    freeCanvas(canvas);
                    throw errRec;
                  }
                  if (state.cancelRequested) { freeCanvas(canvas); cancelled = true; break; }
                  let text = "", md = "";
                  try {
                    text = cleanText(res && res.data ? res.data.text : "");
                    md = text;
                    try {
                      if (window.OcrMarkdown && typeof window.OcrMarkdown.build === "function") {
                        md = window.OcrMarkdown.build(res && res.data ? res.data.blocks : null, { canvas: canvas, fallback: text });
                      }
                    } catch (eMd) {
                      md = text;
                      if (window.console) console.warn("OCR → Markdown:", eMd);
                    }
                  } finally {
                    freeCanvas(canvas);
                  }
                  const label = n > 1 ? f.name + ", стр. " + (i + 1) : f.name;
                  f.pages.push({ label: label, text: text, md: md });
                  f.donePages = f.pages.length;
                  pagesDone++;
                  updateResult();
                  renderFiles();
                }
                if (state.cancelRequested) { cancelled = true; break; }
                f.status = "done";
                renderFiles();
              } catch (e) {
                if (state.cancelRequested) {
                  cancelled = true;
                } else {
                  f.status = "error";
                  f.error = "не удалось распознать: " + errMsg(e);
                  errors++;
                  await terminateWorker();
                  errorText = "ошибка распознавания «" + f.name + "»: " + errMsg(e);
                }
                renderFiles();
                break filesLoop;
              } finally {
                if (doc) {
                  try { await doc.destroy(); } catch (e2) { /* пусто */ }
                }
              }
            }
          }
        }
      }
    } catch (e) {
      if (state.cancelRequested) cancelled = true;
      else errorText = errMsg(e);
    } finally {
      state.logCb = null;
      state.running = false;
      state.cancelRequested = false;
      state.cancelSignal = null;
      state.cancelResolve = null;
      state.files.forEach(function (f) {
        if (f.status === "working") f.status = "queued";
      });
      showProgress(false);
      renderFiles();
      updateResult();
      updateControls();
    }
    if (errorText) setStatus("Ошибка OCR: " + errorText, "error");
    else if (cancelled) setStatus("Распознавание отменено: готово страниц " + pagesDone + " из " + pagesTotal + ".", "warn");
    else if (infoText) setStatus(infoText, "warn");
    else {
      const dt = ((performance.now() - t0) / 1000).toFixed(1).replace(".", ",");
      setStatus("Готово: страниц " + pagesDone + " за " + dt + " с." + (errors ? " Ошибок: " + errors + "." : ""), errors ? "warn" : "ok");
    }
  }

  /* ---------- События ---------- */
  function bind() {
    const input = $("file-input");
    $("btn-choose").addEventListener("click", function (e) {
      e.stopPropagation();
      if (!state.running) input.click();
    });
    input.addEventListener("change", function (e) {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      addFiles(files);
    });

    const zone = $("drop-zone");
    zone.addEventListener("click", function (e) {
      if (state.running) return;
      if (e.target && e.target.closest && e.target.closest("button, input")) return;
      input.click();
    });
    ["dragenter", "dragover"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        zone.classList.add("is-drag");
      });
    });
    zone.addEventListener("dragleave", function (e) {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove("is-drag");
    });
    zone.addEventListener("drop", function (e) {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove("is-drag");
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (files.length) addFiles(files);
    });
    // не даём браузеру открыть файл, если его бросили мимо зоны
    ["dragover", "drop"].forEach(function (ev) {
      window.addEventListener(ev, function (e) {
        const types = e.dataTransfer && e.dataTransfer.types ? Array.prototype.slice.call(e.dataTransfer.types) : [];
        if (types.indexOf("Files") >= 0) e.preventDefault();
      });
    });

    document.addEventListener("paste", function (e) {
      if (state.running) return;
      const cd = e.clipboardData;
      if (!cd) return;
      const files = [];
      if (cd.files && cd.files.length) {
        for (let i = 0; i < cd.files.length; i++) files.push(cd.files[i]);
      } else if (cd.items) {
        for (let i = 0; i < cd.items.length; i++) {
          const it = cd.items[i];
          if (it && it.kind === "file") {
            const f = it.getAsFile();
            if (f) files.push(f);
          }
        }
      }
      if (!files.length) return;
      e.preventDefault();
      addFiles(files);
    });

    $("lang-select").addEventListener("change", function () {
      if (state.running) return;
      let reset = 0;
      state.files.forEach(function (f) {
        if (f.status === "done") {
          f.status = "queued";
          f.pages = [];
          f.donePages = 0;
          reset++;
        }
      });
      renderFiles();
      updateResult();
      if (reset) setStatus("Язык изменён — нажмите «Распознать», чтобы обработать файлы заново.", "warn");
    });

    $("format-select").addEventListener("change", function () {
      state.format = this.value === "plain" ? "plain" : "md";
      updateFormatUi();
      updateResult();
    });
    $("btn-recognize").addEventListener("click", function () { runOcr(); });
    $("btn-cancel").addEventListener("click", function () { cancelRun(); });
    $("btn-clear").addEventListener("click", function () { clearAll(); });
    $("btn-copy").addEventListener("click", function () { copyResult(); });
    $("btn-download").addEventListener("click", function () { downloadResult(); });
    $("result-text").addEventListener("input", function () {
      renderPreview();
      updateResultStats();
      updateControls();
    });
    window.addEventListener("pagehide", function () {
      try { if (state.worker) state.worker.terminate(); } catch (e) { /* пусто */ }
    });
  }

  function init() {
    if (!window.Tesseract) {
      setStatus("Библиотека OCR не загрузилась — обновите страницу.", "error");
    }
    bind();
    renderFiles();
    updateFormatUi();
    updateResultStats();
    updateControls();
  }

  init();
})();
