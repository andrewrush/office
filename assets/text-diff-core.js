/* Ядро сравнения текстов: построчный diff (Myers), посимвольная подсветка, unified diff.
   Работает и в браузере (window.TextDiff), и в Node (module.exports) для тестов. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TextDiff = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  function splitLines(text) {
    const norm = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
    if (norm === "") return [];
    const lines = norm.split("\n");
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    return lines;
  }

  function lineKey(line, opts) {
    let s = line;
    if (opts && opts.ignoreCase) s = s.toLowerCase();
    if (opts && opts.ignoreWhitespace) s = s.replace(/\s+/g, " ").trim();
    return s;
  }

  /* Myers O(ND): кратчайший набор вставок/удалений. Возвращает операции с индексами
     исходных массивов: {type:'equal',a,b} | {type:'delete',a} | {type:'insert',b}. */
  function myers(a, b, maxD) {
    const n = a.length, m = b.length;
    if (n === 0) return b.map(function (_, j) { return { type: "insert", b: j }; });
    if (m === 0) return a.map(function (_, i) { return { type: "delete", a: i }; });
    let pre = 0;
    while (pre < n && pre < m && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
    const ops = [];
    for (let i = 0; i < pre; i++) ops.push({ type: "equal", a: i, b: i });
    const A = a.slice(pre, n - suf), B = b.slice(pre, m - suf);
    const mid = diffMiddle(A, B, maxD == null ? 1500 : maxD);
    for (const op of mid) {
      if (op.type === "equal") ops.push({ type: "equal", a: op.a + pre, b: op.b + pre });
      else if (op.type === "delete") ops.push({ type: "delete", a: op.a + pre });
      else ops.push({ type: "insert", b: op.b + pre });
    }
    for (let k = 0; k < suf; k++) ops.push({ type: "equal", a: n - suf + k, b: m - suf + k });
    return ops;
  }

  function diffMiddle(a, b, maxD) {
    const n = a.length, m = b.length;
    if (n === 0) return b.map(function (_, j) { return { type: "insert", b: j }; });
    if (m === 0) return a.map(function (_, i) { return { type: "delete", a: i }; });
    const max = Math.min(n + m, maxD);
    const offset = max;
    const v = new Int32Array(2 * max + 1);
    const trace = [];
    let found = -1;
    for (let d = 0; d <= max; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x;
        if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) x = v[offset + k + 1];
        else x = v[offset + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        v[offset + k] = x;
        if (x >= n && y >= m) { found = d; break; }
      }
      if (found >= 0) break;
    }
    if (found < 0) {
      /* Слишком много правок — предохранитель: средний кусок как «удалить всё + вставить всё». */
      const out = [];
      for (let i = 0; i < n; i++) out.push({ type: "delete", a: i });
      for (let j = 0; j < m; j++) out.push({ type: "insert", b: j });
      return out;
    }
    const ops = [];
    let x = n, y = m;
    for (let d = found; d > 0; d--) {
      const vp = trace[d];
      const k = x - y;
      let prevK;
      if (k === -d || (k !== d && vp[offset + k - 1] < vp[offset + k + 1])) prevK = k + 1;
      else prevK = k - 1;
      const prevX = vp[offset + prevK];
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) { x--; y--; ops.push({ type: "equal", a: x, b: y }); }
      if (x === prevX) { y--; ops.push({ type: "insert", b: y }); }
      else { x--; ops.push({ type: "delete", a: x }); }
    }
    while (x > 0 && y > 0) { x--; y--; ops.push({ type: "equal", a: x, b: y }); }
    ops.reverse();
    return ops;
  }

  function pushSpan(arr, type, ch) {
    if (!ch) return;
    const last = arr[arr.length - 1];
    if (last && last.t === type) last.s += ch;
    else arr.push({ t: type, s: ch });
  }

  /* Посимвольное сравнение двух строк. Возвращает спаны для старой (eq/del) и новой (eq/ins) строки. */
  function diffChars(oldStr, newStr, opts) {
    const a = Array.from(String(oldStr)), b = Array.from(String(newStr));
    const maxD = (opts && opts.maxD) || 500;
    let ops;
    if (a.length + b.length > 12000) {
      let pre = 0;
      while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
      let suf = 0;
      while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
      ops = [];
      for (let i = 0; i < pre; i++) ops.push({ type: "equal", a: i, b: i });
      for (let i = pre; i < a.length - suf; i++) ops.push({ type: "delete", a: i });
      for (let j = pre; j < b.length - suf; j++) ops.push({ type: "insert", b: j });
      for (let k = 0; k < suf; k++) ops.push({ type: "equal", a: a.length - suf + k, b: b.length - suf + k });
    } else {
      ops = myers(a, b, maxD);
    }
    const oldSpans = [], newSpans = [];
    let changed = false;
    for (const op of ops) {
      if (op.type === "equal") {
        const ch = a[op.a];
        pushSpan(oldSpans, "eq", ch);
        pushSpan(newSpans, "eq", ch);
      } else if (op.type === "delete") {
        changed = true;
        pushSpan(oldSpans, "del", a[op.a]);
      } else {
        changed = true;
        pushSpan(newSpans, "ins", b[op.b]);
      }
    }
    return { oldSpans: oldSpans, newSpans: newSpans, changed: changed };
  }

  function plural(n, one, few, many) {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }

  /* Построчное сравнение. Возвращает блоки (equal/change), спаны изменённых пар и статистику. */
  function diffLines(oldText, newText, opts) {
    const o = opts || {};
    const a = splitLines(oldText), b = splitLines(newText);
    const ka = a.map(function (l) { return lineKey(l, o); });
    const kb = b.map(function (l) { return lineKey(l, o); });
    const ops = myers(ka, kb, o.maxD == null ? 1500 : o.maxD);
    const blocks = [];
    let cur = null;
    for (const op of ops) {
      if (op.type === "equal") {
        if (!cur || cur.type !== "equal") { cur = { type: "equal", items: [] }; blocks.push(cur); }
        cur.items.push({ a: op.a, b: op.b });
      } else {
        if (!cur || cur.type !== "change") { cur = { type: "change", dels: [], inss: [], pairs: [] }; blocks.push(cur); }
        if (op.type === "delete") cur.dels.push({ a: op.a });
        else cur.inss.push({ b: op.b });
      }
    }
    let equalCount = 0, added = 0, removed = 0, changed = 0;
    for (const blk of blocks) {
      if (blk.type === "equal") { equalCount += blk.items.length; continue; }
      const pairCount = Math.min(blk.dels.length, blk.inss.length);
      for (let k = 0; k < pairCount; k++) {
        const da = blk.dels[k].a, ib = blk.inss[k].b;
        const sp = diffChars(a[da], b[ib]);
        blk.pairs.push({ a: da, b: ib, oldSpans: sp.oldSpans, newSpans: sp.newSpans });
      }
      changed += pairCount;
      removed += blk.dels.length - pairCount;
      added += blk.inss.length - pairCount;
    }
    const oldCount = a.length, newCount = b.length;
    const total = oldCount + newCount;
    const diffUnits = added + removed + changed * 2;
    const similarity = total === 0 ? 100 : Math.max(0, Math.round((1 - diffUnits / total) * 1000) / 10);
    return {
      oldLines: a, newLines: b, blocks: blocks,
      stats: {
        oldCount: oldCount, newCount: newCount, unchanged: equalCount,
        added: added, removed: removed, changed: changed,
        similarity: similarity
      }
    };
  }

  /* Собирает плоский список строк для unified-вида:
     {type:' '|'-'|'+', oldNo, newNo, oldText, newText, oldSpans, newSpans} */
  function unifiedEntries(res) {
    const out = [];
    let oldNo = 1, newNo = 1;
    for (const blk of res.blocks) {
      if (blk.type === "equal") {
        for (const it of blk.items) {
          out.push({ type: " ", oldNo: oldNo, newNo: newNo, oldText: res.oldLines[it.a], newText: res.newLines[it.b], oldSpans: null, newSpans: null });
          oldNo++; newNo++;
        }
      } else {
        const pairCount = blk.pairs.length;
        for (let k = 0; k < pairCount; k++) {
          const pr = blk.pairs[k];
          out.push({ type: "-", oldNo: oldNo, newNo: 0, oldText: res.oldLines[pr.a], newText: "", oldSpans: pr.oldSpans, newSpans: null });
          oldNo++;
          out.push({ type: "+", oldNo: 0, newNo: newNo, oldText: "", newText: res.newLines[pr.b], oldSpans: null, newSpans: pr.newSpans });
          newNo++;
        }
        for (let k = pairCount; k < blk.dels.length; k++) {
          out.push({ type: "-", oldNo: oldNo, newNo: 0, oldText: res.oldLines[blk.dels[k].a], newText: "", oldSpans: null, newSpans: null });
          oldNo++;
        }
        for (let k = pairCount; k < blk.inss.length; k++) {
          out.push({ type: "+", oldNo: 0, newNo: newNo, oldText: "", newText: res.newLines[blk.inss[k].b], oldSpans: null, newSpans: null });
          newNo++;
        }
      }
    }
    return out;
  }

  /* Строки для вида «бок о бок»: пары изменённых строк, добавленные и удалённые. */
  function sideEntries(res) {
    const out = [];
    let oldNo = 1, newNo = 1;
    for (const blk of res.blocks) {
      if (blk.type === "equal") {
        for (const it of blk.items) {
          out.push({ type: "equal", oldNo: oldNo, newNo: newNo, oldText: res.oldLines[it.a], newText: res.newLines[it.b], oldSpans: null, newSpans: null });
          oldNo++; newNo++;
        }
      } else {
        const pairCount = blk.pairs.length;
        for (let k = 0; k < pairCount; k++) {
          const pr = blk.pairs[k];
          out.push({ type: "mod", oldNo: oldNo, newNo: newNo, oldText: res.oldLines[pr.a], newText: res.newLines[pr.b], oldSpans: pr.oldSpans, newSpans: pr.newSpans });
          oldNo++; newNo++;
        }
        const restDel = blk.dels.length - pairCount, restIns = blk.inss.length - pairCount;
        const rest = Math.max(restDel, restIns);
        for (let k = 0; k < rest; k++) {
          const hasD = k < restDel, hasI = k < restIns;
          out.push({
            type: hasD && hasI ? "mod" : (hasD ? "del" : "add"),
            oldNo: hasD ? oldNo : 0, newNo: hasI ? newNo : 0,
            oldText: hasD ? res.oldLines[blk.dels[pairCount + k].a] : "",
            newText: hasI ? res.newLines[blk.inss[pairCount + k].b] : "",
            oldSpans: null, newSpans: null
          });
          if (hasD) oldNo++;
          if (hasI) newNo++;
        }
      }
    }
    return out;
  }

  /* Классический unified diff (как у diff -u / git diff) с контекстом. */
  function buildUnified(res, opts) {
    const o = opts || {};
    const context = o.context == null ? 3 : Math.max(0, o.context);
    const oldName = o.oldName || "original.txt";
    const newName = o.newName || "modified.txt";
    const entries = unifiedEntries(res);
    const out = ["--- " + oldName, "+++ " + newName];
    const changedIdx = [];
    for (let i = 0; i < entries.length; i++) if (entries[i].type !== " ") changedIdx.push(i);
    if (changedIdx.length === 0) return out.join("\n") + "\n";
    const hunks = [];
    let start = Math.max(0, changedIdx[0] - context);
    let lastChange = changedIdx[0];
    for (let c = 1; c < changedIdx.length; c++) {
      const idx = changedIdx[c];
      if (idx - lastChange - 1 <= context * 2) {
        lastChange = idx;
      } else {
        hunks.push({ start: start, end: Math.min(entries.length, lastChange + context + 1) });
        start = Math.max(0, idx - context);
        lastChange = idx;
      }
    }
    hunks.push({ start: start, end: Math.min(entries.length, lastChange + context + 1) });
    const oldBefore = [1], newBefore = [1];
    for (let i = 0; i < entries.length; i++) {
      oldBefore.push(oldBefore[i] + (entries[i].type !== "+" ? 1 : 0));
      newBefore.push(newBefore[i] + (entries[i].type !== "-" ? 1 : 0));
    }
    for (const h of hunks) {
      let hOldCount = 0, hNewCount = 0;
      for (let i = h.start; i < h.end; i++) {
        if (entries[i].type !== "+") hOldCount++;
        if (entries[i].type !== "-") hNewCount++;
      }
      const hOldStart = hOldCount > 0 ? oldBefore[h.start] : Math.max(0, oldBefore[h.start] - 1);
      const hNewStart = hNewCount > 0 ? newBefore[h.start] : Math.max(0, newBefore[h.start] - 1);
      out.push("@@ -" + hOldStart + "," + hOldCount + " +" + hNewStart + "," + hNewCount + " @@");
      for (let i = h.start; i < h.end; i++) {
        const e = entries[i];
        if (e.type === "+") out.push("+" + e.newText);
        else if (e.type === "-") out.push("-" + e.oldText);
        else out.push(" " + e.oldText);
      }
    }
    return out.join("\n") + "\n";
  }

  /* Видимые строки с учётом контекста: возвращает {rows:[...], hiddenBefore, hiddenAfter} */
  function foldEntries(entries, context, isChangeFn) {
    const n = entries.length;
    const visible = new Array(n).fill(false);
    const changeFlags = entries.map(isChangeFn);
    if (context === "all") { visible.fill(true); return { visible: visible }; }
    const c = Math.max(0, parseInt(context, 10) || 0);
    for (let i = 0; i < n; i++) {
      if (!changeFlags[i]) continue;
      for (let j = Math.max(0, i - c); j <= Math.min(n - 1, i + c); j++) visible[j] = true;
    }
    return { visible: visible };
  }

  return {
    splitLines: splitLines,
    lineKey: lineKey,
    myers: myers,
    diffChars: diffChars,
    diffLines: diffLines,
    unifiedEntries: unifiedEntries,
    sideEntries: sideEntries,
    buildUnified: buildUnified,
    foldEntries: foldEntries,
    plural: plural
  };
});
