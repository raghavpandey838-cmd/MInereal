/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@colyseus/sdk';
import { completeTestProfile } from './testProfileHelper.js';
import { DEFAULT_WORLD_SEED as SERVER_DEFAULT_SEED, TerrainHelper, type BiomeId } from '../world/TerrainHelper.js';
import { WorldStore } from '../persistence/WorldStore.js';
import { GlobalWorldState, PlayerSchema } from '../schema/WorldState.js';
import {
  getMobHeight,
  getMobHitRadius,
  ITEM_MAX_DURABILITY as SERVER_ITEM_DURABILITY,
  ServerSimulation,
} from '../entities/ServerSimulation.js';
import { BlockType, CHUNK_HEIGHT, SEA_LEVEL } from '../types/world.js';
import {
  computeSafeSpawnY,
  parseCliArgs,
  runWorldReset,
  verifyBackupFileIntegrity,
} from './resetWorld.js';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function testTerrainBiomes(): Promise<void> {
  console.log('1) Testing biome distribution, caves, ores, bedrock, tree diversity & spawn safety...');
  assert.equal(SERVER_DEFAULT_SEED, 7391542, 'Server default seed must be 7391542');

  const serverTerrain = new TerrainHelper(SERVER_DEFAULT_SEED);

  // Spawn safety check around (0, 0)
  const spawnCol = serverTerrain.getColumnInfo(0, 0);
  assert.ok(spawnCol.height > SEA_LEVEL, `Spawn must be dry land above sea level, got ${spawnCol.height}`);
  assert.ok(spawnCol.height <= SEA_LEVEL + 10, `Spawn must be gentle terrain, got ${spawnCol.height}`);
  assert.notEqual(spawnCol.biome, 'ocean');
  assert.notEqual(spawnCol.biome, 'river');

  // Biome sampling across a wide area
  const biomeCounts: Record<BiomeId, number> = {
    plains: 0,
    forest: 0,
    desert: 0,
    mountains: 0,
    jungle: 0,
    snow: 0,
    savanna: 0,
    swamp: 0,
    beach: 0,
    ocean: 0,
    river: 0,
  };
  let lakeCount = 0;
  let totalSamples = 0;
  for (let x = -1800; x <= 1800; x += 24) {
    for (let z = -1800; z <= 1800; z += 24) {
      const info = serverTerrain.getColumnInfo(x, z);
      biomeCounts[info.biome] += 1;
      if (info.isLake) lakeCount += 1;
      totalSamples += 1;
    }
  }
  console.log('   Biome distribution:', JSON.stringify(biomeCounts), 'lakes:', lakeCount);
  for (const [biome, count] of Object.entries(biomeCounts)) {
    assert.ok(count > 0, `Expected biome '${biome}' to appear in world sample`);
  }
  assert.ok(lakeCount > 0, 'Expected inland lakes to appear in world sample');
  const mountainShare = biomeCounts.mountains / totalSamples;
  const openLandShare = (biomeCounts.plains + biomeCounts.forest) / totalSamples;
  assert.ok(mountainShare < 0.25, `Mountains should be selective, not dominant (got ${(mountainShare * 100).toFixed(1)}%)`);
  assert.ok(openLandShare > 0.15, `Plains + Forest should be well represented (got ${(openLandShare * 100).toFixed(1)}%)`);

  // Underground cave, ore, bedrock & tree log variety verification
  let foundCaveAir = false;
  let foundOre = false;
  const foundTreeLogs = new Set<number>();
  for (let x = -240; x <= 240; x += 4) {
    for (let z = -240; z <= 240; z += 4) {
      assert.equal(serverTerrain.getProceduralBlock(x, 0, z), BlockType.BEDROCK, 'y=0 must always be bedrock');
      const h = serverTerrain.getColumnHeight(x, z);
      if (h > SEA_LEVEL + 4) {
        for (let y = 6; y < h - 4; y++) {
          const b = serverTerrain.getProceduralBlock(x, y, z);
          if (b === BlockType.AIR) foundCaveAir = true;
          if (
            b === BlockType.COAL_ORE ||
            b === BlockType.IRON_ORE ||
            b === BlockType.GOLD_ORE ||
            b === BlockType.REDSTONE_ORE ||
            b === BlockType.DIAMOND_ORE
          ) {
            foundOre = true;
          }
        }
      }
      for (let y = h + 1; y <= Math.min(CHUNK_HEIGHT - 1, h + 12); y++) {
        const b = serverTerrain.getProceduralBlock(x, y, z);
        if (b >= BlockType.SPRUCE_LOG && b <= BlockType.CHERRY_LOG) foundTreeLogs.add(b);
        if (b === BlockType.OAK_LOG) foundTreeLogs.add(b);
      }
    }
  }
  assert.ok(foundCaveAir, 'Underground caves must be carved beneath dry land');
  assert.ok(foundOre, 'Underground ores must exist');
  assert.ok(foundTreeLogs.size >= 2, `Expected multiple wood/tree log types, found ${foundTreeLogs.size}`);

  // Seed determinism
  const altTerrain = new TerrainHelper(SERVER_DEFAULT_SEED + 999);
  let diffCols = 0;
  for (let x = 0; x < 300; x += 20) {
    if (altTerrain.getColumnHeight(x, 120) !== serverTerrain.getColumnHeight(x, 120)) diffCols++;
  }
  assert.ok(diffCols > 0, 'Different world seeds must produce different terrain');
  // 100% Block-for-block client/server parity across 5 chunks including borders & tree canopies
  const worldGenUrl = pathToFileURL(path.resolve(process.cwd(), '../src/game/worldGen.ts')).href;
  const clientWorldGenMod = (await import(worldGenUrl)) as {
    DEFAULT_WORLD_SEED: number;
    WorldGenerator: new (seed: number) => {
      getColumnInfo(wx: number, wz: number): { height: number; biome: string };
      getBlockAt(wx: number, y: number, wz: number): number;
    };
  };
  assert.equal(clientWorldGenMod.DEFAULT_WORLD_SEED, SERVER_DEFAULT_SEED, 'Client & server default seeds must match');
  const clientGen = new clientWorldGenMod.WorldGenerator(SERVER_DEFAULT_SEED);
  const testChunks = [
    [0, 0],
    [1, 0],
    [-1, 2],
    [5, -3],
    [12, 9],
  ];
  let checkedBlocks = 0;
  for (const [cx, cz] of testChunks) {
    for (let lx = 0; lx < 16; lx++) {
      for (let lz = 0; lz < 16; lz++) {
        const wx = cx * 16 + lx;
        const wz = cz * 16 + lz;
        const sInfo = serverTerrain.getColumnInfo(wx, wz);
        const cInfo = clientGen.getColumnInfo(wx, wz);
        assert.equal(cInfo.height, sInfo.height, `Height mismatch at (${wx},${wz})`);
        assert.equal(cInfo.biome, sInfo.biome, `Biome mismatch at (${wx},${wz})`);
        for (let y = 0; y < CHUNK_HEIGHT; y++) {
          const sb = serverTerrain.getProceduralBlock(wx, y, wz);
          const cb = clientGen.getBlockAt(wx, y, wz);
          assert.equal(cb, sb, `Block mismatch at (${wx},${y},${wz}): client=${cb} server=${sb}`);
          checkedBlocks++;
        }
      }
    }
  }
  console.log(`   PASS: Verified biomes, caves, ores, bedrock, trees, spawn & 100% client/server parity (${checkedBlocks} blocks)!`);
}

async function testWardenFixes(): Promise<void> {
  console.log('2) Testing Warden hitbox, NaN health recovery, stuck escape & deleteMob persistence...');
  assert.equal(getMobHeight('warden'), 2.8);
  assert.equal(getMobHitRadius('warden'), 1.45);

  const dir = makeTempDir('minereal-warden-test-');
  const dbPath = path.join(dir, 'test.sqlite');
  try {
    const store = new WorldStore(dbPath, SERVER_DEFAULT_SEED, { tursoUrl: '', nodeEnv: 'development' });
    await store.init();
    const terrain = new TerrainHelper(SERVER_DEFAULT_SEED);
    const state = new GlobalWorldState();
    state.worldSeed = SERVER_DEFAULT_SEED;
    const dummyPlayer = new PlayerSchema();
    dummyPlayer.sessionId = 'sess_test';
    dummyPlayer.x = 50;
    dummyPlayer.y = 40;
    dummyPlayer.z = 50;
    state.players.set('sess_test', dummyPlayer);

    const sim = new ServerSimulation(state, store, terrain);

    // Save a Warden with NaN health (saveMob sanitizes to finite HP), then also inject NaN directly in cache
    store.saveMob({
      id: 'corrupt_warden_1',
      type: 'warden',
      x: 10,
      y: terrain.getColumnHeight(10, 10) + 1,
      z: 10,
      yaw: 0,
      health: Number.NaN,
      maxHealth: 260,
      isBoss: true,
      updatedAt: Date.now(),
    });
    const savedCorrupt = store.getAllMobs().find((m) => m.id === 'corrupt_warden_1');
    assert.ok(savedCorrupt && Number.isFinite(savedCorrupt.health) && savedCorrupt.health > 0, 'saveMob must sanitize NaN health');
    (store as unknown as { mobsCache: Map<string, { health: number }> }).mobsCache.get('corrupt_warden_1')!.health = Number.NaN;
    sim.hydratePersistentEntities();
    const w = state.mobs.get('corrupt_warden_1');
    assert.ok(w, 'Corrupted warden should hydrate safely');
    assert.ok(Number.isFinite(w.health) && w.health > 0, `NaN health must recover to finite HP, got ${w.health}`);

    const noopCallbacks = {
      isPlayerSpawnProtected: () => false,
      onMobHitPlayer: () => {},
      onCreeperExplode: () => {},
      onProjectileBlockImpact: () => {},
      onPearlTeleport: () => {},
      onItemPickup: () => {},
    };

    // Tall projectile hit at head height (y + 2.4)
    sim.spawnProjectile('arrow', 'sess_test', true, w.x - 0.5, w.y + 2.4, w.z, 25, 0, 0, 15, 0);
    let damagedFromHeadShot = false;
    sim.stepEntities(0.05, {
      ...noopCallbacks,
      onMobDamaged: (mobId) => {
        if (mobId === 'corrupt_warden_1') damagedFromHeadShot = true;
      },
    });
    assert.ok(damagedFromHeadShot, 'Arrow aimed at Warden head (y+2.4) must register a hit');

    // Embedded Warden escape upward
    const groundY = terrain.getColumnHeight(10, 10);
    w.y = groundY - 2;
    sim.stepEntities(0.05, noopCallbacks);
    assert.ok(w.y >= groundY, `Embedded Warden must escape upward (got y=${w.y}, groundY=${groundY})`);

    // Force-damage NaN guard + full kill & DB removal
    w.health = Number.NaN;
    const dmgRes = sim.damageMob('corrupt_warden_1', 260, 0, 0);
    assert.ok(dmgRes.hit && dmgRes.killed, 'damageMob must recover NaN health and allow killing the Warden');
    assert.equal(state.mobs.has('corrupt_warden_1'), false, 'Killed Warden must be removed from room state');

    // deleteMob must delete even on cache miss
    store.saveMob({
      id: 'ghost_mob_cache_miss',
      type: 'warden',
      x: 20,
      y: 40,
      z: 20,
      yaw: 0,
      health: 260,
      maxHealth: 260,
      isBoss: true,
      updatedAt: Date.now(),
    });
    await store.flush();
    await store.close();

    const store2 = new WorldStore(dbPath, SERVER_DEFAULT_SEED, { tursoUrl: '', nodeEnv: 'development' });
    await store2.init();
    assert.ok(!store2.getAllMobs().some((m) => m.id === 'corrupt_warden_1'), 'Killed Warden must stay deleted after restart');
    assert.ok(store2.getAllMobs().some((m) => m.id === 'ghost_mob_cache_miss'));
    (store2 as unknown as { mobsCache: Map<string, unknown> }).mobsCache.delete('ghost_mob_cache_miss');
    store2.deleteMob('ghost_mob_cache_miss');
    await store2.flush();
    await store2.close();

    const store3 = new WorldStore(dbPath, SERVER_DEFAULT_SEED, { tursoUrl: '', nodeEnv: 'development' });
    await store3.init();
    assert.ok(!store3.getAllMobs().some((m) => m.id === 'ghost_mob_cache_miss'), 'deleteMob must remove DB row even on cache miss');
    await store3.close();
    console.log('   PASS: Warden hitbox, NaN recovery, stuck escape & deleteMob verified!');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testMythicKitAndDurabilitySync(): Promise<void> {
  console.log('3) Testing Mythic Hunter Kit sync, durability parity, grapple validation & reconnect persistence...');
  assert.equal(SERVER_ITEM_DURABILITY.lightning_trident, 512);
  assert.equal(SERVER_ITEM_DURABILITY.fire_staff, 384);
  assert.equal(SERVER_ITEM_DURABILITY.grappling_hook, 384);

  const constantsUrl = pathToFileURL(path.resolve(process.cwd(), '../src/game/constants.ts')).href;
  const clientConstants = (await import(constantsUrl)) as { ITEM_MAX_DURABILITY: Record<string, number> };
  assert.equal(SERVER_ITEM_DURABILITY.lightning_trident, clientConstants.ITEM_MAX_DURABILITY.lightning_trident);
  assert.equal(SERVER_ITEM_DURABILITY.fire_staff, clientConstants.ITEM_MAX_DURABILITY.fire_staff);
  assert.equal(SERVER_ITEM_DURABILITY.grappling_hook, clientConstants.ITEM_MAX_DURABILITY.grappling_hook);

  const dir = makeTempDir('minereal-kit-test-');
  const dbPath = path.join(dir, 'kit.sqlite');
  const testPort = 2617;
  process.env.PORT = String(testPort);
  process.env.HOST = '127.0.0.1';
  process.env.DB_PATH = dbPath;
  process.env.TURSO_DATABASE_URL = '';
  process.env.WORLD_SEED = String(SERVER_DEFAULT_SEED);
  process.env.ADMIN_PASSCODE = 'test-audit-admin-secret';

  const { startMultiplayerServer } = await import('../index.js');
  const server = await startMultiplayerServer(testPort);

  try {
    const client = new Client(`http://127.0.0.1:${testPort}`, {
      fetchFn: (url, init) => globalThis.fetch(url, { ...init, credentials: 'omit' }),
    });
    const room = await client.joinOrCreate('global_world', {
      playerKey: 'pk_mythic_tester_1',
      nickname: 'MythicTester',
      gameMode: 'survival',
    });
    await completeTestProfile(room, 'MythicTester');

    let lastInvSync: { inventoryJson: string; reason?: string } | null = null;
    room.onMessage('welcome', () => {});
    room.onMessage('lightning_fx', () => {});
    room.onMessage('inventory_sync', (p: { inventoryJson: string; reason?: string }) => {
      lastInvSync = p;
    });
    await delay(150);

    room.send('equip_mythic_kit', {});
    await delay(200);
    assert.ok(lastInvSync, 'Server must respond with inventory_sync after equip_mythic_kit');
    assert.equal((lastInvSync as { reason?: string }).reason, 'mythic_kit');
    const kit = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | {
      id: string;
      count: number;
      durability?: number;
      maxDurability?: number;
    })[];
    assert.equal(kit[0]?.id, 'lightning_trident');
    assert.equal(kit[0]?.durability, 512);
    assert.equal(kit[1]?.id, 'fire_staff');
    assert.equal(kit[1]?.durability, 384);
    assert.equal(kit[2]?.id, 'grappling_hook');
    assert.equal(kit[2]?.durability, 384);
    assert.equal(kit[3]?.id, 'diamond_sword');
    assert.equal(kit[4]?.id, 'diamond_pickaxe');
    assert.equal(kit[5]?.id, 'bow');
    assert.equal(kit[6]?.id, 'arrow');
    assert.equal(kit[6]?.count, 64);
    assert.equal(kit[7]?.id, 'golden_apple');
    assert.equal(kit[7]?.count, 8);
    assert.equal(kit[8]?.id, 'totem_of_undying');
    assert.equal(kit[8]?.count, 1);

    // Trident strike decrements durability canonically
    const me = room.state.players.get(room.sessionId) as PlayerSchema | undefined;
    room.send('move', { x: me?.x ?? 0, y: me?.y ?? 35, z: me?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'lightning_trident' });
    await delay(80);
    room.send('trident_strike', { tx: (me?.x ?? 0) + 5, ty: me?.y ?? 35, tz: me?.z ?? 0 });
    await delay(200);
    const afterTrident = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; durability?: number })[];
    assert.equal(afterTrident[0]?.durability, 511, 'trident_strike must decrement durability server-side');

    // Grapple validates range & held item and decrements durability
    room.send('move', { x: me?.x ?? 0, y: me?.y ?? 35, z: me?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'grappling_hook' });
    await delay(80);
    room.send('ability_use', { kind: 'grapple', tx: (me?.x ?? 0) + 120, ty: me?.y ?? 35, tz: me?.z ?? 0 });
    await delay(120);
    const afterBadGrapple = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; durability?: number })[];
    assert.equal(afterBadGrapple[2]?.durability, 384, 'Out-of-range grapple must be rejected');

    room.send('ability_use', { kind: 'grapple', tx: (me?.x ?? 0) + 10, ty: me?.y ?? 35, tz: me?.z ?? 0, slotIndex: 2 });
    await delay(200);
    const afterGoodGrapple = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; durability?: number })[];
    assert.equal(afterGoodGrapple[2]?.durability, 383, 'Valid grapple must decrement durability server-side');

    // Bow & Arrow authoritative consumption + bow durability decrement
    room.send('move', { x: me?.x ?? 0, y: me?.y ?? 35, z: me?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    await delay(80);
    room.send('projectile_fire', {
      kind: 'arrow',
      ox: me?.x ?? 0,
      oy: (me?.y ?? 35) + 1.0,
      oz: me?.z ?? 0,
      dx: 1,
      dy: 0,
      dz: 0,
      slotIndex: 5,
    });
    await delay(200);
    assert.equal((lastInvSync as { reason?: string }).reason, 'bow');
    const afterBowShot = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; count: number; durability?: number })[];
    assert.equal(afterBowShot[5]?.durability, 383, 'Bow durability must decrement by 1');
    assert.equal(afterBowShot[6]?.count, 63, 'Arrow count must decrement by 1');

    // Duplicate identical items: firing trident from slot 3 must ONLY decrement slot 3 (leave slot 0 intact)
    const dupInv = new Array(36).fill(null) as (null | { id: string; count: number; durability?: number; maxDurability?: number })[];
    dupInv[0] = { id: 'lightning_trident', count: 1, durability: 512, maxDurability: 512 };
    dupInv[3] = { id: 'lightning_trident', count: 1, durability: 512, maxDurability: 512 };
    dupInv[4] = { id: 'nether_star', count: 2 };
    dupInv[5] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    dupInv[6] = { id: 'arrow', count: 1 };
    dupInv[8] = { id: 'totem_of_undying', count: 1 };
    room.send('save_player_state', { inventoryJson: JSON.stringify(dupInv) });
    await delay(120);
    // Reset rate limit window by waiting slightly > trident cooldown if needed
    await delay(500);
    room.send('move', { x: me?.x ?? 0, y: me?.y ?? 35, z: me?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'lightning_trident' });
    await delay(80);
    room.send('trident_strike', { tx: (me?.x ?? 0) + 4, ty: me?.y ?? 35, tz: me?.z ?? 0, slotIndex: 3 });
    await delay(200);
    const afterDupTrident = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; durability?: number })[];
    assert.equal(afterDupTrident[0]?.durability, 512, 'Duplicate trident in slot 0 must NOT lose durability when slot 3 is active');
    assert.equal(afterDupTrident[3]?.durability, 511, 'Active duplicate trident in slot 3 MUST lose durability');

    // Wait for initial join spawn protection (5s) to clear so PvE damage applies legitimately
    for (let i = 0; i < 60; i++) {
      if (!(room.state.players.get(room.sessionId) as PlayerSchema | undefined)?.isSpawnProtected) break;
      await delay(100);
    }

    // Nether Star authoritative consumption & Overdrive heal (+10 HP, hunger=20)
    room.send('pve_health', { kind: 'damage', amount: 14, cause: 'test_hit' });
    await delay(120);
    const beforeOverdriveHp = (room.state.players.get(room.sessionId) as PlayerSchema).health;
    assert.ok(beforeOverdriveHp <= 6, `Expected low HP before overdrive, got ${beforeOverdriveHp}`);
    // Direct client spoof of nether_star or totem heal must be rejected
    room.send('pve_health', { kind: 'heal', amount: 10, cause: 'nether_star' });
    room.send('pve_health', { kind: 'heal', amount: 12, cause: 'totem' });
    await delay(120);
    assert.equal(
      (room.state.players.get(room.sessionId) as PlayerSchema).health,
      beforeOverdriveHp,
      'Spoofed nether_star/totem heals must be rejected'
    );
    room.send('move', { x: me?.x ?? 0, y: me?.y ?? 35, z: me?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'nether_star' });
    await delay(80);
    room.send('ability_use', { kind: 'overdrive', slotIndex: 4 });
    await delay(200);
    assert.equal((lastInvSync as { reason?: string }).reason, 'overdrive');
    const afterOverdrive = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; count: number })[];
    assert.equal(afterOverdrive[4]?.count, 1, 'Nether Star must be consumed authoritatively (2 -> 1)');
    const overdrivePlayer = room.state.players.get(room.sessionId) as PlayerSchema;
    assert.equal(overdrivePlayer.isOverdrive, true, 'Overdrive must activate server-side');
    assert.equal(overdrivePlayer.health, Math.min(20, beforeOverdriveHp + 10), 'Overdrive must grant +10 HP server-side');

    // Last arrow consumed -> shooting again with 0 arrows must be rejected
    room.send('move', { x: me?.x ?? 0, y: me?.y ?? 35, z: me?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    await delay(250);
    room.send('projectile_fire', { kind: 'arrow', ox: me?.x ?? 0, oy: (me?.y ?? 35) + 1.0, oz: me?.z ?? 0, dx: 1, dy: 0, dz: 0, slotIndex: 5 });
    await delay(200);
    const afterLastArrow = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; count: number; durability?: number })[];
    assert.equal(afterLastArrow[6], null, 'Last arrow must be cleared when count hits 0');
    assert.equal(afterLastArrow[5]?.durability, 383, 'Bow durability must decrement to 383');
    const projBeforeNoArrow = room.state.projectiles.size;
    await delay(250);
    room.send('projectile_fire', { kind: 'arrow', ox: me?.x ?? 0, oy: (me?.y ?? 35) + 1.0, oz: me?.z ?? 0, dx: 1, dy: 0, dz: 0, slotIndex: 5 });
    await delay(150);
    assert.equal(room.state.projectiles.size, projBeforeNoArrow, 'Bow must not fire with 0 arrows');

    // Authoritative Totem of Undying save on lethal PvE damage
    const playerFxEvents: { sessionId: string; kind: string }[] = [];
    room.onMessage('player_fx', (fx: { sessionId: string; kind: string }) => playerFxEvents.push(fx));
    room.send('pve_health', { kind: 'damage', amount: 20, cause: 'test_lethal' });
    await delay(200);
    assert.equal((lastInvSync as { reason?: string }).reason, 'totem');
    assert.ok(
      playerFxEvents.some((f) => f.sessionId === room.sessionId && f.kind === 'totem'),
      'Server must broadcast player_fx(totem) on save'
    );
    const afterTotem = JSON.parse((lastInvSync as { inventoryJson: string }).inventoryJson) as (null | { id: string; count: number })[];
    assert.equal(afterTotem[8], null, 'Totem must be consumed authoritatively');
    const savedPlayer = room.state.players.get(room.sessionId) as PlayerSchema;
    assert.equal(savedPlayer.isDead, false, 'Player saved by totem must stay alive');
    assert.equal(savedPlayer.health, 12, 'Player saved by totem must recover to 12 HP');

    // Spoofed heldItem without owning item must be rejected
    const spoofClient = await client.joinOrCreate('global_world', {
      playerKey: 'pk_spoof_tester_1',
      nickname: 'SpoofTester',
      gameMode: 'survival',
    });
    await completeTestProfile(spoofClient, 'SpoofTester');
    let spoofLightningCount = 0;
    spoofClient.onMessage('lightning_fx', () => {
      spoofLightningCount++;
    });
    await delay(150);
    const spoofMe = spoofClient.state.players.get(spoofClient.sessionId) as PlayerSchema | undefined;
    spoofClient.send('move', { x: spoofMe?.x ?? 0, y: spoofMe?.y ?? 35, z: spoofMe?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'lightning_trident' });
    await delay(80);
    spoofClient.send('trident_strike', { tx: (spoofMe?.x ?? 0) + 4, ty: spoofMe?.y ?? 35, tz: spoofMe?.z ?? 0 });
    spoofClient.send('move', { x: spoofMe?.x ?? 0, y: spoofMe?.y ?? 35, z: spoofMe?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'fire_staff' });
    await delay(60);
    spoofClient.send('projectile_fire', { kind: 'player_fireball', ox: spoofMe?.x ?? 0, oy: (spoofMe?.y ?? 35) + 1, oz: spoofMe?.z ?? 0, dx: 1, dy: 0, dz: 0 });
    spoofClient.send('move', { x: spoofMe?.x ?? 0, y: spoofMe?.y ?? 35, z: spoofMe?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'nether_star' });
    await delay(60);
    spoofClient.send('ability_use', { kind: 'overdrive', slotIndex: 0 });
    spoofClient.send('move', { x: spoofMe?.x ?? 0, y: spoofMe?.y ?? 35, z: spoofMe?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    await delay(60);
    spoofClient.send('projectile_fire', { kind: 'arrow', ox: spoofMe?.x ?? 0, oy: (spoofMe?.y ?? 35) + 1, oz: spoofMe?.z ?? 0, dx: 1, dy: 0, dz: 0 });
    await delay(200);
    assert.equal(spoofLightningCount, 0, 'Spoofed trident_strike without ownership must be rejected');
    assert.equal((spoofClient.state.players.get(spoofClient.sessionId) as PlayerSchema).isOverdrive, false, 'Spoofed overdrive without nether_star must be rejected');

    // Ender Pearl spoof rejection (no pearl owned -> 0 projectiles spawned)
    const projBeforeSpoofPearl = spoofClient.state.projectiles.size;
    spoofClient.send('move', { x: spoofMe?.x ?? 0, y: spoofMe?.y ?? 35, z: spoofMe?.z ?? 0, yaw: 0, pitch: 0, isMoving: false, heldItem: 'ender_pearl' });
    await delay(60);
    spoofClient.send('projectile_fire', { kind: 'ender_pearl', ox: spoofMe?.x ?? 0, oy: (spoofMe?.y ?? 35) + 1, oz: spoofMe?.z ?? 0, dx: 1, dy: 0, dz: 0, slotIndex: 0 });
    await delay(150);
    assert.equal(spoofClient.state.projectiles.size, projBeforeSpoofPearl, 'Spoofed ender_pearl without ownership must be rejected');
    await spoofClient.leave();

    // Reconnect preserves duplicate slot durability, consumed nether_star, bow/arrow, totem, HP & remaining Overdrive!
    await room.leave();
    await delay(120);
    let welcomeData: { inventoryJson?: string | null; health?: number; isOverdrive?: boolean; overdriveRemainingMs?: number } | null = null;
    const room2 = await client.joinOrCreate('global_world', {
      playerKey: 'pk_mythic_tester_1',
      nickname: 'MythicTester',
      gameMode: 'survival',
    });
    room2.onMessage('welcome', (w: { inventoryJson?: string | null; health?: number; isOverdrive?: boolean; overdriveRemainingMs?: number }) => {
      welcomeData = w;
    });
    await delay(200);
    const welcomeRecord = welcomeData as unknown as {
      inventoryJson?: string | null;
      health?: number;
      isOverdrive?: boolean;
      overdriveRemainingMs?: number;
    } | null;
    assert.ok(welcomeRecord && welcomeRecord.inventoryJson, 'Kit must persist across reconnect');
    const persisted = JSON.parse(welcomeRecord.inventoryJson) as (null | { id: string; count?: number; durability?: number })[];
    assert.equal(persisted[0]?.durability, 512, 'Slot 0 duplicate trident durability must stay 512 after reconnect');
    assert.equal(persisted[3]?.durability, 511, 'Slot 3 duplicate trident durability must stay 511 after reconnect');
    assert.equal(persisted[4]?.count, 1, 'Consumed nether_star count must persist after reconnect');
    assert.equal(persisted[5]?.durability, 383, 'Bow durability must persist after reconnect');
    assert.equal(persisted[6], null, 'Depleted arrow slot must persist after reconnect');
    assert.equal(persisted[8], null, 'Consumed totem_of_undying must persist after reconnect');
    assert.equal(welcomeRecord.health, 12, 'Totem-saved HP (12) must persist after reconnect');
    assert.equal(welcomeRecord.isOverdrive, true, 'Active Overdrive flag must persist across reconnect within 15s window');
    assert.ok((welcomeRecord.overdriveRemainingMs ?? 0) > 1000, 'Remaining Overdrive duration must be restored on reconnect');

    // Overdrive activator confirmation + rate-limit rejection (no double consume / no phantom FX)
    const odInv = new Array(36).fill(null) as (null | { id: string; count: number; durability?: number; maxDurability?: number })[];
    odInv[0] = { id: 'fire_staff', count: 1, durability: 384, maxDurability: 384 };
    odInv[1] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    odInv[2] = { id: 'grappling_hook', count: 1, durability: 384, maxDurability: 384 };
    odInv[3] = { id: 'fire_staff', count: 1, durability: 384, maxDurability: 384 };
    odInv[4] = { id: 'nether_star', count: 2 };
    odInv[5] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    odInv[6] = { id: 'arrow', count: 5 };
    odInv[7] = { id: 'ender_pearl', count: 2 };
    odInv[8] = { id: 'grappling_hook', count: 1, durability: 384, maxDurability: 384 };
    room2.send('save_player_state', { inventoryJson: JSON.stringify(odInv), clientInvSeq: 1 });
    await delay(120);

    let room2LastInv: { inventoryJson: string; reason?: string; ackedClientInvSeq?: number } | null = null;
    const room2OdFx: { sessionId: string; kind: string; health?: number; hunger?: number; durationMs?: number }[] = [];
    room2.onMessage('inventory_sync', (p: { inventoryJson: string; reason?: string; ackedClientInvSeq?: number }) => {
      room2LastInv = p;
    });
    room2.onMessage('player_fx', (fx: { sessionId: string; kind: string; health?: number; hunger?: number; durationMs?: number }) => {
      if (fx.kind === 'overdrive') room2OdFx.push(fx);
    });

    const r2Me = room2.state.players.get(room2.sessionId) as PlayerSchema;
    // Duplicate Fire Staff active-slot durability (slot 3 active -> slot 0 stays 384, slot 3 -> 383)
    room2.send('move', { x: r2Me.x, y: r2Me.y, z: r2Me.z, yaw: 0, pitch: 0, isMoving: false, heldItem: 'fire_staff' });
    await delay(80);
    room2.send('projectile_fire', { kind: 'player_fireball', ox: r2Me.x, oy: r2Me.y + 1, oz: r2Me.z, dx: 1, dy: 0, dz: 0, slotIndex: 3 });
    await delay(200);
    const afterDupStaff = JSON.parse((room2LastInv as unknown as { inventoryJson: string }).inventoryJson) as (null | { id: string; durability?: number })[];
    assert.equal(afterDupStaff[0]?.durability, 384, 'Duplicate fire_staff in slot 0 must stay 384');
    assert.equal(afterDupStaff[3]?.durability, 383, 'Active duplicate fire_staff in slot 3 must decrement to 383');

    // Duplicate Bow active-slot durability (slot 5 active -> slot 1 stays 384, slot 5 -> 383)
    room2.send('move', { x: r2Me.x, y: r2Me.y, z: r2Me.z, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    await delay(250);
    room2.send('projectile_fire', { kind: 'arrow', ox: r2Me.x, oy: r2Me.y + 1, oz: r2Me.z, dx: 1, dy: 0, dz: 0, slotIndex: 5 });
    await delay(200);
    const afterDupBow = JSON.parse((room2LastInv as unknown as { inventoryJson: string }).inventoryJson) as (null | { id: string; count?: number; durability?: number })[];
    assert.equal(afterDupBow[1]?.durability, 384, 'Duplicate bow in slot 1 must stay 384');
    assert.equal(afterDupBow[5]?.durability, 383, 'Active duplicate bow in slot 5 must decrement to 383');
    assert.equal(afterDupBow[6]?.count, 4, 'Arrow count must decrement 5 -> 4');

    // Duplicate Grappling Hook active-slot durability (slot 8 active -> slot 2 stays 384, slot 8 -> 383)
    room2.send('move', { x: r2Me.x, y: r2Me.y, z: r2Me.z, yaw: 0, pitch: 0, isMoving: false, heldItem: 'grappling_hook' });
    await delay(100);
    room2.send('ability_use', { kind: 'grapple', tx: r2Me.x + 8, ty: r2Me.y, tz: r2Me.z, slotIndex: 8 });
    await delay(200);
    const afterDupGrapple = JSON.parse((room2LastInv as unknown as { inventoryJson: string }).inventoryJson) as (null | { id: string; durability?: number })[];
    assert.equal(afterDupGrapple[2]?.durability, 384, 'Duplicate grappling_hook in slot 2 must stay 384');
    assert.equal(afterDupGrapple[8]?.durability, 383, 'Active duplicate grappling_hook in slot 8 must decrement to 383');

    // Ender Pearl server-side consumption (2 -> 1, reason='ender_pearl')
    room2.send('move', { x: r2Me.x, y: r2Me.y, z: r2Me.z, yaw: 0, pitch: 0, isMoving: false, heldItem: 'ender_pearl' });
    await delay(250);
    room2.send('projectile_fire', { kind: 'ender_pearl', ox: r2Me.x, oy: r2Me.y + 1, oz: r2Me.z, dx: 1, dy: 0.2, dz: 0, slotIndex: 7 });
    await delay(200);
    assert.equal((room2LastInv as unknown as { reason?: string }).reason, 'ender_pearl', 'Ender pearl must emit inventory_sync reason=ender_pearl');
    const afterPearl = JSON.parse((room2LastInv as unknown as { inventoryJson: string }).inventoryJson) as (null | { id: string; count?: number })[];
    assert.equal(afterPearl[7]?.count, 1, 'Server must consume exactly 1 ender_pearl (2 -> 1)');

    // Overdrive confirmation delivered to activator & rapid 2nd call rate-limited without consuming nether_star
    room2OdFx.length = 0;
    room2.send('move', { x: r2Me.x, y: r2Me.y, z: r2Me.z, yaw: 0, pitch: 0, isMoving: false, heldItem: 'nether_star' });
    await delay(80);
    room2.send('ability_use', { kind: 'overdrive', slotIndex: 4 });
    await delay(100);
    room2.send('ability_use', { kind: 'overdrive', slotIndex: 4 }); // rate-limited rejection!
    await delay(200);
    const afterOdRate = JSON.parse((room2LastInv as unknown as { inventoryJson: string }).inventoryJson) as (null | { id: string; count?: number })[];
    assert.equal(afterOdRate[4]?.count, 1, 'Rate-limited Overdrive must NOT consume a second nether_star');
    assert.equal(room2OdFx.length, 1, 'Activator must receive exactly 1 authoritative player_fx(overdrive) confirmation');
    assert.equal(room2OdFx[0].sessionId, room2.sessionId);
    assert.equal(room2OdFx[0].durationMs, 15000);
    assert.equal(typeof room2OdFx[0].health, 'number');
    assert.equal(room2OdFx[0].hunger, 20);

    // Lethal PvP Totem activation & remote health synchronization (no death, pvp_hit.newHealth===12, player_fx to both clients)
    const adminRoom = await client.joinOrCreate('global_world', {
      playerKey: 'pk_audit_admin_1',
      nickname: 'AuditAdmin',
      adminPasscode: 'test-audit-admin-secret',
    });
    const victimRoom = await client.joinOrCreate('global_world', {
      playerKey: 'pk_totem_victim_1',
      nickname: 'TotemVictim',
      gameMode: 'survival',
    });
    await completeTestProfile(adminRoom, 'AuditHero');
    await completeTestProfile(victimRoom, 'TotemVictim');
    const pvpHitsSeenByAdmin: { targetSessionId: string; newHealth: number; totemSaved?: boolean }[] = [];
    const pvpDeathsSeenByAdmin: { victimSessionId: string }[] = [];
    const totemFxSeenByAdmin: { sessionId: string; kind: string; health?: number; isDead?: boolean }[] = [];
    adminRoom.onMessage('pvp_hit', (h: { targetSessionId: string; newHealth: number; totemSaved?: boolean }) => pvpHitsSeenByAdmin.push(h));
    adminRoom.onMessage('pvp_death', (d: { victimSessionId: string }) => pvpDeathsSeenByAdmin.push(d));
    adminRoom.onMessage('player_fx', (fx: { sessionId: string; kind: string; health?: number; isDead?: boolean }) => {
      if (fx.kind === 'totem') totemFxSeenByAdmin.push(fx);
    });
    await delay(150);

    const vInv = new Array(36).fill(null) as (null | { id: string; count: number })[];
    vInv[8] = { id: 'totem_of_undying', count: 2 };
    vInv[12] = { id: 'diamond', count: 3 }; // unrelated backpack slot for race test
    victimRoom.send('save_player_state', { inventoryJson: JSON.stringify(vInv), clientInvSeq: 1 });
    victimRoom.send('move', { x: 200, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'totem_of_undying' });
    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'diamond_sword' });
    await delay(100);
    // Wait for victim's 5s spawn protection to expire
    for (let i = 0; i < 60; i++) {
      if (!(victimRoom.state.players.get(victimRoom.sessionId) as PlayerSchema | undefined)?.isSpawnProtected) break;
      await delay(100);
    }
    victimRoom.send('pve_health', { kind: 'damage', amount: 18, cause: 'prep' }); // HP -> 2
    await delay(120);

    // Lethal PvP attack -> MUST save via totem #1, broadcast newHealth=12, NO pvp_death!
    pvpHitsSeenByAdmin.length = 0;
    pvpDeathsSeenByAdmin.length = 0;
    totemFxSeenByAdmin.length = 0;
    adminRoom.send('pvp_attack', { targetSessionId: victimRoom.sessionId, isCrit: true });
    await delay(200);
    const pvpTotemHit = pvpHitsSeenByAdmin.find((h) => h.targetSessionId === victimRoom.sessionId);
    assert.ok(pvpTotemHit, 'Admin must receive pvp_hit for PvP totem save');
    assert.equal(pvpTotemHit.newHealth, 12, 'pvp_hit must broadcast restored health 12 (never 0) on Totem save');
    assert.equal(pvpTotemHit.totemSaved, true, 'pvp_hit must flag totemSaved=true');
    assert.equal(pvpDeathsSeenByAdmin.length, 0, 'PvP Totem save must NOT broadcast pvp_death');
    assert.ok(
      totemFxSeenByAdmin.some((f) => f.sessionId === victimRoom.sessionId && f.health === 12 && f.isDead === false),
      'Remote observer must receive player_fx(totem) with health=12 and isDead=false'
    );

    // Lethal mob/lightning damage via applyMobDamageToPlayer -> MUST save via totem #2!
    const vInv2 = new Array(36).fill(null) as (null | { id: string; count: number })[];
    vInv2[8] = { id: 'totem_of_undying', count: 1 };
    vInv2[12] = { id: 'diamond', count: 3 };
    victimRoom.send('save_player_state', { inventoryJson: JSON.stringify(vInv2), clientInvSeq: 2 });
    victimRoom.send('pve_health', { kind: 'damage', amount: 10, cause: 'prep2' }); // HP -> 2
    await delay(120);
    pvpHitsSeenByAdmin.length = 0;
    pvpDeathsSeenByAdmin.length = 0;
    totemFxSeenByAdmin.length = 0;
    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'lightning_trident' });
    await delay(60);
    adminRoom.send('admin_mode', { gameMode: 'creative', isFlying: false });
    await delay(60);
    adminRoom.send('trident_strike', { tx: 200, ty: 65, tz: 200 }); // Creative bypass + hits victim via applyMobDamageToPlayer
    await delay(200);
    const mobTotemHit = pvpHitsSeenByAdmin.find((h) => h.targetSessionId === victimRoom.sessionId);
    assert.ok(mobTotemHit, 'Observer must receive pvp_hit for lightning/mob totem save');
    assert.equal(mobTotemHit.newHealth, 12, 'applyMobDamageToPlayer must broadcast restored health 12 on Totem save');
    assert.equal(mobTotemHit.totemSaved, true, 'applyMobDamageToPlayer must flag totemSaved=true');
    assert.equal(pvpDeathsSeenByAdmin.length, 0, 'Mob/trident Totem save must NOT broadcast pvp_death');
    assert.ok(
      totemFxSeenByAdmin.some((f) => f.sessionId === victimRoom.sessionId && f.health === 12 && f.isDead === false),
      'Remote observer must receive player_fx(totem) on mob/trident save'
    );

    // Creative Mode bypass with EMPTY inventory for ALL applicable Mythic Hunter Kit abilities
    const waitForOwnedProjectile = async (
      roomToCheck: typeof adminRoom,
      excludedIds: Set<string>,
      expectedKind: 'player_fireball' | 'arrow' | 'ender_pearl',
      expectedOwnerId: string,
      timeoutMs = 450
    ): Promise<{ id: string; kind: string; ownerSessionId: string; fromPlayer: boolean }> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        let found: { id: string; kind: string; ownerSessionId: string; fromPlayer: boolean } | null = null;
        roomToCheck.state.projectiles.forEach((p: { id: string; kind: string; ownerSessionId: string; fromPlayer: boolean }, key: string) => {
          if (found) return;
          const projId = p.id || key;
          if (!projId || excludedIds.has(projId)) return;
          if (p.kind === expectedKind) {
            found = {
              id: projId,
              kind: p.kind,
              ownerSessionId: p.ownerSessionId,
              fromPlayer: p.fromPlayer,
            };
          }
        });
        if (found) {
          const matched = found as { id: string; kind: string; ownerSessionId: string; fromPlayer: boolean };
          assert.equal(matched.ownerSessionId, expectedOwnerId, `${expectedKind} ownerSessionId must match activator`);
          assert.equal(matched.fromPlayer, true, `${expectedKind} must be marked fromPlayer=true`);
          return matched;
        }
        await delay(15);
      }
      assert.fail(`Creative Mode failed to spawn expected projectile "${expectedKind}" owned by ${expectedOwnerId}`);
    };

    const emptyInv = JSON.stringify(new Array(36).fill(null));
    adminRoom.send('save_player_state', { inventoryJson: emptyInv });
    await delay(80);
    let creativeLightningSeen = 0;
    adminRoom.onMessage('lightning_fx', () => { creativeLightningSeen++; });
    await delay(1300);
    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'lightning_trident' });
    await delay(50);
    adminRoom.send('trident_strike', { tx: 205, ty: 65, tz: 200 });

    const seenCreativeProjIds = new Set<string>();
    adminRoom.state.projectiles.forEach((_p: unknown, key: string) => seenCreativeProjIds.add(key));

    // Fire upward/outward into clear sky air so projectiles remain observable on spawn ticks
    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'fire_staff' });
    await delay(50);
    adminRoom.send('projectile_fire', { kind: 'player_fireball', ox: 201.2, oy: 66, oz: 200, dx: 0, dy: 0.45, dz: 1 });
    const creativeFireball = await waitForOwnedProjectile(
      adminRoom,
      seenCreativeProjIds,
      'player_fireball',
      adminRoom.sessionId
    );
    seenCreativeProjIds.add(creativeFireball.id);

    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    await delay(300);
    adminRoom.send('projectile_fire', { kind: 'arrow', ox: 201.2, oy: 66, oz: 200, dx: 0, dy: 0.45, dz: 1 });
    const creativeArrow = await waitForOwnedProjectile(
      adminRoom,
      seenCreativeProjIds,
      'arrow',
      adminRoom.sessionId
    );
    seenCreativeProjIds.add(creativeArrow.id);

    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'ender_pearl' });
    await delay(300);
    adminRoom.send('projectile_fire', { kind: 'ender_pearl', ox: 201.2, oy: 66, oz: 200, dx: 0, dy: 0.45, dz: 1 });
    const creativePearl = await waitForOwnedProjectile(
      adminRoom,
      seenCreativeProjIds,
      'ender_pearl',
      adminRoom.sessionId
    );
    seenCreativeProjIds.add(creativePearl.id);

    assert.equal(seenCreativeProjIds.size >= 3, true, 'All 3 Creative Mode projectiles must have distinct IDs');
    assert.notEqual(creativeFireball.id, creativeArrow.id);
    assert.notEqual(creativeArrow.id, creativePearl.id);
    assert.notEqual(creativeFireball.id, creativePearl.id);

    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'grappling_hook' });
    await delay(60);
    let creativeGrappleSeen = 0;
    let creativeOdSeen = 0;
    victimRoom.onMessage('player_fx', (fx: { sessionId: string; kind: string }) => {
      if (fx.sessionId === adminRoom.sessionId && fx.kind === 'grapple') creativeGrappleSeen++;
      if (fx.sessionId === adminRoom.sessionId && fx.kind === 'overdrive') creativeOdSeen++;
    });
    adminRoom.send('ability_use', { kind: 'grapple', tx: 208, ty: 65, tz: 200 });
    adminRoom.send('move', { x: 201.2, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'nether_star' });
    await delay(60);
    adminRoom.send('ability_use', { kind: 'overdrive' });
    await delay(200);
    assert.ok(creativeLightningSeen >= 1, 'Creative Mode must bypass lightning_trident ownership');
    assert.ok(creativeGrappleSeen >= 1, 'Creative Mode must bypass grappling_hook ownership');
    assert.ok(creativeOdSeen >= 1, 'Creative Mode must bypass nether_star ownership');

    // Race check: victim's server inventory_sync carries monotonic ackedClientInvSeq while keeping backpack slot 12 intact
    const victimSyncs: { inventoryJson: string; ackedClientInvSeq?: number; reason?: string }[] = [];
    victimRoom.onMessage('inventory_sync', (p: { inventoryJson: string; ackedClientInvSeq?: number; reason?: string }) => {
      victimSyncs.push(p);
    });
    const raceInv = new Array(36).fill(null) as (null | { id: string; count: number })[];
    raceInv[7] = { id: 'ender_pearl', count: 2 };
    raceInv[12] = { id: 'diamond', count: 3 };
    victimRoom.send('save_player_state', { inventoryJson: JSON.stringify(raceInv), clientInvSeq: 7 });
    await delay(100);
    victimRoom.send('move', { x: 200, y: 65, z: 200, yaw: 0, pitch: 0, isMoving: false, heldItem: 'ender_pearl' });
    await delay(60);
    victimRoom.send('projectile_fire', { kind: 'ender_pearl', ox: 200, oy: 66, oz: 200, dx: 0, dy: 0.45, dz: 1, slotIndex: 7 });
    await delay(200);
    assert.ok(victimSyncs.length >= 1, 'Race test must emit inventory_sync');
    const syncSeq7 = victimSyncs[victimSyncs.length - 1];
    assert.equal(syncSeq7.ackedClientInvSeq, 7, 'inventory_sync must include ackedClientInvSeq=7');
    const racedInv7 = JSON.parse(syncSeq7.inventoryJson) as (null | { id: string; count: number })[];
    assert.equal(racedInv7[7]?.count, 1, 'Ender pearl must be consumed during race test (2 -> 1)');
    assert.equal(racedInv7[12]?.count, 3, 'Unrelated backpack slot 12 must remain intact');

    // Follow-up client save at seq=8 triggers monotonic ack=8 on next server consumption
    const raceInv8 = racedInv7.map((s) => (s ? { ...s } : null));
    raceInv8[12] = { id: 'diamond', count: 5 };
    victimRoom.send('save_player_state', { inventoryJson: JSON.stringify(raceInv8), clientInvSeq: 8 });
    await delay(100);
    victimRoom.send('projectile_fire', { kind: 'ender_pearl', ox: 200, oy: 66, oz: 200, dx: 0, dy: 0.45, dz: 1, slotIndex: 7 });
    await delay(200);
    assert.ok(victimSyncs.length >= 2, 'Second consumption must emit a second inventory_sync');
    const syncSeq8 = victimSyncs[victimSyncs.length - 1];
    assert.equal(syncSeq8.ackedClientInvSeq, 8, 'inventory_sync must advance monotonically to ackedClientInvSeq=8');
    const racedInv8 = JSON.parse(syncSeq8.inventoryJson) as (null | { id: string; count: number })[];
    assert.equal(racedInv8[7], null, 'Last ender pearl must be consumed (1 -> null)');
    assert.equal(racedInv8[12]?.count, 5, 'Backpack edit at seq=8 must remain intact');

    await victimRoom.leave();
    await adminRoom.leave();
    await room2.leave();
    console.log('   PASS: Mythic Kit authority, PvP/mob Totem remote sync, Ender Pearl, Creative bypass (3 distinct owned projectiles), dup active-slot durability, Overdrive reconnect & monotonic inv acks verified!');
  } finally {
    await server.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testResetWorldScript(): Promise<void> {
  console.log('4) Testing hardened resetWorld CLI (backup safety, tx rollback, libsql tx, CLI validation, dry-run & safe spawn)...');
  const dir = makeTempDir('minereal-reset-test-');
  const dbPath = path.join(dir, 'prod_copy.sqlite');
  const libsqlCopyPath = path.join(dir, 'libsql_copy.sqlite');
  const backupDir = path.join(dir, 'backups');
  const missingDbPath = path.join(dir, 'does_not_exist_dir', 'missing.sqlite');

  try {
    // 4a) Invalid CLI seed rejection
    assert.throws(() => parseCliArgs(['--seed', 'abc']), /Invalid --seed/);
    assert.throws(() => parseCliArgs(['--seed', '12.5']), /Invalid --seed/);
    assert.throws(() => parseCliArgs(['--seed', '99999999999']), /Invalid --seed/);
    assert.throws(() => parseCliArgs(['--seed']), /Missing value/);
    assert.throws(() => parseCliArgs(['--seed=']), /Invalid --seed/);
    assert.equal(parseCliArgs(['--seed', '7391542']).seed, 7391542);
    assert.equal(parseCliArgs(['--seed=-42']).seed, -42);

    // 4b) Dry-run on nonexistent SQLite path must NOT create file or directory
    const missingDry = await runWorldReset({
      execute: false,
      dbPath: missingDbPath,
      tursoUrl: '',
      backupDir,
      seed: SERVER_DEFAULT_SEED,
      silent: true,
    });
    assert.equal(missingDry.databaseMissing, true);
    assert.equal(fs.existsSync(missingDbPath), false, 'Dry-run must NEVER create a SQLite database file');
    assert.equal(fs.existsSync(path.dirname(missingDbPath)), false, 'Dry-run must NEVER create parent directory for missing DB');

    // Seed source database
    const store = new WorldStore(dbPath, 42817, { tursoUrl: '', nodeEnv: 'development' });
    await store.init();
    store.saveTimeOfDay(0.75, true);
    store.saveWeather('thunder');
    store.saveBlockBatch([{ x: 5, y: 40, z: 5, type: BlockType.DIAMOND_BLOCK }], 'pk_admin_1');
    store.saveDecorMeta({ x: 5, y: 41, z: 5, facing: 1, open: true });
    store.saveMob({
      id: 'stuck_warden',
      type: 'warden',
      x: 10,
      y: 30,
      z: 10,
      yaw: 0,
      health: 260,
      maxHealth: 260,
      isBoss: true,
      updatedAt: Date.now(),
    });
    store.saveVehicle({
      id: 'veh_1',
      type: 'car',
      x: 2,
      y: 35,
      z: 2,
      yaw: 0,
      updatedAt: Date.now(),
    });
    store.saveChatMessage('pk_admin_1', 'Creator', 'admin', 'Old chat message!');
    store.savePlayer({
      playerKey: 'pk_admin_1',
      nickname: 'Creator',
      role: 'admin',
      gameMode: 'creative',
      x: 120,
      y: 65,
      z: -80,
      yaw: 1.2,
      pitch: -0.3,
      health: 12,
      hunger: 8,
      oxygen: 15,
      kills: 19,
      deaths: 4,
      armor: 20,
      experience: 99,
      level: 14,
      isFlying: true,
      inventoryJson: JSON.stringify([{ id: 'diamond_sword', count: 1 }]),
      waypointsJson: JSON.stringify([{ id: 'wp1', name: 'Base', x: 1, y: 2, z: 3 }]),
      advancementsJson: JSON.stringify(['monster_hunter']),
      respawnJson: JSON.stringify({ bedX: 5, bedY: 40, bedZ: 5, spawnX: 5, spawnY: 41, spawnZ: 5 }),
      firstSeen: 1700000000000,
      lastSeen: 1700000100000,
    });
    await store.flush();
    await store.close();
    fs.copyFileSync(dbPath, libsqlCopyPath);

    // 4c) Dry-run & missing confirmation guard
    const dryRes = await runWorldReset({ dbPath, tursoUrl: '', backupDir, seed: SERVER_DEFAULT_SEED, silent: true });
    assert.equal(dryRes.executed, false);
    assert.equal(dryRes.beforeCounts.block_mods, 1);
    assert.equal(dryRes.beforeCounts.world_mobs, 1);
    assert.equal(dryRes.beforeCounts.chat_messages, 1);

    await assert.rejects(
      () => runWorldReset({ execute: true, confirm: false, dbPath, tursoUrl: '', backupDir, silent: true }),
      /confirm-reset-global-world/
    );

    // 4d) Failed database backup read -> aborts before mutation
    await assert.rejects(
      () =>
        runWorldReset({
          execute: true,
          confirm: true,
          dbPath,
          tursoUrl: '',
          backupDir,
          seed: SERVER_DEFAULT_SEED,
          silent: true,
          _testHooks: { failReadTable: 'players' },
        }),
      /Simulated database read failure/
    );

    // 4e) Backup row-count mismatch -> aborts & cleans temp file
    await assert.rejects(
      () =>
        runWorldReset({
          execute: true,
          confirm: true,
          dbPath,
          tursoUrl: '',
          backupDir,
          seed: SERVER_DEFAULT_SEED,
          silent: true,
          _testHooks: {
            transformBackupSnapshot: (snap) => ({
              ...snap,
              tables: { ...snap.tables, block_mods: [] },
            }),
          },
        }),
      /row-count mismatch/
    );

    // 4f) Invalid backup JSON -> aborts & cleans temp file
    await assert.rejects(
      () =>
        runWorldReset({
          execute: true,
          confirm: true,
          dbPath,
          tursoUrl: '',
          backupDir,
          seed: SERVER_DEFAULT_SEED,
          silent: true,
          _testHooks: {
            transformBackupFileContent: () => '{invalid-json!!!',
          },
        }),
      /invalid JSON/
    );

    // 4g) SQLite transaction failure mid-reset -> FULL ROLLBACK
    await assert.rejects(
      () =>
        runWorldReset({
          execute: true,
          confirm: true,
          dbPath,
          tursoUrl: '',
          backupDir,
          seed: SERVER_DEFAULT_SEED,
          silent: true,
          _testHooks: { failTransactionAtIndex: 5 },
        }),
      /Simulated transaction failure/
    );
    const rolledBackStore = new WorldStore(dbPath, 42817, { tursoUrl: '', nodeEnv: 'development' });
    await rolledBackStore.init();
    assert.equal(rolledBackStore.getWorldSeed(), 42817, 'World seed must roll back on transaction failure');
    assert.equal(rolledBackStore.getModifiedBlockCount(), 1, 'block_mods must roll back on transaction failure');
    assert.equal(rolledBackStore.getAllDecor().length, 1, 'block_entities must roll back on transaction failure');
    assert.equal(rolledBackStore.getAllMobs().length, 1, 'world_mobs must roll back on transaction failure');
    assert.equal(rolledBackStore.getRecentChatMessages(10).length, 1, 'chat_messages must roll back on transaction failure');
    assert.equal(rolledBackStore.getPlayer('pk_admin_1')?.level, 14, 'players must roll back on transaction failure');
    await rolledBackStore.close();

    // 4h) Libsql (@libsql/client) transaction failure & rollback using file: URL
    const libsqlUrl = pathToFileURL(libsqlCopyPath).href;
    await assert.rejects(
      () =>
        runWorldReset({
          execute: true,
          confirm: true,
          tursoUrl: libsqlUrl,
          backupDir,
          seed: SERVER_DEFAULT_SEED,
          silent: true,
          _testHooks: { failTransactionAtIndex: 6 },
        }),
      /Simulated transaction failure/
    );
    const libsqlRolledBack = new WorldStore(libsqlCopyPath, 42817, { tursoUrl: '', nodeEnv: 'development' });
    await libsqlRolledBack.init();
    assert.equal(libsqlRolledBack.getWorldSeed(), 42817, 'libsql transaction rollback must restore seed');
    assert.equal(libsqlRolledBack.getModifiedBlockCount(), 1, 'libsql transaction rollback must restore block_mods');
    assert.equal(libsqlRolledBack.getAllMobs().length, 1, 'libsql transaction rollback must restore mobs');
    await libsqlRolledBack.close();

    // 4i) Real successful atomic reset on libsql file: URL + safe spawn Y + all 8 tables verified
    const libsqlSuccess = await runWorldReset({
      execute: true,
      confirm: true,
      tursoUrl: libsqlUrl,
      backupDir,
      seed: SERVER_DEFAULT_SEED,
      silent: true,
    });
    assert.equal(libsqlSuccess.mode, 'turso');
    assert.equal(libsqlSuccess.executed, true);
    assert.ok(libsqlSuccess.backupPath && fs.existsSync(libsqlSuccess.backupPath));
    const verifiedLibsqlBackup = verifyBackupFileIntegrity(libsqlSuccess.backupPath, libsqlSuccess.beforeCounts);
    assert.equal(Object.keys(verifiedLibsqlBackup.tables).length, 8);

    // 4j) Successful atomic reset on local SQLite + verify safe spawn Y + account preservation
    const execRes = await runWorldReset({
      execute: true,
      confirm: true,
      dbPath,
      tursoUrl: '',
      backupDir,
      seed: SERVER_DEFAULT_SEED,
      silent: true,
    });
    assert.equal(execRes.executed, true);
    assert.ok(execRes.backupPath && fs.existsSync(execRes.backupPath), 'Backup file must exist');
    assert.notEqual(execRes.backupPath, libsqlSuccess.backupPath, 'Each reset must write a unique backup file');
    const backupData = verifyBackupFileIntegrity(execRes.backupPath, execRes.beforeCounts);
    assert.equal(backupData.tables.block_mods.length, 1);
    assert.equal(backupData.tables.world_mobs.length, 1);
    assert.equal(backupData.tables.chat_messages.length, 1);
    assert.equal(backupData.tables.players.length, 1);

    const expectedSafeY = computeSafeSpawnY(SERVER_DEFAULT_SEED);
    const verifyTerrain = new TerrainHelper(SERVER_DEFAULT_SEED);
    const verifyGroundY = verifyTerrain.getColumnHeight(0, 0);
    assert.ok(expectedSafeY > verifyGroundY && expectedSafeY <= verifyGroundY + 1.5, `Safe spawn Y must sit just above ground (got ${expectedSafeY}, ground=${verifyGroundY})`);

    const verifyStore = new WorldStore(dbPath, SERVER_DEFAULT_SEED, { tursoUrl: '', nodeEnv: 'development' });
    await verifyStore.init();
    assert.equal(verifyStore.getWorldSeed(), SERVER_DEFAULT_SEED);
    assert.equal(verifyStore.getTimeOfDay(), 0.28);
    assert.equal(verifyStore.getWeather(), 'clear');
    assert.equal(verifyStore.getModifiedBlockCount(), 0);
    assert.equal(verifyStore.getAllDecor().length, 0);
    assert.equal(verifyStore.getAllMobs().length, 0);
    assert.equal(verifyStore.getAllVehicles().length, 0);
    assert.equal(verifyStore.getRecentChatMessages(20).length, 0);

    const player = verifyStore.getPlayer('pk_admin_1');
    assert.ok(player, 'Player account must be preserved');
    assert.equal(player.nickname, 'Creator');
    assert.equal(player.role, 'admin');
    assert.equal(player.firstSeen, 1700000000000);
    assert.equal(player.level, 1);
    assert.equal(player.experience, 0);
    assert.equal(player.kills, 0);
    assert.equal(player.deaths, 0);
    assert.equal(player.armor, 0);
    assert.equal(player.health, 20);
    assert.equal(player.hunger, 20);
    assert.equal(player.oxygen, 20);
    assert.equal(player.isFlying, false);
    assert.equal(player.inventoryJson, null);
    assert.equal(player.waypointsJson, null);
    assert.equal(player.advancementsJson, null);
    assert.equal(player.respawnJson, null);
    assert.equal(player.x, 0);
    assert.equal(player.y, expectedSafeY);
    assert.equal(player.z, 0);
    assert.equal(execRes.afterCounts.audit_logs, execRes.beforeCounts.audit_logs + 1, 'Audit log must commit inside reset transaction');
    await verifyStore.close();

    // Missing backup table rejection
    await assert.rejects(
      () =>
        runWorldReset({
          execute: true,
          confirm: true,
          dbPath,
          tursoUrl: '',
          backupDir,
          seed: SERVER_DEFAULT_SEED,
          silent: true,
          _testHooks: {
            transformBackupSnapshot: (snap) => {
              const copy = { ...snap.tables } as Record<string, Record<string, unknown>[]>;
              delete copy.audit_logs;
              return { ...snap, tables: copy as typeof snap.tables };
            },
          },
        }),
      /missing required table "audit_logs"/
    );

    // Pre-existing valid backup file must NEVER be overwritten
    fs.mkdirSync(backupDir, { recursive: true });
    const sentinelBackup = path.join(backupDir, 'sentinel-existing-backup.json');
    fs.writeFileSync(sentinelBackup, '{"sentinel":true}', 'utf8');
    const secondReset = await runWorldReset({
      execute: true,
      confirm: true,
      dbPath,
      tursoUrl: '',
      backupDir,
      seed: SERVER_DEFAULT_SEED,
      silent: true,
    });
    assert.equal(fs.readFileSync(sentinelBackup, 'utf8'), '{"sentinel":true}', 'Pre-existing backup must never be overwritten');
    assert.notEqual(secondReset.backupPath, sentinelBackup, 'Reset must create a distinct backup file');

    // Non-default seed spawn clearance across all 9 neighboring columns (dx,dz in -1..1)
    for (const altSeed of [42817, 123456, -98765, 987654321]) {
      const sy = computeSafeSpawnY(altSeed);
      const t = new TerrainHelper(altSeed);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const dy of [0, 1]) {
            const b = t.getProceduralBlock(dx, Math.floor(sy + dy), dz);
            assert.equal(t.isSolid(b), false, `Seed ${altSeed} spawn clearance blocked at (${dx},${Math.floor(sy + dy)},${dz})`);
          }
        }
      }
    }

    // Ensure no leftover .tmp files remain in backupDir
    const backupFiles = fs.readdirSync(backupDir);
    assert.ok(!backupFiles.some((f) => f.endsWith('.tmp')), 'Temporary backup files must be cleaned up');
    console.log(`   PASS: Hardened resetWorld verified (backup failures, missing table, non-overwrite, tx rollbacks, libsql tx, CLI validation, dry-run, spawnY=${expectedSafeY} & multi-seed clearance)!`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testSameSlotInventoryRace(): Promise<void> {
  console.log('5) Testing same-slot inventory conflict reconciliation (durability, no dupes, seq acks)...');
  type InvStack = { id: string; count: number; durability?: number; maxDurability?: number } | null;
  type SyncResult = {
    ignored: boolean;
    nextInventory?: InvStack[];
    markDirty?: boolean;
    skipPersist?: boolean;
    nextLastSentInvJson?: string;
    nextLocalInvDirty?: boolean;
    nextLastServerInv?: InvStack[];
    ackKey?: number;
    pickupOutcome?: 'applied' | 'deferred';
  };

  const invSyncUrl = pathToFileURL(path.resolve(process.cwd(), '../src/game/inventorySync.ts')).href;
  const { cloneInventoryStacks, reconcileServerInventoryWithLocal, resolveIncomingInventorySync } = (await import(
    invSyncUrl
  )) as {
    cloneInventoryStacks(inv: InvStack[]): InvStack[];
    reconcileServerInventoryWithLocal(
      localInv: InvStack[],
      baseServerInv: InvStack[],
      nextServerInv: InvStack[]
    ): InvStack[];
    resolveIncomingInventorySync(
      state: {
        currentInventory: InvStack[];
        lastSentInvJson: string;
        localInvDirty: boolean;
        localInvSeq: number;
        lastServerInv: InvStack[] | null;
        invSnapshotsBySeq: Map<number, InvStack[]>;
      },
      inventoryJson: string,
      ackedClientInvSeq?: number,
      reason?: string
    ): SyncResult;
  };

  const emptyInv = (): InvStack[] => new Array(36).fill(null);
  const countItem = (inv: InvStack[], id: string): number =>
    inv.reduce((sum, s) => (s && s.id === id ? sum + s.count : sum), 0);

  // 5a) Same-slot durable item: server decrements durability 384->383 while local dropped/removed it -> NO DUPLICATE
  {
    const base = emptyInv();
    base[5] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    base[20] = { id: 'emerald', count: 4 };
    const server = cloneInventoryStacks(base);
    server[5] = { id: 'bow', count: 1, durability: 383, maxDurability: 384 };
    const local = cloneInventoryStacks(base);
    local[5] = null; // local dropped bow
    local[20] = { id: 'emerald', count: 6 }; // unrelated edit

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(countItem(res, 'bow'), 0, 'Dropped bow must NOT be duplicated when server decrements durability');
    assert.equal(res[5], null, 'Dropped slot 5 must stay empty');
    assert.equal(res[20]?.count, 6, 'Unrelated backpack edit must be preserved');
  }

  // 5b) Same-slot durable item: server decrements 384->383 while local already damaged it to 382 -> durability must NOT jump up
  {
    const base = emptyInv();
    base[5] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    const server = cloneInventoryStacks(base);
    server[5] = { id: 'bow', count: 1, durability: 383, maxDurability: 384 };
    const local = cloneInventoryStacks(base);
    local[5] = { id: 'bow', count: 1, durability: 382, maxDurability: 384 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(countItem(res, 'bow'), 1, 'Bow count must remain 1');
    assert.equal(res[5]?.durability, 382, 'Durability must never jump upward from 382 to 383');
  }

  // 5c) Same-slot durable item moved to slot 12 and replaced with dirt x10 while server decrements slot 5 -> in-place update
  {
    const base = emptyInv();
    base[5] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    base[15] = { id: 'oak_planks', count: 12 };
    const server = cloneInventoryStacks(base);
    server[5] = { id: 'bow', count: 1, durability: 383, maxDurability: 384 };
    const local = cloneInventoryStacks(base);
    local[5] = { id: 'dirt', count: 10 };
    local[12] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(countItem(res, 'bow'), 1, 'Moved bow must not duplicate');
    assert.equal(res[5]?.id, 'dirt', 'Local replacement item in slot 5 must stay intact');
    assert.equal(res[5]?.count, 10);
    assert.equal(res[12]?.id, 'bow', 'Bow must stay in slot 12 where player moved it');
    assert.equal(res[12]?.durability, 383, 'Moved bow durability must update in-place to 383');
    assert.equal(res[15]?.count, 12, 'Unrelated slot 15 must stay intact');
  }

  // 5d) Cross-slot durable item move + durability decrement on server when local dropped tool -> NO DUPLICATE
  {
    const base = emptyInv();
    base[5] = { id: 'fire_staff', count: 1, durability: 384, maxDurability: 384 };
    const server = emptyInv();
    server[9] = { id: 'fire_staff', count: 1, durability: 383, maxDurability: 384 };
    const local = emptyInv();
    local[5] = { id: 'cobblestone', count: 16 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(countItem(res, 'fire_staff'), 0, 'Cross-slot durability change must not duplicate a locally dropped staff');
    assert.equal(res[5]?.id, 'cobblestone');
    assert.equal(res[5]?.count, 16);
  }

  // 5e) Same-slot stackable consumption (5->4) while local split stack across slot 7 (3) & slot 12 (2)
  {
    const base = emptyInv();
    base[7] = { id: 'ender_pearl', count: 5 };
    const server = cloneInventoryStacks(base);
    server[7] = { id: 'ender_pearl', count: 4 };
    const local = emptyInv();
    local[7] = { id: 'ender_pearl', count: 3 };
    local[12] = { id: 'ender_pearl', count: 2 };
    local[25] = { id: 'gold_ingot', count: 9 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(countItem(res, 'ender_pearl'), 4, 'Split stack total must reflect exactly 1 server consumption');
    assert.equal(res[7]?.count, 2);
    assert.equal(res[12]?.count, 2);
    assert.equal(res[25]?.count, 9, 'Unrelated slot 25 must stay intact');
  }

  // 5f) Same-slot stackable consumption while local replaced slot 7 with diamond x4 and moved pearls to slot 12
  {
    const base = emptyInv();
    base[7] = { id: 'ender_pearl', count: 2 };
    const server = cloneInventoryStacks(base);
    server[7] = { id: 'ender_pearl', count: 1 };
    const local = emptyInv();
    local[7] = { id: 'diamond', count: 4 };
    local[12] = { id: 'ender_pearl', count: 2 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(res[7]?.id, 'diamond', 'Slot 7 replacement must be preserved');
    assert.equal(res[7]?.count, 4);
    assert.equal(res[12]?.id, 'ender_pearl');
    assert.equal(res[12]?.count, 1, 'Moved ender pearl stack must absorb server consumption');
  }

  // 5g) Same-slot stackable consumption when local dropped entire stack -> no negative, no overwrite, no dupe
  {
    const base = emptyInv();
    base[7] = { id: 'ender_pearl', count: 2 };
    const server = cloneInventoryStacks(base);
    server[7] = { id: 'ender_pearl', count: 1 };
    const local = emptyInv();
    local[7] = { id: 'stone', count: 3 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(countItem(res, 'ender_pearl'), 0, 'Dropped pearl stack must not reappear');
    assert.equal(res[7]?.id, 'stone');
    assert.equal(res[7]?.count, 3);
  }

  // 5h) Same-slot server durability break (1 -> null) while local moved tool to slot 12 and placed oak_planks in slot 5
  {
    const base = emptyInv();
    base[1] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    base[5] = { id: 'bow', count: 1, durability: 1, maxDurability: 384 };
    const server = cloneInventoryStacks(base);
    server[5] = null;
    const local = emptyInv();
    local[1] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    local[5] = { id: 'oak_planks', count: 8 };
    local[12] = { id: 'bow', count: 1, durability: 1, maxDurability: 384 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(res[1]?.durability, 384, 'Other bow in slot 1 must remain untouched');
    assert.equal(res[5]?.id, 'oak_planks');
    assert.equal(res[5]?.count, 8);
    assert.equal(res[12], null, 'Broken bow moved to slot 12 must be removed');
    assert.equal(countItem(res, 'bow'), 1);
  }

  // 5i) Same-slot server grant colliding with local placement -> neither item lost or overwritten
  {
    const base = emptyInv();
    const server = emptyInv();
    server[5] = { id: 'diamond', count: 1 };
    const local = emptyInv();
    local[5] = { id: 'dirt', count: 10 };

    const res = reconcileServerInventoryWithLocal(local, base, server);
    assert.equal(res[5]?.id, 'dirt', 'Local dirt in slot 5 must not be overwritten');
    assert.equal(res[5]?.count, 10);
    assert.equal(countItem(res, 'diamond'), 1, 'Server-granted diamond must be placed in another empty slot');
  }

  // 5j) Two sequential server inventory_sync messages sharing ackedClientInvSeq=7 while localInvSeq=8 (no double subtract)
  {
    const snap7 = emptyInv();
    snap7[5] = { id: 'bow', count: 1, durability: 384, maxDurability: 384 };
    snap7[6] = { id: 'arrow', count: 5 };
    snap7[7] = { id: 'ender_pearl', count: 2 };
    const snapshots = new Map<number, InvStack[]>([[7, cloneInventoryStacks(snap7)]]);

    // Local moved diamond to slot 12 (unflushed seq=8)
    let local = cloneInventoryStacks(snap7);
    local[12] = { id: 'diamond', count: 3 };

    const serverMsg1 = cloneInventoryStacks(snap7);
    serverMsg1[7] = { id: 'ender_pearl', count: 1 };
    const sync1 = resolveIncomingInventorySync(
      {
        currentInventory: local,
        lastSentInvJson: JSON.stringify(snap7),
        localInvDirty: true,
        localInvSeq: 8,
        lastServerInv: cloneInventoryStacks(snap7),
        invSnapshotsBySeq: snapshots,
      },
      JSON.stringify(serverMsg1),
      7,
      'ender_pearl'
    );
    assert.equal(sync1.ignored, false);
    assert.equal(sync1.ackKey, 7);
    assert.equal(sync1.markDirty, true, 'Dirty flag must remain true while local seq=8 is unflushed');
    assert.equal(sync1.nextInventory?.[7]?.count, 1);
    assert.equal(sync1.nextInventory?.[12]?.count, 3);
    snapshots.set(sync1.ackKey!, cloneInventoryStacks(sync1.nextLastServerInv!));
    local = sync1.nextInventory!;

    // Second server update STILL under ackedClientInvSeq=7 (bow shot: durability 384->383, arrows 5->4)
    const serverMsg2 = cloneInventoryStacks(serverMsg1);
    serverMsg2[5] = { id: 'bow', count: 1, durability: 383, maxDurability: 384 };
    serverMsg2[6] = { id: 'arrow', count: 4 };
    const sync2 = resolveIncomingInventorySync(
      {
        currentInventory: local,
        lastSentInvJson: JSON.stringify(snap7),
        localInvDirty: true,
        localInvSeq: 8,
        lastServerInv: cloneInventoryStacks(sync1.nextLastServerInv!),
        invSnapshotsBySeq: snapshots,
      },
      JSON.stringify(serverMsg2),
      7,
      'bow'
    );
    assert.equal(sync2.ackKey, 7);
    assert.equal(sync2.nextInventory?.[7]?.count, 1, 'Ender pearl must NOT be double-subtracted');
    assert.equal(sync2.nextInventory?.[6]?.count, 4, 'Arrow count must decrement once (5->4)');
    assert.equal(sync2.nextInventory?.[5]?.durability, 383, 'Bow durability must decrement once (384->383)');
    assert.equal(sync2.nextInventory?.[12]?.count, 3, 'Unrelated slot 12 must stay intact');

    // Stale item_pickup defers cleanly while unflushed edits exist
    const deferred = resolveIncomingInventorySync(
      {
        currentInventory: local,
        lastSentInvJson: JSON.stringify(snap7),
        localInvDirty: true,
        localInvSeq: 8,
        lastServerInv: cloneInventoryStacks(serverMsg2),
        invSnapshotsBySeq: snapshots,
      },
      JSON.stringify(serverMsg2),
      7,
      'item_pickup'
    );
    assert.equal(deferred.pickupOutcome, 'deferred');
    assert.equal(deferred.nextInventory, undefined, 'Deferred pickup must not overwrite local inventory');

    // mythic_kit overwrites hotbar 0..8 while preserving backpack 9..35
    const kitServer = emptyInv();
    kitServer[0] = { id: 'lightning_trident', count: 1, durability: 512, maxDurability: 512 };
    const kitRes = resolveIncomingInventorySync(
      {
        currentInventory: local,
        lastSentInvJson: JSON.stringify(snap7),
        localInvDirty: true,
        localInvSeq: 8,
        lastServerInv: cloneInventoryStacks(serverMsg2),
        invSnapshotsBySeq: snapshots,
      },
      JSON.stringify(kitServer),
      7,
      'mythic_kit'
    );
    assert.equal(kitRes.nextInventory?.[0]?.id, 'lightning_trident');
    assert.equal(kitRes.nextInventory?.[12]?.count, 3, 'mythic_kit must preserve unflushed backpack edits');
    assert.equal(kitRes.markDirty, true);

    // Clean fast-path when seq matches and no unflushed edits exist
    const cleanJson = JSON.stringify(kitServer);
    const cleanRes = resolveIncomingInventorySync(
      {
        currentInventory: kitServer,
        lastSentInvJson: cleanJson,
        localInvDirty: false,
        localInvSeq: 9,
        lastServerInv: cloneInventoryStacks(kitServer),
        invSnapshotsBySeq: snapshots,
      },
      cleanJson,
      9,
      'ender_pearl'
    );
    assert.equal(cleanRes.markDirty, false);
    assert.equal(cleanRes.skipPersist, true);
    assert.equal(cleanRes.nextLocalInvDirty, false);
    assert.equal(cleanRes.ackKey, 9);
    assert.equal(cleanRes.nextLastSentInvJson, cleanJson);
  }

  console.log('   PASS: Same-slot inventory race reconciliation (durability, no dupes, cross-slot moves, sequential acks & stale-ack guard) verified!');
}

async function main(): Promise<void> {
  await testTerrainBiomes();
  await testWardenFixes();
  await testMythicKitAndDurabilitySync();
  await testResetWorldScript();
  await testSameSlotInventoryRace();
  console.log('\nALL WORLD UPGRADE TESTS PASSED.');
}

main().catch((err) => {
  console.error('WORLD UPGRADE TEST FAILED:', err);
  process.exit(1);
});
