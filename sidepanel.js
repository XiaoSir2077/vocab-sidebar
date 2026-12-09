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
    concepts: [],
    settings: { ...DEFAULT_SETTINGS },
    cache: {},
    current: null,
    conceptCurrent: null,
    queryId: 0,
    conceptQueryId: 0,
    suppressWordUntil: 0,
    handledNonces: new Set()
  };

  const el = {
    pageTitle: document.getElementById("pageTitle"),
    vocabView: document.getElementById("vocabView"),
    conceptView: document.getElementById("conceptView"),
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
    wordList: document.getElementById("wordList"),
    conceptForm: document.getElementById("conceptForm"),
    conceptInput: document.getElementById("conceptInput"),
    conceptLookupBtn: document.getElementById("conceptLookupBtn"),
    conceptKeyTip: document.getElementById("conceptKeyTip"),
    conceptGoSettings: document.getElementById("conceptGoSettings"),
    conceptStatus: document.getElementById("conceptStatus"),
    conceptResult: document.getElementById("conceptResultCard"),
    conceptResultTerm: document.getElementById("conceptResultTerm"),
    conceptSummaryInput: document.getElementById("conceptSummaryInput"),
    conceptExplanationInput: document.getElementById("conceptExplanationInput"),
    conceptContextWrap: document.getElementById("conceptContextWrap"),
    conceptContext: document.getElementById("conceptContext"),
    conceptSourceWrap: document.getElementById("conceptSourceWrap"),
    conceptSourceLink: document.getElementById("conceptSourceLink"),
    conceptSaveBtn: document.getElementById("conceptSaveBtn"),
    conceptSavedHint: document.getElementById("conceptSavedHint"),
    conceptExportBtn: document.getElementById("conceptExportBtn"),
    conceptEmptyState: document.getElementById("conceptEmptyState"),
    conceptList: document.getElementById("conceptList"),
    conceptDiagnoseBtn: document.getElementById("conceptDiagnoseBtn"),
    conceptDiagnosticStatus: document.getElementById("conceptDiagnosticStatus"),
    settingsDiagnoseBtn: document.getElementById("settingsDiagnoseBtn"),
    settingsDiagnosticStatus: document.getElementById("settingsDiagnosticStatus")
  };

  function setStatus(message, type) {
    el.status.textContent = message || "";
    el.status.className = `status${type ? ` ${type}` : ""}`;
    el.status.hidden = !message;
  }

  function setConceptStatus(message, type) {
    el.conceptStatus.textContent = message || "";
    el.conceptStatus.className = `status${type ? ` ${type}` : ""}`;
    el.conceptStatus.hidden = !message;
  }

  function updateConceptKeyTip() {
    const configured = Boolean(
      state.settings.aiKey && state.settings.aiBase && state.settings.aiModel
    );
    el.conceptKeyTip.hidden = configured;
  }

  function updateCountBadge() {
    const active = el.navButtons.find((button) => button.classList.contains("active"));
    const view = active ? active.dataset.view : "vocab";
    el.countBadge.hidden = view === "settings";
    el.countBadge.textContent = String(view === "concept" ? state.concepts.length : state.words.length);
  }

  function switchView(view) {
    const names = { vocab: "词汇", concept: "概念", settings: "设置" };
    if (!names[view]) view = "vocab";
    el.vocabView.hidden = view !== "vocab";
    el.conceptView.hidden = view !== "concept";
    el.settingsView.hidden = view !== "settings";
    el.pageTitle.textContent = names[view];
    el.navButtons.forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    updateCountBadge();
    updateConceptKeyTip();
    window.scrollTo(0, 0);

    if (view !== "settings") {
      try {
        Promise.resolve(chrome.storage.local.set({ lastQueryView: view })).catch(() => {});
      } catch {}
    }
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

  function sortedConcepts() {
    return [...state.concepts].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function updateConceptDuplicateHint() {
    if (!state.conceptCurrent) return;
    const key = XLExt.selectionKey(state.conceptCurrent.term);
    const existing = state.concepts.find((concept) => XLExt.selectionKey(concept.term) === key);
    el.conceptSaveBtn.textContent = existing ? "更新概念" : "保存概念";
    el.conceptSavedHint.textContent = existing && existing.createdAt
      ? `首次收录于 ${XLExt.formatDate(existing.createdAt)}`
      : "";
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

    updateCountBadge();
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

  function renderConcepts() {
    const concepts = sortedConcepts();
    const openIds = new Set();
    el.conceptList.querySelectorAll("details[open]").forEach((item) => {
      if (item.dataset.conceptId) openIds.add(item.dataset.conceptId);
    });

    updateCountBadge();
    el.conceptExportBtn.disabled = concepts.length === 0;
    el.conceptEmptyState.hidden = concepts.length > 0;
    el.conceptList.replaceChildren();

    concepts.forEach((concept) => {
      const item = makeElement("details", "word-item concept-item");
      item.dataset.conceptId = concept.id || concept.term;
      item.open = openIds.has(item.dataset.conceptId);

      const summary = makeElement("summary", "word-summary");
      const summaryMain = makeElement("span", "word-summary-main");
      const title = makeElement("span", "word-title");
      title.append(makeElement("span", "word-term", concept.term));
      summaryMain.append(title);
      summaryMain.append(makeElement(
        "span",
        "word-definition concept-summary",
        concept.summary || concept.explanation || "未填写解释"
      ));
      summary.append(summaryMain, makeElement("span", "word-chevron"));
      item.append(summary);

      const details = makeElement("div", "word-details");
      if (concept.explanation) {
        details.append(makeElement("p", "concept-explanation", concept.explanation));
      }
      if (concept.context) {
        details.append(makeElement("blockquote", "word-context", concept.context));
      }

      const meta = makeElement("div", "word-meta");
      const source = XLExt.safeHttpUrl(concept.url);
      if (source) {
        const link = makeElement("a", "", concept.title || "查看原文");
        link.href = source;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.title = concept.title || source;
        meta.append(link);
      }
      if (concept.createdAt) {
        meta.append(makeElement("time", "word-time", XLExt.formatDate(concept.createdAt)));
      }
      if (meta.childNodes.length) details.append(meta);

      const actions = makeElement("div", "word-actions concept-actions");
      const edit = makeElement("button", "edit-button", "编辑");
      edit.type = "button";
      edit.setAttribute("aria-label", `编辑 ${concept.term}`);
      edit.addEventListener("click", () => loadConceptForEdit(concept));

      const remove = makeElement("button", "delete-button", "删除");
      remove.type = "button";
      remove.setAttribute("aria-label", `删除 ${concept.term}`);
      remove.addEventListener("click", async () => {
        if (!window.confirm(`删除概念“${concept.term}”？`)) return;
        state.concepts = state.concepts.filter((candidate) => candidate.id !== concept.id);
        try {
          await chrome.storage.local.set({ concepts: state.concepts });
          renderConcepts();
          updateConceptDuplicateHint();
        } catch (error) {
          console.error(error);
          setConceptStatus("删除失败，请重试。", "error");
        }
      });
      actions.append(edit, remove);
      details.append(actions);

      item.append(details);
      el.conceptList.append(item);
    });

    updateConceptDuplicateHint();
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

  function aiHttpError(status) {
    if (status === 401 || status === 403) return "AI Key 无效或没有权限，请检查设置";
    if (status === 402) return "AI 账户余额或额度不足，请检查服务商账单";
    if (status === 429) return "AI 请求过于频繁或额度已用尽，请稍后重试";
    if (status === 404) return "AI 接口地址或模型不存在，请检查高级设置";
    return `AI 接口返回 ${status}`;
  }

  async function requestAi(system, user, maxTokens) {
    const { aiBase, aiModel, aiKey } = state.settings;
    if (!aiBase || !aiModel || !aiKey) throw new Error("请先在设置中填写 AI Key");

    let response;
    try {
      response = await fetchWithTimeout(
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
            max_tokens: maxTokens,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: system },
              { role: "user", content: user }
            ]
          })
        },
        20000
      );
    } catch (error) {
      if (error.message === "请求超时") throw new Error("AI 请求超时，请重试");
      throw new Error("无法连接 AI 接口，请检查网络或接口地址");
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.warn("AI request failed:", response.status, detail.slice(0, 300));
      throw new Error(aiHttpError(response.status));
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("AI 返回了无法解析的数据");
    }

    const content = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";
    let parsed;
    try {
      parsed = parseAiContent(content);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object") throw new Error("AI 返回格式异常，请重试");
    return parsed;
  }

  async function lookupAi(term, context) {
    const { aiBase, aiModel, aiKey } = state.settings;
    if (!aiBase || !aiModel || !aiKey) return null;

    const parsed = await requestAi(
      "你是英语阅读助手。只返回 JSON，不要 Markdown。字段为 term、pos、def、note；def 是不超过 28 字的中文释义，note 是可选的一个搭配、例句或易混点，不超过 80 字。",
      `解释词语“${term}”在以下原文中的意思。\n原文：${context || "（无上下文）"}\n返回：{"term":"${term}","pos":"n.","def":"中文释义","note":"简短用法"}`,
      350
    );
    if (!parsed.def) throw new Error("AI 返回格式异常");

    return {
      pos: String(parsed.pos || "").slice(0, 30),
      definition: String(parsed.def || "").trim(),
      note: String(parsed.note || "").trim()
    };
  }

  async function explainConcept(term, context) {
    const parsed = await requestAi(
      "你是中文概念解释助手。用户会划词查询任意术语、缩写或短语。请结合原文语境解释，优先回答“是什么”，再补充必要背景、使用场景或易混点；不确定时明确说明，不要编造。只返回 JSON，不要 Markdown，字段为 summary、explanation。summary 是不超过 80 字的一句话摘要；explanation 是不超过 500 字的通俗解释，使用纯文本。",
      `请解释选中的内容“${term}”。\n原文上下文（可能为空）：${context || "（无上下文）"}\n返回：{"summary":"一句话摘要","explanation":"详细解释"}`,
      900
    );

    const explanation = String(parsed.explanation || "").trim().slice(0, 500);
    if (!explanation) throw new Error("AI 返回格式异常，请重试");
    const summary = String(parsed.summary || "").trim().slice(0, 120) || explanation.slice(0, 80);
    return { summary, explanation };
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
    state.conceptQueryId += 1;
    el.conceptLookupBtn.disabled = false;
    el.conceptLookupBtn.textContent = "解释";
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

  function fillConceptSource(current) {
    el.conceptContextWrap.hidden = !current.context;
    el.conceptContext.textContent = current.context || "";

    const source = XLExt.safeHttpUrl(current.url);
    el.conceptSourceWrap.hidden = !source;
    if (source) {
      el.conceptSourceLink.href = source;
      el.conceptSourceLink.textContent = current.title || source;
      el.conceptSourceLink.title = source;
    }
  }

  async function startConcept(payload) {
    const input = typeof payload === "string" ? { term: payload } : (payload || {});
    const term = XLExt.cleanSelection(input.term);
    if (!XLExt.isConceptTerm(term)) {
      switchView("concept");
      setConceptStatus("请输入或选择 1–80 个字符的有效内容。", "error");
      return;
    }

    switchView("concept");
    state.queryId += 1;
    el.lookupBtn.disabled = false;
    el.lookupBtn.textContent = "查询";
    state.suppressWordUntil = Date.now() + 2000;
    const queryId = ++state.conceptQueryId;
    const current = {
      term,
      context: XLExt.norm(input.context).slice(0, 600),
      title: XLExt.norm(input.title).slice(0, 300),
      url: XLExt.safeHttpUrl(input.url)
    };
    state.conceptCurrent = current;
    el.conceptInput.value = term;
    el.conceptResult.hidden = false;
    el.conceptResultTerm.textContent = term;
    el.conceptSummaryInput.value = "";
    el.conceptExplanationInput.value = "";
    el.conceptSaveBtn.disabled = true;
    el.conceptSavedHint.textContent = "";
    fillConceptSource(current);
    updateConceptDuplicateHint();

    const configured = Boolean(
      state.settings.aiKey && state.settings.aiBase && state.settings.aiModel
    );
    if (!configured) {
      el.conceptSaveBtn.disabled = false;
      el.conceptLookupBtn.disabled = false;
      el.conceptLookupBtn.textContent = "解释";
      setConceptStatus("先在设置中保存 AI Key，再点击“解释”；也可以手动填写并保存。当前选区和原文会保留。", "warning");
      return;
    }

    el.conceptLookupBtn.disabled = true;
    el.conceptLookupBtn.textContent = "解释中";
    setConceptStatus("正在结合原文解释…");

    try {
      const result = await explainConcept(term, current.context);
      if (queryId !== state.conceptQueryId) return;
      el.conceptSummaryInput.value = result.summary;
      el.conceptExplanationInput.value = result.explanation;
      el.conceptSaveBtn.disabled = false;
      setConceptStatus("");
      updateConceptDuplicateHint();
    } catch (error) {
      if (queryId !== state.conceptQueryId) return;
      console.warn("Concept explanation failed:", error);
      el.conceptSaveBtn.disabled = false;
      setConceptStatus(`${error.message || "概念解释失败"}。请重试、检查 AI 设置，或手动填写后保存。`, "error");
    } finally {
      if (queryId === state.conceptQueryId) {
        el.conceptLookupBtn.disabled = false;
        el.conceptLookupBtn.textContent = "解释";
      }
    }
  }

  function loadConceptForEdit(concept) {
    state.conceptQueryId += 1;
    state.conceptCurrent = {
      term: concept.term,
      context: concept.context || "",
      title: concept.title || "",
      url: concept.url || ""
    };
    switchView("concept");
    el.conceptInput.value = concept.term;
    el.conceptResult.hidden = false;
    el.conceptResultTerm.textContent = concept.term;
    el.conceptSummaryInput.value = concept.summary || "";
    el.conceptExplanationInput.value = concept.explanation || "";
    el.conceptSaveBtn.disabled = false;
    el.conceptLookupBtn.disabled = false;
    el.conceptLookupBtn.textContent = "解释";
    fillConceptSource(state.conceptCurrent);
    setConceptStatus("");
    updateConceptDuplicateHint();
    el.conceptResult.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function saveCurrentConcept() {
    if (!state.conceptCurrent) return;
    const term = XLExt.cleanSelection(state.conceptCurrent.term);
    if (!XLExt.isConceptTerm(term)) return;

    const summary = el.conceptSummaryInput.value.trim();
    const explanation = el.conceptExplanationInput.value.trim();
    if (!summary && !explanation) {
      setConceptStatus("摘要和解释不能都为空。", "error");
      return;
    }

    const key = XLExt.selectionKey(term);
    const index = state.concepts.findIndex((concept) => XLExt.selectionKey(concept.term) === key);
    const now = Date.now();
    const previous = index >= 0 ? state.concepts[index] : null;
    const entry = {
      id: previous ? previous.id : `${now}-${Math.random().toString(36).slice(2, 8)}`,
      term,
      summary: summary.slice(0, 120),
      explanation: explanation.slice(0, 800),
      context: state.conceptCurrent.context,
      title: state.conceptCurrent.title,
      url: state.conceptCurrent.url,
      createdAt: previous ? previous.createdAt : now,
      updatedAt: now
    };

    if (index >= 0) state.concepts[index] = entry;
    else state.concepts.unshift(entry);

    try {
      await chrome.storage.local.set({ concepts: state.concepts });
      renderConcepts();
      el.conceptSavedHint.textContent = previous ? "已更新" : "已保存";
    } catch (error) {
      console.error(error);
      setConceptStatus("保存失败，请检查浏览器存储空间。", "error");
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

  function downloadMarkdown(content, prefix) {
    const blob = new Blob(["\uFEFF", content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const date = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    const filename = `${prefix}-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.md`;

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportMarkdown() {
    if (!state.words.length) return;
    downloadMarkdown(XLExt.markdown(sortedWords()), "生词本");
  }

  function exportConceptMarkdown() {
    if (!state.concepts.length) return;
    downloadMarkdown(XLExt.conceptMarkdown(sortedConcepts()), "概念本");
  }

  function consumePending(pending) {
    if (!pending || !pending.nonce || state.handledNonces.has(pending.nonce)) return;
    state.handledNonces.add(pending.nonce);
    chrome.storage.session.remove("pendingLookup").catch(() => {});
    if (pending.kind === "concept") startConcept(pending);
    else startLookup(pending);
  }

  function requestDiagnostic() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "GET_DIAGNOSTICS" }, (response) => {
          const error = chrome.runtime.lastError;
          if (error) {
            resolve({ ok: false, message: "无法连接扩展后台，请重新加载扩展后再试。" });
          } else {
            resolve(response || { ok: false, message: "诊断没有返回结果，请刷新网页后再试。" });
          }
        });
      } catch {
        resolve({ ok: false, message: "扩展连接已失效，请重新加载扩展后再试。" });
      }
    });
  }

  async function runDiagnostic(button, status) {
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "检查中…";
    status.hidden = false;
    status.className = "diagnostic-status";
    status.textContent = "正在检查当前标签页…";

    const result = await requestDiagnostic();
    status.textContent = result.message || "诊断完成。";
    status.className = `diagnostic-status ${result.code === "ok" ? "ok" : "warning"}`;
    button.disabled = false;
    button.textContent = originalText;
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

    el.conceptForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const raw = el.conceptInput.value;
      const current = state.conceptCurrent;
      const useCurrentContext = current &&
        XLExt.selectionKey(raw) === XLExt.selectionKey(current.term);
      startConcept(useCurrentContext ? current : raw);
    });
    el.conceptSaveBtn.addEventListener("click", saveCurrentConcept);
    el.conceptExportBtn.addEventListener("click", exportConceptMarkdown);
    el.conceptGoSettings.addEventListener("click", () => switchView("settings"));
    el.conceptDiagnoseBtn.addEventListener("click", () => {
      runDiagnostic(el.conceptDiagnoseBtn, el.conceptDiagnosticStatus);
    });
    el.settingsDiagnoseBtn.addEventListener("click", () => {
      runDiagnostic(el.settingsDiagnoseBtn, el.settingsDiagnosticStatus);
    });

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
        updateConceptKeyTip();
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
        if (changes.concepts && Array.isArray(changes.concepts.newValue)) {
          state.concepts = changes.concepts.newValue;
          renderConcepts();
        }
        if (changes.settings && changes.settings.newValue) {
          state.settings = normalizeSettings(changes.settings.newValue);
          fillSettings();
          updateConceptKeyTip();
        }
      }
      if (areaName === "session" && changes.pendingLookup) {
        consumePending(changes.pendingLookup.newValue);
      }
    });

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || message.type !== "AUTO_LOOKUP") return;
      if (message.payload && message.payload.kind === "concept") {
        startConcept(message.payload);
      } else if (Date.now() >= state.suppressWordUntil) {
        startLookup(message.payload || {});
      }
      sendResponse({ handled: true });
    });
  }

  async function init() {
    try {
      const data = await chrome.storage.local.get({
        words: [],
        concepts: [],
        settings: {},
        lookupCache: {},
        lastQueryView: "vocab"
      });
      state.words = Array.isArray(data.words) ? data.words : [];
      state.concepts = Array.isArray(data.concepts) ? data.concepts : [];
      state.settings = normalizeSettings(data.settings);
      state.cache = data.lookupCache && typeof data.lookupCache === "object"
        ? data.lookupCache
        : {};
      fillSettings();
      renderWords();
      renderConcepts();
      switchView(data.lastQueryView === "concept" ? "concept" : "vocab");
      bindEvents();

      const session = await chrome.storage.session.get("pendingLookup");
      consumePending(session.pendingLookup);
    } catch (error) {
      console.error(error);
      setStatus("扩展存储不可用，请重新加载扩展。", "error");
    }
  }

  init();
})();
