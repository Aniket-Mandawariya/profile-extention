const $ = (id) => document.getElementById(id);

const STORAGE_KEY = 'nexus_web_prefs';

function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      token: saved.token ?? localStorage.getItem('cosmic_token') ?? '',
      provider: saved.provider || 'gemini',
      apiKey: saved.apiKey || '',
      model: saved.model || ''
    };
  } catch {
    return { token: '', provider: 'gemini', apiKey: '', model: '' };
  }
}

const state = {
  mode: 'automate',
  prefs: loadPrefs()
};

$('accessTokenInput').value = state.prefs.token;
$('aiProviderSelect').value = state.prefs.provider;
$('userApiKeyInput').value = state.prefs.apiKey;
$('aiModelInput').value = state.prefs.model;

function persistPrefs(badgeEl) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.prefs));
  if (badgeEl) {
    badgeEl.textContent = 'Auto-saved ✓';
    clearTimeout(badgeEl._t);
    badgeEl._t = setTimeout(() => {
      badgeEl.textContent = 'Auto-save ready';
    }, 2000);
  }
}

function showAlert(msg, type = 'success') {
  const box = $('alertBox');
  box.textContent = msg;
  box.className = `alert ${type}`;
  clearTimeout(showAlert._t);
  showAlert._t = setTimeout(() => {
    box.className = 'alert hidden';
  }, 4500);
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.prefs.token) headers.set('x-nexus-token', state.prefs.token);
  const res = await fetch(path, { ...options, headers });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function getUserAiPayload() {
  return {
    provider: state.prefs.provider,
    apiKey: state.prefs.apiKey.trim(),
    model: state.prefs.model.trim()
  };
}

async function refreshAll() {
  try {
    const health = await apiFetch('/api/health');
    const activeLabel = state.prefs.apiKey
      ? `Using your ${state.prefs.provider.toUpperCase()} API key`
      : health.aiConfigured
        ? `Connected • Server AI (${health.defaultProvider})`
        : 'Connected • Demo Mode (enter an API key in API Section)';
    $('serverStatus').textContent = activeLabel;

    renderAccounts(health.connections || {}, health.oauthConfigured || {});
    const jobsRes = await apiFetch('/api/jobs');
    renderJobs(jobsRes.jobs || []);
  } catch (err) {
    $('serverStatus').textContent = `Error: ${err.message}`;
  }
}

function renderAccounts(connections, oauthConfigured) {
  const list = $('accountsList');
  list.innerHTML = '';
  for (const plat of ['youtube', 'instagram', 'linkedin']) {
    const conn = connections[plat] || {};
    const configured = oauthConfigured[plat];
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `
      <div>
        <strong style="text-transform:capitalize">${plat}</strong>
        <div class="sub">${conn.connected ? `Connected as ${conn.accountName}` : configured ? 'Ready to connect' : 'Add OAuth keys in .env (Dry-run works)'}</div>
      </div>
      <div></div>
    `;
    const btn = document.createElement('button');
    btn.className = 'btn btn-sm ' + (conn.connected ? 'btn-ghost' : configured ? 'btn-secondary' : 'btn-ghost');
    btn.textContent = conn.connected ? 'Disconnect' : configured ? 'Connect' : 'Setup OAuth';
    btn.addEventListener('click', async () => {
      try {
        if (conn.connected) {
          await apiFetch(`/api/oauth/${plat}/disconnect`, { method: 'POST' });
          showAlert(`${plat} disconnected.`);
          refreshAll();
        } else if (!configured) {
          const needed = {
            youtube: 'YOUTUBE_CLIENT_ID & YOUTUBE_CLIENT_SECRET',
            instagram: 'META_APP_ID & META_APP_SECRET',
            linkedin: 'LINKEDIN_CLIENT_ID & LINKEDIN_CLIENT_SECRET'
          }[plat];
          showAlert(
            `To connect ${plat}, add ${needed} in Render Environment Variables. Callback URL: ${location.origin}/api/oauth/${plat}/callback`,
            'error'
          );
        } else {
          const tokenQuery = state.prefs.token ? `&token=${encodeURIComponent(state.prefs.token)}` : '';
          location.href = `/api/oauth/${plat}/start?returnTo=/${tokenQuery}`;
        }
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
    row.lastElementChild.appendChild(btn);
    list.appendChild(row);
  }
}

function renderJobs(jobs) {
  const list = $('jobsList');
  list.innerHTML = '';
  if (!jobs.length) {
    list.innerHTML = '<div class="sub">No automation jobs yet.</div>';
    return;
  }
  jobs.slice(0, 15).forEach((job) => {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `
      <div style="min-width:0;flex:1">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="badge ${job.status}">${job.status}</span>
          <strong>${(job.platforms || []).join(', ')}</strong>
        </div>
        <div class="sub" style="margin-top:4px;word-break:break-word">${job.content?.title || job.topic || job.mediaName || 'Untitled job'}</div>
      </div>
      <button class="btn btn-ghost btn-sm">Delete</button>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' });
      refreshAll();
    });
    list.appendChild(row);
  });
}

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.mode = btn.dataset.mode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
    $('manualFields').classList.toggle('hidden', state.mode !== 'manual');
  });
});

// Auto-save API Section fields & Access Token on input/change
let saveTimer = null;
function schedulePrefsSave(refreshAfter = false) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistPrefs($('apiSaveStatus'));
    if (refreshAfter) refreshAll();
  }, 250);
}

$('aiProviderSelect').addEventListener('change', (e) => {
  state.prefs.provider = e.target.value;
  schedulePrefsSave(true);
});
$('userApiKeyInput').addEventListener('input', (e) => {
  state.prefs.apiKey = e.target.value;
  schedulePrefsSave(true);
});
$('aiModelInput').addEventListener('input', (e) => {
  state.prefs.model = e.target.value;
  schedulePrefsSave(false);
});
$('accessTokenInput').addEventListener('input', (e) => {
  state.prefs.token = e.target.value.trim();
  persistPrefs($('tokenSaveBadge'));
  clearTimeout(schedulePrefsSave._rt);
  schedulePrefsSave._rt = setTimeout(refreshAll, 450);
});

$('toggleKeyBtn').addEventListener('click', () => {
  const input = $('userApiKeyInput');
  const isPass = input.type === 'password';
  input.type = isPass ? 'text' : 'password';
  $('toggleKeyBtn').textContent = isPass ? 'Hide' : 'Show';
});

$('refreshBtn').addEventListener('click', refreshAll);

$('draftWithAiBtn').addEventListener('click', async () => {
  const plats = Array.from(document.querySelectorAll('input[name="plat"]:checked')).map((el) => el.value);
  const file = $('mediaInput').files?.[0];
  try {
    const res = await apiFetch('/api/ai/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'upload_pack',
        userAi: getUserAiPayload(),
        payload: {
          platform: plats[0] || 'youtube',
          topic: $('topicInput').value,
          language: $('langSelect').value,
          tone: $('toneSelect').value,
          mediaName: file?.name || '',
          mediaType: file?.type || ''
        }
      })
    });
    $('titleInput').value = res.data.title || '';
    $('captionInput').value = res.data.caption || '';
    $('hashtagsInput').value = res.data.hashtags || '';
    showAlert(res.data.isDemo ? 'Generated in Demo Mode (enter an API key in API Section).' : `Generated with ${res.data.provider}!`);
  } catch (err) {
    showAlert(err.message, 'error');
  }
});

$('publishBtn').addEventListener('click', async () => {
  const plats = Array.from(document.querySelectorAll('input[name="plat"]:checked')).map((el) => el.value);
  if (!plats.length) {
    showAlert('Select at least one target platform.', 'error');
    return;
  }

  const form = new FormData();
  const file = $('mediaInput').files?.[0];
  if (file) form.append('media', file);
  form.append('platforms', JSON.stringify(plats));
  form.append('topic', $('topicInput').value);
  form.append('language', $('langSelect').value);
  form.append('tone', $('toneSelect').value);
  form.append('userAi', JSON.stringify(getUserAiPayload()));
  form.append('autoGenerate', state.mode === 'automate' ? 'true' : 'false');
  if (state.mode === 'manual') {
    form.append('title', $('titleInput').value);
    form.append('caption', $('captionInput').value);
    form.append('hashtags', $('hashtagsInput').value);
  }
  if ($('scheduleInput').value) {
    form.append('scheduledAt', new Date($('scheduleInput').value).toISOString());
  }

  try {
    const res = await apiFetch('/api/automate/publish', { method: 'POST', body: form });
    showAlert(`Job status: ${res.job.status}`);
    refreshAll();
  } catch (err) {
    showAlert(err.message, 'error');
  }
});

refreshAll();
