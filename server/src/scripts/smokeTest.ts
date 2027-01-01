/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { Client } from '@colyseus/sdk';
import { completeTestProfile } from './testProfileHelper.js';
import { type BlockDelta, BlockType, DEFAULT_GLOBAL_SPAWN, type GameMode, type PlayerRole } from '../types/world.js';

interface WelcomePayload {
  sessionId: string;
  roomId: string;
  worldSeed: number;
  timeOfDay: number;
  weather?: string;
  role: PlayerRole;
  gameMode: GameMode;
  isFlying: boolean;
  spawn: { x: number; y: number; z: number; yaw: number; pitch: number };
  health: number;
  hunger: number;
  oxygen?: number;
  armor?: number;
  level?: number;
  experience?: number;
  kills?: number;
  deaths?: number;
  isDead?: boolean;
  spawnProtectionMs?: number;
  ackedClientInvSeq?: number;
  inventoryJson: string | null;
  waypointsJson?: string | null;
  advancementsJson?: string | null;
  modifiedBlockCount: number;
}

interface ErrorNoticePayload {
  message: string;
}

interface BlockBatchBroadcast {
  changes: BlockDelta[];
  source?: string;
  actorSessionId?: string;
  seq: number;
}

interface BlockAckBroadcast {
  seq: number;
  changes: BlockDelta[];
}

interface BlockRejectCoord {
  x: number;
  y: number;
  z: number;
}

interface BlockRejectBroadcast {
  reason?: string;
  changes?: BlockRejectCoord[];
}

interface ChunkModsBroadcast {
  blocks: BlockDelta[];
}

interface TntPrimedBroadcast {
  x: number;
  y: number;
  z: number;
  fuseMs: number;
  actorSessionId: string;
}

interface TntExplodeBroadcast {
  x: number;
  y: number;
  z: number;
  radius: number;
  explosionId: number;
}

interface ChatBroadcast {
  id: number;
  senderName: string;
  role: PlayerRole | 'system';
  message: string;
  createdAt: number;
  isSystem?: boolean;
}

interface SmokePvpHit {
  attackerSessionId: string;
  targetSessionId: string;
  damage: number;
  newHealth: number;
  weaponId: string;
  isCrit: boolean;
  blocked?: boolean;
}

interface SmokePvpDeath {
  victimSessionId: string;
  killerSessionId: string | null;
  killerKills: number;
  victimDeaths: number;
  weaponName: string;
}

interface SmokePvpRespawn {
  sessionId: string;
  health: number;
  spawnProtectionMs: number;
}

interface SmokeContainerState {
  x: number;
  y: number;
  z: number;
  kind: 'chest' | 'furnace';
  slots: ({ id: string; count: number } | null)[];
  burnTime?: number;
  cookTime?: number;
}

interface SmokeMobState {
  id: string;
  type: string;
  x: number;
  y: number;
  z: number;
  health: number;
  maxHealth: number;
}

interface SmokeVehicleState {
  id: string;
  type: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  driverSessionId: string;
}

interface SmokePlayerState {
  sessionId: string;
  playerKey: string;
  nickname: string;
  role: string;
  gameMode: string;
  x: number;
  y: number;
  z: number;
  isFlying: boolean;
  isSprinting?: boolean;
  isBlocking?: boolean;
  isSwimming?: boolean;
  armor?: number;
  health: number;
  kills: number;
  deaths: number;
  isDead: boolean;
  isSpawnProtected: boolean;
}

interface SmokeItemDropState {
  id: string;
  itemId: string;
  x: number;
  y: number;
  z: number;
}

interface SmokeWorldState {
  players: Map<string, SmokePlayerState>;
  mobs: Map<string, SmokeMobState>;
  projectiles: Map<string, unknown>;
  itemDrops: Map<string, SmokeItemDropState>;
  vehicles: Map<string, SmokeVehicleState>;
  weather: string;
  onlineCount: number;
  chatMessages: Iterable<ChatBroadcast>;
}

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'minereal-smoke-'));
const TEMP_DB = path.join(TEMP_DIR, 'smoke.sqlite');
const TEMP_TURSO_DB = path.join(TEMP_DIR, 'turso-compat.sqlite');
const TEST_PORT = 2599;
const TURSO_TEST_PORT = 2600;
const TEST_ADMIN_PASSCODE = 'SmokeTestAdminSecret!99';

// Set environment overrides BEFORE importing config/index
process.env.PORT = String(TEST_PORT);
process.env.HOST = '127.0.0.1';
process.env.DB_PATH = TEMP_DB;
process.env.TURSO_DATABASE_URL = '';
process.env.ADMIN_PASSCODE = TEST_ADMIN_PASSCODE;
process.env.WORLD_SEED = '42817';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(): Promise<void> {
  const { startMultiplayerServer } = await import('../index.js');

  console.log('1) Booting standalone Colyseus + SQLite server...');
  let server = await startMultiplayerServer(TEST_PORT);

  const clientA = new Client(`http://127.0.0.1:${TEST_PORT}`);
  const clientB = new Client(`http://127.0.0.1:${TEST_PORT}`);

  try {
    // Verify /health and /api/world/info endpoints
    const healthRes = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.worldId, 'main_public_world');
    assert.equal(healthJson.storageMode, 'sqlite');

    const infoRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/world/info`);
    assert.equal(infoRes.status, 200);
    const infoJson = (await infoRes.json()) as Record<string, unknown>;
    assert.equal(infoJson.roomId, 'main_public_world');
    assert.equal(infoJson.storageMode, 'sqlite');

    // Join player A (normal survival player) and player B (admin)
    const roomA = await clientA.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'Alice',
      playerKey: 'smoke_alice_001',
    });
    const roomB = await clientB.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'AdminBob',
      playerKey: 'smoke_admin_001',
      adminPasscode: TEST_ADMIN_PASSCODE,
    });
    await completeTestProfile(roomA, 'Alice');
    await completeTestProfile(roomB, 'AdminBob', true);

    assert.equal(roomA.roomId, 'main_public_world');
    assert.equal(roomB.roomId, 'main_public_world');
    console.log('   ✓ Both clients joined the ONE shared global world (main_public_world).');

    // Verify private/second room creation is blocked
    let secondRoomRejected = false;
    try {
      await clientA.create('global_world', { nickname: 'Rogue', playerKey: 'rogue_key_001' });
    } catch {
      secondRoomRejected = true;
    }
    assert.equal(secondRoomRejected, true, 'Creating a separate room must be rejected.');
    console.log('   ✓ Creating a separate/private room is blocked.');

    let aliceWelcome: WelcomePayload | null = null;
    let aliceErrors: string[] = [];
    let bobReceivedBatches: BlockBatchBroadcast[] = [];
    let aliceReceivedBatches: BlockBatchBroadcast[] = [];
    let aliceAcks: BlockAckBroadcast[] = [];
    let bobAcks: BlockAckBroadcast[] = [];
    let aliceRejects: BlockRejectBroadcast[] = [];
    let aliceTntPrimed: TntPrimedBroadcast[] = [];
    let aliceTntExplosions: TntExplodeBroadcast[] = [];
    let aliceReceivedChats: ChatBroadcast[] = [];
    let bobReceivedChats: ChatBroadcast[] = [];

    roomA.onMessage('welcome', (msg: WelcomePayload) => {
      aliceWelcome = msg;
    });
    roomA.onMessage('error_notice', (msg: ErrorNoticePayload) => {
      aliceErrors.push(msg.message);
    });
    roomA.onMessage('chat_message', (msg: ChatBroadcast) => {
      aliceReceivedChats.push(msg);
    });
    roomB.onMessage('chat_message', (msg: ChatBroadcast) => {
      bobReceivedChats.push(msg);
    });
    roomA.onMessage('block_batch', (msg: BlockBatchBroadcast) => {
      aliceReceivedBatches.push(msg);
    });
    roomB.onMessage('block_batch', (msg: BlockBatchBroadcast) => {
      bobReceivedBatches.push(msg);
    });
    roomA.onMessage('block_ack', (msg: BlockAckBroadcast) => {
      aliceAcks.push(msg);
    });
    roomB.onMessage('block_ack', (msg: BlockAckBroadcast) => {
      bobAcks.push(msg);
    });
    roomA.onMessage('block_reject', (msg: BlockRejectBroadcast) => {
      aliceRejects.push(msg);
    });
    roomA.onMessage('tnt_primed', (msg: TntPrimedBroadcast) => {
      aliceTntPrimed.push(msg);
    });
    roomA.onMessage('tnt_explode', (msg: TntExplodeBroadcast) => {
      aliceTntExplosions.push(msg);
    });

    roomA.send('request_welcome');
    await delay(150);
    const resolvedWelcome = aliceWelcome as WelcomePayload | null;
    assert.ok(resolvedWelcome, 'Expected welcome payload for Alice');
    assert.equal(resolvedWelcome.gameMode, 'survival');
    assert.equal(resolvedWelcome.role, 'player');
    assert.equal(roomA.state.players.size, 2);
    console.log('   ✓ Default mode is Survival and online player list tracks both players.');

    // Normal player movement sync + forced non-flying check
    roomA.send('move', {
      x: 5,
      y: 42,
      z: 6,
      yaw: 1.2,
      pitch: 0.1,
      isMoving: true,
      isFlying: true, // Should be forced false for non-admin
    });
    await delay(120);
    const aliceState = roomB.state.players.get(roomA.sessionId);
    assert.ok(aliceState);
    assert.equal(Math.round(aliceState.x), 5);
    assert.equal(aliceState.isFlying, false);
    console.log('   ✓ Movement synchronized and Creative flight denied for normal player.');

    // Normal player attempts admin_mode -> must be rejected
    roomA.send('admin_mode', { gameMode: 'creative', isFlying: true });
    await delay(100);
    assert.ok(aliceErrors.some((e: string) => e.toLowerCase().includes('admin')));
    console.log('   ✓ Normal player blocked from switching to Creative mode.');

    // 1) Normal player single-block place & break within reach -> synced to Bob & ACKed to Alice
    roomA.send('block_update', {
      x: 6,
      y: 42,
      z: 6,
      type: BlockType.OAK_PLANKS,
    });
    await delay(120);
    assert.ok(
      bobReceivedBatches.some((batch: BlockBatchBroadcast) =>
        (batch.changes || []).some(
          (b: BlockDelta) => b.x === 6 && b.y === 42 && b.z === 6 && b.type === BlockType.OAK_PLANKS
        )
      ),
      'Bob should receive Alice block placement'
    );
    assert.ok(
      aliceAcks.some(
        (ack: BlockAckBroadcast) =>
          typeof ack.seq === 'number' &&
          (ack.changes || []).some(
            (b: BlockDelta) => b.x === 6 && b.y === 42 && b.z === 6 && b.type === BlockType.OAK_PLANKS
          )
      ),
      'Alice should receive block_ack with seq'
    );

    // Bob breaks a block next to Alice's build -> Alice receives AIR break
    roomB.send('block_update', {
      x: 7,
      y: 42,
      z: 6,
      type: BlockType.AIR,
    });
    await delay(120);
    assert.ok(
      aliceReceivedBatches.some((batch: BlockBatchBroadcast) =>
        (batch.changes || []).some(
          (b: BlockDelta) => b.x === 7 && b.y === 42 && b.z === 6 && b.type === BlockType.AIR
        )
      ),
      'Alice should receive Bob single-block break'
    );
    console.log('   ✓ Single-block place & break synchronized with ACK/seq.');

    // 2) Vein Miner batched break sync
    bobReceivedBatches = [];
    const veinChanges: BlockDelta[] = [
      { x: 4, y: 42, z: 6, type: BlockType.AIR },
      { x: 4, y: 43, z: 6, type: BlockType.AIR },
      { x: 3, y: 43, z: 6, type: BlockType.AIR },
    ];
    roomA.send('block_batch', { changes: veinChanges, source: 'vein' });
    await delay(120);
    assert.ok(
      bobReceivedBatches.some(
        (batch: BlockBatchBroadcast) =>
          batch.source === 'vein' &&
          (batch.changes || []).length === 3 &&
          batch.changes.some((b: BlockDelta) => b.x === 3 && b.y === 43 && b.z === 6 && b.type === BlockType.AIR)
      ),
      'Bob should receive Alice Vein Miner batch'
    );
    console.log('   ✓ Vein Miner batched break synchronized.');

    // 3) Fluid & gravity batch validation/sync
    bobReceivedBatches = [];
    roomA.send('block_batch', {
      changes: [
        { x: 6, y: 41, z: 7, type: BlockType.WATER },
        { x: 6, y: 41, z: 8, type: BlockType.COBBLESTONE },
      ],
      source: 'fluid',
    });
    roomA.send('block_batch', {
      changes: [
        { x: 5, y: 43, z: 5, type: BlockType.AIR },
        { x: 5, y: 41, z: 5, type: BlockType.SAND },
      ],
      source: 'gravity',
    });
    await delay(120);
    assert.ok(
      bobReceivedBatches.some(
        (b: BlockBatchBroadcast) =>
          b.source === 'fluid' && b.changes.some((c: BlockDelta) => c.type === BlockType.WATER)
      )
    );
    assert.ok(
      bobReceivedBatches.some(
        (b: BlockBatchBroadcast) =>
          b.source === 'gravity' && b.changes.some((c: BlockDelta) => c.type === BlockType.SAND)
      )
    );
    console.log('   ✓ Fluid and falling-block batches synchronized.');

    // 4) Validation checks: reach limit, y=0 bedrock, deterministic y<=4 bedrock, and non-admin worldedit rejection
    aliceRejects = [];
    // Out of reach
    roomA.send('block_update', { x: 80, y: 42, z: 80, type: BlockType.STONE });
    // y === 0 bedrock floor
    roomA.send('block_update', { x: 5, y: 0, z: 6, type: BlockType.AIR });
    // Find deterministic bedrock coordinate at y=2 near Alice (move Alice down near y=4)
    let bedrockX = 5;
    const bedrockY = 2;
    const bedrockZ = 6;
    for (let x = 0; x < 32; x++) {
      const hash = Math.abs(Math.sin(x * 12.9898 + bedrockY * 78.233 + bedrockZ * 37.719 + 42817 * 0.01));
      if (hash > bedrockY * 0.21) {
        bedrockX = x;
        break;
      }
    }
    roomA.send('move', {
      x: bedrockX,
      y: 4,
      z: bedrockZ,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isFlying: false,
    });
    await delay(60);
    roomA.send('block_update', { x: bedrockX, y: bedrockY, z: bedrockZ, type: BlockType.AIR });
    // Normal player attempting source: 'worldedit' batch
    roomA.send('block_batch', {
      changes: [{ x: bedrockX, y: 6, z: bedrockZ, type: BlockType.DIAMOND_BLOCK }],
      source: 'worldedit',
    });
    await delay(150);
    assert.ok(
      aliceRejects.some((r: BlockRejectBroadcast) => (r.changes || []).some((c: BlockRejectCoord) => c.x === 80 && c.z === 80)),
      'Out-of-reach edit must trigger block_reject'
    );
    assert.ok(
      aliceRejects.some((r: BlockRejectBroadcast) => (r.changes || []).some((c: BlockRejectCoord) => c.y === 0)),
      'y=0 floor edit must trigger block_reject'
    );
    assert.ok(
      aliceRejects.some((r: BlockRejectBroadcast) =>
        (r.changes || []).some((c: BlockRejectCoord) => c.x === bedrockX && c.y === bedrockY && c.z === bedrockZ)
      ),
      'Deterministic y<=4 bedrock edit must trigger block_reject'
    );
    assert.ok(
      aliceRejects.some((r: BlockRejectBroadcast) => String(r.reason || '').toLowerCase().includes('worldedit')),
      'Non-admin WorldEdit batch must trigger block_reject'
    );
    console.log('   ✓ Server validation enforced reach, y<=4 bedrock protection, and admin-only WorldEdit.');

    // 5) TNT restriction inside spawn protection (< 24 blocks)
    aliceErrors = [];
    roomA.send('move', {
      x: DEFAULT_GLOBAL_SPAWN.x + 5,
      y: DEFAULT_GLOBAL_SPAWN.y,
      z: DEFAULT_GLOBAL_SPAWN.z + 6,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isFlying: false,
    });
    await delay(60);
    roomA.send('tnt_ignite', {
      x: DEFAULT_GLOBAL_SPAWN.x + 6,
      y: DEFAULT_GLOBAL_SPAWN.y,
      z: DEFAULT_GLOBAL_SPAWN.z + 7,
    });
    await delay(100);
    assert.ok(aliceErrors.some((e: string) => e.toLowerCase().includes('tnt')));
    console.log('   ✓ TNT blocked inside spawn protection radius.');

    // 6) Controlled TNT outside spawn protection near y=6 (verifies tnt_primed, tnt_explode, crater sync, and y<=4 protection)
    roomA.send('move', { x: 31, y: 6, z: 30, yaw: 0, pitch: 0, isMoving: false, isFlying: false });
    await delay(60);
    aliceReceivedBatches = [];
    aliceTntPrimed = [];
    aliceTntExplosions = [];
    roomA.send('tnt_ignite', { x: 30, y: 6, z: 30 });
    await delay(120);
    assert.ok(
      aliceTntPrimed.some((t: TntPrimedBroadcast) => t.x === 30 && t.y === 6 && t.z === 30),
      'tnt_primed should broadcast'
    );
    assert.ok(
      aliceReceivedBatches.some(
        (b: BlockBatchBroadcast) =>
          b.source === 'tnt' &&
          (b.changes || []).some((c: BlockDelta) => c.x === 30 && c.y === 6 && c.z === 30 && c.type === BlockType.AIR)
      ),
      'Ignited TNT block should immediately clear to AIR across clients'
    );

    // Wait for server 2500ms fuse detonation
    await delay(2650);
    assert.ok(
      aliceTntExplosions.some((e: TntExplodeBroadcast) => e.x === 30 && e.y === 6 && e.z === 30),
      'tnt_explode should broadcast after fuse'
    );
    const tntCraterBatch = aliceReceivedBatches.find(
      (b: BlockBatchBroadcast) => b.source === 'tnt' && (b.changes || []).length > 10
    );
    assert.ok(tntCraterBatch, 'Controlled TNT crater block_batch should broadcast');
    assert.ok(
      tntCraterBatch.changes.every((c: BlockDelta) => c.y > 4),
      'TNT crater must strictly protect bedrock layer (y <= 4)'
    );
    console.log('   ✓ Controlled TNT primed, exploded, synced crater, and protected y<=4 bedrock.');

    // 7) Admin enables Creative flight, runs large batched WorldEdit (125 blocks) + worldedit command
    roomB.send('admin_mode', { gameMode: 'creative', isFlying: true });
    aliceReceivedBatches = [];
    const largeEdit: BlockDelta[] = [];
    for (let x = 25; x < 30; x++) {
      for (let y = 40; y < 45; y++) {
        for (let z = 25; z < 30; z++) {
          largeEdit.push({ x, y, z, type: BlockType.QUARTZ_BLOCK });
        }
      }
    }
    assert.equal(largeEdit.length, 125);
    roomB.send('block_batch', { changes: largeEdit, source: 'worldedit' });
    roomB.send('worldedit', {
      action: 'fill',
      pos1: { x: 20, y: 40, z: 20 },
      pos2: { x: 21, y: 41, z: 21 },
      blockType: BlockType.STONE_BRICKS,
    });
    await delay(180);
    const bobState = roomA.state.players.get(roomB.sessionId);
    assert.ok(bobState);
    assert.equal(bobState.gameMode, 'creative');
    assert.equal(bobState.isFlying, true);
    const receivedWorldEditCount = aliceReceivedBatches
      .filter((b: BlockBatchBroadcast) => b.source === 'worldedit')
      .reduce((acc: number, b: BlockBatchBroadcast) => acc + (b.changes || []).length, 0);
    assert.ok(receivedWorldEditCount >= 133, `Expected >=133 WorldEdit blocks, got ${receivedWorldEditCount}`);
    console.log('   ✓ Admin enabled Creative flight and synced large batched WorldEdit.');

    // 8) Simultaneous edits at exact same coordinate (10, 42, 10) -> converge to highest seq winner
    roomA.send('move', { x: 10, y: 42, z: 10, yaw: 0, pitch: 0, isMoving: false, isFlying: false });
    await delay(60);
    aliceReceivedBatches = [];
    bobReceivedBatches = [];
    aliceAcks = [];
    bobAcks = [];

    const aliceTimeline = new Map<string, { seq: number; type: BlockType }>();
    const bobTimeline = new Map<string, { seq: number; type: BlockType }>();
    const recordWinner = (
      map: Map<string, { seq: number; type: BlockType }>,
      seq: number,
      changes: BlockDelta[]
    ) => {
      for (const c of changes || []) {
        const key = `${c.x},${c.y},${c.z}`;
        const prev = map.get(key);
        if (!prev || seq > prev.seq) {
          map.set(key, { seq, type: c.type });
        }
      }
    };

    roomA.send('block_update', { x: 10, y: 42, z: 10, type: BlockType.OAK_PLANKS });
    roomB.send('block_update', { x: 10, y: 42, z: 10, type: BlockType.COBBLESTONE });
    await delay(150);

    for (const ack of aliceAcks) recordWinner(aliceTimeline, ack.seq, ack.changes);
    for (const b of aliceReceivedBatches) recordWinner(aliceTimeline, b.seq, b.changes);
    for (const ack of bobAcks) recordWinner(bobTimeline, ack.seq, ack.changes);
    for (const b of bobReceivedBatches) recordWinner(bobTimeline, b.seq, b.changes);

    const aliceFinal = aliceTimeline.get('10,42,10');
    const bobFinal = bobTimeline.get('10,42,10');
    assert.ok(aliceFinal && bobFinal, 'Both clients must resolve simultaneous edit via seq');
    assert.equal(aliceFinal.seq, bobFinal.seq, 'Both clients must observe identical winning seq');
    assert.equal(aliceFinal.type, bobFinal.type, 'Both clients must converge to identical winning block type');
    const simultaneousWinningType = aliceFinal.type;
    console.log(`   ✓ Simultaneous edits converged on both clients (seq=${aliceFinal.seq}, type=${simultaneousWinningType}).`);

    // 9) Step 4 Global Chat, Validation (200 chars, empty, spam), Admin role & Online roster leave update
    aliceReceivedChats = [];
    bobReceivedChats = [];
    aliceErrors = [];

    // Empty / invisible spam rejection
    roomA.send('chat', { text: '   \u200B  \n  ' });
    await delay(100);
    assert.ok(aliceErrors.some((e: string) => e.toLowerCase().includes('empty')));
    assert.equal(bobReceivedChats.length, 0, 'Empty chat must not broadcast');

    // Normal player message
    roomA.send('chat', { text: 'Hello global world!' });
    await delay(100);
    const aliceMsgOnBob = bobReceivedChats.find((c: ChatBroadcast) => c.message === 'Hello global world!');
    assert.ok(aliceMsgOnBob, 'Bob should receive Alice chat message in real time');
    assert.equal(aliceMsgOnBob.role, 'player');
    assert.ok(typeof aliceMsgOnBob.createdAt === 'number' && aliceMsgOnBob.createdAt > 0);

    // Rate limit & duplicate spam block
    aliceErrors = [];
    roomA.send('chat', { text: 'Hello global world!' });
    await delay(100);
    assert.ok(
      aliceErrors.some(
        (e: string) => e.toLowerCase().includes('slow down') || e.toLowerCase().includes('duplicate')
      )
    );

    // Admin chat message & 200-char clamp verification
    const overlongText = 'A'.repeat(250);
    roomB.send('chat', { text: overlongText });
    await delay(120);
    const adminMsgOnAlice = aliceReceivedChats.find(
      (c: ChatBroadcast) => c.senderName === 'AdminBob' && !c.isSystem
    );
    assert.ok(adminMsgOnAlice, 'Alice should receive AdminBob chat message');
    assert.equal(adminMsgOnAlice.role, 'admin', 'Admin message must carry role=admin');
    assert.equal(adminMsgOnAlice.message.length, 200, 'Chat message must be capped at 200 characters');

    // Verify online player count updates when Bob leaves
    assert.equal(roomA.state.onlineCount, 2);
    await roomB.leave();
    await delay(140);
    assert.equal(roomA.state.players.size, 1);
    assert.equal(roomA.state.onlineCount, 1);
    assert.ok(
      aliceReceivedChats.some((c: ChatBroadcast) => c.isSystem && String(c.message).includes('AdminBob left')),
      'Leave notice should broadcast when player disconnects'
    );
    console.log('   ✓ Global chat, 200-char cap, empty/spam guards, admin badge role, and live roster leave verified.');

    // 9b) Server-authoritative PvP combat verification (spawn protection, self-attack block, cooldown, lethal hit, respawn)
    const clientC = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomC = await clientC.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'Charlie',
      playerKey: 'smoke_charlie_003',
    });
    await completeTestProfile(roomC, 'Charlie');
    const pvpHits: SmokePvpHit[] = [];
    const pvpDeaths: SmokePvpDeath[] = [];
    const pvpRespawns: SmokePvpRespawn[] = [];
    let charlieWelcome: WelcomePayload | null = null;

    roomC.onMessage('welcome', (w: WelcomePayload) => {
      charlieWelcome = w;
    });
    roomA.onMessage('pvp_hit', (h: SmokePvpHit) => pvpHits.push(h));
    roomA.onMessage('pvp_death', (d: SmokePvpDeath) => pvpDeaths.push(d));
    roomC.onMessage('pvp_respawn', (r: SmokePvpRespawn) => pvpRespawns.push(r));

    roomC.send('request_welcome');
    await delay(120);
    assert.ok(charlieWelcome && (charlieWelcome as WelcomePayload).spawnProtectionMs! > 0, 'Fresh join must grant spawn protection');

    // Position Alice & Charlie within 2 blocks
    roomA.send('move', {
      x: 10,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'diamond_sword',
    });
    roomC.send('move', {
      x: 11.5,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'wooden_sword',
    });
    await delay(120);

    // Self-attack must never register
    roomA.send('pvp_attack', { targetSessionId: roomA.sessionId, isCrit: true });
    await delay(80);
    assert.equal(pvpHits.length, 0, 'Self-attack must be blocked');

    // Attacking newly spawned Charlie must be blocked by spawn protection
    aliceErrors = [];
    roomA.send('pvp_attack', { targetSessionId: roomC.sessionId, isCrit: false });
    await delay(100);
    assert.ok(
      aliceErrors.some((e: string) => e.toLowerCase().includes('spawn protection')),
      'Spawn protection must reject incoming PvP attacks'
    );
    assert.equal(pvpHits.length, 0, 'Protected player must take 0 damage');

    // Charlie initiating an attack immediately ends Charlie's own spawn protection
    roomC.send('pvp_attack', { targetSessionId: roomA.sessionId, isCrit: false });
    await delay(100);
    assert.equal(pvpHits.length, 1, 'Initiating attack should land and cancel attacker spawn protection');
    assert.equal(pvpHits[0].damage, 5, 'Wooden sword base damage must be 5 server-side');

    // Alice crit hits Charlie with diamond_sword (15 dmg) and spams duplicate immediately (must be cooled down)
    pvpHits.length = 0;
    roomA.send('pvp_attack', { targetSessionId: roomC.sessionId, isCrit: true });
    roomA.send('pvp_attack', { targetSessionId: roomC.sessionId, isCrit: true });
    await delay(120);
    assert.equal(pvpHits.length, 1, 'Server attack cooldown must block duplicate rapid hits');
    assert.equal(pvpHits[0].damage, 15, 'Diamond sword crit must deal 15 server-computed damage');
    assert.equal(pvpHits[0].newHealth, 5);

    // Anti-heal guard: Charlie cannot overwrite PvP damage via save_player_state during combat lock
    roomC.send('save_player_state', { health: 20 });
    await delay(100);
    assert.equal(roomA.state.players.get(roomC.sessionId)?.health, 5, 'Cannot self-heal during combat lock');

    // Wait cooldown (>500ms) and deal lethal blow
    await delay(520);
    roomA.send('pvp_attack', { targetSessionId: roomC.sessionId, isCrit: false });
    await delay(150);
    assert.equal(pvpDeaths.length, 1, 'Lethal blow must broadcast pvp_death');
    assert.equal(pvpDeaths[0].killerSessionId, roomA.sessionId);
    assert.equal(pvpDeaths[0].victimSessionId, roomC.sessionId);
    assert.equal(pvpDeaths[0].killerKills, 1);
    assert.equal(pvpDeaths[0].victimDeaths, 1);
    assert.equal(roomA.state.players.get(roomC.sessionId)?.isDead, true);

    // Dead player cannot attack or self-revive via save_player_state
    const hitsBeforeDeadSwing = pvpHits.length;
    roomC.send('pvp_attack', { targetSessionId: roomA.sessionId, isCrit: false });
    roomC.send('save_player_state', { health: 20 });
    await delay(100);
    assert.equal(pvpHits.length, hitsBeforeDeadSwing, 'Dead player must not be able to attack');
    assert.equal(roomA.state.players.get(roomC.sessionId)?.isDead, true, 'save_player_state must not revive dead player');

    // Respawn in global world restores HP and grants spawn protection
    roomC.send('pvp_respawn');
    await delay(150);
    assert.equal(pvpRespawns.length, 1, 'pvp_respawn must broadcast');
    assert.equal(pvpRespawns[0].health, 20);
    assert.ok(pvpRespawns[0].spawnProtectionMs > 0);
    assert.equal(roomA.state.players.get(roomC.sessionId)?.isDead, false);

    await roomC.leave();
    await delay(100);
    console.log('   ✓ Server-authoritative PvP combat (protection, cooldown, crit, anti-heal, kill K/D, respawn) verified.');

    // 9c) ADMIN ZERO TIMED SPAWN PROTECTION + SHIELD BLOCKING + EXTENDED FLAGS
    const clientAdminZero = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomAdminZero = await clientAdminZero.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'AdminZero',
      playerKey: 'smoke_admin_zero_004',
      adminPasscode: TEST_ADMIN_PASSCODE,
    });
    await completeTestProfile(roomAdminZero, 'ZeroHero');
    let adminZeroWelcome: WelcomePayload | null = null;
    const adminZeroRespawns: SmokePvpRespawn[] = [];
    const adminZeroInvs: string[] = [];
    const adminZeroContainers: SmokeContainerState[] = [];
    roomAdminZero.onMessage('welcome', (w: WelcomePayload) => {
      adminZeroWelcome = w;
    });
    roomAdminZero.onMessage('pvp_respawn', (r: SmokePvpRespawn) => adminZeroRespawns.push(r));
    roomAdminZero.onMessage('inventory_sync', (m: { inventoryJson: string }) => adminZeroInvs.push(m.inventoryJson));
    roomAdminZero.onMessage('container_state', (c: SmokeContainerState) => adminZeroContainers.push(c));

    roomAdminZero.send('request_welcome');
    await delay(140);
    const resolvedAdminWelcome = adminZeroWelcome as WelcomePayload | null;
    assert.ok(resolvedAdminWelcome, 'AdminZero should receive welcome');
    assert.equal(resolvedAdminWelcome.role, 'admin');
    assert.equal(resolvedAdminWelcome.gameMode, 'survival');
    assert.equal(
      resolvedAdminWelcome.spawnProtectionMs,
      0,
      'Admin must NEVER receive timed spawn protection on join'
    );
    assert.equal(
      roomA.state.players.get(roomAdminZero.sessionId)?.isSpawnProtected,
      false,
      'Admin schema isSpawnProtected must be false immediately on join'
    );

    // Move AdminZero right next to Alice (within <1s of join!) and immediately attack
    await delay(520); // Ensure Alice's melee cooldown is clear
    roomA.send('move', {
      x: 10,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'diamond_sword',
    });
    roomAdminZero.send('move', {
      x: 11.5,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'wooden_sword',
      isSprinting: true,
      isSwimming: true,
      armor: 6,
    });
    await delay(100);
    const adminRemoteView = roomA.state.players.get(roomAdminZero.sessionId);
    assert.equal(adminRemoteView?.isSprinting, true);
    assert.equal(adminRemoteView?.isSwimming, true);
    assert.equal(adminRemoteView?.armor, 6);

    aliceErrors = [];
    pvpHits.length = 0;
    pvpDeaths.length = 0;
    roomA.send('pvp_attack', { targetSessionId: roomAdminZero.sessionId, isCrit: true });
    await delay(120);
    assert.equal(
      aliceErrors.some((e) => e.toLowerCase().includes('spawn protection')),
      false,
      'Attacking freshly joined Admin must NOT trigger spawn protection rejection'
    );
    assert.equal(pvpHits.length, 1, 'Freshly joined Admin in survival must be immediately attackable');
    assert.equal(pvpHits[0].damage, 15);
    assert.equal(pvpHits[0].newHealth, 5);

    // Shield blocking reduces incoming melee damage
    roomAdminZero.send('move', {
      x: 11.5,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'shield',
      isBlocking: true,
    });
    await delay(540);
    assert.equal(roomA.state.players.get(roomAdminZero.sessionId)?.isBlocking, true);
    pvpHits.length = 0;
    roomA.send('pvp_attack', { targetSessionId: roomAdminZero.sessionId, isCrit: false });
    await delay(120);
    assert.equal(pvpHits.length, 1);
    assert.equal(pvpHits[0].blocked, true, 'Shield block must register on hit');
    assert.equal(pvpHits[0].damage, 3, 'Blocking with shield must mitigate diamond sword 10 dmg -> 3 dmg');
    assert.equal(pvpHits[0].newHealth, 2);

    // Admin toggles mode creative -> survival -> still zero spawn protection, then dies & respawns with 0ms protection
    roomAdminZero.send('admin_mode', { gameMode: 'creative', isFlying: true });
    await delay(80);
    roomAdminZero.send('admin_mode', { gameMode: 'survival', isFlying: false });
    await delay(80);
    assert.equal(roomA.state.players.get(roomAdminZero.sessionId)?.isSpawnProtected, false);

    await delay(520);
    roomA.send('pvp_attack', { targetSessionId: roomAdminZero.sessionId, isCrit: false });
    await delay(120);
    assert.equal(pvpDeaths.length, 1, 'Lethal blow against Admin must trigger pvp_death');

    roomAdminZero.send('pvp_respawn');
    await delay(140);
    assert.equal(adminZeroRespawns.length, 1);
    assert.equal(
      adminZeroRespawns[0].spawnProtectionMs,
      0,
      'Admin pvp_respawn MUST have 0ms spawn protection'
    );
    assert.equal(
      roomA.state.players.get(roomAdminZero.sessionId)?.isSpawnProtected,
      false,
      'Admin isSpawnProtected must remain false after respawn'
    );

    // Alice moves right next to AdminZero's respawn point and immediately attacks (<1s after respawn!)
    const adminRespawnedState = roomA.state.players.get(roomAdminZero.sessionId)!;
    roomA.send('move', {
      x: adminRespawnedState.x + 1.5,
      y: adminRespawnedState.y,
      z: adminRespawnedState.z,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'diamond_sword',
    });
    await delay(540);
    pvpHits.length = 0;
    aliceErrors = [];
    roomA.send('pvp_attack', { targetSessionId: roomAdminZero.sessionId, isCrit: false });
    await delay(120);
    assert.equal(pvpHits.length, 1, 'Respawned Admin must be immediately attackable with ZERO spawn protection');
    console.log('   ✓ Admin zero timed spawn protection (join, mode toggle, respawn) & shield blocking verified.');

    // 9d) Shared Weather, Containers (Chest & Furnace), Mobs, Item Drops, Projectiles & Vehicles
    roomA.send('move', { x: 10, y: 42, z: 10, yaw: 0, pitch: 0, isMoving: false, heldItem: 'diamond_sword' });
    await delay(80);

    // Weather (admin-only)
    aliceErrors = [];
    roomA.send('admin_weather', { weather: 'rain' });
    await delay(80);
    assert.ok(aliceErrors.some((e) => e.toLowerCase().includes('admin')));
    roomAdminZero.send('admin_weather', { weather: 'rain' });
    await delay(100);
    assert.equal(roomA.state.weather, 'rain', 'Admin weather change must sync across clients');

    // Seed Alice's inventory for container + drop + pearl checks
    const aliceContainers: SmokeContainerState[] = [];
    const aliceInvs: string[] = [];
    const alicePickups: { itemId: string; count: number }[] = [];
    const aliceMobHits: { mobId: string; killed: boolean; mobType?: string }[] = [];
    const aliceTeleports: { x: number; y: number; z: number; cause?: string }[] = [];
    const aliceXpSyncs: { level: number; experience: number }[] = [];
    roomA.onMessage('container_state', (c: SmokeContainerState) => aliceContainers.push(c));
    roomA.onMessage('inventory_sync', (m: { inventoryJson: string }) => aliceInvs.push(m.inventoryJson));
    roomA.onMessage('item_pickup', (p: { itemId: string; count: number }) => alicePickups.push(p));
    roomA.onMessage('mob_hit', (h: { mobId: string; killed: boolean; mobType?: string }) => aliceMobHits.push(h));
    roomA.onMessage('player_teleport', (t: { x: number; y: number; z: number; cause?: string }) => aliceTeleports.push(t));
    roomA.onMessage('xp_sync', (x: { level: number; experience: number }) => aliceXpSyncs.push(x));

    const testInv: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    testInv[0] = { id: 'diamond_pickaxe', count: 1, durability: 1400, maxDurability: 1561 };
    testInv[1] = { id: 'oak_planks', count: 48 };
    testInv[2] = { id: 'iron_ore', count: 2 };
    testInv[3] = { id: 'coal', count: 2 };
    testInv[4] = { id: 'ender_pearl', count: 2 };
    testInv[5] = { id: 'diamond', count: 5 };
    const serializedTestInv = JSON.stringify(testInv);
    roomA.send('save_player_state', {
      health: 14,
      hunger: 17,
      oxygen: 15,
      armor: 12,
      level: 7,
      experience: 45,
      inventoryJson: serializedTestInv,
      waypointsJson: JSON.stringify([{ name: 'Base', x: 10, y: 42, z: 10 }]),
      advancementsJson: JSON.stringify(['stone_age']),
    });
    await delay(120);

    // Shared Chest sync + rejected legacy set_slots + atomic chest_deposit & chest_click
    roomAdminZero.send('move', { x: 11, y: 42, z: 11, yaw: 0, pitch: 0, isMoving: false });
    await delay(60);
    roomA.send('container_open', { x: 11, y: 42, z: 10, kind: 'chest' });
    await delay(80);
    aliceErrors = [];
    const chestSlots: (Record<string, unknown> | null)[] = new Array(27).fill(null);
    chestSlots[0] = { id: 'diamond', count: 64 };
    roomA.send('container_action', { x: 11, y: 42, z: 10, action: 'set_slots', slots: chestSlots });
    await delay(100);
    assert.ok(
      aliceErrors.some((e) => e.toLowerCase().includes('disabled')),
      'Direct client container set_slots override MUST be rejected'
    );
    roomA.send('container_action', { x: 11, y: 42, z: 10, action: 'chest_deposit', slotIndex: 5 });
    await delay(100);
    roomAdminZero.send('container_open', { x: 11, y: 42, z: 10, kind: 'chest' });
    await delay(100);
    const adminSeenChest = adminZeroContainers.filter((c) => c.x === 11 && c.y === 42 && c.z === 10).pop();
    assert.ok(adminSeenChest && adminSeenChest.slots[0]?.id === 'diamond' && adminSeenChest.slots[0]?.count === 5);

    aliceContainers.length = 0;
    adminZeroInvs.length = 0;
    roomAdminZero.send('container_action', { x: 11, y: 42, z: 10, action: 'chest_click', slotIndex: 0 });
    await delay(120);
    assert.ok(adminZeroInvs.some((j) => j.includes('"diamond"')), 'chest_click must grant diamond via inventory_sync');
    const alicePostClickChest = aliceContainers.filter((c) => c.x === 11 && c.y === 42 && c.z === 10).pop();
    assert.equal(alicePostClickChest?.slots[0], null, 'Chest slot must clear for all viewers');
    roomA.send('container_close', { x: 11, y: 42, z: 10 });
    roomAdminZero.send('container_close', { x: 11, y: 42, z: 10 });

    // Shared Furnace smelting + collection
    roomA.send('container_open', { x: 12, y: 42, z: 10, kind: 'furnace' });
    await delay(80);
    roomA.send('container_action', {
      x: 12,
      y: 42,
      z: 10,
      action: 'furnace_insert',
      slotIndex: 2,
      targetSlot: 'input',
    });
    await delay(80);
    roomA.send('container_action', {
      x: 12,
      y: 42,
      z: 10,
      action: 'furnace_insert',
      slotIndex: 3,
      targetSlot: 'fuel',
    });
    let smeltedFurnace: SmokeContainerState | undefined;
    for (let attempt = 0; attempt < 28; attempt++) {
      await delay(200); // Wait for server 4.0s smelt cycle (tolerant of tick jitter)
      smeltedFurnace = aliceContainers.filter((c) => c.x === 12 && c.y === 42 && c.z === 10).pop();
      if (smeltedFurnace?.slots[2]?.id === 'iron_ingot') break;
    }
    assert.equal(smeltedFurnace?.slots[2]?.id, 'iron_ingot', 'Server furnace tick must smelt iron_ore -> iron_ingot');
    aliceInvs.length = 0;
    roomA.send('container_action', { x: 12, y: 42, z: 10, action: 'furnace_collect' });
    await delay(120);
    assert.ok(aliceInvs.some((j) => j.includes('"iron_ingot"')), 'furnace_collect must sync iron_ingot to player');
    roomA.send('container_close', { x: 12, y: 42, z: 10 });

    // Mobs spawn, kill -> drop -> auto pickup + item_drop C2S
    roomAdminZero.send('spawn_mob', { type: 'pig', x: 10, y: 42, z: 13 });
    roomAdminZero.send('spawn_mob', { type: 'cow', x: 24, y: 42, z: 24 });
    await delay(140);
    let spawnedPig: SmokeMobState | undefined;
    roomA.state.mobs.forEach((m) => {
      if (m.type === 'pig' && Math.hypot(m.x - 10, m.z - 13) < 3) spawnedPig = m;
    });
    assert.ok(spawnedPig, 'Admin-spawned pig must appear in room state');
    roomA.send('move', {
      x: spawnedPig.x,
      y: spawnedPig.y,
      z: spawnedPig.z - 1.2,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'diamond_sword',
    });
    await delay(540);
    roomA.send('mob_attack', { mobId: spawnedPig.id, isCrit: false });
    await delay(720); // Wait for drop pickup cooldown (>=650ms)
    let beefDrop: SmokeItemDropState | undefined;
    roomA.state.itemDrops.forEach((d) => {
      if (d.itemId === 'raw_beef') beefDrop = d;
    });
    if (beefDrop && alicePickups.length === 0) {
      roomA.send('move', {
        x: beefDrop.x,
        y: Math.max(1, beefDrop.y - 0.5),
        z: beefDrop.z,
        yaw: 0,
        pitch: 0,
        isMoving: true,
        heldItem: 'diamond_sword',
      });
      await delay(200);
    }
    assert.ok(aliceMobHits.some((h) => h.mobId === spawnedPig!.id && h.killed), 'Mob kill must broadcast mob_hit killed=true');
    assert.ok(alicePickups.some((p) => p.itemId === 'raw_beef'), 'Mob death item drop must be collectible via item_pickup');

    const dropsBeforeC2S = roomA.state.itemDrops.size;
    roomA.send('item_drop', { slotIndex: 1, count: 1, dx: 0, dy: 0.4, dz: 1 });
    await delay(120);
    assert.ok(roomA.state.itemDrops.size > dropsBeforeC2S, 'item_drop must spawn shared ItemDropSchema');

    // Ender Pearl projectile -> server-authoritative player_teleport
    const pearlInv = new Array(36).fill(null);
    pearlInv[8] = { id: 'ender_pearl', count: 2 };
    roomA.send('save_player_state', { inventoryJson: JSON.stringify(pearlInv) });
    await delay(60);
    roomA.send('move', {
      x: 10,
      y: spawnedPig.y,
      z: 12,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'ender_pearl',
    });
    await delay(80);
    roomA.send('projectile_fire', {
      kind: 'ender_pearl',
      ox: 10,
      oy: spawnedPig.y + 1.5,
      oz: 12,
      dx: 0,
      dy: -1,
      dz: 0.3,
    });
    await delay(650);
    assert.ok(
      aliceTeleports.some((t) => t.cause === 'ender_pearl'),
      'Ender pearl impact must trigger authoritative player_teleport'
    );

    // Shared Vehicles (spawn, mount, update, dismount)
    roomAdminZero.send('vehicle_spawn', { type: 'car', x: 15, y: 42, z: 15 });
    await delay(140);
    let spawnedCar: SmokeVehicleState | undefined;
    roomA.state.vehicles.forEach((v) => {
      if (v.type === 'car') spawnedCar = v;
    });
    assert.ok(spawnedCar, 'Admin-spawned car must appear in shared vehicles');
    roomA.send('move', { x: spawnedCar.x, y: spawnedCar.y, z: spawnedCar.z, yaw: 0, pitch: 0, isMoving: false });
    await delay(80);
    roomA.send('vehicle_mount', { vehicleId: spawnedCar.id });
    await delay(80);
    assert.equal(roomA.state.vehicles.get(spawnedCar.id)?.driverSessionId, roomA.sessionId);
    roomA.send('vehicle_update', {
      vehicleId: spawnedCar.id,
      x: 16.5,
      y: spawnedCar.y,
      z: 15.5,
      yaw: 0.7,
      speed: 5.5,
    });
    await delay(100);
    const updatedCar = roomAdminZero.state.vehicles.get(spawnedCar.id);
    assert.ok(updatedCar && Math.abs(updatedCar.x - 16.5) < 0.01 && Math.abs(updatedCar.speed - 5.5) < 0.01);
    roomA.send('vehicle_mount', {}); // Dismount & persist
    await delay(100);
    assert.equal(roomA.state.vehicles.get(spawnedCar.id)?.driverSessionId, '');
    assert.ok(
      aliceXpSyncs.some((x) => x.level === 7 && x.experience >= 48),
      'Mob kill must immediately sync server-awarded XP via xp_sync'
    );
    // Park Alice well outside initial pack aggro radius while 9e regression tests run so idle mob attacks do not interfere with section 10 restart checks
    roomA.send('move', { x: 240, y: 42, z: 240, yaw: 0, pitch: 0, isMoving: false });
    await delay(60);

    // 9e) Phase 1 Regression Tests: Container concurrency, container destruction, single explosion damage, ranged/trident kills & XP protection
    const regClient1 = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const regClient2 = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const regRoom1 = await regClient1.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'RegOne',
      playerKey: 'smoke_reg_001',
    });
    const regRoom2 = await regClient2.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'RegTwo',
      playerKey: 'smoke_reg_002',
    });
    await completeTestProfile(regRoom1, 'RegOne');
    await completeTestProfile(regRoom2, 'RegTwo');

    const reg1Containers: SmokeContainerState[] = [];
    const reg2Containers: SmokeContainerState[] = [];
    const reg1Closed: { x: number; y: number; z: number; reason?: string }[] = [];
    const reg2Closed: { x: number; y: number; z: number; reason?: string }[] = [];
    const reg1Invs: { inventoryJson: string; ackedClientInvSeq?: number }[] = [];
    const reg2Invs: { inventoryJson: string; ackedClientInvSeq?: number }[] = [];
    const reg1XpSyncs: { level: number; experience: number }[] = [];
    const regBossDefeats: { bossType: string; killerName: string }[] = [];
    const regMobHits: { mobId: string; attackerSessionId: string; killed: boolean }[] = [];

    regRoom1.onMessage('container_state', (c: SmokeContainerState) => reg1Containers.push(c));
    regRoom2.onMessage('container_state', (c: SmokeContainerState) => reg2Containers.push(c));
    regRoom1.onMessage('container_closed', (c: { x: number; y: number; z: number; reason?: string }) => reg1Closed.push(c));
    regRoom2.onMessage('container_closed', (c: { x: number; y: number; z: number; reason?: string }) => reg2Closed.push(c));
    regRoom1.onMessage('inventory_sync', (m: { inventoryJson: string; ackedClientInvSeq?: number }) => reg1Invs.push(m));
    regRoom2.onMessage('inventory_sync', (m: { inventoryJson: string; ackedClientInvSeq?: number }) => reg2Invs.push(m));
    regRoom1.onMessage('xp_sync', (x: { level: number; experience: number }) => reg1XpSyncs.push(x));
    regRoom1.onMessage('boss_defeated', (b: { bossType: string; killerName: string }) => regBossDefeats.push(b));
    regRoom1.onMessage('mob_hit', (h: { mobId: string; attackerSessionId: string; killed: boolean }) => regMobHits.push(h));

    regRoom1.send('move', { x: 60, y: 42, z: 62, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    regRoom2.send('move', { x: 61, y: 42, z: 62, yaw: 0, pitch: 0, isMoving: false, heldItem: 'lightning_trident' });
    await delay(100);

    // Seed inventories for atomic concurrent container checks
    const reg1SeedInv: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    reg1SeedInv[0] = { id: 'diamond', count: 10 };
    reg1SeedInv[1] = { id: 'iron_ore', count: 4 };
    reg1SeedInv[2] = { id: 'coal', count: 2 };
    reg1SeedInv[5] = { id: 'emerald', count: 3 };
    regRoom1.send('save_player_state', {
      clientInvSeq: 4,
      inventoryJson: JSON.stringify(reg1SeedInv),
    });

    const reg2SeedInv: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    reg2SeedInv[0] = { id: 'diamond', count: 6 };
    reg2SeedInv[5] = { id: 'gold_ingot', count: 4 };
    regRoom2.send('save_player_state', {
      clientInvSeq: 2,
      inventoryJson: JSON.stringify(reg2SeedInv),
    });
    await delay(100);

    // Place shared chest & furnace and run concurrent atomic container actions
    regRoom1.send('block_update', { x: 60, y: 42, z: 60, type: BlockType.CHEST });
    regRoom1.send('block_update', { x: 61, y: 42, z: 60, type: BlockType.FURNACE });
    await delay(100);

    regRoom1.send('container_open', { x: 60, y: 42, z: 60, kind: 'chest' });
    regRoom2.send('container_open', { x: 60, y: 42, z: 60, kind: 'chest' });
    await delay(100);

    // Concurrent deposits + slot move + swap
    regRoom1.send('container_action', { x: 60, y: 42, z: 60, action: 'chest_deposit', slotIndex: 0 });
    regRoom2.send('container_action', { x: 60, y: 42, z: 60, action: 'chest_deposit', slotIndex: 0 });
    regRoom1.send('container_action', { x: 60, y: 42, z: 60, action: 'chest_move', fromIndex: 0, slotIndex: 1 });
    regRoom2.send('container_action', {
      x: 60,
      y: 42,
      z: 60,
      action: 'chest_swap_with_inv',
      slotIndex: 5,
      chestSlotIndex: 1,
    });
    await delay(160);

    const latestReg1Inv = reg1Invs.length > 0 ? (JSON.parse(reg1Invs[reg1Invs.length - 1].inventoryJson) as ({ id: string; count: number } | null)[]) : reg1SeedInv as ({ id: string; count: number } | null)[];
    const latestReg2Inv = reg2Invs.length > 0 ? (JSON.parse(reg2Invs[reg2Invs.length - 1].inventoryJson) as ({ id: string; count: number } | null)[]) : reg2SeedInv as ({ id: string; count: number } | null)[];
    const latestChestState = reg1Containers.filter((c) => c.x === 60 && c.y === 42 && c.z === 60).pop();
    const countItem = (arr: ({ id: string; count: number } | null)[] | undefined, id: string) =>
      (arr || []).reduce((acc, s) => (s && s.id === id ? acc + s.count : acc), 0);
    const totalDiamonds =
      countItem(latestReg1Inv, 'diamond') +
      countItem(latestReg2Inv, 'diamond') +
      countItem(latestChestState?.slots, 'diamond');
    assert.equal(totalDiamonds, 16, 'Concurrent atomic chest operations must conserve all 16 diamonds');
    assert.equal(
      reg1Invs[reg1Invs.length - 1]?.ackedClientInvSeq,
      4,
      'inventory_sync must carry ackedClientInvSeq to prevent stale client rejection'
    );

    // Atomic furnace insert + take conservation (test input then fuel so 400ms smelt tick cannot consume fuel mid-check)
    regRoom1.send('container_open', { x: 61, y: 42, z: 60, kind: 'furnace' });
    await delay(80);
    regRoom1.send('container_action', { x: 61, y: 42, z: 60, action: 'furnace_insert', slotIndex: 1, targetSlot: 'input' });
    regRoom1.send('container_action', { x: 61, y: 42, z: 60, action: 'furnace_take', targetSlot: 'input' });
    regRoom1.send('container_action', { x: 61, y: 42, z: 60, action: 'furnace_insert', slotIndex: 2, targetSlot: 'fuel' });
    regRoom1.send('container_action', { x: 61, y: 42, z: 60, action: 'furnace_take', targetSlot: 'fuel' });
    await delay(120);
    const postFurnaceInv = JSON.parse(reg1Invs[reg1Invs.length - 1].inventoryJson) as ({ id: string; count: number } | null)[];
    assert.equal(countItem(postFurnaceInv, 'iron_ore'), 4, 'furnace_take must return all iron_ore cleanly');
    assert.equal(countItem(postFurnaceInv, 'coal'), 2, 'furnace_take must return all coal cleanly');
    regRoom1.send('container_close', { x: 61, y: 42, z: 60 });

    // Container destruction cleanup -> emits container_closed, spawns drops, rejects subsequent actions
    reg1Closed.length = 0;
    reg2Closed.length = 0;
    const dropsBeforeBreakChest = regRoom1.state.itemDrops.size;
    regRoom1.send('block_update', { x: 60, y: 42, z: 60, type: BlockType.AIR });
    await delay(140);
    assert.ok(
      reg1Closed.some((c) => c.x === 60 && c.y === 42 && c.z === 60 && c.reason === 'destroyed'),
      'Container breaker/viewer must receive container_closed'
    );
    assert.ok(
      reg2Closed.some((c) => c.x === 60 && c.y === 42 && c.z === 60 && c.reason === 'destroyed'),
      'Remote container viewer must receive container_closed when chest is destroyed'
    );
    assert.ok(regRoom1.state.itemDrops.size > dropsBeforeBreakChest, 'Destroyed chest must drop contained items');

    const reg2InvsBeforeDestroyedClick = reg2Invs.length;
    reg2Closed.length = 0;
    regRoom2.send('container_action', { x: 60, y: 42, z: 60, action: 'chest_click', slotIndex: 0 });
    await delay(100);
    assert.equal(reg2Invs.length, reg2InvsBeforeDestroyedClick, 'Destroyed container action must not grant phantom items');
    assert.ok(
      reg2Closed.some((c) => c.x === 60 && c.y === 42 && c.z === 60 && c.reason === 'destroyed'),
      'Action on destroyed container must respond with container_closed'
    );

    // WorldEdit container destruction (both AIR 'clear' and non-AIR 'fill' overwrite)
    regRoom1.send('block_update', { x: 63, y: 42, z: 60, type: BlockType.CHEST });
    regRoom1.send('block_update', { x: 64, y: 42, z: 60, type: BlockType.FURNACE });
    await delay(100);
    regRoom1.send('container_open', { x: 63, y: 42, z: 60, kind: 'chest' });
    regRoom2.send('container_open', { x: 63, y: 42, z: 60, kind: 'chest' });
    regRoom2.send('container_open', { x: 64, y: 42, z: 60, kind: 'furnace' });
    await delay(100);
    regRoom1.send('container_action', { x: 63, y: 42, z: 60, action: 'chest_deposit', slotIndex: 5 });
    regRoom1.send('container_action', { x: 64, y: 42, z: 60, action: 'furnace_insert', slotIndex: 1, targetSlot: 'fuel' });
    await delay(100);

    reg1Closed.length = 0;
    reg2Closed.length = 0;
    const dropsBeforeWorldEditContainers = regRoom1.state.itemDrops.size;
    roomAdminZero.send('worldedit', {
      action: 'clear',
      pos1: { x: 63, y: 42, z: 60 },
      pos2: { x: 63, y: 42, z: 60 },
    });
    roomAdminZero.send('worldedit', {
      action: 'fill',
      pos1: { x: 64, y: 42, z: 60 },
      pos2: { x: 64, y: 42, z: 60 },
      blockType: BlockType.STONE,
    });
    await delay(160);
    assert.ok(
      reg2Closed.some((c) => c.x === 63 && c.y === 42 && c.z === 60 && c.reason === 'destroyed'),
      'WorldEdit clear over chest must close all viewer modals'
    );
    assert.ok(
      reg2Closed.some((c) => c.x === 64 && c.y === 42 && c.z === 60 && c.reason === 'destroyed'),
      'WorldEdit non-AIR fill over furnace must close all viewer modals'
    );
    assert.ok(
      regRoom1.state.itemDrops.size >= dropsBeforeWorldEditContainers + 2,
      'WorldEdit container destruction must drop stored contents into the world'
    );
    reg2Closed.length = 0;
    regRoom2.send('container_action', { x: 64, y: 42, z: 60, action: 'furnace_take', targetSlot: 'fuel' });
    await delay(100);
    assert.ok(
      reg2Closed.some((c) => c.x === 64 && c.y === 42 && c.z === 60 && c.reason === 'destroyed'),
      'Obsolete WorldEdit-overwritten container must remain deleted'
    );

    // Single explosion damage verification (both TNT blast and explosive fireball projectile)
    roomAdminZero.send('admin_mode', { gameMode: 'survival', isFlying: false });
    roomAdminZero.send('pve_health', { kind: 'heal', amount: 16, cause: 'golden_apple' });
    regRoom1.send('move', { x: 82, y: 42, z: 80, yaw: 0, pitch: 0, isMoving: false, heldItem: 'tnt' });
    roomAdminZero.send('move', { x: 81, y: 42, z: 80, yaw: 0, pitch: 0, isMoving: false, heldItem: 'wooden_sword' });
    await delay(100);
    regRoom1.send('block_update', { x: 80, y: 42, z: 80, type: BlockType.TNT });
    await delay(80);
    pvpHits.length = 0;
    aliceTntExplosions = [];
    regRoom1.send('tnt_ignite', { x: 80, y: 42, z: 80 });
    await delay(2750);
    const adminTntHits = pvpHits.filter((h) => h.targetSessionId === roomAdminZero.sessionId && h.weaponId === 'explosion');
    assert.equal(adminTntHits.length, 1, 'TNT explosion must deal single authoritative hit per victim');

    // Direct explosive fireball hit must also deal exactly 1 explosion hit (no double hit)
    if (roomA.state.players.get(roomAdminZero.sessionId)?.isDead) {
      roomAdminZero.send('pvp_respawn');
      await delay(100);
    } else {
      roomAdminZero.send('pve_health', { kind: 'heal', amount: 16, cause: 'golden_apple' });
    }
    roomAdminZero.send('move', { x: 86, y: 42, z: 80, yaw: 0, pitch: 0, isMoving: false, heldItem: 'wooden_sword' });
    regRoom1.send('equip_mythic_kit', {});
    await delay(80);
    regRoom1.send('move', { x: 84, y: 42, z: 80, yaw: 0, pitch: 0, isMoving: false, heldItem: 'fire_staff' });
    await delay(120);
    pvpHits.length = 0;
    regRoom1.send('projectile_fire', { kind: 'player_fireball', ox: 84, oy: 42.9, oz: 80, dx: 1, dy: 0, dz: 0 });
    await delay(450);
    const adminFireballHits = pvpHits.filter((h) => h.targetSessionId === roomAdminZero.sessionId);
    assert.equal(adminFireballHits.length, 1, 'Direct explosive fireball hit must deal exactly 1 explosion hit (no double damage)');

    // Ranged arrow mob kill -> broadcasts mob_hit(killed=true) + xp_sync + XP downgrade protection
    roomAdminZero.send('admin_mode', { gameMode: 'creative', isFlying: true });
    roomAdminZero.send('spawn_mob', { type: 'chicken', x: 70, y: 42, z: 70 });
    await delay(140);
    let targetChicken: SmokeMobState | undefined;
    regRoom1.state.mobs.forEach((m) => {
      if (m.type === 'chicken' && Math.hypot(m.x - 70, m.z - 70) < 3) targetChicken = m;
    });
    assert.ok(targetChicken, 'Spawned chicken must exist');
    regRoom1.send('move', { x: targetChicken.x - 1.5, y: targetChicken.y, z: targetChicken.z, yaw: 0, pitch: 0, isMoving: false, heldItem: 'bow' });
    await delay(300);
    regMobHits.length = 0;
    reg1XpSyncs.length = 0;
    regRoom1.send('projectile_fire', {
      kind: 'arrow',
      ox: targetChicken.x - 1.5,
      oy: targetChicken.y + 1.0,
      oz: targetChicken.z,
      dx: 1,
      dy: 0,
      dz: 0,
    });
    await delay(450);
    const chickenKillHits = regMobHits.filter((h) => h.mobId === targetChicken!.id && h.killed);
    assert.equal(chickenKillHits.length, 1, 'Arrow kill must emit exactly 1 mob_hit killed=true');
    assert.ok(reg1XpSyncs.some((x) => x.experience >= 3), 'Ranged arrow kill must emit xp_sync');

    // Attempt stale XP downgrade via save_player_state -> must NOT overwrite server-awarded XP
    regRoom1.send('save_player_state', { level: 1, experience: 0 });
    await delay(100);
    await regRoom1.leave();
    const regRejoinClient = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const regRoom1Rejoined = await regRejoinClient.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'RegOne',
      playerKey: 'smoke_reg_001',
    });
    let reg1RejoinedWelcome: WelcomePayload | null = null;
    regRoom1Rejoined.onMessage('welcome', (w: WelcomePayload) => {
      reg1RejoinedWelcome = w;
    });
    regRoom1Rejoined.send('request_welcome');
    await delay(120);
    assert.ok(
      reg1RejoinedWelcome && ((reg1RejoinedWelcome as WelcomePayload).experience ?? 0) >= 3,
      'Stale save_player_state must never downgrade server-awarded XP'
    );

    // Boss kill via trident_strike -> single boss_defeated & mob_hit(killed=true)
    const wardenFloor: BlockDelta[] = [];
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        wardenFloor.push({ x: 75 + dx, y: 41, z: 75 + dz, type: BlockType.STONE });
      }
    }
    roomAdminZero.send('block_batch', { source: 'worldedit', changes: wardenFloor });
    await delay(80);
    roomAdminZero.send('spawn_mob', { type: 'warden', x: 75, y: 42, z: 75 });
    await delay(140);
    let spawnedWarden: SmokeMobState | undefined;
    regRoom1Rejoined.state.mobs.forEach((m) => {
      if (m.type === 'warden' && Math.hypot(m.x - 75, m.z - 75) < 4) spawnedWarden = m;
    });
    assert.ok(spawnedWarden, 'Spawned warden boss must exist');
    assert.equal(spawnedWarden.maxHealth, 260, 'Warden boss maxHealth must match singleplayer (260 HP)');
    regRoom1Rejoined.send('move', {
      x: spawnedWarden.x + 2.8,
      y: spawnedWarden.y,
      z: spawnedWarden.z,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'lightning_trident',
    });
    roomAdminZero.send('move', {
      x: spawnedWarden.x - 2.8,
      y: spawnedWarden.y,
      z: spawnedWarden.z,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'lightning_trident',
    });
    await delay(550);
    // Bring warden down from 260 HP to 8 HP using 7 rounds * 2 lightning_trident crits (36*7=252), then finish with trident_strike (14)
    for (let i = 0; i < 7; i++) {
      regRoom1Rejoined.send('move', {
        x: spawnedWarden.x + 2.5,
        y: spawnedWarden.y,
        z: spawnedWarden.z,
        yaw: 0,
        pitch: 0,
        isMoving: false,
        heldItem: 'lightning_trident',
      });
      roomAdminZero.send('move', {
        x: spawnedWarden.x - 2.5,
        y: spawnedWarden.y,
        z: spawnedWarden.z,
        yaw: 0,
        pitch: 0,
        isMoving: false,
        heldItem: 'lightning_trident',
      });
      regRoom1Rejoined.send('mob_attack', { mobId: spawnedWarden.id, isCrit: true });
      roomAdminZero.send('mob_attack', { mobId: spawnedWarden.id, isCrit: true });
      await delay(540);
    }
    await delay(140);

    regBossDefeats.length = 0;
    const wardenKilledHits: { mobId: string; killed: boolean }[] = [];
    regRoom1Rejoined.onMessage('mob_hit', (h: { mobId: string; killed: boolean }) => {
      if (h.mobId === spawnedWarden!.id && h.killed) wardenKilledHits.push(h);
    });
    const wardenBossDefs: { bossType: string; killerName: string }[] = [];
    regRoom1Rejoined.onMessage('boss_defeated', (b: { bossType: string; killerName: string }) => wardenBossDefs.push(b));

    regRoom1Rejoined.send('trident_strike', {
      tx: spawnedWarden.x,
      ty: spawnedWarden.y,
      tz: spawnedWarden.z,
    });
    await delay(200);
    assert.equal(wardenKilledHits.length, 1, 'trident_strike boss kill must broadcast exactly 1 mob_hit(killed=true)');
    assert.equal(wardenBossDefs.length, 1, 'trident_strike boss kill must broadcast exactly 1 boss_defeated');
    assert.equal(wardenBossDefs[0].bossType, 'warden');

    // 9f) Phase 2 Parity & Sync Tests: Mob explosion splash vs direct-hit exclusion, fluid queue, vehicle teleport reject, oxygen/seq welcome, Wither/Golem
    // Direct explosive fireball hit on Cow + Splash damage on nearby Chicken (Cow gets 1 hit, Chicken gets splash hit)
    const fbFloor: BlockDelta[] = [];
    for (let dx = -4; dx <= 5; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        fbFloor.push({ x: 140 + dx, y: 41, z: 140 + dz, type: BlockType.STONE });
      }
    }
    roomAdminZero.send('block_batch', { source: 'worldedit', changes: fbFloor });
    await delay(80);
    roomAdminZero.send('spawn_mob', { type: 'cow', x: 140, y: 42, z: 140 });
    roomAdminZero.send('spawn_mob', { type: 'chicken', x: 142, y: 42, z: 140 });
    await delay(140);
    let fbCow: SmokeMobState | undefined;
    let fbChicken: SmokeMobState | undefined;
    regRoom1Rejoined.state.mobs.forEach((m) => {
      if (m.type === 'cow' && Math.hypot(m.x - 140, m.z - 140) < 3) fbCow = m;
      if (m.type === 'chicken' && Math.hypot(m.x - 142, m.z - 140) < 3) fbChicken = m;
    });
    assert.ok(fbCow && fbChicken, 'Fireball splash test mobs must spawn');
    const fbMobHits: { mobId: string; damage: number; killed: boolean }[] = [];
    regRoom1Rejoined.onMessage('mob_hit', (h: { mobId: string; damage: number; killed: boolean }) => {
      if (h.mobId === fbCow!.id || h.mobId === fbChicken!.id) fbMobHits.push(h);
    });
    regRoom1Rejoined.send('move', {
      x: fbCow.x - 2.2,
      y: fbCow.y,
      z: fbCow.z,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      heldItem: 'fire_staff',
    });
    await delay(100);
    regRoom1Rejoined.send('projectile_fire', {
      kind: 'player_fireball',
      ox: fbCow.x - 2.2,
      oy: fbCow.y + 0.9,
      oz: fbCow.z,
      dx: 1,
      dy: 0,
      dz: 0,
    });
    await delay(420);
    const directCowHits = fbMobHits.filter((h) => h.mobId === fbCow!.id);
    const splashChickenHits = fbMobHits.filter((h) => h.mobId === fbChicken!.id);
    assert.equal(directCowHits.length, 1, 'Direct fireball hit on mob must apply exactly 1 hit (no direct+splash double damage)');
    assert.ok(splashChickenHits.length >= 1, 'Nearby mob within fireball explosion radius must take splash damage');

    // Fluid queue non-blocking check: LAVA + water_bucket placed together -> WATER still spreads promptly across ticks
    const fluidBatches: BlockDelta[] = [];
    roomAdminZero.onMessage('block_batch', (b: BlockBatchBroadcast) => {
      if (b.source === 'fluid') fluidBatches.push(...b.changes);
    });
    roomAdminZero.send('move', { x: 160, y: 45, z: 160, yaw: 0, pitch: 0, isMoving: false });
    await delay(80);
    roomAdminZero.send('block_batch', {
      source: 'worldedit',
      changes: [
        { x: 160, y: 44, z: 160, type: BlockType.STONE },
        { x: 161, y: 44, z: 160, type: BlockType.STONE },
        { x: 162, y: 44, z: 160, type: BlockType.STONE },
        { x: 163, y: 44, z: 160, type: BlockType.STONE },
        { x: 160, y: 45, z: 160, type: BlockType.LAVA },
      ],
    });
    roomAdminZero.send('block_update', {
      x: 162,
      y: 45,
      z: 160,
      type: BlockType.WATER,
      waterSource: 'bucket',
    });
    await delay(950);
    assert.ok(
      fluidBatches.some((c) => c.type === BlockType.WATER && Math.abs(c.x - 162) <= 2 && Math.abs(c.z - 160) <= 2),
      'Water must continue flowing even while Lava is queued in ServerSimulation fluidQueue'
    );

    // Wither 300 HP & Iron Golem 120 HP targeting hostile Zombie
    roomAdminZero.send('spawn_mob', { type: 'wither', x: 180, y: 46, z: 180 });
    roomAdminZero.send('spawn_mob', { type: 'iron_golem', x: 185, y: 42, z: 185 });
    roomAdminZero.send('spawn_mob', { type: 'zombie', x: 186.2, y: 42, z: 185 });
    await delay(200);
    let witherMob: SmokeMobState | undefined;
    let golemMob: SmokeMobState | undefined;
    let zombieMob: SmokeMobState | undefined;
    roomAdminZero.state.mobs.forEach((m) => {
      if (m.type === 'wither' && Math.hypot(m.x - 180, m.z - 180) < 5) witherMob = m;
      if (m.type === 'iron_golem' && Math.hypot(m.x - 185, m.z - 185) < 5) golemMob = m;
      if (m.type === 'zombie' && Math.hypot(m.x - 186.2, m.z - 185) < 5) zombieMob = m;
    });
    assert.equal(witherMob?.maxHealth, 300, 'Wither maxHealth must match singleplayer (300 HP)');
    assert.equal(golemMob?.maxHealth, 120, 'Iron Golem maxHealth must match singleplayer (120 HP)');
    const zombieInitialHp = zombieMob?.health ?? 20;
    await delay(950);
    const zombieAfterGolem = zombieMob ? roomAdminZero.state.mobs.get(zombieMob.id) : undefined;
    assert.ok(
      !zombieAfterGolem || zombieAfterGolem.health < zombieInitialHp,
      'Iron Golem must actively attack nearby hostile mobs on server simulation'
    );

    // Vehicle teleport guard (stepDist > 12 rejected)
    if (spawnedCar) {
      regRoom1Rejoined.send('move', {
        x: spawnedCar.x,
        y: spawnedCar.y,
        z: spawnedCar.z,
        yaw: 0,
        pitch: 0,
        isMoving: false,
      });
      await delay(80);
      regRoom1Rejoined.send('vehicle_mount', { vehicleId: spawnedCar.id });
      await delay(80);
      const validX = roomAdminZero.state.vehicles.get(spawnedCar.id)?.x ?? spawnedCar.x;
      regRoom1Rejoined.send('vehicle_update', {
        vehicleId: spawnedCar.id,
        x: validX + 45,
        y: spawnedCar.y,
        z: spawnedCar.z,
        yaw: 0,
        speed: 10,
      });
      await delay(100);
      const afterTeleportVeh = roomAdminZero.state.vehicles.get(spawnedCar.id);
      assert.ok(
        afterTeleportVeh && Math.abs(afterTeleportVeh.x - validX) < 1,
        'Excessive vehicle_update teleport step (>12m) must be rejected by server'
      );
      regRoom1Rejoined.send('vehicle_mount', {});
      await delay(80);
    }

    // Oxygen + ackedClientInvSeq persistence in welcome
    regRoom1Rejoined.send('save_player_state', { oxygen: 11, clientInvSeq: 9 });
    await delay(100);
    await regRoom1Rejoined.leave();
    const oxVerifyClient = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const oxRoom = await oxVerifyClient.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'RegOne',
      playerKey: 'smoke_reg_001',
    });
    let oxWelcome: WelcomePayload | null = null;
    oxRoom.onMessage('welcome', (w: WelcomePayload) => {
      oxWelcome = w;
    });
    oxRoom.send('request_welcome');
    await delay(120);
    const resolvedOxWelcome = oxWelcome as WelcomePayload | null;
    assert.equal(resolvedOxWelcome?.oxygen, 11, 'Welcome payload must restore persisted oxygen');
    assert.equal(resolvedOxWelcome?.ackedClientInvSeq, 9, 'Welcome payload must include last ackedClientInvSeq');
    await oxRoom.leave();

    await regRoom2.leave();
    await delay(100);
    console.log('   ✓ Phase 1 regressions verified (container concurrency/cleanup, single explosion hit, ranged/trident boss kills, XP protection).');

    await roomAdminZero.leave();
    await delay(100);
    console.log('   ✓ Shared weather, chests, furnaces, mobs, item drops, ender pearl, and vehicles verified.');

    // 10) Player state saving (health, hunger, armor, xp/level, waypoints, advancements, 36-slot inventoryJson)
    const persistedWaypoints = JSON.stringify([{ name: 'Base', x: 10, y: 42, z: 10 }]);
    const persistedAdvancements = JSON.stringify(['stone_age', 'iron_tools']);
    roomA.send('pve_health', { kind: 'heal', amount: 16, cause: 'golden_apple' });
    roomA.send('move', { x: 10, y: 42, z: 10, yaw: 0, pitch: 0, isMoving: false });
    await delay(80);
    roomA.send('save_player_state', {
      health: 14,
      hunger: 17,
      armor: 12,
      level: 7,
      experience: 45,
      inventoryJson: serializedTestInv,
      waypointsJson: persistedWaypoints,
      advancementsJson: persistedAdvancements,
    });
    await delay(120);

    // 10b) Duplicate playerKey prevention: rejoining with Alice's playerKey evicts the old session cleanly
    let staleCloseCode: number | null = null;
    roomA.onLeave((code: number) => {
      staleCloseCode = code;
    });
    const clientADup = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomADup = await clientADup.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'Alice',
      playerKey: 'smoke_alice_001',
    });
    await delay(180);
    assert.equal(staleCloseCode, 4000, 'Stale session with same playerKey must close with code 4000');
    assert.equal(roomADup.state.players.size, 1, 'Duplicate playerKey must not create 2 players');
    assert.equal(roomADup.state.onlineCount, 1, 'onlineCount must stay 1 after stale session eviction');
    console.log('   ✓ Duplicate playerKey eviction prevents ghost players and preserves single session.');

    // Disconnect remaining client and restart server to test SQLite persistence across restarts
    await roomADup.leave();
    await server.shutdown();
    console.log('2) Restarting server against same SQLite database...');

    server = await startMultiplayerServer(TEST_PORT);
    const clientA2 = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomA2 = await clientA2.joinOrCreate<SmokeWorldState>('global_world', {
      nickname: 'Alice',
      playerKey: 'smoke_alice_001',
    });

    let welcomeAfterRestart: WelcomePayload | null = null;
    let persistedMods: BlockDelta[] = [];
    roomA2.onMessage('welcome', (msg: WelcomePayload) => {
      welcomeAfterRestart = msg;
    });
    roomA2.onMessage('chunk_mods', (msg: ChunkModsBroadcast) => {
      persistedMods = msg.blocks;
    });

    roomA2.send('request_welcome');
    await delay(150);
    const restartedWelcome = welcomeAfterRestart as WelcomePayload | null;
    assert.ok(restartedWelcome);
    assert.equal(Math.round(restartedWelcome.spawn.x), 1168, 'Returning player must spawn at authoritative global spawn X');
    assert.equal(Math.round(restartedWelcome.spawn.z), 304, 'Returning player must spawn at authoritative global spawn Z');
    assert.equal(restartedWelcome.health, 14, 'Persisted health must survive server restart');
    assert.equal(restartedWelcome.hunger, 17, 'Persisted hunger must survive server restart');
    assert.equal(restartedWelcome.armor, 12, 'Persisted armor must survive server restart');
    assert.equal(restartedWelcome.level, 7, 'Persisted level must survive server restart');
    assert.ok((restartedWelcome.experience ?? 0) >= 48, 'Stale save_player_state (45) must not downgrade pig-kill XP (48)');
    assert.equal(restartedWelcome.weather, 'rain', 'Persisted global weather must survive server restart');
    assert.equal(restartedWelcome.waypointsJson, persistedWaypoints, 'Persisted waypointsJson must survive restart');
    assert.equal(
      restartedWelcome.advancementsJson,
      persistedAdvancements,
      'Persisted advancementsJson must survive restart'
    );
    assert.equal(restartedWelcome.kills, 2, 'Persisted PvP kills must survive server restart');
    assert.equal(restartedWelcome.deaths, 0, 'Persisted PvP deaths must survive server restart');
    assert.equal(restartedWelcome.inventoryJson, serializedTestInv, 'Persisted inventoryJson must survive server restart');
    assert.ok(restartedWelcome.modifiedBlockCount >= 140);

    // Verify persistent mobs, vehicles, and containers survived restart
    let hasPersistedCow = false;
    roomA2.state.mobs.forEach((m) => {
      if (m.type === 'cow') hasPersistedCow = true;
    });
    assert.equal(hasPersistedCow, true, 'Persisted mobs must survive server restart');

    let hasPersistedCar = false;
    roomA2.state.vehicles.forEach((v) => {
      if (v.type === 'car' && Math.abs(v.x - 16.5) < 0.01) hasPersistedCar = true;
    });
    assert.equal(hasPersistedCar, true, 'Persisted vehicle coordinates must survive server restart');

    let restartedContainer: SmokeContainerState | null = null;
    roomA2.onMessage('container_state', (c: SmokeContainerState) => {
      restartedContainer = c;
    });
    roomA2.send('move', { x: 12, y: 42, z: 12, yaw: 0, pitch: 0, isMoving: false });
    await delay(60);
    roomA2.send('container_open', { x: 12, y: 42, z: 10, kind: 'furnace' });
    await delay(120);
    assert.ok(restartedContainer && (restartedContainer as SmokeContainerState).kind === 'furnace', 'Persisted container metadata must survive server restart');

    roomA2.send('request_chunk_mods', {
      chunks: [
        { cx: 0, cz: 0 },
        { cx: 1, cz: 1 },
      ],
    });
    await delay(150);
    assert.ok(
      persistedMods.some((b: BlockDelta) => b.x === 6 && b.y === 42 && b.z === 6 && b.type === BlockType.OAK_PLANKS),
      'Persisted player build must survive server restart'
    );
    assert.ok(
      persistedMods.some((b: BlockDelta) => b.x === 20 && b.y === 40 && b.z === 20 && b.type === BlockType.STONE_BRICKS),
      'Persisted WorldEdit blocks must survive server restart'
    );
    assert.ok(
      persistedMods.some((b: BlockDelta) => b.x === 29 && b.y === 44 && b.z === 29 && b.type === BlockType.QUARTZ_BLOCK),
      'Persisted large batched WorldEdit must survive server restart'
    );
    assert.ok(
      persistedMods.some((b: BlockDelta) => b.x === 10 && b.y === 42 && b.z === 10 && b.type === simultaneousWinningType),
      'Simultaneous edit winner in SQLite must match converged seq winner'
    );
    assert.ok(
      persistedMods.some((b: BlockDelta) => b.x === 30 && b.y === 6 && b.z === 30 && b.type === BlockType.AIR),
      'Controlled TNT crater must persist across server restart'
    );
    const restartedChat = Array.from(roomA2.state.chatMessages || []);
    assert.ok(
      restartedChat.some((m: ChatBroadcast) => m.message === 'Hello global world!' && m.senderName === 'Alice'),
      'Persisted player chat history must survive server restart'
    );
    assert.ok(
      restartedChat.some((m: ChatBroadcast) => m.senderName === 'AdminBob' && m.role === 'admin' && m.message.length === 200),
      'Persisted admin chat history (<= 200 chars) must survive server restart'
    );
    console.log('   ✓ SQLite persistence verified across restart (blocks, vitals, inventory, mobs, vehicles, weather, chat history).');

    await roomA2.leave();
    await server.shutdown();

    // 3) Verify Turso (@libsql/client) schema, batched transactions (>250 blocks), player state & chat across restart
    console.log('3) Verifying Turso (@libsql/client) dual-mode persistence & Colyseus compatibility...');
    const { WorldStore } = await import('../persistence/WorldStore.js');
    const { SERVER_CONFIG } = await import('../config.js');
    const tursoUrl = `file:${TEMP_TURSO_DB}`;

    const tursoStore1 = new WorldStore(TEMP_DB, 42817, { tursoUrl });
    assert.equal(tursoStore1.getStorageMode(), 'turso');
    await tursoStore1.init();

    // Batch > 250 blocks to exercise multi-transaction Turso batch chunking
    const largeTursoBatch: BlockDelta[] = [];
    for (let i = 0; i < 310; i++) {
      largeTursoBatch.push({
        x: 100 + (i % 16),
        y: 32 + Math.floor(i / 64),
        z: 100 + (Math.floor(i / 16) % 4),
        type: BlockType.DIAMOND_BLOCK,
      });
    }
    tursoStore1.saveBlockBatch(largeTursoBatch, 'turso_tester');
    tursoStore1.saveTimeOfDay(0.75, true);
    tursoStore1.savePlayer({
      playerKey: 'turso_player_1',
      nickname: 'TursoHero',
      role: 'admin',
      gameMode: 'creative',
      x: 104,
      y: 45,
      z: 102,
      yaw: 0.5,
      pitch: -0.2,
      health: 18,
      hunger: 19,
      kills: 3,
      deaths: 1,
      isFlying: true,
      inventoryJson: serializedTestInv,
      firstSeen: 1000,
      lastSeen: 2000,
    });
    tursoStore1.saveChatMessage('turso_player_1', 'TursoHero', 'admin', 'Turso persistence check OK!');
    tursoStore1.logAudit('turso_player_1', 'TursoHero', 'smoke', 'Verified batched write');
    await tursoStore1.close();

    // Re-open with SERVER_CONFIG pointing to Turso URL and verify full Colyseus server boot + reload
    SERVER_CONFIG.tursoDatabaseUrl = tursoUrl;
    SERVER_CONFIG.tursoAuthToken = '';
    const tursoServer = await startMultiplayerServer(TURSO_TEST_PORT);
    try {
      const tursoHealthRes = await fetch(`http://127.0.0.1:${TURSO_TEST_PORT}/health`);
      const tursoHealth = (await tursoHealthRes.json()) as Record<string, unknown>;
      assert.equal(tursoHealth.storageMode, 'turso');
      assert.equal(tursoHealth.modifiedBlocks, 310);

      const tursoClient = new Client(`http://127.0.0.1:${TURSO_TEST_PORT}`);
      const tursoRoom = await tursoClient.joinById<SmokeWorldState>('main_public_world', {
        nickname: 'TursoHero',
        playerKey: 'turso_player_1',
        adminPasscode: TEST_ADMIN_PASSCODE,
      });
      await completeTestProfile(tursoRoom, 'TursoHero');

      let tursoWelcome: WelcomePayload | null = null;
      let tursoMods: BlockDelta[] = [];
      tursoRoom.onMessage('welcome', (m: WelcomePayload) => {
        tursoWelcome = m;
      });
      tursoRoom.onMessage('chunk_mods', (m: ChunkModsBroadcast) => {
        tursoMods = m.blocks;
      });

      tursoRoom.send('request_welcome');
      tursoRoom.send('request_chunk_mods', {
        chunks: [
          { cx: 6, cz: 6 },
          { cx: 7, cz: 6 },
        ],
      });
      await delay(180);

      const resolvedTursoWelcome = tursoWelcome as WelcomePayload | null;
      assert.ok(resolvedTursoWelcome, 'Expected welcome from Turso-backed Colyseus room');
      assert.equal(resolvedTursoWelcome.role, 'admin');
      assert.equal(resolvedTursoWelcome.gameMode, 'creative');
      assert.equal(resolvedTursoWelcome.isFlying, true);
      assert.equal(resolvedTursoWelcome.health, 18);
      assert.equal(resolvedTursoWelcome.kills, 3);
      assert.equal(resolvedTursoWelcome.deaths, 1);
      assert.equal(resolvedTursoWelcome.inventoryJson, serializedTestInv);
      assert.ok(Math.abs(resolvedTursoWelcome.timeOfDay - 0.75) < 0.01);
      assert.equal(tursoMods.length, 310, 'All 310 batched Turso blocks must reload cleanly');
      const tursoChat = Array.from(tursoRoom.state.chatMessages || []);
      assert.ok(
        tursoChat.some((m: ChatBroadcast) => m.message === 'Turso persistence check OK!' && m.role === 'admin'),
        'Persisted Turso chat message must hydrate into GlobalWorldState'
      );

      await tursoRoom.leave();
      console.log('   ✓ Turso (@libsql/client) schema, multi-batch transactions, player vitals, and chat verified.');
    } finally {
      await tursoServer.shutdown();
      SERVER_CONFIG.tursoDatabaseUrl = '';
    }

    // 4) Production DB enforcement tests (fail-fast without silent SQLite fallback)
    console.log('4) Verifying production DB enforcement (no silent SQLite fallback)...');
    const prodMissingUrlStore = new WorldStore(TEMP_DB, 42817, {
      nodeEnv: 'production',
      tursoUrl: '',
      tursoAuthToken: '',
    });
    assert.equal(prodMissingUrlStore.getStorageMode(), 'turso');
    await assert.rejects(
      () => prodMissingUrlStore.init(),
      /Missing TURSO_DATABASE_URL/,
      'Production startup with empty TURSO_DATABASE_URL must fail fast'
    );

    const prodFileUrlStore = new WorldStore(TEMP_DB, 42817, {
      nodeEnv: 'production',
      tursoUrl: `file:${TEMP_TURSO_DB}`,
      tursoAuthToken: '',
    });
    await assert.rejects(
      () => prodFileUrlStore.init(),
      /file: SQLite URLs are not permitted/,
      'Production startup with local file: URL must fail fast'
    );

    for (const remoteUrl of ['libsql://test-db-org.turso.io', 'https://test-db-org.turso.io']) {
      const prodMissingTokenStore = new WorldStore(TEMP_DB, 42817, {
        nodeEnv: 'production',
        tursoUrl: remoteUrl,
        tursoAuthToken: '',
      });
      await assert.rejects(
        () => prodMissingTokenStore.init(),
        /Missing TURSO_AUTH_TOKEN/,
        `Production startup with ${remoteUrl} and missing TURSO_AUTH_TOKEN must fail fast`
      );
    }

    // Verify valid NODE_ENV=production startup against an HTTP Hrana v2 @libsql/client test endpoint
    const hranaDb = new Database(path.join(TEMP_DIR, 'prod-hrana.sqlite'));
    const toHranaValue = (val: unknown) => {
      if (val === null || val === undefined) return { type: 'null' };
      if (typeof val === 'number') {
        return Number.isInteger(val) ? { type: 'integer', value: String(val) } : { type: 'float', value: val };
      }
      return { type: 'text', value: String(val) };
    };
    const fromHranaArg = (arg: { type?: string; value?: unknown } | undefined) => {
      if (!arg || arg.type === 'null') return null;
      if (arg.type === 'integer') return Number(arg.value);
      if (arg.type === 'float') return Number(arg.value);
      return arg.value ?? null;
    };
    const execStmtOnSqlite = (stmt: { sql: string; args?: { type?: string; value?: unknown }[]; want_rows?: boolean }) => {
      const args = (stmt.args || []).map(fromHranaArg);
      const prepared = hranaDb.prepare(stmt.sql);
      if (stmt.want_rows && prepared.reader) {
        const columns = prepared.columns().map((c) => ({ name: c.name, decltype: c.type ?? null }));
        const rawRows = prepared.raw(true).all(...args) as unknown[][];
        return {
          cols: columns,
          rows: rawRows.map((row) => row.map(toHranaValue)),
          affected_row_count: 0,
          last_insert_rowid: null,
        };
      }
      const info = prepared.run(...args);
      return {
        cols: [],
        rows: [],
        affected_row_count: info.changes,
        last_insert_rowid: info.lastInsertRowid !== undefined ? String(info.lastInsertRowid) : null,
      };
    };

    const sqlStore = new Map<number, string>();
    const hranaServer = http.createServer((req: http.IncomingMessage, res: http.ServerResponse) => {
      if (req.url === '/v2') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      if (req.url === '/v2/pipeline' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk: Buffer) => {
          body += chunk.toString('utf8');
        });
        req.on('end', () => {
          try {
            type HranaCond = { type: string; step?: number; cond?: HranaCond };
            type HranaStmt = { sql?: string; sql_id?: number; args?: { type?: string; value?: unknown }[]; want_rows?: boolean };
            const parsed = JSON.parse(body) as {
              requests?: {
                type: string;
                sql_id?: number;
                sql?: string;
                stmt?: HranaStmt;
                batch?: { steps?: { condition?: HranaCond; stmt: HranaStmt }[] };
              }[];
            };
            const resolveSql = (stmt: HranaStmt): string =>
              stmt.sql ?? (typeof stmt.sql_id === 'number' ? sqlStore.get(stmt.sql_id) || '' : '');
            const evalCond = (cond: HranaCond | undefined, okSteps: boolean[]): boolean => {
              if (!cond) return true;
              if (cond.type === 'ok' && typeof cond.step === 'number') return Boolean(okSteps[cond.step]);
              if (cond.type === 'not' && cond.cond) return !evalCond(cond.cond, okSteps);
              return true;
            };
            const results = (parsed.requests || []).map((r) => {
              if (r.type === 'store_sql' && typeof r.sql_id === 'number' && typeof r.sql === 'string') {
                sqlStore.set(r.sql_id, r.sql);
                return { type: 'ok', response: { type: 'store_sql' } };
              }
              if (r.type === 'execute' && r.stmt) {
                return {
                  type: 'ok',
                  response: { type: 'execute', result: execStmtOnSqlite({ ...r.stmt, sql: resolveSql(r.stmt) }) },
                };
              }
              if (r.type === 'batch' && r.batch) {
                const steps = r.batch.steps || [];
                const stepResults: unknown[] = [];
                const stepErrors: unknown[] = [];
                const okSteps: boolean[] = [];
                for (const step of steps) {
                  if (!evalCond(step.condition, okSteps)) {
                    stepResults.push(null);
                    stepErrors.push(null);
                    okSteps.push(false);
                    continue;
                  }
                  const resObj = execStmtOnSqlite({ ...step.stmt, sql: resolveSql(step.stmt) });
                  stepResults.push(resObj);
                  stepErrors.push(null);
                  okSteps.push(true);
                }
                return {
                  type: 'ok',
                  response: { type: 'batch', result: { step_results: stepResults, step_errors: stepErrors } },
                };
              }
              return { type: 'ok', response: { type: r.type } };
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ baton: null, base_url: null, results }));
          } catch (e: unknown) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: (e as Error).message }));
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => hranaServer.listen(0, '127.0.0.1', resolve));
    const hranaAddr = hranaServer.address() as net.AddressInfo;
    try {
      const prodValidStore = new WorldStore(TEMP_DB, 42817, {
        nodeEnv: 'production',
        tursoUrl: `http://127.0.0.1:${hranaAddr.port}`,
        tursoAuthToken: 'synthetic-smoke-token',
      });
      await prodValidStore.init();
      assert.equal(prodValidStore.getStorageMode(), 'turso');
      assert.equal(prodValidStore.getWorldSeed(), 42817);
      await prodValidStore.close();
      console.log('   ✓ Production DB enforcement & Turso initialization verified.');
    } finally {
      hranaServer.close();
      hranaDb.close();
    }

    console.log('\nALL BACKEND SMOKE TESTS PASSED.');
  } finally {
    try {
      await server.shutdown();
    } catch {
      // Ignore already closed
    }
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }
}

run().catch((err: unknown) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
