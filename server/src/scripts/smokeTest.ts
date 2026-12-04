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
import { type BlockDelta, BlockType, type GameMode, type PlayerRole } from '../types/world.js';

interface WelcomePayload {
  sessionId: string;
  roomId: string;
  worldSeed: number;
  timeOfDay: number;
  role: PlayerRole;
  gameMode: GameMode;
  isFlying: boolean;
  spawn: { x: number; y: number; z: number; yaw: number; pitch: number };
  health: number;
  hunger: number;
  kills?: number;
  deaths?: number;
  isDead?: boolean;
  spawnProtectionMs?: number;
  inventoryJson: string | null;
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
  health: number;
  kills: number;
  deaths: number;
  isDead: boolean;
  isSpawnProtected: boolean;
}

interface SmokeWorldState {
  players: Map<string, SmokePlayerState>;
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
    roomA.send('move', { x: 5, y: 42, z: 6, yaw: 0, pitch: 0, isMoving: false, isFlying: false });
    await delay(60);
    roomA.send('tnt_ignite', { x: 6, y: 42, z: 7 });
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

    // 10) Player state saving (health, hunger, 36-slot inventoryJson)
    const testInv: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    testInv[0] = { id: 'diamond_pickaxe', count: 1, durability: 1400, maxDurability: 1561 };
    testInv[1] = { id: 'oak_planks', count: 48 };
    const serializedTestInv = JSON.stringify(testInv);
    roomA.send('save_player_state', {
      health: 14,
      hunger: 17,
      inventoryJson: serializedTestInv,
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
    assert.equal(Math.round(restartedWelcome.spawn.x), 10);
    assert.equal(Math.round(restartedWelcome.spawn.z), 10);
    assert.equal(restartedWelcome.health, 14, 'Persisted health must survive server restart');
    assert.equal(restartedWelcome.hunger, 17, 'Persisted hunger must survive server restart');
    assert.equal(restartedWelcome.kills, 1, 'Persisted PvP kills must survive server restart');
    assert.equal(restartedWelcome.deaths, 0, 'Persisted PvP deaths must survive server restart');
    assert.equal(restartedWelcome.inventoryJson, serializedTestInv, 'Persisted inventoryJson must survive server restart');
    assert.ok(restartedWelcome.modifiedBlockCount >= 140);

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
    console.log('   ✓ SQLite persistence verified across restart (blocks, vitals, inventory, chat history).');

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
