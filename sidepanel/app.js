import { saveMediaBlob } from '../lib/media-db.js';
import { renderGraphicPng, renderShortVideoWebm } from '../lib/media-generator.js';

const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

const state = {
  pageData: null,
  settings: null,
  autopilot: null,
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

function showBanner(msg, type = 'success', sticky = false) {
  const banner = $('statusBanner');
  banner.textContent = msg;
  banner.className = `status-banner ${type}`;
  clearTimeout(showBanner._timer);
  if (!sticky && type !== 'error') {
    showBanner._timer = setTimeout(() => {
      banner.className = 'status-banner hidden';
    }, 6500);
  }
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

function syncAutomateUi() {
  const isAuto = state.opMode === 'automate';
  $('manualPlatformWrap').classList.toggle('hidden', isAuto);
  $('autoPlatformsWrap').classList.toggle('hidden', !isAuto);
  $('autoTopicModeWrap').classList.toggle('hidden', !isAuto);
  $('autoOptionsWrap').classList.toggle('hidden', !isAuto);
  $('manualActionRow').classList.toggle('hidden', isAuto);
  $('automateActionRow').classList.toggle('hidden', !isAuto);

  const topicMode = $('autoTopicMode').value;
  $('topicFieldWrap').classList.toggle('hidden', isAuto && topicMode === 'auto');

  const schedType = $('autoScheduleType').value;
  $('autoOnceWrap').classList.toggle('hidden', !isAuto || schedType !== 'once');
  $('autoRecurringWrap').classList.toggle('hidden', !isAuto || (schedType !== 'daily' && schedType !== 'weekly'));
  $('autoWeekdayWrap').classList.toggle('hidden', !isAuto || schedType !== 'weekly');

  const mediaChoice = $('autoMediaKind').value;
  const showFilePicker = !isAuto || mediaChoice === 'selected';
  $('manualMediaWrap').classList.toggle('hidden', !showFilePicker);

  if (!isAuto) {
    $('runAutomateBtn').textContent = 'Run / Start Autopilot';
  } else if (schedType === 'now') {
    $('runAutomateBtn').textContent = 'Run Now Across Platforms';
  } else if (schedType === 'once') {
    $('runAutomateBtn').textContent = 'Schedule One-Time Post';
  } else {
    $('runAutomateBtn').textContent = `Save & Start ${schedType === 'weekly' ? 'Weekly' : 'Daily'} Autopilot`;
  }
}

function setOpMode(mode) {
  state.opMode = mode;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.opMode === mode);
  });
  syncAutomateUi();
}

function renderSetupSummary() {
  const s = state.settings || {};
  const bar = $('setupSummaryBar');
  const txt = $('setupSummaryText');
  if (s.creatorNiche || s.contentPillars) {
    bar.classList.remove('hidden');
    txt.textContent = `Setup: ${s.contentType || 'General'} • ${s.creatorNiche || s.contentPillars}`;
  } else {
    bar.classList.remove('hidden');
    txt.textContent = 'Tip: Set your Content Type & Niche in Setup & API for smart auto-topics.';
  }
}

function renderAutopilotCard() {
  const ap = state.autopilot;
  const card = $('autopilotStatusCard');
  if (!ap?.enabled) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  const freqLabel = ap.frequency === 'weekly' ? 'Weekly' : 'Daily';
  $('autopilotHeadline').textContent = ap.paused
    ? `${freqLabel} Autopilot (Paused)`
    : `${freqLabel} Autopilot Active`;
  $('autopilotPauseBtn').textContent = ap.paused ? 'Resume' : 'Pause';
  $('autopilotNextRun').textContent = ap.paused
    ? 'Paused — click Resume to re-enable'
    : `Next: ${ap.nextRunAt ? new Date(ap.nextRunAt).toLocaleString() : ap.timeOfDay} • ${(ap.platforms || []).join(', ')} • ${ap.mediaKind || 'text'}`;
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

async function generateAiMediaPreview(kind) {
  const btn = kind === 'video' ? $('genAiVideoBtn') : $('genAiImageBtn');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = kind === 'video' ? 'Rendering video...' : 'Rendering PNG...';

  try {
    const res = await sendBg({
      type: 'RUN_AI',
      task: 'upload_pack',
      payload: {
        platform: $('uploadPlatform').value,
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        topic: $('uploadTopic').value,
        autoPickTopic: !$('uploadTopic').value.trim()
      }
    });
    const d = res.data || {};
    if (d.pickedTopic && !$('uploadTopic').value.trim()) {
      $('uploadTopic').value = d.pickedTopic;
    }
    const visual = d.visual || {
      theme: 'indigo',
      badge: state.settings?.contentType || 'NEXUS',
      headline: d.title || $('uploadTopic').value || 'Creator Insight',
      points: [d.caption?.slice(0, 60) || 'Actionable breakdown'],
      cta: 'Follow for more!'
    };
    const brandLabel = state.settings?.creatorNiche || state.settings?.contentType || 'Nexus';
    const file =
      kind === 'video'
        ? await renderShortVideoWebm(visual, brandLabel)
        : await renderGraphicPng(visual, brandLabel);

    handleMediaSelect(file);
    showBanner(`Generated ${file.name} (${formatBytes(file.size)})`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function attachSelectedFileToPage() {
  const file = state.selectedFile;
  if (!file) return;

  if (file.size > MAX_MEDIA_BYTES) {
    showBanner(
      `File is ${formatBytes(file.size)} (>100 MB). Drop very large videos directly into the site's upload box.`,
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
  setLoading(btn, true, 'Running...');
  try {
    const platform = $('uploadPlatform').value;
    const file = state.selectedFile;
    let mediaJobId = '';
    let oversizedMedia = false;

    if (file) {
      if (file.size <= MAX_MEDIA_BYTES) {
        mediaJobId = `manual-${crypto.randomUUID()}`;
        await saveMediaBlob(mediaJobId, file);
      } else {
        oversizedMedia = true;
      }
    }

    const aiRes = await sendBg({
      type: 'RUN_AI',
      task: 'upload_pack',
      payload: {
        platform,
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        topic: $('uploadTopic').value,
        autoPickTopic: !$('uploadTopic').value.trim(),
        mediaName: file?.name || '',
        mediaType: file?.type || '',
        mediaSize: file ? formatBytes(file.size) : '',
        pageSummary: state.pageData
          ? { profileName: state.pageData.profileName, handle: state.pageData.handle }
          : {}
      }
    });

    const data = aiRes.data || {};
    const content = {
      title: data.title || '',
      caption: data.caption || '',
      hashtags: data.hashtags || '',
      tags: data.tags || ''
    };

    const runRes = await sendBg({
      type: 'RUN_MANUAL_IN_BROWSER',
      payload: {
        platform,
        mediaJobId,
        autoSubmit: $('autoSubmitToggle').checked,
        content
      }
    });

    const notes = runRes.notes?.join(', ') || runRes.status || 'done';
    const mediaLabel = file?.name || '';

    resetComposerAfterRun();
    await scanActivePage(true);

    showBanner(
      oversizedMedia
        ? `Opened ${platform} (${notes}). Drop "${mediaLabel}" (>100 MB) into the site's upload box.`
        : runRes.status === 'auto_posted'
          ? `${platform}: Auto-posted (${notes}) (refreshed)`
          : `${platform}: ${notes} — review & click Publish (refreshed)`,
      'success',
      true
    );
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
    showBanner('Select at least one target platform.', 'error');
    return;
  }

  const schedType = $('autoScheduleType').value;
  const topicMode = $('autoTopicMode').value;
  const mediaChoice = $('autoMediaKind').value;
  const autoSubmit = $('autoSubmitToggle').checked;

  const btn = $('runAutomateBtn');

  // 1. Recurring Daily / Weekly Autopilot setup
  if (schedType === 'daily' || schedType === 'weekly') {
    setLoading(btn, true, 'Saving Autopilot...');
    try {
      const res = await sendBg({
        type: 'SAVE_AUTOPILOT',
        autopilot: {
          enabled: true,
          paused: false,
          frequency: schedType,
          timeOfDay: $('autoTimeOfDay').value || '18:00',
          dayOfWeek: Number($('autoWeekday').value || 1),
          platforms,
          mediaKind: mediaChoice === 'selected' ? 'image' : mediaChoice,
          autoSubmit
        }
      });
      state.autopilot = res.autopilot;
      renderAutopilotCard();
      await refreshQueueTab();
      showBanner(
        `${schedType === 'weekly' ? 'Weekly' : 'Daily'} Autopilot active! Next post: ${new Date(res.autopilot.nextRunAt).toLocaleString()}`,
        'success',
        true
      );
    } catch (err) {
      showBanner(err.message, 'error');
    } finally {
      setLoading(btn, false);
    }
    return;
  }

  // 2. Immediate or One-Time Scheduled Complete Automate run
  setLoading(btn, true, schedType === 'once' ? 'Scheduling...' : 'Running Autopilot...');
  try {
    const jobId = crypto.randomUUID();
    const customTopic = topicMode === 'custom' ? $('uploadTopic').value.trim() : '';
    const file = mediaChoice === 'selected' ? state.selectedFile : null;
    let hasMediaBlob = false;
    let oversizedMedia = false;

    if (file) {
      if (file.size <= MAX_MEDIA_BYTES) {
        await saveMediaBlob(jobId, file);
        hasMediaBlob = true;
      } else {
        oversizedMedia = true;
      }
    }

    const scheduledVal = schedType === 'once' ? $('autoScheduleAt').value : '';
    const scheduledAt = scheduledVal ? new Date(scheduledVal).toISOString() : null;
    const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 5000);

    let content = { title: '', caption: '', hashtags: '', tags: '' };
    let visual = null;
    let pickedTopic = customTopic;

    if (!isScheduled) {
      const aiRes = await sendBg({
        type: 'RUN_AI',
        task: 'upload_pack',
        payload: {
          platform: platforms[0] || 'youtube',
          language: $('uploadLanguage').value,
          tone: $('uploadTone').value,
          topic: customTopic,
          autoPickTopic: !customTopic,
          mediaName: file?.name || '',
          mediaType: file?.type || '',
          mediaSize: file ? formatBytes(file.size) : ''
        }
      });
      const d = aiRes.data || {};
      pickedTopic = customTopic || d.pickedTopic || '';
      visual = d.visual || null;
      content = {
        title: d.title || '',
        caption: d.caption || '',
        hashtags: d.hashtags || '',
        tags: d.tags || ''
      };

      // Render AI PNG or short WebM video right in Side Panel when requested
      if (!hasMediaBlob && (mediaChoice === 'image' || mediaChoice === 'video')) {
        const brandLabel = state.settings?.creatorNiche || state.settings?.contentType || 'Nexus';
        const renderedFile =
          mediaChoice === 'video'
            ? await renderShortVideoWebm(visual || { headline: content.title }, brandLabel)
            : await renderGraphicPng(visual || { headline: content.title }, brandLabel);
        await saveMediaBlob(jobId, renderedFile);
        hasMediaBlob = true;
      }
    }

    const res = await sendBg({
      type: 'CREATE_LOCAL_JOB',
      job: {
        id: jobId,
        createdAt: new Date().toISOString(),
        status: isScheduled ? 'scheduled' : 'running',
        scheduledAt,
        platforms,
        topic: pickedTopic,
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        mediaKind: mediaChoice === 'selected' ? 'none' : mediaChoice,
        mediaName: file?.name || '',
        mediaType: file?.type || '',
        hasMediaBlob,
        autoSubmit,
        visual,
        content
      }
    });

    const job = res.job;
    const summaryNotes = Object.entries(job.results || {})
      .map(([p, r]) => `${p}: ${r.notes?.join(', ') || r.status || r.error || 'done'}`)
      .join(' | ');

    resetComposerAfterRun();
    await scanActivePage(true);
    await refreshQueueTab();

    showBanner(
      isScheduled
        ? `Scheduled in Chrome for ${new Date(scheduledAt).toLocaleString()}`
        : oversizedMedia
          ? `Opened dialog (${summaryNotes}). Drop "${file.name}" (>100 MB) into the upload box.`
          : `${job.status}: ${summaryNotes || platforms.join(', ')} (refreshed)`,
      job.status === 'failed' ? 'error' : 'success',
      true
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

async function loadSettingsAndAutopilot() {
  const [setRes, apRes] = await Promise.all([
    sendBg({ type: 'GET_SETTINGS' }),
    sendBg({ type: 'GET_AUTOPILOT' })
  ]);
  const s = setRes.settings;
  state.settings = s;
  state.autopilot = apRes.autopilot;

  $('setContentType').value = s.contentType || 'Educational / Tips';
  $('setPrefLang').value = s.preferredLanguage || 'English';
  $('setPrefTone').value = s.preferredTone || 'Engaging';
  $('setNiche').value = s.creatorNiche || '';
  $('setAudience').value = s.targetAudience || '';
  $('setPillars').value = s.contentPillars || '';
  $('setBrandVoice').value = s.brandVoice || '';

  $('uploadLanguage').value = s.preferredLanguage || 'English';
  $('uploadTone').value = s.preferredTone || 'Engaging';

  $('setAiProvider').value = s.aiProvider || 'gemini';
  $('setAiApiKey').value = s.aiApiKey || '';
  $('quickGeminiKeyInput').value = s.aiApiKey || '';
  $('setAiModel').value = s.aiModel || '';
  $('setBackendUrl').value = s.backendUrl || 'http://localhost:8787';
  $('setAccessToken').value = s.accessToken || '';
  $('setOfflineDemo').checked = s.offlineDemoFallback !== false;

  renderSetupSummary();
  renderAutopilotCard();
  await refreshStatusBadge();
}

let autoSaveTimer = null;
function autoSaveSettings(checkAfter = false) {
  $('settingsSaveBadge').textContent = 'Saving...';
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    const next = {
      contentType: $('setContentType').value,
      preferredLanguage: $('setPrefLang').value,
      preferredTone: $('setPrefTone').value,
      creatorNiche: $('setNiche').value.trim(),
      targetAudience: $('setAudience').value.trim(),
      contentPillars: $('setPillars').value.trim(),
      brandVoice: $('setBrandVoice').value.trim(),
      aiProvider: $('setAiProvider').value,
      aiApiKey: $('setAiApiKey').value.trim(),
      aiModel: $('setAiModel').value.trim(),
      backendUrl: $('setBackendUrl').value.trim().replace(/\/+$/, '') || 'http://localhost:8787',
      accessToken: $('setAccessToken').value.trim(),
      offlineDemoFallback: $('setOfflineDemo').checked
    };
    const res = await sendBg({ type: 'SAVE_SETTINGS', settings: next });
    state.settings = res.settings;
    $('settingsSaveBadge').textContent = 'Auto-saved ✓';
    renderSetupSummary();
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
  $('editSetupBtn').addEventListener('click', () => switchTab('settings'));
  $('closeSettingsBtn').addEventListener('click', () => switchTab(state.lastActiveTab));

  ['autoTopicMode', 'autoMediaKind', 'autoScheduleType'].forEach((id) => {
    $(id).addEventListener('change', syncAutomateUi);
  });

  $('autopilotRunNowBtn').addEventListener('click', async () => {
    const btn = $('autopilotRunNowBtn');
    setLoading(btn, true, 'Running...');
    try {
      const res = await sendBg({ type: 'RUN_AUTOPILOT_NOW' });
      state.autopilot = res.autopilot;
      renderAutopilotCard();
      await refreshQueueTab();
      showBanner(`Autopilot ran: ${res.job?.status || 'done'}`, 'success', true);
    } catch (err) {
      showBanner(err.message, 'error');
    } finally {
      setLoading(btn, false);
    }
  });

  $('autopilotPauseBtn').addEventListener('click', async () => {
    const res = await sendBg({
      type: 'SAVE_AUTOPILOT',
      autopilot: { paused: !state.autopilot?.paused }
    });
    state.autopilot = res.autopilot;
    renderAutopilotCard();
  });

  $('autopilotStopBtn').addEventListener('click', async () => {
    const res = await sendBg({
      type: 'SAVE_AUTOPILOT',
      autopilot: { enabled: false, paused: false }
    });
    state.autopilot = res.autopilot;
    renderAutopilotCard();
    showBanner('Autopilot stopped.');
  });

  ['setAiProvider', 'setOfflineDemo', 'setContentType', 'setPrefLang', 'setPrefTone'].forEach((id) => {
    $(id).addEventListener('change', () => autoSaveSettings(true));
  });
  ['setAiApiKey', 'setAiModel', 'setNiche', 'setAudience', 'setPillars', 'setBrandVoice', 'setAccessToken'].forEach((id) => {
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

  $('genAiImageBtn').addEventListener('click', () => generateAiMediaPreview('image'));
  $('genAiVideoBtn').addEventListener('click', () => generateAiMediaPreview('video'));

  $('generateUploadBtn').addEventListener('click', generateUploadPack);
  $('runAutomateBtn').addEventListener('click', runCompleteAutomate);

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
  syncAutomateUi();
  await loadSettingsAndAutopilot();
  await scanActivePage(true);
})();
