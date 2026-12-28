/* PDF → Markdown: интерфейс вкладки «PDF → Markdown». */
(function () {
  "use strict";
  const PREVIEW_MAX = 200000;   // максимум символов в поле предпросмотра
  const COPY_MAX = 1500000;     // максимум символов/байт для буфера обмена
  const state = { file: null, doc: null, busy: false, token: 0, urls: [], result: null };

  function el(id) { return document.getElementById(id); }
  function revokeUrls() {
    for (const u of state.urls) { try { URL.revokeObjectURL(u); } catch (e) {} }
    state.urls = [];
  }
  function resetPreviewNote() {
    const note = el("pdf2md-preview-note");
    if (note) { note.hidden = true; note.textContent = ""; }
  }
  function resetUi() {
    el("pdf2md-workspace").hidden = true;
    el("pdf2md-info").textContent = "";
    el("pdf2md-out").value = "";
    resetPreviewNote();
    hideResult(el("result-pdf2md"));
    revokeUrls();
    state.result = null;
  }
  function syncButtons() {
    const s = state;
    const ready = !!(s.file && s.doc) && !s.busy;
    el("btn-pdf2md").disabled = !ready;
    el("btn-pdf2md-clear").disabled = s.busy;
    el("pdf2md-embed").disabled = !ready;
    el("pdf2md-pagebreaks").disabled = !ready;
    el("btn-pdf2md-copy").disabled = s.busy || !s.result;
  }

  async function openFile(file) {
    const s = state;
    if (s.busy) { setStatus("pdf2md", "Дождитесь завершения конвертации.", "warn"); return; }
    if (!isPdfFile(file)) { setStatus("pdf2md", "Это не PDF-файл. Выберите файл с расширением .pdf.", "error"); return; }
    const token = ++s.token;
    const old = s.doc;
    s.doc = null; s.file = null;
    resetUi();
    if (old) { try { await old.destroy(); } catch (e) {} }
    setStatus("pdf2md", "Открываю «" + file.name + "»…");
    try {
      const lib = await loadPdfJs();
      const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      if (token !== s.token) { try { await doc.destroy(); } catch (e) {} return; }
      s.doc = doc; s.file = file;
      el("pdf2md-info").textContent = file.name + " · " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size);
      el("pdf2md-workspace").hidden = false;
      syncButtons();
      setStatus("pdf2md", "Файл готов: " + pagesWord(doc.numPages) + " · " + fmtBytes(file.size) + ". Настройте параметры и нажмите «Конвертировать в Markdown».");
    } catch (err) {
      if (token !== s.token) return;
      if (s.doc) { try { await s.doc.destroy(); } catch (e) {} }
      s.doc = null; s.file = null;
      resetUi();
      setStatus("pdf2md", "Не удалось открыть PDF: " + humanError(err), "error");
    }
  }

  function addCard(container, info) {
    const card = document.createElement("div");
    card.className = "result-card" + (info.warn ? " warn" : "");
    const meta = document.createElement("div");
    meta.className = "result-meta";
    const b = document.createElement("b");
    b.textContent = info.name;
    const span = document.createElement("span");
    span.textContent = fmtBytes(info.blob.size) + (info.note ? " · " + info.note : "");
    meta.append(b, span);
    const actions = document.createElement("div");
    actions.className = "result-actions";
    const a = document.createElement("a");
    a.className = "btn primary";
    a.id = info.id;
    const url = URL.createObjectURL(info.blob);
    state.urls.push(url);
    a.href = url;
    a.download = info.name;
    a.textContent = info.label || "Скачать";
    actions.append(a);
    card.append(meta, actions);
    container.append(card);
    container.hidden = false;
  }

  function blobText(blob) {
    if (blob && blob.text) return blob.text();
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error || new Error("read error"));
      fr.readAsText(blob);
    });
  }

  /* Компактный предпросмотр: без base64-простыней и без мегабайтных Simple textarea. */
  function makePreview(res, embed) {
    let text = res.markdown;
    if (embed) {
      const byName = new Map();
      for (const im of res.images) byName.set(im.name, im);
      text = text.replace(/\]\((images\/[^)]+)\)/g, function (m, p) {
        const im = byName.get(p);
        if (!im) return m;
        const mime = im.ext === "png" ? "image/png" : "image/jpeg";
        return "](data:" + mime + ";base64,<… " + fmtBytes(im.blob.size) + " …>)";
      });
    }
    const total = text.length;
    let truncated = false;
    if (text.length > PREVIEW_MAX) {
      let cut = PREVIEW_MAX;
      const code = text.charCodeAt(cut - 1);
      if (code >= 0xD800 && code <= 0xDBFF) cut--;
      text = text.slice(0, cut);
      truncated = true;
    }
    return { text: text, truncated: truncated, total: total };
  }

  async function renderResult(res, base, doc) {
    const s = state;
    const box = el("result-pdf2md");
    hideResult(box);
    revokeUrls();
    const embed = el("pdf2md-embed").checked && res.images.length > 0;
    const mdName = base + ".md";

    let mdBlob;
    if (embed) {
      const partsRes = await PdfMd.buildEmbeddedParts(res.markdown, res.images, function (done, total) {
        if (s.doc === doc) setStatus("pdf2md", "Встраиваю картинки в Markdown: " + done + " из " + total + "…");
      }, function () { return s.doc !== doc; });
      if (!partsRes || s.doc !== doc) return null;
      mdBlob = new Blob(partsRes.parts, { type: "text/markdown;charset=utf-8" });
      partsRes.parts = null;
    } else {
      mdBlob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
    }

    const mdNote = embed ? "картинки встроены (base64)" : (res.images.length ? "ссылки на папку images/" : "без картинок");
    addCard(box, { id: "pdf2md-dl-md", name: mdName, blob: mdBlob, label: "Скачать .md", note: mdNote });

    const prev = makePreview(res, embed);
    el("pdf2md-out").value = prev.text;
    const noteEl = el("pdf2md-preview-note");
    if (noteEl) {
      const bits = [];
      if (embed) bits.push("В поле — предпросмотр: картинки сокращены, в скачанном .md они встроены целиком (base64).");
      if (prev.truncated) {
        bits.push("Показаны первые " + prev.text.length + " " + plural(prev.text.length, "символ", "символа", "символов") + " из " + prev.total + " — полный текст в скачанном .md.");
      }
      noteEl.textContent = bits.join(" ");
      noteEl.hidden = bits.length === 0;
    }

    let zipBlob = null;
    if (res.images.length && !embed) {
      try {
        const zip = new JSZip();
        zip.file(mdName, res.markdown);
        for (const im of res.images) zip.file(im.name, im.blob);
        // Картинки уже сжаты (JPEG/PNG), поэтому архив собираем без DEFLATE — быстро и без зависаний.
        let lastPct = -10;
        zipBlob = await zip.generateAsync({ type: "blob", compression: "STORE" }, function (meta) {
          const pct = Math.round((meta && meta.percent) || 0);
          if (s.doc === doc && pct - lastPct >= 5) {
            lastPct = pct;
            setStatus("pdf2md", "Собираю ZIP с картинками… " + pct + "%");
          }
        });
        if (s.doc !== doc) return null;
        addCard(box, {
          id: "pdf2md-dl-zip", name: base + "-md.zip", blob: zipBlob,
          label: "Скачать ZIP (MD + картинки)",
          note: res.images.length + " " + plural(res.images.length, "картинка", "картинки", "картинок")
        });
      } catch (e) {
        zipBlob = null;
      }
    }
    if (s.doc !== doc) return null;

    const stats = res.stats;
    const textChars = stats.textChars !== undefined ? stats.textChars : 0;
    const imgCount = stats.images ? ", " + stats.images + " " + plural(stats.images, "картинка", "картинки", "картинок") : "";
    if (textChars <= 1 && !stats.images) {
      setStatus("pdf2md", "В PDF не найдено ни текста, ни картинок. Возможно, это пустой файл.", "warn");
    } else if (textChars <= 1 && stats.images) {
      setStatus("pdf2md", "Готово: " + pagesWord(stats.pages) + imgCount + ". Текстовый слой не найден — страницы сохранены как изображения.", "warn");
    } else {
      let note = "";
      let kind = "ok";
      if (stats.images) {
        if (embed) {
          note = " Картинки встроены в .md (base64), размер файла " + fmtBytes(mdBlob.size) + ".";
        } else if (zipBlob) {
          note = " Картинки лежат в папке images/ — для переноса скачайте ZIP.";
        } else {
          note = " Картинки лежат в папке images/, но ZIP собрать не удалось — попробуйте ещё раз или включите встраивание.";
          kind = "warn";
        }
      }
      setStatus("pdf2md", "Готово: " + textChars + " " + plural(textChars, "символ", "символа", "символов") + " текста, " + pagesWord(stats.pages) + imgCount + "." + note, kind);
    }

    return {
      markdown: res.markdown,
      embed: embed,
      mdBlob: mdBlob,
      mdName: mdName,
      previewTruncated: prev.truncated
    };
  }

  el("file-pdf2md").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length) openFile(files[0]);
  });
  bindDrop("dz-pdf2md", (files) => { if (files.length) openFile(files[0]); });

  el("btn-pdf2md-clear").addEventListener("click", () => {
    const s = state;
    if (s.busy) return;
    s.token++;
    const old = s.doc;
    s.doc = null; s.file = null;
    resetUi();
    if (old) { try { old.destroy().catch(function () {}); } catch (e) {} }
    setStatus("pdf2md", "");
    syncButtons();
  });

  el("btn-pdf2md").addEventListener("click", async () => {
    const s = state;
    if (s.busy || !s.file || !s.doc) return;
    const doc = s.doc, file = s.file;
    const lib = await loadPdfJs();
    const base = safeBase(file.name);
    s.busy = true;
    s.result = null;
    hideResult(el("result-pdf2md"));
    revokeUrls();
    el("pdf2md-out").value = "";
    resetPreviewNote();
    syncButtons();
    setStatus("pdf2md", "Читаю PDF…");
    try {
      const res = await PdfMd.convert(doc, lib, {
        pageBreaks: el("pdf2md-pagebreaks").checked
      }, (msg) => { if (s.doc === doc) setStatus("pdf2md", msg); });
      if (s.doc !== doc) return;
      setStatus("pdf2md", "Формирую результат…");
      const result = await renderResult(res, base, doc);
      if (s.doc !== doc || !result) return;
      s.result = result;
    } catch (err) {
      if (s.doc === doc) setStatus("pdf2md", "Не удалось конвертировать: " + humanError(err), "error");
    } finally {
      s.busy = false;
      syncButtons();
    }
  });

  el("btn-pdf2md-copy").addEventListener("click", async () => {
    const s = state;
    const r = s.result;
    if (!r || s.busy) return;
    const copySize = r.embed ? r.mdBlob.size : r.markdown.length;
    if (copySize > COPY_MAX) {
      setStatus("pdf2md", "Markdown слишком большой для буфера обмена (" + fmtBytes(copySize) + ") — скачайте файл кнопкой «Скачать .md».", "warn");
      return;
    }
    const ta = el("pdf2md-out");
    try {
      /* в embed-режиме поле содержит сокращённый предпросмотр — копируем полный текст из Blob */
      let text;
      if (r.embed) text = await blobText(r.mdBlob);
      else text = r.previewTruncated ? r.markdown : (ta.value || r.markdown);
      if (!text) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          setStatus("pdf2md", "Markdown скопирован в буфер обмена.", "ok");
          return;
        }
        throw new Error("clipboard unavailable");
      } catch (e) {
        try {
          if (ta.value !== text) ta.value = text;
          ta.focus(); ta.select();
          const ok = document.execCommand("copy");
          setStatus("pdf2md", ok ? "Markdown скопирован в буфер обмена." : "Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", ok ? "ok" : "warn");
        } catch (e2) {
          setStatus("pdf2md", "Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", "warn");
        }
      }
    } catch (e) {
      setStatus("pdf2md", "Не удалось скопировать: " + humanError(e), "error");
    }
  });

  syncButtons();
})();
