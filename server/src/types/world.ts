/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const CHUNK_SIZE_X = 16;
export const CHUNK_SIZE_Z = 16;
export const CHUNK_HEIGHT = 96;
export const SEA_LEVEL = 28;

export enum BlockType {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  COBBLESTONE = 4,
  OAK_WOOD = 5,
  OAK_LEAVES = 6,
  SAND = 7,
  GRAVEL = 8,
  WATER = 9,
  GLASS = 10,
  BEDROCK = 11,
  OAK_PLANKS = 12,
  BRICKS = 13,
  COAL_ORE = 14,
  IRON_ORE = 15,
  GOLD_ORE = 16,
  DIAMOND_ORE = 17,
  CRAFTING_TABLE = 18,
  FURNACE = 19,
  CHEST = 20,
  BOOKSHELF = 21,
  TNT = 22,
  OBSIDIAN = 23,
  SNOW = 24,
  ICE = 25,
  CACTUS = 26,
  CLAY = 27,
  MOSSY_COBBLESTONE = 28,
  TORCH = 29,
  LAVA = 30,
  WHITE_CONCRETE = 31,
  BLACK_CONCRETE = 32,
  YELLOW_CONCRETE = 33,
  RED_CONCRETE = 34,
  STONE_BRICKS = 35,
  CRACKED_STONE_BRICKS = 36,
  SMOOTH_STONE = 37,
  IRON_BLOCK = 38,
  GOLD_BLOCK = 39,
  DIAMOND_BLOCK = 40,
  EMERALD_BLOCK = 41,
  LAPIS_BLOCK = 42,
  REDSTONE_BLOCK = 43,
  COAL_BLOCK = 44,
  SLIME_BLOCK = 45,
  HONEY_BLOCK = 46,
  REDSTONE_ORE = 47,
  LANTERN = 48,
  SOUL_LANTERN = 49,
  CANDLE = 50,
  SOUL_CANDLE = 51,
  REDSTONE_LAMP = 52,
  SEA_LANTERN = 53,
  GLOWSTONE = 54,
  QUARTZ_BLOCK = 55,
  SANDSTONE = 56,
  RED_SANDSTONE = 57,
  STAINED_GLASS_CYAN = 58,
  STAINED_GLASS_RED = 59,
  STAINED_GLASS_WHITE = 60,
  OAK_LOG = 61,
  POPPY = 62,
  DANDELION = 63,
  BLUE_ORCHID = 64,
  NETHERRACK = 65,
}

export const VALID_BLOCK_TYPES = new Set<number>(
  Object.values(BlockType).filter((v): v is number => typeof v === 'number')
);

export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator' | 'hardcore';
export type PlayerRole = 'player' | 'admin';

export interface BlockDelta {
  x: number;
  y: number;
  z: number;
  type: BlockType;
}

export interface MovePayload {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isMoving?: boolean;
  isSneaking?: boolean;
  isMining?: boolean;
  isFlying?: boolean;
  heldItem?: string;
  hasArmor?: boolean;
  hasHelmet?: boolean;
}

export interface BlockUpdatePayload {
  x: number;
  y: number;
  z: number;
  type: BlockType;
}

export interface BlockBatchPayload {
  changes: BlockDelta[];
  source?: 'build' | 'vein' | 'gravity' | 'fluid' | 'worldedit';
}

export interface TntIgnitePayload {
  x: number;
  y: number;
  z: number;
}

export interface WorldEditPayload {
  action: 'fill' | 'hollow' | 'walls' | 'clear';
  pos1: { x: number; y: number; z: number };
  pos2: { x: number; y: number; z: number };
  blockType: BlockType;
}

export interface ChatPayload {
  text: string;
}

export interface ChunkModsRequestPayload {
  chunks: { cx: number; cz: number }[];
}

export interface AdminModePayload {
  gameMode?: GameMode;
  isFlying?: boolean;
}

export interface PlayerStateSavePayload {
  health?: number;
  hunger?: number;
  inventoryJson?: string;
}

export interface PersistedPlayerRecord {
  playerKey: string;
  nickname: string;
  role: PlayerRole;
  gameMode: GameMode;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  hunger: number;
  kills: number;
  deaths: number;
  isFlying: boolean;
  inventoryJson: string | null;
  firstSeen: number;
  lastSeen: number;
}

export interface PersistedChatMessage {
  id: number;
  senderKey: string;
  senderName: string;
  role: PlayerRole;
  message: string;
  createdAt: number;
}

export interface PvpAttackPayload {
  targetSessionId: string;
  isCrit?: boolean;
}

export interface PvpHitBroadcast {
  attackerSessionId: string;
  attackerName: string;
  targetSessionId: string;
  targetName: string;
  weaponId: string;
  weaponName: string;
  damage: number;
  newHealth: number;
  maxHealth: number;
  isCrit: boolean;
  knockbackX: number;
  knockbackZ: number;
  timestamp: number;
}

export interface PvpDeathBroadcast {
  victimSessionId: string;
  victimName: string;
  killerSessionId: string | null;
  killerName: string;
  killerKills: number;
  victimDeaths: number;
  weaponId: string;
  weaponName: string;
  timestamp: number;
}

export interface PvpRespawnBroadcast {
  sessionId: string;
  nickname: string;
  health: number;
  maxHealth: number;
  hunger: number;
  x: number;
  y: number;
  z: number;
  spawnProtectionMs: number;
  timestamp: number;
}

export interface PveHealthDeltaPayload {
  kind: 'damage' | 'heal';
  amount: number;
  cause?: string;
}

