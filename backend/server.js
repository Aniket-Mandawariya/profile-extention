import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { loadEnv, getAccessToken, getPublicConfig } from './lib/env.js';
import { DataStore } from './lib/store.js';
import { runAITask } from './lib/ai.js';
import { parseMultipartRequest } from './lib/multipart.js';
import {
  getOAuthSupport,
  buildOAuthStartUrl,
  handleOAuthCallback
} from './lib/social-oauth.js';
import { executeAutomationJob, startScheduler } from './lib/scheduler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(__dirname, '.env'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime'
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-nexus-token, x-cosmic-token',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('JSON body too large.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function checkAuth(req, url) {
  const requiredToken = getAccessToken();
  if (!requiredToken) return true;
  const headerToken = req.headers['x-nexus-token'] || req.headers['x-cosmic-token'];
  const queryToken = url.searchParams.get('token');
  return headerToken === requiredToken || queryToken === requiredToken;
}

function sanitizeJob(job) {
  if (!job) return null;
  const { mediaPath, ...safe } = job;
  return safe;
}

export function createNexusServer(dataDir = path.join(__dirname, 'data')) {
  const store = new DataStore(dataDir);
  const publicDir = path.join(__dirname, 'public');
  const stopScheduler = startScheduler(store);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Content-Type, x-nexus-token, x-cosmic-token',
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
        });
        return res.end();
      }

      const oauthCbMatch = pathname.match(/^\/api\/oauth\/(youtube|instagram|linkedin)\/callback$/);
      if (oauthCbMatch && req.method === 'GET') {
        const platform = oauthCbMatch[1];
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        const errParam = url.searchParams.get('error_description') || url.searchParams.get('error');
        if (errParam) {
          return sendHtml(res, 400, `<h3>OAuth cancelled or failed</h3><p>${errParam}</p>`);
        }
        const saved = await handleOAuthCallback(platform, code, state, store);
        if (saved.returnTo) {
          res.writeHead(302, { Location: saved.returnTo });
          return res.end();
        }
        return sendHtml(
          res,
          200,
          `<html><body style="font-family:sans-serif;background:#0b0e1a;color:#f8fafc;padding:32px">
            <h2>${platform.toUpperCase()} connected to Nexus!</h2>
            <p>You can close this tab and return to your Nexus Extension or Web App.</p>
          </body></html>`
        );
      }

      if (pathname.startsWith('/media/') && req.method === 'GET') {
        const safeFile = path.basename(pathname.slice('/media/'.length));
        const fullPath = path.join(store.uploadsDir, safeFile);
        if (!fs.existsSync(fullPath)) {
          return sendJson(res, 404, { ok: false, error: 'Media not found.' });
        }
        const ext = path.extname(safeFile).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/health' && req.method === 'GET') {
          const cfg = getPublicConfig();
          return sendJson(res, 200, {
            ok: true,
            ...cfg,
            oauthConfigured: getOAuthSupport(),
            connections: store.getAllConnectionsPublic()
          });
        }

        if (!checkAuth(req, url)) {
          return sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Nexus access token.' });
        }

        if (pathname === '/api/ai/run' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const data = await runAITask(body.task, body.payload || {}, body.userAi || {});
          return sendJson(res, 200, { ok: true, data });
        }

        if (pathname === '/api/platforms' && req.method === 'GET') {
          return sendJson(res, 200, {
            ok: true,
            oauthConfigured: getOAuthSupport(),
            connections: store.getAllConnectionsPublic()
          });
        }

        const oauthStartMatch = pathname.match(/^\/api\/oauth\/(youtube|instagram|linkedin)\/start$/);
        if (oauthStartMatch && req.method === 'GET') {
          const platform = oauthStartMatch[1];
          const returnTo = url.searchParams.get('returnTo') || '/';
          try {
            const authUrl = buildOAuthStartUrl(platform, store, returnTo);
            res.writeHead(302, { Location: authUrl });
            return res.end();
          } catch (oauthErr) {
            const { publicBaseUrl } = getPublicConfig();
            const callbackUrl = `${publicBaseUrl}/api/oauth/${platform}/callback`;
            const keyMap = {
              youtube: 'YOUTUBE_CLIENT_ID & YOUTUBE_CLIENT_SECRET (Google Cloud Console)',
              instagram: 'META_APP_ID & META_APP_SECRET (Meta Developer Portal)',
              linkedin: 'LINKEDIN_CLIENT_ID & LINKEDIN_CLIENT_SECRET (LinkedIn Developer Portal)'
            };
            return sendHtml(
              res,
              400,
              `<html><body style="font-family:system-ui,sans-serif;background:#0b0e1a;color:#f8fafc;padding:32px;max-width:640px;margin:auto">
                <h2 style="margin-top:0">${platform.toUpperCase()} OAuth Not Configured Yet</h2>
                <p style="color:#cbd5e1">${oauthErr.message}</p>
                <div style="background:#13182b;border:1px solid rgba(148,163,184,0.25);border-radius:12px;padding:16px;margin:16px 0">
                  <p style="margin:0 0 8px"><strong>1. Add these Environment Variables on Render:</strong><br/><code>${keyMap[platform]}</code></p>
                  <p style="margin:0"><strong>2. Set this Redirect / Callback URI in your Developer App:</strong><br/><code>${callbackUrl}</code></p>
                </div>
                <p style="color:#94a3b8;font-size:13px">Until OAuth is added, you can still use Manual Copilot in the Chrome Extension and Simulated Queue mode.</p>
                <a href="/" style="display:inline-block;margin-top:8px;padding:10px 16px;background:#6366f1;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Back to Nexus Studio</a>
              </body></html>`
            );
          }
        }

        const oauthDisconnectMatch = pathname.match(/^\/api\/oauth\/(youtube|instagram|linkedin)\/disconnect$/);
        if (oauthDisconnectMatch && req.method === 'POST') {
          store.removeConnection(oauthDisconnectMatch[1]);
          return sendJson(res, 200, { ok: true, connections: store.getAllConnectionsPublic() });
        }

        if (pathname === '/api/automate/publish' && req.method === 'POST') {
          const contentType = req.headers['content-type'] || '';
          let fields = {};
          let uploadedFile = null;

          if (contentType.includes('multipart/form-data')) {
            const parsed = await parseMultipartRequest(req, store.uploadsDir);
            fields = parsed.fields;
            uploadedFile = parsed.files[0] || null;
          } else {
            fields = await readJsonBody(req);
          }

          let platforms = ['youtube'];
          if (Array.isArray(fields.platforms)) {
            platforms = fields.platforms;
          } else if (typeof fields.platforms === 'string' && fields.platforms.trim()) {
            try {
              const maybeArr = JSON.parse(fields.platforms);
              platforms = Array.isArray(maybeArr) ? maybeArr : fields.platforms.split(',').map((s) => s.trim());
            } catch {
              platforms = fields.platforms.split(',').map((s) => s.trim()).filter(Boolean);
            }
          }

          let userAi = {};
          if (fields.userAi) {
            if (typeof fields.userAi === 'string') {
              try {
                userAi = JSON.parse(fields.userAi);
              } catch {
                userAi = {};
              }
            } else if (typeof fields.userAi === 'object') {
              userAi = fields.userAi;
            }
          }

          const { publicBaseUrl } = getPublicConfig();
          const scheduledAt = fields.scheduledAt?.trim() || null;
          const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 5000);

          const job = store.addJob({
            id: crypto.randomUUID(),
            createdAt: new Date().toISOString(),
            status: isScheduled ? 'scheduled' : 'queued',
            scheduledAt,
            platforms: platforms.length ? platforms : ['youtube'],
            topic: fields.topic || '',
            language: fields.language || 'English',
            tone: fields.tone || 'Engaging',
            privacy: fields.privacy || 'public',
            creatorNiche: fields.creatorNiche || '',
            brandVoice: fields.brandVoice || '',
            autoGenerate: fields.autoGenerate !== 'false' && fields.autoGenerate !== false,
            content: {
              title: fields.title || '',
              caption: fields.caption || '',
              hashtags: fields.hashtags || '',
              tags: fields.tags || ''
            },
            mediaName: uploadedFile?.originalName || '',
            mediaMime: uploadedFile?.mimeType || '',
            mediaSize: uploadedFile?.size || 0,
            mediaPath: uploadedFile?.filePath || '',
            mediaPublicUrl: uploadedFile ? `${publicBaseUrl}/media/${encodeURIComponent(uploadedFile.savedName)}` : ''
          });

          if (isScheduled) {
            return sendJson(res, 200, { ok: true, job: sanitizeJob(job) });
          }

          const completed = await executeAutomationJob(job, store, userAi);
          return sendJson(res, 200, { ok: true, job: sanitizeJob(completed) });
        }

        if (pathname === '/api/jobs' && req.method === 'GET') {
          return sendJson(res, 200, {
            ok: true,
            jobs: store.listJobs().map(sanitizeJob)
          });
        }

        const jobDeleteMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
        if (jobDeleteMatch && req.method === 'DELETE') {
          const deleted = store.deleteJob(decodeURIComponent(jobDeleteMatch[1]));
          return sendJson(res, deleted ? 200 : 404, { ok: deleted });
        }

        return sendJson(res, 404, { ok: false, error: 'API route not found.' });
      }

      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(publicDir, safeRel);
      if (filePath.startsWith(publicDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      const indexFile = path.join(publicDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(indexFile).pipe(res);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found.' });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    }
  });

  server.on('close', () => stopScheduler());
  return server;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  const { port } = getPublicConfig();
  const server = createNexusServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`Nexus Cloud Backend running at http://localhost:${port}`);
  });
}
