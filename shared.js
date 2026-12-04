(function (root) {
  "use strict";

  function norm(value) {
    return String(value || "")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\s+/g, " ")
      .trim();
  }

  function clean(value) {
    return norm(value)
      .replace(/^[^A-Za-z0-9]+/, "")
      .replace(/[^A-Za-z0-9]+$/, "")
      .slice(0, 80)
      .trim();
  }

  function cleanSelection(value) {
    return norm(value)
      .replace(/^[\s"'“”‘’()[\]{}<>《》【】，。！？；：、,.!?;:]+/, "")
      .replace(/[\s"'“”‘’()[\]{}<>《》【】，。！？；：、,.!?;:]+$/, "")
      .slice(0, 80)
      .trim();
  }

  function isConceptTerm(value) {
    const term = cleanSelection(value);
    return term.length > 0 && /[\p{L}\p{N}]/u.test(term);
  }

  function isLookupTerm(value) {
    const term = clean(value);
    return /[A-Za-z]/.test(term) && term.split(" ").length <= 8;
  }

  function termKey(value) {
    return clean(value).toLowerCase();
  }

  function selectionKey(value) {
    return cleanSelection(value).toLocaleLowerCase();
  }

  function stems(value) {
    const word = termKey(value);
    if (!word || /\s/.test(word)) return word ? [word] : [];

    const result = [];
    const add = (candidate) => {
      if (candidate && candidate.length >= 2 && !result.includes(candidate)) {
        result.push(candidate);
      }
    };

    add(word);
    if (/'s$/.test(word)) add(word.slice(0, -2));
    if (/ies$/.test(word) && word.length > 4) add(word.slice(0, -3) + "y");
    if (/(ches|shes|xes|zes)$/.test(word)) add(word.slice(0, -2));
    if (/es$/.test(word) && word.length > 4) add(word.slice(0, -2));
    if (/s$/.test(word) && word.length > 3) add(word.slice(0, -1));
    if (/ing$/.test(word) && word.length > 5) {
      add(word.slice(0, -3));
      add(word.slice(0, -3) + "e");
    }
    if (/ed$/.test(word) && word.length > 4) {
      add(word.slice(0, -2));
      add(word.slice(0, -1));
    }
    if (/ly$/.test(word) && word.length > 4) add(word.slice(0, -2));
    if (/er$/.test(word) && word.length > 4) add(word.slice(0, -2));
    if (/est$/.test(word) && word.length > 5) add(word.slice(0, -3));

    return result;
  }

  function contextFrom(node, term, maxLength = 260) {
    let element = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!element) return "";

    const block = element.closest(
      "p,h1,h2,h3,h4,h5,h6,blockquote,figcaption,li,td,th,dd,dt"
    ) || element;
    const text = norm(block.innerText || block.textContent);
    if (!text) return "";
    if (text.length <= maxLength) return text;

    const needle = selectionKey(term);
    const at = needle ? text.toLocaleLowerCase().indexOf(needle) : -1;
    let start = 0;
    let end = Math.min(text.length, maxLength);

    if (at >= 0) {
      start = Math.max(0, at - 90);
      end = Math.min(text.length, at + needle.length + 150);
      if (start > 0) {
        const space = text.indexOf(" ", start);
        if (space >= 0 && space < at) start = space + 1;
      }
      if (end < text.length) {
        const space = text.lastIndexOf(" ", end);
        if (space > at) end = space;
      }
    }

    return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function oneLine(value) {
    return norm(value).replace(/\|/g, "\\|");
  }

  function formatDate(value) {
    const date = new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("zh-CN", { hour12: false });
  }

  function markdown(words, exportedAt = Date.now()) {
    const list = Array.isArray(words) ? words : [];
    const lines = [
      "# 生词本",
      "",
      `共 ${list.length} 个生词 · 导出时间：${formatDate(exportedAt)}`,
      ""
    ];

    list.forEach((word, index) => {
      lines.push(`## ${index + 1}. ${oneLine(word.term) || "未命名"}`, "");
      if (word.phonetic) lines.push(`**音标：** /${oneLine(word.phonetic).replace(/^\/|\/$/g, "")}/`, "");
      if (word.pos) lines.push(`**词性：** ${oneLine(word.pos)}`, "");
      if (word.definition) lines.push(`**释义：** ${oneLine(word.definition)}`, "");
      if (word.note) lines.push(`**笔记 / 例句：** ${oneLine(word.note)}`, "");
      if (word.context) {
        lines.push("> 原文：");
        lines.push(`> ${oneLine(word.context)}`, "");
      }

      const source = safeHttpUrl(word.url);
      if (source) {
        const title = oneLine(word.title || source).replace(/[\[\]]/g, "\\$&");
        lines.push(`**来源：** [${title}](${source})`, "");
      }
      if (word.createdAt) lines.push(`**收录时间：** ${formatDate(word.createdAt)}`, "");
      lines.push("---", "");
    });

    return lines.join("\n");
  }

  function conceptMarkdown(concepts, exportedAt = Date.now()) {
    const list = Array.isArray(concepts) ? concepts : [];
    const lines = [
      "# 概念本",
      "",
      `共 ${list.length} 个概念 · 导出时间：${formatDate(exportedAt)}`,
      ""
    ];

    list.forEach((concept, index) => {
      lines.push(`## ${index + 1}. ${oneLine(concept.term) || "未命名概念"}`, "");
      if (concept.summary) {
        lines.push(`**一句话摘要：** ${oneLine(concept.summary)}`, "");
      }
      if (concept.explanation) {
        lines.push(String(concept.explanation).trim(), "");
      }
      if (concept.context) {
        lines.push("> 原文：");
        lines.push(`> ${oneLine(concept.context)}`, "");
      }

      const source = safeHttpUrl(concept.url);
      if (source) {
        const title = oneLine(concept.title || source).replace(/[\[\]]/g, "\\$&");
        lines.push(`**来源：** [${title}](${source})`, "");
      }
      if (concept.createdAt) {
        lines.push(`**收录时间：** ${formatDate(concept.createdAt)}`, "");
      }
      lines.push("---", "");
    });

    return lines.join("\n");
  }

  const api = {
    norm,
    clean,
    cleanSelection,
    isConceptTerm,
    isLookupTerm,
    termKey,
    selectionKey,
    stems,
    contextFrom,
    safeHttpUrl,
    formatDate,
    markdown,
    conceptMarkdown
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.XLExt = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
