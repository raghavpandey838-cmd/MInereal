/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { completeTestProfile } from './testProfileHelper.js';
import {
  BlockType,
  WATER_BUCKET_MAX_BLOCKS,
  type AdminWardenEntry,
  type BlockDelta,
  type WardenPresencePayload,
} from '../types/world.js';
import type { GlobalWorldState } from '../schema/WorldState.js';

const TEST_PORT = 2697;
const ADMIN_PASSCODE = 'master-test-admin-pass-987';
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'minereal-master-test-'));
const TEST_DB_PATH = path.join(TMP_DIR, 'master-test.sqlite');

process.env.DB_PATH = TEST_DB_PATH;
process.env.NODE_ENV = 'test';
process.env.ADMIN_PASSCODE = ADMIN_PASSCODE;
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await delay(25);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

interface WelcomeMsg {
  sessionId: string;
  role: 'player' | 'admin';
  gameMode: string;
  spawn: { x: number; y: number; z: number };
  wardenCount?: number;
  level?: number;
  experience?: number;
  health?: number;
  inventoryJson: string | null;
}

async function runWaterUnitAndPersistenceTests(): Promise<void> {
  const { SERVER_CONFIG } = await import('../config.js');
  const { WorldStore } = await import('../persistence/WorldStore.js');
  const { TerrainHelper } = await import('../world/TerrainHelper.js');
  const { GlobalWorldState } = await import('../schema/WorldState.js');
  const { ServerSimulation } = await import('../entities/ServerSimulation.js');

  console.log('1) Running 3-type water physics & restart persistence unit tests...');
  const unitDbPath = path.join(TMP_DIR, 'water-unit.sqlite');
  let store = new WorldStore(unitDbPath, SERVER_CONFIG.worldSeed, { nodeEnv: 'test' });
  await store.init();
  const terrain = new TerrainHelper(SERVER_CONFIG.worldSeed);

  const makeSim = (ws: InstanceType<typeof WorldStore>) => {
    const state = new GlobalWorldState();
    state.worldSeed = SERVER_CONFIG.worldSeed;
    return { state, sim: new ServerSimulation(state, ws, terrain) };
  };

  let { sim } = makeSim(store);

  const setBlock = (ws: InstanceType<typeof WorldStore>, x: number, y: number, z: number, type: BlockType) => {
    ws.saveBlockBatch([{ x, y, z, type }], 'test');
  };

  // Build flat sealed stone floor at y = 59 around (200, 60, 200)
  const floor: BlockDelta[] = [];
  for (let x = 188; x <= 212; x++) {
    for (let z = 188; z <= 212; z++) {
      floor.push({ x, y: 59, z, type: BlockType.STONE });
      floor.push({ x, y: 60, z, type: BlockType.AIR });
    }
  }
  store.saveBlockBatch(floor, 'test');

  // A) Normal static water block placement must occupy ONLY 1 block and never spread
  setBlock(store, 195, 60, 195, BlockType.WATER);
  store.saveWaterMetaBatch([{ x: 195, y: 60, z: 195, meta: { kind: 'static' } }]);
  sim.queueFluidAndGravityAround([{ x: 195, y: 60, z: 195, type: BlockType.WATER }]);
  let deltas = sim.stepFluids();
  assert.equal(deltas.length, 0, 'Static water block must NOT spread');

  // Breaking adjacent block next to static water must NOT wake it
  setBlock(store, 196, 60, 195, BlockType.STONE);
  setBlock(store, 196, 60, 195, BlockType.AIR);
  sim.queueFluidAndGravityAround([{ x: 196, y: 60, z: 195, type: BlockType.AIR }]);
  deltas = sim.stepFluids();
  assert.equal(deltas.length, 0, 'Static water block must NOT wake when neighbor is mined');

  // B) Water bucket placement spreads naturally across chunk boundary, strictly capped at 49 blocks total
  // Note: x=207 -> x=208 crosses chunk boundary (Math.floor(207/16)=12, Math.floor(208/16)=13)
  const bx = 207;
  const by = 60;
  const bz = 200;
  const bExisting = sim.getBlock(bx, by, bz);
  setBlock(store, bx, by, bz, BlockType.WATER);
  sim.registerWaterBucketPlacement(bx, by, bz, bExisting, WATER_BUCKET_MAX_BLOCKS);
  sim.queueFluidAndGravityAround([{ x: bx, y: by, z: bz, type: BlockType.WATER }]);

  const bucketWaterCoords = new Set<string>([`${bx},${by},${bz}`]);
  let crossedChunkBoundary = false;
  for (let tick = 0; tick < 80; tick++) {
    const step = sim.stepFluids();
    if (step.length === 0) break;
    store.saveBlockBatch(step, 'server_fluid');
    for (const d of step) {
      if (d.type === BlockType.WATER) {
        const key = `${d.x},${d.y},${d.z}`;
        assert.ok(!bucketWaterCoords.has(key), `Duplicate water spread detected at ${key}`);
        bucketWaterCoords.add(key);
        if (Math.floor(d.x / 16) !== Math.floor(bx / 16)) {
          crossedChunkBoundary = true;
        }
      }
    }
  }
  assert.equal(
    bucketWaterCoords.size,
    WATER_BUCKET_MAX_BLOCKS,
    `Bucket water must spread to exactly ${WATER_BUCKET_MAX_BLOCKS} blocks on open flat plane`
  );
  assert.ok(crossedChunkBoundary, 'Bucket water must spread cleanly across chunk boundary');
  assert.equal(sim.getBucketRemaining(bx, by, bz), 0, 'Exhausted bucket must have 0 remaining budget');
  assert.equal(sim.getWaterKind(bx, by, bz), 'bucket', 'Origin water must be classified as bucket');

  // Verify solid walls stop bucket spread & blocked cells do not waste budget
  for (let x = 190; x <= 194; x++) {
    for (let z = 190; z <= 194; z++) {
      const isWall = x === 190 || x === 194 || z === 190 || z === 194;
      setBlock(store, x, 60, z, isWall ? BlockType.COBBLESTONE : BlockType.AIR);
    }
  }
  const wx = 192, wy = 60, wz = 192;
  setBlock(store, wx, wy, wz, BlockType.WATER);
  sim.registerWaterBucketPlacement(wx, wy, wz, BlockType.AIR, WATER_BUCKET_MAX_BLOCKS);
  sim.queueFluidAndGravityAround([{ x: wx, y: wy, z: wz, type: BlockType.WATER }]);
  let walledCount = 1;
  for (let tick = 0; tick < 20; tick++) {
    const step = sim.stepFluids();
    if (step.length === 0) break;
    store.saveBlockBatch(step, 'server_fluid');
    walledCount += step.filter((d) => d.type === BlockType.WATER).length;
  }
  assert.equal(walledCount, 9, '3x3 interior basin must contain exactly 9 water blocks');
  assert.equal(
    sim.getBucketRemaining(wx, wy, wz),
    WATER_BUCKET_MAX_BLOCKS - 9,
    'Solid walls must NOT consume remaining bucket spread budget'
  );

  // Verify natural water (untagged) spreads infinitely without a budget cap
  const natFloor: BlockDelta[] = [];
  for (let x = 220; x <= 232; x++) {
    for (let z = 220; z <= 232; z++) {
      natFloor.push({ x, y: 59, z, type: BlockType.STONE });
      natFloor.push({ x, y: 60, z, type: BlockType.AIR });
    }
  }
  store.saveBlockBatch(natFloor, 'test');
  setBlock(store, 226, 60, 226, BlockType.WATER);
  assert.equal(sim.getWaterKind(226, 60, 226), 'natural', 'Untagged water must classify as natural');
  sim.queueFluidAndGravityAround([{ x: 226, y: 60, z: 226, type: BlockType.WATER }]);
  let natCount = 1;
  for (let tick = 0; tick < 40; tick++) {
    const step = sim.stepFluids();
    if (step.length === 0) break;
    store.saveBlockBatch(step, 'server_fluid');
    natCount += step.filter((d) => d.type === BlockType.WATER).length;
  }
  assert.ok(natCount > WATER_BUCKET_MAX_BLOCKS, `Natural water must exceed 49-block bucket cap (got ${natCount})`);

  // C) Restart persistence test: static, exhausted bucket, and partially-spent bucket must survive reopen
  await store.close();
  store = new WorldStore(unitDbPath, SERVER_CONFIG.worldSeed, { nodeEnv: 'test' });
  await store.init();
  ({ sim } = makeSim(store));

  assert.equal(sim.getWaterKind(195, 60, 195), 'static', 'Static classification must survive restart');
  assert.equal(sim.getWaterKind(bx, by, bz), 'bucket', 'Bucket classification must survive restart');
  assert.equal(sim.getBucketRemaining(bx, by, bz), 0, 'Exhausted bucket budget must survive restart');
  assert.equal(
    sim.getBucketRemaining(wx, wy, wz),
    WATER_BUCKET_MAX_BLOCKS - 9,
    'Partial bucket remaining budget must survive restart'
  );
  // Breaking block next to exhausted bucket after restart must NOT create new water
  setBlock(store, bx + 5, by, bz, BlockType.AIR);
  sim.queueFluidAndGravityAround([{ x: bx + 5, y: by, z: bz, type: BlockType.AIR }]);
  assert.equal(sim.stepFluids().length, 0, 'Exhausted bucket must remain frozen after restart');

  // Breaking wall of partial bucket after restart resumes spreading ONLY up to remaining budget
  setBlock(store, 194, 60, 192, BlockType.AIR);
  sim.queueFluidAndGravityAround([{ x: 194, y: 60, z: 192, type: BlockType.AIR }]);
  let resumedPlaced = 0;
  for (let tick = 0; tick < 80; tick++) {
    const step = sim.stepFluids();
    if (step.length === 0) break;
    store.saveBlockBatch(step, 'server_fluid');
    resumedPlaced += step.filter((d) => d.type === BlockType.WATER).length;
  }
  assert.ok(resumedPlaced <= WATER_BUCKET_MAX_BLOCKS - 9, 'Resumed bucket must never exceed original 49-block total');

  await store.close();
  console.log('   ✓ 3-type water physics, chunk boundary, solid-wall budget, and restart persistence passed.');
}

async function runMultiplayerTests(): Promise<void> {
  const { SERVER_CONFIG } = await import('../config.js');
  const { TerrainHelper } = await import('../world/TerrainHelper.js');
  const { startMultiplayerServer } = await import('../index.js');

  console.log('2) Running live Colyseus tests (Warden Tracker sync, global spawn reset, water sync)...');
  let server: Awaited<ReturnType<typeof startMultiplayerServer>> | null = await startMultiplayerServer(TEST_PORT);

  const clientAdmin = new Client(`http://127.0.0.1:${TEST_PORT}`);
  const clientPlayer = new Client(`http://127.0.0.1:${TEST_PORT}`);

  try {
    // Verify global spawn point terrain safety directly
    const terrain = new TerrainHelper(SERVER_CONFIG.worldSeed);
    const sp = SERVER_CONFIG.spawnPoint;
    assert.ok(Math.hypot(sp.x, sp.z) > 1000, 'New global spawn must be far from old (0, 42, 0)');
    assert.ok(terrain.isSolid(terrain.getProceduralBlock(sp.x, sp.y - 1, sp.z)), 'Spawn ground must be solid');
    assert.ok(!terrain.isSolid(terrain.getProceduralBlock(sp.x, sp.y, sp.z)), 'Spawn feet must be clear');
    assert.ok(!terrain.isSolid(terrain.getProceduralBlock(sp.x, sp.y + 1, sp.z)), 'Spawn head must be clear');
    assert.ok(!terrain.isLiquid(terrain.getProceduralBlock(sp.x, sp.y - 1, sp.z)), 'Spawn ground must not be liquid');

    const roomAdmin = await clientAdmin.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'MasterAdmin',
      playerKey: 'master_admin_01',
      adminPasscode: ADMIN_PASSCODE,
    });
    const roomPlayer = await clientPlayer.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'MasterPlayer',
      playerKey: 'master_player_01',
    });
    await completeTestProfile(roomAdmin, 'MasterHero');
    await completeTestProfile(roomPlayer, 'MasterPlayer');

    let adminWelcome: WelcomeMsg | null = null;
    let playerWelcome: WelcomeMsg | null = null;
    let adminWardens: AdminWardenEntry[] = [];
    let adminPresence: WardenPresencePayload = { count: -1, active: false };
    let playerPresence: WardenPresencePayload = { count: -1, active: false };
    const playerReceivedBlocks: BlockDelta[] = [];

    roomAdmin.onMessage('welcome', (m: WelcomeMsg) => (adminWelcome = m));
    roomPlayer.onMessage('welcome', (m: WelcomeMsg) => (playerWelcome = m));
    roomAdmin.onMessage('admin_wardens', (p: { wardens: AdminWardenEntry[] }) => (adminWardens = p.wardens));
    roomAdmin.onMessage('warden_presence', (p: WardenPresencePayload) => (adminPresence = p));
    roomPlayer.onMessage('warden_presence', (p: WardenPresencePayload) => (playerPresence = p));
    roomPlayer.onMessage('block_batch', (p: { changes: BlockDelta[] }) => {
      if (Array.isArray(p.changes)) playerReceivedBlocks.push(...p.changes);
    });

    roomAdmin.send('request_welcome');
    roomPlayer.send('request_welcome');
    await waitFor(() => adminWelcome !== null && playerWelcome !== null, 3000, 'both welcomes');

    const aw = adminWelcome as WelcomeMsg | null;
    const pw = playerWelcome as WelcomeMsg | null;
    assert.ok(aw && pw);
    assert.equal(aw.role, 'admin', 'Admin passcode must grant admin role');
    assert.equal(pw.role, 'player', 'Regular client must have player role');

    // Test: 2 different new players spawn at exact same new global spawn
    assert.equal(Math.round(aw.spawn.x), sp.x);
    assert.equal(Math.round(aw.spawn.z), sp.z);
    assert.equal(Math.round(pw.spawn.x), sp.x);
    assert.equal(Math.round(pw.spawn.z), sp.z);
    assert.equal(Math.round(aw.spawn.y), Math.round(pw.spawn.y));

    // Test: 0 Wardens => hidden for both admin & player
    assert.equal(aw.wardenCount, 0);
    assert.equal(pw.wardenCount, 0);
    await waitFor(() => adminPresence.count === 0 && playerPresence.count === 0, 2000, 'initial 0 warden presence');
    assert.equal(adminPresence.active, false);
    assert.equal(playerPresence.active, false);
    assert.equal(adminWardens.length, 0);

    // Test: Spawn Warden => visible immediately on BOTH admin & player
    roomAdmin.send('spawn_mob', { type: 'warden', x: sp.x + 5, y: sp.y, z: sp.z + 5 });
    await waitFor(() => adminWardens.length === 1 && playerPresence.count === 1, 3000, 'warden spawned sync');
    assert.equal(adminPresence.active, true);
    assert.equal(playerPresence.active, true);
    const wardenId = adminWardens[0].id;

    // Security: Non-admin player cannot remove Warden
    roomPlayer.send('admin_remove_mob', { mobId: wardenId });
    await delay(200);
    assert.equal(adminWardens.length, 1, 'Non-admin must NOT be able to remove Warden');

    // Admin removes last Warden => hidden immediately for ALL players
    roomAdmin.send('admin_remove_mob', { mobId: wardenId });
    await waitFor(() => adminWardens.length === 0 && playerPresence.count === 0, 3000, 'warden removed sync');
    assert.equal(adminPresence.active, false);
    assert.equal(playerPresence.active, false);

    // Test: Normal water block placed by admin syncs as 1 block & does NOT spread
    const swx = sp.x + 3, swy = sp.y, swz = sp.z;
    roomAdmin.send('block_update', { x: swx, y: swy, z: swz, type: BlockType.WATER });
    await waitFor(
      () => playerReceivedBlocks.some((b) => b.x === swx && b.y === swy && b.z === swz && b.type === BlockType.WATER),
      2000,
      'static water synced to player'
    );
    await delay(650);
    const staticNeighbors = playerReceivedBlocks.filter(
      (b) =>
        b.type === BlockType.WATER &&
        Math.abs(b.x - swx) + Math.abs(b.y - swy) + Math.abs(b.z - swz) === 1
    );
    assert.equal(staticNeighbors.length, 0, 'Normal water block must NOT spread in live multiplayer');

    // Test: Survival player spoofing waterSource:'bucket' without holding a water_bucket must be rejected
    let rejectedSpoof = false;
    roomPlayer.onMessage('block_reject', (r: { reason?: string }) => {
      rejectedSpoof = true;
      if (process.env.DEBUG_TEST) console.log('   block_reject:', r.reason);
    });
    roomPlayer.send('block_update', {
      x: sp.x + 2,
      y: sp.y,
      z: sp.z + 2,
      type: BlockType.WATER,
      waterSource: 'bucket',
    });
    await waitFor(() => rejectedSpoof, 2000, 'bucket spoof rejected');

    // Test: Live multiplayer water_bucket pour with valid bucket in survival inventory swaps to empty bucket & spreads <= 49
    const bucketSlots: ({ id: string; count: number } | null)[] = new Array(36).fill(null);
    bucketSlots[0] = { id: 'water_bucket', count: 1 };
    const bucketInv = JSON.stringify(bucketSlots);
    let syncedInvAfterBucket: string | null = null;
    roomPlayer.onMessage('inventory_sync', (p: { inventoryJson?: string; reason?: string }) => {
      if (p.reason === 'water_bucket' && p.inventoryJson) {
        syncedInvAfterBucket = p.inventoryJson;
      }
    });
    roomPlayer.send('save_player_state', { inventoryJson: bucketInv, clientInvSeq: 1 });
    roomPlayer.send('move', { x: sp.x, y: sp.y, z: sp.z, yaw: 0, pitch: 0, heldItem: 'water_bucket' });
    await delay(150);
    const pbx = sp.x + 1, pby = sp.y, pbz = sp.z + 1;
    roomPlayer.send('block_update', {
      x: pbx,
      y: pby,
      z: pbz,
      type: BlockType.WATER,
      waterSource: 'bucket',
      slotIndex: 0,
    });
    await waitFor(() => syncedInvAfterBucket !== null, 2000, 'server swapped water_bucket to bucket');
    const parsedAfter = JSON.parse(syncedInvAfterBucket!) as ({ id: string; count: number } | null)[];
    assert.equal(parsedAfter[0]?.id, 'bucket', 'Authoritative inventory must convert water_bucket to empty bucket');
    await waitFor(
      () =>
        playerReceivedBlocks.some(
          (b) => b.type === BlockType.WATER && Math.abs(b.x - pbx) + Math.abs(b.z - pbz) === 1 && b.y === pby
        ),
      2500,
      'bucket water spread synced to clients'
    );

    // Move returning player far away and save inventory/health before server restart
    const savedSlots: ({ id: string; count: number } | null)[] = new Array(36).fill(null);
    savedSlots[0] = { id: 'diamond_pickaxe', count: 1 };
    const savedInv = JSON.stringify(savedSlots);
    roomPlayer.send('move', { x: sp.x + 80, y: sp.y + 1, z: sp.z - 65, yaw: 1.2, pitch: 0.1 });
    roomPlayer.send('save_player_state', { health: 16, hunger: 18, inventoryJson: savedInv, clientInvSeq: 2 });
    await delay(250);

    // Spawn a Warden again before restart to verify reconnect persistence of Warden tracker visibility
    roomAdmin.send('spawn_mob', { type: 'warden', x: sp.x + 6, y: sp.y, z: sp.z + 6 });
    await waitFor(() => adminWardens.length === 1, 2000, 'warden respawned before restart');

    await roomAdmin.leave();
    await roomPlayer.leave();
    await server.shutdown();
    server = null;
    await delay(200);

    // Restart server and reconnect
    server = await startMultiplayerServer(TEST_PORT);
    const clientPlayer2 = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomPlayer2 = await clientPlayer2.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'MasterPlayer',
      playerKey: 'master_player_01',
    });
    let welcomeAfterRestart: WelcomeMsg | null = null;
    let presenceAfterRestart: WardenPresencePayload = { count: -1, active: false };
    roomPlayer2.onMessage('welcome', (m: WelcomeMsg) => (welcomeAfterRestart = m));
    roomPlayer2.onMessage('warden_presence', (p: WardenPresencePayload) => (presenceAfterRestart = p));
    roomPlayer2.send('request_welcome');
    await waitFor(() => welcomeAfterRestart !== null, 3000, 'welcome after restart');

    const wr = welcomeAfterRestart as WelcomeMsg | null;
    assert.ok(wr);
    // Returning player MUST spawn at global spawn, NOT old logout position (sp.x + 80, sp.z - 65)
    assert.equal(Math.round(wr.spawn.x), sp.x, 'Returning player must spawn at global spawn X after restart');
    assert.equal(Math.round(wr.spawn.z), sp.z, 'Returning player must spawn at global spawn Z after restart');
    assert.equal(wr.health, 16, 'Returning player health must be preserved');
    assert.equal(wr.inventoryJson, savedInv, 'Returning player inventory must be preserved');
    assert.equal(wr.wardenCount, 1, 'Persisted Warden count must sync immediately on reconnect');
    await waitFor(() => presenceAfterRestart.count === 1 && presenceAfterRestart.active, 2000, 'warden presence after restart');

    await roomPlayer2.leave();
    console.log('   ✓ Live multiplayer Warden sync, permissions, static water, bucket spoof reject, live bucket pour, global spawn reset, and reconnect persistence passed.');
  } finally {
    if (server) await server.shutdown();
  }
}

async function main(): Promise<void> {
  try {
    await runWaterUnitAndPersistenceTests();
    await runMultiplayerTests();
    console.log('\nALL MASTER FEATURE TESTS PASSED!');
  } finally {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('MASTER FEATURE TEST FAILED:', err);
  process.exit(1);
});
