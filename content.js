/* global chrome, XLExt */
(function () {
  "use strict";

  // 扩展重新加载或重复注入时，先移除旧监听和旧按钮，避免两套 UI 同时工作。
  if (typeof globalThis.__xlLookupContentCleanup === "function") {
    try {
      globalThis.__xlLookupContentCleanup();
    } catch {
      // 忽略已经失效的旧 content script。
    }
  }
  document.querySelectorAll("[data-xl-lookup]").forEach((node) => node.remove());

  let host = null;
  let toolbar = null;
  let queryButton = null;
  let conceptButton = null;
  let toast = null;
  let currentPayload = null;
  let hintTimer = null;
  let selectionTimer = null;
  let lastAutoSignature = "";
  let lastAutoAt = 0;

  const activity = {
    mouseUpAt: 0,
    keyUpAt: 0,
    selectionChangeAt: 0,
    lastMessageError: "",
    lastMessageErrorAt: 0
  };

  function makePayload(raw, context) {
    const term = XLExt.cleanSelection(raw);
    if (!XLExt.isConceptTerm(term)) return null;
    return {
      term,
      canLookup: XLExt.isLookupTerm(raw),
      context,
      title: document.title,
      url: location.href
    };
  }

  function selectedInput() {
    const active = document.activeElement;
    const isInput = active && active.tagName === "INPUT" &&
      /^(text|search|email|url|tel|password)$/i.test(active.type || "text");
    if (!isInput && !(active && active.tagName === "TEXTAREA")) return null;

    const start = active.selectionStart;
    const end = active.selectionEnd;
    if (start == null || end == null || end <= start) return null;

    const value = active.value || "";
    return makePayload(
      value.slice(start, end),
      value.slice(Math.max(0, start - 100), Math.min(value.length, end + 160))
    );
  }

  function selectedPageText() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

    const range = selection.getRangeAt(0);
    const payload = makePayload(
      selection.toString(),
      XLExt.contextFrom(range.commonAncestorContainer, selection.toString())
    );
    return payload;
  }

  function getPayload() {
    return selectedInput() || selectedPageText();
  }

  function asLookupPayload(payload, kind) {
    const result = { ...payload, kind };
    if (kind === "word") result.term = XLExt.clean(payload.term);
    delete result.canLookup;
    return result;
  }

  function rememberMessageError(error) {
    activity.lastMessageError = String(error && error.message || error || "消息连接失败").slice(0, 180);
    activity.lastMessageErrorAt = Date.now();
  }

  function notify(message) {
    ensureUi();
    clearTimeout(hintTimer);
    if (toolbar) toolbar.style.display = "none";
    currentPayload = null;
    toast.textContent = message;
    toast.style.display = "block";
    hintTimer = setTimeout(() => {
      toast.style.display = "none";
    }, 4200);
  }

  function ensureUi() {
    if (host && toolbar && toast) return;

    host = document.createElement("div");
    host.setAttribute("data-xl-lookup", "");
    host.style.cssText = [
      "all:initial",
      "position:fixed",
      "inset:0",
      "z-index:2147483647",
      "pointer-events:none"
    ].join(";");

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .toolbar {
        position: fixed;
        display: none;
        gap: 4px;
        padding: 3px;
        border: 1px solid rgba(22, 119, 255, .16);
        border-radius: 10px;
        background: rgba(255, 255, 255, .98);
        box-shadow: 0 4px 16px rgba(25, 42, 70, .16);
        pointer-events: auto;
      }
      button {
        border: 0;
        border-radius: 7px;
        padding: 6px 10px;
        font: 600 12px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
        cursor: pointer;
        white-space: nowrap;
      }
      .query { background: #1677ff; color: #fff; }
      .query:hover { background: #0958d9; }
      .concept { background: #eef5ff; color: #0958d9; }
      .concept:hover { background: #dceaff; }
      button:active { transform: translateY(1px); }
      .toast {
        position: fixed;
        left: 50%;
        top: 14px;
        display: none;
        max-width: calc(100vw - 24px);
        transform: translateX(-50%);
        border-radius: 9px;
        padding: 9px 13px;
        background: rgba(23, 32, 51, .95);
        color: #fff;
        font: 500 12px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
        box-shadow: 0 5px 20px rgba(0, 0, 0, .2);
        pointer-events: none;
      }
    `;

    toolbar = document.createElement("div");
    toolbar.className = "toolbar";
    queryButton = document.createElement("button");
    queryButton.type = "button";
    queryButton.className = "query";
    queryButton.textContent = "查词";
    conceptButton = document.createElement("button");
    conceptButton.type = "button";
    conceptButton.className = "concept";
    conceptButton.textContent = "解释";

    [queryButton, conceptButton].forEach((button) => {
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      button.addEventListener("mouseup", (event) => event.stopPropagation());
    });

    queryButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendOpenLookup("word");
    });
    conceptButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      // 阻止延迟的自动查词与概念查询同时进入侧栏。
      clearTimeout(selectionTimer);
      selectionTimer = null;
      sendOpenLookup("concept");
    });

    toolbar.append(queryButton, conceptButton);
    toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    shadow.append(style, toolbar, toast);
    (document.documentElement || document.body).append(host);
  }

  function sendOpenLookup(kind) {
    const payload = currentPayload;
    hide();
    if (!payload) return;

    let message;
    try {
      message = { type: "OPEN_LOOKUP", payload: asLookupPayload(payload, kind) };
    } catch {
      notify("选区内容无法读取，请重新选择或使用右键菜单。");
      return;
    }

    try {
      chrome.runtime.sendMessage(message, (response) => {
        const error = chrome.runtime.lastError;
        if (error) {
          rememberMessageError(error);
          notify("扩展连接已更新，请刷新网页后重试，或使用右键菜单。");
          return;
        }
        if (!response || !response.ok) {
          notify("查询未发送，请刷新网页或使用右键菜单。");
        } else if (response.opened === false) {
          notify("已记录；若侧栏未打开，请点扩展图标。");
        }
      });
    } catch (error) {
      rememberMessageError(error);
      notify("扩展连接已更新，请刷新网页后重试，或使用右键菜单。");
    }
  }

  function hide() {
    clearTimeout(selectionTimer);
    selectionTimer = null;
    currentPayload = null;
    if (toolbar) toolbar.style.display = "none";
  }

  function show(payload) {
    if (!payload) {
      hide();
      return;
    }

    clearTimeout(hintTimer);
    if (toast) toast.style.display = "none";
    ensureUi();
    currentPayload = payload;
    queryButton.hidden = !payload.canLookup;

    let rect = { left: 0, top: 0, width: 0, bottom: 0 };
    const selection = window.getSelection();
    if (selection && selection.rangeCount) {
      const bounds = selection.getRangeAt(0).getBoundingClientRect();
      if (bounds && (bounds.width || bounds.height)) rect = bounds;
    }

    const width = payload.canLookup ? 122 : 66;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2));
    const above = rect.top > 46;
    const top = above ? rect.top - 40 : Math.max(8, Math.min(window.innerHeight - 42, rect.bottom + 8));

    toolbar.style.display = "flex";
    toolbar.style.left = `${Math.round(left)}px`;
    toolbar.style.top = `${Math.round(top)}px`;
  }

  function sendAutoLookup(payload) {
    let message;
    try {
      message = { type: "AUTO_LOOKUP", payload: asLookupPayload(payload, "word") };
    } catch {
      show(payload);
      return;
    }

    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (currentPayload !== payload) return;
        if (chrome.runtime.lastError || !response || !response.handled) {
          // 侧栏未打开时，保留“查词 / 解释”入口供手动打开。
          show(payload);
          return;
        }
        hide();
      });
    } catch {
      if (currentPayload === payload) show(payload);
    }
  }

  function scheduleSelection() {
    clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(() => {
      selectionTimer = null;
      const payload = getPayload();
      if (!payload) {
        hide();
        return;
      }

      const signature = `${payload.term}\n${payload.context}`;
      const now = Date.now();
      if (signature === lastAutoSignature && now - lastAutoAt < 1000) return;
      lastAutoSignature = signature;
      lastAutoAt = now;
      currentPayload = payload;

      if (payload.canLookup) sendAutoLookup(payload);
      else show(payload);
    }, 180);
  }

  function isFromUi(event) {
    if (!host) return false;
    if (event.target === host) return true;
    return typeof event.composedPath === "function" && event.composedPath().includes(host);
  }

  function onMouseUp(event) {
    if (isFromUi(event)) return;
    activity.mouseUpAt = Date.now();
    scheduleSelection();
  }

  function onKeyUp(event) {
    const selectAll = (event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "a";
    if (event.key === "Shift" || event.key.startsWith("Arrow") || selectAll) {
      activity.keyUpAt = Date.now();
      scheduleSelection();
    }
  }

  function onSelectionChange() {
    activity.selectionChangeAt = Date.now();
  }

  function onMouseDown(event) {
    if (!isFromUi(event)) hide();
  }

  function onRuntimeMessage(message, _sender, sendResponse) {
    if (!message) return;
    if (message.type === "SHOW_TOAST") {
      notify(XLExt.norm(message.message) || "查询未执行，请重试。");
      sendResponse({ ok: true });
      return false;
    }
    if (message.type !== "PING_DIAGNOSTICS") return;
    const payload = getPayload();
    sendResponse({
      ok: true,
      hasSelection: Boolean(payload),
      canLookup: Boolean(payload && payload.canLookup),
      term: payload ? payload.term : "",
      activity: { ...activity }
    });
  }

  function cleanup() {
    document.removeEventListener("mouseup", onMouseUp, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("mousedown", onMouseDown, true);
    document.removeEventListener("selectionchange", onSelectionChange, true);
    window.removeEventListener("scroll", hide);
    window.removeEventListener("resize", hide);
    if (chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    }
    clearTimeout(hintTimer);
    clearTimeout(selectionTimer);
    selectionTimer = null;
    if (host) host.remove();
    host = null;
    toolbar = null;
    queryButton = null;
    conceptButton = null;
    toast = null;
    currentPayload = null;
    if (globalThis.__xlLookupContentCleanup === cleanup) {
      delete globalThis.__xlLookupContentCleanup;
    }
  }

  // 捕获阶段先于网页自身的冒泡监听，避免页面阻止事件后收不到划词。
  document.addEventListener("mouseup", onMouseUp, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("mousedown", onMouseDown, true);
  document.addEventListener("selectionchange", onSelectionChange, true);
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide, { passive: true });
  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(onRuntimeMessage);
  }
  globalThis.__xlLookupContentCleanup = cleanup;
})();
