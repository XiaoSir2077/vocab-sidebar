/* global chrome, XLExt */
(function () {
  "use strict";

  const DEFAULT_SETTINGS = {
    aiBase: "https://api.deepseek.com",
    aiModel: "deepseek-chat",
    aiKey: ""
  };
  const POS_SHORT = {
    noun: "n.",
    verb: "v.",
    adjective: "adj.",
    adverb: "adv.",
    pronoun: "pron.",
    preposition: "prep.",
    conjunction: "conj.",
    interjection: "int.",
    determiner: "det.",
    modal: "modal v."
  };

  const state = {
    words: [],
    settings: { ...DEFAULT_SETTINGS },
    cache: {},
    current: null,
    queryId: 0,
    handledNonces: new Set()
  };

  const el = {
    pageTitle: document.getElementById("pageTitle"),
    vocabView: document.getElementById("vocabView"),
    settingsView: document.getElementById("settingsView"),
    navButtons: [...document.querySelectorAll(".nav-button")],
    form: document.getElementById("lookupForm"),
    termInput: document.getElementById("termInput"),
    lookupBtn: document.getElementById("lookupBtn"),
    status: document.getElementById("status"),
    result: document.getElementById("resultCard"),
    resultTerm: document.getElementById("resultTerm"),
    phonetic: document.getElementById("phonetic"),
    posInput: document.getElementById("posInput"),
    definitionInput: document.getElementById("definitionInput"),
    noteInput: document.getElementById("noteInput"),
    englishWrap: document.getElementById("englishWrap"),
    englishList: document.getElementById("englishList"),
    contextWrap: document.getElementById("contextWrap"),
    context: document.getElementById("context"),
    sourceWrap: document.getElementById("sourceWrap"),
    sourceLink: document.getElementById("sourceLink"),
    saveBtn: document.getElementById("saveBtn"),
    savedHint: document.getElementById("savedHint"),
    settingsForm: document.getElementById("settingsForm"),
    aiBase: document.getElementById("aiBase"),
    aiModel: document.getElementById("aiModel"),
    aiKey: document.getElementById("aiKey"),
    settingsStatus: document.getElementById("settingsStatus"),
    countBadge: document.getElementById("countBadge"),
    exportBtn: document.getElementById("exportBtn"),
    emptyState: document.getElementById("emptyState"),
    wordList: document.getElementById("wordList")
  };

  function setStatus(message, type) {
    el.status.textContent = message || "";
    el.status.className = `status${type ? ` ${type}` : ""}`;
    el.status.hidden = !message;
  }

  function switchView(view) {
    const showSettings = view === "settings";
    el.vocabView.hidden = showSettings;
    el.settingsView.hidden = !showSettings;
    el.pageTitle.textContent = showSettings ? "设置" : "词汇";
    el.countBadge.hidden = showSettings;
    el.navButtons.forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    window.scrollTo(0, 0);
  }

  function normalizeSettings(value) {
    const settings = value && typeof value === "object" ? value : {};
    return {
      aiBase: String(settings.aiBase || DEFAULT_SETTINGS.aiBase).trim(),
      aiModel: String(settings.aiModel || DEFAULT_SETTINGS.aiModel).trim(),
      aiKey: String(settings.aiKey || "").trim()
    };
  }

  function fillSettings() {
    el.aiBase.value = state.settings.aiBase;
    el.aiModel.value = state.settings.aiModel;
    el.aiKey.value = state.settings.aiKey;
  }

  function sortedWords() {
    return [...state.words].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function updateDuplicateHint() {
    if (!state.current) return;
    const key = XLExt.termKey(state.current.term);
    const existing = state.words.find((word) => XLExt.termKey(word.term) === key);
    el.saveBtn.textContent = existing ? "更新生词" : "保存生词";
    el.savedHint.textContent = existing && existing.createdAt
      ? `首次收录于 ${XLExt.formatDate(existing.createdAt)}`
      : "";
  }

  function makeElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderWords() {
    const words = sortedWords();
    const openIds = new Set();
    el.wordList.querySelectorAll("details[open]").forEach((item) => {
      if (item.dataset.wordId) openIds.add(item.dataset.wordId);
    });

    el.countBadge.textContent = String(words.length);
    el.exportBtn.disabled = words.length === 0;
    el.emptyState.hidden = words.length > 0;
    el.wordList.replaceChildren();

    words.forEach((word) => {
      const item = makeElement("details", "word-item");
      item.dataset.wordId = word.id || word.term;
      item.open = openIds.has(item.dataset.wordId);

      const summary = makeElement("summary", "word-summary");
      const summaryMain = makeElement("span", "word-summary-main");
      const title = makeElement("span", "word-title");
      title.append(makeElement("span", "word-term", word.term));
      if (word.pos) title.append(makeElement("span", "word-pos", word.pos));
      summaryMain.append(title);
      summaryMain.append(makeElement(
        "span",
        "word-definition",
        word.definition || "未填写释义"
      ));
      summary.append(summaryMain, makeElement("span", "word-chevron"));
      item.append(summary);

      const details = makeElement("div", "word-details");
      if (word.note) details.append(makeElement("p", "word-note", word.note));
      if (word.context) {
        details.append(makeElement("blockquote", "word-context", word.context));
      }

      const meta = makeElement("div", "word-meta");
      const source = XLExt.safeHttpUrl(word.url);
      if (source) {
        const link = makeElement("a", "", word.title || "查看原文");
        link.href = source;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.title = word.title || source;
        meta.append(link);
      }
      if (word.createdAt) {
        meta.append(makeElement("time", "word-time", XLExt.formatDate(word.createdAt)));
      }
      if (meta.childNodes.length) details.append(meta);

      const actions = makeElement("div", "word-actions");
      const remove = makeElement("button", "delete-button", "删除");
      remove.type = "button";
      remove.setAttribute("aria-label", `删除 ${word.term}`);
      remove.addEventListener("click", async () => {
        if (!window.confirm(`删除“${word.term}”？`)) return;
        state.words = state.words.filter((candidate) => candidate.id !== word.id);
        try {
          await chrome.storage.local.set({ words: state.words });
          renderWords();
          updateDuplicateHint();
        } catch (error) {
          console.error(error);
          setStatus("删除失败，请重试。", "error");
        }
      });
      actions.append(remove);
      details.append(actions);

      item.append(details);
      el.wordList.append(item);
    });

    updateDuplicateHint();
  }

  function parseDictionary(data) {
    const entries = Array.isArray(data) ? data : [];
    let phonetic = "";
    for (const entry of entries) {
      phonetic = phonetic || entry.phonetic ||
        (entry.phonetics || []).map((item) => item.text).find(Boolean) || "";
    }

    for (const entry of entries) {
      for (const meaning of entry.meanings || []) {
        const definitions = meaning.definitions || [];
        const first = definitions.find((item) => item.definition);
        if (!first) continue;
        return {
          phonetic,
          pos: POS_SHORT[meaning.partOfSpeech] || meaning.partOfSpeech || "",
          definition: first.definition,
          example: definitions.map((item) => item.example).find(Boolean) || "",
          english: definitions.slice(0, 3).map((item) => item.definition).filter(Boolean)
        };
      }
    }
    return null;
  }

  async function fetchWithTimeout(url, options, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (error.name === "AbortError") throw new Error("请求超时");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function persistCache() {
    const entries = Object.entries(state.cache);
    if (entries.length > 200) {
      entries.sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
      state.cache = Object.fromEntries(entries.slice(0, 200));
    }
    chrome.storage.local.set({ lookupCache: state.cache }).catch(() => {});
  }

  async function lookupDictionary(term) {
    if (/\s/.test(term)) return null;

    for (const candidate of XLExt.stems(term)) {
      const cached = state.cache[candidate];
      if (cached && Date.now() - (cached.at || 0) < 30 * 24 * 60 * 60 * 1000) {
        if (cached.data) return cached.data;
        continue;
      }

      let response;
      try {
        response = await fetchWithTimeout(
          `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(candidate)}`,
          { headers: { accept: "application/json" } },
          10000
        );
      } catch (error) {
        throw new Error(`词典请求失败：${error.message}`);
      }

      if (response.status === 404) {
        state.cache[candidate] = { at: Date.now(), data: null };
        persistCache();
        continue;
      }
      if (!response.ok) throw new Error(`词典服务返回 ${response.status}`);

      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error("词典返回了无法解析的数据");
      }

      const parsed = parseDictionary(data);
      state.cache[candidate] = { at: Date.now(), data: parsed };
      persistCache();
      if (parsed) return parsed;
    }
    return null;
  }

  function parseAiContent(content) {
    const text = String(content || "").trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    try {
      return JSON.parse(text);
    } catch {
      const match = text.match(/\{[\s\S]*\}/);
      return match ? JSON.parse(match[0]) : null;
    }
  }

  async function lookupAi(term, context) {
    const { aiBase, aiModel, aiKey } = state.settings;
    if (!aiBase || !aiModel || !aiKey) return null;

    const response = await fetchWithTimeout(
      `${aiBase.replace(/\/+$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aiKey}`
        },
        body: JSON.stringify({
          model: aiModel,
          temperature: 0.2,
          max_tokens: 350,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content: "你是英语阅读助手。只返回 JSON，不要 Markdown。字段为 term、pos、def、note；def 是不超过 28 字的中文释义，note 是可选的一个搭配、例句或易混点，不超过 80 字。"
            },
            {
              role: "user",
              content: `解释词语“${term}”在以下原文中的意思。\n原文：${context || "（无上下文）"}\n返回：{"term":"${term}","pos":"n.","def":"中文释义","note":"简短用法"}`
            }
          ]
        })
      },
      20000
    );

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.warn("AI request failed:", response.status, detail.slice(0, 300));
      throw new Error(`AI 接口返回 ${response.status}`);
    }

    const data = await response.json();
    const content = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";
    const parsed = parseAiContent(content);
    if (!parsed || !parsed.def) throw new Error("AI 返回格式异常");

    return {
      pos: String(parsed.pos || "").slice(0, 30),
      definition: String(parsed.def || "").trim(),
      note: String(parsed.note || "").trim()
    };
  }

  function renderResult(dict, ai) {
    const current = state.current;
    if (!current) return;

    el.result.hidden = false;
    el.resultTerm.textContent = current.term;
    el.phonetic.hidden = !(dict && dict.phonetic);
    el.phonetic.textContent = dict && dict.phonetic
      ? `/${String(dict.phonetic).replace(/^\/|\/$/g, "")}/`
      : "";
    el.posInput.value = (ai && ai.pos) || (dict && dict.pos) || "";
    el.definitionInput.value = (ai && ai.definition) || (dict && dict.definition) || "";
    el.noteInput.value = (ai && ai.note) || (dict && dict.example) || "";

    el.englishList.replaceChildren();
    const english = dict && dict.english ? dict.english : [];
    el.englishWrap.hidden = english.length === 0;
    english.forEach((definition) => {
      el.englishList.append(makeElement("p", "", definition));
    });

    el.contextWrap.hidden = !current.context;
    el.context.textContent = current.context || "";

    const source = XLExt.safeHttpUrl(current.url);
    el.sourceWrap.hidden = !source;
    if (source) {
      el.sourceLink.href = source;
      el.sourceLink.textContent = current.title || source;
      el.sourceLink.title = source;
    }

    el.saveBtn.disabled = false;
    updateDuplicateHint();
  }

  async function startLookup(payload) {
    const input = typeof payload === "string" ? { term: payload } : (payload || {});
    const term = XLExt.clean(input.term);
    if (!XLExt.isLookupTerm(term)) {
      setStatus("请选择或输入 1–8 个英文单词。", "error");
      return;
    }

    switchView("vocab");
    const queryId = ++state.queryId;
    state.current = {
      term,
      context: XLExt.norm(input.context).slice(0, 600),
      title: XLExt.norm(input.title).slice(0, 300),
      url: XLExt.safeHttpUrl(input.url)
    };

    el.termInput.value = term;
    el.result.hidden = false;
    el.resultTerm.textContent = term;
    el.phonetic.hidden = true;
    el.posInput.value = "";
    el.definitionInput.value = "";
    el.noteInput.value = "";
    el.englishWrap.hidden = true;
    el.contextWrap.hidden = true;
    el.sourceWrap.hidden = true;
    el.saveBtn.disabled = true;
    el.savedHint.textContent = "";
    el.lookupBtn.disabled = true;
    el.lookupBtn.textContent = "查询中";
    setStatus("正在查询…");

    const tasks = [lookupDictionary(term)];
    const aiConfigured = Boolean(
      state.settings.aiKey && state.settings.aiBase && state.settings.aiModel
    );
    if (aiConfigured) tasks.push(lookupAi(term, state.current.context));

    const results = await Promise.allSettled(tasks);
    if (queryId !== state.queryId) return;

    const dict = results[0].status === "fulfilled" ? results[0].value : null;
    const ai = aiConfigured && results[1] && results[1].status === "fulfilled"
      ? results[1].value
      : null;
    const failures = results.filter((result) => result.status === "rejected");

    if (results[0].status === "rejected") {
      console.warn("Dictionary lookup failed:", results[0].reason);
    }

    renderResult(dict, ai);
    el.lookupBtn.disabled = false;
    el.lookupBtn.textContent = "查询";

    if (!dict && !ai) {
      const reason = failures[0] && failures[0].reason && failures[0].reason.message;
      setStatus(
        `${reason ? `${reason}。` : "词典未收录。"}可手动填写释义后保存。`,
        failures.length ? "error" : "warning"
      );
    } else if (failures.length) {
      setStatus("已显示可用结果；另一个查询来源暂时不可用。", "warning");
    } else {
      setStatus("");
    }
  }

  async function saveCurrentWord() {
    if (!state.current) return;
    const term = XLExt.clean(state.current.term);
    if (!term) return;

    const key = XLExt.termKey(term);
    const index = state.words.findIndex((word) => XLExt.termKey(word.term) === key);
    const now = Date.now();
    const previous = index >= 0 ? state.words[index] : null;
    const entry = {
      id: previous ? previous.id : `${now}-${Math.random().toString(36).slice(2, 8)}`,
      term,
      phonetic: el.phonetic.hidden ? "" : el.phonetic.textContent.replace(/^\/|\/$/g, ""),
      pos: el.posInput.value.trim(),
      definition: el.definitionInput.value.trim(),
      note: el.noteInput.value.trim(),
      context: state.current.context,
      title: state.current.title,
      url: state.current.url,
      createdAt: previous ? previous.createdAt : now,
      updatedAt: now
    };

    if (index >= 0) state.words[index] = entry;
    else state.words.unshift(entry);

    try {
      await chrome.storage.local.set({ words: state.words });
      el.savedHint.textContent = previous ? "已更新" : "已保存";
      renderWords();
    } catch (error) {
      console.error(error);
      setStatus("保存失败，请检查浏览器存储空间。", "error");
    }
  }

  function exportMarkdown() {
    if (!state.words.length) return;
    const content = XLExt.markdown(sortedWords());
    const blob = new Blob(["\uFEFF", content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const date = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    const filename = `生词本-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.md`;

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function consumePending(pending) {
    if (!pending || !pending.nonce || state.handledNonces.has(pending.nonce)) return;
    state.handledNonces.add(pending.nonce);
    chrome.storage.session.remove("pendingLookup").catch(() => {});
    startLookup(pending);
  }

  function bindEvents() {
    el.navButtons.forEach((button) => {
      button.addEventListener("click", () => switchView(button.dataset.view));
    });

    el.form.addEventListener("submit", (event) => {
      event.preventDefault();
      startLookup(el.termInput.value);
    });
    el.saveBtn.addEventListener("click", saveCurrentWord);
    el.exportBtn.addEventListener("click", exportMarkdown);

    el.settingsForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      state.settings = normalizeSettings({
        aiBase: el.aiBase.value,
        aiModel: el.aiModel.value,
        aiKey: el.aiKey.value
      });
      try {
        await chrome.storage.local.set({ settings: state.settings });
        el.settingsStatus.textContent = "已保存";
        setTimeout(() => { el.settingsStatus.textContent = ""; }, 1800);
      } catch {
        el.settingsStatus.textContent = "保存失败";
      }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local") {
        if (changes.words && Array.isArray(changes.words.newValue)) {
          state.words = changes.words.newValue;
          renderWords();
        }
        if (changes.settings && changes.settings.newValue) {
          state.settings = normalizeSettings(changes.settings.newValue);
          fillSettings();
        }
      }
      if (areaName === "session" && changes.pendingLookup) {
        consumePending(changes.pendingLookup.newValue);
      }
    });

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || message.type !== "AUTO_LOOKUP") return;
      startLookup(message.payload || {});
      sendResponse({ handled: true });
    });
  }

  async function init() {
    bindEvents();
    try {
      const data = await chrome.storage.local.get({
        words: [],
        settings: {},
        lookupCache: {}
      });
      state.words = Array.isArray(data.words) ? data.words : [];
      state.settings = normalizeSettings(data.settings);
      state.cache = data.lookupCache && typeof data.lookupCache === "object"
        ? data.lookupCache
        : {};
      fillSettings();
      renderWords();

      const session = await chrome.storage.session.get("pendingLookup");
      consumePending(session.pendingLookup);
    } catch (error) {
      console.error(error);
      setStatus("扩展存储不可用，请重新加载扩展。", "error");
    }
  }

  init();
})();
