(() => {
  if (window.__nexusBridgeLoaded) return;
  window.__nexusBridgeLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const chunkBuffers = new Map();

  function resolveMediaPayload(media, mediaChunkId) {
    if (media?.base64) return media;
    if (mediaChunkId && chunkBuffers.has(mediaChunkId)) {
      const entry = chunkBuffers.get(mediaChunkId);
      chunkBuffers.delete(mediaChunkId);
      return {
        name: entry.name,
        mimeType: entry.mimeType,
        base64: entry.chunks.join('')
      };
    }
    return null;
  }

  function detectPlatform() {
    const host = location.hostname.toLowerCase();
    if (host.includes('studio.youtube.com')) return 'youtube_studio';
    if (host.includes('youtube.com')) return 'youtube';
    if (host.includes('instagram.com')) return 'instagram';
    if (host.includes('linkedin.com')) return 'linkedin';
    return 'web';
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function queryAllDeep(selector, root = document) {
    const results = [];
    try {
      results.push(...root.querySelectorAll(selector));
    } catch {
      return results;
    }
    const walk = (node) => {
      for (const el of node.querySelectorAll('*')) {
        if (el.shadowRoot) {
          try {
            results.push(...el.shadowRoot.querySelectorAll(selector));
          } catch {
            // Ignore invalid selector inside shadow root
          }
          walk(el.shadowRoot);
        }
      }
    };
    walk(root);
    return results;
  }

  function firstVisible(selectors, root = document) {
    for (const sel of selectors) {
      const nodes = queryAllDeep(sel, root);
      for (const el of nodes) {
        if (isVisible(el)) return el;
      }
    }
    return null;
  }

  async function waitForSelector(selectors, timeoutMs = 6000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = firstVisible(selectors);
      if (found) return found;
      await sleep(250);
    }
    return null;
  }

  function showToast(message) {
    const existing = document.getElementById('nexus-ext-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'nexus-ext-toast';
    toast.textContent = `Nexus: ${message}`;
    Object.assign(toast.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      zIndex: '2147483647',
      background: 'linear-gradient(135deg, #1e1b4b, #4338ca)',
      color: '#f8fafc',
      padding: '10px 16px',
      borderRadius: '10px',
      fontSize: '13px',
      fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      fontWeight: '600',
      boxShadow: '0 10px 25px rgba(0, 0, 0, 0.35)',
      border: '1px solid rgba(165, 180, 252, 0.35)',
      transition: 'opacity 0.25s ease'
    });
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 260);
    }, 2800);
  }

  function setEditableValue(el, value) {
    if (!el) return false;
    el.focus();

    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    }

    if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
      try {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
        const inserted = document.execCommand('insertText', false, value);
        if (!inserted) {
          el.textContent = value;
        }
      } catch {
        el.textContent = value;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: value, inputType: 'insertText' }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      if (typeof KeyboardEvent !== 'undefined') {
        el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, composed: true, key: ' ' }));
      }
      return true;
    }

    return false;
  }

  function collectTextList(selectors, limit = 5, maxLen = 220) {
    const out = [];
    const seen = new Set();
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (text && text.length > 3 && !seen.has(text)) {
          seen.add(text);
          out.push(text.slice(0, maxLen));
          if (out.length >= limit) return out;
        }
      }
    }
    return out;
  }

  function scanPage() {
    const platform = detectPlatform();
    const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';

    let profileName = '';
    let handle = '';
    let bio = '';
    let visibleComments = [];

    if (platform === 'youtube_studio') {
      profileName =
        document.querySelector('#entity-name, .entity-name, yt-formatted-string#channel-title')?.innerText?.trim() ||
        document.title.replace(' - YouTube Studio', '').trim();
      handle = 'YouTube Studio';
      bio = document.querySelector('#description-textarea #textbox')?.innerText?.trim() || metaDesc;
      visibleComments = collectTextList(['ytcp-comment #content-text', '#content-text']);
    } else if (platform === 'youtube') {
      profileName =
        document.querySelector('ytd-channel-name #text, #channel-header #text, h1.ytd-watch-metadata')?.innerText?.trim() ||
        document.title.replace(' - YouTube', '').trim();
      handle = document.querySelector('#channel-handle, yt-formatted-string#channel-handle')?.innerText?.trim() || '';
      bio =
        document.querySelector('#description-container, #meta-contents #description, ytd-channel-about-metadata-renderer #description')?.innerText?.trim()?.slice(0, 500) ||
        metaDesc;
      visibleComments = collectTextList(['ytd-comment-thread-renderer #content-text']);
    } else if (platform === 'instagram') {
      const pathMatch = location.pathname.match(/^\/([^/]+)\/?/);
      const maybeHandle = pathMatch && !['explore', 'reels', 'direct', 'stories', 'accounts'].includes(pathMatch[1])
        ? `@${pathMatch[1]}`
        : '';
      profileName =
        document.querySelector('header h2, header h1, header span[dir="auto"]')?.innerText?.trim() ||
        document.title;
      handle = maybeHandle || '@instagram';
      bio =
        document.querySelector('header section > div:last-child, header ul + div')?.innerText?.replace(/\s+/g, ' ').trim().slice(0, 500) ||
        metaDesc;
      visibleComments = collectTextList([
        'ul li span[dir="auto"]',
        'div[role="dialog"] span[dir="auto"]'
      ]);
    } else if (platform === 'linkedin') {
      profileName =
        document.querySelector('h1.text-heading-xlarge, .pv-text-details__left-panel h1, .feed-identity-module__actor-meta a')?.innerText?.trim() ||
        document.title.replace(' | LinkedIn', '').trim();
      handle = location.pathname.startsWith('/in/') ? location.pathname.replace(/\/$/, '') : 'LinkedIn';
      const headline = document.querySelector('.text-body-medium.break-words, .pv-text-details__left-panel .text-body-medium')?.innerText?.trim() || '';
      const about = document.querySelector('#about ~ div .inline-show-more-text, section[data-section="summary"]')?.innerText?.trim() || '';
      bio = [headline, about].filter(Boolean).join(' — ').slice(0, 600) || metaDesc;
      visibleComments = collectTextList([
        '.comments-comment-item__main-content',
        '.msg-s-event-listitem__body'
      ]);
    } else {
      profileName = document.querySelector('h1')?.innerText?.trim() || document.title;
      handle = location.hostname;
      bio = metaDesc;
    }

    const hasFileInput = Boolean(document.querySelector('input[type="file"]'));
    const hasEditable = Boolean(
      firstVisible([
        '#textbox[contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
        'textarea',
        'input[type="text"]'
      ])
    );

    return {
      platform,
      url: location.href,
      title: document.title,
      profileName: profileName.slice(0, 140),
      handle: handle.slice(0, 100),
      bio: bio.slice(0, 700),
      visibleComments,
      hasFileInput,
      hasEditable,
      textSample: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 700)
    };
  }

  function autofillUpload({ title, caption, hashtags, tags }) {
    const platform = detectPlatform();
    const filled = [];
    const fullCaption = [caption, hashtags].filter(Boolean).join('\n\n').trim();

    if (platform === 'youtube_studio' || platform === 'youtube') {
      const titleBox = firstVisible([
        '#title-textarea #textbox',
        'ytcp-social-suggestions-textbox#title-textarea #textbox',
        '[aria-label*="Add a title" i]',
        '[aria-label*="title" i][contenteditable="true"]'
      ]);
      if (titleBox && title && setEditableValue(titleBox, title)) filled.push('title');

      const descBox = firstVisible([
        '#description-textarea #textbox',
        'ytcp-social-suggestions-textbox#description-textarea #textbox',
        '[aria-label*="Tell viewers" i]',
        '[aria-label*="description" i][contenteditable="true"]'
      ]);
      if (descBox && fullCaption && setEditableValue(descBox, fullCaption)) filled.push('description');

      const tagsInput = firstVisible([
        '#tags-container input',
        'input[aria-label*="Tags" i]',
        'input[placeholder*="tag" i]'
      ]);
      if (tagsInput && tags && setEditableValue(tagsInput, tags)) filled.push('tags');
    } else if (platform === 'instagram') {
      const captionBox = firstVisible([
        'div[role="dialog"] div[aria-label*="Write a caption" i]',
        'div[aria-label*="Write a caption" i]',
        'div[role="dialog"] textarea',
        'div[role="dialog"] div[role="textbox"][contenteditable="true"]',
        'textarea[aria-label*="caption" i]'
      ]);
      const igText = [title, fullCaption].filter(Boolean).join('\n\n');
      if (captionBox && igText && setEditableValue(captionBox, igText)) filled.push('caption');
    } else if (platform === 'linkedin') {
      const postBox = firstVisible([
        'div[role="dialog"] div.ql-editor[contenteditable="true"]',
        'div[role="dialog"] div[role="textbox"][contenteditable="true"]',
        'div[role="dialog"] div[contenteditable="true"]',
        'div.share-creation-state__text-editor div.ql-editor',
        'div.ql-editor[contenteditable="true"]'
      ]);
      const liText = [title, fullCaption].filter(Boolean).join('\n\n');
      if (postBox && liText && setEditableValue(postBox, liText)) filled.push('post');
    }

    if (filled.length === 0) {
      const active = document.activeElement;
      const target =
        (active && (active.isContentEditable || active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && active) ||
        firstVisible(['div[role="textbox"][contenteditable="true"]', '[contenteditable="true"]', 'textarea']);
      const combined = [title, fullCaption].filter(Boolean).join('\n\n');
      if (target && combined && setEditableValue(target, combined)) {
        filled.push('active field');
      }
    }

    if (filled.length > 0) {
      showToast(`Filled ${filled.join(' & ')}`);
      return { ok: true, filled };
    }
    return {
      ok: false,
      error: 'No open upload or post box found on this page. Open the Create / Upload dialog first, or copy from the panel.'
    };
  }

  function findFileInput(platform = detectPlatform()) {
    const pickLast = (selectors) => {
      for (const sel of selectors) {
        const matches = queryAllDeep(sel);
        if (matches.length > 0) return matches[matches.length - 1];
      }
      return null;
    };

    if (platform === 'youtube_studio') {
      // Search inside ytcp-uploads-file-picker / ytcp-uploads-dialog (crossing Shadow DOM host boundaries)
      for (const hostSel of ['ytcp-uploads-file-picker', 'ytcp-uploads-dialog']) {
        for (const host of queryAllDeep(hostSel)) {
          const roots = [host, host.shadowRoot].filter(Boolean);
          for (const r of roots) {
            const byName = queryAllDeep('input[type="file"][name="Filedata"]', r);
            if (byName.length > 0) return byName[byName.length - 1];
            const videoInputs = queryAllDeep('input[type="file"]', r).filter(
              (el) => !/image\/jpeg|image\/png/i.test(el.getAttribute('accept') || '')
            );
            if (videoInputs.length > 0) return videoInputs[videoInputs.length - 1];
          }
        }
      }
      return pickLast(['input[type="file"][name="Filedata"]']);
    }
    if (platform === 'instagram') {
      for (const dlg of queryAllDeep('div[role="dialog"]')) {
        const matches = queryAllDeep('input[type="file"]', dlg);
        if (matches.length > 0) return matches[matches.length - 1];
      }
      return null;
    }
    if (platform === 'linkedin') {
      for (const dlg of queryAllDeep('div[role="dialog"], .media-editor__file-input, #interop-outlet')) {
        const roots = [dlg, dlg.shadowRoot].filter(Boolean);
        for (const r of roots) {
          const matches = queryAllDeep('input[type="file"]', r);
          if (matches.length > 0) return matches[matches.length - 1];
        }
      }
      return null;
    }
    return pickLast(['input[type="file"]']);
  }

  async function waitForFileInput(timeoutMs = 7000, platform = detectPlatform()) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const input = findFileInput(platform);
      if (input) return input;
      await sleep(250);
    }
    return null;
  }

  function findByText(selectors, textRegex) {
    for (const el of queryAllDeep(selectors)) {
      if (!isVisible(el)) continue;
      const txt = (el.innerText || el.textContent || '').trim();
      if (textRegex.test(txt)) return el;
    }
    return null;
  }

  async function waitByText(selectors, textRegex, timeoutMs = 4000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = findByText(selectors, textRegex);
      if (found) return found;
      await sleep(250);
    }
    return null;
  }

  async function ensureLinkedInPostDialogOpen() {
    const dialogSelectors = [
      'div[role="dialog"] div.ql-editor[contenteditable="true"]',
      'div[role="dialog"] div[role="textbox"][contenteditable="true"]',
      'div[role="dialog"] div[contenteditable="true"]'
    ];
    let postBox = firstVisible(dialogSelectors);
    if (postBox) return postBox;

    const directBtn = await waitForSelector([
      'button.share-box-feed-entry__trigger',
      'button[aria-label*="Start a post" i]',
      'button[aria-label*="Create a post" i]',
      '.share-box-feed-entry__closed-share-box button',
      '.share-box-feed-entry__top-bar button'
    ], 3500);
    let startPostBtn = directBtn;

    if (!startPostBtn) {
      const textHit = await waitByText('button, div[role="button"], span', /^(start a post|create a post)$/i, 3000);
      startPostBtn = textHit?.closest?.('button, [role="button"]') || textHit;
    }

    if (startPostBtn) {
      startPostBtn.click();
      postBox = await waitForSelector(dialogSelectors, 6000);
    }
    return postBox;
  }

  async function ensureUploadDialogOpen(platform) {
    if (findFileInput(platform)) return true;

    if (platform === 'youtube_studio') {
      if (!queryAllDeep('ytcp-uploads-file-picker').length) {
        const createBtn =
          (await waitForSelector(['ytcp-button#create-icon', '#create-icon', 'button[aria-label="Create"]'], 6000)) ||
          (await waitByText('ytcp-button, button', /^create$/i, 2000));
        if (createBtn) {
          createBtn.click();
          const uploadItem =
            (await waitForSelector(['#text-item-0', 'tp-yt-paper-item[test-id="upload"]', 'tp-yt-paper-item[test-id="upload-beta"]'], 3000)) ||
            (await waitByText('tp-yt-paper-item, a, div[role="menuitem"]', /upload videos?/i, 2000));
          if (uploadItem) uploadItem.click();
        }
      }
      return Boolean(await waitForFileInput(7000, 'youtube_studio'));
    }

    if (platform === 'instagram') {
      const createIcon =
        (await waitForSelector([
          'a[href="#"] svg[aria-label="New post"]',
          '[aria-label="New post"]',
          'svg[aria-label="New post"]',
          '[aria-label="Create"]',
          'svg[aria-label="Create"]',
          'a[href="/create/select/"]'
        ], 5000)) || (await waitByText('a, span, div[role="button"]', /^create$/i, 2000));
      if (createIcon) {
        const clickable = createIcon.closest('a, button, div[role="button"]') || createIcon;
        clickable.click();
        const postSubItem = await waitByText('a, span, button, div[role="menuitem"]', /^post$/i, 1500);
        if (postSubItem) postSubItem.click();
      }
      await waitForSelector(['div[role="dialog"] input[type="file"]', 'div[role="dialog"]'], 6000);
      return Boolean(findFileInput('instagram'));
    }

    if (platform === 'linkedin') {
      await ensureLinkedInPostDialogOpen();
      if (!findFileInput('linkedin')) {
        const mediaBtn = await waitForSelector([
          'div[role="dialog"] button[aria-label*="Add media" i]',
          'div[role="dialog"] button[aria-label*="Add a photo" i]',
          'div[role="dialog"] button[aria-label*="Add a video" i]',
          'div[role="dialog"] button[aria-label*="media" i]'
        ], 3000);
        if (mediaBtn) mediaBtn.click();
      }
      return Boolean(await waitForFileInput(5000, 'linkedin'));
    }

    return Boolean(findFileInput(platform));
  }

  function buildFileFromPayload({ name, mimeType, base64 }) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], name || 'nexus-upload', { type: mimeType || 'application/octet-stream' });
  }

  function tryDropFile(targetEl, file) {
    if (!targetEl || typeof DragEvent === 'undefined') return false;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      for (const evtName of ['dragenter', 'dragover', 'drop']) {
        const evt = new DragEvent(evtName, {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: dt
        });
        targetEl.dispatchEvent(evt);
      }
      return true;
    } catch {
      return false;
    }
  }

  function isButtonEnabled(el) {
    if (!el || !isVisible(el)) return false;
    if (el.disabled) return false;
    if (el.getAttribute('aria-disabled') === 'true') return false;
    return true;
  }

  async function waitForEnabledButton(selectors, textRegex, timeoutMs = 4500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      for (const sel of selectors) {
        for (const el of queryAllDeep(sel)) {
          if (isButtonEnabled(el)) return el;
        }
      }
      if (textRegex) {
        for (const el of queryAllDeep('div[role="dialog"] button, div[role="dialog"] div[role="button"]')) {
          const txt = (el.innerText || el.textContent || '').trim();
          if (textRegex.test(txt) && isButtonEnabled(el)) return el;
        }
      }
      await sleep(250);
    }
    return null;
  }

  async function attachLinkedInMedia(media) {
    await ensureLinkedInPostDialogOpen();

    // 1. Check if a file input already exists inside LinkedIn's modal outlets
    let fileInput = findFileInput('linkedin');
    const file = buildFileFromPayload(media);

    if (!fileInput) {
      // 2. Try dropping onto the open LinkedIn post editor first (avoids OS file picker)
      const dropTarget = firstVisible([
        'div[role="dialog"] div.ql-editor',
        'div[role="dialog"] div[role="textbox"]',
        'div[role="dialog"] div[contenteditable="true"]',
        'div[role="dialog"]'
      ]);
      if (dropTarget && tryDropFile(dropTarget, file)) {
        await sleep(1100);
        const preview = firstVisible([
          'div[role="dialog"] img[src^="blob:"]',
          'div[role="dialog"] img[src^="data:"]',
          'div[role="dialog"] video',
          'div[role="dialog"] .share-creation-state__preview'
        ]);
        if (preview) {
          showToast(`Attached ${file.name}`);
          return { ok: true, fileName: file.name, method: 'drop' };
        }
      }

      // 3. Otherwise click Add media and detect any file input inside modal or newly mounted
      const beforeInputs = new Set(queryAllDeep('input[type="file"]'));
      const mediaBtn = await waitForSelector([
        'div[role="dialog"] button[aria-label*="Add media" i]',
        'div[role="dialog"] button[aria-label*="Add a photo" i]',
        'div[role="dialog"] button[aria-label*="Add a video" i]',
        'div[role="dialog"] button[aria-label*="media" i]'
      ], 3000);

      if (mediaBtn) {
        mediaBtn.click();
        const start = Date.now();
        while (Date.now() - start < 4500) {
          fileInput = findFileInput('linkedin');
          if (!fileInput) {
            const allNow = queryAllDeep('input[type="file"]');
            fileInput =
              allNow.find((el) => !beforeInputs.has(el)) ||
              allNow.find((el) => /image|video/i.test(el.getAttribute('accept') || '')) ||
              null;
          }
          if (fileInput) break;
          await sleep(250);
        }
      }
    }

    if (fileInput) {
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      fileInput.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      showToast(`Attached ${file.name}`);

      // If LinkedIn opened the media Editor step, click enabled Next / Done to return to Post composer
      await sleep(900);
      const nextBtn = await waitForEnabledButton(
        ['div[role="dialog"] button.share-box-footer__primary-btn'],
        /^(next|done)$/i,
        3500
      );
      if (nextBtn) {
        nextBtn.click();
        await sleep(800);
      }
      return { ok: true, fileName: file.name };
    }

    // Smart Wait Flow: if LinkedIn opened its native picker/Editor, wait up to 45s for user selection
    reportProgress(3, 5, `Select "${file.name}" in LinkedIn dialog (waiting)...`);
    showToast(`Select "${file.name}" in LinkedIn — Nexus will auto-fill & Post next`);
    const waitStart = Date.now();
    while (Date.now() - waitStart < 45000) {
      const nextBtn = firstVisible(['div[role="dialog"] button.share-box-footer__primary-btn']) ||
        findByText('div[role="dialog"] button', /^(next|done)$/i);
      if (nextBtn && isButtonEnabled(nextBtn)) {
        nextBtn.click();
        await sleep(800);
        return { ok: true, fileName: file.name, method: 'smart_wait' };
      }
      const preview = firstVisible([
        'div[role="dialog"] img[src^="blob:"]',
        'div[role="dialog"] img[src^="data:"]',
        'div[role="dialog"] video',
        'div[role="dialog"] .share-creation-state__preview'
      ]);
      if (preview) {
        return { ok: true, fileName: file.name, method: 'smart_wait' };
      }
      await sleep(500);
    }

    return {
      ok: false,
      error: 'Timed out waiting for media selection in LinkedIn.'
    };
  }

  async function setLinkedInAudience(audience) {
    if (audience !== 'CONNECTIONS') return false;
    const settingsBtn =
      firstVisible([
        'div[role="dialog"] button.share-unified-settings-entry-button',
        'div[role="dialog"] button[aria-label*="Post settings" i]'
      ]) || findByText('div[role="dialog"] button', /\b(anyone|connections)\b/i);

    if (!settingsBtn) return false;
    settingsBtn.click();
    await sleep(500);

    const connOpt =
      firstVisible([
        'div[role="dialog"] #CONNECTIONS_ONLY',
        'div[role="dialog"] input[value*="CONNECTIONS" i]'
      ]) || findByText('div[role="dialog"] label, div[role="dialog"] button, div[role="dialog"] span', /connections only/i);

    if (connOpt) {
      connOpt.click();
      await sleep(300);
    }

    const doneBtn = await waitForEnabledButton(
      ['div[role="dialog"] button.share-box-footer__primary-btn'],
      /^(done|save)$/i,
      2500
    );
    if (doneBtn) {
      doneBtn.click();
      await sleep(500);
    }
    return Boolean(connOpt);
  }

  async function runLinkedInWorkflow({ content, linkedinOptions = {}, autoSubmit, notes }) {
    const totalSteps = 4;
    reportProgress(2, totalSteps, 'Opening LinkedIn "Start a post" dialog...');
    await ensureLinkedInPostDialogOpen();

    if (linkedinOptions.audience === 'CONNECTIONS') {
      reportProgress(3, totalSteps, 'Setting audience to Connections only...');
      const audOk = await setLinkedInAudience('CONNECTIONS');
      if (audOk) notes.push('connections only');
    }

    reportProgress(3, totalSteps, 'Filling LinkedIn post text...');
    await waitForSelector([
      'div[role="dialog"] div.ql-editor[contenteditable="true"]',
      'div[role="dialog"] div[role="textbox"][contenteditable="true"]',
      'div[role="dialog"] div[contenteditable="true"]'
    ], 5000);

    const fillRes = autofillUpload(content || {});
    if (!fillRes.ok) return fillRes;
    notes.push(...fillRes.filled);

    // Verify text wasn't cleared by a delayed React re-render
    await sleep(450);
    const editorCheck = firstVisible([
      'div[role="dialog"] div.ql-editor[contenteditable="true"]',
      'div[role="dialog"] div[role="textbox"][contenteditable="true"]',
      'div[role="dialog"] div[contenteditable="true"]'
    ]);
    if (editorCheck && !(editorCheck.innerText || editorCheck.textContent || '').trim()) {
      autofillUpload(content || {});
    }

    if (linkedinOptions.format === 'manual_media') {
      notes.push('attach file/document manually on LinkedIn');
      reportProgress(4, totalSteps, 'Ready — attach your file/document manually & Post');
      showToast('LinkedIn text filled — attach your file/document manually & click Post');
      return { ok: true, status: 'autofilled', notes };
    }

    if (autoSubmit) {
      reportProgress(4, totalSteps, 'Clicking Post on LinkedIn...');
      await sleep(700);
      const postBtn = await waitForEnabledButton(
        [
          'div[role="dialog"] button.share-actions__primary-action',
          'div[role="dialog"] button[aria-label="Post"]'
        ],
        /^post$/i,
        5500
      );
      if (postBtn) {
        postBtn.click();
        showToast('Auto-posted on LinkedIn!');
        reportProgress(4, totalSteps, 'Posted on LinkedIn!');
        return { ok: true, status: 'auto_posted', notes };
      }
      notes.push('Post button stayed disabled or not found');
    }

    showToast('LinkedIn post ready — review & click Post');
    return { ok: true, status: 'autofilled', notes };
  }

  async function attachMediaFile({ name, mimeType, base64 }) {
    const platform = detectPlatform();
    if (platform === 'linkedin') {
      return {
        ok: false,
        error: 'LinkedIn auto file upload is disabled — please attach files/documents manually on LinkedIn.'
      };
    }
    if (!findFileInput(platform)) {
      await ensureUploadDialogOpen(platform);
    }

    const file = buildFileFromPayload({ name, mimeType, base64 });
    const fileInput = findFileInput(platform);
    if (!fileInput) {
      // Fallback: drop directly onto open dialog/editor (works on LinkedIn & dropzones)
      const dropTarget = firstVisible([
        'div[role="dialog"] div.ql-editor',
        'div[role="dialog"] form',
        'div[role="dialog"]'
      ]);
      if (dropTarget && tryDropFile(dropTarget, file)) {
        showToast(`Dropped ${file.name}`);
        return { ok: true, fileName: file.name, method: 'drop' };
      }
      return {
        ok: false,
        error: 'No file upload input is open on this page yet. Open the Create / Upload dialog on the site first.'
      };
    }

    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    fileInput.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

    showToast(`Attached ${file.name}`);
    return { ok: true, fileName: file.name };
  }

  /**
   * Browser-native automation: opens the platform composer if needed, attaches media,
   * autofills generated metadata, and optionally clicks Post/Publish.
   */
  function reportProgress(step, total, label) {
    try {
      chrome.runtime?.sendMessage?.({
        type: 'WORKFLOW_PROGRESS',
        payload: { step, total, label }
      })?.catch?.(() => {});
    } catch {
      // Ignore in standalone/test contexts
    }
  }

  function findYouTubeThumbnailInput() {
    for (const hostSel of ['ytcp-thumbnail-uploader', 'ytcp-video-thumbnail-with-info', 'ytcp-uploads-details']) {
      for (const host of queryAllDeep(hostSel)) {
        const roots = [host, host.shadowRoot].filter(Boolean);
        for (const r of roots) {
          const imgInputs = queryAllDeep('input[type="file"]', r).filter((el) =>
            /image/i.test(el.getAttribute('accept') || '')
          );
          if (imgInputs.length > 0) return imgInputs[imgInputs.length - 1];
        }
      }
    }
    return null;
  }

  async function fillYouTubeTags(tagsRaw) {
    const tagList = String(tagsRaw || '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 15);
    if (!tagList.length) return false;

    let tagsInput = firstVisible([
      '#tags-container input',
      'ytcp-chip-bar input#text-input',
      'input[aria-label*="Tags" i]',
      'input[placeholder*="Add tag" i]'
    ]);

    if (!tagsInput) {
      const showMoreBtn =
        firstVisible(['ytcp-button#toggle-button', '#toggle-button']) ||
        findByText('ytcp-button, button', /show more/i);
      if (showMoreBtn) {
        showMoreBtn.click();
        tagsInput = await waitForSelector([
          '#tags-container input',
          'ytcp-chip-bar input#text-input',
          'input[aria-label*="Tags" i]',
          'input[placeholder*="Add tag" i]'
        ], 3500);
      }
    }

    if (!tagsInput) return false;

    for (const tag of tagList) {
      setEditableValue(tagsInput, tag);
      if (typeof KeyboardEvent !== 'undefined') {
        tagsInput.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          composed: true
        }));
      }
      await sleep(80);
    }
    return true;
  }

  async function runYouTubeStudioWorkflow({ content, resolvedMedia, resolvedThumb, youtubeOptions = {}, autoSubmit, notes }) {
    const totalSteps = 6;
    const ytFormat = youtubeOptions.format === 'shorts' ? 'shorts' : 'video';
    const visibility = ['PUBLIC', 'UNLISTED', 'PRIVATE'].includes(youtubeOptions.visibility)
      ? youtubeOptions.visibility
      : 'PUBLIC';

    reportProgress(3, totalSteps, 'Opening YouTube Studio upload dialog...');
    await ensureUploadDialogOpen('youtube_studio');

    if (resolvedMedia?.base64) {
      if ((resolvedMedia.mimeType || '').startsWith('image/')) {
        return {
          ok: false,
          error: 'YouTube requires a video file (MP4/WebM), not a standalone image. Choose a video or click AI Video.'
        };
      }
      reportProgress(4, totalSteps, `Attaching video "${resolvedMedia.name}"...`);
      const fileRes = await attachMediaFile(resolvedMedia);
      if (fileRes.ok) {
        notes.push(`attached ${resolvedMedia.name}`);
        await waitForSelector(['#title-textarea #textbox', '#description-textarea #textbox'], 15000);
      } else {
        notes.push('YouTube upload input not detected');
      }
    }

    reportProgress(5, totalSteps, 'Filling Title, Description, Tags & Audience...');
    const rawCaption = content?.caption || '';
    const extraTags = ytFormat === 'shorts' && !/#shorts/i.test(`${rawCaption} ${content?.hashtags || ''}`)
      ? `${content?.hashtags || ''} #Shorts`.trim()
      : (content?.hashtags || '');

    const ytContent = {
      title: (content?.title || '').slice(0, 100),
      caption: rawCaption,
      hashtags: extraTags,
      tags: '' // tags handled separately via Show More chip input
    };

    const fillRes = autofillUpload(ytContent);
    if (!fillRes.ok) {
      showToast('YouTube Upload opened — drop your video file, then click Run');
      return {
        ok: true,
        status: 'ready_for_file',
        notes: notes.length ? notes : ['Upload dialog opened; drop video file to complete.']
      };
    }
    notes.push(...fillRes.filled);

    // Optional thumbnail upload
    if (resolvedThumb?.base64) {
      const thumbInput = findYouTubeThumbnailInput();
      if (thumbInput) {
        const thumbFile = buildFileFromPayload(resolvedThumb);
        const dt = new DataTransfer();
        dt.items.add(thumbFile);
        thumbInput.files = dt.files;
        thumbInput.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        thumbInput.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        notes.push(`thumbnail ${resolvedThumb.name}`);
      }
    }

    // Audience: No, it's not made for kids
    const notKids = firstVisible([
      'tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]',
      'tp-yt-paper-radio-button[name*="NOT_MFK"]'
    ]);
    if (notKids) notKids.click();

    // Auto-expand Show More and enter SEO tag chips
    if (content?.tags) {
      const tagsOk = await fillYouTubeTags(content.tags);
      if (tagsOk) notes.push('tags');
    }

    if (autoSubmit) {
      reportProgress(6, totalSteps, `Stepping wizard & setting ${visibility}...`);
      for (let step = 0; step < 3; step += 1) {
        await sleep(650);
        const nextBtn = await waitForEnabledButton(['ytcp-button#next-button', '#next-button'], /^next$/i, 3500);
        if (nextBtn) {
          nextBtn.click();
        } else {
          break;
        }
      }

      await sleep(750);
      const visRadio = await waitForSelector([
        `tp-yt-paper-radio-button[name="${visibility}"]`,
        `#privacy-radios tp-yt-paper-radio-button[name="${visibility}"]`
      ], 3500);
      if (visRadio) {
        visRadio.click();
        notes.push(visibility.toLowerCase());
      }

      const publishBtn = await waitForEnabledButton(['ytcp-button#done-button', '#done-button'], /^(publish|save)$/i, 12000);
      if (publishBtn) {
        publishBtn.click();
        showToast(`Published (${visibility}) on YouTube Studio!`);
        reportProgress(6, totalSteps, `Published (${visibility})!`);
        return { ok: true, status: 'auto_posted', notes };
      }
      notes.push('Publish button still waiting on video processing');
    }

    showToast('YouTube Studio filled — review & click Publish');
    return { ok: true, status: 'autofilled', notes };
  }

  async function attachInstagramMedia(media, totalSteps = 6) {
    await ensureUploadDialogOpen('instagram');

    const alreadyAdvanced = () =>
      Boolean(
        firstVisible([
          'div[role="dialog"] div[aria-label*="Write a caption" i]',
          'div[role="dialog"] textarea[aria-label*="caption" i]',
          'div[role="dialog"] textarea'
        ]) || findByText('div[role="dialog"] button, div[role="dialog"] div[role="button"]', /^(next|share|ok)$/i)
      );

    const existingInput = findFileInput('instagram');
    if (alreadyAdvanced() && (!media?.base64 || !existingInput)) {
      return { ok: true, fileName: media?.name || 'selected-media', alreadyOpen: true };
    }

    if (!media?.base64) {
      return { ok: false, error: 'No media file attached yet.' };
    }

    reportProgress(3, totalSteps, `Attaching media "${media.name}"...`);
    const fileRes = await attachMediaFile(media);
    if (fileRes.ok) {
      await sleep(900);
      if (findFileInput('instagram')?.files?.length || alreadyAdvanced()) {
        return { ok: true, fileName: media.name };
      }
      const dlg = firstVisible(['div[role="dialog"] form', 'div[role="dialog"]']);
      if (dlg && tryDropFile(dlg, buildFileFromPayload(media))) {
        await sleep(900);
        if (alreadyAdvanced()) {
          return { ok: true, fileName: media.name, method: 'drop' };
        }
      }
    }

    // Smart Wait Flow: if Instagram waits on "Select from computer", wait up to 45s for user choice
    reportProgress(3, totalSteps, `Select "${media.name}" in Instagram (waiting)...`);
    showToast(`Select "${media.name}" in Instagram — Nexus will click Next & Share`);
    const waitStart = Date.now();
    while (Date.now() - waitStart < 45000) {
      if (alreadyAdvanced()) {
        return { ok: true, fileName: media.name, method: 'smart_wait' };
      }
      await sleep(500);
    }
    return { ok: false, error: 'Timed out waiting for Instagram media selection.' };
  }

  async function runInstagramWorkflow({ content, resolvedMedia, instagramOptions = {}, mediaAlreadyAttachedName, autoSubmit, notes }) {
    const totalSteps = 6;
    reportProgress(3, totalSteps, 'Opening Instagram Create modal...');
    await ensureUploadDialogOpen('instagram');

    if (!mediaAlreadyAttachedName) {
      const igFileRes = await attachInstagramMedia(resolvedMedia, totalSteps);
      if (igFileRes.ok) {
        if (igFileRes.fileName) notes.push(`attached ${igFileRes.fileName}`);
      } else if (igFileRes.error) {
        notes.push(igFileRes.error);
      }
    }

    // Dismiss optional "Video posts are now shared as reels" popup
    const reelsOkBtn = findByText('div[role="dialog"] button, div[role="dialog"] div[role="button"]', /^ok$/i);
    if (reelsOkBtn && isButtonEnabled(reelsOkBtn)) {
      reelsOkBtn.click();
      await sleep(600);
    }

    reportProgress(4, totalSteps, 'Stepping Crop & Edit screens...');
    for (let step = 0; step < 2; step += 1) {
      if (
        firstVisible([
          'div[role="dialog"] div[aria-label*="Write a caption" i]',
          'div[role="dialog"] textarea[aria-label*="caption" i]',
          'div[role="dialog"] textarea'
        ])
      ) {
        break;
      }
      await sleep(500);
      const laterOkBtn = findByText('div[role="dialog"] button, div[role="dialog"] div[role="button"]', /^ok$/i);
      if (laterOkBtn && isButtonEnabled(laterOkBtn)) {
        laterOkBtn.click();
        await sleep(500);
      }
      const nextBtn = await waitForEnabledButton([], /^next$/i, 3500);
      if (nextBtn) {
        nextBtn.click();
        await sleep(650);
      } else {
        break;
      }
    }

    reportProgress(5, totalSteps, 'Filling caption & hashtags...');
    await waitForSelector([
      'div[role="dialog"] div[aria-label*="Write a caption" i]',
      'div[role="dialog"] textarea[aria-label*="caption" i]',
      'div[role="dialog"] textarea'
    ], 5000);

    const fillRes = autofillUpload(content || {});
    if (fillRes.ok) {
      notes.push(...fillRes.filled);

      if (instagramOptions?.location) {
        const locInput = firstVisible([
          'div[role="dialog"] input[name="creation-location-input"]',
          'div[role="dialog"] input[placeholder*="Add location" i]',
          'div[role="dialog"] input[aria-label*="Add location" i]'
        ]);
        if (locInput && setEditableValue(locInput, instagramOptions.location)) {
          await sleep(700);
          const firstLocOption = firstVisible([
            'div[role="dialog"] [role="listbox"] button',
            'div[role="dialog"] button[role="option"]'
          ]);
          if (firstLocOption) firstLocOption.click();
          notes.push('location');
        }
      }

      if (autoSubmit) {
        reportProgress(6, totalSteps, 'Clicking Share on Instagram...');
        await sleep(500);
        const shareBtn = await waitForEnabledButton([], /^share$/i, 5000);
        if (shareBtn) {
          shareBtn.click();
          showToast('Shared on Instagram!');
          reportProgress(6, totalSteps, 'Shared on Instagram!');
          return { ok: true, status: 'auto_posted', notes };
        }
        notes.push('Share button stayed disabled or not found');
      }

      showToast('Instagram post ready — review & click Share');
      return { ok: true, status: 'autofilled', notes };
    }

    showToast('Instagram Create opened — select media, then click Run');
    return { ok: true, status: 'ready_for_file', notes: notes.length ? notes : ['Create modal opened.'] };
  }

  async function runBrowserAutomation({ content, media, mediaChunkId, thumbnail, thumbChunkId, youtubeOptions, linkedinOptions, instagramOptions, mediaAlreadyAttachedName, autoSubmit }) {
    const resolvedMedia = resolveMediaPayload(media, mediaChunkId);
    const resolvedThumb = resolveMediaPayload(thumbnail, thumbChunkId);
    const platform = detectPlatform();
    const notes = [];
    if (mediaAlreadyAttachedName) {
      notes.push(`attached ${mediaAlreadyAttachedName}`);
    }

    if (platform === 'linkedin') {
      return runLinkedInWorkflow({
        content,
        resolvedMedia,
        linkedinOptions,
        mediaAlreadyAttachedName,
        autoSubmit,
        notes
      });
    }

    if (platform === 'youtube_studio') {
      return runYouTubeStudioWorkflow({
        content,
        resolvedMedia,
        resolvedThumb,
        youtubeOptions,
        autoSubmit,
        notes
      });
    }

    if (platform === 'instagram') {
      return runInstagramWorkflow({
        content,
        resolvedMedia,
        instagramOptions,
        mediaAlreadyAttachedName,
        autoSubmit,
        notes
      });
    }

    const fallbackFill = autofillUpload(content || {});
    return fallbackFill.ok ? { ok: true, status: 'autofilled', notes: fallbackFill.filled } : fallbackFill;
  }

  function fillReply(text) {
    const active = document.activeElement;
    const isActiveEditable =
      active &&
      isVisible(active) &&
      (active.isContentEditable || active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && active.type === 'text'));

    const replyBox =
      (isActiveEditable && active) ||
      firstVisible([
        'ytd-commentbox #contenteditable-root',
        '#contenteditable-root[contenteditable="true"]',
        'ytcp-comment-composer #textarea',
        'textarea[aria-label*="Add a comment" i]',
        'div[aria-label*="Message" i][role="textbox"]',
        'div.comments-comment-box__form div.ql-editor',
        'div.msg-form__contenteditable[contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
        'textarea'
      ]);

    if (replyBox && setEditableValue(replyBox, text)) {
      showToast('Reply inserted');
      return { ok: true };
    }
    return {
      ok: false,
      error: 'Click into a comment or DM reply box on the page first, then try Insert again.'
    };
  }

  function fillBio(text) {
    const active = document.activeElement;
    const isActiveEditable =
      active &&
      isVisible(active) &&
      (active.isContentEditable || active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && active.type === 'text'));

    const bioBox =
      (isActiveEditable && active) ||
      firstVisible([
        'textarea[id*="pepBio" i]',
        'textarea[name="biography"]',
        'textarea[aria-label*="Bio" i]',
        'textarea[aria-label*="About" i]',
        'input[aria-label*="Headline" i]',
        '#description-textarea #textbox',
        'div[role="dialog"] textarea',
        'div[role="dialog"] input[type="text"]',
        'textarea'
      ]);

    if (bioBox && setEditableValue(bioBox, text)) {
      showToast('Profile text inserted');
      return { ok: true };
    }
    return {
      ok: false,
      error: 'Open your Edit Profile / Channel Customization box (or click inside the bio/headline field) first.'
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    (async () => {
      switch (message?.type) {
        case 'SCAN_PAGE':
          sendResponse({ ok: true, data: scanPage() });
          break;
        case 'AUTOFILL_UPLOAD':
          sendResponse(autofillUpload(message.payload || {}));
          break;
        case 'FILL_REPLY':
          sendResponse(fillReply(message.text || ''));
          break;
        case 'FILL_BIO':
          sendResponse(fillBio(message.text || ''));
          break;
        case 'CHUNK_MEDIA_START': {
          const { id, name, mimeType } = message.payload || {};
          chunkBuffers.set(id, { name, mimeType, chunks: [] });
          sendResponse({ ok: true });
          break;
        }
        case 'CHUNK_MEDIA_APPEND': {
          const { id, chunk } = message.payload || {};
          const entry = chunkBuffers.get(id);
          if (!entry) throw new Error('Chunk buffer not found.');
          entry.chunks.push(chunk);
          sendResponse({ ok: true });
          break;
        }
        case 'ATTACH_MEDIA_FILE': {
          const resolved = resolveMediaPayload(message.payload, message.payload?.mediaChunkId) || message.payload || {};
          sendResponse(await attachMediaFile(resolved));
          break;
        }
        case 'ENSURE_LINKEDIN_DIALOG':
          sendResponse({ ok: Boolean(await ensureLinkedInPostDialogOpen()) });
          break;
        case 'ENSURE_INSTAGRAM_DIALOG':
          sendResponse({ ok: Boolean(await ensureUploadDialogOpen('instagram')) });
          break;
        case 'RUN_BROWSER_AUTOMATE':
          sendResponse(await runBrowserAutomation(message.payload || {}));
          break;
        default:
          sendResponse({ ok: false, error: 'Unsupported content script action.' });
      }
    })().catch((err) => {
      sendResponse({ ok: false, error: err?.message || String(err) });
    });
    return true;
  });
})();
