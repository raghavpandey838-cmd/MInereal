/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Application, type Request, type Response } from 'express';
import { matchMaker, Server, WebSocketTransport } from 'colyseus';
import { SERVER_CONFIG } from './config.js';
import { WorldStore } from './persistence/WorldStore.js';
import { GlobalWorldRoom } from './rooms/GlobalWorldRoom.js';
import { AntiGriefGuard } from './security/AntiGrief.js';
import { getCatalogSummary } from './customization/catalog.js';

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
      pingInterval: 10000,
      pingMaxRetries: 4,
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

      app.get('/api/customization/catalog', (_req: Request, res: Response): void => {
        res.json(getCatalogSummary());
      });

      app.get('/api/profile/status', (req: Request, res: Response): void => {
        const rawKey = typeof req.query.playerKey === 'string' ? req.query.playerKey.trim() : '';
        if (!rawKey || rawKey.length < 8 || rawKey.length > 64) {
          res.status(400).json({ error: 'Invalid playerKey' });
          return;
        }
        const cleanKey = rawKey.replace(/[^a-zA-Z0-9_-]/g, '');
        const existing = worldStore.getPlayer(cleanKey);
        if (!existing) {
          res.json({ exists: false, profileCompleted: false, displayName: null });
          return;
        }
        res.json({
          exists: true,
          profileCompleted: Boolean(existing.profileCompleted),
          displayName: existing.nickname,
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

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (): Promise<void> => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        try {
          await gameServer.gracefullyShutdown(false);
        } finally {
          await worldStore.close();
        }
      })();
    }
    return shutdownPromise;
  };

  return { gameServer, worldStore, port, shutdown };
}

function isMainEntrypoint(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    const entryReal = fs.realpathSync(path.resolve(argv1));
    const selfReal = fs.realpathSync(fileURLToPath(import.meta.url));
    return entryReal === selfReal;
  } catch {
    return path.resolve(argv1) === fileURLToPath(import.meta.url);
  }
}

// Start directly only when invoked directly (not when imported by root /index.js or test scripts)
if (isMainEntrypoint()) {
  startMultiplayerServer()
    .then(({ shutdown }) => {
      let shuttingDown = false;
      const handleSignal = async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        try {
          await shutdown();
          process.exit(0);
        } catch (err) {
          console.error('[MInereal Multiplayer] Shutdown error:', err);
          process.exit(1);
        }
      };
      process.on('SIGINT', () => void handleSignal());
      process.on('SIGTERM', () => void handleSignal());
    })
    .catch((err: unknown) => {
      console.error('[MInereal Multiplayer] Fatal startup error:', err);
      process.exit(1);
    });
}
