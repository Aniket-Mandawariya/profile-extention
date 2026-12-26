/**
 * Nexus Multi-Provider AI Engine
 * Supports Google Gemini (Free tier), Groq (Free tier), OpenAI, and Anthropic Claude.
 * Accepts per-request user API keys (BYOK, never persisted on server) or falls back
 * to hidden server-side environment keys.
 */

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

function buildPrompts(task, payload = {}) {
  const voiceContext = [
    payload.creatorNiche ? `Creator niche: ${payload.creatorNiche}.` : '',
    payload.brandVoice ? `Brand voice: ${payload.brandVoice}.` : ''
  ].filter(Boolean).join(' ');

  const systemPrompt = `You are Nexus, an expert social media strategist, YouTube/Instagram/LinkedIn growth copilot, and web profile optimizer. ${voiceContext} Respond ONLY with valid JSON matching the exact requested schema. Do not include commentary outside JSON.`;

  if (task === 'upload_pack') {
    const autoPick = Boolean(payload.autoPickTopic || !payload.topic?.trim());
    return {
      systemPrompt,
      userPrompt: `Create an upload metadata + visual card pack for platform "${payload.platform || 'youtube'}".
Language: ${payload.language || 'English'}
Tone: ${payload.tone || 'Engaging'}
${autoPick ? 'Topic mode: AUTO-PICK a fresh, high-performing topic tailored to the creator.' : `Topic / Context: ${payload.topic}`}
Media info: ${payload.mediaName ? `${payload.mediaType || 'media'} file "${payload.mediaName}" (${payload.mediaSize || ''})` : 'Generate visual script too'}
Scanned page context: ${JSON.stringify(payload.pageSummary || {})}

Return JSON with exact keys:
{
  "pickedTopic": "specific topic chosen (3-8 words)",
  "title": "compelling title or opening hook",
  "caption": "platform-ready description or post body with clear spacing and a CTA",
  "hashtags": "5-10 relevant hashtags separated by spaces",
  "tags": "comma-separated SEO tags/keywords",
  "thumbnailIdea": "concise thumbnail or cover visual suggestion",
  "bestTimeTip": "1 short tip specific to this platform and post",
  "visual": {
    "theme": "indigo | emerald | amber | rose | cyan",
    "badge": "1-2 word label",
    "headline": "punchy 5-8 word headline",
    "points": ["point 1", "point 2", "point 3"],
    "cta": "short CTA"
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

  if (task === 'reply_drafts') {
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

  throw new Error(`Unknown AI task: ${task}`);
}

function buildDemoFallback(task, payload = {}) {
  const topic = payload.topic?.trim() || payload.mediaName || 'your latest update';
  const platform = payload.platform || 'youtube';
  const isHinglish = payload.language === 'Hinglish';

  if (task === 'upload_pack') {
    return {
      isDemo: true,
      provider: 'demo',
      title: isHinglish ? `${topic} — Complete Step-by-Step!` : `How to Master ${topic} (Practical Guide)`,
      caption: platform === 'linkedin'
        ? `A quick breakdown on ${topic}.\n\nFocus on one repeatable workflow, ship consistently, and let real audience feedback guide the next iteration.\n\nWhat's your take on ${topic}?`
        : isHinglish
          ? `Aaj ke post mein humne cover kiya ${topic} bilkul easy steps mein.\n\nSave kar lo aur comment mein batao next topic kya chahiye!`
          : `Everything you need to know about ${topic} in one clean breakdown.\n\nSave this for later and drop your questions below!`,
      hashtags: '#creator #aitools #growth #contentstrategy #productivity',
      tags: `${topic}, tutorial, workflow, creator tips`,
      thumbnailIdea: `High-contrast split frame highlighting "${topic}" with a 3-word hook.`,
      bestTimeTip: 'Demo Mode active — paste your free Gemini or Groq API key in the API section to enable live AI.'
    };
  }

  if (task === 'profile_audit') {
    const name = payload.pageData?.profileName || 'Creator Profile';
    return {
      isDemo: true,
      provider: 'demo',
      score: 78,
      summary: `Demo audit for ${name}: Solid base, and adding a clearer value proposition + CTA will lift conversions.`,
      strengths: ['Clear identity on platform', 'Strong niche potential'],
      issues: ['First line should state who you help and the outcome', 'Add a direct CTA link or DM keyword'],
      bioOptions: [
        {
          label: 'Value + CTA',
          text: 'Helping creators & builders scale faster with practical AI workflows | Weekly drops | Link below'
        },
        {
          label: 'Short & Sharp',
          text: 'Practical growth, tech & creator systems. Zero fluff.'
        }
      ],
      nextSteps: ['Pin your top intro video/post', 'Align headline keywords with your target niche']
    };
  }

  if (task === 'reply_drafts') {
    return {
      isDemo: true,
      provider: 'demo',
      replies: [
        { tone: 'Friendly', text: 'Thanks a ton! Really glad this was useful — happy to share a deeper breakdown soon.' },
        { tone: 'Engaging', text: 'Appreciate you! Which part are you planning to try first?' },
        { tone: 'Value CTA', text: 'Thank you! Exact steps are in the caption — let me know if you want the workflow link.' }
      ]
    };
  }

  return { isDemo: true, provider: 'demo' };
}

async function callGemini(apiKey, model, systemPrompt, userPrompt) {
  const candidate = model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  let usedModel = candidate === 'gemini-2.5-flash' ? 'gemini-3.5-flash-lite' : candidate;

  const callOnce = (m) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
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

  let res = await callOnce(usedModel);
  if (res.status === 503 || res.status === 429) {
    await new Promise((r) => setTimeout(r, 900));
    res = await callOnce(usedModel);
  }
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Gemini API error (${res.status}): ${err.slice(0, 240)}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned an empty response.');
  return { ...parseJsonResponse(text), isDemo: false, provider: 'gemini', model: usedModel };
}

async function callOpenAICompatible(baseUrl, providerName, apiKey, model, systemPrompt, userPrompt) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/chat/completions`, {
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
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`${providerName} API error (${res.status}): ${err.slice(0, 240)}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error(`${providerName} returned an empty response.`);
  return { ...parseJsonResponse(text), isDemo: false, provider: providerName.toLowerCase(), model };
}

async function callClaude(apiKey, model, systemPrompt, userPrompt) {
  const safeModel = model || process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: safeModel,
      max_tokens: 1200,
      temperature: 0.7,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }]
    })
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Claude API error (${res.status}): ${err.slice(0, 240)}`);
  }
  const data = await res.json();
  const textBlock = (data.content || []).find((b) => b.type === 'text');
  if (!textBlock?.text) throw new Error('Claude returned an empty response.');
  return { ...parseJsonResponse(textBlock.text), isDemo: false, provider: 'claude', model: safeModel };
}

function resolveProviderAndKey(userAi = {}) {
  const requested = (userAi?.provider || '').toLowerCase();
  const userKey = userAi?.apiKey?.trim() || '';

  // 1. User explicitly provided their own API key in the UI API box
  if (userKey && ['gemini', 'groq', 'openai', 'claude'].includes(requested)) {
    return { provider: requested, apiKey: userKey, model: userAi?.model?.trim() || '' };
  }

  // 2. User picked a specific provider (without personal key) -> check matching server key
  const serverKeys = {
    gemini: process.env.GEMINI_API_KEY?.trim() || '',
    groq: process.env.GROQ_API_KEY?.trim() || '',
    openai: process.env.OPENAI_API_KEY?.trim() || '',
    claude: process.env.ANTHROPIC_API_KEY?.trim() || ''
  };

  if (requested && requested !== 'server' && serverKeys[requested]) {
    return { provider: requested, apiKey: serverKeys[requested], model: userAi?.model?.trim() || '' };
  }

  // 3. Server default order
  const defaultProv = (process.env.DEFAULT_AI_PROVIDER || 'gemini').toLowerCase();
  if (serverKeys[defaultProv]) {
    return { provider: defaultProv, apiKey: serverKeys[defaultProv], model: '' };
  }
  for (const p of ['gemini', 'groq', 'openai', 'claude']) {
    if (serverKeys[p]) return { provider: p, apiKey: serverKeys[p], model: '' };
  }

  return { provider: 'demo', apiKey: '', model: '' };
}

export async function runAITask(task, payload = {}, userAi = {}) {
  const { provider, apiKey, model } = resolveProviderAndKey(userAi);
  if (!apiKey || provider === 'demo') {
    return buildDemoFallback(task, payload);
  }

  const { systemPrompt, userPrompt } = buildPrompts(task, payload);

  if (provider === 'gemini') {
    return callGemini(apiKey, model, systemPrompt, userPrompt);
  }
  if (provider === 'groq') {
    return callOpenAICompatible(
      'https://api.groq.com/openai/v1',
      'Groq',
      apiKey,
      model || process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      systemPrompt,
      userPrompt
    );
  }
  if (provider === 'openai') {
    return callOpenAICompatible(
      'https://api.openai.com/v1',
      'OpenAI',
      apiKey,
      model || process.env.OPENAI_MODEL || 'gpt-4o-mini',
      systemPrompt,
      userPrompt
    );
  }
  if (provider === 'claude') {
    return callClaude(apiKey, model, systemPrompt, userPrompt);
  }

  return buildDemoFallback(task, payload);
}
