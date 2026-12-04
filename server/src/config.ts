/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

function parseIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) {
    return ['http://localhost:3000', 'http://127.0.0.1:3000'];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export const SERVER_CONFIG = {
  port: parseIntEnv('PORT', 2567, 1, 65535),
  host: process.env.HOST?.trim() || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV?.trim() || 'development',
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH?.trim() || './data/minereal.sqlite'),
  tursoDatabaseUrl: process.env.TURSO_DATABASE_URL?.trim() || '',
  tursoAuthToken: process.env.TURSO_AUTH_TOKEN?.trim() || '',
  worldSeed: parseIntEnv('WORLD_SEED', 42817, -2147483648, 2147483647),
  maxPlayers: parseIntEnv('MAX_PLAYERS', 100, 1, 500),
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
  adminPasscode: process.env.ADMIN_PASSCODE?.trim() || '',

  // Shared public world rules
  globalRoomName: 'global_world',
  globalRoomId: 'main_public_world',
  defaultGameMode: 'survival' as const,
  spawnPoint: { x: 0, y: 42, z: 0 },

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

