/* Интерфейс вкладки «Сравнение текстов»: поля, опции, отрисовка результата, копирование и скачивание. */
(function () {
  "use strict";
  const TD = window.TextDiff;
  function $(id) { return document.getElementById(id); }
  const STORE_KEY = "andrewrush.text-diff.opts.v1";
  const SAMPLE_A = [
    "# Договор поставки",
    "",
    "Поставщик обязуется передать товар в течение 10 рабочих дней.",
    "Оплата производится в рублях на расчётный счёт поставщика.",
    "Срок действия договора — до 31 декабря 2026 года.",
    "",
    "## Ответственность сторон",
    "За просрочку поставки поставщик уплачивает пеню 0,1% за каждый день.",
    "Споры разрешаются в арбитражном суде по месту нахождения истца.",
    ""
  ].join("\n");
  const SAMPLE_B = [
    "# Договор поставки",
    "",
    "Поставщик обязуется передать товар в течение 14 рабочих дней.",
    "Оплата производится в рублях на расчётный счёт поставщика.",
    "Срок действия договора — до 31 декабря 2027 года.",
    "Условия доставки согласовываются сторонами в спецификации.",
    "",
    "## Ответственность сторон",
    "За просрочку поставки поставщик уплачивает пеню 0,2% за каждый день.",
    "Споры разрешаются в арбитражном суде по месту нахождения ответчика.",
    ""
  ].join("\n");

  const taA = $("text-a"), taB = $("text-b");
  const state = {
    view: "unified", context: "3", ignoreCase: false, ignoreWhitespace: false, words: true,
    result: null, unified: "", nameA: "original.txt", nameB: "modified.txt", dlUrl: null
  };
  let runSeq = 0;

  function setStatus(text, kind) {
    const el = $("status-diff");
    el.textContent = text;
    el.className = "status" + (kind ? " " + kind : "");
  }
  function fmtSim(v) { return String(v).replace(".", ","); }
  function stripExt(name) { return String(name).replace(/\.[^./\\]+$/, ""); }

  function loadOpts() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (o.view === "split" || o.view === "unified") state.view = o.view;
      if (["all", "3", "1", "0"].indexOf(String(o.context)) >= 0) state.context = String(o.context);
      if (typeof o.ignoreCase === "boolean") state.ignoreCase = o.ignoreCase;
      if (typeof o.ignoreWhitespace === "boolean") state.ignoreWhitespace = o.ignoreWhitespace;
      if (typeof o.words === "boolean") state.words = o.words;
    } catch (e) {}
  }
  function saveOpts() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        view: state.view, context: state.context,
        ignoreCase: state.ignoreCase, ignoreWhitespace: state.ignoreWhitespace, words: state.words
      }));
    } catch (e) {}
  }
  function applyOptsToControls() {
    $("view-unified").setAttribute("aria-pressed", state.view === "unified" ? "true" : "false");
    $("view-split").setAttribute("aria-pressed", state.view === "split" ? "true" : "false");
    $("diff-context").value = state.context;
    $("opt-case").checked = state.ignoreCase;
    $("opt-ws").checked = state.ignoreWhitespace;
    $("opt-words").checked = state.words;
  }

  function updateMeta(side) {
    const ta = side === "a" ? taA : taB;
    const txt = ta.value;
    const lines = TD.splitLines(txt).length;
    $("meta-" + side).textContent = lines + " " + TD.plural(lines, "строка", "строки", "строк") +
      " · " + txt.length + " " + TD.plural(txt.length, "символ", "символа", "символов");
  }
  function syncButtons() {
    const hasAny = taA.value.length > 0 || taB.value.length > 0;
    $("btn-diff").disabled = !(taA.value.trim() || taB.value.trim());
    $("btn-swap").disabled = !hasAny;
    $("btn-clear").disabled = !hasAny && !state.result;
  }
  function showFileName(side) {
    const fn = $("fname-" + side);
    const name = side === "a" ? state.nameA : state.nameB;
    const isDefault = name === "original.txt" || name === "modified.txt";
    fn.textContent = isDefault ? "" : name;
    fn.title = isDefault ? "" : name;
    fn.hidden = isDefault;
  }
  function revokeDl() {
    if (state.dlUrl) { try { URL.revokeObjectURL(state.dlUrl); } catch (e) {} state.dlUrl = null; }
  }
  function setDownload(url, filename) {
    const a = $("dl-diff");
    if (state.dlUrl && state.dlUrl !== url) { try { URL.revokeObjectURL(state.dlUrl); } catch (e) {} }
    state.dlUrl = url;
    a.href = url;
    a.download = filename;
  }

  function onInput(side) {
    updateMeta(side);
    syncButtons();
    if (state.result) setStatus("Текст изменился — нажмите «Сравнить» ещё раз.", "warn");
  }

  async function readFileText(file) {
    let text;
    if (typeof file.text === "function") text = await file.text();
    else {
      text = await new Promise(function (resolve, reject) {
        const fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result)); };
        fr.onerror = function () { reject(fr.error || new Error("read error")); };
        fr.readAsText(file);
      });
    }
    return String(text).replace(/^\ufeff/, "");
  }

  async function loadFile(side, file) {
    if (!file) return;
    let text;
    try {
      text = await readFileText(file);
    } catch (e) {
      setStatus("Не удалось прочитать файл «" + file.name + "»: " + (e && e.message ? e.message : e), "error");
      return;
    }
    const isA = side === "a";
    (isA ? taA : taB).value = text;
    state[isA ? "nameA" : "nameB"] = file.name || (isA ? "original.txt" : "modified.txt");
    showFileName(side);
    updateMeta(side);
    if (state.result) setStatus("Текст изменился — нажмите «Сравнить» ещё раз.", "warn");
    syncButtons();
  }

  function clearAll() {
    runSeq++;
    taA.value = ""; taB.value = "";
    state.result = null; state.unified = "";
    state.nameA = "original.txt"; state.nameB = "modified.txt";
    showFileName("a"); showFileName("b");
    revokeDl();
    $("dl-diff").href = "#";
    $("result-diff").hidden = true;
    $("diff-view").textContent = "";
    $("diff-stats").textContent = "";
    updateMeta("a"); updateMeta("b");
    syncButtons();
    setStatus("", "");
  }

  function addStat(cls, text) {
    const s = document.createElement("span");
    s.className = "stat" + (cls ? " " + cls : "");
    s.textContent = text;
    $("diff-stats").append(s);
  }
  function renderStats(res) {
    const box = $("diff-stats");
    box.textContent = "";
    const s = res.stats;
    addStat("stat-add", "+" + s.added + " добавлено");
    addStat("stat-del", "−" + s.removed + " удалено");
    addStat("stat-mod", "~" + s.changed + " изменено");
    addStat("stat-sim", "сходство " + fmtSim(s.similarity) + "%");
    addStat("", "строк: " + s.oldCount + " → " + s.newCount);
  }

  function spanEl(className, text) {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    return el;
  }
  function divEl(className) {
    const el = document.createElement("div");
    el.className = className;
    return el;
  }
  function appendSpans(el, spans, hlClass) {
    for (const sp of spans) {
      if (sp.t === "eq") el.append(document.createTextNode(sp.s));
      else {
        const s = document.createElement("span");
        s.className = hlClass;
        s.textContent = sp.s;
        el.append(s);
      }
    }
  }
  function emptyView(container, text) {
    const d = divEl("diff-empty");
    d.textContent = text;
    container.append(d);
  }

  function hunkText(oldStart, oldCount, newStart, newCount) {
    return "@@ -" + oldStart + "," + oldCount + " +" + newStart + "," + newCount + " @@";
  }
  function prefixCounts(entries) {
    const oldBefore = [1], newBefore = [1];
    for (let i = 0; i < entries.length; i++) {
      oldBefore.push(oldBefore[i] + (entries[i].type !== "+" ? 1 : 0));
      newBefore.push(newBefore[i] + (entries[i].type !== "-" ? 1 : 0));
    }
    return { oldBefore: oldBefore, newBefore: newBefore };
  }
  function makeUnifiedRow(e) {
    let cls = "u-row u-eq";
    if (e.type === "+") cls = "u-row u-add";
    else if (e.type === "-") cls = "u-row u-del";
    const row = divEl(cls);
    row.dataset.type = e.type;
    if (e.type === "+") {
      row.append(spanEl("ln", ""), spanEl("ln", String(e.newNo)), spanEl("mark", "+"));
    } else if (e.type === "-") {
      row.append(spanEl("ln", String(e.oldNo)), spanEl("ln", ""), spanEl("mark", "-"));
    } else {
      row.append(spanEl("ln", String(e.oldNo)), spanEl("ln", String(e.newNo)), spanEl("mark", " "));
    }
    const code = spanEl("code", "");
    if (e.type === "-" && state.words && e.oldSpans) appendSpans(code, e.oldSpans, "hl-del");
    else if (e.type === "+" && state.words && e.newSpans) appendSpans(code, e.newSpans, "hl-add");
    else code.textContent = e.type === "+" ? e.newText : e.oldText;
    row.append(code);
    return row;
  }

  function renderUnified(container, res) {
    const entries = TD.unifiedEntries(res);
    if (!entries.length) { emptyView(container, "Оба текста пусты — сравнивать нечего."); return; }
    if (res.stats.added + res.stats.removed + res.stats.changed === 0) {
      emptyView(container, "Различий не найдено — тексты совпадают" +
        ((state.ignoreCase || state.ignoreWhitespace) ? " с учётом выбранных настроек" : "") + ".");
      return;
    }
    if (state.context === "all") {
      const oc = res.stats.oldCount, nc = res.stats.newCount;
      const h = divEl("diff-hunk");
      h.textContent = hunkText(oc > 0 ? 1 : 0, oc, nc > 0 ? 1 : 0, nc);
      container.append(h);
      for (const e of entries) container.append(makeUnifiedRow(e));
      return;
    }
    const visible = TD.foldEntries(entries, state.context, function (e) { return e.type !== " "; }).visible;
    const before = prefixCounts(entries);
    const n = entries.length;
    let i = 0;
    while (i < n) {
      if (!visible[i]) {
        let j = i;
        while (j < n && !visible[j]) j++;
        const first = entries[i], last = entries[j - 1];
        const skipped = j - i;
        const f = divEl("u-fold");
        const span = document.createElement("span");
        span.textContent = "⋯ " + skipped + " " + TD.plural(skipped, "строка", "строки", "строк") +
          " без изменений (строки " + first.oldNo + "–" + last.oldNo + ") ⋯";
        f.append(span);
        container.append(f);
        i = j;
        continue;
      }
      let j = i;
      while (j < n && visible[j]) j++;
      let oldCount = 0, newCount = 0;
      for (let k = i; k < j; k++) {
        if (entries[k].type !== "+") oldCount++;
        if (entries[k].type !== "-") newCount++;
      }
      const oldStart = oldCount > 0 ? before.oldBefore[i] : Math.max(0, before.oldBefore[i] - 1);
      const newStart = newCount > 0 ? before.newBefore[i] : Math.max(0, before.newBefore[i] - 1);
      const h = divEl("diff-hunk");
      h.textContent = hunkText(oldStart, oldCount, newStart, newCount);
      container.append(h);
      for (let k = i; k < j; k++) container.append(makeUnifiedRow(entries[k]));
      i = j;
    }
  }

  function makeSideRow(e) {
    const row = divEl("sbs-row sbs-" + (e.type === "equal" ? "eq" : e.type));
    row.dataset.type = e.type;
    const oldLn = spanEl("ln old", e.oldNo ? String(e.oldNo) : "");
    const newLn = spanEl("ln new", e.newNo ? String(e.newNo) : "");
    const oldCode = spanEl("code old", "");
    const newCode = spanEl("code new", "");
    if (e.type === "equal") {
      oldCode.textContent = e.oldText;
      newCode.textContent = e.newText;
    } else {
      if (e.type === "mod" && state.words && e.oldSpans && e.newSpans) {
        appendSpans(oldCode, e.oldSpans, "hl-del");
        appendSpans(newCode, e.newSpans, "hl-add");
      } else {
        if (e.oldNo) oldCode.textContent = e.oldText;
        if (e.newNo) newCode.textContent = e.newText;
      }
    }
    if (!e.oldNo) oldCode.classList.add("is-empty");
    if (!e.newNo) newCode.classList.add("is-empty");
    row.append(oldLn, oldCode, newLn, newCode);
    return row;
  }

  function renderSplit(container, res) {
    const entries = TD.sideEntries(res);
    if (!entries.length) { emptyView(container, "Оба текста пусты — сравнивать нечего."); return; }
    if (res.stats.added + res.stats.removed + res.stats.changed === 0) {
      emptyView(container, "Различий не найдено — тексты совпадают" +
        ((state.ignoreCase || state.ignoreWhitespace) ? " с учётом выбранных настроек" : "") + ".");
      return;
    }
    const wrap = divEl("sbs-wrap");
    const head = divEl("sbs-head");
    ["", "Исходный текст", "", "Изменённый текст"].forEach(function (t) {
      const s = document.createElement("span");
      s.textContent = t;
      head.append(s);
    });
    wrap.append(head);
    const visible = TD.foldEntries(entries, state.context, function (e) { return e.type !== "equal"; }).visible;
    const n = entries.length;
    let i = 0;
    while (i < n) {
      if (!visible[i]) {
        let j = i;
        while (j < n && !visible[j]) j++;
        const first = entries[i], last = entries[j - 1];
        const skipped = j - i;
        const row = divEl("sbs-row sbs-fold");
        const span = document.createElement("span");
        span.textContent = "⋯ " + skipped + " " + TD.plural(skipped, "строка", "строки", "строк") +
          " без изменений (строки " + first.oldNo + "–" + last.oldNo + ") ⋯";
        row.append(span);
        wrap.append(row);
        i = j;
        continue;
      }
      let j = i;
      while (j < n && visible[j]) j++;
      for (let k = i; k < j; k++) wrap.append(makeSideRow(entries[k]));
      i = j;
    }
    container.append(wrap);
  }

  function renderView() {
    const view = $("diff-view");
    view.textContent = "";
    if (!state.result) return;
    if (state.view === "split") renderSplit(view, state.result);
    else renderUnified(view, state.result);
  }

  async function runDiff() {
    const a = taA.value, b = taB.value;
    if (!a.trim() && !b.trim()) {
      setStatus("Введите хотя бы один текст для сравнения.", "warn");
      return;
    }
    const seq = ++runSeq;
    setStatus("Сравниваю…", "");
    await new Promise(function (r) { setTimeout(r, 0); });
    if (seq !== runSeq) return;
    const t0 = performance.now();
    let res;
    try {
      res = TD.diffLines(a, b, { ignoreCase: state.ignoreCase, ignoreWhitespace: state.ignoreWhitespace });
    } catch (e) {
      setStatus("Не удалось сравнить: " + (e && e.message ? e.message : e), "error");
      return;
    }
    if (seq !== runSeq) return;
    state.result = res;
    state.unified = TD.buildUnified(res, { oldName: state.nameA, newName: state.nameB, context: 3 });
    const base = state.nameA === "original.txt" ? "text" : stripExt(state.nameA);
    setDownload(URL.createObjectURL(new Blob([state.unified], { type: "text/x-diff;charset=utf-8" })), base + "-diff.diff");
    $("result-diff").hidden = false;
    renderStats(res);
    renderView();
    const s = res.stats;
    const ms = Math.max(0, Math.round(performance.now() - t0));
    if (s.added + s.removed + s.changed === 0) {
      setStatus("Различий не найдено — тексты совпадают" +
        ((state.ignoreCase || state.ignoreWhitespace) ? " с учётом выбранных настроек" : "") + ".", "ok");
    } else {
      const parts = [];
      if (s.added) parts.push("+" + s.added + " " + TD.plural(s.added, "строка", "строки", "строк"));
      if (s.removed) parts.push("−" + s.removed + " " + TD.plural(s.removed, "строка", "строки", "строк"));
      if (s.changed) parts.push("~" + s.changed + " " + TD.plural(s.changed, "изменённая строка", "изменённые строки", "изменённых строк"));
      setStatus("Готово: " + parts.join(", ") + " · сходство " + fmtSim(s.similarity) + "% · " + ms + " мс.", "ok");
    }
  }

  async function copyUnified() {
    if (!state.result) return;
    const text = state.unified;
    const done = function () { setStatus("Unified diff скопирован в буфер обмена.", "ok"); };
    const fail = function () { setStatus("Не удалось скопировать — скачайте файл .diff.", "warn"); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        done();
        return;
      }
      throw new Error("clipboard unavailable");
    } catch (e) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.append(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) done(); else fail();
      } catch (e2) { fail(); }
    }
  }

  function swapTexts() {
    const va = taA.value, vb = taB.value;
    taA.value = vb; taB.value = va;
    const na = state.nameA, nb = state.nameB;
    state.nameA = nb; state.nameB = na;
    showFileName("a"); showFileName("b");
    updateMeta("a"); updateMeta("b");
    syncButtons();
    if (state.result) runDiff();
    else setStatus("Тексты поменяны местами.", "");
  }

  function loadSample() {
    taA.value = SAMPLE_A; taB.value = SAMPLE_B;
    state.nameA = "original.txt"; state.nameB = "modified.txt";
    showFileName("a"); showFileName("b");
    updateMeta("a"); updateMeta("b");
    syncButtons();
    runDiff();
  }

  /* События полей и файлов */
  ["a", "b"].forEach(function (side) {
    const ta = side === "a" ? taA : taB;
    ta.addEventListener("input", function () { onInput(side); });
    ta.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runDiff(); }
    });
    const fileInput = $("file-" + side);
    $("btn-file-" + side).addEventListener("click", function () { fileInput.click(); });
    fileInput.addEventListener("change", function (e) {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length) loadFile(side, files[0]);
    });
    const zone = $("editor-" + side);
    ["dragenter", "dragover"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        if (!e.dataTransfer) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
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
      if (files.length) loadFile(side, files[0]);
    });
  });
  document.addEventListener("dragover", function (e) { e.preventDefault(); });
  document.addEventListener("drop", function (e) { e.preventDefault(); });

  /* Кнопки и опции */
  $("btn-diff").addEventListener("click", function () { runDiff(); });
  $("btn-swap").addEventListener("click", swapTexts);
  $("btn-sample").addEventListener("click", loadSample);
  $("btn-clear").addEventListener("click", clearAll);
  $("btn-copy-diff").addEventListener("click", copyUnified);

  $("view-unified").addEventListener("click", function () {
    state.view = "unified"; applyOptsToControls(); saveOpts(); renderView();
  });
  $("view-split").addEventListener("click", function () {
    state.view = "split"; applyOptsToControls(); saveOpts(); renderView();
  });
  $("diff-context").addEventListener("change", function (e) {
    state.context = e.target.value; saveOpts(); renderView();
  });
  $("opt-case").addEventListener("change", function (e) {
    state.ignoreCase = e.target.checked; saveOpts(); if (state.result) runDiff();
  });
  $("opt-ws").addEventListener("change", function (e) {
    state.ignoreWhitespace = e.target.checked; saveOpts(); if (state.result) runDiff();
  });
  $("opt-words").addEventListener("change", function (e) {
    state.words = e.target.checked; saveOpts(); renderView();
  });

  loadOpts();
  applyOptsToControls();
  updateMeta("a"); updateMeta("b");
  syncButtons();
})();
