/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Client, CloseCode, getStateCallbacks, Room } from '@colyseus/sdk';
import {
  AdminWardenEntry,
  BlockAckInboundPayload,
  BlockBatchInboundPayload,
  BlockNetworkSource,
  BlockRejectInboundPayload,
  BlockType,
  BossDefeatedInboundPayload,
  CardinalFacing,
  ChunkModsInboundPayload,
  ConnectionStatus,
  ContainerClosedInboundPayload,
  ContainerKind,
  ContainerStateInbound,
  CustomizationSavedPayload,
  DecorRecord,
  DecorStateData,
  GameMode,
  GlobalChatMessage,
  ItemPickupInboundPayload,
  ItemStack,
  LightningFxInboundPayload,
  MobHitInboundPayload,
  MobType,
  MoveOutboundPayload,
  NetworkBlockDelta,
  OnlinePlayerEntry,
  PlayerEmoteEventPayload,
  PlayerFxInboundPayload,
  PlayerRole,
  ProjectileKind,
  PvpDeathInboundPayload,
  PvpHitInboundPayload,
  PvpRespawnInboundPayload,
  RemoteItemDropState,
  RemoteMobState,
  RemotePlayerState,
  RemoteProjectileState,
  RemoteVehicleState,
  RespawnPointData,
  SleepVoteState,
  TntExplodeInboundPayload,
  TntPrimedInboundPayload,
  VehicleType,
  WardenPresencePayload,
  WeatherType,
  WelcomeSnapshot,
} from './types';
import { type EmoteId, type PlayerCustomizationProfile } from './customization';

const PUBLIC_ROOM_NAME = 'global_world';
const PUBLIC_ROOM_ID = 'main_public_world';
const PLAYER_KEY_STORAGE = 'minereal_mp_player_key_v1';
const MAX_CHUNK_REQUEST_BATCH = 64;
const MAX_CHAT_LENGTH = 200;
const HEALTH_REQUEST_TIMEOUT_MS = 10_000;
const WELCOME_TIMEOUT_MS = 15_000;
const INITIAL_WAKE_MAX_WAIT_MS = 48_000;
const RECONNECT_WAKE_MAX_WAIT_MS = 28_000;
const KEEPALIVE_INTERVAL_MS = 600_000;

interface ServerPlayerSchemaLike {
  sessionId: string;
  playerKey: string;
  nickname: string;
  role: string;
  gameMode: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSneaking: boolean;
  isMining: boolean;
  isFlying: boolean;
  isSprinting?: boolean;
  isDashing?: boolean;
  isSwimming?: boolean;
  isBlocking?: boolean;
  isOverdrive?: boolean;
  isSitting?: boolean;
  isSleeping?: boolean;
  hasArmor: boolean;
  hasHelmet: boolean;
  heldItem: string;
  health?: number;
  oxygen?: number;
  armor?: number;
  level?: number;
  experience?: number;
  kills?: number;
  deaths?: number;
  isDead?: boolean;
  isSpawnProtected?: boolean;
  appearanceJson?: string;
  appearanceSeq?: number;
  profileCompleted?: boolean;
  activeEmote?: string;
  emoteSeq?: number;
}

interface ServerMobSchemaLike {
  id: string;
  type: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  health: number;
  maxHealth: number;
  isHostile: boolean;
  hurtSeq: number;
}

interface ServerProjectileSchemaLike {
  id: string;
  kind: string;
  ownerSessionId: string;
  fromPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

interface ServerItemDropSchemaLike {
  id: string;
  itemId: string;
  count: number;
  durability: number;
  maxDurability: number;
  x: number;
  y: number;
  z: number;
}

interface ServerVehicleSchemaLike {
  id: string;
  type: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  driverSessionId: string;
}

interface ServerChatMessageSchemaLike {
  id: number;
  senderName: string;
  role: string;
  message: string;
  createdAt: number;
}

interface ServerWorldStateLike {
  worldSeed: number;
  timeOfDay: number;
  weather?: string;
  onlineCount: number;
  players: Map<string, ServerPlayerSchemaLike>;
  mobs?: Map<string, ServerMobSchemaLike>;
  projectiles?: Map<string, ServerProjectileSchemaLike>;
  itemDrops?: Map<string, ServerItemDropSchemaLike>;
  vehicles?: Map<string, ServerVehicleSchemaLike>;
  chatMessages?: Iterable<ServerChatMessageSchemaLike>;
}

export interface MultiplayerHandlers {
  onStatusChange?: (status: ConnectionStatus, error?: string | null) => void;
  onOnlineCountChange?: (count: number) => void;
  onPlayersRosterChange?: (players: OnlinePlayerEntry[]) => void;
  onPlayerJoin?: (player: RemotePlayerState) => void;
  onPlayerUpdate?: (player: RemotePlayerState) => void;
  onPlayerLeave?: (sessionId: string) => void;
  onRoleUpdate?: (role: PlayerRole, gameMode: GameMode, isFlying: boolean) => void;
  onNotice?: (message: string) => void;
  onChatHistory?: (messages: GlobalChatMessage[]) => void;
  onChatMessage?: (message: GlobalChatMessage) => void;
  onTimeSync?: (timeOfDay: number) => void;
  onWeatherSync?: (weather: WeatherType) => void;
  onReconnected?: (welcome: WelcomeSnapshot) => void;
  onBlockBatch?: (changes: NetworkBlockDelta[], source?: BlockNetworkSource) => void;
  onBlockRollback?: (changes: NetworkBlockDelta[], reason?: string) => void;
  onChunkMods?: (blocks: NetworkBlockDelta[], decor?: DecorRecord[]) => void;
  onDecorSync?: (payload: { x: number; y: number; z: number; type: BlockType; meta?: DecorStateData | null }) => void;
  onSleepVote?: (state: SleepVoteState) => void;
  onRespawnPointUpdated?: (respawnPoint: RespawnPointData | null) => void;
  onBellRing?: (x: number, y: number, z: number, actorSessionId?: string) => void;
  onLocalPostureSync?: (isSitting: boolean, isSleeping: boolean, x: number, y: number, z: number) => void;
  onTntPrimed?: (payload: TntPrimedInboundPayload) => void;
  onTntExplode?: (payload: TntExplodeInboundPayload) => void;
  onPvpHit?: (payload: PvpHitInboundPayload) => void;
  onPvpDeath?: (payload: PvpDeathInboundPayload) => void;
  onPvpRespawn?: (payload: PvpRespawnInboundPayload) => void;
  onMobAdd?: (mob: RemoteMobState) => void;
  onMobUpdate?: (mob: RemoteMobState) => void;
  onMobRemove?: (id: string) => void;
  onAdminWardensSync?: (wardens: AdminWardenEntry[]) => void;
  onWardenPresenceSync?: (payload: WardenPresencePayload) => void;
  onProjectileAdd?: (proj: RemoteProjectileState) => void;
  onProjectileUpdate?: (proj: RemoteProjectileState) => void;
  onProjectileRemove?: (id: string) => void;
  onItemDropAdd?: (drop: RemoteItemDropState) => void;
  onItemDropUpdate?: (drop: RemoteItemDropState) => void;
  onItemDropRemove?: (id: string) => void;
  onVehicleAdd?: (vehicle: RemoteVehicleState) => void;
  onVehicleUpdate?: (vehicle: RemoteVehicleState) => void;
  onVehicleRemove?: (id: string) => void;
  onContainerState?: (container: ContainerStateInbound) => void;
  onContainerClosed?: (payload: ContainerClosedInboundPayload) => void;
  onInventorySync?: (inventoryJson: string, ackedClientInvSeq?: number, reason?: string) => void;
  onLocalProgressionSync?: (level: number, experience: number) => void;
  onPlayerTeleport?: (x: number, y: number, z: number, cause?: string) => void;
  onLightningFx?: (payload: LightningFxInboundPayload) => void;
  onPlayerFx?: (payload: PlayerFxInboundPayload) => void;
  onMobHit?: (payload: MobHitInboundPayload) => void;
  onBossDefeated?: (payload: BossDefeatedInboundPayload) => void;
  onItemPickup?: (payload: ItemPickupInboundPayload) => void;
  onCustomizationSaved?: (payload: CustomizationSavedPayload) => void;
  onCustomizationError?: (reason: string, field?: string) => void;
  onCustomizationUpdated?: (payload: {
    sessionId: string;
    nickname: string;
    appearanceJson: string;
    appearanceSeq?: number;
    profileCompleted: boolean;
  }) => void;
  onPlayerEmote?: (payload: PlayerEmoteEventPayload) => void;
}

function getOrCreatePlayerKey(): string {
  try {
    const existing = localStorage.getItem(PLAYER_KEY_STORAGE);
    if (existing && /^[a-zA-Z0-9_-]{8,48}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const nextKey = `p_${randomPart.slice(0, 32)}`;
    localStorage.setItem(PLAYER_KEY_STORAGE, nextKey);
    return nextKey;
  } catch {
    return `p_${Math.random().toString(36).slice(2, 14)}`;
  }
}

function readConfiguredWsEnv(): string | undefined {
  try {
    return import.meta.env.VITE_MULTIPLAYER_WS_URL;
  } catch {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
      ?.VITE_MULTIPLAYER_WS_URL;
  }
}

export function resolveMultiplayerEndpoint(overrideRaw?: string): string {
  const raw = (overrideRaw ?? readConfiguredWsEnv())?.trim();
  let endpoint = '';

  if (raw) {
    endpoint = raw.replace(/\/+$/, '');
    if (/^https:\/\//i.test(endpoint)) {
      endpoint = `wss://${endpoint.slice('https://'.length)}`;
    } else if (/^http:\/\//i.test(endpoint)) {
      endpoint = `ws://${endpoint.slice('http://'.length)}`;
    } else if (/^wss:\/\//i.test(endpoint)) {
      endpoint = `wss://${endpoint.slice('wss://'.length)}`;
    } else if (/^ws:\/\//i.test(endpoint)) {
      endpoint = `ws://${endpoint.slice('ws://'.length)}`;
    } else if (!endpoint.includes('://')) {
      endpoint = `wss://${endpoint}`;
    } else {
      return '';
    }
  } else if (
    typeof window !== 'undefined' &&
    (window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1')
  ) {
    endpoint = 'ws://localhost:2567';
  }

  if (!endpoint) return '';

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return '';
  }

  // Prevent browser Mixed Content errors when hosted on HTTPS (e.g. GitHub Pages)
  if (
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    parsed.protocol === 'ws:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1'
  ) {
    parsed.protocol = 'wss:';
  }

  return parsed.toString().replace(/\/+$/, '');
}

export function resolveHealthCheckHttpUrl(wsEndpoint: string): string {
  if (!wsEndpoint) return '';
  try {
    const parsed = new URL(wsEndpoint);
    if (parsed.protocol === 'wss:') {
      parsed.protocol = 'https:';
    } else if (parsed.protocol === 'ws:') {
      parsed.protocol = 'http:';
    } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    parsed.pathname = '/health';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function isLocalEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint.replace(/^wss?:/i, 'https:'));
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function isTransientConnectionError(err: unknown): boolean {
  const message = String((err as { message?: unknown })?.message ?? err ?? '').toLowerCase();
  const status = Number((err as { status?: unknown; code?: unknown })?.status ?? (err as { code?: unknown })?.code);

  if (
    message.includes('not configured') ||
    message.includes('unexpected room') ||
    message.includes('cancelled') ||
    message.includes('superseded') ||
    message.includes('unauthorized') ||
    message.includes('forbidden') ||
    message.includes('invalid passcode') ||
    status === 401 ||
    status === 403
  ) {
    return false;
  }

  return true;
}

export class MultiplayerClient {
  private endpoint: string;
  private client: Client | null = null;
  private room: Room<any, ServerWorldStateLike> | null = null;
  private handlers: MultiplayerHandlers;

  private status: ConnectionStatus = 'disconnected';
  private shouldStayConnected = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;

  private connectionGeneration = 0;
  private activeConnectPromise: Promise<WelcomeSnapshot> | null = null;
  private activeConnectKey: string | null = null;
  private activeAbortController: AbortController | null = null;
  private sleepCancelers = new Set<() => void>();
  private networkListenersAttached = false;

  private lastNickname = 'Player';
  private lastAdminPasscode = '';
  private localSessionId = '';
  private serverTimeOfDay: number | null = null;

  private lastMoveSentAt = 0;
  private lastSentMove: MoveOutboundPayload | null = null;
  private lastPlayerStateSentAt = 0;
  private lastSentPlayerStateSig = '';
  private pendingPlayerStatePayload: {
    health?: number;
    hunger?: number;
    oxygen?: number;
    armor?: number;
    level?: number;
    experience?: number;
    clientInvSeq?: number;
    inventoryJson?: string;
    waypointsJson?: string;
    advancementsJson?: string;
  } | null = null;
  private pendingPlayerStateTimer: ReturnType<typeof setTimeout> | null = null;
  private detachCallbacks: (() => void)[] = [];
  private playerChangeDetachers = new Map<string, () => void>();
  private entityChangeDetachers = new Map<string, () => void>();
  private welcomeWaiters: {
    resolve: (payload: WelcomeSnapshot) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }[] = [];

  private requestedChunks = new Set<string>();
  private pendingEdits = new Map<string, { oldType: BlockType; newType: BlockType; ts: number }>();
  private lastAppliedSeq = new Map<string, number>();
  private pendingChunkWaiters: (() => void)[] = [];

  constructor(handlers: MultiplayerHandlers = {}, endpointOverride?: string) {
    this.handlers = handlers;
    this.endpoint = resolveMultiplayerEndpoint(endpointOverride);
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getSessionId(): string {
    return this.localSessionId;
  }

  public getServerTimeOfDay(): number | null {
    return this.serverTimeOfDay;
  }

  public isConnected(): boolean {
    return this.status === 'connected' && this.room !== null;
  }

  public getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  private coordKey(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  private setStatus(next: ConnectionStatus, error?: string | null): void {
    this.status = next;
    this.handlers.onStatusChange?.(next, error);
  }

  private isAttemptActive(gen: number): boolean {
    return this.shouldStayConnected && gen === this.connectionGeneration;
  }

  private abortInFlightOperations(): void {
    this.clearReconnectTimer();
    this.clearKeepAliveTimer();
    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch {
        // Ignore already aborted controller
      }
      this.activeAbortController = null;
    }
    if (this.sleepCancelers.size > 0) {
      const cancelers = Array.from(this.sleepCancelers);
      this.sleepCancelers.clear();
      for (const cancel of cancelers) cancel();
    }
    this.rejectWelcomeWaiters(new Error('Connection attempt cancelled.'));
    this.resolveChunkWaiters();
  }

  private cancellableSleep(ms: number, gen: number): Promise<boolean> {
    if (!this.isAttemptActive(gen)) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        this.sleepCancelers.delete(onCancel);
        resolve(ok);
      };
      const onCancel = () => done(false);
      const timer = globalThis.setTimeout(() => done(this.isAttemptActive(gen)), ms);
      this.sleepCancelers.add(onCancel);
    });
  }

  private handleBrowserOnline = (): void => {
    if (!this.shouldStayConnected) return;
    if (this.status === 'connected' && this.room) return;
    this.reconnectAttempts = 0;
    this.handlers.onNotice?.('Network restored — reconnecting to Global World...');
    void this.retryConnection().catch(() => {});
  };

  private handleBrowserOffline = (): void => {
    if (!this.shouldStayConnected) return;
    this.clearKeepAliveTimer();
    if (this.status === 'connected' || this.status === 'connecting') {
      this.setStatus('reconnecting', 'Browser offline — waiting for connection...');
    }
  };

  private attachNetworkListeners(): void {
    if (this.networkListenersAttached || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return;
    }
    window.addEventListener('online', this.handleBrowserOnline);
    window.addEventListener('offline', this.handleBrowserOffline);
    this.networkListenersAttached = true;
  }

  private detachNetworkListeners(): void {
    if (!this.networkListenersAttached || typeof window === 'undefined' || typeof window.removeEventListener !== 'function') {
      return;
    }
    window.removeEventListener('online', this.handleBrowserOnline);
    window.removeEventListener('offline', this.handleBrowserOffline);
    this.networkListenersAttached = false;
  }

  public async connect(nickname: string, adminPasscode?: string): Promise<WelcomeSnapshot> {
    if (!this.endpoint) {
      const msg = 'Multiplayer server URL (VITE_MULTIPLAYER_WS_URL) is not configured.';
      this.setStatus('error', msg);
      throw new Error(msg);
    }

    const cleanNick = nickname.trim() || 'Player';
    const cleanPass = adminPasscode?.trim() || '';
    const connectKey = `connect:${cleanNick}:${cleanPass}`;

    // Deduplicate concurrent identical connect() calls before creating duplicate rooms
    if (this.shouldStayConnected && this.activeConnectPromise && this.activeConnectKey === connectKey) {
      return this.activeConnectPromise;
    }

    const gen = ++this.connectionGeneration;
    this.shouldStayConnected = true;
    this.lastNickname = cleanNick;
    this.lastAdminPasscode = cleanPass;
    this.reconnectAttempts = 0;
    this.activeConnectKey = connectKey;

    this.abortInFlightOperations();
    const prevPromise = this.activeConnectPromise;
    if (prevPromise) {
      try {
        await prevPromise;
      } catch {
        // Previous attempt was cancelled/superseded
      }
      if (!this.isAttemptActive(gen)) {
        throw new Error('Connection attempt cancelled.');
      }
    }

    this.clearPendingPlayerStateTimer();
    this.requestedChunks.clear();
    this.pendingEdits.clear();
    this.lastAppliedSeq.clear();
    this.lastSentMove = null;
    this.lastSentPlayerStateSig = '';
    this.lastPlayerStateSentAt = 0;
    this.attachNetworkListeners();

    const promise = this.runInitialConnectWithRetries(gen).finally(() => {
      if (this.activeConnectPromise === promise) {
        this.activeConnectPromise = null;
        this.activeConnectKey = null;
      }
    });
    this.activeConnectPromise = promise;
    return promise;
  }

  public async retryConnection(): Promise<WelcomeSnapshot | null> {
    if (!this.shouldStayConnected || !this.endpoint) return null;
    if (this.status === 'connected' && this.room) return null;
    if (this.activeConnectPromise) {
      return this.activeConnectPromise;
    }

    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    return this.runReconnectAttempt(this.connectionGeneration);
  }

  private async runReconnectAttempt(gen: number): Promise<WelcomeSnapshot> {
    if (!this.isAttemptActive(gen)) {
      throw new Error('Connection attempt cancelled.');
    }

    this.activeConnectKey = 'reconnect';
    const promise = this.establishConnection(true, gen);
    this.activeConnectPromise = promise;

    try {
      return await promise;
    } catch (err: any) {
      if (this.activeConnectPromise === promise) {
        this.activeConnectPromise = null;
        this.activeConnectKey = null;
      }

      if (this.isAttemptActive(gen)) {
        if (isTransientConnectionError(err)) {
          const nextDelay = this.computeReconnectDelayMs(this.reconnectAttempts);
          this.setStatus(
            'reconnecting',
            `Reconnecting to Global World (retry in ${Math.max(1, Math.round(nextDelay / 1000))}s)...`
          );
          this.scheduleReconnection();
        } else {
          this.clearKeepAliveTimer();
          const msg = err?.message || 'Unable to connect to global multiplayer server.';
          this.setStatus('error', msg);
        }
      }
      throw err;
    } finally {
      if (this.activeConnectPromise === promise) {
        this.activeConnectPromise = null;
        this.activeConnectKey = null;
      }
    }
  }

  private async runInitialConnectWithRetries(gen: number): Promise<WelcomeSnapshot> {
    const remote = !isLocalEndpoint(this.endpoint);
    const maxAttempts = remote ? 3 : 2;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (!this.isAttemptActive(gen)) {
        throw new Error('Connection attempt cancelled.');
      }
      try {
        return await this.establishConnection(false, gen);
      } catch (err) {
        lastError = err;
        if (!this.isAttemptActive(gen) || !isTransientConnectionError(err) || attempt >= maxAttempts - 1) {
          break;
        }
        const message = String((err as { message?: unknown })?.message ?? '').toLowerCase();
        // Keep local connection-refused fast unless the server responded with transient 502/503/504/404 startup errors
        const isTransientGatewayStatus =
          message.includes('502') ||
          message.includes('503') ||
          message.includes('504') ||
          message.includes('404') ||
          message.includes('wake');
        if (!remote && !isTransientGatewayStatus) {
          break;
        }
        this.setStatus('connecting', 'Server starting up — retrying connection...');
        const waited = await this.cancellableSleep(1500 + Math.round(Math.random() * 750), gen);
        if (!waited) {
          throw new Error('Connection attempt cancelled.');
        }
      }
    }

    if (this.isAttemptActive(gen)) {
      const msg = (lastError as { message?: string })?.message || 'Unable to connect to global multiplayer server.';
      this.setStatus('error', msg);
    }
    throw lastError;
  }

  private async wakeServerIfNeeded(gen: number, isReconnect: boolean): Promise<void> {
    const healthUrl = resolveHealthCheckHttpUrl(this.endpoint);
    if (!healthUrl || typeof fetch !== 'function') return;

    const remote = !isLocalEndpoint(this.endpoint);
    const maxWaitMs = remote
      ? isReconnect
        ? RECONNECT_WAKE_MAX_WAIT_MS
        : INITIAL_WAKE_MAX_WAIT_MS
      : 6_000;

    const wakeNoticeTimer = globalThis.setTimeout(() => {
      if (this.isAttemptActive(gen)) {
        this.handlers.onNotice?.('Waking global server (may take up to 50s on free tier)...');
      }
    }, 2800);

    const startedAt = Date.now();
    try {
      while (this.isAttemptActive(gen) && Date.now() - startedAt < maxWaitMs) {
        const controller = new AbortController();
        this.activeAbortController = controller;
        const reqTimeout = globalThis.setTimeout(() => controller.abort(), remote ? HEALTH_REQUEST_TIMEOUT_MS : 2500);

        try {
          const res = await fetch(healthUrl, {
            method: 'GET',
            mode: 'cors',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (res.ok) {
            return;
          }
          // Retry transient 502/503/504 cold-start gateway responses; break immediately on permanent 4xx
          if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
            return;
          }
        } catch {
          // On localhost connection refused, avoid stalling when no local server is running
          if (!remote) {
            return;
          }
        } finally {
          globalThis.clearTimeout(reqTimeout);
          if (this.activeAbortController === controller) {
            this.activeAbortController = null;
          }
        }

        if (!this.isAttemptActive(gen)) return;
        const ok = await this.cancellableSleep(remote ? 2200 + Math.round(Math.random() * 600) : 600, gen);
        if (!ok) return;
      }
    } finally {
      globalThis.clearTimeout(wakeNoticeTimer);
    }
  }

  private async leaveRoomSafely(room: Room<any, ServerWorldStateLike>): Promise<void> {
    try {
      await room.leave(true);
    } catch {
      // Ignore already-closed room teardown errors
    }
  }

  private async establishConnection(isReconnect: boolean, gen: number): Promise<WelcomeSnapshot> {
    if (!this.isAttemptActive(gen)) {
      throw new Error('Connection attempt cancelled.');
    }

    this.setStatus(isReconnect ? 'reconnecting' : 'connecting', null);

    try {
      await this.wakeServerIfNeeded(gen, isReconnect);
      if (!this.isAttemptActive(gen)) {
        throw new Error('Connection attempt cancelled.');
      }

      if (this.room) {
        const oldRoom = this.room;
        this.room = null;
        this.cleanupRoomListeners();
        await this.leaveRoomSafely(oldRoom);
        if (!this.isAttemptActive(gen)) {
          throw new Error('Connection attempt cancelled.');
        }
      }

      if (!this.client) {
        // Backend CORS uses credentials: false; override @colyseus/sdk default ("include")
        // while preserving headers, JSON body, and other request options for all matchmaking calls.
        this.client = new Client(this.endpoint, {
          fetchFn: (url, init) =>
            globalThis.fetch(url, {
              ...init,
              credentials: 'omit',
            }),
        });
      }

      const joinOptions: Record<string, string> = {
        nickname: this.lastNickname,
        playerKey: getOrCreatePlayerKey(),
      };
      if (this.lastAdminPasscode) {
        joinOptions.adminPasscode = this.lastAdminPasscode;
      }

      // Connect exclusively to the single shared public world instance
      let room: Room<any, ServerWorldStateLike>;
      try {
        room = await this.client.joinById<ServerWorldStateLike>(PUBLIC_ROOM_ID, joinOptions);
      } catch (err: any) {
        if (!this.isAttemptActive(gen)) {
          throw new Error('Connection attempt cancelled.');
        }
        const message = String(err?.message || '').toLowerCase();
        // Fallback if server is still bootstrapping the singleton room on wake-up
        if (message.includes('not found') || message.includes('404')) {
          room = await this.client.joinOrCreate<ServerWorldStateLike>(PUBLIC_ROOM_NAME, joinOptions);
        } else {
          throw err;
        }
      }

      if (!this.isAttemptActive(gen)) {
        await this.leaveRoomSafely(room);
        throw new Error('Connection attempt cancelled.');
      }

      if (room.roomId !== PUBLIC_ROOM_ID) {
        await this.leaveRoomSafely(room);
        throw new Error(`Unexpected room "${room.roomId}" instead of "${PUBLIC_ROOM_ID}".`);
      }

      // Fresh server room session: clear stale block seq & chunk caches; preserve pending player state across reconnects
      if (!isReconnect) {
        this.clearPendingPlayerStateTimer();
      } else if (this.pendingPlayerStateTimer !== null) {
        globalThis.clearTimeout(this.pendingPlayerStateTimer);
        this.pendingPlayerStateTimer = null;
      }
      this.room = room;
      this.localSessionId = room.sessionId;
      this.reconnectAttempts = 0;
      this.requestedChunks.clear();
      this.pendingEdits.clear();
      this.lastAppliedSeq.clear();
      this.lastSentMove = null;
      this.lastSentPlayerStateSig = '';
      this.lastPlayerStateSentAt = 0;

      // Short seat-token recovery for transient socket blips; full rejoin handles server restarts
      room.reconnection.enabled = true;
      room.reconnection.maxRetries = 2;

      this.attachRoomHandlers(room);
      const welcomePromise = this.waitForWelcome(room);
      room.send('request_welcome');

      const welcome = await welcomePromise;
      if (!this.isAttemptActive(gen) || this.room !== room) {
        if (this.room === room) this.room = null;
        this.cleanupRoomListeners();
        await this.leaveRoomSafely(room);
        throw new Error('Connection attempt cancelled.');
      }

      this.serverTimeOfDay = welcome.timeOfDay;
      this.setStatus('connected', null);
      this.startKeepAliveTimer();

      if (isReconnect) {
        // Run reconnect hook (which clears stale remote models in App.tsx) before spawning current room roster
        this.handlers.onReconnected?.(welcome);
      }
      this.emitExistingRemotePlayers(room);
      return welcome;
    } catch (err: any) {
      this.clearKeepAliveTimer();
      throw err;
    }
  }

  private waitForWelcome(room: Room<any, ServerWorldStateLike>): Promise<WelcomeSnapshot> {
    if (this.room !== room) {
      return Promise.reject(new Error('Room closed before welcome handshake.'));
    }
    return new Promise((resolve, reject) => {
      const entry = {
        resolve: (payload: WelcomeSnapshot) => {
          globalThis.clearTimeout(entry.timer);
          resolve(payload);
        },
        reject: (err: Error) => {
          globalThis.clearTimeout(entry.timer);
          reject(err);
        },
        timer: globalThis.setTimeout(() => {
          const idx = this.welcomeWaiters.indexOf(entry);
          if (idx !== -1) this.welcomeWaiters.splice(idx, 1);
          reject(new Error('Timed out waiting for world welcome handshake.'));
        }, WELCOME_TIMEOUT_MS),
      };
      this.welcomeWaiters.push(entry);
    });
  }

  private rejectWelcomeWaiters(err: Error): void {
    if (this.welcomeWaiters.length === 0) return;
    const waiters = this.welcomeWaiters.splice(0, this.welcomeWaiters.length);
    for (const waiter of waiters) {
      waiter.reject(err);
    }
  }

  private resolveChunkWaiters(): void {
    if (this.pendingChunkWaiters.length === 0) return;
    const waiters = this.pendingChunkWaiters.splice(0, this.pendingChunkWaiters.length);
    for (const resolve of waiters) resolve();
  }

  private emitExistingRemotePlayers(room: Room<any, ServerWorldStateLike>): void {
    if (this.room !== room) return;
    const state = room.state;
    if (!state?.players) return;

    this.handlers.onOnlineCountChange?.(state.players.size);
    this.emitRosterSnapshot(room);
    this.emitChatHistorySnapshot(room);

    state.players.forEach((p, sid) => {
      this.bindPlayerListeners(room, p, sid);
      if (sid !== this.localSessionId) {
        this.handlers.onPlayerJoin?.(toRemoteSnapshot(sid, p));
      }
    });

    if (state.weather) {
      this.handlers.onWeatherSync?.(state.weather as WeatherType);
    }
    state.mobs?.forEach((m, id) => {
      this.bindMobListeners(room, m, id);
      this.handlers.onMobAdd?.(toRemoteMob(id, m));
    });
    state.projectiles?.forEach((pr, id) => {
      this.bindProjectileListeners(room, pr, id);
      this.handlers.onProjectileAdd?.(toRemoteProjectile(id, pr));
    });
    state.itemDrops?.forEach((d, id) => {
      this.bindItemDropListeners(room, d, id);
      this.handlers.onItemDropAdd?.(toRemoteItemDrop(id, d));
    });
    state.vehicles?.forEach((v, id) => {
      this.bindVehicleListeners(room, v, id);
      this.handlers.onVehicleAdd?.(toRemoteVehicle(id, v));
    });
  }

  private bindPlayerListeners(
    room: Room<any, ServerWorldStateLike>,
    player: ServerPlayerSchemaLike,
    sessionId: string
  ): void {
    const $ = getStateCallbacks<ServerWorldStateLike>(room);
    const prevChangeDetach = this.playerChangeDetachers.get(sessionId);
    if (prevChangeDetach) {
      try {
        prevChangeDetach();
      } catch {
        // Ignore stale callback detach
      }
    }
    const detachChange = $(player).onChange(() => {
      if (this.room !== room) return;
      this.emitRosterSnapshot(room);
      if (sessionId === this.localSessionId) {
        if (typeof player.level === 'number' && typeof player.experience === 'number') {
          this.handlers.onLocalProgressionSync?.(player.level, player.experience);
        }
        if (typeof player.isSitting === 'boolean' || typeof player.isSleeping === 'boolean') {
          this.handlers.onLocalPostureSync?.(
            Boolean(player.isSitting),
            Boolean(player.isSleeping),
            Number.isFinite(player.x) ? player.x : 0,
            Number.isFinite(player.y) ? player.y : 42,
            Number.isFinite(player.z) ? player.z : 0
          );
        }
      } else {
        this.handlers.onPlayerUpdate?.(toRemoteSnapshot(sessionId, player));
      }
    });
    this.playerChangeDetachers.set(sessionId, detachChange);
  }

  private bindMobListeners(
    room: Room<any, ServerWorldStateLike>,
    mob: ServerMobSchemaLike,
    id: string
  ): void {
    const $ = getStateCallbacks<ServerWorldStateLike>(room);
    const key = `mob:${id}`;
    this.entityChangeDetachers.get(key)?.();
    const detachCh = $(mob).onChange(() => {
      if (this.room !== room) return;
      this.handlers.onMobUpdate?.(toRemoteMob(id, mob));
    });
    this.entityChangeDetachers.set(key, detachCh);
  }

  private bindProjectileListeners(
    room: Room<any, ServerWorldStateLike>,
    proj: ServerProjectileSchemaLike,
    id: string
  ): void {
    const $ = getStateCallbacks<ServerWorldStateLike>(room);
    const key = `proj:${id}`;
    this.entityChangeDetachers.get(key)?.();
    const detachCh = $(proj).onChange(() => {
      if (this.room !== room) return;
      this.handlers.onProjectileUpdate?.(toRemoteProjectile(id, proj));
    });
    this.entityChangeDetachers.set(key, detachCh);
  }

  private bindItemDropListeners(
    room: Room<any, ServerWorldStateLike>,
    drop: ServerItemDropSchemaLike,
    id: string
  ): void {
    const $ = getStateCallbacks<ServerWorldStateLike>(room);
    const key = `drop:${id}`;
    this.entityChangeDetachers.get(key)?.();
    const detachCh = $(drop).onChange(() => {
      if (this.room !== room) return;
      this.handlers.onItemDropUpdate?.(toRemoteItemDrop(id, drop));
    });
    this.entityChangeDetachers.set(key, detachCh);
  }

  private bindVehicleListeners(
    room: Room<any, ServerWorldStateLike>,
    veh: ServerVehicleSchemaLike,
    id: string
  ): void {
    const $ = getStateCallbacks<ServerWorldStateLike>(room);
    const key = `veh:${id}`;
    this.entityChangeDetachers.get(key)?.();
    const detachCh = $(veh).onChange(() => {
      if (this.room !== room) return;
      this.handlers.onVehicleUpdate?.(toRemoteVehicle(id, veh));
    });
    this.entityChangeDetachers.set(key, detachCh);
  }

  private emitRosterSnapshot(room: Room<any, ServerWorldStateLike>): void {
    if (this.room !== room) return;
    const playersMap = room.state?.players;
    if (!playersMap) return;

    const roster: OnlinePlayerEntry[] = [];
    playersMap.forEach((p, sid) => {
      const role: PlayerRole = p.role === 'admin' ? 'admin' : 'player';
      roster.push({
        sessionId: sid,
        nickname: p.nickname || 'Player',
        role,
        gameMode: (p.gameMode as GameMode) || 'survival',
        isFlying: Boolean(p.isFlying),
        isLocal: sid === this.localSessionId,
        health: typeof p.health === 'number' && Number.isFinite(p.health) ? p.health : 20,
        kills: typeof p.kills === 'number' && Number.isFinite(p.kills) ? p.kills : 0,
        deaths: typeof p.deaths === 'number' && Number.isFinite(p.deaths) ? p.deaths : 0,
        isDead: Boolean(p.isDead),
        isSpawnProtected: role === 'admin' ? false : Boolean(p.isSpawnProtected),
        appearanceJson: typeof p.appearanceJson === 'string' ? p.appearanceJson : undefined,
        appearanceSeq: typeof p.appearanceSeq === 'number' && Number.isFinite(p.appearanceSeq) ? p.appearanceSeq : 0,
        profileCompleted: Boolean(p.profileCompleted),
      });
    });

    roster.sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
      return a.nickname.localeCompare(b.nickname);
    });

    this.handlers.onOnlineCountChange?.(roster.length);
    this.handlers.onPlayersRosterChange?.(roster);
  }

  private emitChatHistorySnapshot(room: Room<any, ServerWorldStateLike>): void {
    if (this.room !== room) return;
    const rawMessages = room.state?.chatMessages;
    if (!rawMessages) return;

    const history: GlobalChatMessage[] = [];
    for (const m of rawMessages) {
      if (!m || typeof m.message !== 'string' || !m.message.trim()) continue;
      history.push({
        id: `srv_${m.id}`,
        serverId: m.id,
        senderName: m.senderName || 'Player',
        role: m.role === 'admin' ? 'admin' : m.role === 'system' ? 'system' : 'player',
        message: m.message,
        createdAt: typeof m.createdAt === 'number' && m.createdAt > 0 ? m.createdAt : Date.now(),
        isSystem: m.role === 'system',
      });
    }
    this.handlers.onChatHistory?.(history);
  }

  private attachRoomHandlers(room: Room<any, ServerWorldStateLike>): void {
    this.cleanupRoomListeners();

    const $ = getStateCallbacks<ServerWorldStateLike>(room);

    const detachAdd = $(room.state).players.onAdd((player, sessionId) => {
      if (this.room !== room) return;
      this.emitRosterSnapshot(room);
      this.bindPlayerListeners(room, player, sessionId);
      if (sessionId !== this.localSessionId) {
        this.handlers.onPlayerJoin?.(toRemoteSnapshot(sessionId, player));
      }
    }, false);
    this.detachCallbacks.push(detachAdd);

    const detachRemove = $(room.state).players.onRemove((_player, sessionId) => {
      const changeDetach = this.playerChangeDetachers.get(sessionId);
      if (changeDetach) {
        try {
          changeDetach();
        } catch {
          // Ignore already-detached callback
        }
        this.playerChangeDetachers.delete(sessionId);
      }
      if (this.room !== room) return;
      this.emitRosterSnapshot(room);
      if (sessionId !== this.localSessionId) {
        this.handlers.onPlayerLeave?.(sessionId);
      }
    });
    this.detachCallbacks.push(detachRemove);

    const detachTime = $(room.state).listen('timeOfDay', (value) => {
      if (this.room !== room) return;
      if (typeof value === 'number' && Number.isFinite(value)) {
        this.serverTimeOfDay = value;
        this.handlers.onTimeSync?.(value);
      }
    });
    this.detachCallbacks.push(detachTime);

    const detachOnline = $(room.state).listen('onlineCount', (count) => {
      if (this.room !== room) return;
      if (typeof count === 'number') {
        this.handlers.onOnlineCountChange?.(count);
      }
    });
    this.detachCallbacks.push(detachOnline);

    const detachWeather = $(room.state).listen('weather', (value) => {
      if (this.room !== room) return;
      if (typeof value === 'string' && value) {
        this.handlers.onWeatherSync?.(value as WeatherType);
      }
    });
    this.detachCallbacks.push(detachWeather);

    const reqCallbacks = $(room.state as Required<ServerWorldStateLike>);

    if (room.state.mobs) {
      const detachMobAdd = reqCallbacks.mobs.onAdd((mob, id) => {
        if (this.room !== room) return;
        this.bindMobListeners(room, mob, id);
        this.handlers.onMobAdd?.(toRemoteMob(id, mob));
      }, false);
      const detachMobRemove = reqCallbacks.mobs.onRemove((_mob, id) => {
        const key = `mob:${id}`;
        this.entityChangeDetachers.get(key)?.();
        this.entityChangeDetachers.delete(key);
        if (this.room !== room) return;
        this.handlers.onMobRemove?.(id);
      });
      this.detachCallbacks.push(detachMobAdd, detachMobRemove);
    }

    if (room.state.projectiles) {
      const detachProjAdd = reqCallbacks.projectiles.onAdd((proj, id) => {
        if (this.room !== room) return;
        this.bindProjectileListeners(room, proj, id);
        this.handlers.onProjectileAdd?.(toRemoteProjectile(id, proj));
      }, false);
      const detachProjRemove = reqCallbacks.projectiles.onRemove((_proj, id) => {
        const key = `proj:${id}`;
        this.entityChangeDetachers.get(key)?.();
        this.entityChangeDetachers.delete(key);
        if (this.room !== room) return;
        this.handlers.onProjectileRemove?.(id);
      });
      this.detachCallbacks.push(detachProjAdd, detachProjRemove);
    }

    if (room.state.itemDrops) {
      const detachDropAdd = reqCallbacks.itemDrops.onAdd((drop, id) => {
        if (this.room !== room) return;
        this.bindItemDropListeners(room, drop, id);
        this.handlers.onItemDropAdd?.(toRemoteItemDrop(id, drop));
      }, false);
      const detachDropRemove = reqCallbacks.itemDrops.onRemove((_drop, id) => {
        const key = `drop:${id}`;
        this.entityChangeDetachers.get(key)?.();
        this.entityChangeDetachers.delete(key);
        if (this.room !== room) return;
        this.handlers.onItemDropRemove?.(id);
      });
      this.detachCallbacks.push(detachDropAdd, detachDropRemove);
    }

    if (room.state.vehicles) {
      const detachVehAdd = reqCallbacks.vehicles.onAdd((veh, id) => {
        if (this.room !== room) return;
        this.bindVehicleListeners(room, veh, id);
        this.handlers.onVehicleAdd?.(toRemoteVehicle(id, veh));
      }, false);
      const detachVehRemove = reqCallbacks.vehicles.onRemove((_veh, id) => {
        const key = `veh:${id}`;
        this.entityChangeDetachers.get(key)?.();
        this.entityChangeDetachers.delete(key);
        if (this.room !== room) return;
        this.handlers.onVehicleRemove?.(id);
      });
      this.detachCallbacks.push(detachVehAdd, detachVehRemove);
    }

    room.onMessage('welcome', (payload: WelcomeSnapshot) => {
      if (this.room !== room) return;
      if (typeof payload?.timeOfDay === 'number' && Number.isFinite(payload.timeOfDay)) {
        this.serverTimeOfDay = payload.timeOfDay;
      }
      if (this.welcomeWaiters.length > 0) {
        const waiters = this.welcomeWaiters.splice(0, this.welcomeWaiters.length);
        for (const waiter of waiters) {
          waiter.resolve(payload);
        }
      }
    });

    room.onMessage('error_notice', (payload: { message?: string }) => {
      if (this.room !== room) return;
      if (payload?.message) {
        this.handlers.onNotice?.(payload.message);
      }
    });

    room.onMessage('customization_saved', (payload: CustomizationSavedPayload) => {
      if (this.room !== room) return;
      this.handlers.onCustomizationSaved?.(payload);
      this.emitRosterSnapshot(room);
    });

    room.onMessage('customization_error', (payload: { reason?: string; field?: string }) => {
      if (this.room !== room) return;
      this.handlers.onCustomizationError?.(payload?.reason || 'Unable to save appearance.', payload?.field);
    });

    room.onMessage(
      'customization_updated',
      (payload: {
        sessionId?: string;
        nickname?: string;
        appearanceJson?: string;
        appearanceSeq?: number;
        profileCompleted?: boolean;
      }) => {
        if (this.room !== room || !payload?.sessionId) return;
        this.handlers.onCustomizationUpdated?.({
          sessionId: payload.sessionId,
          nickname: payload.nickname || 'Player',
          appearanceJson: payload.appearanceJson || '',
          appearanceSeq:
            typeof payload.appearanceSeq === 'number' && Number.isFinite(payload.appearanceSeq)
              ? payload.appearanceSeq
              : undefined,
          profileCompleted: Boolean(payload.profileCompleted),
        });
        this.emitRosterSnapshot(room);
      }
    );

    room.onMessage('player_emote', (payload: PlayerEmoteEventPayload) => {
      if (this.room !== room || !payload?.sessionId) return;
      this.handlers.onPlayerEmote?.(payload);
    });

    room.onMessage(
      'chat_message',
      (payload: {
        id?: number;
        senderName?: string;
        role?: string;
        message?: string;
        createdAt?: number;
        isSystem?: boolean;
      }) => {
        if (this.room !== room) return;
        if (!payload || typeof payload.message !== 'string' || !payload.message.trim()) return;
        const isSystem = Boolean(payload.isSystem || payload.role === 'system');
        const createdAt =
          typeof payload.createdAt === 'number' && payload.createdAt > 0 ? payload.createdAt : Date.now();
        const serverId = typeof payload.id === 'number' ? payload.id : undefined;
        const msgId = isSystem
          ? `sys_${createdAt}_${Math.random().toString(36).slice(2, 7)}`
          : serverId !== undefined
          ? `srv_${serverId}`
          : `msg_${createdAt}_${Math.random().toString(36).slice(2, 7)}`;

        this.handlers.onChatMessage?.({
          id: msgId,
          serverId,
          senderName: payload.senderName || (isSystem ? 'SERVER' : 'Player'),
          role: isSystem ? 'system' : payload.role === 'admin' ? 'admin' : 'player',
          message: payload.message,
          createdAt,
          isSystem,
        });
      }
    );

    room.onMessage(
      'role_state',
      (payload: { role?: PlayerRole; gameMode?: GameMode; isFlying?: boolean }) => {
        if (this.room !== room) return;
        if (payload?.role && payload?.gameMode) {
          this.handlers.onRoleUpdate?.(payload.role, payload.gameMode, Boolean(payload.isFlying));
        }
      }
    );

    // Real-time block synchronization with echo prevention and deterministic seq convergence
    room.onMessage('block_batch', (payload: BlockBatchInboundPayload) => {
      if (this.room !== room) return;
      if (!payload || !Array.isArray(payload.changes) || payload.changes.length === 0) return;

      // Double echo guard: non-TNT actor broadcasts skip own actorSessionId
      if (payload.actorSessionId && payload.actorSessionId === this.localSessionId && payload.source !== 'tnt') {
        return;
      }

      const seq = typeof payload.seq === 'number' ? payload.seq : undefined;
      const toApply: NetworkBlockDelta[] = [];

      for (let i = 0; i < payload.changes.length; i++) {
        const c = payload.changes[i];
        const key = this.coordKey(c.x, c.y, c.z);

        if (seq !== undefined) {
          const prevSeq = this.lastAppliedSeq.get(key) ?? 0;
          if (seq <= prevSeq) continue;
          this.lastAppliedSeq.set(key, seq);
        }

        const pending = this.pendingEdits.get(key);
        const isServerAuthSource =
          payload.source === 'tnt' ||
          payload.source === 'gravity' ||
          payload.source === 'fluid' ||
          payload.source === 'worldedit';
        if (pending && !isServerAuthSource) {
          // Remote player edit landed before our unacked optimistic edit: update fallback and await our ack/reject
          pending.oldType = c.type;
          continue;
        }
        if (pending && isServerAuthSource) {
          this.pendingEdits.delete(key);
        }

        toApply.push(c);
      }

      this.pruneCaches();
      if (toApply.length > 0) {
        this.handlers.onBlockBatch?.(toApply, payload.source);
      }
    });

    room.onMessage('block_ack', (payload: BlockAckInboundPayload) => {
      if (this.room !== room) return;
      if (!payload || !Array.isArray(payload.changes)) return;
      const toEnsure: NetworkBlockDelta[] = [];
      for (let i = 0; i < payload.changes.length; i++) {
        const c = payload.changes[i];
        const key = this.coordKey(c.x, c.y, c.z);
        const prevSeq = this.lastAppliedSeq.get(key) ?? 0;
        if (payload.seq > prevSeq) {
          this.lastAppliedSeq.set(key, payload.seq);
        }
        const pending = this.pendingEdits.get(key);
        if (pending && pending.newType === c.type) {
          this.pendingEdits.delete(key);
        }
        if (payload.seq >= prevSeq) {
          toEnsure.push(c);
        }
      }
      if (toEnsure.length > 0 && toEnsure.length <= 64) {
        this.handlers.onBlockBatch?.(toEnsure, 'build');
      }
      this.pruneCaches();
    });

    room.onMessage('block_reject', (payload: BlockRejectInboundPayload) => {
      if (this.room !== room) return;
      if (!payload || !Array.isArray(payload.changes)) return;
      const rollbacks: NetworkBlockDelta[] = [];
      for (let i = 0; i < payload.changes.length; i++) {
        const c = payload.changes[i];
        const key = this.coordKey(c.x, c.y, c.z);
        const pending = this.pendingEdits.get(key);
        if (pending) {
          rollbacks.push({ x: c.x, y: c.y, z: c.z, type: pending.oldType });
          this.pendingEdits.delete(key);
        }
      }
      this.handlers.onBlockRollback?.(rollbacks, payload.reason);
    });

    room.onMessage('chunk_mods', (payload: ChunkModsInboundPayload) => {
      if (this.room !== room) return;
      const hasBlocks = Boolean(payload && Array.isArray(payload.blocks) && payload.blocks.length > 0);
      const hasDecor = Boolean(payload && Array.isArray(payload.decor) && payload.decor.length > 0);
      if (hasBlocks || hasDecor) {
        this.handlers.onChunkMods?.(payload.blocks ?? [], payload.decor);
      }
      this.resolveChunkWaiters();
    });

    room.onMessage(
      'decor_sync',
      (payload: { x?: number; y?: number; z?: number; type?: BlockType; meta?: DecorStateData | null }) => {
        if (this.room !== room) return;
        if (
          payload &&
          typeof payload.x === 'number' &&
          typeof payload.y === 'number' &&
          typeof payload.z === 'number' &&
          typeof payload.type === 'number'
        ) {
          this.handlers.onDecorSync?.({
            x: payload.x,
            y: payload.y,
            z: payload.z,
            type: payload.type,
            meta: payload.meta ?? null,
          });
        }
      }
    );

    room.onMessage('sleep_vote', (payload: SleepVoteState) => {
      if (this.room !== room) return;
      if (payload && typeof payload.sleepingCount === 'number') {
        this.handlers.onSleepVote?.(payload);
      }
    });

    room.onMessage(
      'respawn_point_updated',
      (payload: RespawnPointData | { respawnPoint?: RespawnPointData | null } | null) => {
        if (this.room !== room) return;
        if (!payload) {
          this.handlers.onRespawnPointUpdated?.(null);
        } else if ('respawnPoint' in payload) {
          this.handlers.onRespawnPointUpdated?.(payload.respawnPoint ?? null);
        } else if ('bedX' in payload && typeof payload.bedX === 'number') {
          this.handlers.onRespawnPointUpdated?.(payload);
        }
      }
    );

    room.onMessage('bell_ring', (payload: { x: number; y: number; z: number; actorSessionId?: string }) => {
      if (this.room !== room) return;
      if (payload && Number.isFinite(payload.x) && Number.isFinite(payload.y) && Number.isFinite(payload.z)) {
        this.handlers.onBellRing?.(payload.x, payload.y, payload.z, payload.actorSessionId);
      }
    });

    room.onMessage('tnt_primed', (payload: TntPrimedInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onTntPrimed?.(payload);
    });

    room.onMessage('tnt_explode', (payload: TntExplodeInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onTntExplode?.(payload);
    });

    room.onMessage('pvp_hit', (payload: PvpHitInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onPvpHit?.(payload);
    });

    room.onMessage('pvp_death', (payload: PvpDeathInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onPvpDeath?.(payload);
    });

    room.onMessage('pvp_respawn', (payload: PvpRespawnInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onPvpRespawn?.(payload);
    });

    room.onMessage('admin_wardens', (payload: { wardens?: AdminWardenEntry[] }) => {
      if (this.room !== room) return;
      if (payload && Array.isArray(payload.wardens)) {
        this.handlers.onAdminWardensSync?.(payload.wardens);
      }
    });

    room.onMessage('warden_presence', (payload: WardenPresencePayload) => {
      if (this.room !== room) return;
      if (payload && typeof payload.count === 'number') {
        this.handlers.onWardenPresenceSync?.({
          count: Math.max(0, Math.floor(payload.count)),
          active: Boolean(payload.active && payload.count > 0),
        });
      }
    });

    room.onMessage('container_state', (payload: ContainerStateInbound) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onContainerState?.(payload);
    });

    room.onMessage('container_closed', (payload: ContainerClosedInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onContainerClosed?.(payload);
    });

    room.onMessage(
      'inventory_sync',
      (payload: { inventoryJson?: string; ackedClientInvSeq?: number; reason?: string }) => {
        if (this.room !== room) return;
        if (typeof payload?.inventoryJson === 'string') {
          this.handlers.onInventorySync?.(
            payload.inventoryJson,
            payload.ackedClientInvSeq,
            payload.reason
          );
        }
      }
    );

    room.onMessage('xp_sync', (payload: { level?: number; experience?: number }) => {
      if (this.room !== room) return;
      if (
        payload &&
        typeof payload.level === 'number' &&
        Number.isFinite(payload.level) &&
        typeof payload.experience === 'number' &&
        Number.isFinite(payload.experience)
      ) {
        this.handlers.onLocalProgressionSync?.(payload.level, payload.experience);
      }
    });

    room.onMessage('player_teleport', (payload: { x: number; y: number; z: number; cause?: string }) => {
      if (this.room !== room) return;
      if (payload && Number.isFinite(payload.x) && Number.isFinite(payload.y) && Number.isFinite(payload.z)) {
        this.handlers.onPlayerTeleport?.(payload.x, payload.y, payload.z, payload.cause);
      }
    });

    room.onMessage('lightning_fx', (payload: LightningFxInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onLightningFx?.(payload);
    });

    room.onMessage('player_fx', (payload: PlayerFxInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onPlayerFx?.(payload);
    });

    room.onMessage('mob_hit', (payload: MobHitInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onMobHit?.(payload);
    });

    room.onMessage('boss_defeated', (payload: BossDefeatedInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onBossDefeated?.(payload);
    });

    room.onMessage('item_pickup', (payload: ItemPickupInboundPayload) => {
      if (this.room !== room) return;
      if (payload) this.handlers.onItemPickup?.(payload);
    });

    room.onDrop(() => {
      if (this.room !== room) return;
      this.clearKeepAliveTimer();
      if (this.shouldStayConnected) {
        this.setStatus('reconnecting', 'Connection interrupted, reconnecting...');
      }
    });

    room.onReconnect(() => {
      if (this.room !== room) return;
      const gen = this.connectionGeneration;
      // Same server room instance preserved: keep lastAppliedSeq intact so in-flight seq ordering holds
      this.requestedChunks.clear();
      this.setStatus('connected', null);
      this.flushPendingPlayerState();
      this.startKeepAliveTimer();

      const welcomePromise = this.waitForWelcome(room);
      room.send('request_welcome');
      void welcomePromise
        .then((welcome) => {
          if (!this.isAttemptActive(gen) || this.room !== room) return;
          this.handlers.onReconnected?.(welcome);
          this.emitExistingRemotePlayers(room);
        })
        .catch(() => {
          if (this.room === room) {
            this.emitExistingRemotePlayers(room);
          }
        });
    });

    room.onLeave((code) => {
      if (this.room !== room) {
        return;
      }
      this.room = null;
      this.clearKeepAliveTimer();
      this.cleanupRoomListeners();
      this.rejectWelcomeWaiters(new Error('Room connection closed.'));
      this.resolveChunkWaiters();

      if (!this.shouldStayConnected || code === CloseCode.CONSENTED) {
        this.setStatus('disconnected', null);
        return;
      }

      // Close code 4000 indicates this playerKey joined from a newer tab/device; stop auto-reconnect to prevent ping-pong loops
      if (code === 4000) {
        this.shouldStayConnected = false;
        const msg = 'Session opened in another tab or device. Reconnect paused.';
        this.setStatus('disconnected', msg);
        this.handlers.onNotice?.(msg);
        return;
      }

      this.setStatus('reconnecting', 'Disconnected from global world. Reconnecting...');
      this.scheduleReconnection();
    });

    room.onError((_code, message) => {
      if (this.room !== room) return;
      if (message) {
        this.handlers.onNotice?.(message);
      }
    });
  }

  private pruneCaches(): void {
    const now = Date.now();
    if (this.pendingEdits.size > 4096) {
      this.pendingEdits.forEach((v, k) => {
        if (now - v.ts > 15_000) this.pendingEdits.delete(k);
      });
      if (this.pendingEdits.size > 6000) {
        this.pendingEdits.clear();
      }
    }
    if (this.lastAppliedSeq.size > 12000) {
      const excess = this.lastAppliedSeq.size - 8000;
      let removed = 0;
      for (const k of this.lastAppliedSeq.keys()) {
        this.lastAppliedSeq.delete(k);
        if (++removed >= excess) break;
      }
    }
  }

  private computeReconnectDelayMs(attempt: number): number {
    const base = Math.min(30_000, 1200 * Math.pow(1.6, Math.min(attempt, 8)));
    const jitterFactor = 0.75 + Math.random() * 0.5;
    return Math.round(base * jitterFactor);
  }

  private scheduleReconnection(): void {
    if (!this.shouldStayConnected || this.reconnectTimer !== null || this.activeConnectPromise !== null) {
      return;
    }

    // Never permanently give up on transient drops; slow backoff continues automatically + manual retryConnection() stays available
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const delayMs = isOffline ? 15_000 : this.computeReconnectDelayMs(this.reconnectAttempts);
    this.reconnectAttempts++;

    if (isOffline) {
      this.setStatus('reconnecting', 'Browser offline — waiting for network...');
    }

    const gen = this.connectionGeneration;
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isAttemptActive(gen) || this.activeConnectPromise !== null) return;
      void this.runReconnectAttempt(gen).catch(() => {
        // Retry scheduling / error transition handled inside runReconnectAttempt
      });
    }, delayMs);
  }

  private startKeepAliveTimer(): void {
    this.clearKeepAliveTimer();
    if (isLocalEndpoint(this.endpoint) || typeof fetch !== 'function') return;
    const healthUrl = resolveHealthCheckHttpUrl(this.endpoint);
    if (!healthUrl) return;

    // Only keep Render Free awake while an active game session is connected
    this.keepAliveTimer = globalThis.setInterval(() => {
      if (!this.room || this.status !== 'connected') return;
      void fetch(healthUrl, { method: 'GET', mode: 'cors', cache: 'no-store' }).catch(() => {});
    }, KEEPALIVE_INTERVAL_MS);
  }

  private clearKeepAliveTimer(): void {
    if (this.keepAliveTimer !== null) {
      globalThis.clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private clearPendingPlayerStateTimer(): void {
    if (this.pendingPlayerStateTimer !== null) {
      globalThis.clearTimeout(this.pendingPlayerStateTimer);
      this.pendingPlayerStateTimer = null;
    }
    this.pendingPlayerStatePayload = null;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private cleanupRoomListeners(): void {
    for (const detach of this.detachCallbacks) {
      try {
        detach();
      } catch {
        // Ignore already-detached callback
      }
    }
    this.detachCallbacks.length = 0;

    this.playerChangeDetachers.forEach((detach) => {
      try {
        detach();
      } catch {
        // Ignore already-detached callback
      }
    });
    this.playerChangeDetachers.clear();

    this.entityChangeDetachers.forEach((detach) => {
      try {
        detach();
      } catch {
        // Ignore already-detached callback
      }
    });
    this.entityChangeDetachers.clear();
  }

  public sendMove(payload: MoveOutboundPayload): void {
    if (!this.room || this.status !== 'connected') return;

    const now = performance.now();
    if (now - this.lastMoveSentAt < 50) return;

    const prev = this.lastSentMove;
    const heartbeatDue = now - this.lastMoveSentAt > 1200;
    const changed =
      !prev ||
      Math.abs(payload.x - prev.x) > 0.015 ||
      Math.abs(payload.y - prev.y) > 0.015 ||
      Math.abs(payload.z - prev.z) > 0.015 ||
      Math.abs(payload.yaw - prev.yaw) > 0.015 ||
      Math.abs(payload.pitch - prev.pitch) > 0.015 ||
      payload.isMoving !== prev.isMoving ||
      payload.isSneaking !== prev.isSneaking ||
      payload.isMining !== prev.isMining ||
      payload.isFlying !== prev.isFlying ||
      Boolean(payload.isSprinting) !== Boolean(prev.isSprinting) ||
      Boolean(payload.isDashing) !== Boolean(prev.isDashing) ||
      Boolean(payload.isSwimming) !== Boolean(prev.isSwimming) ||
      Boolean(payload.isBlocking) !== Boolean(prev.isBlocking) ||
      Boolean(payload.isSitting) !== Boolean(prev.isSitting) ||
      Boolean(payload.isSleeping) !== Boolean(prev.isSleeping) ||
      payload.hasArmor !== prev.hasArmor ||
      payload.hasHelmet !== prev.hasHelmet ||
      payload.heldItem !== prev.heldItem;

    if (!changed && !heartbeatDue) return;

    this.lastMoveSentAt = now;
    this.lastSentMove = { ...payload };
    this.safeSend('move', payload);
  }

  private safeSend(type: string, payload?: unknown): boolean {
    if (!this.room || this.status !== 'connected') return false;
    try {
      this.room.send(type, payload);
      return true;
    } catch (err) {
      console.warn(`[MultiplayerClient] Failed to send "${type}":`, err);
      return false;
    }
  }

  public sendBlockUpdate(
    x: number,
    y: number,
    z: number,
    type: BlockType,
    oldType?: BlockType,
    options?: { waterSource?: 'bucket' | 'static'; slotIndex?: number }
  ): void {
    if (!this.room || this.status !== 'connected') return;
    if (oldType !== undefined) {
      this.pendingEdits.set(this.coordKey(x, y, z), { oldType, newType: type, ts: Date.now() });
    }
    this.safeSend('block_update', {
      x,
      y,
      z,
      type,
      ...(options?.waterSource ? { waterSource: options.waterSource } : {}),
      ...(options?.slotIndex !== undefined ? { slotIndex: options.slotIndex } : {}),
    });
  }

  public sendBlockBatch(
    changes: { x: number; y: number; z: number; type: BlockType; oldType?: BlockType }[],
    source: Exclude<BlockNetworkSource, 'tnt'> = 'build'
  ): void {
    if (!this.room || this.status !== 'connected' || !changes || changes.length === 0) return;

    const now = Date.now();
    const maxPerPacket = source === 'worldedit' ? 2048 : 24;

    for (let offset = 0; offset < changes.length; offset += maxPerPacket) {
      const slice = changes.slice(offset, offset + maxPerPacket);
      const outbound: NetworkBlockDelta[] = [];
      for (let i = 0; i < slice.length; i++) {
        const item = slice[i];
        if (item.oldType !== undefined) {
          this.pendingEdits.set(this.coordKey(item.x, item.y, item.z), {
            oldType: item.oldType,
            newType: item.type,
            ts: now,
          });
        }
        outbound.push({ x: item.x, y: item.y, z: item.z, type: item.type });
      }
      this.safeSend('block_batch', { changes: outbound, source });
    }
  }

  public sendWorldEdit(
    action: 'fill' | 'hollow' | 'walls' | 'clear',
    pos1: { x: number; y: number; z: number },
    pos2: { x: number; y: number; z: number },
    blockType: BlockType
  ): void {
    if (!this.room || this.status !== 'connected') return;
    this.safeSend('worldedit', { action, pos1, pos2, blockType });
  }

  public sendTntIgnite(x: number, y: number, z: number): void {
    this.safeSend('tnt_ignite', { x, y, z });
  }

  public requestChunkMods(chunks: { cx: number; cz: number }[], force: boolean = false): boolean {
    if (!this.room || (this.status !== 'connected' && this.status !== 'connecting') || chunks.length === 0) {
      return false;
    }

    const toFetch: { cx: number; cz: number }[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const key = `${c.cx},${c.cz}`;
      if (!force && this.requestedChunks.has(key)) continue;
      this.requestedChunks.add(key);
      toFetch.push({ cx: c.cx, cz: c.cz });
    }

    if (toFetch.length === 0) return false;

    for (let offset = 0; offset < toFetch.length; offset += MAX_CHUNK_REQUEST_BATCH) {
      try {
        this.room.send('request_chunk_mods', {
          chunks: toFetch.slice(offset, offset + MAX_CHUNK_REQUEST_BATCH),
        });
      } catch (err) {
        console.warn('[MultiplayerClient] Failed to send "request_chunk_mods":', err);
        return false;
      }
    }
    return true;
  }

  public requestChunkModsAndWait(chunks: { cx: number; cz: number }[], timeoutMs: number = 800): Promise<void> {
    const sent = this.requestChunkMods(chunks, true);
    if (!sent) return Promise.resolve();

    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        globalThis.clearTimeout(timer);
        resolve();
      };
      const timer = globalThis.setTimeout(finish, timeoutMs);
      this.pendingChunkWaiters.push(finish);
    });
  }

  public sendAdminMode(gameMode?: GameMode, isFlying?: boolean): void {
    this.safeSend('admin_mode', { gameMode, isFlying });
  }

  public sendPvpAttack(targetSessionId: string, isCrit: boolean = false): void {
    if (!targetSessionId || targetSessionId === this.localSessionId) return;
    this.safeSend('pvp_attack', { targetSessionId, isCrit });
  }

  public sendPvpRespawn(): void {
    this.safeSend('pvp_respawn');
  }

  public sendPveHealth(kind: 'damage' | 'heal', amount: number, cause?: string): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.safeSend('pve_health', { kind, amount, cause });
  }

  public sendContainerOpen(x: number, y: number, z: number, kind: ContainerKind): void {
    this.safeSend('container_open', { x, y, z, kind });
  }

  public sendContainerClose(x: number, y: number, z: number): void {
    this.safeSend('container_close', { x, y, z });
  }

  public sendContainerAction(payload: {
    x: number;
    y: number;
    z: number;
    action:
      | 'chest_click'
      | 'chest_move'
      | 'chest_swap_with_inv'
      | 'chest_deposit'
      | 'furnace_insert'
      | 'furnace_take'
      | 'furnace_collect';
    slotIndex?: number;
    fromIndex?: number;
    chestSlotIndex?: number;
    targetSlot?: 'input' | 'fuel' | 'output' | 'chest' | 'inv';
  }): void {
    this.safeSend('container_action', payload);
  }

  public sendItemDrop(
    slotIndex: number,
    count: number = 1,
    dir?: { dx: number; dy: number; dz: number }
  ): void {
    this.safeSend('item_drop', { slotIndex, count, dx: dir?.dx, dy: dir?.dy, dz: dir?.dz });
  }

  public sendFarmTill(x: number, y: number, z: number, slotIndex?: number, clientInvSeq?: number): void {
    this.safeSend('farm_till', { x, y, z, slotIndex, clientInvSeq });
  }

  public sendFarmPlant(
    x: number,
    y: number,
    z: number,
    slotIndex?: number,
    seedItem?: string,
    clientInvSeq?: number
  ): void {
    this.safeSend('farm_plant', { x, y, z, slotIndex, seedItem, clientInvSeq });
  }

  public sendFarmHarvest(x: number, y: number, z: number): void {
    this.safeSend('farm_harvest', { x, y, z });
  }

  public sendFarmTrample(x: number, y: number, z: number): void {
    this.safeSend('farm_trample', { x, y, z });
  }

  public sendDecorPlace(payload: {
    x: number;
    y: number;
    z: number;
    type: BlockType;
    facing?: CardinalFacing;
    half?: 'bottom' | 'top' | 'double';
    hanging?: boolean;
    wallMounted?: boolean;
    slotIndex?: number;
    clientInvSeq?: number;
  }): void {
    this.safeSend('decor_place', payload);
  }

  public sendDecorInteract(
    x: number,
    y: number,
    z: number,
    slotIndex?: number,
    clientInvSeq?: number
  ): void {
    this.safeSend('decor_interact', { x, y, z, slotIndex, clientInvSeq });
  }

  public sendBedSleep(x: number, y: number, z: number): void {
    this.safeSend('bed_sleep', { x, y, z });
  }

  public sendBedLeave(): void {
    this.safeSend('bed_leave', {});
  }

  public sendSeatSit(x: number, y: number, z: number): void {
    this.safeSend('seat_sit', { x, y, z });
  }

  public sendSeatLeave(): void {
    this.safeSend('seat_leave', {});
  }

  public sendSaveCustomization(profile: PlayerCustomizationProfile): boolean {
    return this.safeSend('save_customization', { profile });
  }

  public sendEmote(emote: EmoteId | 'stop'): boolean {
    return this.safeSend('emote_play', { emote });
  }

  public sendMobAttack(mobId: string, isCrit: boolean = false): void {
    if (!mobId) return;
    this.safeSend('mob_attack', { mobId, isCrit });
  }

  public sendSpawnMob(type: MobType, pos?: { x: number; y: number; z: number }): void {
    this.safeSend('spawn_mob', { type, x: pos?.x, y: pos?.y, z: pos?.z });
  }

  public sendAdminListWardens(): void {
    this.safeSend('admin_list_wardens', {});
  }

  public sendAdminRemoveMob(mobId: string): void {
    const cleanId = mobId.trim();
    if (!cleanId) return;
    this.safeSend('admin_remove_mob', { mobId: cleanId });
  }

  public sendProjectileFire(
    kind: ProjectileKind,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    slotIndex?: number
  ): void {
    this.safeSend('projectile_fire', {
      kind,
      ox,
      oy,
      oz,
      dx,
      dy,
      dz,
      ...(typeof slotIndex === 'number' ? { slotIndex } : {}),
    });
  }

  public sendTridentStrike(tx: number, ty: number, tz: number, slotIndex?: number): void {
    this.safeSend('trident_strike', {
      tx,
      ty,
      tz,
      ...(typeof slotIndex === 'number' ? { slotIndex } : {}),
    });
  }

  public sendAbilityUse(
    kind: 'dash' | 'grapple' | 'overdrive' | 'eat',
    extra?: { tx?: number; ty?: number; tz?: number; itemId?: string; slotIndex?: number }
  ): void {
    this.safeSend('ability_use', { kind, ...extra });
  }

  public sendEquipMythicKit(): void {
    this.safeSend('equip_mythic_kit', {});
  }

  public sendVehicleSpawn(type: VehicleType, pos?: { x: number; y: number; z: number }): void {
    this.safeSend('vehicle_spawn', { type, x: pos?.x, y: pos?.y, z: pos?.z });
  }

  public sendVehicleMount(vehicleId?: string): void {
    this.safeSend('vehicle_mount', { vehicleId });
  }

  public sendVehicleUpdate(vehicleId: string, x: number, y: number, z: number, yaw: number, speed: number): void {
    this.safeSend('vehicle_update', { vehicleId, x, y, z, yaw, speed });
  }

  public sendAdminWeather(weather: WeatherType): void {
    this.safeSend('admin_weather', { weather });
  }

  public sendAdminTime(timeOfDay: number): void {
    this.safeSend('admin_time', { timeOfDay });
  }

  public sendChat(rawText: string): boolean {
    const cleaned = rawText
      .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return false;
    return this.safeSend('chat', { text: cleaned.slice(0, MAX_CHAT_LENGTH) });
  }

  public hasPendingPlayerState(): boolean {
    return this.pendingPlayerStatePayload !== null;
  }

  public flushPendingPlayerState(): boolean {
    if (this.pendingPlayerStateTimer !== null) {
      globalThis.clearTimeout(this.pendingPlayerStateTimer);
      this.pendingPlayerStateTimer = null;
    }
    if (!this.pendingPlayerStatePayload) return false;
    if (!this.room || this.status !== 'connected') return false;
    const pending = this.pendingPlayerStatePayload;
    this.pendingPlayerStatePayload = null;

    const sig = `${pending.health ?? ''}|${pending.hunger ?? ''}|${pending.oxygen ?? ''}|${pending.armor ?? ''}|${pending.level ?? ''}|${pending.experience ?? ''}|${pending.clientInvSeq ?? ''}|${pending.inventoryJson ?? ''}|${pending.waypointsJson ?? ''}|${pending.advancementsJson ?? ''}`;
    this.lastPlayerStateSentAt = performance.now();
    this.lastSentPlayerStateSig = sig;
    return this.safeSend('save_player_state', pending);
  }

  public sendPlayerState(
    payload: {
      health?: number;
      hunger?: number;
      oxygen?: number;
      armor?: number;
      level?: number;
      experience?: number;
      clientInvSeq?: number;
      inventoryJson?: string;
      waypointsJson?: string;
      advancementsJson?: string;
    },
    immediate: boolean = false
  ): void {
    if (!this.shouldStayConnected) return;

    const health =
      typeof payload.health === 'number' && Number.isFinite(payload.health)
        ? Math.max(0, Math.min(20, payload.health))
        : undefined;
    const hunger =
      typeof payload.hunger === 'number' && Number.isFinite(payload.hunger)
        ? Math.max(0, Math.min(20, payload.hunger))
        : undefined;
    const oxygen =
      typeof payload.oxygen === 'number' && Number.isFinite(payload.oxygen)
        ? Math.max(0, Math.min(20, Math.round(payload.oxygen)))
        : undefined;
    const armor =
      typeof payload.armor === 'number' && Number.isFinite(payload.armor)
        ? Math.max(0, Math.min(20, Math.round(payload.armor)))
        : undefined;
    const level =
      typeof payload.level === 'number' && Number.isFinite(payload.level)
        ? Math.max(1, Math.min(999, Math.floor(payload.level)))
        : undefined;
    const experience =
      typeof payload.experience === 'number' && Number.isFinite(payload.experience)
        ? Math.max(0, Math.floor(payload.experience))
        : undefined;
    const clientInvSeq =
      typeof payload.clientInvSeq === 'number' && Number.isFinite(payload.clientInvSeq)
        ? Math.max(0, Math.floor(payload.clientInvSeq))
        : undefined;
    const inventoryJson =
      typeof payload.inventoryJson === 'string' && payload.inventoryJson.length <= 32768
        ? payload.inventoryJson
        : undefined;
    const waypointsJson =
      typeof payload.waypointsJson === 'string' && payload.waypointsJson.length <= 32768
        ? payload.waypointsJson
        : undefined;
    const advancementsJson =
      typeof payload.advancementsJson === 'string' && payload.advancementsJson.length <= 32768
        ? payload.advancementsJson
        : undefined;

    const cleanPayload = {
      health,
      hunger,
      oxygen,
      armor,
      level,
      experience,
      clientInvSeq,
      inventoryJson,
      waypointsJson,
      advancementsJson,
    };

    const sig = `${health ?? ''}|${hunger ?? ''}|${oxygen ?? ''}|${armor ?? ''}|${level ?? ''}|${experience ?? ''}|${clientInvSeq ?? ''}|${inventoryJson ?? ''}|${waypointsJson ?? ''}|${advancementsJson ?? ''}`;
    if (sig === this.lastSentPlayerStateSig && !this.pendingPlayerStatePayload) return;

    if (!this.room || this.status !== 'connected') {
      this.pendingPlayerStatePayload = cleanPayload;
      if (this.pendingPlayerStateTimer !== null) {
        globalThis.clearTimeout(this.pendingPlayerStateTimer);
        this.pendingPlayerStateTimer = null;
      }
      return;
    }

    const now = performance.now();
    const minIntervalMs = 1500;
    if (!immediate && now - this.lastPlayerStateSentAt < minIntervalMs) {
      this.pendingPlayerStatePayload = cleanPayload;
      if (this.pendingPlayerStateTimer === null) {
        const delayMs = Math.max(50, Math.ceil(minIntervalMs - (now - this.lastPlayerStateSentAt)));
        this.pendingPlayerStateTimer = globalThis.setTimeout(() => {
          this.pendingPlayerStateTimer = null;
          this.flushPendingPlayerState();
        }, delayMs);
      }
      return;
    }

    if (this.pendingPlayerStateTimer !== null) {
      globalThis.clearTimeout(this.pendingPlayerStateTimer);
      this.pendingPlayerStateTimer = null;
    }
    this.pendingPlayerStatePayload = null;
    this.lastPlayerStateSentAt = now;
    this.lastSentPlayerStateSig = sig;
    this.safeSend('save_player_state', cleanPayload);
  }

  public async disconnect(): Promise<void> {
    this.flushPendingPlayerState();
    this.connectionGeneration++;
    this.shouldStayConnected = false;
    this.activeConnectKey = null;
    this.clearPendingPlayerStateTimer();
    this.detachNetworkListeners();
    this.abortInFlightOperations();

    const activeRoom = this.room;
    this.room = null;
    this.cleanupRoomListeners();

    this.lastAdminPasscode = '';
    this.lastSentMove = null;
    this.lastSentPlayerStateSig = '';
    this.lastPlayerStateSentAt = 0;
    this.serverTimeOfDay = null;
    this.localSessionId = '';
    this.reconnectAttempts = 0;
    this.requestedChunks.clear();
    this.pendingEdits.clear();
    this.lastAppliedSeq.clear();

    if (activeRoom) {
      await this.leaveRoomSafely(activeRoom);
    }

    if (this.activeConnectPromise) {
      try {
        await this.activeConnectPromise;
      } catch {
        // Expected cancellation rejection
      }
    }

    if (!this.shouldStayConnected) {
      this.setStatus('disconnected', null);
    }
  }
}

function toRemoteSnapshot(sessionId: string, p: ServerPlayerSchemaLike): RemotePlayerState {
  const role: PlayerRole = p.role === 'admin' ? 'admin' : 'player';
  return {
    sessionId,
    nickname: p.nickname || 'Player',
    role,
    gameMode: (p.gameMode as GameMode) || 'survival',
    x: Number.isFinite(p.x) ? p.x : 0,
    y: Number.isFinite(p.y) ? p.y : 42,
    z: Number.isFinite(p.z) ? p.z : 0,
    yaw: Number.isFinite(p.yaw) ? p.yaw : 0,
    pitch: Number.isFinite(p.pitch) ? p.pitch : 0,
    isMoving: Boolean(p.isMoving),
    isSneaking: Boolean(p.isSneaking),
    isMining: Boolean(p.isMining),
    isFlying: Boolean(p.isFlying),
    isSprinting: Boolean(p.isSprinting),
    isDashing: Boolean(p.isDashing),
    isSwimming: Boolean(p.isSwimming),
    isBlocking: Boolean(p.isBlocking),
    isOverdrive: Boolean(p.isOverdrive),
    isSitting: Boolean(p.isSitting),
    isSleeping: Boolean(p.isSleeping),
    hasArmor: Boolean(p.hasArmor),
    hasHelmet: Boolean(p.hasHelmet),
    heldItem: p.heldItem || '',
    health: typeof p.health === 'number' && Number.isFinite(p.health) ? p.health : 20,
    kills: typeof p.kills === 'number' && Number.isFinite(p.kills) ? p.kills : 0,
    deaths: typeof p.deaths === 'number' && Number.isFinite(p.deaths) ? p.deaths : 0,
    isDead: Boolean(p.isDead),
    isSpawnProtected: role === 'admin' ? false : Boolean(p.isSpawnProtected),
    appearanceJson: typeof p.appearanceJson === 'string' ? p.appearanceJson : undefined,
    appearanceSeq: typeof p.appearanceSeq === 'number' && Number.isFinite(p.appearanceSeq) ? p.appearanceSeq : 0,
    profileCompleted: Boolean(p.profileCompleted),
    activeEmote: typeof p.activeEmote === 'string' ? p.activeEmote : '',
    emoteSeq: typeof p.emoteSeq === 'number' && Number.isFinite(p.emoteSeq) ? p.emoteSeq : 0,
  };
}

function toRemoteMob(id: string, m: ServerMobSchemaLike): RemoteMobState {
  return {
    id,
    type: (m.type as MobType) || 'pig',
    x: Number.isFinite(m.x) ? m.x : 0,
    y: Number.isFinite(m.y) ? m.y : 35,
    z: Number.isFinite(m.z) ? m.z : 0,
    vx: Number.isFinite(m.vx) ? m.vx : 0,
    vy: Number.isFinite(m.vy) ? m.vy : 0,
    vz: Number.isFinite(m.vz) ? m.vz : 0,
    yaw: Number.isFinite(m.yaw) ? m.yaw : 0,
    health: Number.isFinite(m.health) ? m.health : 10,
    maxHealth: Number.isFinite(m.maxHealth) ? m.maxHealth : 10,
    isHostile: Boolean(m.isHostile),
    hurtSeq: typeof m.hurtSeq === 'number' ? m.hurtSeq : 0,
  };
}

function toRemoteProjectile(id: string, pr: ServerProjectileSchemaLike): RemoteProjectileState {
  return {
    id,
    kind: (pr.kind as ProjectileKind) || 'arrow',
    ownerSessionId: pr.ownerSessionId || '',
    fromPlayer: Boolean(pr.fromPlayer),
    x: Number.isFinite(pr.x) ? pr.x : 0,
    y: Number.isFinite(pr.y) ? pr.y : 35,
    z: Number.isFinite(pr.z) ? pr.z : 0,
    vx: Number.isFinite(pr.vx) ? pr.vx : 0,
    vy: Number.isFinite(pr.vy) ? pr.vy : 0,
    vz: Number.isFinite(pr.vz) ? pr.vz : 0,
  };
}

function toRemoteItemDrop(id: string, d: ServerItemDropSchemaLike): RemoteItemDropState {
  return {
    id,
    itemId: d.itemId || 'dirt',
    count: typeof d.count === 'number' ? d.count : 1,
    durability: typeof d.durability === 'number' ? d.durability : 0,
    maxDurability: typeof d.maxDurability === 'number' ? d.maxDurability : 0,
    x: Number.isFinite(d.x) ? d.x : 0,
    y: Number.isFinite(d.y) ? d.y : 35,
    z: Number.isFinite(d.z) ? d.z : 0,
  };
}

function toRemoteVehicle(id: string, v: ServerVehicleSchemaLike): RemoteVehicleState {
  return {
    id,
    type: (v.type as VehicleType) || 'car',
    x: Number.isFinite(v.x) ? v.x : 0,
    y: Number.isFinite(v.y) ? v.y : 35,
    z: Number.isFinite(v.z) ? v.z : 0,
    yaw: Number.isFinite(v.yaw) ? v.yaw : 0,
    speed: Number.isFinite(v.speed) ? v.speed : 0,
    driverSessionId: v.driverSessionId || '',
  };
}
