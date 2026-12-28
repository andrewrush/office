/* Интерфейс редактора таблиц: сетка contenteditable, строка формул, листы,
   открытие CSV/XLSX, экспорт CSV/XLSX, сортировка, операции со строками/столбцами. */
(function () {
  "use strict";
  function $(id) { return document.getElementById(id); }
  function errMsg(e) { return e && e.message ? e.message : String(e); }
  const DEFAULT_ROWS = 30;
  const DEFAULT_COLS = 10;
  const MAX_RENDER_COLS = 100;
  const MAX_RENDER_CELLS = 12000;
  const ROW_CAP_STEP = 200;
  const MAX_ROWS = (window.TablesXlsx && TablesXlsx.MAX_ROWS) || 5000;
  const MAX_COLS = (window.TablesXlsx && TablesXlsx.MAX_COLS) || 200;
  const RECOMPUTE_DELAY = 70;

  const state = {
    sheets: [{ name: "Лист1", rows: [] }],
    active: 0,
    selected: { row: 0, col: 0 },
    rowCap: ROW_CAP_STEP,
    dims: { rows: DEFAULT_ROWS, cols: DEFAULT_COLS, dataRows: 0 },
    display: [],
    errors: [],
    recomputeTimer: null,
    editing: null,
    fxOrig: null,
    fileBase: "table",
    fileLabel: "Новый файл",
    dlUrl: null
  };

  function curSheet() { return state.sheets[state.active]; }
  function setStatus(text, kind) {
    const el = $("status-tables");
    el.textContent = text;
    el.className = "status" + (kind ? " " + kind : "");
  }
  function baseName(name) { return String(name || "").replace(/\.[^./\\]+$/, ""); }
  function safeFileBase(name) {
    const s = String(name || "table").replace(/[\\/:*?"<>|]+/g, " ").trim();
    return s || "table";
  }
  function sanitizeSheetName(name, used) {
    let s = String(name || "").replace(/[\\/?*\[\]:]/g, " ").replace(/\s+/g, " ").trim();
    if (!s) s = "Лист1";
    if (s.length > 31) s = s.slice(0, 31).trim();
    let base = s, n = 2;
    while (used && used[s.toLowerCase()]) {
      const suffix = " " + n;
      s = base.slice(0, 31 - suffix.length) + suffix;
      n++;
    }
    if (used) used[s.toLowerCase()] = true;
    return s;
  }
  function rawAt(sheet, r, c) {
    const row = sheet.rows[r];
    return row && row[c] != null ? String(row[c]) : "";
  }
  function setRaw(sheet, r, c, value) {
    if (r < 0 || c < 0 || r >= MAX_ROWS || c >= MAX_COLS) return;
    while (sheet.rows.length <= r) sheet.rows.push([]);
    const row = sheet.rows[r];
    while (row.length <= c) row.push("");
    row[c] = String(value == null ? "" : value);
  }
  function maxCols(rows) {
    let m = 0;
    for (const row of rows || []) if (row && row.length > m) m = row.length;
    return m;
  }
  function isErrorText(v) {
    const E = TablesCore.ERR;
    return v === E.DIV0 || v === E.NAME || v === E.VALUE || v === E.REF || v === E.CYCLE || v === E.SYNTAX || v === E.NUM;
  }
  function dispAt(r, c) {
    const d = state.display;
    return d && d[r] && d[r][c] != null ? String(d[r][c]) : "";
  }
  function recompute() {
    let res;
    try {
      res = TablesCore.evaluateGrid(curSheet().rows);
    } catch (e) {
      res = { display: [], errors: [] };
    }
    state.display = res.display || [];
    state.errors = res.errors || [];
    return res;
  }
  function cellEl(r, c) {
    const tb = $("grid").tBodies[0];
    if (!tb || !tb.rows[r]) return null;
    return tb.rows[r].children[c + 1] || null;
  }
  function placeCaretEnd(el) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) { /* игнорируем */ }
  }

  /* ---------- Размеры сетки ---------- */
  function computeDims() {
    const s = curSheet();
    const dataRows = s.rows.length;
    const dataCols = maxCols(s.rows);
    const cols = Math.min(Math.max(DEFAULT_COLS, dataCols), MAX_RENDER_COLS);
    let rows = Math.min(Math.max(DEFAULT_ROWS, dataRows), state.rowCap);
    if (rows * cols > MAX_RENDER_CELLS) rows = Math.max(10, Math.floor(MAX_RENDER_CELLS / cols));
    return { rows: rows, cols: cols, dataRows: dataRows, dataCols: dataCols };
  }

  /* ---------- Отрисовка ---------- */
  function renderGrid() {
    const s = curSheet();
    recompute();
    const dims = computeDims();
    state.dims = dims;
    const wrap = $("grid-wrap");
    const keepTop = wrap.scrollTop, keepLeft = wrap.scrollLeft;
    const grid = $("grid");
    grid.textContent = "";

    const thead = document.createElement("thead");
    const trh = document.createElement("tr");
    const corner = document.createElement("th");
    corner.className = "corner";
    corner.scope = "col";
    corner.setAttribute("aria-label", "Номера строк и столбцов");
    trh.append(corner);
    for (let c = 0; c < dims.cols; c++) {
      const th = document.createElement("th");
      th.scope = "col";
      th.className = "col-head";
      th.dataset.c = String(c);
      th.textContent = TablesCore.colToName(c);
      th.title = "Столбец " + TablesCore.colToName(c);
      trh.append(th);
    }
    thead.append(trh);
    grid.append(thead);

    const tbody = document.createElement("tbody");
    const frag = document.createDocumentFragment();
    for (let r = 0; r < dims.rows; r++) {
      const tr = document.createElement("tr");
      const rh = document.createElement("th");
      rh.scope = "row";
      rh.className = "row-head";
      rh.dataset.r = String(r);
      rh.textContent = String(r + 1);
      tr.append(rh);
      for (let c = 0; c < dims.cols; c++) {
        const td = document.createElement("td");
        td.className = "cell";
        td.contentEditable = "true";
        td.spellcheck = false;
        td.dataset.r = String(r);
        td.dataset.c = String(c);
        const raw = rawAt(s, r, c);
        const disp = dispAt(r, c);
        td.textContent = disp;
        if (raw[0] === "=" && raw.length > 1) td.classList.add("has-formula");
        if (isErrorText(disp)) td.classList.add("has-error");
        tr.append(td);
      }
      frag.append(tr);
    }
    tbody.append(frag);
    grid.append(tbody);

    wrap.scrollTop = keepTop;
    wrap.scrollLeft = keepLeft;
    updateSelectionUI();
    updateMoreRowsButton();
  }
  function updateMoreRowsButton() {
    const btn = $("btn-more-rows");
    const dims = state.dims;
    const more = dims.dataRows > state.rowCap && state.rowCap < MAX_ROWS;
    btn.hidden = !more;
    if (more) {
      const left = Math.min(dims.dataRows - state.rowCap, ROW_CAP_STEP);
      btn.textContent = "Показать ещё строки (+" + left + ")";
    }
  }
  function updateSelectionUI() {
    const grid = $("grid");
    const sel = state.selected;
    const old = grid.querySelectorAll(".selected, .hl");
    for (let i = 0; i < old.length; i++) old[i].classList.remove("selected", "hl");
    if (!sel) {
      $("cell-ref").textContent = "—";
      $("fx-input").value = "";
      return;
    }
    const td = cellEl(sel.row, sel.col);
    if (td) td.classList.add("selected");
    const ch = grid.querySelector('thead th.col-head[data-c="' + sel.col + '"]');
    if (ch) ch.classList.add("hl");
    const rh = grid.querySelector('tbody th.row-head[data-r="' + sel.row + '"]');
    if (rh) rh.classList.add("hl");
    $("cell-ref").textContent = TablesCore.colToName(sel.col) + (sel.row + 1);
    if (document.activeElement !== $("fx-input")) {
      $("fx-input").value = rawAt(curSheet(), sel.row, sel.col);
    }
  }
  function selectCell(r, c) {
    const dims = state.dims;
    if (!dims) return;
    r = Math.max(0, Math.min(dims.rows - 1, r));
    c = Math.max(0, Math.min(dims.cols - 1, c));
    state.selected = { row: r, col: c };
    updateSelectionUI();
  }
  function updateCellLook(td, raw, disp) {
    if (!td) return;
    td.classList.toggle("has-formula", raw[0] === "=" && raw.length > 1);
    td.classList.toggle("has-error", isErrorText(disp));
  }
  function refreshDisplays(skipEl) {
    const s = curSheet();
    const cells = $("grid").querySelectorAll("td.cell");
    for (let i = 0; i < cells.length; i++) {
      const td = cells[i];
      if (td === skipEl) continue;
      if (state.editing && state.editing.el === td) continue;
      const r = +td.dataset.r, c = +td.dataset.c;
      const disp = dispAt(r, c);
      if (td.textContent !== disp) td.textContent = disp;
      updateCellLook(td, rawAt(s, r, c), disp);
    }
  }
  function scheduleRecompute(skipEl) {
    if (state.recomputeTimer) clearTimeout(state.recomputeTimer);
    state.recomputeTimer = setTimeout(function () {
      state.recomputeTimer = null;
      recompute();
      refreshDisplays(skipEl);
    }, RECOMPUTE_DELAY);
  }
  function flushRecompute() {
    if (state.recomputeTimer) {
      clearTimeout(state.recomputeTimer);
      state.recomputeTimer = null;
    }
    recompute();
  }

  /* ---------- Редактирование ячеек ---------- */
  function onGridFocusIn(e) {
    const td = e.target && e.target.closest ? e.target.closest("td.cell") : null;
    if (!td || !$("grid").contains(td)) return;
    const r = +td.dataset.r, c = +td.dataset.c;
    const raw = rawAt(curSheet(), r, c);
    state.editing = { r: r, c: c, el: td, orig: raw };
    selectCell(r, c);
    if (td.textContent !== raw) {
      td.textContent = raw;
      placeCaretEnd(td);
    }
  }
  function commitEditing() {
    if (!state.editing) return;
    const e = state.editing;
    state.editing = null;
    if (e.el && $("grid").contains(e.el)) {
      setRaw(curSheet(), e.r, e.c, e.el.textContent.replace(/\r/g, ""));
    }
  }
  function onGridFocusOut(e) {
    const td = e.target && e.target.closest ? e.target.closest("td.cell") : null;
    if (!td || !state.editing || state.editing.el !== td) return;
    if (!$("grid").contains(td)) { state.editing = null; return; }
    const r = state.editing.r, c = state.editing.c;
    const raw = td.textContent.replace(/\r/g, "");
    setRaw(curSheet(), r, c, raw);
    state.editing = null;
    flushRecompute();
    const disp = dispAt(r, c);
    if ($("grid").contains(td)) {
      td.textContent = disp;
      updateCellLook(td, raw, disp);
    }
    refreshDisplays(null);
    if (state.selected && state.selected.row === r && state.selected.col === c && document.activeElement !== $("fx-input")) {
      $("fx-input").value = raw;
    }
  }
  function onGridInput(e) {
    const td = e.target && e.target.closest ? e.target.closest("td.cell") : null;
    if (!td) return;
    if (!state.editing || state.editing.el !== td) {
      const r0 = +td.dataset.r, c0 = +td.dataset.c;
      state.editing = { r: r0, c: c0, el: td, orig: rawAt(curSheet(), r0, c0) };
      selectCell(r0, c0);
    }
    const r = state.editing.r, c = state.editing.c;
    const text = td.textContent.replace(/\r/g, "");
    setRaw(curSheet(), r, c, text);
    td.classList.toggle("has-formula", text[0] === "=" && text.length > 1);
    if (state.selected && state.selected.row === r && state.selected.col === c && document.activeElement !== $("fx-input")) {
      $("fx-input").value = text;
    }
    scheduleRecompute(td);
  }
  function onGridKeyDown(e) {
    const td = e.target && e.target.closest ? e.target.closest("td.cell") : null;
    if (!td) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      moveFocus(1, 0);
    } else if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      moveFocus(0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      if (state.editing && state.editing.el === td) {
        e.preventDefault();
        const r = state.editing.r, c = state.editing.c, orig = state.editing.orig;
        setRaw(curSheet(), r, c, orig);
        state.editing = null;
        flushRecompute();
        td.textContent = dispAt(r, c);
        updateCellLook(td, orig, dispAt(r, c));
        refreshDisplays(null);
        if (state.selected && state.selected.row === r && state.selected.col === c) $("fx-input").value = orig;
        td.blur();
      }
    }
  }
  function moveFocus(dr, dc) {
    const sel = state.selected;
    if (!sel) return;
    const dims = state.dims;
    let r = sel.row + dr, c = sel.col + dc;
    if (dr === 0 && dc === 1 && c >= dims.cols) { c = 0; r++; }
    if (dr === 0 && dc === -1 && c < 0) { c = dims.cols - 1; r--; }
    if (r < 0) r = 0;
    if (r >= dims.rows) {
      const s = curSheet();
      if (s.rows.length >= MAX_ROWS) {
        setStatus("Достигнут предел строк (" + MAX_ROWS + ").", "warn");
        return;
      }
      const need = Math.min(MAX_ROWS, r + 1);
      while (s.rows.length < need) s.rows.push([]);
      if (s.rows.length > state.rowCap) state.rowCap = Math.min(MAX_ROWS, s.rows.length);
      renderGrid();
    }
    focusCell(r, c);
  }
  function focusCell(r, c) {
    const td = cellEl(r, c);
    if (!td) return;
    td.focus();
    if (td.scrollIntoView) {
      try { td.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (e) { /* старые браузеры */ }
    }
  }
  function onGridPaste(e) {
    const td = e.target && e.target.closest ? e.target.closest("td.cell") : null;
    if (!td) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const text = cd.getData("text/plain") || "";
    const hasTab = text.indexOf("\t") >= 0;
    const looksTable = hasTab || (/\r?\n/.test(text) && /[,;]/.test(text));
    if (!looksTable) return;
    let parsed;
    if (hasTab) parsed = TablesCore.parseCSV(text, "\t");
    else parsed = TablesCore.parseCSV(text, TablesCore.detectDelimiter(text).delimiter);
    const block = parsed.rows.filter(function (row) { return row.length > 1 || (row[0] != null && row[0] !== ""); });
    if (!block.length) return;
    e.preventDefault();
    const startR = +td.dataset.r, startC = +td.dataset.c;
    const s = curSheet();
    let insertedRows = 0, insertedCols = 0;
    for (let i = 0; i < block.length; i++) {
      if (startR + i >= MAX_ROWS) break;
      insertedRows = i + 1;
      for (let j = 0; j < block[i].length; j++) {
        if (startC + j >= MAX_COLS) break;
        if (j + 1 > insertedCols) insertedCols = j + 1;
        setRaw(s, startR + i, startC + j, block[i][j]);
      }
    }
    if (state.editing && state.editing.el === td) state.editing = null;
    if (s.rows.length > state.rowCap) state.rowCap = Math.min(MAX_ROWS, Math.max(state.rowCap, s.rows.length));
    state.selected = { row: startR, col: startC };
    renderGrid();
    setStatus("Вставлен блок " + insertedRows + "×" + insertedCols + " в " + TablesCore.colToName(startC) + (startR + 1) + ".", "ok");
  }
  function onGridClick(e) {
    const th = e.target && e.target.closest ? e.target.closest("thead th.col-head, tbody th.row-head") : null;
    if (!th) return;
    const sel = state.selected || { row: 0, col: 0 };
    if (th.classList.contains("col-head")) focusCell(sel.row, +th.dataset.c);
    else focusCell(+th.dataset.r, sel.col);
  }

  /* ---------- Строка формул ---------- */
  function onFxFocus() {
    const sel = state.selected;
    if (!sel) return;
    state.fxOrig = rawAt(curSheet(), sel.row, sel.col);
  }
  function onFxInput() {
    const sel = state.selected;
    if (!sel) return;
    const s = curSheet();
    const val = $("fx-input").value;
    setRaw(s, sel.row, sel.col, val);
    const td = cellEl(sel.row, sel.col);
    if (td && document.activeElement !== td) {
      td.textContent = val;
      td.classList.toggle("has-formula", val[0] === "=" && val.length > 1);
    }
    scheduleRecompute(td);
  }
  function commitFx() {
    const sel = state.selected;
    if (!sel || state.fxOrig == null) return;
    const s = curSheet();
    const val = $("fx-input").value;
    setRaw(s, sel.row, sel.col, val);
    state.fxOrig = null;
    flushRecompute();
    refreshDisplays(null);
    const td = cellEl(sel.row, sel.col);
    if (td) {
      const disp = dispAt(sel.row, sel.col);
      td.textContent = disp;
      updateCellLook(td, val, disp);
    }
  }
  function onFxKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      commitFx();
      $("fx-input").blur();
      const sel = state.selected;
      if (sel) moveFocus(1, 0);
    } else if (e.key === "Escape") {
      if (state.fxOrig != null && state.selected) {
        e.preventDefault();
        const sel = state.selected;
        const orig = state.fxOrig;
        state.fxOrig = null;
        setRaw(curSheet(), sel.row, sel.col, orig);
        $("fx-input").value = orig;
        flushRecompute();
        refreshDisplays(null);
        const td = cellEl(sel.row, sel.col);
        if (td) {
          td.textContent = dispAt(sel.row, sel.col);
          updateCellLook(td, orig, dispAt(sel.row, sel.col));
        }
        $("fx-input").blur();
      }
    }
  }

  /* ---------- Операции со строками и столбцами ---------- */
  function insertRow() {
    commitEditing();
    const s = curSheet();
    if (s.rows.length >= MAX_ROWS) { setStatus("Достигнут предел строк (" + MAX_ROWS + ").", "warn"); return; }
    const sel = state.selected || { row: s.rows.length - 1, col: 0 };
    let newRow;
    if (sel.row + 1 >= s.rows.length) {
      s.rows.push([]);
      newRow = s.rows.length - 1;
    } else {
      s.rows.splice(sel.row + 1, 0, []);
      newRow = sel.row + 1;
    }
    if (s.rows.length > state.rowCap) state.rowCap = Math.min(MAX_ROWS, state.rowCap + 1);
    state.selected = { row: Math.min(newRow, MAX_ROWS - 1), col: Math.max(0, Math.min(sel.col, state.dims.cols - 1)) };
    renderGrid();
    focusCell(state.selected.row, state.selected.col);
    setStatus("Добавлена строка " + (newRow + 1) + ".", "ok");
  }
  function insertCol() {
    commitEditing();
    const s = curSheet();
    const sel = state.selected || { row: 0, col: 0 };
    const mc = maxCols(s.rows);
    if (mc >= MAX_COLS) { setStatus("Достигнут предел столбцов (" + MAX_COLS + ").", "warn"); return; }
    const at = sel.col + 1 <= mc ? sel.col + 1 : mc;
    for (const row of s.rows) {
      if (!Array.isArray(row)) continue;
      while (row.length < at) row.push("");
      row.splice(at, 0, "");
    }
    const row = Math.min(sel.row, Math.max(0, state.dims.rows - 1));
    state.selected = { row: row, col: at };
    renderGrid();
    focusCell(row, at);
    setStatus("Добавлен столбец " + TablesCore.colToName(at) + ".", "ok");
  }
  function deleteRow() {
    commitEditing();
    const s = curSheet();
    const sel = state.selected;
    if (!sel) return;
    if (sel.row >= s.rows.length) {
      setStatus("Строка " + (sel.row + 1) + " пуста — нечего удалять.", "warn");
      return;
    }
    s.rows.splice(sel.row, 1);
    const row = Math.max(0, Math.min(sel.row, s.rows.length - 1));
    state.selected = { row: row, col: sel.col };
    renderGrid();
    focusCell(Math.min(row, state.dims.rows - 1), sel.col);
    setStatus("Удалена строка " + (sel.row + 1) + ".", "ok");
  }
  function deleteCol() {
    commitEditing();
    const s = curSheet();
    const sel = state.selected;
    if (!sel) return;
    const mc = maxCols(s.rows);
    if (sel.col >= mc) {
      setStatus("Столбец " + TablesCore.colToName(sel.col) + " пуст — нечего удалять.", "warn");
      return;
    }
    for (const row of s.rows) {
      if (Array.isArray(row) && sel.col < row.length) row.splice(sel.col, 1);
    }
    const newMc = maxCols(s.rows);
    const col = Math.max(0, Math.min(sel.col, Math.max(0, newMc - 1)));
    state.selected = { row: Math.min(sel.row, Math.max(0, state.dims.rows - 1)), col: col };
    renderGrid();
    focusCell(state.selected.row, col);
    setStatus("Удалён столбец " + TablesCore.colToName(sel.col) + ".", "ok");
  }

  /* ---------- Сортировка ---------- */
  function sortActive(dir) {
    commitEditing();
    const s = curSheet();
    const sel = state.selected || { row: 0, col: 0 };
    const col = sel.col;
    if (!s.rows.length || maxCols(s.rows) <= col) {
      setStatus("Столбец " + TablesCore.colToName(col) + " пуст — сортировать нечего.", "warn");
      return;
    }
    flushRecompute();
    const display = state.display;
    const valueAt = function (r, c) {
      return display[r] && display[r][c] != null ? display[r][c] : "";
    };
    const hasHeader = $("opt-header").checked;
    const sorted = TablesCore.sortRows(s.rows, col, dir, hasHeader, valueAt);
    s.rows = sorted;
    renderGrid();
    const label = TablesCore.colToName(col);
    setStatus("Столбец " + label + " отсортирован " + (dir === "desc" ? "по убыванию" : "по возрастанию") + (hasHeader ? " (первая строка — заголовок)." : "."), "ok");
  }

  /* ---------- Листы ---------- */
  function renderSheetTabs() {
    const box = $("sheet-tabs");
    box.textContent = "";
    state.sheets.forEach(function (s, idx) {
      const wrapEl = document.createElement("div");
      wrapEl.className = "sheet-tab-wrap" + (idx === state.active ? " is-active" : "");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sheet-tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", idx === state.active ? "true" : "false");
      btn.dataset.idx = String(idx);
      btn.textContent = s.name;
      btn.title = "Лист «" + s.name + "» (двойной клик — переименовать)";
      wrapEl.append(btn);
      if (idx === state.active && state.sheets.length > 1) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "sheet-del";
        del.title = "Удалить лист";
        del.setAttribute("aria-label", "Удалить лист " + s.name);
        del.textContent = "×";
        del.addEventListener("click", function (e) {
          e.stopPropagation();
          deleteSheet(idx);
        });
        wrapEl.append(del);
      }
      box.append(wrapEl);
    });
  }
  function uniqueSheetName(name, selfIdx) {
    const used = {};
    state.sheets.forEach(function (s, i) {
      if (i !== selfIdx) used[String(s.name).toLowerCase()] = true;
    });
    return sanitizeSheetName(name, used);
  }
  function startRenameTab(btn, idx) {
    const wrapEl = btn.parentNode;
    const input = document.createElement("input");
    input.className = "sheet-rename";
    input.value = state.sheets[idx].name;
    input.maxLength = 31;
    input.setAttribute("aria-label", "Новое имя листа");
    wrapEl.replaceChild(input, btn);
    input.focus();
    input.select();
    let done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      if (commit) {
        const v = input.value.trim();
        if (v && v !== state.sheets[idx].name) {
          const prev = state.sheets[idx].name;
          const name = uniqueSheetName(v, idx);
          if (name !== prev) {
            state.sheets[idx].name = name;
            setStatus("Лист «" + prev + "» переименован в «" + name + "».", "ok");
          }
        }
      }
      renderSheetTabs();
    }
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("click", function (e) { e.stopPropagation(); });
    input.addEventListener("dblclick", function (e) { e.stopPropagation(); });
    input.addEventListener("blur", function () { finish(true); });
  }
  function switchSheet(idx) {
    if (idx < 0 || idx >= state.sheets.length || idx === state.active) return;
    commitEditing();
    state.active = idx;
    state.selected = { row: 0, col: 0 };
    state.editing = null;
    $("grid-wrap").scrollTop = 0;
    $("grid-wrap").scrollLeft = 0;
    renderAll();
    setStatus("Открыт лист «" + state.sheets[idx].name + "».", "ok");
  }
  function addSheet() {
    commitEditing();
    const used = {};
    state.sheets.forEach(function (s) { used[String(s.name).toLowerCase()] = true; });
    let n = state.sheets.length + 1, name = "Лист " + n;
    while (used[name.toLowerCase()]) { n++; name = "Лист " + n; }
    state.sheets.push({ name: name, rows: [] });
    state.active = state.sheets.length - 1;
    state.selected = { row: 0, col: 0 };
    state.editing = null;
    $("grid-wrap").scrollTop = 0;
    $("grid-wrap").scrollLeft = 0;
    renderAll();
    setStatus("Добавлен лист «" + name + "».", "ok");
  }
  function deleteSheet(idx) {
    if (state.sheets.length <= 1) return;
    commitEditing();
    const name = state.sheets[idx].name;
    state.sheets.splice(idx, 1);
    if (state.active >= state.sheets.length) state.active = state.sheets.length - 1;
    if (state.active > idx) state.active--;
    state.selected = { row: 0, col: 0 };
    state.editing = null;
    renderAll();
    setStatus("Лист «" + name + "» удалён.", "ok");
  }

  /* ---------- Файлы ---------- */
  function updateFileName() {
    $("file-name").textContent = state.fileLabel || "Новый файл";
  }
  function renderAll() {
    renderSheetTabs();
    renderGrid();
    updateFileName();
  }
  function gridScrollTopAll() {
    $("grid-wrap").scrollTop = 0;
    $("grid-wrap").scrollLeft = 0;
  }
  function sheetInfo() {
    const ur = TablesCore.usedRange(curSheet().rows);
    return { nRows: ur.nRows, nCols: ur.nCols };
  }
  function truncateRows(rows) {
    let truncated = false;
    let out = rows || [];
    if (out.length > MAX_ROWS) { out = out.slice(0, MAX_ROWS); truncated = true; }
    out = out.map(function (row) {
      const r = Array.isArray(row) ? row.map(function (v) { return v == null ? "" : String(v); }) : [];
      if (r.length > MAX_COLS) { truncated = true; return r.slice(0, MAX_COLS); }
      return r;
    });
    return { rows: out, truncated: truncated };
  }
  function decodeBytes(buf) {
    const b = new Uint8Array(buf);
    if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder("utf-16le").decode(b);
    if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) {
      try { return new TextDecoder("utf-16be").decode(b); } catch (e) { /* fallback ниже */ }
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(b); }
    catch (e) {
      try { return new TextDecoder("windows-1251").decode(b); }
      catch (e2) { return new TextDecoder("utf-8").decode(b); }
    }
  }
  async function openFile(file) {
    if (!file) return;
    commitEditing();
    setStatus("Открываю «" + file.name + "»…", "");
    try {
      const buf = await file.arrayBuffer();
      const b = new Uint8Array(buf);
      if (b.length >= 2 && b[0] === 0xD0 && b[1] === 0xCF) {
        setStatus("Формат .xls (Excel 97–2003) не поддерживается — пересохраните файл как .xlsx или CSV.", "error");
        return;
      }
      if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4B && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)) {
        if (!window.TablesXlsx || !window.JSZip) throw new Error("модуль XLSX не загрузился");
        const res = await TablesXlsx.readXlsx(buf, window.JSZip);
        const used = {};
        const sheets = (res.sheets || []).map(function (sh) {
          const tr = truncateRows(sh.rows || []);
          const ur = TablesCore.usedRange(tr.rows);
          return { name: sanitizeSheetName(sh.name, used), rows: ur.data, __trunc: tr.truncated };
        });
        let truncated = !!res.truncated;
        const clean = sheets.map(function (sh) {
          if (sh.__trunc) truncated = true;
          return { name: sh.name, rows: sh.rows };
        });
        if (!clean.length) clean.push({ name: "Лист1", rows: [] });
        state.sheets = clean;
        state.active = 0;
        state.selected = { row: 0, col: 0 };
        state.rowCap = ROW_CAP_STEP;
        state.editing = null;
        state.fileBase = baseName(file.name) || "table";
        state.fileLabel = file.name;
        gridScrollTopAll();
        renderAll();
        const info = sheetInfo();
        const msg = "Открыт XLSX «" + file.name + "»: листов " + clean.length + ", строк " + info.nRows + ", столбцов " + info.nCols + ".";
        if (truncated) setStatus(msg + " Файл больше лимита (" + MAX_ROWS + " строк / " + MAX_COLS + " столбцов) — лишнее не загружено.", "warn");
        else setStatus(msg, "ok");
        return;
      }
      const text = decodeBytes(buf);
      const parsed = TablesCore.parseCSV(text);
      const tr = truncateRows(parsed.rows);
      const norm = TablesCore.usedRange(tr.rows);
      const used = {};
      const sheetName = sanitizeSheetName(baseName(file.name) || "Лист1", used);
      state.sheets = [{ name: sheetName, rows: norm.data }];
      state.active = 0;
      state.selected = { row: 0, col: 0 };
      state.rowCap = ROW_CAP_STEP;
      state.editing = null;
      state.fileBase = baseName(file.name) || "table";
      state.fileLabel = file.name;
      gridScrollTopAll();
      renderAll();
      const delim = parsed.delimiter === "\t" ? "табуляция" : "«" + parsed.delimiter + "»";
      let msg = "Открыт CSV «" + file.name + "»: строк " + norm.nRows + ", столбцов " + norm.nCols + ", разделитель " + delim + ".";
      if (tr.truncated) setStatus(msg + " Файл больше лимита — лишнее не загружено.", "warn");
      else setStatus(msg, "ok");
    } catch (e) {
      setStatus("Не удалось открыть файл: " + errMsg(e), "error");
    }
  }
  function downloadBlob(blob, filename) {
    if (state.dlUrl) { try { URL.revokeObjectURL(state.dlUrl); } catch (e) { /* пусто */ } }
    state.dlUrl = URL.createObjectURL(blob);
    const a = $("dl-tables");
    a.href = state.dlUrl;
    a.download = filename;
    a.click();
  }
  function exportCsv() {
    commitEditing();
    const s = curSheet();
    const ur = TablesCore.usedRange(s.rows);
    if (!ur.nRows || !ur.nCols) {
      setStatus("Таблица пуста — нечего скачивать в CSV.", "warn");
      return;
    }
    flushRecompute();
    const outRows = [];
    for (let r = 0; r < ur.nRows; r++) {
      const row = [];
      for (let c = 0; c < ur.nCols; c++) row.push(dispAt(r, c));
      outRows.push(row);
    }
    const delim = $("csv-delim").value || ";";
    const csv = "\ufeff" + TablesCore.formatCSV(outRows, delim);
    const filename = safeFileBase(state.fileBase) + ".csv";
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), filename);
    setStatus("Скачан CSV: " + filename + " (" + ur.nRows + " строк, " + ur.nCols + " столбцов).", "ok");
  }
  async function exportXlsx() {
    commitEditing();
    if (!window.TablesXlsx || !window.JSZip) {
      setStatus("Модуль XLSX не загрузился.", "error");
      return;
    }
    const sheets = state.sheets.map(function (sh) {
      const ur = TablesCore.usedRange(sh.rows || []);
      return { name: sh.name, rows: ur.data };
    });
    const any = sheets.some(function (sh) { return sh.rows.length > 0; });
    if (!any) {
      setStatus("Таблица пуста — нечего скачивать в XLSX.", "warn");
      return;
    }
    try {
      setStatus("Собираю XLSX…", "");
      const blob = await TablesXlsx.writeXlsx(sheets, window.JSZip, TablesCore.evaluateGrid);
      const filename = safeFileBase(state.fileBase) + ".xlsx";
      downloadBlob(blob, filename);
      setStatus("Скачан XLSX: " + filename + " (листов: " + sheets.length + ").", "ok");
    } catch (e) {
      setStatus("Не удалось собрать XLSX: " + errMsg(e), "error");
    }
  }
  function loadSample() {
    commitEditing();
    const rows = [
      ["Товар", "Кол-во", "Цена", "Сумма"],
      ["Яблоки", "10", "120", "=B2*C2"],
      ["Груши", "5", "180", "=B3*C3"],
      ["Бананы", "8", "90", "=B4*C4"],
      ["", "", "Итого", "=SUM(D2:D4)"],
      ["", "", "Среднее", "=AVERAGE(D2:D4)"],
      ["", "", "Макс", "=MAX(D2:D4)"],
      ["", "", "Со скидкой 10%", "=ROUND(D5*0.9;2)"]
    ];
    state.sheets = [{ name: "Пример", rows: rows }];
    state.active = 0;
    state.selected = { row: 4, col: 3 };
    state.rowCap = ROW_CAP_STEP;
    state.editing = null;
    state.fileBase = "sample";
    state.fileLabel = "Пример (не сохранён)";
    gridScrollTopAll();
    renderAll();
    setStatus("Загружен пример: формулы =B2*C2, =SUM(D2:D4), =AVERAGE(D2:D4), =MAX(D2:D4), =ROUND(…;2) уже посчитаны.", "ok");
  }
  function clearTable() {
    commitEditing();
    state.sheets = [{ name: "Лист1", rows: [] }];
    state.active = 0;
    state.selected = { row: 0, col: 0 };
    state.rowCap = ROW_CAP_STEP;
    state.editing = null;
    state.fileBase = "table";
    state.fileLabel = "Новый файл";
    gridScrollTopAll();
    renderAll();
    setStatus("Таблица очищена.", "ok");
  }

  /* ---------- События ---------- */
  function bind() {
    $("btn-open").addEventListener("click", function () { $("file-open").click(); });
    $("file-open").addEventListener("change", function (e) {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length) openFile(files[0]);
    });
    $("btn-download-csv").addEventListener("click", exportCsv);
    $("btn-download-xlsx").addEventListener("click", exportXlsx);
    $("btn-sample").addEventListener("click", loadSample);
    $("btn-clear").addEventListener("click", clearTable);
    $("btn-add-row").addEventListener("click", insertRow);
    $("btn-add-col").addEventListener("click", insertCol);
    $("btn-del-row").addEventListener("click", deleteRow);
    $("btn-del-col").addEventListener("click", deleteCol);
    $("btn-sort-asc").addEventListener("click", function () { sortActive("asc"); });
    $("btn-sort-desc").addEventListener("click", function () { sortActive("desc"); });
    $("btn-add-sheet").addEventListener("click", addSheet);
    $("btn-more-rows").addEventListener("click", function () {
      state.rowCap = Math.min(MAX_ROWS, state.rowCap + ROW_CAP_STEP);
      renderGrid();
    });

    const tabs = $("sheet-tabs");
    tabs.addEventListener("click", function (e) {
      const b = e.target && e.target.closest ? e.target.closest(".sheet-tab") : null;
      if (b) switchSheet(+b.dataset.idx);
    });
    tabs.addEventListener("dblclick", function (e) {
      const b = e.target && e.target.closest ? e.target.closest(".sheet-tab") : null;
      if (b) startRenameTab(b, +b.dataset.idx);
    });

    const grid = $("grid");
    grid.addEventListener("focusin", onGridFocusIn);
    grid.addEventListener("focusout", onGridFocusOut);
    grid.addEventListener("input", onGridInput);
    grid.addEventListener("keydown", onGridKeyDown);
    grid.addEventListener("paste", onGridPaste);
    grid.addEventListener("click", onGridClick);

    const fx = $("fx-input");
    fx.addEventListener("focus", onFxFocus);
    fx.addEventListener("input", onFxInput);
    fx.addEventListener("keydown", onFxKeyDown);
    fx.addEventListener("blur", commitFx);

    const wrap = $("grid-wrap");
    ["dragenter", "dragover"].forEach(function (ev) {
      wrap.addEventListener(ev, function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        wrap.classList.add("is-drag");
      });
    });
    wrap.addEventListener("dragleave", function (e) {
      if (!wrap.contains(e.relatedTarget)) wrap.classList.remove("is-drag");
    });
    wrap.addEventListener("drop", function (e) {
      e.preventDefault();
      wrap.classList.remove("is-drag");
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (files.length) openFile(files[0]);
    });
  }

  function init() {
    if (!window.TablesCore || !window.TablesXlsx || !window.JSZip) {
      setStatus("Не все модули загрузились — обновите страницу.", "error");
    }
    bind();
    renderAll();
  }

  init();
})();
