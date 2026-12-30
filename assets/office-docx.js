/* DOCX (Word): разбор документа, отрисовка в HTML (абзацы, стили, таблицы, картинки),
   правка текста абзацев и сборка обратно в .docx. Без внешних библиотек. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./office-ooxml.js"));
  else root.OfficeDocx = factory(root.OfficeOoxml);
})(typeof self !== "undefined" ? self : this, function (O) {
  "use strict";

  var IMG_MIME = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml"
  };
  var SKIP_TEXT = {
    pPr: 1, rPr: 1, drawing: 1, pict: 1, instrText: 1, fldChar: 1, del: 1, delText: 1,
    moveFrom: 1, commentReference: 1, footnoteReference: 1, endnoteReference: 1,
    footnoteRef: 1, endnoteRef: 1, separator: 1, continuationSeparator: 1, proofErr: 1,
    bookmarkStart: 1, bookmarkEnd: 1, commentRangeStart: 1, commentRangeEnd: 1,
    sdtPr: 1, sdtEndPr: 1, lastRenderedPageBreak: 1, moveToRangeStart: 1, moveToRangeEnd: 1
  };
  var INLINE_CONTAINERS = {
    hyperlink: 1, ins: 1, smartTag: 1, sdt: 1, sdtContent: 1, fldSimple: 1, customXml: 1,
    moveTo: 1, dir: 1, bdo: 1, rubyBase: 1
  };
  var W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

  function extOf(name) {
    var s = String(name || "");
    var d = s.lastIndexOf(".");
    return d > 0 ? s.slice(d + 1).toLowerCase() : "";
  }

  function isExternalTarget(t) { return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(t || "")); }

  /* ---------- загрузка ---------- */
  async function load(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var entries = await O.readZip(bytes);
    var map = {};
    entries.forEach(function (e) { map[e.name] = e; });
    var docEntry = map["word/document.xml"];
    if (!docEntry) throw new Error("Это не документ Word (.docx): в архиве нет word/document.xml");
    var documentXml = O.utf8Decode(docEntry.data);
    var xmlDoc = O.parseXml(documentXml, "word/document.xml");
    var rels = map["word/_rels/document.xml.rels"] ? O.relsMap(O.utf8Decode(map["word/_rels/document.xml.rels"].data)) : {};
    // Стили абзацев: имя (для русских Word styleId может быть «1» вместо «Heading1»),
    // наследование basedOn, нумерация списка, выравнивание и отступ.
    var styles = {};
    if (map["word/styles.xml"]) {
      try {
        var sdoc = O.parseXml(O.utf8Decode(map["word/styles.xml"].data), "word/styles.xml");
        O.all(sdoc, "style").forEach(function (st) {
          var id = O.attr(st, "w:styleId");
          if (!id) return;
          var spPr = O.first(st, "pPr");
          var numPr = O.first(spPr, "numPr");
          var numId = numPr ? O.attr(O.first(numPr, "numId"), "w:val") : null;
          var ind = O.first(spPr, "ind");
          styles[id] = {
            name: (O.attr(O.first(st, "name"), "w:val") || "").replace(/\s+/g, " ").trim().toLowerCase(),
            basedOn: O.attr(O.first(st, "basedOn"), "w:val") || "",
            list: numId != null && numId !== "0",
            jc: spPr ? (O.attr(O.first(spPr, "jc"), "w:val") || "") : "",
            indLeft: ind ? (parseInt(O.attr(ind, "w:left") || O.attr(ind, "w:start") || "", 10) || 0) : 0
          };
        });
      } catch (e) { styles = {}; }
    }
    var mediaUrls = {}, mediaTypes = {}, blobUrls = [];
    entries.forEach(function (e) {
      if (e.dir || e.name.indexOf("word/media/") !== 0) return;
      var ext = extOf(e.name);
      var mime = IMG_MIME[ext];
      if (!mime || typeof URL === "undefined" || !URL.createObjectURL) return;
      try {
        var url = URL.createObjectURL(new Blob([e.data], { type: mime }));
        mediaUrls[e.name] = url; mediaTypes[e.name] = mime; blobUrls.push(url);
      } catch (err) { /* пропускаем */ }
    });
    var paragraphs = O.all(xmlDoc, "p");
    var pIndex = new Map();
    paragraphs.forEach(function (p, i) { pIndex.set(p, i); });
    var words = 0;
    paragraphs.forEach(function (p) {
      var t = getText(p).trim();
      if (t) words += t.split(/\s+/).length;
    });
    var images = O.all(xmlDoc, "blip").length + O.all(xmlDoc, "imagedata").length;
    var tables = O.all(xmlDoc, "tbl").length;
    var doc = {
      kind: "docx", ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: bytes.byteLength, entries: entries, documentXml: documentXml, xmlDoc: xmlDoc,
      rels: rels, styles: styles, mediaUrls: mediaUrls, mediaTypes: mediaTypes, blobUrls: blobUrls,
      paragraphs: paragraphs, pIndex: pIndex, edits: new Map(),
      stats: { paragraphs: paragraphs.length, tables: tables, images: images, words: words, edits: 0 }
    };
    return doc;
  }

  function dispose(doc) {
    if (!doc || !doc.blobUrls) return;
    doc.blobUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    doc.blobUrls = [];
  }

  /* ---------- текст абзаца ---------- */
  function collectText(node, out) {
    for (var c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      var ln = c.localName;
      if (SKIP_TEXT[ln]) continue;
      if (ln === "AlternateContent") {
        var k = O.kids(c)[0];
        if (k) collectText(k, out);
        continue;
      }
      if (ln === "t") out.push(c.textContent || "");
      else if (ln === "tab") out.push("\t");
      else if (ln === "br" || ln === "cr") out.push("\n");
      else if (ln === "noBreakHyphen") out.push("-");
      else if (ln === "softHyphen") { /* невидимый */ }
      else collectText(c, out);
    }
  }

  function getText(p) {
    var out = [];
    collectText(p, out);
    return out.join("");
  }

  /* ---------- отрисовка ---------- */
  function runProps(r) {
    var st = { b: false, i: false, u: false, strike: false, color: null, size: null, va: null };
    var rPr = O.first(r, "rPr");
    if (!rPr) return st;
    function onOff(local) {
      var el = O.first(rPr, local);
      if (!el) return false;
      var v = O.attr(el, "w:val");
      return !(v === "0" || v === "false" || v === "off");
    }
    st.b = onOff("b");
    st.i = onOff("i");
    st.strike = onOff("strike") || onOff("dstrike");
    var u = O.first(rPr, "u");
    if (u) { var uv = O.attr(u, "w:val"); st.u = uv !== "none"; }
    var color = O.first(rPr, "color");
    if (color) {
      var cv = O.attr(color, "w:val");
      if (cv && /^[0-9a-fA-F]{6}$/.test(cv)) st.color = "#" + cv.toLowerCase();
    }
    var sz = O.first(rPr, "sz");
    if (sz) {
      var s = parseFloat(O.attr(sz, "w:val"));
      if (s > 0) st.size = s / 2;
    }
    var va = O.first(rPr, "vertAlign");
    if (va) st.va = O.attr(va, "w:val");
    return st;
  }

  function applyRunStyle(el, st) {
    if (st.b) el.style.fontWeight = "700";
    if (st.i) el.style.fontStyle = "italic";
    var deco = [];
    if (st.u) deco.push("underline");
    if (st.strike) deco.push("line-through");
    if (deco.length) el.style.textDecoration = deco.join(" ");
    if (st.color) el.style.color = st.color;
    if (st.size) el.style.fontSize = st.size + "pt";
    if (st.va === "superscript") { el.style.verticalAlign = "super"; el.style.fontSize = ((st.size || 11) * 0.7) + "pt"; }
    if (st.va === "subscript") { el.style.verticalAlign = "sub"; el.style.fontSize = ((st.size || 11) * 0.7) + "pt"; }
  }

  function pushText(text, st, parent) {
    if (!text) return;
    var span = document.createElement("span");
    span.className = "docx-run";
    applyRunStyle(span, st);
    span.textContent = text;
    parent.appendChild(span);
  }

  function parseCssSize(style, key) {
    var m = new RegExp(key + ":\\s*([0-9.]+)(pt|in|px|cm|mm)", "i").exec(String(style || ""));
    if (!m) return 0;
    var v = parseFloat(m[1]), u = m[2].toLowerCase();
    if (u === "pt") return v * 96 / 72;
    if (u === "in") return v * 96;
    if (u === "cm") return v * 96 / 2.54;
    if (u === "mm") return v * 96 / 25.4;
    return v;
  }

  function appendImage(doc, parent, rid, wpx, hpx) {
    if (!rid) return;
    var target = doc.rels[rid];
    if (!target || isExternalTarget(target)) return;
    var path = O.resolvePath("word/document.xml", target);
    var url = doc.mediaUrls[path];
    if (!url) {
      var ph = document.createElement("span");
      ph.className = "docx-img-missing";
      ph.textContent = "[" + (path.split("/").pop() || "изображение") + " — формат не поддерживается браузером]";
      parent.appendChild(ph);
      return;
    }
    var img = document.createElement("img");
    img.className = "docx-img";
    img.src = url;
    img.alt = "";
    img.draggable = false;
    if (wpx > 0) {
      img.style.width = Math.round(wpx) + "px";
      if (hpx > 0) img.style.height = Math.round(hpx) + "px";
    }
    parent.appendChild(img);
  }

  function renderDrawing(drawing, doc, parent) {
    var ext = O.all(drawing, "extent")[0];
    var cx = ext ? parseFloat(O.attr(ext, "cx")) : 0;
    var cy = ext ? parseFloat(O.attr(ext, "cy")) : 0;
    O.all(drawing, "blip").forEach(function (blip) {
      var rid = O.attr(blip, "r:embed") || O.attr(blip, "r:link");
      appendImage(doc, parent, rid, cx / 9525, cy / 9525);
    });
  }

  function renderPict(pict, doc, parent) {
    var shape = O.first(pict, "shape") || O.first(pict, "rect");
    var style = shape ? (O.attr(shape, "style") || "") : "";
    O.all(pict, "imagedata").forEach(function (im) {
      var rid = O.attr(im, "r:id") || O.attr(im, "o:relid");
      appendImage(doc, parent, rid, parseCssSize(style, "width"), parseCssSize(style, "height"));
    });
  }

  function renderRunChildren(node, doc, parent, st) {
    for (var ch = node.firstChild; ch; ch = ch.nextSibling) {
      if (ch.nodeType !== 1) continue;
      var ln = ch.localName;
      if (ln === "rPr" || ln === "instrText" || ln === "fldChar" || ln === "commentReference" ||
          ln === "footnoteReference" || ln === "endnoteReference" || ln === "lastRenderedPageBreak") continue;
      if (ln === "t") pushText(ch.textContent || "", st, parent);
      else if (ln === "tab") pushText("\t", st, parent);
      else if (ln === "br" || ln === "cr") parent.appendChild(document.createElement("br"));
      else if (ln === "noBreakHyphen") pushText("-", st, parent);
      else if (ln === "softHyphen") { /* невидимый */ }
      else if (ln === "drawing") renderDrawing(ch, doc, parent);
      else if (ln === "pict") renderPict(ch, doc, parent);
      else if (ln === "AlternateContent") { var k = O.kids(ch)[0]; if (k) renderRunChildren(k, doc, parent, st); }
      else if (ln === "ruby") { var rb = O.first(ch, "rubyBase"); if (rb) renderRunChildren(rb, doc, parent, st); }
    }
  }

  function renderRun(r, doc, parent) {
    var st = runProps(r);
    renderRunChildren(r, doc, parent, st);
  }

  function renderMath(m, parent) {
    var span = document.createElement("span");
    span.className = "docx-math";
    var parts = O.all(m, "t").map(function (t) { return t.textContent || ""; });
    span.textContent = parts.join(" ");
    parent.appendChild(span);
  }

  function renderInline(node, doc, parent) {
    for (var ch = node.firstChild; ch; ch = ch.nextSibling) {
      if (ch.nodeType !== 1) continue;
      var ln = ch.localName;
      if (ln === "pPr") continue;
      if (ln === "r") renderRun(ch, doc, parent);
      else if (INLINE_CONTAINERS[ln]) renderInline(ch, doc, parent);
      else if (ln === "AlternateContent") { var k = O.kids(ch)[0]; if (k) renderInline(k, doc, parent); }
      else if (ln === "oMath" || ln === "oMathPara") renderMath(ch, parent);
      else if (ln === "smartTagPr" || ln === "bookmarkStart" || ln === "bookmarkEnd") continue;
    }
  }

  function styleChain(styles, id) {
    var out = [], seen = {}, sid = id;
    while (sid && styles && styles[sid] && !seen[sid] && out.length < 12) {
      seen[sid] = 1; out.push(styles[sid]); sid = styles[sid].basedOn;
    }
    return out;
  }

  function renderParagraph(p, doc) {
    var pPr = O.first(p, "pPr");
    var rawStyleId = O.attr(O.first(pPr, "pStyle"), "w:val") || "";
    var chain = doc.styles ? styleChain(doc.styles, rawStyleId) : [];
    var names = [];
    if (rawStyleId) names.push(rawStyleId.replace(/\s+/g, " ").trim().toLowerCase());
    chain.forEach(function (s) { if (s.name && names.indexOf(s.name) === -1) names.push(s.name); });
    var el = document.createElement("div");
    el.className = "docx-p";
    var kind = "", heading = 0;
    names.forEach(function (n) {
      if (kind || heading || !n) return;
      if (n === "title") kind = "title";
      else if (n === "subtitle") kind = "subtitle";
      else if (n === "quote" || n === "intense quote" || n === "intensequote") kind = "quote";
      else { var mm = /^heading\s*([1-6])$/.exec(n); if (mm) heading = parseInt(mm[1], 10); }
    });
    if (kind === "title") el.classList.add("doc-title");
    else if (kind === "subtitle") el.classList.add("doc-subtitle");
    else if (heading) el.classList.add("doc-h" + heading);
    else if (kind === "quote") el.classList.add("doc-quote");
    var jc = O.attr(O.first(pPr, "jc"), "w:val");
    for (var ci = 0; !jc && ci < chain.length; ci++) jc = chain[ci].jc;
    if (jc === "center") el.style.textAlign = "center";
    else if (jc === "right" || jc === "end") el.style.textAlign = "right";
    else if (jc === "both" || jc === "distribute") el.style.textAlign = "justify";
    var numPr = O.first(pPr, "numPr");
    var isList = false;
    if (numPr) { var nid = O.attr(O.first(numPr, "numId"), "w:val"); isList = nid !== "0"; }
    for (var li = 0; !isList && li < chain.length; li++) isList = !!chain[li].list;
    if (isList) el.classList.add("doc-li");
    var ind = O.first(pPr, "ind");
    var left = parseInt(O.attr(ind, "w:left") || O.attr(ind, "w:start") || "", 10) || 0;
    var hanging = parseInt(O.attr(ind, "w:hanging") || "", 10) || 0;
    if (!isList) {
      for (var di = 0; !(left > 0) && di < chain.length; di++) left = chain[di].indLeft || 0;
    }
    if (left > 0) {
      el.style.paddingLeft = Math.round(left / 15) + "px";
      if (isList && hanging > 0) el.style.setProperty("--li-bullet", Math.max(2, Math.round((left - hanging) / 15)) + "px");
    }
    renderInline(p, doc, el);
    if (!el.firstChild) {
      el.appendChild(document.createElement("br"));
      el.classList.add("docx-empty");
    }
    var pi = doc.pIndex.get(p);
    var hasObject = O.all(p, "drawing").length || O.all(p, "pict").length || O.all(p, "object").length;
    if (pi != null && !hasObject) {
      el.contentEditable = "true";
      el.spellcheck = false;
      el.setAttribute("role", "textbox");
      el.setAttribute("aria-label", "Абзац " + (pi + 1));
      el.dataset.pi = String(pi);
      if (rawStyleId) el.dataset.style = rawStyleId;
      if (doc.edits.has(p)) el.classList.add("is-edited");
    } else if (hasObject) {
      el.classList.add("docx-object");
    }
    return el;
  }

  function renderTable(tbl, doc) {
    var tableEl = document.createElement("table");
    tableEl.className = "docx-table";
    var rows = O.kids(tbl, "tr");
    rows.forEach(function (row) {
      var trEl = document.createElement("tr");
      O.kids(row, "tc").forEach(function (tc) {
        var tcPr = O.first(tc, "tcPr");
        var td = document.createElement("td");
        var span = parseInt(O.attr(O.first(tcPr, "gridSpan"), "w:val"), 10);
        if (span > 1) td.colSpan = span;
        var vMerge = O.first(tcPr, "vMerge");
        var fill = O.attr(O.first(tcPr, "shd"), "w:fill");
        if (fill && /^[0-9a-fA-F]{6}$/.test(fill) && fill.toLowerCase() !== "auto") td.style.background = "#" + fill.toLowerCase();
        if (vMerge && O.attr(vMerge, "w:val") !== "restart") td.className = "docx-vmerge";
        renderBlocks(tc, doc, td);
        trEl.appendChild(td);
      });
      tableEl.appendChild(trEl);
    });
    return tableEl;
  }

  function renderBlocks(node, doc, out) {
    for (var ch = node.firstChild; ch; ch = ch.nextSibling) {
      if (ch.nodeType !== 1) continue;
      var ln = ch.localName;
      if (ln === "p") out.appendChild(renderParagraph(ch, doc));
      else if (ln === "tbl") out.appendChild(renderTable(ch, doc));
      else if (ln === "sdt") { var sc = O.first(ch, "sdtContent"); if (sc) renderBlocks(sc, doc, out); }
      else if (ln === "AlternateContent") { var k = O.kids(ch)[0]; if (k) renderBlocks(k, doc, out); }
    }
  }

  function render(doc, container) {
    container.textContent = "";
    var rootEl = document.createElement("article");
    rootEl.className = "docx-doc";
    var body = O.first(doc.xmlDoc.documentElement, "body") || doc.xmlDoc.documentElement;
    renderBlocks(body, doc, rootEl);
    container.appendChild(rootEl);
    return doc.stats;
  }

  /* ---------- правка ---------- */
  function readEditableText(el) {
    var t = typeof el.innerText === "string" ? el.innerText : (el.textContent || "");
    return t.replace(/\r/g, "").replace(/\u00A0/g, " ").replace(/\n+/g, " ").replace(/[ \t]+$/g, "");
  }

  function setEdit(doc, pi, text) {
    var p = doc.paragraphs[pi];
    if (!p) return false;
    if (text === getText(p)) doc.edits.delete(p);
    else doc.edits.set(p, text);
    doc.stats.edits = doc.edits.size;
    return doc.edits.has(p);
  }

  function editCount(doc) { return doc ? doc.edits.size : 0; }

  function setParagraphText(doc, pNode, text) {
    var pPr = O.first(pNode, "pPr");
    var runs = O.all(pNode, "r");
    var rPr = null;
    for (var i = 0; i < runs.length; i++) {
      var bp = runs[i].parentNode, outside = false;
      while (bp && bp !== pNode) {
        if (bp.localName === "drawing" || bp.localName === "pict" || bp.localName === "txbxContent") { outside = true; break; }
        bp = bp.parentNode;
      }
      if (!outside) { rPr = O.first(runs[i], "rPr"); break; }
    }
    var ch = pNode.firstChild;
    while (ch) {
      var next = ch.nextSibling;
      if (ch !== pPr) pNode.removeChild(ch);
      ch = next;
    }
    if (!text) return;
    var ns = pNode.namespaceURI || W_NS;
    var prefix = pNode.prefix || "w";
    var xmlDoc = pNode.ownerDocument;
    var run = xmlDoc.createElementNS(ns, prefix + ":r");
    if (rPr) run.appendChild(rPr.cloneNode(true));
    var t = xmlDoc.createElementNS(ns, prefix + ":t");
    t.setAttribute("xml:space", "preserve");
    t.textContent = text;
    run.appendChild(t);
    pNode.appendChild(run);
  }

  function applyEdits(doc) {
    if (!doc.edits.size) return 0;
    var n = doc.edits.size;
    doc.edits.forEach(function (text, pNode) { setParagraphText(doc, pNode, text); });
    doc.edits.clear();
    doc.stats.edits = 0;
    return n;
  }

  async function save(doc) {
    applyEdits(doc);
    var xml = O.serializeXmlPreserve(doc.xmlDoc, doc.documentXml);
    var data = O.utf8Encode(xml);
    var found = false;
    var list = doc.entries.map(function (e) {
      if (e.name === "word/document.xml") { found = true; return { name: e.name, data: data }; }
      return { name: e.name, data: e.data };
    });
    if (!found) list.push({ name: "word/document.xml", data: data });
    return O.writeZip(list);
  }

  return {
    load: load, dispose: dispose, render: render, getText: getText, readEditableText: readEditableText,
    setEdit: setEdit, editCount: editCount, applyEdits: applyEdits, save: save
  };
});
