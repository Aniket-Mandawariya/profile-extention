import { DEFAULT_SETTINGS, fetchCloudHealth, runAITask } from '../lib/ai-client.js';
import { getMediaBlob, deleteMediaBlob } from '../lib/media-db.js';

const STORAGE_KEY = 'nexus_settings';
const LEGACY_STORAGE_KEY = 'cosmic_settings';
const JOBS_KEY = 'nexus_local_jobs';

const PLATFORM_URLS = {
  youtube: 'https://studio.youtube.com/',
  instagram: 'https://www.instagram.com/',
  linkedin: 'https://www.linkedin.com/feed/'
};

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.warn('sidePanel.setPanelBehavior failed:', err);
  }

  const existing = await chrome.storage.local.get([STORAGE_KEY, LEGACY_STORAGE_KEY]);
  const current = existing[STORAGE_KEY] || existing[LEGACY_STORAGE_KEY] || {};
  await chrome.storage.local.set({ [STORAGE_KEY]: { ...DEFAULT_SETTINGS, ...current } });
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore
  }
});

async function getStoredSettings() {
  const res = await chrome.storage.local.get([STORAGE_KEY, LEGACY_STORAGE_KEY]);
  return { ...DEFAULT_SETTINGS, ...(res[STORAGE_KEY] || res[LEGACY_STORAGE_KEY] || {}) };
}

async function getJobs() {
  const res = await chrome.storage.local.get(JOBS_KEY);
  return Array.isArray(res[JOBS_KEY]) ? res[JOBS_KEY] : [];
}

async function saveJobs(jobs) {
  await chrome.storage.local.set({ [JOBS_KEY]: jobs.slice(0, 50) });
}

async function updateJob(id, patch) {
  const jobs = await getJobs();
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx === -1) return null;
  jobs[idx] = { ...jobs[idx], ...patch, updatedAt: new Date().toISOString() };
  await saveJobs(jobs);
  return jobs[idx];
}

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

async function sendToTab(tabId, tabUrl, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    if (tabUrl && /^https?:\/\//i.test(tabUrl)) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content/social-bridge.js']
        });
        return await chrome.tabs.sendMessage(tabId, message);
      } catch {
        if (message.type === 'SCAN_PAGE') {
          const webData = await scanGeneralWebTab(tabId);
          if (webData) return { ok: true, data: webData };
        }
      }
    }
    throw new Error('Could not connect to tab. Refresh the page and try again.');
  }
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab?.id) throw new Error('No active browser tab found.');
  return sendToTab(tab.id, tab.url, message);
}

function waitForTabReady(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      setTimeout(resolve, 1600);
    };
    const listener = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(finish, timeoutMs);
  });
}

async function getOrOpenPlatformTab(platform) {
  if (platform === 'web') {
    const active = await getActiveTab();
    if (!active?.id) throw new Error('No active browser tab found.');
    return active;
  }
  const normalized = platform === 'youtube_studio' ? 'youtube' : platform;
  const matchPatterns = {
    youtube: ['https://studio.youtube.com/*'],
    instagram: ['https://www.instagram.com/*'],
    linkedin: ['https://www.linkedin.com/feed/*']
  };
  const existing = await chrome.tabs.query({ url: matchPatterns[normalized] || [] });
  if (existing.length > 0 && existing[0].id) {
    const tab = existing[0];
    await chrome.tabs.update(tab.id, { active: true });
    return tab;
  }
  const created = await chrome.tabs.create({ url: PLATFORM_URLS[normalized] || 'https://studio.youtube.com/', active: true });
  await waitForTabReady(created.id);
  return created;
}

async function dropOrAttachInMainWorld(tabId, platform, mediaPayload) {
  if (!mediaPayload?.base64) return { ok: false, error: 'No media' };
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    args: [platform, mediaPayload],
    func: async (plat, media) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const binary = atob(media.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], media.name || 'nexus-upload', {
        type: media.mimeType || 'application/octet-stream'
      });

      const queryAllDeep = (selector, root = document) => {
        const out = [];
        try { out.push(...root.querySelectorAll(selector)); } catch { return out; }
        const walk = (n) => {
          for (const el of n.querySelectorAll('*')) {
            if (el.shadowRoot) {
              try { out.push(...el.shadowRoot.querySelectorAll(selector)); } catch {}
              walk(el.shadowRoot);
            }
          }
        };
        walk(root);
        return out;
      };

      const fireDrop = (target) => {
        if (!target) return false;
        const dt = new DataTransfer();
        dt.items.add(file);
        for (const type of ['dragenter', 'dragover', 'drop']) {
          target.dispatchEvent(new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            dataTransfer: dt
          }));
        }
        return true;
      };

      const attachInput = (input) => {
        if (!input) return false;
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return true;
      };

      if (plat === 'linkedin') {
        // 1. Try existing file input inside dialog / #interop-outlet
        for (const host of queryAllDeep('div[role="dialog"], #interop-outlet, .media-editor__file-input')) {
          const roots = [host, host.shadowRoot].filter(Boolean);
          for (const r of roots) {
            const inputs = queryAllDeep('input[type="file"]', r);
            if (inputs.length > 0 && attachInput(inputs[inputs.length - 1])) {
              return { ok: true, method: 'main_input' };
            }
          }
        }
        // 2. Try MAIN-world DragEvent drop directly onto LinkedIn's editor/dialog
        const editor =
          queryAllDeep('div[role="dialog"] div.ql-editor')[0] ||
          queryAllDeep('div[role="dialog"] div[role="textbox"]')[0] ||
          queryAllDeep('div[role="dialog"]')[0];
        if (editor && fireDrop(editor)) {
          await sleep(1000);
          const preview = queryAllDeep('div[role="dialog"] img, div[role="dialog"] video, div[role="dialog"] .share-creation-state__preview')[0];
          if (preview) return { ok: true, method: 'main_drop' };
        }
      }
      return { ok: false };
    }
  });
  return results?.[0]?.result || { ok: false };
}

async function runBrowserStepForPlatform({ platform, content, mediaPayload, autoSubmit }) {
  const tab = await getOrOpenPlatformTab(platform);
  // First ensure dialog is open, then run MAIN-world attach fallback if needed inside RUN_BROWSER_AUTOMATE
  if (platform === 'linkedin' && mediaPayload?.base64) {
    await sendToTab(tab.id, tab.url, { type: 'ENSURE_LINKEDIN_DIALOG' }).catch(() => {});
    const mainRes = await dropOrAttachInMainWorld(tab.id, 'linkedin', mediaPayload).catch(() => ({ ok: false }));
    if (mainRes?.ok) {
      return sendToTab(tab.id, tab.url, {
        type: 'RUN_BROWSER_AUTOMATE',
        payload: {
          content,
          media: null, // already attached in MAIN world!
          mediaAlreadyAttachedName: mediaPayload.name,
          autoSubmit: Boolean(autoSubmit)
        }
      });
    }
  }
  return sendToTab(tab.id, tab.url, {
    type: 'RUN_BROWSER_AUTOMATE',
    payload: {
      content,
      media: mediaPayload,
      autoSubmit: Boolean(autoSubmit)
    }
  });
}

async function blobToBase64(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function executeLocalAutomationJob(jobId) {
  const jobs = await getJobs();
  const job = jobs.find((j) => j.id === jobId);
  if (!job) return null;

  await updateJob(jobId, { status: 'running' });

  try {
    const settings = await getStoredSettings();
    let content = job.content || {};
    if (!content.caption || !content.title) {
      const generated = await runAITask(
        'upload_pack',
        {
          platform: job.platforms?.[0] || 'youtube',
          topic: job.topic,
          language: job.language,
          tone: job.tone,
          mediaName: job.mediaName || '',
          mediaType: job.mediaType || ''
        },
        settings
      );
      content = {
        title: content.title || generated.title || '',
        caption: content.caption || generated.caption || '',
        hashtags: content.hashtags || generated.hashtags || '',
        tags: content.tags || generated.tags || ''
      };
      await updateJob(jobId, { content });
    }

    let mediaPayload = null;
    if (job.hasMediaBlob) {
      const stored = await getMediaBlob(jobId);
      if (stored?.blob && stored.size <= 30 * 1024 * 1024) {
        mediaPayload = {
          name: stored.name,
          mimeType: stored.mimeType,
          base64: await blobToBase64(stored.blob)
        };
      }
    }

    const results = {};
    let anyAutoPosted = false;
    let anyFilled = false;

    for (const platform of job.platforms || []) {
      try {
        const res = await runBrowserStepForPlatform({
          platform,
          content,
          mediaPayload,
          autoSubmit: Boolean(job.autoSubmit)
        });
        results[platform] = res;
        if (res?.status === 'auto_posted') anyAutoPosted = true;
        if (res?.ok) anyFilled = true;
      } catch (err) {
        results[platform] = { ok: false, error: err?.message || String(err) };
      }
    }

    if (job.hasMediaBlob) {
      await deleteMediaBlob(jobId).catch(() => {});
    }

    const finalStatus = anyAutoPosted ? 'auto_posted' : anyFilled ? 'autofilled' : 'failed';
    return await updateJob(jobId, { status: finalStatus, results });
  } catch (err) {
    return await updateJob(jobId, { status: 'failed', error: err?.message || String(err) });
  }
}

async function getBrowserSessionSummary() {
  const platforms = {
    youtube: 'https://studio.youtube.com/*',
    instagram: 'https://www.instagram.com/*',
    linkedin: 'https://www.linkedin.com/*'
  };
  const out = {};
  for (const [plat, pattern] of Object.entries(platforms)) {
    const tabs = await chrome.tabs.query({ url: pattern });
    out[plat] = {
      tabOpen: tabs.length > 0,
      title: tabs[0]?.title || '',
      url: PLATFORM_URLS[plat]
    };
  }
  return out;
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name?.startsWith('nexus-job:')) {
    const jobId = alarm.name.slice('nexus-job:'.length);
    executeLocalAutomationJob(jobId);
  }
});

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

      case 'GET_BROWSER_SESSIONS': {
        const sessions = await getBrowserSessionSummary();
        sendResponse({ ok: true, sessions });
        break;
      }

      case 'OPEN_PLATFORM_TAB': {
        const tab = await getOrOpenPlatformTab(message.platform);
        sendResponse({ ok: true, tabId: tab.id });
        break;
      }

      case 'CREATE_LOCAL_JOB': {
        const job = message.job;
        const jobs = await getJobs();
        jobs.unshift(job);
        await saveJobs(jobs);

        if (job.scheduledAt && new Date(job.scheduledAt).getTime() > Date.now() + 5000) {
          chrome.alarms.create(`nexus-job:${job.id}`, { when: new Date(job.scheduledAt).getTime() });
          sendResponse({ ok: true, job });
        } else {
          const completed = await executeLocalAutomationJob(job.id);
          sendResponse({ ok: true, job: completed || job });
        }
        break;
      }

      case 'GET_LOCAL_JOBS': {
        const jobs = await getJobs();
        sendResponse({ ok: true, jobs });
        break;
      }

      case 'DELETE_LOCAL_JOB': {
        const id = message.id;
        chrome.alarms.clear(`nexus-job:${id}`).catch?.(() => {});
        await deleteMediaBlob(id).catch(() => {});
        const jobs = (await getJobs()).filter((j) => j.id !== id);
        await saveJobs(jobs);
        sendResponse({ ok: true });
        break;
      }

      case 'RUN_MANUAL_IN_BROWSER': {
        const { platform, content, mediaJobId, autoSubmit } = message.payload || {};
        let mediaPayload = null;
        if (mediaJobId) {
          const stored = await getMediaBlob(mediaJobId);
          if (stored?.blob && stored.size <= 30 * 1024 * 1024) {
            mediaPayload = {
              name: stored.name,
              mimeType: stored.mimeType,
              base64: await blobToBase64(stored.blob)
            };
          }
          await deleteMediaBlob(mediaJobId).catch(() => {});
        }
        const result = await runBrowserStepForPlatform({
          platform: platform || 'web',
          content: content || {},
          mediaPayload,
          autoSubmit: Boolean(autoSubmit)
        });
        sendResponse(result);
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
