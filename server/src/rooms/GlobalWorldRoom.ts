/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type AuthContext, type Client, matchMaker, Room } from 'colyseus';
import { SERVER_CONFIG } from '../config.js';
import {
  addItemToSlots,
  FUEL_MAP,
  getArmorSlotIndex,
  getBlockDropItemId,
  getMobHeight,
  isArmorStandBlock,
  isBannerBlock,
  isBedBlock,
  isCabinetBlock,
  isCandleBlock,
  isChairBlock,
  isCropBlock,
  isDoorBlock,
  isFarmlandBlock,
  isFenceGateBlock,
  isHoeItem,
  isLanternBlock,
  isSlabBlock,
  isStairBlock,
  isTrapdoorBlock,
  isWallAttachableDecor,
  ITEM_MAX_DURABILITY,
  PAINTING_ARTWORKS,
  POTTABLE_ITEMS,
  SEED_TO_CROP,
  ServerSimulation,
  stepFurnaceContainer,
  VALID_MOB_TYPES,
} from '../entities/ServerSimulation.js';
import { WorldStore } from '../persistence/WorldStore.js';
import { AntiGriefGuard } from '../security/AntiGrief.js';
import {
  ChatMessageSchema,
  GlobalWorldState,
  PlayerSchema,
  VehicleSchema,
} from '../schema/WorldState.js';
import {
  type AdminRemoveMobPayload,
  type AbilityUsePayload,
  type AdminModePayload,
  type AdminTimePayload,
  type AdminWeatherPayload,
  type BedSleepPayload,
  type BlockBatchPayload,
  type BlockDelta,
  BlockType,
  type BlockUpdatePayload,
  type CardinalFacing,
  type ChatPayload,
  CHUNK_HEIGHT,
  type ChunkModsRequestPayload,
  type ContainerActionPayload,
  type ContainerClosePayload,
  type ContainerKind,
  type ContainerOpenPayload,
  type ContainerStateData,
  type DecorInteractPayload,
  type DecorPlacePayload,
  type DecorRecord,
  type DecorStateData,
  type FarmHarvestPayload,
  type FarmPlantPayload,
  type FarmTillPayload,
  type FarmTramplePayload,
  type ItemDropPayload,
  type ItemStackData,
  type MobAttackPayload,
  type MobSpawnPayload,
  type MobType,
  type MovePayload,
  type PlayerRole,
  type PlayerStateSavePayload,
  type ProjectileFirePayload,
  type PveHealthDeltaPayload,
  type PvpAttackPayload,
  type PvpDeathBroadcast,
  type PvpHitBroadcast,
  type PvpRespawnBroadcast,
  type RespawnPointData,
  type SeatSitPayload,
  type SleepVoteState,
  type TntIgnitePayload,
  type TridentStrikePayload,
  VALID_BLOCK_TYPES,
  type VehicleMountPayload,
  type VehicleSpawnPayload,
  type VehicleType,
  type VehicleUpdatePayload,
  type WeatherType,
  type WorldEditPayload,
} from '../types/world.js';
import { TerrainHelper } from '../world/TerrainHelper.js';
import {
  isWinterSeasonActive,
  sanitizeStoredCustomizationJson,
  VALID_EMOTE_IDS,
  validateCustomizationSubmission,
} from '../customization/catalog.js';
import {
  type EmotePlayPayload,
  type SaveCustomizationPayload,
} from '../types/world.js';

export interface GlobalWorldRoomOptions {
  worldStore: WorldStore;
  antiGrief: AntiGriefGuard;
}

interface AuthResult {
  nickname: string;
  playerKey: string;
  isAdmin: boolean;
}

const VALID_VEHICLES = new Set<VehicleType>(['car', 'bike', 'boat']);
const WEATHER_CYCLE: WeatherType[] = ['clear', 'clear', 'clear', 'rain', 'fog', 'thunder', 'snow'];

export class GlobalWorldRoom extends Room<{ state: GlobalWorldState }> {
  private worldStore!: WorldStore;
  private antiGrief!: AntiGriefGuard;
  private terrain!: TerrainHelper;
  private simulation!: ServerSimulation;

  private firstSeenMap = new Map<string, number>();
  private inventoryCache = new Map<string, string | null>();
  private waypointsCache = new Map<string, string | null>();
  private advancementsCache = new Map<string, string | null>();
  private respawnPointsCache = new Map<string, RespawnPointData | null>();
  private sleepingPlayers = new Map<string, { bedX: number; bedY: number; bedZ: number }>();
  private sittingPlayers = new Map<string, { x: number; y: number; z: number }>();
  private lastPersistedSignature = new Map<string, string>();
  private replacedSessionIds = new Set<string>();
  private spawnProtectedUntilMap = new Map<string, number>();
  private spawnProtectionTimers = new Map<string, { clear: () => void }>();
  private overdriveTimers = new Map<string, { clear: () => void }>();
  private overdriveUntilMap = new Map<string, number>();
  private overdriveUntilByPlayerKey = new Map<string, number>();
  private lastMythicKitAt = new Map<string, number>();
  private lastPvpHitAtMap = new Map<string, number>();
  private containerViewers = new Map<string, Set<string>>();
  private lastAckedClientInvSeq = new Map<string, number>();
  private lastAckedClientInvSeqByPlayerKey = new Map<string, number>();
  private lastTntExplosions = 0;
  private nextBlockSeq = 0;
  private vehicleCounter = 1;
  private readonly vehicleLastSavedAtMap = new Map<string, number>();
  private lastCustomizationSaveAt = new Map<string, number>();
  private lastEmoteAt = new Map<string, number>();
  private emoteTimers = new Map<string, { clear: () => void }>();

  public async onCreate(options: GlobalWorldRoomOptions): Promise<void> {
    if (!options?.worldStore || !options?.antiGrief) {
      throw new Error('GlobalWorldRoom requires worldStore and antiGrief dependencies.');
    }

    // Enforce single global shared world instance
    const existing = matchMaker.getLocalRoomById(SERVER_CONFIG.globalRoomId);
    if (existing && existing !== this) {
      throw new Error('Only ONE shared global public world is allowed.');
    }

    this.worldStore = options.worldStore;
    this.antiGrief = options.antiGrief;

    this.roomId = SERVER_CONFIG.globalRoomId;
    this.autoDispose = false;
    this.maxClients = SERVER_CONFIG.maxPlayers;
    this.patchRate = 50; // 20Hz binary delta patch rate

    const state = new GlobalWorldState();
    state.worldSeed = this.worldStore.getWorldSeed();
    state.timeOfDay = this.worldStore.getTimeOfDay();
    state.weather = this.worldStore.getWeather();
    state.onlineCount = 0;

    this.terrain = new TerrainHelper(state.worldSeed);
    this.simulation = new ServerSimulation(state, this.worldStore, this.terrain);
    this.simulation.hydratePersistentEntities();

    // Hydrate persisted vehicles
    for (const v of this.worldStore.getAllVehicles()) {
      if (!VALID_VEHICLES.has(v.type)) continue;
      const schema = new VehicleSchema();
      schema.id = v.id;
      schema.type = v.type;
      schema.x = v.x;
      schema.y = v.y;
      schema.z = v.z;
      schema.yaw = v.yaw;
      schema.speed = 0;
      schema.driverSessionId = '';
      state.vehicles.set(v.id, schema);
    }

    // Hydrate recent chat history
    const recentChats = this.worldStore.getRecentChatMessages(SERVER_CONFIG.limits.chatHistoryLimit);
    for (const msg of recentChats) {
      const schemaMsg = new ChatMessageSchema();
      schemaMsg.id = msg.id;
      schemaMsg.senderName = msg.senderName;
      schemaMsg.role = msg.role;
      schemaMsg.message = msg.message;
      schemaMsg.createdAt = msg.createdAt;
      state.chatMessages.push(schemaMsg);
    }

    this.state = state;
    this.registerMessageHandlers();
    this.startWorldTick();
  }

  private startWorldTick(): void {
    // 1. Advance shared day/night cycle at 10Hz while players are connected
    const tickIntervalMs = 100;
    this.clock.setInterval(() => {
      if (this.state.players.size === 0) return;
      const step = (tickIntervalMs / 1000) / SERVER_CONFIG.limits.dayCycleLengthSeconds;
      this.state.timeOfDay = (this.state.timeOfDay + step) % 1;
    }, tickIntervalMs);

    // 2. Step authoritative entities, projectiles & item drops at 20Hz
    this.clock.setInterval(() => {
      if (
        this.state.players.size === 0 &&
        this.state.projectiles.size === 0 &&
        this.state.itemDrops.size === 0
      ) {
        return;
      }

      this.simulation.stepEntities(0.05, {
        isPlayerSpawnProtected: (sid) => this.isPlayerSpawnProtected(sid),
        onMobHitPlayer: (target, mob, damage, kbX, kbZ) => {
          this.applyMobDamageToPlayer(target, mob.type, damage, kbX, kbZ);
        },
        onCreeperExplode: (cx, cy, cz) => {
          this.detonateControlledTnt(cx, cy, cz, 'creeper', 3, true);
        },
        onProjectileBlockImpact: (proj, radius, _damage, excludeMobId) => {
          const actorPlayer = proj.fromPlayer ? this.state.players.get(proj.ownerSessionId) : undefined;
          this.detonateControlledTnt(
            Math.round(proj.x),
            Math.round(proj.y),
            Math.round(proj.z),
            proj.ownerSessionId || 'projectile',
            Math.min(3, radius),
            true,
            actorPlayer,
            excludeMobId
          );
        },
        onMobDamaged: (mobId, attacker, damage, res) => {
          const attackerSid = attacker?.sessionId ?? '';
          this.emitMobHitAndBossDefeat(mobId, damage, res, attackerSid, attacker);
        },
        onPearlTeleport: (ownerSessionId, x, y, z) => {
          const owner = this.state.players.get(ownerSessionId);
          const client = this.clients.find((c) => c.sessionId === ownerSessionId);
          if (!owner || !client || owner.isDead) return;
          owner.x = x;
          owner.y = y;
          owner.z = z;
          client.send('player_teleport', { x, y, z, cause: 'ender_pearl' });
          if (owner.gameMode !== 'creative' && owner.gameMode !== 'spectator') {
            this.applyMobDamageToPlayer(owner, 'ender_pearl', 2, 0, 0);
          }
        },
        onItemPickup: (player, drop) => {
          const slots = this.getOrInitInventoryArray(player.sessionId);
          const added = addItemToSlots(
            slots,
            drop.itemId,
            drop.count,
            drop.durability > 0 ? drop.durability : undefined,
            drop.maxDurability > 0 ? drop.maxDurability : undefined
          );
          if (added <= 0) return;
          const json = JSON.stringify(slots);
          this.inventoryCache.set(player.sessionId, json);
          this.persistSinglePlayer(player, Date.now());
          const client = this.clients.find((c) => c.sessionId === player.sessionId);
          if (client) {
            this.sendInventorySync(client, player.sessionId, json, 'item_pickup');
            client.send('item_pickup', {
              itemId: drop.itemId,
              count: added,
              ...(drop.durability > 0 ? { durability: drop.durability } : {}),
              ...(drop.maxDurability > 0 ? { maxDurability: drop.maxDurability } : {}),
            });
          }
        },
      });
    }, 50);

    // 3. Server-authoritative water/lava spreading tick (4Hz)
    this.clock.setInterval(() => {
      if (this.state.players.size === 0) return;
      const changes = this.simulation.stepFluids();
      if (changes.length > 0) {
        this.broadcastServerBlocks(changes, 'fluid', 'server_fluid');
      }
    }, 250);

    // 3b. Server-authoritative farming hydration & crop growth tick (1Hz)
    this.clock.setInterval(() => {
      if (this.state.players.size === 0) return;
      const { deltas, cropPops } = this.simulation.stepFarming(1.0, this.state.weather);
      if (deltas.length > 0) {
        this.broadcastServerBlocks(deltas, 'farming', 'server_farming');
      }
      for (const pop of cropPops) {
        this.simulation.spawnCropDropsAt(pop.cropType, pop.x, pop.y, pop.z);
      }
    }, 1000);

    // 4. Server-authoritative furnace smelting tick (400ms; skipped while server is empty)
    this.clock.setInterval(() => {
      if (this.state.players.size === 0) return;
      const containers = this.worldStore.getAllContainers();
      for (const c of containers) {
        if (c.kind !== 'furnace') continue;
        const wasActive = (c.burnTime ?? 0) > 0 || (c.cookTime ?? 0) > 0;
        const changed = stepFurnaceContainer(c, 0.4);
        if (changed) {
          this.worldStore.saveContainer(c);
          this.notifyContainerViewers(c);
        } else if (wasActive) {
          this.notifyContainerViewers(c);
        }
      }
    }, 400);

    // 5. Dynamic shared weather cycle (every 4 minutes when players online)
    this.clock.setInterval(() => {
      if (this.state.players.size === 0) return;
      const nextWeather = WEATHER_CYCLE[Math.floor(Math.random() * WEATHER_CYCLE.length)];
      if (nextWeather !== this.state.weather) {
        this.state.weather = nextWeather;
        this.worldStore.saveWeather(nextWeather);
        this.broadcastSystemNotice(`Weather changed to ${nextWeather.toUpperCase()}.`);
      }
    }, 240_000);

    // 6. Occasional thunder lightning strike synced across all clients during storm
    this.clock.setInterval(() => {
      if (this.state.weather !== 'thunder' || this.state.players.size === 0) return;
      const playersArr = Array.from(this.state.players.values());
      const anchor = playersArr[Math.floor(Math.random() * playersArr.length)];
      if (!anchor) return;
      const lx = anchor.x + (Math.random() - 0.5) * 44;
      const lz = anchor.z + (Math.random() - 0.5) * 44;
      const ly = this.terrain.findSafeSurfaceY(lx, lz, undefined, (bx, by, bz) =>
        this.worldStore.getModifiedBlock(bx, by, bz)
      );
      this.broadcast('lightning_fx', { tx: lx, ty: ly, tz: lz, actorSessionId: 'weather' });
    }, 14_000);

    // 7. Checkpoint world clock & active player states every 30s while online
    this.clock.setInterval(() => {
      if (this.state.players.size === 0) return;
      this.persistAllActivePlayers();
      this.worldStore.saveTimeOfDay(this.state.timeOfDay);
    }, 30_000);
  }

  public onAuth(_client: Client, options: Record<string, unknown>, _context: AuthContext): AuthResult {
    const suffix = Math.floor(1000 + Math.random() * 9000).toString();
    const nickname = this.antiGrief.sanitizeNickname(options?.nickname, suffix);
    const playerKey = this.antiGrief.sanitizePlayerKey(options?.playerKey, nickname);
    const isAdmin = this.antiGrief.verifyAdminPasscode(options?.adminPasscode);
    return { nickname, playerKey, isAdmin };
  }

  public onJoin(client: Client, _options: Record<string, unknown>, auth?: AuthResult): void {
    const resolvedAuth: AuthResult = auth ?? {
      nickname: `Player_${client.sessionId.slice(0, 4)}`,
      playerKey: `guest_${client.sessionId}`,
      isAdmin: false,
    };

    const now = Date.now();

    // Prevent duplicate ghost avatars
    const staleSessions: { sid: string; player: PlayerSchema }[] = [];
    this.state.players.forEach((existingPlayer, sid) => {
      if (sid !== client.sessionId && existingPlayer.playerKey === resolvedAuth.playerKey) {
        staleSessions.push({ sid, player: existingPlayer });
      }
    });
    for (const { sid, player: stalePlayer } of staleSessions) {
      this.persistSinglePlayer(stalePlayer, now, true);
      this.releaseDriverVehicles(sid);
      this.state.players.delete(sid);
      this.cleanupSessionMaps(sid);
      this.antiGrief.removeClient(sid);
      this.replacedSessionIds.add(sid);
      const staleClient = this.clients.find((c) => c.sessionId === sid);
      if (staleClient) {
        try {
          staleClient.leave(4000, 'Session replaced by newer connection');
        } catch {
          // Ignore closing socket
        }
      }
    }

    const existing = this.worldStore.getPlayer(resolvedAuth.playerKey);
    let parsedRespawn: RespawnPointData | null = null;
    if (existing?.respawnJson) {
      try {
        const rp = JSON.parse(existing.respawnJson) as Partial<RespawnPointData> | null;
        if (
          rp &&
          typeof rp.x === 'number' &&
          typeof rp.y === 'number' &&
          typeof rp.z === 'number' &&
          typeof rp.bedX === 'number' &&
          typeof rp.bedY === 'number' &&
          typeof rp.bedZ === 'number'
        ) {
          parsedRespawn = {
            x: rp.x,
            y: rp.y,
            z: rp.z,
            bedX: rp.bedX,
            bedY: rp.bedY,
            bedZ: rp.bedZ,
          };
        }
      } catch {
        parsedRespawn = null;
      }
    }
    this.respawnPointsCache.set(resolvedAuth.playerKey, parsedRespawn);

    const role: PlayerRole = resolvedAuth.isAdmin ? 'admin' : 'player';
    const isReturningCompleted = Boolean(existing?.profileCompleted);
    const resolvedDisplayName = isReturningCompleted && existing?.nickname
      ? existing.nickname
      : resolvedAuth.nickname;
    const sanitizedAppearance = sanitizeStoredCustomizationJson(
      existing?.appearanceJson,
      resolvedDisplayName,
      role
    );

    const gameMode =
      role === 'admin' && existing
        ? this.antiGrief.sanitizeRoleMode(role, existing.gameMode)
        : SERVER_CONFIG.defaultGameMode;

    // Initial global-world join ALWAYS spawns both new and returning players at the single authoritative global spawn point.
    const globalSpawn = this.worldStore.getGlobalSpawn();
    const rawSpawnX = globalSpawn.x;
    const rawSpawnY = globalSpawn.y;
    const rawSpawnZ = globalSpawn.z;
    const safeSpawnY = this.terrain.findSafeSurfaceY(rawSpawnX, rawSpawnZ, rawSpawnY, (bx, by, bz) =>
      this.worldStore.getModifiedBlock(bx, by, bz)
    );
    const wasSavedDead = existing ? existing.health <= 0 : false;

    const player = new PlayerSchema();
    player.sessionId = client.sessionId;
    player.playerKey = resolvedAuth.playerKey;
    player.nickname = resolvedDisplayName;
    player.role = role;
    player.gameMode = gameMode;
    player.appearanceJson = sanitizedAppearance.json;
    player.profileCompleted = isReturningCompleted;
    player.appearanceSeq = 1;
    player.activeEmote = '';
    player.emoteSeq = 0;

    player.x = rawSpawnX;
    player.y = safeSpawnY;
    player.z = rawSpawnZ;
    player.yaw = 0;
    player.pitch = 0;
    player.health = existing && !wasSavedDead ? existing.health : SERVER_CONFIG.pvp.maxHealth;
    player.hunger = existing && !wasSavedDead ? existing.hunger : 20;
    player.oxygen = existing && !wasSavedDead ? (existing.oxygen ?? 20) : 20;
    player.armor = existing?.armor ?? 0;
    player.level = existing?.level ?? 1;
    player.experience = existing?.experience ?? 0;
    player.kills = existing ? existing.kills : 0;
    player.deaths = existing ? existing.deaths : 0;
    player.isDead = false;
    player.isFlying = role === 'admin' && existing ? existing.isFlying : false;
    player.isSitting = false;
    player.isSleeping = false;

    this.firstSeenMap.set(client.sessionId, existing ? existing.firstSeen : now);
    this.inventoryCache.set(client.sessionId, existing ? existing.inventoryJson : null);
    this.waypointsCache.set(client.sessionId, existing?.waypointsJson ?? null);
    this.advancementsCache.set(client.sessionId, existing?.advancementsJson ?? null);

    this.state.players.set(client.sessionId, player);
    this.state.onlineCount = this.state.players.size;

    const savedOverdriveUntil = this.overdriveUntilByPlayerKey.get(player.playerKey) ?? 0;
    const remainingOverdriveMs = savedOverdriveUntil - now;
    if (remainingOverdriveMs > 0 && !player.isDead) {
      player.isOverdrive = true;
      this.overdriveUntilMap.set(client.sessionId, savedOverdriveUntil);
      const t = this.clock.setTimeout(() => {
        this.overdriveTimers.delete(client.sessionId);
        this.overdriveUntilMap.delete(client.sessionId);
        this.overdriveUntilByPlayerKey.delete(player.playerKey);
        const p = this.state.players.get(client.sessionId);
        if (p) p.isOverdrive = false;
      }, remainingOverdriveMs);
      this.overdriveTimers.set(client.sessionId, t);
    } else if (savedOverdriveUntil > 0) {
      this.overdriveUntilByPlayerKey.delete(player.playerKey);
      player.isOverdrive = false;
    }

    // ADMIN PLAYERS MUST NEVER RECEIVE TIMED SPAWN PROTECTION
    const protectionMs = role === 'admin' ? 0 : SERVER_CONFIG.pvp.spawnProtectionMs;
    this.grantSpawnProtection(client.sessionId, player, protectionMs);

    this.persistSinglePlayer(player, now);

    client.send('welcome', this.buildWelcomePayload(client, player, existing?.inventoryJson ?? null));
    const currentWardens = this.simulation.getAllWardensForAdmin();
    client.send('warden_presence', { count: currentWardens.length, active: currentWardens.length > 0 });
    if (role === 'admin') {
      client.send('admin_wardens', { wardens: currentWardens });
    }
    this.broadcastSystemNotice(`${player.nickname} joined the global world.`, client);
  }

  private buildWelcomePayload(client: Client, player: PlayerSchema, inventoryJson: string | null) {
    const protectedUntil =
      player.role === 'admin' ? 0 : this.spawnProtectedUntilMap.get(client.sessionId) ?? 0;
    const spawnProtectionMs = player.role === 'admin' ? 0 : Math.max(0, protectedUntil - Date.now());
    return {
      sessionId: client.sessionId,
      roomId: this.roomId,
      playerKey: player.playerKey,
      nickname: player.nickname,
      worldSeed: this.state.worldSeed,
      timeOfDay: this.state.timeOfDay,
      weather: this.state.weather,
      role: player.role,
      gameMode: player.gameMode,
      isFlying: player.isFlying,
      profileCompleted: Boolean(player.profileCompleted),
      requiresCustomization: !player.profileCompleted,
      appearanceJson: player.appearanceJson,
      appearanceSeq: player.appearanceSeq,
      seasonActive: isWinterSeasonActive(),
      spawn: {
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
        pitch: player.pitch,
      },
      health: player.health,
      hunger: player.hunger,
      oxygen: player.oxygen,
      armor: player.armor,
      level: player.level,
      experience: player.experience,
      kills: player.kills,
      deaths: player.deaths,
      isDead: player.isDead,
      isOverdrive: Boolean(player.isOverdrive),
      overdriveRemainingMs: player.isOverdrive
        ? Math.max(0, (this.overdriveUntilMap.get(client.sessionId) ?? 0) - Date.now())
        : 0,
      spawnProtectionMs,
      ackedClientInvSeq:
        this.lastAckedClientInvSeq.get(client.sessionId) ??
        this.lastAckedClientInvSeqByPlayerKey.get(player.playerKey) ??
        0,
      inventoryJson,
      waypointsJson: this.waypointsCache.get(client.sessionId) ?? null,
      advancementsJson: this.advancementsCache.get(client.sessionId) ?? null,
      respawnPoint: this.respawnPointsCache.get(player.playerKey) ?? null,
      sleepVote: this.computeSleepVoteState(),
      modifiedBlockCount: this.worldStore.getModifiedBlockCount(),
      wardenCount: this.simulation.getAllWardensForAdmin().length,
      rules: {
        defaultGameMode: SERVER_CONFIG.defaultGameMode,
        creativeAndWorldEditAdminOnly: true,
        tntRestricted: true,
        tntSpawnProtectionRadius: SERVER_CONFIG.limits.tntSpawnProtectionRadius,
        pvpEnabled: SERVER_CONFIG.pvp.enabled,
        pvpSpawnProtectionMs: SERVER_CONFIG.pvp.spawnProtectionMs,
      },
    };
  }

  public onLeave(client: Client): void {
    this.releaseDriverVehicles(client.sessionId);
    this.removeViewerFromAllContainers(client.sessionId);

    if (this.replacedSessionIds.delete(client.sessionId)) {
      this.cleanupSessionMaps(client.sessionId);
      this.antiGrief.removeClient(client.sessionId);
      this.state.onlineCount = this.state.players.size;
      return;
    }

    const player = this.state.players.get(client.sessionId);
    if (player) {
      this.persistSinglePlayer(player, Date.now(), true);
      this.state.players.delete(client.sessionId);
      this.state.onlineCount = this.state.players.size;
      this.broadcastSystemNotice(`${player.nickname} left the global world.`);
    }

    if (this.state.players.size === 0) {
      this.worldStore.saveTimeOfDay(this.state.timeOfDay, true);
    }

    this.cleanupSessionMaps(client.sessionId);
    this.antiGrief.removeClient(client.sessionId);
  }

  public onDispose(): void {
    if (!this.state || !this.worldStore) return;
    this.persistAllActivePlayers(true);
    this.worldStore.saveTimeOfDay(this.state.timeOfDay, true);
  }

  private sendBlockRejectChunks(
    client: Client,
    reason: string,
    changes: { x: number; y: number; z: number }[]
  ): void {
    const chunkSize = 256;
    for (let offset = 0; offset < changes.length; offset += chunkSize) {
      client.send('block_reject', {
        reason,
        changes: changes.slice(offset, offset + chunkSize),
      });
    }
  }

  private broadcastAdminWardens(): void {
    const wardens = this.simulation.getAllWardensForAdmin();
    const presence = { count: wardens.length, active: wardens.length > 0 };
    for (const c of this.clients) {
      const p = this.state.players.get(c.sessionId);
      if (!p) continue;
      try {
        c.send('warden_presence', presence);
        if (p.role === 'admin') {
          c.send('admin_wardens', { wardens });
        }
      } catch {
        // Ignore closing client socket
      }
    }
  }

  private onSafeMessage<T = any>(
    type: string,
    handler: (client: Client, payload: T) => void
  ): void {
    this.onMessage(type, (client, payload: T) => {
      try {
        handler(client, payload);
      } catch (err) {
        console.error(
          `[GlobalWorldRoom] Message handler error (${type}, sid=${client.sessionId}):`,
          err instanceof Error ? err.stack || err.message : err
        );
        try {
          client.send('error_notice', { message: 'Server error while handling action.' });
        } catch {
          // Ignore closed socket
        }
      }
    });
  }

  private requireCompletedProfile(client: Client, player: PlayerSchema): boolean {
    if (player.profileCompleted) return true;
    try {
      client.send('error_notice', {
        message: 'Complete Character Creation before entering the global world.',
      });
    } catch {
      // Ignore closed socket
    }
    return false;
  }

  private clearEmoteTimer(sessionId: string): void {
    const t = this.emoteTimers.get(sessionId);
    if (t) {
      try {
        t.clear();
      } catch {
        // Ignore expired timer
      }
      this.emoteTimers.delete(sessionId);
    }
  }

  private registerMessageHandlers(): void {
    this.onSafeMessage('request_welcome', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const inventoryJson = this.inventoryCache.get(client.sessionId) ?? null;
      client.send('welcome', this.buildWelcomePayload(client, player, inventoryJson));
      const currentWardens = this.simulation.getAllWardensForAdmin();
      client.send('warden_presence', { count: currentWardens.length, active: currentWardens.length > 0 });
      if (player.role === 'admin') {
        client.send('admin_wardens', { wardens: currentWardens });
      }
    });

    // Authoritative player customization save (ownership strictly bound to session -> playerKey)
    this.onSafeMessage('save_customization', (client, payload: SaveCustomizationPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;

      const now = Date.now();
      const lastSave = this.lastCustomizationSaveAt.get(client.sessionId) ?? 0;
      if (now - lastSave < 800) {
        client.send('customization_error', {
          ok: false,
          reason: 'Please wait a moment before saving appearance again.',
          field: 'rate',
        });
        return;
      }
      this.lastCustomizationSaveAt.set(client.sessionId, now);

      const result = validateCustomizationSubmission(
        payload?.profile,
        {
          level: player.level,
          kills: player.kills,
          role: player.role as PlayerRole,
          seasonActive: isWinterSeasonActive(),
        },
        player.nickname
      );
      if (!result.ok) {
        client.send('customization_error', {
          ok: false,
          reason: result.reason,
          field: result.field,
        });
        return;
      }

      const duplicate = this.worldStore.findPlayerByDisplayName(
        result.profile.displayName,
        player.playerKey
      );
      if (duplicate) {
        client.send('customization_error', {
          ok: false,
          reason: 'That display name is already taken by another player.',
          field: 'displayName',
        });
        return;
      }

      const wasFirstCompletion = !player.profileCompleted;
      player.nickname = result.profile.displayName;
      player.appearanceJson = result.json;
      player.profileCompleted = true;
      player.appearanceSeq = ((player.appearanceSeq || 0) + 1) >>> 0;
      if (player.appearanceSeq === 0) player.appearanceSeq = 1;

      this.worldStore.savePlayerCustomization(
        player.playerKey,
        player.nickname,
        player.appearanceJson,
        true
      );
      this.persistSinglePlayer(player, now, true);

      client.send('customization_saved', {
        ok: true,
        displayName: player.nickname,
        appearanceJson: player.appearanceJson,
        appearanceSeq: player.appearanceSeq,
        profileCompleted: true,
        requiresCustomization: false,
      });

      this.broadcast('customization_updated', {
        sessionId: client.sessionId,
        nickname: player.nickname,
        appearanceJson: player.appearanceJson,
        appearanceSeq: player.appearanceSeq,
        profileCompleted: true,
      });

      if (wasFirstCompletion) {
        this.broadcastSystemNotice(`${player.nickname} has arrived in the global world.`, client);
      }
    });

    // Server-validated non-combat emote broadcast
    this.onSafeMessage('emote_play', (client, payload: EmotePlayPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const emote = typeof payload.emote === 'string' ? payload.emote.trim().toLowerCase() : '';
      if (emote === 'stop' || emote === '') {
        this.clearEmoteTimer(client.sessionId);
        player.activeEmote = '';
        player.emoteSeq = (player.emoteSeq + 1) >>> 0;
        this.broadcast('player_emote', {
          sessionId: client.sessionId,
          emote: '',
          emoteSeq: player.emoteSeq,
          durationMs: 0,
        });
        return;
      }

      if (!VALID_EMOTE_IDS.has(emote)) return;

      const now = Date.now();
      const last = this.lastEmoteAt.get(client.sessionId) ?? 0;
      if (now - last < 850) return;
      this.lastEmoteAt.set(client.sessionId, now);

      const durationMs =
        emote === 'sit'
          ? 0
          : emote === 'celebrate' || emote === 'dance'
          ? 4500
          : 3000;

      this.clearEmoteTimer(client.sessionId);
      player.activeEmote = emote;
      player.emoteSeq = (player.emoteSeq + 1) >>> 0;

      this.broadcast('player_emote', {
        sessionId: client.sessionId,
        emote,
        emoteSeq: player.emoteSeq,
        durationMs,
      });

      if (durationMs > 0) {
        const expectedSeq = player.emoteSeq;
        const timer = this.clock.setTimeout(() => {
          this.emoteTimers.delete(client.sessionId);
          const current = this.state.players.get(client.sessionId);
          if (current && current.emoteSeq === expectedSeq) {
            current.activeEmote = '';
          }
        }, durationMs);
        this.emoteTimers.set(client.sessionId, timer);
      }
    });

    // Player movement & animation sync
    this.onSafeMessage('move', (client, payload: MovePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !player.profileCompleted) return;
      if (!this.antiGrief.checkMoveRate(client.sessionId)) return;
      if (
        !payload ||
        !this.antiGrief.validateFiniteMoveCoords(payload.x, payload.y, payload.z, payload.yaw, payload.pitch)
      ) {
        return;
      }

      if (typeof payload.heldItem === 'string') {
        player.heldItem = payload.heldItem.slice(0, 40);
      }

      player.x = payload.x;
      player.y = payload.y;
      player.z = payload.z;
      player.yaw = payload.yaw;
      player.pitch = payload.pitch;
      const movingNow = Boolean(payload.isMoving);
      player.isMoving = movingNow;
      if (movingNow && player.activeEmote) {
        this.clearEmoteTimer(client.sessionId);
        player.activeEmote = '';
      }
      player.isSneaking = Boolean(payload.isSneaking);
      player.isMining = Boolean(payload.isMining);
      player.isSprinting = Boolean(payload.isSprinting);
      player.isDashing = Boolean(payload.isDashing);
      player.isSwimming = Boolean(payload.isSwimming);
      player.isBlocking = Boolean(payload.isBlocking) && player.heldItem === 'shield';
      player.hasArmor = Boolean(payload.hasArmor);
      player.hasHelmet = Boolean(payload.hasHelmet);
      if (typeof payload.oxygen === 'number' && Number.isFinite(payload.oxygen)) {
        player.oxygen = Math.max(0, Math.min(20, Math.round(payload.oxygen)));
      }
      if (typeof payload.armor === 'number' && Number.isFinite(payload.armor)) {
        player.armor = Math.max(0, Math.min(20, Math.round(payload.armor)));
      }

      const activeBed = this.sleepingPlayers.get(client.sessionId);
      if (activeBed) {
        if (Math.hypot(payload.x - (activeBed.bedX + 0.5), payload.y - activeBed.bedY, payload.z - (activeBed.bedZ + 0.5)) > 2.4) {
          this.sleepingPlayers.delete(client.sessionId);
          player.isSleeping = false;
          this.broadcastSleepVoteState();
        } else {
          player.isSleeping = true;
        }
      } else {
        player.isSleeping = false;
      }

      const activeSeat = this.sittingPlayers.get(client.sessionId);
      if (activeSeat) {
        if (Math.hypot(payload.x - (activeSeat.x + 0.5), payload.y - activeSeat.y, payload.z - (activeSeat.z + 0.5)) > 1.6) {
          this.sittingPlayers.delete(client.sessionId);
          player.isSitting = false;
        } else {
          player.isSitting = true;
        }
      } else {
        player.isSitting = false;
      }

      player.isFlying = player.role === 'admin' ? Boolean(payload.isFlying) : false;
    });

    // Single block break / place
    this.onSafeMessage('block_update', (client, payload: BlockUpdatePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const role = player.role as PlayerRole;
      const result = this.antiGrief.validateBlockChanges(
        client.sessionId,
        role,
        { x: player.x, y: player.y, z: player.z },
        [{ x: payload.x, y: payload.y, z: payload.z, type: payload.type }]
      );

      if (result.accepted.length === 0) {
        client.send('block_reject', {
          reason: result.reason || 'Block edit rejected by server rules.',
          changes: [{ x: payload.x, y: payload.y, z: payload.z }],
        });
        return;
      }

      if (payload.type === BlockType.AIR) {
        const existingBlock = this.simulation.getBlock(payload.x, payload.y, payload.z);
        if (isCropBlock(existingBlock)) {
          this.handleAuthoritativeCropHarvest(client, player, payload.x, payload.y, payload.z);
          return;
        }
      }

      const isBucketPour = payload.type === BlockType.WATER && payload.waterSource === 'bucket';
      let bucketExistingType: BlockType = BlockType.AIR;
      if (isBucketPour) {
        if (player.role !== 'admin' && payload.y <= 4 && this.isProtectedBedrock(payload.x, payload.y, payload.z)) {
          client.send('block_reject', {
            reason: 'Protected bedrock cannot be replaced.',
            changes: [{ x: payload.x, y: payload.y, z: payload.z }],
          });
          return;
        }
        bucketExistingType = this.simulation.getBlock(payload.x, payload.y, payload.z);
        if (player.gameMode !== 'creative') {
          const bucketSlotIdx = this.resolveOwnedItemSlot(client.sessionId, 'water_bucket', payload.slotIndex, false);
          if (bucketSlotIdx < 0) {
            client.send('block_reject', {
              reason: 'Water bucket not found in inventory.',
              changes: [{ x: payload.x, y: payload.y, z: payload.z }],
            });
            return;
          }
          const inv = this.getOrInitInventoryArray(client.sessionId);
          const slot = inv[bucketSlotIdx];
          if (!slot || slot.id !== 'water_bucket' || slot.count <= 0) {
            client.send('block_reject', {
              reason: 'Water bucket not found in inventory.',
              changes: [{ x: payload.x, y: payload.y, z: payload.z }],
            });
            return;
          }
          inv[bucketSlotIdx] = { id: 'bucket', count: 1 };
          const invJson = JSON.stringify(inv);
          this.inventoryCache.set(client.sessionId, invJson);
          this.persistSinglePlayer(player, Date.now());
          this.sendInventorySync(client, client.sessionId, invJson, 'water_bucket');
        }
      }

      const rejected = this.commitAndBroadcastBlocks(
        client,
        player,
        result.accepted,
        'build',
        isBucketPour ? { bucketAt: { x: payload.x, y: payload.y, z: payload.z, existingType: bucketExistingType } } : undefined
      );
      if (rejected.length > 0) {
        client.send('block_reject', {
          reason: 'Protected bedrock cannot be broken.',
          changes: rejected,
        });
      }
    });

    // Batched block updates (Vein Miner, admin brushes, etc.)
    this.onSafeMessage('block_batch', (client, payload: BlockBatchPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !Array.isArray(payload.changes)) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const role = player.role as PlayerRole;
      const source = payload.source || 'build';

      if (source === 'worldedit' && role !== 'admin') {
        client.send('block_reject', {
          reason: 'WorldEdit tools are restricted to administrators.',
          changes: payload.changes.slice(0, 64).map((c) => ({ x: c.x, y: c.y, z: c.z })),
        });
        return;
      }

      const result = this.antiGrief.validateBlockChanges(
        client.sessionId,
        role,
        { x: player.x, y: player.y, z: player.z },
        payload.changes,
        {
          allowLongRange: source === 'worldedit' && role === 'admin',
          source,
        }
      );

      const bedrockRejected =
        result.accepted.length > 0
          ? this.commitAndBroadcastBlocks(client, player, result.accepted, source)
          : [];

      const totalRejected = [...result.rejected, ...bedrockRejected];
      if (totalRejected.length > 0) {
        this.sendBlockRejectChunks(
          client,
          result.reason || 'Some block edits were rejected by server protection rules.',
          totalRejected
        );
      }
    });

    // Admin-only WorldEdit
    this.onSafeMessage('worldedit', (client, payload: WorldEditPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!this.requireCompletedProfile(client, player)) return;

      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'WorldEdit is restricted to administrators.' });
        return;
      }

      if (
        !payload ||
        !payload.pos1 ||
        !payload.pos2 ||
        !this.antiGrief.validateCoordinates(payload.pos1.x, payload.pos1.y, payload.pos1.z) ||
        !this.antiGrief.validateCoordinates(payload.pos2.x, payload.pos2.y, payload.pos2.z)
      ) {
        client.send('error_notice', { message: 'Invalid WorldEdit coordinates.' });
        return;
      }

      const targetType = payload.action === 'clear' ? BlockType.AIR : payload.blockType;
      if (typeof targetType !== 'number' || !VALID_BLOCK_TYPES.has(targetType)) {
        client.send('error_notice', { message: 'Invalid WorldEdit block type.' });
        return;
      }

      const minX = Math.min(payload.pos1.x, payload.pos2.x);
      const maxX = Math.max(payload.pos1.x, payload.pos2.x);
      const minY = Math.max(1, Math.min(payload.pos1.y, payload.pos2.y));
      const maxY = Math.min(CHUNK_HEIGHT - 1, Math.max(payload.pos1.y, payload.pos2.y));
      const minZ = Math.min(payload.pos1.z, payload.pos2.z);
      const maxZ = Math.max(payload.pos1.z, payload.pos2.z);

      const volume = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
      if (volume > SERVER_CONFIG.limits.maxAdminWorldEditBlocks) {
        client.send('error_notice', {
          message: `WorldEdit selection too large (${volume} > ${SERVER_CONFIG.limits.maxAdminWorldEditBlocks}).`,
        });
        return;
      }

      const changes: BlockDelta[] = [];
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          for (let z = minZ; z <= maxZ; z++) {
            const onEdgeX = x === minX || x === maxX;
            const onEdgeY = y === minY || y === maxY;
            const onEdgeZ = z === minZ || z === maxZ;

            if (payload.action === 'hollow' && !(onEdgeX || onEdgeY || onEdgeZ)) continue;
            if (payload.action === 'walls' && !(onEdgeX || onEdgeZ)) continue;
            changes.push({ x, y, z, type: targetType });
          }
        }
      }

      if (changes.length > 0) {
        const replacedCrops = this.collectReplacedCrops(changes, 'worldedit');
        const prepared = this.prepareDecorChangesAndCascades(changes, player.playerKey, 'worldedit', player);
        const finalChanges = prepared.finalChanges;
        this.destroyContainersForAirChanges(finalChanges);
        const seq = ++this.nextBlockSeq;
        this.worldStore.saveBlockBatch(finalChanges, player.playerKey);
        this.worldStore.logAudit(
          player.playerKey,
          player.nickname,
          'worldedit',
          `${payload.action} ${finalChanges.length} blocks (${minX},${minY},${minZ})->(${maxX},${maxY},${maxZ})`
        );
        const packetChanges = this.attachDecorMetaToChanges(finalChanges);
        this.broadcast(
          'block_batch',
          {
            changes: packetChanges,
            source: 'worldedit',
            actorSessionId: client.sessionId,
            seq,
          },
          { except: client }
        );
        client.send('block_ack', { seq, changes: packetChanges });
        this.handleFarmingBlockCascades(finalChanges, player.playerKey, replacedCrops);
      }
    });

    // Controlled TNT ignition
    this.onSafeMessage('tnt_ignite', (client, payload: TntIgnitePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const role = player.role as PlayerRole;
      const check = this.antiGrief.checkTntIgnition(
        client.sessionId,
        role,
        payload.x,
        payload.y,
        payload.z
      );
      if (!check.ok) {
        client.send('error_notice', { message: check.reason || 'TNT is restricted here.' });
        return;
      }

      const dx = payload.x + 0.5 - player.x;
      const dy = payload.y + 0.5 - (player.y + 1.6);
      const dz = payload.z + 0.5 - player.z;
      if (role !== 'admin' && dx * dx + dy * dy + dz * dz > SERVER_CONFIG.limits.maxReachDistance ** 2) {
        client.send('error_notice', { message: 'TNT is out of reach.' });
        return;
      }

      this.worldStore.logAudit(
        player.playerKey,
        player.nickname,
        'tnt_ignite',
        `Ignited TNT at (${payload.x},${payload.y},${payload.z})`
      );

      const seq = ++this.nextBlockSeq;
      const clearTnt: BlockDelta[] = [{ x: payload.x, y: payload.y, z: payload.z, type: BlockType.AIR }];
      this.worldStore.saveBlockBatch(clearTnt, player.playerKey);
      this.broadcast('block_batch', {
        changes: clearTnt,
        source: 'tnt',
        actorSessionId: client.sessionId,
        seq,
      });

      this.broadcast('tnt_primed', {
        x: payload.x,
        y: payload.y,
        z: payload.z,
        fuseMs: 2500,
        actorSessionId: client.sessionId,
      });

      const ignitedBySid = client.sessionId;
      this.clock.setTimeout(() => {
        const ignitedBy = this.state.players.get(ignitedBySid);
        this.detonateControlledTnt(
          payload.x,
          payload.y,
          payload.z,
          player.playerKey,
          undefined,
          false,
          ignitedBy
        );
      }, 2500);
    });

    // Admin mode/flight toggle (never grants timed spawn protection)
    this.onSafeMessage('admin_mode', (client, payload: AdminModePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;

      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Creative mode and flight are admin-only.' });
        return;
      }

      if (payload?.gameMode) {
        player.gameMode = this.antiGrief.sanitizeRoleMode('admin', payload.gameMode);
      }
      if (typeof payload?.isFlying === 'boolean') {
        player.isFlying = payload.isFlying;
      }
      this.clearSpawnProtection(client.sessionId, player);
      this.persistSinglePlayer(player, Date.now());
      client.send('role_state', {
        role: player.role,
        gameMode: player.gameMode,
        isFlying: player.isFlying,
      });
    });

    // Admin shared weather & time sync
    this.onSafeMessage('admin_weather', (client, payload: AdminWeatherPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Changing global weather is admin-only.' });
        return;
      }
      const clean = this.antiGrief.sanitizeWeather(payload?.weather);
      if (!clean) return;
      this.state.weather = clean;
      this.worldStore.saveWeather(clean);
      this.broadcastSystemNotice(`${player.nickname} set weather to ${clean.toUpperCase()}.`);
    });

    this.onSafeMessage('admin_time', (client, payload: AdminTimePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Changing global world time is admin-only.' });
        return;
      }
      if (typeof payload?.timeOfDay !== 'number' || !Number.isFinite(payload.timeOfDay)) return;
      const norm = ((payload.timeOfDay % 1) + 1) % 1;
      this.state.timeOfDay = norm;
      this.worldStore.saveTimeOfDay(norm, true);
    });

    // Stream chunk block modifications & decor metadata
    this.onSafeMessage('request_chunk_mods', (client, payload: ChunkModsRequestPayload) => {
      if (!payload || !Array.isArray(payload.chunks)) return;
      const bounded = payload.chunks
        .slice(0, SERVER_CONFIG.limits.maxChunkRequestCount)
        .filter((c) => c && Number.isInteger(c.cx) && Number.isInteger(c.cz));

      if (bounded.length === 0) return;
      const mods = this.worldStore.getChunkMods(bounded);
      const decor = this.worldStore.getDecorInChunks(bounded);
      client.send('chunk_mods', { blocks: mods, decor });
    });

    // Shared Containers (Chest, Furnace, Cabinet & Shelf)
    this.onSafeMessage('container_open', (client, payload: ContainerOpenPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const dist = Math.hypot(payload.x + 0.5 - player.x, payload.y + 0.5 - (player.y + 1), payload.z + 0.5 - player.z);
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.5) {
        client.send('error_notice', { message: 'Container is out of reach.' });
        return;
      }

      const blockAt = this.simulation.getBlock(payload.x, payload.y, payload.z);
      const derivedKind = this.getContainerKindFromBlock(blockAt);
      const kind: ContainerKind =
        derivedKind ??
        (payload.kind === 'furnace' || payload.kind === 'cabinet' || payload.kind === 'shelf'
          ? payload.kind
          : 'chest');
      const slotCount = kind === 'furnace' ? 3 : kind === 'shelf' ? 9 : 27;
      const key = `${payload.x},${payload.y},${payload.z}`;
      let container = this.worldStore.getContainer(payload.x, payload.y, payload.z);
      if (!container || container.kind !== kind) {
        container = {
          x: payload.x,
          y: payload.y,
          z: payload.z,
          kind,
          slots: new Array(slotCount).fill(null),
          burnTime: 0,
          maxBurnTime: 0,
          cookTime: 0,
          maxCookTime: 4,
        };
        this.worldStore.saveContainer(container);
      }

      let viewers = this.containerViewers.get(key);
      if (!viewers) {
        viewers = new Set();
        this.containerViewers.set(key, viewers);
      }
      viewers.add(client.sessionId);
      client.send('container_state', container);
    });

    this.onSafeMessage('container_close', (client, payload: ContainerClosePayload) => {
      if (!payload || !this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) {
        this.removeViewerFromAllContainers(client.sessionId);
        return;
      }
      const key = `${payload.x},${payload.y},${payload.z}`;
      this.containerViewers.get(key)?.delete(client.sessionId);
    });

    this.onSafeMessage('container_action', (client, payload: ContainerActionPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const dist = Math.hypot(payload.x + 0.5 - player.x, payload.y + 0.5 - (player.y + 1), payload.z + 0.5 - player.z);
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.5) {
        client.send('error_notice', { message: 'Container is out of reach.' });
        return;
      }

      const key = `${payload.x},${payload.y},${payload.z}`;
      const container = this.worldStore.getContainer(payload.x, payload.y, payload.z);
      if (!container) {
        this.containerViewers.get(key)?.delete(client.sessionId);
        client.send('container_closed', {
          x: payload.x,
          y: payload.y,
          z: payload.z,
          reason: 'destroyed',
        });
        return;
      }

      const isStorageContainer = container.kind === 'chest' || container.kind === 'cabinet' || container.kind === 'shelf';
      const storageSlotCap = container.slots.length;

      if ((payload.action as string) === 'set_slots') {
        client.send('error_notice', {
          message: 'Direct container slot overwrites are disabled; use atomic container actions.',
        });
        return;
      } else if (
        payload.action === 'chest_click' &&
        isStorageContainer &&
        typeof payload.slotIndex === 'number' &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < storageSlotCap
      ) {
        const inv = this.getOrInitInventoryArray(client.sessionId);
        const curChest = container.slots[payload.slotIndex];
        if (!curChest) return;
        const added = addItemToSlots(
          inv,
          curChest.id,
          curChest.count,
          curChest.durability,
          curChest.maxDurability
        );
        if (added <= 0) return;
        if (added >= curChest.count) {
          container.slots[payload.slotIndex] = null;
        } else {
          curChest.count -= added;
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'chest_click');
      } else if (
        payload.action === 'chest_move' &&
        isStorageContainer &&
        typeof payload.fromIndex === 'number' &&
        typeof payload.slotIndex === 'number' &&
        payload.fromIndex >= 0 &&
        payload.fromIndex < storageSlotCap &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < storageSlotCap &&
        payload.fromIndex !== payload.slotIndex
      ) {
        const src = container.slots[payload.fromIndex];
        const dst = container.slots[payload.slotIndex];
        if (!src && !dst) return;
        const hasDur = Boolean(
          src?.maxDurability ||
            dst?.maxDurability ||
            (src && ITEM_MAX_DURABILITY[src.id]) ||
            (dst && ITEM_MAX_DURABILITY[dst.id])
        );
        if (src && dst && src.id === dst.id && !hasDur && dst.count < 64) {
          const move = Math.min(64 - dst.count, src.count);
          dst.count += move;
          if (move >= src.count) {
            container.slots[payload.fromIndex] = null;
          } else {
            src.count -= move;
          }
        } else {
          container.slots[payload.slotIndex] = src;
          container.slots[payload.fromIndex] = dst;
        }
      } else if (
        payload.action === 'chest_swap_with_inv' &&
        isStorageContainer &&
        typeof payload.slotIndex === 'number' &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 36 &&
        typeof payload.chestSlotIndex === 'number' &&
        payload.chestSlotIndex >= 0 &&
        payload.chestSlotIndex < storageSlotCap
      ) {
        const inv = this.getOrInitInventoryArray(client.sessionId);
        const invItem = inv[payload.slotIndex];
        const chestItem = container.slots[payload.chestSlotIndex];
        if (!invItem && !chestItem) return;
        const hasDur = Boolean(
          invItem?.maxDurability ||
            chestItem?.maxDurability ||
            (invItem && ITEM_MAX_DURABILITY[invItem.id]) ||
            (chestItem && ITEM_MAX_DURABILITY[chestItem.id])
        );
        if (invItem && chestItem && invItem.id === chestItem.id && !hasDur) {
          if (payload.targetSlot === 'inv') {
            if (invItem.count < 64) {
              const add = Math.min(64 - invItem.count, chestItem.count);
              invItem.count += add;
              if (add >= chestItem.count) {
                container.slots[payload.chestSlotIndex] = null;
              } else {
                chestItem.count -= add;
              }
            } else {
              inv[payload.slotIndex] = chestItem;
              container.slots[payload.chestSlotIndex] = invItem;
            }
          } else if (chestItem.count < 64) {
            const add = Math.min(64 - chestItem.count, invItem.count);
            chestItem.count += add;
            if (add >= invItem.count) {
              inv[payload.slotIndex] = null;
            } else {
              invItem.count -= add;
            }
          } else {
            container.slots[payload.chestSlotIndex] = invItem;
            inv[payload.slotIndex] = chestItem;
          }
        } else {
          container.slots[payload.chestSlotIndex] = invItem;
          inv[payload.slotIndex] = chestItem;
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'chest_swap_with_inv');
      } else if (
        payload.action === 'chest_deposit' &&
        isStorageContainer &&
        typeof payload.slotIndex === 'number' &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 36
      ) {
        const inv = this.getOrInitInventoryArray(client.sessionId);
        const invItem = inv[payload.slotIndex];
        if (!invItem) return;
        const added = addItemToSlots(
          container.slots,
          invItem.id,
          invItem.count,
          invItem.durability,
          invItem.maxDurability
        );
        if (added <= 0) return;
        if (added >= invItem.count) {
          inv[payload.slotIndex] = null;
        } else {
          invItem.count -= added;
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'chest_deposit');
      } else if (
        payload.action === 'furnace_insert' &&
        container.kind === 'furnace' &&
        typeof payload.slotIndex === 'number' &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 36
      ) {
        const inv = this.getOrInitInventoryArray(client.sessionId);
        const invSlot = inv[payload.slotIndex];
        if (!invSlot) return;
        const targetIdx = payload.targetSlot === 'fuel' ? 1 : 0;
        if (targetIdx === 1 && !FUEL_MAP[invSlot.id]) return;
        const curSlot = container.slots[targetIdx];
        const hasDur = Boolean(
          invSlot.maxDurability ||
            curSlot?.maxDurability ||
            ITEM_MAX_DURABILITY[invSlot.id] ||
            (curSlot && ITEM_MAX_DURABILITY[curSlot.id])
        );
        if (!curSlot) {
          container.slots[targetIdx] = { ...invSlot };
          inv[payload.slotIndex] = null;
        } else if (curSlot.id === invSlot.id && curSlot.count < 64 && !hasDur) {
          const moveCount = Math.min(64 - curSlot.count, invSlot.count);
          curSlot.count += moveCount;
          if (moveCount >= invSlot.count) {
            inv[payload.slotIndex] = null;
          } else {
            invSlot.count -= moveCount;
          }
        } else {
          container.slots[targetIdx] = { ...invSlot };
          inv[payload.slotIndex] = { ...curSlot };
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'furnace_insert');
      } else if (payload.action === 'furnace_take' && container.kind === 'furnace') {
        const sourceIdx = payload.targetSlot === 'fuel' ? 1 : payload.targetSlot === 'output' ? 2 : 0;
        const slot = container.slots[sourceIdx];
        if (!slot) return;
        const inv = this.getOrInitInventoryArray(client.sessionId);
        const added = addItemToSlots(inv, slot.id, slot.count, slot.durability, slot.maxDurability);
        if (added <= 0) return;
        if (added >= slot.count) {
          container.slots[sourceIdx] = null;
        } else {
          slot.count -= added;
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'furnace_take');
      } else if (payload.action === 'furnace_collect' && container.kind === 'furnace') {
        const out = container.slots[2];
        if (!out) return;
        const inv = this.getOrInitInventoryArray(client.sessionId);
        const added = addItemToSlots(inv, out.id, out.count, out.durability, out.maxDurability);
        if (added <= 0) return;
        if (added >= out.count) {
          container.slots[2] = null;
        } else {
          out.count -= added;
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'furnace_collect');
      } else {
        return;
      }

      this.worldStore.saveContainer(container);
      this.notifyContainerViewers(container);
    });

    // Global Item Drop into shared 3D world
    this.onSafeMessage('item_drop', (client, payload: ItemDropPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (typeof payload.slotIndex !== 'number' || payload.slotIndex < 0 || payload.slotIndex >= 36) return;

      const inv = this.getOrInitInventoryArray(client.sessionId);
      const slot = inv[payload.slotIndex];
      if (!slot || slot.count <= 0) return;

      const dropCount = Math.max(1, Math.min(slot.count, Math.floor(payload.count ?? 1)));
      if (dropCount >= slot.count) {
        inv[payload.slotIndex] = null;
      } else {
        slot.count -= dropCount;
      }

      const invJson = JSON.stringify(inv);
      this.inventoryCache.set(client.sessionId, invJson);
      this.persistSinglePlayer(player, Date.now());
      this.sendInventorySync(client, client.sessionId, invJson, 'item_drop');

      const dx = typeof payload.dx === 'number' && Number.isFinite(payload.dx) ? payload.dx : -Math.sin(player.yaw);
      const dy = typeof payload.dy === 'number' && Number.isFinite(payload.dy) ? payload.dy : 0.25;
      const dz = typeof payload.dz === 'number' && Number.isFinite(payload.dz) ? payload.dz : -Math.cos(player.yaw);
      const len = Math.max(0.01, Math.hypot(dx, dy, dz));
      this.simulation.spawnItemDrop(
        slot.id,
        dropCount,
        player.x + (dx / len) * 1.1,
        player.y + 1.35,
        player.z + (dz / len) * 1.1,
        (dx / len) * 6.5,
        Math.max(2.2, (dy / len) * 5 + 2.5),
        (dz / len) * 6.5,
        slot.durability,
        slot.maxDurability
      );
    });

    // Mob spawning (Admin only in multiplayer)
    this.onSafeMessage('spawn_mob', (client, payload: MobSpawnPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Spawning entities/bosses is admin-only in Global World.' });
        return;
      }
      if (!VALID_MOB_TYPES.has(payload.type)) return;
      const sx = typeof payload.x === 'number' && Number.isFinite(payload.x) ? payload.x : player.x - Math.sin(player.yaw) * 6;
      const sz = typeof payload.z === 'number' && Number.isFinite(payload.z) ? payload.z : player.z - Math.cos(player.yaw) * 6;
      const sy = typeof payload.y === 'number' && Number.isFinite(payload.y) ? payload.y : player.y + 1;
      const mob = this.simulation.spawnMob(payload.type, sx, sy, sz, true);
      if (!mob) {
        client.send('error_notice', { message: 'Mob population cap reached.' });
        return;
      }
      if (payload.type === 'ender_dragon' || payload.type === 'wither' || payload.type === 'warden') {
        this.broadcastSystemNotice(`${player.nickname} summoned ${payload.type.replace('_', ' ').toUpperCase()}!`);
        if (payload.type === 'warden') {
          this.broadcastAdminWardens();
        }
      }
    });

    // Server-authoritative Mob Melee Attack
    this.onSafeMessage('mob_attack', (client, payload: MobAttackPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload || typeof payload.mobId !== 'string') return;
      if (!this.requireCompletedProfile(client, player)) return;
      const mob = this.state.mobs.get(payload.mobId);
      if (!mob) return;

      const clampedMobY = Math.max(mob.y, Math.min(mob.y + getMobHeight(mob.type), player.y + 1.4));
      const dist = Math.hypot(mob.x - player.x, clampedMobY - (player.y + 1.2), mob.z - player.z);
      if (dist > 6.5) return;

      const rate = this.antiGrief.checkPvpAttackRate(client.sessionId);
      if (!rate.ok) return;

      const isCrit = Boolean(payload.isCrit);
      const damage = this.antiGrief.computeWeaponDamage(player.heldItem, isCrit, false, false, false);
      const horiz = Math.max(0.01, Math.hypot(mob.x - player.x, mob.z - player.z));
      const res = this.simulation.damageMob(
        payload.mobId,
        damage,
        ((mob.x - player.x) / horiz) * 7,
        ((mob.z - player.z) / horiz) * 7,
        player
      );
      if (!res.hit) return;

      this.emitMobHitAndBossDefeat(payload.mobId, damage, res, client.sessionId, player);
    });

    // Server-authoritative Projectiles (Bow, Fire Staff, Ender Pearl)
    this.onSafeMessage('projectile_fire', (client, payload: ProjectileFirePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.checkProjectileRate(client.sessionId)) return;

      const { kind, ox, oy, oz, dx, dy, dz } = payload;
      if (![ox, oy, oz, dx, dy, dz].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
      if (Math.hypot(ox - player.x, oy - player.y, oz - player.z) > 4.5) return;

      const len = Math.max(0.001, Math.hypot(dx, dy, dz));
      const nx = dx / len;
      const ny = dy / len;
      const nz = dz / len;

      if (kind === 'arrow') {
        if (player.heldItem !== 'bow') return;
        const isCreative = player.gameMode === 'creative';
        if (!isCreative) {
          const bowSlotIdx = this.resolveOwnedItemSlot(client.sessionId, 'bow', payload.slotIndex, false);
          if (bowSlotIdx < 0) return;
          const arrowSlotIdx = this.resolveOwnedItemSlot(client.sessionId, 'arrow', undefined, true);
          if (arrowSlotIdx < 0) return;

          const inv = this.getOrInitInventoryArray(client.sessionId);
          const arrowSlot = inv[arrowSlotIdx];
          if (!arrowSlot || arrowSlot.id !== 'arrow' || arrowSlot.count <= 0) return;
          inv[arrowSlotIdx] = arrowSlot.count > 1 ? { ...arrowSlot, count: arrowSlot.count - 1 } : null;

          const bowSlot = inv[bowSlotIdx];
          if (!bowSlot || bowSlot.id !== 'bow' || bowSlot.count <= 0) return;
          const maxDur = bowSlot.maxDurability ?? ITEM_MAX_DURABILITY.bow;
          if (maxDur) {
            const nextDur = (bowSlot.durability ?? maxDur) - 1;
            inv[bowSlotIdx] = nextDur <= 0 ? null : { ...bowSlot, durability: nextDur, maxDurability: maxDur };
          }
          const invJson = JSON.stringify(inv);
          this.inventoryCache.set(client.sessionId, invJson);
          this.persistSinglePlayer(player, Date.now());
          this.sendInventorySync(client, client.sessionId, invJson, 'bow');
        }
        this.simulation.spawnProjectile('arrow', client.sessionId, true, ox, oy, oz, nx * 36, ny * 36 + 1.5, nz * 36, 9, 0);
      } else if (kind === 'player_fireball') {
        if (player.heldItem !== 'fire_staff') return;
        const isCreative = player.gameMode === 'creative';
        const staffSlotIdx = isCreative
          ? -1
          : this.resolveOwnedItemSlot(client.sessionId, 'fire_staff', payload.slotIndex, false);
        if (!isCreative && staffSlotIdx < 0) return;
        this.simulation.spawnProjectile('player_fireball', client.sessionId, true, ox, oy, oz, nx * 28, ny * 28, nz * 28, 12, 2);
        if (!isCreative) {
          this.consumeHeldDurability(client, player, 'fire_staff', 1, staffSlotIdx);
        }
      } else if (kind === 'ender_pearl') {
        if (player.heldItem !== 'ender_pearl') return;
        const isCreative = player.gameMode === 'creative';
        if (!isCreative) {
          const pearlSlotIdx = this.resolveOwnedItemSlot(client.sessionId, 'ender_pearl', payload.slotIndex, false);
          if (pearlSlotIdx < 0) return;
          const consumed = this.consumeInventoryItem(
            client,
            player,
            'ender_pearl',
            pearlSlotIdx,
            undefined,
            'ender_pearl'
          );
          if (!consumed) return;
        }
        this.simulation.spawnProjectile('ender_pearl', client.sessionId, true, ox, oy, oz, nx * 26, ny * 26 + 3, nz * 26, 0, 0);
      }
    });

    // Lightning Trident server-authoritative strike
    this.onSafeMessage('trident_strike', (client, payload: TridentStrikePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (player.heldItem !== 'lightning_trident') return;

      const isCreative = player.gameMode === 'creative';
      const tridentSlotIdx = isCreative
        ? -1
        : this.resolveOwnedItemSlot(client.sessionId, 'lightning_trident', payload.slotIndex, false);
      if (!isCreative && tridentSlotIdx < 0) return;

      if (!this.antiGrief.checkTridentRate(client.sessionId)) return;

      const { tx, ty, tz } = payload;
      if (![tx, ty, tz].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
      if (Math.hypot(tx - player.x, ty - player.y, tz - player.z) > 65) return;

      this.broadcast('lightning_fx', { tx, ty, tz, actorSessionId: client.sessionId });
      if (!isCreative) {
        this.consumeHeldDurability(client, player, 'lightning_trident', 1, tridentSlotIdx);
      }

      // Damage nearby mobs and emit hit/boss-defeat/XP events
      const mobIds = Array.from(this.state.mobs.keys());
      for (const mid of mobIds) {
        const mob = this.state.mobs.get(mid);
        if (!mob) continue;
        const clampedMobY = Math.max(mob.y, Math.min(mob.y + getMobHeight(mob.type), ty));
        if (Math.hypot(mob.x - tx, clampedMobY - ty, mob.z - tz) <= 6.5) {
          const res = this.simulation.damageMob(mid, 14, 0, 0, player);
          if (res.hit) {
            this.emitMobHitAndBossDefeat(mid, 14, res, client.sessionId, player);
          }
        }
      }

      // Damage nearby attackable survival/hardcore players (never admin-protected!)
      const now = Date.now();
      this.state.players.forEach((target, sid) => {
        if (sid === client.sessionId || target.isDead) return;
        if (target.gameMode === 'creative' || target.gameMode === 'spectator') return;
        if (this.isPlayerSpawnProtected(sid, now)) return;
        if (Math.hypot(target.x - tx, target.y - ty, target.z - tz) <= 4.5) {
          this.applyMobDamageToPlayer(target, 'lightning_trident', 8, 0, 0);
        }
      });
    });

    // Abilities & FX broadcast (Dash, Grapple, Overdrive, Eat)
    this.onSafeMessage('ability_use', (client, payload: AbilityUsePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const isCreative = player.gameMode === 'creative';
      let grappleSlotIdx = -1;
      let overdriveSlotIdx = -1;

      if (payload.kind === 'grapple') {
        if (player.heldItem !== 'grappling_hook') return;
        if (!isCreative) {
          grappleSlotIdx = this.resolveOwnedItemSlot(client.sessionId, 'grappling_hook', payload.slotIndex, false);
          if (grappleSlotIdx < 0) return;
        }
        const { tx, ty, tz } = payload;
        if (![tx, ty, tz].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
        if (Math.hypot((tx as number) - player.x, (ty as number) - player.y, (tz as number) - player.z) > 48) return;
      }

      if (payload.kind === 'overdrive') {
        if (player.heldItem !== 'nether_star') return;
        if (!isCreative) {
          overdriveSlotIdx = this.resolveOwnedItemSlot(client.sessionId, 'nether_star', payload.slotIndex, false);
          if (overdriveSlotIdx < 0) return;
        }
      }

      if (!this.antiGrief.checkAbilityRate(client.sessionId, payload.kind)) return;

      if (payload.kind === 'grapple' && !isCreative) {
        this.consumeHeldDurability(client, player, 'grappling_hook', 1, grappleSlotIdx);
      }

      let overdriveDurationMs: number | undefined;
      if (payload.kind === 'overdrive') {
        if (!isCreative) {
          const consumed = this.consumeInventoryItem(
            client,
            player,
            'nether_star',
            overdriveSlotIdx,
            undefined,
            'overdrive'
          );
          if (!consumed) return;
        }
        overdriveDurationMs = 15_000;
        const until = Date.now() + overdriveDurationMs;
        player.isOverdrive = true;
        player.health = Math.min(SERVER_CONFIG.pvp.maxHealth, player.health + 10);
        player.hunger = 20;
        this.overdriveUntilMap.set(client.sessionId, until);
        this.overdriveUntilByPlayerKey.set(player.playerKey, until);
        this.persistSinglePlayer(player, Date.now());
        const existingTimer = this.overdriveTimers.get(client.sessionId);
        existingTimer?.clear();
        const t = this.clock.setTimeout(() => {
          this.overdriveTimers.delete(client.sessionId);
          this.overdriveUntilMap.delete(client.sessionId);
          this.overdriveUntilByPlayerKey.delete(player.playerKey);
          const p = this.state.players.get(client.sessionId);
          if (p) p.isOverdrive = false;
        }, overdriveDurationMs);
        this.overdriveTimers.set(client.sessionId, t);
      }

      this.broadcast(
        'player_fx',
        {
          sessionId: client.sessionId,
          kind: payload.kind,
          x: player.x,
          y: player.y,
          z: player.z,
          tx: payload.tx,
          ty: payload.ty,
          tz: payload.tz,
          ...(payload.kind === 'overdrive'
            ? {
                health: player.health,
                hunger: player.hunger,
                durationMs: overdriveDurationMs,
              }
            : {}),
        },
        payload.kind === 'overdrive' ? undefined : { except: client }
      );
    });

    // Server-authoritative Mythic Boss Hunter Kit equip (preserves exact 9-slot kit)
    this.onSafeMessage('equip_mythic_kit', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead) return;
      if (!this.requireCompletedProfile(client, player)) return;
      const now = Date.now();
      const last = this.lastMythicKitAt.get(client.sessionId) ?? 0;
      if (now - last < 1500) return;
      this.lastMythicKitAt.set(client.sessionId, now);

      const inv = this.getOrInitInventoryArray(client.sessionId);
      inv[0] = { id: 'lightning_trident', count: 1, durability: ITEM_MAX_DURABILITY.lightning_trident, maxDurability: ITEM_MAX_DURABILITY.lightning_trident };
      inv[1] = { id: 'fire_staff', count: 1, durability: ITEM_MAX_DURABILITY.fire_staff, maxDurability: ITEM_MAX_DURABILITY.fire_staff };
      inv[2] = { id: 'grappling_hook', count: 1, durability: ITEM_MAX_DURABILITY.grappling_hook, maxDurability: ITEM_MAX_DURABILITY.grappling_hook };
      inv[3] = { id: 'diamond_sword', count: 1, durability: ITEM_MAX_DURABILITY.diamond_sword, maxDurability: ITEM_MAX_DURABILITY.diamond_sword };
      inv[4] = { id: 'diamond_pickaxe', count: 1, durability: ITEM_MAX_DURABILITY.diamond_pickaxe, maxDurability: ITEM_MAX_DURABILITY.diamond_pickaxe };
      inv[5] = { id: 'bow', count: 1, durability: ITEM_MAX_DURABILITY.bow, maxDurability: ITEM_MAX_DURABILITY.bow };
      inv[6] = { id: 'arrow', count: 64 };
      inv[7] = { id: 'golden_apple', count: 8 };
      inv[8] = { id: 'totem_of_undying', count: 1 };

      const invJson = JSON.stringify(inv);
      this.inventoryCache.set(client.sessionId, invJson);
      player.heldItem = inv[0].id;
      this.persistSinglePlayer(player, now, true);
      this.sendInventorySync(client, client.sessionId, invJson, 'mythic_kit');
    });

    // Shared Vehicles
    this.onSafeMessage('vehicle_spawn', (client, payload: VehicleSpawnPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !VALID_VEHICLES.has(payload.type)) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Spawning vehicles is admin-only in Global World.' });
        return;
      }
      if (this.state.vehicles.size >= 16) {
        client.send('error_notice', { message: 'Vehicle limit reached in Global World.' });
        return;
      }
      const id = `veh_${Date.now().toString(36)}_${this.vehicleCounter++}`;
      const vx = typeof payload.x === 'number' && Number.isFinite(payload.x) ? payload.x : player.x - Math.sin(player.yaw) * 4;
      const vz = typeof payload.z === 'number' && Number.isFinite(payload.z) ? payload.z : player.z - Math.cos(player.yaw) * 4;
      const vy =
        typeof payload.y === 'number' && Number.isFinite(payload.y)
          ? payload.y
          : this.terrain.findSafeSurfaceY(vx, vz, player.y, (bx, by, bz) =>
              this.worldStore.getModifiedBlock(bx, by, bz)
            );
      const v = new VehicleSchema();
      v.id = id;
      v.type = payload.type;
      v.x = vx;
      v.y = vy;
      v.z = vz;
      v.yaw = player.yaw;
      v.speed = 0;
      v.driverSessionId = '';
      this.state.vehicles.set(id, v);
      this.worldStore.saveVehicle({
        id,
        type: payload.type,
        x: v.x,
        y: v.y,
        z: v.z,
        yaw: v.yaw,
        updatedAt: Date.now(),
      });
    });

    this.onSafeMessage('vehicle_mount', (client, payload: VehicleMountPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead) return;
      if (!this.requireCompletedProfile(client, player)) return;

      // Check if player already driving any vehicle -> dismount
      let alreadyDriving: VehicleSchema | null = null;
      this.state.vehicles.forEach((v) => {
        if (v.driverSessionId === client.sessionId) alreadyDriving = v;
      });
      if (alreadyDriving) {
        const d = alreadyDriving as VehicleSchema;
        d.driverSessionId = '';
        d.speed = 0;
        this.worldStore.saveVehicle({
          id: d.id,
          type: d.type as VehicleType,
          x: d.x,
          y: d.y,
          z: d.z,
          yaw: d.yaw,
          updatedAt: Date.now(),
        });
        return;
      }

      // Mount specified or nearest available vehicle within 4.5m
      let candidate: VehicleSchema | null = null;
      if (payload?.vehicleId) {
        candidate = this.state.vehicles.get(payload.vehicleId) ?? null;
      } else {
        let bestDist = 4.5;
        this.state.vehicles.forEach((v) => {
          if (v.driverSessionId) return;
          const dist = Math.hypot(v.x - player.x, v.y - player.y, v.z - player.z);
          if (dist < bestDist) {
            bestDist = dist;
            candidate = v;
          }
        });
      }
      if (!candidate || candidate.driverSessionId) return;
      candidate.driverSessionId = client.sessionId;
    });

    this.onSafeMessage('vehicle_update', (client, payload: VehicleUpdatePayload) => {
      if (!payload || typeof payload.vehicleId !== 'string') return;
      const v = this.state.vehicles.get(payload.vehicleId);
      if (!v || v.driverSessionId !== client.sessionId) return;
      const driver = this.state.players.get(client.sessionId);
      if (!driver || !this.requireCompletedProfile(client, driver)) return;
      if (![payload.x, payload.y, payload.z, payload.yaw, payload.speed].every((n) => typeof n === 'number' && Number.isFinite(n))) {
        return;
      }
      if (
        Math.abs(payload.x) > 1_000_000 ||
        Math.abs(payload.z) > 1_000_000 ||
        payload.y < -32 ||
        payload.y > CHUNK_HEIGHT + 64
      ) {
        return;
      }
      const stepDist = Math.hypot(payload.x - v.x, payload.y - v.y, payload.z - v.z);
      if (stepDist > 12) {
        return;
      }
      v.x = payload.x;
      v.y = payload.y;
      v.z = payload.z;
      v.yaw = payload.yaw;
      v.speed = Math.max(-12, Math.min(24, payload.speed));

      const now = Date.now();
      const lastSaved = this.vehicleLastSavedAtMap.get(v.id) ?? 0;
      if (now - lastSaved >= 2500) {
        this.vehicleLastSavedAtMap.set(v.id, now);
        this.worldStore.saveVehicle({
          id: v.id,
          type: v.type as VehicleType,
          x: v.x,
          y: v.y,
          z: v.z,
          yaw: v.yaw,
          updatedAt: now,
        });
      }
    });

    // Global chat
    this.onSafeMessage('chat', (client, payload: ChatPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!this.requireCompletedProfile(client, player)) return;

      const sanitized = this.antiGrief.sanitizeChatMessage(payload?.text);
      if (!sanitized) {
        client.send('error_notice', { message: 'Chat message cannot be empty.' });
        return;
      }

      const rate = this.antiGrief.checkChatRate(client.sessionId, sanitized);
      if (!rate.ok) {
        client.send('error_notice', { message: rate.reason || 'Chat rate limit active.' });
        return;
      }

      const saved = this.worldStore.saveChatMessage(
        player.playerKey,
        player.nickname,
        player.role as PlayerRole,
        sanitized
      );

      const schemaMsg = new ChatMessageSchema();
      schemaMsg.id = saved.id;
      schemaMsg.senderName = saved.senderName;
      schemaMsg.role = saved.role;
      schemaMsg.message = saved.message;
      schemaMsg.createdAt = saved.createdAt;

      this.state.chatMessages.push(schemaMsg);
      while (this.state.chatMessages.length > SERVER_CONFIG.limits.chatHistoryLimit) {
        this.state.chatMessages.shift();
      }

      this.broadcast('chat_message', {
        id: saved.id,
        senderName: saved.senderName,
        role: saved.role,
        message: saved.message,
        createdAt: saved.createdAt,
        isSystem: false,
      });
    });

    // Server-authoritative PvP melee combat (ZERO spawn protection for admins)
    this.onSafeMessage('pvp_attack', (client, payload: PvpAttackPayload) => {
      if (!SERVER_CONFIG.pvp.enabled) return;
      const attacker = this.state.players.get(client.sessionId);
      if (!attacker || attacker.isDead) return;
      if (!this.requireCompletedProfile(client, attacker)) return;
      if (attacker.gameMode === 'spectator') return;

      const targetId = typeof payload?.targetSessionId === 'string' ? payload.targetSessionId.trim() : '';
      if (!targetId || targetId === client.sessionId) return;

      const target = this.state.players.get(targetId);
      if (!target || target.isDead) return;

      if (target.gameMode === 'creative' || target.gameMode === 'spectator') {
        client.send('error_notice', {
          message: `${target.nickname} is in ${target.gameMode} mode and cannot be attacked.`,
        });
        return;
      }

      const now = Date.now();
      if (target.role !== 'admin') {
        const targetProtectedUntil = this.spawnProtectedUntilMap.get(target.sessionId) ?? 0;
        if (now < targetProtectedUntil) {
          const remainSec = Math.max(1, Math.ceil((targetProtectedUntil - now) / 1000));
          client.send('error_notice', { message: `${target.nickname} has spawn protection (${remainSec}s).` });
          return;
        }
      }

      if ((this.spawnProtectedUntilMap.get(client.sessionId) ?? 0) > now) {
        this.clearSpawnProtection(client.sessionId, attacker);
      }

      const dx = target.x - attacker.x;
      const dy = target.y - attacker.y;
      const dz = target.z - attacker.z;
      const dist = Math.hypot(dx, dy, dz);
      if (!Number.isFinite(dist) || dist > SERVER_CONFIG.pvp.maxAttackRange) {
        return;
      }

      const rate = this.antiGrief.checkPvpAttackRate(client.sessionId, now);
      if (!rate.ok) return;

      const isCrit = Boolean(payload?.isCrit);
      const isTargetBlocking = Boolean(target.isBlocking && target.heldItem === 'shield');
      const damage = this.antiGrief.computeWeaponDamage(
        attacker.heldItem,
        isCrit,
        target.hasArmor,
        target.hasHelmet,
        isTargetBlocking
      );
      const weaponName = this.antiGrief.getWeaponDisplayName(attacker.heldItem);
      const rawNewHealth = Math.max(0, Math.round((target.health - damage) * 10) / 10);
      this.lastPvpHitAtMap.set(target.sessionId, now);
      const totemSaved = rawNewHealth <= 0 ? this.tryConsumeTotemSave(target, now) : false;
      const finalHealth = totemSaved ? target.health : rawNewHealth;
      if (!totemSaved) {
        target.health = finalHealth;
      }

      const horizDist = Math.hypot(dx, dz);
      const dirX = horizDist > 0.001 ? dx / horizDist : -Math.sin(attacker.yaw);
      const dirZ = horizDist > 0.001 ? dz / horizDist : -Math.cos(attacker.yaw);
      const kbStrength =
        SERVER_CONFIG.pvp.knockbackStrength * (isCrit ? 1.25 : 1.0) * (isTargetBlocking ? 0.45 : 1.0);

      const hitBroadcast: PvpHitBroadcast = {
        attackerSessionId: client.sessionId,
        attackerName: attacker.nickname,
        targetSessionId: target.sessionId,
        targetName: target.nickname,
        weaponId: attacker.heldItem || 'fists',
        weaponName,
        damage,
        newHealth: finalHealth,
        maxHealth: SERVER_CONFIG.pvp.maxHealth,
        isCrit,
        blocked: isTargetBlocking,
        knockbackX: Math.round(dirX * kbStrength * 100) / 100,
        knockbackZ: Math.round(dirZ * kbStrength * 100) / 100,
        timestamp: now,
        ...(totemSaved ? { totemSaved: true } : {}),
      };
      this.broadcast('pvp_hit', hitBroadcast);

      if (rawNewHealth <= 0 && !totemSaved) {
        this.handlePlayerKilled(target, client.sessionId, attacker.nickname, attacker.heldItem || 'fists', weaponName, attacker, now);
      } else if (!totemSaved) {
        this.persistSinglePlayer(target, now);
      }
    });

    // Server-authoritative PvP / global world respawn (Bed Respawn Point + Safe Fallback)
    this.onSafeMessage('pvp_respawn', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!player.isDead && player.health > 0) return;

      const now = Date.now();
      this.clearPlayerSleepAndSit(client.sessionId);
      const respawn = this.resolveSafeRespawnPoint(player.playerKey, client);
      player.isDead = false;
      player.health = SERVER_CONFIG.pvp.maxHealth;
      player.hunger = 20;
      player.oxygen = 20;
      player.x = respawn.x;
      player.y = respawn.y;
      player.z = respawn.z;
      player.yaw = 0;
      player.pitch = 0;
      this.lastPvpHitAtMap.delete(client.sessionId);

      const protectionMs = player.role === 'admin' ? 0 : SERVER_CONFIG.pvp.spawnProtectionMs;
      this.grantSpawnProtection(client.sessionId, player, protectionMs);
      this.persistSinglePlayer(player, now, true);

      const respawnBroadcast: PvpRespawnBroadcast = {
        sessionId: client.sessionId,
        nickname: player.nickname,
        health: player.health,
        maxHealth: SERVER_CONFIG.pvp.maxHealth,
        hunger: player.hunger,
        x: player.x,
        y: player.y,
        z: player.z,
        spawnProtectionMs: protectionMs,
        timestamp: now,
      };
      this.broadcast('pvp_respawn', respawnBroadcast);
    });

    // Synchronize legitimate PvE environmental damage/healing
    this.onSafeMessage('pve_health', (client, payload: PveHealthDeltaPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload || !player.profileCompleted) return;
      if (player.gameMode === 'creative' || player.gameMode === 'spectator') return;
      if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount) || payload.amount <= 0) return;

      const now = Date.now();
      const amount = Math.min(20, payload.amount);

      if (payload.kind === 'damage') {
        if (this.isPlayerSpawnProtected(client.sessionId, now)) {
          return;
        }
        const nextHp = Math.max(0, Math.round((player.health - amount) * 10) / 10);
        player.health = nextHp;
        if (nextHp <= 0) {
          if (!this.tryConsumeTotemSave(player, now)) {
            const causeName =
              typeof payload.cause === 'string' && payload.cause.trim()
                ? payload.cause.trim().slice(0, 32)
                : 'Environment';
            this.handlePlayerKilled(player, null, causeName, 'environment', causeName, undefined, now);
          }
        }
      } else if (payload.kind === 'heal') {
        // Totem saves and Nether Star Overdrive healing are strictly server-authoritative
        if (payload.cause === 'totem' || payload.cause === 'nether_star') {
          return;
        }
        const lastPvpHitAt = this.lastPvpHitAtMap.get(client.sessionId) ?? 0;
        if (
          now - lastPvpHitAt < SERVER_CONFIG.pvp.combatRegenLockMs &&
          payload.cause !== 'golden_apple'
        ) {
          return;
        }
        const cappedHeal =
          payload.cause === 'golden_apple' ? Math.min(16, amount) : Math.min(2, amount);
        player.health = Math.min(SERVER_CONFIG.pvp.maxHealth, player.health + cappedHeal);
      }
    });

    // Persist survival inventory, vitals, armor, xp/level, waypoints & advancements
    this.onSafeMessage('save_player_state', (client, payload: PlayerStateSavePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !player.profileCompleted) return;

      const now = Date.now();
      if (!player.isDead && typeof payload.health === 'number' && Number.isFinite(payload.health)) {
        const clamped = Math.max(0, Math.min(SERVER_CONFIG.pvp.maxHealth, payload.health));
        const lastPvpHitAt = this.lastPvpHitAtMap.get(client.sessionId) ?? 0;
        const inCombatLock = now - lastPvpHitAt < SERVER_CONFIG.pvp.combatRegenLockMs;
        if (clamped <= player.health) {
          if (clamped > 0 || player.health > 0) {
            player.health = clamped;
          }
        } else if (!inCombatLock && clamped - player.health <= 2) {
          player.health = clamped;
        }
      }
      if (typeof payload.hunger === 'number' && Number.isFinite(payload.hunger)) {
        player.hunger = Math.max(0, Math.min(20, payload.hunger));
      }
      if (typeof payload.oxygen === 'number' && Number.isFinite(payload.oxygen)) {
        player.oxygen = Math.max(0, Math.min(20, Math.round(payload.oxygen)));
      }
      if (typeof payload.armor === 'number' && Number.isFinite(payload.armor)) {
        player.armor = Math.max(0, Math.min(20, Math.round(payload.armor)));
      }
      if (typeof payload.level === 'number' || typeof payload.experience === 'number') {
        const nextLevel =
          typeof payload.level === 'number' && Number.isFinite(payload.level)
            ? Math.max(1, Math.min(999, Math.floor(payload.level)))
            : player.level;
        const nextExp =
          typeof payload.experience === 'number' && Number.isFinite(payload.experience)
            ? Math.max(0, Math.floor(payload.experience))
            : player.experience;
        const curTotalXp = GlobalWorldRoom.calcTotalXp(player.level, player.experience);
        const incomingTotalXp = GlobalWorldRoom.calcTotalXp(nextLevel, nextExp);
        // Never allow stale client state saves to downgrade server-awarded XP/levels
        if (incomingTotalXp > curTotalXp) {
          player.level = nextLevel;
          player.experience = nextExp;
          while (player.experience >= player.level * 50) {
            player.experience -= player.level * 50;
            player.level += 1;
          }
        }
      }
      let inventoryAccepted = typeof payload.inventoryJson !== 'string';
      if (typeof payload.inventoryJson === 'string' && payload.inventoryJson.length <= 32768) {
        try {
          const parsed = JSON.parse(payload.inventoryJson);
          if (Array.isArray(parsed) && parsed.length === 36) {
            this.inventoryCache.set(client.sessionId, payload.inventoryJson);
            inventoryAccepted = true;
          }
        } catch {
          // Ignore malformed JSON
        }
      }
      if (
        inventoryAccepted &&
        typeof payload.clientInvSeq === 'number' &&
        Number.isFinite(payload.clientInvSeq) &&
        payload.clientInvSeq >= 0
      ) {
        const seqVal = Math.floor(payload.clientInvSeq);
        const prevAck = this.lastAckedClientInvSeq.get(client.sessionId) ?? 0;
        if (seqVal > prevAck) {
          this.lastAckedClientInvSeq.set(client.sessionId, seqVal);
        }
        this.lastAckedClientInvSeqByPlayerKey.set(player.playerKey, seqVal);
      }
      if (typeof payload.waypointsJson === 'string' && payload.waypointsJson.length <= 32768) {
        this.waypointsCache.set(client.sessionId, payload.waypointsJson);
      }
      if (typeof payload.advancementsJson === 'string' && payload.advancementsJson.length <= 32768) {
        this.advancementsCache.set(client.sessionId, payload.advancementsJson);
      }
      this.persistSinglePlayer(player, now);
    });

    // Server-authoritative Farming: Till Dirt/Grass with Hoe
    this.onSafeMessage('farm_till', (client, payload: FarmTillPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (payload.y <= 1 || payload.y >= CHUNK_HEIGHT - 1) return;
      if (!this.antiGrief.checkFarmRate(client.sessionId)) return;

      const dist = Math.hypot(
        payload.x + 0.5 - player.x,
        payload.y + 0.5 - (player.y + 1.6),
        payload.z + 0.5 - player.z
      );
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.0) {
        return;
      }

      const targetBlock = this.simulation.getBlock(payload.x, payload.y, payload.z);
      const aboveBlock = this.simulation.getBlock(payload.x, payload.y + 1, payload.z);
      if ((targetBlock !== BlockType.GRASS && targetBlock !== BlockType.DIRT) || aboveBlock !== BlockType.AIR) {
        return;
      }

      const isCreative = player.gameMode === 'creative';
      const inv = this.getOrInitInventoryArray(client.sessionId);
      let resolvedSlotIdx = -1;
      if (
        typeof payload.slotIndex === 'number' &&
        Number.isInteger(payload.slotIndex) &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 36
      ) {
        const s = inv[payload.slotIndex];
        if (s && isHoeItem(s.id)) {
          resolvedSlotIdx = payload.slotIndex;
        }
      }
      if (resolvedSlotIdx === -1 && isHoeItem(player.heldItem)) {
        for (let i = 0; i < 9; i++) {
          if (inv[i]?.id === player.heldItem) {
            resolvedSlotIdx = i;
            break;
          }
        }
      }

      if (!isCreative && resolvedSlotIdx === -1) {
        return;
      }
      if (isCreative && resolvedSlotIdx === -1 && !isHoeItem(player.heldItem)) {
        return;
      }

      if (!isCreative && resolvedSlotIdx >= 0) {
        if (typeof payload.clientInvSeq === 'number' && Number.isFinite(payload.clientInvSeq) && payload.clientInvSeq >= 0) {
          const seqVal = Math.floor(payload.clientInvSeq);
          const prevAck = this.lastAckedClientInvSeq.get(client.sessionId) ?? 0;
          if (seqVal > prevAck) {
            this.lastAckedClientInvSeq.set(client.sessionId, seqVal);
          }
          this.lastAckedClientInvSeqByPlayerKey.set(player.playerKey, seqVal);
        }
        const toolSlot = inv[resolvedSlotIdx]!;
        const maxDur = toolSlot.maxDurability ?? ITEM_MAX_DURABILITY[toolSlot.id] ?? 60;
        const nextDur = (toolSlot.durability ?? maxDur) - 1;
        if (nextDur <= 0) {
          inv[resolvedSlotIdx] = null;
        } else {
          inv[resolvedSlotIdx] = { ...toolSlot, durability: nextDur, maxDurability: maxDur };
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'farm_till');
      }

      const hydrated = this.simulation.isFarmlandHydrated(payload.x, payload.y, payload.z, this.state.weather);
      const nextType = hydrated ? BlockType.FARMLAND_WET : BlockType.FARMLAND;
      this.commitAndBroadcastBlocks(client, player, [{ x: payload.x, y: payload.y, z: payload.z, type: nextType }], 'farming');
    });

    // Server-authoritative Farming: Plant Seeds/Carrots/Potatoes on Farmland
    this.onSafeMessage('farm_plant', (client, payload: FarmPlantPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (payload.y <= 1 || payload.y >= CHUNK_HEIGHT - 1) return;
      if (!this.antiGrief.checkFarmRate(client.sessionId)) return;

      const dist = Math.hypot(
        payload.x + 0.5 - player.x,
        payload.y + 0.5 - (player.y + 1.6),
        payload.z + 0.5 - player.z
      );
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.0) {
        return;
      }

      const belowBlock = this.simulation.getBlock(payload.x, payload.y - 1, payload.z);
      const targetBlock = this.simulation.getBlock(payload.x, payload.y, payload.z);
      if (!isFarmlandBlock(belowBlock) || targetBlock !== BlockType.AIR) {
        return;
      }

      const isCreative = player.gameMode === 'creative';
      const inv = this.getOrInitInventoryArray(client.sessionId);
      let resolvedSlotIdx = -1;
      if (
        typeof payload.slotIndex === 'number' &&
        Number.isInteger(payload.slotIndex) &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 36
      ) {
        const s = inv[payload.slotIndex];
        if (s && s.count > 0 && SEED_TO_CROP[s.id] !== undefined) {
          resolvedSlotIdx = payload.slotIndex;
        }
      }
      if (resolvedSlotIdx === -1) {
        const candidateSeed = typeof payload.seedItem === 'string' ? payload.seedItem : player.heldItem;
        if (SEED_TO_CROP[candidateSeed] !== undefined) {
          for (let i = 0; i < 9; i++) {
            const s = inv[i];
            if (s && s.count > 0 && s.id === candidateSeed) {
              resolvedSlotIdx = i;
              break;
            }
          }
        }
      }

      let seedId = resolvedSlotIdx >= 0 ? inv[resolvedSlotIdx]!.id : '';
      if (!seedId && isCreative) {
        const candidate = typeof payload.seedItem === 'string' && SEED_TO_CROP[payload.seedItem] !== undefined
          ? payload.seedItem
          : player.heldItem;
        if (SEED_TO_CROP[candidate] !== undefined) {
          seedId = candidate;
        }
      }

      const cropBlock = SEED_TO_CROP[seedId];
      if (cropBlock === undefined) return;

      if (!isCreative) {
        if (resolvedSlotIdx === -1) return;
        if (typeof payload.clientInvSeq === 'number' && Number.isFinite(payload.clientInvSeq) && payload.clientInvSeq >= 0) {
          const seqVal = Math.floor(payload.clientInvSeq);
          const prevAck = this.lastAckedClientInvSeq.get(client.sessionId) ?? 0;
          if (seqVal > prevAck) {
            this.lastAckedClientInvSeq.set(client.sessionId, seqVal);
          }
          this.lastAckedClientInvSeqByPlayerKey.set(player.playerKey, seqVal);
        }
        const slot = inv[resolvedSlotIdx]!;
        if (slot.count > 1) {
          inv[resolvedSlotIdx] = { ...slot, count: slot.count - 1 };
        } else {
          inv[resolvedSlotIdx] = null;
        }
        const invJson = JSON.stringify(inv);
        this.inventoryCache.set(client.sessionId, invJson);
        this.persistSinglePlayer(player, Date.now());
        this.sendInventorySync(client, client.sessionId, invJson, 'farm_plant');
      }

      this.commitAndBroadcastBlocks(client, player, [{ x: payload.x, y: payload.y, z: payload.z, type: cropBlock }], 'farming');
    });

    // Server-authoritative Farming: Harvest Mature or Immature Crops
    this.onSafeMessage('farm_harvest', (client, payload: FarmHarvestPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (!this.antiGrief.checkFarmRate(client.sessionId)) return;

      const dist = Math.hypot(
        payload.x + 0.5 - player.x,
        payload.y + 0.5 - (player.y + 1.6),
        payload.z + 0.5 - player.z
      );
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.0) {
        return;
      }

      this.handleAuthoritativeCropHarvest(client, player, payload.x, payload.y, payload.z);
    });

    // Server-authoritative Farming: Jump-Trampling Farmland back to Dirt
    this.onSafeMessage('farm_trample', (client, payload: FarmTramplePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || player.isSneaking || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (!this.antiGrief.checkFarmRate(client.sessionId)) return;

      const dist = Math.hypot(payload.x + 0.5 - player.x, payload.y + 1 - player.y, payload.z + 0.5 - player.z);
      if (dist > 3.8) return;

      const cur = this.simulation.getBlock(payload.x, payload.y, payload.z);
      if (!isFarmlandBlock(cur)) return;

      this.commitAndBroadcastBlocks(client, player, [{ x: payload.x, y: payload.y, z: payload.z, type: BlockType.DIRT }], 'farming');
    });

    // Server-authoritative Decoration, Door, Bed, Furniture, Painting & Shaped Block Placement
    this.onSafeMessage('decor_place', (client, payload: DecorPlacePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) {
        client.send('error_notice', { message: 'Invalid placement coordinates.' });
        return;
      }
      if (payload.y <= 0 || payload.y >= CHUNK_HEIGHT - 1) {
        client.send('error_notice', { message: 'Cannot place block at world height limit.' });
        return;
      }
      if (typeof payload.type !== 'number' || !VALID_BLOCK_TYPES.has(payload.type)) {
        client.send('error_notice', { message: 'Invalid block type.' });
        return;
      }
      if (!this.antiGrief.checkDecorRate(client.sessionId)) {
        client.send('error_notice', { message: 'Placement rate limit reached. Slow down briefly.' });
        return;
      }

      const dist = Math.hypot(
        payload.x + 0.5 - player.x,
        payload.y + 0.5 - (player.y + 1.6),
        payload.z + 0.5 - player.z
      );
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.0) {
        client.send('error_notice', { message: 'Block is out of reach.' });
        return;
      }

      const itemId = getBlockDropItemId(payload.type);
      if (!itemId) {
        client.send('error_notice', { message: 'This block cannot be placed directly.' });
        return;
      }

      const facing: CardinalFacing =
        payload.facing === 0 || payload.facing === 1 || payload.facing === 2 || payload.facing === 3
          ? payload.facing
          : 0;
      const existing = this.simulation.getBlock(payload.x, payload.y, payload.z);
      const existingMeta = this.worldStore.getDecorMeta(payload.x, payload.y, payload.z);

      // Case 1: Slab stacking into double slab
      if (isSlabBlock(payload.type) && existing === payload.type && existingMeta?.half !== 'double') {
        const consumed = this.consumeInventoryItem(client, player, itemId, payload.slotIndex, payload.clientInvSeq, 'decor_place');
        if (!consumed) return;
        const updatedMeta: DecorRecord = { x: payload.x, y: payload.y, z: payload.z, half: 'double' };
        this.worldStore.saveDecorMeta(updatedMeta);
        this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: payload.type, meta: { half: 'double' } });
        return;
      }

      // Case 2: Stacking 1..4 Candles of matching block type
      if (isCandleBlock(payload.type) && existing === payload.type) {
        const count = existingMeta?.candles ?? 1;
        if (count >= 4) return;
        const consumed = this.consumeInventoryItem(client, player, itemId, payload.slotIndex, payload.clientInvSeq, 'decor_place');
        if (!consumed) return;
        const nextMeta: DecorStateData = { ...existingMeta, candles: count + 1, lit: existingMeta?.lit !== false };
        this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
        this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: payload.type, meta: nextMeta });
        return;
      }

      if (existing !== BlockType.AIR && existing !== BlockType.WATER) {
        client.send('error_notice', { message: 'Target block space is already occupied.' });
        return;
      }

      const deltaVec = this.facingToDelta(facing);
      const toPlace: { x: number; y: number; z: number; type: BlockType; meta: DecorStateData }[] = [];

      if (isDoorBlock(payload.type)) {
        if (payload.y + 1 >= CHUNK_HEIGHT) {
          client.send('error_notice', { message: 'Door requires 2 blocks of vertical space.' });
          return;
        }
        const above = this.simulation.getBlock(payload.x, payload.y + 1, payload.z);
        if (above !== BlockType.AIR) {
          client.send('error_notice', { message: 'Door requires 2 blocks of vertical space.' });
          return;
        }
        const leftDelta = this.getLeftNeighborDelta(facing);
        const leftBlock = this.simulation.getBlock(payload.x + leftDelta.dx, payload.y, payload.z + leftDelta.dz);
        const leftMeta = this.worldStore.getDecorMeta(payload.x + leftDelta.dx, payload.y, payload.z + leftDelta.dz);
        const rightBlock = this.simulation.getBlock(payload.x - leftDelta.dx, payload.y, payload.z - leftDelta.dz);
        const rightMeta = this.worldStore.getDecorMeta(payload.x - leftDelta.dx, payload.y, payload.z - leftDelta.dz);
        let hinge: 'left' | 'right' = 'left';
        if (leftBlock === payload.type && leftMeta?.facing === facing && leftMeta?.hinge !== 'right') {
          hinge = 'right';
        } else if (rightBlock === payload.type && rightMeta?.facing === facing && rightMeta?.hinge === 'right') {
          hinge = 'left';
        }
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, open: false, part: 'lower', hinge },
        });
        toPlace.push({
          x: payload.x,
          y: payload.y + 1,
          z: payload.z,
          type: payload.type,
          meta: { facing, open: false, part: 'upper', hinge },
        });
      } else if (isBedBlock(payload.type)) {
        const hx = payload.x + deltaVec.dx;
        const hz = payload.z + deltaVec.dz;
        if (!this.antiGrief.validateCoordinates(hx, payload.y, hz)) return;
        const headExisting = this.simulation.getBlock(hx, payload.y, hz);
        if (headExisting !== BlockType.AIR && headExisting !== BlockType.WATER) {
          client.send('error_notice', { message: 'Not enough space for bed (requires 2 blocks).' });
          return;
        }
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, part: 'foot' },
        });
        toPlace.push({
          x: hx,
          y: payload.y,
          z: hz,
          type: payload.type,
          meta: { facing, part: 'head' },
        });
      } else if (isArmorStandBlock(payload.type)) {
        if (payload.y + 1 >= CHUNK_HEIGHT) return;
        const above = this.simulation.getBlock(payload.x, payload.y + 1, payload.z);
        if (above !== BlockType.AIR) {
          client.send('error_notice', { message: 'Armor stand requires 2 blocks of vertical space.' });
          return;
        }
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, part: 'lower', armor: [null, null, null, null] },
        });
        toPlace.push({
          x: payload.x,
          y: payload.y + 1,
          z: payload.z,
          type: payload.type,
          meta: { facing, part: 'upper' },
        });
      } else if (payload.type === BlockType.PAINTING) {
        const wallBlock = this.simulation.getBlock(payload.x + deltaVec.dx, payload.y, payload.z + deltaVec.dz);
        if (!this.terrain.isSolid(wallBlock)) {
          client.send('error_notice', { message: 'Paintings must be mounted on a solid wall.' });
          return;
        }
        const artIdx =
          typeof payload.artId === 'number' && Number.isInteger(payload.artId)
            ? ((payload.artId % PAINTING_ARTWORKS.length) + PAINTING_ARTWORKS.length) % PAINTING_ARTWORKS.length
            : Math.floor(Math.random() * PAINTING_ARTWORKS.length);
        let chosen = PAINTING_ARTWORKS[artIdx]!;
        // Verify space for multi-block painting along local +X and +Y; fall back to 1x1 if obstructed
        const rightSpan = this.getRightSpanDelta(facing);
        let fits = true;
        for (let wx = 0; wx < chosen.w && fits; wx++) {
          for (let hy = 0; hy < chosen.h && fits; hy++) {
            const cx = payload.x + rightSpan.dx * wx;
            const cy = payload.y + hy;
            const cz = payload.z + rightSpan.dz * wx;
            if (cy >= CHUNK_HEIGHT) {
              fits = false;
              break;
            }
            const wallBehind = this.simulation.getBlock(cx + deltaVec.dx, cy, cz + deltaVec.dz);
            const frontCell = this.simulation.getBlock(cx, cy, cz);
            if (!this.terrain.isSolid(wallBehind) || (frontCell !== BlockType.AIR && !(wx === 0 && hy === 0))) {
              fits = false;
            }
          }
        }
        if (!fits) {
          chosen = PAINTING_ARTWORKS[artIdx % 2]!;
        }
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: {
            facing,
            wallMounted: true,
            artId: chosen.artId,
            artW: chosen.w,
            artH: chosen.h,
          },
        });
      } else if (payload.type === BlockType.ITEM_FRAME) {
        const wallBlock = this.simulation.getBlock(payload.x + deltaVec.dx, payload.y, payload.z + deltaVec.dz);
        if (!this.terrain.isSolid(wallBlock)) {
          client.send('error_notice', { message: 'Item Frames must be placed against a solid wall.' });
          return;
        }
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, wallMounted: true, itemId: null, rotation: 0 },
        });
      } else if (isBannerBlock(payload.type)) {
        const wallMounted = Boolean(payload.wallMounted);
        if (wallMounted) {
          const wallBlock = this.simulation.getBlock(payload.x + deltaVec.dx, payload.y, payload.z + deltaVec.dz);
          if (!this.terrain.isSolid(wallBlock)) return;
        }
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, wallMounted },
        });
      } else if (isTrapdoorBlock(payload.type)) {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, half: payload.half === 'top' ? 'top' : 'bottom', open: false },
        });
      } else if (isFenceGateBlock(payload.type)) {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, open: false },
        });
      } else if (isSlabBlock(payload.type)) {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { half: payload.half === 'top' ? 'top' : 'bottom' },
        });
      } else if (isStairBlock(payload.type)) {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing, half: payload.half === 'top' ? 'top' : 'bottom' },
        });
      } else if (isLanternBlock(payload.type)) {
        const above = payload.y + 1 < CHUNK_HEIGHT ? this.simulation.getBlock(payload.x, payload.y + 1, payload.z) : BlockType.AIR;
        const canHang = this.terrain.isSolid(above) || above === BlockType.CHAIN;
        const below = payload.y > 0 ? this.simulation.getBlock(payload.x, payload.y - 1, payload.z) : BlockType.STONE;
        const hanging = canHang && (Boolean(payload.hanging) || !this.terrain.isSolid(below));
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { hanging },
        });
      } else if (isCandleBlock(payload.type)) {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { candles: 1, lit: true },
        });
      } else if (payload.type === BlockType.FLOWER_POT) {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { pottedItem: null },
        });
      } else {
        toPlace.push({
          x: payload.x,
          y: payload.y,
          z: payload.z,
          type: payload.type,
          meta: { facing },
        });
      }

      const consumed = this.consumeInventoryItem(client, player, itemId, payload.slotIndex, payload.clientInvSeq, 'decor_place');
      if (!consumed) return;

      for (const p of toPlace) {
        this.worldStore.saveDecorMeta({ x: p.x, y: p.y, z: p.z, ...p.meta });
        if (isCabinetBlock(p.type)) {
          const cKind: ContainerKind = p.type === BlockType.DECORATIVE_SHELF ? 'shelf' : 'cabinet';
          this.worldStore.saveContainer({
            x: p.x,
            y: p.y,
            z: p.z,
            kind: cKind,
            slots: new Array(cKind === 'shelf' ? 9 : 27).fill(null),
          });
        }
      }

      const deltas: BlockDelta[] = toPlace.map((p) => ({ x: p.x, y: p.y, z: p.z, type: p.type }));
      this.commitAndBroadcastBlocks(client, player, deltas, 'decor');
    });

    // Server-authoritative Decoration & Furniture Interactions
    this.onSafeMessage('decor_interact', (client, payload: DecorInteractPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;
      if (!this.antiGrief.checkDecorRate(client.sessionId)) return;

      const dist = Math.hypot(
        payload.x + 0.5 - player.x,
        payload.y + 0.5 - (player.y + 1.6),
        payload.z + 0.5 - player.z
      );
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.0) {
        return;
      }

      const blockType = this.simulation.getBlock(payload.x, payload.y, payload.z);
      const curMeta: DecorStateData = this.worldStore.getDecorMeta(payload.x, payload.y, payload.z) ?? {};

      // 1. Doors (+ linked double-door & vertical half)
      if (isDoorBlock(blockType)) {
        const nextOpen = !curMeta.open;
        const lowerY = curMeta.part === 'upper' ? payload.y - 1 : payload.y;
        const upperY = lowerY + 1;
        const updatedCoords: { x: number; y: number; z: number }[] = [];

        const toggleSingleDoorAt = (dx: number, dz: number, forceMatch?: { facing: CardinalFacing; requiredHinge: 'left' | 'right' }) => {
          const lb = this.simulation.getBlock(dx, lowerY, dz);
          if (lb !== blockType) return;
          const lm: DecorStateData = this.worldStore.getDecorMeta(dx, lowerY, dz) ?? {};
          const facing = (lm.facing ?? 0) as CardinalFacing;
          const hinge = lm.hinge === 'right' ? 'right' : 'left';
          if (forceMatch && (facing !== forceMatch.facing || hinge !== forceMatch.requiredHinge)) return;
          const nextLower: DecorRecord = { x: dx, y: lowerY, z: dz, ...lm, part: 'lower', open: nextOpen };
          this.worldStore.saveDecorMeta(nextLower);
          updatedCoords.push({ x: dx, y: lowerY, z: dz });
          if (upperY < CHUNK_HEIGHT && this.simulation.getBlock(dx, upperY, dz) === blockType) {
            const um: DecorStateData = this.worldStore.getDecorMeta(dx, upperY, dz) ?? {};
            const nextUpper: DecorRecord = { x: dx, y: upperY, z: dz, ...um, facing, hinge, part: 'upper', open: nextOpen };
            this.worldStore.saveDecorMeta(nextUpper);
            updatedCoords.push({ x: dx, y: upperY, z: dz });
          }
        };

        toggleSingleDoorAt(payload.x, payload.z);
        const doorFacing = (curMeta.facing ?? 0) as CardinalFacing;
        const hingeSide = curMeta.hinge === 'right' ? 'right' : 'left';
        const leftDir = this.getLeftNeighborDelta(doorFacing);
        if (hingeSide === 'right') {
          toggleSingleDoorAt(payload.x + leftDir.dx, payload.z + leftDir.dz, { facing: doorFacing, requiredHinge: 'left' });
        } else {
          toggleSingleDoorAt(payload.x - leftDir.dx, payload.z - leftDir.dz, { facing: doorFacing, requiredHinge: 'right' });
        }

        for (const c of updatedCoords) {
          const meta = this.worldStore.getDecorMeta(c.x, c.y, c.z);
          this.broadcast('decor_sync', { x: c.x, y: c.y, z: c.z, type: blockType, meta });
        }
        return;
      }

      // 2. Trapdoors & Fence Gates
      if (isTrapdoorBlock(blockType) || isFenceGateBlock(blockType)) {
        const nextMeta: DecorStateData = { ...curMeta, open: !curMeta.open };
        this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
        this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
        return;
      }

      // 3. Village Bell
      if (blockType === BlockType.BELL) {
        this.broadcast('bell_ring', { x: payload.x, y: payload.y, z: payload.z, actorSessionId: client.sessionId });
        return;
      }

      // 4. Candles (stack or toggle flame)
      if (isCandleBlock(blockType)) {
        const matchingItem = getBlockDropItemId(blockType);
        const heldSlot = this.resolveSlotItem(client.sessionId, player, payload.slotIndex);
        if (matchingItem && heldSlot.itemId === matchingItem && (curMeta.candles ?? 1) < 4) {
          const consumed = this.consumeInventoryItem(client, player, matchingItem, payload.slotIndex, payload.clientInvSeq, 'decor_interact');
          if (!consumed) return;
          const nextMeta: DecorStateData = { ...curMeta, candles: (curMeta.candles ?? 1) + 1, lit: curMeta.lit !== false };
          this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
        } else {
          const nextMeta: DecorStateData = { ...curMeta, candles: curMeta.candles ?? 1, lit: !(curMeta.lit !== false) };
          this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
        }
        return;
      }

      // 5. Flower Pot
      if (blockType === BlockType.FLOWER_POT) {
        if (curMeta.pottedItem) {
          const popped = curMeta.pottedItem;
          const nextMeta: DecorStateData = { ...curMeta, pottedItem: null };
          this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
          if (player.gameMode !== 'creative') {
            this.giveOrDropItem(client, player, popped, 1, payload.x + 0.5, payload.y + 0.5, payload.z + 0.5);
          }
          return;
        }
        const held = this.resolveSlotItem(client.sessionId, player, payload.slotIndex);
        if (held.itemId && POTTABLE_ITEMS.has(held.itemId)) {
          const consumed = this.consumeInventoryItem(client, player, held.itemId, payload.slotIndex, payload.clientInvSeq, 'decor_interact');
          if (!consumed) return;
          const nextMeta: DecorStateData = { ...curMeta, pottedItem: held.itemId };
          this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
        }
        return;
      }

      // 6. Item Frame (insert or rotate 0..7)
      if (blockType === BlockType.ITEM_FRAME) {
        if (curMeta.itemId) {
          const nextRot = ((curMeta.rotation ?? 0) + 1) % 8;
          const nextMeta: DecorStateData = { ...curMeta, rotation: nextRot };
          this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
          return;
        }
        const held = this.resolveSlotItem(client.sessionId, player, payload.slotIndex);
        if (held.itemId) {
          const consumed = this.consumeInventoryItem(client, player, held.itemId, payload.slotIndex, payload.clientInvSeq, 'decor_interact');
          if (!consumed) return;
          const nextMeta: DecorStateData = { ...curMeta, itemId: held.itemId, rotation: 0 };
          this.worldStore.saveDecorMeta({ x: payload.x, y: payload.y, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: payload.y, z: payload.z, type: blockType, meta: nextMeta });
        }
        return;
      }

      // 7. Armor Stand (equip/swap or remove armor)
      if (blockType === BlockType.ARMOR_STAND) {
        const anchorY = curMeta.part === 'upper' ? payload.y - 1 : payload.y;
        if (this.simulation.getBlock(payload.x, anchorY, payload.z) !== BlockType.ARMOR_STAND) return;
        const anchorMeta: DecorStateData = this.worldStore.getDecorMeta(payload.x, anchorY, payload.z) ?? { part: 'lower', facing: curMeta.facing ?? 0 };
        const armorArr: (string | null)[] = Array.isArray(anchorMeta.armor) ? [...anchorMeta.armor.slice(0, 4)] : [null, null, null, null];
        while (armorArr.length < 4) armorArr.push(null);

        const held = this.resolveSlotItem(client.sessionId, player, payload.slotIndex);
        const slotIdx = held.itemId ? getArmorSlotIndex(held.itemId) : -1;
        if (held.itemId && slotIdx >= 0) {
          const prevEquipped = armorArr[slotIdx] ?? null;
          const consumed = this.consumeInventoryItem(client, player, held.itemId, payload.slotIndex, payload.clientInvSeq, 'decor_interact');
          if (!consumed) return;
          armorArr[slotIdx] = held.itemId;
          const nextMeta: DecorStateData = { ...anchorMeta, part: 'lower', armor: armorArr };
          this.worldStore.saveDecorMeta({ x: payload.x, y: anchorY, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: anchorY, z: payload.z, type: BlockType.ARMOR_STAND, meta: nextMeta });
          if (prevEquipped && player.gameMode !== 'creative') {
            this.giveOrDropItem(client, player, prevEquipped, 1, payload.x + 0.5, anchorY + 0.8, payload.z + 0.5);
          }
          return;
        }

        // Empty hand: pop first equipped piece
        const popIdx = armorArr.findIndex((a) => Boolean(a));
        if (popIdx >= 0) {
          const popped = armorArr[popIdx]!;
          armorArr[popIdx] = null;
          const nextMeta: DecorStateData = { ...anchorMeta, part: 'lower', armor: armorArr };
          this.worldStore.saveDecorMeta({ x: payload.x, y: anchorY, z: payload.z, ...nextMeta });
          this.broadcast('decor_sync', { x: payload.x, y: anchorY, z: payload.z, type: BlockType.ARMOR_STAND, meta: nextMeta });
          if (player.gameMode !== 'creative') {
            this.giveOrDropItem(client, player, popped, 1, payload.x + 0.5, anchorY + 0.8, payload.z + 0.5);
          }
        }
      }
    });

    // Server-authoritative Bed Respawn Selection & Multiplayer Sleep Voting
    this.onSafeMessage('bed_sleep', (client, payload: BedSleepPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;

      const dist = Math.hypot(payload.x + 0.5 - player.x, payload.y + 0.5 - (player.y + 1.2), payload.z + 0.5 - player.z);
      if (player.role !== 'admin' && dist > 6.0) {
        client.send('error_notice', { message: 'You must move closer to the bed.' });
        return;
      }

      const bedBlock = this.simulation.getBlock(payload.x, payload.y, payload.z);
      if (!isBedBlock(bedBlock)) return;

      const meta = this.worldStore.getDecorMeta(payload.x, payload.y, payload.z);
      const facing = (meta?.facing ?? 0) as CardinalFacing;
      const d = this.facingToDelta(facing);
      const isHead = meta?.part === 'head';
      const headX = isHead ? payload.x : payload.x + d.dx;
      const headZ = isHead ? payload.z : payload.z + d.dz;
      const footX = isHead ? payload.x - d.dx : payload.x;
      const footZ = isHead ? payload.z - d.dz : payload.z;

      // Always set & persist respawn point on bed click
      const rp: RespawnPointData = {
        x: payload.x + 0.5,
        y: payload.y + 0.6,
        z: payload.z + 0.5,
        bedX: payload.x,
        bedY: payload.y,
        bedZ: payload.z,
      };
      this.respawnPointsCache.set(player.playerKey, rp);
      this.persistSinglePlayer(player, Date.now(), true);
      client.send('respawn_point_updated', rp);

      // Night/thunder check for sleeping
      const tod = this.state.timeOfDay;
      const canSleepNow = tod >= 0.78 || tod <= 0.22 || this.state.weather === 'thunder';
      if (!canSleepNow) {
        client.send('error_notice', { message: 'Respawn point set! You can only sleep at night or during a thunderstorm.' });
        return;
      }

      // Check duplicate sleep request or occupied bed (head or foot block)
      if (this.sleepingPlayers.has(client.sessionId)) return;
      for (const [otherSid, occ] of this.sleepingPlayers.entries()) {
        if (otherSid === client.sessionId) continue;
        if (
          occ.bedY === payload.y &&
          ((occ.bedX === headX && occ.bedZ === headZ) || (occ.bedX === footX && occ.bedZ === footZ))
        ) {
          client.send('error_notice', { message: 'This bed is already occupied!' });
          return;
        }
      }

      // Seat/clear sitting first
      this.sittingPlayers.delete(client.sessionId);
      player.isSitting = false;
      player.isSleeping = true;
      player.x = (headX + footX) * 0.5 + 0.5;
      player.y = payload.y + 0.56;
      player.z = (headZ + footZ) * 0.5 + 0.5;
      this.sleepingPlayers.set(client.sessionId, { bedX: payload.x, bedY: payload.y, bedZ: payload.z });

      const vote = this.computeSleepVoteState();
      this.broadcast('sleep_vote', vote);

      if (vote.sleepingCount >= vote.requiredCount) {
        this.state.timeOfDay = 0.25;
        this.worldStore.saveTimeOfDay(0.25, true);
        if (this.state.weather === 'thunder' || this.state.weather === 'rain') {
          this.state.weather = 'clear';
          this.worldStore.saveWeather('clear');
        }
        this.wakeAllSleepers('Good morning! Players slept through the night.');
      }
    });

    this.onSafeMessage('bed_leave', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (this.sleepingPlayers.delete(client.sessionId)) {
        player.isSleeping = false;
        this.broadcastSleepVoteState();
      }
    });

    // Server-authoritative Chair & Stool Sitting
    this.onSafeMessage('seat_sit', (client, payload: SeatSitPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.requireCompletedProfile(client, player)) return;
      if (!this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;

      const dist = Math.hypot(payload.x + 0.5 - player.x, payload.y + 0.5 - (player.y + 1.0), payload.z + 0.5 - player.z);
      if (player.role !== 'admin' && dist > 5.0) return;

      const blockAt = this.simulation.getBlock(payload.x, payload.y, payload.z);
      if (!isChairBlock(blockAt)) return;

      for (const [sid, s] of this.sittingPlayers.entries()) {
        if (sid !== client.sessionId && s.x === payload.x && s.y === payload.y && s.z === payload.z) {
          client.send('error_notice', { message: 'This seat is already occupied!' });
          return;
        }
      }

      if (this.sleepingPlayers.delete(client.sessionId)) {
        player.isSleeping = false;
        this.broadcastSleepVoteState();
      }
      this.sittingPlayers.set(client.sessionId, { x: payload.x, y: payload.y, z: payload.z });
      player.isSitting = true;
      player.x = payload.x + 0.5;
      player.y = payload.y + 0.52;
      player.z = payload.z + 0.5;
    });

    this.onSafeMessage('seat_leave', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (this.sittingPlayers.delete(client.sessionId)) {
        player.isSitting = false;
      }
    });

    // Admin-only Warden discovery (inspects BOTH live mobs and persisted world_mobs, zero distance filter)
    this.onSafeMessage('admin_list_wardens', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Warden Tracker is restricted to administrators.' });
        return;
      }
      client.send('admin_wardens', { wardens: this.simulation.getAllWardensForAdmin() });
    });

    // Admin-only targeted single Warden removal (strictly 1 exact ID, never mass deletion)
    this.onSafeMessage<AdminRemoveMobPayload>('admin_remove_mob', (client, payload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (player.role !== 'admin') {
        client.send('error_notice', { message: 'Removing Wardens is restricted to administrators.' });
        return;
      }
      const rawId = typeof payload?.mobId === 'string' ? payload.mobId.trim() : '';
      if (!rawId || rawId.length > 128) {
        client.send('error_notice', { message: 'Invalid Warden ID.' });
        return;
      }
      const res = this.simulation.removeMobById(rawId, 'warden');
      if (!res.removed || !res.mob) {
        client.send('error_notice', { message: res.reason || 'Failed to remove Warden.' });
        return;
      }
      const coords = `(${res.mob.x.toFixed(1)}, ${res.mob.y.toFixed(1)}, ${res.mob.z.toFixed(1)})`;
      this.worldStore.logAudit(
        player.playerKey,
        player.nickname,
        'admin_remove_warden',
        `Removed Warden id=${res.mob.id} at ${coords} hp=${res.mob.health}/${res.mob.maxHealth}`
      );
      this.broadcastSystemNotice(`Admin ${player.nickname} removed Warden ${res.mob.id} at ${coords}.`);
      this.broadcastAdminWardens();
    });
  }

  private facingToDelta(facing: CardinalFacing): { dx: number; dz: number } {
    switch (facing) {
      case 0:
        return { dx: 0, dz: -1 };
      case 1:
        return { dx: 1, dz: 0 };
      case 2:
        return { dx: 0, dz: 1 };
      default:
        return { dx: -1, dz: 0 };
    }
  }

  private getLeftNeighborDelta(facing: CardinalFacing): { dx: number; dz: number } {
    switch (facing) {
      case 0:
        return { dx: -1, dz: 0 };
      case 1:
        return { dx: 0, dz: -1 };
      case 2:
        return { dx: 1, dz: 0 };
      default:
        return { dx: 0, dz: 1 };
    }
  }

  private getRightSpanDelta(facing: CardinalFacing): { dx: number; dz: number } {
    switch (facing) {
      case 0:
        return { dx: 1, dz: 0 };
      case 1:
        return { dx: 0, dz: 1 };
      case 2:
        return { dx: -1, dz: 0 };
      default:
        return { dx: 0, dz: -1 };
    }
  }

  private getContainerKindFromBlock(blockType: BlockType): ContainerKind | null {
    if (blockType === BlockType.CHEST) return 'chest';
    if (blockType === BlockType.FURNACE) return 'furnace';
    if (blockType === BlockType.OAK_CABINET || blockType === BlockType.SPRUCE_CABINET) return 'cabinet';
    if (blockType === BlockType.DECORATIVE_SHELF) return 'shelf';
    return null;
  }

  private resolveSlotItem(
    sessionId: string,
    player: PlayerSchema,
    slotIndex?: number
  ): { itemId: string | null; slotIdx: number } {
    const inv = this.getOrInitInventoryArray(sessionId);
    if (typeof slotIndex === 'number' && Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < 36) {
      const s = inv[slotIndex];
      if (s && s.count > 0) return { itemId: s.id, slotIdx: slotIndex };
    }
    if (player.heldItem) {
      for (let i = 0; i < 9; i++) {
        const s = inv[i];
        if (s && s.count > 0 && s.id === player.heldItem) return { itemId: s.id, slotIdx: i };
      }
      if (player.gameMode === 'creative') {
        return { itemId: player.heldItem, slotIdx: -1 };
      }
    }
    return { itemId: null, slotIdx: -1 };
  }

  private consumeInventoryItem(
    client: Client,
    player: PlayerSchema,
    expectedItemId: string,
    slotIndex?: number,
    clientInvSeq?: number,
    reason = 'decor'
  ): boolean {
    if (player.gameMode === 'creative') return true;
    const inv = this.getOrInitInventoryArray(client.sessionId);
    let idx = -1;
    if (typeof slotIndex === 'number' && Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < 36) {
      const s = inv[slotIndex];
      if (s && s.id === expectedItemId && s.count > 0) idx = slotIndex;
    }
    if (idx === -1) {
      for (let i = 0; i < 9; i++) {
        if (inv[i]?.id === expectedItemId && inv[i]!.count > 0) {
          idx = i;
          break;
        }
      }
    }
    if (idx === -1) {
      for (let i = 9; i < 36; i++) {
        if (inv[i]?.id === expectedItemId && inv[i]!.count > 0) {
          idx = i;
          break;
        }
      }
    }
    if (idx === -1) return false;

    if (typeof clientInvSeq === 'number' && Number.isFinite(clientInvSeq) && clientInvSeq >= 0) {
      const seqVal = Math.floor(clientInvSeq);
      const prevAck = this.lastAckedClientInvSeq.get(client.sessionId) ?? 0;
      if (seqVal > prevAck) this.lastAckedClientInvSeq.set(client.sessionId, seqVal);
      this.lastAckedClientInvSeqByPlayerKey.set(player.playerKey, seqVal);
    }

    const slot = inv[idx]!;
    inv[idx] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
    const invJson = JSON.stringify(inv);
    this.inventoryCache.set(client.sessionId, invJson);
    this.persistSinglePlayer(player, Date.now());
    this.sendInventorySync(client, client.sessionId, invJson, reason);
    return true;
  }

  private giveOrDropItem(
    client: Client,
    player: PlayerSchema,
    itemId: string,
    count: number,
    dropX: number,
    dropY: number,
    dropZ: number
  ): void {
    const inv = this.getOrInitInventoryArray(client.sessionId);
    const added = addItemToSlots(inv, itemId, count);
    if (added > 0) {
      const invJson = JSON.stringify(inv);
      this.inventoryCache.set(client.sessionId, invJson);
      this.persistSinglePlayer(player, Date.now());
      this.sendInventorySync(client, client.sessionId, invJson, 'decor_return');
    }
    const leftover = count - added;
    if (leftover > 0) {
      this.simulation.spawnItemDrop(itemId, leftover, dropX, dropY, dropZ, 0, 3.2, 0);
    }
  }

  private computeSleepVoteState(): SleepVoteState {
    let onlineCount = 0;
    this.state.players.forEach((p) => {
      if (p.gameMode !== 'spectator') onlineCount++;
    });
    const sleepers: string[] = [];
    for (const sid of Array.from(this.sleepingPlayers.keys())) {
      const p = this.state.players.get(sid);
      if (p && p.gameMode !== 'spectator' && !p.isDead) {
        sleepers.push(p.nickname);
      } else {
        this.sleepingPlayers.delete(sid);
      }
    }
    const percentage = SERVER_CONFIG.limits.sleepSkipPercentage;
    const requiredCount = onlineCount > 0 ? Math.max(1, Math.ceil((onlineCount * percentage) / 100)) : 1;
    return {
      sleepingCount: sleepers.length,
      onlineCount,
      requiredCount,
      percentage,
      sleepers,
    };
  }

  private broadcastSleepVoteState(): void {
    this.broadcast('sleep_vote', this.computeSleepVoteState());
  }

  private wakeAllSleepers(notice?: string): void {
    for (const sid of Array.from(this.sleepingPlayers.keys())) {
      const p = this.state.players.get(sid);
      if (p) p.isSleeping = false;
    }
    this.sleepingPlayers.clear();
    this.broadcastSleepVoteState();
    if (notice) {
      this.broadcastSystemNotice(notice);
    }
  }

  private clearPlayerSleepAndSit(sessionId: string): void {
    const p = this.state.players.get(sessionId);
    if (p) {
      p.isSleeping = false;
      p.isSitting = false;
    }
    const wasSleeping = this.sleepingPlayers.delete(sessionId);
    this.sittingPlayers.delete(sessionId);
    if (wasSleeping) {
      this.broadcastSleepVoteState();
    }
  }

  private resolveSafeRespawnPoint(playerKey: string, client?: Client): { x: number; y: number; z: number } {
    const rp = this.respawnPointsCache.get(playerKey);
    if (rp && isBedBlock(this.simulation.getBlock(rp.bedX, rp.bedY, rp.bedZ))) {
      const offsets: [number, number, number][] = [
        [0, 1, 0],
        [1, 0, 0],
        [-1, 0, 0],
        [0, 0, 1],
        [0, 0, -1],
        [1, 0, 1],
        [-1, 0, -1],
      ];
      for (const [ox, oy, oz] of offsets) {
        const cx = rp.bedX + ox;
        const cy = rp.bedY + oy;
        const cz = rp.bedZ + oz;
        const feet = this.simulation.getBlock(cx, cy, cz);
        const head = this.simulation.getBlock(cx, cy + 1, cz);
        const below = this.simulation.getBlock(cx, cy - 1, cz);
        if (!this.terrain.isSolid(feet) && !this.terrain.isSolid(head) && below !== BlockType.LAVA && (this.terrain.isSolid(below) || oy === 1)) {
          return { x: cx + 0.5, y: cy + 0.1, z: cz + 0.5 };
        }
      }
    }

    if (rp) {
      this.respawnPointsCache.set(playerKey, null);
      client?.send('respawn_point_updated', null);
      client?.send('error_notice', { message: 'Your home bed was missing or obstructed; respawning at world spawn.' });
    }

    const globalSpawn = this.worldStore.getGlobalSpawn();
    const sx = globalSpawn.x;
    const sz = globalSpawn.z;
    const sy = this.terrain.findSafeSurfaceY(sx, sz, globalSpawn.y, (bx, by, bz) =>
      this.worldStore.getModifiedBlock(bx, by, bz)
    );
    return { x: sx, y: sy, z: sz };
  }

  private attachDecorMetaToChanges(changes: BlockDelta[]): (BlockDelta & { meta?: DecorStateData | null })[] {
    return changes.map((c) => {
      if (c.type === BlockType.AIR) {
        return { ...c, meta: null };
      }
      const meta = this.worldStore.getDecorMeta(c.x, c.y, c.z);
      if (!meta) return c;
      const { x: _x, y: _y, z: _z, ...rest } = meta;
      return { ...c, meta: rest };
    });
  }

  private prepareDecorChangesAndCascades(
    changes: BlockDelta[],
    _actorKey: string,
    source: string,
    actorPlayer?: PlayerSchema
  ): { finalChanges: BlockDelta[] } {
    const out: BlockDelta[] = [...changes];
    const seen = new Set<string>(changes.map((c) => `${c.x},${c.y},${c.z}`));
    const isSurvivalBreak = Boolean(actorPlayer && actorPlayer.gameMode !== 'creative' && source !== 'worldedit');

    const pushCascadeAir = (bx: number, by: number, bz: number) => {
      const k = `${bx},${by},${bz}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ x: bx, y: by, z: bz, type: BlockType.AIR });
    };

    for (let i = 0; i < out.length; i++) {
      const c = out[i];
      const prev = this.simulation.getBlock(c.x, c.y, c.z);
      if (prev === c.type || c.type !== BlockType.AIR) {
        if (prev !== c.type && c.type !== BlockType.AIR && source !== 'decor') {
          if (isSlabBlock(c.type)) {
            const existingMeta = this.worldStore.getDecorMeta(c.x, c.y, c.z);
            if (!existingMeta?.half) {
              this.worldStore.saveDecorMeta({ x: c.x, y: c.y, z: c.z, half: 'bottom' });
            }
          } else if (isStairBlock(c.type)) {
            const existingMeta = this.worldStore.getDecorMeta(c.x, c.y, c.z);
            if (existingMeta?.facing === undefined || !existingMeta?.half) {
              this.worldStore.saveDecorMeta({
                x: c.x,
                y: c.y,
                z: c.z,
                facing: existingMeta?.facing ?? 0,
                half: existingMeta?.half ?? 'bottom',
              });
            }
          } else if (isTrapdoorBlock(c.type)) {
            const existingMeta = this.worldStore.getDecorMeta(c.x, c.y, c.z);
            if (existingMeta?.facing === undefined || !existingMeta?.half) {
              this.worldStore.saveDecorMeta({
                x: c.x,
                y: c.y,
                z: c.z,
                facing: existingMeta?.facing ?? 0,
                half: existingMeta?.half ?? 'bottom',
                open: existingMeta?.open ?? false,
              });
            }
          } else if (isFenceGateBlock(c.type)) {
            const existingMeta = this.worldStore.getDecorMeta(c.x, c.y, c.z);
            if (existingMeta?.facing === undefined) {
              this.worldStore.saveDecorMeta({
                x: c.x,
                y: c.y,
                z: c.z,
                facing: 0,
                open: false,
              });
            }
          } else {
            this.worldStore.deleteDecorMeta(c.x, c.y, c.z);
          }
        }
        continue;
      }

      const meta = this.worldStore.getDecorMeta(c.x, c.y, c.z);

      // Door 2-block partner cleanup
      if (isDoorBlock(prev)) {
        if (meta?.part === 'upper' && c.y > 1 && this.simulation.getBlock(c.x, c.y - 1, c.z) === prev) {
          pushCascadeAir(c.x, c.y - 1, c.z);
        } else if (meta?.part !== 'upper' && c.y + 1 < CHUNK_HEIGHT && this.simulation.getBlock(c.x, c.y + 1, c.z) === prev) {
          pushCascadeAir(c.x, c.y + 1, c.z);
        }
      }

      // Bed 2-block partner cleanup + wake sleeping players on destroyed bed
      if (isBedBlock(prev)) {
        const facing = (meta?.facing ?? 0) as CardinalFacing;
        const d = this.facingToDelta(facing);
        const px = meta?.part === 'head' ? c.x - d.dx : c.x + d.dx;
        const pz = meta?.part === 'head' ? c.z - d.dz : c.z + d.dz;
        if (this.simulation.getBlock(px, c.y, pz) === prev) {
          pushCascadeAir(px, c.y, pz);
        }
        let wokeAny = false;
        for (const [sid, occ] of Array.from(this.sleepingPlayers.entries())) {
          if ((occ.bedX === c.x && occ.bedY === c.y && occ.bedZ === c.z) || (occ.bedX === px && occ.bedY === c.y && occ.bedZ === pz)) {
            this.sleepingPlayers.delete(sid);
            const sp = this.state.players.get(sid);
            if (sp) sp.isSleeping = false;
            wokeAny = true;
          }
        }
        if (wokeAny) this.broadcastSleepVoteState();
      }

      // Clear any sitting player when chair broken
      if (isChairBlock(prev)) {
        for (const [sid, seat] of Array.from(this.sittingPlayers.entries())) {
          if (seat.x === c.x && seat.y === c.y && seat.z === c.z) {
            this.sittingPlayers.delete(sid);
            const sp = this.state.players.get(sid);
            if (sp) sp.isSitting = false;
          }
        }
      }

      // Armor Stand 2-block cleanup + drop equipped armor
      if (isArmorStandBlock(prev)) {
        if (meta?.part === 'upper' && c.y > 1 && this.simulation.getBlock(c.x, c.y - 1, c.z) === BlockType.ARMOR_STAND) {
          pushCascadeAir(c.x, c.y - 1, c.z);
        } else if (meta?.part !== 'upper' && c.y + 1 < CHUNK_HEIGHT && this.simulation.getBlock(c.x, c.y + 1, c.z) === BlockType.ARMOR_STAND) {
          pushCascadeAir(c.x, c.y + 1, c.z);
        }
        if (meta?.armor && Array.isArray(meta.armor)) {
          for (const armItem of meta.armor) {
            if (armItem) {
              this.simulation.spawnItemDrop(armItem, 1, c.x + 0.5, c.y + 0.7, c.z + 0.5, (Math.random() - 0.5) * 1.5, 3.6, (Math.random() - 0.5) * 1.5);
            }
          }
        }
      }

      // Flower Pot / Item Frame / Extra Candles stored drops
      if (prev === BlockType.FLOWER_POT && meta?.pottedItem) {
        this.simulation.spawnItemDrop(meta.pottedItem, 1, c.x + 0.5, c.y + 0.45, c.z + 0.5, 0, 3.2, 0);
      }
      if (prev === BlockType.ITEM_FRAME && meta?.itemId) {
        this.simulation.spawnItemDrop(meta.itemId, 1, c.x + 0.5, c.y + 0.45, c.z + 0.5, 0, 3.2, 0);
      }
      if (isSurvivalBreak && isCandleBlock(prev) && (meta?.candles ?? 1) > 1) {
        const dropId = getBlockDropItemId(prev);
        if (dropId) {
          this.simulation.spawnItemDrop(dropId, (meta!.candles ?? 1) - 1, c.x + 0.5, c.y + 0.4, c.z + 0.5, 0, 2.8, 0);
        }
      }

      // Detach wall-mounted decor (Paintings, Item Frames, Wall Banners) when backing solid block is broken
      const neighbors: [number, number, number, CardinalFacing][] = [
        [c.x, c.y, c.z + 1, 0], // block south of broken wall has wall at -Z (facing 0)
        [c.x - 1, c.y, c.z, 1], // block west of broken wall has wall at +X (facing 1)
        [c.x, c.y, c.z - 1, 2], // block north of broken wall has wall at +Z (facing 2)
        [c.x + 1, c.y, c.z, 3], // block east of broken wall has wall at -X (facing 3)
      ];
      for (const [nx, ny, nz, reqFacing] of neighbors) {
        const nb = this.simulation.getBlock(nx, ny, nz);
        if (isWallAttachableDecor(nb) || isBannerBlock(nb)) {
          const nm = this.worldStore.getDecorMeta(nx, ny, nz);
          if ((isWallAttachableDecor(nb) || nm?.wallMounted) && (nm?.facing ?? 0) === reqFacing) {
            pushCascadeAir(nx, ny, nz);
            const dropId = getBlockDropItemId(nb);
            if (dropId) {
              this.simulation.spawnItemDrop(dropId, 1, nx + 0.5, ny + 0.5, nz + 0.5, 0, 3.0, 0);
            }
          }
        }
      }

      this.worldStore.deleteDecorMeta(c.x, c.y, c.z);
    }

    return { finalChanges: out };
  }

  private handleAuthoritativeCropHarvest(
    client: Client,
    player: PlayerSchema,
    x: number,
    y: number,
    z: number
  ): void {
    const cur = this.simulation.getBlock(x, y, z);
    if (!isCropBlock(cur)) return;

    this.commitAndBroadcastBlocks(client, player, [{ x, y, z, type: BlockType.AIR }], 'farming');
    if (player.gameMode !== 'creative') {
      this.simulation.spawnCropDropsAt(cur, x, y, z);
    }
  }

  private collectReplacedCrops(
    changes: BlockDelta[],
    source: string
  ): { x: number; y: number; z: number; cropType: BlockType }[] {
    if (source === 'farming') return [];
    const crops: { x: number; y: number; z: number; cropType: BlockType }[] = [];
    for (const c of changes) {
      const prev = this.simulation.getBlock(c.x, c.y, c.z);
      if (isCropBlock(prev) && c.type !== prev) {
        crops.push({ x: c.x, y: c.y, z: c.z, cropType: prev });
      }
    }
    return crops;
  }

  private handleFarmingBlockCascades(
    changes: BlockDelta[],
    actorKey: string,
    replacedCrops: { x: number; y: number; z: number; cropType: BlockType }[] = []
  ): void {
    const { cascadeDeltas, cropPops } = this.simulation.onBlocksChangedForFarming(changes);
    if (cascadeDeltas.length > 0) {
      const seq = ++this.nextBlockSeq;
      this.worldStore.saveBlockBatch(cascadeDeltas, actorKey);
      this.broadcast('block_batch', {
        changes: cascadeDeltas,
        source: 'farming',
        seq,
      });
    }
    for (const pop of cropPops) {
      this.simulation.spawnCropDropsAt(pop.cropType, pop.x, pop.y, pop.z);
    }
    for (const rc of replacedCrops) {
      this.simulation.spawnCropDropsAt(rc.cropType, rc.x, rc.y, rc.z);
    }
  }

  private handlePlayerKilled(
    target: PlayerSchema,
    killerSessionId: string | null,
    killerName: string,
    weaponId: string,
    weaponName: string,
    attacker: PlayerSchema | undefined,
    now: number
  ): void {
    this.clearPlayerSleepAndSit(target.sessionId);
    const odTimer = this.overdriveTimers.get(target.sessionId);
    if (odTimer) {
      odTimer.clear();
      this.overdriveTimers.delete(target.sessionId);
    }
    this.overdriveUntilMap.delete(target.sessionId);
    this.overdriveUntilByPlayerKey.delete(target.playerKey);
    target.isOverdrive = false;
    target.health = 0;
    target.isDead = true;
    target.deaths += 1;
    if (attacker) attacker.kills += 1;
    this.releaseDriverVehicles(target.sessionId);
    this.clearSpawnProtection(target.sessionId, target);
    this.persistSinglePlayer(target, now, true);
    if (attacker) this.persistSinglePlayer(attacker, now, true);

    const deathBroadcast: PvpDeathBroadcast = {
      victimSessionId: target.sessionId,
      victimName: target.nickname,
      killerSessionId,
      killerName,
      killerKills: attacker?.kills ?? 0,
      victimDeaths: target.deaths,
      weaponId,
      weaponName,
      timestamp: now,
    };
    this.broadcast('pvp_death', deathBroadcast);
    if (attacker) {
      this.broadcastSystemNotice(`${attacker.nickname} eliminated ${target.nickname} with ${weaponName}!`);
    } else {
      this.broadcastSystemNotice(`${target.nickname} died (${killerName}).`);
    }
  }

  private applyMobDamageToPlayer(
    target: PlayerSchema,
    sourceName: string,
    rawDamage: number,
    kbX: number,
    kbZ: number
  ): void {
    if (target.isDead || target.gameMode === 'creative' || target.gameMode === 'spectator') return;
    const now = Date.now();
    if (this.isPlayerSpawnProtected(target.sessionId, now)) return;

    const isBlocking = Boolean(target.isBlocking && target.heldItem === 'shield');
    let armorMul = 1.0;
    if (target.hasArmor) armorMul -= 0.2;
    if (target.hasHelmet) armorMul -= 0.1;
    let damage = Math.max(1, Math.round(rawDamage * armorMul * (isBlocking ? 0.35 : 1.0)));

    const rawNewHealth = Math.max(0, Math.round((target.health - damage) * 10) / 10);
    const totemSaved = rawNewHealth <= 0 ? this.tryConsumeTotemSave(target, now) : false;
    const finalHealth = totemSaved ? target.health : rawNewHealth;
    if (!totemSaved) {
      target.health = finalHealth;
    }

    const cleanName = sourceName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    this.broadcast('pvp_hit', {
      attackerSessionId: '',
      attackerName: cleanName,
      targetSessionId: target.sessionId,
      targetName: target.nickname,
      weaponId: sourceName,
      weaponName: cleanName,
      damage,
      newHealth: finalHealth,
      maxHealth: SERVER_CONFIG.pvp.maxHealth,
      isCrit: false,
      blocked: isBlocking,
      knockbackX: Math.round(kbX * 100) / 100,
      knockbackZ: Math.round(kbZ * 100) / 100,
      timestamp: now,
      ...(totemSaved ? { totemSaved: true } : {}),
    } satisfies PvpHitBroadcast);

    if (rawNewHealth <= 0 && !totemSaved) {
      this.handlePlayerKilled(target, null, cleanName, sourceName, cleanName, undefined, now);
    } else if (!totemSaved) {
      this.persistSinglePlayer(target, now);
    }
  }

  private isPlayerSpawnProtected(sessionId: string, now: number = Date.now()): boolean {
    const player = this.state.players.get(sessionId);
    if (!player || player.role === 'admin') return false;
    return now < (this.spawnProtectedUntilMap.get(sessionId) ?? 0);
  }

  private isProtectedBedrock(x: number, y: number, z: number): boolean {
    if (y === 0) return true;
    if (y > 4) return false;
    const currentMod = this.worldStore.getModifiedBlock(x, y, z);
    if (currentMod !== undefined) {
      return currentMod === BlockType.BEDROCK;
    }
    return this.antiGrief.isDeterministicBedrock(x, y, z, this.state.worldSeed);
  }

  private commitAndBroadcastBlocks(
    actor: Client,
    player: PlayerSchema,
    changes: BlockDelta[],
    source: string,
    waterOptions?: { bucketAt?: { x: number; y: number; z: number; existingType: BlockType } }
  ): { x: number; y: number; z: number }[] {
    const filtered: BlockDelta[] = [];
    const rejected: { x: number; y: number; z: number }[] = [];

    for (const c of changes) {
      if (player.role !== 'admin' && c.y <= 4 && this.isProtectedBedrock(c.x, c.y, c.z)) {
        rejected.push({ x: c.x, y: c.y, z: c.z });
        continue;
      }
      filtered.push(c);
    }

    if (filtered.length === 0) return rejected;

    const replacedCrops = this.collectReplacedCrops(filtered, source);
    const prepared = this.prepareDecorChangesAndCascades(filtered, player.playerKey, source, player);
    const finalChanges = prepared.finalChanges;

    // Classify water edits before queuing fluid flow:
    // - water_bucket pour => finite 49-block bucket source
    // - normal BlockType.WATER placement => static single-block water (no spread)
    // - non-water replacement/scoop => remove any stale water metadata at that coord
    const waterUpserts: { x: number; y: number; z: number; meta: { kind: 'static' } }[] = [];
    const waterDeletes: { x: number; y: number; z: number }[] = [];
    for (const c of finalChanges) {
      const isBucketTarget =
        waterOptions?.bucketAt &&
        c.x === waterOptions.bucketAt.x &&
        c.y === waterOptions.bucketAt.y &&
        c.z === waterOptions.bucketAt.z &&
        c.type === BlockType.WATER;
      if (isBucketTarget && waterOptions?.bucketAt) {
        this.simulation.registerWaterBucketPlacement(c.x, c.y, c.z, waterOptions.bucketAt.existingType, 49);
      } else if (c.type === BlockType.WATER && source !== 'fluid') {
        waterUpserts.push({ x: c.x, y: c.y, z: c.z, meta: { kind: 'static' } });
      } else if (c.type !== BlockType.WATER) {
        waterDeletes.push({ x: c.x, y: c.y, z: c.z });
      }
    }
    if (waterUpserts.length > 0 || waterDeletes.length > 0) {
      this.worldStore.saveWaterMetaBatch(waterUpserts, waterDeletes);
    }

    // Handle chest/furnace/cabinet/shelf destruction -> drop contents & notify viewers
    this.destroyContainersForAirChanges(finalChanges);

    const seq = ++this.nextBlockSeq;
    this.worldStore.saveBlockBatch(finalChanges, player.playerKey);
    const packetChanges = this.attachDecorMetaToChanges(finalChanges);
    this.broadcast(
      'block_batch',
      {
        changes: packetChanges,
        source,
        actorSessionId: actor.sessionId,
        seq,
      },
      { except: actor }
    );
    actor.send('block_ack', { seq, changes: packetChanges });

    this.handleFarmingBlockCascades(finalChanges, player.playerKey, replacedCrops);

    // Trigger server-authoritative fluid flow & falling sand/gravel
    const gravityDeltas = this.simulation.queueFluidAndGravityAround(finalChanges);
    if (gravityDeltas.length > 0) {
      this.broadcastServerBlocks(gravityDeltas, 'gravity', player.playerKey);
    }

    return rejected;
  }

  private broadcastServerBlocks(changes: BlockDelta[], source: string, actorKey: string): void {
    if (changes.length === 0) return;
    const replacedCrops = this.collectReplacedCrops(changes, source);
    const prepared = this.prepareDecorChangesAndCascades(changes, actorKey, source);
    const finalChanges = prepared.finalChanges;
    if (source !== 'fluid') {
      const staleDeletes: { x: number; y: number; z: number }[] = [];
      for (const c of finalChanges) {
        if (c.type !== BlockType.WATER && this.worldStore.getWaterMeta(c.x, c.y, c.z)) {
          staleDeletes.push({ x: c.x, y: c.y, z: c.z });
        }
      }
      if (staleDeletes.length > 0) {
        this.worldStore.saveWaterMetaBatch([], staleDeletes);
      }
    }
    this.destroyContainersForAirChanges(finalChanges);
    const seq = ++this.nextBlockSeq;
    this.worldStore.saveBlockBatch(finalChanges, actorKey);
    const packetChanges = this.attachDecorMetaToChanges(finalChanges);
    this.broadcast('block_batch', {
      changes: packetChanges,
      source,
      seq,
    });
    if (source !== 'farming') {
      this.handleFarmingBlockCascades(finalChanges, actorKey, replacedCrops);
    } else {
      this.simulation.onBlocksChangedForFarming(finalChanges);
    }
  }

  private detonateControlledTnt(
    cx: number,
    cy: number,
    cz: number,
    actorKey: string,
    overrideRadius?: number,
    respectSpawnSafeZone = false,
    actorPlayer?: PlayerSchema,
    excludeMobId?: string
  ): void {
    const r = overrideRadius ?? SERVER_CONFIG.limits.tntBlastRadius;
    const changes: BlockDelta[] = [];
    const globalSpawn = this.worldStore.getGlobalSpawn();
    const distFromSpawn = Math.hypot(cx - globalSpawn.x, cz - globalSpawn.z);
    const skipTerrainDestroy = respectSpawnSafeZone && distFromSpawn < SERVER_CONFIG.limits.tntSpawnProtectionRadius;

    if (!skipTerrainDestroy) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dz = -r; dz <= r; dz++) {
            if (dx * dx + dy * dy + dz * dz > r * r + 0.5) continue;
            const bx = cx + dx;
            const by = cy + dy;
            const bz = cz + dz;
            if (by <= 4 || by >= CHUNK_HEIGHT) continue;
            const existing = this.worldStore.getModifiedBlock(bx, by, bz);
            if (
              existing === BlockType.BEDROCK ||
              existing === BlockType.OBSIDIAN ||
              (existing === undefined && this.antiGrief.isDeterministicBedrock(bx, by, bz, this.state.worldSeed))
            ) {
              continue;
            }
            changes.push({ x: bx, y: by, z: bz, type: BlockType.AIR });
          }
        }
      }
    }

    this.lastTntExplosions++;
    const replacedCrops = changes.length > 0 ? this.collectReplacedCrops(changes, 'tnt') : [];
    const finalChanges =
      changes.length > 0
        ? this.prepareDecorChangesAndCascades(changes, actorKey, 'tnt', actorPlayer).finalChanges
        : [];
    const seq = finalChanges.length > 0 ? ++this.nextBlockSeq : this.nextBlockSeq;
    if (finalChanges.length > 0) {
      this.destroyContainersForAirChanges(finalChanges);
      this.worldStore.saveBlockBatch(finalChanges, actorKey);
    }
    this.broadcast('tnt_explode', {
      x: cx,
      y: cy,
      z: cz,
      radius: r,
      explosionId: this.lastTntExplosions,
    });
    if (finalChanges.length > 0) {
      const packetChanges = this.attachDecorMetaToChanges(finalChanges);
      this.broadcast('block_batch', {
        changes: packetChanges,
        source: 'tnt',
        seq,
      });
      this.handleFarmingBlockCascades(finalChanges, actorKey, replacedCrops);
    }

    // Explosion damage to nearby entities & non-protected players
    const now = Date.now();
    this.state.players.forEach((pl, sid) => {
      if (pl.isDead || pl.gameMode === 'creative' || pl.gameMode === 'spectator') return;
      if (this.isPlayerSpawnProtected(sid, now)) return;
      const dist = Math.hypot(pl.x - cx, pl.y - cy, pl.z - cz);
      if (dist <= r + 2.5) {
        const dmg = Math.max(2, Math.round((1 - dist / (r + 3)) * 14));
        const dx = pl.x - cx;
        const dz = pl.z - cz;
        const h = Math.max(0.1, Math.hypot(dx, dz));
        this.applyMobDamageToPlayer(pl, 'explosion', dmg, (dx / h) * 10, (dz / h) * 10);
      }
    });

    const mobIds = Array.from(this.state.mobs.keys());
    const attackerSid = actorPlayer?.sessionId ?? '';
    for (const mobId of mobIds) {
      if (excludeMobId && mobId === excludeMobId) continue;
      const mob = this.state.mobs.get(mobId);
      if (!mob || mob.health <= 0) continue;
      const dist = Math.hypot(mob.x - cx, mob.y - cy, mob.z - cz);
      if (dist <= r + 3.0) {
        const dmg = Math.max(2, Math.round((1 - dist / (r + 3.5)) * 18));
        const dx = mob.x - cx;
        const dz = mob.z - cz;
        const h = Math.max(0.1, Math.hypot(dx, dz));
        const res = this.simulation.damageMob(mobId, dmg, (dx / h) * 6, (dz / h) * 6, actorPlayer);
        if (res.hit) {
          this.emitMobHitAndBossDefeat(mobId, dmg, res, attackerSid, actorPlayer);
        }
      }
    }
  }

  private getOrInitInventoryArray(sessionId: string): (ItemStackData | null)[] {
    const raw = this.inventoryCache.get(sessionId);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 36) {
          return parsed.map((s) => this.sanitizeItemStack(s));
        }
      } catch {
        // Fallback empty array
      }
    }
    return new Array(36).fill(null);
  }

  private sanitizeItemStack(s: unknown): ItemStackData | null {
    if (!s || typeof s !== 'object') return null;
    const obj = s as Partial<ItemStackData>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
    const count = Math.max(1, Math.min(64, Math.floor(Number(obj.count) || 1)));
    const item: ItemStackData = { id: obj.id.slice(0, 48), count };
    if (typeof obj.durability === 'number' && Number.isFinite(obj.durability)) {
      item.durability = Math.max(0, Math.floor(obj.durability));
    }
    if (typeof obj.maxDurability === 'number' && Number.isFinite(obj.maxDurability)) {
      item.maxDurability = Math.max(1, Math.floor(obj.maxDurability));
    }
    return item;
  }

  private static calcTotalXp(level: number, experience: number): number {
    const safeLevel = Math.max(1, Math.floor(level));
    const safeExp = Math.max(0, Math.floor(experience));
    return 25 * (safeLevel - 1) * safeLevel + safeExp;
  }

  private resolveOwnedItemSlot(
    sessionId: string,
    expectedItemId: string,
    preferredSlotIndex?: number,
    allowBackpack = false
  ): number {
    const raw = this.inventoryCache.get(sessionId);
    if (!raw) return -1;
    const inv = this.getOrInitInventoryArray(sessionId);
    if (
      typeof preferredSlotIndex === 'number' &&
      Number.isInteger(preferredSlotIndex) &&
      preferredSlotIndex >= 0 &&
      preferredSlotIndex < (allowBackpack ? 36 : 9)
    ) {
      const s = inv[preferredSlotIndex];
      if (s && s.id === expectedItemId && s.count > 0) return preferredSlotIndex;
    }
    const maxSlot = allowBackpack ? 36 : 9;
    for (let i = 0; i < maxSlot; i++) {
      const s = inv[i];
      if (s && s.id === expectedItemId && s.count > 0) return i;
    }
    return -1;
  }

  private tryConsumeTotemSave(target: PlayerSchema, now: number): boolean {
    if (target.gameMode === 'creative' || target.gameMode === 'spectator') return false;
    const totemSlotIdx = this.resolveOwnedItemSlot(target.sessionId, 'totem_of_undying', undefined, false);
    if (totemSlotIdx < 0) return false;

    const inv = this.getOrInitInventoryArray(target.sessionId);
    const slot = inv[totemSlotIdx];
    if (!slot || slot.id !== 'totem_of_undying' || slot.count <= 0) return false;

    inv[totemSlotIdx] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
    const invJson = JSON.stringify(inv);
    this.inventoryCache.set(target.sessionId, invJson);

    target.health = Math.min(SERVER_CONFIG.pvp.maxHealth, 12);
    target.hunger = Math.min(20, target.hunger + 6);
    target.isDead = false;
    this.persistSinglePlayer(target, now, true);

    const targetClient = this.clients.find((cl) => cl.sessionId === target.sessionId);
    if (targetClient) {
      this.sendInventorySync(targetClient, target.sessionId, invJson, 'totem');
    }
    this.broadcast('player_fx', {
      sessionId: target.sessionId,
      kind: 'totem',
      x: target.x,
      y: target.y,
      z: target.z,
      health: target.health,
      hunger: target.hunger,
      isDead: false,
    });
    return true;
  }

  private consumeHeldDurability(
    client: Client,
    player: PlayerSchema,
    expectedItemId: string,
    amount: number = 1,
    preferredSlotIndex?: number
  ): boolean {
    if (player.gameMode === 'creative') return true;
    const raw = this.inventoryCache.get(client.sessionId);
    if (!raw) return false;
    const inv = this.getOrInitInventoryArray(client.sessionId);

    let idx = -1;
    if (
      typeof preferredSlotIndex === 'number' &&
      Number.isInteger(preferredSlotIndex) &&
      preferredSlotIndex >= 0 &&
      preferredSlotIndex < 36
    ) {
      const candidate = inv[preferredSlotIndex];
      if (candidate && candidate.id === expectedItemId && candidate.count > 0) {
        idx = preferredSlotIndex;
      }
    }
    if (idx < 0) {
      idx = this.resolveOwnedItemSlot(client.sessionId, expectedItemId, undefined, false);
    }
    if (idx < 0) return false;

    const slot = inv[idx]!;
    const maxDur = slot.maxDurability ?? ITEM_MAX_DURABILITY[expectedItemId];
    if (!maxDur) return false;
    const nextDur = (slot.durability ?? maxDur) - amount;
    if (nextDur <= 0) {
      inv[idx] = null;
    } else {
      inv[idx] = { ...slot, durability: nextDur, maxDurability: maxDur };
    }
    const invJson = JSON.stringify(inv);
    this.inventoryCache.set(client.sessionId, invJson);
    this.persistSinglePlayer(player, Date.now());
    this.sendInventorySync(client, client.sessionId, invJson, 'durability');
    return true;
  }

  private sendInventorySync(
    client: Client,
    sessionId: string,
    invJson: string,
    reason?: string
  ): void {
    const ackedClientInvSeq = this.lastAckedClientInvSeq.get(sessionId);
    client.send('inventory_sync', {
      inventoryJson: invJson,
      ...(ackedClientInvSeq !== undefined ? { ackedClientInvSeq } : {}),
      ...(reason ? { reason } : {}),
    });
  }

  private syncPlayerXp(player: PlayerSchema, now: number): void {
    this.persistSinglePlayer(player, now);
    const c = this.clients.find((cl) => cl.sessionId === player.sessionId);
    c?.send('xp_sync', { level: player.level, experience: player.experience });
  }

  private emitMobHitAndBossDefeat(
    mobId: string,
    damage: number,
    res: {
      hit: boolean;
      killed: boolean;
      mobType?: MobType;
      isBoss?: boolean;
      dropItem?: string;
      xp?: number;
      newHealth?: number;
    },
    attackerSessionId: string,
    attacker?: PlayerSchema
  ): void {
    if (!res.hit) return;

    this.broadcast('mob_hit', {
      mobId,
      mobType: res.mobType,
      attackerSessionId,
      damage,
      killed: res.killed,
      newHealth: res.newHealth ?? 0,
    });

    if (res.killed && attacker) {
      this.syncPlayerXp(attacker, Date.now());
    }

    if (res.killed && res.isBoss) {
      const killerName = attacker?.nickname || 'Player';
      this.broadcast('boss_defeated', {
        bossType: res.mobType,
        killerName,
        dropItem: res.dropItem,
      });
      this.broadcastSystemNotice(
        `${killerName} defeated the ${String(res.mobType).replace('_', ' ').toUpperCase()}!`
      );
    }
    if (res.mobType === 'warden') {
      this.broadcastAdminWardens();
    }
  }

  private destroyContainersForAirChanges(changes: BlockDelta[]): void {
    for (const c of changes) {
      const existingContainer = this.worldStore.getContainer(c.x, c.y, c.z);
      if (!existingContainer) continue;
      const matchesExisting =
        (existingContainer.kind === 'furnace' && c.type === BlockType.FURNACE) ||
        (existingContainer.kind === 'chest' && c.type === BlockType.CHEST) ||
        (existingContainer.kind === 'cabinet' && (c.type === BlockType.OAK_CABINET || c.type === BlockType.SPRUCE_CABINET)) ||
        (existingContainer.kind === 'shelf' && c.type === BlockType.DECORATIVE_SHELF);
      if (matchesExisting) continue;
      for (const item of existingContainer.slots) {
        if (item && item.count > 0) {
          this.simulation.spawnItemDrop(
            item.id,
            item.count,
            c.x + 0.5,
            c.y + 0.5,
            c.z + 0.5,
            (Math.random() - 0.5) * 2.5,
            4.0,
            (Math.random() - 0.5) * 2.5,
            item.durability,
            item.maxDurability
          );
        }
      }
      this.worldStore.deleteContainer(c.x, c.y, c.z);
      const key = `${c.x},${c.y},${c.z}`;
      const viewers = this.containerViewers.get(key);
      if (viewers && viewers.size > 0) {
        for (const sid of viewers) {
          const viewerClient = this.clients.find((cl) => cl.sessionId === sid);
          viewerClient?.send('container_closed', {
            x: c.x,
            y: c.y,
            z: c.z,
            reason: 'destroyed',
          });
        }
      }
      this.containerViewers.delete(key);
    }
  }

  private notifyContainerViewers(container: ContainerStateData): void {
    const key = `${container.x},${container.y},${container.z}`;
    const viewers = this.containerViewers.get(key);
    if (!viewers || viewers.size === 0) return;
    for (const sid of viewers) {
      const c = this.clients.find((cl) => cl.sessionId === sid);
      if (c) {
        c.send('container_state', container);
      } else {
        viewers.delete(sid);
      }
    }
  }

  private removeViewerFromAllContainers(sessionId: string): void {
    this.containerViewers.forEach((set, key) => {
      set.delete(sessionId);
      if (set.size === 0) {
        this.containerViewers.delete(key);
      }
    });
  }

  private releaseDriverVehicles(sessionId: string): void {
    this.state.vehicles.forEach((v) => {
      if (v.driverSessionId === sessionId) {
        v.driverSessionId = '';
        v.speed = 0;
        this.worldStore.saveVehicle({
          id: v.id,
          type: v.type as VehicleType,
          x: v.x,
          y: v.y,
          z: v.z,
          yaw: v.yaw,
          updatedAt: Date.now(),
        });
      }
    });
  }

  private broadcastSystemNotice(message: string, exceptClient?: Client): void {
    this.broadcast(
      'chat_message',
      {
        id: Date.now(),
        senderName: 'SERVER',
        role: 'system',
        message,
        createdAt: Date.now(),
        isSystem: true,
      },
      exceptClient ? { except: exceptClient } : undefined
    );
  }

  private grantSpawnProtection(sessionId: string, player: PlayerSchema, durationMs: number): void {
    this.clearSpawnProtectionTimer(sessionId);
    // Double safety: Admin accounts never receive timed spawn protection
    if (player.role === 'admin' || durationMs <= 0) {
      player.isSpawnProtected = false;
      this.spawnProtectedUntilMap.delete(sessionId);
      return;
    }
    const until = Date.now() + durationMs;
    this.spawnProtectedUntilMap.set(sessionId, until);
    player.isSpawnProtected = true;
    const timer = this.clock.setTimeout(() => {
      this.spawnProtectionTimers.delete(sessionId);
      if ((this.spawnProtectedUntilMap.get(sessionId) ?? 0) <= Date.now()) {
        this.spawnProtectedUntilMap.delete(sessionId);
        const current = this.state.players.get(sessionId);
        if (current) {
          current.isSpawnProtected = false;
        }
      }
    }, durationMs);
    this.spawnProtectionTimers.set(sessionId, timer);
  }

  private clearSpawnProtection(sessionId: string, player?: PlayerSchema): void {
    this.clearSpawnProtectionTimer(sessionId);
    this.spawnProtectedUntilMap.delete(sessionId);
    if (player) {
      player.isSpawnProtected = false;
    }
  }

  private clearSpawnProtectionTimer(sessionId: string): void {
    const existing = this.spawnProtectionTimers.get(sessionId);
    if (existing) {
      try {
        existing.clear();
      } catch {
        // Ignore expired timer
      }
      this.spawnProtectionTimers.delete(sessionId);
    }
  }

  private cleanupSessionMaps(sessionId: string): void {
    this.clearSpawnProtectionTimer(sessionId);
    const odTimer = this.overdriveTimers.get(sessionId);
    odTimer?.clear();
    this.overdriveTimers.delete(sessionId);
    this.overdriveUntilMap.delete(sessionId);
    this.lastMythicKitAt.delete(sessionId);
    this.spawnProtectedUntilMap.delete(sessionId);
    this.lastPvpHitAtMap.delete(sessionId);
    this.firstSeenMap.delete(sessionId);
    this.inventoryCache.delete(sessionId);
    this.lastAckedClientInvSeq.delete(sessionId);
    this.waypointsCache.delete(sessionId);
    this.advancementsCache.delete(sessionId);
    const wasSleeping = this.sleepingPlayers.delete(sessionId);
    this.sittingPlayers.delete(sessionId);
    this.lastPersistedSignature.delete(sessionId);
    this.lastCustomizationSaveAt.delete(sessionId);
    this.lastEmoteAt.delete(sessionId);
    this.clearEmoteTimer(sessionId);
    if (wasSleeping && this.state?.players) {
      this.broadcastSleepVoteState();
    }
  }

  private persistSinglePlayer(player: PlayerSchema, now: number, force = false): void {
    const firstSeen = this.firstSeenMap.get(player.sessionId) ?? now;
    const inventoryJson = this.inventoryCache.get(player.sessionId) ?? null;
    const waypointsJson = this.waypointsCache.get(player.sessionId) ?? null;
    const advancementsJson = this.advancementsCache.get(player.sessionId) ?? null;
    const rp = this.respawnPointsCache.get(player.playerKey);
    const respawnJson = rp !== undefined ? JSON.stringify(rp) : null;

    const sig = `${player.nickname}|${player.role}|${player.gameMode}|${player.x.toFixed(2)}|${player.y.toFixed(2)}|${player.z.toFixed(2)}|${player.yaw.toFixed(2)}|${player.pitch.toFixed(2)}|${player.health}|${player.hunger}|${player.oxygen}|${player.armor}|${player.level}|${player.experience}|${player.kills}|${player.deaths}|${player.isFlying ? 1 : 0}|${player.profileCompleted ? 1 : 0}|${player.appearanceJson || ''}|${inventoryJson || ''}|${waypointsJson || ''}|${advancementsJson || ''}|${respawnJson || ''}`;
    if (!force && this.lastPersistedSignature.get(player.sessionId) === sig) {
      return;
    }
    this.lastPersistedSignature.set(player.sessionId, sig);

    this.worldStore.savePlayer({
      playerKey: player.playerKey,
      nickname: player.nickname,
      role: player.role as PlayerRole,
      gameMode: player.gameMode as PlayerSchema['gameMode'] & ('survival' | 'creative' | 'adventure' | 'spectator' | 'hardcore'),
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      pitch: player.pitch,
      health: player.health,
      hunger: player.hunger,
      oxygen: player.oxygen,
      kills: player.kills,
      deaths: player.deaths,
      armor: player.armor,
      level: player.level,
      experience: player.experience,
      isFlying: player.isFlying,
      inventoryJson,
      waypointsJson,
      advancementsJson,
      respawnJson,
      appearanceJson: player.appearanceJson || null,
      profileCompleted: Boolean(player.profileCompleted),
      firstSeen,
      lastSeen: now,
    });
  }

  private persistAllActivePlayers(force = false): void {
    if (!this.state?.players) return;
    const now = Date.now();
    this.state.players.forEach((player) => {
      this.persistSinglePlayer(player, now, force);
    });
  }
}
