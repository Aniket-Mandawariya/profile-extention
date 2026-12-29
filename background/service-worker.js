import { DEFAULT_SETTINGS, fetchCloudHealth, runAITask } from '../lib/ai-client.js';
import { getMediaBlob, deleteMediaBlob } from '../lib/media-db.js';

const STORAGE_KEY = 'nexus_settings';
const LEGACY_STORAGE_KEY = 'cosmic_settings';
const JOBS_KEY = 'nexus_local_jobs';
const AUTOPILOT_KEY = 'nexus_autopilot';
const RECENT_TOPICS_KEY = 'nexus_recent_topics';

const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const INLINE_BASE64_LIMIT = 4 * 1024 * 1024;
const CHUNK_CHAR_SIZE = 2 * 1024 * 1024;

const PLATFORM_URLS = {
  youtube: 'https://studio.youtube.com/',
  instagram: 'https://www.instagram.com/',
  linkedin: 'https://www.linkedin.com/feed/'
};

const DEFAULT_AUTOPILOT = {
  enabled: false,
  paused: false,
  frequency: 'daily',
  timeOfDay: '18:00',
  dayOfWeek: 1,
  platforms: ['linkedin'],
  mediaKind: 'image',
  autoSubmit: true,
  nextRunAt: null,
  lastRunAt: null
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
  await syncAutopilotAlarm();
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore
  }
  await syncAutopilotAlarm();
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

async function getAutopilotConfig() {
  const res = await chrome.storage.local.get(AUTOPILOT_KEY);
  return { ...DEFAULT_AUTOPILOT, ...(res[AUTOPILOT_KEY] || {}) };
}

async function getRecentTopics() {
  const res = await chrome.storage.local.get(RECENT_TOPICS_KEY);
  return Array.isArray(res[RECENT_TOPICS_KEY]) ? res[RECENT_TOPICS_KEY] : [];
}

async function recordRecentTopic(topic) {
  const clean = (topic || '').trim();
  if (!clean) return;
  const list = (await getRecentTopics()).filter((t) => t.toLowerCase() !== clean.toLowerCase());
  list.unshift(clean);
  await chrome.storage.local.set({ [RECENT_TOPICS_KEY]: list.slice(0, 20) });
}

function computeNextRunTimestamp(cfg) {
  const [hhStr, mmStr] = (cfg.timeOfDay || '18:00').split(':');
  const hh = Number(hhStr) || 18;
  const mm = Number(mmStr) || 0;
  const now = new Date();
  const target = new Date(now);
  target.setHours(hh, mm, 0, 0);

  if (cfg.frequency === 'weekly') {
    const wantedDay = Number(cfg.dayOfWeek ?? 1);
    const diff = (wantedDay - target.getDay() + 7) % 7;
    target.setDate(target.getDate() + diff);
    if (target.getTime() <= Date.now() + 15000) {
      target.setDate(target.getDate() + 7);
    }
  } else if (target.getTime() <= Date.now() + 15000) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

async function syncAutopilotAlarm() {
  const cfg = await getAutopilotConfig();
  await chrome.alarms.clear('nexus-autopilot').catch(() => {});
  if (!cfg.enabled || cfg.paused) {
    await chrome.storage.local.set({ [AUTOPILOT_KEY]: { ...cfg, nextRunAt: null } });
    return { ...cfg, nextRunAt: null };
  }
  const nextRunAt = computeNextRunTimestamp(cfg);
  const periodInMinutes = cfg.frequency === 'weekly' ? 7 * 1440 : 1440;
  chrome.alarms.create('nexus-autopilot', { when: nextRunAt, periodInMinutes });
  const updated = { ...cfg, nextRunAt };
  await chrome.storage.local.set({ [AUTOPILOT_KEY]: updated });
  return updated;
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

async function ensureOffscreenDocument() {
  if (chrome.offscreen?.hasDocument && (await chrome.offscreen.hasDocument())) {
    return;
  }
  await chrome.offscreen.createDocument({
    url: 'offscreen/generator.html',
    reasons: ['DOM_PARSER'],
    justification: 'Render AI graphic card PNG or animated WebM short video on Canvas.'
  });
}

async function renderVisualViaOffscreen(jobId, mediaKind, visual, brandLabel, aspect = '9:16') {
  await ensureOffscreenDocument();
  const res = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'RENDER_AUTOPILOT_MEDIA',
    payload: { jobId, mediaKind, visual, brandLabel, aspect }
  });
  if (!res?.ok) {
    throw new Error(res?.error || 'Offscreen media rendering failed.');
  }
  return res;
}

async function dropOrAttachInMainWorld(tabId, platform, mediaPayload) {
  if (!mediaPayload?.base64 || mediaPayload.base64.length > INLINE_BASE64_LIMIT) {
    return { ok: false };
  }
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
        for (const host of queryAllDeep('div[role="dialog"], #interop-outlet, .media-editor__file-input')) {
          const roots = [host, host.shadowRoot].filter(Boolean);
          for (const r of roots) {
            const inputs = queryAllDeep('input[type="file"]', r);
            if (inputs.length > 0 && attachInput(inputs[inputs.length - 1])) {
              return { ok: true, method: 'main_input' };
            }
          }
        }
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

      if (plat === 'instagram') {
        for (const host of queryAllDeep('div[role="dialog"]')) {
          const inputs = queryAllDeep('input[type="file"]', host);
          if (inputs.length > 0 && attachInput(inputs[inputs.length - 1])) {
            return { ok: true, method: 'main_input' };
          }
        }
        const dlgForm = queryAllDeep('div[role="dialog"] form')[0] || queryAllDeep('div[role="dialog"]')[0];
        if (dlgForm && fireDrop(dlgForm)) {
          await sleep(1000);
          const progressed =
            queryAllDeep('div[role="dialog"] button, div[role="dialog"] div[role="button"]').some((b) =>
              /^(next|ok|share)$/i.test((b.innerText || b.textContent || '').trim())
            ) ||
            queryAllDeep('div[role="dialog"] div[aria-label*="Write a caption" i], div[role="dialog"] textarea').length > 0;
          if (progressed) return { ok: true, method: 'main_drop' };
        }
      }
      return { ok: false };
    }
  });
  return results?.[0]?.result || { ok: false };
}

function emitProgress(step, total, label) {
  chrome.runtime.sendMessage({
    type: 'WORKFLOW_PROGRESS',
    payload: { step, total, label }
  }).catch(() => {});
}

async function prepareMediaArgsForTab(tab, mediaPayload, keyName = 'media', chunkKeyName = 'mediaChunkId') {
  if (!mediaPayload?.base64) return {};
  if (mediaPayload.base64.length <= INLINE_BASE64_LIMIT) {
    return { [keyName]: mediaPayload };
  }
  const chunkId = `chunk-${crypto.randomUUID()}`;
  await sendToTab(tab.id, tab.url, {
    type: 'CHUNK_MEDIA_START',
    payload: { id: chunkId, name: mediaPayload.name, mimeType: mediaPayload.mimeType }
  });
  for (let i = 0; i < mediaPayload.base64.length; i += CHUNK_CHAR_SIZE) {
    await sendToTab(tab.id, tab.url, {
      type: 'CHUNK_MEDIA_APPEND',
      payload: { id: chunkId, chunk: mediaPayload.base64.slice(i, i + CHUNK_CHAR_SIZE) }
    });
  }
  return { [chunkKeyName]: chunkId };
}

async function runBrowserStepForPlatform({ platform, content, mediaPayload, thumbPayload, youtubeOptions, linkedinOptions, instagramOptions, autoSubmit }) {
  const tab = await getOrOpenPlatformTab(platform);
  if (platform === 'linkedin' && mediaPayload?.base64) {
    await sendToTab(tab.id, tab.url, { type: 'ENSURE_LINKEDIN_DIALOG' }).catch(() => {});
    const mainRes = await dropOrAttachInMainWorld(tab.id, 'linkedin', mediaPayload).catch(() => ({ ok: false }));
    if (mainRes?.ok) {
      return sendToTab(tab.id, tab.url, {
        type: 'RUN_BROWSER_AUTOMATE',
        payload: {
          content,
          media: null,
          linkedinOptions: linkedinOptions || {},
          mediaAlreadyAttachedName: mediaPayload.name,
          autoSubmit: Boolean(autoSubmit)
        }
      });
    }
  }

  if (platform === 'instagram' && mediaPayload?.base64) {
    await sendToTab(tab.id, tab.url, { type: 'ENSURE_INSTAGRAM_DIALOG' }).catch(() => {});
    const mainRes = await dropOrAttachInMainWorld(tab.id, 'instagram', mediaPayload).catch(() => ({ ok: false }));
    if (mainRes?.ok) {
      return sendToTab(tab.id, tab.url, {
        type: 'RUN_BROWSER_AUTOMATE',
        payload: {
          content,
          media: null,
          instagramOptions: instagramOptions || {},
          mediaAlreadyAttachedName: mediaPayload.name,
          autoSubmit: Boolean(autoSubmit)
        }
      });
    }
  }

  const mediaArgs = await prepareMediaArgsForTab(tab, mediaPayload, 'media', 'mediaChunkId');
  const thumbArgs = await prepareMediaArgsForTab(tab, thumbPayload, 'thumbnail', 'thumbChunkId');
  return sendToTab(tab.id, tab.url, {
    type: 'RUN_BROWSER_AUTOMATE',
    payload: {
      content,
      ...mediaArgs,
      ...thumbArgs,
      youtubeOptions: youtubeOptions || {},
      linkedinOptions: linkedinOptions || {},
      instagramOptions: instagramOptions || {},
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
    let visual = job.visual || null;

    if (!content.caption || !content.title) {
      emitProgress(1, 6, 'Generating title, description & SEO tags...');
      const recentTopics = await getRecentTopics();
      const generated = await runAITask(
        'upload_pack',
        {
          platform: job.platforms?.[0] || 'youtube',
          youtubeFormat: job.youtubeOptions?.format || 'video',
          instagramFormat: job.instagramOptions?.format || 'auto',
          topic: job.topic,
          autoPickTopic: !job.topic?.trim(),
          recentTopics,
          language: job.language || settings.preferredLanguage,
          tone: job.tone || settings.preferredTone,
          mediaName: job.mediaName || '',
          mediaType: job.mediaType || ''
        },
        settings
      );
      if (generated.pickedTopic) await recordRecentTopic(generated.pickedTopic);
      content = {
        title: content.title || generated.title || '',
        caption: content.caption || generated.caption || '',
        hashtags: content.hashtags || generated.hashtags || '',
        tags: content.tags || generated.tags || ''
      };
      visual = visual || generated.visual || null;
      await updateJob(jobId, { content, topic: job.topic || generated.pickedTopic || '' });
    }

    // Generate AI image or short video in offscreen document if requested (or needed for Instagram) and no file already stored
    let hasMediaBlob = Boolean(job.hasMediaBlob);
    const effectiveMediaKind =
      !hasMediaBlob && job.platforms?.includes('instagram') && (!job.mediaKind || job.mediaKind === 'none')
        ? (job.instagramOptions?.format === 'reel' ? 'video' : 'image')
        : job.mediaKind;
    if (!hasMediaBlob && (effectiveMediaKind === 'image' || effectiveMediaKind === 'video')) {
      emitProgress(2, 6, `Rendering AI ${effectiveMediaKind}...`);
      const brandLabel = settings.creatorNiche || settings.contentType || 'Nexus';
      const aspect =
        effectiveMediaKind === 'image'
          ? '1:1'
          : effectiveMediaKind === 'video' && job.youtubeOptions?.format === 'video'
            ? '16:9'
            : '9:16';
      const rendered = await renderVisualViaOffscreen(
        jobId,
        effectiveMediaKind,
        visual || { headline: content.title, points: [content.caption?.slice(0, 50)], cta: 'Follow for more' },
        brandLabel,
        aspect
      );
      hasMediaBlob = true;
      await updateJob(jobId, {
        hasMediaBlob: true,
        mediaName: rendered.name,
        mediaType: rendered.mimeType
      });
    }

    let mediaPayload = null;
    if (hasMediaBlob) {
      const stored = await getMediaBlob(jobId);
      if (stored?.blob && stored.size <= MAX_MEDIA_BYTES) {
        mediaPayload = {
          name: stored.name,
          mimeType: stored.mimeType,
          base64: await blobToBase64(stored.blob)
        };
      }
    }

    let thumbPayload = null;
    if (job.hasThumbBlob) {
      const storedThumb = await getMediaBlob(`${jobId}:thumb`);
      if (storedThumb?.blob && storedThumb.size <= MAX_MEDIA_BYTES) {
        thumbPayload = {
          name: storedThumb.name,
          mimeType: storedThumb.mimeType,
          base64: await blobToBase64(storedThumb.blob)
        };
      }
    }

    const results = {};
    let anyAutoPosted = false;
    let anyFilled = false;

    for (const platform of job.platforms || []) {
      try {
        emitProgress(2, 6, `Connecting to ${platform}...`);
        // Respect per-platform format when running multi-platform (e.g., LinkedIn Text-Only)
        const platformMedia =
          platform === 'linkedin' && job.linkedinOptions?.format === 'text'
            ? null
            : mediaPayload;
        const res = await runBrowserStepForPlatform({
          platform,
          content,
          mediaPayload: platformMedia,
          thumbPayload,
          youtubeOptions: job.youtubeOptions,
          linkedinOptions: job.linkedinOptions,
          instagramOptions: job.instagramOptions,
          autoSubmit: Boolean(job.autoSubmit)
        });
        results[platform] = res;
        if (res?.status === 'auto_posted') anyAutoPosted = true;
        if (res?.ok) anyFilled = true;
      } catch (err) {
        results[platform] = { ok: false, error: err?.message || String(err) };
      }
    }

    if (hasMediaBlob) {
      await deleteMediaBlob(jobId).catch(() => {});
    }
    if (job.hasThumbBlob) {
      await deleteMediaBlob(`${jobId}:thumb`).catch(() => {});
    }

    const finalStatus = anyAutoPosted ? 'auto_posted' : anyFilled ? 'autofilled' : 'failed';
    return await updateJob(jobId, { status: finalStatus, results });
  } catch (err) {
    return await updateJob(jobId, { status: 'failed', error: err?.message || String(err) });
  }
}

async function runAutopilotCycle(force = false) {
  const cfg = await getAutopilotConfig();
  if (!force && (!cfg.enabled || cfg.paused)) return null;

  const settings = await getStoredSettings();
  const jobId = `auto-${crypto.randomUUID()}`;
  const job = {
    id: jobId,
    createdAt: new Date().toISOString(),
    status: 'running',
    platforms: cfg.platforms?.length ? cfg.platforms : ['linkedin'],
    youtubeOptions: cfg.youtubeOptions || { format: 'shorts', visibility: 'PUBLIC' },
    instagramOptions: cfg.instagramOptions || { format: 'auto', location: '' },
    linkedinOptions: cfg.linkedinOptions || { format: 'auto', audience: 'ANYONE' },
    topic: '',
    language: settings.preferredLanguage || 'English',
    tone: settings.preferredTone || 'Engaging',
    mediaKind: cfg.mediaKind || 'none',
    hasMediaBlob: false,
    autoSubmit: cfg.autoSubmit !== false,
    isAutopilot: true,
    content: {}
  };

  const jobs = await getJobs();
  jobs.unshift(job);
  await saveJobs(jobs);

  const completed = await executeLocalAutomationJob(jobId);
  const nextRunAt = cfg.enabled && !cfg.paused ? computeNextRunTimestamp(cfg) : null;
  await chrome.storage.local.set({
    [AUTOPILOT_KEY]: { ...cfg, lastRunAt: new Date().toISOString(), nextRunAt }
  });
  return completed;
}

async function getBrowserSessionSummary() {
  const platforms = {
    youtube: 'https://studio.youtube.com/*',
    instagram: 'https://www.instagram.com/*',
    linkedin: 'https://www.linkedin.com/feed/*'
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
  if (alarm?.name === 'nexus-autopilot') {
    runAutopilotCycle(false);
  } else if (alarm?.name?.startsWith('nexus-job:')) {
    const jobId = alarm.name.slice('nexus-job:'.length);
    executeLocalAutomationJob(jobId);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target === 'offscreen') return false;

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

      case 'GET_AUTOPILOT': {
        const autopilot = await getAutopilotConfig();
        sendResponse({ ok: true, autopilot });
        break;
      }

      case 'SAVE_AUTOPILOT': {
        const merged = { ...(await getAutopilotConfig()), ...(message.autopilot || {}) };
        await chrome.storage.local.set({ [AUTOPILOT_KEY]: merged });
        const synced = await syncAutopilotAlarm();
        sendResponse({ ok: true, autopilot: synced });
        break;
      }

      case 'RUN_AUTOPILOT_NOW': {
        const job = await runAutopilotCycle(true);
        const autopilot = await getAutopilotConfig();
        sendResponse({ ok: true, job, autopilot });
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
        const recentTopics = await getRecentTopics();
        const data = await runAITask(
          message.task,
          { ...(message.payload || {}), recentTopics },
          settings
        );
        if (data?.pickedTopic) await recordRecentTopic(data.pickedTopic);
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
          if (stored?.blob && stored.size <= MAX_MEDIA_BYTES) {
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

      case 'ATTACH_MEDIA_FILE': {
        const tab = await getActiveTab();
        if (!tab?.id) throw new Error('No active browser tab found.');
        const payload = message.payload || {};
        if (payload.base64 && payload.base64.length > INLINE_BASE64_LIMIT) {
          const args = await prepareMediaArgsForTab(tab, payload);
          const result = await sendToTab(tab.id, tab.url, { type: 'ATTACH_MEDIA_FILE', payload: args });
          sendResponse(result);
        } else {
          const result = await sendToTab(tab.id, tab.url, message);
          sendResponse(result);
        }
        break;
      }

      case 'SCAN_PAGE':
      case 'AUTOFILL_UPLOAD':
      case 'FILL_REPLY':
      case 'FILL_BIO': {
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
