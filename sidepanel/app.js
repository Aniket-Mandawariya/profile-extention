import { saveMediaBlob } from '../lib/media-db.js';
import { renderGraphicPng, renderShortVideoWebm } from '../lib/media-generator.js';

const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

const state = {
  pageData: null,
  settings: null,
  autopilot: null,
  selectedFile: null,
  selectedMediaUrl: null,
  selectedThumb: null,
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
    }, 6000);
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
  if (tabName === 'profile' || tabName === 'replies') {
    scanActivePage(true);
  }
}

function isVideoFile(file) {
  return Boolean(file && (file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.name || '')));
}

function isImageFile(file) {
  return Boolean(file && (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name || '')));
}

function syncPlatformUi() {
  const checked = Array.from(document.querySelectorAll('input[name="autoPlat"]:checked')).map((el) => el.value);
  const hasYt = checked.includes('youtube');
  const hasIg = checked.includes('instagram');
  const hasLi = checked.includes('linkedin');
  const liOnly = hasLi && !hasYt && !hasIg;

  $('youtubeOptionsBox').classList.toggle('hidden', !hasYt);
  $('instagramOptionsBox').classList.toggle('hidden', !hasIg);
  $('linkedinOptionsBox').classList.toggle('hidden', !hasLi);

  $('mediaLinkedInNotice').classList.toggle('hidden', !hasLi);
  if (hasLi) {
    $('mediaLinkedInNotice').textContent = liOnly
      ? 'Auto file/document upload is disabled for LinkedIn — you have to attach files or documents manually on LinkedIn.'
      : 'LinkedIn auto file upload is disabled — media will upload to YouTube/Instagram only; attach files manually on LinkedIn.';
  }

  $('mediaDropzone').classList.toggle('is-disabled', liOnly);
  $('mediaFileInput').disabled = liOnly;
  $('genAiImageBtn').disabled = liOnly;
  $('genAiVideoBtn').disabled = liOnly;
  $('autoMediaKind').disabled = liOnly;
  if (liOnly) {
    $('autoMediaKind').value = 'none';
    if (state.selectedFile) clearMedia();
  }

  $('mediaFieldLabel').textContent = liOnly
    ? 'Media Upload (Disabled for LinkedIn)'
    : hasYt && !hasIg
      ? 'Video Upload (MP4 / WebM / MOV)'
      : hasIg && !hasYt
        ? 'Media Upload (Video / Image)'
        : 'Media (Video / Image / Document)';

  $('mediaFileInput').accept =
    hasYt && !hasIg
      ? 'video/*,.mp4,.mov,.webm,.mkv,.avi,.m4v'
      : hasIg && !hasYt
        ? 'video/*,image/*'
        : 'video/*,image/*,.pdf,.doc,.docx,.ppt,.pptx,.txt';
}

function showProgress(step, total, label) {
  const box = $('progressBox');
  box.classList.remove('hidden');
  const pct = Math.max(8, Math.min(100, Math.round((step / Math.max(1, total)) * 100)));
  $('progressLabel').textContent = label || 'Working...';
  $('progressStepText').textContent = `${step}/${total}`;
  $('progressFill').style.width = `${pct}%`;
}

function hideProgress() {
  $('progressBox').classList.add('hidden');
  $('progressFill').style.width = '0%';
}

function setThumbnailFile(file) {
  state.selectedThumb = file || null;
  $('ytThumbName').textContent = file ? file.name : '';
  $('clearYtThumbBtn').classList.toggle('hidden', !file);
  if (!file) $('ytThumbInput').value = '';
}

function syncScheduleUi() {
  const schedType = $('autoScheduleType').value;
  $('autoOnceWrap').classList.toggle('hidden', schedType !== 'once');
  $('autoRecurringWrap').classList.toggle('hidden', schedType !== 'daily' && schedType !== 'weekly');
  $('autoWeekdayWrap').classList.toggle('hidden', schedType !== 'weekly');

  if (schedType === 'now') {
    $('runBtn').textContent = 'Run';
  } else if (schedType === 'once') {
    $('runBtn').textContent = 'Schedule Run';
  } else {
    $('runBtn').textContent = `Save ${schedType === 'weekly' ? 'Weekly' : 'Daily'} Schedule`;
  }
}

function renderSetupSummary() {
  const s = state.settings || {};
  const bar = $('setupSummaryBar');
  const txt = $('setupSummaryText');
  bar.classList.remove('hidden');
  txt.textContent = (s.creatorNiche || s.contentPillars)
    ? `${s.contentType || 'General'} • ${s.creatorNiche || s.contentPillars}`
    : 'Set your niche in Setup for smarter auto-topics';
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
  $('autopilotHeadline').textContent = ap.paused ? `${freqLabel} (Paused)` : `${freqLabel} Schedule Active`;
  $('autopilotPauseBtn').textContent = ap.paused ? 'Resume' : 'Pause';
  $('autopilotNextRun').textContent = ap.paused
    ? 'Paused'
    : `Next: ${ap.nextRunAt ? new Date(ap.nextRunAt).toLocaleString() : ap.timeOfDay}`;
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
    badge.textContent = `${provider.toUpperCase()} Ready ✓`;
    return;
  }

  if (isServerMode) {
    try {
      const { health } = await sendBg({ type: 'CHECK_CLOUD' });
      badge.textContent = health.aiConfigured ? 'Custom Server ✓' : 'Server (No Key)';
    } catch {
      badge.textContent = 'Server Offline';
    }
    return;
  }

  badge.textContent = state.settings?.offlineDemoFallback ? 'Demo Mode (add key)' : 'No API Key';
}

function renderScannedPage(data) {
  state.pageData = data;
  const label = PLATFORM_LABELS[data.platform] || 'Webpage';
  const summaryParts = [
    `Site: ${label}`,
    data.profileName ? `Name: ${data.profileName}` : '',
    data.handle ? `Handle: ${data.handle}` : '',
    data.bio ? `Bio: ${data.bio}` : ''
  ].filter(Boolean);
  $('scannedSummary').textContent = summaryParts.join('\n') || 'Page scanned.';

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
  } catch (err) {
    if (!silent) showBanner(err.message, 'error');
  }
}

async function copyText(text) {
  await navigator.clipboard.writeText(text || '');
  showBanner('Copied.');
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
  const checked = Array.from(document.querySelectorAll('input[name="autoPlat"]:checked')).map((el) => el.value);
  if (checked.includes('linkedin') && !checked.includes('youtube') && !checked.includes('instagram')) {
    showBanner('Auto file/document upload is disabled for LinkedIn — attach it manually on LinkedIn.', 'error');
    return;
  }
  clearMedia();
  state.selectedFile = file;
  state.selectedMediaUrl = URL.createObjectURL(file);

  const container = $('mediaPreviewContainer');
  if (isVideoFile(file)) {
    const video = document.createElement('video');
    video.src = state.selectedMediaUrl;
    video.controls = true;
    video.muted = true;
    container.appendChild(video);
  } else if (isImageFile(file)) {
    const img = document.createElement('img');
    img.src = state.selectedMediaUrl;
    img.alt = file.name;
    container.appendChild(img);
  } else {
    const docBadge = document.createElement('div');
    docBadge.className = 'doc-preview-badge';
    docBadge.textContent = `Document selected: ${file.name} (${formatBytes(file.size)})`;
    container.appendChild(docBadge);
  }

  $('mediaMetaText').textContent = `${file.name} (${formatBytes(file.size)})`;
  $('mediaDropzone').classList.add('hidden');
  $('mediaPreviewBox').classList.remove('hidden');
}

function getPrimaryPlatform() {
  const checked = Array.from(document.querySelectorAll('input[name="autoPlat"]:checked')).map((el) => el.value);
  return checked[0] || 'youtube';
}

async function generateAiMediaPreview(kind) {
  const btn = kind === 'video' ? $('genAiVideoBtn') : $('genAiImageBtn');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = kind === 'video' ? 'Making video...' : 'Making image...';

  try {
    const res = await sendBg({
      type: 'RUN_AI',
      task: 'upload_pack',
      payload: {
        platform: getPrimaryPlatform(),
        youtubeFormat: $('ytFormatSelect').value,
        instagramFormat: $('igFormatSelect').value,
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
    const isYtLandscape = getPrimaryPlatform() === 'youtube' && $('ytFormatSelect').value === 'video';
    const file =
      kind === 'video'
        ? await renderShortVideoWebm(visual, brandLabel, 6000, { aspect: isYtLandscape ? '16:9' : '9:16' })
        : await renderGraphicPng(visual, brandLabel, { aspect: isYtLandscape ? '16:9' : '1:1' });

    handleMediaSelect(file);
    showBanner(`Ready: ${file.name}`);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function generateYtThumb() {
  const btn = $('genYtThumbBtn');
  setLoading(btn, true, 'Making...');
  try {
    const res = await sendBg({
      type: 'RUN_AI',
      task: 'upload_pack',
      payload: {
        platform: 'youtube',
        youtubeFormat: $('ytFormatSelect').value,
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
      badge: 'YOUTUBE',
      headline: d.title || $('uploadTopic').value || 'Must Watch',
      points: [d.caption?.slice(0, 50) || 'Full breakdown'],
      cta: 'Watch Now'
    };
    const brandLabel = state.settings?.creatorNiche || state.settings?.contentType || 'Nexus';
    const thumbFile = await renderGraphicPng(visual, brandLabel, { aspect: '16:9' });
    setThumbnailFile(thumbFile);
    showBanner(`Thumbnail ready: ${thumbFile.name}`);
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
  setThumbnailFile(null);
}

async function runUnifiedPost() {
  const platforms = Array.from(document.querySelectorAll('input[name="autoPlat"]:checked')).map((el) => el.value);
  if (!platforms.length) {
    showBanner('Pick at least one platform.', 'error');
    return;
  }

  const schedType = $('autoScheduleType').value;
  const autoSubmit = $('autoSubmitToggle').checked;
  const btn = $('runBtn');

  if (schedType === 'daily' || schedType === 'weekly') {
    setLoading(btn, true, 'Saving...');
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
          youtubeOptions: {
            format: $('ytFormatSelect').value,
            visibility: $('ytVisibilitySelect').value
          },
          instagramOptions: {
            format: $('igFormatSelect').value,
            location: $('igLocationInput').value.trim()
          },
          linkedinOptions: {
            format: $('liFormatSelect').value,
            audience: $('liAudienceSelect').value
          },
          mediaKind: platforms.includes('youtube') && $('autoMediaKind').value === 'none'
            ? 'video'
            : platforms.includes('instagram') && $('autoMediaKind').value === 'none'
              ? ($('igFormatSelect').value === 'reel' ? 'video' : 'image')
              : platforms.every((p) => p === 'linkedin')
                ? 'none'
                : ($('autoMediaKind').value || 'none'),
          autoSubmit
        }
      });
      state.autopilot = res.autopilot;
      renderAutopilotCard();
      await refreshRecentJobs();
      showBanner(
        `${schedType === 'weekly' ? 'Weekly' : 'Daily'} schedule saved! Next: ${new Date(res.autopilot.nextRunAt).toLocaleString()}`,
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

  setLoading(btn, true, schedType === 'once' ? 'Scheduling...' : 'Running...');
  if (schedType === 'now') {
    showProgress(1, 6, 'Preparing content & media...');
  }
  try {
    const jobId = crypto.randomUUID();
    const topicText = $('uploadTopic').value.trim();
    const youtubeSelected = platforms.includes('youtube');
    const instagramSelected = platforms.includes('instagram');
    const linkedinSelected = platforms.includes('linkedin');
    const youtubeOptions = {
      format: $('ytFormatSelect').value,
      visibility: $('ytVisibilitySelect').value
    };
    const instagramOptions = {
      format: $('igFormatSelect').value,
      location: $('igLocationInput').value.trim()
    };
    const linkedinOptions = {
      format: $('liFormatSelect').value,
      audience: $('liAudienceSelect').value
    };

    const file = state.selectedFile;
    if (youtubeSelected && file && !isVideoFile(file)) {
      throw new Error('YouTube only accepts video files (MP4/WebM/MOV), not images or documents.');
    }
    if (instagramSelected && file && !isVideoFile(file) && !isImageFile(file)) {
      throw new Error('Instagram only accepts image or video files, not documents (PDF/DOC).');
    }

    let hasMediaBlob = false;
    let oversizedMedia = false;

    if (file && (youtubeSelected || instagramSelected)) {
      if (file.size <= MAX_MEDIA_BYTES) {
        await saveMediaBlob(jobId, file);
        hasMediaBlob = true;
      } else {
        oversizedMedia = true;
      }
    }

    let hasThumbBlob = false;
    if (youtubeSelected && state.selectedThumb && state.selectedThumb.size <= MAX_MEDIA_BYTES) {
      await saveMediaBlob(`${jobId}:thumb`, state.selectedThumb);
      hasThumbBlob = true;
    }

    const scheduledVal = schedType === 'once' ? $('autoScheduleAt').value : '';
    const scheduledAt = scheduledVal ? new Date(scheduledVal).toISOString() : null;
    const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 5000);

    let content = { title: '', caption: '', hashtags: '', tags: '' };
    let visual = null;
    let pickedTopic = topicText;

    if (!isScheduled) {
      const aiRes = await sendBg({
        type: 'RUN_AI',
        task: 'upload_pack',
        payload: {
          platform: platforms[0] || 'youtube',
          youtubeFormat: youtubeOptions.format,
          instagramFormat: instagramOptions.format,
          language: $('uploadLanguage').value,
          tone: $('uploadTone').value,
          topic: topicText,
          autoPickTopic: !topicText,
          mediaName: file?.name || '',
          mediaType: file?.type || '',
          mediaSize: file ? formatBytes(file.size) : '',
          pageSummary: state.pageData
            ? { profileName: state.pageData.profileName, handle: state.pageData.handle }
            : {}
        }
      });
      const d = aiRes.data || {};
      pickedTopic = topicText || d.pickedTopic || '';
      visual = d.visual || null;
      content = {
        title: d.title || '',
        caption: d.caption || '',
        hashtags: d.hashtags || '',
        tags: d.tags || ''
      };

      const brandLabel = state.settings?.creatorNiche || state.settings?.contentType || 'Nexus';
      // Auto-render AI media when YouTube/Instagram need media (LinkedIn auto media is disabled)
      if (youtubeSelected && !hasMediaBlob && !oversizedMedia) {
        showProgress(2, 6, `Rendering AI YouTube ${youtubeOptions.format === 'shorts' ? 'Short (9:16)' : 'Video (16:9)'}...`);
        const autoVid = await renderShortVideoWebm(
          visual || { headline: content.title, points: [content.caption?.slice(0, 50)], cta: 'Subscribe!' },
          brandLabel,
          6000,
          { aspect: youtubeOptions.format === 'shorts' ? '9:16' : '16:9' }
        );
        await saveMediaBlob(jobId, autoVid);
        hasMediaBlob = true;
      } else if (instagramSelected && !hasMediaBlob && !oversizedMedia) {
        const isReel = instagramOptions.format === 'reel';
        showProgress(2, 6, `Rendering AI Instagram ${isReel ? 'Reel (9:16)' : 'Image (1:1)'}...`);
        const autoIgMedia = isReel
          ? await renderShortVideoWebm(visual || { headline: content.title, cta: 'Save & Share!' }, brandLabel, 6000, { aspect: '9:16' })
          : await renderGraphicPng(visual || { headline: content.title, cta: 'Save & Share!' }, brandLabel, { aspect: '1:1' });
        await saveMediaBlob(jobId, autoIgMedia);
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
        youtubeOptions,
        instagramOptions,
        linkedinOptions,
        topic: pickedTopic,
        language: $('uploadLanguage').value,
        tone: $('uploadTone').value,
        mediaKind: youtubeSelected && !hasMediaBlob
          ? 'video'
          : instagramSelected && !hasMediaBlob
            ? (instagramOptions.format === 'reel' ? 'video' : 'image')
            : 'none',
        mediaName: (youtubeSelected || instagramSelected) ? (file?.name || '') : '',
        mediaType: (youtubeSelected || instagramSelected) ? (file?.type || '') : '',
        hasMediaBlob,
        hasThumbBlob,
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
    await refreshRecentJobs();

    showBanner(
      isScheduled
        ? `Scheduled for ${new Date(scheduledAt).toLocaleString()}`
        : oversizedMedia
          ? `Opened (${summaryNotes}). Drop "${file.name}" (>100 MB) into the site.`
          : `${job.status}: ${summaryNotes || platforms.join(', ')}`,
      job.status === 'failed' ? 'error' : 'success',
      true
    );
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    hideProgress();
    setLoading(btn, false);
  }
}

async function refreshRecentJobs() {
  const card = $('recentJobsCard');
  const list = $('localJobsList');
  try {
    const res = await sendBg({ type: 'GET_LOCAL_JOBS' });
    const jobs = (res.jobs || []).slice(0, 4);
    list.innerHTML = '';
    if (!jobs.length) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    jobs.forEach((job) => {
      const item = document.createElement('div');
      item.className = 'option-card';
      item.innerHTML = `
        <div class="option-top">
          <div style="display:flex;align-items:center;gap:6px">
            <span class="badge ${job.status}">${job.status}</span>
            <span class="option-label">${(job.platforms || []).join(', ')}</span>
          </div>
          <button class="btn-link">×</button>
        </div>
        <div class="option-text" style="font-size:11.5px"></div>
      `;
      item.querySelector('.option-text').textContent = job.content?.title || job.topic || job.mediaName || 'Post';
      item.querySelector('button').addEventListener('click', async () => {
        await sendBg({ type: 'DELETE_LOCAL_JOB', id: job.id });
        refreshRecentJobs();
      });
      list.appendChild(item);
    });
  } catch {
    card.classList.add('hidden');
  }
}

async function auditProfile() {
  await scanActivePage(true);
  const btn = $('auditProfileBtn');
  setLoading(btn, true, 'Optimizing...');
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
      card.querySelector('.option-label').textContent = opt.label || 'Option';
      card.querySelector('.option-text').textContent = opt.text || '';
      card.querySelector('.copy-opt-btn').addEventListener('click', () => copyText(opt.text));
      card.querySelector('.insert-bio-btn').addEventListener('click', async () => {
        try {
          await sendBg({ type: 'FILL_BIO', text: opt.text });
          showBanner('Inserted.');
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
    showBanner('Paste or tap a comment/DM first.', 'error');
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
          showBanner('Inserted.');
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
  await refreshRecentJobs();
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
    $('settingsSaveBadge').textContent = 'Saved ✓';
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
    showBanner('Enter a valid URL', 'error');
  }
}

function wireEvents() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('settingsToggleBtn').addEventListener('click', () => {
    const isSettingsOpen = $('tab-settings').classList.contains('active');
    switchTab(isSettingsOpen ? state.lastActiveTab : 'settings');
  });
  $('editSetupBtn').addEventListener('click', () => switchTab('settings'));
  $('closeSettingsBtn').addEventListener('click', () => switchTab(state.lastActiveTab));

  $('autoScheduleType').addEventListener('change', syncScheduleUi);

  $('autopilotRunNowBtn').addEventListener('click', async () => {
    const btn = $('autopilotRunNowBtn');
    setLoading(btn, true, 'Running...');
    try {
      const res = await sendBg({ type: 'RUN_AUTOPILOT_NOW' });
      state.autopilot = res.autopilot;
      renderAutopilotCard();
      await refreshRecentJobs();
      showBanner(`Ran: ${res.job?.status || 'done'}`, 'success', true);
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
    showBanner('Schedule stopped.');
  });

  $('clearJobsBtn').addEventListener('click', async () => {
    const res = await sendBg({ type: 'GET_LOCAL_JOBS' });
    for (const j of res.jobs || []) {
      await sendBg({ type: 'DELETE_LOCAL_JOB', id: j.id });
    }
    refreshRecentJobs();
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
    $('quickSaveBadge').textContent = 'Saved ✓';
    autoSaveSettings(true);
  });
  $('quickGeminiKeyInput').addEventListener('blur', () => refreshStatusBadge());
  $('setAiApiKey').addEventListener('input', (e) => {
    $('quickGeminiKeyInput').value = e.target.value;
  });
  $('quickOpenApiBtn').addEventListener('click', () => switchTab('settings'));

  $('rescanBtn2').addEventListener('click', () => scanActivePage(false));

  $('mediaFileInput').addEventListener('change', (e) => handleMediaSelect(e.target.files?.[0]));
  $('mediaDropzone').addEventListener('dragover', (e) => e.preventDefault());
  $('mediaDropzone').addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleMediaSelect(file);
  });
  $('clearMediaBtn').addEventListener('click', clearMedia);

  $('genAiImageBtn').addEventListener('click', () => generateAiMediaPreview('image'));
  $('genAiVideoBtn').addEventListener('click', () => generateAiMediaPreview('video'));

  document.querySelectorAll('input[name="autoPlat"]').forEach((el) => {
    el.addEventListener('change', syncPlatformUi);
  });
  $('ytThumbInput').addEventListener('change', (e) => setThumbnailFile(e.target.files?.[0]));
  $('clearYtThumbBtn').addEventListener('click', () => setThumbnailFile(null));
  $('genYtThumbBtn').addEventListener('click', generateYtThumb);

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'WORKFLOW_PROGRESS' && message.payload) {
      const { step, total, label } = message.payload;
      showProgress(step, total, label);
    }
  });

  $('runBtn').addEventListener('click', runUnifiedPost);

  $('auditProfileBtn').addEventListener('click', auditProfile);
  $('generateRepliesBtn').addEventListener('click', generateReplies);
}

(async function init() {
  wireEvents();
  syncPlatformUi();
  syncScheduleUi();
  await loadSettingsAndAutopilot();
  await scanActivePage(true);
})();
