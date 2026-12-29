/* Ядро редактора субтитров SRT/VTT: разбор, форматирование, сдвиг, проверки.
   Работает в браузере (window.SubtitlesCore) и в Node (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SubtitlesCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function pad(n, len) {
    let s = String(Math.abs(Math.floor(n)));
    while (s.length < len) s = "0" + s;
    return s;
  }

  /* "HH:MM:SS,mmm", "HH:MM:SS.mmm", "MM:SS.mmm", "MM:SS,mmm" → миллисекунды или null */
  function parseTime(value) {
    if (typeof value === "number") return isFinite(value) ? Math.max(0, Math.round(value)) : null;
    const s = String(value == null ? "" : value).trim();
    if (!s) return null;
    const m = /^(?:(\d+):)?(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(s);
    if (!m) return null;
    const h = m[1] != null ? parseInt(m[1], 10) : 0;
    const min = parseInt(m[2], 10);
    const sec = parseInt(m[3], 10);
    if (min > 59 || sec > 59) return null;
    let frac = m[4] || "";
    while (frac.length < 3) frac += "0";
    frac = frac.slice(0, 3);
    return ((h * 60 + min) * 60 + sec) * 1000 + parseInt(frac, 10);
  }

  /* Миллисекунды → "HH:MM:SS,mmm" (sep = "," для SRT или "." для VTT) */
  function formatTime(ms, sep) {
    if (sep == null) sep = ",";
    let n = Number(ms);
    if (!isFinite(n)) n = 0;
    n = Math.max(0, Math.round(n));
    const h = Math.floor(n / 3600000);
    const m = Math.floor((n % 3600000) / 60000);
    const s = Math.floor((n % 60000) / 1000);
    const f = n % 1000;
    return pad(h, 2) + ":" + pad(m, 2) + ":" + pad(s, 2) + sep + pad(f, 3);
  }

  function plainText(text) {
    return String(text == null ? "" : text)
      .replace(/\{[^}]*\}/g, "")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /* Текст для превью: теги снимаются, переводы строк сохраняются */
  function previewText(text) {
    return String(text == null ? "" : text)
      .replace(/\r\n?/g, "\n")
      .replace(/\{[^}]*\}/g, "")
      .replace(/<\/?[a-zA-Z][^>]*>/g, "")
      .replace(/[ \t]+$/gm, "")
      .replace(/^\s+|\s+$/g, "");
  }

  function parseSubtitles(raw) {
    const src = String(raw == null ? "" : raw).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const lines = src.split("\n");
    const blocks = [];
    let cur = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === "") {
        if (cur.length) { blocks.push(cur); cur = []; }
      } else {
        cur.push(lines[i]);
      }
    }
    if (cur.length) blocks.push(cur);

    const firstLine = (lines[0] || "").replace(/^\s+/, "");
    const format = /^WEBVTT(?:\s|$)/.test(firstLine) ? "vtt" : "srt";
    const cues = [];
    const errors = [];

    blocks.forEach(function (block, bi) {
      const first = block[0].trim();
      if (format === "vtt") {
        if (/^WEBVTT(?:\s|$)/.test(first) || first === "NOTE" || /^NOTE\s/.test(first) || first === "STYLE" || first === "REGION") return;
      }
      let timingIdx = -1;
      const limit = Math.min(block.length, 2);
      for (let i = 0; i < limit; i++) {
        if (block[i].indexOf("-->") >= 0) { timingIdx = i; break; }
      }
      if (timingIdx < 0) {
        errors.push({ block: bi + 1, text: block.join(" ").slice(0, 140), reason: "не найдена строка таймингов" });
        return;
      }
      const line = block[timingIdx];
      const mm = /^\s*(\S+)\s*-->\s*(\S+)(?:\s+(.*?))?\s*$/.exec(line);
      if (!mm) {
        errors.push({ block: bi + 1, text: line.trim().slice(0, 140), reason: "некорректная строка таймингов" });
        return;
      }
      const start = parseTime(mm[1]);
      const end = parseTime(mm[2]);
      if (start == null || end == null) {
        errors.push({ block: bi + 1, text: line.trim().slice(0, 140), reason: "некорректный таймкод" });
        return;
      }
      if (end < start) {
        errors.push({ block: bi + 1, text: line.trim().slice(0, 140), reason: "конец раньше начала" });
        return;
      }
      let id = "";
      if (timingIdx === 1) {
        const cand = block[0].trim();
        if (format === "vtt" || !/^\d+$/.test(cand)) id = cand;
      }
      let body = block.slice(timingIdx + 1);
      while (body.length && body[body.length - 1].trim() === "") body.pop();
      cues.push({
        id: id,
        start: start,
        end: end,
        text: body.join("\n"),
        settings: (mm[3] || "").trim()
      });
    });

    return { format: format, cues: cues, errors: errors };
  }

  function formatSrt(cues) {
    const list = cues || [];
    if (!list.length) return "";
    const parts = list.map(function (c, i) {
      const text = String(c.text == null ? "" : c.text).replace(/\r\n?/g, "\n");
      return (i + 1) + "\n" + formatTime(c.start, ",") + " --> " + formatTime(c.end, ",") + "\n" + text;
    });
    return parts.join("\n\n") + "\n";
  }

  function formatVtt(cues) {
    const list = cues || [];
    const parts = list.map(function (c) {
      let head = "";
      if (c.id) head += String(c.id).replace(/\r\n?/g, " ") + "\n";
      head += formatTime(c.start, ".") + " --> " + formatTime(c.end, ".");
      if (c.settings) head += " " + c.settings;
      head += "\n" + String(c.text == null ? "" : c.text).replace(/\r\n?/g, "\n");
      return head;
    });
    return "WEBVTT\n\n" + (parts.length ? parts.join("\n\n") + "\n" : "");
  }

  /* Сдвиг всех реплик: возвращает новые объекты cue (лишние поля сохраняются) */
  function shiftCues(cues, deltaMs) {
    let clamped = 0;
    const shifted = (cues || []).map(function (c) {
      const ns0 = c.start + deltaMs;
      const ne0 = c.end + deltaMs;
      if (ns0 < 0 || ne0 < 0) clamped++;
      const ns = Math.max(0, ns0);
      let ne = Math.max(0, ne0);
      if (ne < ns) ne = ns;
      const copy = {};
      Object.keys(c).forEach(function (k) { copy[k] = c[k]; });
      copy.start = ns;
      copy.end = ne;
      return copy;
    });
    return { cues: shifted, clamped: clamped };
  }

  function totalDuration(cues) {
    let max = 0;
    (cues || []).forEach(function (c) { if (c.end > max) max = c.end; });
    return max;
  }

  /* Замечания к реплике: длительность и скорость чтения */
  function cueIssues(cue) {
    const out = [];
    if (!isFinite(cue.start) || !isFinite(cue.end)) { out.push("некорректное время"); return out; }
    if (cue.end <= cue.start) { out.push("конец не позже начала"); return out; }
    const dur = cue.end - cue.start;
    if (dur < 500) out.push("короче 0,5 с");
    const plain = plainText(cue.text);
    if (plain) {
      const cps = plain.length / (dur / 1000);
      if (cps > 21) out.push("быстро: " + Math.round(cps) + " зн/с");
    }
    return out;
  }

  /* Реплика, активная в момент времени ms (для превью); null, если нет */
  function cueAt(cues, ms) {
    const list = cues || [];
    for (let i = 0; i < list.length; i++) {
      if (ms >= list[i].start && ms < list[i].end) return list[i];
    }
    return null;
  }

  return {
    parseTime: parseTime,
    formatTime: formatTime,
    plainText: plainText,
    previewText: previewText,
    parseSubtitles: parseSubtitles,
    formatSrt: formatSrt,
    formatVtt: formatVtt,
    shiftCues: shiftCues,
    totalDuration: totalDuration,
    cueIssues: cueIssues,
    cueAt: cueAt
  };
});
