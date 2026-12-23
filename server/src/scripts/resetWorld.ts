/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Safe, parameterized, transactional, dry-run-by-default global world reset CLI for MInereal.
 *
 * Supports BOTH Turso (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) and local SQLite (DB_PATH).
 * Creates and strictly verifies a full 8-table JSON backup BEFORE starting an atomic
 * database transaction. Preserves all player accounts (player_key, nickname, role, first_seen),
 * resets gameplay progress and world state, and places players at safe ground height.
 *
 * Usage (dry run - safe default):
 *   npm run reset:world
 *
 * Usage (execute reset - requires explicit flag):
 *   npm run reset:world -- --execute --confirm-reset-global-world --seed 7391542
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import BetterSqliteDatabase from 'better-sqlite3';
import { createClient, type Client as LibsqlClient } from '@libsql/client';
import { DEFAULT_WORLD_SEED, TerrainHelper } from '../world/TerrainHelper.js';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });
dotenv.config();

const CONFIRM_TOKEN = '--confirm-reset-global-world';
const MIN_INT32 = -2147483648;
const MAX_INT32 = 2147483647;

export const ALL_TABLES = [
  'world_meta',
  'block_mods',
  'block_entities',
  'world_mobs',
  'world_vehicles',
  'chat_messages',
  'players',
  'audit_logs',
] as const;

export type WorldTableName = (typeof ALL_TABLES)[number];

export interface SqlStatement {
  sql: string;
  args?: (string | number | null)[];
}

export interface DbAdapter {
  mode: 'turso' | 'sqlite';
  queryAll(sql: string, args?: (string | number | null)[]): Promise<Record<string, unknown>[]>;
  runInTransaction(
    statements: SqlStatement[],
    beforeCommit?: (stmtIndex: number, stmt: SqlStatement) => Promise<void> | void
  ): Promise<void>;
  close(): Promise<void>;
}

export interface ResetWorldTestHooks {
  adapter?: DbAdapter;
  failReadTable?: WorldTableName;
  transformBackupSnapshot?: (snapshot: BackupSnapshot) => BackupSnapshot;
  transformBackupFileContent?: (rawJson: string) => string;
  failTransactionAtIndex?: number;
}

export interface BackupSnapshot {
  createdAt: string;
  storageMode: 'turso' | 'sqlite';
  targetSeed: number;
  tables: Record<WorldTableName, Record<string, unknown>[]>;
}

export interface ResetWorldOptions {
  execute?: boolean;
  confirm?: boolean;
  seed?: number;
  dbPath?: string;
  tursoUrl?: string;
  tursoAuthToken?: string;
  backupDir?: string;
  silent?: boolean;
  _testHooks?: ResetWorldTestHooks;
}

export interface TableCounts {
  world_meta: number;
  block_mods: number;
  block_entities: number;
  world_mobs: number;
  world_vehicles: number;
  chat_messages: number;
  players: number;
  audit_logs: number;
}

export interface ResetWorldResult {
  mode: 'turso' | 'sqlite';
  executed: boolean;
  newSeed: number;
  safeSpawnY: number;
  backupPath: string | null;
  databaseMissing?: boolean;
  beforeCounts: TableCounts;
  afterCounts: TableCounts;
  worldMetaAfter: Record<string, string>;
}

function emptyTableCounts(): TableCounts {
  return {
    world_meta: 0,
    block_mods: 0,
    block_entities: 0,
    world_mobs: 0,
    world_vehicles: 0,
    chat_messages: 0,
    players: 0,
    audit_logs: 0,
  };
}

export function validateSeedValue(raw: unknown): number {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new Error(`Invalid --seed value "${raw}": must be a base-10 signed 32-bit integer.`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < MIN_INT32 || parsed > MAX_INT32) {
      throw new Error(
        `Invalid --seed value "${raw}": must be an integer between ${MIN_INT32} and ${MAX_INT32}.`
      );
    }
    return parsed;
  }
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || !Number.isSafeInteger(raw) || raw < MIN_INT32 || raw > MAX_INT32) {
      throw new Error(
        `Invalid seed value ${String(raw)}: must be an integer between ${MIN_INT32} and ${MAX_INT32}.`
      );
    }
    return raw;
  }
  throw new Error(`Invalid seed value: expected integer, received ${typeof raw}.`);
}

export function computeSafeSpawnY(seed: number): number {
  const terrain = new TerrainHelper(seed);
  const surfaceY = terrain.findSafeSurfaceY(0, 0);
  if (!Number.isFinite(surfaceY) || surfaceY < 2) {
    throw new Error(`Failed to compute a safe spawn Y for seed ${seed}: got ${String(surfaceY)}`);
  }
  // Round to 2 decimals while staying strictly above solid ground (findSafeSurfaceY adds +1.1)
  return Math.round(surfaceY * 100) / 100;
}

async function openDbAdapter(opts: {
  tursoUrl: string;
  tursoAuthToken: string;
  dbPath: string;
  readOnly: boolean;
}): Promise<DbAdapter> {
  if (opts.tursoUrl) {
    const client: LibsqlClient = createClient({
      url: opts.tursoUrl,
      ...(opts.tursoAuthToken ? { authToken: opts.tursoAuthToken } : {}),
    });
    return {
      mode: 'turso',
      async queryAll(sql, args = []) {
        const res = await client.execute({ sql, args });
        return res.rows.map((row) => ({ ...row }) as Record<string, unknown>);
      },
      async runInTransaction(statements, beforeCommit) {
        const tx = await client.transaction('write');
        let committed = false;
        try {
          for (let i = 0; i < statements.length; i++) {
            const stmt = statements[i];
            if (beforeCommit) await beforeCommit(i, stmt);
            await tx.execute({ sql: stmt.sql, args: stmt.args ?? [] });
          }
          await tx.commit();
          committed = true;
        } catch (err) {
          if (!committed) {
            try {
              await tx.rollback();
            } catch {
              // Preserve original failure if connection/tx already aborted
            }
          }
          throw err;
        } finally {
          tx.close();
        }
      },
      async close() {
        client.close();
      },
    };
  }

  if (!fs.existsSync(opts.dbPath)) {
    throw new Error(`SQLite database file not found: ${opts.dbPath}`);
  }

  const sqlite = opts.readOnly
    ? new BetterSqliteDatabase(opts.dbPath, { readonly: true, fileMustExist: true })
    : new BetterSqliteDatabase(opts.dbPath, { fileMustExist: true });

  return {
    mode: 'sqlite',
    async queryAll(sql, args = []) {
      return sqlite.prepare(sql).all(...args) as Record<string, unknown>[];
    },
    async runInTransaction(statements, beforeCommit) {
      if (opts.readOnly) {
        throw new Error('Refusing to execute write transaction on a read-only SQLite connection.');
      }
      // Run async hook before entering synchronous better-sqlite3 transaction if needed
      const runBatch = sqlite.transaction((stmts: SqlStatement[]) => {
        for (const stmt of stmts) {
          sqlite.prepare(stmt.sql).run(...(stmt.args ?? []));
        }
      });

      if (!beforeCommit) {
        runBatch(statements);
        return;
      }

      // Use explicit SQLite BEGIN IMMEDIATE / COMMIT / ROLLBACK when async test hook is present
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (let i = 0; i < statements.length; i++) {
          const stmt = statements[i];
          await beforeCommit(i, stmt);
          sqlite.prepare(stmt.sql).run(...(stmt.args ?? []));
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // Preserve original error
        }
        throw err;
      }
    },
    async close() {
      sqlite.close();
    },
  };
}

async function getTableCounts(
  db: DbAdapter,
  failReadTable?: WorldTableName
): Promise<TableCounts> {
  const counts = emptyTableCounts();
  for (const tbl of ALL_TABLES) {
    if (failReadTable === tbl) {
      throw new Error(`Simulated database read failure on table "${tbl}"`);
    }
    const rows = await db.queryAll(`SELECT COUNT(*) AS cnt FROM ${tbl}`);
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error(`Count query returned no rows for table "${tbl}"`);
    }
    const rawCount = Number(rows[0].cnt);
    if (!Number.isInteger(rawCount) || rawCount < 0) {
      throw new Error(`Invalid row count "${String(rows[0].cnt)}" for table "${tbl}"`);
    }
    counts[tbl] = rawCount;
  }
  return counts;
}

export function verifyBackupFileIntegrity(
  filePath: string,
  expectedCounts: TableCounts
): BackupSnapshot {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size < 2) {
    throw new Error(`Backup verification failed: file is empty or invalid (${filePath})`);
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Backup verification failed: invalid JSON in ${filePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Backup verification failed: root JSON value is not an object (${filePath})`);
  }
  const tables = (parsed as { tables?: unknown }).tables;
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) {
    throw new Error(`Backup verification failed: missing "tables" object (${filePath})`);
  }

  const tablesRecord = tables as Record<string, unknown>;
  for (const tbl of ALL_TABLES) {
    if (!Object.prototype.hasOwnProperty.call(tablesRecord, tbl)) {
      throw new Error(`Backup verification failed: missing required table "${tbl}"`);
    }
    const tableRows = tablesRecord[tbl];
    if (!Array.isArray(tableRows)) {
      throw new Error(`Backup verification failed: table "${tbl}" is not an array`);
    }
    const expected = expectedCounts[tbl];
    if (tableRows.length !== expected) {
      throw new Error(
        `Backup verification failed: row-count mismatch for table "${tbl}" (expected ${expected}, got ${tableRows.length})`
      );
    }
  }

  return parsed as BackupSnapshot;
}

export async function runWorldReset(options: ResetWorldOptions = {}): Promise<ResetWorldResult> {
  const execute = Boolean(options.execute);
  const confirm = Boolean(options.confirm);
  const newSeed = options.seed !== undefined ? validateSeedValue(options.seed) : DEFAULT_WORLD_SEED;
  const safeSpawnY = computeSafeSpawnY(newSeed);
  const tursoUrl = (options.tursoUrl ?? process.env.TURSO_DATABASE_URL ?? '').trim();
  const tursoAuthToken = (options.tursoAuthToken ?? process.env.TURSO_AUTH_TOKEN ?? '').trim();
  const dbPath = path.resolve(
    SERVER_ROOT,
    (options.dbPath ?? process.env.DB_PATH ?? './data/minereal.sqlite').trim()
  );
  const backupDir = path.resolve(SERVER_ROOT, options.backupDir ?? './backups');
  const hooks = options._testHooks;
  const log = (msg: string) => {
    if (!options.silent) console.log(msg);
  };

  if (execute && !confirm) {
    throw new Error(`Refusing to execute destructive reset without ${CONFIRM_TOKEN}`);
  }

  // Dry-run must NEVER create a new SQLite database file or parent directories.
  if (!hooks?.adapter && !tursoUrl && !execute && !fs.existsSync(dbPath)) {
    log(`[resetWorld] Storage mode: sqlite`);
    log(`[resetWorld] Target seed: ${newSeed}`);
    log(`[resetWorld] Safe spawn Y: ${safeSpawnY}`);
    log(`[resetWorld] Mode: DRY-RUN (database file does not exist yet: ${dbPath}; no file was created)`);
    return {
      mode: 'sqlite',
      executed: false,
      newSeed,
      safeSpawnY,
      backupPath: null,
      databaseMissing: true,
      beforeCounts: emptyTableCounts(),
      afterCounts: emptyTableCounts(),
      worldMetaAfter: {},
    };
  }

  const db =
    hooks?.adapter ??
    (await openDbAdapter({
      tursoUrl,
      tursoAuthToken,
      dbPath,
      readOnly: !execute,
    }));

  try {
    const beforeCounts = await getTableCounts(db, hooks?.failReadTable);
    log(`[resetWorld] Storage mode: ${db.mode}`);
    log(`[resetWorld] Target seed: ${newSeed}`);
    log(`[resetWorld] Safe spawn Y: ${safeSpawnY}`);
    log(`[resetWorld] Mode: ${execute ? 'EXECUTE' : 'DRY-RUN (no changes will be written)'}`);
    log(`[resetWorld] Row counts before reset: ${JSON.stringify(beforeCounts)}`);

    if (!execute) {
      return {
        mode: db.mode,
        executed: false,
        newSeed,
        safeSpawnY,
        backupPath: null,
        beforeCounts,
        afterCounts: beforeCounts,
        worldMetaAfter: {},
      };
    }

    // 1. Full 8-table JSON backup written to a unique temp file and strictly verified BEFORE mutating
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const uniqueSuffix = crypto.randomBytes(6).toString('hex');
    const finalBackupPath = path.join(backupDir, `minereal-world-backup-${stamp}-${uniqueSuffix}.json`);
    const tempBackupPath = `${finalBackupPath}.tmp`;

    const snapshotTables = {} as Record<WorldTableName, Record<string, unknown>[]>;
    for (const tbl of ALL_TABLES) {
      if (hooks?.failReadTable === tbl) {
        throw new Error(`Backup aborted: failed to read table "${tbl}"`);
      }
      const rows = await db.queryAll(`SELECT * FROM ${tbl}`);
      if (!Array.isArray(rows)) {
        throw new Error(`Backup aborted: query for table "${tbl}" did not return an array`);
      }
      snapshotTables[tbl] = rows;
    }

    let snapshot: BackupSnapshot = {
      createdAt: new Date().toISOString(),
      storageMode: db.mode,
      targetSeed: newSeed,
      tables: snapshotTables,
    };
    if (hooks?.transformBackupSnapshot) {
      snapshot = hooks.transformBackupSnapshot(snapshot);
    }

    let serialized = JSON.stringify(snapshot, null, 2);
    if (hooks?.transformBackupFileContent) {
      serialized = hooks.transformBackupFileContent(serialized);
    }

    // Write exclusively ('wx') so we can never overwrite an existing valid backup
    try {
      fs.writeFileSync(tempBackupPath, serialized, { encoding: 'utf8', flag: 'wx' });
      verifyBackupFileIntegrity(tempBackupPath, beforeCounts);
      if (fs.existsSync(finalBackupPath)) {
        throw new Error(`Backup destination already exists; refusing to overwrite: ${finalBackupPath}`);
      }
      fs.renameSync(tempBackupPath, finalBackupPath);
    } catch (err) {
      try {
        if (fs.existsSync(tempBackupPath)) fs.unlinkSync(tempBackupPath);
      } catch {
        // Ignore cleanup failure; preserve original backup error
      }
      throw err;
    }

    // Final safety check on final backup path before opening write transaction
    verifyBackupFileIntegrity(finalBackupPath, beforeCounts);
    const stat = fs.statSync(finalBackupPath);
    log(`[resetWorld] Backup written and strictly verified (all ${ALL_TABLES.length} tables): ${finalBackupPath} (${stat.size} bytes)`);

    // 2. Execute all parameterized reset statements + audit log inside ONE atomic transaction
    const now = Date.now();
    const statements: SqlStatement[] = [
      {
        sql: `INSERT INTO world_meta (key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        args: ['seed', String(newSeed), now],
      },
      {
        sql: `INSERT INTO world_meta (key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        args: ['time_of_day', '0.28', now],
      },
      {
        sql: `INSERT INTO world_meta (key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        args: ['weather', 'clear', now],
      },
      { sql: 'DELETE FROM block_mods' },
      { sql: 'DELETE FROM block_entities' },
      { sql: 'DELETE FROM world_mobs' },
      { sql: 'DELETE FROM world_vehicles' },
      { sql: 'DELETE FROM chat_messages' },
      {
        // Preserve player_key, nickname, role, first_seen; reset gameplay progress & safe spawn position
        sql: `UPDATE players SET
          game_mode = ?,
          x = ?,
          y = ?,
          z = ?,
          yaw = ?,
          pitch = ?,
          health = ?,
          hunger = ?,
          oxygen = ?,
          kills = ?,
          deaths = ?,
          armor = ?,
          xp = ?,
          level = ?,
          is_flying = ?,
          inventory_json = NULL,
          waypoints_json = NULL,
          advancements_json = NULL,
          respawn_json = NULL,
          last_seen = ?`,
        args: ['survival', 0, safeSpawnY, 0, 0, 0, 20, 20, 20, 0, 0, 0, 0, 1, 0, now],
      },
      {
        sql: `INSERT INTO audit_logs (actor_key, actor_name, action, details, created_at)
              VALUES (?, ?, ?, ?, ?)`,
        args: ['system', 'WorldResetCLI', 'world_reset', `Reset global world to seed ${newSeed} (spawnY=${safeSpawnY})`, now],
      },
    ];

    const failIdx = hooks?.failTransactionAtIndex;
    await db.runInTransaction(
      statements,
      typeof failIdx === 'number'
        ? (stmtIndex) => {
            if (stmtIndex === failIdx) {
              throw new Error(`Simulated transaction failure at statement index ${stmtIndex}`);
            }
          }
        : undefined
    );

    // 3. Post-reset verification
    const afterCounts = await getTableCounts(db);
    const metaRows = await db.queryAll('SELECT key, value FROM world_meta');
    const worldMetaAfter: Record<string, string> = {};
    for (const r of metaRows) {
      worldMetaAfter[String(r.key)] = String(r.value);
    }

    if (
      afterCounts.block_mods !== 0 ||
      afterCounts.block_entities !== 0 ||
      afterCounts.world_mobs !== 0 ||
      afterCounts.world_vehicles !== 0 ||
      afterCounts.chat_messages !== 0
    ) {
      throw new Error(`Post-reset verification failed: ${JSON.stringify(afterCounts)}`);
    }
    if (afterCounts.players !== beforeCounts.players) {
      throw new Error(`Player count mismatch after reset! before=${beforeCounts.players} after=${afterCounts.players}`);
    }
    if (afterCounts.audit_logs !== beforeCounts.audit_logs + 1) {
      throw new Error(
        `Audit log count mismatch after reset! before=${beforeCounts.audit_logs} after=${afterCounts.audit_logs}`
      );
    }
    if (
      worldMetaAfter.seed !== String(newSeed) ||
      worldMetaAfter.time_of_day !== '0.28' ||
      worldMetaAfter.weather !== 'clear'
    ) {
      throw new Error(`world_meta verification failed: ${JSON.stringify(worldMetaAfter)}`);
    }

    log(`[resetWorld] Row counts after reset: ${JSON.stringify(afterCounts)}`);
    log(`[resetWorld] world_meta after reset: ${JSON.stringify(worldMetaAfter)}`);
    log('[resetWorld] SUCCESS: Global world reset committed atomically and verified. Restart the multiplayer server to load the fresh world.');

    return {
      mode: db.mode,
      executed: true,
      newSeed,
      safeSpawnY,
      backupPath: finalBackupPath,
      beforeCounts,
      afterCounts,
      worldMetaAfter,
    };
  } finally {
    await db.close();
  }
}

export function parseCliArgs(argv: string[]): ResetWorldOptions {
  const opts: ResetWorldOptions = { execute: false, confirm: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--execute') {
      opts.execute = true;
    } else if (arg === CONFIRM_TOKEN) {
      opts.confirm = true;
    } else if (arg === '--dry-run') {
      opts.execute = false;
    } else if (arg === '--seed') {
      const next = argv[++i];
      if (next === undefined || next === '') {
        throw new Error('Missing value for --seed flag.');
      }
      opts.seed = validateSeedValue(next);
    } else if (arg.startsWith('--seed=')) {
      const raw = arg.slice('--seed='.length);
      opts.seed = validateSeedValue(raw);
    } else if (arg === '--db') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --db flag.');
      opts.dbPath = next;
    } else if (arg.startsWith('--db=')) {
      const raw = arg.slice('--db='.length);
      if (!raw) throw new Error('Missing value for --db flag.');
      opts.dbPath = raw;
    } else if (arg === '--backup-dir') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --backup-dir flag.');
      opts.backupDir = next;
    } else if (arg.startsWith('--backup-dir=')) {
      const raw = arg.slice('--backup-dir='.length);
      if (!raw) throw new Error('Missing value for --backup-dir flag.');
      opts.backupDir = raw;
    }
  }
  return opts;
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  let cliOpts: ResetWorldOptions;
  try {
    cliOpts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error('[resetWorld] INVALID ARGUMENTS:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  runWorldReset(cliOpts).catch((err) => {
    console.error('[resetWorld] FAILED:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
