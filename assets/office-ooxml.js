/* OOXML-упаковка (DOCX/XLSX/PPTX): чтение и запись ZIP без внешних библиотек
   (нативные DecompressionStream/CompressionStream, deflate-raw), плюс небольшие
   помощники для XML и DOM. UMD: Node (ZIP и утилиты) + браузер. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OfficeOoxml = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function utf8Encode(str) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(String(str));
    var s = unescape(encodeURIComponent(String(str)));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function utf8Decode(bytes) {
    var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8").decode(b);
    var s = "";
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return decodeURIComponent(escape(s));
  }

  function toBytes(data) {
    if (data == null) return new Uint8Array(0);
    if (typeof data === "string") return utf8Encode(data);
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return utf8Encode(String(data));
  }

  async function deflateRaw(bytes) {
    if (typeof CompressionStream !== "function") throw new Error("CompressionStream недоступен");
    var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== "function") throw new Error("DecompressionStream недоступен");
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function readU64(bytes, off) {
    var lo = bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24);
    var hi = bytes[off + 4] | (bytes[off + 5] << 8) | (bytes[off + 6] << 16) | (bytes[off + 7] << 24);
    return (hi >>> 0) * 4294967296 + (lo >>> 0);
  }

  /* Чтение ZIP: возвращает массив { name, dir, data: Uint8Array } (порядок — как в каталоге). */
  async function readZip(input) {
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    var stop = Math.max(0, u8.length - 22 - 65535);
    for (var i = u8.length - 22; i >= stop; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("ZIP: не найден конец центрального каталога — файл повреждён");
    var total = dv.getUint16(eocd + 10, true);
    var cdSize = dv.getUint32(eocd + 12, true);
    var cdOff = dv.getUint32(eocd + 16, true);
    if (total === 0xFFFF || cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) {
      var loc = eocd - 20;
      if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
        var z64 = readU64(u8, loc + 8);
        if (dv.getUint32(z64, true) === 0x06064b50) {
          total = readU64(u8, z64 + 32);
          cdSize = readU64(u8, z64 + 40);
          cdOff = readU64(u8, z64 + 48);
        }
      }
    }
    if (cdOff + cdSize > u8.length) throw new Error("ZIP: каталог выходит за пределы файла");
    var entries = [];
    var p = cdOff;
    for (var n = 0; n < total; n++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error("ZIP: повреждён центральный каталог");
      var method = dv.getUint16(p + 10, true);
      var crc = dv.getUint32(p + 16, true);
      var compSize = dv.getUint32(p + 20, true);
      var uncompSize = dv.getUint32(p + 24, true);
      var nameLen = dv.getUint16(p + 28, true);
      var extraLen = dv.getUint16(p + 30, true);
      var commentLen = dv.getUint16(p + 32, true);
      var localOff = dv.getUint32(p + 42, true);
      var name = utf8Decode(u8.subarray(p + 46, p + 46 + nameLen));
      var extra = u8.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
      if (uncompSize === 0xFFFFFFFF || compSize === 0xFFFFFFFF || localOff === 0xFFFFFFFF) {
        var ep = 0;
        while (ep + 4 <= extra.length) {
          var eid = extra[ep] | (extra[ep + 1] << 8);
          var esz = extra[ep + 2] | (extra[ep + 3] << 8);
          if (eid === 0x0001) {
            var q = ep + 4;
            if (uncompSize === 0xFFFFFFFF) { uncompSize = readU64(extra, q); q += 8; }
            if (compSize === 0xFFFFFFFF) { compSize = readU64(extra, q); q += 8; }
            if (localOff === 0xFFFFFFFF) { localOff = readU64(extra, q); q += 8; }
            break;
          }
          ep += 4 + esz;
        }
      }
      entries.push({ name: name, dir: /\/$/.test(name), method: method, crc: crc, compSize: compSize, uncompSize: uncompSize, localOff: localOff });
      p += 46 + nameLen + extraLen + commentLen;
    }
    for (var j = 0; j < entries.length; j++) {
      var e = entries[j];
      if (e.dir) { e.data = new Uint8Array(0); continue; }
      var lo = e.localOff;
      if (lo + 30 > u8.length || dv.getUint32(lo, true) !== 0x04034b50) throw new Error("ZIP: повреждён локальный заголовок (" + e.name + ")");
      var ln = dv.getUint16(lo + 26, true);
      var le = dv.getUint16(lo + 28, true);
      var start = lo + 30 + ln + le;
      if (start + e.compSize > u8.length) throw new Error("ZIP: данные выходят за пределы файла (" + e.name + ")");
      var comp = u8.subarray(start, start + e.compSize);
      if (e.method === 0) e.data = comp.slice();
      else if (e.method === 8) e.data = await inflateRaw(comp);
      else throw new Error("ZIP: метод сжатия " + e.method + " не поддерживается (" + e.name + ")");
      if (e.uncompSize && e.data.length !== e.uncompSize) throw new Error("ZIP: неверный размер после распаковки (" + e.name + ")");
      if (crc32(e.data) !== e.crc) throw new Error("ZIP: повреждённые данные, контрольная сумма не совпала (" + e.name + ")");
    }
    return entries.map(function (x) { return { name: x.name, dir: x.dir, data: x.data }; });
  }

  /* Запись ZIP: entries — [{ name, data: Uint8Array|string }]. Метод 8 (deflate), если сжатие меньше. */
  async function writeZip(entries) {
    if (!entries || !entries.length) throw new Error("ZIP: нет файлов для записи");
    if (entries.length > 65534) throw new Error("ZIP: слишком много файлов");
    var now = new Date();
    var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    var dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    var canDeflate = typeof CompressionStream === "function";
    var locals = [], centrals = [], offset = 0;
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var name = String(e.name || "").replace(/^\/+/, "");
      if (!name) throw new Error("ZIP: пустое имя файла");
      var isDir = /\/$/.test(name);
      var data = isDir ? new Uint8Array(0) : toBytes(e.data);
      var nameBytes = utf8Encode(name);
      var crc = crc32(data);
      var method = 0, payload = data;
      if (!isDir && canDeflate && data.length > 64) {
        try {
          var d = await deflateRaw(data);
          if (d.length < data.length) { method = 8; payload = d; }
        } catch (err) { method = 0; payload = data; }
      }
      if (offset + 30 + nameBytes.length + payload.length > 0xFFFFFFF0) throw new Error("ZIP: результат больше 4 ГБ — не поддерживается");
      var lh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, method, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      locals.push(lh, payload);
      var ch = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 0x031E, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centrals.push(ch);
      offset += lh.length + payload.length;
    }
    var cdSize = 0;
    for (var c = 0; c < centrals.length; c++) cdSize += centrals[c].length;
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, centrals.length, true);
    ev.setUint16(10, centrals.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    var out = new Uint8Array(offset + cdSize + 22);
    var pos = 0;
    for (var a = 0; a < locals.length; a++) { out.set(locals[a], pos); pos += locals[a].length; }
    for (var b = 0; b < centrals.length; b++) { out.set(centrals[b], pos); pos += centrals[b].length; }
    out.set(eocd, pos);
    return out;
  }

  /* ---------- XML и DOM ---------- */
  function xmlEscape(s) {
    return String(s == null ? "" : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  function parseXml(text, label) {
    var doc = new DOMParser().parseFromString(String(text == null ? "" : text), "application/xml");
    var err = doc.getElementsByTagName("parsererror")[0];
    if (err || !doc.documentElement) throw new Error("XML" + (label ? " (" + label + ")" : "") + ": ошибка разбора");
    return doc;
  }

  function serializeXml(doc) {
    var s = new XMLSerializer().serializeToString(doc);
    if (s.indexOf("<?xml") !== 0) s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + s;
    return s;
  }

  function firstStartTag(xml) {
    var clean = String(xml || "").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
    var i = clean.indexOf("<");
    if (i < 0) return null;
    var close = clean.indexOf(">", i);
    if (close < 0) return null;
    return /^<([A-Za-z_][\w:.-]*)([^>]*)>$/.exec(clean.slice(i, close + 1));
  }

  /* Сериализация XML с сохранением xmlns-объявлений корня из исходника:
     XMLSerializer может выбросить «неиспользуемые» объявления, на которые
     ссылается mc:Ignorable, и Word/Excel считают файл повреждённым. */
  function serializeXmlPreserve(doc, originalXml) {
    var s = serializeXml(doc);
    var m0 = firstStartTag(originalXml);
    var m1 = firstStartTag(s);
    if (!m0 || !m1) return s;
    var ns = [];
    var re = /\sxmlns:([A-Za-z_][\w.-]*)="([^"]*)"/g;
    var mm;
    while ((mm = re.exec(m0[2]))) ns.push([mm[1], mm[2]]);
    if (!ns.length) return s;
    var add = "";
    ns.forEach(function (p) {
      if (m1[2].indexOf("xmlns:" + p[0] + "=") === -1) add += ' xmlns:' + p[0] + '="' + xmlEscape(p[1]) + '"';
    });
    if (!add) return s;
    var idx = s.indexOf(m1[0]);
    var selfClose = /\/\s*>$/.test(m1[0]);
    var attrs = selfClose ? m1[2].replace(/\/\s*$/, "") : m1[2];
    var newTag = "<" + m1[1] + attrs + add + (selfClose ? "/>" : ">");
    return s.slice(0, idx) + newTag + s.slice(idx + m1[0].length);
  }

  function kids(el, local) {
    var out = [];
    if (!el) return out;
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && (!local || c.localName === local)) out.push(c);
    }
    return out;
  }

  function first(el, local) {
    if (!el) return null;
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && c.localName === local) return c;
    }
    return null;
  }

  function all(el, local) {
    if (!el) return [];
    return Array.prototype.slice.call(el.getElementsByTagNameNS("*", local));
  }

  function attr(el, name) {
    if (!el) return null;
    var v = el.getAttribute(name);
    if (v != null) return v;
    var i = name.indexOf(":");
    if (i > 0) {
      var local = name.slice(i + 1);
      if (el.attributes) {
        for (var k = 0; k < el.attributes.length; k++) {
          var a = el.attributes[k];
          if ((a.localName || a.name) === local) return a.value;
        }
      }
    }
    return null;
  }

  function textOf(el) {
    return el ? (el.textContent || "") : "";
  }

  /* Карта связей из .rels: { rId: target }. */
  function relsMap(xmlText) {
    var map = {};
    if (!xmlText) return map;
    try {
      var doc = parseXml(xmlText, "rels");
      var rels = all(doc, "Relationship");
      for (var i = 0; i < rels.length; i++) {
        var id = rels[i].getAttribute("Id");
        var target = rels[i].getAttribute("Target");
        if (id && target != null) map[id] = target.replace(/\\/g, "/");
      }
    } catch (e) { /* нет связей — пустая карта */ }
    return map;
  }

  function resolvePath(base, target) {
    if (!target) return "";
    var t = String(target).replace(/\\/g, "/");
    if (t.charAt(0) === "/") return t.replace(/^\/+/, "");
    var parts = String(base || "").split("/");
    parts.pop();
    var segs = t.split("/");
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s === "" || s === ".") continue;
      if (s === "..") parts.pop();
      else parts.push(s);
    }
    return parts.join("/");
  }

  function formatBytes(bytes) {
    var n = Number(bytes);
    if (!isFinite(n) || n <= 0) return "0 Б";
    if (n < 1024) return Math.round(n) + " Б";
    var kb = n / 1024;
    if (kb < 1024) return (kb >= 100 ? String(Math.round(kb)) : kb.toFixed(1).replace(".", ",")) + " КБ";
    var mb = kb / 1024;
    if (mb < 1024) return (mb >= 100 ? String(Math.round(mb)) : mb.toFixed(1).replace(".", ",")) + " МБ";
    var gb = mb / 1024;
    return (gb >= 100 ? String(Math.round(gb)) : gb.toFixed(1).replace(".", ",")) + " ГБ";
  }

  return {
    crc32: crc32,
    utf8Encode: utf8Encode,
    utf8Decode: utf8Decode,
    readZip: readZip,
    writeZip: writeZip,
    xmlEscape: xmlEscape,
    parseXml: parseXml,
    serializeXml: serializeXml,
    serializeXmlPreserve: serializeXmlPreserve,
    kids: kids,
    first: first,
    all: all,
    attr: attr,
    textOf: textOf,
    relsMap: relsMap,
    resolvePath: resolvePath,
    formatBytes: formatBytes
  };
});
