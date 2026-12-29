/**
 * Free Local AI Visual & Motion-Video Generator
 * Uses Gemini-generated slide copy + palette to render crisp PNG cards
 * and animated multi-scene WebM short videos via HTML5 Canvas + MediaRecorder.
 */

const PALETTES = {
  indigo: ['#0f172a', '#312e81', '#6366f1', '#a5b4fc'],
  emerald: ['#052e16', '#064e3b', '#10b981', '#a7f3d0'],
  amber: ['#1c1917', '#78350f', '#f59e0b', '#fde68a'],
  rose: ['#1f0b18', '#881337', '#f43f5e', '#fecdd3'],
  cyan: ['#082f49', '#164e63', '#06b6d4', '#a5f3fc']
};

function wrapLines(ctx, text, maxWidth) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pickPalette(themeName) {
  const key = (themeName || '').toLowerCase();
  return PALETTES[key] || PALETTES.indigo;
}

function drawBackdrop(ctx, w, h, palette, phase = 0) {
  const [c0, c1, c2] = palette;
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, c0);
  grad.addColorStop(0.55, c1);
  grad.addColorStop(1, '#070913');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Ambient glow orb
  const orbX = w * (0.75 + Math.sin(phase * Math.PI * 2) * 0.08);
  const orbY = h * (0.22 + Math.cos(phase * Math.PI * 2) * 0.06);
  const orb = ctx.createRadialGradient(orbX, orbY, 10, orbX, orbY, w * 0.55);
  orb.addColorStop(0, `${c2}55`);
  orb.addColorStop(1, 'transparent');
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, w, h);
}

/**
 * Render a branded PNG graphic card (1080x1080 square or 1280x720 YouTube thumbnail).
 */
export async function renderGraphicPng(visual = {}, brandLabel = 'Nexus', options = {}) {
  const isThumb = options.aspect === '16:9';
  const w = isThumb ? 1280 : 1080;
  const h = isThumb ? 720 : 1080;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const palette = pickPalette(visual.theme);

  drawBackdrop(ctx, w, h, palette, 0.2);

  const pad = isThumb ? 48 : 72;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
  ctx.strokeStyle = `${palette[3]}44`;
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, pad, pad, w - pad * 2, h - pad * 2, 32);
  ctx.fill();
  ctx.stroke();

  // Top badge
  ctx.fillStyle = palette[2];
  drawRoundedRect(ctx, pad + 42, pad + 38, 250, 44, 22);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText((visual.badge || brandLabel || 'NEXUS').slice(0, 18).toUpperCase(), pad + 66, pad + 68);

  // Headline
  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 ${isThumb ? 62 : 58}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const titleLines = wrapLines(ctx, visual.headline || visual.title || 'Creator Insight', w - (pad + 42) * 2).slice(0, isThumb ? 3 : 3);
  let y = pad + (isThumb ? 160 : 178);
  for (const line of titleLines) {
    ctx.fillText(line, pad + 42, y);
    y += isThumb ? 74 : 72;
  }

  // Bullet points (compact on 16:9 thumbnail)
  y += isThumb ? 16 : 30;
  const points = (visual.points || []).slice(0, isThumb ? 2 : 3);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    const rowH = isThumb ? 78 : 118;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    drawRoundedRect(ctx, pad + 42, y, w - (pad + 42) * 2, rowH, 18);
    ctx.fill();

    ctx.fillStyle = palette[3];
    ctx.font = `800 ${isThumb ? 26 : 32}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillText(`0${i + 1}`, pad + 72, y + (isThumb ? 48 : 70));

    ctx.fillStyle = '#e2e8f0';
    ctx.font = `600 ${isThumb ? 26 : 30}px system-ui, -apple-system, Segoe UI, sans-serif`;
    const ptLines = wrapLines(ctx, pt, w - (pad + 42) * 2 - 120).slice(0, isThumb ? 1 : 2);
    let py = ptLines.length > 1 ? y + 48 : y + (isThumb ? 48 : 68);
    for (const pl of ptLines) {
      ctx.fillText(pl, pad + 140, py);
      py += 38;
    }
    y += rowH + (isThumb ? 14 : 22);
  }

  // Footer CTA
  ctx.fillStyle = palette[3];
  ctx.font = '700 26px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText((visual.cta || 'Watch till the end').slice(0, 52), pad + 42, h - pad - 32);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const prefix = isThumb ? 'nexus-thumb' : 'nexus-card';
  return new File([blob], `${prefix}-${Date.now()}.png`, { type: 'image/png' });
}

/**
 * Render an animated 6-second WebM video (720x1280 for Shorts or 1280x720 for 16:9 Video).
 */
export async function renderShortVideoWebm(visual = {}, brandLabel = 'Nexus', durationMs = 6000, options = {}) {
  const isLandscape = options.aspect === '16:9';
  const w = isLandscape ? 1280 : 720;
  const h = isLandscape ? 720 : 1280;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const palette = pickPalette(visual.theme);

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';

  const stream = canvas.captureStream(24);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const slides = [
    {
      label: visual.badge || brandLabel || 'NEXUS',
      heading: visual.headline || visual.title || 'Quick Breakdown',
      sub: 'Watch till the end'
    },
    ...(visual.points || []).slice(0, 3).map((pt, idx) => ({
      label: `KEY POINT 0${idx + 1}`,
      heading: pt,
      sub: ''
    })),
    {
      label: 'NEXT STEP',
      heading: visual.cta || 'Subscribe & Follow for More!',
      sub: brandLabel || 'Nexus'
    }
  ];

  const donePromise = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      resolve(new File([blob], `nexus-video-${Date.now()}.webm`, { type: 'video/webm' }));
    };
    recorder.onerror = (e) => reject(e.error || new Error('Video recording failed.'));
  });

  recorder.start(250);
  const start = performance.now();

  await new Promise((resolve) => {
    const drawFrame = () => {
      const elapsed = performance.now() - start;
      const progress = Math.min(1, elapsed / durationMs);
      const slideIdx = Math.min(slides.length - 1, Math.floor(progress * slides.length));
      const slideProgress = (progress * slides.length) - slideIdx;
      const slide = slides[slideIdx];

      drawBackdrop(ctx, w, h, palette, progress);

      const boxX = isLandscape ? 80 : 48;
      const boxY = isLandscape ? 70 : 170;
      const boxW = w - boxX * 2;
      const boxH = h - boxY * 2;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
      ctx.strokeStyle = `${palette[3]}44`;
      ctx.lineWidth = 3;
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 32);
      ctx.fill();
      ctx.stroke();

      const alpha = Math.min(1, slideProgress * 4);
      const yOffset = (1 - Math.min(1, slideProgress * 3.5)) * 24;
      ctx.save();
      ctx.globalAlpha = alpha;

      const innerX = boxX + 44;
      const badgeY = boxY + 46 + yOffset;
      ctx.fillStyle = palette[2];
      drawRoundedRect(ctx, innerX, badgeY, 270, 46, 23);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 22px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(String(slide.label).slice(0, 18).toUpperCase(), innerX + 24, badgeY + 31);

      ctx.fillStyle = '#f8fafc';
      ctx.font = `800 ${isLandscape ? 54 : 52}px system-ui, -apple-system, Segoe UI, sans-serif`;
      const lines = wrapLines(ctx, slide.heading, boxW - 88).slice(0, isLandscape ? 4 : 6);
      let ty = badgeY + (isLandscape ? 120 : 140);
      for (const line of lines) {
        ctx.fillText(line, innerX, ty);
        ty += isLandscape ? 68 : 68;
      }

      if (slide.sub) {
        ctx.fillStyle = palette[3];
        ctx.font = '600 28px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.fillText(slide.sub.slice(0, 42), innerX, boxY + boxH - 54);
      }

      ctx.restore();

      const barY = h - (isLandscape ? 36 : 90);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      drawRoundedRect(ctx, boxX, barY, boxW, 10, 5);
      ctx.fill();
      ctx.fillStyle = palette[2];
      drawRoundedRect(ctx, boxX, barY, Math.max(12, boxW * progress), 10, 5);
      ctx.fill();

      if (elapsed < durationMs) {
        requestAnimationFrame(drawFrame);
      } else {
        recorder.stop();
        resolve();
      }
    };
    requestAnimationFrame(drawFrame);
  });

  return donePromise;
}
