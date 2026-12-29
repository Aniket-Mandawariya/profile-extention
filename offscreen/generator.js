import { renderGraphicPng, renderShortVideoWebm } from '../lib/media-generator.js';
import { saveMediaBlob } from '../lib/media-db.js';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen' || message?.type !== 'RENDER_AUTOPILOT_MEDIA') {
    return false;
  }

  (async () => {
    const { jobId, mediaKind, visual, brandLabel, aspect } = message.payload || {};
    const file =
      mediaKind === 'video'
        ? await renderShortVideoWebm(visual, brandLabel, 6000, { aspect: aspect || '9:16' })
        : await renderGraphicPng(visual, brandLabel, { aspect: aspect || '1:1' });

    await saveMediaBlob(jobId, file);
    sendResponse({
      ok: true,
      name: file.name,
      mimeType: file.type,
      size: file.size
    });
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true;
});
