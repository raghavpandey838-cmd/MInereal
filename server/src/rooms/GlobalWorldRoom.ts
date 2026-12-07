/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type AuthContext, type Client, matchMaker, Room } from 'colyseus';
import { SERVER_CONFIG } from '../config.js';
import {
  addItemToSlots,
  FUEL_MAP,
  ITEM_MAX_DURABILITY,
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
  type AbilityUsePayload,
  type AdminModePayload,
  type AdminTimePayload,
  type AdminWeatherPayload,
  type BlockBatchPayload,
  type BlockDelta,
  BlockType,
  type BlockUpdatePayload,
  type ChatPayload,
  CHUNK_HEIGHT,
  type ChunkModsRequestPayload,
  type ContainerActionPayload,
  type ContainerClosePayload,
  type ContainerOpenPayload,
  type ContainerStateData,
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
  private lastPersistedSignature = new Map<string, string>();
  private replacedSessionIds = new Set<string>();
  private spawnProtectedUntilMap = new Map<string, number>();
  private spawnProtectionTimers = new Map<string, { clear: () => void }>();
  private overdriveTimers = new Map<string, { clear: () => void }>();
  private lastPvpHitAtMap = new Map<string, number>();
  private containerViewers = new Map<string, Set<string>>();
  private lastAckedClientInvSeq = new Map<string, number>();
  private lastAckedClientInvSeqByPlayerKey = new Map<string, number>();
  private lastTntExplosions = 0;
  private nextBlockSeq = 0;
  private vehicleCounter = 1;
  private readonly vehicleLastSavedAtMap = new Map<string, number>();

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

    // 4. Server-authoritative furnace smelting tick (400ms)
    this.clock.setInterval(() => {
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
    const role: PlayerRole = resolvedAuth.isAdmin ? 'admin' : 'player';

    const gameMode =
      role === 'admin' && existing
        ? this.antiGrief.sanitizeRoleMode(role, existing.gameMode)
        : SERVER_CONFIG.defaultGameMode;

    const wasSavedDead = existing ? existing.health <= 0 : false;
    const rawSpawnX = existing && !wasSavedDead ? existing.x : SERVER_CONFIG.spawnPoint.x;
    const rawSpawnY = existing && !wasSavedDead ? existing.y : SERVER_CONFIG.spawnPoint.y;
    const rawSpawnZ = existing && !wasSavedDead ? existing.z : SERVER_CONFIG.spawnPoint.z;
    const safeSpawnY = this.terrain.findSafeSurfaceY(rawSpawnX, rawSpawnZ, rawSpawnY, (bx, by, bz) =>
      this.worldStore.getModifiedBlock(bx, by, bz)
    );

    const player = new PlayerSchema();
    player.sessionId = client.sessionId;
    player.playerKey = resolvedAuth.playerKey;
    player.nickname = resolvedAuth.nickname;
    player.role = role;
    player.gameMode = gameMode;

    player.x = rawSpawnX;
    player.y = safeSpawnY;
    player.z = rawSpawnZ;
    player.yaw = existing && !wasSavedDead ? existing.yaw : 0;
    player.pitch = existing && !wasSavedDead ? existing.pitch : 0;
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

    this.firstSeenMap.set(client.sessionId, existing ? existing.firstSeen : now);
    this.inventoryCache.set(client.sessionId, existing ? existing.inventoryJson : null);
    this.waypointsCache.set(client.sessionId, existing?.waypointsJson ?? null);
    this.advancementsCache.set(client.sessionId, existing?.advancementsJson ?? null);

    this.state.players.set(client.sessionId, player);
    this.state.onlineCount = this.state.players.size;

    // ADMIN PLAYERS MUST NEVER RECEIVE TIMED SPAWN PROTECTION
    const protectionMs = role === 'admin' ? 0 : SERVER_CONFIG.pvp.spawnProtectionMs;
    this.grantSpawnProtection(client.sessionId, player, protectionMs);

    this.persistSinglePlayer(player, now);

    client.send('welcome', this.buildWelcomePayload(client, player, existing?.inventoryJson ?? null));
    this.broadcastSystemNotice(`${player.nickname} joined the global world.`, client);
  }

  private buildWelcomePayload(client: Client, player: PlayerSchema, inventoryJson: string | null) {
    const protectedUntil =
      player.role === 'admin' ? 0 : this.spawnProtectedUntilMap.get(client.sessionId) ?? 0;
    const spawnProtectionMs = player.role === 'admin' ? 0 : Math.max(0, protectedUntil - Date.now());
    return {
      sessionId: client.sessionId,
      roomId: this.roomId,
      worldSeed: this.state.worldSeed,
      timeOfDay: this.state.timeOfDay,
      weather: this.state.weather,
      role: player.role,
      gameMode: player.gameMode,
      isFlying: player.isFlying,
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
      spawnProtectionMs,
      ackedClientInvSeq:
        this.lastAckedClientInvSeq.get(client.sessionId) ??
        this.lastAckedClientInvSeqByPlayerKey.get(player.playerKey) ??
        0,
      inventoryJson,
      waypointsJson: this.waypointsCache.get(client.sessionId) ?? null,
      advancementsJson: this.advancementsCache.get(client.sessionId) ?? null,
      modifiedBlockCount: this.worldStore.getModifiedBlockCount(),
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

  private registerMessageHandlers(): void {
    this.onMessage('request_welcome', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const inventoryJson = this.inventoryCache.get(client.sessionId) ?? null;
      client.send('welcome', this.buildWelcomePayload(client, player, inventoryJson));
    });

    // Player movement & animation sync
    this.onMessage('move', (client, payload: MovePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead) return;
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
      player.isMoving = Boolean(payload.isMoving);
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

      player.isFlying = player.role === 'admin' ? Boolean(payload.isFlying) : false;
    });

    // Single block break / place
    this.onMessage('block_update', (client, payload: BlockUpdatePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;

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

      const rejected = this.commitAndBroadcastBlocks(client, player, result.accepted, 'build');
      if (rejected.length > 0) {
        client.send('block_reject', {
          reason: 'Protected bedrock cannot be broken.',
          changes: rejected,
        });
      }
    });

    // Batched block updates (Vein Miner, admin brushes, etc.)
    this.onMessage('block_batch', (client, payload: BlockBatchPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !Array.isArray(payload.changes)) return;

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
        client.send('block_reject', {
          reason: result.reason || 'Some block edits were rejected by server protection rules.',
          changes: totalRejected.slice(0, 64),
        });
      }
    });

    // Admin-only WorldEdit
    this.onMessage('worldedit', (client, payload: WorldEditPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;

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
        this.destroyContainersForAirChanges(changes);
        const seq = ++this.nextBlockSeq;
        this.worldStore.saveBlockBatch(changes, player.playerKey);
        this.worldStore.logAudit(
          player.playerKey,
          player.nickname,
          'worldedit',
          `${payload.action} ${changes.length} blocks (${minX},${minY},${minZ})->(${maxX},${maxY},${maxZ})`
        );
        this.broadcast(
          'block_batch',
          {
            changes,
            source: 'worldedit',
            actorSessionId: client.sessionId,
            seq,
          },
          { except: client }
        );
        client.send('block_ack', { seq, changes });
      }
    });

    // Controlled TNT ignition
    this.onMessage('tnt_ignite', (client, payload: TntIgnitePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;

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
    this.onMessage('admin_mode', (client, payload: AdminModePayload) => {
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
    this.onMessage('admin_weather', (client, payload: AdminWeatherPayload) => {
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

    this.onMessage('admin_time', (client, payload: AdminTimePayload) => {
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

    // Stream chunk block modifications
    this.onMessage('request_chunk_mods', (client, payload: ChunkModsRequestPayload) => {
      if (!payload || !Array.isArray(payload.chunks)) return;
      const bounded = payload.chunks
        .slice(0, SERVER_CONFIG.limits.maxChunkRequestCount)
        .filter((c) => c && Number.isInteger(c.cx) && Number.isInteger(c.cz));

      if (bounded.length === 0) return;
      const mods = this.worldStore.getChunkMods(bounded);
      client.send('chunk_mods', { blocks: mods });
    });

    // Shared Containers (Chest & Furnace)
    this.onMessage('container_open', (client, payload: ContainerOpenPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;

      const dist = Math.hypot(payload.x + 0.5 - player.x, payload.y + 0.5 - (player.y + 1), payload.z + 0.5 - player.z);
      if (player.role !== 'admin' && dist > SERVER_CONFIG.limits.maxReachDistance + 1.5) {
        client.send('error_notice', { message: 'Container is out of reach.' });
        return;
      }

      const kind = payload.kind === 'furnace' ? 'furnace' : 'chest';
      const key = `${payload.x},${payload.y},${payload.z}`;
      let container = this.worldStore.getContainer(payload.x, payload.y, payload.z);
      if (!container || container.kind !== kind) {
        container = {
          x: payload.x,
          y: payload.y,
          z: payload.z,
          kind,
          slots: new Array(kind === 'furnace' ? 3 : 27).fill(null),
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

    this.onMessage('container_close', (client, payload: ContainerClosePayload) => {
      if (!payload || !this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) {
        this.removeViewerFromAllContainers(client.sessionId);
        return;
      }
      const key = `${payload.x},${payload.y},${payload.z}`;
      this.containerViewers.get(key)?.delete(client.sessionId);
    });

    this.onMessage('container_action', (client, payload: ContainerActionPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !this.antiGrief.validateCoordinates(payload.x, payload.y, payload.z)) return;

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

      if ((payload.action as string) === 'set_slots') {
        client.send('error_notice', {
          message: 'Direct container slot overwrites are disabled; use atomic container actions.',
        });
        return;
      } else if (
        payload.action === 'chest_click' &&
        container.kind === 'chest' &&
        typeof payload.slotIndex === 'number' &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 27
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
        container.kind === 'chest' &&
        typeof payload.fromIndex === 'number' &&
        typeof payload.slotIndex === 'number' &&
        payload.fromIndex >= 0 &&
        payload.fromIndex < 27 &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 27 &&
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
        container.kind === 'chest' &&
        typeof payload.slotIndex === 'number' &&
        payload.slotIndex >= 0 &&
        payload.slotIndex < 36 &&
        typeof payload.chestSlotIndex === 'number' &&
        payload.chestSlotIndex >= 0 &&
        payload.chestSlotIndex < 27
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
        container.kind === 'chest' &&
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
    this.onMessage('item_drop', (client, payload: ItemDropPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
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
    this.onMessage('spawn_mob', (client, payload: MobSpawnPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;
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
      }
    });

    // Server-authoritative Mob Melee Attack
    this.onMessage('mob_attack', (client, payload: MobAttackPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload || typeof payload.mobId !== 'string') return;
      const mob = this.state.mobs.get(payload.mobId);
      if (!mob) return;

      const dist = Math.hypot(mob.x - player.x, mob.y - player.y, mob.z - player.z);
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
    this.onMessage('projectile_fire', (client, payload: ProjectileFirePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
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
        this.simulation.spawnProjectile('arrow', client.sessionId, true, ox, oy, oz, nx * 36, ny * 36 + 1.5, nz * 36, 9, 0);
      } else if (kind === 'player_fireball') {
        if (player.heldItem !== 'fire_staff') return;
        this.simulation.spawnProjectile('player_fireball', client.sessionId, true, ox, oy, oz, nx * 28, ny * 28, nz * 28, 12, 2);
      } else if (kind === 'ender_pearl') {
        if (player.heldItem !== 'ender_pearl') return;
        this.simulation.spawnProjectile('ender_pearl', client.sessionId, true, ox, oy, oz, nx * 26, ny * 26 + 3, nz * 26, 0, 0);
      }
    });

    // Lightning Trident server-authoritative strike
    this.onMessage('trident_strike', (client, payload: TridentStrikePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (player.heldItem !== 'lightning_trident') return;
      if (!this.antiGrief.checkTridentRate(client.sessionId)) return;

      const { tx, ty, tz } = payload;
      if (![tx, ty, tz].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
      if (Math.hypot(tx - player.x, ty - player.y, tz - player.z) > 65) return;

      this.broadcast('lightning_fx', { tx, ty, tz, actorSessionId: client.sessionId });

      // Damage nearby mobs and emit hit/boss-defeat/XP events
      const mobIds = Array.from(this.state.mobs.keys());
      for (const mid of mobIds) {
        const mob = this.state.mobs.get(mid);
        if (!mob) continue;
        if (Math.hypot(mob.x - tx, mob.y - ty, mob.z - tz) <= 6.5) {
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
    this.onMessage('ability_use', (client, payload: AbilityUsePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
      if (!this.antiGrief.checkAbilityRate(client.sessionId, payload.kind)) return;

      if (payload.kind === 'overdrive') {
        if (player.heldItem !== 'nether_star') return;
        player.isOverdrive = true;
        const existingTimer = this.overdriveTimers.get(client.sessionId);
        existingTimer?.clear();
        const t = this.clock.setTimeout(() => {
          this.overdriveTimers.delete(client.sessionId);
          const p = this.state.players.get(client.sessionId);
          if (p) p.isOverdrive = false;
        }, 15_000);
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
        },
        { except: client }
      );
    });

    // Shared Vehicles
    this.onMessage('vehicle_spawn', (client, payload: VehicleSpawnPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !VALID_VEHICLES.has(payload.type)) return;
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

    this.onMessage('vehicle_mount', (client, payload: VehicleMountPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead) return;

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

    this.onMessage('vehicle_update', (client, payload: VehicleUpdatePayload) => {
      if (!payload || typeof payload.vehicleId !== 'string') return;
      const v = this.state.vehicles.get(payload.vehicleId);
      if (!v || v.driverSessionId !== client.sessionId) return;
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
    this.onMessage('chat', (client, payload: ChatPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;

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
    this.onMessage('pvp_attack', (client, payload: PvpAttackPayload) => {
      if (!SERVER_CONFIG.pvp.enabled) return;
      const attacker = this.state.players.get(client.sessionId);
      if (!attacker || attacker.isDead) return;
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
      const newHealth = Math.max(0, Math.round((target.health - damage) * 10) / 10);

      target.health = newHealth;
      this.lastPvpHitAtMap.set(target.sessionId, now);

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
        newHealth,
        maxHealth: SERVER_CONFIG.pvp.maxHealth,
        isCrit,
        blocked: isTargetBlocking,
        knockbackX: Math.round(dirX * kbStrength * 100) / 100,
        knockbackZ: Math.round(dirZ * kbStrength * 100) / 100,
        timestamp: now,
      };
      this.broadcast('pvp_hit', hitBroadcast);

      if (newHealth <= 0) {
        this.handlePlayerKilled(target, client.sessionId, attacker.nickname, attacker.heldItem || 'fists', weaponName, attacker, now);
      } else {
        this.persistSinglePlayer(target, now);
      }
    });

    // Server-authoritative PvP / global world respawn (NO spawn protection for admins)
    this.onMessage('pvp_respawn', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!player.isDead && player.health > 0) return;

      const now = Date.now();
      player.isDead = false;
      player.health = SERVER_CONFIG.pvp.maxHealth;
      player.hunger = 20;
      player.oxygen = 20;
      player.x = SERVER_CONFIG.spawnPoint.x;
      player.z = SERVER_CONFIG.spawnPoint.z;
      player.y = this.terrain.findSafeSurfaceY(
        SERVER_CONFIG.spawnPoint.x,
        SERVER_CONFIG.spawnPoint.z,
        SERVER_CONFIG.spawnPoint.y,
        (bx, by, bz) => this.worldStore.getModifiedBlock(bx, by, bz)
      );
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
    this.onMessage('pve_health', (client, payload: PveHealthDeltaPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.isDead || !payload) return;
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
          const causeName =
            typeof payload.cause === 'string' && payload.cause.trim()
              ? payload.cause.trim().slice(0, 32)
              : 'Environment';
          this.handlePlayerKilled(player, null, causeName, 'environment', causeName, undefined, now);
        }
      } else if (payload.kind === 'heal') {
        const lastPvpHitAt = this.lastPvpHitAtMap.get(client.sessionId) ?? 0;
        if (
          now - lastPvpHitAt < SERVER_CONFIG.pvp.combatRegenLockMs &&
          payload.cause !== 'golden_apple' &&
          payload.cause !== 'totem'
        ) {
          return;
        }
        const cappedHeal =
          payload.cause === 'golden_apple' || payload.cause === 'totem' ? Math.min(16, amount) : Math.min(2, amount);
        player.health = Math.min(SERVER_CONFIG.pvp.maxHealth, player.health + cappedHeal);
      }
    });

    // Persist survival inventory, vitals, armor, xp/level, waypoints & advancements
    this.onMessage('save_player_state', (client, payload: PlayerStateSavePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;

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

    const newHealth = Math.max(0, Math.round((target.health - damage) * 10) / 10);
    target.health = newHealth;

    const cleanName = sourceName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    this.broadcast('pvp_hit', {
      attackerSessionId: '',
      attackerName: cleanName,
      targetSessionId: target.sessionId,
      targetName: target.nickname,
      weaponId: sourceName,
      weaponName: cleanName,
      damage,
      newHealth,
      maxHealth: SERVER_CONFIG.pvp.maxHealth,
      isCrit: false,
      blocked: isBlocking,
      knockbackX: Math.round(kbX * 100) / 100,
      knockbackZ: Math.round(kbZ * 100) / 100,
      timestamp: now,
    } satisfies PvpHitBroadcast);

    if (newHealth <= 0) {
      this.handlePlayerKilled(target, null, cleanName, sourceName, cleanName, undefined, now);
    } else {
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
    source: string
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

    // Handle chest/furnace destruction -> drop contents & notify viewers
    this.destroyContainersForAirChanges(filtered);

    const seq = ++this.nextBlockSeq;
    this.worldStore.saveBlockBatch(filtered, player.playerKey);
    this.broadcast(
      'block_batch',
      {
        changes: filtered,
        source,
        actorSessionId: actor.sessionId,
        seq,
      },
      { except: actor }
    );
    actor.send('block_ack', { seq, changes: filtered });

    // Trigger server-authoritative fluid flow & falling sand/gravel
    const gravityDeltas = this.simulation.queueFluidAndGravityAround(filtered);
    if (gravityDeltas.length > 0) {
      this.broadcastServerBlocks(gravityDeltas, 'gravity', player.playerKey);
    }

    return rejected;
  }

  private broadcastServerBlocks(changes: BlockDelta[], source: string, actorKey: string): void {
    if (changes.length === 0) return;
    const seq = ++this.nextBlockSeq;
    this.worldStore.saveBlockBatch(changes, actorKey);
    this.broadcast('block_batch', {
      changes,
      source,
      seq,
    });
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
    const distFromSpawn = Math.hypot(cx, cz);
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
    const seq = changes.length > 0 ? ++this.nextBlockSeq : this.nextBlockSeq;
    if (changes.length > 0) {
      this.destroyContainersForAirChanges(changes);
      this.worldStore.saveBlockBatch(changes, actorKey);
    }
    this.broadcast('tnt_explode', {
      x: cx,
      y: cy,
      z: cz,
      radius: r,
      explosionId: this.lastTntExplosions,
    });
    if (changes.length > 0) {
      this.broadcast('block_batch', {
        changes,
        source: 'tnt',
        seq,
      });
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
  }

  private destroyContainersForAirChanges(changes: BlockDelta[]): void {
    for (const c of changes) {
      const existingContainer = this.worldStore.getContainer(c.x, c.y, c.z);
      if (!existingContainer) continue;
      const expectedBlockType =
        existingContainer.kind === 'furnace' ? BlockType.FURNACE : BlockType.CHEST;
      if (c.type === expectedBlockType) continue;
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
    this.spawnProtectedUntilMap.delete(sessionId);
    this.lastPvpHitAtMap.delete(sessionId);
    this.firstSeenMap.delete(sessionId);
    this.inventoryCache.delete(sessionId);
    this.lastAckedClientInvSeq.delete(sessionId);
    this.waypointsCache.delete(sessionId);
    this.advancementsCache.delete(sessionId);
    this.lastPersistedSignature.delete(sessionId);
  }

  private persistSinglePlayer(player: PlayerSchema, now: number, force = false): void {
    const firstSeen = this.firstSeenMap.get(player.sessionId) ?? now;
    const inventoryJson = this.inventoryCache.get(player.sessionId) ?? null;
    const waypointsJson = this.waypointsCache.get(player.sessionId) ?? null;
    const advancementsJson = this.advancementsCache.get(player.sessionId) ?? null;

    const sig = `${player.nickname}|${player.role}|${player.gameMode}|${player.x.toFixed(2)}|${player.y.toFixed(2)}|${player.z.toFixed(2)}|${player.yaw.toFixed(2)}|${player.pitch.toFixed(2)}|${player.health}|${player.hunger}|${player.oxygen}|${player.armor}|${player.level}|${player.experience}|${player.kills}|${player.deaths}|${player.isFlying ? 1 : 0}|${inventoryJson || ''}|${waypointsJson || ''}|${advancementsJson || ''}`;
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
