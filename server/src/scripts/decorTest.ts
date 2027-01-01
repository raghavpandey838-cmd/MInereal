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
import {
  type BlockDelta,
  BlockType,
  type ContainerStateData,
  type DecorRecord,
  type DecorStateData,
  DEFAULT_GLOBAL_SPAWN,
  type RespawnPointData,
  type SleepVoteState,
} from '../types/world.js';
import { GlobalWorldState } from '../schema/WorldState.js';
import { WorldStore } from '../persistence/WorldStore.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'minereal-decor-'));
const TEMP_DB = path.join(TEMP_DIR, 'decor.sqlite');
const TEST_PORT = 2607;
const TEST_ADMIN_PASSCODE = 'DecorTestAdminSecret!99';

process.env.PORT = String(TEST_PORT);
process.env.HOST = '127.0.0.1';
process.env.DB_PATH = TEMP_DB;
process.env.TURSO_DATABASE_URL = '';
process.env.ADMIN_PASSCODE = TEST_ADMIN_PASSCODE;
process.env.WORLD_SEED = '42817';

interface WelcomePayload {
  sessionId: string;
  roomId: string;
  inventoryJson: string | null;
  respawnPoint?: RespawnPointData | null;
}

interface ChunkModsBroadcast {
  blocks: BlockDelta[];
  decor?: DecorRecord[];
}

interface BlockBatchBroadcast {
  changes: (BlockDelta & { meta?: DecorStateData | null })[];
  source?: string;
  seq: number;
}

interface DecorSyncBroadcast {
  x: number;
  y: number;
  z: number;
  type: BlockType;
  meta: DecorStateData | null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number,
  description: string
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(40);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${description}`);
}

async function runUnitAndRecipeTests(): Promise<void> {
  console.log('1) Running decoration, furniture & building crafting recipe + regression tests...');
  const recipesUrl = pathToFileURL(path.resolve(process.cwd(), '../src/game/recipes.ts')).href;
  const recipesMod = (await import(recipesUrl)) as {
    findMatchingRecipe: (grid: ({ id: string; count: number } | null)[]) => { id: string; count: number } | null;
  };

  const makeGrid = (map: Record<number, string>) => {
    const g: ({ id: string; count: number } | null)[] = new Array(9).fill(null);
    for (const [k, v] of Object.entries(map)) {
      g[Number(k)] = { id: v, count: 1 };
    }
    return g;
  };

  // Existing recipe regressions (farming + tools)
  assert.equal(
    recipesMod.findMatchingRecipe(makeGrid({ 0: 'oak_planks', 1: 'oak_planks', 4: 'stick', 7: 'stick' }))?.id,
    'wooden_hoe'
  );
  assert.equal(
    recipesMod.findMatchingRecipe(makeGrid({ 0: 'wheat', 1: 'wheat', 2: 'wheat' }))?.id,
    'bread'
  );

  // Doors & trapdoors across wood variants + iron
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'oak_planks', 1: 'oak_planks', 3: 'oak_planks', 4: 'oak_planks', 6: 'oak_planks', 7: 'oak_planks' })
    ),
    { id: 'oak_door', count: 3 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'cherry_planks', 1: 'cherry_planks', 3: 'cherry_planks', 4: 'cherry_planks', 6: 'cherry_planks', 7: 'cherry_planks' })
    ),
    { id: 'cherry_door', count: 3 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'iron_ingot', 1: 'iron_ingot', 3: 'iron_ingot', 4: 'iron_ingot', 6: 'iron_ingot', 7: 'iron_ingot' })
    ),
    { id: 'iron_door', count: 3 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'spruce_planks', 1: 'spruce_planks', 2: 'spruce_planks', 3: 'spruce_planks', 4: 'spruce_planks', 5: 'spruce_planks' })
    ),
    { id: 'spruce_trapdoor', count: 2 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(makeGrid({ 0: 'iron_ingot', 1: 'iron_ingot', 3: 'iron_ingot', 4: 'iron_ingot' })),
    { id: 'iron_trapdoor', count: 1 }
  );

  // Fences, fence gates & walls
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'oak_planks', 1: 'stick', 2: 'oak_planks', 3: 'oak_planks', 4: 'stick', 5: 'oak_planks' })
    ),
    { id: 'oak_fence', count: 3 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'stick', 1: 'birch_planks', 2: 'stick', 3: 'stick', 4: 'birch_planks', 5: 'stick' })
    ),
    { id: 'birch_fence_gate', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'cobblestone', 1: 'cobblestone', 2: 'cobblestone', 3: 'cobblestone', 4: 'cobblestone', 5: 'cobblestone' })
    ),
    { id: 'cobblestone_wall', count: 6 }
  );

  // Slabs, stairs, glass panes
  assert.deepEqual(
    recipesMod.findMatchingRecipe(makeGrid({ 0: 'oak_planks', 1: 'oak_planks', 2: 'oak_planks' })),
    { id: 'oak_slab', count: 6 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'stone_bricks', 3: 'stone_bricks', 4: 'stone_bricks', 6: 'stone_bricks', 7: 'stone_bricks', 8: 'stone_bricks' })
    ),
    { id: 'stone_brick_stairs', count: 4 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'glass', 1: 'glass', 2: 'glass', 3: 'glass', 4: 'glass', 5: 'glass' })
    ),
    { id: 'glass_pane', count: 16 }
  );

  // Beds (multiple colors)
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'string', 1: 'string', 2: 'string', 3: 'oak_planks', 4: 'oak_planks', 5: 'oak_planks' })
    ),
    { id: 'white_bed', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'string', 1: 'poppy', 2: 'string', 3: 'oak_planks', 4: 'oak_planks', 5: 'oak_planks' })
    ),
    { id: 'red_bed', count: 1 }
  );

  // Furniture, painting, item frame, lighting & decor
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'oak_planks', 1: 'oak_planks', 2: 'oak_planks', 3: 'stick', 5: 'stick', 6: 'stick', 8: 'stick' })
    ),
    { id: 'oak_table', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'oak_planks', 3: 'oak_planks', 4: 'oak_planks', 6: 'stick', 7: 'stick' })
    ),
    { id: 'oak_chair', count: 2 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({
        0: 'oak_planks',
        1: 'oak_planks',
        2: 'oak_planks',
        3: 'oak_planks',
        4: 'chest',
        5: 'oak_planks',
        6: 'oak_planks',
        7: 'oak_planks',
        8: 'oak_planks',
      })
    ),
    { id: 'oak_cabinet', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({
        0: 'birch_planks',
        1: 'birch_planks',
        2: 'birch_planks',
        3: 'stick',
        5: 'stick',
        6: 'birch_planks',
        7: 'birch_planks',
        8: 'birch_planks',
      })
    ),
    { id: 'decorative_shelf', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(makeGrid({ 0: 'bricks', 2: 'bricks', 4: 'bricks' })),
    { id: 'flower_pot', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'stick', 1: 'stick', 2: 'stick', 4: 'stick', 6: 'stick', 7: 'smooth_stone_slab', 8: 'stick' })
    ),
    { id: 'armor_stand', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'stick', 1: 'stick', 2: 'stick', 3: 'stick', 4: 'string', 5: 'stick', 6: 'stick', 7: 'stick', 8: 'stick' })
    ),
    { id: 'painting', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'stick', 1: 'stick', 2: 'stick', 3: 'stick', 4: 'feather', 5: 'stick', 6: 'stick', 7: 'stick', 8: 'stick' })
    ),
    { id: 'item_frame', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({
        0: 'iron_ingot',
        1: 'iron_ingot',
        2: 'iron_ingot',
        3: 'iron_ingot',
        4: 'torch',
        5: 'iron_ingot',
        6: 'iron_ingot',
        7: 'iron_ingot',
        8: 'iron_ingot',
      })
    ),
    { id: 'lantern', count: 1 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(makeGrid({ 0: 'string', 3: 'white_concrete' })),
    { id: 'white_candle', count: 2 }
  );
  assert.deepEqual(
    recipesMod.findMatchingRecipe(
      makeGrid({ 0: 'stick', 1: 'stick', 2: 'stick', 3: 'stone', 4: 'gold_ingot', 5: 'stone', 7: 'gold_ingot' })
    ),
    { id: 'bell', count: 1 }
  );

  // WorldStore decor_meta + respawn_json DB persistence check
  console.log('2) Running WorldStore decor metadata & respawn persistence unit tests...');
  const unitDbPath = path.join(TEMP_DIR, 'unit.sqlite');
  const store = new WorldStore(unitDbPath, 42817, { tursoUrl: '', nodeEnv: 'development' });
  await store.init();
  try {
    store.saveDecorMeta({
      x: 12,
      y: 45,
      z: -8,
      facing: 2,
      wallMounted: true,
      artId: 5,
      artW: 2,
      artH: 2,
    });
    const loadedDecor = store.getDecorMeta(12, 45, -8);
    assert.equal(loadedDecor?.artId, 5);
    assert.equal(loadedDecor?.artW, 2);
    assert.equal(loadedDecor?.wallMounted, true);

    const now = Date.now();
    store.savePlayer({
      playerKey: 'decor_unit_p1',
      nickname: 'DecorUnit',
      role: 'player',
      x: 0,
      y: 40,
      z: 0,
      yaw: 0,
      pitch: 0,
      health: 20,
      hunger: 20,
      oxygen: 20,
      kills: 0,
      deaths: 0,
      armor: 0,
      level: 1,
      experience: 0,
      gameMode: 'survival',
      isFlying: false,
      inventoryJson: null,
      waypointsJson: null,
      advancementsJson: null,
      respawnJson: JSON.stringify({ x: 10.5, y: 40.6, z: 10.5, bedX: 10, bedY: 40, bedZ: 10 }),
      firstSeen: now,
      lastSeen: now,
    });
    const loadedPlayer = store.getPlayer('decor_unit_p1');
    const parsedRp = loadedPlayer?.respawnJson ? JSON.parse(loadedPlayer.respawnJson) : null;
    assert.equal(parsedRp?.bedX, 10);
    assert.equal(parsedRp?.bedZ, 10);
  } finally {
    await store.close();
  }
  console.log('   ✓ Crafting recipes and WorldStore decor/respawn unit tests passed.');
}

async function runMultiplayerAndPersistenceTests(): Promise<void> {
  console.log('3) Running Colyseus multiplayer decoration, furniture, beds, sleep voting & persistence tests...');
  const { startMultiplayerServer } = await import('../index.js');
  let server = await startMultiplayerServer(TEST_PORT);

  const clientA = new Client(`http://127.0.0.1:${TEST_PORT}`);
  const clientB = new Client(`http://127.0.0.1:${TEST_PORT}`);

  try {
    const roomA = await clientA.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'BuilderAlice',
      playerKey: 'decor_alice_01',
    });
    const roomB = await clientB.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'BuilderBob',
      playerKey: 'decor_bob_02',
    });
    await completeTestProfile(roomA, 'BuilderAlice');
    await completeTestProfile(roomB, 'BuilderBob');

    assert.equal(roomA.roomId, 'main_public_world');
    assert.equal(roomB.roomId, 'main_public_world');

    const aliceBlocks = new Map<string, BlockType>();
    const bobBlocks = new Map<string, BlockType>();
    const aliceDecor = new Map<string, DecorStateData | null>();
    const bobDecor = new Map<string, DecorStateData | null>();
    const aliceContainers = new Map<string, ContainerStateData>();
    const bobContainers = new Map<string, ContainerStateData>();
    const bellRings: { x: number; y: number; z: number }[] = [];
    const sleepVotes: SleepVoteState[] = [];
    let aliceRespawnPoint: RespawnPointData | null = null;
    const aliceNotices: string[] = [];
    let aliceWelcome: WelcomePayload | null = null;

    const recordBatch = (
      blocksTarget: Map<string, BlockType>,
      decorTarget: Map<string, DecorStateData | null>,
      changes: (BlockDelta & { meta?: DecorStateData | null })[]
    ) => {
      for (const c of changes) {
        const k = `${c.x},${c.y},${c.z}`;
        blocksTarget.set(k, c.type);
        if (c.meta !== undefined) {
          decorTarget.set(k, c.meta);
        } else if (c.type === BlockType.AIR) {
          decorTarget.delete(k);
        }
      }
    };

    roomA.onMessage('welcome', (w: WelcomePayload) => {
      aliceWelcome = w;
    });
    roomA.onMessage('chunk_mods', (m: ChunkModsBroadcast) => {
      recordBatch(aliceBlocks, aliceDecor, m.blocks);
      for (const d of m.decor ?? []) aliceDecor.set(`${d.x},${d.y},${d.z}`, d);
    });
    roomB.onMessage('chunk_mods', (m: ChunkModsBroadcast) => {
      recordBatch(bobBlocks, bobDecor, m.blocks);
      for (const d of m.decor ?? []) bobDecor.set(`${d.x},${d.y},${d.z}`, d);
    });
    roomA.onMessage('block_batch', (m: BlockBatchBroadcast) => recordBatch(aliceBlocks, aliceDecor, m.changes));
    roomB.onMessage('block_batch', (m: BlockBatchBroadcast) => recordBatch(bobBlocks, bobDecor, m.changes));
    roomA.onMessage('block_ack', (m: { changes?: (BlockDelta & { meta?: DecorStateData | null })[] }) => {
      if (Array.isArray(m.changes)) recordBatch(aliceBlocks, aliceDecor, m.changes);
    });
    roomB.onMessage('block_ack', (m: { changes?: (BlockDelta & { meta?: DecorStateData | null })[] }) => {
      if (Array.isArray(m.changes)) recordBatch(bobBlocks, bobDecor, m.changes);
    });
    roomA.onMessage('decor_sync', (d: DecorSyncBroadcast) => {
      aliceBlocks.set(`${d.x},${d.y},${d.z}`, d.type);
      aliceDecor.set(`${d.x},${d.y},${d.z}`, d.meta);
    });
    roomB.onMessage('decor_sync', (d: DecorSyncBroadcast) => {
      bobBlocks.set(`${d.x},${d.y},${d.z}`, d.type);
      bobDecor.set(`${d.x},${d.y},${d.z}`, d.meta);
    });
    roomA.onMessage('container_state', (c: ContainerStateData) => {
      aliceContainers.set(`${c.x},${c.y},${c.z}`, c);
    });
    roomB.onMessage('container_state', (c: ContainerStateData) => {
      bobContainers.set(`${c.x},${c.y},${c.z}`, c);
    });
    roomB.onMessage('bell_ring', (b: { x: number; y: number; z: number }) => bellRings.push(b));
    roomA.onMessage('sleep_vote', (v: SleepVoteState) => sleepVotes.push(v));
    roomA.onMessage('respawn_point_updated', (rp: RespawnPointData | null) => {
      aliceRespawnPoint = rp;
    });
    roomA.onMessage('error_notice', (e: { message: string }) => aliceNotices.push(e.message));

    roomA.send('request_welcome');
    await waitForCondition(() => aliceWelcome !== null, 2000, 'Alice receives welcome');

    // Authenticate Alice as admin temporarily to set night time later during sleep vote verification, or use admin client
    // Keep Alice & Bob as normal survival players for placement & interaction checks; use a separate admin client for night time.
    const adminClient = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const adminRoom = await adminClient.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'AdminTimeCheck',
      playerKey: 'decor_admin_00',
      adminPasscode: TEST_ADMIN_PASSCODE,
    });
    await completeTestProfile(adminRoom, 'TimeKeeper');
    await delay(100);

    // Base site at (120, 40, 120)
    const bx = 120;
    const by = 40;
    const bz = 120;

    // Seed Alice inventory with all decor/furniture/building items needed
    const inv: ({ id: string; count: number } | null)[] = new Array(36).fill(null);
    inv[0] = { id: 'oak_door', count: 4 };
    inv[1] = { id: 'oak_trapdoor', count: 2 };
    inv[2] = { id: 'oak_fence_gate', count: 2 };
    inv[3] = { id: 'red_bed', count: 2 };
    inv[4] = { id: 'oak_chair', count: 2 };
    inv[5] = { id: 'oak_cabinet', count: 2 };
    inv[6] = { id: 'decorative_shelf', count: 2 };
    inv[7] = { id: 'painting', count: 2 };
    inv[8] = { id: 'item_frame', count: 2 };
    inv[9] = { id: 'diamond', count: 4 };
    inv[10] = { id: 'flower_pot', count: 2 };
    inv[11] = { id: 'poppy', count: 2 };
    inv[12] = { id: 'armor_stand', count: 2 };
    inv[13] = { id: 'diamond_helmet', count: 1 };
    inv[14] = { id: 'oak_slab', count: 4 };
    inv[15] = { id: 'white_candle', count: 4 };
    inv[16] = { id: 'bell', count: 1 };
    inv[17] = { id: 'stone', count: 16 };
    inv[18] = { id: 'lantern', count: 2 };

    roomA.send('save_player_state', { clientInvSeq: 1, inventoryJson: JSON.stringify(inv) });
    roomA.send('move', { x: bx + 2, y: by + 1, z: bz + 3, yaw: 0, pitch: 0, isMoving: false, heldItem: 'oak_door' });
    roomB.send('move', { x: bx + 3, y: by + 1, z: bz + 3, yaw: 0, pitch: 0, isMoving: false, heldItem: 'stone' });
    await delay(120);

    // Prepare flat stone floor & clean air workspace + solid wall at (bx, by+1..2, bz-1) for paintings/item frames
    const pad: BlockDelta[] = [];
    for (let x = bx; x <= bx + 7; x++) {
      for (let z = bz - 1; z <= bz + 4; z++) {
        pad.push({ x, y: by, z, type: BlockType.STONE });
        pad.push({ x, y: by + 1, z, type: BlockType.AIR });
        pad.push({ x, y: by + 2, z, type: BlockType.AIR });
      }
    }
    // Build a 2x2 wall behind (bx, by+1, bz) and (bx+1, by+1, bz)
    pad.push({ x: bx, y: by + 1, z: bz - 1, type: BlockType.STONE });
    pad.push({ x: bx + 1, y: by + 1, z: bz - 1, type: BlockType.STONE });
    pad.push({ x: bx, y: by + 2, z: bz - 1, type: BlockType.STONE });
    pad.push({ x: bx + 1, y: by + 2, z: bz - 1, type: BlockType.STONE });
    // Note: maxNormalBatchSize is 32, so send via adminRoom chunk batches of <= 30
    for (let i = 0; i < pad.length; i += 28) {
      adminRoom.send('block_batch', { changes: pad.slice(i, i + 28), source: 'build' });
      await delay(100);
    }
    await waitForCondition(() => bobBlocks.get(`${bx},${by},${bz}`) === BlockType.STONE, 3000, 'Pad created');
    await delay(1100);

    // --- TEST A: Double Doors (opposite hinges + synchronized linked open/close) ---
    roomA.send('decor_place', { x: bx + 3, y: by + 1, z: bz, type: BlockType.OAK_DOOR, facing: 0, slotIndex: 0, clientInvSeq: 1 });
    await waitForCondition(
      () => bobBlocks.get(`${bx + 3},${by + 1},${bz}`) === BlockType.OAK_DOOR && bobBlocks.get(`${bx + 3},${by + 2},${bz}`) === BlockType.OAK_DOOR,
      3000,
      'First oak door (lower+upper) synced to Bob'
    );
    roomA.send('decor_place', { x: bx + 4, y: by + 1, z: bz, type: BlockType.OAK_DOOR, facing: 0, slotIndex: 0, clientInvSeq: 1 });
    await waitForCondition(
      () => bobBlocks.get(`${bx + 4},${by + 1},${bz}`) === BlockType.OAK_DOOR && bobDecor.get(`${bx + 4},${by + 1},${bz}`)?.hinge === 'right',
      3000,
      'Adjacent second oak door receives opposite hinge=right'
    );

    roomA.send('decor_interact', { x: bx + 3, y: by + 1, z: bz });
    await waitForCondition(
      () =>
        bobDecor.get(`${bx + 3},${by + 1},${bz}`)?.open === true &&
        bobDecor.get(`${bx + 3},${by + 2},${bz}`)?.open === true &&
        bobDecor.get(`${bx + 4},${by + 1},${bz}`)?.open === true,
      3000,
      'Opening double door opens both halves and paired neighbor'
    );
    console.log('   ✓ Double doors, opposite hinge pairing & multiplayer toggle synced.');

    // --- TEST B: Trapdoor & Fence Gate ---
    roomA.send('decor_place', { x: bx + 5, y: by + 1, z: bz, type: BlockType.OAK_TRAPDOOR, facing: 0, half: 'bottom', slotIndex: 1, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 6, y: by + 1, z: bz, type: BlockType.OAK_FENCE_GATE, facing: 0, slotIndex: 2, clientInvSeq: 1 });
    await waitForCondition(
      () => bobBlocks.get(`${bx + 5},${by + 1},${bz}`) === BlockType.OAK_TRAPDOOR && bobBlocks.get(`${bx + 6},${by + 1},${bz}`) === BlockType.OAK_FENCE_GATE,
      3000,
      'Trapdoor and fence gate synced'
    );
    roomA.send('decor_interact', { x: bx + 5, y: by + 1, z: bz });
    roomA.send('decor_interact', { x: bx + 6, y: by + 1, z: bz });
    await waitForCondition(
      () => bobDecor.get(`${bx + 5},${by + 1},${bz}`)?.open === true && bobDecor.get(`${bx + 6},${by + 1},${bz}`)?.open === true,
      3000,
      'Trapdoor and fence gate open state synced to Bob'
    );
    console.log('   ✓ Trapdoor & fence gate placement and interaction synced.');

    // --- TEST C: Paintings & Item Frames + Wall Break Detach Cascade ---
    // Note: facing=0 faces +Z, wall is behind at z - 1 -> wait: wallNormalToFacing([0,0,1])=0, facingToDelta(0) is {dx:0, dz:-1}
    roomA.send('decor_place', { x: bx, y: by + 1, z: bz, type: BlockType.PAINTING, facing: 0, wallMounted: true, artId: 2, slotIndex: 7, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 1, y: by + 1, z: bz, type: BlockType.ITEM_FRAME, facing: 0, wallMounted: true, slotIndex: 8, clientInvSeq: 1 });
    await waitForCondition(
      () => bobBlocks.get(`${bx},${by + 1},${bz}`) === BlockType.PAINTING && bobBlocks.get(`${bx + 1},${by + 1},${bz}`) === BlockType.ITEM_FRAME,
      3000,
      'Painting and item frame placed on wall and synced to Bob'
    );
    // Insert diamond into item frame and rotate it
    roomA.send('decor_interact', { x: bx + 1, y: by + 1, z: bz, slotIndex: 9, clientInvSeq: 1 });
    await waitForCondition(() => bobDecor.get(`${bx + 1},${by + 1},${bz}`)?.itemId === 'diamond', 2000, 'Item frame displays diamond');
    roomA.send('decor_interact', { x: bx + 1, y: by + 1, z: bz });
    await waitForCondition(() => bobDecor.get(`${bx + 1},${by + 1},${bz}`)?.rotation === 1, 2000, 'Item frame rotates');

    // Break supporting wall behind painting -> painting detaches to AIR!
    roomA.send('block_update', { x: bx, y: by + 1, z: bz - 1, type: BlockType.AIR });
    await waitForCondition(() => bobBlocks.get(`${bx},${by + 1},${bz}`) === BlockType.AIR, 3000, 'Removing wall detaches painting');
    // Put wall back & re-place painting for restart persistence test
    roomA.send('block_update', { x: bx, y: by + 1, z: bz - 1, type: BlockType.STONE });
    await waitForCondition(() => bobBlocks.get(`${bx},${by + 1},${bz - 1}`) === BlockType.STONE, 2000, 'Restore wall');
    roomA.send('decor_place', { x: bx, y: by + 1, z: bz, type: BlockType.PAINTING, facing: 0, wallMounted: true, artId: 4, slotIndex: 7, clientInvSeq: 1 });
    await waitForCondition(() => bobDecor.get(`${bx},${by + 1},${bz}`)?.artId !== undefined, 2000, 'Re-placed painting synced');
    console.log('   ✓ Paintings (wall validation + detach cascade) & rotatable Item Frames verified.');

    // --- TEST D: Storage Cabinet (27), Shelf (9), Flower Pot, Armor Stand, Candles, Double Slab & Bell ---
    roomA.send('decor_place', { x: bx, y: by + 1, z: bz + 1, type: BlockType.OAK_CABINET, facing: 2, slotIndex: 5, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 1, y: by + 1, z: bz + 1, type: BlockType.FLOWER_POT, facing: 0, slotIndex: 10, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 2, y: by + 1, z: bz + 1, type: BlockType.ARMOR_STAND, facing: 0, slotIndex: 12, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 3, y: by + 1, z: bz + 1, type: BlockType.OAK_SLAB, half: 'bottom', slotIndex: 14, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 4, y: by + 1, z: bz + 1, type: BlockType.WHITE_CANDLE, slotIndex: 15, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 5, y: by + 1, z: bz + 1, type: BlockType.BELL, facing: 0, slotIndex: 16, clientInvSeq: 1 });

    await waitForCondition(
      () =>
        bobBlocks.get(`${bx},${by + 1},${bz + 1}`) === BlockType.OAK_CABINET &&
        bobBlocks.get(`${bx + 1},${by + 1},${bz + 1}`) === BlockType.FLOWER_POT &&
        bobBlocks.get(`${bx + 2},${by + 1},${bz + 1}`) === BlockType.ARMOR_STAND &&
        bobBlocks.get(`${bx + 3},${by + 1},${bz + 1}`) === BlockType.OAK_SLAB &&
        bobBlocks.get(`${bx + 4},${by + 1},${bz + 1}`) === BlockType.WHITE_CANDLE &&
        bobBlocks.get(`${bx + 5},${by + 1},${bz + 1}`) === BlockType.BELL,
      3000,
      'Furniture, slab, candle & bell synced to Bob'
    );

    // Cabinet deposit + shared viewer sync
    roomA.send('container_open', { x: bx, y: by + 1, z: bz + 1, kind: 'cabinet' });
    roomB.send('container_open', { x: bx, y: by + 1, z: bz + 1, kind: 'cabinet' });
    await waitForCondition(() => aliceContainers.has(`${bx},${by + 1},${bz + 1}`), 2000, 'Cabinet opened');
    assert.equal(aliceContainers.get(`${bx},${by + 1},${bz + 1}`)?.slots.length, 27, 'Cabinet has 27 slots');
    roomA.send('container_action', { x: bx, y: by + 1, z: bz + 1, action: 'chest_deposit', slotIndex: 9 });
    await waitForCondition(
      () => bobContainers.get(`${bx},${by + 1},${bz + 1}`)?.slots[0]?.id === 'diamond',
      3000,
      'Bob sees deposited diamond inside shared cabinet'
    );
    roomA.send('container_close', { x: bx, y: by + 1, z: bz + 1 });
    roomB.send('container_close', { x: bx, y: by + 1, z: bz + 1 });

    // Flower pot plant poppy, armor stand equip helmet, slab -> double, candle stack -> 2, bell ring
    roomA.send('decor_interact', { x: bx + 1, y: by + 1, z: bz + 1, slotIndex: 11, clientInvSeq: 1 });
    roomA.send('decor_interact', { x: bx + 2, y: by + 1, z: bz + 1, slotIndex: 13, clientInvSeq: 1 });
    roomA.send('decor_place', { x: bx + 3, y: by + 1, z: bz + 1, type: BlockType.OAK_SLAB, half: 'top', slotIndex: 14, clientInvSeq: 1 });
    roomA.send('decor_interact', { x: bx + 4, y: by + 1, z: bz + 1, slotIndex: 15, clientInvSeq: 1 });
    roomA.send('decor_interact', { x: bx + 5, y: by + 1, z: bz + 1 });

    await waitForCondition(
      () =>
        bobDecor.get(`${bx + 1},${by + 1},${bz + 1}`)?.pottedItem === 'poppy' &&
        bobDecor.get(`${bx + 2},${by + 1},${bz + 1}`)?.armor?.[0] === 'diamond_helmet' &&
        bobDecor.get(`${bx + 3},${by + 1},${bz + 1}`)?.half === 'double' &&
        bobDecor.get(`${bx + 4},${by + 1},${bz + 1}`)?.candles === 2 &&
        bellRings.some((r) => r.x === bx + 5 && r.z === bz + 1),
      3000,
      'Flower pot, armor stand, double slab, stacked candle & bell ring synced'
    );
    console.log('   ✓ Cabinet storage, flower pot, armor stand, double slab, candles & bell verified.');

    // --- TEST E: Chairs (Sit + Eject on Destroy) ---
    roomA.send('decor_place', { x: bx + 6, y: by + 1, z: bz + 1, type: BlockType.OAK_CHAIR, facing: 2, slotIndex: 4, clientInvSeq: 1 });
    await waitForCondition(() => bobBlocks.get(`${bx + 6},${by + 1},${bz + 1}`) === BlockType.OAK_CHAIR, 2000, 'Chair synced');
    roomA.send('seat_sit', { x: bx + 6, y: by + 1, z: bz + 1 });
    await waitForCondition(
      () => roomB.state.players.get(roomA.sessionId)?.isSitting === true,
      2000,
      'Bob sees Alice sitting on chair'
    );
    // Breaking chair while seated must eject Alice cleanly
    roomB.send('block_update', { x: bx + 6, y: by + 1, z: bz + 1, type: BlockType.AIR });
    await waitForCondition(
      () => roomB.state.players.get(roomA.sessionId)?.isSitting === false,
      2000,
      'Breaking chair ejects sitting player'
    );
    console.log('   ✓ Chair sitting & break-ejection verified.');

    // --- TEST F: Working Bed, Respawn Selection, Night Skip Sleep Voting & Safe Fallback ---
    roomA.send('decor_place', { x: bx + 2, y: by + 1, z: bz + 3, type: BlockType.RED_BED, facing: 0, slotIndex: 3, clientInvSeq: 1 });
    await waitForCondition(
      () =>
        bobBlocks.get(`${bx + 2},${by + 1},${bz + 3}`) === BlockType.RED_BED &&
        bobBlocks.get(`${bx + 2},${by + 1},${bz + 2}`) === BlockType.RED_BED,
      3000,
      '2-block red bed synced to Bob'
    );

    // Click bed during day -> sets respawn point even if can't sleep yet
    adminRoom.send('admin_time', { timeOfDay: 0.5 });
    await delay(100);
    roomA.send('bed_sleep', { x: bx + 2, y: by + 1, z: bz + 3 });
    await waitForCondition(() => aliceRespawnPoint?.bedX === bx + 2 && aliceRespawnPoint?.bedZ === bz + 3, 2000, 'Bed sets respawn point');

    // Set night time -> Alice & Bob sleep -> 2/3 players (~67% >= 50%) skips night to 0.25 morning!
    adminRoom.send('admin_time', { timeOfDay: 0.9 });
    await waitForCondition(() => roomA.state.timeOfDay > 0.85, 2000, 'Server time updated to night');

    roomA.send('move', { x: bx + 2, y: by + 1, z: bz + 4, yaw: 0, pitch: 0, isMoving: false, heldItem: 'red_bed' });
    roomB.send('move', { x: bx + 3, y: by + 1, z: bz + 4, yaw: 0, pitch: 0, isMoving: false, heldItem: 'stone' });
    await delay(100);

    roomA.send('bed_sleep', { x: bx + 2, y: by + 1, z: bz + 3 });
    await waitForCondition(() => sleepVotes.some((v) => v.sleepingCount >= 1), 2000, 'Sleep vote broadcast');

    // Bob attempts to sleep in Alice's occupied bed -> rejected!
    roomB.send('bed_sleep', { x: bx + 2, y: by + 1, z: bz + 2 });
    await delay(100);
    assert.equal(roomB.state.players.get(roomB.sessionId)?.isSleeping, false, 'Bob cannot sleep in occupied bed');

    // Duplicate sleep request by Alice does not increment sleepingCount
    roomA.send('bed_sleep', { x: bx + 2, y: by + 1, z: bz + 3 });
    await delay(100);
    assert.equal(sleepVotes[sleepVotes.length - 1]?.sleepingCount, 1, 'Duplicate sleep must not double count');

    // Place a 2nd bed for Bob so 2 players sleep (2/3 >= ceil(3*0.5)=2) -> night skips!
    roomA.send('bed_leave');
    await delay(100);
    roomA.send('decor_place', { x: bx + 4, y: by + 1, z: bz + 3, type: BlockType.RED_BED, facing: 0, slotIndex: 3, clientInvSeq: 1 });
    await waitForCondition(() => bobBlocks.get(`${bx + 4},${by + 1},${bz + 3}`) === BlockType.RED_BED, 2000, 'Second bed placed');

    sleepVotes.length = 0;
    roomA.send('bed_sleep', { x: bx + 2, y: by + 1, z: bz + 3 });
    await waitForCondition(() => sleepVotes.some((v) => v.sleepingCount === 1), 2000, 'Alice sleeping');
    roomB.send('bed_sleep', { x: bx + 4, y: by + 1, z: bz + 3 });
    await waitForCondition(
      () => Math.abs(roomA.state.timeOfDay - 0.25) < 0.05 && roomA.state.players.get(roomA.sessionId)?.isSleeping === false,
      3000,
      'Majority sleep vote skips night to morning and wakes sleepers'
    );

    // Wait out initial 5s spawn protection before testing death & bed respawn
    await delay(5150);
    roomA.send('pve_health', { kind: 'damage', amount: 20, cause: 'Lava' });
    await waitForCondition(() => roomA.state.players.get(roomA.sessionId)?.isDead === true, 2000, 'Alice dies');
    roomA.send('pvp_respawn');
    await waitForCondition(() => roomA.state.players.get(roomA.sessionId)?.isDead === false, 2000, 'Alice respawns at bed');
    assert.ok(
      Math.hypot(
        (roomA.state.players.get(roomA.sessionId)?.x ?? 0) - (bx + 2.5),
        (roomA.state.players.get(roomA.sessionId)?.z ?? 0) - (bz + 3.5)
      ) < 2.5,
      'Player must respawn at persisted bed location'
    );

    // Test destroying Alice's bed #2 -> respawn falls back safely to world spawn
    roomA.send('bed_sleep', { x: bx + 4, y: by + 1, z: bz + 3 });
    await waitForCondition(() => aliceRespawnPoint?.bedX === bx + 4, 2000, 'Alice sets respawn to bed #2');
    // Break bed #2 foot -> clears bed #2 head too
    adminRoom.send('block_update', { x: bx + 4, y: by + 1, z: bz + 3, type: BlockType.AIR });
    await waitForCondition(() => bobBlocks.get(`${bx + 4},${by + 1},${bz + 2}`) === BlockType.AIR, 2000, 'Breaking bed foot clears bed head too');
    // Wait out respawn spawn protection (5s) then kill Alice again -> safe fallback to global world spawn, NOT invalid bed #2
    await delay(5150);
    roomA.send('pve_health', { kind: 'damage', amount: 20, cause: 'Void' });
    await waitForCondition(() => roomA.state.players.get(roomA.sessionId)?.isDead === true, 2000, 'Alice dies again');
    roomA.send('pvp_respawn');
    await waitForCondition(() => roomA.state.players.get(roomA.sessionId)?.isDead === false, 2000, 'Alice respawns safely');
    assert.ok(
      Math.hypot(
        (roomA.state.players.get(roomA.sessionId)?.x ?? 99999) - DEFAULT_GLOBAL_SPAWN.x,
        (roomA.state.players.get(roomA.sessionId)?.z ?? 99999) - DEFAULT_GLOBAL_SPAWN.z
      ) < 16,
      'Missing bed must fall back safely to world spawn'
    );
    // Point Alice respawn back to intact bed #1 for server-restart persistence check
    roomA.send('move', { x: bx + 2, y: by + 1, z: bz + 4, yaw: 0, pitch: 0, isMoving: false, heldItem: 'oak_door' });
    await delay(100);
    roomA.send('bed_sleep', { x: bx + 2, y: by + 1, z: bz + 3 });
    await waitForCondition(() => aliceRespawnPoint?.bedX === bx + 2, 2000, 'Restore Alice bed respawn point');
    console.log('   ✓ Beds, sleep voting, night skip, respawn selection & destroyed-bed safe fallback verified.');

    // --- TEST G: Full Server Shutdown + Restart Persistence ---
    await roomA.leave();
    await roomB.leave();
    await adminRoom.leave();
    await server.shutdown();

    server = await startMultiplayerServer(TEST_PORT);
    const restartClient = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const restartRoom = await restartClient.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'BuilderAlice',
      playerKey: 'decor_alice_01',
    });

    let restartWelcome: WelcomePayload | null = null;
    const restartBlocks = new Map<string, BlockType>();
    const restartDecor = new Map<string, DecorStateData | null>();
    let restartCabinet: ContainerStateData | null = null;

    restartRoom.onMessage('welcome', (w: WelcomePayload) => {
      restartWelcome = w;
    });
    restartRoom.onMessage('chunk_mods', (m: ChunkModsBroadcast) => {
      recordBatch(restartBlocks, restartDecor, m.blocks);
      for (const d of m.decor ?? []) restartDecor.set(`${d.x},${d.y},${d.z}`, d);
    });
    restartRoom.onMessage('container_state', (c: ContainerStateData) => {
      restartCabinet = c;
    });

    restartRoom.send('request_welcome');
    restartRoom.send('request_chunk_mods', { chunks: [{ cx: Math.floor(bx / 16), cz: Math.floor(bz / 16) }] });

    await waitForCondition(
      () => restartWelcome !== null && restartDecor.has(`${bx + 3},${by + 1},${bz}`),
      3000,
      'Reconnected client receives persisted decor & respawn point after server restart'
    );

    assert.equal(restartWelcome!.respawnPoint?.bedX, bx + 2, 'Respawn bed X must survive server restart');
    assert.equal(restartDecor.get(`${bx + 3},${by + 1},${bz}`)?.open, true, 'Open door state must survive restart');
    assert.equal(restartDecor.get(`${bx + 1},${by + 1},${bz}`)?.itemId, 'diamond', 'Item frame item must survive restart');
    assert.equal(restartDecor.get(`${bx + 1},${by + 1},${bz}`)?.rotation, 1, 'Item frame rotation must survive restart');
    assert.equal(restartDecor.get(`${bx + 1},${by + 1},${bz + 1}`)?.pottedItem, 'poppy', 'Flower pot must survive restart');
    assert.equal(restartDecor.get(`${bx + 2},${by + 1},${bz + 1}`)?.armor?.[0], 'diamond_helmet', 'Armor stand equipment must survive restart');
    assert.equal(restartDecor.get(`${bx + 3},${by + 1},${bz + 1}`)?.half, 'double', 'Double slab state must survive restart');
    assert.equal(restartDecor.get(`${bx + 4},${by + 1},${bz + 1}`)?.candles, 2, 'Stacked candle count must survive restart');
    assert.equal(restartBlocks.get(`${bx + 6},${by + 1},${bz + 1}`), BlockType.AIR, 'Broken chair must stay gone after restart');

    restartRoom.send('move', { x: bx, y: by + 1, z: bz + 1, yaw: 0, pitch: 0, isMoving: false, heldItem: 'oak_door' });
    await delay(100);
    restartRoom.send('container_open', { x: bx, y: by + 1, z: bz + 1, kind: 'cabinet' });
    await waitForCondition(() => restartCabinet !== null, 2000, 'Reopen cabinet after restart');
    assert.equal(restartCabinet!.slots[0]?.id, 'diamond', 'Cabinet stored items must survive server restart');

    await restartRoom.leave();
    console.log('   ✓ Full server restart decoration, furniture, bed & respawn persistence verified.');
  } finally {
    try {
      await server.shutdown();
    } catch {
      // Ignore if already shut down
    }
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  await runUnitAndRecipeTests();
  await runMultiplayerAndPersistenceTests();
  console.log('\nALL DECORATION, FURNITURE, BUILDING, BED & MULTIPLAYER PERSISTENCE TESTS PASSED.');
}

main().catch((err) => {
  console.error('Decor test failed:', err);
  process.exit(1);
});
