/* Ядро редактора таблиц: CSV, адреса ячеек, формулы, сортировка.
   Работает и в браузере (window.TablesCore), и в Node (module.exports). */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TablesCore = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const ERR = {
    DIV0: "#ДЕЛ/0!", NAME: "#ИМЯ?", VALUE: "#ЗНАЧ!", REF: "#ССЫЛКА!",
    CYCLE: "#ЦИКЛ!", SYNTAX: "#ОШИБКА!", NUM: "#ЧИСЛО!", NA: "#Н/Д"
  };
  const ERR_LITERALS = [ERR.DIV0, ERR.REF, ERR.SYNTAX, ERR.NUM, ERR.VALUE, ERR.CYCLE, ERR.NAME, ERR.NA];
  function FormulaError(code) { this.code = code; }
  FormulaError.prototype.toString = function () { return this.code; };

  /* ---------- Адреса ячеек ---------- */
  function colToName(c) {
    let n = c + 1, s = "";
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function nameToCol(name) {
    const s = String(name || "").toUpperCase();
    if (!/^[A-Z]+$/.test(s)) return -1;
    let n = 0;
    for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }
  function parseCellRef(ref) {
    const m = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/.exec(String(ref || "").trim());
    if (!m) return null;
    const col = nameToCol(m[1]);
    if (col < 0) return null;
    return { row: parseInt(m[2], 10) - 1, col: col };
  }

  /* ---------- CSV ---------- */
  function detectDelimiter(text) {
    const src = String(text || "").replace(/^\ufeff/, "");
    const cands = [",", ";", "\t", "|"];
    const lines = [];
    let line = "", inQ = false;
    for (let i = 0; i < src.length && lines.length < 8; i++) {
      const ch = src[i];
      if (ch === '"') { if (inQ && src[i + 1] === '"') { i++; } else inQ = !inQ; }
      if (!inQ && (ch === "\n" || ch === "\r")) {
        if (line.trim() !== "") lines.push(line);
        line = "";
        if (ch === "\r" && src[i + 1] === "\n") i++;
        continue;
      }
      line += ch;
    }
    if (line.trim() !== "" && lines.length < 8) lines.push(line);
    let best = ",", bestScore = 0;
    for (const d of cands) {
      let score = 0, consistent = 0;
      for (const ln of lines) {
        let cnt = 0, q = false;
        for (let i = 0; i < ln.length; i++) {
          const ch = ln[i];
          if (ch === '"') { if (q && ln[i + 1] === '"') i++; else q = !q; }
          else if (!q && ch === d) cnt++;
        }
        if (cnt > 0) { score += cnt; consistent++; }
      }
      if (lines.length > 1 && consistent === lines.length) score += 0.5;
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return { delimiter: best, candidates: cands };
  }
  function parseCSV(text, delimiter) {
    let src = String(text == null ? "" : text).replace(/^\ufeff/, "");
    let delim = delimiter;
    if (delim == null) delim = detectDelimiter(src).delimiter;
    src = src.replace(/\r\n?/g, "\n");
    const rows = [];
    let row = [], field = "", inQ = false, i = 0;
    if (src === "") return { rows: [], delimiter: delim };
    while (i < src.length) {
      const ch = src[i];
      if (inQ) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === "") { inQ = true; i++; continue; }
      if (ch === delim) { row.push(field); field = ""; i++; continue; }
      if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
      field += ch; i++;
    }
    if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
    return { rows: rows, delimiter: delim };
  }
  function formatCSV(rows, delimiter) {
    const delim = delimiter || ",";
    if (!rows || !rows.length) return "";
    let width = 0;
    for (const r of rows) width = Math.max(width, r ? r.length : 0);
    const esc = function (v) {
      let s = v == null ? "" : String(v);
      if (/["\r\n]/.test(s) || s.indexOf(delim) >= 0 || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
      return s;
    };
    const out = [];
    for (const r of rows) {
      const cells = [];
      for (let c = 0; c < width; c++) cells.push(esc(r && r[c] != null ? r[c] : ""));
      out.push(cells.join(delim));
    }
    return out.join("\r\n") + "\r\n";
  }

  /* ---------- Числа ---------- */
  function isNumericText(s) {
    const t = String(s == null ? "" : s).trim();
    if (t === "") return false;
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return false;
    return isFinite(Number(t));
  }
  function formatNumber(n) {
    if (typeof n !== "number" || !isFinite(n)) return String(n);
    if (Object.is(n, -0) || n === 0) return "0";
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    let s = n.toPrecision(12);
    if (s.indexOf("e") >= 0 || s.indexOf("E") >= 0) {
      s = String(Number(n.toPrecision(12)));
    } else {
      s = s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    }
    return s;
  }
  function formatValue(v) {
    if (v == null || v === "") return "";
    if (typeof v === "number") return formatNumber(v);
    if (typeof v === "boolean") return v ? "ИСТИНА" : "ЛОЖЬ";
    if (v instanceof FormulaError) return v.code;
    if (typeof v === "object" && v.error) return v.error;
    return String(v);
  }

  /* ---------- Даты и форматирование для формул ---------- */
  function pad2n(n) { return (n < 10 ? "0" : "") + n; }
  function isoDate(dt) {
    return dt.getUTCFullYear() + "-" + pad2n(dt.getUTCMonth() + 1) + "-" + pad2n(dt.getUTCDate());
  }
  function parseDateValue(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    if (typeof v !== "string") return null;
    const s = v.trim();
    let y, mo, d, h = 0, mi = 0, se = 0, m;
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (m) {
      y = +m[1]; mo = +m[2]; d = +m[3];
      if (m[4] != null) { h = +m[4]; mi = +m[5]; se = +(m[6] || 0); }
    } else {
      m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = +m[3];
      if (m[4] != null) { h = +m[4]; mi = +m[5]; se = +(m[6] || 0); }
    }
    const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, se));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return dt;
  }
  function formatText(v, fmt) {
    if (v instanceof FormulaError) throw v;
    const f = String(fmt == null ? "" : fmt);
    if (f === "" || f === "@") return String(v == null ? "" : v);
    const isDateFmt = /[yгdдhчsс]/i.test(f) && !/[0#]/.test(f);
    if (isDateFmt) {
      const dt = parseDateValue(v);
      if (!dt) return String(v == null ? "" : v);
      const y4 = dt.getUTCFullYear(), mo = dt.getUTCMonth() + 1, da = dt.getUTCDate();
      const hh = dt.getUTCHours(), mi = dt.getUTCMinutes(), ss = dt.getUTCSeconds();
      let out = "", i = 0;
      while (i < f.length) {
        const ch = f[i].toLowerCase();
        let j = i;
        while (j < f.length && f[j].toLowerCase() === ch) j++;
        const run = j - i;
        if (ch === "y" || ch === "г") out += run <= 2 ? pad2n(y4 % 100) : String(y4);
        else if (ch === "d" || ch === "д") out += run >= 2 ? pad2n(da) : String(da);
        else if (ch === "h" || ch === "ч") out += run >= 2 ? pad2n(hh) : String(hh);
        else if (ch === "s" || ch === "с") out += run >= 2 ? pad2n(ss) : String(ss);
        else if (ch === "m" || ch === "м") {
          const prev = f.slice(0, i).toLowerCase(), next = f.slice(j).toLowerCase();
          const isMinute = /[hч]$/.test(prev) || /^[^a-zа-я]*[sс]/.test(next);
          const val = isMinute ? mi : mo;
          out += run >= 2 ? pad2n(val) : String(val);
        } else out += f.slice(i, j);
        i = j;
      }
      return out;
    }
    const pct = /%/.test(f);
    let x;
    if (typeof v === "number") x = v;
    else if (typeof v === "boolean") x = v ? 1 : 0;
    else if (typeof v === "string" && isNumericText(v)) x = Number(v.trim());
    else return String(v == null ? "" : v);
    const dm = /([.,])(0+)\s*%?$/.exec(f);
    const dec = dm ? dm[2].length : 0;
    const thou = /#,#|#\.#/.test(f);
    if (pct) x *= 100;
    const neg = x < 0;
    let s = Math.abs(x).toFixed(dec);
    if (thou) {
      const parts = s.split(".");
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      s = parts.join(".");
    }
    return (neg ? "-" : "") + s + (pct ? "%" : "");
  }

  /* ---------- Формулы: токенизатор и парсер ---------- */
  function tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
        if (!m) throw new FormulaError(ERR.SYNTAX);
        out.push({ t: "num", v: Number(m[0]) });
        i += m[0].length; continue;
      }
      if (ch === '"') {
        let j = i + 1, s = "";
        while (j < src.length) {
          if (src[j] === '"') {
            if (src[j + 1] === '"') { s += '"'; j += 2; continue; }
            break;
          }
          s += src[j]; j++;
        }
        if (j >= src.length) throw new FormulaError(ERR.SYNTAX);
        out.push({ t: "str", v: s });
        i = j + 1; continue;
      }
      if (ch === "#") {
        const up = src.slice(i, i + 12).toUpperCase();
        let lit = null;
        for (const e of ERR_LITERALS) { if (up.indexOf(e) === 0 && (!lit || e.length > lit.length)) lit = e; }
        if (!lit) throw new FormulaError(ERR.SYNTAX);
        out.push({ t: "err", v: lit });
        i += lit.length; continue;
      }
      if (/[A-Za-zА-Яа-я_$]/.test(ch)) {
        const m = /^[\$A-Za-zА-Яа-я_][\$A-Za-zА-Яа-я0-9_.]*/.exec(src.slice(i));
        out.push({ t: "id", v: m[0] });
        i += m[0].length; continue;
      }
      const two = src.slice(i, i + 2);
      if (two === "<=" || two === ">=" || two === "<>") { out.push({ t: "op", v: two }); i += 2; continue; }
      if ("+-*/^%()<>=:,&;".indexOf(ch) >= 0) {
        if (ch === "(" || ch === ")" || ch === ":" || ch === "," || ch === ";") out.push({ t: ch });
        else out.push({ t: "op", v: ch });
        i++; continue;
      }
      throw new FormulaError(ERR.SYNTAX);
    }
    out.push({ t: "eof" });
    return out;
  }

  function parseFormula(src) {
    const toks = tokenize(src);
    let pos = 0;
    function peek() { return toks[pos]; }
    function next() { return toks[pos++]; }
    function expect(t) {
      const tk = next();
      if (tk.t !== t) throw new FormulaError(ERR.SYNTAX);
      return tk;
    }
    function parseExpr() { return parseCompare(); }
    function parseCompare() {
      let left = parseConcat();
      while (peek().t === "op" && ["=", "<>", "<", "<=", ">", ">="].indexOf(peek().v) >= 0) {
        const op = next().v;
        left = { t: "bin", op: op, a: left, b: parseConcat() };
      }
      return left;
    }
    function parseConcat() {
      let left = parseAdd();
      while (peek().t === "op" && peek().v === "&") {
        next();
        left = { t: "bin", op: "&", a: left, b: parseAdd() };
      }
      return left;
    }
    function parseAdd() {
      let left = parseMul();
      while (peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
        const op = next().v;
        left = { t: "bin", op: op, a: left, b: parseMul() };
      }
      return left;
    }
    function parseMul() {
      let left = parsePow();
      while (peek().t === "op" && (peek().v === "*" || peek().v === "/")) {
        const op = next().v;
        left = { t: "bin", op: op, a: left, b: parsePow() };
      }
      return left;
    }
    function parsePow() {
      const left = parseUnary();
      if (peek().t === "op" && peek().v === "^") {
        next();
        return { t: "bin", op: "^", a: left, b: parsePow() };
      }
      return left;
    }
    function parseUnary() {
      if (peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
        const op = next().v;
        return { t: "unary", op: op, a: parseUnary() };
      }
      return parsePostfix();
    }
    function parsePostfix() {
      let node = parsePrimary();
      while (peek().t === "op" && peek().v === "%") {
        next();
        node = { t: "unary", op: "%", a: node };
      }
      return node;
    }
    function parsePrimary() {
      const tk = next();
      if (tk.t === "num") return { t: "num", v: tk.v };
      if (tk.t === "str") return { t: "str", v: tk.v };
      if (tk.t === "err") return { t: "err", v: tk.v };
      if (tk.t === "(") {
        const e = parseExpr();
        expect(")");
        return e;
      }
      if (tk.t === "id") {
        if (peek().t === "(") {
          next();
          const args = [];
          if (peek().t !== ")") {
            for (;;) {
              args.push(parseExpr());
              if (peek().t === "," || peek().t === ";") { next(); continue; }
              break;
            }
          }
          expect(")");
          return { t: "call", name: tk.v.toUpperCase(), args: args };
        }
        const up = tk.v.toUpperCase();
        if (up === "TRUE" || up === "ИСТИНА") return { t: "bool", v: true };
        if (up === "FALSE" || up === "ЛОЖЬ") return { t: "bool", v: false };
        const a = parseCellRef(tk.v);
        if (!a) throw new FormulaError(ERR.NAME);
        if (peek().t === ":") {
          next();
          const t2 = next();
          if (t2.t !== "id") throw new FormulaError(ERR.SYNTAX);
          const b = parseCellRef(t2.v);
          if (!b) throw new FormulaError(ERR.REF);
          return { t: "range", r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) };
        }
        return { t: "ref", row: a.row, col: a.col };
      }
      throw new FormulaError(ERR.SYNTAX);
    }
    const ast = parseExpr();
    if (peek().t !== "eof") throw new FormulaError(ERR.SYNTAX);
    return ast;
  }

  /* ---------- Вычисление ---------- */
  const parseCache = new Map();
  function compile(formula) {
    let entry = parseCache.get(formula);
    if (entry) return entry;
    try {
      entry = { ast: parseFormula(formula) };
    } catch (e) {
      entry = { error: e instanceof FormulaError ? e.code : ERR.SYNTAX };
    }
    if (parseCache.size > 5000) parseCache.clear();
    parseCache.set(formula, entry);
    return entry;
  }

  function evaluateGrid(rows) {
    const cache = new Map();
    const visiting = new Set();
    const errors = [];
    let curR = -1, curC = -1;
    function rawAt(r, c) {
      if (r < 0 || c < 0 || r >= rows.length) return "";
      const row = rows[r];
      if (!row || c >= row.length) return "";
      const v = row[c];
      return v == null ? "" : String(v);
    }
    function evalCell(r, c) {
      const key = r + "," + c;
      if (cache.has(key)) return cache.get(key);
      if (visiting.has(key)) throw new FormulaError(ERR.CYCLE);
      const raw = rawAt(r, c);
      if (raw === "") { cache.set(key, ""); return ""; }
      if (raw[0] === "=") {
        visiting.add(key);
        let result;
        const prevR = curR, prevC = curC;
        curR = r; curC = c;
        try {
          const comp = compile(raw.slice(1));
          if (comp.error) throw new FormulaError(comp.error);
          result = evalNode(comp.ast);
          if (result && result.__range) throw new FormulaError(ERR.VALUE);
          if (result instanceof FormulaError) throw result;
        } catch (e) {
          if (e instanceof FormulaError) {
            result = e;
            errors.push({ row: r, col: c, error: e.code });
          } else {
            result = new FormulaError(ERR.VALUE);
            errors.push({ row: r, col: c, error: result.code });
          }
        }
        curR = prevR; curC = prevC;
        visiting.delete(key);
        cache.set(key, result);
        return result;
      }
      const result = isNumericText(raw) ? Number(raw.trim()) : raw;
      cache.set(key, result);
      return result;
    }
    function toNumber(v) {
      if (v instanceof FormulaError) throw v;
      if (typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      if (v == null || v === "") return 0;
      if (typeof v === "string") {
        if (isNumericText(v)) return Number(v.trim());
        throw new FormulaError(ERR.VALUE);
      }
      throw new FormulaError(ERR.VALUE);
    }
    function toStringVal(v) {
      if (v instanceof FormulaError) throw v;
      if (typeof v === "boolean") return v ? "ИСТИНА" : "ЛОЖЬ";
      if (typeof v === "number") return formatNumber(v);
      return v == null ? "" : String(v);
    }
    function truthy(v) {
      if (v instanceof FormulaError) throw v;
      if (typeof v === "boolean") return v;
      if (typeof v === "number") return v !== 0;
      const s = String(v == null ? "" : v).trim().toLowerCase();
      return !(s === "" || s === "0" || s === "ложь" || s === "false");
    }
    function flatten(args, evaluator) {
      const nums = [], all = [];
      for (const a of args) {
        const v = evaluator(a);
        if (v && v.__range) {
          for (const item of v.values) {
            if (item instanceof FormulaError) throw item;
            all.push(item);
            if (typeof item === "number") nums.push(item);
          }
        } else {
          if (v instanceof FormulaError) throw v;
          all.push(v);
        }
      }
      return { nums: nums, all: all };
    }
    function flattenScalarNumbers(args, evaluator) {
      const nums = [];
      for (const a of args) {
        const v = evaluator(a);
        if (v && v.__range) {
          for (const item of v.values) {
            if (item instanceof FormulaError) throw item;
            if (typeof item === "number") nums.push(item);
          }
        } else {
          if (v instanceof FormulaError) throw v;
          if (v === "" && a.t === "ref") continue;
          if (typeof v === "string" && !isNumericText(v)) throw new FormulaError(ERR.VALUE);
          nums.push(toNumber(v));
        }
      }
      return nums;
    }
    function roundHalfAway(x, digits) {
      const d = Math.trunc(digits);
      const f = Math.pow(10, d);
      const v = x * f;
      const r = (v < 0 ? -1 : 1) * Math.round(Math.abs(v) + 1e-12);
      const out = r / f;
      return Object.is(out, -0) ? 0 : out;
    }
    function compareValues(a, b) {
      const aNum = typeof a === "number" || (typeof a === "string" && isNumericText(a));
      const bNum = typeof b === "number" || (typeof b === "string" && isNumericText(b));
      if (aNum && bNum) {
        const x = Number(a), y = Number(b);
        return x < y ? -1 : (x > y ? 1 : 0);
      }
      const sa = String(a == null ? "" : a).toLowerCase(), sb = String(b == null ? "" : b).toLowerCase();
      return sa < sb ? -1 : (sa > sb ? 1 : 0);
    }
    function scalarArg(node) {
      const v = evalNode(node);
      if (v && v.__range) throw new FormulaError(ERR.VALUE);
      if (v instanceof FormulaError) throw v;
      return v;
    }
    function numArg(node) { return toNumber(scalarArg(node)); }
    function strArg(node) { return toStringVal(scalarArg(node)); }
    function rangeValues(node) {
      const v = evalNode(node);
      if (v && v.__range) return v.values;
      return null;
    }
    function collectNumArgs(args) {
      const nums = [];
      for (const a of args) {
        const v = evalNode(a);
        if (v && v.__range) {
          for (const item of v.values) { if (item instanceof FormulaError) throw item; if (typeof item === "number") nums.push(item); }
        } else {
          if (v instanceof FormulaError) throw v;
          if (typeof v === "boolean" || v === "" || v == null) continue;
          if (typeof v === "number") nums.push(v);
          else if (isNumericText(v)) nums.push(Number(String(v).trim()));
          else throw new FormulaError(ERR.VALUE);
        }
      }
      return nums;
    }
    function criteriaMatcher(crit) {
      if (crit instanceof FormulaError) throw crit;
      let op = "=", target = crit;
      if (typeof crit === "string") {
        const m = /^(>=|<=|<>|>|<|=)(.*)$/.exec(crit);
        if (m) { op = m[1]; target = m[2]; }
        const ts = String(target).trim();
        if (isNumericText(ts)) target = Number(ts);
        else {
          const low = ts.toLowerCase();
          if (low === "истина" || low === "true") target = true;
          else if (low === "ложь" || low === "false") target = false;
        }
      }
      let re = null;
      if (typeof target === "string" && (op === "=" || op === "<>") && /[*?~]/.test(target)) {
        let src = "";
        for (let i = 0; i < target.length; i++) {
          const ch = target[i];
          if (ch === "~" && i + 1 < target.length) src += target[++i].replace(/[.+^${}()|[\]\\]/g, "\\$&");
          else if (ch === "*") src += ".*";
          else if (ch === "?") src += ".";
          else src += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
        }
        re = new RegExp("^" + src + "$", "i");
      }
      return function (v) {
        if (v instanceof FormulaError) return false;
        if (re) {
          const m = re.test(String(v == null ? "" : v));
          return op === "<>" ? !m : m;
        }
        if (typeof target === "number") {
          if (v === "" || v == null || typeof v === "boolean") return op === "<>" && target !== 0;
          const n = typeof v === "number" ? v : (isNumericText(v) ? Number(String(v).trim()) : NaN);
          if (isNaN(n)) return op === "<>";
          if (op === "=") return n === target;
          if (op === "<>") return n !== target;
          if (op === ">") return n > target;
          if (op === "<") return n < target;
          if (op === ">=") return n >= target;
          return n <= target;
        }
        if (typeof target === "boolean") {
          let b;
          if (typeof v === "boolean") b = v;
          else if (typeof v === "string") b = ({ "истина": true, "true": true, "ложь": false, "false": false })[v.trim().toLowerCase()];
          if (b === undefined) return op === "<>";
          if (op === "=") return b === target;
          if (op === "<>") return b !== target;
          return false;
        }
        const sa = String(v == null ? "" : v).toLowerCase(), sb = String(target == null ? "" : target).toLowerCase();
        if (op === "=") return sa === sb;
        if (op === "<>") return sa !== sb;
        if (op === ">") return sa > sb;
        if (op === "<") return sa < sb;
        if (op === ">=") return sa >= sb;
        return sa <= sb;
      };
    }
    const ALIAS = {
      "СУММ": "SUM", "СРЗНАЧ": "AVERAGE", "МИН": "MIN", "МАКС": "MAX", "СЧЁТ": "COUNT", "СЧЕТ": "COUNT", "СЧЁТЗ": "COUNTA", "СЧЕТЗ": "COUNTA",
      "ПРОИЗВЕД": "PRODUCT", "ЕСЛИ": "IF", "ЕСЛИОШИБКА": "IFERROR", "ЕСЛИНД": "IFNA", "ЕСЛИМН": "IFS", "ПЕРЕКЛЮЧ": "SWITCH",
      "И": "AND", "ИЛИ": "OR", "НЕ": "NOT", "ИСКЛЮЧАЮЩЕЕИЛИ": "XOR", "ОКРУГЛ": "ROUND", "ОКРУГЛВВЕРХ": "ROUNDUP", "ОКРУГЛВНИЗ": "ROUNDDOWN",
      "ЦЕЛОЕ": "INT", "ОСТАТ": "MOD", "СТЕПЕНЬ": "POWER", "КОРЕНЬ": "SQRT", "ЗНАК": "SIGN", "ЭКСП": "EXP", "ЛОГ": "LOG", "ЛОГ10": "LOG10",
      "ПИ": "PI", "СЛЧИС": "RAND", "СЛУЧМЕЖДУ": "RANDBETWEEN", "СУММПРОИЗВ": "SUMPRODUCT", "ОКРУГЛТ": "MROUND", "ОКРВВЕРХ": "CEILING", "ОКРВНИЗ": "FLOOR",
      "ДЛСТР": "LEN", "СЦЕПИТЬ": "CONCAT", "СЦЕП": "CONCATENATE", "ОБЪЕДИНИТЬ": "TEXTJOIN", "ЛЕВСИМВ": "LEFT", "ПРАВСИМВ": "RIGHT", "ПСТР": "MID",
      "НАЙТИ": "FIND", "ПОИСК": "SEARCH", "ЗАМЕНИТЬ": "REPLACE", "ПОДСТАВИТЬ": "SUBSTITUTE", "ПОВТОР": "REPT", "СЖПРОБЕЛЫ": "TRIM",
      "ПРОПИСН": "UPPER", "СТРОЧН": "LOWER", "ПРОПНАЧ": "PROPER", "СИМВОЛ": "CHAR", "КОДСИМВ": "CODE", "ТОЧНО": "EXACT", "ЗНАЧЕНИЕ": "VALUE", "ТЕКСТ": "TEXT",
      "СЕГОДНЯ": "TODAY", "ТДАТА": "NOW", "ГОД": "YEAR", "МЕСЯЦ": "MONTH", "ДЕНЬ": "DAY", "ДАТА": "DATE", "ДНИ": "DAYS", "ДЕНЬНЕД": "WEEKDAY",
      "СУММЕСЛИ": "SUMIF", "СУММЕСЛИМН": "SUMIFS", "СЧЁТЕСЛИ": "COUNTIF", "СЧЕТЕСЛИ": "COUNTIF", "СЧЁТЕСЛИМН": "COUNTIFS", "СЧЕТЕСЛИМН": "COUNTIFS",
      "СРЗНАЧЕСЛИ": "AVERAGEIF", "СРЗНАЧЕСЛИМН": "AVERAGEIFS", "МЕДИАНА": "MEDIAN", "МОДА": "MODE", "СТАНДОТКЛОН": "STDEV", "СТАНДОТКЛОН.В": "STDEV",
      "СТАНДОТКЛОН.Г": "STDEVP", "ДИСП": "VAR", "ДИСП.В": "VAR", "ДИСП.Г": "VARP", "НАИБОЛЬШИЙ": "LARGE", "НАИМЕНЬШИЙ": "SMALL", "РАНГ": "RANK",
      "ВПР": "VLOOKUP", "ГПР": "HLOOKUP", "ИНДЕКС": "INDEX", "ПОИСКПОЗ": "MATCH", "ВЫБОР": "CHOOSE", "СТРОКА": "ROW", "СТОЛБЕЦ": "COLUMN",
      "ЧСТРОК": "ROWS", "ЧИСЛСТОЛБ": "COLUMNS", "ЕПУСТО": "ISBLANK", "ЕЧИСЛО": "ISNUMBER", "ЕТЕКСТ": "ISTEXT", "ЕОШИБКА": "ISERROR", "ЕОШ": "ISERR", "ЕНД": "ISNA",
      "НД": "NA", "СЧИТАТЬПУСТОТЫ": "COUNTBLANK", "ФАКТР": "FACT", "НОД": "GCD", "НОК": "LCM"
    };
    function callFunction(rawName, args) {
      const name = ALIAS[rawName] || rawName;
      const n = args.length;
      if (name === "IF") {
        if (n < 2) throw new FormulaError(ERR.SYNTAX);
        const cond = evalNode(args[0]);
        if (cond && cond.__range) throw new FormulaError(ERR.VALUE);
        if (truthy(cond)) return evalNode(args[1]);
        return n >= 3 ? evalNode(args[2]) : 0;
      }
      if (name === "IFERROR" || name === "IFNA") {
        if (n < 2) throw new FormulaError(ERR.SYNTAX);
        let v;
        try { v = evalNode(args[0]); } catch (e) { if (e instanceof FormulaError) v = e; else throw e; }
        if (v instanceof FormulaError && (name === "IFERROR" || v.code === ERR.NA)) return evalNode(args[1]);
        return v;
      }
      if (name === "IFS") {
        if (n < 2 || n % 2 !== 0) throw new FormulaError(ERR.SYNTAX);
        for (let i = 0; i < n; i += 2) { if (truthy(scalarArg(args[i]))) return evalNode(args[i + 1]); }
        throw new FormulaError(ERR.NA);
      }
      if (name === "SWITCH") {
        if (n < 3) throw new FormulaError(ERR.SYNTAX);
        const expr = scalarArg(args[0]);
        let i = 1;
        for (; i + 1 < n; i += 2) { if (compareValues(expr, scalarArg(args[i])) === 0) return evalNode(args[i + 1]); }
        if (i < n) return evalNode(args[i]);
        throw new FormulaError(ERR.NA);
      }
      if (name === "AND" || name === "OR" || name === "XOR") {
        const vals = [];
        for (const a of args) {
          const v = evalNode(a);
          if (v && v.__range) {
            for (const item of v.values) {
              if (item instanceof FormulaError) throw item;
              if (typeof item === "number" || typeof item === "boolean") vals.push(item);
            }
          } else {
            if (v instanceof FormulaError) throw v;
            vals.push(v);
          }
        }
        if (!vals.length) throw new FormulaError(ERR.VALUE);
        let t = 0;
        for (const v of vals) if (truthy(v)) t++;
        if (name === "AND") return t === vals.length ? 1 : 0;
        if (name === "OR") return t > 0 ? 1 : 0;
        return t % 2 === 1 ? 1 : 0;
      }
      if (name === "NOT") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return truthy(scalarArg(args[0])) ? 0 : 1; }
      if (name === "TRUE" || name === "FALSE") { if (n !== 0) throw new FormulaError(ERR.SYNTAX); return name === "TRUE"; }
      if (name === "NA") { if (n !== 0) throw new FormulaError(ERR.SYNTAX); throw new FormulaError(ERR.NA); }
      if (name === "SUM") return flattenScalarNumbers(args, evalNode).reduce(function (s, x) { return s + x; }, 0);
      if (name === "PRODUCT") {
        const nums = flattenScalarNumbers(args, evalNode);
        return nums.length ? nums.reduce(function (s, x) { return s * x; }, 1) : 0;
      }
      if (name === "AVERAGE" || name === "AVG") {
        const nums = collectNumArgs(args);
        if (!nums.length) throw new FormulaError(ERR.DIV0);
        return nums.reduce(function (s, x) { return s + x; }, 0) / nums.length;
      }
      if (name === "COUNT") {
        let cnt = 0;
        for (const a of args) {
          const v = evalNode(a);
          if (v && v.__range) { for (const item of v.values) { if (item instanceof FormulaError) throw item; if (typeof item === "number") cnt++; } }
          else { if (v instanceof FormulaError) throw v; if (typeof v === "boolean") continue; if (typeof v === "number" || isNumericText(v)) cnt++; }
        }
        return cnt;
      }
      if (name === "COUNTA") {
        let cnt = 0;
        for (const a of args) {
          const v = evalNode(a);
          if (v && v.__range) { for (const item of v.values) { if (item instanceof FormulaError) throw item; if (item !== "" && item != null) cnt++; } }
          else { if (v instanceof FormulaError) throw v; if (v !== "" && v != null) cnt++; }
        }
        return cnt;
      }
      if (name === "MIN" || name === "MAX") {
        const nums = [];
        for (const a of args) {
          const v = evalNode(a);
          if (v && v.__range) { for (const item of v.values) { if (item instanceof FormulaError) throw item; if (typeof item === "number") nums.push(item); } }
          else { if (v instanceof FormulaError) throw v; if (typeof v === "number" || isNumericText(v)) nums.push(toNumber(v)); }
        }
        if (!nums.length) return 0;
        return name === "MIN" ? Math.min.apply(null, nums) : Math.max.apply(null, nums);
      }
      if (name === "ROUND") {
        if (n < 1) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]);
        const dg = n > 1 ? numArg(args[1]) : 0;
        return roundHalfAway(x, dg);
      }
      if (name === "ROUNDUP" || name === "ROUNDDOWN") {
        if (n < 1 || n > 2) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), dg = n > 1 ? Math.trunc(numArg(args[1])) : 0;
        const f = Math.pow(10, dg), v = Math.abs(x) * f;
        const r = (name === "ROUNDUP" ? Math.ceil(v - 1e-12) : Math.floor(v + 1e-12)) / f;
        const out = x < 0 ? -r : r;
        return Object.is(out, -0) ? 0 : out;
      }
      if (name === "ABS") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        return Math.abs(numArg(args[0]));
      }
      if (name === "SQRT") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]);
        if (x < 0) throw new FormulaError(ERR.NUM);
        return Math.sqrt(x);
      }
      if (name === "INT") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return Math.floor(numArg(args[0])); }
      if (name === "TRUNC") {
        if (n < 1 || n > 2) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), dg = n > 1 ? Math.trunc(numArg(args[1])) : 0, f = Math.pow(10, dg);
        const out = Math.trunc(x * f) / f;
        return Object.is(out, -0) ? 0 : out;
      }
      if (name === "MOD") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const a = numArg(args[0]), b = numArg(args[1]);
        if (b === 0) throw new FormulaError(ERR.DIV0);
        return a - b * Math.floor(a / b);
      }
      if (name === "POWER") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const r = Math.pow(numArg(args[0]), numArg(args[1]));
        if (!isFinite(r) || isNaN(r)) throw new FormulaError(ERR.NUM);
        return r;
      }
      if (name === "EXP") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return Math.exp(numArg(args[0])); }
      if (name === "SIN" || name === "COS" || name === "TAN") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]);
        return name === "SIN" ? Math.sin(x) : (name === "COS" ? Math.cos(x) : Math.tan(x));
      }
      if (name === "ASIN" || name === "ACOS" || name === "ATAN") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]);
        if ((name === "ASIN" || name === "ACOS") && Math.abs(x) > 1) throw new FormulaError(ERR.NUM);
        return name === "ASIN" ? Math.asin(x) : (name === "ACOS" ? Math.acos(x) : Math.atan(x));
      }
      if (name === "ATAN2") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), y = numArg(args[1]);
        if (x === 0 && y === 0) throw new FormulaError(ERR.DIV0);
        return Math.atan2(y, x);
      }
      if (name === "RADIANS") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return numArg(args[0]) * Math.PI / 180; }
      if (name === "DEGREES") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return numArg(args[0]) * 180 / Math.PI; }
      if (name === "LN" || name === "LOG10") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]);
        if (x <= 0) throw new FormulaError(ERR.NUM);
        return name === "LN" ? Math.log(x) : Math.log10(x);
      }
      if (name === "LOG") {
        if (n < 1 || n > 2) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), b = n > 1 ? numArg(args[1]) : 10;
        if (x <= 0 || b <= 0 || b === 1) throw new FormulaError(ERR.NUM);
        return Math.log(x) / Math.log(b);
      }
      if (name === "SIGN") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); const x = numArg(args[0]); return x > 0 ? 1 : (x < 0 ? -1 : 0); }
      if (name === "PI") { if (n !== 0) throw new FormulaError(ERR.SYNTAX); return Math.PI; }
      if (name === "RAND") { if (n !== 0) throw new FormulaError(ERR.SYNTAX); return Math.random(); }
      if (name === "RANDBETWEEN") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const a = Math.ceil(numArg(args[0])), b = Math.floor(numArg(args[1]));
        if (a > b) throw new FormulaError(ERR.NUM);
        return a + Math.floor(Math.random() * (b - a + 1));
      }
      if (name === "CEILING" || name === "FLOOR") {
        if (n < 1 || n > 2) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), sig = n > 1 ? numArg(args[1]) : 1;
        if (sig === 0) return 0;
        const r = (name === "CEILING" ? Math.ceil(x / sig - 1e-12) : Math.floor(x / sig + 1e-12)) * sig;
        const out = Number(r.toPrecision(12));
        return Object.is(out, -0) ? 0 : out;
      }
      if (name === "MROUND") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), m = numArg(args[1]);
        if (m === 0) return 0;
        if ((x > 0 && m < 0) || (x < 0 && m > 0)) throw new FormulaError(ERR.NUM);
        return Number((Math.round(x / m) * m).toPrecision(12));
      }
      if (name === "SUMPRODUCT") {
        if (n < 1) throw new FormulaError(ERR.SYNTAX);
        const arrs = [];
        for (const a of args) {
          const v = evalNode(a);
          if (v && v.__range) arrs.push(v.values.map(function (x) { if (x instanceof FormulaError) throw x; return typeof x === "number" ? x : 0; }));
          else {
            if (v instanceof FormulaError) throw v;
            arrs.push([typeof v === "number" ? v : (typeof v === "boolean" ? (v ? 1 : 0) : (isNumericText(v) ? Number(String(v).trim()) : 0))]);
          }
        }
        const len = arrs[0].length;
        for (const arr of arrs) if (arr.length !== len) throw new FormulaError(ERR.VALUE);
        let total = 0;
        for (let i = 0; i < len; i++) { let p = 1; for (const arr of arrs) p *= arr[i]; total += p; }
        return total;
      }
      if (name === "GCD" || name === "LCM") {
        const nums = collectNumArgs(args).map(function (x) { return Math.abs(Math.trunc(x)); });
        if (!nums.length) throw new FormulaError(ERR.VALUE);
        function gg(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }
        let acc = nums[0];
        for (let i = 1; i < nums.length; i++) acc = name === "GCD" ? gg(acc, nums[i]) : (acc === 0 || nums[i] === 0 ? 0 : Math.abs(acc * nums[i]) / gg(acc, nums[i]));
        return acc;
      }
      if (name === "FACT") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]);
        if (x < 0 || x > 170) throw new FormulaError(ERR.NUM);
        let f = 1; for (let i = 2; i <= Math.trunc(x); i++) f *= i;
        return f;
      }
      if (name === "MEDIAN" || name === "MODE" || name === "STDEV" || name === "STDEVP" || name === "VAR" || name === "VARP") {
        const nums = collectNumArgs(args);
        if (name === "MEDIAN") {
          if (!nums.length) throw new FormulaError(ERR.NUM);
          const s = nums.slice().sort(function (a, b) { return a - b; });
          const mid = Math.floor(s.length / 2);
          return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
        }
        if (name === "MODE") {
          const cnt = new Map(); let best = null, bestN = 1;
          for (const x of nums) { const c = (cnt.get(x) || 0) + 1; cnt.set(x, c); if (c > bestN) { bestN = c; best = x; } }
          if (best === null) throw new FormulaError(ERR.NA);
          return best;
        }
        if (!nums.length || ((name === "STDEV" || name === "VAR") && nums.length < 2)) throw new FormulaError(ERR.DIV0);
        const mean = nums.reduce(function (s, x) { return s + x; }, 0) / nums.length;
        const ss = nums.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0);
        const denom = (name === "STDEV" || name === "VAR") ? nums.length - 1 : nums.length;
        const v = ss / denom;
        return (name === "STDEV" || name === "STDEVP") ? Math.sqrt(v) : v;
      }
      if (name === "LARGE" || name === "SMALL") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const nums = collectNumArgs([args[0]]);
        const k = Math.trunc(numArg(args[1]));
        if (k < 1 || k > nums.length) throw new FormulaError(ERR.NUM);
        nums.sort(function (a, b) { return name === "LARGE" ? b - a : a - b; });
        return nums[k - 1];
      }
      if (name === "RANK") {
        if (n < 2 || n > 3) throw new FormulaError(ERR.SYNTAX);
        const x = numArg(args[0]), nums = collectNumArgs([args[1]]);
        const asc = n > 2 ? truthy(scalarArg(args[2])) : false;
        if (nums.indexOf(x) < 0) throw new FormulaError(ERR.NA);
        let r = 1;
        for (const y of nums) if (asc ? y < x : y > x) r++;
        return r;
      }
      if (name === "COUNTIF" || name === "SUMIF" || name === "AVERAGEIF") {
        if (name === "COUNTIF" ? n !== 2 : (n < 2 || n > 3)) throw new FormulaError(ERR.SYNTAX);
        const rv = rangeValues(args[0]);
        if (!rv) throw new FormulaError(ERR.VALUE);
        const test = criteriaMatcher(scalarArg(args[1]));
        const sv = (name !== "COUNTIF" && n === 3) ? rangeValues(args[2]) : rv;
        if (name !== "COUNTIF" && !sv) throw new FormulaError(ERR.VALUE);
        let cnt = 0, sum = 0, k = 0;
        for (let i = 0; i < rv.length; i++) {
          if (!test(rv[i])) continue;
          cnt++;
          if (name !== "COUNTIF") { const x = sv[i]; if (typeof x === "number") { sum += x; k++; } }
        }
        if (name === "COUNTIF") return cnt;
        if (name === "SUMIF") return sum;
        if (!k) throw new FormulaError(ERR.DIV0);
        return sum / k;
      }
      if (name === "COUNTIFS" || name === "SUMIFS" || name === "AVERAGEIFS") {
        const off = name === "COUNTIFS" ? 0 : 1;
        if (n < 2 + off || (n - off) % 2 !== 0) throw new FormulaError(ERR.SYNTAX);
        const sv = off ? rangeValues(args[0]) : null;
        if (off && !sv) throw new FormulaError(ERR.VALUE);
        const conds = [];
        for (let i = off; i < n; i += 2) {
          const rv = rangeValues(args[i]);
          if (!rv) throw new FormulaError(ERR.VALUE);
          conds.push({ vals: rv, test: criteriaMatcher(scalarArg(args[i + 1])) });
        }
        const len = conds[0].vals.length;
        for (const c of conds) if (c.vals.length !== len) throw new FormulaError(ERR.VALUE);
        if (off && sv.length !== len) throw new FormulaError(ERR.VALUE);
        let cnt = 0, sum = 0, k = 0;
        for (let i = 0; i < len; i++) {
          let ok = true;
          for (const c of conds) { if (!c.test(c.vals[i])) { ok = false; break; } }
          if (!ok) continue;
          cnt++;
          if (off) { const x = sv[i]; if (typeof x === "number") { sum += x; k++; } }
        }
        if (name === "COUNTIFS") return cnt;
        if (name === "SUMIFS") return sum;
        if (!k) throw new FormulaError(ERR.DIV0);
        return sum / k;
      }
      if (name === "COUNTBLANK") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const rv = rangeValues(args[0]);
        if (!rv) throw new FormulaError(ERR.VALUE);
        let cnt = 0;
        for (const v of rv) if (v === "" || v == null) cnt++;
        return cnt;
      }
      if (name === "LEN") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        return strArg(args[0]).length;
      }
      if (name === "CONCAT" || name === "CONCATENATE") {
        let s = "";
        for (const a of args) {
          const v = evalNode(a);
          if (v && v.__range) { for (const item of v.values) s += toStringVal(item); }
          else s += toStringVal(v);
        }
        return s;
      }
      if (name === "LEFT" || name === "RIGHT") {
        if (n < 1 || n > 2) throw new FormulaError(ERR.SYNTAX);
        const s = strArg(args[0]);
        const k = n > 1 ? Math.trunc(numArg(args[1])) : 1;
        if (k < 0) throw new FormulaError(ERR.VALUE);
        return name === "LEFT" ? s.slice(0, k) : (k === 0 ? "" : s.slice(-k));
      }
      if (name === "MID") {
        if (n !== 3) throw new FormulaError(ERR.SYNTAX);
        const s = strArg(args[0]), st = Math.trunc(numArg(args[1])), len = Math.trunc(numArg(args[2]));
        if (st < 1 || len < 0) throw new FormulaError(ERR.VALUE);
        return s.substr(st - 1, len);
      }
      if (name === "FIND" || name === "SEARCH") {
        if (n < 2 || n > 3) throw new FormulaError(ERR.SYNTAX);
        const needle = strArg(args[0]), hay = strArg(args[1]);
        const st = n > 2 ? Math.trunc(numArg(args[2])) : 1;
        if (st < 1 || st > hay.length + 1) throw new FormulaError(ERR.VALUE);
        if (name === "FIND") {
          const p = hay.indexOf(needle, st - 1);
          if (p < 0) throw new FormulaError(ERR.VALUE);
          return p + 1;
        }
        const lowHay = hay.toLowerCase(), lowNeedle = needle.toLowerCase();
        if (!/[*?~]/.test(lowNeedle)) {
          const p = lowHay.indexOf(lowNeedle, st - 1);
          if (p < 0) throw new FormulaError(ERR.VALUE);
          return p + 1;
        }
        let src = "";
        for (let i = 0; i < lowNeedle.length; i++) {
          const ch = lowNeedle[i];
          if (ch === "~" && i + 1 < lowNeedle.length) src += "\\" + lowNeedle[++i];
          else if (ch === "*") src += ".*";
          else if (ch === "?") src += ".";
          else src += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
        }
        const m = new RegExp(src).exec(lowHay.slice(st - 1));
        if (!m) throw new FormulaError(ERR.VALUE);
        return st + m.index;
      }
      if (name === "SUBSTITUTE") {
        if (n < 3 || n > 4) throw new FormulaError(ERR.SYNTAX);
        const s = strArg(args[0]), oldS = strArg(args[1]), newS = strArg(args[2]);
        if (oldS === "") return s;
        if (n === 4) {
          const inst = Math.trunc(numArg(args[3]));
          if (inst < 1) throw new FormulaError(ERR.VALUE);
          let idx = -1, from = 0;
          for (let k = 0; k < inst; k++) { idx = s.indexOf(oldS, from); if (idx < 0) return s; from = idx + oldS.length; }
          return s.slice(0, idx) + newS + s.slice(idx + oldS.length);
        }
        return s.split(oldS).join(newS);
      }
      if (name === "REPLACE") {
        if (n !== 4) throw new FormulaError(ERR.SYNTAX);
        const s = strArg(args[0]), st = Math.trunc(numArg(args[1])), len = Math.trunc(numArg(args[2])), nw = strArg(args[3]);
        if (st < 1 || len < 0) throw new FormulaError(ERR.VALUE);
        return s.slice(0, st - 1) + nw + s.slice(st - 1 + len);
      }
      if (name === "REPT") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const s = strArg(args[0]), k = Math.trunc(numArg(args[1]));
        if (k < 0) throw new FormulaError(ERR.VALUE);
        if (s.length * k > 100000) throw new FormulaError(ERR.VALUE);
        return s.repeat(k);
      }
      if (name === "TRIM") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return strArg(args[0]).replace(/^\s+|\s+$/g, "").replace(/\s+/g, " "); }
      if (name === "UPPER") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return strArg(args[0]).toUpperCase(); }
      if (name === "LOWER") { if (n !== 1) throw new FormulaError(ERR.SYNTAX); return strArg(args[0]).toLowerCase(); }
      if (name === "PROPER") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        return strArg(args[0]).toLowerCase().replace(/(^|[^A-Za-zА-Яа-яЁё])([A-Za-zА-Яа-яЁё])/g, function (m, a, b) { return a + b.toUpperCase(); });
      }
      if (name === "CHAR") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const c = Math.trunc(numArg(args[0]));
        if (c < 1 || c > 65535) throw new FormulaError(ERR.VALUE);
        return String.fromCharCode(c);
      }
      if (name === "CODE") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const s = strArg(args[0]);
        if (!s.length) throw new FormulaError(ERR.VALUE);
        return s.charCodeAt(0);
      }
      if (name === "EXACT") { if (n !== 2) throw new FormulaError(ERR.SYNTAX); return strArg(args[0]) === strArg(args[1]) ? 1 : 0; }
      if (name === "VALUE") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const v = scalarArg(args[0]);
        if (typeof v === "number") return v;
        let s = String(v).trim().replace(/[\u00A0 ]/g, "").replace(/,/g, ".");
        let pct = false;
        if (/%$/.test(s)) { pct = true; s = s.slice(0, -1); }
        if (!isNumericText(s)) throw new FormulaError(ERR.VALUE);
        const x = Number(s);
        return pct ? x / 100 : x;
      }
      if (name === "TEXT") { if (n !== 2) throw new FormulaError(ERR.SYNTAX); return formatText(scalarArg(args[0]), strArg(args[1])); }
      if (name === "TEXTJOIN") {
        if (n < 3) throw new FormulaError(ERR.SYNTAX);
        const delim = strArg(args[0]), ignore = truthy(scalarArg(args[1]));
        const parts = [];
        for (let i = 2; i < n; i++) {
          const v = evalNode(args[i]);
          const items = v && v.__range ? v.values : [v];
          for (const item of items) {
            if (item instanceof FormulaError) throw item;
            const s = toStringVal(item);
            if (ignore && s === "") continue;
            parts.push(s);
          }
        }
        return parts.join(delim);
      }
      if (name === "TODAY") {
        if (n !== 0) throw new FormulaError(ERR.SYNTAX);
        const d = new Date();
        return d.getFullYear() + "-" + pad2n(d.getMonth() + 1) + "-" + pad2n(d.getDate());
      }
      if (name === "NOW") {
        if (n !== 0) throw new FormulaError(ERR.SYNTAX);
        const d = new Date();
        return d.getFullYear() + "-" + pad2n(d.getMonth() + 1) + "-" + pad2n(d.getDate()) + " " + pad2n(d.getHours()) + ":" + pad2n(d.getMinutes()) + ":" + pad2n(d.getSeconds());
      }
      if (name === "DATE") {
        if (n !== 3) throw new FormulaError(ERR.SYNTAX);
        const y = Math.trunc(numArg(args[0])), m = Math.trunc(numArg(args[1])), d = Math.trunc(numArg(args[2]));
        const dt = new Date(Date.UTC(y, m - 1, d));
        if (isNaN(dt.getTime())) throw new FormulaError(ERR.NUM);
        return isoDate(dt);
      }
      if (name === "YEAR" || name === "MONTH" || name === "DAY") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const d = parseDateValue(scalarArg(args[0]));
        if (!d) throw new FormulaError(ERR.VALUE);
        return name === "YEAR" ? d.getUTCFullYear() : (name === "MONTH" ? d.getUTCMonth() + 1 : d.getUTCDate());
      }
      if (name === "DAYS") {
        if (n !== 2) throw new FormulaError(ERR.SYNTAX);
        const a = parseDateValue(scalarArg(args[0])), b = parseDateValue(scalarArg(args[1]));
        if (!a || !b) throw new FormulaError(ERR.VALUE);
        return Math.round((a.getTime() - b.getTime()) / 86400000);
      }
      if (name === "WEEKDAY") {
        if (n < 1 || n > 2) throw new FormulaError(ERR.SYNTAX);
        const d = parseDateValue(scalarArg(args[0]));
        if (!d) throw new FormulaError(ERR.VALUE);
        const tp = n > 1 ? Math.trunc(numArg(args[1])) : 1;
        const w = d.getUTCDay();
        if (tp === 1) return w + 1;
        if (tp === 2) return w === 0 ? 7 : w;
        if (tp === 3) return w === 0 ? 6 : w - 1;
        throw new FormulaError(ERR.NUM);
      }
      if (name === "VLOOKUP" || name === "HLOOKUP") {
        if (n < 3 || n > 4) throw new FormulaError(ERR.SYNTAX);
        const key = scalarArg(args[0]);
        const tblNode = args[1];
        const tbl = evalNode(tblNode);
        if (!tbl || !tbl.__range || tblNode.t !== "range") throw new FormulaError(ERR.VALUE);
        const idx = Math.trunc(numArg(args[2]));
        const approx = n > 3 ? truthy(scalarArg(args[3])) : true;
        const nRows = tblNode.r2 - tblNode.r1 + 1, nCols = tblNode.c2 - tblNode.c1 + 1;
        const vals = tbl.values;
        if (idx < 1) throw new FormulaError(ERR.VALUE);
        if (name === "VLOOKUP") {
          if (idx > nCols) throw new FormulaError(ERR.REF);
          let found = -1;
          for (let r = 0; r < nRows; r++) {
            const v = vals[r * nCols];
            if (v instanceof FormulaError) continue;
            const cmp = compareValues(v, key);
            if (!approx) { if (cmp === 0) { found = r; break; } }
            else if (cmp <= 0) found = r;
            else break;
          }
          if (found < 0) throw new FormulaError(ERR.NA);
          const res = vals[found * nCols + (idx - 1)];
          if (res instanceof FormulaError) throw res;
          return res;
        }
        if (idx > nRows) throw new FormulaError(ERR.REF);
        let found = -1;
        for (let c = 0; c < nCols; c++) {
          const v = vals[c];
          if (v instanceof FormulaError) continue;
          const cmp = compareValues(v, key);
          if (!approx) { if (cmp === 0) { found = c; break; } }
          else if (cmp <= 0) found = c;
          else break;
        }
        if (found < 0) throw new FormulaError(ERR.NA);
        const res = vals[(idx - 1) * nCols + found];
        if (res instanceof FormulaError) throw res;
        return res;
      }
      if (name === "MATCH") {
        if (n < 2 || n > 3) throw new FormulaError(ERR.SYNTAX);
        const key = scalarArg(args[0]);
        const rNode = args[1];
        const rv = evalNode(rNode);
        if (!rv || !rv.__range || rNode.t !== "range") throw new FormulaError(ERR.VALUE);
        const nRows = rNode.r2 - rNode.r1 + 1, nCols = rNode.c2 - rNode.c1 + 1;
        if (nRows > 1 && nCols > 1) throw new FormulaError(ERR.NA);
        const mt = n > 2 ? Math.trunc(numArg(args[2])) : 1;
        const vals = rv.values;
        if (mt === 0) {
          for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (!(v instanceof FormulaError) && compareValues(v, key) === 0) return i + 1; }
          throw new FormulaError(ERR.NA);
        }
        let found = -1;
        if (mt > 0) {
          for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (v instanceof FormulaError) continue; if (compareValues(v, key) <= 0) found = i; else break; }
        } else {
          for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (v instanceof FormulaError) continue; if (compareValues(v, key) >= 0) found = i; else break; }
        }
        if (found < 0) throw new FormulaError(ERR.NA);
        return found + 1;
      }
      if (name === "INDEX") {
        if (n < 2 || n > 3) throw new FormulaError(ERR.SYNTAX);
        const rNode = args[0];
        const rv = evalNode(rNode);
        if (!rv || !rv.__range || rNode.t !== "range") throw new FormulaError(ERR.VALUE);
        const nRows = rNode.r2 - rNode.r1 + 1, nCols = rNode.c2 - rNode.c1 + 1;
        let rn = Math.trunc(numArg(args[1])), cn = n > 2 ? Math.trunc(numArg(args[2])) : 1;
        if (n === 2) {
          if (nCols === 1) cn = 1;
          else if (nRows === 1) { cn = rn; rn = 1; }
        }
        if (rn < 1 || cn < 1) throw new FormulaError(ERR.VALUE);
        if (rn > nRows || cn > nCols) throw new FormulaError(ERR.REF);
        const res = rv.values[(rn - 1) * nCols + (cn - 1)];
        if (res instanceof FormulaError) throw res;
        return res;
      }
      if (name === "CHOOSE") {
        if (n < 2) throw new FormulaError(ERR.SYNTAX);
        const k = Math.trunc(numArg(args[0]));
        if (k < 1 || k > n - 1) throw new FormulaError(ERR.VALUE);
        return evalNode(args[k]);
      }
      if (name === "ROW" || name === "COLUMN") {
        if (n === 0) { if (curR < 0) throw new FormulaError(ERR.VALUE); return name === "ROW" ? curR + 1 : curC + 1; }
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const a = args[0];
        if (a.t === "ref") return name === "ROW" ? a.row + 1 : a.col + 1;
        if (a.t === "range") return name === "ROW" ? a.r1 + 1 : a.c1 + 1;
        throw new FormulaError(ERR.VALUE);
      }
      if (name === "ROWS" || name === "COLUMNS") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        const a = args[0];
        if (a.t === "range") return name === "ROWS" ? a.r2 - a.r1 + 1 : a.c2 - a.c1 + 1;
        if (a.t === "ref") return 1;
        throw new FormulaError(ERR.VALUE);
      }
      if (name === "ISBLANK" || name === "ISNUMBER" || name === "ISTEXT" || name === "ISERROR" || name === "ISERR" || name === "ISNA") {
        if (n !== 1) throw new FormulaError(ERR.SYNTAX);
        let v;
        try { v = evalNode(args[0]); } catch (e) { if (e instanceof FormulaError) v = e; else throw e; }
        if (v && v.__range) throw new FormulaError(ERR.VALUE);
        if (name === "ISERROR") return v instanceof FormulaError ? 1 : 0;
        if (name === "ISERR") return v instanceof FormulaError && v.code !== ERR.NA ? 1 : 0;
        if (name === "ISNA") return v instanceof FormulaError && v.code === ERR.NA ? 1 : 0;
        if (v instanceof FormulaError) return 0;
        if (name === "ISBLANK") return v === "" || v == null ? 1 : 0;
        if (name === "ISNUMBER") return typeof v === "number" ? 1 : 0;
        return typeof v === "string" ? 1 : 0;
      }
      throw new FormulaError(ERR.NAME);
    }
    function evalNode(node) {
      switch (node.t) {
        case "num": return node.v;
        case "str": return node.v;
        case "bool": return node.v;
        case "err": throw new FormulaError(node.v);
        case "ref": return evalCell(node.row, node.col);
        case "range": {
          const vals = [];
          for (let r = node.r1; r <= node.r2; r++) {
            for (let c = node.c1; c <= node.c2; c++) vals.push(evalCell(r, c));
          }
          return { __range: true, values: vals };
        }
        case "unary": {
          if (node.op === "%") return toNumber(evalNode(node.a)) / 100;
          const v = toNumber(evalNode(node.a));
          return node.op === "-" ? -v : v;
        }
        case "bin": {
          const op = node.op;
          if (op === "+" || op === "-" || op === "*" || op === "/" || op === "^") {
            const a = toNumber(evalNode(node.a)), b = toNumber(evalNode(node.b));
            if (op === "+") return a + b;
            if (op === "-") return a - b;
            if (op === "*") return a * b;
            if (op === "/") { if (b === 0) throw new FormulaError(ERR.DIV0); return a / b; }
            return Math.pow(a, b);
          }
          if (op === "&") return toStringVal(evalNode(node.a)) + toStringVal(evalNode(node.b));
          const a = evalNode(node.a), b = evalNode(node.b);
          if (a && a.__range) throw new FormulaError(ERR.VALUE);
          if (b && b.__range) throw new FormulaError(ERR.VALUE);
          if (a instanceof FormulaError) throw a;
          if (b instanceof FormulaError) throw b;
          const cmp = compareValues(a, b);
          if (op === "=") return cmp === 0 ? 1 : 0;
          if (op === "<>") return cmp !== 0 ? 1 : 0;
          if (op === "<") return cmp < 0 ? 1 : 0;
          if (op === "<=") return cmp <= 0 ? 1 : 0;
          if (op === ">") return cmp > 0 ? 1 : 0;
          if (op === ">=") return cmp >= 0 ? 1 : 0;
          throw new FormulaError(ERR.SYNTAX);
        }
        case "call": return callFunction(node.name, node.args);
        default:
          throw new FormulaError(ERR.SYNTAX);
      }
    }
    const display = [];
    for (let r = 0; r < rows.length; r++) {
      const outRow = [];
      const row = rows[r] || [];
      for (let c = 0; c < row.length; c++) {
        let v;
        try { v = evalCell(r, c); } catch (e) { v = e instanceof FormulaError ? e : new FormulaError(ERR.VALUE); }
        outRow.push(formatValue(v));
      }
      display.push(outRow);
    }
    return { display: display, errors: errors, rawValueAt: evalCell };
  }

  /* ---------- Сортировка и используемый диапазон ---------- */
  function sortRows(rows, col, dir, hasHeader, valueAt) {
    const n = rows.length;
    if (!n) return [];
    const out = rows.map(function (r) { return r ? r.slice() : []; });
    const data = out.map(function (r, idx) { return idx; });
    const start = hasHeader ? 1 : 0;
    const keys = new Array(n);
    for (let r = 0; r < n; r++) {
      const v = valueAt ? valueAt(r, col) : (rows[r] && rows[r][col] != null ? rows[r][col] : "");
      keys[r] = v;
    }
    function isBlank(v) {
      const s = v == null ? "" : String(v);
      if (v && typeof v === "object" && v.error) return false;
      return String(s).trim() === "";
    }
    const sign = dir === "desc" ? -1 : 1;
    const body = data.slice(start);
    body.sort(function (ia, ib) {
      const a = keys[ia], b = keys[ib];
      const ba = isBlank(a), bb = isBlank(b);
      if (ba && bb) return ia - ib;
      if (ba) return 1;
      if (bb) return -1;
      const aNum = typeof a === "number" || (typeof a === "string" && isNumericText(a));
      const bNum = typeof b === "number" || (typeof b === "string" && isNumericText(b));
      let cmp;
      if (aNum && bNum) {
        const x = Number(a), y = Number(b);
        cmp = x < y ? -1 : (x > y ? 1 : 0);
      } else {
        cmp = String(a).localeCompare(String(b), "ru", { numeric: true, sensitivity: "base" });
      }
      if (cmp === 0) return ia - ib;
      return cmp * sign;
    });
    const res = [];
    if (hasHeader) res.push(out[0]);
    for (const idx of body) res.push(out[idx]);
    return res;
  }

  function usedRange(rows, useDisplay) {
    let maxR = -1, maxC = -1;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      for (let c = 0; c < row.length; c++) {
        const v = row[c];
        if (v != null && String(v) !== "") {
          if (r > maxR) maxR = r;
          if (c > maxC) maxC = c;
        }
      }
    }
    if (maxR < 0 || maxC < 0) return { nRows: 0, nCols: 0, data: [] };
    const data = [];
    for (let r = 0; r <= maxR; r++) {
      const row = [];
      for (let c = 0; c <= maxC; c++) {
        const v = rows[r] && rows[r][c] != null ? rows[r][c] : "";
        row.push(v);
      }
      data.push(row);
    }
    void useDisplay;
    return { nRows: maxR + 1, nCols: maxC + 1, data: data };
  }

  /* ---------- Автозаполнение: сдвиг ссылок и продолжение рядов ---------- */
  function shiftFormula(formula, dRow, dCol) {
    const s = String(formula == null ? "" : formula);
    if ((!dRow && !dCol) || s === "") return s;
    let out = "", i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\"") {
        let j = i + 1;
        while (j < s.length) {
          if (s[j] === "\"") { if (s[j + 1] === "\"") { j += 2; continue; } break; }
          j++;
        }
        out += s.slice(i, Math.min(j + 1, s.length));
        i = j + 1; continue;
      }
      if ((i === 0 || !/[A-Za-zА-Яа-яЁё0-9_.$]/.test(s[i - 1])) && /[\$A-Za-z]/.test(ch)) {
        const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})(?![A-Za-zА-Яа-яЁё0-9_.(])/.exec(s.slice(i));
        if (m) {
          const col = nameToCol(m[2]);
          const row = parseInt(m[4], 10) - 1;
          if (col >= 0 && col < 16384) {
            const nc = m[1] ? col : col + dCol;
            const nr = m[3] ? row : row + dRow;
            if (nc >= 0 && nc < 16384 && nr >= 0 && nr < 1048576) {
              out += m[1] + colToName(nc) + m[3] + (nr + 1);
              i += m[0].length; continue;
            }
          }
        }
      }
      out += ch; i++;
    }
    return out;
  }

  const SERIES_LISTS = [
    ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"],
    ["пн", "вт", "ср", "чт", "пт", "сб", "вс"],
    ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
    ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"],
    ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"],
    ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"],
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
  ];
  function normListToken(s) {
    return String(s == null ? "" : s).trim().toLowerCase().replace(/\.$/, "").replace(/ё/g, "е");
  }
  function detectListRun(values) {
    if (!values.length) return null;
    const norm = values.map(normListToken);
    if (norm.some(function (x) { return !x; })) return null;
    const avgLen = norm.reduce(function (a, x) { return a + x.length; }, 0) / norm.length;
    let chosen = null;
    for (const list of SERIES_LISTS) {
      const idx = norm.map(function (x) { return list.indexOf(x); });
      if (!idx.every(function (i) { return i >= 0; })) continue;
      const len = list.length;
      let step = 1;
      if (idx.length >= 2) {
        step = ((idx[1] - idx[0]) % len + len) % len;
        let ok = true;
        for (let i = 2; i < idx.length; i++) {
          if ((((idx[i] - idx[i - 1]) % len) + len) % len !== step) { ok = false; break; }
        }
        if (!ok) continue;
      }
      const isShort = list.every(function (x) { return x.length <= 4; });
      const score = avgLen <= 4 ? (isShort ? 2 : 0) : (isShort ? 0 : 2);
      if (!chosen || score > chosen.score) chosen = { list: list, idx: idx, step: step, score: score };
    }
    return chosen;
  }
  function styleLike(src, token) {
    const s = String(src == null ? "" : src).trim();
    const hasDot = /\.$/.test(s);
    const core = s.replace(/\.$/, "");
    let out;
    if (core && core === core.toUpperCase() && core !== core.toLowerCase()) out = token.toUpperCase();
    else if (core && core.charAt(0) === core.charAt(0).toUpperCase()) out = token.charAt(0).toUpperCase() + token.slice(1);
    else out = token.toLowerCase();
    return out + (hasDot ? "." : "");
  }
  const ISO_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
  const RU_DATE_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
  function dateInfo(v) {
    const s = String(v == null ? "" : v).trim();
    let m = ISO_DATE_RE.exec(s), fmt, pad;
    if (m) { fmt = "iso"; pad = m[2].length === 2 && m[3].length === 2; }
    else { m = RU_DATE_RE.exec(s); if (!m) return null; fmt = "ru"; pad = m[1].length === 2 && m[2].length === 2; }
    const dt = parseDateValue(s);
    if (!dt) return null;
    return { days: Math.round(dt.getTime() / 86400000), fmt: fmt, pad: pad };
  }
  function formatDateDays(days, info) {
    const dt = new Date(days * 86400000);
    const y = dt.getUTCFullYear(), mo = dt.getUTCMonth() + 1, d = dt.getUTCDate();
    if (info.fmt === "iso") return y + "-" + (info.pad ? pad2n(mo) : String(mo)) + "-" + (info.pad ? pad2n(d) : String(d));
    return (info.pad ? pad2n(d) : String(d)) + "." + (info.pad ? pad2n(mo) : String(mo)) + "." + y;
  }
  function linearStep(nums) {
    const n = nums.length;
    if (n < 2) return 0;
    if (n === 2) return nums[1] - nums[0];
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += nums[i]; sxx += i * i; sxy += i * nums[i]; }
    const den = n * sxx - sx * sx;
    return den === 0 ? 0 : (n * sxy - sx * sy) / den;
  }
  const TXTNUM_RE = /^([^\d]*?)(\d+)([^\d]*)$/;
  function fillSeries(values, count, dir, axis) {
    const vals = (values || []).map(function (v) { return v == null ? "" : String(v); });
    const n = vals.length, out = [];
    if (!n || count <= 0) return out;
    const d = dir === -1 ? -1 : 1;
    const ax = axis === "col" ? "col" : "row";
    if (vals.some(function (v) { return v.charAt(0) === "="; })) {
      for (let i = 0; i < count; i++) {
        const p = d > 0 ? n + i : -1 - i;
        const s = ((p % n) + n) % n;
        const shift = p - s;
        const f = vals[s];
        out.push(f.charAt(0) === "=" ? shiftFormula(f, ax === "row" ? shift : 0, ax === "col" ? shift : 0) : f);
      }
      return out;
    }
    if (vals.every(function (v) { return isNumericText(v); })) {
      if (n === 1) { for (let i = 0; i < count; i++) out.push(vals[0]); return out; }
      const nums = vals.map(function (v) { return Number(v.trim()); });
      const step = linearStep(nums);
      const intWidth = vals.every(function (v) { return /^[+-]?\d+$/.test(v.trim()); }) ? vals[0].trim().replace(/^[+-]/, "").length : 0;
      const padInts = intWidth > 0 && vals.some(function (v) { return /^[+-]?0\d/.test(v.trim()); });
      for (let i = 0; i < count; i++) {
        const x = d > 0 ? nums[n - 1] + step * (i + 1) : nums[0] - step * (i + 1);
        let s = formatNumber(Number(x.toPrecision(12)));
        if (padInts && /^-?\d+$/.test(s)) {
          let ns = s.replace("-", "");
          while (ns.length < intWidth) ns = "0" + ns;
          s = (s.charAt(0) === "-" ? "-" : "") + ns;
        }
        out.push(s);
      }
      return out;
    }
    const di = vals.map(dateInfo);
    if (di.every(function (x) { return x; })) {
      if (n === 1) { for (let i = 0; i < count; i++) out.push(vals[0]); return out; }
      const days = di.map(function (x) { return x.days; });
      const step = linearStep(days);
      const baseInfo = d > 0 ? di[n - 1] : di[0];
      for (let i = 0; i < count; i++) {
        const x = d > 0 ? days[n - 1] + step * (i + 1) : days[0] - step * (i + 1);
        out.push(formatDateDays(Math.round(x), baseInfo));
      }
      return out;
    }
    const run = detectListRun(vals);
    if (run) {
      const len = run.list.length, step = run.step;
      for (let i = 0; i < count; i++) {
        let idx = d > 0 ? run.idx[n - 1] + step * (i + 1) : run.idx[0] - step * (i + 1);
        idx = ((idx % len) + len) % len;
        out.push(styleLike(d > 0 ? vals[n - 1] : vals[0], run.list[idx]));
      }
      return out;
    }
    if (n >= 2) {
      const ms = vals.map(function (v) { return TXTNUM_RE.exec(v); });
      if (ms.every(function (m) { return m && m[1] === ms[0][1] && m[3] === ms[0][3]; })) {
        const nums = ms.map(function (m) { return Number(m[2]); });
        const step = linearStep(nums);
        const base = d > 0 ? ms[n - 1] : ms[0];
        const width = base[2].length;
        for (let i = 0; i < count; i++) {
          const x = Math.round(d > 0 ? nums[n - 1] + step * (i + 1) : nums[0] - step * (i + 1));
          let ns = String(Math.abs(x));
          while (ns.length < width) ns = "0" + ns;
          out.push(base[1] + (x < 0 ? "-" : "") + ns + base[3]);
        }
        return out;
      }
    }
    for (let i = 0; i < count; i++) {
      const p = d > 0 ? n + i : -1 - i;
      out.push(vals[((p % n) + n) % n]);
    }
    return out;
  }

  /* ---------- Данные для диаграмм ---------- */
  function chartModel(matrix, colStart) {
    const rows = (matrix || []).map(function (r) { return (r || []).map(function (v) { return v == null ? "" : String(v); }); });
    const h = rows.length, w = h ? rows[0].length : 0;
    if (!h || !w) return null;
    const numVal = function (v) {
      const t = String(v == null ? "" : v).trim();
      if (t === "" || !isNumericText(t)) return null;
      return Number(t);
    };
    let totalNumeric = 0;
    for (const r of rows) for (const v of r) if (numVal(v) !== null) totalNumeric++;
    if (!totalNumeric) return null;
    const start = Math.max(0, colStart | 0);
    if (h === 1) {
      const vals = [], cats = [];
      let any = false;
      for (let c = 0; c < w; c++) {
        vals.push(numVal(rows[0][c]));
        if (vals[c] !== null) any = true;
        cats.push(colToName(start + c));
      }
      if (!any) return null;
      return { categories: cats, series: [{ name: "Ряд 1", values: vals }], hasHeader: false, hasLabels: false };
    }
    let hasHeader = false;
    const firstRowText = rows[0].some(function (v) { return String(v).trim() !== "" && numVal(v) === null; });
    let numsBelow = 0;
    for (let r = 1; r < h; r++) for (let c = 0; c < w; c++) if (numVal(rows[r][c]) !== null) numsBelow++;
    hasHeader = firstRowText && numsBelow > 0;
    const dataStart = hasHeader ? 1 : 0;
    let hasLabels = false;
    if (w >= 2) {
      let textLabels = 0, numsOther = 0;
      for (let r = dataStart; r < h; r++) {
        const v = rows[r][0];
        const t = String(v == null ? "" : v).trim();
        if (t !== "" && numVal(v) === null) textLabels++;
        for (let c = 1; c < w; c++) if (numVal(rows[r][c]) !== null) numsOther++;
      }
      hasLabels = textLabels > 0 && numsOther > 0;
    }
    const categories = [];
    for (let r = dataStart; r < h; r++) categories.push(hasLabels ? String(rows[r][0] == null ? "" : rows[r][0]) : String(r - dataStart + 1));
    const series = [];
    let k = 0;
    for (let c = hasLabels ? 1 : 0; c < w; c++) {
      let anyNum = false;
      const values = [];
      for (let r = dataStart; r < h; r++) {
        const n = numVal(rows[r][c]);
        values.push(n);
        if (n !== null) anyNum = true;
      }
      if (!anyNum) continue;
      k++;
      const head = hasHeader && String(rows[0][c] == null ? "" : rows[0][c]).trim() !== "" ? String(rows[0][c]).trim() : "Ряд " + k;
      series.push({ name: head, values: values });
    }
    if (!series.length) return null;
    return { categories: categories, series: series, hasHeader: hasHeader, hasLabels: hasLabels };
  }

  return {
    ERR: ERR,
    FormulaError: FormulaError,
    colToName: colToName,
    nameToCol: nameToCol,
    parseCellRef: parseCellRef,
    detectDelimiter: detectDelimiter,
    parseCSV: parseCSV,
    formatCSV: formatCSV,
    isNumericText: isNumericText,
    formatNumber: formatNumber,
    formatValue: formatValue,
    parseDateValue: parseDateValue,
    formatText: formatText,
    tokenize: tokenize,
    parseFormula: parseFormula,
    evaluateGrid: evaluateGrid,
    sortRows: sortRows,
    usedRange: usedRange,
    shiftFormula: shiftFormula,
    fillSeries: fillSeries,
    chartModel: chartModel
  };
});
