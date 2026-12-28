/* Чтение и запись XLSX без внешних библиотек, кроме JSZip.
   Работает в браузере (window.TablesXlsx, DOM DOMParser) и в Node для записи.
   Поддерживает несколько листов, формулы (в т.ч. общие/shared), строки,
   числа, логические значения, ошибки, inline-строки, даты по стилям. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TablesXlsx = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const MAX_ROWS = 5000;
  const MAX_COLS = 200;
  const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  const ERR_TO_RU = {
    "#DIV/0!": "#ДЕЛ/0!", "#NAME?": "#ИМЯ?", "#VALUE!": "#ЗНАЧ!", "#REF!": "#ССЫЛКА!",
    "#NUM!": "#ЧИСЛО!", "#N/A": "#Н/Д", "#NULL!": "#ПУСТО!"
  };
  const ERR_TO_EN = {
    "#ДЕЛ/0!": "#DIV/0!", "#ИМЯ?": "#NAME?", "#ЗНАЧ!": "#VALUE!", "#ССЫЛКА!": "#REF!",
    "#ЦИКЛ!": "#REF!", "#ОШИБКА!": "#VALUE!", "#ЧИСЛО!": "#NUM!", "#Н/Д": "#N/A"
  };

  function colName(c) {
    let n = c + 1, s = "";
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function colIndex(name) {
    const s = String(name || "").toUpperCase();
    if (!/^[A-Z]{1,3}$/.test(s)) return -1;
    let n = 0;
    for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }
  function splitRef(ref) {
    const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(String(ref || ""));
    if (!m) return null;
    const c = colIndex(m[1]);
    const r = parseInt(m[2], 10) - 1;
    if (c < 0 || r < 0) return null;
    return { row: r, col: c };
  }
  function escXml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function cleanXmlText(s) {
    return String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  }
  function sanitizeSheetName(name, used) {
    let s = cleanXmlText(name || "").replace(/[\\/?*\[\]:]/g, " ").replace(/\s+/g, " ").trim();
    if (!s) s = "Лист";
    if (s.length > 31) s = s.slice(0, 31).trim();
    let base = s, n = 2;
    while (used[s.toLowerCase()]) {
      const suffix = " " + n;
      s = base.slice(0, 31 - suffix.length) + suffix;
      n++;
    }
    used[s.toLowerCase()] = true;
    return s;
  }

  /* ---------- Запись ---------- */
  function cellXml(ref, raw, display) {
    const s = raw == null ? "" : String(raw);
    if (s === "") return "";
    if (s[0] === "=" && s.length > 1) {
      const formula = cleanXmlText(s.slice(1));
      let cached = display == null ? "" : String(display);
      let xml = '<c r="' + ref + '"';
      if (cached !== "") {
        if (ERR_TO_EN[cached]) {
          xml += ' t="e"><f>' + escXml(formula) + '</f><v>' + escXml(ERR_TO_EN[cached]) + "</v></c>";
          return xml;
        }
        if (cached === "ИСТИНА" || cached === "ЛОЖЬ") {
          xml += ' t="b"><f>' + escXml(formula) + "</f><v>" + (cached === "ИСТИНА" ? "1" : "0") + "</v></c>";
          return xml;
        }
        const num = Number(cached);
        if (cached.trim() !== "" && isFinite(num) && /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(cached.trim())) {
          xml += "><f>" + escXml(formula) + "</f><v>" + num + "</v></c>";
          return xml;
        }
        xml += ' t="str"><f>' + escXml(formula) + "</f><v>" + escXml(cleanXmlText(cached)) + "</v></c>";
        return xml;
      }
      return xml + "><f>" + escXml(formula) + "</f></c>";
    }
    if (/^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(s) && isFinite(Number(s))) {
      return '<c r="' + ref + '"><v>' + Number(s) + "</v></c>";
    }
    return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + escXml(cleanXmlText(s)) + "</t></is></c>";
  }

  function sheetXml(rows, display) {
    const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="' + NS_MAIN + '"><sheetData>'];
    const maxR = rows ? rows.length : 0;
    for (let r = 0; r < maxR; r++) {
      const row = rows[r] || [];
      const cells = [];
      for (let c = 0; c < row.length; c++) {
        const raw = row[c];
        if (raw == null || String(raw) === "") continue;
        const disp = display && display[r] && display[r][c] != null ? display[r][c] : "";
        const xml = cellXml(colName(c) + (r + 1), raw, disp);
        if (xml) cells.push(xml);
      }
      if (cells.length) out.push('<row r="' + (r + 1) + '">' + cells.join("") + "</row>");
    }
    out.push("</sheetData></worksheet>");
    return out.join("");
  }

  const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="' + NS_MAIN + '">' +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    "</styleSheet>";

  async function writeXlsx(sheets, JSZipCtor, evalGrid) {
    if (!JSZipCtor) throw new Error("JSZip недоступен");
    const list = Array.isArray(sheets) && sheets.length ? sheets : [{ name: "Лист1", rows: [] }];
    const zip = new JSZipCtor();
    const usedNames = {};
    const names = list.map(function (s) { return sanitizeSheetName(s && s.name, usedNames); });
    const overrides = [];
    const rels = [];
    const wbSheets = [];
    for (let i = 0; i < list.length; i++) {
      const rows = (list[i] && Array.isArray(list[i].rows)) ? list[i].rows : [];
      let display = null;
      if (typeof evalGrid === "function") {
        try {
          const g = evalGrid(rows);
          display = g && g.display;
        } catch (e) { display = null; }
      }
      zip.file("xl/worksheets/sheet" + (i + 1) + ".xml", sheetXml(rows, display));
      overrides.push('<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
      rels.push('<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>');
      wbSheets.push('<sheet name="' + escXml(names[i]) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>');
    }
    const stylesRid = "rId" + (list.length + 1);
    rels.push('<Relationship Id="' + stylesRid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>');

    zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      overrides.join("") + "</Types>");
    zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      "</Relationships>");
    zip.file("xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="' + NS_MAIN + '" xmlns:r="' + NS_REL + '">' +
      "<sheets>" + wbSheets.join("") + "</sheets>" +
      '<calcPr calcId="0" fullCalcOnLoad="1"/></workbook>');
    zip.file("xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join("") + "</Relationships>");
    zip.file("xl/styles.xml", STYLES_XML);
    return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", compression: "DEFLATE" });
  }

  /* ---------- Чтение ---------- */
  function ensureDomParser() {
    if (typeof DOMParser === "undefined") throw new Error("DOMParser недоступен в этой среде");
    return new DOMParser();
  }
  function parseXml(parser, text, name) {
    const doc = parser.parseFromString(text, "application/xml");
    const err = doc.getElementsByTagName("parsererror");
    if (err && err.length) throw new Error("Повреждённый XML в " + name);
    return doc;
  }
  function hasAncestor(el, localName) {
    let p = el.parentNode;
    while (p) {
      if (p.localName === localName || p.nodeName === localName) return true;
      p = p.parentNode;
    }
    return false;
  }
  function tagTexts(rootEl, tag) {
    const out = [];
    const els = rootEl.getElementsByTagName("*");
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if ((el.localName === tag || el.nodeName === tag) && !hasAncestor(el, "rPh")) out.push(el.textContent || "");
    }
    return out;
  }
  function childEls(rootEl, localName) {
    const out = [];
    const kids = rootEl.childNodes;
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      if (k.nodeType === 1 && (k.localName === localName || k.nodeName === localName)) out.push(k);
    }
    return out;
  }
  function directChild(rootEl, localName) {
    const arr = childEls(rootEl, localName);
    return arr.length ? arr[0] : null;
  }
  function attr(el, name) {
    if (!el) return null;
    const v = el.getAttribute(name);
    return v == null ? null : v;
  }

  const BUILTIN_DATE_IDS = (function () {
    const s = {};
    for (let i = 14; i <= 22; i++) s[i] = true;
    for (let i = 27; i <= 36; i++) s[i] = true;
    for (let i = 45; i <= 47; i++) s[i] = true;
    for (let i = 50; i <= 58; i++) s[i] = true;
    return s;
  })();
  function classifyFormat(code) {
    if (!code) return null;
    const cleaned = String(code)
      .replace(/"[^"]*"/g, "")
      .replace(/\\./g, "")
      .replace(/\[[^\]]*\]/g, "")
      .replace(/_.|\*./g, "");
    const hasDate = /[yd]/i.test(cleaned);
    const hasTime = /[hs]/i.test(cleaned);
    if (hasDate && hasTime) return "datetime";
    if (hasDate) return "date";
    if (hasTime) return "time";
    if (/m{1,4}/i.test(cleaned) && !/[0#?]/.test(cleaned)) return "date";
    return null;
  }
  function builtinKind(id) {
    if (id >= 14 && id <= 17) return "date";
    if (id >= 18 && id <= 21) return "time";
    if (id === 22) return "datetime";
    if (id >= 45 && id <= 47) return "time";
    if (id >= 27 && id <= 36) return "date";
    if (id >= 50 && id <= 58) return "date";
    return null;
  }
  function parseStyles(xml, parser) {
    const xfs = [];
    if (!xml) return xfs;
    let doc;
    try { doc = parseXml(parser, xml, "styles.xml"); } catch (e) { return xfs; }
    const custom = {};
    const numFmts = doc.getElementsByTagNameNS ? doc.getElementsByTagNameNS("*", "numFmt") : doc.getElementsByTagName("numFmt");
    for (let i = 0; i < numFmts.length; i++) {
      const id = parseInt(attr(numFmts[i], "numFmtId"), 10);
      if (isFinite(id)) custom[id] = attr(numFmts[i], "formatCode") || "";
    }
    const cellXfs = [];
    const all = doc.getElementsByTagName("*");
    for (let i = 0; i < all.length; i++) {
      if (all[i].localName === "cellXfs" || all[i].nodeName === "cellXfs") { cellXfs.push(all[i]); break; }
    }
    if (!cellXfs.length) return xfs;
    const list = childEls(cellXfs[0], "xf");
    for (let i = 0; i < list.length; i++) {
      const id = parseInt(attr(list[i], "numFmtId") || "0", 10);
      let kind = builtinKind(isFinite(id) ? id : 0);
      if (!kind && isFinite(id) && custom[id] != null) kind = classifyFormat(custom[id]);
      else if (!kind && isFinite(id) && BUILTIN_DATE_IDS[id]) kind = "date";
      xfs.push(kind);
    }
    return xfs;
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function formatSerial(serial, kind) {
    if (!isFinite(serial)) return String(serial);
    if (serial < 0) return String(serial);
    const days = Math.floor(serial + 1e-9);
    const frac = serial - days;
    const ms = Math.round(frac * 86400 * 1000);
    const base = Date.UTC(1899, 11, 30) + days * 86400000;
    const d = new Date(base);
    const dd = pad2(d.getUTCDate()), mm = pad2(d.getUTCMonth() + 1), yy = d.getUTCFullYear();
    const totalSec = Math.round(ms / 1000);
    const hh = Math.floor(totalSec / 3600) % 24, mi = Math.floor(totalSec / 60) % 60, ss = totalSec % 60;
    const time = pad2(hh) + ":" + pad2(mi) + (ss ? ":" + pad2(ss) : "");
    if (kind === "time") return time;
    if (kind === "datetime" || frac > 1e-6) return dd + "." + mm + "." + yy + " " + time;
    return dd + "." + mm + "." + yy;
  }
  function shiftFormula(formula, dr, dc, isAbsoluteCol, isAbsoluteRow) {
    /* Разбиваем на фрагменты вне кавычек и сдвигаем относительные ссылки. */
    const parts = String(formula).split(/("(?:[^"]|"")*")/);
    for (let i = 0; i < parts.length; i += 2) {
      parts[i] = parts[i].replace(/(^|[^A-Za-z0-9_."])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g,
        function (m, pre, absC, col, absR, row) {
          const c = colIndex(col);
          const r = parseInt(row, 10) - 1;
          if (c < 0 || r < 0) return m;
          if (absC && absR) return m;
          const nc = absC ? c : c + dc;
          const nr = absR ? r : r + dr;
          if (nc < 0 || nr < 0) return m;
          return pre + (absC && isAbsoluteCol ? "$" : "") + colName(nc) + (absR && isAbsoluteRow ? "$" : "") + (nr + 1);
        });
    }
    return parts.join("");
  }
  function translateFormula(formula, dr, dc) {
    return shiftFormula(formula, dr, dc, false, false);
  }

  async function readXlsx(data, JSZipCtor) {
    if (!JSZipCtor) throw new Error("JSZip недоступен");
    const parser = ensureDomParser();
    let zip;
    try {
      zip = await JSZipCtor.loadAsync(data);
    } catch (e) {
      throw new Error("Не удалось открыть XLSX: файл повреждён или это не XLSX");
    }
    const wbFile = zip.file("xl/workbook.xml");
    if (!wbFile) throw new Error("В файле нет xl/workbook.xml — это не XLSX");
    const wbDoc = parseXml(parser, await wbFile.async("text"), "workbook.xml");
    const sheetEls = [];
    const allEls = wbDoc.getElementsByTagName("*");
    for (let i = 0; i < allEls.length; i++) {
      if (allEls[i].localName === "sheet") sheetEls.push(allEls[i]);
    }
    if (!sheetEls.length) throw new Error("В книге нет листов");
    const relMap = {};
    const relFile = zip.file("xl/_rels/workbook.xml.rels");
    if (relFile) {
      try {
        const relDoc = parseXml(parser, await relFile.async("text"), "workbook.xml.rels");
        const rels = relDoc.getElementsByTagName("*");
        for (let i = 0; i < rels.length; i++) {
          if (rels[i].localName === "Relationship") {
            const id = attr(rels[i], "Id"), target = attr(rels[i], "Target");
            if (id && target) relMap[id] = target;
          }
        }
      } catch (e) { /* ниже — резервный поиск по именам */ }
    }
    function resolveTarget(target, idx) {
      let t = String(target || "").replace(/\\/g, "/");
      if (!t) return "xl/worksheets/sheet" + (idx + 1) + ".xml";
      if (t[0] === "/") t = t.slice(1);
      else if (t.indexOf("xl/") !== 0) t = "xl/" + t.replace(/^\.\//, "");
      return t;
    }
    const worksheetPaths = [];
    for (const f of Object.keys(zip.files)) {
      if (/^xl\/worksheets\/[^/]+\.xml$/i.test(f)) worksheetPaths.push(f);
    }
    worksheetPaths.sort(function (a, b) {
      const na = parseInt((/(\d+)\.xml$/i.exec(a) || [0, 0])[1], 10);
      const nb = parseInt((/(\d+)\.xml$/i.exec(b) || [0, 0])[1], 10);
      return na - nb;
    });

    const shared = [];
    const ssFile = zip.file("xl/sharedStrings.xml");
    if (ssFile) {
      try {
        const ssDoc = parseXml(parser, await ssFile.async("text"), "sharedStrings.xml");
        const sis = ssDoc.getElementsByTagName("*");
        for (let i = 0; i < sis.length; i++) {
          if (sis[i].localName === "si") shared.push(tagTexts(sis[i], "t").join(""));
        }
      } catch (e) { /* пустой словарь */ }
    }
    let xfKinds = [];
    const stFile = zip.file("xl/styles.xml");
    if (stFile) {
      try { xfKinds = parseStyles(await stFile.async("text"), parser); } catch (e) { xfKinds = []; }
    }

    let truncated = false;
    const sheets = [];
    const usedPaths = {};
    for (let si = 0; si < sheetEls.length; si++) {
      const sEl = sheetEls[si];
      const name = attr(sEl, "name") || ("Лист" + (si + 1));
      const rid = attr(sEl, "r:id") || (sEl.getAttributeNS ? sEl.getAttributeNS(NS_REL, "id") : null);
      let path = rid && relMap[rid] ? resolveTarget(relMap[rid], si) : null;
      if (!path || !zip.file(path)) {
        path = worksheetPaths.find(function (p) { return !usedPaths[p]; }) || worksheetPaths[si];
        if (!path) {
          const fallback = "xl/worksheets/sheet" + (si + 1) + ".xml";
          path = zip.file(fallback) ? fallback : null;
        }
      }
      if (path) usedPaths[path] = true;
      const rows = [];
      const file = path ? zip.file(path) : null;
      if (file) {
        let doc;
        try { doc = parseXml(parser, await file.async("text"), name); }
        catch (e) { throw new Error("Лист «" + name + "» повреждён: " + (e && e.message ? e.message : e)); }
        const sharedFormulas = {};
        const rowNodes = [];
        const els = doc.getElementsByTagName("*");
        for (let i = 0; i < els.length; i++) {
          if (els[i].localName === "row") rowNodes.push(els[i]);
        }
        for (let ri = 0; ri < rowNodes.length; ri++) {
          const rowEl = rowNodes[ri];
          if (rows.length >= MAX_ROWS) { truncated = true; break; }
          const rowIndexAttr = parseInt(attr(rowEl, "r") || "0", 10);
          const rIdx = rowIndexAttr > 0 ? rowIndexAttr - 1 : ri;
          if (rIdx >= MAX_ROWS) { truncated = true; continue; }
          const cells = childEls(rowEl, "c");
          if (!cells.length) continue;
          let lastCol = -1;
          for (let ci = 0; ci < cells.length; ci++) {
            const cEl = cells[ci];
            const ref = splitRef(attr(cEl, "r"));
            const col = ref ? ref.col : lastCol + 1;
            const rowPos = ref ? ref.row : rIdx;
            lastCol = col;
            if (col >= MAX_COLS) { truncated = true; continue; }
            const t = attr(cEl, "t") || "";
            const sAttr = attr(cEl, "s");
            const styleIdx = sAttr != null ? parseInt(sAttr, 10) : 0;
            const vEl = directChild(cEl, "v");
            const vText = vEl ? (vEl.textContent || "") : "";
            const fEl = directChild(cEl, "f");
            let formula = null;
            if (fEl) {
              const ft = attr(fEl, "t") || "";
              const ftext = fEl.textContent || "";
              if (ft === "shared") {
                const fsi = attr(fEl, "si");
                if (ftext) {
                  sharedFormulas[fsi] = { formula: ftext, row: rowPos, col: col };
                  formula = "=" + ftext;
                } else if (fsi != null && sharedFormulas[fsi]) {
                  const m = sharedFormulas[fsi];
                  formula = "=" + translateFormula(m.formula, rowPos - m.row, col - m.col);
                }
              } else if (ftext) {
                formula = "=" + ftext;
              } else if (ft === "array" || ft === "") {
                formula = null;
              }
            }
            let value = "";
            if (t === "s") {
              const idx = parseInt(vText, 10);
              value = (isFinite(idx) && shared[idx] != null) ? shared[idx] : "";
            } else if (t === "inlineStr") {
              const isEl = directChild(cEl, "is");
              value = isEl ? tagTexts(isEl, "t").join("") : "";
            } else if (t === "str") {
              value = vText;
            } else if (t === "b") {
              value = (vText === "1" || vText.toLowerCase() === "true") ? "ИСТИНА" : "ЛОЖЬ";
            } else if (t === "e") {
              value = ERR_TO_RU[vText] || vText;
            } else if (t === "d") {
              value = vText;
            } else if (vText !== "") {
              const kind = styleIdx >= 0 && styleIdx < xfKinds.length ? xfKinds[styleIdx] : null;
              if (kind) value = formatSerial(parseFloat(vText), kind);
              else value = vText;
            }
            const raw = formula ? formula : value;
            if (raw !== "") {
              while (rows.length <= rowPos) rows.push([]);
              const row = rows[rowPos];
              while (row.length <= col) row.push("");
              row[col] = raw;
            }
          }
        }
      }
      sheets.push({ name: name, rows: rows });
    }
    return { sheets: sheets, truncated: truncated };
  }

  return {
    MAX_ROWS: MAX_ROWS,
    MAX_COLS: MAX_COLS,
    colName: colName,
    colIndex: colIndex,
    splitRef: splitRef,
    translateFormula: translateFormula,
    readXlsx: readXlsx,
    writeXlsx: writeXlsx,
    formatSerial: formatSerial
  };
});
