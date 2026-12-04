/* global chrome, XLExt */
importScripts("shared.js");

const WORD_MENU_ID = "xl-lookup-selection";
const CONCEPT_MENU_ID = "xl-explain-selection";
const CONTENT_FILES = ["shared.js", "content.js"];

function openSidePanel(tabId) {
  if (!tabId || !chrome.sidePanel || !chrome.sidePanel.open) return Promise.resolve(false);
  return chrome.sidePanel.open({ tabId }).then(() => true).catch((error) => {
    console.warn("无法自动打开侧边栏，请点击扩展图标。", error);
    return false;
  });
}

async function ensureContentScript(tabId) {
  if (!tabId || !chrome.scripting || !chrome.scripting.executeScript) {
    return { ok: false, error: "当前浏览器不支持脚本注入" };
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: CONTENT_FILES
    });
    return { ok: true };
  } catch (error) {
    // chrome://、扩展商店等受限页面不允许注入；右键菜单仍可使用。
    console.debug("当前页面不允许注入划词脚本。", error);
    return { ok: false, error: error && error.message || String(error) };
  }
}

async function queueLookup(payload, tab, kind) {
  const concept = kind === "concept";
  const term = concept
    ? XLExt.cleanSelection(payload && payload.term)
    : XLExt.clean(payload && payload.term);
  const valid = concept ? XLExt.isConceptTerm(term) : XLExt.isLookupTerm(term);
  if (!valid) return { ok: false, reason: "invalid-term" };

  const lookup = {
    nonce: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    kind: concept ? "concept" : "word",
    term,
    context: XLExt.norm(payload.context).slice(0, 600),
    title: XLExt.norm(payload.title || (tab && tab.title)).slice(0, 300),
    url: XLExt.safeHttpUrl(payload.url || (tab && tab.url))
  };

  await chrome.storage.session.set({ pendingLookup: lookup });
  return { ok: true, lookup };
}

async function notifyTab(tabId, message) {
  if (!tabId || !chrome.tabs || !chrome.tabs.sendMessage) return;
  const send = async () => {
    try {
      await chrome.tabs.sendMessage(tabId, { type: "SHOW_TOAST", message });
      return true;
    } catch {
      return false;
    }
  };
  if (await send()) return;
  const injected = await ensureContentScript(tabId);
  if (injected.ok) await send();
}

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: WORD_MENU_ID,
      title: "查询英语生词",
      contexts: ["selection"]
    });
    chrome.contextMenus.create({
      id: CONCEPT_MENU_ID,
      title: "AI 解释概念",
      contexts: ["selection"]
    });
  });
}

chrome.runtime.onInstalled.addListener(setupContextMenus);

if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
}

if (chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener((tab) => {
    if (!tab || !tab.id) return;
    // 必须在点击手势中同步调用 open，不能等待脚本注入完成。
    void openSidePanel(tab.id);
    void ensureContentScript(tab.id);
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== WORD_MENU_ID && info.menuItemId !== CONCEPT_MENU_ID) return;
  const kind = info.menuItemId === CONCEPT_MENU_ID ? "concept" : "word";
  const tabId = tab && tab.id;
  const concept = kind === "concept";
  const term = concept
    ? XLExt.cleanSelection(info.selectionText)
    : XLExt.clean(info.selectionText);
  const valid = concept ? XLExt.isConceptTerm(term) : XLExt.isLookupTerm(term);
  if (!valid) {
    const message = concept
      ? "请先选择包含文字的有效内容（最多 80 字），再使用“AI 解释概念”。"
      : "请选择 1–8 个英文单词或短语；中文或长句请使用“AI 解释概念”。";
    void notifyTab(tabId, message);
    return;
  }

  // 必须在菜单点击手势中同步调用 open，不能等待存储或脚本注入。
  const opening = openSidePanel(tabId);
  queueLookup({
    term,
    context: info.selectionText,
    url: info.pageUrl || (tab && tab.url),
    title: tab && tab.title
  }, tab, kind).then(async (result) => {
    if (!result.ok) {
      await notifyTab(tabId, "所选内容无法查询，请重新选择后再试。");
      return;
    }
    const opened = await opening;
    if (!opened) {
      await notifyTab(tabId, "查询已记录，但侧边栏未能自动打开。请点击浏览器工具栏中的插件图标。");
      return;
    }
    void ensureContentScript(tabId);
  }).catch(async (error) => {
    console.warn("保存待查询内容失败。", error);
    await notifyTab(tabId, "查询未能保存，请刷新页面或重新加载插件后再试。");
  });
});

async function pingContent(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "PING_DIAGNOSTICS" });
    return response && response.ok ? response : null;
  } catch {
    return null;
  }
}

function restrictedMessage(url) {
  const value = String(url || "");
  if (/^(chrome|edge|about|devtools|chrome-extension|edge-extension):/i.test(value)) {
    return "浏览器内部页或扩展管理页禁止注入划词脚本，这不是其他扩展抢占。请在普通网页使用，或直接用右键菜单。";
  }
  if (
    /^https?:\/\/chromewebstore\.google\.com\//i.test(value) ||
    /^https?:\/\/chrome\.google\.com\/webstore\//i.test(value) ||
    /^https?:\/\/microsoftedge\.microsoft\.com\/addons\//i.test(value)
  ) {
    return "扩展商店页面禁止注入划词脚本，这不是其他扩展抢占。请在普通网页使用，或直接用右键菜单。";
  }
  return "";
}

async function diagnoseActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || !tab.id) {
    return { code: "no-tab", message: "找不到当前网页，请切换到普通网页后重试。" };
  }

  const restricted = restrictedMessage(tab.url);
  if (restricted) return { code: "restricted", message: restricted };

  let content = await pingContent(tab.id);
  if (!content) {
    const injected = await ensureContentScript(tab.id);
    if (!injected.ok) {
      const filePage = /^file:/i.test(tab.url || "");
      return {
        code: "injection",
        message: filePage
          ? "当前是本地文件页面。请在扩展详情中开启“允许访问文件网址”，刷新后再试；也可以使用右键菜单。"
          : "划词脚本未能注入当前页面。请刷新页面后重试，或使用右键菜单；浏览器受限页和部分特殊页面可能不支持。"
      };
    }
    content = await pingContent(tab.id);
  }

  if (!content) {
    return {
      code: "no-content",
      message: "脚本已注入但没有响应，可能是页面正在刷新或扩展刚更新。请刷新网页后再试，或使用右键菜单。"
    };
  }

  if (!content.hasSelection) {
    return {
      code: "no-selection",
      message: "划词脚本运行正常，但当前没有读到有效选区。请先选中英文、中文、缩写或长短语（最多 80 个字符），再点诊断。"
    };
  }

  const activity = content.activity || {};
  const now = Date.now();
  if (activity.lastMessageError && now - (activity.lastMessageErrorAt || 0) < 60000) {
    return {
      code: "message-error",
      message: `网页脚本刚才发送查询消息失败。扩展更新后通常需要刷新旧页面；也可以直接使用右键菜单。${activity.lastMessageError ? `（${activity.lastMessageError}）` : ""}`
    };
  }

  const lastEventAt = Math.max(
    activity.mouseUpAt || 0,
    activity.keyUpAt || 0,
    activity.selectionChangeAt || 0
  );
  const recentEvent = lastEventAt > 0 && now - lastEventAt <= 15000;
  const selectionEventWithoutPointer = (
    activity.selectionChangeAt > 0 &&
    now - activity.selectionChangeAt <= 15000 &&
    !activity.mouseUpAt &&
    !activity.keyUpAt
  );
  if (selectionEventWithoutPointer) {
    return {
      code: "event-suspected",
      message: "当前选区有效，而且脚本只收到了 selectionchange，没有收到 mouseup 或 keyup。网页或其他扩展可能干预了划词事件，但无法确定具体来源。请使用右键菜单，或刷新页面后重新划词。"
    };
  }
  if (!recentEvent) {
    return {
      code: "selection-stale",
      message: "划词脚本能够读取当前选区，但近期没有新的选区动作，可能只是选区已经放了一段时间。若“解释”按钮没有出现，请使用右键菜单，或刷新页面后重新划词；仅凭这一点不能判断是其他扩展抢占。"
    };
  }

  return {
    code: "ok",
    message: "划词脚本、当前选区和消息连接正常。侧栏未打开时不会自动查询，请先点扩展图标；也可以点击选区旁的“解释”或使用右键菜单。"
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === "GET_DIAGNOSTICS") {
    diagnoseActiveTab()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => {
        console.warn("划词诊断失败。", error);
        sendResponse({ ok: false, message: "诊断暂时无法完成，请刷新网页后重试。" });
      });
    return true;
  }

  if (!message || message.type !== "OPEN_LOOKUP") return;

  const tab = sender.tab;
  const opening = openSidePanel(tab && tab.id);
  queueLookup(message.payload, tab, message.payload && message.payload.kind)
    .then(async (result) => {
      if (!result.ok) {
        sendResponse({ ok: false, reason: result.reason });
        return;
      }
      sendResponse({ ok: true, opened: await opening });
    })
    .catch((error) => {
      console.warn("保存待查询内容失败。", error);
      sendResponse({ ok: false });
    });
  return true;
});
