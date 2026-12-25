import { saveMediaBlob } from '../lib/media-db.js';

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

async function refreshStatusBadge() {
  const badge = $('modeBadge');
  const hasUserKey = Boolean(state.settings?.aiApiKey?.trim());
  const provider = state.settings?.aiProvider || 'gemini';
  const isServerMode = provider === 'server';

  $('optionalServerCard').classList.toggle('hidden', !isServerMode);

  const isTypingQuick = document.activeElement === $('quickGeminiKeyInput');
  if (!isTypingQuick) {
    $('quickApiBar').classList.toggle('hidden', hasUserKey || isServerMode);
  }

  if (hasUserKey && !isServerMode) {
    badge.textContent = `Your ${provider.toUpperCase()} Key ✓`;
    return;
  }

  if (isServerMode) {
    try {
      const { health } = await sendBg({ type: 'CHECK_CLOUD' });
      badge.textContent = health.aiConfigured ? 'Custom API Server ✓' : 'Server Connected (No Key)';
    } catch {
      badge.textContent = 'Custom Server Offline';
    }
    return;
  }

  badge.textContent = state.settings?.offlineDemoFallback ? 'Demo Mode (add Gemini key)' : 'No API Key';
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

  const MAX_BRIDGE_BYTES = 30 * 1024 * 1024;
  if (file.size > MAX_BRIDGE_BYTES) {
    showBanner(
      `File is ${formatBytes(file.size)}. For videos over 30 MB, drag/select it directly in the site's upload box, then click Autofill on Page.`,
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
    showBanner(data.isDemo ? 'Generated in Demo Mode (enter your Gemini API key above).' : `Generated with ${(data.provider || 'AI').toUpperCase()}!`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

function resetComposerAfterRun() {
  $('uploadTopic').value = '';
  $('autoScheduleAt').value = '';
  clearMedia();
  $('uploadResult').classList.add('hidden');
  $('outTitle').value = '';
  $('outCaption').value = '';
  $('outHashtags').value = '';
  $('outTags').value = '';
  $('outTipBox').textContent = '';
}

async function runCompleteAutomate() {
  const platforms = Array.from(document.querySelectorAll('input[name="autoPlat"]:checked')).map((el) => el.value);
  if (!platforms.length) {
    showBanner('Select at least one target tab in your browser.', 'error');
    return;
  }

  const btn = $('runAutomateBtn');
  setLoading(btn, true, 'Running in Chrome...');
  try {
    const jobId = crypto.randomUUID();
    const file = state.selectedFile;
    let hasMediaBlob = false;
    let oversizedMedia = false;

    if (file) {
      if (file.size <= 30 * 1024 * 1024) {
        await saveMediaBlob(jobId, file);
        hasMediaBlob = true;
      } else {
        oversizedMedia = true;
      }
    }

    const scheduledVal = $('autoScheduleAt').value;
    const scheduledAt = scheduledVal ? new Date(scheduledVal).toISOString() : null;
    const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 5000);

    // Pre-generate metadata right away if immediate, or on alarm trigger if scheduled
    let content = { title: '', caption: '', hashtags: '', tags: '' };
    if (!isScheduled) {
      const aiRes = await sendBg({
        type: 'RUN_AI',
        task: 'upload_pack',
        payload: {
          platform: platforms[0] || 'youtube',
          language: $('uploadLanguage').value,
          tone: $('uploadTone').value,
          topic: $('uploadTopic').value,
          mediaName: file?.name || '',
          mediaType: file?.type || '',
          mediaSize: file ? formatBytes(file.size) : '',
          pageSummary: state.pageData
            ? { profileName: state.pageData.profileName, handle: state.pageData.handle }
            : {}
        }
      });
      const d = aiRes.data || {};
      content = {
        title: d.title || '',
        caption: d.caption || '',
        hashtags: d.hashtags || '',
        tags: d.tags || ''
      };
      $('outTitle').value = content.title;
      $('outCaption').value = content.caption;
      $('outHashtags').value = content.hashtags;
      $('outTags').value = content.tags;
      $('uploadResult').classList.remove('hidden');
    }

    const res = await sendBg({
      type: 'CREATE_LOCAL_JOB',
      job: {
        id: jobId,
        createdAt: new Date().toISOString(),
        status: isScheduled ? 'scheduled' : 'running',
        scheduledAt,
        platforms,
        topic: $('uploadTopic').value,
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        mediaName: file?.name || '',
        mediaType: file?.type || '',
        hasMediaBlob,
        autoSubmit: $('autoSubmitToggle').checked,
        content
      }
    });

    const job = res.job;
    const summaryNotes = Object.entries(job.results || {})
      .map(([p, r]) => `${p}: ${r.notes?.join(', ') || r.status || r.error || 'done'}`)
      .join(' | ');
    const mediaLabel = file?.name || '';

    // Auto-refresh extension state after run so it's clean and ready for the next upload
    resetComposerAfterRun();
    await scanActivePage(true);
    await refreshQueueTab();

    showBanner(
      isScheduled
        ? `Scheduled in Chrome for ${new Date(scheduledAt).toLocaleString()}`
        : oversizedMedia
          ? `Opened dialog (${summaryNotes}). Drop "${mediaLabel}" (>30 MB) into the site's upload box.`
          : `${job.status}: ${summaryNotes || platforms.join(', ')} (refreshed)`,
      job.status === 'failed' ? 'error' : 'success'
    );
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    setLoading(btn, false);
  }
}

async function autofillUploadOnPage() {
  const btn = $('autofillAllBtn');
  setLoading(btn, true, 'Uploading & Filling...');
  try {
    const platform = $('uploadPlatform').value;
    const file = state.selectedFile;
    let mediaJobId = '';
    let oversizedMedia = false;

    if (file) {
      if (file.size <= 30 * 1024 * 1024) {
        mediaJobId = `manual-${crypto.randomUUID()}`;
        await saveMediaBlob(mediaJobId, file);
      } else {
        oversizedMedia = true;
      }
    }

    const res = await sendBg({
      type: 'RUN_MANUAL_IN_BROWSER',
      payload: {
        platform,
        mediaJobId,
        content: {
          title: $('outTitle').value,
          caption: $('outCaption').value,
          hashtags: $('outHashtags').value,
          tags: $('outTags').value
        }
      }
    });

    const notes = res.notes?.join(', ') || res.status || 'done';
    const mediaLabel = file?.name || '';

    resetComposerAfterRun();
    await scanActivePage(true);

    showBanner(
      oversizedMedia
        ? `Opened ${platform} (${notes}). Drop "${mediaLabel}" (>30 MB) into the site's upload box.`
        : `${platform}: ${notes} — review & click Publish on the site`
    );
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
  const sessionsList = $('browserSessionsList');
  const jobsList = $('localJobsList');

  try {
    const sessRes = await sendBg({ type: 'GET_BROWSER_SESSIONS' });
    sessionsList.innerHTML = '';
    for (const [plat, label] of [
      ['youtube', 'YouTube Studio'],
      ['instagram', 'Instagram'],
      ['linkedin', 'LinkedIn']
    ]) {
      const info = sessRes.sessions?.[plat] || {};
      const row = document.createElement('div');
      row.className = 'option-card';
      row.innerHTML = `
        <div class="option-top">
          <div>
            <span class="option-label">${label}</span>
            <div class="muted" style="font-size:11px">${info.tabOpen ? 'Tab open in Chrome ✓ (uses your login)' : 'Click Open to sign in / focus tab'}</div>
          </div>
          <button class="btn btn-xs ${info.tabOpen ? 'btn-ghost' : 'btn-secondary'}"></button>
        </div>
      `;
      const btn = row.querySelector('button');
      btn.textContent = info.tabOpen ? 'Focus Tab' : 'Open';
      btn.addEventListener('click', async () => {
        await sendBg({ type: 'OPEN_PLATFORM_TAB', platform: plat });
        refreshQueueTab();
      });
      sessionsList.appendChild(row);
    }

    const jobsRes = await sendBg({ type: 'GET_LOCAL_JOBS' });
    const jobs = jobsRes.jobs || [];
    jobsList.innerHTML = '';
    if (!jobs.length) {
      jobsList.innerHTML = '<div class="muted">No local automation jobs yet.</div>';
      return;
    }
    jobs.slice(0, 15).forEach((job) => {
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
        await sendBg({ type: 'DELETE_LOCAL_JOB', id: job.id });
        refreshQueueTab();
      });
      jobsList.appendChild(card);
    });
  } catch (err) {
    sessionsList.innerHTML = `<div class="muted">${err.message}</div>`;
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
  await refreshStatusBadge();
}

let autoSaveTimer = null;
function autoSaveSettings(checkAfter = false) {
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
    if (checkAfter) await refreshStatusBadge();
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
    showBanner(`Allowed ${parsed.origin}`);
  } catch {
    showBanner('Enter a valid URL (e.g., https://your-service.onrender.com)', 'error');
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
    if (val.trim()) $('setAiProvider').value = 'gemini';
    $('quickSaveBadge').textContent = 'Auto-saved ✓';
    autoSaveSettings(true);
  });
  $('quickGeminiKeyInput').addEventListener('blur', () => refreshStatusBadge());
  $('setAiApiKey').addEventListener('input', (e) => {
    $('quickGeminiKeyInput').value = e.target.value;
  });
  $('quickOpenApiBtn').addEventListener('click', () => switchTab('settings'));

  $('scanBtn').addEventListener('click', () => scanActivePage(false));
  $('rescanBtn2').addEventListener('click', () => scanActivePage(false));
  $('refreshQueueBtn').addEventListener('click', refreshQueueTab);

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
