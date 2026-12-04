/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Client, CloseCode, getStateCallbacks, Room } from '@colyseus/sdk';
import {
  BlockAckInboundPayload,
  BlockBatchInboundPayload,
  BlockNetworkSource,
  BlockRejectInboundPayload,
  BlockType,
  ChunkModsInboundPayload,
  ConnectionStatus,
  GameMode,
  GlobalChatMessage,
  MoveOutboundPayload,
  NetworkBlockDelta,
  OnlinePlayerEntry,
  PlayerRole,
  PvpDeathInboundPayload,
  PvpHitInboundPayload,
  PvpRespawnInboundPayload,
  RemotePlayerState,
  TntExplodeInboundPayload,
  TntPrimedInboundPayload,
  WelcomeSnapshot,
} from './types';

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
  hasArmor: boolean;
  hasHelmet: boolean;
  heldItem: string;
  health?: number;
  kills?: number;
  deaths?: number;
  isDead?: boolean;
  isSpawnProtected?: boolean;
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
  onlineCount: number;
  players: Map<string, ServerPlayerSchemaLike>;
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
  onReconnected?: (welcome: WelcomeSnapshot) => void;
  onBlockBatch?: (changes: NetworkBlockDelta[], source?: BlockNetworkSource) => void;
  onBlockRollback?: (changes: NetworkBlockDelta[], reason?: string) => void;
  onChunkMods?: (blocks: NetworkBlockDelta[]) => void;
  onTntPrimed?: (payload: TntPrimedInboundPayload) => void;
  onTntExplode?: (payload: TntExplodeInboundPayload) => void;
  onPvpHit?: (payload: PvpHitInboundPayload) => void;
  onPvpDeath?: (payload: PvpDeathInboundPayload) => void;
  onPvpRespawn?: (payload: PvpRespawnInboundPayload) => void;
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
  private detachCallbacks: (() => void)[] = [];
  private playerChangeDetachers = new Map<string, () => void>();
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
        this.client = new Client(this.endpoint);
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

      // Fresh server room session: clear stale block seq & chunk caches so restarted server seq=1 is never skipped
      this.room = room;
      this.localSessionId = room.sessionId;
      this.reconnectAttempts = 0;
      this.requestedChunks.clear();
      this.pendingEdits.clear();
      this.lastAppliedSeq.clear();
      this.lastSentMove = null;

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
      if (sid !== this.localSessionId) {
        this.handlers.onPlayerJoin?.(toRemoteSnapshot(sid, p));
      }
    });
  }

  private emitRosterSnapshot(room: Room<any, ServerWorldStateLike>): void {
    if (this.room !== room) return;
    const playersMap = room.state?.players;
    if (!playersMap) return;

    const roster: OnlinePlayerEntry[] = [];
    playersMap.forEach((p, sid) => {
      roster.push({
        sessionId: sid,
        nickname: p.nickname || 'Player',
        role: p.role === 'admin' ? 'admin' : 'player',
        gameMode: (p.gameMode as GameMode) || 'survival',
        isFlying: Boolean(p.isFlying),
        isLocal: sid === this.localSessionId,
        health: typeof p.health === 'number' && Number.isFinite(p.health) ? p.health : 20,
        kills: typeof p.kills === 'number' && Number.isFinite(p.kills) ? p.kills : 0,
        deaths: typeof p.deaths === 'number' && Number.isFinite(p.deaths) ? p.deaths : 0,
        isDead: Boolean(p.isDead),
        isSpawnProtected: Boolean(p.isSpawnProtected),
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
        if (sessionId !== this.localSessionId) {
          this.handlers.onPlayerUpdate?.(toRemoteSnapshot(sessionId, player));
        }
      });
      this.playerChangeDetachers.set(sessionId, detachChange);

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
        if (pending && payload.source !== 'tnt') {
          // Remote player edit landed before our unacked optimistic edit: update fallback and await our ack/reject
          pending.oldType = c.type;
          continue;
        }
        if (pending && payload.source === 'tnt') {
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
      if (payload && Array.isArray(payload.blocks) && payload.blocks.length > 0) {
        this.handlers.onChunkMods?.(payload.blocks);
      }
      this.resolveChunkWaiters();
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
      payload.hasArmor !== prev.hasArmor ||
      payload.hasHelmet !== prev.hasHelmet ||
      payload.heldItem !== prev.heldItem;

    if (!changed && !heartbeatDue) return;

    this.lastMoveSentAt = now;
    this.lastSentMove = { ...payload };
    this.room.send('move', payload);
  }

  public sendBlockUpdate(x: number, y: number, z: number, type: BlockType, oldType?: BlockType): void {
    if (!this.room || this.status !== 'connected') return;
    if (oldType !== undefined) {
      this.pendingEdits.set(this.coordKey(x, y, z), { oldType, newType: type, ts: Date.now() });
    }
    this.room.send('block_update', { x, y, z, type });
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
      this.room.send('block_batch', { changes: outbound, source });
    }
  }

  public sendWorldEdit(
    action: 'fill' | 'hollow' | 'walls' | 'clear',
    pos1: { x: number; y: number; z: number },
    pos2: { x: number; y: number; z: number },
    blockType: BlockType
  ): void {
    if (!this.room || this.status !== 'connected') return;
    this.room.send('worldedit', { action, pos1, pos2, blockType });
  }

  public sendTntIgnite(x: number, y: number, z: number): void {
    if (!this.room || this.status !== 'connected') return;
    this.room.send('tnt_ignite', { x, y, z });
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
      this.room.send('request_chunk_mods', {
        chunks: toFetch.slice(offset, offset + MAX_CHUNK_REQUEST_BATCH),
      });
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
    if (!this.room || this.status !== 'connected') return;
    this.room.send('admin_mode', { gameMode, isFlying });
  }

  public sendPvpAttack(targetSessionId: string, isCrit: boolean = false): void {
    if (!this.room || this.status !== 'connected') return;
    if (!targetSessionId || targetSessionId === this.localSessionId) return;
    this.room.send('pvp_attack', { targetSessionId, isCrit });
  }

  public sendPvpRespawn(): void {
    if (!this.room || this.status !== 'connected') return;
    this.room.send('pvp_respawn');
  }

  public sendPveHealth(kind: 'damage' | 'heal', amount: number, cause?: string): void {
    if (!this.room || this.status !== 'connected') return;
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.room.send('pve_health', { kind, amount, cause });
  }

  public sendChat(rawText: string): boolean {
    if (!this.room || this.status !== 'connected') return false;
    const cleaned = rawText
      .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return false;
    this.room.send('chat', { text: cleaned.slice(0, MAX_CHAT_LENGTH) });
    return true;
  }

  public sendPlayerState(
    payload: { health?: number; hunger?: number; inventoryJson?: string },
    immediate: boolean = false
  ): void {
    if (!this.room || this.status !== 'connected') return;

    const health =
      typeof payload.health === 'number' && Number.isFinite(payload.health)
        ? Math.max(0, Math.min(20, payload.health))
        : undefined;
    const hunger =
      typeof payload.hunger === 'number' && Number.isFinite(payload.hunger)
        ? Math.max(0, Math.min(20, payload.hunger))
        : undefined;
    const inventoryJson =
      typeof payload.inventoryJson === 'string' && payload.inventoryJson.length <= 32768
        ? payload.inventoryJson
        : undefined;

    const sig = `${health ?? ''}|${hunger ?? ''}|${inventoryJson ?? ''}`;
    if (sig === this.lastSentPlayerStateSig) return;

    const now = performance.now();
    if (!immediate && now - this.lastPlayerStateSentAt < 4000) return;

    this.lastPlayerStateSentAt = now;
    this.lastSentPlayerStateSig = sig;
    this.room.send('save_player_state', { health, hunger, inventoryJson });
  }

  public async disconnect(): Promise<void> {
    this.connectionGeneration++;
    this.shouldStayConnected = false;
    this.activeConnectKey = null;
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
  return {
    sessionId,
    nickname: p.nickname || 'Player',
    role: p.role === 'admin' ? 'admin' : 'player',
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
    hasArmor: Boolean(p.hasArmor),
    hasHelmet: Boolean(p.hasHelmet),
    heldItem: p.heldItem || '',
    health: typeof p.health === 'number' && Number.isFinite(p.health) ? p.health : 20,
    kills: typeof p.kills === 'number' && Number.isFinite(p.kills) ? p.kills : 0,
    deaths: typeof p.deaths === 'number' && Number.isFinite(p.deaths) ? p.deaths : 0,
    isDead: Boolean(p.isDead),
    isSpawnProtected: Boolean(p.isSpawnProtected),
  };
}
