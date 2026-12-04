/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createClient, type Client as LibsqlClient, type InStatement } from '@libsql/client';
import {
  BlockDelta,
  BlockType,
  CHUNK_SIZE_X,
  CHUNK_SIZE_Z,
  GameMode,
  PersistedChatMessage,
  PersistedPlayerRecord,
  PlayerRole,
} from '../types/world.js';

export type WorldStorageMode = 'sqlite' | 'turso';

export interface WorldStoreOptions {
  tursoUrl?: string;
  tursoAuthToken?: string;
  nodeEnv?: string;
}

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS world_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS block_mods (
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    z INTEGER NOT NULL,
    cx INTEGER NOT NULL,
    cz INTEGER NOT NULL,
    block_type INTEGER NOT NULL,
    updated_by TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (x, y, z)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_block_mods_chunk ON block_mods (cx, cz)`,
  `CREATE TABLE IF NOT EXISTS players (
    player_key TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'player',
    game_mode TEXT NOT NULL DEFAULT 'survival',
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    yaw REAL NOT NULL,
    pitch REAL NOT NULL,
    health REAL NOT NULL DEFAULT 20,
    hunger REAL NOT NULL DEFAULT 20,
    kills INTEGER NOT NULL DEFAULT 0,
    deaths INTEGER NOT NULL DEFAULT 0,
    is_flying INTEGER NOT NULL DEFAULT 0,
    inventory_json TEXT,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_key TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    role TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_key TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
];

const SQL_UPSERT_META = `
  INSERT INTO world_meta (key, value, updated_at)
  VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`;

const SQL_UPSERT_BLOCK = `
  INSERT INTO block_mods (x, y, z, cx, cz, block_type, updated_by, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(x, y, z) DO UPDATE SET
    block_type = excluded.block_type,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at
`;

const SQL_UPSERT_PLAYER = `
  INSERT INTO players (
    player_key, nickname, role, game_mode,
    x, y, z, yaw, pitch,
    health, hunger, kills, deaths, is_flying, inventory_json,
    first_seen, last_seen
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(player_key) DO UPDATE SET
    nickname = excluded.nickname,
    role = excluded.role,
    game_mode = excluded.game_mode,
    x = excluded.x,
    y = excluded.y,
    z = excluded.z,
    yaw = excluded.yaw,
    pitch = excluded.pitch,
    health = excluded.health,
    hunger = excluded.hunger,
    kills = excluded.kills,
    deaths = excluded.deaths,
    is_flying = excluded.is_flying,
    inventory_json = COALESCE(excluded.inventory_json, players.inventory_json),
    last_seen = excluded.last_seen
`;

const SQL_INSERT_CHAT = `
  INSERT INTO chat_messages (sender_key, sender_name, role, message, created_at)
  VALUES (?, ?, ?, ?, ?)
`;

const SQL_INSERT_AUDIT = `
  INSERT INTO audit_logs (actor_key, actor_name, action, details, created_at)
  VALUES (?, ?, ?, ?, ?)
`;

const TURSO_BATCH_CHUNK_SIZE = 250;
const ALLOWED_TURSO_PROTOCOLS = new Set(['libsql:', 'https:', 'http:', 'wss:', 'ws:', 'file:']);

export class WorldStore {
  private readonly dbPath: string;
  private readonly defaultSeed: number;
  private readonly tursoUrl: string;
  private readonly tursoAuthToken: string;
  private readonly isProduction: boolean;
  private readonly storageMode: WorldStorageMode;

  private db: Database.Database | null = null;
  private libsql: LibsqlClient | null = null;

  private stmtSetMeta: Database.Statement | null = null;
  private stmtUpsertBlock: Database.Statement | null = null;
  private stmtUpsertPlayer: Database.Statement | null = null;
  private stmtInsertChat: Database.Statement | null = null;
  private stmtInsertAudit: Database.Statement | null = null;

  private initialized = false;
  private closed = false;
  private writeChain: Promise<void> = Promise.resolve();

  // In-memory read-through caches so real-time chunk streaming and gameplay never stall on remote DB I/O
  private worldSeed: number;
  private timeOfDay = 0.28;
  private lastPersistedTimeOfDay = 0.28;
  private blockMap = new Map<string, BlockType>();
  private chunkBlocksMap = new Map<string, Map<string, BlockDelta>>();
  private playersCache = new Map<string, PersistedPlayerRecord>();
  private chatCache: PersistedChatMessage[] = [];
  private nextChatId = 1;

  constructor(dbPath: string, defaultSeed: number, options: WorldStoreOptions = {}) {
    this.dbPath = path.resolve(dbPath);
    this.defaultSeed = defaultSeed;
    this.worldSeed = defaultSeed;
    this.tursoUrl = options.tursoUrl?.trim() || '';
    this.tursoAuthToken = options.tursoAuthToken?.trim() || '';
    const envName = (options.nodeEnv ?? process.env.NODE_ENV ?? 'development').trim().toLowerCase();
    this.isProduction = envName === 'production';
    this.storageMode = this.isProduction || this.tursoUrl.length > 0 ? 'turso' : 'sqlite';
  }

  public getStorageMode(): WorldStorageMode {
    return this.storageMode;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;

    if (this.storageMode === 'turso') {
      if (!this.tursoUrl) {
        throw new Error(
          'Missing TURSO_DATABASE_URL: production mode requires TURSO_DATABASE_URL and cannot fall back to local SQLite.'
        );
      }
      this.validateTursoUrl(this.tursoUrl);
      this.libsql = createClient({
        url: this.tursoUrl,
        authToken: this.tursoAuthToken || undefined,
      });
      await this.initTurso();
    } else {
      if (this.isProduction) {
        throw new Error('Local SQLite storage is prohibited when NODE_ENV=production.');
      }
      this.initSqlite();
    }

    this.initialized = true;
  }

  private validateTursoUrl(rawUrl: string): void {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('Invalid TURSO_DATABASE_URL format.');
    }
    if (!ALLOWED_TURSO_PROTOCOLS.has(parsed.protocol)) {
      throw new Error(`Unsupported TURSO_DATABASE_URL protocol: ${parsed.protocol}`);
    }
    if (this.isProduction && parsed.protocol === 'file:') {
      throw new Error(
        'Invalid TURSO_DATABASE_URL for production: file: SQLite URLs are not permitted when NODE_ENV=production.'
      );
    }
    const isLocalHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    const requiresAuthToken =
      parsed.protocol === 'libsql:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'wss:' ||
      (this.isProduction && !isLocalHost);
    if (requiresAuthToken && !this.tursoAuthToken) {
      throw new Error(
        `Missing TURSO_AUTH_TOKEN: remote ${parsed.protocol}// Turso database connections require TURSO_AUTH_TOKEN.`
      );
    }
  }

  private initSqlite(): void {
    const parentDir = path.dirname(this.dbPath);
    fs.mkdirSync(parentDir, { recursive: true });

    const db = new Database(this.dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');

    for (const ddl of SCHEMA_STATEMENTS) {
      db.exec(ddl);
    }

    // Safe additive migration for existing SQLite databases created before PvP stats
    const playerCols = new Set(
      (db.prepare('PRAGMA table_info(players)').all() as { name: string }[]).map((c) => c.name)
    );
    if (!playerCols.has('kills')) {
      db.exec('ALTER TABLE players ADD COLUMN kills INTEGER NOT NULL DEFAULT 0');
    }
    if (!playerCols.has('deaths')) {
      db.exec('ALTER TABLE players ADD COLUMN deaths INTEGER NOT NULL DEFAULT 0');
    }

    this.db = db;
    this.stmtSetMeta = db.prepare(SQL_UPSERT_META);
    this.stmtUpsertBlock = db.prepare(SQL_UPSERT_BLOCK);
    this.stmtUpsertPlayer = db.prepare(SQL_UPSERT_PLAYER);
    this.stmtInsertChat = db.prepare(SQL_INSERT_CHAT);
    this.stmtInsertAudit = db.prepare(SQL_INSERT_AUDIT);

    const now = Date.now();
    const seedRow = db.prepare('SELECT value FROM world_meta WHERE key = ?').get('seed') as
      | { value: string }
      | undefined;
    if (!seedRow) {
      this.stmtSetMeta.run('seed', String(this.defaultSeed), now);
      this.worldSeed = this.defaultSeed;
    } else {
      const parsed = Number.parseInt(seedRow.value, 10);
      this.worldSeed = Number.isFinite(parsed) ? parsed : this.defaultSeed;
    }

    const timeRow = db.prepare('SELECT value FROM world_meta WHERE key = ?').get('time_of_day') as
      | { value: string }
      | undefined;
    if (!timeRow) {
      this.stmtSetMeta.run('time_of_day', '0.28', now);
      this.timeOfDay = 0.28;
    } else {
      const parsed = Number.parseFloat(timeRow.value);
      this.timeOfDay = Number.isFinite(parsed) ? ((parsed % 1) + 1) % 1 : 0.28;
    }
    this.lastPersistedTimeOfDay = this.timeOfDay;

    const blockRows = db
      .prepare('SELECT x, y, z, cx, cz, block_type AS type FROM block_mods')
      .all() as { x: number; y: number; z: number; cx: number; cz: number; type: number }[];
    this.hydrateBlockCache(blockRows);

    const playerRows = db
      .prepare(
        `SELECT
          player_key AS playerKey,
          nickname,
          role,
          game_mode AS gameMode,
          x, y, z, yaw, pitch,
          health, hunger,
          COALESCE(kills, 0) AS kills,
          COALESCE(deaths, 0) AS deaths,
          is_flying AS isFlying,
          inventory_json AS inventoryJson,
          first_seen AS firstSeen,
          last_seen AS lastSeen
        FROM players`
      )
      .all() as (Omit<PersistedPlayerRecord, 'isFlying'> & { isFlying: number })[];
    this.hydratePlayerCache(playerRows);

    const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM chat_messages').get() as
      | { maxId: number }
      | undefined;
    this.nextChatId = Number(maxRow?.maxId ?? 0) + 1;

    const chatRows = db
      .prepare(
        `SELECT
          id,
          sender_key AS senderKey,
          sender_name AS senderName,
          role,
          message,
          created_at AS createdAt
        FROM chat_messages
        ORDER BY id DESC
        LIMIT 200`
      )
      .all() as PersistedChatMessage[];
    this.chatCache = chatRows.reverse();
  }

  private async initTurso(): Promise<void> {
    if (!this.libsql) return;

    // Ensure parent dir exists when testing Turso driver with a local file: URL
    if (this.tursoUrl.startsWith('file:')) {
      const filePath = this.tursoUrl.slice('file:'.length);
      if (filePath && filePath !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
      }
    }

    await this.libsql.batch(SCHEMA_STATEMENTS, 'write');

    // Safe additive migration for existing Turso databases created before PvP stats
    const tableInfoRes = await this.libsql.execute('PRAGMA table_info(players)');
    const existingCols = new Set(tableInfoRes.rows.map((r) => String(r.name ?? '')));
    const migrationStmts: string[] = [];
    if (!existingCols.has('kills')) {
      migrationStmts.push('ALTER TABLE players ADD COLUMN kills INTEGER NOT NULL DEFAULT 0');
    }
    if (!existingCols.has('deaths')) {
      migrationStmts.push('ALTER TABLE players ADD COLUMN deaths INTEGER NOT NULL DEFAULT 0');
    }
    if (migrationStmts.length > 0) {
      await this.libsql.batch(migrationStmts, 'write');
    }

    const now = Date.now();
    const metaRes = await this.libsql.execute('SELECT key, value FROM world_meta WHERE key IN (\'seed\', \'time_of_day\')');
    const metaMap = new Map<string, string>();
    for (const row of metaRes.rows) {
      metaMap.set(String(row.key), String(row.value));
    }

    const metaInserts: InStatement[] = [];
    const existingSeed = metaMap.get('seed');
    if (existingSeed === undefined) {
      this.worldSeed = this.defaultSeed;
      metaInserts.push({ sql: SQL_UPSERT_META, args: ['seed', String(this.defaultSeed), now] });
    } else {
      const parsed = Number.parseInt(existingSeed, 10);
      this.worldSeed = Number.isFinite(parsed) ? parsed : this.defaultSeed;
    }

    const existingTime = metaMap.get('time_of_day');
    if (existingTime === undefined) {
      this.timeOfDay = 0.28;
      metaInserts.push({ sql: SQL_UPSERT_META, args: ['time_of_day', '0.28', now] });
    } else {
      const parsed = Number.parseFloat(existingTime);
      this.timeOfDay = Number.isFinite(parsed) ? ((parsed % 1) + 1) % 1 : 0.28;
    }
    this.lastPersistedTimeOfDay = this.timeOfDay;

    if (metaInserts.length > 0) {
      await this.libsql.batch(metaInserts, 'write');
    }

    const blocksRes = await this.libsql.execute(
      'SELECT x, y, z, cx, cz, block_type AS type FROM block_mods'
    );
    const blockRows = blocksRes.rows.map((r) => ({
      x: Number(r.x),
      y: Number(r.y),
      z: Number(r.z),
      cx: Number(r.cx),
      cz: Number(r.cz),
      type: Number(r.type),
    }));
    this.hydrateBlockCache(blockRows);

    const playersRes = await this.libsql.execute(
      `SELECT
        player_key AS playerKey,
        nickname,
        role,
        game_mode AS gameMode,
        x, y, z, yaw, pitch,
        health, hunger,
        COALESCE(kills, 0) AS kills,
        COALESCE(deaths, 0) AS deaths,
        is_flying AS isFlying,
        inventory_json AS inventoryJson,
        first_seen AS firstSeen,
        last_seen AS lastSeen
      FROM players`
    );
    const playerRows = playersRes.rows.map((r) => ({
      playerKey: String(r.playerKey),
      nickname: String(r.nickname),
      role: (String(r.role) === 'admin' ? 'admin' : 'player') as PlayerRole,
      gameMode: String(r.gameMode) as GameMode,
      x: Number(r.x),
      y: Number(r.y),
      z: Number(r.z),
      yaw: Number(r.yaw),
      pitch: Number(r.pitch),
      health: Number(r.health),
      hunger: Number(r.hunger),
      kills: Number(r.kills ?? 0),
      deaths: Number(r.deaths ?? 0),
      isFlying: Number(r.isFlying),
      inventoryJson: r.inventoryJson === null || r.inventoryJson === undefined ? null : String(r.inventoryJson),
      firstSeen: Number(r.firstSeen),
      lastSeen: Number(r.lastSeen),
    }));
    this.hydratePlayerCache(playerRows);

    const maxChatRes = await this.libsql.execute('SELECT COALESCE(MAX(id), 0) AS maxId FROM chat_messages');
    const maxId = maxChatRes.rows[0] ? Number(maxChatRes.rows[0].maxId ?? 0) : 0;
    this.nextChatId = maxId + 1;

    const chatRes = await this.libsql.execute(
      `SELECT
        id,
        sender_key AS senderKey,
        sender_name AS senderName,
        role,
        message,
        created_at AS createdAt
      FROM chat_messages
      ORDER BY id DESC
      LIMIT 200`
    );
    this.chatCache = chatRes.rows
      .map((r) => ({
        id: Number(r.id),
        senderKey: String(r.senderKey),
        senderName: String(r.senderName),
        role: (String(r.role) === 'admin' ? 'admin' : 'player') as PlayerRole,
        message: String(r.message),
        createdAt: Number(r.createdAt),
      }))
      .reverse();
  }

  private hydrateBlockCache(
    rows: { x: number; y: number; z: number; cx: number; cz: number; type: number }[]
  ): void {
    this.blockMap.clear();
    this.chunkBlocksMap.clear();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const coordKey = `${r.x},${r.y},${r.z}`;
      const chunkKey = `${r.cx},${r.cz}`;
      this.blockMap.set(coordKey, r.type as BlockType);
      let chunkBucket = this.chunkBlocksMap.get(chunkKey);
      if (!chunkBucket) {
        chunkBucket = new Map();
        this.chunkBlocksMap.set(chunkKey, chunkBucket);
      }
      chunkBucket.set(coordKey, { x: r.x, y: r.y, z: r.z, type: r.type as BlockType });
    }
  }

  private hydratePlayerCache(
    rows: (Omit<PersistedPlayerRecord, 'isFlying'> & { isFlying: number })[]
  ): void {
    this.playersCache.clear();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      this.playersCache.set(r.playerKey, {
        ...r,
        kills: Number.isFinite(r.kills) ? Math.max(0, Math.floor(r.kills)) : 0,
        deaths: Number.isFinite(r.deaths) ? Math.max(0, Math.floor(r.deaths)) : 0,
        isFlying: Boolean(r.isFlying),
      });
    }
  }

  private enqueueWrite(task: () => Promise<void>): void {
    if (!this.libsql || this.closed) return;
    this.writeChain = this.writeChain.then(async () => {
      if (!this.libsql || this.closed) return;
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await task();
          return;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
          }
        }
      }
      console.error('[WorldStore] Turso write failed after retries:', lastErr);
    });
  }

  public getWorldSeed(): number {
    return this.worldSeed;
  }

  public getTimeOfDay(): number {
    return this.timeOfDay;
  }

  public saveTimeOfDay(timeOfDay: number, force = false): void {
    const normalized = ((timeOfDay % 1) + 1) % 1;
    this.timeOfDay = normalized;
    if (!force && Math.abs(normalized - this.lastPersistedTimeOfDay) < 0.0005) {
      return;
    }
    this.lastPersistedTimeOfDay = normalized;
    const valueStr = normalized.toFixed(5);
    const now = Date.now();

    if (this.db && this.stmtSetMeta) {
      this.stmtSetMeta.run('time_of_day', valueStr, now);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_META,
          args: ['time_of_day', valueStr, now],
        });
      });
    }
  }

  public getModifiedBlock(x: number, y: number, z: number): BlockType | undefined {
    return this.blockMap.get(`${x},${y},${z}`);
  }

  public saveBlockBatch(changes: BlockDelta[], updatedBy: string): void {
    if (changes.length === 0) return;
    const now = Date.now();

    // Deduplicate overlapping edits within the batch and update read-through cache
    const deduped = new Map<string, BlockDelta>();
    for (let i = 0; i < changes.length; i++) {
      const b = changes[i];
      const coordKey = `${b.x},${b.y},${b.z}`;
      deduped.set(coordKey, b);
      this.blockMap.set(coordKey, b.type);

      const cx = Math.floor(b.x / CHUNK_SIZE_X);
      const cz = Math.floor(b.z / CHUNK_SIZE_Z);
      const chunkKey = `${cx},${cz}`;
      let chunkBucket = this.chunkBlocksMap.get(chunkKey);
      if (!chunkBucket) {
        chunkBucket = new Map();
        this.chunkBlocksMap.set(chunkKey, chunkBucket);
      }
      chunkBucket.set(coordKey, { x: b.x, y: b.y, z: b.z, type: b.type });
    }

    const items = Array.from(deduped.values());

    if (this.db && this.stmtUpsertBlock) {
      const stmt = this.stmtUpsertBlock;
      const writeTx = this.db.transaction((list: BlockDelta[]) => {
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          const cx = Math.floor(b.x / CHUNK_SIZE_X);
          const cz = Math.floor(b.z / CHUNK_SIZE_Z);
          stmt.run(b.x, b.y, b.z, cx, cz, b.type, updatedBy, now);
        }
      });
      writeTx(items);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        if (!this.libsql) return;
        for (let offset = 0; offset < items.length; offset += TURSO_BATCH_CHUNK_SIZE) {
          const slice = items.slice(offset, offset + TURSO_BATCH_CHUNK_SIZE);
          const stmts: InStatement[] = slice.map((b) => ({
            sql: SQL_UPSERT_BLOCK,
            args: [
              b.x,
              b.y,
              b.z,
              Math.floor(b.x / CHUNK_SIZE_X),
              Math.floor(b.z / CHUNK_SIZE_Z),
              b.type,
              updatedBy,
              now,
            ],
          }));
          await this.libsql.batch(stmts, 'write');
        }
      });
    }
  }

  public getChunkMods(chunks: { cx: number; cz: number }[]): BlockDelta[] {
    if (chunks.length === 0) return [];
    const results: BlockDelta[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const { cx, cz } = chunks[i];
      const bucket = this.chunkBlocksMap.get(`${cx},${cz}`);
      if (!bucket) continue;
      bucket.forEach((delta) => results.push(delta));
    }
    return results;
  }

  public getModifiedBlockCount(): number {
    return this.blockMap.size;
  }

  public getPlayer(playerKey: string): PersistedPlayerRecord | null {
    const existing = this.playersCache.get(playerKey);
    return existing ? { ...existing } : null;
  }

  public savePlayer(record: PersistedPlayerRecord): void {
    const prev = this.playersCache.get(record.playerKey);
    const mergedInventory = record.inventoryJson !== null ? record.inventoryJson : prev?.inventoryJson ?? null;
    const cached: PersistedPlayerRecord = {
      ...record,
      kills: Math.max(0, Math.floor(record.kills ?? prev?.kills ?? 0)),
      deaths: Math.max(0, Math.floor(record.deaths ?? prev?.deaths ?? 0)),
      inventoryJson: mergedInventory,
    };
    this.playersCache.set(record.playerKey, cached);

    if (this.db && this.stmtUpsertPlayer) {
      this.stmtUpsertPlayer.run(
        cached.playerKey,
        cached.nickname,
        cached.role,
        cached.gameMode,
        cached.x,
        cached.y,
        cached.z,
        cached.yaw,
        cached.pitch,
        cached.health,
        cached.hunger,
        cached.kills,
        cached.deaths,
        cached.isFlying ? 1 : 0,
        record.inventoryJson,
        cached.firstSeen,
        cached.lastSeen
      );
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_PLAYER,
          args: [
            cached.playerKey,
            cached.nickname,
            cached.role,
            cached.gameMode,
            cached.x,
            cached.y,
            cached.z,
            cached.yaw,
            cached.pitch,
            cached.health,
            cached.hunger,
            cached.kills,
            cached.deaths,
            cached.isFlying ? 1 : 0,
            record.inventoryJson,
            cached.firstSeen,
            cached.lastSeen,
          ],
        });
      });
    }
  }

  public saveChatMessage(
    senderKey: string,
    senderName: string,
    role: PlayerRole,
    message: string
  ): PersistedChatMessage {
    const now = Date.now();
    let assignedId = this.nextChatId++;

    if (this.db && this.stmtInsertChat) {
      const info = this.stmtInsertChat.run(senderKey, senderName, role, message, now);
      assignedId = Number(info.lastInsertRowid);
      this.nextChatId = Math.max(this.nextChatId, assignedId + 1);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_INSERT_CHAT,
          args: [senderKey, senderName, role, message, now],
        });
      });
    }

    const entry: PersistedChatMessage = {
      id: assignedId,
      senderKey,
      senderName,
      role,
      message,
      createdAt: now,
    };
    this.chatCache.push(entry);
    if (this.chatCache.length > 200) {
      this.chatCache.shift();
    }
    return entry;
  }

  public getRecentChatMessages(limit: number): PersistedChatMessage[] {
    if (limit <= 0) return [];
    return this.chatCache.slice(-limit);
  }

  public logAudit(actorKey: string, actorName: string, action: string, details: string): void {
    const now = Date.now();
    if (this.db && this.stmtInsertAudit) {
      this.stmtInsertAudit.run(actorKey, actorName, action, details, now);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_INSERT_AUDIT,
          args: [actorKey, actorName, action, details, now],
        });
      });
    }
  }

  public async flush(): Promise<void> {
    await this.writeChain;
  }

  public async close(): Promise<void> {
    await this.flush();
    this.closed = true;
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    if (this.libsql) {
      this.libsql.close();
      this.libsql = null;
    }
  }
}
