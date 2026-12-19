/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const DIST_ENTRY = path.join(SERVER_DIR, 'dist', 'index.js');
const COLYSEUS_MARKER = path.join(SERVER_DIR, 'node_modules', 'colyseus', 'package.json');
const LIBSQL_MARKER = path.join(SERVER_DIR, 'node_modules', '@libsql', 'client', 'package.json');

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

async function main() {
  ensureBackendBuilt();

  const { startMultiplayerServer } = await import(pathToFileURL(DIST_ENTRY).href);
  const { shutdown } = await startMultiplayerServer();

  let shuttingDown = false;
  const handleSignal = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[MInereal Multiplayer] Received ${signal}, shutting down gracefully...`);
    try {
      await shutdown();
      process.exit(0);
    } catch (err) {
      console.error('[MInereal Multiplayer] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void handleSignal('SIGINT'));
  process.on('SIGTERM', () => void handleSignal('SIGTERM'));
}

main().catch((err) => {
  console.error('[MInereal Multiplayer] Fatal startup error:', err);
  process.exit(1);
});
