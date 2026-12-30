/* XLSX (Excel): разбор книги, отрисовка листа в HTML-таблицу, правка ячеек
   (число/логическое/строка) и сборка обратно в .xlsx. Без внешних библиотек. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./office-ooxml.js"));
  else root.OfficeXlsx = factory(root.OfficeOoxml);
})(typeof self !== "undefined" ? self : this, function (O) {
  "use strict";

  var MAX_ROWS = 300;
  var MAX_COLS = 60;
  var BUILTIN_DATE = {
    14: "dd.mm.yyyy", 15: "d mmm yyyy", 16: "d mmm yyyy", 17: "dd.mm.yyyy",
    18: "hh:mm", 19: "hh:mm:ss", 20: "hh:mm", 21: "hh:mm:ss", 22: "dd.mm.yyyy hh:mm",
    45: "hh:mm", 46: "hh:mm:ss", 47: "dd.mm.yyyy hh:mm"
  };
  var DEFAULT_ROWS = 8, DEFAULT_COLS = 6;

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  function colName(c) {
    var s = "";
    c = c + 1;
    while (c > 0) {
      var m = (c - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      c = Math.floor((c - 1) / 26);
    }
    return s;
  }

  function colIndex(name) {
    var s = String(name || "").toUpperCase(), n = 0;
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }

  function parseRef(ref) {
    var m = /^([A-Za-z]+)(\d+)$/.exec(String(ref || "").trim());
    if (!m) return null;
    return { c: colIndex(m[1]), r: parseInt(m[2], 10) };
  }

  function refOf(r, c) { return colName(c) + r; }

  function formatNum(n) {
    if (typeof n !== "number" || !isFinite(n)) return String(n);
    if (Number.isInteger(n)) return String(n);
    var p = parseFloat(n.toPrecision(12));
    return String(p).replace(".", ",");
  }

  function isDateCode(code) {
    var s = String(code || "").replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
    return /[ymdhs]/i.test(s);
  }

  function formatSerial(serial, code) {
    if (serial == null || !isFinite(serial)) return "";
    var ms = Math.round((serial - 25569) * 86400000);
    var d = new Date(ms);
    if (isNaN(d.getTime())) return formatNum(serial);
    var clean = String(code || "").replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
    var hasDate = /[yd]/i.test(clean);
    var hasTime = /[hs]/i.test(clean);
    if (!hasDate && !hasTime) hasDate = true;
    var date = pad2(d.getUTCDate()) + "." + pad2(d.getUTCMonth() + 1) + "." + d.getUTCFullYear();
    var time = pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
    if (hasDate && hasTime) return date + " " + time;
    return hasDate ? date : time;
  }

  /* ---------- загрузка ---------- */
  async function load(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var entries = await O.readZip(bytes);
    var map = {};
    entries.forEach(function (e) { map[e.name] = e; });
    if (!map["xl/workbook.xml"]) throw new Error("Это не книга Excel (.xlsx): в архиве нет xl/workbook.xml");
    var wbText = O.utf8Decode(map["xl/workbook.xml"].data);
    var wbDoc = O.parseXml(wbText, "xl/workbook.xml");
    var rels = map["xl/_rels/workbook.xml.rels"] ? O.relsMap(O.utf8Decode(map["xl/_rels/workbook.xml.rels"].data)) : {};

    // общие строки
    var shared = [];
    if (map["xl/sharedStrings.xml"]) {
      var ssDoc = O.parseXml(O.utf8Decode(map["xl/sharedStrings.xml"].data), "xl/sharedStrings.xml");
      shared = O.kids(ssDoc.documentElement, "si").map(function (si) {
        var out = "";
        O.all(si, "t").forEach(function (t) {
          var p = t.parentNode, skip = false;
          while (p && p !== si) { if (p.localName === "rPh") { skip = true; break; } p = p.parentNode; }
          if (!skip) out += t.textContent || "";
        });
        return out;
      });
    }

    // стили: какие xf — даты
    var xfDate = [], xfFmtId = [], xfCode = [];
    if (map["xl/styles.xml"]) {
      try {
        var stDoc = O.parseXml(O.utf8Decode(map["xl/styles.xml"].data), "xl/styles.xml");
        var custom = {};
        O.all(stDoc, "numFmt").forEach(function (nf) {
          var id = parseInt(nf.getAttribute("numFmtId"), 10);
          if (isFinite(id)) custom[id] = nf.getAttribute("formatCode") || "";
        });
        var cellXfs = O.all(stDoc, "cellXfs")[0];
        if (cellXfs) {
          O.kids(cellXfs, "xf").forEach(function (xf, i) {
            var id = parseInt(xf.getAttribute("numFmtId"), 10);
            if (!isFinite(id)) id = 0;
            var code = custom[id] != null ? custom[id] : (BUILTIN_DATE[id] || "");
            var date = BUILTIN_DATE[id] != null || (custom[id] != null && isDateCode(custom[id]));
            xfFmtId[i] = id; xfCode[i] = code; xfDate[i] = date;
          });
        }
      } catch (e) { /* стили необязательны */ }
    }

    var sheets = [];
    O.all(wbDoc, "sheet").forEach(function (s, idx) {
      var name = s.getAttribute("name") || ("Лист " + (idx + 1));
      var rid = O.attr(s, "r:id");
      var target = rels[rid] || "";
      var path = target && !/^[a-z]+:/i.test(target) ? O.resolvePath("xl/workbook.xml", target) : "";
      var entry = path ? map[path] : null;
      var sh = { name: name, path: path || ("Лист " + (idx + 1)), sheetDoc: null, xmlText: "", cells: {}, maxRow: 0, maxCol: 0, merges: [], covered: {}, mergeStart: {}, renderInfo: null, error: "" };
      if (!entry) { sh.error = "Лист «" + name + "» не найден в архиве"; sheets.push(sh); return; }
      sh.xmlText = O.utf8Decode(entry.data);
      sh.sheetDoc = O.parseXml(sh.xmlText, path);
      parseSheetInto(sh, shared, xfDate, xfCode);
      sheets.push(sh);
    });
    var doc = {
      kind: "xlsx", ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: bytes.byteLength, entries: entries, sheets: sheets, shared: shared,
      xfDate: xfDate, xfCode: xfCode, xfFmtId: xfFmtId, edits: new Set(),
      stats: { sheets: sheets.length, cells: 0, edits: 0 }
    };
    sheets.forEach(function (sh) { doc.stats.cells += Object.keys(sh.cells).length; });
    return doc;
  }

  function cellKindOf(cNode, text) {
    var t = cNode.getAttribute("t") || "n";
    if (t === "s" || t === "inlineStr" || t === "str" || t === "d") return "string";
    if (t === "b") return "bool";
    if (t === "e") return "error";
    if (text === "") return "empty";
    var n = Number(text);
    return isFinite(n) ? "number" : "string";
  }

  function parseSheetInto(sh, shared, xfDate, xfCode) {
    var rootEl = sh.sheetDoc.documentElement;
    var sharedCount = shared.length;
    O.all(rootEl, "c").forEach(function (cNode) {
      var ref = cNode.getAttribute("r");
      if (!ref) return;
      var pos = parseRef(ref);
      if (!pos) return;
      var t = cNode.getAttribute("t") || "n";
      var vNode = O.first(cNode, "v");
      var fNode = O.first(cNode, "f");
      var raw = vNode ? (vNode.textContent || "") : "";
      var kind = "empty", value = null, display = "";
      if (t === "s") {
        var si = parseInt(raw, 10);
        kind = "string"; value = (isFinite(si) && si >= 0 && si < sharedCount) ? shared[si] : ""; display = value;
      } else if (t === "inlineStr") {
        var isNode = O.first(cNode, "is");
        kind = "string"; value = isNode ? inlineText(isNode) : ""; display = value;
      } else if (t === "str" || t === "d") {
        kind = "string"; value = raw; display = raw;
      } else if (t === "b") {
        kind = "bool"; value = raw === "1"; display = value ? "ИСТИНА" : "ЛОЖЬ";
      } else if (t === "e") {
        kind = "error"; value = raw; display = raw;
      } else if (raw !== "") {
        var num = Number(raw);
        if (isFinite(num)) {
          kind = "number"; value = num;
          var sAttr = cNode.getAttribute("s");
          var sIdx = sAttr != null ? parseInt(sAttr, 10) : -1;
          if (sIdx >= 0 && xfDate[sIdx]) display = formatSerial(num, xfCode[sIdx] || "dd.mm.yyyy");
          else display = formatNum(num);
        } else { kind = "string"; value = raw; display = raw; }
      }
      var formula = null;
      if (fNode) {
        var ft = fNode.textContent || "";
        formula = ft ? "=" + ft : (fNode.getAttribute("t") === "shared" ? "=…" : null);
      }
      var cell = { ref: ref, r: pos.r, c: pos.c, node: cNode, kind: kind, value: value, display: display, formula: formula, origDisplay: display, origFormula: formula, edited: undefined };
      sh.cells[ref] = cell;
      if (pos.r > sh.maxRow) sh.maxRow = pos.r;
      if (pos.c + 1 > sh.maxCol) sh.maxCol = pos.c + 1;
    });
    // объединения
    O.all(rootEl, "mergeCell").forEach(function (mc) {
      var a = String(mc.getAttribute("ref") || "").split(":");
      var p1 = parseRef(a[0]), p2 = parseRef(a[1] || a[0]);
      if (!p1 || !p2) return;
      var m = { r1: p1.r, c1: p1.c, r2: p2.r, c2: p2.c };
      sh.merges.push(m);
      sh.mergeStart[refOf(m.r1, m.c1)] = m;
      for (var r = m.r1; r <= m.r2; r++) for (var c = m.c1; c <= m.c2; c++) {
        if (r === m.r1 && c === m.c1) continue;
        sh.covered[refOf(r, c)] = true;
      }
    });
  }

  function inlineText(isNode) {
    var out = "";
    O.all(isNode, "t").forEach(function (t) { out += t.textContent || ""; });
    return out;
  }

  function dispose() { /* blob URL не используются */ }

  /* ---------- отрисовка ---------- */
  function applyCellClasses(td, cell, editedText) {
    td.classList.remove("xlsx-num", "xlsx-err", "xlsx-bool", "xlsx-formula");
    if (editedText !== undefined && cell && cell.edited !== undefined) {
      var norm = normalizeEdit(cell.edited);
      if (norm.kind === "number") td.classList.add("xlsx-num");
      else if (norm.kind === "bool") td.classList.add("xlsx-bool");
      return;
    }
    if (!cell) return;
    if (cell.kind === "number") td.classList.add("xlsx-num");
    else if (cell.kind === "error") td.classList.add("xlsx-err");
    else if (cell.kind === "bool") td.classList.add("xlsx-bool");
    if (cell.formula) td.classList.add("xlsx-formula");
  }

  function renderSheet(doc, sheetIndex, container, opts) {
    opts = opts || {};
    container.textContent = "";
    var sh = doc.sheets[sheetIndex];
    if (!sh || !sh.sheetDoc) {
      var err = document.createElement("p");
      err.className = "xlsx-empty";
      err.textContent = (sh && sh.error) || "Лист недоступен.";
      container.appendChild(err);
      return null;
    }
    var maxR = opts.maxRows || MAX_ROWS, maxC = opts.maxCols || MAX_COLS;
    if (!sh.maxRow && !sh.maxCol) {
      var emptyRows = Math.min(opts.emptyRows || DEFAULT_ROWS, maxR);
      var emptyCols = Math.min(opts.emptyCols || DEFAULT_COLS, maxC);
      var table0 = buildTable(doc, sh, emptyRows, emptyCols);
      container.appendChild(table0);
      sh.renderInfo = { rows: 0, cols: 0, shownRows: emptyRows, shownCols: emptyCols, truncated: false };
      return sh.renderInfo;
    }
    var rows = Math.min(sh.maxRow, maxR);
    var cols = Math.min(sh.maxCol, maxC);
    var table = buildTable(doc, sh, rows, cols);
    container.appendChild(table);
    sh.renderInfo = { rows: sh.maxRow, cols: sh.maxCol, shownRows: rows, shownCols: cols, truncated: sh.maxRow > rows || sh.maxCol > cols };
    return sh.renderInfo;
  }

  function buildTable(doc, sh, rows, cols) {
    var table = document.createElement("table");
    table.className = "xlsx-table";
    var thead = document.createElement("thead");
    var htr = document.createElement("tr");
    var corner = document.createElement("th");
    corner.className = "xlsx-corner";
    htr.appendChild(corner);
    for (var c = 0; c < cols; c++) {
      var th = document.createElement("th");
      th.className = "xlsx-colhead";
      th.scope = "col";
      th.textContent = colName(c);
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    for (var r = 1; r <= rows; r++) {
      var tr = document.createElement("tr");
      var rh = document.createElement("th");
      rh.className = "xlsx-rowhead";
      rh.scope = "row";
      rh.textContent = String(r);
      tr.appendChild(rh);
      for (var cc = 0; cc < cols; cc++) {
        var ref = refOf(r, cc);
        if (sh.covered[ref]) continue;
        var td = document.createElement("td");
        td.dataset.ref = ref; td.dataset.r = String(r); td.dataset.c = String(cc);
        var m = sh.mergeStart[ref];
        if (m) {
          var cs = Math.min(m.c2, cols - 1) - m.c1 + 1;
          var rs = Math.min(m.r2, rows) - m.r1 + 1;
          if (cs > 1) td.colSpan = cs;
          if (rs > 1) td.rowSpan = rs;
          td.classList.add("xlsx-merged");
        }
        var cell = sh.cells[ref];
        var text = cell ? (cell.edited !== undefined ? cell.edited : cell.display) : "";
        td.contentEditable = "true";
        td.spellcheck = false;
        td.textContent = text;
        applyCellClasses(td, cell, text);
        if (cell && cell.edited !== undefined) td.classList.add("is-edited");
        if (cell && cell.formula) td.title = cell.formula;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  }

  /* ---------- правка ---------- */
  function readEditableText(el) {
    var t = typeof el.innerText === "string" ? el.innerText : (el.textContent || "");
    return t.replace(/\r/g, "").replace(/\u00A0/g, " ").replace(/\n+/g, " ").replace(/[ \t]+$/g, "");
  }

  function normalizeEdit(text) {
    var raw = String(text == null ? "" : text);
    var s = raw.trim();
    if (s === "") return { kind: "empty", value: null, display: "" };
    if (s.charAt(0) === "'" && s.length > 1) {
      var lit = s.slice(1);
      return { kind: "string", value: lit, display: lit };
    }
    if (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/.test(s) && !/^[+-]?0\d/.test(s)) {
      var num = Number(s.replace(",", "."));
      if (isFinite(num)) return { kind: "number", value: num, display: formatNum(num) };
    }
    if (/^(true|истина)$/i.test(s)) return { kind: "bool", value: true, display: "ИСТИНА" };
    if (/^(false|ложь)$/i.test(s)) return { kind: "bool", value: false, display: "ЛОЖЬ" };
    return { kind: "string", value: raw, display: raw };
  }

  function keyOf(si, ref) { return si + "!" + ref; }

  function setCellEdit(doc, sheetIndex, ref, text) {
    var sh = doc.sheets[sheetIndex];
    if (!sh) return false;
    var pos = parseRef(ref);
    if (!pos) return false;
    var cell = sh.cells[ref];
    if (!cell) {
      cell = { ref: ref, r: pos.r, c: pos.c, node: null, kind: "empty", value: null, display: "", formula: null, origDisplay: "", origFormula: null, edited: undefined };
      sh.cells[ref] = cell;
    }
    var key = keyOf(sheetIndex, ref);
    if (text === cell.origDisplay) {
      cell.edited = undefined;
      doc.edits.delete(key);
      cell.formula = cell.origFormula || null;
    } else {
      cell.edited = text;
      doc.edits.add(key);
      cell.formula = null;
    }
    if (text.trim() !== "" && cell.origDisplay === "") {
      if (pos.r > sh.maxRow) sh.maxRow = pos.r;
      if (pos.c + 1 > sh.maxCol) sh.maxCol = pos.c + 1;
    }
    doc.stats.edits = doc.edits.size;
    return doc.edits.has(key);
  }

  function editCount(doc) { return doc ? doc.edits.size : 0; }

  function cellInfo(doc, sheetIndex, ref) {
    var sh = doc.sheets[sheetIndex];
    var cell = sh && sh.cells[ref];
    if (!cell) return { ref: ref, formula: "", display: "" };
    return { ref: ref, formula: cell.formula || "", display: cell.edited !== undefined ? cell.edited : cell.display, kind: cell.kind, edited: cell.edited !== undefined };
  }

  /* ---------- сборка .xlsx ---------- */
  function prefixOf(rootEl) { return rootEl.prefix || ""; }
  function makeEl(rootEl, local) {
    var p = prefixOf(rootEl);
    return rootEl.ownerDocument.createElementNS(rootEl.namespaceURI, p ? p + ":" + local : local);
  }

  function findRow(sheetData, r, create) {
    var rows = O.kids(sheetData, "row");
    var pos = rows.length;
    for (var i = 0; i < rows.length; i++) {
      var rr = parseInt(rows[i].getAttribute("r"), 10);
      if (rr === r) return rows[i];
      if (rr > r) { pos = i; break; }
    }
    if (!create) return null;
    var rootEl = sheetData.ownerDocument.documentElement;
    var row = makeEl(rootEl, "row");
    row.setAttribute("r", String(r));
    if (pos < rows.length) sheetData.insertBefore(row, rows[pos]);
    else sheetData.appendChild(row);
    return row;
  }

  function findCellNode(row, ref, col, create) {
    var cells = O.kids(row, "c");
    var pos = cells.length;
    for (var i = 0; i < cells.length; i++) {
      var cr = cells[i].getAttribute("r");
      if (cr === ref) return cells[i];
      var cp = parseRef(cr);
      if (cp && cp.c > col) { pos = i; break; }
    }
    if (!create) return null;
    var rootEl = row.ownerDocument.documentElement;
    var cNode = makeEl(rootEl, "c");
    cNode.setAttribute("r", ref);
    if (pos < cells.length) row.insertBefore(cNode, cells[pos]);
    else row.appendChild(cNode);
    return cNode;
  }

  function writeCellXml(sh, ref) {
    var rootEl = sh.sheetDoc.documentElement;
    var cell = sh.cells[ref];
    var norm = normalizeEdit(cell.edited);
    var pos = parseRef(ref);
    var sheetData = O.first(rootEl, "sheetData");
    if (!sheetData) {
      sheetData = makeEl(rootEl, "sheetData");
      rootEl.appendChild(sheetData);
    }
    var row = findRow(sheetData, pos.r, true);
    var cNode = findCellNode(row, ref, pos.c, true);
    O.kids(cNode).forEach(function (k) {
      if (k.localName === "f" || k.localName === "v" || k.localName === "is") cNode.removeChild(k);
    });
    cNode.removeAttribute("t");
    cNode.removeAttribute("cm");
    if (norm.kind === "number") {
      var v = makeEl(rootEl, "v");
      v.textContent = String(norm.value);
      cNode.appendChild(v);
    } else if (norm.kind === "bool") {
      cNode.setAttribute("t", "b");
      var vb = makeEl(rootEl, "v");
      vb.textContent = norm.value ? "1" : "0";
      cNode.appendChild(vb);
    } else if (norm.kind === "string") {
      cNode.setAttribute("t", "inlineStr");
      var is = makeEl(rootEl, "is");
      var t = makeEl(rootEl, "t");
      t.setAttribute("xml:space", "preserve");
      t.textContent = String(norm.value);
      is.appendChild(t);
      cNode.appendChild(is);
    }
    cell.node = cNode;
    cell.kind = norm.kind; cell.value = norm.value; cell.display = norm.display;
    cell.origDisplay = norm.display; cell.origFormula = null; cell.formula = null; cell.edited = undefined;
  }

  function updateDimension(sh) {
    var rootEl = sh.sheetDoc.documentElement;
    var maxR = 0, maxC = 0;
    Object.keys(sh.cells).forEach(function (ref) {
      var cell = sh.cells[ref];
      if (cell.r > maxR) maxR = cell.r;
      if (cell.c + 1 > maxC) maxC = cell.c + 1;
    });
    sh.maxRow = maxR; sh.maxCol = maxC;
    var ref = maxR > 0 && maxC > 0 ? "A1:" + refOf(maxR, maxC - 1) : "A1";
    var dim = O.first(rootEl, "dimension");
    if (dim) { dim.setAttribute("ref", ref); return; }
    dim = makeEl(rootEl, "dimension");
    dim.setAttribute("ref", ref);
    var sheetPr = O.first(rootEl, "sheetPr");
    if (sheetPr) rootEl.insertBefore(dim, sheetPr.nextSibling);
    else rootEl.insertBefore(dim, rootEl.firstChild);
  }

  function applyEdits(doc) {
    if (!doc.edits.size) return new Set();
    var bySheet = new Map();
    doc.edits.forEach(function (key) {
      var i = key.indexOf("!");
      var si = parseInt(key.slice(0, i), 10), ref = key.slice(i + 1);
      if (!bySheet.has(si)) bySheet.set(si, []);
      bySheet.get(si).push(ref);
    });
    var touched = new Set();
    bySheet.forEach(function (refs, si) {
      var sh = doc.sheets[si];
      if (!sh || !sh.sheetDoc) return;
      refs.forEach(function (ref) { writeCellXml(sh, ref); });
      updateDimension(sh);
      touched.add(si);
    });
    doc.edits.clear();
    doc.stats.edits = 0;
    return touched;
  }

  async function save(doc) {
    var touched = applyEdits(doc);
    var repl = {};
    doc.sheets.forEach(function (sh, si) {
      if (!touched.has(si) || !sh.sheetDoc) return;
      repl[sh.path] = O.utf8Encode(O.serializeXmlPreserve(sh.sheetDoc, sh.xmlText));
    });
    var list = doc.entries.map(function (e) {
      return repl[e.name] ? { name: e.name, data: repl[e.name] } : { name: e.name, data: e.data };
    });
    return O.writeZip(list);
  }

  return {
    load: load, dispose: dispose, renderSheet: renderSheet, readEditableText: readEditableText,
    normalizeEdit: normalizeEdit, setCellEdit: setCellEdit, editCount: editCount, cellInfo: cellInfo,
    applyEdits: applyEdits, save: save,
    colName: colName, colIndex: colIndex, parseRef: parseRef, refOf: refOf,
    formatNum: formatNum, formatSerial: formatSerial, isDateCode: isDateCode,
    MAX_ROWS: MAX_ROWS, MAX_COLS: MAX_COLS
  };
});
