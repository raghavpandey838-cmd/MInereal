/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import type BetterSqliteDatabase from 'better-sqlite3';
import { createClient, type Client as LibsqlClient, type InStatement } from '@libsql/client';
import {
  BlockDelta,
  BlockType,
  CHUNK_SIZE_X,
  CHUNK_SIZE_Z,
  type ContainerKind,
  type ContainerStateData,
  type DecorRecord,
  type DecorStateData,
  DEFAULT_GLOBAL_SPAWN,
  GameMode,
  type GlobalSpawnPoint,
  type MobType,
  PersistedChatMessage,
  type PersistedMobRecord,
  PersistedPlayerRecord,
  type PersistedVehicleRecord,
  PlayerRole,
  type VehicleType,
  type WaterCellMeta,
  type WeatherType,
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
    oxygen INTEGER NOT NULL DEFAULT 20,
    kills INTEGER NOT NULL DEFAULT 0,
    deaths INTEGER NOT NULL DEFAULT 0,
    armor INTEGER NOT NULL DEFAULT 0,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    is_flying INTEGER NOT NULL DEFAULT 0,
    inventory_json TEXT,
    waypoints_json TEXT,
    advancements_json TEXT,
    respawn_json TEXT,
    appearance_json TEXT,
    profile_completed INTEGER NOT NULL DEFAULT 0,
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
  `CREATE TABLE IF NOT EXISTS block_entities (
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    z INTEGER NOT NULL,
    kind TEXT NOT NULL,
    state_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (x, y, z)
  )`,
  `CREATE TABLE IF NOT EXISTS world_mobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    yaw REAL NOT NULL DEFAULT 0,
    health REAL NOT NULL,
    max_health REAL NOT NULL,
    is_boss INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS world_vehicles (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    yaw REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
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
    health, hunger, oxygen, kills, deaths, armor, xp, level,
    is_flying, inventory_json, waypoints_json, advancements_json, respawn_json,
    appearance_json, profile_completed,
    first_seen, last_seen
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    oxygen = excluded.oxygen,
    kills = excluded.kills,
    deaths = excluded.deaths,
    armor = excluded.armor,
    xp = excluded.xp,
    level = excluded.level,
    is_flying = excluded.is_flying,
    inventory_json = COALESCE(excluded.inventory_json, players.inventory_json),
    waypoints_json = COALESCE(excluded.waypoints_json, players.waypoints_json),
    advancements_json = COALESCE(excluded.advancements_json, players.advancements_json),
    respawn_json = COALESCE(excluded.respawn_json, players.respawn_json),
    appearance_json = COALESCE(excluded.appearance_json, players.appearance_json),
    profile_completed = MAX(players.profile_completed, excluded.profile_completed),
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

const SQL_UPSERT_CONTAINER = `
  INSERT INTO block_entities (x, y, z, kind, state_json, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(x, y, z) DO UPDATE SET
    kind = excluded.kind,
    state_json = excluded.state_json,
    updated_at = excluded.updated_at
`;

const SQL_DELETE_CONTAINER = `DELETE FROM block_entities WHERE x = ? AND y = ? AND z = ?`;

const SQL_UPSERT_MOB = `
  INSERT INTO world_mobs (id, type, x, y, z, yaw, health, max_health, is_boss, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    type = excluded.type,
    x = excluded.x,
    y = excluded.y,
    z = excluded.z,
    yaw = excluded.yaw,
    health = excluded.health,
    max_health = excluded.max_health,
    is_boss = excluded.is_boss,
    updated_at = excluded.updated_at
`;

const SQL_DELETE_MOB = `DELETE FROM world_mobs WHERE id = ?`;

const SQL_UPSERT_VEHICLE = `
  INSERT INTO world_vehicles (id, type, x, y, z, yaw, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    type = excluded.type,
    x = excluded.x,
    y = excluded.y,
    z = excluded.z,
    yaw = excluded.yaw,
    updated_at = excluded.updated_at
`;

const SQL_DELETE_VEHICLE = `DELETE FROM world_vehicles WHERE id = ?`;

const TURSO_BATCH_CHUNK_SIZE = 250;
const ALLOWED_TURSO_PROTOCOLS = new Set(['libsql:', 'https:', 'http:', 'wss:', 'ws:', 'file:']);

export class WorldStore {
  private readonly dbPath: string;
  private readonly defaultSeed: number;
  private readonly tursoUrl: string;
  private readonly tursoAuthToken: string;
  private readonly isProduction: boolean;
  private readonly storageMode: WorldStorageMode;

  private db: BetterSqliteDatabase.Database | null = null;
  private libsql: LibsqlClient | null = null;

  private stmtSetMeta: BetterSqliteDatabase.Statement | null = null;
  private stmtUpsertBlock: BetterSqliteDatabase.Statement | null = null;
  private stmtUpsertPlayer: BetterSqliteDatabase.Statement | null = null;
  private stmtInsertChat: BetterSqliteDatabase.Statement | null = null;
  private stmtInsertAudit: BetterSqliteDatabase.Statement | null = null;
  private stmtUpsertContainer: BetterSqliteDatabase.Statement | null = null;
  private stmtDeleteContainer: BetterSqliteDatabase.Statement | null = null;
  private stmtUpsertMob: BetterSqliteDatabase.Statement | null = null;
  private stmtDeleteMob: BetterSqliteDatabase.Statement | null = null;
  private stmtUpsertVehicle: BetterSqliteDatabase.Statement | null = null;
  private stmtDeleteVehicle: BetterSqliteDatabase.Statement | null = null;

  private initialized = false;
  private closed = false;
  private writeChain: Promise<void> = Promise.resolve();

  // In-memory read-through caches so real-time chunk streaming and gameplay never stall on remote DB I/O
  private worldSeed: number;
  private globalSpawn: GlobalSpawnPoint = { ...DEFAULT_GLOBAL_SPAWN };
  private timeOfDay = 0.28;
  private lastPersistedTimeOfDay = 0.28;
  private weather: WeatherType = 'clear';
  private blockMap = new Map<string, BlockType>();
  private chunkBlocksMap = new Map<string, Map<string, BlockDelta>>();
  private waterMetaCache = new Map<string, WaterCellMeta>();
  private playersCache = new Map<string, PersistedPlayerRecord>();
  private containersCache = new Map<string, ContainerStateData>();
  private decorCache = new Map<string, DecorRecord>();
  private decorChunkCache = new Map<string, Map<string, DecorRecord>>();
  private mobsCache = new Map<string, PersistedMobRecord>();
  private vehiclesCache = new Map<string, PersistedVehicleRecord>();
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
      await this.initSqlite();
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

  private async initSqlite(): Promise<void> {
    const parentDir = path.dirname(this.dbPath);
    fs.mkdirSync(parentDir, { recursive: true });

    let DatabaseCtor: typeof BetterSqliteDatabase;
    try {
      const sqliteMod = await import('better-sqlite3');
      DatabaseCtor = sqliteMod.default;
    } catch (err) {
      throw new Error(
        `Local SQLite fallback could not load native "better-sqlite3" (${String(
          (err as Error)?.message ?? err
        )}). Configure TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for cloud storage or ensure native build tools are installed.`
      );
    }

    const db = new DatabaseCtor(this.dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');

    for (const ddl of SCHEMA_STATEMENTS) {
      db.exec(ddl);
    }

    // Safe additive migrations for existing SQLite databases
    const playerCols = new Set(
      (db.prepare('PRAGMA table_info(players)').all() as { name: string }[]).map((c) => c.name)
    );
    if (!playerCols.has('kills')) db.exec('ALTER TABLE players ADD COLUMN kills INTEGER NOT NULL DEFAULT 0');
    if (!playerCols.has('deaths')) db.exec('ALTER TABLE players ADD COLUMN deaths INTEGER NOT NULL DEFAULT 0');
    if (!playerCols.has('armor')) db.exec('ALTER TABLE players ADD COLUMN armor INTEGER NOT NULL DEFAULT 0');
    if (!playerCols.has('xp')) db.exec('ALTER TABLE players ADD COLUMN xp INTEGER NOT NULL DEFAULT 0');
    if (!playerCols.has('level')) db.exec('ALTER TABLE players ADD COLUMN level INTEGER NOT NULL DEFAULT 1');
    if (!playerCols.has('oxygen')) db.exec('ALTER TABLE players ADD COLUMN oxygen INTEGER NOT NULL DEFAULT 20');
    if (!playerCols.has('waypoints_json')) db.exec('ALTER TABLE players ADD COLUMN waypoints_json TEXT');
    if (!playerCols.has('advancements_json')) db.exec('ALTER TABLE players ADD COLUMN advancements_json TEXT');
    if (!playerCols.has('respawn_json')) db.exec('ALTER TABLE players ADD COLUMN respawn_json TEXT');
    if (!playerCols.has('appearance_json')) db.exec('ALTER TABLE players ADD COLUMN appearance_json TEXT');
    if (!playerCols.has('profile_completed')) {
      db.exec('ALTER TABLE players ADD COLUMN profile_completed INTEGER NOT NULL DEFAULT 0');
      // Preserve returning pre-migration players so they are never forced to repeat onboarding
      db.exec('UPDATE players SET profile_completed = 1 WHERE profile_completed = 0');
    }

    this.db = db;
    this.stmtSetMeta = db.prepare(SQL_UPSERT_META);
    this.stmtUpsertBlock = db.prepare(SQL_UPSERT_BLOCK);
    this.stmtUpsertPlayer = db.prepare(SQL_UPSERT_PLAYER);
    this.stmtInsertChat = db.prepare(SQL_INSERT_CHAT);
    this.stmtInsertAudit = db.prepare(SQL_INSERT_AUDIT);
    this.stmtUpsertContainer = db.prepare(SQL_UPSERT_CONTAINER);
    this.stmtDeleteContainer = db.prepare(SQL_DELETE_CONTAINER);
    this.stmtUpsertMob = db.prepare(SQL_UPSERT_MOB);
    this.stmtDeleteMob = db.prepare(SQL_DELETE_MOB);
    this.stmtUpsertVehicle = db.prepare(SQL_UPSERT_VEHICLE);
    this.stmtDeleteVehicle = db.prepare(SQL_DELETE_VEHICLE);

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

    const weatherRow = db.prepare('SELECT value FROM world_meta WHERE key = ?').get('weather') as
      | { value: string }
      | undefined;
    if (!weatherRow) {
      this.stmtSetMeta.run('weather', 'clear', now);
      this.weather = 'clear';
    } else {
      this.weather = (weatherRow.value as WeatherType) || 'clear';
    }

    const spawnRow = db.prepare('SELECT value FROM world_meta WHERE key = ?').get('global_spawn') as
      | { value: string }
      | undefined;
    const defaultSpawn: GlobalSpawnPoint = { ...DEFAULT_GLOBAL_SPAWN };
    if (!spawnRow) {
      this.stmtSetMeta.run('global_spawn', JSON.stringify(defaultSpawn), now);
      this.globalSpawn = defaultSpawn;
    } else {
      try {
        const parsed = JSON.parse(spawnRow.value) as Partial<GlobalSpawnPoint>;
        if (
          typeof parsed.x === 'number' &&
          typeof parsed.y === 'number' &&
          typeof parsed.z === 'number' &&
          Number.isFinite(parsed.x) &&
          Number.isFinite(parsed.y) &&
          Number.isFinite(parsed.z) &&
          (parsed.version ?? 0) >= DEFAULT_GLOBAL_SPAWN.version
        ) {
          this.globalSpawn = {
            x: parsed.x,
            y: parsed.y,
            z: parsed.z,
            version: parsed.version ?? DEFAULT_GLOBAL_SPAWN.version,
          };
        } else {
          this.stmtSetMeta.run('global_spawn', JSON.stringify(defaultSpawn), now);
          this.globalSpawn = defaultSpawn;
        }
      } catch {
        this.stmtSetMeta.run('global_spawn', JSON.stringify(defaultSpawn), now);
        this.globalSpawn = defaultSpawn;
      }
    }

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
          COALESCE(oxygen, 20) AS oxygen,
          COALESCE(kills, 0) AS kills,
          COALESCE(deaths, 0) AS deaths,
          COALESCE(armor, 0) AS armor,
          COALESCE(xp, 0) AS experience,
          COALESCE(level, 1) AS level,
          is_flying AS isFlying,
          inventory_json AS inventoryJson,
          waypoints_json AS waypointsJson,
          advancements_json AS advancementsJson,
          respawn_json AS respawnJson,
          appearance_json AS appearanceJson,
          COALESCE(profile_completed, 0) AS profileCompleted,
          first_seen AS firstSeen,
          last_seen AS lastSeen
        FROM players`
      )
      .all() as (Omit<PersistedPlayerRecord, 'isFlying' | 'profileCompleted'> & { isFlying: number; profileCompleted: number })[];
    this.hydratePlayerCache(playerRows);

    const containerRows = db
      .prepare('SELECT x, y, z, kind, state_json AS stateJson FROM block_entities')
      .all() as { x: number; y: number; z: number; kind: string; stateJson: string }[];
    this.hydrateContainerCache(containerRows);

    const mobRows = db
      .prepare(
        'SELECT id, type, x, y, z, yaw, health, max_health AS maxHealth, is_boss AS isBoss, updated_at AS updatedAt FROM world_mobs'
      )
      .all() as (Omit<PersistedMobRecord, 'isBoss'> & { isBoss: number })[];
    this.hydrateMobCache(mobRows);

    const vehicleRows = db
      .prepare('SELECT id, type, x, y, z, yaw, updated_at AS updatedAt FROM world_vehicles')
      .all() as PersistedVehicleRecord[];
    this.hydrateVehicleCache(vehicleRows);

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

    if (this.tursoUrl.startsWith('file:')) {
      const filePath = this.tursoUrl.slice('file:'.length);
      if (filePath && filePath !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
      }
    }

    await this.libsql.batch(SCHEMA_STATEMENTS, 'write');

    // Safe additive migrations for existing Turso databases
    const tableInfoRes = await this.libsql.execute('PRAGMA table_info(players)');
    const existingCols = new Set(tableInfoRes.rows.map((r) => String(r.name ?? '')));
    const migrationStmts: string[] = [];
    if (!existingCols.has('kills')) migrationStmts.push('ALTER TABLE players ADD COLUMN kills INTEGER NOT NULL DEFAULT 0');
    if (!existingCols.has('deaths')) migrationStmts.push('ALTER TABLE players ADD COLUMN deaths INTEGER NOT NULL DEFAULT 0');
    if (!existingCols.has('armor')) migrationStmts.push('ALTER TABLE players ADD COLUMN armor INTEGER NOT NULL DEFAULT 0');
    if (!existingCols.has('xp')) migrationStmts.push('ALTER TABLE players ADD COLUMN xp INTEGER NOT NULL DEFAULT 0');
    if (!existingCols.has('level')) migrationStmts.push('ALTER TABLE players ADD COLUMN level INTEGER NOT NULL DEFAULT 1');
    if (!existingCols.has('oxygen')) migrationStmts.push('ALTER TABLE players ADD COLUMN oxygen INTEGER NOT NULL DEFAULT 20');
    if (!existingCols.has('waypoints_json')) migrationStmts.push('ALTER TABLE players ADD COLUMN waypoints_json TEXT');
    if (!existingCols.has('advancements_json')) migrationStmts.push('ALTER TABLE players ADD COLUMN advancements_json TEXT');
    if (!existingCols.has('respawn_json')) migrationStmts.push('ALTER TABLE players ADD COLUMN respawn_json TEXT');
    if (!existingCols.has('appearance_json')) migrationStmts.push('ALTER TABLE players ADD COLUMN appearance_json TEXT');
    if (!existingCols.has('profile_completed')) {
      migrationStmts.push('ALTER TABLE players ADD COLUMN profile_completed INTEGER NOT NULL DEFAULT 0');
      migrationStmts.push('UPDATE players SET profile_completed = 1 WHERE profile_completed = 0');
    }
    if (migrationStmts.length > 0) {
      await this.libsql.batch(migrationStmts, 'write');
    }

    const now = Date.now();
    const metaRes = await this.libsql.execute(
      "SELECT key, value FROM world_meta WHERE key IN ('seed', 'time_of_day', 'weather', 'global_spawn')"
    );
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

    const existingWeather = metaMap.get('weather');
    if (existingWeather === undefined) {
      this.weather = 'clear';
      metaInserts.push({ sql: SQL_UPSERT_META, args: ['weather', 'clear', now] });
    } else {
      this.weather = (existingWeather as WeatherType) || 'clear';
    }

    const defaultSpawn: GlobalSpawnPoint = { ...DEFAULT_GLOBAL_SPAWN };
    const existingSpawn = metaMap.get('global_spawn');
    if (existingSpawn === undefined) {
      this.globalSpawn = defaultSpawn;
      metaInserts.push({ sql: SQL_UPSERT_META, args: ['global_spawn', JSON.stringify(defaultSpawn), now] });
    } else {
      try {
        const parsed = JSON.parse(existingSpawn) as Partial<GlobalSpawnPoint>;
        if (
          typeof parsed.x === 'number' &&
          typeof parsed.y === 'number' &&
          typeof parsed.z === 'number' &&
          Number.isFinite(parsed.x) &&
          Number.isFinite(parsed.y) &&
          Number.isFinite(parsed.z) &&
          (parsed.version ?? 0) >= DEFAULT_GLOBAL_SPAWN.version
        ) {
          this.globalSpawn = {
            x: parsed.x,
            y: parsed.y,
            z: parsed.z,
            version: parsed.version ?? DEFAULT_GLOBAL_SPAWN.version,
          };
        } else {
          this.globalSpawn = defaultSpawn;
          metaInserts.push({ sql: SQL_UPSERT_META, args: ['global_spawn', JSON.stringify(defaultSpawn), now] });
        }
      } catch {
        this.globalSpawn = defaultSpawn;
        metaInserts.push({ sql: SQL_UPSERT_META, args: ['global_spawn', JSON.stringify(defaultSpawn), now] });
      }
    }

    if (metaInserts.length > 0) {
      await this.libsql.batch(metaInserts, 'write');
    }

    const blocksRes = await this.libsql.execute('SELECT x, y, z, cx, cz, block_type AS type FROM block_mods');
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
        COALESCE(oxygen, 20) AS oxygen,
        COALESCE(kills, 0) AS kills,
        COALESCE(deaths, 0) AS deaths,
        COALESCE(armor, 0) AS armor,
        COALESCE(xp, 0) AS experience,
        COALESCE(level, 1) AS level,
        is_flying AS isFlying,
        inventory_json AS inventoryJson,
        waypoints_json AS waypointsJson,
        advancements_json AS advancementsJson,
        respawn_json AS respawnJson,
        appearance_json AS appearanceJson,
        COALESCE(profile_completed, 0) AS profileCompleted,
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
      oxygen: Number(r.oxygen ?? 20),
      kills: Number(r.kills ?? 0),
      deaths: Number(r.deaths ?? 0),
      armor: Number(r.armor ?? 0),
      experience: Number(r.experience ?? 0),
      level: Number(r.level ?? 1),
      isFlying: Number(r.isFlying),
      inventoryJson: r.inventoryJson === null || r.inventoryJson === undefined ? null : String(r.inventoryJson),
      waypointsJson: r.waypointsJson === null || r.waypointsJson === undefined ? null : String(r.waypointsJson),
      advancementsJson:
        r.advancementsJson === null || r.advancementsJson === undefined ? null : String(r.advancementsJson),
      respawnJson: r.respawnJson === null || r.respawnJson === undefined ? null : String(r.respawnJson),
      appearanceJson: r.appearanceJson === null || r.appearanceJson === undefined ? null : String(r.appearanceJson),
      profileCompleted: Number(r.profileCompleted ?? 0),
      firstSeen: Number(r.firstSeen),
      lastSeen: Number(r.lastSeen),
    }));
    this.hydratePlayerCache(playerRows);

    const containersRes = await this.libsql.execute('SELECT x, y, z, kind, state_json AS stateJson FROM block_entities');
    this.hydrateContainerCache(
      containersRes.rows.map((r) => ({
        x: Number(r.x),
        y: Number(r.y),
        z: Number(r.z),
        kind: String(r.kind),
        stateJson: String(r.stateJson),
      }))
    );

    const mobsRes = await this.libsql.execute(
      'SELECT id, type, x, y, z, yaw, health, max_health AS maxHealth, is_boss AS isBoss, updated_at AS updatedAt FROM world_mobs'
    );
    this.hydrateMobCache(
      mobsRes.rows.map((r) => ({
        id: String(r.id),
        type: String(r.type) as MobType,
        x: Number(r.x),
        y: Number(r.y),
        z: Number(r.z),
        yaw: Number(r.yaw),
        health: Number(r.health),
        maxHealth: Number(r.maxHealth),
        isBoss: Number(r.isBoss),
        updatedAt: Number(r.updatedAt),
      }))
    );

    const vehiclesRes = await this.libsql.execute(
      'SELECT id, type, x, y, z, yaw, updated_at AS updatedAt FROM world_vehicles'
    );
    this.hydrateVehicleCache(
      vehiclesRes.rows.map((r) => ({
        id: String(r.id),
        type: String(r.type) as VehicleType,
        x: Number(r.x),
        y: Number(r.y),
        z: Number(r.z),
        yaw: Number(r.yaw),
        updatedAt: Number(r.updatedAt),
      }))
    );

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
    rows: (Omit<PersistedPlayerRecord, 'isFlying' | 'profileCompleted'> & {
      isFlying: number;
      profileCompleted?: number;
    })[]
  ): void {
    this.playersCache.clear();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      this.playersCache.set(r.playerKey, {
        ...r,
        oxygen: Number.isFinite(r.oxygen ?? 20) ? Math.max(0, Math.min(20, Math.round(r.oxygen ?? 20))) : 20,
        kills: Number.isFinite(r.kills) ? Math.max(0, Math.floor(r.kills)) : 0,
        deaths: Number.isFinite(r.deaths) ? Math.max(0, Math.floor(r.deaths)) : 0,
        armor: Number.isFinite(r.armor ?? 0) ? Math.max(0, Math.floor(r.armor ?? 0)) : 0,
        experience: Number.isFinite(r.experience ?? 0) ? Math.max(0, Math.floor(r.experience ?? 0)) : 0,
        level: Number.isFinite(r.level ?? 1) ? Math.max(1, Math.floor(r.level ?? 1)) : 1,
        isFlying: Boolean(r.isFlying),
        appearanceJson: r.appearanceJson ?? null,
        profileCompleted: Boolean(r.profileCompleted),
      });
    }
  }

  private hydrateContainerCache(
    rows: { x: number; y: number; z: number; kind: string; stateJson: string }[]
  ): void {
    this.containersCache.clear();
    this.decorCache.clear();
    this.decorChunkCache.clear();
    this.waterMetaCache.clear();
    for (const r of rows) {
      try {
        if (r.kind === 'water_cell') {
          const parsed = JSON.parse(r.stateJson) as Partial<{
            k: string;
            s: string;
            ox: number;
            oy: number;
            oz: number;
            r: number;
          }>;
          if (parsed.k === 'static') {
            this.waterMetaCache.set(`${r.x},${r.y},${r.z}`, { kind: 'static' });
          } else if (parsed.k === 'bucket' && typeof parsed.s === 'string') {
            this.waterMetaCache.set(`${r.x},${r.y},${r.z}`, {
              kind: 'bucket',
              sourceId: parsed.s,
              ...(typeof parsed.ox === 'number' ? { ox: parsed.ox } : {}),
              ...(typeof parsed.oy === 'number' ? { oy: parsed.oy } : {}),
              ...(typeof parsed.oz === 'number' ? { oz: parsed.oz } : {}),
              ...(typeof parsed.r === 'number' ? { remaining: Math.max(0, Math.floor(parsed.r)) } : {}),
            });
          }
          continue;
        }
        if (r.kind === 'decor') {
          const parsed = JSON.parse(r.stateJson) as DecorStateData;
          const rec: DecorRecord = { x: r.x, y: r.y, z: r.z, ...parsed };
          this.setDecorInMemory(rec);
          continue;
        }
        const parsed = JSON.parse(r.stateJson) as Partial<ContainerStateData> & { facing?: DecorStateData['facing'] };
        const kind: ContainerKind =
          r.kind === 'furnace' || r.kind === 'cabinet' || r.kind === 'shelf' ? r.kind : 'chest';
        const defaultSlots = kind === 'furnace' ? 3 : kind === 'shelf' ? 9 : 27;
        const slots = Array.isArray(parsed.slots)
          ? parsed.slots
          : new Array(defaultSlots).fill(null);
        this.containersCache.set(`${r.x},${r.y},${r.z}`, {
          x: r.x,
          y: r.y,
          z: r.z,
          kind,
          slots,
          burnTime: typeof parsed.burnTime === 'number' ? parsed.burnTime : 0,
          maxBurnTime: typeof parsed.maxBurnTime === 'number' ? parsed.maxBurnTime : 0,
          cookTime: typeof parsed.cookTime === 'number' ? parsed.cookTime : 0,
          maxCookTime: typeof parsed.maxCookTime === 'number' ? parsed.maxCookTime : 4,
        });
        if ((kind === 'cabinet' || kind === 'shelf') && parsed.facing !== undefined) {
          this.setDecorInMemory({ x: r.x, y: r.y, z: r.z, facing: parsed.facing });
        }
      } catch {
        // Ignore corrupt container JSON
      }
    }
  }

  private setDecorInMemory(record: DecorRecord): void {
    const coordKey = `${record.x},${record.y},${record.z}`;
    const copy: DecorRecord = {
      ...record,
      ...(record.armor ? { armor: [...record.armor] } : {}),
    };
    this.decorCache.set(coordKey, copy);
    const cx = Math.floor(record.x / CHUNK_SIZE_X);
    const cz = Math.floor(record.z / CHUNK_SIZE_Z);
    const chunkKey = `${cx},${cz}`;
    let bucket = this.decorChunkCache.get(chunkKey);
    if (!bucket) {
      bucket = new Map();
      this.decorChunkCache.set(chunkKey, bucket);
    }
    bucket.set(coordKey, copy);
  }

  private hydrateMobCache(
    rows: (Omit<PersistedMobRecord, 'isBoss'> & { isBoss: number })[]
  ): void {
    this.mobsCache.clear();
    for (const r of rows) {
      this.mobsCache.set(r.id, {
        ...r,
        isBoss: Boolean(r.isBoss),
      });
    }
  }

  private hydrateVehicleCache(rows: PersistedVehicleRecord[]): void {
    this.vehiclesCache.clear();
    for (const r of rows) {
      this.vehiclesCache.set(r.id, r);
    }
  }

  private enqueueWrite(task: () => Promise<void>, label: string = 'write'): void {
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
          const errMsg = err instanceof Error ? err.message : String(err);
          if (attempt < 2) {
            console.warn(
              `[WorldStore] Turso ${label} attempt ${attempt + 1}/3 failed (${errMsg}); retrying...`
            );
            await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
          }
        }
      }
      console.error(
        `[WorldStore] Turso ${label} permanently failed after 3 attempts:`,
        lastErr instanceof Error ? lastErr.stack || lastErr.message : lastErr
      );
    });
  }

  public getWorldSeed(): number {
    return this.worldSeed;
  }

  public getGlobalSpawn(): GlobalSpawnPoint {
    return { ...this.globalSpawn };
  }

  public saveGlobalSpawn(spawn: GlobalSpawnPoint): void {
    this.globalSpawn = { ...spawn };
    const valueStr = JSON.stringify(this.globalSpawn);
    const now = Date.now();
    if (this.db && this.stmtSetMeta) {
      this.stmtSetMeta.run('global_spawn', valueStr, now);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_META,
          args: ['global_spawn', valueStr, now],
        });
      }, 'saveGlobalSpawn');
    }
  }

  public getTimeOfDay(): number {
    return this.timeOfDay;
  }

  public getWeather(): WeatherType {
    return this.weather;
  }

  public saveWeather(weather: WeatherType): void {
    if (this.weather === weather) return;
    this.weather = weather;
    const now = Date.now();
    if (this.db && this.stmtSetMeta) {
      this.stmtSetMeta.run('weather', weather, now);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_META,
          args: ['weather', weather, now],
        });
      });
    }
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

  public getModifiedBlockEntries(): [string, BlockType][] {
    return Array.from(this.blockMap.entries());
  }

  public saveBlockBatch(changes: BlockDelta[], updatedBy: string): void {
    if (changes.length === 0) return;
    const now = Date.now();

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
      }, `saveBlockBatch(${items.length})`);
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
    const mergedWaypoints =
      record.waypointsJson !== undefined && record.waypointsJson !== null
        ? record.waypointsJson
        : prev?.waypointsJson ?? null;
    const mergedAdvancements =
      record.advancementsJson !== undefined && record.advancementsJson !== null
        ? record.advancementsJson
        : prev?.advancementsJson ?? null;
    const mergedRespawn =
      record.respawnJson !== undefined && record.respawnJson !== null
        ? record.respawnJson
        : prev?.respawnJson ?? null;
    const mergedAppearance =
      record.appearanceJson !== undefined && record.appearanceJson !== null
        ? record.appearanceJson
        : prev?.appearanceJson ?? null;
    const mergedProfileCompleted = Boolean(record.profileCompleted || prev?.profileCompleted);

    const cached: PersistedPlayerRecord = {
      ...record,
      oxygen: Math.max(0, Math.min(20, Math.round(record.oxygen ?? prev?.oxygen ?? 20))),
      kills: Math.max(0, Math.floor(record.kills ?? prev?.kills ?? 0)),
      deaths: Math.max(0, Math.floor(record.deaths ?? prev?.deaths ?? 0)),
      armor: Math.max(0, Math.floor(record.armor ?? prev?.armor ?? 0)),
      experience: Math.max(0, Math.floor(record.experience ?? prev?.experience ?? 0)),
      level: Math.max(1, Math.floor(record.level ?? prev?.level ?? 1)),
      inventoryJson: mergedInventory,
      waypointsJson: mergedWaypoints,
      advancementsJson: mergedAdvancements,
      respawnJson: mergedRespawn,
      appearanceJson: mergedAppearance,
      profileCompleted: mergedProfileCompleted,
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
        cached.oxygen ?? 20,
        cached.kills,
        cached.deaths,
        cached.armor ?? 0,
        cached.experience ?? 0,
        cached.level ?? 1,
        cached.isFlying ? 1 : 0,
        record.inventoryJson,
        record.waypointsJson ?? null,
        record.advancementsJson ?? null,
        record.respawnJson ?? null,
        record.appearanceJson ?? null,
        mergedProfileCompleted ? 1 : 0,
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
            cached.oxygen ?? 20,
            cached.kills,
            cached.deaths,
            cached.armor ?? 0,
            cached.experience ?? 0,
            cached.level ?? 1,
            cached.isFlying ? 1 : 0,
            record.inventoryJson,
            record.waypointsJson ?? null,
            record.advancementsJson ?? null,
            record.respawnJson ?? null,
            record.appearanceJson ?? null,
            mergedProfileCompleted ? 1 : 0,
            cached.firstSeen,
            cached.lastSeen,
          ],
        });
      });
    }
  }

  public findPlayerByDisplayName(displayName: string, excludePlayerKey?: string): PersistedPlayerRecord | null {
    const target = displayName.trim().toLowerCase();
    if (!target) return null;
    for (const p of this.playersCache.values()) {
      if (excludePlayerKey && p.playerKey === excludePlayerKey) continue;
      if (p.nickname.trim().toLowerCase() === target) {
        return { ...p };
      }
    }
    return null;
  }

  public savePlayerCustomization(
    playerKey: string,
    displayName: string,
    appearanceJson: string,
    profileCompleted: boolean
  ): void {
    const prev = this.playersCache.get(playerKey);
    if (!prev) return;
    this.savePlayer({
      ...prev,
      nickname: displayName,
      appearanceJson,
      profileCompleted: profileCompleted || prev.profileCompleted,
      lastSeen: Date.now(),
    });
  }

  public getContainer(x: number, y: number, z: number): ContainerStateData | null {
    const c = this.containersCache.get(`${x},${y},${z}`);
    if (!c) return null;
    return {
      ...c,
      slots: c.slots.map((s) => (s ? { ...s } : null)),
    };
  }

  public getAllContainers(): ContainerStateData[] {
    return Array.from(this.containersCache.values()).map((c) => ({
      ...c,
      slots: c.slots.map((s) => (s ? { ...s } : null)),
    }));
  }

  public saveContainer(container: ContainerStateData): void {
    const key = `${container.x},${container.y},${container.z}`;
    const copy: ContainerStateData = {
      ...container,
      slots: container.slots.map((s) => (s ? { ...s } : null)),
    };
    this.containersCache.set(key, copy);
    const decorFacing =
      copy.kind === 'cabinet' || copy.kind === 'shelf' ? this.decorCache.get(key)?.facing : undefined;
    const stateJson = JSON.stringify({
      slots: copy.slots,
      burnTime: copy.burnTime ?? 0,
      maxBurnTime: copy.maxBurnTime ?? 0,
      cookTime: copy.cookTime ?? 0,
      maxCookTime: copy.maxCookTime ?? 4,
      ...(decorFacing !== undefined ? { facing: decorFacing } : {}),
    });
    const now = Date.now();
    if (this.db && this.stmtUpsertContainer) {
      this.stmtUpsertContainer.run(copy.x, copy.y, copy.z, copy.kind, stateJson, now);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_CONTAINER,
          args: [copy.x, copy.y, copy.z, copy.kind, stateJson, now],
        });
      });
    }
  }

  public deleteContainer(x: number, y: number, z: number): void {
    const key = `${x},${y},${z}`;
    if (!this.containersCache.delete(key)) return;
    if (this.decorCache.has(key)) return;
    if (this.db && this.stmtDeleteContainer) {
      this.stmtDeleteContainer.run(x, y, z);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_DELETE_CONTAINER,
          args: [x, y, z],
        });
      });
    }
  }

  public getDecorMeta(x: number, y: number, z: number): DecorRecord | undefined {
    const d = this.decorCache.get(`${x},${y},${z}`);
    return d ? { ...d, ...(d.armor ? { armor: [...d.armor] } : {}) } : undefined;
  }

  public saveDecorMeta(record: DecorRecord): void {
    this.setDecorInMemory(record);
    const key = `${record.x},${record.y},${record.z}`;
    const existingContainer = this.containersCache.get(key);
    if (existingContainer && (existingContainer.kind === 'cabinet' || existingContainer.kind === 'shelf')) {
      this.saveContainer(existingContainer);
      return;
    }
    const { x, y, z, ...metaOnly } = record;
    const stateJson = JSON.stringify(metaOnly);
    const now = Date.now();
    if (this.db && this.stmtUpsertContainer) {
      this.stmtUpsertContainer.run(x, y, z, 'decor', stateJson, now);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_CONTAINER,
          args: [x, y, z, 'decor', stateJson, now],
        });
      });
    }
  }

  public deleteDecorMeta(x: number, y: number, z: number): void {
    const key = `${x},${y},${z}`;
    if (!this.decorCache.delete(key)) return;
    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    this.decorChunkCache.get(`${cx},${cz}`)?.delete(key);
    if (this.containersCache.has(key)) return;
    if (this.db && this.stmtDeleteContainer) {
      this.stmtDeleteContainer.run(x, y, z);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_DELETE_CONTAINER,
          args: [x, y, z],
        });
      });
    }
  }

  public getDecorInChunks(chunks: { cx: number; cz: number }[]): DecorRecord[] {
    if (chunks.length === 0) return [];
    const results: DecorRecord[] = [];
    for (const c of chunks) {
      const bucket = this.decorChunkCache.get(`${c.cx},${c.cz}`);
      if (!bucket) continue;
      bucket.forEach((rec) => {
        results.push({ ...rec, ...(rec.armor ? { armor: [...rec.armor] } : {}) });
      });
    }
    return results;
  }

  public getAllDecor(): DecorRecord[] {
    return Array.from(this.decorCache.values()).map((rec) => ({
      ...rec,
      ...(rec.armor ? { armor: [...rec.armor] } : {}),
    }));
  }

  public getWaterMeta(x: number, y: number, z: number): WaterCellMeta | undefined {
    return this.waterMetaCache.get(`${x},${y},${z}`);
  }

  public saveWaterMetaBatch(
    upserts: { x: number; y: number; z: number; meta: WaterCellMeta }[],
    deletes: { x: number; y: number; z: number }[] = []
  ): void {
    if (upserts.length === 0 && deletes.length === 0) return;
    const now = Date.now();

    const dedupUpserts = new Map<string, { x: number; y: number; z: number; meta: WaterCellMeta }>();
    for (const u of upserts) {
      const key = `${u.x},${u.y},${u.z}`;
      const copy: WaterCellMeta = { ...u.meta };
      this.waterMetaCache.set(key, copy);
      dedupUpserts.set(key, { x: u.x, y: u.y, z: u.z, meta: copy });
    }

    const actualDeletes: { x: number; y: number; z: number }[] = [];
    for (const d of deletes) {
      const key = `${d.x},${d.y},${d.z}`;
      if (dedupUpserts.has(key)) continue;
      if (this.waterMetaCache.delete(key)) {
        if (!this.containersCache.has(key) && !this.decorCache.has(key)) {
          actualDeletes.push(d);
        }
      }
    }

    const serializeWaterMeta = (meta: WaterCellMeta): string => {
      if (meta.kind === 'static') return JSON.stringify({ k: 'static' });
      return JSON.stringify({
        k: 'bucket',
        s: meta.sourceId,
        ...(meta.ox !== undefined ? { ox: meta.ox } : {}),
        ...(meta.oy !== undefined ? { oy: meta.oy } : {}),
        ...(meta.oz !== undefined ? { oz: meta.oz } : {}),
        ...(meta.remaining !== undefined ? { r: Math.max(0, Math.floor(meta.remaining)) } : {}),
      });
    };

    const items = Array.from(dedupUpserts.values());
    if (items.length === 0 && actualDeletes.length === 0) return;

    if (this.db && this.stmtUpsertContainer && this.stmtDeleteContainer) {
      const upsertStmt = this.stmtUpsertContainer;
      const deleteStmt = this.stmtDeleteContainer;
      const tx = this.db.transaction(() => {
        for (const u of items) {
          if (u.meta.kind === 'natural') {
            deleteStmt.run(u.x, u.y, u.z);
          } else {
            upsertStmt.run(u.x, u.y, u.z, 'water_cell', serializeWaterMeta(u.meta), now);
          }
        }
        for (const d of actualDeletes) {
          deleteStmt.run(d.x, d.y, d.z);
        }
      });
      tx();
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        if (!this.libsql) return;
        const stmts: InStatement[] = [];
        for (const u of items) {
          if (u.meta.kind === 'natural') {
            stmts.push({ sql: SQL_DELETE_CONTAINER, args: [u.x, u.y, u.z] });
          } else {
            stmts.push({
              sql: SQL_UPSERT_CONTAINER,
              args: [u.x, u.y, u.z, 'water_cell', serializeWaterMeta(u.meta), now],
            });
          }
        }
        for (const d of actualDeletes) {
          stmts.push({ sql: SQL_DELETE_CONTAINER, args: [d.x, d.y, d.z] });
        }
        for (let offset = 0; offset < stmts.length; offset += TURSO_BATCH_CHUNK_SIZE) {
          await this.libsql.batch(stmts.slice(offset, offset + TURSO_BATCH_CHUNK_SIZE), 'write');
        }
      }, `saveWaterMetaBatch(${items.length}/${actualDeletes.length})`);
    }
  }

  public getAllMobs(): PersistedMobRecord[] {
    return Array.from(this.mobsCache.values()).map((m) => ({ ...m }));
  }

  public saveMob(mob: PersistedMobRecord): void {
    const safeMaxHealth = Number.isFinite(mob.maxHealth) && mob.maxHealth > 0 ? mob.maxHealth : 20;
    const safeHealth = Number.isFinite(mob.health) ? Math.max(0, Math.min(safeMaxHealth, mob.health)) : safeMaxHealth;
    const safeMob: PersistedMobRecord = { ...mob, health: safeHealth, maxHealth: safeMaxHealth };
    this.mobsCache.set(safeMob.id, safeMob);
    if (this.db && this.stmtUpsertMob) {
      this.stmtUpsertMob.run(
        safeMob.id,
        safeMob.type,
        safeMob.x,
        safeMob.y,
        safeMob.z,
        safeMob.yaw,
        safeMob.health,
        safeMob.maxHealth,
        safeMob.isBoss ? 1 : 0,
        safeMob.updatedAt
      );
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_MOB,
          args: [
            safeMob.id,
            safeMob.type,
            safeMob.x,
            safeMob.y,
            safeMob.z,
            safeMob.yaw,
            safeMob.health,
            safeMob.maxHealth,
            safeMob.isBoss ? 1 : 0,
            safeMob.updatedAt,
          ],
        });
      }, `saveMob(${safeMob.id}:${safeMob.type})`);
    }
  }

  public deleteMob(id: string): void {
    this.mobsCache.delete(id);
    if (this.db && this.stmtDeleteMob) {
      this.stmtDeleteMob.run(id);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_DELETE_MOB,
          args: [id],
        });
      }, `deleteMob(${id})`);
    }
  }

  public getAllVehicles(): PersistedVehicleRecord[] {
    return Array.from(this.vehiclesCache.values()).map((v) => ({ ...v }));
  }

  public saveVehicle(vehicle: PersistedVehicleRecord): void {
    this.vehiclesCache.set(vehicle.id, { ...vehicle });
    if (this.db && this.stmtUpsertVehicle) {
      this.stmtUpsertVehicle.run(
        vehicle.id,
        vehicle.type,
        vehicle.x,
        vehicle.y,
        vehicle.z,
        vehicle.yaw,
        vehicle.updatedAt
      );
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_UPSERT_VEHICLE,
          args: [vehicle.id, vehicle.type, vehicle.x, vehicle.y, vehicle.z, vehicle.yaw, vehicle.updatedAt],
        });
      });
    }
  }

  public deleteVehicle(id: string): void {
    if (!this.vehiclesCache.delete(id)) return;
    if (this.db && this.stmtDeleteVehicle) {
      this.stmtDeleteVehicle.run(id);
    } else if (this.libsql) {
      this.enqueueWrite(async () => {
        await this.libsql?.execute({
          sql: SQL_DELETE_VEHICLE,
          args: [id],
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
      }, 'saveChatMessage');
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
      }, `logAudit(${action})`);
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
