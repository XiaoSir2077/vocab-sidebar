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
  let button = null;
  let currentPayload = null;
  let hintTimer = null;
  let selectionTimer = null;
  let lastAutoSignature = "";
  let lastAutoAt = 0;

  function selectedInput() {
    const active = document.activeElement;
    const isInput = active && active.tagName === "INPUT" &&
      /^(text|search|email|url|tel|password)$/i.test(active.type || "text");
    if (!isInput && !(active && active.tagName === "TEXTAREA")) return null;

    const start = active.selectionStart;
    const end = active.selectionEnd;
    if (start == null || end == null || end <= start) return null;

    const value = active.value || "";
    const term = XLExt.clean(value.slice(start, end));
    if (!XLExt.isLookupTerm(term)) return null;

    return {
      term,
      context: value.slice(Math.max(0, start - 100), Math.min(value.length, end + 160)),
      title: document.title,
      url: location.href
    };
  }

  function selectedPageText() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

    const term = XLExt.clean(selection.toString());
    if (!XLExt.isLookupTerm(term)) return null;

    const range = selection.getRangeAt(0);
    return {
      term,
      context: XLExt.contextFrom(range.commonAncestorContainer, term),
      title: document.title,
      url: location.href
    };
  }

  function getPayload() {
    return selectedInput() || selectedPageText();
  }

  function resetButton() {
    if (!button) return;
    button.textContent = "查词";
    button.style.transform = "";
    button.style.width = "";
    button.style.maxWidth = "";
    button.style.whiteSpace = "";
    button.style.textAlign = "";
  }

  function notify(message) {
    ensureUi();
    currentPayload = null;
    clearTimeout(hintTimer);
    button.textContent = message;
    button.style.left = "50%";
    button.style.top = "14px";
    button.style.transform = "translateX(-50%)";
    button.style.width = "max-content";
    button.style.maxWidth = "calc(100vw - 16px)";
    button.style.whiteSpace = "normal";
    button.style.textAlign = "center";
    button.style.display = "block";
    hintTimer = setTimeout(() => {
      button.style.display = "none";
      resetButton();
    }, 3600);
  }

  function ensureUi() {
    if (host && button) return;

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
      button {
        position: fixed;
        pointer-events: auto;
        border: 0;
        border-radius: 8px;
        padding: 7px 12px;
        background: #1677ff;
        color: #fff;
        font: 600 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
        box-shadow: 0 4px 14px rgba(22, 119, 255, .32);
        cursor: pointer;
      }
      button:hover { background: #0958d9; }
      button:active { transform: translateY(1px); }
    `;

    button = document.createElement("button");
    button.type = "button";
    button.textContent = "查词";
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    button.addEventListener("mouseup", (event) => event.stopPropagation());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const payload = currentPayload;
      hide();
      if (!payload) return;

      try {
        chrome.runtime.sendMessage({ type: "OPEN_LOOKUP", payload }, (response) => {
          if (chrome.runtime.lastError) {
            notify("扩展连接已更新，请刷新网页后重试");
            return;
          }
          if (!response || !response.ok) {
            notify("查询未发送，请刷新网页或使用右键菜单");
          } else if (response.opened === false) {
            notify("已记录；若侧栏未打开，请点扩展图标");
          }
        });
      } catch {
        notify("扩展连接已更新，请刷新网页后重试");
      }
    });

    shadow.append(style, button);
    (document.documentElement || document.body).append(host);
  }

  function hide() {
    clearTimeout(selectionTimer);
    selectionTimer = null;
    currentPayload = null;
    if (button) button.style.display = "none";
  }

  function show(payload) {
    if (!payload) {
      hide();
      return;
    }

    clearTimeout(hintTimer);
    ensureUi();
    resetButton();
    currentPayload = payload;

    let rect = { left: 0, top: 0, width: 0, bottom: 0 };
    const selection = window.getSelection();
    if (selection && selection.rangeCount) {
      const bounds = selection.getRangeAt(0).getBoundingClientRect();
      if (bounds && (bounds.width || bounds.height)) rect = bounds;
    }

    const width = 64;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2));
    const above = rect.top > 42;
    const top = above ? rect.top - 36 : Math.max(8, Math.min(window.innerHeight - 40, rect.bottom + 8));

    button.style.display = "block";
    button.style.left = `${Math.round(left)}px`;
    button.style.top = `${Math.round(top)}px`;
  }

  function sendAutoLookup(payload) {
    try {
      chrome.runtime.sendMessage({ type: "AUTO_LOOKUP", payload }, (response) => {
        if (currentPayload !== payload) return;
        if (chrome.runtime.lastError || !response || !response.handled) {
          // 侧栏未打开时，保留原来的“查词”按钮作为手动打开入口。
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
      sendAutoLookup(payload);
    }, 180);
  }

  function isFromUi(event) {
    if (!host) return false;
    if (event.target === host) return true;
    return typeof event.composedPath === "function" && event.composedPath().includes(host);
  }

  function onMouseUp(event) {
    if (isFromUi(event)) return;
    scheduleSelection();
  }

  function onKeyUp(event) {
    const selectAll = (event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === "a";
    if (event.key === "Shift" || event.key.startsWith("Arrow") || selectAll) scheduleSelection();
  }

  function onMouseDown(event) {
    if (!isFromUi(event)) hide();
  }

  function cleanup() {
    document.removeEventListener("mouseup", onMouseUp, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("mousedown", onMouseDown, true);
    window.removeEventListener("scroll", hide);
    window.removeEventListener("resize", hide);
    clearTimeout(hintTimer);
    clearTimeout(selectionTimer);
    selectionTimer = null;
    if (host) host.remove();
    host = null;
    button = null;
    currentPayload = null;
    if (globalThis.__xlLookupContentCleanup === cleanup) {
      delete globalThis.__xlLookupContentCleanup;
    }
  }

  // 捕获阶段先于网页自身的冒泡监听，避免页面阻止事件后收不到划词。
  document.addEventListener("mouseup", onMouseUp, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("mousedown", onMouseDown, true);
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide, { passive: true });
  globalThis.__xlLookupContentCleanup = cleanup;
})();
