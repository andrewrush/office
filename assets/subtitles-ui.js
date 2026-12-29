/* Редактор субтитров SRT/VTT: интерфейс. Ядро — assets/subtitles-core.js.
   Всё выполняется локально в браузере, файлы никуда не отправляются. */
(function () {
  "use strict";
  const C = window.SubtitlesCore;

  function $(id) { return document.getElementById(id); }
  function errMsg(e) { return e && e.message ? e.message : String(e); }
  function plural(n, one, few, many) {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few;
    return many;
  }
  function baseName(name) {
    return String(name || "").replace(/\.[^./\\]+$/, "");
  }
  function fmtDur(ms) {
    return (Math.max(0, ms) / 1000).toFixed(1).replace(".", ",") + " с";
  }
  function fmtShift(sec) {
    return (Math.round(Math.abs(sec) * 10) / 10).toFixed(1).replace(".", ",");
  }

  const SAMPLE_SRT = [
    "1",
    "00:00:01,000 --> 00:00:04,200",
    "Привет! Это редактор субтитров.",
    "",
    "2",
    "00:00:04,500 --> 00:00:08,400",
    "Правьте текст и тайминги,",
    "сдвигайте все реплики разом.",
    "",
    "3",
    "00:00:08,800 --> 00:00:12,000",
    "Hello, subtitles!",
    ""
  ].join("\n");

  const state = {
    cues: [],
    nextUid: 1,
    format: "srt",
    sourceName: "",
    errors: [],
    selectedUid: null,
    videoUrl: null,
    dlUrl: null,
    rafId: 0
  };

  function setStatus(text, kind) {
    const el = $("status-sub");
    el.textContent = text;
    el.className = "status" + (kind ? " " + kind : "");
  }
  function findCue(uid) {
    for (let i = 0; i < state.cues.length; i++) if (state.cues[i].uid === uid) return state.cues[i];
    return null;
  }
  function hasBadTime() {
    return state.cues.some(function (c) { return c.badTime === true; });
  }
  function outputText() {
    const list = state.cues.map(function (c) {
      return { id: c.id || "", start: c.start, end: c.end, text: c.text, settings: c.settings || "" };
    });
    return state.format === "vtt" ? C.formatVtt(list) : C.formatSrt(list);
  }

  /* ---------- Отрисовка ---------- */
  function refreshCueRow(cue) {
    const root = document.querySelector('.cue[data-uid="' + cue.uid + '"]');
    if (!root) return;
    const dur = cue.end - cue.start;
    root.querySelector(".cue-dur").textContent = dur >= 0 ? fmtDur(dur) : "—";
    const issues = cue.badTime ? ["некорректное время"] : C.cueIssues(cue);
    root.querySelector(".cue-warn").textContent = issues.join(" · ");
    root.classList.toggle("is-bad", issues.length > 0);
    root.classList.toggle("is-selected", cue.uid === state.selectedUid);
  }
  function renderCues() {
    const box = $("cues");
    box.textContent = "";
    const has = state.cues.length > 0;
    box.hidden = !has;
    $("cue-empty").hidden = has;
    const sep = state.format === "vtt" ? "." : ",";

    state.cues.forEach(function (cue, idx) {
      const root = document.createElement("div");
      root.className = "cue";
      root.dataset.uid = String(cue.uid);

      const head = document.createElement("div");
      head.className = "cue-head";

      const num = document.createElement("span");
      num.className = "cue-num";
      num.textContent = String(idx + 1);

      const startIn = document.createElement("input");
      startIn.type = "text";
      startIn.className = "cue-time cue-start";
      startIn.value = C.formatTime(cue.start, sep);
      startIn.setAttribute("aria-label", "Начало реплики " + (idx + 1));
      startIn.spellcheck = false;
      startIn.autocomplete = "off";
      if (cue.badTime) startIn.classList.add("is-invalid");

      const arrow = document.createElement("span");
      arrow.className = "cue-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "→";

      const endIn = document.createElement("input");
      endIn.type = "text";
      endIn.className = "cue-time cue-end";
      endIn.value = C.formatTime(cue.end, sep);
      endIn.setAttribute("aria-label", "Конец реплики " + (idx + 1));
      endIn.spellcheck = false;
      endIn.autocomplete = "off";
      if (cue.badTime) endIn.classList.add("is-invalid");

      const dur = document.createElement("span");
      dur.className = "cue-dur";

      const warn = document.createElement("span");
      warn.className = "cue-warn";

      const spacer = document.createElement("span");
      spacer.className = "spacer";

      const del = document.createElement("button");
      del.type = "button";
      del.className = "cue-del";
      del.textContent = "×";
      del.title = "Удалить реплику";
      del.setAttribute("aria-label", "Удалить реплику " + (idx + 1));

      const ta = document.createElement("textarea");
      ta.className = "cue-text";
      ta.rows = 2;
      ta.spellcheck = false;
      ta.value = cue.text || "";
      ta.setAttribute("aria-label", "Текст реплики " + (idx + 1));

      function timeHandler(which, input) {
        const ms = C.parseTime(input.value);
        if (ms == null) {
          input.classList.add("is-invalid");
          cue.badTime = true;
          refreshCueRow(cue);
          updateStats();
          updateControls();
          setStatus("Некорректный таймкод «" + String(input.value).trim() + "»: используйте ЧЧ:ММ:СС,ммм (например, 00:01:23,450).", "warn");
          return;
        }
        input.classList.remove("is-invalid");
        cue.badTime = false;
        cue[which] = ms;
        refreshCueRow(cue);
        updateStats();
        updateControls();
        updateOverlay();
      }
      startIn.addEventListener("change", function () { timeHandler("start", startIn); });
      endIn.addEventListener("change", function () { timeHandler("end", endIn); });
      ta.addEventListener("input", function () {
        cue.text = ta.value;
        refreshCueRow(cue);
        updateStats();
        if (cue.uid === state.selectedUid) updateOverlay();
      });
      del.addEventListener("click", function (e) {
        e.stopPropagation();
        deleteCue(cue.uid);
      });
      root.addEventListener("click", function (e) {
        const t = e.target;
        if (t && t.closest && t.closest("input, textarea, button")) return;
        selectCue(cue.uid, true);
      });

      head.append(num, startIn, arrow, endIn, dur, warn, spacer, del);
      root.append(head, ta);
      box.append(root);
      refreshCueRow(cue);
    });
  }

  function renderParseErrors() {
    const box = $("parse-errors");
    box.textContent = "";
    if (!state.errors.length) { box.hidden = true; return; }
    box.hidden = false;
    state.errors.forEach(function (er) {
      const li = document.createElement("li");
      li.textContent = "Блок " + er.block + ": " + er.reason + (er.text ? " — «" + er.text + "»" : "");
      box.append(li);
    });
  }

  function updateStats() {
    const el = $("sub-stats");
    if (!state.cues.length) { el.textContent = ""; return; }
    let issues = 0;
    state.cues.forEach(function (c) { issues += c.badTime ? 1 : C.cueIssues(c).length; });
    const dur = C.totalDuration(state.cues);
    const n = state.cues.length;
    el.textContent = "· " + n + " " + plural(n, "реплика", "реплики", "реплик")
      + " · длительность " + C.formatTime(dur, ",")
      + (issues ? " · замечаний: " + issues : "");
  }

  function updateDownloadLabel() {
    $("btn-download").textContent = "Скачать ." + state.format;
  }

  function updateControls() {
    const has = state.cues.length > 0;
    const bad = hasBadTime();
    const busy = state.videoUrl || state.sourceName || state.errors.length > 0;
    $("btn-copy").disabled = !has || bad;
    $("btn-download").disabled = !has || bad;
    $("btn-shift").disabled = !has;
    $("format-select").disabled = !has;
    $("btn-clear").disabled = !has && !busy;
    $("btn-add").disabled = false;
  }

  /* ---------- Превью ---------- */
  function updateOverlay() {
    const overlay = $("sub-overlay");
    let cue = null;
    const v = $("preview-video");
    if (state.videoUrl && !v.hidden) {
      cue = C.cueAt(state.cues, Math.round((v.currentTime || 0) * 1000));
    } else {
      cue = state.selectedUid != null ? findCue(state.selectedUid) : null;
    }
    const text = cue ? C.previewText(cue.text) : "";
    if (text) {
      overlay.textContent = text;
      overlay.hidden = false;
    } else {
      overlay.textContent = "";
      overlay.hidden = true;
    }
  }

  function selectCue(uid, seek) {
    if (!findCue(uid)) return;
    state.selectedUid = uid;
    const box = $("cues");
    for (let i = 0; i < box.children.length; i++) {
      const el = box.children[i];
      el.classList.toggle("is-selected", Number(el.dataset.uid) === uid);
    }
    if (seek && state.videoUrl) {
      const v = $("preview-video");
      try { v.currentTime = findCue(uid).start / 1000; } catch (e) { /* метаданные ещё не загружены */ }
    }
    updateOverlay();
  }

  function videoTick() {
    state.rafId = 0;
    const v = $("preview-video");
    if (!state.videoUrl || v.paused || v.ended) return;
    updateOverlay();
    if (typeof window.requestAnimationFrame === "function") state.rafId = window.requestAnimationFrame(videoTick);
  }
  function stopVideoLoop() {
    if (state.rafId) {
      try { window.cancelAnimationFrame(state.rafId); } catch (e) { /* пусто */ }
      state.rafId = 0;
    }
  }

  function isVideoFile(file) {
    return !!file && ((file.type || "").indexOf("video/") === 0 || /\.(mp4|webm|mkv|mov|m4v|ogv|avi)$/i.test(file.name || ""));
  }

  function loadVideo(file) {
    if (!isVideoFile(file)) {
      setStatus("Не похоже на видео: " + (file.name || "файл") + ". Выберите MP4, WebM, MOV или MKV.", "warn");
      return;
    }
    const v = $("preview-video");
    try { v.pause(); } catch (e) { /* пусто */ }
    stopVideoLoop();
    if (state.videoUrl) {
      try { URL.revokeObjectURL(state.videoUrl); } catch (e) { /* пусто */ }
    }
    state.videoUrl = URL.createObjectURL(file);
    v.src = state.videoUrl;
    v.hidden = false;
    $("video-empty").hidden = true;
    $("video-name").textContent = file.name || "видео";
    $("video-name").title = file.name || "";
    try { v.load(); } catch (e) { /* пусто */ }
    updateControls();
    updateOverlay();
    setStatus("Видео загружено: " + (file.name || "видео") + ". Нажмите на реплику слева, чтобы перейти к её началу.", "ok");
  }

  /* ---------- Файлы ---------- */
  function decodeBytes(buf) {
    const u8 = new Uint8Array(buf);
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) {
      try { return new TextDecoder("utf-16le").decode(u8).replace(/^\uFEFF/, ""); } catch (e) { /* пусто */ }
    }
    if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) {
      try { return new TextDecoder("utf-16be").decode(u8).replace(/^\uFEFF/, ""); } catch (e) { /* пусто */ }
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(u8).replace(/^\uFEFF/, "");
    } catch (e) {
      try { return new TextDecoder("windows-1251").decode(u8); } catch (e2) { return new TextDecoder("utf-8").decode(u8); }
    }
  }

  function loadText(text, name) {
    const parsed = C.parseSubtitles(text);
    state.cues = parsed.cues.map(function (c) {
      return { uid: state.nextUid++, id: c.id, start: c.start, end: c.end, text: c.text, settings: c.settings, badTime: false };
    });
    state.errors = parsed.errors;
    state.format = parsed.format;
    state.sourceName = name || "";
    state.selectedUid = state.cues.length ? state.cues[0].uid : null;
    $("format-select").value = state.format;
    updateDownloadLabel();
    renderParseErrors();
    renderCues();
    updateStats();
    updateControls();
    updateOverlay();

    if (state.cues.length) {
      const n = state.cues.length;
      let msg = "Загружено " + n + " " + plural(n, "реплика", "реплики", "реплик") + " · формат " + state.format.toUpperCase();
      if (state.errors.length) msg += " · пропущено блоков: " + state.errors.length;
      setStatus(msg + ".", state.errors.length ? "warn" : "ok");
    } else if (state.errors.length) {
      setStatus("Не удалось разобрать файл: подходящих реплик нет (ошибок: " + state.errors.length + ").", "warn");
    } else {
      setStatus("В файле не найдено ни одной реплики.", "warn");
    }
  }

  function loadTextFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setStatus("Файл «" + (file.name || "файл") + "» больше 5 МБ — вероятно, это не субтитры.", "warn");
      return;
    }
    const name = file.name || "subtitles.txt";
    if (!/\.(srt|vtt|txt)$/i.test(name)) {
      setStatus("Формат не поддерживается: " + name + ". Откройте .srt, .vtt или .txt.", "warn");
      return;
    }
    file.arrayBuffer().then(function (buf) {
      loadText(decodeBytes(buf), name);
    }).catch(function (e) {
      setStatus("Не удалось прочитать файл: " + errMsg(e), "error");
    });
  }

  /* ---------- Действия ---------- */
  function addCue() {
    const last = state.cues[state.cues.length - 1];
    const start = last ? last.end + 2000 : 0;
    const cue = { uid: state.nextUid++, id: "", start: start, end: start + 2000, text: "Новая реплика", settings: "", badTime: false };
    state.cues.push(cue);
    state.selectedUid = cue.uid;
    renderCues();
    updateStats();
    updateControls();
    updateOverlay();
    const root = document.querySelector('.cue[data-uid="' + cue.uid + '"]');
    if (root) {
      const ta = root.querySelector(".cue-text");
      if (ta) { ta.focus(); ta.select(); }
      if (root.scrollIntoView) root.scrollIntoView({ block: "nearest" });
    }
    setStatus("Добавлена реплика в конец списка.", "ok");
  }

  function deleteCue(uid) {
    const idx = state.cues.findIndex(function (c) { return c.uid === uid; });
    if (idx < 0) return;
    state.cues.splice(idx, 1);
    if (state.selectedUid === uid) {
      state.selectedUid = state.cues.length ? state.cues[Math.min(idx, state.cues.length - 1)].uid : null;
    }
    renderCues();
    updateStats();
    updateControls();
    updateOverlay();
    setStatus("Реплика удалена.", "ok");
  }

  function applyShift() {
    if (!state.cues.length) {
      setStatus("Сначала откройте субтитры или добавьте реплику.", "warn");
      return;
    }
    const raw = String($("shift-sec").value == null ? "" : $("shift-sec").value).replace(",", ".").trim();
    const sec = Number(raw);
    if (!raw || !isFinite(sec)) {
      setStatus("Укажите сдвиг в секундах, например 1,5 или -2.", "warn");
      return;
    }
    if (sec === 0) {
      setStatus("Сдвиг равен нулю — ничего не изменилось.", "warn");
      return;
    }
    const delta = Math.round(sec * 1000);
    const res = C.shiftCues(state.cues, delta);
    state.cues = res.cues;
    state.cues.forEach(function (c) { c.badTime = false; });
    renderCues();
    updateStats();
    updateControls();
    updateOverlay();
    let msg = "Все реплики сдвинуты на " + (delta > 0 ? "+" : "−") + fmtShift(sec) + " с.";
    if (res.clamped) msg += " Прижато к нулю: " + res.clamped + ".";
    setStatus(msg, res.clamped ? "warn" : "ok");
  }

  async function copyResult() {
    if (!state.cues.length) { setStatus("Нечего копировать — сначала откройте субтитры.", "warn"); return; }
    if (hasBadTime()) { setStatus("Исправьте некорректные таймкоды перед копированием.", "warn"); return; }
    const text = outputText();
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        ta.setAttribute("readonly", "");
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (e2) { ok = false; }
    }
    const n = state.cues.length;
    if (ok) setStatus("Скопировано: " + n + " " + plural(n, "реплика", "реплики", "реплик") + " в формате " + state.format.toUpperCase() + ".", "ok");
    else setStatus("Не удалось скопировать автоматически — скачайте файл.", "warn");
  }

  function downloadResult() {
    if (!state.cues.length) { setStatus("Нечего скачивать — сначала откройте субтитры.", "warn"); return; }
    if (hasBadTime()) { setStatus("Исправьте некорректные таймкоды перед скачиванием.", "warn"); return; }
    const text = outputText();
    const base = state.sourceName ? baseName(state.sourceName) : "subtitles";
    const filename = (base || "subtitles") + "." + state.format;
    if (state.dlUrl) {
      try { URL.revokeObjectURL(state.dlUrl); } catch (e) { /* пусто */ }
    }
    state.dlUrl = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = $("dl-sub");
    a.href = state.dlUrl;
    a.download = filename;
    a.click();
    const n = state.cues.length;
    setStatus("Скачан " + filename + " (" + n + " " + plural(n, "реплика", "реплики", "реплик") + ", " + state.format.toUpperCase() + ").", "ok");
  }

  function clearAll() {
    stopVideoLoop();
    const v = $("preview-video");
    try { v.pause(); } catch (e) { /* пусто */ }
    v.removeAttribute("src");
    try { v.load(); } catch (e) { /* пусто */ }
    v.hidden = true;
    if (state.videoUrl) {
      try { URL.revokeObjectURL(state.videoUrl); } catch (e) { /* пусто */ }
      state.videoUrl = null;
    }
    $("video-empty").hidden = false;
    $("video-name").textContent = "только локально";
    $("video-name").title = "";
    $("video-input").value = "";
    $("file-input").value = "";
    $("shift-sec").value = "0";
    state.cues = [];
    state.errors = [];
    state.sourceName = "";
    state.selectedUid = null;
    state.format = "srt";
    $("format-select").value = "srt";
    updateDownloadLabel();
    renderParseErrors();
    renderCues();
    updateStats();
    updateControls();
    updateOverlay();
    setStatus("Всё очищено.", "ok");
  }

  /* ---------- События ---------- */
  function hasFiles(e) {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dt.types) {
      for (let i = 0; i < dt.types.length; i++) if (dt.types[i] === "Files") return true;
    }
    return false;
  }

  function bind() {
    const fileInput = $("file-input");
    $("btn-open").addEventListener("click", function () { fileInput.click(); });
    fileInput.addEventListener("change", function () {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (f) loadTextFile(f);
    });

    const videoInput = $("video-input");
    $("btn-video").addEventListener("click", function () { videoInput.click(); });
    videoInput.addEventListener("change", function () {
      const f = videoInput.files && videoInput.files[0];
      videoInput.value = "";
      if (f) loadVideo(f);
    });

    const v = $("preview-video");
    v.addEventListener("play", function () {
      if (!state.rafId && typeof window.requestAnimationFrame === "function") state.rafId = window.requestAnimationFrame(videoTick);
    });
    ["pause", "ended", "seeked", "timeupdate"].forEach(function (ev) {
      v.addEventListener(ev, function () {
        if (ev !== "timeupdate") stopVideoLoop();
        updateOverlay();
      });
    });
    v.addEventListener("error", function () {
      if (!state.videoUrl) return;
      setStatus("Не удалось воспроизвести видео: браузер не поддерживает этот формат или файл повреждён.", "warn");
    });

    $("btn-sample").addEventListener("click", function () { loadText(SAMPLE_SRT, "пример.srt"); });
    $("btn-clear").addEventListener("click", clearAll);
    $("btn-add").addEventListener("click", addCue);
    $("btn-shift").addEventListener("click", applyShift);
    $("shift-sec").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); applyShift(); }
    });
    $("format-select").addEventListener("change", function () {
      state.format = $("format-select").value === "vtt" ? "vtt" : "srt";
      updateDownloadLabel();
      updateControls();
      setStatus("Формат результата: " + state.format.toUpperCase() + (state.format === "vtt" ? " (заголовок WEBVTT, время через точку)." : " (нумерация реплик, время через запятую)."), "ok");
    });
    $("btn-copy").addEventListener("click", function () { copyResult(); });
    $("btn-download").addEventListener("click", downloadResult);

    // перетаскивание файлов в окно: видео — в превью, субтитры — в редактор
    let dragDepth = 0;
    document.addEventListener("dragenter", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      $("tool").classList.add("is-drag");
    });
    document.addEventListener("dragover", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    });
    document.addEventListener("dragleave", function (e) {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $("tool").classList.remove("is-drag");
    });
    document.addEventListener("drop", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      $("tool").classList.remove("is-drag");
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (!files.length) return;
      const vids = files.filter(isVideoFile);
      const subs = files.filter(function (f) { return !isVideoFile(f); });
      if (vids.length) loadVideo(vids[0]);
      if (subs.length) loadTextFile(subs[0]);
      else if (!vids.length) setStatus("Поддерживаются .srt, .vtt, .txt и видеофайлы.", "warn");
    });

    window.addEventListener("pagehide", function () {
      stopVideoLoop();
      if (state.videoUrl) { try { URL.revokeObjectURL(state.videoUrl); } catch (e) { /* пусто */ } }
      if (state.dlUrl) { try { URL.revokeObjectURL(state.dlUrl); } catch (e) { /* пусто */ } }
    });
  }

  function init() {
    if (!C || typeof C.parseSubtitles !== "function") {
      setStatus("Не загрузилось ядро редактора субтитров — обновите страницу.", "error");
      return;
    }
    bind();
    updateDownloadLabel();
    renderParseErrors();
    renderCues();
    updateStats();
    updateControls();
    updateOverlay();
  }

  init();
})();
