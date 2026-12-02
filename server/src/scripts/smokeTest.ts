/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { BlockType } from '../types/world.js';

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
    const roomA = await clientA.joinOrCreate('global_world', {
      nickname: 'Alice',
      playerKey: 'smoke_alice_001',
    });
    const roomB = await clientB.joinOrCreate('global_world', {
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

    let aliceWelcome: any = null;
    let aliceErrors: string[] = [];
    let bobReceivedBatches: any[] = [];
    let aliceReceivedBatches: any[] = [];
    let aliceAcks: any[] = [];
    let bobAcks: any[] = [];
    let aliceRejects: any[] = [];
    let aliceTntPrimed: any[] = [];
    let aliceTntExplosions: any[] = [];
    let aliceReceivedChats: any[] = [];
    let bobReceivedChats: any[] = [];

    roomA.onMessage('welcome', (msg) => {
      aliceWelcome = msg;
    });
    roomA.onMessage('error_notice', (msg) => {
      aliceErrors.push(msg.message);
    });
    roomA.onMessage('chat_message', (msg) => {
      aliceReceivedChats.push(msg);
    });
    roomB.onMessage('chat_message', (msg) => {
      bobReceivedChats.push(msg);
    });
    roomA.onMessage('block_batch', (msg) => {
      aliceReceivedBatches.push(msg);
    });
    roomB.onMessage('block_batch', (msg) => {
      bobReceivedBatches.push(msg);
    });
    roomA.onMessage('block_ack', (msg) => {
      aliceAcks.push(msg);
    });
    roomB.onMessage('block_ack', (msg) => {
      bobAcks.push(msg);
    });
    roomA.onMessage('block_reject', (msg) => {
      aliceRejects.push(msg);
    });
    roomA.onMessage('tnt_primed', (msg) => {
      aliceTntPrimed.push(msg);
    });
    roomA.onMessage('tnt_explode', (msg) => {
      aliceTntExplosions.push(msg);
    });

    roomA.send('request_welcome');
    await delay(150);
    assert.ok(aliceWelcome, 'Expected welcome payload for Alice');
    assert.equal(aliceWelcome.gameMode, 'survival');
    assert.equal(aliceWelcome.role, 'player');
    assert.equal((roomA.state as any).players.size, 2);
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
    const aliceState = (roomB.state as any).players.get(roomA.sessionId);
    assert.ok(aliceState);
    assert.equal(Math.round(aliceState.x), 5);
    assert.equal(aliceState.isFlying, false);
    console.log('   ✓ Movement synchronized and Creative flight denied for normal player.');

    // Normal player attempts admin_mode -> must be rejected
    roomA.send('admin_mode', { gameMode: 'creative', isFlying: true });
    await delay(100);
    assert.ok(aliceErrors.some((e) => e.toLowerCase().includes('admin')));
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
      bobReceivedBatches.some((batch) =>
        (batch.changes || []).some((b: any) => b.x === 6 && b.y === 42 && b.z === 6 && b.type === BlockType.OAK_PLANKS)
      ),
      'Bob should receive Alice block placement'
    );
    assert.ok(
      aliceAcks.some((ack) =>
        typeof ack.seq === 'number' &&
        (ack.changes || []).some((b: any) => b.x === 6 && b.y === 42 && b.z === 6 && b.type === BlockType.OAK_PLANKS)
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
      aliceReceivedBatches.some((batch) =>
        (batch.changes || []).some((b: any) => b.x === 7 && b.y === 42 && b.z === 6 && b.type === BlockType.AIR)
      ),
      'Alice should receive Bob single-block break'
    );
    console.log('   ✓ Single-block place & break synchronized with ACK/seq.');

    // 2) Vein Miner batched break sync
    bobReceivedBatches = [];
    const veinChanges = [
      { x: 4, y: 42, z: 6, type: BlockType.AIR },
      { x: 4, y: 43, z: 6, type: BlockType.AIR },
      { x: 3, y: 43, z: 6, type: BlockType.AIR },
    ];
    roomA.send('block_batch', { changes: veinChanges, source: 'vein' });
    await delay(120);
    assert.ok(
      bobReceivedBatches.some(
        (batch) =>
          batch.source === 'vein' &&
          (batch.changes || []).length === 3 &&
          batch.changes.some((b: any) => b.x === 3 && b.y === 43 && b.z === 6 && b.type === BlockType.AIR)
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
      bobReceivedBatches.some((b) => b.source === 'fluid' && b.changes.some((c: any) => c.type === BlockType.WATER))
    );
    assert.ok(
      bobReceivedBatches.some((b) => b.source === 'gravity' && b.changes.some((c: any) => c.type === BlockType.SAND))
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
      aliceRejects.some((r) => (r.changes || []).some((c: any) => c.x === 80 && c.z === 80)),
      'Out-of-reach edit must trigger block_reject'
    );
    assert.ok(
      aliceRejects.some((r) => (r.changes || []).some((c: any) => c.y === 0)),
      'y=0 floor edit must trigger block_reject'
    );
    assert.ok(
      aliceRejects.some((r) => (r.changes || []).some((c: any) => c.x === bedrockX && c.y === bedrockY && c.z === bedrockZ)),
      'Deterministic y<=4 bedrock edit must trigger block_reject'
    );
    assert.ok(
      aliceRejects.some((r) => String(r.reason || '').toLowerCase().includes('worldedit')),
      'Non-admin WorldEdit batch must trigger block_reject'
    );
    console.log('   ✓ Server validation enforced reach, y<=4 bedrock protection, and admin-only WorldEdit.');

    // 5) TNT restriction inside spawn protection (< 24 blocks)
    aliceErrors = [];
    roomA.send('move', { x: 5, y: 42, z: 6, yaw: 0, pitch: 0, isMoving: false, isFlying: false });
    await delay(60);
    roomA.send('tnt_ignite', { x: 6, y: 42, z: 7 });
    await delay(100);
    assert.ok(aliceErrors.some((e) => e.toLowerCase().includes('tnt')));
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
      aliceTntPrimed.some((t) => t.x === 30 && t.y === 6 && t.z === 30),
      'tnt_primed should broadcast'
    );
    assert.ok(
      aliceReceivedBatches.some(
        (b) => b.source === 'tnt' && (b.changes || []).some((c: any) => c.x === 30 && c.y === 6 && c.z === 30 && c.type === BlockType.AIR)
      ),
      'Ignited TNT block should immediately clear to AIR across clients'
    );

    // Wait for server 2500ms fuse detonation
    await delay(2650);
    assert.ok(
      aliceTntExplosions.some((e) => e.x === 30 && e.y === 6 && e.z === 30),
      'tnt_explode should broadcast after fuse'
    );
    const tntCraterBatch = aliceReceivedBatches.find(
      (b) => b.source === 'tnt' && (b.changes || []).length > 10
    );
    assert.ok(tntCraterBatch, 'Controlled TNT crater block_batch should broadcast');
    assert.ok(
      tntCraterBatch.changes.every((c: any) => c.y > 4),
      'TNT crater must strictly protect bedrock layer (y <= 4)'
    );
    console.log('   ✓ Controlled TNT primed, exploded, synced crater, and protected y<=4 bedrock.');

    // 7) Admin enables Creative flight, runs large batched WorldEdit (125 blocks) + worldedit command
    roomB.send('admin_mode', { gameMode: 'creative', isFlying: true });
    aliceReceivedBatches = [];
    const largeEdit: any[] = [];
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
    const bobState = (roomA.state as any).players.get(roomB.sessionId);
    assert.equal(bobState.gameMode, 'creative');
    assert.equal(bobState.isFlying, true);
    const receivedWorldEditCount = aliceReceivedBatches
      .filter((b) => b.source === 'worldedit')
      .reduce((acc, b) => acc + (b.changes || []).length, 0);
    assert.ok(receivedWorldEditCount >= 133, `Expected >=133 WorldEdit blocks, got ${receivedWorldEditCount}`);
    console.log('   ✓ Admin enabled Creative flight and synced large batched WorldEdit.');

    // 8) Simultaneous edits at exact same coordinate (10, 42, 10) -> converge to highest seq winner
    roomA.send('move', { x: 10, y: 42, z: 10, yaw: 0, pitch: 0, isMoving: false, isFlying: false });
    await delay(60);
    aliceReceivedBatches = [];
    bobReceivedBatches = [];
    aliceAcks = [];
    bobAcks = [];

    const aliceTimeline = new Map<string, { seq: number; type: number }>();
    const bobTimeline = new Map<string, { seq: number; type: number }>();
    const recordWinner = (map: Map<string, { seq: number; type: number }>, seq: number, changes: any[]) => {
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
    assert.ok(aliceErrors.some((e) => e.toLowerCase().includes('empty')));
    assert.equal(bobReceivedChats.length, 0, 'Empty chat must not broadcast');

    // Normal player message
    roomA.send('chat', { text: 'Hello global world!' });
    await delay(100);
    const aliceMsgOnBob = bobReceivedChats.find((c) => c.message === 'Hello global world!');
    assert.ok(aliceMsgOnBob, 'Bob should receive Alice chat message in real time');
    assert.equal(aliceMsgOnBob.role, 'player');
    assert.ok(typeof aliceMsgOnBob.createdAt === 'number' && aliceMsgOnBob.createdAt > 0);

    // Rate limit & duplicate spam block
    aliceErrors = [];
    roomA.send('chat', { text: 'Hello global world!' });
    await delay(100);
    assert.ok(aliceErrors.some((e) => e.toLowerCase().includes('slow down') || e.toLowerCase().includes('duplicate')));

    // Admin chat message & 200-char clamp verification
    const overlongText = 'A'.repeat(250);
    roomB.send('chat', { text: overlongText });
    await delay(120);
    const adminMsgOnAlice = aliceReceivedChats.find((c) => c.senderName === 'AdminBob' && !c.isSystem);
    assert.ok(adminMsgOnAlice, 'Alice should receive AdminBob chat message');
    assert.equal(adminMsgOnAlice.role, 'admin', 'Admin message must carry role=admin');
    assert.equal(adminMsgOnAlice.message.length, 200, 'Chat message must be capped at 200 characters');

    // Verify online player count updates when Bob leaves
    assert.equal((roomA.state as any).onlineCount, 2);
    await roomB.leave();
    await delay(140);
    assert.equal((roomA.state as any).players.size, 1);
    assert.equal((roomA.state as any).onlineCount, 1);
    assert.ok(
      aliceReceivedChats.some((c) => c.isSystem && String(c.message).includes('AdminBob left')),
      'Leave notice should broadcast when player disconnects'
    );
    console.log('   ✓ Global chat, 200-char cap, empty/spam guards, admin badge role, and live roster leave verified.');

    // 10) Player state saving (health, hunger, 36-slot inventoryJson)
    const testInv = new Array(36).fill(null);
    testInv[0] = { id: 'diamond_pickaxe', count: 1, durability: 1400, maxDurability: 1561 };
    testInv[1] = { id: 'oak_planks', count: 48 };
    const serializedTestInv = JSON.stringify(testInv);
    roomA.send('save_player_state', {
      health: 15,
      hunger: 17,
      inventoryJson: serializedTestInv,
    });
    await delay(120);

    // 10b) Duplicate playerKey prevention: rejoining with Alice's playerKey evicts the old session cleanly
    let staleCloseCode: number | null = null;
    roomA.onLeave((code) => {
      staleCloseCode = code;
    });
    const clientADup = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomADup = await clientADup.joinOrCreate('global_world', {
      nickname: 'Alice',
      playerKey: 'smoke_alice_001',
    });
    await delay(180);
    assert.equal(staleCloseCode, 4000, 'Stale session with same playerKey must close with code 4000');
    assert.equal((roomADup.state as any).players.size, 1, 'Duplicate playerKey must not create 2 players');
    assert.equal((roomADup.state as any).onlineCount, 1, 'onlineCount must stay 1 after stale session eviction');
    console.log('   ✓ Duplicate playerKey eviction prevents ghost players and preserves single session.');

    // Disconnect remaining client and restart server to test SQLite persistence across restarts
    await roomADup.leave();
    await server.shutdown();
    console.log('2) Restarting server against same SQLite database...');

    server = await startMultiplayerServer(TEST_PORT);
    const clientA2 = new Client(`http://127.0.0.1:${TEST_PORT}`);
    const roomA2 = await clientA2.joinOrCreate('global_world', {
      nickname: 'Alice',
      playerKey: 'smoke_alice_001',
    });

    let welcomeAfterRestart: any = null;
    let persistedMods: any[] = [];
    roomA2.onMessage('welcome', (msg) => {
      welcomeAfterRestart = msg;
    });
    roomA2.onMessage('chunk_mods', (msg) => {
      persistedMods = msg.blocks;
    });

    roomA2.send('request_welcome');
    await delay(150);
    assert.ok(welcomeAfterRestart);
    assert.equal(Math.round(welcomeAfterRestart.spawn.x), 10);
    assert.equal(Math.round(welcomeAfterRestart.spawn.z), 10);
    assert.equal(welcomeAfterRestart.health, 15, 'Persisted health must survive server restart');
    assert.equal(welcomeAfterRestart.hunger, 17, 'Persisted hunger must survive server restart');
    assert.equal(welcomeAfterRestart.inventoryJson, serializedTestInv, 'Persisted inventoryJson must survive server restart');
    assert.ok(welcomeAfterRestart.modifiedBlockCount >= 140);

    roomA2.send('request_chunk_mods', {
      chunks: [
        { cx: 0, cz: 0 },
        { cx: 1, cz: 1 },
      ],
    });
    await delay(150);
    assert.ok(
      persistedMods.some((b) => b.x === 6 && b.y === 42 && b.z === 6 && b.type === BlockType.OAK_PLANKS),
      'Persisted player build must survive server restart'
    );
    assert.ok(
      persistedMods.some((b) => b.x === 20 && b.y === 40 && b.z === 20 && b.type === BlockType.STONE_BRICKS),
      'Persisted WorldEdit blocks must survive server restart'
    );
    assert.ok(
      persistedMods.some((b) => b.x === 29 && b.y === 44 && b.z === 29 && b.type === BlockType.QUARTZ_BLOCK),
      'Persisted large batched WorldEdit must survive server restart'
    );
    assert.ok(
      persistedMods.some((b) => b.x === 10 && b.y === 42 && b.z === 10 && b.type === simultaneousWinningType),
      'Simultaneous edit winner in SQLite must match converged seq winner'
    );
    assert.ok(
      persistedMods.some((b) => b.x === 30 && b.y === 6 && b.z === 30 && b.type === BlockType.AIR),
      'Controlled TNT crater must persist across server restart'
    );
    const restartedChat = Array.from((roomA2.state as any).chatMessages || []) as any[];
    assert.ok(
      restartedChat.some((m) => m.message === 'Hello global world!' && m.senderName === 'Alice'),
      'Persisted player chat history must survive server restart'
    );
    assert.ok(
      restartedChat.some((m) => m.senderName === 'AdminBob' && m.role === 'admin' && m.message.length === 200),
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
    const largeTursoBatch = [];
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
      const tursoRoom = await tursoClient.joinById('main_public_world', {
        nickname: 'TursoHero',
        playerKey: 'turso_player_1',
        adminPasscode: TEST_ADMIN_PASSCODE,
      });

      let tursoWelcome: any = null;
      let tursoMods: any[] = [];
      tursoRoom.onMessage('welcome', (m) => {
        tursoWelcome = m;
      });
      tursoRoom.onMessage('chunk_mods', (m) => {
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

      assert.ok(tursoWelcome, 'Expected welcome from Turso-backed Colyseus room');
      assert.equal(tursoWelcome.role, 'admin');
      assert.equal(tursoWelcome.gameMode, 'creative');
      assert.equal(tursoWelcome.isFlying, true);
      assert.equal(tursoWelcome.health, 18);
      assert.equal(tursoWelcome.inventoryJson, serializedTestInv);
      assert.ok(Math.abs(tursoWelcome.timeOfDay - 0.75) < 0.01);
      assert.equal(tursoMods.length, 310, 'All 310 batched Turso blocks must reload cleanly');
      const tursoChat = Array.from((tursoRoom.state as any).chatMessages || []) as any[];
      assert.ok(
        tursoChat.some((m) => m.message === 'Turso persistence check OK!' && m.role === 'admin'),
        'Persisted Turso chat message must hydrate into GlobalWorldState'
      );

      await tursoRoom.leave();
      console.log('   ✓ Turso (@libsql/client) schema, multi-batch transactions, player vitals, and chat verified.');
    } finally {
      await tursoServer.shutdown();
      SERVER_CONFIG.tursoDatabaseUrl = '';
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

run().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
