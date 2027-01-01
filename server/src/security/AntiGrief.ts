/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { SERVER_CONFIG } from '../config.js';
import {
  BlockDelta,
  BlockType,
  CHUNK_HEIGHT,
  GameMode,
  PlayerRole,
  VALID_BLOCK_TYPES,
  WeatherType,
} from '../types/world.js';

interface ClientRateState {
  blockWindowStart: number;
  blockCountInWindow: number;
  fluidWindowStart: number;
  fluidCountInWindow: number;
  moveWindowStart: number;
  moveCountInWindow: number;
  lastChatAt: number;
  lastChatText: string;
  chatTimestamps: number[];
  lastTntAt: number;
  lastAttackAt: number;
  lastProjectileAt: number;
  lastTridentAt: number;
  lastDashAt: number;
  lastGrappleAt: number;
  lastOverdriveAt: number;
  farmWindowStart: number;
  farmCountInWindow: number;
  decorWindowStart: number;
  decorCountInWindow: number;
}

export function isFarmlandBlock(type: BlockType | number): boolean {
  return type === BlockType.FARMLAND || type === BlockType.FARMLAND_WET;
}

export function isCropBlock(type: BlockType | number): boolean {
  return type >= BlockType.WHEAT_0 && type <= BlockType.POTATOES_3;
}

const VALID_WEATHERS = new Set<WeatherType>(['clear', 'rain', 'thunder', 'snow', 'fog']);

export class AntiGriefGuard {
  private rateMap = new Map<string, ClientRateState>();

  private getState(sessionId: string): ClientRateState {
    let state = this.rateMap.get(sessionId);
    if (!state) {
      state = {
        blockWindowStart: Date.now(),
        blockCountInWindow: 0,
        fluidWindowStart: Date.now(),
        fluidCountInWindow: 0,
        moveWindowStart: Date.now(),
        moveCountInWindow: 0,
        lastChatAt: 0,
        lastChatText: '',
        chatTimestamps: [],
        lastTntAt: 0,
        lastAttackAt: 0,
        lastProjectileAt: 0,
        lastTridentAt: 0,
        lastDashAt: 0,
        lastGrappleAt: 0,
        lastOverdriveAt: 0,
        farmWindowStart: Date.now(),
        farmCountInWindow: 0,
        decorWindowStart: Date.now(),
        decorCountInWindow: 0,
      };
      this.rateMap.set(sessionId, state);
    }
    return state;
  }

  public removeClient(sessionId: string): void {
    this.rateMap.delete(sessionId);
  }

  /**
   * Matches the frontend deterministic terrain bedrock formula at y <= 4.
   */
  public isDeterministicBedrock(x: number, y: number, z: number, worldSeed: number): boolean {
    if (y === 0) return true;
    if (y < 1 || y > 4) return false;
    const bedrockHash = Math.abs(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + worldSeed * 0.01));
    return bedrockHash > y * 0.21;
  }

  public sanitizeNickname(rawName: unknown, fallbackSuffix: string): string {
    if (typeof rawName !== 'string') return `Player_${fallbackSuffix}`;
    const cleaned = rawName
      .replace(/[\u0000-\u001F\u007F<>]/g, '')
      .replace(/[^a-zA-Z0-9_\- ]/g, '')
      .trim()
      .slice(0, 18);
    return cleaned.length >= 2 ? cleaned : `Player_${fallbackSuffix}`;
  }

  public sanitizePlayerKey(rawKey: unknown, nickname: string): string {
    if (typeof rawKey === 'string') {
      const cleaned = rawKey.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      if (cleaned.length >= 8) return cleaned;
    }
    return `guest_${nickname.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  }

  public verifyAdminPasscode(provided: unknown): boolean {
    const expected = SERVER_CONFIG.adminPasscode;
    if (!expected || typeof provided !== 'string' || !provided.trim()) {
      return false;
    }
    const a = Buffer.from(provided.trim(), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public sanitizeWeather(raw: unknown): WeatherType | null {
    if (typeof raw !== 'string') return null;
    const w = raw.trim().toLowerCase() as WeatherType;
    return VALID_WEATHERS.has(w) ? w : null;
  }

  public sanitizeChatMessage(rawText: unknown): string | null {
    if (typeof rawText !== 'string') return null;
    const cleaned = rawText
      .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return null;
    return cleaned.slice(0, SERVER_CONFIG.limits.maxChatLength);
  }

  public checkChatRate(sessionId: string, text: string): { ok: boolean; reason?: string } {
    const now = Date.now();
    const state = this.getState(sessionId);
    if (now - state.lastChatAt < SERVER_CONFIG.limits.chatCooldownMs) {
      return { ok: false, reason: 'Slow down chat messages.' };
    }
    if (state.lastChatText.toLowerCase() === text.toLowerCase() && now - state.lastChatAt < 6000) {
      return { ok: false, reason: 'Duplicate message ignored.' };
    }
    state.chatTimestamps = state.chatTimestamps.filter(
      (ts) => now - ts < SERVER_CONFIG.limits.chatBurstWindowMs
    );
    if (state.chatTimestamps.length >= SERVER_CONFIG.limits.chatBurstMaxMessages) {
      return { ok: false, reason: 'Chat spam rate limit active. Please wait a few seconds.' };
    }
    state.lastChatAt = now;
    state.lastChatText = text;
    state.chatTimestamps.push(now);
    return { ok: true };
  }

  public checkMoveRate(sessionId: string): boolean {
    const now = Date.now();
    const state = this.getState(sessionId);
    if (now - state.moveWindowStart >= 1000) {
      state.moveWindowStart = now;
      state.moveCountInWindow = 0;
    }
    state.moveCountInWindow++;
    return state.moveCountInWindow <= SERVER_CONFIG.limits.maxMovePacketsPerSecond;
  }

  public validateCoordinates(x: number, y: number, z: number): boolean;
  public validateCoordinates(x: unknown, y: unknown, z: unknown): boolean;
  public validateCoordinates(x: unknown, y: unknown, z: unknown): boolean {
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return false;
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return false;
    if (y <= 0 || y >= CHUNK_HEIGHT) return false;
    if (Math.abs(x) > 1_000_000 || Math.abs(z) > 1_000_000) return false;
    return true;
  }

  public validateFiniteMoveCoords(x: unknown, y: unknown, z: unknown, yaw: unknown, pitch: unknown): boolean {
    const nums = [x, y, z, yaw, pitch];
    for (let i = 0; i < nums.length; i++) {
      if (typeof nums[i] !== 'number' || !Number.isFinite(nums[i] as number)) return false;
    }
    const nx = x as number;
    const ny = y as number;
    const nz = z as number;
    if (Math.abs(nx) > 1_000_000 || Math.abs(nz) > 1_000_000) return false;
    if (ny < -20 || ny > CHUNK_HEIGHT + 128) return false;
    return true;
  }

  public validateBlockChanges(
    sessionId: string,
    role: PlayerRole,
    playerPos: { x: number; y: number; z: number },
    changes: BlockDelta[],
    options: { allowLongRange?: boolean; source?: string } = {}
  ): { accepted: BlockDelta[]; rejected: { x: number; y: number; z: number }[]; rejectedCount: number; reason?: string } {
    if (!Array.isArray(changes) || changes.length === 0) {
      return { accepted: [], rejected: [], rejectedCount: 0, reason: 'Empty block batch' };
    }

    const isAdmin = role === 'admin';
    const source = options.source || 'build';
    const maxBatch = isAdmin
      ? SERVER_CONFIG.limits.maxAdminWorldEditBlocks
      : SERVER_CONFIG.limits.maxNormalBatchSize;

    if (changes.length > maxBatch) {
      return {
        accepted: [],
        rejected: changes.slice(0, maxBatch).map((c) => ({ x: c.x, y: c.y, z: c.z })),
        rejectedCount: changes.length,
        reason: `Batch exceeds limit (${maxBatch} blocks max)`,
      };
    }

    // Per-second rate limit for non-admins
    if (!isAdmin) {
      const now = Date.now();
      const state = this.getState(sessionId);
      if (source === 'fluid') {
        if (now - state.fluidWindowStart >= 1000) {
          state.fluidWindowStart = now;
          state.fluidCountInWindow = 0;
        }
        if (state.fluidCountInWindow + changes.length > SERVER_CONFIG.limits.maxFluidBlocksPerSecond) {
          return {
            accepted: [],
            rejected: changes.map((c) => ({ x: c.x, y: c.y, z: c.z })),
            rejectedCount: changes.length,
            reason: 'Fluid simulation rate limit exceeded',
          };
        }
        state.fluidCountInWindow += changes.length;
      } else {
        if (now - state.blockWindowStart >= 1000) {
          state.blockWindowStart = now;
          state.blockCountInWindow = 0;
        }
        if (state.blockCountInWindow + changes.length > SERVER_CONFIG.limits.maxBlocksPerSecond) {
          return {
            accepted: [],
            rejected: changes.map((c) => ({ x: c.x, y: c.y, z: c.z })),
            rejectedCount: changes.length,
            reason: 'Block edit rate limit exceeded',
          };
        }
        state.blockCountInWindow += changes.length;
      }
    }

    const accepted: BlockDelta[] = [];
    const rejected: { x: number; y: number; z: number }[] = [];
    const maxReach = SERVER_CONFIG.limits.maxReachDistance;
    let firstRejectReason: string | undefined;

    const recordReject = (x: number, y: number, z: number, reason: string) => {
      rejected.push({ x, y, z });
      if (!firstRejectReason) firstRejectReason = reason;
    };

    for (let i = 0; i < changes.length; i++) {
      const item = changes[i];
      if (!item || !this.validateCoordinates(item.x, item.y, item.z)) {
        if (item) recordReject(Number(item.x) || 0, Number(item.y) || 0, Number(item.z) || 0, 'Invalid block coordinates.');
        continue;
      }
      if (typeof item.type !== 'number' || !VALID_BLOCK_TYPES.has(item.type)) {
        recordReject(item.x, item.y, item.z, 'Invalid block type.');
        continue;
      }

      if (item.y === 0) {
        recordReject(item.x, item.y, item.z, 'Bedrock floor at y=0 cannot be modified.');
        continue;
      }
      if (!isAdmin && item.type === BlockType.BEDROCK) {
        recordReject(item.x, item.y, item.z, 'Bedrock placement is Admin-only.');
        continue;
      }
      if (!isAdmin && source !== 'farming' && (isFarmlandBlock(item.type) || isCropBlock(item.type))) {
        recordReject(item.x, item.y, item.z, 'Farmland and crops must be created via hoe tilling or planting.');
        continue;
      }

      if (!isAdmin && source === 'gravity') {
        if (item.type !== BlockType.AIR && item.type !== BlockType.SAND && item.type !== BlockType.GRAVEL) {
          recordReject(item.x, item.y, item.z, 'Invalid falling block type.');
          continue;
        }
      }
      if (!isAdmin && source === 'fluid') {
        if (
          item.type !== BlockType.WATER &&
          item.type !== BlockType.LAVA &&
          item.type !== BlockType.OBSIDIAN &&
          item.type !== BlockType.COBBLESTONE &&
          item.type !== BlockType.STONE
        ) {
          recordReject(item.x, item.y, item.z, 'Invalid fluid reaction block type.');
          continue;
        }
      }

      if (!isAdmin && item.type === BlockType.TNT) {
        const distFromSpawn = Math.hypot(
          item.x - SERVER_CONFIG.spawnPoint.x,
          item.z - SERVER_CONFIG.spawnPoint.z
        );
        if (distFromSpawn < SERVER_CONFIG.limits.tntSpawnProtectionRadius) {
          recordReject(
            item.x,
            item.y,
            item.z,
            `TNT is prohibited within ${SERVER_CONFIG.limits.tntSpawnProtectionRadius} blocks of spawn.`
          );
          continue;
        }
      }

      if (!isAdmin && !options.allowLongRange) {
        const dx = item.x + 0.5 - playerPos.x;
        const dy = item.y + 0.5 - (playerPos.y + 1.6);
        const dz = item.z + 0.5 - playerPos.z;
        if (source === 'fluid') {
          if (Math.hypot(dx, dz) > maxReach + 18 || Math.abs(dy) > 48) {
            recordReject(item.x, item.y, item.z, 'Fluid spread outside permitted range.');
            continue;
          }
        } else if (source === 'gravity') {
          if (Math.hypot(dx, dz) > maxReach + 4 || Math.abs(dy) > 42) {
            recordReject(item.x, item.y, item.z, 'Falling block outside permitted range.');
            continue;
          }
        } else if (source === 'vein') {
          if (dx * dx + dy * dy + dz * dz > (maxReach + 10) ** 2) {
            recordReject(item.x, item.y, item.z, 'Vein cluster extends out of reach.');
            continue;
          }
        } else {
          if (dx * dx + dy * dy + dz * dz > maxReach * maxReach) {
            recordReject(item.x, item.y, item.z, 'Block is out of reach.');
            continue;
          }
        }
      }

      accepted.push({ x: item.x, y: item.y, z: item.z, type: item.type });
    }

    return { accepted, rejected, rejectedCount: rejected.length, reason: firstRejectReason };
  }

  public checkTntIgnition(
    sessionId: string,
    role: PlayerRole,
    x: number,
    y: number,
    z: number
  ): { ok: boolean; reason?: string } {
    if (!this.validateCoordinates(x, y, z)) {
      return { ok: false, reason: 'Invalid TNT coordinates' };
    }

    if (role !== 'admin') {
      const distFromSpawn = Math.hypot(
        x - SERVER_CONFIG.spawnPoint.x,
        z - SERVER_CONFIG.spawnPoint.z
      );
      if (distFromSpawn < SERVER_CONFIG.limits.tntSpawnProtectionRadius) {
        return {
          ok: false,
          reason: `TNT is prohibited within ${SERVER_CONFIG.limits.tntSpawnProtectionRadius} blocks of spawn.`,
        };
      }

      const now = Date.now();
      const state = this.getState(sessionId);
      if (now - state.lastTntAt < SERVER_CONFIG.limits.tntCooldownMs) {
        const remainSec = Math.ceil((SERVER_CONFIG.limits.tntCooldownMs - (now - state.lastTntAt)) / 1000);
        return {
          ok: false,
          reason: `TNT cooldown active (${remainSec}s remaining).`,
        };
      }
      state.lastTntAt = now;
    }

    return { ok: true };
  }

  public sanitizeRoleMode(role: PlayerRole, requestedMode?: GameMode): GameMode {
    if (role !== 'admin') {
      return SERVER_CONFIG.defaultGameMode;
    }
    const allowed: GameMode[] = ['survival', 'creative', 'adventure', 'spectator', 'hardcore'];
    if (requestedMode && allowed.includes(requestedMode)) {
      return requestedMode;
    }
    return 'survival';
  }

  public checkPvpAttackRate(sessionId: string, now: number = Date.now()): { ok: boolean; cooldownRemainingMs?: number } {
    const state = this.getState(sessionId);
    const elapsed = now - state.lastAttackAt;
    if (elapsed < SERVER_CONFIG.pvp.attackCooldownMs) {
      return {
        ok: false,
        cooldownRemainingMs: SERVER_CONFIG.pvp.attackCooldownMs - elapsed,
      };
    }
    state.lastAttackAt = now;
    return { ok: true };
  }

  public checkProjectileRate(sessionId: string, now: number = Date.now()): boolean {
    const state = this.getState(sessionId);
    if (now - state.lastProjectileAt < 250) return false;
    state.lastProjectileAt = now;
    return true;
  }

  public checkTridentRate(sessionId: string, now: number = Date.now()): boolean {
    const state = this.getState(sessionId);
    if (now - state.lastTridentAt < 1400) return false;
    state.lastTridentAt = now;
    return true;
  }

  public checkAbilityRate(
    sessionId: string,
    kind: 'dash' | 'grapple' | 'overdrive' | 'eat',
    now: number = Date.now()
  ): boolean {
    const state = this.getState(sessionId);
    if (kind === 'dash') {
      if (now - state.lastDashAt < 1600) return false;
      state.lastDashAt = now;
      return true;
    }
    if (kind === 'grapple') {
      if (now - state.lastGrappleAt < 1000) return false;
      state.lastGrappleAt = now;
      return true;
    }
    if (kind === 'overdrive') {
      if (now - state.lastOverdriveAt < 3000) return false;
      state.lastOverdriveAt = now;
      return true;
    }
    return true;
  }

  public checkFarmRate(sessionId: string, now: number = Date.now()): boolean {
    const state = this.getState(sessionId);
    if (now - state.farmWindowStart >= 1000) {
      state.farmWindowStart = now;
      state.farmCountInWindow = 0;
    }
    state.farmCountInWindow++;
    return state.farmCountInWindow <= 24;
  }

  public checkDecorRate(sessionId: string, now: number = Date.now()): boolean {
    const state = this.getState(sessionId);
    if (now - state.decorWindowStart >= 1000) {
      state.decorWindowStart = now;
      state.decorCountInWindow = 0;
    }
    state.decorCountInWindow++;
    return state.decorCountInWindow <= 28;
  }

  public computeWeaponDamage(
    heldItem: string,
    isCrit: boolean,
    targetHasArmor: boolean,
    targetHasHelmet: boolean,
    targetIsBlocking = false
  ): number {
    const id = (heldItem || '').trim().toLowerCase();
    let baseDamage = SERVER_CONFIG.pvp.defaultDamage;

    if (id === 'lightning_trident') baseDamage = 12;
    else if (id === 'diamond_sword') baseDamage = 10;
    else if (id === 'iron_sword') baseDamage = 8;
    else if (id === 'stone_sword') baseDamage = 6;
    else if (id === 'wooden_sword') baseDamage = 5;
    else if (id === 'diamond_axe') baseDamage = 7;
    else if (id === 'iron_axe') baseDamage = 6;
    else if (id === 'stone_axe') baseDamage = 5;
    else if (id === 'wooden_axe') baseDamage = 4;
    else if (id.endsWith('_axe')) baseDamage = 5;
    else if (id === 'diamond_pickaxe' || id === 'diamond_shovel') baseDamage = 4;
    else if (id.includes('pickaxe') || id.includes('shovel')) baseDamage = 3;

    const critDamage = isCrit ? Math.round(baseDamage * 1.5) : baseDamage;
    let armorMultiplier = 1.0;
    if (targetHasArmor) armorMultiplier -= 0.2;
    if (targetHasHelmet) armorMultiplier -= 0.1;

    let mitigated = Math.round(critDamage * armorMultiplier);
    if (targetIsBlocking) {
      mitigated = Math.max(1, Math.floor(mitigated * 0.35));
    }
    return Math.max(1, Math.min(SERVER_CONFIG.pvp.maxHitDamage, mitigated));
  }

  public getWeaponDisplayName(heldItem: string): string {
    const id = (heldItem || '').trim().toLowerCase();
    if (!id) return 'Fists';
    const special: Record<string, string> = {
      lightning_trident: 'Lightning Trident',
      diamond_sword: 'Diamond Sword',
      iron_sword: 'Iron Sword',
      stone_sword: 'Stone Sword',
      wooden_sword: 'Wooden Sword',
      diamond_axe: 'Diamond Axe',
      iron_axe: 'Iron Axe',
      stone_axe: 'Stone Axe',
      wooden_axe: 'Wooden Axe',
      diamond_pickaxe: 'Diamond Pickaxe',
      iron_pickaxe: 'Iron Pickaxe',
      stone_pickaxe: 'Stone Pickaxe',
      wooden_pickaxe: 'Wooden Pickaxe',
      bow: 'Bow',
      fire_staff: 'Hellfire Staff',
    };
    if (special[id]) return special[id];
    return id
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }
}
