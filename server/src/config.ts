/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { DEFAULT_GLOBAL_SPAWN } from './types/world.js';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load server/.env first (useful when started from repo root), then optional cwd .env without overriding host env
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });
dotenv.config();

function parseOptionalIntEnv(name: string, min: number, max: number): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(min, Math.min(max, parsed));
}

function parseIntEnv(name: string, fallback: number, min: number, max: number): number {
  return parseOptionalIntEnv(name, min, max) ?? fallback;
}

function resolveServerPort(): number {
  return (
    parseOptionalIntEnv('SERVER_PORT', 1, 65535) ??
    parseOptionalIntEnv('PORT', 1, 65535) ??
    2567
  );
}

function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) {
    return ['http://localhost:3000', 'http://127.0.0.1:3000'];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin.length > 0);
}

export const SERVER_CONFIG = {
  port: resolveServerPort(),
  host: process.env.HOST?.trim() || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV?.trim() || 'development',
  dbPath: path.resolve(SERVER_ROOT, process.env.DB_PATH?.trim() || './data/minereal.sqlite'),
  tursoDatabaseUrl: process.env.TURSO_DATABASE_URL?.trim() || '',
  tursoAuthToken: process.env.TURSO_AUTH_TOKEN?.trim() || '',
  worldSeed: parseIntEnv('WORLD_SEED', 7391542, -2147483648, 2147483647),
  maxPlayers: parseIntEnv('MAX_PLAYERS', 100, 1, 500),
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
  adminPasscode: process.env.ADMIN_PASSCODE?.trim() || '',

  // Shared public world rules
  globalRoomName: 'global_world',
  globalRoomId: 'main_public_world',
  defaultGameMode: 'survival' as const,
  spawnPoint: { x: DEFAULT_GLOBAL_SPAWN.x, y: DEFAULT_GLOBAL_SPAWN.y, z: DEFAULT_GLOBAL_SPAWN.z },
  spawnVersion: DEFAULT_GLOBAL_SPAWN.version,

  // Anti-grief & validation limits
  limits: {
    maxReachDistance: 12,
    maxNormalBatchSize: 32,
    maxAdminWorldEditBlocks: 4096,
    maxBlocksPerSecond: 35,
    maxFluidBlocksPerSecond: 80,
    maxMovePacketsPerSecond: 45,
    maxChatLength: 200,
    chatCooldownMs: 750,
    chatBurstWindowMs: 6000,
    chatBurstMaxMessages: 5,
    tntCooldownMs: 20000,
    tntBlastRadius: 2,
    tntSpawnProtectionRadius: 24,
    maxChunkRequestCount: 64,
    chatHistoryLimit: 60,
    dayCycleLengthSeconds: 600, // 10-minute full day/night cycle
    sleepSkipPercentage: parseIntEnv('SLEEP_SKIP_PERCENTAGE', 50, 1, 100),
  },

  // Server-authoritative PvP combat rules
  pvp: {
    enabled: true,
    maxHealth: 20,
    attackCooldownMs: 500,
    maxAttackRange: 5.5,
    spawnProtectionMs: 5000,
    knockbackStrength: 6.5,
    defaultDamage: 3,
    maxHitDamage: 18,
    combatRegenLockMs: 4000,
  },
};

