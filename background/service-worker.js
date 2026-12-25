import { DEFAULT_SETTINGS, fetchCloudHealth, runAITask } from '../lib/ai-client.js';

const STORAGE_KEY = 'nexus_settings';
const LEGACY_STORAGE_KEY = 'cosmic_settings';

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.warn('sidePanel.setPanelBehavior failed:', err);
  }

  const existing = await chrome.storage.local.get([STORAGE_KEY, LEGACY_STORAGE_KEY]);
  const current = existing[STORAGE_KEY] || existing[LEGACY_STORAGE_KEY] || {};
  const merged = {
    ...DEFAULT_SETTINGS,
    ...current
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: merged });
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore
  }
});

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

async function scanGeneralWebTab(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
      const h1 = document.querySelector('h1')?.innerText?.trim() || '';
      const headings = Array.from(document.querySelectorAll('h1, h2'))
        .slice(0, 6)
        .map((el) => el.innerText.trim())
        .filter(Boolean);
      const bodySample = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 900);

      return {
        platform: 'web',
        url: location.href,
        title: document.title,
        profileName: h1 || document.title,
        handle: location.hostname,
        bio: metaDesc,
        headings,
        visibleComments: [],
        textSample: bodySample,
        hasEditable: Boolean(document.querySelector('input[type="file"], textarea, [contenteditable="true"]'))
      };
    }
  });
  return results?.[0]?.result || null;
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab?.id) {
    throw new Error('No active browser tab found.');
  }

  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    if (tab.url && /^https?:\/\//i.test(tab.url)) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content/social-bridge.js']
        });
        return await chrome.tabs.sendMessage(tab.id, message);
      } catch {
        if (message.type === 'SCAN_PAGE') {
          const webData = await scanGeneralWebTab(tab.id);
          if (webData) return { ok: true, data: webData };
        }
      }
    }
    throw new Error(
      'Could not connect to the active tab. Open YouTube, Instagram, LinkedIn, or refresh the page and try again.'
    );
  }
}

async function getStoredSettings() {
  const res = await chrome.storage.local.get([STORAGE_KEY, LEGACY_STORAGE_KEY]);
  return { ...DEFAULT_SETTINGS, ...(res[STORAGE_KEY] || res[LEGACY_STORAGE_KEY] || {}) };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_SETTINGS': {
        const settings = await getStoredSettings();
        sendResponse({ ok: true, settings });
        break;
      }

      case 'SAVE_SETTINGS': {
        const next = { ...DEFAULT_SETTINGS, ...(message.settings || {}) };
        await chrome.storage.local.set({ [STORAGE_KEY]: next });
        sendResponse({ ok: true, settings: next });
        break;
      }

      case 'CHECK_CLOUD': {
        const settings = await getStoredSettings();
        const health = await fetchCloudHealth(settings);
        sendResponse({ ok: true, health });
        break;
      }

      case 'RUN_AI': {
        const settings = await getStoredSettings();
        const data = await runAITask(message.task, message.payload || {}, settings);
        sendResponse({ ok: true, data });
        break;
      }

      case 'SCAN_PAGE':
      case 'AUTOFILL_UPLOAD':
      case 'FILL_REPLY':
      case 'FILL_BIO':
      case 'ATTACH_MEDIA_FILE': {
        const result = await sendToActiveTab(message);
        sendResponse(result);
        break;
      }

      default:
        sendResponse({ ok: false, error: 'Unknown message type.' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true;
});
