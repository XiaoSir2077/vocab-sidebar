/* global chrome, XLExt */
importScripts("shared.js");

const MENU_ID = "xl-lookup-selection";
const CONTENT_FILES = ["shared.js", "content.js"];

function openSidePanel(tabId) {
  if (!tabId || !chrome.sidePanel || !chrome.sidePanel.open) return Promise.resolve(false);
  return chrome.sidePanel.open({ tabId }).then(() => true).catch((error) => {
    console.warn("无法自动打开侧边栏，请点击扩展图标。", error);
    return false;
  });
}

async function ensureContentScript(tabId) {
  if (!tabId || !chrome.scripting || !chrome.scripting.executeScript) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: CONTENT_FILES
    });
  } catch (error) {
    // chrome://、扩展商店等受限页面不允许注入；右键菜单仍可使用。
    console.debug("当前页面不允许注入划词脚本。", error);
  }
}

async function queueLookup(payload, tab) {
  const term = XLExt.clean(payload && payload.term);
  if (!XLExt.isLookupTerm(term)) return;

  const lookup = {
    nonce: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    term,
    context: XLExt.norm(payload.context).slice(0, 600),
    title: XLExt.norm(payload.title || (tab && tab.title)).slice(0, 300),
    url: XLExt.safeHttpUrl(payload.url || (tab && tab.url))
  };

  await chrome.storage.session.set({ pendingLookup: lookup });
}

chrome.runtime.onInstalled.addListener(() => {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "用生词侧边栏查询",
      contexts: ["selection"]
    });
  });
});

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
  if (info.menuItemId !== MENU_ID) return;
  openSidePanel(tab && tab.id);
  void ensureContentScript(tab && tab.id);
  queueLookup({
    term: info.selectionText,
    url: info.pageUrl || (tab && tab.url),
    title: tab && tab.title
  }, tab).catch((error) => console.warn("保存待查询词失败。", error));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "OPEN_LOOKUP") return;

  const tab = sender.tab;
  const opening = openSidePanel(tab && tab.id);
  queueLookup(message.payload, tab)
    .then(async () => sendResponse({ ok: true, opened: await opening }))
    .catch((error) => {
      console.warn("保存待查询词失败。", error);
      sendResponse({ ok: false });
    });
  return true;
});
