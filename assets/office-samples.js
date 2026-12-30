/* Примеры документов для просмотрщика Office: собираются в браузере из компактных
   OOXML-шаблонов через OfficeOoxml.writeZip — без внешних файлов и запросов. */
(function () {
  "use strict";
  var O = window.OfficeOoxml;
  var HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  function entry(name, text) { return { name: name, data: O.utf8Encode(text) }; }
  function emu(pxv) { return Math.round(pxv * 9525); }
  function rels(list) {
    return HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      list.map(function (r) { return '<Relationship Id="' + r[0] + '" Type="' + r[1] + '" Target="' + r[2] + '"/>'; }).join("") +
      "</Relationships>";
  }
  var REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

  /* ---------- картинка для примеров ---------- */
  function drawBanner(x, w, h) {
    var g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#1f5fae"); g.addColorStop(0.55, "#3b82d6"); g.addColorStop(1, "#7cc4ff");
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = "rgba(255,255,255,.14)";
    x.beginPath(); x.arc(w - 95, 42, 120, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(w - 210, h + 20, 100, 0, Math.PI * 2); x.fill();
    x.fillStyle = "rgba(255,209,102,.95)";
    x.beginPath(); x.arc(86, 78, 34, 0, Math.PI * 2); x.fill();
    x.fillStyle = "#ffffff";
    x.font = "700 46px Segoe UI, Arial, sans-serif";
    x.fillText("Microsoft Office", 136, 94);
    x.font = "600 26px Segoe UI, Arial, sans-serif";
    x.fillStyle = "rgba(255,255,255,.92)";
    x.fillText("DOCX · XLSX · PPTX — просмотр в браузере", 40, 178);
  }

  var bannerPromise = null;
  function bannerPng() {
    if (!bannerPromise) {
      bannerPromise = new Promise(function (resolve, reject) {
        var c = document.createElement("canvas");
        c.width = 640; c.height = 240;
        drawBanner(c.getContext("2d"), 640, 240);
        c.toBlob(function (blob) {
          if (!blob) { reject(new Error("Не удалось нарисовать картинку примера")); return; }
          blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); }, reject);
        }, "image/png");
      });
    }
    return bannerPromise;
  }

  /* ================= DOCX ================= */
  function buildDocx() {
    return bannerPng().then(function (png) {
      function run(text, rPr) {
        return "<w:r>" + (rPr ? "<w:rPr>" + rPr + "</w:rPr>" : "") + '<w:t xml:space="preserve">' + O.xmlEscape(text) + "</w:t></w:r>";
      }
      function para(text, pPr) {
        return "<w:p>" + (pPr ? "<w:pPr>" + pPr + "</w:pPr>" : "") + run(text) + "</w:p>";
      }
      function cell(text, w, bold, fill) {
        var tcPr = '<w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' + (fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>' : "") + "</w:tcPr>";
        return "<w:tc>" + tcPr + '<w:p><w:pPr><w:spacing w:after="0"/></w:pPr>' + run(text, bold ? "<w:b/>" : "") + "</w:p></w:tc>";
      }
      function row(cells) { return "<w:tr>" + cells.join("") + "</w:tr>"; }
      function bd(side) { return "<w:" + side + ' w:val="single" w:sz="4" w:space="0" w:color="B8C4D4"/>'; }
      var li = '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
      var mixed = "<w:p>" +
        run("Откройте файл или перетащите его в окно: абзацы можно править прямо на странице, а затем сохранить документ в новый файл. Поддерживается ") +
        run("жирный", "<w:b/>") + run(", ") + run("курсив", "<w:i/>") + run(", ") +
        run("подчёркивание", '<w:u w:val="single"/>') + run(" и ") + run("цвет", '<w:b/><w:color w:val="C0392B"/>') + run(".") +
        "</w:p>";
      var table = "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblBorders>" +
        bd("top") + bd("left") + bd("bottom") + bd("right") + bd("insideH") + bd("insideV") +
        '</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="3600"/><w:gridCol w:w="2400"/></w:tblGrid>' +
        row([cell("Формат", 2000, true, "D9E2F3"), cell("Что внутри", 3600, true, "D9E2F3"), cell("Что можно править", 2400, true, "D9E2F3")]) +
        row([cell("DOCX", 2000), cell("Абзацы, таблицы, картинки", 3600), cell("Текст абзацев", 2400)]) +
        row([cell("XLSX", 2000), cell("Листы, числа, формулы", 3600), cell("Значения ячеек", 2400)]) +
        row([cell("PPTX", 2000), cell("Слайды, фигуры, таблицы", 3600), cell("Текст фигур", 2400)]) +
        "</w:tbl>";
      var drawing = '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
        '<wp:extent cx="3048000" cy="1143000"/><wp:effectExtent l="0" t="0" r="0" b="0"/>' +
        '<wp:docPr id="1" name="Пример изображения"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
        '<pic:nvPicPr><pic:cNvPr id="1" name="sample.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
        '<pic:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1143000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
        "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>";

      var docXml = HEAD +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' +
        para("Документы Microsoft Office", '<w:pStyle w:val="Title"/>') +
        para("Просмотр и базовое редактирование DOCX, XLSX и PPTX в браузере", '<w:pStyle w:val="Subtitle"/>') +
        para("Что умеет просмотрщик", '<w:pStyle w:val="Heading1"/>') +
        mixed +
        para("Текст абзацев, заголовки и списки", li) +
        para("Таблицы с объединёнными ячейками и заливкой", li) +
        para("Картинки из word/media и ссылки на них", li) +
        para("Таблица с данными", '<w:pStyle w:val="Heading2"/>') + table +
        para("Картинка", '<w:pStyle w:val="Heading2"/>') + drawing +
        para("Последний абзац: попробуйте изменить этот текст и нажмите «Скачать».") +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>' +
        "</w:body></w:document>";

      var stylesXml = HEAD +
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="5B6B7F"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="153A6B"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="153A6B"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/><w:color w:val="44546A"/></w:rPr></w:style>' +
        '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
        "</w:styles>";

      var numberingXml = HEAD +
        '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
        '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

      var contentTypes = HEAD +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
        "</Types>";

      return O.writeZip([
        entry("[Content_Types].xml", contentTypes),
        entry("_rels/.rels", rels([["rId1", REL + "officeDocument", "word/document.xml"]])),
        entry("word/document.xml", docXml),
        entry("word/_rels/document.xml.rels", rels([
          ["rIdImg", REL + "image", "media/sample.png"],
          ["rIdStyles", REL + "styles", "styles.xml"],
          ["rIdNum", REL + "numbering", "numbering.xml"]
        ])),
        entry("word/styles.xml", stylesXml),
        entry("word/numbering.xml", numberingXml),
        { name: "word/media/sample.png", data: png }
      ]);
    });
  }

  /* ================= XLSX ================= */
  function xlCell(ref, o) {
    var attrs = ' r="' + ref + '"';
    if (o.t) attrs += ' t="' + o.t + '"';
    if (o.s != null) attrs += ' s="' + o.s + '"';
    var inner = "";
    if (o.f) inner += "<f>" + O.xmlEscape(o.f) + "</f>";
    if (o.v != null) inner += "<v>" + O.xmlEscape(String(o.v)) + "</v>";
    return "<c" + attrs + ">" + inner + "</c>";
  }
  function xlRow(r, cells) { return '<row r="' + r + '">' + cells.join("") + "</row>"; }
  function xlSheet(dim, rows, merges) {
    return HEAD + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<dimension ref="' + dim + '"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
      "<sheetData>" + rows.join("") + "</sheetData>" +
      (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join("") + "</mergeCells>" : "") +
      "</worksheet>";
  }
  function buildXlsx() {
    var str = [
      "Товар", "Количество", "Цена", "Сумма", "Ноутбук", "Мышь", "Клавиатура", "Монитор",
      "Итого", "Дата", "В наличии", "Комментарий", "Проверьте формулу после правки",
      "Категория", "Значение", "Формат", "XLSX", "Листов в книге", "Формул на листе «Продажи»",
      "Дата отчёта", "Проверка", "Объединённая ячейка A8:B8"
    ];
    var shared = HEAD + '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' + str.length + '" uniqueCount="' + str.length + '">' +
      str.map(function (t) { return '<si><t xml:space="preserve">' + O.xmlEscape(t) + "</t></si>"; }).join("") + "</sst>";

    var s1 = [
      xlRow(1, [xlCell("A1", { t: "s", s: 1, v: 0 }), xlCell("B1", { t: "s", s: 1, v: 1 }), xlCell("C1", { t: "s", s: 1, v: 2 }), xlCell("D1", { t: "s", s: 1, v: 3 })]),
      xlRow(2, [xlCell("A2", { t: "s", v: 4 }), xlCell("B2", { v: 3 }), xlCell("C2", { v: 54990 }), xlCell("D2", { f: "B2*C2", v: 164970 })]),
      xlRow(3, [xlCell("A3", { t: "s", v: 5 }), xlCell("B3", { v: 12 }), xlCell("C3", { v: 1290 }), xlCell("D3", { f: "B3*C3", v: 15480 })]),
      xlRow(4, [xlCell("A4", { t: "s", v: 6 }), xlCell("B4", { v: 8 }), xlCell("C4", { v: 3200 }), xlCell("D4", { f: "B4*C4", v: 25600 })]),
      xlRow(5, [xlCell("A5", { t: "s", v: 7 }), xlCell("B5", { v: 2 }), xlCell("C5", { v: 18990 }), xlCell("D5", { f: "B5*C5", v: 37980 })]),
      xlRow(6, [xlCell("A6", { t: "s", s: 1, v: 8 }), xlCell("D6", { s: 1, f: "SUM(D2:D5)", v: 244030 })]),
      xlRow(8, [xlCell("A8", { t: "s", v: 9 }), xlCell("B8", { s: 2, v: 46385 })]),
      xlRow(9, [xlCell("A9", { t: "s", v: 10 }), xlCell("B9", { t: "b", v: 1 })]),
      xlRow(10, [xlCell("A10", { t: "s", v: 11 }), xlCell("B10", { t: "s", v: 12 })])
    ];
    var s2 = [
      xlRow(1, [xlCell("A1", { t: "s", s: 1, v: 13 }), xlCell("B1", { t: "s", s: 1, v: 14 })]),
      xlRow(2, [xlCell("A2", { t: "s", v: 15 }), xlCell("B2", { t: "s", v: 16 })]),
      xlRow(3, [xlCell("A3", { t: "s", v: 17 }), xlCell("B3", { v: 2 })]),
      xlRow(4, [xlCell("A4", { t: "s", v: 18 }), xlCell("B4", { v: 5 })]),
      xlRow(5, [xlCell("A5", { t: "s", v: 19 }), xlCell("B5", { s: 2, v: 46385 })]),
      xlRow(6, [xlCell("A6", { t: "s", v: 20 }), xlCell("B6", { t: "b", v: 1 })]),
      xlRow(8, [xlCell("A8", { t: "s", v: 21 })])
    ];

    var workbook = HEAD + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="Продажи" sheetId="1" r:id="rId1"/><sheet name="Итоги" sheetId="2" r:id="rId2"/></sheets></workbook>';
    var styles = HEAD + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
      '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    var contentTypes = HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
      "</Types>";
    return O.writeZip([
      entry("[Content_Types].xml", contentTypes),
      entry("_rels/.rels", rels([["rId1", REL + "officeDocument", "xl/workbook.xml"]])),
      entry("xl/workbook.xml", workbook),
      entry("xl/_rels/workbook.xml.rels", rels([
        ["rId1", REL + "worksheet", "worksheets/sheet1.xml"],
        ["rId2", REL + "worksheet", "worksheets/sheet2.xml"],
        ["rId3", REL + "styles", "styles.xml"],
        ["rId4", REL + "sharedStrings", "sharedStrings.xml"]
      ])),
      entry("xl/worksheets/sheet1.xml", xlSheet("A1:D10", s1, ["A6:C6"])),
      entry("xl/worksheets/sheet2.xml", xlSheet("A1:B8", s2, ["A8:B8"])),
      entry("xl/sharedStrings.xml", shared),
      entry("xl/styles.xml", styles)
    ]);
  }

  /* ================= PPTX ================= */
  function pRun(text, o) {
    o = o || {};
    var attrs = ' lang="ru-RU"';
    if (o.sz) attrs += ' sz="' + o.sz + '"';
    if (o.b) attrs += ' b="1"';
    if (o.i) attrs += ' i="1"';
    var fill = o.color ? '<a:solidFill><a:srgbClr val="' + o.color + '"/></a:solidFill>' : "";
    return "<a:r><a:rPr" + attrs + ">" + fill + '<a:latin typeface="Calibri"/></a:rPr><a:t>' + O.xmlEscape(text) + "</a:t></a:r>";
  }
  function aPara(text, o, pPr) {
    return "<a:p>" + (pPr || "") + pRun(text, o) + "</a:p>";
  }
  function pGroupStart() {
    return '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  }
  function pShape(id, name, x, y, w, h, geom, o) {
    o = o || {};
    var fill = o.fill ? '<a:solidFill><a:srgbClr val="' + o.fill + '"/></a:solidFill>' : "<a:noFill/>";
    var tx = o.paras ? "<p:txBody><a:bodyPr wrap=\"square\" " + (o.bodyAttrs || "") + "/><a:lstStyle/>" + o.paras.join("") + "</p:txBody>" : "";
    return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + O.xmlEscape(name) + '"/><p:cNvSpPr' + (o.txBox ? ' txBox="1"' : "") + '/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm>' +
      '<a:prstGeom prst="' + geom + '"><a:avLst/></a:prstGeom>' + fill + "<a:ln><a:noFill/></a:ln></p:spPr>" + tx + "</p:sp>";
  }
  function pPic(id, name, x, y, w, h, rid) {
    return '<p:pic><p:nvPicPr><p:cNvPr id="' + id + '" name="' + O.xmlEscape(name) + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
      '<p:blipFill><a:blip r:embed="' + rid + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
  }
  function pTable(id, name, x, y, colW, rows, rowH) {
    var totalW = colW.reduce(function (a, b) { return a + b; }, 0);
    var grid = colW.map(function (w) { return '<a:gridCol w="' + emu(w) + '"/>'; }).join("");
    var trs = rows.map(function (row) {
      var cells = row.map(function (c) {
        var pp = c.bold ? '<a:pPr algn="ctr"/>' : "";
        var tcPr = c.fill ? '<a:tcPr><a:solidFill><a:srgbClr val="' + c.fill + '"/></a:solidFill></a:tcPr>' : "<a:tcPr/>";
        return "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>" + aPara(c.text, { sz: 1600, b: !!c.bold, color: c.color || "1A2230" }, pp) + "</a:txBody>" + tcPr + "</a:tc>";
      }).join("");
      return '<a:tr h="' + emu(rowH) + '">' + cells + "</a:tr>";
    }).join("");
    return '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + id + '" name="' + O.xmlEscape(name) + '"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
      '<p:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(totalW) + '" cy="' + emu(rowH * rows.length) + '"/></p:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>' +
      '<a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>' + grid + "</a:tblGrid>" + trs + "</a:tbl></a:graphicData></a:graphic></p:graphicFrame>";
  }
  function slideXml(shapes) {
    return HEAD + '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      "<p:cSld><p:spTree>" + pGroupStart() + shapes.join("") + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>";
  }
  function footer(text) {
    return pShape(9, "Нижний колонтитул", 80, 640, 1120, 40, "rect", { txBox: true, paras: [aPara(text, { sz: 1200, color: "5B6B7F" })] });
  }
  function bulletPara(text) {
    return aPara(text, { sz: 2200, color: "1A2230" },
      '<a:pPr marL="342900" indent="-342900"><a:spcAft><a:spcPts val="1200"/></a:spcAft><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>');
  }

  function buildPptx() {
    return bannerPng().then(function (png) {
      var s1 = slideXml([
        pShape(2, "Заголовок", 0, 0, 1280, 120, "rect", {
          fill: "1F5FAE", bodyAttrs: 'anchor="ctr" lIns="457200" rIns="457200" tIns="45720" bIns="45720"',
          paras: [aPara("Документы Microsoft Office", { sz: 3600, b: true, color: "FFFFFF" }, '<a:pPr algn="ctr"/>')]
        }),
        pShape(3, "Круг", 1140, 170, 80, 80, "ellipse", { fill: "FFC000" }),
        pShape(4, "Текст", 80, 170, 1010, 420, "rect", {
          txBox: true, bodyAttrs: 'lIns="91440" rIns="91440" tIns="45720" bIns="45720"',
          paras: [
            bulletPara("Откройте DOCX, XLSX или PPTX — документ покажется прямо в браузере."),
            bulletPara("Текст фигур на слайдах можно править: кликните по абзацу и печатайте."),
            bulletPara("Кнопка «Скачать» сохранит презентацию в новый файл — данные не покидают устройство.")
          ]
        }),
        footer("Слайд 1 из 3 · пример для просмотрщика Office")
      ]);

      var s2 = slideXml([
        pShape(2, "Заголовок", 80, 48, 1120, 80, "rect", { txBox: true, paras: [aPara("Что внутри", { sz: 3200, b: true, color: "153A6B" })] }),
        pShape(3, "Список", 80, 160, 620, 420, "rect", {
          txBox: true, bodyAttrs: 'lIns="91440" rIns="91440" tIns="45720" bIns="45720"',
          paras: [
            bulletPara("Заголовки, списки и оформленный текст"),
            bulletPara("Картинки из ppt/media и ссылки на них"),
            bulletPara("Таблицы показываются на слайде без правки"),
            bulletPara("Нижний колонтитул можно править как обычный текст")
          ]
        }),
        pPic(4, "Картинка 1", 740, 190, 480, 180, "rId2"),
        pShape(5, "Подпись", 740, 385, 480, 40, "rect", { txBox: true, paras: [aPara("Рисунок 640×240 px из ppt/media/image1.png", { sz: 1400, color: "5B6B7F" })] }),
        footer("Слайд 2 из 3 · пример для просмотрщика Office")
      ]);

      var hdr = "DCE7F5";
      var table = pTable(4, "Таблица 1", 80, 170, [250, 450, 420], [
        [{ text: "Формат", bold: true, fill: hdr }, { text: "Что открывается", bold: true, fill: hdr }, { text: "Что можно править", bold: true, fill: hdr }],
        [{ text: "DOCX" }, { text: "Абзацы, таблицы, картинки" }, { text: "Текст абзацев" }],
        [{ text: "XLSX", fill: "F4F7FB" }, { text: "Листы, числа, формулы", fill: "F4F7FB" }, { text: "Значения ячеек", fill: "F4F7FB" }],
        [{ text: "PPTX" }, { text: "Слайды, фигуры, таблицы" }, { text: "Текст фигур" }]
      ], 78);
      var s3 = slideXml([
        pShape(2, "Заголовок", 80, 48, 1120, 80, "rect", { txBox: true, paras: [aPara("Сравнение форматов", { sz: 3200, b: true, color: "153A6B" })] }),
        table,
        footer("Слайд 3 из 3 · пример для просмотрщика Office")
      ]);

      var layoutSpTree = pGroupStart();
      var layout = HEAD + '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">' +
        '<p:cSld name="Пустой"><p:spTree>' + layoutSpTree + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>";
      var master = HEAD + '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
        '<p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>' + layoutSpTree + "</p:spTree></p:cSld>" +
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>';
      var theme = HEAD + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements>' +
        '<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>' +
        '<a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>' +
        '<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
        '<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
        '<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
        '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
        '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
        "</a:themeElements></a:theme>";
      var pres = HEAD + '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
        '<p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst>' +
        '<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>';
      var contentTypes = HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
        '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
        '<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
        '<Override PartName="/ppt/slides/slide3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
        "</Types>";
      var slideRels = function (img) {
        var list = [["rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml"]];
        if (img) list.push(["rId2", REL + "image", "../media/image1.png"]);
        return rels(list);
      };
      return O.writeZip([
        entry("[Content_Types].xml", contentTypes),
        entry("_rels/.rels", rels([["rId1", REL + "officeDocument", "ppt/presentation.xml"]])),
        entry("ppt/presentation.xml", pres),
        entry("ppt/_rels/presentation.xml.rels", rels([
          ["rId1", REL + "slideMaster", "slideMasters/slideMaster1.xml"],
          ["rId2", REL + "slide", "slides/slide1.xml"],
          ["rId3", REL + "slide", "slides/slide2.xml"],
          ["rId4", REL + "slide", "slides/slide3.xml"]
        ])),
        entry("ppt/slideMasters/slideMaster1.xml", master),
        entry("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([
          ["rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml"],
          ["rId2", REL + "theme", "../theme/theme1.xml"]
        ])),
        entry("ppt/slideLayouts/slideLayout1.xml", layout),
        entry("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", REL + "slideMaster", "../slideMasters/slideMaster1.xml"]])),
        entry("ppt/theme/theme1.xml", theme),
        entry("ppt/slides/slide1.xml", s1),
        entry("ppt/slides/_rels/slide1.xml.rels", slideRels(false)),
        entry("ppt/slides/slide2.xml", s2),
        entry("ppt/slides/_rels/slide2.xml.rels", slideRels(true)),
        entry("ppt/slides/slide3.xml", s3),
        entry("ppt/slides/_rels/slide3.xml.rels", slideRels(false)),
        { name: "ppt/media/image1.png", data: png }
      ]);
    });
  }

  window.OfficeSamples = { docx: buildDocx, xlsx: buildXlsx, pptx: buildPptx };
})();
