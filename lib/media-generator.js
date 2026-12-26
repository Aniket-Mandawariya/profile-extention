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
 * Render a 1080x1080 branded PNG graphic card from visual script data.
 */
export async function renderGraphicPng(visual = {}, brandLabel = 'Nexus') {
  const w = 1080;
  const h = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const palette = pickPalette(visual.theme);

  drawBackdrop(ctx, w, h, palette, 0.2);

  // Card frame
  ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
  ctx.strokeStyle = `${palette[3]}44`;
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 72, 72, w - 144, h - 144, 36);
  ctx.fill();
  ctx.stroke();

  // Top badge
  ctx.fillStyle = palette[2];
  drawRoundedRect(ctx, 120, 122, 260, 48, 24);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText((visual.badge || brandLabel || 'NEXUS').slice(0, 18).toUpperCase(), 146, 154);

  // Headline
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 58px system-ui, -apple-system, Segoe UI, sans-serif';
  const titleLines = wrapLines(ctx, visual.headline || visual.title || 'Creator Insight', w - 240).slice(0, 3);
  let y = 250;
  for (const line of titleLines) {
    ctx.fillText(line, 120, y);
    y += 72;
  }

  // Bullet points
  y += 30;
  const points = (visual.points || []).slice(0, 3);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    drawRoundedRect(ctx, 120, y, w - 240, 118, 20);
    ctx.fill();

    ctx.fillStyle = palette[3];
    ctx.font = '800 32px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(`0${i + 1}`, 152, y + 70);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 30px system-ui, -apple-system, Segoe UI, sans-serif';
    const ptLines = wrapLines(ctx, pt, w - 360).slice(0, 2);
    let py = ptLines.length > 1 ? y + 48 : y + 68;
    for (const pl of ptLines) {
      ctx.fillText(pl, 224, py);
      py += 38;
    }
    y += 140;
  }

  // Footer CTA
  ctx.fillStyle = palette[3];
  ctx.font = '700 28px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText((visual.cta || 'Follow for more daily breakdowns').slice(0, 52), 120, h - 122);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new File([blob], `nexus-card-${Date.now()}.png`, { type: 'image/png' });
}

/**
 * Render an animated 6-second 720x1280 vertical WebM short video (Reels/Shorts/LinkedIn).
 */
export async function renderShortVideoWebm(visual = {}, brandLabel = 'Nexus', durationMs = 6000) {
  const w = 720;
  const h = 1280;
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
      heading: visual.cta || 'Save & Follow for More!',
      sub: brandLabel || 'Nexus Autopilot'
    }
  ];

  const donePromise = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      resolve(new File([blob], `nexus-short-${Date.now()}.webm`, { type: 'video/webm' }));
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

      // Subtle card panel
      ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
      ctx.strokeStyle = `${palette[3]}44`;
      ctx.lineWidth = 3;
      drawRoundedRect(ctx, 48, 170, w - 96, h - 340, 36);
      ctx.fill();
      ctx.stroke();

      // Fade/slide animation
      const alpha = Math.min(1, slideProgress * 4);
      const yOffset = (1 - Math.min(1, slideProgress * 3.5)) * 28;
      ctx.save();
      ctx.globalAlpha = alpha;

      // Pill badge
      ctx.fillStyle = palette[2];
      drawRoundedRect(ctx, 90, 240 + yOffset, 280, 50, 25);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(String(slide.label).slice(0, 18).toUpperCase(), 118, 273 + yOffset);

      // Main slide text
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 54px system-ui, -apple-system, Segoe UI, sans-serif';
      const lines = wrapLines(ctx, slide.heading, w - 180).slice(0, 6);
      let ty = 400 + yOffset;
      for (const line of lines) {
        ctx.fillText(line, 90, ty);
        ty += 70;
      }

      if (slide.sub) {
        ctx.fillStyle = palette[3];
        ctx.font = '600 30px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.fillText(slide.sub.slice(0, 40), 90, h - 250);
      }

      ctx.restore();

      // Progress bar at bottom
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      drawRoundedRect(ctx, 48, h - 90, w - 96, 12, 6);
      ctx.fill();
      ctx.fillStyle = palette[2];
      drawRoundedRect(ctx, 48, h - 90, Math.max(12, (w - 96) * progress), 12, 6);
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
