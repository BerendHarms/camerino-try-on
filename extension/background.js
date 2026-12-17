import { extractProductInPage } from './lib/extract-product.js';
import { buildPick } from './lib/pick.js';

const MENU_TRY = 'camerino-try';
const MENU_PICK = 'camerino-pick';
const MENU_PAGE = 'camerino-page';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_TRY, title: 'Try this on me', contexts: ['image'] });
    chrome.contextMenus.create({ id: MENU_PICK, title: 'Add to my Camerino picks', contexts: ['image'] });
    chrome.contextMenus.create({ id: MENU_PAGE, title: 'Add this product to Camerino', contexts: ['page'] });
  });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  // sidePanel.open must run synchronously inside the click (user gesture).
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  handlePick(info, tab);
});

async function handlePick(info, tab) {
  // The context-menu click grants temporary access to this tab (activeTab),
  // so no "read all your data on all websites" permission is needed.
  let product = {};
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [info.frameId ?? 0] },
      func: extractProductInPage,
      args: [info.srcUrl || null],
    });
    product = res?.result || {};
  } catch {
    // Some pages (chrome://, the Web Store) can't be scripted; the image URL is enough.
  }

  const pick = buildPick(
    { srcUrl: info.srcUrl, pageUrl: info.pageUrl || tab.url, tabTitle: tab.title, autoTry: info.menuItemId === MENU_TRY },
    product,
  );

  // The side panel may still be loading: leave the pick in session storage and
  // also message it in case it is already open. The panel de-duplicates by id.
  await chrome.storage.session.set({ pendingPick: pick });
  chrome.runtime.sendMessage({ type: 'camerino:pick', pick }).catch(() => {});
}
