import fs from 'node:fs';

/**
 * Load key=value pairs from backend/.env into process.env without overriding existing env vars.
 */
export function loadEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export function getAccessToken() {
  return (process.env.NEXUS_ACCESS_TOKEN || process.env.COSMIC_ACCESS_TOKEN || '').trim();
}

export function getServerAIConfig() {
  return {
    defaultProvider: (process.env.DEFAULT_AI_PROVIDER || 'gemini').toLowerCase(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    groqConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    claudeConfigured: Boolean(process.env.ANTHROPIC_API_KEY?.trim())
  };
}

export function getPublicConfig() {
  const port = Number(process.env.PORT || 8787);
  const rawBase =
    process.env.PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    `http://localhost:${port}`;
  const ai = getServerAIConfig();
  return {
    appName: 'Nexus',
    port,
    publicBaseUrl: rawBase.replace(/\/+$/, ''),
    authRequired: Boolean(getAccessToken()),
    aiConfigured: ai.geminiConfigured || ai.groqConfigured || ai.openaiConfigured || ai.claudeConfigured,
    ...ai
  };
}
