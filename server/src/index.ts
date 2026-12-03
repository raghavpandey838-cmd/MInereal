/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import cors from 'cors';
import express, { type Application, type Request, type Response } from 'express';
import { matchMaker, Server, WebSocketTransport } from 'colyseus';
import { SERVER_CONFIG } from './config.js';
import { WorldStore } from './persistence/WorldStore.js';
import { GlobalWorldRoom } from './rooms/GlobalWorldRoom.js';
import { AntiGriefGuard } from './security/AntiGrief.js';

export interface StartedServer {
  gameServer: Server;
  worldStore: WorldStore;
  port: number;
  shutdown: () => Promise<void>;
}

export async function startMultiplayerServer(portOverride?: number): Promise<StartedServer> {
  const port = portOverride ?? SERVER_CONFIG.port;
  const worldStore = new WorldStore(SERVER_CONFIG.dbPath, SERVER_CONFIG.worldSeed, {
    tursoUrl: SERVER_CONFIG.tursoDatabaseUrl,
    tursoAuthToken: SERVER_CONFIG.tursoAuthToken,
    nodeEnv: SERVER_CONFIG.nodeEnv,
  });
  await worldStore.init();
  const antiGrief = new AntiGriefGuard();

  const allowedOrigins = new Set(SERVER_CONFIG.corsOrigins);

  const gameServer = new Server({
    greet: false,
    gracefullyShutdown: false,
    transport: new WebSocketTransport({
      pingInterval: 5000,
      pingMaxRetries: 3,
    }),
    express: (app: Application): void => {
      app.set('trust proxy', 1);
      app.use(
        cors({
          origin: (
            origin: string | undefined,
            callback: (err: Error | null, allow?: boolean) => void
          ): void => {
            if (!origin) {
              callback(null, true);
              return;
            }
            if (allowedOrigins.has(origin)) {
              callback(null, true);
              return;
            }
            try {
              const parsed = new URL(origin);
              if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.github.io')) {
                callback(null, true);
                return;
              }
            } catch {
              // Invalid origin header falls through to rejection
            }
            callback(new Error(`Origin ${origin} not allowed by CORS`));
          },
          methods: ['GET', 'POST', 'OPTIONS'],
          credentials: false,
        })
      );

      app.use(express.json({ limit: '64kb' }));

      app.get('/health', (_req: Request, res: Response): void => {
        const room = matchMaker.getLocalRoomById(SERVER_CONFIG.globalRoomId);
        res.json({
          status: 'ok',
          worldId: SERVER_CONFIG.globalRoomId,
          storageMode: worldStore.getStorageMode(),
          onlinePlayers: room ? room.clients.length : 0,
          maxPlayers: SERVER_CONFIG.maxPlayers,
          worldSeed: worldStore.getWorldSeed(),
          modifiedBlocks: worldStore.getModifiedBlockCount(),
        });
      });

      app.get('/api/world/info', (_req: Request, res: Response): void => {
        const room = matchMaker.getLocalRoomById(SERVER_CONFIG.globalRoomId);
        res.json({
          roomName: SERVER_CONFIG.globalRoomName,
          roomId: SERVER_CONFIG.globalRoomId,
          storageMode: worldStore.getStorageMode(),
          worldSeed: worldStore.getWorldSeed(),
          timeOfDay: worldStore.getTimeOfDay(),
          onlinePlayers: room ? room.clients.length : 0,
          maxPlayers: SERVER_CONFIG.maxPlayers,
          defaultGameMode: SERVER_CONFIG.defaultGameMode,
          modifiedBlockCount: worldStore.getModifiedBlockCount(),
        });
      });
    },
  });

  // Register ONE shared public world type with injected persistent store and anti-grief guard
  gameServer.define(SERVER_CONFIG.globalRoomName, GlobalWorldRoom, {
    worldStore,
    antiGrief,
  });

  await gameServer.listen(port, SERVER_CONFIG.host);

  // Pre-create the single persistent public world immediately on boot
  const existing = matchMaker.getLocalRoomById(SERVER_CONFIG.globalRoomId);
  if (!existing) {
    await matchMaker.createRoom(SERVER_CONFIG.globalRoomName, {
      worldStore,
      antiGrief,
    });
  }

  console.log(
    `[MInereal Multiplayer] Global World online at ws://${SERVER_CONFIG.host}:${port} ` +
      `(roomId=${SERVER_CONFIG.globalRoomId}, seed=${worldStore.getWorldSeed()}, storage=${worldStore.getStorageMode()})`
  );
  if (!SERVER_CONFIG.adminPasscode) {
    console.warn(
      '[MInereal Multiplayer] ADMIN_PASSCODE is unset — admin privileges are disabled until configured in environment.'
    );
  }

  const shutdown = async () => {
    try {
      await gameServer.gracefullyShutdown(false);
    } finally {
      await worldStore.close();
    }
  };

  return { gameServer, worldStore, port, shutdown };
}

// Start directly when executed as main entrypoint
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isDirectRun) {
  startMultiplayerServer()
    .then(({ shutdown }) => {
      const handleSignal = async () => {
        await shutdown();
        process.exit(0);
      };
      process.on('SIGINT', handleSignal);
      process.on('SIGTERM', handleSignal);
    })
    .catch((err: unknown) => {
      console.error('[MInereal Multiplayer] Fatal startup error:', err);
      process.exit(1);
    });
}
