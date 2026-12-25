import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv, getAccessToken, getPublicConfig } from './lib/env.js';
import { runAITask } from './lib/ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(__dirname, '.env'));

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-nexus-token',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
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

function checkAuth(req) {
  const requiredToken = getAccessToken();
  if (!requiredToken) return true;
  return req.headers['x-nexus-token'] === requiredToken;
}

export function createNexusServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Content-Type, x-nexus-token',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
        });
        return res.end();
      }

      if ((pathname === '/' || pathname === '/api/health') && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          service: 'nexus-api-server',
          ...getPublicConfig()
        });
      }

      if (pathname === '/api/ai/run' && req.method === 'POST') {
        if (!checkAuth(req)) {
          return sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Nexus token.' });
        }
        const body = await readJsonBody(req);
        const data = await runAITask(body.task, body.payload || {}, body.userAi || {});
        return sendJson(res, 200, { ok: true, data });
      }

      return sendJson(res, 404, { ok: false, error: 'API route not found.' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    }
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  const { port } = getPublicConfig();
  const server = createNexusServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`Nexus API Server running at http://localhost:${port}`);
  });
}
