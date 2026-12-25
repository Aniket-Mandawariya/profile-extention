import { runAITask } from './ai.js';
import { publishToPlatform } from './social-oauth.js';

export async function executeAutomationJob(job, store, userAi = {}) {
  store.updateJob(job.id, { status: 'running' });

  try {
    let content = job.content || {};
    if (job.autoGenerate !== false && (!content.caption || !content.title)) {
      const primaryPlatform = job.platforms?.[0] || 'youtube';
      const generated = await runAITask(
        'upload_pack',
        {
          platform: primaryPlatform,
          topic: job.topic,
          language: job.language,
          tone: job.tone,
          mediaName: job.mediaName,
          mediaType: job.mediaMime,
          creatorNiche: job.creatorNiche,
          brandVoice: job.brandVoice
        },
        userAi
      );
      content = {
        title: content.title || generated.title || '',
        caption: content.caption || generated.caption || '',
        hashtags: content.hashtags || generated.hashtags || '',
        tags: content.tags || generated.tags || '',
        thumbnailIdea: generated.thumbnailIdea || ''
      };
    }

    const updatedJob = store.updateJob(job.id, { content });
    const results = {};
    let hasPublished = false;
    let hasError = false;

    for (const platform of job.platforms || []) {
      try {
        const res = await publishToPlatform(platform, updatedJob, store);
        results[platform] = res;
        if (res.status === 'published') hasPublished = true;
      } catch (err) {
        hasError = true;
        results[platform] = {
          status: 'failed',
          error: err?.message || String(err)
        };
      }
    }

    const finalStatus = hasError && !hasPublished
      ? 'failed'
      : hasPublished
        ? 'published'
        : 'simulated';

    return store.updateJob(job.id, {
      status: finalStatus,
      results,
      completedAt: new Date().toISOString()
    });
  } catch (err) {
    return store.updateJob(job.id, {
      status: 'failed',
      error: err?.message || String(err)
    });
  }
}

export function startScheduler(store, intervalMs = 15_000) {
  let busy = false;

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = Date.now();
      const dueJobs = store
        .listJobs()
        .filter((j) => j.status === 'scheduled' && j.scheduledAt && new Date(j.scheduledAt).getTime() <= now);

      for (const job of dueJobs) {
        await executeAutomationJob(job, store);
      }
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
