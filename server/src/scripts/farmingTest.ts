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
import { type BlockDelta, BlockType, type ContainerStateData } from '../types/world.js';
import { GlobalWorldState } from '../schema/WorldState.js';
import { WorldStore } from '../persistence/WorldStore.js';
import { TerrainHelper } from '../world/TerrainHelper.js';
import {
  ServerSimulation,
  computeCropDrops,
  isFarmlandBlock,
  stepFurnaceContainer,
} from '../entities/ServerSimulation.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'minereal-farming-'));
const TEMP_DB = path.join(TEMP_DIR, 'farming.sqlite');
const TEST_PORT = 2605;
const TEST_ADMIN_PASSCODE = 'FarmTestAdminSecret!42';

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
}

interface BlockBatchBroadcast {
  changes: BlockDelta[];
  source?: string;
  seq: number;
}

interface BlockRejectBroadcast {
  reason?: string;
  changes?: { x: number; y: number; z: number }[];
}

interface ChunkModsBroadcast {
  blocks: BlockDelta[];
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
    await delay(50);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${description}`);
}

async function runUnitTests(): Promise<void> {
  console.log('1) Running farming recipe & smelting unit tests...');
  const recipesUrl = pathToFileURL(path.resolve(process.cwd(), '../src/game/recipes.ts')).href;
  const recipesMod = (await import(recipesUrl)) as {
    findMatchingRecipe: (grid: ({ id: string; count: number } | null)[]) => { id: string; count: number } | null;
    SMELTING_RECIPES: { input: string; output: string }[];
  };

  const makeGrid = (map: Record<number, string>) => {
    const g: ({ id: string; count: number } | null)[] = new Array(9).fill(null);
    for (const [k, v] of Object.entries(map)) {
      g[Number(k)] = { id: v, count: 1 };
    }
    return g;
  };

  // Standard and horizontally mirrored hoe crafting recipes
  const hoeTiers: [string, string][] = [
    ['oak_planks', 'wooden_hoe'],
    ['cobblestone', 'stone_hoe'],
    ['iron_ingot', 'iron_hoe'],
    ['diamond', 'diamond_hoe'],
  ];
  for (const [mat, expectedHoe] of hoeTiers) {
    // Left-aligned standard (col 0 & col 1)
    const normal = recipesMod.findMatchingRecipe(makeGrid({ 0: mat, 1: mat, 4: 'stick', 7: 'stick' }));
    assert.equal(normal?.id, expectedHoe, `Standard ${expectedHoe} recipe failed`);
    // Mirrored (head facing right: col 1 & col 2, stem at col 1)
    const mirrored = recipesMod.findMatchingRecipe(makeGrid({ 1: mat, 2: mat, 4: 'stick', 7: 'stick' }));
    assert.equal(mirrored?.id, expectedHoe, `Mirrored ${expectedHoe} recipe failed`);
  }

  // Bread & Baked Potato
  const bread = recipesMod.findMatchingRecipe(makeGrid({ 0: 'wheat', 1: 'wheat', 2: 'wheat' }));
  assert.equal(bread?.id, 'bread');
  const potatoSmelt = recipesMod.SMELTING_RECIPES.find((r) => r.input === 'potato');
  assert.equal(potatoSmelt?.output, 'baked_potato');

  // Existing recipe regression check
  const pick = recipesMod.findMatchingRecipe(
    makeGrid({ 0: 'oak_planks', 1: 'oak_planks', 2: 'oak_planks', 4: 'stick', 7: 'stick' })
  );
  assert.equal(pick?.id, 'wooden_pickaxe', 'Existing pickaxe recipe must remain intact');

  // Server furnace potato -> baked_potato
  const furnace: ContainerStateData = {
    x: 0,
    y: 40,
    z: 0,
    kind: 'furnace',
    slots: [{ id: 'potato', count: 1 }, { id: 'coal', count: 1 }, null],
    burnTime: 0,
    maxBurnTime: 0,
    cookTime: 0,
    maxCookTime: 4,
  };
  for (let i = 0; i < 10; i++) stepFurnaceContainer(furnace, 0.5);
  assert.equal(furnace.slots[2]?.id, 'baked_potato', 'Server furnace must smelt potato -> baked_potato');
  console.log('   ✓ All 4 hoe recipes (+ mirrored), bread, potato smelting, and existing recipe regressions passed.');

  console.log('2) Running ServerSimulation hydration, growth, reversion, water wash & drop unit tests...');
  const unitDbPath = path.join(TEMP_DIR, 'unit.sqlite');
  const store = new WorldStore(unitDbPath, 42817, { tursoUrl: '', nodeEnv: 'development' });
  await store.init();
  try {
    const state = new GlobalWorldState();
    const terrain = new TerrainHelper(42817);
    const sim = new ServerSimulation(state, store, terrain);

    const setUnitBlock = (x: number, y: number, z: number, t: BlockType) => {
      store.saveBlockBatch([{ x, y, z, type: t }], 'unit_test');
    };
    const getUnitBlock = (x: number, y: number, z: number): BlockType => {
      return sim.getBlock(x, y, z);
    };

    // Build flat stone floor at y=39, dirt farm area at y=40, and 4 blocks of air above
    const setupBatch: BlockDelta[] = [];
    for (let x = -6; x <= 6; x++) {
      for (let z = -6; z <= 6; z++) {
        setupBatch.push({ x, y: 39, z, type: BlockType.STONE });
        setupBatch.push({ x, y: 40, z, type: x === 0 && z === 0 ? BlockType.WATER : BlockType.DIRT });
        setupBatch.push({ x, y: 41, z, type: BlockType.AIR });
        setupBatch.push({ x, y: 42, z, type: BlockType.AIR });
        setupBatch.push({ x, y: 45, z, type: BlockType.AIR });
      }
    }
    store.saveBlockBatch(setupBatch, 'unit_test');

    // Hydration radius: water at (0,40,0) hydrates (4,40,4), NOT (5,40,0)
    assert.equal(sim.isFarmlandHydrated(4, 40, 4, 'clear'), true, 'Water at dx=4, dz=4 must hydrate farmland');
    assert.equal(sim.isFarmlandHydrated(5, 40, 0, 'clear'), false, 'Water at dx=5 must NOT hydrate farmland');
    assert.equal(sim.isFarmlandHydrated(5, 40, 0, 'rain'), true, 'Rain with open sky must hydrate dry farmland');
    setUnitBlock(5, 45, 0, BlockType.STONE);
    assert.equal(sim.isFarmlandHydrated(5, 40, 0, 'rain'), false, 'Rain under roof must NOT hydrate farmland');

    // Dry unplanted farmland reverts to dirt after dryRevertSec; planted dry farmland stays farmland & does not grow
    setUnitBlock(6, 40, 0, BlockType.FARMLAND);
    sim.registerFarmland(6, 40, 0);
    setUnitBlock(6, 40, 1, BlockType.FARMLAND);
    sim.registerFarmland(6, 40, 1);
    setUnitBlock(6, 41, 1, BlockType.WHEAT_0);
    sim.registerCrop(6, 41, 1);

    const applyRes = (res: { deltas: BlockDelta[]; cropPops: { x: number; y: number; z: number; cropType: BlockType }[] }) => {
      if (res.deltas.length > 0) {
        for (const d of res.deltas) setUnitBlock(d.x, d.y, d.z, d.type);
        sim.onBlocksChangedForFarming(res.deltas);
      }
    };

    for (let t = 0; t < 42; t++) {
      applyRes(sim.stepFarming(1, 'clear', { stageDurationSec: 5, dryRevertSec: 40 }));
    }
    assert.equal(getUnitBlock(6, 40, 0), BlockType.DIRT, 'Dry unplanted farmland must revert to DIRT');
    assert.equal(getUnitBlock(6, 40, 1), BlockType.FARMLAND, 'Planted dry farmland must remain farmland');
    assert.equal(getUnitBlock(6, 41, 1), BlockType.WHEAT_0, 'Crop on dry farmland must NOT grow');

    // Hydrated growth through all stages (Wheat 0->7, Carrots 0->3, Potatoes 0->3)
    setUnitBlock(1, 40, 0, BlockType.FARMLAND);
    setUnitBlock(2, 40, 0, BlockType.FARMLAND);
    setUnitBlock(3, 40, 0, BlockType.FARMLAND);
    sim.registerFarmland(1, 40, 0);
    sim.registerFarmland(2, 40, 0);
    sim.registerFarmland(3, 40, 0);
    setUnitBlock(1, 41, 0, BlockType.WHEAT_0);
    setUnitBlock(2, 41, 0, BlockType.CARROTS_0);
    setUnitBlock(3, 41, 0, BlockType.POTATOES_0);
    sim.registerCrop(1, 41, 0);
    sim.registerCrop(2, 41, 0);
    sim.registerCrop(3, 41, 0);

    for (let t = 0; t < 50; t++) {
      applyRes(sim.stepFarming(1, 'clear', { stageDurationSec: 5, dryRevertSec: 40 }));
    }
    assert.equal(getUnitBlock(1, 41, 0), BlockType.WHEAT_7, 'Wheat must reach mature stage 7');
    assert.equal(getUnitBlock(2, 41, 0), BlockType.CARROTS_3, 'Carrots must reach mature stage 3');
    assert.equal(getUnitBlock(3, 41, 0), BlockType.POTATOES_3, 'Potatoes must reach mature stage 3');
    assert.equal(isFarmlandBlock(getUnitBlock(1, 40, 0)), true);

    // Solid block over crop blocks growth; solid block on farmland reverts to dirt
    setUnitBlock(1, 40, 1, BlockType.FARMLAND_WET);
    sim.registerFarmland(1, 40, 1);
    setUnitBlock(1, 41, 1, BlockType.WHEAT_0);
    setUnitBlock(1, 42, 1, BlockType.STONE);
    sim.registerCrop(1, 41, 1);
    for (let t = 0; t < 15; t++) {
      applyRes(sim.stepFarming(1, 'clear', { stageDurationSec: 5, dryRevertSec: 40 }));
    }
    assert.equal(getUnitBlock(1, 41, 1), BlockType.WHEAT_0, 'Covered crop must not grow');

    const solidRevert = sim.onBlocksChangedForFarming([{ x: 2, y: 41, z: 2, type: BlockType.STONE }]);
    void solidRevert;
    setUnitBlock(2, 40, 2, BlockType.FARMLAND_WET);
    const directCascade = sim.onBlocksChangedForFarming([{ x: 2, y: 41, z: 2, type: BlockType.STONE }]);
    assert.ok(
      directCascade.cascadeDeltas.some((d) => d.x === 2 && d.y === 40 && d.z === 2 && d.type === BlockType.DIRT),
      'Placing solid block onto farmland must revert farmland to DIRT'
    );

    // Crop drops: mature vs immature
    const wheatMature = computeCropDrops(BlockType.WHEAT_7, () => 0.9);
    assert.equal(wheatMature.find((d) => d.itemId === 'wheat')?.count, 1);
    assert.ok((wheatMature.find((d) => d.itemId === 'wheat_seeds')?.count ?? 0) >= 1);

    const wheatImmature = computeCropDrops(BlockType.WHEAT_3);
    assert.equal(wheatImmature.find((d) => d.itemId === 'wheat'), undefined, 'Immature wheat must NOT drop wheat');
    assert.equal(wheatImmature.find((d) => d.itemId === 'wheat_seeds')?.count, 1);

    const carrotMature = computeCropDrops(BlockType.CARROTS_3, () => 0.75);
    assert.ok((carrotMature[0]?.count ?? 0) >= 2, 'Mature carrots should yield multiple carrots');
    assert.equal(computeCropDrops(BlockType.CARROTS_1)[0]?.count, 1, 'Immature carrots yield 1');

    const potatoMature = computeCropDrops(BlockType.POTATOES_3, () => 0.75);
    assert.ok((potatoMature[0]?.count ?? 0) >= 2, 'Mature potatoes should yield multiple potatoes');
    assert.equal(computeCropDrops(BlockType.POTATOES_2)[0]?.count, 1, 'Immature potatoes yield 1');

    // Water washing crops in ServerSimulation.stepFluids
    setUnitBlock(-2, 40, -2, BlockType.FARMLAND_WET);
    setUnitBlock(-2, 41, -2, BlockType.CARROTS_2);
    setUnitBlock(-3, 41, -2, BlockType.WATER);
    sim.queueFluidAndGravityAround([{ x: -3, y: 41, z: -2, type: BlockType.WATER }]);
    const fluidRes = sim.stepFluids();
    assert.ok(fluidRes.some((d) => d.x === -2 && d.y === 41 && d.z === -2 && d.type === BlockType.WATER));
    sim.spawnCropDropsAt(BlockType.CARROTS_2, -2, 41, -2);
    assert.ok(state.itemDrops.size > 0, 'Washed crop must spawn dropped crop item');
    console.log('   ✓ ServerSimulation farming unit suite passed.');
  } finally {
    await store.close();
  }
}

async function runMultiplayerAndPersistenceTests(): Promise<void> {
  console.log('3) Running Colyseus multiplayer farming sync, validation, & restart persistence tests...');
  const { startMultiplayerServer } = await import('../index.js');
  let server = await startMultiplayerServer(TEST_PORT);

  const clientA = new Client(`http://127.0.0.1:${TEST_PORT}`);
  const clientB = new Client(`http://127.0.0.1:${TEST_PORT}`);

  try {
    const roomA = await clientA.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'FarmerAlice',
      playerKey: 'farm_alice_01',
    });
    const roomB = await clientB.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'FarmerBob',
      playerKey: 'farm_bob_02',
    });
    await completeTestProfile(roomA, 'FarmerAlice');
    await completeTestProfile(roomB, 'FarmerBob');

    assert.equal(roomA.roomId, 'main_public_world');
    assert.equal(roomB.roomId, 'main_public_world');

    const aliceBlocks = new Map<string, BlockType>();
    const bobBlocks = new Map<string, BlockType>();
    const aliceInvs: { inv: ({ id: string; count: number; durability?: number } | null)[]; reason?: string }[] = [];
    const aliceRejects: BlockRejectBroadcast[] = [];
    const bobErrors: string[] = [];

    const recordBlocks = (target: Map<string, BlockType>, list: BlockDelta[]) => {
      for (const b of list) {
        target.set(`${b.x},${b.y},${b.z}`, b.type);
      }
    };

    let alicePickups = 0;
    let bobPickups = 0;
    let aliceWelcome: WelcomePayload | null = null;
    roomA.onMessage('welcome', (w: WelcomePayload) => {
      aliceWelcome = w;
    });
    roomA.onMessage('chunk_mods', (m: ChunkModsBroadcast) => recordBlocks(aliceBlocks, m.blocks));
    roomB.onMessage('chunk_mods', (m: ChunkModsBroadcast) => recordBlocks(bobBlocks, m.blocks));
    roomA.onMessage('block_batch', (m: BlockBatchBroadcast) => recordBlocks(aliceBlocks, m.changes));
    roomB.onMessage('block_batch', (m: BlockBatchBroadcast) => recordBlocks(bobBlocks, m.changes));
    roomA.onMessage('block_ack', (m: { changes?: BlockDelta[] }) => {
      if (Array.isArray(m.changes)) recordBlocks(aliceBlocks, m.changes);
    });
    roomB.onMessage('block_ack', (m: { changes?: BlockDelta[] }) => {
      if (Array.isArray(m.changes)) recordBlocks(bobBlocks, m.changes);
    });
    roomA.onMessage('item_pickup', () => {
      alicePickups++;
    });
    roomB.onMessage('item_pickup', () => {
      bobPickups++;
    });
    roomA.onMessage('block_reject', (r: BlockRejectBroadcast) => aliceRejects.push(r));
    roomB.onMessage('error_notice', (e: { message: string }) => bobErrors.push(e.message));
    roomA.onMessage('inventory_sync', (m: { inventoryJson: string; reason?: string }) => {
      aliceInvs.push({ inv: JSON.parse(m.inventoryJson), reason: m.reason });
    });

    roomA.send('request_welcome');
    await waitForCondition(() => aliceWelcome !== null, 2000, 'Alice receives welcome');

    // Move Alice & Bob to clean farm spot at (80, 41, 80)
    const fx = 80;
    const fy = 40;
    const fz = 80;

    // Seed Alice inventory with hoes, seeds, dirt, water, stone, furnace, coal
    const seedInv: ({ id: string; count: number; durability?: number; maxDurability?: number } | null)[] = new Array(
      36
    ).fill(null);
    seedInv[0] = { id: 'wooden_hoe', count: 1, durability: 60, maxDurability: 60 };
    seedInv[1] = { id: 'wooden_hoe', count: 1, durability: 1, maxDurability: 60 };
    seedInv[2] = { id: 'wheat_seeds', count: 5 };
    seedInv[3] = { id: 'carrot', count: 4 };
    seedInv[4] = { id: 'potato', count: 4 };
    seedInv[5] = { id: 'dirt', count: 16 };
    seedInv[6] = { id: 'water', count: 2 };
    seedInv[7] = { id: 'stone', count: 4 };

    roomA.send('save_player_state', {
      clientInvSeq: 1,
      inventoryJson: JSON.stringify(seedInv),
    });
    roomA.send('move', { x: fx, y: fy + 2, z: fz, yaw: 0, pitch: 0, isMoving: false, heldItem: 'wooden_hoe' });
    roomB.send('move', { x: fx + 1, y: fy + 2, z: fz, yaw: 0, pitch: 0, isMoving: false, heldItem: 'dirt' });
    await delay(150);

    // Wait for spawn & clear 6x2 farm pad (28 blocks total <= 32 maxNormalBatchSize & 35 blocks/s limit)
    const prepBatch: BlockDelta[] = [];
    for (let x = fx; x <= fx + 5; x++) {
      for (let z = fz; z <= fz + 1; z++) {
        let baseType = BlockType.DIRT;
        if (x === fx + 4 && z === fz) baseType = BlockType.WATER;
        if (x === fx + 5 && z === fz + 1) baseType = BlockType.STONE; // non-tillable block
        prepBatch.push({ x, y: fy, z, type: baseType });
        prepBatch.push({ x, y: fy + 1, z, type: BlockType.AIR });
      }
    }
    for (let x = fx; x <= fx + 3; x++) {
      prepBatch.push({ x, y: fy + 2, z: fz, type: BlockType.AIR });
    }
    roomA.send('block_batch', { changes: prepBatch, source: 'build' });
    await waitForCondition(
      () => bobBlocks.get(`${fx},${fy},${fz}`) === BlockType.DIRT,
      3000,
      'Bob receives prepared dirt farm pad'
    );
    // Refresh per-second block rate limit window before running follow-up edits
    await delay(1050);

    // Spoof check: normal player cannot place WHEAT_7 or FARMLAND_WET via raw block_update
    aliceRejects.length = 0;
    roomA.send('block_update', { x: fx, y: fy + 1, z: fz, type: BlockType.WHEAT_7 });
    roomA.send('block_update', { x: fx, y: fy, z: fz, type: BlockType.FARMLAND_WET });
    await waitForCondition(() => aliceRejects.length >= 2, 2000, 'Spoofed direct farmland/crop placement rejected');

    // Invalid till target (STONE) must be rejected
    roomA.send('farm_till', { x: fx + 5, y: fy, z: fz + 1, slotIndex: 0, clientInvSeq: 1 });
    await delay(100);
    assert.equal(bobBlocks.get(`${fx + 5},${fy},${fz + 1}`), BlockType.STONE, 'Stone must not be tilled');

    // Valid till on DIRT with wooden_hoe (near water -> FARMLAND_WET), durability 60 -> 59
    aliceInvs.length = 0;
    roomA.send('farm_till', { x: fx, y: fy, z: fz, slotIndex: 0, clientInvSeq: 1 });
    roomA.send('farm_till', { x: fx + 1, y: fy, z: fz, slotIndex: 0, clientInvSeq: 1 });
    // Till (fx+2, fy, fz) with 1-durability hoe -> breaks at 0!
    roomA.send('farm_till', { x: fx + 2, y: fy, z: fz, slotIndex: 1, clientInvSeq: 1 });
    roomA.send('farm_till', { x: fx + 3, y: fy, z: fz, slotIndex: 0, clientInvSeq: 1 });

    await waitForCondition(
      () =>
        bobBlocks.get(`${fx},${fy},${fz}`) === BlockType.FARMLAND_WET &&
        bobBlocks.get(`${fx + 1},${fy},${fz}`) === BlockType.FARMLAND_WET &&
        bobBlocks.get(`${fx + 2},${fy},${fz}`) === BlockType.FARMLAND_WET &&
        bobBlocks.get(`${fx + 3},${fy},${fz}`) === BlockType.FARMLAND_WET,
      3000,
      'Bob sees all 4 tilled farmland blocks'
    );
    const latestInvAfterTill = aliceInvs[aliceInvs.length - 1]?.inv;
    assert.ok(latestInvAfterTill, 'Alice receives inventory_sync after tilling');
    assert.equal(latestInvAfterTill[0]?.durability, 57, 'Hoe durability should decrement by 3 uses (60 -> 57)');
    assert.equal(latestInvAfterTill[1], null, '1-durability hoe must break cleanly to null when reaching 0');
    console.log('   ✓ Multiplayer tilling, invalid block prevention, hydration & hoe durability sync verified.');

    // Planting onto plain DIRT fails; planting onto farmland succeeds for wheat_seeds, carrot, potato
    roomA.send('farm_plant', {
      x: fx + 5,
      y: fy + 1,
      z: fz,
      slotIndex: 2,
      seedItem: 'wheat_seeds',
      clientInvSeq: 1,
    });
    await delay(100);
    assert.notEqual(bobBlocks.get(`${fx + 5},${fy + 1},${fz}`), BlockType.WHEAT_0, 'Cannot plant on untilled dirt');

    aliceInvs.length = 0;
    roomA.send('farm_plant', { x: fx, y: fy + 1, z: fz, slotIndex: 2, seedItem: 'wheat_seeds', clientInvSeq: 1 });
    roomA.send('farm_plant', { x: fx + 1, y: fy + 1, z: fz, slotIndex: 3, seedItem: 'carrot', clientInvSeq: 1 });
    roomA.send('farm_plant', { x: fx + 2, y: fy + 1, z: fz, slotIndex: 4, seedItem: 'potato', clientInvSeq: 1 });

    await waitForCondition(
      () =>
        bobBlocks.get(`${fx},${fy + 1},${fz}`) === BlockType.WHEAT_0 &&
        bobBlocks.get(`${fx + 1},${fy + 1},${fz}`) === BlockType.CARROTS_0 &&
        bobBlocks.get(`${fx + 2},${fy + 1},${fz}`) === BlockType.POTATOES_0,
      3000,
      'Bob sees planted wheat, carrot, and potato crops'
    );
    const invAfterPlant = aliceInvs[aliceInvs.length - 1]?.inv;
    assert.equal(invAfterPlant?.[2]?.count, 4);
    assert.equal(invAfterPlant?.[3]?.count, 3);
    assert.equal(invAfterPlant?.[4]?.count, 3);
    console.log('   ✓ Multiplayer planting (wheat seeds, carrots, potatoes) & seed consumption verified.');

    // Placing a solid block onto unplanted (fx+3, fy, fz) reverts farmland -> DIRT across players
    roomA.send('block_update', { x: fx + 3, y: fy + 1, z: fz, type: BlockType.STONE });
    await waitForCondition(
      () => bobBlocks.get(`${fx + 3},${fy},${fz}`) === BlockType.DIRT,
      3000,
      'Solid block above farmland reverts farmland to DIRT for all players'
    );

    // Wait live server farming tick (~11s) to verify consistent real-time server crop growth on both clients!
    console.log('   ... Waiting ~11s for live server 10s crop growth stage tick across both clients ...');
    await waitForCondition(
      () =>
        bobBlocks.get(`${fx},${fy + 1},${fz}`) === BlockType.WHEAT_1 &&
        aliceBlocks.get(`${fx},${fy + 1},${fz}`) === BlockType.WHEAT_1 &&
        bobBlocks.get(`${fx + 1},${fy + 1},${fz}`) === BlockType.CARROTS_1 &&
        bobBlocks.get(`${fx + 2},${fy + 1},${fz}`) === BlockType.POTATOES_1,
      14000,
      'Both clients receive identical live crop growth stages (stage 0 -> stage 1)'
    );
    console.log('   ✓ Live server crop growth synchronized identically across connected clients.');

    // Trample empty spot vs crop spot: plant extra seed at (fx, fy, fz+1) and trample it
    roomA.send('farm_till', { x: fx, y: fy, z: fz + 1, slotIndex: 0, clientInvSeq: 1 });
    await waitForCondition(() => bobBlocks.get(`${fx},${fy},${fz + 1}`) === BlockType.FARMLAND_WET, 2000, 'Till extra');
    roomA.send('farm_plant', { x: fx, y: fy + 1, z: fz + 1, slotIndex: 2, seedItem: 'wheat_seeds', clientInvSeq: 1 });
    await waitForCondition(() => bobBlocks.get(`${fx},${fy + 1},${fz + 1}`) === BlockType.WHEAT_0, 2000, 'Plant extra');

    // Step Alice to (fx - 2.6, fy + 2, fz + 1): within 3.8m trample range, outside 2.2m pickup magnet
    // Step Bob to (fx - 4, fy + 2, fz): within 12m reach, outside 2.2m pickup magnet
    roomA.send('move', { x: fx - 2.6, y: fy + 2, z: fz + 1, yaw: 0, pitch: 0, isMoving: false, heldItem: 'wooden_hoe' });
    roomB.send('move', { x: fx - 4, y: fy + 2, z: fz, yaw: 0, pitch: 0, isMoving: false, heldItem: 'dirt' });
    await delay(100);

    const dropEventsBeforeTrample = roomB.state.itemDrops.size + alicePickups + bobPickups;
    roomA.send('farm_trample', { x: fx, y: fy, z: fz + 1 });
    await waitForCondition(
      () =>
        bobBlocks.get(`${fx},${fy},${fz + 1}`) === BlockType.DIRT &&
        bobBlocks.get(`${fx},${fy + 1},${fz + 1}`) === BlockType.AIR &&
        roomB.state.itemDrops.size + alicePickups + bobPickups === dropEventsBeforeTrample + 1,
      3000,
      'Trampling reverts farmland to dirt, removes crop, and spawns single synced drop'
    );

    // Move Alice back to (fx - 4, fy + 2, fz + 1) so neither player picks up concurrent harvest drops
    roomA.send('move', { x: fx - 4, y: fy + 2, z: fz + 1, yaw: 0, pitch: 0, isMoving: false, heldItem: 'wooden_hoe' });
    await delay(100);

    // Concurrent duplicate-harvest prevention: Player A & Player B harvest WHEAT_1 at exact same time
    const dropEventsBeforeHarvest = roomB.state.itemDrops.size + alicePickups + bobPickups;
    roomA.send('farm_harvest', { x: fx, y: fy + 1, z: fz });
    roomB.send('farm_harvest', { x: fx, y: fy + 1, z: fz });
    await waitForCondition(
      () =>
        bobBlocks.get(`${fx},${fy + 1},${fz}`) === BlockType.AIR &&
        aliceBlocks.get(`${fx},${fy + 1},${fz}`) === BlockType.AIR,
      3000,
      'Both clients see harvested wheat disappear'
    );
    await delay(150);
    assert.equal(
      roomB.state.itemDrops.size + alicePickups + bobPickups,
      dropEventsBeforeHarvest + 1,
      'Simultaneous harvest of immature wheat MUST produce exactly 1 seed drop (zero duplicates)'
    );

    // Verify reconnect sync while server is still running (Bob leaves & rejoins)
    await roomB.leave();
    await delay(100);
    const bobRejoined = await clientB.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'FarmerBob',
      playerKey: 'farm_bob_02',
    });
    const bobRejoinMods = new Map<string, BlockType>();
    bobRejoined.onMessage('chunk_mods', (m: ChunkModsBroadcast) => recordBlocks(bobRejoinMods, m.blocks));
    bobRejoined.send('request_chunk_mods', { chunks: [{ cx: Math.floor(fx / 16), cz: Math.floor(fz / 16) }] });
    await waitForCondition(
      () => bobRejoinMods.has(`${fx + 1},${fy + 1},${fz}`),
      3000,
      'Rejoined Bob receives persisted farming chunk_mods'
    );
    assert.equal(bobRejoinMods.get(`${fx + 1},${fy},${fz}`), BlockType.FARMLAND_WET);
    assert.equal(bobRejoinMods.get(`${fx + 1},${fy + 1},${fz}`), BlockType.CARROTS_1);
    assert.equal(bobRejoinMods.get(`${fx + 2},${fy + 1},${fz}`), BlockType.POTATOES_1);
    assert.equal(bobRejoinMods.get(`${fx},${fy + 1},${fz}`), BlockType.AIR, 'Harvested wheat must NOT reappear');
    console.log('   ✓ Harvest, concurrent anti-duplication, trampling, and live reconnect sync verified.');

    // Full server shutdown + restart persistence check!
    await roomA.leave();
    await bobRejoined.leave();
    await server.shutdown();

    server = await startMultiplayerServer(TEST_PORT);
    const restartClient = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const restartRoom = await restartClient.joinOrCreate<GlobalWorldState>('global_world', {
      nickname: 'FarmerRestartCheck',
      playerKey: 'farm_restart_03',
    });
    const restartMods = new Map<string, BlockType>();
    restartRoom.onMessage('chunk_mods', (m: ChunkModsBroadcast) => recordBlocks(restartMods, m.blocks));
    restartRoom.send('request_chunk_mods', { chunks: [{ cx: Math.floor(fx / 16), cz: Math.floor(fz / 16) }] });
    await waitForCondition(
      () => restartMods.has(`${fx + 1},${fy + 1},${fz}`),
      3000,
      'Client receives farming state after full server restart'
    );
    assert.equal(restartMods.get(`${fx},${fy},${fz}`), BlockType.FARMLAND_WET, 'Farmland must survive server restart');
    assert.equal(restartMods.get(`${fx},${fy + 1},${fz}`), BlockType.AIR, 'Harvested crop must stay gone after restart');
    assert.equal(
      restartMods.get(`${fx + 1},${fy + 1},${fz}`),
      BlockType.CARROTS_1,
      'Carrot growth stage 1 must survive server restart'
    );
    assert.equal(
      restartMods.get(`${fx + 2},${fy + 1},${fz}`),
      BlockType.POTATOES_1,
      'Potato growth stage 1 must survive server restart'
    );
    assert.equal(
      restartMods.get(`${fx + 3},${fy},${fz}`),
      BlockType.DIRT,
      'Reverted dirt must remain dirt after server restart'
    );
    await restartRoom.leave();
    console.log('   ✓ Full server restart farming & crop persistence verified.');
  } finally {
    try {
      await server.shutdown();
    } catch {
      // Ignore already shut down
    }
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  await runUnitTests();
  await runMultiplayerAndPersistenceTests();
  console.log('\nALL FARMING UNIT, MULTIPLAYER SYNC, AND PERSISTENCE TESTS PASSED.');
}

main().catch((err) => {
  console.error('Farming test failed:', err);
  process.exit(1);
});
