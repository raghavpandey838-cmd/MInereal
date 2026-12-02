/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type AuthContext, type Client, matchMaker, Room } from 'colyseus';
import { SERVER_CONFIG } from '../config.js';
import { WorldStore } from '../persistence/WorldStore.js';
import { AntiGriefGuard } from '../security/AntiGrief.js';
import { ChatMessageSchema, GlobalWorldState, PlayerSchema } from '../schema/WorldState.js';
import {
  type AdminModePayload,
  type BlockBatchPayload,
  type BlockDelta,
  BlockType,
  type BlockUpdatePayload,
  type ChatPayload,
  CHUNK_HEIGHT,
  type ChunkModsRequestPayload,
  type MovePayload,
  type PlayerRole,
  type PlayerStateSavePayload,
  type TntIgnitePayload,
  VALID_BLOCK_TYPES,
  type WorldEditPayload,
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

export class GlobalWorldRoom extends Room<{ state: GlobalWorldState }> {
  private worldStore!: WorldStore;
  private antiGrief!: AntiGriefGuard;
  private firstSeenMap = new Map<string, number>();
  private inventoryCache = new Map<string, string | null>();
  private lastPersistedSignature = new Map<string, string>();
  private replacedSessionIds = new Set<string>();
  private lastTntExplosions = 0;
  private nextBlockSeq = 0;

  public async onCreate(options: GlobalWorldRoomOptions): Promise<void> {
    if (!options?.worldStore || !options?.antiGrief) {
      throw new Error('GlobalWorldRoom requires worldStore and antiGrief dependencies.');
    }

    // Enforce single global shared world instance — reject any attempt to spawn a second room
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
    state.onlineCount = 0;

    // Hydrate recent chat history from SQLite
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
    // Advance shared day/night cycle at 10Hz
    const tickIntervalMs = 100;
    this.clock.setInterval(() => {
      const step = (tickIntervalMs / 1000) / SERVER_CONFIG.limits.dayCycleLengthSeconds;
      this.state.timeOfDay = (this.state.timeOfDay + step) % 1;
    }, tickIntervalMs);

    // Checkpoint world clock and active player states every 30s only while players are online (protects Turso free write quota)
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

    // Prevent duplicate ghost avatars if the same player reconnects before an old socket times out
    const staleSessions: { sid: string; player: PlayerSchema }[] = [];
    this.state.players.forEach((existingPlayer, sid) => {
      if (sid !== client.sessionId && existingPlayer.playerKey === resolvedAuth.playerKey) {
        staleSessions.push({ sid, player: existingPlayer });
      }
    });
    for (const { sid, player: stalePlayer } of staleSessions) {
      this.persistSinglePlayer(stalePlayer, now, true);
      this.state.players.delete(sid);
      this.firstSeenMap.delete(sid);
      this.inventoryCache.delete(sid);
      this.lastPersistedSignature.delete(sid);
      this.antiGrief.removeClient(sid);
      this.replacedSessionIds.add(sid);
      const staleClient = this.clients.find((c) => c.sessionId === sid);
      if (staleClient) {
        try {
          staleClient.leave(4000, 'Session replaced by newer connection');
        } catch {
          // Ignore already closing stale socket
        }
      }
    }

    const existing = this.worldStore.getPlayer(resolvedAuth.playerKey);
    const role: PlayerRole = resolvedAuth.isAdmin ? 'admin' : 'player';

    // Default mode is strictly Survival; only verified admins may use Creative/other modes
    const gameMode =
      role === 'admin' && existing
        ? this.antiGrief.sanitizeRoleMode(role, existing.gameMode)
        : SERVER_CONFIG.defaultGameMode;

    const player = new PlayerSchema();
    player.sessionId = client.sessionId;
    player.playerKey = resolvedAuth.playerKey;
    player.nickname = resolvedAuth.nickname;
    player.role = role;
    player.gameMode = gameMode;

    player.x = existing ? existing.x : SERVER_CONFIG.spawnPoint.x;
    player.y = existing ? existing.y : SERVER_CONFIG.spawnPoint.y;
    player.z = existing ? existing.z : SERVER_CONFIG.spawnPoint.z;
    player.yaw = existing ? existing.yaw : 0;
    player.pitch = existing ? existing.pitch : 0;
    player.health = existing ? existing.health : 20;
    player.hunger = existing ? existing.hunger : 20;
    player.isFlying = role === 'admin' && existing ? existing.isFlying : false;

    this.firstSeenMap.set(client.sessionId, existing ? existing.firstSeen : now);
    this.inventoryCache.set(client.sessionId, existing ? existing.inventoryJson : null);

    this.state.players.set(client.sessionId, player);
    this.state.onlineCount = this.state.players.size;

    this.persistSinglePlayer(player, now);

    // Send authoritative join snapshot to connecting player
    client.send('welcome', this.buildWelcomePayload(client, player, existing?.inventoryJson ?? null));

    this.broadcastSystemNotice(`${player.nickname} joined the global world.`, client);
  }

  private buildWelcomePayload(client: Client, player: PlayerSchema, inventoryJson: string | null) {
    return {
      sessionId: client.sessionId,
      roomId: this.roomId,
      worldSeed: this.state.worldSeed,
      timeOfDay: this.state.timeOfDay,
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
      inventoryJson,
      modifiedBlockCount: this.worldStore.getModifiedBlockCount(),
      rules: {
        defaultGameMode: SERVER_CONFIG.defaultGameMode,
        creativeAndWorldEditAdminOnly: true,
        tntRestricted: true,
        tntSpawnProtectionRadius: SERVER_CONFIG.limits.tntSpawnProtectionRadius,
      },
    };
  }

  public onLeave(client: Client): void {
    if (this.replacedSessionIds.delete(client.sessionId)) {
      this.firstSeenMap.delete(client.sessionId);
      this.inventoryCache.delete(client.sessionId);
      this.lastPersistedSignature.delete(client.sessionId);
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

    this.firstSeenMap.delete(client.sessionId);
    this.inventoryCache.delete(client.sessionId);
    this.lastPersistedSignature.delete(client.sessionId);
    this.antiGrief.removeClient(client.sessionId);
  }

  public onDispose(): void {
    if (!this.state || !this.worldStore) return;
    this.persistAllActivePlayers(true);
    this.worldStore.saveTimeOfDay(this.state.timeOfDay, true);
  }

  private registerMessageHandlers(): void {
    // Allow clients to request welcome snapshot after attaching listeners post-join
    this.onMessage('request_welcome', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const inventoryJson = this.inventoryCache.get(client.sessionId) ?? null;
      client.send('welcome', this.buildWelcomePayload(client, player, inventoryJson));
    });
    // Player movement & animation sync
    this.onMessage('move', (client, payload: MovePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!this.antiGrief.checkMoveRate(client.sessionId)) return;
      if (!payload || !this.antiGrief.validateFiniteMoveCoords(payload.x, payload.y, payload.z, payload.yaw, payload.pitch)) {
        return;
      }

      player.x = payload.x;
      player.y = payload.y;
      player.z = payload.z;
      player.yaw = payload.yaw;
      player.pitch = payload.pitch;
      player.isMoving = Boolean(payload.isMoving);
      player.isSneaking = Boolean(payload.isSneaking);
      player.isMining = Boolean(payload.isMining);
      player.hasArmor = Boolean(payload.hasArmor);
      player.hasHelmet = Boolean(payload.hasHelmet);

      // Creative flight is strictly admin-only
      player.isFlying = player.role === 'admin' ? Boolean(payload.isFlying) : false;

      if (typeof payload.heldItem === 'string') {
        player.heldItem = payload.heldItem.slice(0, 40);
      }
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

    // Batched block updates (Vein Miner, falling sand/gravel, fluid spread, admin brushes)
    this.onMessage('block_batch', (client, payload: BlockBatchPayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload || !Array.isArray(payload.changes)) return;

      const role = player.role as PlayerRole;
      const source = payload.source || 'build';

      // WorldEdit batches require Admin role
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

    // Admin-only WorldEdit box operations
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

    // Controlled TNT ignition (spawn protected + cooldown + capped server-side crater)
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

      // Distance check from player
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

      // Clear the ignited TNT block in SQLite and sync to all clients immediately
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

      this.clock.setTimeout(() => {
        this.detonateControlledTnt(payload.x, payload.y, payload.z, player.playerKey);
      }, 2500);
    });

    // Admin-only mode/flight toggle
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
      this.persistSinglePlayer(player, Date.now());
      client.send('role_state', {
        role: player.role,
        gameMode: player.gameMode,
        isFlying: player.isFlying,
      });
    });

    // Stream chunk block modifications to client as they load chunks
    this.onMessage('request_chunk_mods', (client, payload: ChunkModsRequestPayload) => {
      if (!payload || !Array.isArray(payload.chunks)) return;
      const bounded = payload.chunks
        .slice(0, SERVER_CONFIG.limits.maxChunkRequestCount)
        .filter((c) => c && Number.isInteger(c.cx) && Number.isInteger(c.cz));

      if (bounded.length === 0) return;
      const mods = this.worldStore.getChunkMods(bounded);
      client.send('chunk_mods', { blocks: mods });
    });

    // Global chat available to all players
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

    // Persist survival inventory & vitals
    this.onMessage('save_player_state', (client, payload: PlayerStateSavePayload) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !payload) return;

      if (typeof payload.health === 'number' && Number.isFinite(payload.health)) {
        player.health = Math.max(0, Math.min(20, payload.health));
      }
      if (typeof payload.hunger === 'number' && Number.isFinite(payload.hunger)) {
        player.hunger = Math.max(0, Math.min(20, payload.hunger));
      }
      if (typeof payload.inventoryJson === 'string' && payload.inventoryJson.length <= 32768) {
        try {
          const parsed = JSON.parse(payload.inventoryJson);
          if (Array.isArray(parsed) && parsed.length === 36) {
            this.inventoryCache.set(client.sessionId, payload.inventoryJson);
          }
        } catch {
          // Ignore malformed inventory JSON payload
        }
      }
      this.persistSinglePlayer(player, Date.now());
    });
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
      // Protect bedrock layer (y <= 4) from being overwritten by non-admins
      if (player.role !== 'admin' && c.y <= 4 && this.isProtectedBedrock(c.x, c.y, c.z)) {
        rejected.push({ x: c.x, y: c.y, z: c.z });
        continue;
      }
      filtered.push(c);
    }

    if (filtered.length === 0) return rejected;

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
    return rejected;
  }

  private detonateControlledTnt(cx: number, cy: number, cz: number, actorKey: string): void {
    const r = SERVER_CONFIG.limits.tntBlastRadius;
    const changes: BlockDelta[] = [];

    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx * dx + dy * dy + dz * dz > r * r + 0.5) continue;
          const bx = cx + dx;
          const by = cy + dy;
          const bz = cz + dz;
          // Strictly protect bedrock layer (y <= 4) & Obsidian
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

    this.lastTntExplosions++;
    const seq = changes.length > 0 ? ++this.nextBlockSeq : this.nextBlockSeq;
    if (changes.length > 0) {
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

  private persistSinglePlayer(player: PlayerSchema, now: number, force = false): void {
    const firstSeen = this.firstSeenMap.get(player.sessionId) ?? now;
    const inventoryJson = this.inventoryCache.get(player.sessionId) ?? null;

    const sig = `${player.nickname}|${player.role}|${player.gameMode}|${player.x.toFixed(2)}|${player.y.toFixed(2)}|${player.z.toFixed(2)}|${player.yaw.toFixed(2)}|${player.pitch.toFixed(2)}|${player.health}|${player.hunger}|${player.isFlying ? 1 : 0}|${inventoryJson || ''}`;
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
      isFlying: player.isFlying,
      inventoryJson,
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
