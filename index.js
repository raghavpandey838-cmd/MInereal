/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const DIST_ENTRY = path.join(SERVER_DIR, 'dist', 'index.js');
const COLYSEUS_MARKER = path.join(SERVER_DIR, 'node_modules', 'colyseus', 'package.json');
const LIBSQL_MARKER = path.join(SERVER_DIR, 'node_modules', '@libsql', 'client', 'package.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

function parsePort(raw, fallback) {
  const value = Number.parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isFinite(value) || value < 1 || value > 65535) return fallback;
  return value;
}

function shouldRunStandaloneBackend() {
  if (process.env.MINEREAL_MODE?.trim().toLowerCase() === 'server') return true;
  if (process.env.SERVER_PORT?.trim()) return true;
  if (process.env.TURSO_DATABASE_URL?.trim()) return true;
  const hasBuiltFrontend = fs.existsSync(path.join(DIST_DIR, 'index.html'));
  const hasPrebuiltBackend =
    fs.existsSync(COLYSEUS_MARKER) &&
    fs.existsSync(LIBSQL_MARKER) &&
    fs.existsSync(DIST_ENTRY);
  return !hasBuiltFrontend && hasPrebuiltBackend;
}

function ensureBackendBuilt() {
  const hasDeps = fs.existsSync(COLYSEUS_MARKER) && fs.existsSync(LIBSQL_MARKER);
  const hasBuild = fs.existsSync(DIST_ENTRY);
  if (hasDeps && hasBuild) return;

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  if (!hasDeps) {
    console.log('[MInereal Boot] Installing standalone backend dependencies in ./server...');
    try {
      execSync(`${npmCmd} ci --include=dev --no-audit --no-fund`, {
        cwd: SERVER_DIR,
        stdio: 'inherit',
        env: process.env,
      });
    } catch {
      execSync(`${npmCmd} install --include=dev --no-audit --no-fund`, {
        cwd: SERVER_DIR,
        stdio: 'inherit',
        env: process.env,
      });
    }
  }

  if (!fs.existsSync(DIST_ENTRY)) {
    console.log('[MInereal Boot] Compiling standalone TypeScript backend in ./server...');
    execSync(`${npmCmd} run build`, {
      cwd: SERVER_DIR,
      stdio: 'inherit',
      env: process.env,
    });
  }

  if (!fs.existsSync(DIST_ENTRY)) {
    throw new Error(`Expected compiled backend entry missing after build: ${DIST_ENTRY}`);
  }
}

function resolveStaticFile(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  const safePath = path.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const candidate = path.resolve(DIST_DIR, `.${safePath}`);
  const rel = path.relative(DIST_DIR, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return candidate;
}

function startStaticWebServer() {
  const port = parsePort(process.env.PORT, 3000);
  const host = process.env.HOST?.trim() || '0.0.0.0';
  const indexHtmlPath = path.join(DIST_DIR, 'index.html');

  const server = http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/health' || pathname === '/healthz') {
      const payload = JSON.stringify({
        status: 'ok',
        mode: 'web',
        distReady: fs.existsSync(indexHtmlPath),
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      if (method === 'HEAD') res.end();
      else res.end(payload);
      return;
    }

    const target = resolveStaticFile(pathname);
    let fileToServe = null;
    if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
      fileToServe = target;
    } else if (pathname === '/favicon.ico') {
      const rootFavicon = path.join(ROOT_DIR, 'favicon.ico');
      if (fs.existsSync(rootFavicon) && fs.statSync(rootFavicon).isFile()) {
        fileToServe = rootFavicon;
      }
    }

    // SPA fallback for extensionless client routes
    if (!fileToServe && !path.extname(pathname) && fs.existsSync(indexHtmlPath)) {
      fileToServe = indexHtmlPath;
    }

    if (!fileToServe) {
      const status = fs.existsSync(indexHtmlPath) ? 404 : 503;
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(status === 404 ? 'Not Found' : 'Frontend build missing (dist/index.html)');
      return;
    }

    const ext = path.extname(fileToServe).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isHtml = ext === '.html';
    const isAsset = pathname.startsWith('/assets/');
    const cacheControl = isHtml
      ? 'no-cache'
      : isAsset
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600';

    let stat;
    try {
      stat = fs.statSync(fileToServe);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(fileToServe);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      console.log(`[MInereal Web] Serving dist/ on http://${host}:${port}`);
      resolve({
        shutdown: () =>
          new Promise((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          }),
      });
    });
  });
}

async function main() {
  let shutdown;
  if (shouldRunStandaloneBackend()) {
    ensureBackendBuilt();
    const { startMultiplayerServer } = await import(pathToFileURL(DIST_ENTRY).href);
    const started = await startMultiplayerServer();
    shutdown = started.shutdown;
  } else {
    const started = await startStaticWebServer();
    shutdown = started.shutdown;
  }

  let shuttingDown = false;
  const handleSignal = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[MInereal] Received ${signal}, shutting down gracefully...`);
    try {
      await shutdown();
      process.exit(0);
    } catch (err) {
      console.error('[MInereal] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void handleSignal('SIGINT'));
  process.on('SIGTERM', () => void handleSignal('SIGTERM'));
}

main().catch((err) => {
  console.error('[MInereal] Fatal startup error:', err);
  process.exit(1);
});
