const state = {
  pageData: null,
  settings: null,
  selectedFile: null,
  selectedMediaUrl: null,
  opMode: 'manual',
  lastActiveTab: 'upload'
};

const PLATFORM_LABELS = {
  youtube_studio: 'YouTube Studio',
  youtube: 'YouTube',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  web: 'Webpage'
};

const $ = (id) => document.getElementById(id);

function showBanner(msg, type = 'success') {
  const banner = $('statusBanner');
  banner.textContent = msg;
  banner.className = `status-banner ${type}`;
  clearTimeout(showBanner._timer);
  showBanner._timer = setTimeout(() => {
    banner.className = 'status-banner hidden';
  }, 4500);
}

async function sendBg(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (!res?.ok) {
    throw new Error(res?.error || 'Action failed.');
  }
  return res;
}

function setLoading(btn, loading, label) {
  btn.disabled = loading;
  if (loading) {
    btn.dataset.origText = btn.textContent;
    btn.textContent = label || 'Working...';
  } else if (btn.dataset.origText) {
    btn.textContent = btn.dataset.origText;
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName !== 'settings') {
    state.lastActiveTab = tabName;
  }
  if (tabName === 'queue') {
    refreshQueueTab();
  }
}

function setOpMode(mode) {
  state.opMode = mode;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.opMode === mode);
  });
  const isAuto = mode === 'automate';
  $('manualPlatformWrap').classList.toggle('hidden', isAuto);
  $('autoPlatformsWrap').classList.toggle('hidden', !isAuto);
  $('scheduleFieldWrap').style.display = isAuto ? 'flex' : 'none';
  $('manualActionRow').classList.toggle('hidden', isAuto);
  $('automateActionRow').classList.toggle('hidden', !isAuto);
}

function getBackendBase() {
  return (state.settings?.backendUrl || 'http://localhost:8787').trim().replace(/\/+$/, '');
}

async function cloudFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.settings?.accessToken?.trim()) {
    headers.set('x-nexus-token', state.settings.accessToken.trim());
  }
  const res = await fetch(`${getBackendBase()}${path}`, { ...options, headers });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Cloud API error (${res.status})`);
  }
  return data;
}

async function refreshCloudStatus() {
  const badge = $('modeBadge');
  const hasUserKey = Boolean(state.settings?.aiApiKey?.trim());
  const userProv = (state.settings?.aiProvider || 'gemini').toUpperCase();

  const isTypingQuick = document.activeElement === $('quickGeminiKeyInput');
  if (!isTypingQuick) {
    $('quickApiBar').classList.toggle('hidden', hasUserKey || state.settings?.aiProvider === 'server');
  }

  if (hasUserKey && state.settings?.aiProvider !== 'server') {
    badge.textContent = `Your ${userProv} Key ✓`;
    return null;
  }

  try {
    const { health } = await sendBg({ type: 'CHECK_CLOUD' });
    if (health.aiConfigured) {
      badge.textContent = `Cloud • ${(health.defaultProvider || 'AI').toUpperCase()}`;
    } else {
      badge.textContent = 'Demo Mode (add Gemini key)';
    }
    return health;
  } catch {
    badge.textContent = state.settings?.offlineDemoFallback ? 'Demo Mode (add Gemini key)' : 'No API Key';
    return null;
  }
}

function renderScannedPage(data) {
  state.pageData = data;
  const label = PLATFORM_LABELS[data.platform] || 'Webpage';
  $('platformPill').textContent = label;
  $('contextName').textContent = data.profileName || data.title || data.url;

  const uploadPlat = data.platform === 'youtube' ? 'youtube_studio' : data.platform;
  if ($('uploadPlatform').querySelector(`option[value="${uploadPlat}"]`)) {
    $('uploadPlatform').value = uploadPlat;
  }

  const summaryParts = [
    `Platform: ${label}`,
    data.profileName ? `Name/Title: ${data.profileName}` : '',
    data.handle ? `Handle: ${data.handle}` : '',
    data.bio ? `Bio/Description: ${data.bio}` : 'Bio/Description: (not detected on current view)'
  ].filter(Boolean);
  $('scannedSummary').textContent = summaryParts.join('\n');

  const wrap = $('detectedCommentsWrap');
  const chips = $('detectedCommentsChips');
  chips.innerHTML = '';
  if (Array.isArray(data.visibleComments) && data.visibleComments.length > 0) {
    wrap.classList.remove('hidden');
    data.visibleComments.forEach((comment) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = comment;
      btn.title = comment;
      btn.addEventListener('click', () => {
        $('incomingComment').value = comment;
      });
      chips.appendChild(btn);
    });
  } else {
    wrap.classList.add('hidden');
  }
}

async function scanActivePage(silent = false) {
  try {
    const res = await sendBg({ type: 'SCAN_PAGE' });
    renderScannedPage(res.data);
    if (!silent) showBanner('Page scanned successfully.');
  } catch (err) {
    if (!silent) showBanner(err.message, 'error');
  }
}

async function copyText(text) {
  await navigator.clipboard.writeText(text || '');
  showBanner('Copied to clipboard.');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

function clearMedia() {
  if (state.selectedMediaUrl) URL.revokeObjectURL(state.selectedMediaUrl);
  state.selectedFile = null;
  state.selectedMediaUrl = null;
  $('mediaFileInput').value = '';
  $('mediaPreviewContainer').innerHTML = '';
  $('mediaPreviewBox').classList.add('hidden');
  $('mediaDropzone').classList.remove('hidden');
}

function handleMediaSelect(file) {
  if (!file) return;
  clearMedia();
  state.selectedFile = file;
  state.selectedMediaUrl = URL.createObjectURL(file);

  const container = $('mediaPreviewContainer');
  if (file.type.startsWith('video/')) {
    const video = document.createElement('video');
    video.src = state.selectedMediaUrl;
    video.controls = true;
    video.muted = true;
    container.appendChild(video);
  } else {
    const img = document.createElement('img');
    img.src = state.selectedMediaUrl;
    img.alt = file.name;
    container.appendChild(img);
  }

  $('mediaMetaText').textContent = `${file.name} (${formatBytes(file.size)})`;
  $('mediaDropzone').classList.add('hidden');
  $('mediaPreviewBox').classList.remove('hidden');
}

async function attachSelectedFileToPage() {
  const file = state.selectedFile;
  if (!file) return;

  const MAX_BRIDGE_BYTES = 15 * 1024 * 1024;
  if (file.size > MAX_BRIDGE_BYTES) {
    showBanner(
      `File is ${formatBytes(file.size)}. Drop big videos directly into the site's upload box (or use Complete Automate mode).`,
      'error'
    );
    return;
  }

  const btn = $('attachToPageBtn');
  setLoading(btn, true, 'Attaching...');
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = () => reject(new Error('Could not read selected file.'));
      reader.readAsDataURL(file);
    });

    await sendBg({
      type: 'ATTACH_MEDIA_FILE',
      payload: { name: file.name, mimeType: file.type, base64 }
    });
    showBanner(`Attached "${file.name}" to the page.`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function generateUploadPack() {
  const btn = $('generateUploadBtn');
  setLoading(btn, true, 'Generating...');
  try {
    const res = await sendBg({
      type: 'RUN_AI',
      task: 'upload_pack',
      payload: {
        platform: $('uploadPlatform').value,
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        topic: $('uploadTopic').value,
        mediaName: state.selectedFile?.name || '',
        mediaType: state.selectedFile?.type || '',
        mediaSize: state.selectedFile ? formatBytes(state.selectedFile.size) : '',
        pageSummary: state.pageData
          ? { profileName: state.pageData.profileName, handle: state.pageData.handle }
          : {}
      }
    });

    const data = res.data;
    $('outTitle').value = data.title || '';
    $('outCaption').value = data.caption || '';
    $('outHashtags').value = data.hashtags || '';
    $('outTags').value = data.tags || '';
    $('outTipBox').textContent = [
      data.thumbnailIdea ? `Thumbnail / Visual: ${data.thumbnailIdea}` : '',
      data.bestTimeTip ? `Note: ${data.bestTimeTip}` : ''
    ].filter(Boolean).join('\n');

    $('uploadResult').classList.remove('hidden');
    showBanner(data.isDemo ? 'Generated in Demo Mode (enter your API key in API ⚙).' : `Generated with ${(data.provider || 'AI').toUpperCase()}!`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function runCompleteAutomate() {
  const platforms = Array.from(document.querySelectorAll('input[name="autoPlat"]:checked')).map((el) => el.value);
  if (!platforms.length) {
    showBanner('Select at least one platform to auto-publish.', 'error');
    return;
  }

  const btn = $('runAutomateBtn');
  setLoading(btn, true, 'Automating...');
  try {
    // Generate AI metadata locally in the extension using the user's own UI API key
    // so the user's API key never needs to be sent to or stored on the backend server.
    const aiRes = await sendBg({
      type: 'RUN_AI',
      task: 'upload_pack',
      payload: {
        platform: platforms[0] || 'youtube',
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        topic: $('uploadTopic').value,
        mediaName: state.selectedFile?.name || '',
        mediaType: state.selectedFile?.type || '',
        mediaSize: state.selectedFile ? formatBytes(state.selectedFile.size) : '',
        pageSummary: state.pageData
          ? { profileName: state.pageData.profileName, handle: state.pageData.handle }
          : {}
      }
    });

    const generated = aiRes.data || {};
    const form = new FormData();
    if (state.selectedFile) form.append('media', state.selectedFile);
    form.append('platforms', JSON.stringify(platforms));
    form.append('topic', $('uploadTopic').value);
    form.append('language', $('uploadLanguage').value);
    form.append('tone', $('uploadTone').value);
    form.append('title', generated.title || '');
    form.append('caption', generated.caption || '');
    form.append('hashtags', generated.hashtags || '');
    form.append('tags', generated.tags || '');
    form.append('autoGenerate', 'false');
    if ($('autoScheduleAt').value) {
      form.append('scheduledAt', new Date($('autoScheduleAt').value).toISOString());
    }

    const res = await cloudFetch('/api/automate/publish', {
      method: 'POST',
      body: form
    });
    const job = res.job;
    if (job.content) {
      $('outTitle').value = job.content.title || '';
      $('outCaption').value = job.content.caption || '';
      $('outHashtags').value = job.content.hashtags || '';
      $('outTags').value = job.content.tags || '';
      $('uploadResult').classList.remove('hidden');
    }
    showBanner(`Automation ${job.status}: ${(job.platforms || []).join(', ')}`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function autofillUploadOnPage() {
  const btn = $('autofillAllBtn');
  setLoading(btn, true, 'Filling...');
  try {
    const res = await sendBg({
      type: 'AUTOFILL_UPLOAD',
      payload: {
        title: $('outTitle').value,
        caption: $('outCaption').value,
        hashtags: $('outHashtags').value,
        tags: $('outTags').value
      }
    });
    showBanner(`Filled ${(res.filled || []).join(', ')} on the active page.`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function auditProfile() {
  if (!state.pageData) await scanActivePage(true);
  const btn = $('auditProfileBtn');
  setLoading(btn, true, 'Auditing...');
  try {
    const res = await sendBg({
      type: 'RUN_AI',
      task: 'profile_audit',
      payload: {
        platform: state.pageData?.platform || 'web',
        goal: $('profileGoal').value,
        pageData: state.pageData || {}
      }
    });

    const data = res.data;
    $('profileScore').textContent = `${data.score ?? '--'}`;
    $('profileAuditSummary').textContent = data.summary || '';

    const bioList = $('bioOptionsList');
    bioList.innerHTML = '';
    (data.bioOptions || []).forEach((opt) => {
      const card = document.createElement('div');
      card.className = 'option-card';
      card.innerHTML = `
        <div class="option-top">
          <span class="option-label"></span>
          <div class="option-actions">
            <button class="btn btn-xs btn-secondary insert-bio-btn">Insert</button>
            <button class="btn btn-xs btn-ghost copy-opt-btn">Copy</button>
          </div>
        </div>
        <div class="option-text"></div>
      `;
      card.querySelector('.option-label').textContent = opt.label || 'Bio Option';
      card.querySelector('.option-text').textContent = opt.text || '';
      card.querySelector('.copy-opt-btn').addEventListener('click', () => copyText(opt.text));
      card.querySelector('.insert-bio-btn').addEventListener('click', async () => {
        try {
          await sendBg({ type: 'FILL_BIO', text: opt.text });
          showBanner('Inserted into active profile field.');
        } catch (err) {
          showBanner(err.message, 'error');
        }
      });
      bioList.appendChild(card);
    });

    const issuesList = $('profileIssuesList');
    issuesList.innerHTML = '';
    (data.issues || []).forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      issuesList.appendChild(li);
    });

    const stepsList = $('profileStepsList');
    stepsList.innerHTML = '';
    (data.nextSteps || []).forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      stepsList.appendChild(li);
    });

    $('profileResult').classList.remove('hidden');
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function generateReplies() {
  const incoming = $('incomingComment').value.trim();
  if (!incoming) {
    showBanner('Paste or select a comment/DM first.', 'error');
    return;
  }

  const btn = $('generateRepliesBtn');
  setLoading(btn, true, 'Drafting...');
  try {
    const res = await sendBg({
      type: 'RUN_AI',
      task: 'reply_drafts',
      payload: {
        platform: state.pageData?.platform || 'social',
        tone: $('replyTone').value,
        language: $('replyLanguage').value,
        incomingText: incoming,
        pageSummary: state.pageData
          ? { profileName: state.pageData.profileName, title: state.pageData.title }
          : {}
      }
    });

    const list = $('repliesList');
    list.innerHTML = '';
    (res.data?.replies || []).forEach((item) => {
      const card = document.createElement('div');
      card.className = 'option-card';
      card.innerHTML = `
        <div class="option-top">
          <span class="option-label"></span>
          <div class="option-actions">
            <button class="btn btn-xs btn-secondary insert-reply-btn">Insert</button>
            <button class="btn btn-xs btn-ghost copy-reply-btn">Copy</button>
          </div>
        </div>
        <div class="option-text"></div>
      `;
      card.querySelector('.option-label').textContent = item.tone || 'Reply';
      card.querySelector('.option-text').textContent = item.text || '';
      card.querySelector('.copy-reply-btn').addEventListener('click', () => copyText(item.text));
      card.querySelector('.insert-reply-btn').addEventListener('click', async () => {
        try {
          await sendBg({ type: 'FILL_REPLY', text: item.text });
          showBanner('Reply inserted into the page.');
        } catch (err) {
          showBanner(err.message, 'error');
        }
      });
      list.appendChild(card);
    });

    $('repliesResult').classList.remove('hidden');
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function refreshQueueTab() {
  const accountsList = $('cloudAccountsList');
  const jobsList = $('cloudJobsList');

  try {
    const platRes = await cloudFetch('/api/platforms');
    accountsList.innerHTML = '';
    for (const plat of ['youtube', 'instagram', 'linkedin']) {
      const conn = platRes.connections?.[plat] || {};
      const configured = platRes.oauthConfigured?.[plat];
      const row = document.createElement('div');
      row.className = 'option-card';
      row.innerHTML = `
        <div class="option-top">
          <div>
            <span class="option-label" style="text-transform:capitalize">${plat}</span>
            <div class="muted" style="font-size:11px">${conn.connected ? `Connected: ${conn.accountName}` : configured ? 'Ready to connect' : 'Add OAuth keys in backend/.env (Dry-run active)'}</div>
          </div>
          <button class="btn btn-xs ${conn.connected ? 'btn-ghost' : 'btn-secondary'}"></button>
        </div>
      `;
      const btn = row.querySelector('button');
      btn.className = `btn btn-xs ${conn.connected ? 'btn-ghost' : configured ? 'btn-secondary' : 'btn-ghost'}`;
      btn.textContent = conn.connected ? 'Disconnect' : configured ? 'Connect' : 'Setup OAuth';
      btn.addEventListener('click', async () => {
        if (conn.connected) {
          await cloudFetch(`/api/oauth/${plat}/disconnect`, { method: 'POST' });
          refreshQueueTab();
        } else if (!configured) {
          const needed = {
            youtube: 'YOUTUBE_CLIENT_ID & YOUTUBE_CLIENT_SECRET',
            instagram: 'META_APP_ID & META_APP_SECRET',
            linkedin: 'LINKEDIN_CLIENT_ID & LINKEDIN_CLIENT_SECRET'
          }[plat];
          showBanner(`Add ${needed} in Render Environment to connect ${plat}.`, 'error');
        } else {
          const tok = state.settings?.accessToken?.trim()
            ? `?token=${encodeURIComponent(state.settings.accessToken.trim())}`
            : '';
          chrome.tabs.create({ url: `${getBackendBase()}/api/oauth/${plat}/start${tok}` });
        }
      });
      accountsList.appendChild(row);
    }

    const jobsRes = await cloudFetch('/api/jobs');
    jobsList.innerHTML = '';
    if (!jobsRes.jobs?.length) {
      jobsList.innerHTML = '<div class="muted">No automation jobs yet.</div>';
      return;
    }
    jobsRes.jobs.slice(0, 12).forEach((job) => {
      const card = document.createElement('div');
      card.className = 'option-card';
      card.innerHTML = `
        <div class="option-top">
          <div style="display:flex;align-items:center;gap:6px">
            <span class="badge ${job.status}">${job.status}</span>
            <span class="option-label">${(job.platforms || []).join(', ')}</span>
          </div>
          <button class="btn btn-xs btn-ghost">Delete</button>
        </div>
        <div class="option-text" style="font-size:11.5px"></div>
      `;
      card.querySelector('.option-text').textContent = job.content?.title || job.topic || job.mediaName || 'Job';
      card.querySelector('button').addEventListener('click', async () => {
        await cloudFetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' });
        refreshQueueTab();
      });
      jobsList.appendChild(card);
    });
  } catch {
    accountsList.innerHTML = `<div class="muted">Start or connect Nexus Cloud Backend (${getBackendBase()}) to manage OAuth accounts &amp; automation queue.</div>`;
    jobsList.innerHTML = '';
  }
}

async function loadSettings() {
  const res = await sendBg({ type: 'GET_SETTINGS' });
  const s = res.settings;
  state.settings = s;
  $('setAiProvider').value = s.aiProvider || 'gemini';
  $('setAiApiKey').value = s.aiApiKey || '';
  $('quickGeminiKeyInput').value = s.aiApiKey || '';
  $('setAiModel').value = s.aiModel || '';
  $('setBackendUrl').value = s.backendUrl || 'http://localhost:8787';
  $('setAccessToken').value = s.accessToken || '';
  $('setOfflineDemo').checked = s.offlineDemoFallback !== false;
  $('setNiche').value = s.creatorNiche || '';
  $('setBrandVoice').value = s.brandVoice || '';
  await refreshCloudStatus();
}

let autoSaveTimer = null;
function autoSaveSettings(checkCloudAfter = false) {
  $('settingsSaveBadge').textContent = 'Saving...';
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    const next = {
      aiProvider: $('setAiProvider').value,
      aiApiKey: $('setAiApiKey').value.trim(),
      aiModel: $('setAiModel').value.trim(),
      backendUrl: $('setBackendUrl').value.trim().replace(/\/+$/, '') || 'http://localhost:8787',
      accessToken: $('setAccessToken').value.trim(),
      offlineDemoFallback: $('setOfflineDemo').checked,
      creatorNiche: $('setNiche').value.trim(),
      brandVoice: $('setBrandVoice').value.trim()
    };
    const res = await sendBg({ type: 'SAVE_SETTINGS', settings: next });
    state.settings = res.settings;
    $('settingsSaveBadge').textContent = 'Auto-saved ✓';
    if (checkCloudAfter) await refreshCloudStatus();
  }, 250);
}

async function connectCustomBackendUrl() {
  const rawUrl = $('setBackendUrl').value.trim().replace(/\/+$/, '') || 'http://localhost:8787';
  try {
    const parsed = new URL(rawUrl);
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      await chrome.permissions.request({ origins: [`${parsed.origin}/*`] });
    }
    autoSaveSettings(true);
    showBanner(`Connected to ${parsed.origin}`);
  } catch {
    showBanner('Enter a valid Cloud Backend URL (e.g., https://nexus-cloud-backend.onrender.com)', 'error');
  }
}

function wireEvents() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => setOpMode(btn.dataset.opMode));
  });

  $('settingsToggleBtn').addEventListener('click', () => {
    const isSettingsOpen = $('tab-settings').classList.contains('active');
    switchTab(isSettingsOpen ? state.lastActiveTab : 'settings');
  });
  $('closeSettingsBtn').addEventListener('click', () => switchTab(state.lastActiveTab));

  // Auto-save every field in the API & Settings panel
  ['setAiProvider', 'setOfflineDemo'].forEach((id) => {
    $(id).addEventListener('change', () => autoSaveSettings(true));
  });
  ['setAiApiKey', 'setAiModel', 'setNiche', 'setBrandVoice', 'setAccessToken'].forEach((id) => {
    $(id).addEventListener('input', () => autoSaveSettings(id === 'setAiApiKey' || id === 'setAccessToken'));
  });
  $('setBackendUrl').addEventListener('input', () => autoSaveSettings(false));
  $('grantUrlPermBtn').addEventListener('click', connectCustomBackendUrl);

  $('toggleExtKeyBtn').addEventListener('click', () => {
    const input = $('setAiApiKey');
    const isPass = input.type === 'password';
    input.type = isPass ? 'text' : 'password';
    $('toggleExtKeyBtn').textContent = isPass ? 'Hide' : 'Show';
  });

  $('quickGeminiKeyInput').addEventListener('input', (e) => {
    const val = e.target.value;
    $('setAiApiKey').value = val;
    if (val.trim()) {
      $('setAiProvider').value = 'gemini';
    }
    $('quickSaveBadge').textContent = 'Auto-saved ✓';
    autoSaveSettings(true);
  });
  $('quickGeminiKeyInput').addEventListener('blur', () => refreshCloudStatus());
  $('setAiApiKey').addEventListener('input', (e) => {
    $('quickGeminiKeyInput').value = e.target.value;
  });
  $('quickOpenApiBtn').addEventListener('click', () => switchTab('settings'));

  $('scanBtn').addEventListener('click', () => scanActivePage(false));
  $('rescanBtn2').addEventListener('click', () => scanActivePage(false));
  $('refreshQueueBtn').addEventListener('click', refreshQueueTab);
  $('openWebAppBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: getBackendBase() });
  });

  $('mediaFileInput').addEventListener('change', (e) => handleMediaSelect(e.target.files?.[0]));
  $('mediaDropzone').addEventListener('dragover', (e) => e.preventDefault());
  $('mediaDropzone').addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleMediaSelect(file);
  });
  $('clearMediaBtn').addEventListener('click', clearMedia);
  $('attachToPageBtn').addEventListener('click', attachSelectedFileToPage);

  $('generateUploadBtn').addEventListener('click', generateUploadPack);
  $('runAutomateBtn').addEventListener('click', runCompleteAutomate);
  $('autofillAllBtn').addEventListener('click', autofillUploadOnPage);

  $('auditProfileBtn').addEventListener('click', auditProfile);
  $('generateRepliesBtn').addEventListener('click', generateReplies);

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.target);
      if (target) copyText(target.value);
    });
  });
}

(async function init() {
  wireEvents();
  await loadSettings();
  await scanActivePage(true);
})();
