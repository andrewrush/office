/* Markdown → PDF: разбор Markdown (блоки и инлайн-стили). */
(function () {
  "use strict";

  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", laquo: "\u00ab", raquo: "\u00bb" };

  function findClosing(src, from, mark, ch) {
    let i = from;
    while (i < src.length) {
      const k = src.indexOf(mark, i);
      if (k === -1) return -1;
      const before = src[k - 1], after = src[k + mark.length];
      if (!before || /\s/.test(before)) { i = k + 1; continue; }
      if (mark.length === 1) {
        if (src[k - 1] === ch || src[k + 1] === ch) { i = k + 1; continue; }
      } else if (mark.length === 2) {
        if (src[k - 2] === ch || src[k + 2] === ch) { i = k + 1; continue; }
      }
      if (ch === "_" && after && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) { i = k + 1; continue; }
      return k;
    }
    return -1;
  }

  function matchLink(src, open) {
    let depth = 0, i = open, close = -1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "\\") { i++; continue; }
      if (c === "`") {
        let n = 1; while (src[i + n] === "`") n++;
        const f = "`".repeat(n), e = src.indexOf(f, i + n);
        if (e !== -1) { i = e + n - 1; continue; }
      }
      if (c === "[") depth++;
      else if (c === "]") { depth--; if (depth === 0) { close = i; break; } }
    }
    if (close === -1 || src[close + 1] !== "(") return null;
    let j = close + 2;
    while (j < src.length && /\s/.test(src[j])) j++;
    let url = "";
    if (src[j] === "<") {
      const e = src.indexOf(">", j + 1);
      if (e === -1) return null;
      url = src.slice(j + 1, e); j = e + 1;
    } else {
      const start = j;
      let paren = 0;
      while (j < src.length) {
        const c = src[j];
        if (c === "\\" && j + 1 < src.length) { j += 2; continue; }
        if (c === "(") paren++;
        else if (c === ")") { if (paren === 0) break; paren--; }
        else if (/\s/.test(c) && paren === 0) break;
        j++;
      }
      url = src.slice(start, j);
    }
    while (j < src.length && /\s/.test(src[j])) j++;
    if (src[j] === '"' || src[j] === "'") {
      const q = src[j], e = src.indexOf(q, j + 1);
      if (e !== -1) j = e + 1;
    } else if (src[j] === "(") {
      const e = src.indexOf(")", j + 1);
      if (e !== -1) j = e + 1;
    }
    while (j < src.length && /\s/.test(src[j])) j++;
    if (src[j] !== ")") return null;
    url = url.replace(/\\([\\`*_{}\[\]()#+\-.!|~<>])/g, "$1");
    return { label: src.slice(open + 1, close), url: url, end: j + 1 };
  }

  function parseInline(src, baseStyle) {
    const runs = [];
    const style = Object.assign({ bold: false, italic: false, code: false, strike: false, link: null }, baseStyle || {});
    let i = 0, buf = "";
    const push = (text, st, extra) => {
      if (!text) return;
      const r = Object.assign({ text: text, bold: !!st.bold, italic: !!st.italic, code: !!st.code, strike: !!st.strike, link: st.link || null }, extra || {});
      const last = runs[runs.length - 1];
      if (last && !last.image && !r.image && !last.br && !r.br &&
        !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.code === !!r.code && !!last.strike === !!r.strike && (last.link || null) === (r.link || null)) last.text += r.text;
      else runs.push(r);
    };
    const pushBreak = () => { runs.push({ br: true }); };
    const flush = () => { if (buf) { push(buf, style); buf = ""; } };
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\" && i + 1 < src.length) {
        const nx = src[i + 1];
        if (nx === "\n") { flush(); pushBreak(); i += 2; continue; }
        if (/[\\`*_{}\[\]()#+\-.!|~<>]/.test(nx)) { buf += nx; i += 2; continue; }
      }
      if (ch === "\n") {
        if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ""); flush(); pushBreak(); }
        else flush();
        i++;
        while (i < src.length && src[i] === " ") i++;
        continue;
      }
      if (ch === "`") {
        let n = 1; while (src[i + n] === "`") n++;
        const fence = "`".repeat(n);
        let j = i + n, found = -1;
        while (j < src.length) {
          const k = src.indexOf(fence, j);
          if (k === -1) break;
          if (src[k + n] === "`" || src[k - 1] === "`") { j = k + 1; continue; }
          found = k; break;
        }
        if (found !== -1) {
          flush();
          let code = src.slice(i + n, found).replace(/\n/g, " ");
          if (code.length >= 2 && code[0] === " " && code[code.length - 1] === " " && /[^ ]/.test(code)) code = code.slice(1, -1);
          push(code, Object.assign({}, style, { code: true, bold: false, italic: false }));
          i = found + n; continue;
        }
        buf += fence; i += n; continue;
      }
      if (ch === "!" && src[i + 1] === "[") {
        const img = matchLink(src, i + 1);
        if (img) { flush(); push(img.label || "\u0438\u0437\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0438\u0435", Object.assign({}, style, { image: img.url, link: null })); i = img.end; continue; }
      }
      if (ch === "[") {
        const lk = matchLink(src, i);
        if (lk) {
          flush();
          const inner = parseInline(lk.label, Object.assign({}, style, { link: lk.url }));
          for (const r of inner) runs.push(r);
          i = lk.end; continue;
        }
      }
      if (ch === "<") {
        const rest = src.slice(i);
        const auto = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/.exec(rest);
        if (auto) { flush(); push(auto[1].replace(/^mailto:/, ""), Object.assign({}, style, { link: auto[1], bold: false, italic: false, code: false })); i += auto[0].length; continue; }
        const br = /^<br\s*\/?>/i.exec(rest);
        if (br) { flush(); pushBreak(); i += br[0].length; continue; }
        const tag = /^<\/?[a-zA-Z][^>]*>/.exec(rest);
        if (tag) { flush(); i += tag[0].length; continue; }
      }
      if (ch === "&") {
        const ent = /^&(#[0-9]{1,7}|#x[0-9a-fA-F]{1,6}|[a-z]+);/.exec(src.slice(i));
        if (ent) {
          const nm = ent[1]; let val = null;
          if (nm[0] === "#") {
            const cp = nm[1].toLowerCase() === "x" ? parseInt(nm.slice(2), 16) : parseInt(nm.slice(1), 10);
            if (cp > 0 && cp <= 0x10ffff) { try { val = String.fromCodePoint(cp); } catch (e) { val = null; } }
          } else val = ENTITIES[nm] || null;
          if (val !== null) { buf += val; i += ent[0].length; continue; }
        }
      }
      if (ch === "*" || ch === "_" || ch === "~") {
        const triple = ch !== "~" && src.slice(i, i + 3) === ch + ch + ch;
        const dbl = !triple && src.slice(i, i + 2) === ch + ch;
        const mark = triple ? ch + ch + ch : (dbl ? ch + ch : ch);
        if (ch !== "~" || dbl) {
          const after = src[i + mark.length];
          const before = i > 0 ? src[i - 1] : "";
          const canOpen = after && !/\s/.test(after);
          const intra = ch === "_" && before && after && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after);
          if (canOpen && !intra) {
            const close = findClosing(src, i + mark.length, mark, ch);
            if (close !== -1) {
              flush();
              const ns = Object.assign({}, style);
              if (triple) { ns.bold = true; ns.italic = true; }
              else if (dbl) { if (ch === "~") ns.strike = true; else ns.bold = true; }
              else ns.italic = true;
              const inner = parseInline(src.slice(i + mark.length, close), ns);
              for (const r of inner) runs.push(r);
              i = close + mark.length; continue;
            }
          }
        }
      }
      buf += ch; i++;
    }
    flush();
    return runs;
  }

  function plainInline(runs) {
    let s = "";
    for (const r of runs || []) {
      if (r.br) s += " ";
      else if (r.text) s += r.text;
    }
    return s;
  }

  const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;
  const ATX_RE = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
  const HR_RE = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
  const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const QUOTE_RE = /^ {0,3}>\s?(.*)$/;
  const IMG_RE = /^ {0,3}!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)\s*$/;

  function isBlank(s) { return /^\s*$/.test(s); }

  function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
    const cells = [];
    let cur = "";
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "\\" && i + 1 < s.length) { cur += c + s[i + 1]; i++; continue; }
      if (c === "`") {
        let n = 1; while (s[i + n] === "`") n++;
        const f = "`".repeat(n), e = s.indexOf(f, i + n);
        if (e !== -1) { cur += s.slice(i, e + n); i = e + n - 1; continue; }
      }
      if (c === "|") { cells.push(cur.trim()); cur = ""; continue; }
      cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableDelim(line) {
    if (line.indexOf("|") === -1) return false;
    const cells = splitTableRow(line);
    return cells.length >= 1 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
  }

  function startsBlock(lines, i) {
    const s = lines[i];
    if (isBlank(s)) return true;
    if (FENCE_RE.test(s) || ATX_RE.test(s) || HR_RE.test(s) || QUOTE_RE.test(s) || LIST_RE.test(s)) return true;
    if (/^ {4}/.test(s) || /^\s*<!--/.test(s)) return true;
    if (IMG_RE.test(s)) return true;
    if (s.indexOf("|") !== -1 && i + 1 < lines.length && isTableDelim(lines[i + 1])) return true;
    return false;
  }

  function parseList(lines, start) {
    const items = [];
    const stack = [];
    let baseIndent = null, i = start, current = null;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        let k = i + 1;
        while (k < lines.length && isBlank(lines[k])) k++;
        const nx = k < lines.length ? LIST_RE.exec(lines[k]) : null;
        if (nx && (baseIndent === null || nx[1].replace(/\t/g, "    ").length >= baseIndent)) { i = k; continue; }
        break;
      }
      const m = LIST_RE.exec(line);
      if (m) {
        const indent = m[1].replace(/\t/g, "    ").length;
        if (baseIndent === null) baseIndent = indent;
        if (indent < baseIndent) break;
        while (stack.length && stack[stack.length - 1] > indent) stack.pop();
        if (!stack.length || indent > stack[stack.length - 1]) stack.push(indent);
        const level = stack.length - 1;
        const ordered = /\d/.test(m[2]);
        let content = m[3], task = null;
        const tm = /^\[([ xX])\]\s+(.*)$/.exec(content);
        if (tm) { task = tm[1].toLowerCase() === "x"; content = tm[2]; }
        current = { level: level, ordered: ordered, number: ordered ? parseInt(m[2], 10) : null, bullet: m[2], task: task, lines: [content] };
        items.push(current);
        i++;
        continue;
      }
      if (current) {
        if (/^ {0,3}(#{1,6}\s|`{3,}|~{3,}|>)/.test(line)) break;
        current.lines.push(line.trim());
        i++;
        continue;
      }
      break;
    }
    const out = items.map((it) => ({ level: it.level, ordered: it.ordered, number: it.number, task: it.task, text: it.lines.join("\n") }));
    return { block: { type: "list", items: out }, end: i };
  }

  function parseBlocks(md) {
    const text = String(md || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) { i++; continue; }
      // HTML-комментарий
      if (/^\s*<!--/.test(line)) {
        while (i < lines.length && !/-->/.test(lines[i])) i++;
        i++;
        continue;
      }
      // Блок кода ``` / ~~~
      const fm = FENCE_RE.exec(line);
      if (fm) {
        const fch = fm[1][0], flen = fm[1].length, lang = (fm[2] || "").trim();
        const closeRe = new RegExp("^ {0,3}" + (fch === "`" ? "`" : "~") + "{" + flen + ",}\\s*$");
        const codeLines = [];
        let j = i + 1;
        while (j < lines.length) {
          if (closeRe.test(lines[j])) { j++; break; }
          codeLines.push(lines[j]); j++;
        }
        blocks.push({ type: "code", lang: lang, text: codeLines.join("\n") });
        i = j; continue;
      }
      // Заголовок ATX
      const hm = ATX_RE.exec(line);
      if (hm) {
        const level = hm[1].length;
        const raw = (hm[2] || "").replace(/\s+#+\s*$/, "").trim();
        blocks.push({ type: "heading", level: level, inline: parseInline(raw) });
        i++; continue;
      }
      // Горизонтальная линия
      if (HR_RE.test(line)) { blocks.push({ type: "hr" }); i++; continue; }
      // Цитата
      if (QUOTE_RE.test(line)) {
        const inner = [];
        while (i < lines.length) {
          const qm = QUOTE_RE.exec(lines[i]);
          if (qm) { inner.push(qm[1]); i++; continue; }
          if (isBlank(lines[i])) break;
          // ленивое продолжение цитаты
          if (inner.length && !startsBlock(lines, i)) { inner.push(lines[i]); i++; continue; }
          break;
        }
        blocks.push({ type: "quote", blocks: parseBlocks(inner.join("\n")) });
        continue;
      }
      // Список
      if (LIST_RE.test(line)) {
        const res = parseList(lines, i);
        blocks.push(res.block);
        i = res.end;
        continue;
      }
      // Картинка отдельным блоком
      const im = IMG_RE.exec(line);
      if (im) {
        blocks.push({ type: "image", alt: im[1], src: im[2] });
        i++; continue;
      }
      // Таблица
      if (line.indexOf("|") !== -1 && i + 1 < lines.length && isTableDelim(lines[i + 1])) {
        const headerCells = splitTableRow(line);
        const delimCells = splitTableRow(lines[i + 1]);
        if (headerCells.length >= 1 && delimCells.length === headerCells.length) {
          const align = delimCells.map((c) => {
            const l = c.startsWith(":"), r = c.endsWith(":");
            return l && r ? "center" : (r ? "right" : "left");
          });
          let j = i + 2;
          const rows = [];
          while (j < lines.length && !isBlank(lines[j]) && lines[j].indexOf("|") !== -1 && !FENCE_RE.test(lines[j]) && !ATX_RE.test(lines[j]) && !QUOTE_RE.test(lines[j])) {
            let cells = splitTableRow(lines[j]);
            while (cells.length < headerCells.length) cells.push("");
            cells = cells.slice(0, headerCells.length);
            rows.push(cells.map((c) => parseInline(c)));
            j++;
          }
          blocks.push({ type: "table", align: align, header: headerCells.map((c) => parseInline(c)), rows: rows });
          i = j; continue;
        }
      }
      // Блок с отступом в 4 пробела
      if (/^( {4}|\t)/.test(line)) {
        const codeLines = [];
        while (i < lines.length) {
          if (/^( {4}|\t)/.test(lines[i])) { codeLines.push(lines[i].replace(/^( {4}|\t)/, "")); i++; }
          else if (isBlank(lines[i])) { codeLines.push(""); i++; }
          else break;
        }
        while (codeLines.length && codeLines[codeLines.length - 1] === "") codeLines.pop();
        blocks.push({ type: "code", lang: "", text: codeLines.join("\n") });
        continue;
      }
      // Заголовок Setext
      if (i + 1 < lines.length && /^ {0,3}(=+|-+)\s*$/.test(lines[i + 1])) {
        blocks.push({ type: "heading", level: lines[i + 1].trim()[0] === "=" ? 1 : 2, inline: parseInline(line.trim()) });
        i += 2; continue;
      }
      // Абзац
      const para = [line];
      i++;
      while (i < lines.length && !startsBlock(lines, i)) {
        if (i + 1 < lines.length && /^ {0,3}(=+|-+)\s*$/.test(lines[i + 1])) break;
        para.push(lines[i]); i++;
      }
      blocks.push({ type: "paragraph", inline: parseInline(para.join("\n")) });
    }
    return blocks;
  }

  window.MdParse = { parseBlocks: parseBlocks, parseInline: parseInline, plainInline: plainInline, splitTableRow: splitTableRow };
})();
