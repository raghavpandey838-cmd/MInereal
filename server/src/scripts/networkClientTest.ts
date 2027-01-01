/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { createServerDefaultCustomization } from '../customization/catalog.js';

async function completeClientProfile(client: any, name: string): Promise<void> {
  const safeName = name.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 18) || 'NetTester';
  client.sendSaveCustomization({
    ...createServerDefaultCustomization(safeName, 'player'),
    displayName: safeName,
  });
  await new Promise((r) => setTimeout(r, 120));
}
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BlockType } from '../types/world.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'minereal-nettest-'));
const TEMP_DB = path.join(TEMP_DIR, 'nettest.sqlite');
const TEST_PORT = 2602;
const PROXY_PORT = 2603;
const TEST_ADMIN_PASSCODE = 'NetTestAdminSecret!99';

process.env.PORT = String(TEST_PORT);
process.env.HOST = '127.0.0.1';
process.env.DB_PATH = TEMP_DB;
process.env.TURSO_DATABASE_URL = '';
process.env.ADMIN_PASSCODE = TEST_ADMIN_PASSCODE;
process.env.WORLD_SEED = '42817';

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

function createMemoryStorage(initialKey?: string): Storage {
  const store = new Map<string, string>();
  if (initialKey) {
    store.set('minereal_mp_player_key_v1', initialKey);
  }
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

async function run(): Promise<void> {
  const networkTsPath = path.resolve(process.cwd(), '../src/game/network.ts');
  const networkMod = await import(pathToFileURL(networkTsPath).href);
  const {
    MultiplayerClient,
    resolveMultiplayerEndpoint,
    resolveHealthCheckHttpUrl,
  } = networkMod as {
    MultiplayerClient: any;
    resolveMultiplayerEndpoint: (overrideRaw?: string) => string;
    resolveHealthCheckHttpUrl: (wsEndpoint: string) => string;
  };

  const { startMultiplayerServer } = await import('../index.js');

  console.log('1) Verifying WSS URL normalization & Mixed Content upgrade...');
  assert.equal(
    resolveMultiplayerEndpoint('https://mp.example.com/'),
    'wss://mp.example.com'
  );
  assert.equal(
    resolveMultiplayerEndpoint('HTTPS://mp.example.com'),
    'wss://mp.example.com'
  );
  assert.equal(
    resolveMultiplayerEndpoint('http://localhost:2567/'),
    'ws://localhost:2567'
  );
  assert.equal(resolveMultiplayerEndpoint('ftp://invalid.example.com'), '');

  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    location: { protocol: 'https:', hostname: 'player.github.io' },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  try {
    assert.equal(
      resolveMultiplayerEndpoint('ws://mp.example.com/'),
      'wss://mp.example.com',
      'HTTPS pages must upgrade non-local ws:// to wss://'
    );
    assert.equal(
      resolveMultiplayerEndpoint('ws://localhost:2567/'),
      'ws://localhost:2567',
      'Localhost ws:// must remain ws:// even under HTTPS check'
    );
    assert.equal(
      resolveHealthCheckHttpUrl('wss://mp.example.com/custom'),
      'https://mp.example.com/health'
    );
  } finally {
    (globalThis as any).window = prevWindow;
  }
  console.log('   ✓ Endpoint & HTTPS->WSS normalization verified.');

  console.log('2) Verifying concurrent connect deduplication & superseded connection lock...');
  let server = await startMultiplayerServer(TEST_PORT);

  const prevStorage = (globalThis as any).localStorage;
  try {
    (globalThis as any).localStorage = createMemoryStorage('nettest_conc_user_001');
    const concClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
    const [w1, w2] = await Promise.all([
      concClient.connect('ConcUser'),
      concClient.connect('ConcUser'),
    ]);
    assert.equal(w1.roomId, 'main_public_world');
    assert.equal(w2.roomId, 'main_public_world');
    await delay(100);
    const healthAfterConcurrent = (await (
      await fetch(`http://127.0.0.1:${TEST_PORT}/health`)
    ).json()) as Record<string, unknown>;
    assert.equal(
      healthAfterConcurrent.onlinePlayers,
      1,
      'Simultaneous identical connect() calls must only create 1 room session'
    );
    await concClient.disconnect();

    // Conflicting rapid connect calls (superseded first call)
    (globalThis as any).localStorage = createMemoryStorage('nettest_superseded_001');
    const rapidClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
    const firstAttempt = rapidClient.connect('FirstName').catch(() => null);
    const secondAttempt = rapidClient.connect('SecondName');
    const [, secondWelcome] = await Promise.all([firstAttempt, secondAttempt]);
    assert.equal(secondWelcome.roomId, 'main_public_world');
    assert.equal(rapidClient.isConnected(), true);
    const healthAfterRapid = (await (
      await fetch(`http://127.0.0.1:${TEST_PORT}/health`)
    ).json()) as Record<string, unknown>;
    assert.equal(
      healthAfterRapid.onlinePlayers,
      1,
      'Rapid superseded connect() calls must never leak duplicate rooms'
    );
    await rapidClient.disconnect();
    console.log('   ✓ Concurrent and superseded connect() calls never create duplicate rooms.');

    console.log('3) Verifying disconnect() mid-connection cancels pending attempt cleanly...');
    const stallServer = http.createServer((req, res) => {
      if (req.url === '/health') {
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(503);
            res.end('Waking up');
          }
        }, 4000);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      res.writeHead(503);
      res.end('Unavailable');
    });
    await new Promise<void>((resolve) => stallServer.listen(0, '127.0.0.1', resolve));
    const stallAddr = stallServer.address() as net.AddressInfo;

    (globalThis as any).localStorage = createMemoryStorage('nettest_abort_001');
    const abortClient = new MultiplayerClient({}, `ws://127.0.0.1:${stallAddr.port}`);
    const pendingAbort = abortClient.connect('AbortPlayer');
    let rejected = false;
    pendingAbort.catch(() => {
      rejected = true;
    });
    await delay(80);
    await abortClient.disconnect();
    assert.equal(rejected, true, 'In-flight connect() must reject when disconnect() cancels it');
    assert.equal(abortClient.getStatus(), 'disconnected');
    assert.equal(abortClient.isConnected(), false);
    stallServer.close();
    console.log('   ✓ disconnect() cancels in-flight connect() and prevents lingering sessions.');

    console.log('4) Verifying server restart lastAppliedSeq reset & duplicate avatar/player prevention...');
    const aliceBatches: any[] = [];
    const bobBatches: any[] = [];
    const bobReconnectedWelcomes: any[] = [];
    const bobRosters: any[][] = [];
    const bobStatuses: string[] = [];

    (globalThis as any).localStorage = createMemoryStorage('nettest_alice_key_01');
    const clientAlice = new MultiplayerClient(
      {
        onBlockBatch: (changes: any[]) => aliceBatches.push(...changes),
      },
      `http://127.0.0.1:${TEST_PORT}`
    );
    await clientAlice.connect('AliceNet');
    await completeClientProfile(clientAlice, 'AliceNet');

    (globalThis as any).localStorage = createMemoryStorage('nettest_bob_key_02');
    const clientBob = new MultiplayerClient(
      {
        onStatusChange: (status: string) => bobStatuses.push(status),
        onBlockBatch: (changes: any[]) => bobBatches.push(...changes),
        onReconnected: (welcome: any) => bobReconnectedWelcomes.push(welcome),
        onPlayersRosterChange: (roster: any[]) => bobRosters.push(roster),
      },
      `http://127.0.0.1:${TEST_PORT}`
    );
    await clientBob.connect('BobNet');
    await completeClientProfile(clientBob, 'BobNet');

    // Move Alice near (10, 42, 10) and execute 4 edits so Bob's lastAppliedSeq('10,42,10') >= 4
    clientAlice.sendMove({
      x: 10,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isSneaking: false,
      isMining: false,
      isFlying: false,
      hasArmor: false,
      hasHelmet: false,
      heldItem: 'oak_planks',
    });
    await delay(100);

    const sequenceTypes = [
      BlockType.OAK_PLANKS,
      BlockType.COBBLESTONE,
      BlockType.BRICKS,
      BlockType.STONE_BRICKS,
    ];
    for (const blockType of sequenceTypes) {
      clientAlice.sendBlockUpdate(10, 42, 10, blockType);
      await delay(60);
    }
    await waitForCondition(
      () => bobBatches.some((c) => c.x === 10 && c.y === 42 && c.z === 10 && c.type === BlockType.STONE_BRICKS),
      3000,
      'Bob receives 4th edit before server restart'
    );

    // Simulate server crash/restart: clientAlice disconnects, server shuts down while clientBob remains active
    await clientAlice.disconnect();
    await server.shutdown();

    await waitForCondition(
      () => bobStatuses.includes('reconnecting'),
      3000,
      'Bob enters reconnecting state when server drops'
    );

    // Wait briefly so Bob logs at least 1 failed reconnect while server is down, proving recovery after failures
    await waitForCondition(
      () => clientBob.getReconnectAttempts() >= 1,
      4000,
      'Bob experiences reconnect failure while server is down'
    );

    // Restart server (nextBlockSeq resets to 0!)
    server = await startMultiplayerServer(TEST_PORT);

    // Trigger immediate recovery via retryConnection (also exercises manual/online trigger)
    (globalThis as any).localStorage = createMemoryStorage('nettest_bob_key_02');
    await clientBob.retryConnection();
    await waitForCondition(
      () => clientBob.isConnected() && bobReconnectedWelcomes.length >= 1,
      5000,
      'Bob reconnects cleanly after server restart'
    );

    // Reconnect Alice on fresh server
    (globalThis as any).localStorage = createMemoryStorage('nettest_alice_key_01');
    await clientAlice.connect('AliceNet');
    await delay(120);

    // Verify no duplicate players on restarted server
    const latestRoster = bobRosters[bobRosters.length - 1] || [];
    assert.equal(latestRoster.length, 2, 'Roster after restart must have exactly 2 players (no duplicates)');

    // Alice modifies (10, 42, 10) on restarted server -> server assigns seq = 1 (< old seq 4!)
    bobBatches.length = 0;
    clientAlice.sendMove({
      x: 10,
      y: 42,
      z: 10,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isSneaking: false,
      isMining: false,
      isFlying: false,
      hasArmor: false,
      hasHelmet: false,
      heldItem: 'diamond_block',
    });
    await delay(80);
    clientAlice.sendBlockUpdate(10, 42, 10, BlockType.DIAMOND_BLOCK);

    await waitForCondition(
      () => bobBatches.some((c) => c.x === 10 && c.y === 42 && c.z === 10 && c.type === BlockType.DIAMOND_BLOCK),
      3000,
      'Bob applies new seq=1 block update after server restart (lastAppliedSeq reset)'
    );

    await clientAlice.disconnect();
    await clientBob.disconnect();
    console.log('   ✓ Server restart lastAppliedSeq reset, reconnect after failures, and duplicate player prevention passed.');

    console.log('5) Verifying cold-start 503 wake retries & browser online auto-recovery...');
    let healthHits = 0;
    const proxyServer = http.createServer((req, res) => {
      if (req.url === '/health') {
        healthHits++;
        if (healthHits <= 2) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'starting' }));
          return;
        }
      }
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: TEST_PORT,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res, { end: true });
        }
      );
      proxyReq.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(proxyReq, { end: true });
    });

    proxyServer.on('upgrade', (req, clientSocket, head) => {
      const serverSocket = net.connect(TEST_PORT, '127.0.0.1', () => {
        const headers = Object.entries(req.headers)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
          .join('\r\n');
        serverSocket.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n\r\n`);
        if (head && head.length > 0) serverSocket.write(head);
        serverSocket.pipe(clientSocket);
        clientSocket.pipe(serverSocket);
      });
      serverSocket.on('error', () => clientSocket.destroy());
      clientSocket.on('error', () => serverSocket.destroy());
    });

    await new Promise<void>((resolve) => proxyServer.listen(PROXY_PORT, '127.0.0.1', resolve));

    const windowListeners = new Map<string, Set<() => void>>();
    const prevWin2 = (globalThis as any).window;
    (globalThis as any).window = {
      location: { protocol: 'http:', hostname: '127.0.0.1' },
      addEventListener: (evt: string, fn: () => void) => {
        let set = windowListeners.get(evt);
        if (!set) {
          set = new Set();
          windowListeners.set(evt, set);
        }
        set.add(fn);
      },
      removeEventListener: (evt: string, fn: () => void) => {
        windowListeners.get(evt)?.delete(fn);
      },
    };

    try {
      (globalThis as any).localStorage = createMemoryStorage('nettest_coldstart_03');
      const coldClient = new MultiplayerClient({}, `http://127.0.0.1:${PROXY_PORT}`);
      const coldWelcome = await coldClient.connect('ColdUser');
      assert.equal(coldWelcome.roomId, 'main_public_world');
      assert.ok(healthHits >= 3, `Expected wake check to retry 503 responses (got ${healthHits} hits)`);

      // Simulate server drop + browser 'online' trigger recovery
      await server.shutdown();
      await waitForCondition(
        () => coldClient.getStatus() === 'reconnecting',
        3000,
        'ColdClient transitions to reconnecting on server drop'
      );
      server = await startMultiplayerServer(TEST_PORT);
      for (const listener of windowListeners.get('online') || []) {
        listener();
      }
      await waitForCondition(
        () => coldClient.isConnected(),
        5000,
        'ColdClient recovers via browser online event'
      );

      await coldClient.disconnect();
      assert.equal(
        windowListeners.get('online')?.size ?? 0,
        0,
        'disconnect() must detach window online listeners cleanly'
      );
      console.log('   ✓ Cold-start 503 wake retries & browser online auto-recovery verified.');
    } finally {
      (globalThis as any).window = prevWin2;
      proxyServer.close();
    }

    console.log('6) Verifying MultiplayerClient PvP attack, death, respawn, and roster K/D sync...');
    const pvpHits: any[] = [];
    const pvpDeaths: any[] = [];
    const pvpRespawns: any[] = [];
    let latestPvpRoster: any[] = [];

    (globalThis as any).localStorage = createMemoryStorage('nettest_pvp_attacker_01');
    const pvpAttacker = new MultiplayerClient(
      {
        onPvpHit: (p: any) => pvpHits.push(p),
        onPvpDeath: (p: any) => pvpDeaths.push(p),
        onPlayersRosterChange: (roster: any[]) => {
          latestPvpRoster = roster;
        },
      },
      `http://127.0.0.1:${TEST_PORT}`
    );
    const attackerWelcome = await pvpAttacker.connect('PvpAttacker');
    await completeClientProfile(pvpAttacker, 'PvpAttacker');

    (globalThis as any).localStorage = createMemoryStorage('nettest_pvp_defender_02');
    const pvpDefender = new MultiplayerClient(
      {
        onPvpRespawn: (p: any) => pvpRespawns.push(p),
      },
      `http://127.0.0.1:${TEST_PORT}`
    );
    const defenderWelcome = await pvpDefender.connect('PvpDefender');
    await completeClientProfile(pvpDefender, 'PvpDefender');

    pvpAttacker.sendMove({
      x: 120,
      y: 42,
      z: 120,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isSneaking: false,
      isMining: false,
      isFlying: false,
      hasArmor: false,
      hasHelmet: false,
      heldItem: 'lightning_trident',
    });
    pvpDefender.sendMove({
      x: 121.5,
      y: 42,
      z: 120,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isSneaking: false,
      isMining: false,
      isFlying: false,
      hasArmor: false,
      hasHelmet: false,
      heldItem: 'wooden_sword',
    });
    // Wait for initial 5s spawn protection window to expire before active 2-way PvP exchange
    const waitMs = Math.max(attackerWelcome.spawnProtectionMs ?? 5000, defenderWelcome.spawnProtectionMs ?? 5000) + 150;
    await delay(waitMs);

    pvpDefender.sendPvpAttack(attackerWelcome.sessionId, false);
    await waitForCondition(() => pvpHits.length >= 1, 2000, 'Defender opening attack lands');

    // Attacker responds with lightning_trident crit (18 dmg) + follow-up hit -> kills Defender
    pvpAttacker.sendPvpAttack(defenderWelcome.sessionId, true);
    await waitForCondition(() => pvpHits.length >= 2, 2000, 'Attacker trident crit lands');
    await delay(520);
    pvpAttacker.sendPvpAttack(defenderWelcome.sessionId, false);
    await waitForCondition(() => pvpDeaths.length >= 1, 2000, 'Lethal blow triggers onPvpDeath');

    assert.equal(pvpDeaths[0].killerSessionId, attackerWelcome.sessionId);
    assert.equal(pvpDeaths[0].victimSessionId, defenderWelcome.sessionId);
    assert.equal(pvpDeaths[0].killerKills, 1);

    await waitForCondition(
      () => latestPvpRoster.some((r) => r.sessionId === attackerWelcome.sessionId && r.kills === 1),
      2000,
      'Roster leaderboard updates killer kills'
    );

    // Defender respawns via MultiplayerClient.sendPvpRespawn()
    pvpDefender.sendPvpRespawn();
    await waitForCondition(() => pvpRespawns.length >= 1, 2000, 'Defender receives onPvpRespawn');
    assert.equal(pvpRespawns[0].health, 20);
    assert.ok(pvpRespawns[0].spawnProtectionMs > 0);

    await pvpAttacker.disconnect();
    await pvpDefender.disconnect();
    console.log('   ✓ MultiplayerClient 2-player PvP combat, death, respawn, and roster K/D verified.');

    console.log('7) Verifying MultiplayerClient trailing save flush, ackedClientInvSeq, & onContainerClosed...');
    const invA: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    invA[0] = { id: 'oak_planks', count: 12 };
    const invJsonA = JSON.stringify(invA);

    const invB: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    invB[0] = { id: 'diamond', count: 7 };
    const invJsonB = JSON.stringify(invB);

    (globalThis as any).localStorage = createMemoryStorage('nettest_flush_key_01');
    const flushClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
    await flushClient.connect('FlushTester');
    await completeClientProfile(flushClient, 'FlushTester');
    flushClient.sendPlayerState({ health: 19, hunger: 18, clientInvSeq: 1, inventoryJson: invJsonA }, true);
    await delay(40);
    // Throttled update within 1500ms window must queue and flush cleanly on immediate disconnect()
    flushClient.sendPlayerState({ health: 16, hunger: 15, clientInvSeq: 2, inventoryJson: invJsonB }, false);
    await flushClient.disconnect();

    (globalThis as any).localStorage = createMemoryStorage('nettest_flush_key_01');
    const flushVerifyClosed: any[] = [];
    const flushVerifyInvSyncs: { json: string; acked?: number }[] = [];
    const flushVerifyClient = new MultiplayerClient(
      {
        onContainerClosed: (p: any) => flushVerifyClosed.push(p),
        onInventorySync: (json: string, acked?: number) => flushVerifyInvSyncs.push({ json, acked }),
      },
      `http://127.0.0.1:${TEST_PORT}`
    );
    const flushWelcome = await flushVerifyClient.connect('FlushTester');
    assert.equal(flushWelcome.inventoryJson, invJsonB, 'Disconnect flush must persist latest queued inventoryJson');
    assert.equal(flushWelcome.health, 16, 'Disconnect flush must persist latest queued health');

    (globalThis as any).localStorage = createMemoryStorage('nettest_breaker_02');
    const breakerClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
    await breakerClient.connect('ChestBreaker');
    await completeClientProfile(breakerClient, 'ChestBreaker');

    flushVerifyClient.sendMove({
      x: 44,
      y: 42,
      z: 46,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isSneaking: false,
      isMining: false,
      isFlying: false,
      hasArmor: false,
      hasHelmet: false,
      heldItem: 'diamond',
    });
    breakerClient.sendMove({
      x: 45,
      y: 42,
      z: 46,
      yaw: 0,
      pitch: 0,
      isMoving: false,
      isSneaking: false,
      isMining: false,
      isFlying: false,
      hasArmor: false,
      hasHelmet: false,
      heldItem: 'diamond_pickaxe',
    });
    await delay(100);

    flushVerifyClient.sendPlayerState({ health: 16, hunger: 15, clientInvSeq: 2, inventoryJson: invJsonB }, true);
    await delay(80);
    flushVerifyClient.sendBlockUpdate(44, 42, 44, BlockType.CHEST);
    await delay(100);
    flushVerifyClient.sendContainerOpen(44, 42, 44, 'chest');
    await delay(100);
    flushVerifyClient.sendContainerAction({
      x: 44,
      y: 42,
      z: 44,
      action: 'chest_deposit',
      slotIndex: 0,
    });
    await waitForCondition(
      () => flushVerifyInvSyncs.some((s) => s.acked === 2),
      2000,
      'onInventorySync receives ackedClientInvSeq=2'
    );

    breakerClient.sendBlockUpdate(44, 42, 44, BlockType.AIR);
    await waitForCondition(
      () => flushVerifyClosed.some((c) => c.x === 44 && c.y === 42 && c.z === 44 && c.reason === 'destroyed'),
      2000,
      'onContainerClosed fires when remote player destroys open container'
    );

    await flushVerifyClient.disconnect();
    await breakerClient.disconnect();
    console.log('   ✓ Trailing savePlayerState flush, ackedClientInvSeq, and onContainerClosed verified.');

    console.log('8) Verifying offline/reconnecting sendPlayerState queue survives full room reconnect...');
    const reconnectQueueInv: (Record<string, unknown> | null)[] = new Array(36).fill(null);
    reconnectQueueInv[0] = { id: 'nether_star', count: 1 };
    const reconnectQueueInvJson = JSON.stringify(reconnectQueueInv);

    (globalThis as any).localStorage = createMemoryStorage('nettest_reconn_queue_01');
    let reconnQueueClientRef: any = null;
    const reconnQueueClient = new MultiplayerClient(
      {
        onReconnected: () => {
          assert.equal(
            reconnQueueClientRef.hasPendingPlayerState(),
            true,
            'Pending player state buffered offline must survive establishConnection(isReconnect=true)'
          );
          reconnQueueClientRef.flushPendingPlayerState();
        },
      },
      `http://127.0.0.1:${TEST_PORT}`
    );
    reconnQueueClientRef = reconnQueueClient;
    await reconnQueueClient.connect('QueuePersistUser');
    await completeClientProfile(reconnQueueClient, 'QueuePersistUser');

    // Drop server cleanly, buffer a local state mutation while reconnecting, then restart server and recover
    await server.shutdown();
    await waitForCondition(
      () => reconnQueueClient.getStatus() === 'reconnecting',
      3000,
      'QueuePersistUser enters reconnecting state on server shutdown'
    );
    reconnQueueClient.sendPlayerState(
      {
        health: 12,
        oxygen: 9,
        clientInvSeq: 12,
        inventoryJson: reconnectQueueInvJson,
      },
      true
    );
    assert.equal(
      reconnQueueClient.hasPendingPlayerState(),
      true,
      'sendPlayerState while reconnecting must queue pending payload instead of dropping it'
    );

    server = await startMultiplayerServer(TEST_PORT);
    (globalThis as any).localStorage = createMemoryStorage('nettest_reconn_queue_01');
    await reconnQueueClient.retryConnection();
    await waitForCondition(
      () => reconnQueueClient.isConnected() && !reconnQueueClient.hasPendingPlayerState(),
      5000,
      'Queued offline payload flushes cleanly on reconnect'
    );
    await delay(120);
    await reconnQueueClient.disconnect();

    // Fresh reconnect must confirm server DB received the flushed offline state
    (globalThis as any).localStorage = createMemoryStorage('nettest_reconn_queue_01');
    const reconnVerifyClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
    const reconnVerifyWelcome = await reconnVerifyClient.connect('QueuePersistUser');
    assert.equal(reconnVerifyWelcome.health, 12, 'Reconnected flush must persist health to server');
    assert.equal(reconnVerifyWelcome.oxygen, 9, 'Reconnected flush must persist oxygen to server');
    assert.equal(
      reconnVerifyWelcome.inventoryJson,
      reconnectQueueInvJson,
      'Reconnected flush must persist inventoryJson to server'
    );
    await reconnVerifyClient.disconnect();
    console.log('   ✓ Offline/reconnecting sendPlayerState queue preservation & flush verified.');

    console.log('8) Verifying matchmaking fetch credentials: "omit", headers, payload, fallback & GitHub Pages CORS...');
    const capturedMatchmakeCalls: {
      url: string;
      method: string;
      credentials: RequestInit['credentials'];
      accept: string | null;
      contentType: string | null;
      body: Record<string, unknown> | null;
    }[] = [];
    const origFetch = globalThis.fetch;
    let simulateJoinById404 = false;

    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.includes('/matchmake/')) {
        const headers = new Headers(init?.headers);
        let parsedBody: Record<string, unknown> | null = null;
        if (typeof init?.body === 'string') {
          try {
            parsedBody = JSON.parse(init.body) as Record<string, unknown>;
          } catch {
            parsedBody = null;
          }
        }
        capturedMatchmakeCalls.push({
          url: urlStr,
          method: (init?.method || 'GET').toUpperCase(),
          credentials: init?.credentials,
          accept: headers.get('accept'),
          contentType: headers.get('content-type'),
          body: parsedBody,
        });
        if (simulateJoinById404 && urlStr.includes('/matchmake/joinById/')) {
          simulateJoinById404 = false;
          return new Response(JSON.stringify({ code: 404, error: 'Room not found' }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        }
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      // A) Direct joinById with admin passcode
      (globalThis as any).localStorage = createMemoryStorage('nettest_creds_omit_01');
      const omitClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
      const omitWelcome = await omitClient.connect('OmitUser', TEST_ADMIN_PASSCODE);
      assert.equal(omitWelcome.roomId, 'main_public_world');
      assert.equal(omitWelcome.role, 'admin', 'adminPasscode payload must remain intact for admin auth');
      await omitClient.disconnect();

      assert.equal(capturedMatchmakeCalls.length, 1, 'Expected 1 joinById matchmaking request');
      const joinByIdCall = capturedMatchmakeCalls[0];
      assert.match(joinByIdCall.url, /\/matchmake\/joinById\/main_public_world$/);
      assert.equal(joinByIdCall.method, 'POST');
      assert.equal(joinByIdCall.credentials, 'omit', 'joinById must send credentials: "omit"');
      assert.equal(joinByIdCall.accept, 'application/json');
      assert.equal(joinByIdCall.contentType, 'application/json');
      assert.deepEqual(joinByIdCall.body, {
        nickname: 'OmitUser',
        playerKey: 'nettest_creds_omit_01',
        adminPasscode: TEST_ADMIN_PASSCODE,
      });

      // B) Fallback to joinOrCreate when joinById returns 404
      capturedMatchmakeCalls.length = 0;
      simulateJoinById404 = true;
      (globalThis as any).localStorage = createMemoryStorage('nettest_creds_fb_01');
      const fallbackClient = new MultiplayerClient({}, `http://127.0.0.1:${TEST_PORT}`);
      const fallbackWelcome = await fallbackClient.connect('FallbackUser');
      assert.equal(fallbackWelcome.roomId, 'main_public_world');
      assert.equal(fallbackWelcome.role, 'player');
      await fallbackClient.disconnect();

      assert.equal(capturedMatchmakeCalls.length, 2, 'Expected joinById followed by joinOrCreate fallback');
      assert.match(capturedMatchmakeCalls[0].url, /\/matchmake\/joinById\/main_public_world$/);
      assert.equal(capturedMatchmakeCalls[0].credentials, 'omit');
      const fallbackCall = capturedMatchmakeCalls[1];
      assert.match(fallbackCall.url, /\/matchmake\/joinOrCreate\/global_world$/);
      assert.equal(fallbackCall.method, 'POST');
      assert.equal(fallbackCall.credentials, 'omit', 'joinOrCreate fallback must send credentials: "omit"');
      assert.equal(fallbackCall.accept, 'application/json');
      assert.equal(fallbackCall.contentType, 'application/json');
      assert.deepEqual(fallbackCall.body, {
        nickname: 'FallbackUser',
        playerKey: 'nettest_creds_fb_01',
      });
    } finally {
      globalThis.fetch = origFetch;
    }

    // C) Verify CORS preflight and POST headers for production GitHub Pages origin
    // Note: @colyseus/core 0.18.30 prepends its own request listener ahead of Express for
    // OPTIONS and /matchmake/* routes, emitting DEFAULT_CORS_HEADERS (Access-Control-Allow-Credentials: true).
    const ghOrigin = 'https://example-player.github.io';
    const preflightRes = await fetch(
      `http://127.0.0.1:${TEST_PORT}/matchmake/joinById/main_public_world`,
      {
        method: 'OPTIONS',
        headers: {
          Origin: ghOrigin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type, accept',
        },
      }
    );
    assert.ok(preflightRes.status === 200 || preflightRes.status === 204, `Unexpected preflight status: ${preflightRes.status}`);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), ghOrigin);
    assert.equal(preflightRes.headers.get('access-control-allow-credentials'), 'true');

    // D) Verify Express CORS allowlist on GET /health accepts GitHub Pages and rejects disallowed origins
    const healthAllowedRes = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
      headers: { Origin: ghOrigin },
    });
    assert.equal(healthAllowedRes.status, 200);
    assert.equal(healthAllowedRes.headers.get('access-control-allow-origin'), ghOrigin);

    const healthDisallowedRes = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
      headers: { Origin: 'https://evil.example.net' },
    });
    assert.equal(healthDisallowedRes.status, 500, 'Express CORS allowlist must reject disallowed origin on /health');
    console.log('   ✓ Matchmaking credentials: "omit", headers, payloads, fallback & GitHub Pages CORS verified.');

    console.log('\nALL MULTIPLAYER NETWORK CLIENT TESTS PASSED.');
  } finally {
    (globalThis as any).localStorage = prevStorage;
    try {
      await server.shutdown();
    } catch {
      // Ignore already closed
    }
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('Network client test failed:', err);
  process.exit(1);
});
