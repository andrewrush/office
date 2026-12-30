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
    sheets: [{ name: "Лист1", rows: [], charts: [] }],
    active: 0,
    selected: { row: 0, col: 0 },
    anchor: { row: 0, col: 0 },
    selRange: { r1: 0, c1: 0, r2: 0, c2: 0 },
    rowCap: ROW_CAP_STEP,
    dims: { rows: DEFAULT_ROWS, cols: DEFAULT_COLS, dataRows: 0 },
    display: [],
    errors: [],
    recomputeTimer: null,
    editing: null,
    fxOrig: null,
    mouseDrag: null,
    fillDrag: null,
    focusGuard: false,
    nativeFocusCell: null,
    chartSeq: 0,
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
    return v === E.DIV0 || v === E.NAME || v === E.VALUE || v === E.REF || v === E.CYCLE || v === E.SYNTAX || v === E.NUM || v === E.NA;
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
    renderCharts();
    return res;
  }
  function cellEl(r, c) {
    const tb = $("grid").tBodies[0];
    if (!tb || !tb.rows[r]) return null;
    return tb.rows[r].children[c + 1] || null;
  }
  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }
  function rangeLabel(rg) {
    const a = TablesCore.colToName(rg.c1) + (rg.r1 + 1);
    if (rg.r1 === rg.r2 && rg.c1 === rg.c2) return a;
    return a + ":" + TablesCore.colToName(rg.c2) + (rg.r2 + 1);
  }
  function isMultiRange() {
    const rg = state.selRange;
    return !!rg && (rg.r1 !== rg.r2 || rg.c1 !== rg.c2);
  }
  function setSelState(r, c) {
    state.selected = { row: r, col: c };
    state.anchor = { row: r, col: c };
    state.selRange = { r1: r, c1: c, r2: r, c2: c };
  }
  function resetTransient() {
    state.editing = null;
    state.mouseDrag = null;
    state.fillDrag = null;
    state.nativeFocusCell = null;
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
    const old = grid.querySelectorAll(".selected, .hl, .in-range");
    for (let i = 0; i < old.length; i++) old[i].classList.remove("selected", "hl", "in-range");
    const dims = state.dims;
    const rg = state.selRange;
    if (rg && dims) {
      const r1 = Math.max(0, rg.r1), r2 = Math.min(dims.rows - 1, rg.r2);
      const c1 = Math.max(0, rg.c1), c2 = Math.min(dims.cols - 1, rg.c2);
      if (r1 <= r2 && c1 <= c2) {
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            const cell = cellEl(r, c);
            if (cell) cell.classList.add("in-range");
          }
        }
        for (let c = c1; c <= c2; c++) {
          const ch = grid.querySelector('thead th.col-head[data-c="' + c + '"]');
          if (ch) ch.classList.add("hl");
        }
        for (let r = r1; r <= r2; r++) {
          const rh = grid.querySelector('tbody th.row-head[data-r="' + r + '"]');
          if (rh) rh.classList.add("hl");
        }
      }
    }
    updateSelInfo();
    updateOverlay();
    if (!sel) {
      $("cell-ref").textContent = "—";
      $("fx-input").value = "";
      return;
    }
    const td = cellEl(sel.row, sel.col);
    if (td) td.classList.add("selected");
    $("cell-ref").textContent = TablesCore.colToName(sel.col) + (sel.row + 1);
    if (document.activeElement !== $("fx-input")) {
      $("fx-input").value = rawAt(curSheet(), sel.row, sel.col);
    }
  }
  function updateSelInfo() {
    const el = $("sel-info");
    if (!el) return;
    const rg = state.selRange;
    if (!rg || (rg.r1 === rg.r2 && rg.c1 === rg.c2)) { el.hidden = true; el.textContent = ""; return; }
    const dims = state.dims || { rows: 0, cols: 0 };
    const r1 = Math.max(0, rg.r1), r2 = Math.min(Math.max(dims.rows - 1, 0), rg.r2);
    const c1 = Math.max(0, rg.c1), c2 = Math.min(Math.max(dims.cols - 1, 0), rg.c2);
    let nums = 0, sum = 0;
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const v = dispAt(r, c).trim();
        if (v !== "" && TablesCore.isNumericText(v)) { nums++; sum += Number(v); }
      }
    }
    const count = Math.max(0, r2 - r1 + 1) * Math.max(0, c2 - c1 + 1);
    const fmt = function (x) { return TablesCore.formatNumber(Number(x.toPrecision(12))); };
    let text = "Выделено: " + rangeLabel(rg) + " · ячеек: " + count;
    if (nums) text += " · сумма: " + fmt(sum) + " · среднее: " + fmt(sum / nums) + " · чисел: " + nums;
    el.textContent = text;
    el.hidden = false;
  }
  function cellBox(r, c) {
    const td = cellEl(r, c);
    if (!td) return null;
    const wrap = $("grid-wrap");
    const wr = wrap.getBoundingClientRect();
    const tr = td.getBoundingClientRect();
    return {
      left: tr.left - wr.left - wrap.clientLeft + wrap.scrollLeft,
      top: tr.top - wr.top - wrap.clientTop + wrap.scrollTop,
      width: tr.width, height: tr.height
    };
  }
  function updateOverlay() {
    const box = $("range-box"), handle = $("fill-handle"), prev = $("fill-preview");
    if (!box || !handle || !prev) return;
    const dims = state.dims, rg = state.selRange;
    if (!dims || !rg) { box.hidden = true; handle.hidden = true; prev.hidden = true; return; }
    const r1 = Math.max(0, rg.r1), c1 = Math.max(0, rg.c1);
    const r2 = Math.min(dims.rows - 1, rg.r2), c2 = Math.min(dims.cols - 1, rg.c2);
    if (r1 > r2 || c1 > c2) { box.hidden = true; handle.hidden = true; prev.hidden = true; return; }
    const a = cellBox(r1, c1), b = cellBox(r2, c2);
    if (!a || !b) { box.hidden = true; handle.hidden = true; prev.hidden = true; return; }
    box.hidden = false;
    box.style.left = a.left + "px";
    box.style.top = a.top + "px";
    box.style.width = (b.left + b.width - a.left) + "px";
    box.style.height = (b.top + b.height - a.top) + "px";
    handle.hidden = !!state.mouseDrag;
    handle.style.left = (b.left + b.width - 5) + "px";
    handle.style.top = (b.top + b.height - 5) + "px";
    const pd = state.fillDrag && state.fillDrag.preview;
    if (pd) {
      const pa = cellBox(pd.r1, pd.c1), pb = cellBox(pd.r2, pd.c2);
      if (pa && pb) {
        prev.hidden = false;
        prev.style.left = pa.left + "px";
        prev.style.top = pa.top + "px";
        prev.style.width = (pb.left + pb.width - pa.left) + "px";
        prev.style.height = (pb.top + pb.height - pa.top) + "px";
      } else prev.hidden = true;
    } else prev.hidden = true;
  }
  function selectCell(r, c) {
    const dims = state.dims;
    if (!dims) return;
    r = Math.max(0, Math.min(dims.rows - 1, r));
    c = Math.max(0, Math.min(dims.cols - 1, c));
    setSelState(r, c);
    updateSelectionUI();
  }
  function focusCellGuarded(r, c) {
    const td = cellEl(r, c);
    if (!td) return false;
    state.focusGuard = true;
    try { td.focus(); } finally { state.focusGuard = false; }
    return true;
  }
  function extendRangeTo(r, c) {
    const dims = state.dims;
    if (!dims) return;
    r = Math.max(0, Math.min(dims.rows - 1, r));
    c = Math.max(0, Math.min(dims.cols - 1, c));
    if (!state.anchor) state.anchor = { row: state.selected.row, col: state.selected.col };
    const a = state.anchor;
    state.selected = { row: r, col: c };
    state.selRange = { r1: Math.min(a.row, r), c1: Math.min(a.col, c), r2: Math.max(a.row, r), c2: Math.max(a.col, c) };
    focusCellGuarded(r, c);
    updateSelectionUI();
    if (isMultiRange()) setStatus("Выделен диапазон " + rangeLabel(state.selRange) + ".", "");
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
    if (state.focusGuard) {
      state.focusGuard = false;
    } else if (state.nativeFocusCell && state.nativeFocusCell.r === r && state.nativeFocusCell.c === c) {
      state.nativeFocusCell = null;
    } else if (e.shiftKey) {
      extendRangeTo(r, c);
    } else {
      selectCell(r, c);
    }
    const raw = rawAt(curSheet(), r, c);
    state.editing = { r: r, c: c, el: td, orig: raw };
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
    } else if (isMultiRange()) {
      setSelState(state.editing.r, state.editing.c);
      updateSelectionUI();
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
    if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.key && e.key.indexOf("Arrow") === 0) {
      const sel = state.selected;
      if (!sel) return;
      let dr = 0, dc = 0;
      if (e.key === "ArrowDown") dr = 1;
      else if (e.key === "ArrowUp") dr = -1;
      else if (e.key === "ArrowRight") dc = 1;
      else if (e.key === "ArrowLeft") dc = -1;
      if (dr || dc) {
        e.preventDefault();
        if (!state.anchor) state.anchor = { row: sel.row, col: sel.col };
        const dims = state.dims;
        const nr = Math.max(0, Math.min(dims.rows - 1, sel.row + dr));
        const nc = Math.max(0, Math.min(dims.cols - 1, sel.col + dc));
        if (nr !== sel.row || nc !== sel.col) extendRangeTo(nr, nc);
      }
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && isMultiRange() && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      clearRange();
      return;
    }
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
    state.anchor = { row: startR, col: startC };
    state.selRange = { r1: startR, c1: startC, r2: startR + Math.max(0, insertedRows - 1), c2: startC + Math.max(0, insertedCols - 1) };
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

  /* ---------- Выделение диапазона и маркер заполнения ---------- */
  function cellFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const td = el && el.closest ? el.closest("td.cell") : null;
    if (!td || !$("grid").contains(td)) return null;
    return { r: +td.dataset.r, c: +td.dataset.c };
  }
  function onGridMouseDown(e) {
    if (e.button !== 0) return;
    const td = e.target && e.target.closest ? e.target.closest("td.cell") : null;
    if (!td || !$("grid").contains(td)) return;
    const r = +td.dataset.r, c = +td.dataset.c;
    if (e.shiftKey) {
      e.preventDefault();
      focusCellGuarded(r, c);
      extendRangeTo(r, c);
      return;
    }
    state.anchor = { row: r, col: c };
    state.selected = { row: r, col: c };
    state.selRange = { r1: r, c1: c, r2: r, c2: c };
    state.mouseDrag = { mode: "select", anchor: { row: r, col: c }, moved: false };
    state.nativeFocusCell = { r: r, c: c };
    setTimeout(function () { state.nativeFocusCell = null; }, 0);
    updateSelectionUI();
  }
  function onDocMouseMove(e) {
    if (state.fillDrag) {
      const cell = cellFromPoint(e.clientX, e.clientY);
      if (cell) updateFillDrag(cell);
      return;
    }
    const md = state.mouseDrag;
    if (!md || md.mode !== "select") return;
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (!cell) return;
    const a = md.anchor;
    if (cell.r === state.selected.row && cell.c === state.selected.col && !md.moved) return;
    if (cell.r === a.row && cell.c === a.col) {
      md.moved = false;
      state.selected = { row: a.row, col: a.col };
      state.selRange = { r1: a.row, c1: a.col, r2: a.row, c2: a.col };
    } else {
      md.moved = true;
      state.selected = { row: a.row, col: a.col };
      state.selRange = { r1: Math.min(a.row, cell.r), c1: Math.min(a.col, cell.c), r2: Math.max(a.row, cell.r), c2: Math.max(a.col, cell.c) };
    }
    if (md.moved) e.preventDefault();
    try { const ws = window.getSelection(); if (ws) ws.removeAllRanges(); } catch (err) { /* пусто */ }
    updateSelectionUI();
  }
  function onDocMouseUp() {
    if (state.fillDrag) {
      applyFill();
      return;
    }
    const md = state.mouseDrag;
    if (!md) return;
    state.mouseDrag = null;
    if (md.mode === "select" && md.moved) {
      try { const ws = window.getSelection(); if (ws) ws.removeAllRanges(); } catch (err) { /* пусто */ }
    }
    if (md.mode === "select" && md.moved && state.selRange) {
      setStatus("Выделен диапазон " + rangeLabel(state.selRange) + ".", "");
    }
    updateSelectionUI();
  }
  function onFillMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    commitEditing();
    flushRecompute();
    const rg = state.selRange, dims = state.dims;
    if (!rg || !dims) return;
    const src = {
      r1: Math.max(0, rg.r1), c1: Math.max(0, rg.c1),
      r2: Math.min(dims.rows - 1, rg.r2), c2: Math.min(dims.cols - 1, rg.c2)
    };
    if (src.r1 > src.r2 || src.c1 > src.c2) return;
    state.fillDrag = { src: src, dir: null, count: 0, preview: null };
    state.mouseDrag = null;
    state.nativeFocusCell = null;
  }
  function updateFillDrag(cell) {
    const g = state.fillDrag;
    if (!g) return;
    const s = g.src;
    const dr = cell.r > s.r2 ? cell.r - s.r2 : (cell.r < s.r1 ? s.r1 - cell.r : 0);
    const dc = cell.c > s.c2 ? cell.c - s.c2 : (cell.c < s.c1 ? s.c1 - cell.c : 0);
    let dir = null, count = 0, preview = null;
    if (dr || dc) {
      if (dr >= dc) {
        if (cell.r > s.r2) {
          const end = Math.min(cell.r, MAX_ROWS - 1);
          dir = "down"; count = end - s.r2;
          preview = { r1: s.r1, c1: s.c1, r2: end, c2: s.c2 };
        } else {
          const end = Math.max(0, cell.r);
          dir = "up"; count = s.r1 - end;
          preview = { r1: end, c1: s.c1, r2: s.r2, c2: s.c2 };
        }
      } else {
        if (cell.c > s.c2) {
          const end = Math.min(cell.c, MAX_COLS - 1);
          dir = "right"; count = end - s.c2;
          preview = { r1: s.r1, c1: s.c1, r2: s.r2, c2: end };
        } else {
          const end = Math.max(0, cell.c);
          dir = "left"; count = s.c1 - end;
          preview = { r1: s.r1, c1: end, r2: s.r2, c2: s.c2 };
        }
      }
    }
    if (g.dir === dir && g.count === count) return;
    g.dir = dir; g.count = count; g.preview = preview;
    updateOverlay();
  }
  function applyFill() {
    const g = state.fillDrag;
    state.fillDrag = null;
    if (!g || !g.dir || g.count <= 0) { updateOverlay(); return; }
    const s = g.src, sheet = curSheet();
    let filled = 0;
    if (g.dir === "down" || g.dir === "up") {
      const dir = g.dir === "down" ? 1 : -1;
      for (let c = s.c1; c <= s.c2; c++) {
        const vals = [];
        for (let r = s.r1; r <= s.r2; r++) vals.push(rawAt(sheet, r, c));
        const out = TablesCore.fillSeries(vals, g.count, dir, "row");
        for (let i = 0; i < g.count; i++) {
          const r = dir > 0 ? s.r2 + 1 + i : s.r1 - 1 - i;
          if (r < 0 || r >= MAX_ROWS) continue;
          setRaw(sheet, r, c, out[i]);
          filled++;
        }
      }
    } else {
      const dir = g.dir === "right" ? 1 : -1;
      for (let r = s.r1; r <= s.r2; r++) {
        if (r >= MAX_ROWS) break;
        const vals = [];
        for (let c = s.c1; c <= s.c2; c++) vals.push(rawAt(sheet, r, c));
        const out = TablesCore.fillSeries(vals, g.count, dir, "col");
        for (let i = 0; i < g.count; i++) {
          const c = dir > 0 ? s.c2 + 1 + i : s.c1 - 1 - i;
          if (c < 0 || c >= MAX_COLS) continue;
          setRaw(sheet, r, c, out[i]);
          filled++;
        }
      }
    }
    if (sheet.rows.length > state.rowCap) state.rowCap = Math.min(MAX_ROWS, sheet.rows.length);
    const p = g.preview;
    if (p) {
      state.selRange = {
        r1: Math.min(s.r1, p.r1), c1: Math.min(s.c1, p.c1),
        r2: Math.max(s.r2, p.r2), c2: Math.max(s.c2, p.c2)
      };
    }
    state.editing = null;
    state.mouseDrag = null;
    state.nativeFocusCell = null;
    renderGrid();
    if (state.selected) focusCellGuarded(state.selected.row, state.selected.col);
    updateSelectionUI();
    const rng = state.selRange;
    const label = rng ? rangeLabel(rng) : "—";
    setStatus("Заполнено: " + label + " (" + filled + " " + plural(filled, "ячейка", "ячейки", "ячеек") + ").", "ok");
  }
  function clearRange(quiet) {
    const rg = state.selRange;
    if (!rg) return;
    const sheet = curSheet();
    for (let r = Math.max(0, rg.r1); r <= Math.min(MAX_ROWS - 1, rg.r2); r++) {
      for (let c = Math.max(0, rg.c1); c <= Math.min(MAX_COLS - 1, rg.c2); c++) setRaw(sheet, r, c, "");
    }
    const label = rangeLabel(rg);
    const sel = state.selected ? { row: state.selected.row, col: state.selected.col } : { row: rg.r1, col: rg.c1 };
    resetTransient();
    flushRecompute();
    renderGrid();
    focusCellGuarded(sel.row, sel.col);
    updateSelectionUI();
    if (!quiet) setStatus("Очищен диапазон " + label + ".", "ok");
  }
  function rangeSelectionAllowed(e) {
    const rg = state.selRange;
    if (!rg || !isMultiRange() || !$("grid").contains(document.activeElement)) return false;
    const ws = window.getSelection();
    if (ws && !ws.isCollapsed && document.activeElement && document.activeElement.contains && document.activeElement.contains(ws.anchorNode)) return false;
    return !!(e && e.clipboardData);
  }
  function writeRangeClipboard(cd, rg) {
    const lines = [];
    for (let r = Math.max(0, rg.r1); r <= Math.min(MAX_ROWS - 1, rg.r2); r++) {
      const row = [];
      for (let c = Math.max(0, rg.c1); c <= Math.min(MAX_COLS - 1, rg.c2); c++) row.push(dispAt(r, c));
      lines.push(row.join("\t"));
    }
    cd.setData("text/plain", lines.join("\n"));
  }
  function rangeSizeLabel(rg) {
    return (Math.max(0, rg.r2 - rg.r1 + 1)) + "×" + (Math.max(0, rg.c2 - rg.c1 + 1));
  }
  function onGridCopy(e) {
    if (!rangeSelectionAllowed(e)) return;
    const rg = state.selRange;
    writeRangeClipboard(e.clipboardData, rg);
    e.preventDefault();
    setStatus("Скопировано в буфер: " + rangeLabel(rg) + " (" + rangeSizeLabel(rg) + ").", "ok");
  }
  function onGridCut(e) {
    if (!rangeSelectionAllowed(e)) return;
    const rg = state.selRange;
    const label = rangeLabel(rg), size = rangeSizeLabel(rg);
    writeRangeClipboard(e.clipboardData, rg);
    e.preventDefault();
    clearRange(true);
    setStatus("Вырезано: " + label + " (" + size + ").", "ok");
  }

  /* ---------- Диаграммы ---------- */
  const CHART_COLORS = ["#1f5fae", "#e8710a", "#188038", "#c5221f", "#7b1fa2", "#00838f", "#a67600", "#5f6368"];
  const CHART_SVG_NS = "http://www.w3.org/2000/svg";
  const CHART_TITLES = { bar: "Столбчатая диаграмма", line: "Линейная диаграмма", pie: "Круговая диаграмма" };
  function svgEl(name, attrs, text) {
    const el = document.createElementNS(CHART_SVG_NS, name);
    if (attrs) for (const k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, String(attrs[k]));
    if (text != null) el.textContent = String(text);
    return el;
  }
  function chartModelFor(sheet, rg) {
    const matrix = [];
    for (let r = rg.r1; r <= rg.r2; r++) {
      const row = [];
      for (let c = rg.c1; c <= rg.c2; c++) row.push(dispAt(r, c));
      matrix.push(row);
    }
    return TablesCore.chartModel(matrix, rg.c1);
  }
  function buildChart() {
    commitEditing();
    flushRecompute();
    const rg = state.selRange;
    if (!rg || (rg.r1 === rg.r2 && rg.c1 === rg.c2)) {
      setStatus("Выделите диапазон с данными (например, A1:B5) и нажмите «Построить».", "warn");
      return;
    }
    const model = chartModelFor(curSheet(), rg);
    if (!model) {
      setStatus("В выделенном диапазоне нет чисел для графика.", "warn");
      return;
    }
    const type = ($("chart-type") && $("chart-type").value) || "bar";
    const sheet = curSheet();
    if (!sheet.charts) sheet.charts = [];
    const ch = { id: ++state.chartSeq, type: type, range: { r1: rg.r1, c1: rg.c1, r2: rg.r2, c2: rg.c2 } };
    sheet.charts.push(ch);
    renderCharts();
    setStatus((CHART_TITLES[type] || "Диаграмма") + " построена по диапазону " + rangeLabel(rg) + ".", "ok");
  }
  function deleteChart(id) {
    const sheet = curSheet();
    if (!sheet.charts) return;
    const before = sheet.charts.length;
    sheet.charts = sheet.charts.filter(function (ch) { return ch.id !== id; });
    if (sheet.charts.length !== before) {
      renderCharts();
      setStatus("График удалён.", "ok");
    }
  }
  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / mag;
    let n;
    if (f <= 1) n = 1; else if (f <= 2) n = 2; else if (f <= 2.5) n = 2.5; else if (f <= 5) n = 5; else n = 10;
    return n * mag;
  }
  function fmtTick(v) {
    const x = Number(v.toPrecision(10));
    if (Math.abs(x) >= 1e6 || (Math.abs(x) > 0 && Math.abs(x) < 0.001)) return x.toExponential(1).replace("e+", "e");
    return String(x).replace(".", ",");
  }
  function shorten(s, n) {
    s = String(s == null ? "" : s);
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }
  function buildChartSvg(type, model, titleLabel) {
    const W = 420, H = 270;
    const svg = svgEl("svg", { "class": "chart-svg", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": titleLabel, preserveAspectRatio: "xMidYMid meet" });
    const emptyText = function (msg) {
      svg.append(svgEl("text", { x: W / 2, y: H / 2, "text-anchor": "middle", "class": "chart-axis", "font-size": 12.5 }, msg));
    };
    const cats = model.categories, series = model.series;
    const n = cats.length;
    if (!n || !series.length) { emptyText("Нет данных для построения диаграммы"); return svg; }
    if (type === "pie") {
      const vals = series[0].values.map(function (v) { return typeof v === "number" && v > 0 ? v : 0; });
      const total = vals.reduce(function (a, b) { return a + b; }, 0);
      if (total <= 0) { emptyText("Для круговой диаграммы нужны положительные числа"); return svg; }
      const cx = 118, cy = 134, r = 88;
      let ang = -Math.PI / 2;
      for (let i = 0; i < n; i++) {
        const v = vals[i];
        if (v <= 0) continue;
        const frac = v / total;
        const a2 = ang + frac * Math.PI * 2;
        const x1 = cx + r * Math.cos(ang), y1 = cy + r * Math.sin(ang);
        const x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
        let d;
        if (frac >= 0.9999) d = "M " + (cx - r) + " " + cy + " A " + r + " " + r + " 0 1 1 " + (cx + r) + " " + cy + " A " + r + " " + r + " 0 1 1 " + (cx - r) + " " + cy + " Z";
        else d = "M " + cx + " " + cy + " L " + x1.toFixed(2) + " " + y1.toFixed(2) + " A " + r + " " + r + " 0 " + (frac > 0.5 ? 1 : 0) + " 1 " + x2.toFixed(2) + " " + y2.toFixed(2) + " Z";
        svg.append(svgEl("path", { d: d, fill: CHART_COLORS[i % CHART_COLORS.length], stroke: "var(--card)", "stroke-width": 1.5 }));
        ang = a2;
      }
      // legend
      let ly = 42;
      for (let i = 0; i < n && i < 12; i++) {
        const v = series[0].values[i];
        if (!(typeof v === "number" && v > 0)) continue;
        svg.append(svgEl("rect", { x: 232, y: ly - 9, width: 11, height: 11, rx: 2, fill: CHART_COLORS[i % CHART_COLORS.length] }));
        const pct = Math.round((v / total) * 1000) / 10;
        svg.append(svgEl("text", { x: 249, y: ly, "class": "chart-axis", "font-size": 11.5 }, shorten(cats[i], 11) + " — " + fmtTick(v) + " (" + String(pct).replace(".", ",") + "%)"));
        ly += 16;
      }
      return svg;
    }
    const all = [];
    for (const s of series) for (const v of s.values) if (typeof v === "number") all.push(v);
    if (!all.length) { emptyText("Нет числовых значений"); return svg; }
    let minV = Math.min.apply(null, all), maxV = Math.max.apply(null, all);
    if (minV > 0) minV = 0;
    if (maxV < 0) maxV = 0;
    if (maxV === minV) maxV = minV + 1;
    const step = niceStep((maxV - minV) / 4);
    let yMin = Math.floor(minV / step) * step, yMax = Math.ceil(maxV / step) * step;
    if (yMax === yMin) yMax = yMin + step;
    const legendRows = Math.ceil(Math.min(series.length, 8) / 2);
    const padL = 44, padR = 10, padT = 12, padB = 30 + legendRows * 15;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const yOf = function (v) { return padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH; };
    // grid + y ticks
    const ticks = [];
    const tCount = Math.round((yMax - yMin) / step);
    for (let i = 0; i <= tCount; i++) ticks.push(yMin + i * step);
    for (const tv of ticks) {
      const y = yOf(tv);
      svg.append(svgEl("line", { x1: padL, y1: y.toFixed(1), x2: W - padR, y2: y.toFixed(1), "class": Math.abs(tv) < 1e-12 ? "chart-zero" : "chart-grid" }));
      svg.append(svgEl("text", { x: padL - 6, y: (y + 3.5).toFixed(1), "text-anchor": "end", "class": "chart-axis", "font-size": 10 }, fmtTick(tv)));
    }
    const groupW = plotW / n;
    const shown = Math.min(series.length, 8);
    const xCenter = function (i) { return padL + groupW * (i + 0.5); };
    if (type === "bar") {
      const inner = groupW * 0.78;
      const barW = Math.max(2, Math.min(20, inner / Math.max(1, shown)));
      const clusterW = barW * shown;
      const withLabels = shown * n <= 24 && barW >= 7;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < shown; j++) {
          const v = series[j].values[i];
          if (typeof v !== "number") continue;
          const x = xCenter(i) - clusterW / 2 + j * barW;
          const yv = yOf(v), y0 = yOf(0);
          const top = Math.min(yv, y0), hgt = Math.max(1, Math.abs(y0 - yv));
          svg.append(svgEl("rect", { x: x.toFixed(2), y: top.toFixed(2), width: Math.max(1, barW - 1.5).toFixed(2), height: hgt.toFixed(2), rx: 1.5, fill: CHART_COLORS[j % CHART_COLORS.length] }));
          if (withLabels) {
            const ly = v >= 0 ? top - 3 : top + hgt + 9;
            svg.append(svgEl("text", { x: (x + (barW - 1.5) / 2).toFixed(2), y: ly.toFixed(2), "text-anchor": "middle", "class": "chart-val", "font-size": 8.5 }, fmtTick(v)));
          }
        }
      }
    } else {
      for (let j = 0; j < shown; j++) {
        let d = "", pen = false;
        const pts = [];
        for (let i = 0; i < n; i++) {
          const v = series[j].values[i];
          if (typeof v !== "number") { pen = false; continue; }
          const x = xCenter(i), y = yOf(v);
          d += (pen ? " L " : " M ") + x.toFixed(2) + " " + y.toFixed(2);
          pen = true;
          pts.push([x, y]);
        }
        svg.append(svgEl("path", { d: d, fill: "none", stroke: CHART_COLORS[j % CHART_COLORS.length], "stroke-width": 2.2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
        for (const p of pts) svg.append(svgEl("circle", { cx: p[0].toFixed(2), cy: p[1].toFixed(2), r: 2.8, fill: CHART_COLORS[j % CHART_COLORS.length] }));
      }
    }
    // x labels
    const every = n > 14 ? Math.ceil(n / 10) : 1;
    for (let i = 0; i < n; i++) {
      if (i % every !== 0) continue;
      svg.append(svgEl("text", { x: xCenter(i).toFixed(1), y: (padT + plotH + 14).toFixed(1), "text-anchor": "middle", "class": "chart-axis", "font-size": 10 }, shorten(cats[i], every > 1 ? 5 : 8)));
    }
    // legend
    let lx = padL, ly = H - 8 - (legendRows - 1) * 15 - 4;
    for (let j = 0; j < shown; j++) {
      const name = shorten(series[j].name || ("Ряд " + (j + 1)), 16);
      const need = 15 + name.length * 6.0 + 10;
      if (lx + need > W - padR && lx > padL) { lx = padL; ly += 15; }
      svg.append(svgEl("rect", { x: lx, y: ly - 9, width: 11, height: 11, rx: 2, fill: CHART_COLORS[j % CHART_COLORS.length] }));
      svg.append(svgEl("text", { x: lx + 15, y: ly, "class": "chart-axis", "font-size": 11 }, name));
      lx += need;
    }
    return svg;
  }
  function renderCharts() {
    const box = $("charts");
    if (!box) return;
    const sheet = curSheet();
    const charts = (sheet && sheet.charts) || [];
    box.textContent = "";
    box.hidden = !charts.length;
    for (const ch of charts) {
      const card = document.createElement("div");
      card.className = "chart-card";
      card.dataset.chart = String(ch.id);
      const head = document.createElement("div");
      head.className = "chart-head";
      const title = document.createElement("span");
      title.className = "chart-title";
      const label = rangeLabel(ch.range);
      title.textContent = (CHART_TITLES[ch.type] || "Диаграмма") + " · " + label;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn small ghost chart-del";
      del.dataset.chart = String(ch.id);
      del.title = "Удалить график";
      del.setAttribute("aria-label", "Удалить график " + label);
      del.textContent = "×";
      head.append(title, del);
      card.append(head);
      let model = null;
      try { model = chartModelFor(sheet, ch.range); } catch (e) { model = null; }
      if (!model) {
        const msg = document.createElement("div");
        msg.className = "chart-empty";
        msg.textContent = "В диапазоне " + label + " больше нет числовых данных для графика.";
        card.append(msg);
      } else {
        card.append(buildChartSvg(ch.type, model, title.textContent));
      }
      box.append(card);
    }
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
    setSelState(Math.min(newRow, MAX_ROWS - 1), Math.max(0, Math.min(sel.col, state.dims.cols - 1)));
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
    setSelState(row, at);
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
    setSelState(row, sel.col);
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
    setSelState(Math.min(sel.row, Math.max(0, state.dims.rows - 1)), col);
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
    setSelState(sel.row, col);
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
    setSelState(0, 0);
    resetTransient();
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
    state.sheets.push({ name: name, rows: [], charts: [] });
    state.active = state.sheets.length - 1;
    setSelState(0, 0);
    resetTransient();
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
    setSelState(0, 0);
    resetTransient();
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
          return { name: sh.name, rows: sh.rows, charts: [] };
        });
        if (!clean.length) clean.push({ name: "Лист1", rows: [], charts: [] });
        state.sheets = clean;
        state.active = 0;
        setSelState(0, 0);
        state.rowCap = ROW_CAP_STEP;
        resetTransient();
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
      state.sheets = [{ name: sheetName, rows: norm.data, charts: [] }];
      state.active = 0;
      setSelState(0, 0);
      state.rowCap = ROW_CAP_STEP;
      resetTransient();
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
    state.sheets = [{ name: "Пример", rows: rows, charts: [] }];
    state.active = 0;
    setSelState(4, 3);
    state.rowCap = ROW_CAP_STEP;
    resetTransient();
    state.fileBase = "sample";
    state.fileLabel = "Пример (не сохранён)";
    gridScrollTopAll();
    renderAll();
    setStatus("Загружен пример: формулы =B2*C2, =SUM(D2:D4), =AVERAGE(D2:D4), =MAX(D2:D4), =ROUND(…;2) уже посчитаны.", "ok");
  }
  function clearTable() {
    commitEditing();
    state.sheets = [{ name: "Лист1", rows: [], charts: [] }];
    state.active = 0;
    setSelState(0, 0);
    state.rowCap = ROW_CAP_STEP;
    resetTransient();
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
    grid.addEventListener("mousedown", onGridMouseDown);
    document.addEventListener("mousemove", onDocMouseMove);
    document.addEventListener("mouseup", onDocMouseUp);
    document.addEventListener("copy", onGridCopy);
    document.addEventListener("cut", onGridCut);
    document.addEventListener("selectstart", function (e) {
      if ((state.mouseDrag && state.mouseDrag.moved) || state.fillDrag) e.preventDefault();
    });
    const fh = $("fill-handle");
    if (fh) fh.addEventListener("mousedown", onFillMouseDown);
    const btnChart = $("btn-chart");
    if (btnChart) btnChart.addEventListener("click", buildChart);
    const chartsBox = $("charts");
    if (chartsBox) chartsBox.addEventListener("click", function (e) {
      const b = e.target && e.target.closest ? e.target.closest(".chart-del") : null;
      if (b) deleteChart(Number(b.dataset.chart));
    });
    window.addEventListener("resize", function () { updateOverlay(); });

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
