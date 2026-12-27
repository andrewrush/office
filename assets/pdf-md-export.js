/* PDF → Markdown: интерфейс вкладки «PDF → Markdown». */
(function () {
  "use strict";
  const state = { file: null, doc: null, busy: false, token: 0, urls: [], result: null };

  function el(id) { return document.getElementById(id); }
  function revokeUrls() {
    for (const u of state.urls) { try { URL.revokeObjectURL(u); } catch (e) {} }
    state.urls = [];
  }
  function resetUi() {
    el("pdf2md-workspace").hidden = true;
    el("pdf2md-info").textContent = "";
    el("pdf2md-out").value = "";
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
    el("btn-pdf2md-copy").disabled = s.busy || !el("pdf2md-out").value;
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
  }

  async function renderResult(res, base) {
    const box = el("result-pdf2md");
    hideResult(box);
    revokeUrls();
    const embed = el("pdf2md-embed").checked;
    const mdBlob = new Blob([res.finalMarkdown], { type: "text/markdown;charset=utf-8" });
    const mdName = base + ".md";
    const cards = [{ id: "pdf2md-dl-md", name: mdName, blob: mdBlob, label: "Скачать .md", note: embed && res.images.length ? "картинки встроены (base64)" : (res.images.length ? "ссылки на папку images/" : "без картинок") }];
    let zipBlob = null;
    if (res.images.length && !embed) {
      const zip = new JSZip();
      zip.file(mdName, res.markdown);
      for (const im of res.images) zip.file(im.name, im.blob);
      zipBlob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      cards.push({ id: "pdf2md-dl-zip", name: base + "-md.zip", blob: zipBlob, label: "Скачать ZIP (MD + картинки)", note: res.images.length + " " + plural(res.images.length, "картинка", "картинки", "картинок") });
    }
    for (const c of cards) addCard(box, c);
    el("pdf2md-out").value = res.finalMarkdown;
    const chars = res.finalMarkdown.replace(/\s+/g, " ").trim().length;
    const stats = res.stats;
    const textChars = stats.textChars !== undefined ? stats.textChars : chars;
    if (textChars <= 1 && !stats.images) {
      setStatus("pdf2md", "В PDF не найдено ни текста, ни картинок. Возможно, это пустой файл.", "warn");
    } else if (textChars <= 1 && stats.images) {
      setStatus("pdf2md", "Готово: " + pagesWord(stats.pages) + ", " + stats.images + " " + plural(stats.images, "картинка", "картинки", "картинок") + ". Текстовый слой не найден — страницы сохранены как изображения.", "warn");
    } else {
      const note = stats.images ? (zipBlob ? " Картинки лежат в папке images/ — для переноса скачайте ZIP." : "") : "";
      setStatus("pdf2md", "Готово: " + chars + " " + plural(chars, "символ", "символа", "символов") + ", " + pagesWord(stats.pages) + (stats.images ? ", " + stats.images + " " + plural(stats.images, "картинка", "картинки", "картинок") : "") + "." + note, zipBlob ? "ok" : "ok");
    }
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
    syncButtons();
    hideResult(el("result-pdf2md"));
    el("pdf2md-out").value = "";
    setStatus("pdf2md", "Читаю PDF…");
    try {
      const res = await PdfMd.convert(doc, lib, {
        embed: el("pdf2md-embed").checked,
        pageBreaks: el("pdf2md-pagebreaks").checked
      }, (msg) => { if (s.doc === doc) setStatus("pdf2md", msg); });
      if (s.doc !== doc) return;
      setStatus("pdf2md", "Формирую результат…");
      await renderResult(res, base);
      s.result = res;
    } catch (err) {
      setStatus("pdf2md", "Не удалось конвертировать: " + humanError(err), "error");
    } finally {
      s.busy = false;
      syncButtons();
    }
  });

  el("btn-pdf2md-copy").addEventListener("click", async () => {
    const ta = el("pdf2md-out");
    if (!ta.value || state.busy) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(ta.value);
        setStatus("pdf2md", "Markdown скопирован в буфер обмена.", "ok");
        return;
      }
      throw new Error("clipboard unavailable");
    } catch (e) {
      try {
        ta.focus(); ta.select();
        const ok = document.execCommand("copy");
        setStatus("pdf2md", ok ? "Markdown скопирован в буфер обмена." : "Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", ok ? "ok" : "warn");
      } catch (e2) {
        setStatus("pdf2md", "Не удалось скопировать автоматически — текст выделен, нажмите Ctrl+C.", "warn");
      }
    }
  });

  syncButtons();
})();
