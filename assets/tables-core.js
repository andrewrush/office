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
    CYCLE: "#ЦИКЛ!", SYNTAX: "#ОШИБКА!", NUM: "#ЧИСЛО!"
  };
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
        if (up === "TRUE") return { t: "bool", v: true };
        if (up === "FALSE") return { t: "bool", v: false };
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
    function evalNode(node) {
      switch (node.t) {
        case "num": return node.v;
        case "str": return node.v;
        case "bool": return node.v;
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
        case "call": {
          const name = node.name;
          const args = node.args;
          if (name === "IF") {
            if (args.length < 2) throw new FormulaError(ERR.SYNTAX);
            const cond = evalNode(args[0]);
            if (cond && cond.__range) throw new FormulaError(ERR.VALUE);
            if (truthy(cond)) return evalNode(args[1]);
            return args.length >= 3 ? evalNode(args[2]) : 0;
          }
          if (name === "SUM") return flattenScalarNumbers(args, evalNode).reduce(function (s, x) { return s + x; }, 0);
          if (name === "PRODUCT") {
            const nums = flattenScalarNumbers(args, evalNode);
            return nums.length ? nums.reduce(function (s, x) { return s * x; }, 1) : 0;
          }
          if (name === "AVERAGE" || name === "AVG") {
            const nums = [];
            for (const a of args) {
              const v = evalNode(a);
              if (v && v.__range) {
                for (const item of v.values) {
                  if (item instanceof FormulaError) throw item;
                  if (typeof item === "number") nums.push(item);
                }
              } else {
                if (v instanceof FormulaError) throw v;
                if (typeof v === "boolean" || v === "") continue;
                if (typeof v === "number") nums.push(v);
                else if (isNumericText(v)) nums.push(Number(v));
                else throw new FormulaError(ERR.VALUE);
              }
            }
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
            if (args.length < 1) throw new FormulaError(ERR.SYNTAX);
            const x = toNumber(evalNode(args[0]));
            const d = args.length > 1 ? toNumber(evalNode(args[1])) : 0;
            return roundHalfAway(x, d);
          }
          if (name === "ABS") {
            if (args.length !== 1) throw new FormulaError(ERR.SYNTAX);
            return Math.abs(toNumber(evalNode(args[0])));
          }
          if (name === "SQRT") {
            if (args.length !== 1) throw new FormulaError(ERR.SYNTAX);
            const x = toNumber(evalNode(args[0]));
            if (x < 0) throw new FormulaError(ERR.NUM);
            return Math.sqrt(x);
          }
          if (name === "LEN") {
            if (args.length !== 1) throw new FormulaError(ERR.SYNTAX);
            const v = evalNode(args[0]);
            if (v && v.__range) throw new FormulaError(ERR.VALUE);
            return toStringVal(v).length;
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
          throw new FormulaError(ERR.NAME);
        }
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
    tokenize: tokenize,
    parseFormula: parseFormula,
    evaluateGrid: evaluateGrid,
    sortRows: sortRows,
    usedRange: usedRange
  };
});
