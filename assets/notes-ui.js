/* Интерфейс «Заметок»: список, поиск, папки, редактор/предпросмотр Markdown,
   автосохранение в IndexedDB, экспорт .md/JSON и импорт. DOM только через textContent. */
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  const SEL_KEY = "andrewrush.notes.selected.v1";
  const STATE_KEY = "andrewrush.notes.view.v1";
  const SAVE_DELAY = 450;

  const state = {
    notes: [], activeId: null, view: "edit", query: "", folderFilter: "all",
    saveTimer: null, dirtyId: null, deleteArmed: false, deleteTimer: null,
    dlUrl: null, importBusy: false
  };

  function setStatus(text, kind) {
    const el = $("status-notes");
    el.textContent = text;
    el.className = "status" + (kind ? " " + kind : "");
  }
  function errMsg(e) { return e && e.message ? e.message : String(e); }
  function plural(n, one, few, many) {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function fmtDateTime(ts) {
    const d = new Date(ts);
    return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear() + ", " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function fmtListDate(ts) {
    const d = new Date(ts);
    const now = new Date();
    if (d.getFullYear() === now.getFullYear()) return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear();
  }
  function fmtTime(ts) {
    const d = new Date(ts);
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }
  function dateStamp(ts) {
    const d = new Date(ts);
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + "-" + pad2(d.getHours()) + pad2(d.getMinutes());
  }
  function newId() {
    return "n-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }
  function folderOf(note) { return String(note.folder || "").trim(); }
  function baseName(name) { return String(name || "").replace(/\.[^./\\]+$/, ""); }

  function normalizeNote(raw) {
    if (!raw || typeof raw !== "object") return null;
    let created = Number(raw.created), updated = Number(raw.updated);
    if (!isFinite(created) || created <= 0) created = Date.now();
    if (!isFinite(updated) || updated <= 0) updated = created;
    const id = (typeof raw.id === "string" && raw.id.trim()) ? raw.id.trim() : newId();
    return {
      id: id,
      title: typeof raw.title === "string" ? raw.title : "",
      body: typeof raw.body === "string" ? raw.body : "",
      folder: typeof raw.folder === "string" ? raw.folder : "",
      created: created,
      updated: updated
    };
  }
  function sortedNotes(list) {
    return list.slice().sort(function (a, b) {
      return (b.updated - a.updated) || (b.created - a.created) || a.id.localeCompare(b.id);
    });
  }
  function activeNote() {
    if (!state.activeId) return null;
    for (const n of state.notes) if (n.id === state.activeId) return n;
    return null;
  }
  function noteById(id) {
    for (const n of state.notes) if (n.id === id) return n;
    return null;
  }
  function snippetOf(text) {
    const s = String(text || "").replace(/\s+/g, " ").trim();
    return s ? s.slice(0, 120) : "Пустая заметка";
  }
  function titleOf(note) { return String(note.title || "").trim() || "Без названия"; }

  /* ---------- Markdown-предпросмотр (без innerHTML) ---------- */
  function safeLink(url) {
    return /^(https?:\/\/|mailto:)/i.test(String(url || "").trim());
  }
  function safeImage(url) {
    const u = String(url || "").trim();
    return /^https?:\/\//i.test(u) || /^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(u);
  }
  function mk(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function wrapNode(tag, node) {
    const w = document.createElement(tag);
    w.append(node);
    return w;
  }
  function appendInline(parent, runs) {
    for (const run of runs || []) {
      if (run.br) { parent.append(document.createElement("br")); continue; }
      if (run.image) {
        const alt = run.text || "изображение";
        if (safeImage(run.image)) {
          const img = document.createElement("img");
          img.src = run.image;
          img.alt = alt;
          img.loading = "lazy";
          img.referrerPolicy = "no-referrer";
          img.addEventListener("error", function () {
            const ph = mk("span", "md-img-missing", "[Изображение недоступно: " + alt + "]");
            if (img.parentNode) img.parentNode.replaceChild(ph, img);
          });
          parent.append(img);
        } else {
          parent.append(mk("span", "md-img-missing", "[Изображение: " + alt + "]"));
        }
        continue;
      }
      const text = run.text || "";
      if (!text) continue;
      let node = run.code ? mk("code", null, text) : document.createTextNode(text);
      if (run.bold) node = wrapNode("strong", node);
      if (run.italic) node = wrapNode("em", node);
      if (run.strike) node = wrapNode("del", node);
      if (run.link && safeLink(run.link)) {
        const a = document.createElement("a");
        a.href = run.link;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.append(node);
        node = a;
      }
      parent.append(node);
    }
  }
  function renderListBlock(block) {
    const list = mk("ul", "md-list");
    for (const item of block.items || []) {
      const li = mk("li", "md-list-item");
      li.style.marginLeft = (item.level * 18) + "px";
      if (item.task !== null && item.task !== undefined) {
        li.classList.add("md-task");
        if (item.task) li.classList.add("is-done");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.disabled = true;
        cb.checked = !!item.task;
        cb.tabIndex = -1;
        const txt = mk("span", "md-item-text");
        appendInline(txt, MdParse.parseInline(item.text));
        li.append(cb, txt);
      } else {
        const marker = mk("span", "md-marker", item.ordered ? (item.number || 1) + "." : "•");
        const txt = mk("span", "md-item-text");
        appendInline(txt, MdParse.parseInline(item.text));
        li.append(marker, txt);
      }
      list.append(li);
    }
    return list;
  }
  function renderBlocks(container, blocks) {
    for (const block of blocks || []) {
      if (!block) continue;
      switch (block.type) {
        case "heading": {
          const lvl = Math.min(6, Math.max(1, block.level || 1));
          const h = document.createElement("h" + lvl);
          appendInline(h, block.inline);
          container.append(h);
          break;
        }
        case "paragraph": {
          const p = document.createElement("p");
          appendInline(p, block.inline);
          container.append(p);
          break;
        }
        case "code": {
          const pre = document.createElement("pre");
          const code = mk("code", null, block.text || "");
          pre.append(code);
          container.append(pre);
          break;
        }
        case "list":
          container.append(renderListBlock(block));
          break;
        case "quote": {
          const q = document.createElement("blockquote");
          renderBlocks(q, block.blocks || []);
          container.append(q);
          break;
        }
        case "table": {
          const wrap = mk("div", "table-wrap");
          const table = document.createElement("table");
          const thead = document.createElement("thead");
          const trh = document.createElement("tr");
          (block.header || []).forEach(function (cell, idx) {
            const th = document.createElement("th");
            const align = (block.align || [])[idx];
            if (align && align !== "left") th.style.textAlign = align;
            appendInline(th, cell);
            trh.append(th);
          });
          thead.append(trh);
          table.append(thead);
          const tbody = document.createElement("tbody");
          (block.rows || []).forEach(function (row) {
            const tr = document.createElement("tr");
            row.forEach(function (cell, idx) {
              const td = document.createElement("td");
              const align = (block.align || [])[idx];
              if (align && align !== "left") td.style.textAlign = align;
              appendInline(td, cell);
              tr.append(td);
            });
            tbody.append(tr);
          });
          table.append(tbody);
          wrap.append(table);
          container.append(wrap);
          break;
        }
        case "hr":
          container.append(document.createElement("hr"));
          break;
        case "image": {
          const alt = block.alt || "";
          if (safeImage(block.src)) {
            const img = document.createElement("img");
            img.src = block.src;
            img.alt = alt;
            img.loading = "lazy";
            img.referrerPolicy = "no-referrer";
            img.addEventListener("error", function () {
              const ph = mk("span", "md-img-missing", "[Изображение недоступно: " + alt + "]");
              if (img.parentNode) img.parentNode.replaceChild(ph, img);
            });
            container.append(img);
          } else {
            container.append(mk("span", "md-img-missing", "[Изображение: " + (alt || block.src || "") + "]"));
          }
          break;
        }
        default:
          break;
      }
    }
  }
  function renderPreview() {
    const box = $("note-preview");
    box.textContent = "";
    const note = activeNote();
    if (!note) return;
    const src = String(note.body || "").replace(/\r\n?/g, "\n");
    if (!src.trim()) { box.append(mk("p", "md-empty", "Пустая заметка — начните писать в редакторе.")); return; }
    let blocks;
    try {
      blocks = (window.MdParse && MdParse.parseBlocks) ? MdParse.parseBlocks(src) : null;
    } catch (e) { blocks = null; }
    if (blocks) {
      renderBlocks(box, blocks);
    } else {
      const p = document.createElement("p");
      p.textContent = src;
      box.append(p);
    }
  }

  /* ---------- Состояние и отрисовка ---------- */
  function foldersList() {
    const map = {};
    for (const n of state.notes) {
      const f = folderOf(n);
      if (f) map[f] = true;
    }
    return Object.keys(map).sort(function (a, b) { return a.localeCompare(b, "ru"); });
  }
  function renderFolderControls() {
    const folders = foldersList();
    const sel = $("notes-folder-filter");
    const hasEmpty = state.notes.some(function (n) { return !folderOf(n); });
    if (state.folderFilter !== "all" && state.folderFilter !== "__none__" && folders.indexOf(state.folderFilter) < 0) state.folderFilter = "all";
    if (state.folderFilter === "__none__" && !hasEmpty) state.folderFilter = "all";
    sel.textContent = "";
    const optAll = document.createElement("option");
    optAll.value = "all"; optAll.textContent = "Все папки";
    sel.append(optAll);
    for (const f of folders) {
      const o = document.createElement("option");
      o.value = f; o.textContent = f;
      sel.append(o);
    }
    if (hasEmpty) {
      const o = document.createElement("option");
      o.value = "__none__"; o.textContent = "Без папки";
      sel.append(o);
    }
    sel.value = state.folderFilter;
    const dl = $("folder-list");
    dl.textContent = "";
    for (const f of folders) {
      const o = document.createElement("option");
      o.value = f;
      dl.append(o);
    }
  }
  function filteredNotes() {
    const q = state.query;
    const ff = state.folderFilter;
    const out = state.notes.filter(function (n) {
      const f = folderOf(n);
      if (ff === "__none__") { if (f) return false; }
      else if (ff !== "all") { if (f !== ff) return false; }
      if (!q) return true;
      const hay = (titleOf(n) + "\n" + n.body + "\n" + f).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    return sortedNotes(out);
  }
  function renderList() {
    const list = $("notes-list");
    list.textContent = "";
    const items = filteredNotes();
    const total = state.notes.length;
    const filtered = items.length !== total || state.query || state.folderFilter !== "all";
    $("notes-count").textContent = filtered
      ? items.length + " из " + total
      : total + " " + plural(total, "заметка", "заметки", "заметок");
    for (const n of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "note-item" + (n.id === state.activeId ? " is-active" : "");
      btn.dataset.id = n.id;
      const top = mk("div", "ni-top");
      const title = mk("span", "ni-title", titleOf(n));
      title.title = titleOf(n);
      top.append(title, mk("span", "ni-date", fmtListDate(n.updated)));
      btn.append(top);
      btn.append(mk("div", "ni-snippet", snippetOf(n.body)));
      const f = folderOf(n);
      if (f) btn.append(mk("span", "ni-folder", f));
      btn.addEventListener("click", function () { selectNote(n.id); });
      list.append(btn);
    }
    const empty = $("notes-list-empty");
    if (!items.length) {
      empty.hidden = false;
      empty.textContent = total === 0 ? "Заметок пока нет." : "Ничего не найдено.";
    } else {
      empty.hidden = true;
    }
  }
  function applyView() {
    const edit = state.view !== "preview";
    $("view-edit").setAttribute("aria-pressed", edit ? "true" : "false");
    $("view-preview").setAttribute("aria-pressed", edit ? "false" : "true");
    $("note-body").hidden = !edit;
    $("note-preview").hidden = edit;
    if (!edit) renderPreview();
  }
  function updateUpdatedLabel() {
    const note = activeNote();
    $("note-updated").textContent = note ? ("Изменено: " + fmtDateTime(note.updated)) : "";
  }
  function updateEditorVisibility() {
    const note = activeNote();
    $("note-editor").hidden = !note;
    $("notes-empty").hidden = !!note;
  }
  function disarmDelete() {
    if (state.deleteTimer) { clearTimeout(state.deleteTimer); state.deleteTimer = null; }
    state.deleteArmed = false;
    const btn = $("btn-delete-note");
    btn.textContent = "Удалить";
    btn.classList.remove("is-confirm");
  }
  function fillEditor() {
    const note = activeNote();
    if (!note) return;
    $("note-title").value = note.title;
    $("note-folder").value = note.folder;
    $("note-body").value = note.body;
    updateUpdatedLabel();
    applyView();
  }

  /* ---------- Сохранение ---------- */
  function markDirty(note) {
    state.dirtyId = note.id;
    setStatus("Сохраняю…", "");
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      state.saveTimer = null;
      saveActive();
    }, SAVE_DELAY);
    if (state.view === "preview") renderPreview();
  }
  function saveActive() {
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    const note = activeNote();
    if (!note) return Promise.resolve();
    const snapshot = {
      id: note.id, title: note.title, body: note.body, folder: note.folder,
      created: note.created, updated: Date.now()
    };
    note.updated = snapshot.updated;
    state.dirtyId = null;
    updateUpdatedLabel();
    renderList();
    renderFolderControls();
    return NotesDB.put(snapshot).then(function () {
      if (!state.dirtyId && !state.saveTimer) setStatus("Сохранено · " + fmtTime(snapshot.updated), "ok");
    }).catch(function (e) {
      setStatus("Не удалось сохранить: " + errMsg(e) + ". Проверьте, доступно ли хранилище браузера.", "error");
    });
  }
  async function flushSave() {
    if (state.saveTimer || state.dirtyId) await saveActive();
  }

  /* ---------- Выбор, создание, удаление ---------- */
  async function selectNote(id, opts) {
    opts = opts || {};
    if (id === state.activeId && !opts.force) return;
    await flushSave();
    const note = noteById(id);
    if (!note) return;
    state.activeId = id;
    disarmDelete();
    try { localStorage.setItem(SEL_KEY, id); } catch (e) {}
    fillEditor();
    renderFolderControls();
    renderList();
    updateEditorVisibility();
    if (opts.focusTitle) $("note-title").focus();
  }
  async function createNote(data) {
    data = data || {};
    await flushSave();
    disarmDelete();
    const now = Date.now();
    let folder = typeof data.folder === "string" ? data.folder : "";
    if (typeof data.folder === "undefined") {
      if (state.folderFilter !== "all" && state.folderFilter !== "__none__") folder = state.folderFilter;
      else folder = "";
    }
    const note = {
      id: newId(), title: typeof data.title === "string" ? data.title : "",
      body: typeof data.body === "string" ? data.body : "", folder: folder,
      created: now, updated: now
    };
    try {
      await NotesDB.put(note);
    } catch (e) {
      setStatus("Не удалось создать заметку: " + errMsg(e), "error");
      return null;
    }
    state.notes.push(note);
    state.activeId = note.id;
    state.query = "";
    $("notes-search").value = "";
    try { localStorage.setItem(SEL_KEY, note.id); } catch (e2) {}
    fillEditor();
    renderFolderControls();
    renderList();
    updateEditorVisibility();
    if (data.focusTitle) $("note-title").focus();
    setStatus("Заметка создана.", "ok");
    return note;
  }
  async function deleteActive() {
    const note = activeNote();
    if (!note) return;
    const id = note.id;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    if (state.dirtyId === id) state.dirtyId = null;
    disarmDelete();
    try {
      await NotesDB.remove(id);
    } catch (e) {
      setStatus("Не удалось удалить заметку: " + errMsg(e), "error");
      return;
    }
    state.notes = state.notes.filter(function (n) { return n.id !== id; });
    const rest = sortedNotes(state.notes);
    state.activeId = rest.length ? rest[0].id : null;
    try {
      if (state.activeId) localStorage.setItem(SEL_KEY, state.activeId);
      else localStorage.removeItem(SEL_KEY);
    } catch (e2) {}
    const next = activeNote();
    if (next) {
      fillEditor();
      renderFolderControls();
      renderList();
      updateEditorVisibility();
    } else {
      $("note-editor").hidden = true;
      $("notes-empty").hidden = false;
      $("notes-list").textContent = "";
      $("notes-count").textContent = "0 заметок";
      $("notes-list-empty").hidden = false;
      $("notes-list-empty").textContent = "Заметок пока нет.";
      renderFolderControls();
    }
    setStatus("Заметка удалена.", "ok");
  }
  function onDeleteClick() {
    const note = activeNote();
    if (!note) return;
    if (!state.deleteArmed) {
      state.deleteArmed = true;
      const btn = $("btn-delete-note");
      btn.textContent = "Точно удалить?";
      btn.classList.add("is-confirm");
      setStatus("Нажмите «Точно удалить?» ещё раз, чтобы удалить заметку.", "warn");
      state.deleteTimer = setTimeout(disarmDelete, 4000);
      return;
    }
    deleteActive();
  }

  /* ---------- Скачивание и импорт ---------- */
  function downloadBlob(blob, filename) {
    if (state.dlUrl) { try { URL.revokeObjectURL(state.dlUrl); } catch (e) {} }
    state.dlUrl = URL.createObjectURL(blob);
    const a = $("dl-notes");
    a.href = state.dlUrl;
    a.download = filename;
    a.click();
  }
  function mdFileName(note) {
    let slug = String(note.title || "").trim()
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-. ]+|[-. ]+$/g, "")
      .slice(0, 60);
    if (!slug) slug = "note-" + dateStamp(note.updated || Date.now());
    return slug + ".md";
  }
  async function exportMarkdown() {
    const note = activeNote();
    if (!note) return;
    await flushSave();
    const title = String(note.title || "").trim();
    const body = String(note.body || "").replace(/\r\n?/g, "\n").replace(/\s+$/, "");
    let content;
    if (title) {
      const head = "# " + title;
      content = body.indexOf(head) === 0 ? body + "\n" : head + "\n\n" + body + "\n";
      if (!body) content = head + "\n";
    } else {
      content = body ? body + "\n" : "";
    }
    const name = mdFileName(note);
    downloadBlob(new Blob([content], { type: "text/markdown;charset=utf-8" }), name);
    setStatus("Файл скачан: " + name, "ok");
  }
  async function exportJson() {
    await flushSave();
    const data = {
      app: "andrewrush-notes", version: 1, exportedAt: new Date().toISOString(),
      notes: sortedNotes(state.notes).map(function (n) {
        return { id: n.id, title: n.title, body: n.body, folder: folderOf(n), created: n.created, updated: n.updated };
      })
    };
    const name = "notes-backup-" + dateStamp(Date.now()) + ".json";
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }), name);
    setStatus("Экспортировано заметок: " + state.notes.length + " (" + name + ").", "ok");
  }
  function readFileText(file) {
    if (typeof file.text === "function") return file.text();
    return new Promise(function (resolve, reject) {
      const fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error("read error")); };
      fr.readAsText(file);
    });
  }
  async function importOneFile(file) {
    if (!file || state.importBusy) return;
    state.importBusy = true;
    try {
      await flushSave();
      const raw = (await readFileText(file)).replace(/^\ufeff/, "");
      const lower = String(file.name || "").toLowerCase();
      const isJson = /\.json$/.test(lower) || /^\s*[\[{]/.test(raw);
      if (!isJson) {
        let title = baseName(file.name || "note");
        const hm = /^\s*#\s+(.+?)\s*$/m.exec(raw);
        if (hm) title = hm[1].trim();
        const note = await createNote({ title: title, body: raw.replace(/\r\n?/g, "\n"), folder: state.folderFilter !== "all" && state.folderFilter !== "__none__" ? state.folderFilter : "" });
        if (note) setStatus("Импортирована заметка из «" + (file.name || "файл") + "».", "ok");
        return;
      }
      let obj;
      try { obj = JSON.parse(raw); }
      catch (e) { setStatus("Не удалось прочитать JSON: " + errMsg(e), "error"); return; }
      let arr = null;
      if (Array.isArray(obj)) arr = obj;
      else if (obj && Array.isArray(obj.notes)) arr = obj.notes;
      if (!arr) { setStatus("В JSON нет списка заметок (ожидается поле notes).", "error"); return; }
      let added = 0, updated = 0, skipped = 0;
      const writes = [];
      const seen = {};
      for (const item of arr) {
        const n = normalizeNote(item);
        if (!n) { skipped++; continue; }
        if (seen[n.id]) n.id = newId();
        seen[n.id] = true;
        const existing = noteById(n.id);
        if (!existing) {
          state.notes.push(n);
          writes.push(n);
          added++;
        } else if (n.updated > existing.updated) {
          existing.title = n.title; existing.body = n.body; existing.folder = n.folder;
          existing.created = Math.min(existing.created, n.created); existing.updated = n.updated;
          writes.push({ id: existing.id, title: existing.title, body: existing.body, folder: existing.folder, created: existing.created, updated: existing.updated });
          updated++;
        } else {
          skipped++;
        }
      }
      if (writes.length) {
        try { await NotesDB.putMany(writes); }
        catch (e) {
          await loadFromDb(false);
          setStatus("Не удалось сохранить импорт: " + errMsg(e), "error");
          return;
        }
      }
      renderFolderControls();
      renderList();
      if (!activeNote() && state.notes.length) {
        const first = sortedNotes(state.notes)[0];
        state.activeId = first.id;
        fillEditor();
        updateEditorVisibility();
        renderList();
      } else if (activeNote()) {
        fillEditor();
      }
      const total = added + updated;
      if (total > 0) setStatus("Импорт: добавлено " + added + ", обновлено " + updated + (skipped ? ", пропущено " + skipped : "") + ".", "ok");
      else setStatus("Новых заметок нет: пропущено " + skipped + ".", "warn");
    } catch (e) {
      setStatus("Не удалось импортировать: " + errMsg(e), "error");
    } finally {
      state.importBusy = false;
    }
  }

  /* ---------- Загрузка ---------- */
  async function loadFromDb(initial) {
    let all;
    try {
      all = await NotesDB.getAll();
    } catch (e) {
      setStatus("Не удалось открыть хранилище заметок: " + errMsg(e) + ". Заметки не будут сохраняться.", "error");
      all = [];
    }
    const map = {};
    for (const raw of all) {
      const n = normalizeNote(raw);
      if (n) map[n.id] = n;
    }
    state.notes = Object.keys(map).map(function (k) { return map[k]; });
    if (initial) {
      let want = null;
      try { want = localStorage.getItem(SEL_KEY); } catch (e) {}
      const sorted = sortedNotes(state.notes);
      state.activeId = (want && map[want]) ? want : (sorted.length ? sorted[0].id : null);
      try {
        const v = localStorage.getItem(STATE_KEY);
        if (v === "preview") state.view = "preview";
      } catch (e2) {}
    } else if (state.activeId && !map[state.activeId]) {
      const sorted = sortedNotes(state.notes);
      state.activeId = sorted.length ? sorted[0].id : null;
    }
    if (activeNote()) fillEditor();
    else { $("note-editor").hidden = true; $("notes-empty").hidden = false; }
    renderFolderControls();
    renderList();
    updateEditorVisibility();
  }

  /* ---------- События ---------- */
  function bind() {
    $("notes-search").addEventListener("input", function (e) {
      state.query = String(e.target.value || "").trim().toLowerCase();
      renderList();
    });
    $("notes-folder-filter").addEventListener("change", function (e) {
      state.folderFilter = e.target.value || "all";
      renderList();
    });
    $("btn-new-note").addEventListener("click", function () { createNote({ focusTitle: true }); });
    $("btn-new-note-empty").addEventListener("click", function () { createNote({ focusTitle: true }); });
    $("btn-delete-note").addEventListener("click", onDeleteClick);
    $("btn-download-md").addEventListener("click", exportMarkdown);
    $("btn-export-json").addEventListener("click", exportJson);
    $("btn-import-json").addEventListener("click", function () { $("file-import").click(); });
    $("file-import").addEventListener("change", function (e) {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length) importOneFile(files[0]);
    });
    $("view-edit").addEventListener("click", function () {
      state.view = "edit";
      try { localStorage.setItem(STATE_KEY, "edit"); } catch (e) {}
      applyView();
    });
    $("view-preview").addEventListener("click", function () {
      state.view = "preview";
      try { localStorage.setItem(STATE_KEY, "preview"); } catch (e) {}
      applyView();
    });

    $("note-title").addEventListener("input", function (e) {
      const note = activeNote(); if (!note) return;
      note.title = e.target.value;
      renderList();
      markDirty(note);
    });
    $("note-folder").addEventListener("input", function (e) {
      const note = activeNote(); if (!note) return;
      note.folder = e.target.value;
      renderFolderControls();
      renderList();
      markDirty(note);
    });
    $("note-body").addEventListener("input", function (e) {
      const note = activeNote(); if (!note) return;
      note.body = e.target.value;
      renderList();
      markDirty(note);
    });
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        if (activeNote()) saveActive();
      }
    });
    window.addEventListener("beforeunload", function () {
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
      const note = activeNote();
      if (note && state.dirtyId === note.id) {
        note.updated = Date.now();
        try { NotesDB.put({ id: note.id, title: note.title, body: note.body, folder: note.folder, created: note.created, updated: note.updated }); } catch (e) {}
      }
    });
  }

  async function init() {
    if (!window.NotesDB || !NotesDB.isAvailable()) {
      setStatus("IndexedDB недоступен в этом браузере — заметки не смогут сохраняться.", "error");
    }
    bind();
    $("notes-empty").hidden = false;
    await loadFromDb(true);
  }

  init();
})();
