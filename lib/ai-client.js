/**
 * Nexus Extension AI & Cloud Client
 * Uses the user's own API key (stored in the Extension UI / chrome.storage.local)
 * directly for AI calls — no AI key is required on the backend server.
 */

export const DEFAULT_SETTINGS = {
  aiProvider: 'gemini',
  aiApiKey: '',
  aiModel: '',
  backendUrl: 'http://localhost:8787',
  accessToken: '',
  offlineDemoFallback: true,
  contentType: 'Educational / Tips',
  creatorNiche: '',
  targetAudience: '',
  contentPillars: '',
  preferredLanguage: 'English',
  preferredTone: 'Engaging',
  brandVoice: 'Clear, engaging, authentic, and audience-focused.'
};

function cleanBaseUrl(url) {
  return (url || DEFAULT_SETTINGS.backendUrl).trim().replace(/\/+$/, '');
}

function parseJsonResponse(rawText) {
  const trimmed = (rawText || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('AI response could not be parsed as valid JSON.');
  }
}

function buildDirectPrompts(task, payload, settings) {
  const voiceContext = [
    settings.contentType ? `Content type: ${settings.contentType}.` : '',
    settings.creatorNiche ? `Creator niche: ${settings.creatorNiche}.` : '',
    settings.targetAudience ? `Target audience: ${settings.targetAudience}.` : '',
    settings.contentPillars ? `Core topic pillars: ${settings.contentPillars}.` : '',
    settings.brandVoice ? `Brand voice: ${settings.brandVoice}.` : ''
  ].filter(Boolean).join(' ');

  const systemPrompt = `You are Nexus, an expert social media strategist, YouTube/Instagram/LinkedIn growth copilot, and web profile optimizer. ${voiceContext} Respond ONLY with valid JSON matching the exact schema.`;

  if (task === 'upload_pack') {
    const autoPick = Boolean(payload.autoPickTopic || !payload.topic?.trim());
    const recentList = Array.isArray(payload.recentTopics) && payload.recentTopics.length
      ? `Avoid repeating these recent topics: ${payload.recentTopics.slice(0, 15).join(' | ')}.`
      : '';

    const ytHint = payload.platform === 'youtube' || payload.platform === 'youtube_studio'
      ? `YouTube Format: ${payload.youtubeFormat === 'shorts' ? 'YouTube Shorts (vertical <60s, include #Shorts in caption/description, punchy hook)' : 'Regular YouTube Video (16:9, strong clickable SEO title under 95 chars, structured description)'}.`
      : '';
    const liHint = payload.platform === 'linkedin'
      ? 'LinkedIn Style: Start with a scroll-stopping 2-line hook before "see more", use crisp 1-2 line paragraphs with clean line breaks, end with a thoughtful question CTA, and include only 3-5 relevant hashtags.'
      : '';
    const igHint = payload.platform === 'instagram'
      ? `Instagram Style (${payload.instagramFormat === 'reel' ? 'Reel 9:16' : 'Feed Post'}): Start with a punchy first line under 80 chars, use clean scannable spacing, add a Save/Share/Comment CTA, and include 5-10 high-relevance Instagram hashtags.`
      : '';

    return {
      systemPrompt,
      userPrompt: `Create an upload metadata + visual card pack for platform "${payload.platform || 'youtube'}".
${ytHint}
${liHint}
${igHint}
Language: ${payload.language || settings.preferredLanguage || 'English'}
Tone: ${payload.tone || settings.preferredTone || 'Engaging'}
${autoPick
  ? `Topic mode: AUTO-PICK a fresh, high-performing topic tailored to the creator's content type, niche, pillars, and target audience. ${recentList}`
  : `Topic / Context: ${payload.topic}`}
Media info: ${payload.mediaName ? `${payload.mediaType || 'media'} file "${payload.mediaName}" (${payload.mediaSize || ''})` : 'Generate visual script too'}
Scanned page context: ${JSON.stringify(payload.pageSummary || {})}

Return JSON with exact keys:
{
  "pickedTopic": "the specific topic chosen for this post (3-8 words)",
  "title": "compelling title or opening hook",
  "caption": "platform-ready description or post body with clear spacing and CTA",
  "hashtags": "5-10 relevant hashtags separated by spaces",
  "tags": "comma-separated SEO tags/keywords",
  "thumbnailIdea": "concise thumbnail or cover visual suggestion",
  "bestTimeTip": "1 short tip specific to this platform",
  "visual": {
    "theme": "one of: indigo, emerald, amber, rose, cyan",
    "badge": "1-2 word category label",
    "headline": "punchy 5-8 word visual headline",
    "points": ["concise takeaway 1 (max 8 words)", "concise takeaway 2 (max 8 words)", "concise takeaway 3 (max 8 words)"],
    "cta": "short 4-7 word call to action"
  }
}`
    };
  }

  if (task === 'profile_audit') {
    return {
      systemPrompt,
      userPrompt: `Audit this public profile or webpage and generate improved bio/headline/page copy.
Platform: ${payload.platform || 'web'}
Goal: ${payload.goal || 'Grow followers, clarity, and profile clicks'}
Scanned Page Data: ${JSON.stringify(payload.pageData || {})}

Return JSON with exact keys:
{
  "score": 0,
  "summary": "2-sentence crisp audit",
  "strengths": ["up to 3 strengths"],
  "issues": ["up to 3 high-impact improvements"],
  "bioOptions": [
    {"label": "Option style name", "text": "Ready-to-paste bio/headline/about"},
    {"label": "Alternative style", "text": "Ready-to-paste bio/headline/about"}
  ],
  "nextSteps": ["2-3 concrete actions to take today"]
}`
    };
  }

  return {
    systemPrompt,
    userPrompt: `Draft 3 replies to this comment or DM on ${payload.platform || 'social'}.
Desired tone/goal: ${payload.tone || 'Friendly & engaging'}
Language: ${payload.language || 'English'}
Incoming comment/DM: "${payload.incomingText || ''}"
Page context: ${JSON.stringify(payload.pageSummary || {})}

Return JSON with exact keys:
{
  "replies": [
    {"tone": "label 1", "text": "reply 1"},
    {"tone": "label 2", "text": "reply 2"},
    {"tone": "label 3", "text": "reply 3"}
  ]
}`
  };
}

async function runDirectUserKey(task, payload, settings) {
  const provider = (settings.aiProvider || 'gemini').toLowerCase();
  const apiKey = settings.aiApiKey?.trim();
  if (!apiKey || provider === 'server') return null;

  const { systemPrompt, userPrompt } = buildDirectPrompts(task, payload, settings);

  if (provider === 'gemini') {
    const rawModel = settings.aiModel?.trim();
    const primaryModel = !rawModel || rawModel === 'gemini-2.5-flash' ? 'gemini-3.5-flash-lite' : rawModel;

    const callOnce = async (modelName) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.7, responseMimeType: 'application/json' }
        })
      });
    };

    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    let usedModel = primaryModel;
    let res = await callOnce(usedModel);

    // Retry twice on transient 503/429 capacity spikes
    for (const waitMs of [700, 1400]) {
      if (res.status !== 503 && res.status !== 429) break;
      await delay(waitMs);
      res = await callOnce(usedModel);
    }

    // If still busy (503/429) or 404, discover other active Gemini Flash models on this API key
    if (res.status === 503 || res.status === 429 || res.status === 404) {
      try {
        const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
        if (listRes.ok) {
          const listData = await listRes.json();
          const candidates = (listData.models || [])
            .filter((m) =>
              (m.supportedGenerationMethods || []).includes('generateContent') &&
              /gemini/i.test(m.name) &&
              /flash/i.test(m.name) &&
              !/gemini-1\.|gemini-2\.0/i.test(m.name)
            )
            .map((m) => m.name.replace(/^models\//, ''))
            .filter((name) => name !== usedModel);

          for (const alt of candidates.slice(0, 4)) {
            const altRes = await callOnce(alt);
            if (altRes.ok) {
              res = altRes;
              usedModel = alt;
              break;
            }
          }
        }
      } catch {
        // Keep original error response
      }
    }

    if (!res.ok) throw new Error(`Gemini API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Gemini returned an empty response.');
    return { ...parseJsonResponse(text), isDemo: false, provider: 'gemini', model: usedModel };
  }

  if (provider === 'groq' || provider === 'openai') {
    const isGroq = provider === 'groq';
    const baseUrl = isGroq ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1';
    const model = settings.aiModel?.trim() || (isGroq ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini');
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) throw new Error(`${provider.toUpperCase()} API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error(`${provider.toUpperCase()} returned an empty response.`);
    return { ...parseJsonResponse(text), isDemo: false, provider, model };
  }

  if (provider === 'claude') {
    const model = settings.aiModel?.trim() || 'claude-sonnet-4-20250514';
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model,
        max_tokens: 1200,
        temperature: 0.7,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }]
      })
    });
    if (!res.ok) throw new Error(`Claude API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
    const data = await res.json();
    const textBlock = (data.content || []).find((b) => b.type === 'text');
    if (!textBlock?.text) throw new Error('Claude returned an empty response.');
    return { ...parseJsonResponse(textBlock.text), isDemo: false, provider: 'claude', model };
  }

  return null;
}

function buildOfflineDemo(task, payload = {}) {
  const topic = payload.topic?.trim() || payload.mediaName || 'your latest update';
  const isHinglish = payload.language === 'Hinglish';

  if (task === 'upload_pack') {
    return {
      isDemo: true,
      provider: 'demo',
      pickedTopic: topic,
      title: isHinglish ? `${topic} — Ye Trick Miss Mat Karna!` : `How to Master ${topic} (Step-by-Step)`,
      caption: isHinglish
        ? `Aaj ke post mein humne cover kiya ${topic} simple steps mein.\n\nSave kar lo aur comment mein batao next topic kya chahiye!`
        : `Everything you need to know about ${topic} in one clean breakdown.\n\nSave this for later and drop your questions below!`,
      hashtags: '#contentcreator #aitools #growth #socialmedia',
      tags: `${topic}, tutorial, creator workflow`,
      thumbnailIdea: `High-contrast visual highlighting "${topic}" with a 3-word hook.`,
      bestTimeTip: 'Demo active — enter your Gemini API key in the API box above to use live AI.',
      visual: {
        theme: 'indigo',
        badge: 'PRO TIP',
        headline: topic.slice(0, 46),
        points: [
          'Start with one clear repeatable workflow',
          'Focus on value and hook in first 3 seconds',
          'Stay consistent with scheduled posts'
        ],
        cta: 'Save & Follow for more!'
      }
    };
  }

  if (task === 'profile_audit') {
    return {
      isDemo: true,
      provider: 'demo',
      score: 75,
      summary: 'Demo audit: Enter your Gemini API key in the Nexus API section for live AI audits.',
      strengths: ['Active platform profile'],
      issues: ['Sharpen the first line of your bio with your niche + outcome', 'Add a clear CTA'],
      bioOptions: [
        { label: 'Value + CTA', text: 'Helping creators build smarter workflows | Weekly breakdowns | Link below' }
      ],
      nextSteps: ['Paste your Gemini key in the Nexus API box to unlock live analysis']
    };
  }

  return {
    isDemo: true,
    provider: 'demo',
    replies: [
      { tone: 'Friendly', text: 'Thanks so much! Glad this was helpful.' },
      { tone: 'Engaging', text: 'Appreciate you! Which part are you trying first?' },
      { tone: 'Value CTA', text: 'Thank you! Steps are in the caption — DM if you need help.' }
    ]
  };
}

export async function fetchCloudHealth(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const baseUrl = cleanBaseUrl(merged.backendUrl);
  const res = await fetch(`${baseUrl}/api/health`);
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Backend health check failed (${res.status})`);
  }
  return data;
}

export async function runAITask(task, payload, settings) {
  const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };

  // 1. Always use the user's own UI-stored API key directly when present (never sent to backend server)
  if (merged.aiApiKey?.trim() && merged.aiProvider !== 'server') {
    const directResult = await runDirectUserKey(task, payload, merged);
    if (directResult) return directResult;
  }

  // 2. If user chose Cloud Server Default (or left personal key blank), try Cloud Backend
  if (merged.aiProvider === 'server') {
    const baseUrl = cleanBaseUrl(merged.backendUrl);
    const headers = { 'Content-Type': 'application/json' };
    if (merged.accessToken?.trim()) {
      headers['x-nexus-token'] = merged.accessToken.trim();
    }

    const response = await fetch(`${baseUrl}/api/ai/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        task,
        userAi: { provider: 'server' },
        payload: {
          ...payload,
          creatorNiche: merged.creatorNiche,
          brandVoice: merged.brandVoice
        }
      })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.error || `Cloud API error (${response.status})`);
    }
    return data.data;
  }

  // 3. No personal key entered yet -> Demo fallback (or prompt user)
  if (merged.offlineDemoFallback) {
    return buildOfflineDemo(task, payload);
  }
  throw new Error('Enter your Gemini API key in the API box first.');
}
