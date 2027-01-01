/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { Client } from '@colyseus/sdk';
import {
  createServerDefaultCustomization,
  getCatalogSummary,
  validateCustomizationSubmission,
  validateDisplayNameStrict,
} from '../customization/catalog.js';
import { WorldStore } from '../persistence/WorldStore.js';

const TEST_PORT = 2594;
const TEST_ADMIN_PASSCODE = 'cust_admin_test_991';
const SERVER_ENTRY = path.resolve(process.cwd(), 'dist/index.js');

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth(port: number, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return;
    } catch {
      // Wait for boot
    }
    await sleep(150);
  }
  throw new Error(`Server did not become healthy on port ${port}`);
}

function startServer(dbPath: string): ChildProcess {
  return spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DB_PATH: dbPath,
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      ADMIN_PASSCODE: TEST_ADMIN_PASSCODE,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function stopServer(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
      resolve();
    }, 5000);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

function waitForEvent<T = any>(room: any, type: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for event "${type}"`)), timeoutMs);
    room.onMessage(type, (payload: T) => {
      clearTimeout(t);
      resolve(payload);
    });
  });
}

async function runUnitChecks(): Promise<void> {
  console.log('1) Unit checks: catalog summary, display name rules & anti-spoof validation...');
  const summary = getCatalogSummary();
  assert.equal(summary.counts.models, 4);
  assert.equal(summary.counts.skins, 14);
  assert.equal(summary.counts.faces, 6);
  assert.equal(summary.counts.eyes, 5);
  assert.equal(summary.counts.hairStyles, 8);
  assert.equal(summary.counts.emotes, 6);
  assert.equal(summary.counts.idleStyles, 4);

  // Display names
  assert.equal(validateDisplayNameStrict('SkyRanger_01').ok, true);
  assert.equal(validateDisplayNameStrict('a').ok, false);
  assert.equal(validateDisplayNameStrict('ThisNameIsWayTooLongForLimit').ok, false);
  assert.equal(validateDisplayNameStrict('Bad<script>').ok, false);
  assert.equal(validateDisplayNameStrict('SuperAdmin').ok, false);
  assert.equal(validateDisplayNameStrict('BadWordFuck').ok, false);
  assert.equal(validateDisplayNameStrict('OwnerHero', true).ok, true);

  // Valid player submission
  const base = createServerDefaultCustomization('TrailScout', 'player');
  const validRes = validateCustomizationSubmission(base, { level: 1, kills: 0, role: 'player', seasonActive: false }, 'Fallback');
  assert.equal(validRes.ok, true);

  // Locked cosmetic spoof (adminOnly, level-locked, seasonal off-season)
  const spoofAdminSkin = validateCustomizationSubmission(
    { ...base, skinId: 'vault_architect' },
    { level: 1, kills: 0, role: 'player', seasonActive: false },
    'Fallback'
  );
  assert.equal(spoofAdminSkin.ok, false);

  const spoofLevelItem = validateCustomizationSubmission(
    { ...base, outfit: { ...base.outfit, headwear: 'crown' } },
    { level: 1, kills: 0, role: 'player', seasonActive: false },
    'Fallback'
  );
  assert.equal(spoofLevelItem.ok, false);

  const spoofSeasonalOffSeason = validateCustomizationSubmission(
    { ...base, skinId: 'aurora_chronicle' },
    { level: 1, kills: 0, role: 'player', seasonActive: false },
    'Fallback'
  );
  assert.equal(spoofSeasonalOffSeason.ok, false);

  // Admin can equip admin skin
  const adminOk = validateCustomizationSubmission(
    { ...base, skinId: 'vault_architect', outfit: { ...base.outfit, headwear: 'crown' } },
    { level: 1, kills: 0, role: 'admin', seasonActive: false },
    'Fallback'
  );
  assert.equal(adminOk.ok, true);

  // Invalid hex color & unknown item ID & oversized JSON
  const badHex = validateCustomizationSubmission(
    { ...base, colors: { ...base.colors, primaryColor: 'not-a-color' } },
    { level: 1, kills: 0, role: 'player', seasonActive: false },
    'Fallback'
  );
  assert.equal(badHex.ok, false);

  const badId = validateCustomizationSubmission(
    { ...base, hairStyle: 'nonexistent_mohawk_999' },
    { level: 1, kills: 0, role: 'player', seasonActive: false },
    'Fallback'
  );
  assert.equal(badId.ok, false);

  const oversized = validateCustomizationSubmission(
    { ...base, extraPadding: 'x'.repeat(5000) },
    { level: 1, kills: 0, role: 'player', seasonActive: false },
    'Fallback'
  );
  assert.equal(oversized.ok, false);
  console.log('   ✓ Unit validation & anti-spoof checks passed.');
}

async function runMigrationCheck(legacyDbPath: string): Promise<void> {
  console.log('2) Legacy DB migration check (pre-existing player preserves progress & skips onboarding)...');
  const legacyDb = new Database(legacyDbPath);
  legacyDb.exec(`
    CREATE TABLE world_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE block_mods (x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, cx INTEGER NOT NULL, cz INTEGER NOT NULL, block_type INTEGER NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (x, y, z));
    CREATE TABLE block_entities (x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, kind TEXT NOT NULL, state_json TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (x, y, z));
    CREATE TABLE world_mobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, yaw REAL NOT NULL DEFAULT 0, health REAL NOT NULL, max_health REAL NOT NULL, is_boss INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    CREATE TABLE world_vehicles (id TEXT PRIMARY KEY, type TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, yaw REAL NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    CREATE TABLE chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, sender_key TEXT NOT NULL, sender_name TEXT NOT NULL, role TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE players (
      player_key TEXT PRIMARY KEY,
      nickname TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'player',
      game_mode TEXT NOT NULL DEFAULT 'survival',
      x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
      yaw REAL NOT NULL, pitch REAL NOT NULL,
      health REAL NOT NULL DEFAULT 20, hunger REAL NOT NULL DEFAULT 20, oxygen INTEGER NOT NULL DEFAULT 20,
      kills INTEGER NOT NULL DEFAULT 0, deaths INTEGER NOT NULL DEFAULT 0,
      armor INTEGER NOT NULL DEFAULT 0, xp INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 1,
      is_flying INTEGER NOT NULL DEFAULT 0,
      inventory_json TEXT, waypoints_json TEXT, advancements_json TEXT, respawn_json TEXT,
      first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL
    );
    CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_key TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at INTEGER NOT NULL);
  `);
  legacyDb.prepare(
    `INSERT INTO players (player_key, nickname, role, game_mode, x, y, z, yaw, pitch, health, hunger, oxygen, kills, deaths, armor, level, xp, inventory_json, waypoints_json, advancements_json, respawn_json, first_seen, last_seen)
     VALUES (?, ?, 'player', 'survival', 10, 40, 20, 0, 0, 18, 16, 19, 3, 1, 8, 7, 145, ?, ?, ?, ?, 1000, 2000)`
  ).run(
    'legacy_veteran_key_01',
    'VeteranOld',
    JSON.stringify([{ id: 'diamond_sword', count: 1 }]),
    JSON.stringify([{ name: 'Home', x: 10, y: 40, z: 20 }]),
    JSON.stringify([{ id: 'first_mine', unlocked: true }]),
    JSON.stringify({ x: 10, y: 40, z: 20, bedX: 10, bedY: 40, bedZ: 20 })
  );
  legacyDb.close();

  const store = new WorldStore(legacyDbPath, 7391542);
  await store.init();
  const veteran = store.getPlayer('legacy_veteran_key_01');
  assert.ok(veteran, 'Legacy player must remain intact after migration');
  assert.equal(veteran.profileCompleted, true, 'Legacy player must be marked profileCompleted=true automatically');
  assert.equal(veteran.nickname, 'VeteranOld');
  assert.equal(veteran.level, 7);
  assert.equal(veteran.experience, 145);
  assert.equal(veteran.kills, 3);
  assert.equal(veteran.inventoryJson, JSON.stringify([{ id: 'diamond_sword', count: 1 }]));
  assert.equal(veteran.waypointsJson, JSON.stringify([{ name: 'Home', x: 10, y: 40, z: 20 }]));
  assert.equal(veteran.advancementsJson, JSON.stringify([{ id: 'first_mine', unlocked: true }]));
  assert.ok(veteran.respawnJson?.includes('bedX'));
  store.close();

  // Verify table count stays strictly 8 (resetWorld.ts invariant)
  const checkDb = new Database(legacyDbPath, { readonly: true });
  const tables = checkDb
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as { name: string }[];
  checkDb.close();
  assert.equal(tables.length, 8, `Expected strictly 8 DB tables, got ${tables.length}: ${tables.map((t) => t.name).join(', ')}`);
  console.log('   ✓ Legacy DB migration preserved 100% of progress & kept 8-table invariant.');
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minereal-cust-test-'));
  const dbPath = path.join(tmpDir, 'world.db');
  const legacyDbPath = path.join(tmpDir, 'legacy.db');

  await runUnitChecks();
  await runMigrationCheck(legacyDbPath);

  console.log('3) Live Colyseus multiplayer, onboarding gate, sync & restart persistence tests...');
  let server = startServer(dbPath);
  try {
    await waitForHealth(TEST_PORT);

    // HTTP catalog & status check
    const catRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/customization/catalog`);
    assert.equal(catRes.status, 200);
    const catJson = (await catRes.json()) as { counts: { skins: number } };
    assert.equal(catJson.counts.skins, 14);

    const statusNewRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/profile/status?playerKey=cust_alice_key_001`);
    assert.equal(statusNewRes.status, 200);
    const statusNew = (await statusNewRes.json()) as { exists: boolean; profileCompleted: boolean; displayName: string | null };
    assert.equal(statusNew.exists, false);
    assert.equal(statusNew.profileCompleted, false);
    assert.equal(statusNew.displayName, null);

    const endpoint = `ws://127.0.0.1:${TEST_PORT}`;
    const clientA = new Client(endpoint);
    const clientB = new Client(endpoint);

    const roomA = await clientA.joinOrCreate('global_world', {
      nickname: 'AliceTemp',
      playerKey: 'cust_alice_key_001',
    });
    const welcomeAPromise = waitForEvent<any>(roomA, 'welcome');
    roomA.send('request_welcome', {});
    const welcomeA = await welcomeAPromise;
    assert.equal(welcomeA.requiresCustomization, true, 'New player A must require customization');
    assert.equal(welcomeA.profileCompleted, false);
    assert.equal(welcomeA.appearanceSeq, 1, 'Initial welcome appearanceSeq must be 1');

    // Mandatory server-side gate must block chat & block_update before profile save
    const noticePromise = waitForEvent<{ message: string }>(roomA, 'error_notice');
    roomA.send('chat', { text: 'Trying to bypass onboarding' });
    const notice = await noticePromise;
    assert.match(notice.message, /Character Creation/i);

    const blockNoticePromise = waitForEvent<{ message: string }>(roomA, 'error_notice');
    roomA.send('block_update', { x: 1168, y: 33, z: 304, type: 1 });
    const blockNotice = await blockNoticePromise;
    assert.match(blockNotice.message, /Character Creation/i);

    // Player B joins
    const roomB = await clientB.joinOrCreate('global_world', {
      nickname: 'BobTemp',
      playerKey: 'cust_bob_key_002',
    });
    const welcomeBPromise = waitForEvent<any>(roomB, 'welcome');
    roomB.send('request_welcome', {});
    const welcomeB = await welcomeBPromise;
    assert.equal(welcomeB.requiresCustomization, true);
    assert.equal(welcomeB.appearanceSeq, 1);

    // Alice saves valid custom appearance and watches Bob receive customization_updated with appearanceSeq
    const aliceProfile = {
      ...createServerDefaultCustomization('StarAlice', 'player'),
      modelPreset: 'athletic',
      skinId: 'tide_voyager',
      faceId: 'cheerful',
      eyeStyle: 'bright',
      hairStyle: 'ponytail',
      colors: {
        skinTone: '#e5b895',
        hairColor: '#9333ea',
        eyeColor: '#06b6d4',
        primaryColor: '#059669',
        secondaryColor: '#0f172a',
        accentColor: '#fbbf24',
      },
      outfit: {
        top: 'jacket',
        bottom: 'cargo_pants',
        footwear: 'sneakers',
        gloves: 'leather_gloves',
        headwear: 'explorer_hat',
        facewear: 'round_specs',
        neckwear: 'trail_scarf',
        waist: 'utility_belt',
        costume: 'none',
      },
      accessories: {
        back: 'crimson_cape',
        shoulder: 'pauldrons',
        companion: 'cloud_sprite',
        aura: 'emerald_motes',
        trail: 'leaf_steps',
      },
      idleStyle: 'heroic',
      defaultEmote: 'celebrate',
    };

    const bobSawAliceUpdatePromise = waitForEvent<any>(roomB, 'customization_updated');
    const aliceSavedPromise = waitForEvent<any>(roomA, 'customization_saved');
    roomA.send('save_customization', { profile: aliceProfile });
    const aliceSaved = await aliceSavedPromise;
    assert.equal(aliceSaved.ok, true);
    assert.equal(aliceSaved.displayName, 'StarAlice');
    assert.equal(aliceSaved.profileCompleted, true);
    assert.equal(aliceSaved.requiresCustomization, false);
    assert.equal(aliceSaved.appearanceSeq, 2, 'appearanceSeq must increment on save');

    const bobSawAliceUpdate = await bobSawAliceUpdatePromise;
    assert.equal(bobSawAliceUpdate.nickname, 'StarAlice');
    assert.equal(bobSawAliceUpdate.appearanceSeq, 2);
    assert.ok(bobSawAliceUpdate.appearanceJson.includes('athletic'));
    assert.ok(bobSawAliceUpdate.appearanceJson.includes('ponytail'));
    assert.ok(bobSawAliceUpdate.appearanceJson.includes('crimson_cape'));
    assert.ok(bobSawAliceUpdate.appearanceJson.includes('cloud_sprite'));
    assert.ok(bobSawAliceUpdate.appearanceJson.includes('emerald_motes'));
    assert.ok(bobSawAliceUpdate.appearanceJson.includes('leaf_steps'));

    // Rate limit check on immediate second save
    const rateErrPromise = waitForEvent<any>(roomA, 'customization_error');
    roomA.send('save_customization', { profile: aliceProfile });
    const rateErr = await rateErrPromise;
    assert.equal(rateErr.field, 'rate');

    // Duplicate display name check (case-insensitive) by Bob
    const dupErrPromise = waitForEvent<any>(roomB, 'customization_error');
    roomB.send('save_customization', {
      profile: { ...createServerDefaultCustomization('staralice', 'player') },
    });
    const dupErr = await dupErrPromise;
    assert.equal(dupErr.field, 'displayName');
    assert.match(dupErr.reason, /already taken/i);

    // Wait >850ms for rate limit window then Bob saves a COMPLETELY DIFFERENT appearance & Alice receives it
    await sleep(900);
    const bobProfile = {
      ...createServerDefaultCustomization('MossBob', 'player'),
      modelPreset: 'compact',
      skinId: 'meadow_ranger',
      faceId: 'determined',
      eyeStyle: 'sharp',
      hairStyle: 'spiky_crest',
      colors: {
        skinTone: '#b07b55',
        hairColor: '#1d4ed8',
        eyeColor: '#22c55e',
        primaryColor: '#be123c',
        secondaryColor: '#312e81',
        accentColor: '#38bdf8',
      },
      outfit: {
        top: 'long_coat',
        bottom: 'shorts',
        footwear: 'explorer_shoes',
        gloves: 'fingerless_wraps',
        headwear: 'beanie',
        facewear: 'visor_glasses',
        neckwear: 'cape_clasp',
        waist: 'sash',
        costume: 'none',
      },
      accessories: {
        back: 'travel_backpack',
        shoulder: 'pauldrons',
        companion: 'cloud_sprite',
        aura: 'emerald_motes',
        trail: 'leaf_steps',
      },
      idleStyle: 'alert',
      defaultEmote: 'wave',
    };
    const aliceSawBobUpdatePromise = waitForEvent<any>(roomA, 'customization_updated');
    const bobSavedPromise = waitForEvent<any>(roomB, 'customization_saved');
    roomB.send('save_customization', { profile: bobProfile });
    const bobSaved = await bobSavedPromise;
    assert.equal(bobSaved.displayName, 'MossBob');
    assert.equal(bobSaved.appearanceSeq, 2);

    const aliceSawBobUpdate = await aliceSawBobUpdatePromise;
    assert.equal(aliceSawBobUpdate.nickname, 'MossBob');
    assert.equal(aliceSawBobUpdate.appearanceSeq, 2);
    assert.ok(aliceSawBobUpdate.appearanceJson.includes('compact'));
    assert.ok(aliceSawBobUpdate.appearanceJson.includes('spiky_crest'));
    assert.ok(aliceSawBobUpdate.appearanceJson.includes('travel_backpack'));
    assert.ok(aliceSawBobUpdate.appearanceJson.includes('visor_glasses'));
    assert.ok(aliceSawBobUpdate.appearanceJson.includes('long_coat'));
    assert.ok(aliceSawBobUpdate.appearanceJson.includes('leaf_steps'));

    // Emote sync test (bidirectional broadcast)
    const bobSawEmotePromise = waitForEvent<any>(roomB, 'player_emote');
    roomA.send('emote_play', { emote: 'dance' });
    const bobSawEmote = await bobSawEmotePromise;
    assert.equal(bobSawEmote.sessionId, roomA.sessionId);
    assert.equal(bobSawEmote.emote, 'dance');
    assert.ok(bobSawEmote.emoteSeq >= 1);

    // Late joiner sees BOTH Alice's & Bob's complete saved appearances & appearanceSeq in Colyseus state
    const clientC = new Client(endpoint);
    const roomC = await clientC.joinOrCreate('global_world', {
      nickname: 'LateCharlie',
      playerKey: 'cust_charlie_key_003',
    });
    await sleep(300);
    const aliceInC = (roomC.state as any).players.get(roomA.sessionId);
    const bobInC = (roomC.state as any).players.get(roomB.sessionId);
    assert.ok(aliceInC, 'Late joiner must see Alice in state');
    assert.ok(bobInC, 'Late joiner must see Bob in state');
    assert.equal(aliceInC.nickname, 'StarAlice');
    assert.equal(aliceInC.profileCompleted, true);
    assert.equal(aliceInC.appearanceSeq, 2);
    assert.ok(String(aliceInC.appearanceJson).includes('crimson_cape'));
    assert.ok(String(aliceInC.appearanceJson).includes('athletic'));
    assert.equal(bobInC.nickname, 'MossBob');
    assert.equal(bobInC.profileCompleted, true);
    assert.equal(bobInC.appearanceSeq, 2);
    assert.ok(String(bobInC.appearanceJson).includes('travel_backpack'));
    assert.ok(String(bobInC.appearanceJson).includes('compact'));

    const snapshotOut = process.env.CUSTOMIZATION_SNAPSHOT_OUT?.trim();
    if (snapshotOut) {
      fs.writeFileSync(
        snapshotOut,
        JSON.stringify({
          aliceSeenByBob: {
            sessionId: bobSawAliceUpdate.sessionId,
            nickname: bobSawAliceUpdate.nickname,
            appearanceJson: bobSawAliceUpdate.appearanceJson,
            appearanceSeq: bobSawAliceUpdate.appearanceSeq,
            profileCompleted: bobSawAliceUpdate.profileCompleted,
            emoteEvent: bobSawEmote,
          },
          bobSeenByAlice: {
            sessionId: aliceSawBobUpdate.sessionId,
            nickname: aliceSawBobUpdate.nickname,
            appearanceJson: aliceSawBobUpdate.appearanceJson,
            appearanceSeq: aliceSawBobUpdate.appearanceSeq,
            profileCompleted: aliceSawBobUpdate.profileCompleted,
          },
          aliceSeenByLateC: {
            sessionId: roomA.sessionId,
            nickname: aliceInC.nickname,
            appearanceJson: aliceInC.appearanceJson,
            appearanceSeq: aliceInC.appearanceSeq,
            profileCompleted: aliceInC.profileCompleted,
            activeEmote: aliceInC.activeEmote,
            emoteSeq: aliceInC.emoteSeq,
          },
          bobSeenByLateC: {
            sessionId: roomB.sessionId,
            nickname: bobInC.nickname,
            appearanceJson: bobInC.appearanceJson,
            appearanceSeq: bobInC.appearanceSeq,
            profileCompleted: bobInC.profileCompleted,
          },
        }),
        'utf8'
      );
    }

    await roomA.leave();
    await roomB.leave();
    await roomC.leave();

    // Restart server & verify full persistence + skipped onboarding for BOTH returning players
    await stopServer(server);
    server = startServer(dbPath);
    await waitForHealth(TEST_PORT);

    const statusAliceAfter = await fetch(`http://127.0.0.1:${TEST_PORT}/api/profile/status?playerKey=cust_alice_key_001`);
    const statusAliceJson = (await statusAliceAfter.json()) as {
      exists: boolean;
      profileCompleted: boolean;
      displayName: string | null;
    };
    assert.equal(statusAliceJson.exists, true);
    assert.equal(statusAliceJson.profileCompleted, true);
    assert.equal(statusAliceJson.displayName, 'StarAlice');

    const statusBobAfter = await fetch(`http://127.0.0.1:${TEST_PORT}/api/profile/status?playerKey=cust_bob_key_002`);
    const statusBobJson = (await statusBobAfter.json()) as {
      exists: boolean;
      profileCompleted: boolean;
      displayName: string | null;
    };
    assert.equal(statusBobJson.exists, true);
    assert.equal(statusBobJson.profileCompleted, true);
    assert.equal(statusBobJson.displayName, 'MossBob');

    const clientA2 = new Client(endpoint);
    const roomA2 = await clientA2.joinOrCreate('global_world', {
      nickname: 'StaleOverrideName',
      playerKey: 'cust_alice_key_001',
    });
    const welcomeA2Promise = waitForEvent<any>(roomA2, 'welcome');
    roomA2.send('request_welcome', {});
    const welcomeA2 = await welcomeA2Promise;
    assert.equal(welcomeA2.requiresCustomization, false, 'Returning player A must skip onboarding');
    assert.equal(welcomeA2.profileCompleted, true);
    assert.equal(welcomeA2.nickname, 'StarAlice', 'Returning player A keeps saved displayName');
    assert.equal(welcomeA2.playerKey, 'cust_alice_key_001');
    assert.ok(String(welcomeA2.appearanceJson).includes('crimson_cape'));
    assert.ok(String(welcomeA2.appearanceJson).includes('cloud_sprite'));

    const clientB2 = new Client(endpoint);
    const roomB2 = await clientB2.joinOrCreate('global_world', {
      nickname: 'StaleBobOverride',
      playerKey: 'cust_bob_key_002',
    });
    const welcomeB2Promise = waitForEvent<any>(roomB2, 'welcome');
    roomB2.send('request_welcome', {});
    const welcomeB2 = await welcomeB2Promise;
    assert.equal(welcomeB2.requiresCustomization, false, 'Returning player B must skip onboarding');
    assert.equal(welcomeB2.profileCompleted, true);
    assert.equal(welcomeB2.nickname, 'MossBob', 'Returning player B keeps saved displayName');
    assert.equal(welcomeB2.playerKey, 'cust_bob_key_002');
    assert.ok(String(welcomeB2.appearanceJson).includes('travel_backpack'));
    assert.ok(String(welcomeB2.appearanceJson).includes('visor_glasses'));

    await roomA2.leave();
    await roomB2.leave();

    // Existing pre-migration veteran player check against restarted server using migrated legacy DB
    await stopServer(server);
    server = startServer(legacyDbPath);
    await waitForHealth(TEST_PORT);

    const vetClient = new Client(endpoint);
    const vetRoom = await vetClient.joinOrCreate('global_world', {
      nickname: 'AttemptedOverrideVet',
      playerKey: 'legacy_veteran_key_01',
    });
    const vetWelcomePromise = waitForEvent<any>(vetRoom, 'welcome');
    vetRoom.send('request_welcome', {});
    const vetWelcome = await vetWelcomePromise;
    assert.equal(vetWelcome.requiresCustomization, false, 'Existing veteran player must NEVER be forced into onboarding');
    assert.equal(vetWelcome.profileCompleted, true);
    assert.equal(vetWelcome.playerKey, 'legacy_veteran_key_01');
    assert.equal(vetWelcome.nickname, 'VeteranOld');
    assert.equal(vetWelcome.level, 7);
    assert.equal(vetWelcome.experience, 145);
    assert.equal(vetWelcome.kills, 3);
    assert.ok(String(vetWelcome.inventoryJson).includes('diamond_sword'));
    assert.ok(String(vetWelcome.waypointsJson).includes('Home'));
    assert.ok(String(vetWelcome.advancementsJson).includes('first_mine'));

    // Veteran player (level 7) freely equips epic/legendary customization WITHOUT losing any progress or account identity
    const vetProfile = {
      ...createServerDefaultCustomization('VeteranOld', 'player'),
      modelPreset: 'mystic',
      eyeStyle: 'glowing',
      hairStyle: 'long_flow',
      outfit: {
        top: 'cyber_plate',
        bottom: 'armored_greaves',
        footwear: 'heavy_greaves',
        gloves: 'gauntlets',
        headwear: 'crown',
        facewear: 'explorer_goggles',
        neckwear: 'collar_mantle',
        waist: 'utility_belt',
        costume: 'neon_pilot',
      },
      accessories: {
        back: 'feather_wings',
        shoulder: 'shoulder_banner',
        companion: 'mini_drone',
        aura: 'frost_spark',
        trail: 'ember_sparks',
      },
    };
    const vetSavedPromise = waitForEvent<any>(vetRoom, 'customization_saved');
    vetRoom.send('save_customization', { profile: vetProfile });
    const vetSaved = await vetSavedPromise;
    assert.equal(vetSaved.ok, true);
    assert.equal(vetSaved.appearanceSeq, 2);

    // Export veteran snapshot for 3D PlayerModel wings/drone/glowing/crown verification
    if (snapshotOut && fs.existsSync(snapshotOut)) {
      const prevDump = JSON.parse(fs.readFileSync(snapshotOut, 'utf8'));
      prevDump.veteranHighLevel = {
        sessionId: vetRoom.sessionId,
        nickname: vetSaved.displayName,
        appearanceJson: vetSaved.appearanceJson,
        appearanceSeq: vetSaved.appearanceSeq,
        profileCompleted: true,
      };
      fs.writeFileSync(snapshotOut, JSON.stringify(prevDump), 'utf8');
    }
    await vetRoom.leave();

    const vetCheckDb = new Database(legacyDbPath, { readonly: true });
    const vetRow = vetCheckDb
      .prepare('SELECT player_key, nickname, level, xp, kills, inventory_json, waypoints_json, advancements_json, appearance_json, profile_completed FROM players WHERE player_key = ?')
      .get('legacy_veteran_key_01') as any;
    vetCheckDb.close();
    assert.equal(vetRow.player_key, 'legacy_veteran_key_01');
    assert.equal(vetRow.nickname, 'VeteranOld');
    assert.equal(vetRow.level, 7);
    assert.equal(vetRow.xp, 145);
    assert.equal(vetRow.kills, 3);
    assert.ok(String(vetRow.inventory_json).includes('diamond_sword'));
    assert.ok(String(vetRow.waypoints_json).includes('Home'));
    assert.ok(String(vetRow.advancements_json).includes('first_mine'));
    assert.ok(String(vetRow.appearance_json).includes('feather_wings'));
    assert.ok(String(vetRow.appearance_json).includes('mini_drone'));
    assert.ok(String(vetRow.appearance_json).includes('neon_pilot'));
    assert.equal(vetRow.profile_completed, 1);

    console.log('   ✓ All live Colyseus bidirectional sync, appearanceSeq, emote, late joiner, restart & veteran preservation tests passed!');
  } finally {
    await stopServer(server);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ customizationTest FAILED:', err);
  process.exit(1);
});
