/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';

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
  FARMLAND = 66,
  FARMLAND_WET = 67,
  WHEAT_0 = 68,
  WHEAT_1 = 69,
  WHEAT_2 = 70,
  WHEAT_3 = 71,
  WHEAT_4 = 72,
  WHEAT_5 = 73,
  WHEAT_6 = 74,
  WHEAT_7 = 75,
  CARROTS_0 = 76,
  CARROTS_1 = 77,
  CARROTS_2 = 78,
  CARROTS_3 = 79,
  POTATOES_0 = 80,
  POTATOES_1 = 81,
  POTATOES_2 = 82,
  POTATOES_3 = 83,
  // 84..90: Additional Planks
  SPRUCE_PLANKS = 84,
  BIRCH_PLANKS = 85,
  JUNGLE_PLANKS = 86,
  ACACIA_PLANKS = 87,
  DARK_OAK_PLANKS = 88,
  MANGROVE_PLANKS = 89,
  CHERRY_PLANKS = 90,
  // 91..97: Additional Logs
  SPRUCE_LOG = 91,
  BIRCH_LOG = 92,
  JUNGLE_LOG = 93,
  ACACIA_LOG = 94,
  DARK_OAK_LOG = 95,
  MANGROVE_LOG = 96,
  CHERRY_LOG = 97,
  // 98..106: Doors
  OAK_DOOR = 98,
  SPRUCE_DOOR = 99,
  BIRCH_DOOR = 100,
  JUNGLE_DOOR = 101,
  ACACIA_DOOR = 102,
  DARK_OAK_DOOR = 103,
  MANGROVE_DOOR = 104,
  CHERRY_DOOR = 105,
  IRON_DOOR = 106,
  // 107..115: Trapdoors
  OAK_TRAPDOOR = 107,
  SPRUCE_TRAPDOOR = 108,
  BIRCH_TRAPDOOR = 109,
  JUNGLE_TRAPDOOR = 110,
  ACACIA_TRAPDOOR = 111,
  DARK_OAK_TRAPDOOR = 112,
  MANGROVE_TRAPDOOR = 113,
  CHERRY_TRAPDOOR = 114,
  IRON_TRAPDOOR = 115,
  // 116..123: Fences
  OAK_FENCE = 116,
  SPRUCE_FENCE = 117,
  BIRCH_FENCE = 118,
  JUNGLE_FENCE = 119,
  ACACIA_FENCE = 120,
  DARK_OAK_FENCE = 121,
  MANGROVE_FENCE = 122,
  CHERRY_FENCE = 123,
  // 124..131: Fence Gates
  OAK_FENCE_GATE = 124,
  SPRUCE_FENCE_GATE = 125,
  BIRCH_FENCE_GATE = 126,
  JUNGLE_FENCE_GATE = 127,
  ACACIA_FENCE_GATE = 128,
  DARK_OAK_FENCE_GATE = 129,
  MANGROVE_FENCE_GATE = 130,
  CHERRY_FENCE_GATE = 131,
  // 132..137: Walls
  STONE_WALL = 132,
  COBBLESTONE_WALL = 133,
  MOSSY_COBBLESTONE_WALL = 134,
  STONE_BRICK_WALL = 135,
  BRICK_WALL = 136,
  SANDSTONE_WALL = 137,
  // 138..145: Beds
  RED_BED = 138,
  WHITE_BED = 139,
  BLUE_BED = 140,
  GREEN_BED = 141,
  YELLOW_BED = 142,
  PURPLE_BED = 143,
  BLACK_BED = 144,
  CYAN_BED = 145,
  // 146..158: Furniture
  OAK_TABLE = 146,
  SPRUCE_TABLE = 147,
  DARK_OAK_TABLE = 148,
  STONE_TABLE = 149,
  OAK_CHAIR = 150,
  SPRUCE_CHAIR = 151,
  DARK_OAK_CHAIR = 152,
  WOODEN_STOOL = 153,
  OAK_CABINET = 154,
  SPRUCE_CABINET = 155,
  DECORATIVE_SHELF = 156,
  FLOWER_POT = 157,
  ARMOR_STAND = 158,
  // 159..167: Wall Decor, Props & Colored Candles
  PAINTING = 159,
  ITEM_FRAME = 160,
  CHAIN = 161,
  BELL = 162,
  WHITE_CANDLE = 163,
  RED_CANDLE = 164,
  BLUE_CANDLE = 165,
  GREEN_CANDLE = 166,
  PURPLE_CANDLE = 167,
  // 168..175: Carpets
  RED_CARPET = 168,
  WHITE_CARPET = 169,
  BLUE_CARPET = 170,
  GREEN_CARPET = 171,
  YELLOW_CARPET = 172,
  PURPLE_CARPET = 173,
  BLACK_CARPET = 174,
  CYAN_CARPET = 175,
  // 176..183: Banners & Decorative Plants
  RED_BANNER = 176,
  BLUE_BANNER = 177,
  WHITE_BANNER = 178,
  GOLD_BANNER = 179,
  FERN = 180,
  LAVENDER = 181,
  POTTED_SHRUB = 182,
  OAK_SAPLING = 183,
  // 184..195: Slabs
  OAK_SLAB = 184,
  SPRUCE_SLAB = 185,
  BIRCH_SLAB = 186,
  DARK_OAK_SLAB = 187,
  CHERRY_SLAB = 188,
  STONE_SLAB = 189,
  COBBLESTONE_SLAB = 190,
  STONE_BRICK_SLAB = 191,
  BRICK_SLAB = 192,
  SANDSTONE_SLAB = 193,
  QUARTZ_SLAB = 194,
  SMOOTH_STONE_SLAB = 195,
  // 196..207: Stairs
  OAK_STAIRS = 196,
  SPRUCE_STAIRS = 197,
  BIRCH_STAIRS = 198,
  DARK_OAK_STAIRS = 199,
  CHERRY_STAIRS = 200,
  STONE_STAIRS = 201,
  COBBLESTONE_STAIRS = 202,
  STONE_BRICK_STAIRS = 203,
  BRICK_STAIRS = 204,
  SANDSTONE_STAIRS = 205,
  QUARTZ_STAIRS = 206,
  ROOF_TILE_STAIRS = 207,
  // 208..211: Glass Panes
  GLASS_PANE = 208,
  STAINED_GLASS_PANE_CYAN = 209,
  STAINED_GLASS_PANE_RED = 210,
  STAINED_GLASS_PANE_WHITE = 211,
  // 212..220: Pillars, Beams, Roofs & Floor/Wall Variations
  QUARTZ_PILLAR = 212,
  STONE_PILLAR = 213,
  WOODEN_BEAM = 214,
  TERRACOTTA_ROOF = 215,
  SLATE_ROOF = 216,
  SLATE_ROOF_STAIRS = 217,
  SLATE_ROOF_SLAB = 218,
  POLISHED_ANDESITE = 219,
  CHECKERED_TILE = 220,
}

export type CardinalFacing = 0 | 1 | 2 | 3;

export interface DecorStateData {
  facing?: CardinalFacing;
  open?: boolean;
  half?: 'bottom' | 'top' | 'double';
  part?: 'lower' | 'upper' | 'foot' | 'head';
  hinge?: 'left' | 'right';
  hanging?: boolean;
  pottedItem?: string | null;
  itemId?: string | null;
  rotation?: number;
  artId?: number;
  artW?: number;
  artH?: number;
  candles?: number;
  lit?: boolean;
  armor?: (string | null)[];
  wallMounted?: boolean;
}

export interface DecorRecord extends DecorStateData {
  x: number;
  y: number;
  z: number;
}

export interface RespawnPointData {
  x: number;
  y: number;
  z: number;
  bedX: number;
  bedY: number;
  bedZ: number;
}

export interface SleepVoteState {
  sleepingCount: number;
  onlineCount: number;
  requiredCount: number;
  percentage: number;
  sleepers: string[];
}

export type ContainerKind = 'chest' | 'furnace' | 'cabinet' | 'shelf';

export type ItemId =
  | 'wooden_sword'
  | 'wooden_pickaxe'
  | 'wooden_axe'
  | 'wooden_shovel'
  | 'wooden_hoe'
  | 'stone_sword'
  | 'stone_pickaxe'
  | 'stone_axe'
  | 'stone_shovel'
  | 'stone_hoe'
  | 'iron_sword'
  | 'iron_pickaxe'
  | 'iron_axe'
  | 'iron_shovel'
  | 'iron_hoe'
  | 'diamond_sword'
  | 'diamond_pickaxe'
  | 'diamond_axe'
  | 'diamond_shovel'
  | 'diamond_hoe'
  | 'wheat_seeds'
  | 'wheat'
  | 'carrot'
  | 'potato'
  | 'baked_potato'
  | 'stick'
  | 'coal'
  | 'iron_ingot'
  | 'gold_ingot'
  | 'diamond'
  | 'apple'
  | 'bread'
  | 'cooked_beef'
  | 'raw_beef'
  | 'string'
  | 'feather'
  | 'gunpowder'
  | 'leather'
  | 'torch'
  | 'shield'
  | 'bow'
  | 'arrow'
  | 'ender_pearl'
  | 'eye_of_ender'
  | 'dragon_egg'
  | 'nether_star'
  | 'totem_of_undying'
  | 'lightning_trident'
  | 'fire_staff'
  | 'grappling_hook'
  | 'golden_apple'
  | 'bucket'
  | 'water_bucket'
  | 'lava_bucket'
  | 'grass'
  | 'dirt'
  | 'stone'
  | 'cobblestone'
  | 'oak_wood'
  | 'oak_leaves'
  | 'sand'
  | 'gravel'
  | 'glass'
  | 'bedrock'
  | 'oak_planks'
  | 'bricks'
  | 'crafting_table'
  | 'furnace'
  | 'chest'
  | 'bookshelf'
  | 'tnt'
  | 'obsidian'
  | 'snow'
  | 'ice'
  | 'cactus'
  | 'clay'
  | 'mossy_cobblestone'
  | (string & {});

export interface ItemStack {
  id: ItemId;
  count: number;
  durability?: number;
  maxDurability?: number;
}

export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator' | 'hardcore';

export type CameraMode = 'first-person' | 'third-person-back' | 'third-person-front';

export type WeatherType = 'clear' | 'rain' | 'thunder' | 'snow' | 'fog';

export type SeasonType = 'spring' | 'summer' | 'autumn' | 'winter';

export type VehicleType = 'car' | 'bike' | 'boat';

export type ProjectileKind =
  | 'arrow'
  | 'mob_arrow'
  | 'player_fireball'
  | 'dragon_fireball'
  | 'wither_skull'
  | 'sonic_boom'
  | 'ender_pearl';

export interface PlayerStats {
  health: number;
  maxHealth: number;
  hunger: number;
  maxHunger: number;
  saturation: number;
  oxygen: number;
  maxOxygen: number;
  experience: number;
  level: number;
  armor: number;
}

export type MobType =
  | 'pig'
  | 'cow'
  | 'sheep'
  | 'chicken'
  | 'zombie'
  | 'skeleton'
  | 'creeper'
  | 'spider'
  | 'enderman'
  | 'ender_dragon'
  | 'wither'
  | 'warden'
  | 'iron_golem';

export interface MobEntity {
  id: string;
  type: MobType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  isHostile: boolean;
  attackCooldown: number;
  stateTimer: number;
  targetX?: number;
  targetZ?: number;
  targetPlayer?: boolean;
  provoked?: boolean;
}

export interface ArrowEntity {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fromPlayer: boolean;
  lifetime: number;
}

export interface EnderPearlEntity {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  lifetime: number;
  onLand: (pos: THREE.Vector3) => void;
}

export interface DragonFireballEntity {
  id: string;
  kind: 'dragon_fireball' | 'wither_skull' | 'player_fireball' | 'sonic_boom';
  fromPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  damage: number;
  lifetime: number;
}

export interface WorldWaypoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface BlockDef {
  id: BlockType;
  name: string;
  itemId: ItemId;
  isSolid: boolean;
  isTransparent: boolean;
  hardness: number;
  topTile: number;
  sideTile: number;
  bottomTile: number;
  soundType: 'stone' | 'wood' | 'grass' | 'gravel' | 'glass' | 'sand' | 'wool';
  requiredTool?: 'pickaxe' | 'axe' | 'shovel';
  dropsSelf?: boolean;
  dropItem?: ItemId;
}

export type BuildBrushMode =
  | 'single'
  | 'cube3'
  | 'sphere3'
  | 'sphere5'
  | 'wall3x3'
  | 'floor5x5'
  | 'column4'
  | 'cylinder5'
  | 'dome7'
  | 'highway'
  | 'demolish'
  | 'tntCluster';

export type SymmetryMode = 'none' | 'x' | 'z' | 'xz';

export interface FlightConfig {
  speedMultiplier: 0.5 | 1 | 2 | 4;
  hoverLock: boolean;
  bankRoll: boolean;
  dynamicFov: boolean;
}

export interface BuildConfig {
  brushMode: BuildBrushMode;
  symmetry: SymmetryMode;
  symmetryAnchor: { x: number; z: number } | null;
  replaceMode: boolean;
  reachDistance: number;
  wandMode: boolean;
  pos1: { x: number; y: number; z: number } | null;
  pos2: { x: number; y: number; z: number } | null;
}

export interface BlockChange {
  x: number;
  y: number;
  z: number;
  oldType: BlockType;
  newType: BlockType;
}

export interface GameSettings {
  fov: number;
  renderDistance: number;
  graphicsPreset: 'low' | 'medium' | 'high' | 'ultra' | 'cinematic';
  soundVolume: number;
  musicVolume: number;
  weatherVolume: number;
  weather: WeatherType;
  season: SeasonType;
  isAutoDayNight: boolean;
  windSway: boolean;
  cameraMode: CameraMode;
  mouseSensitivity: number;
}

export type SessionMode = 'singleplayer' | 'multiplayer';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type PlayerRole = 'player' | 'admin';

export interface RemotePlayerState {
  sessionId: string;
  nickname: string;
  role: PlayerRole;
  gameMode: GameMode;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSneaking: boolean;
  isMining: boolean;
  isFlying: boolean;
  isSprinting?: boolean;
  isDashing?: boolean;
  isSwimming?: boolean;
  isBlocking?: boolean;
  isOverdrive?: boolean;
  isSitting?: boolean;
  isSleeping?: boolean;
  hasArmor: boolean;
  hasHelmet: boolean;
  heldItem: string;
  health: number;
  kills: number;
  deaths: number;
  isDead: boolean;
  isSpawnProtected: boolean;
  appearanceJson?: string;
  appearanceSeq?: number;
  profileCompleted?: boolean;
  activeEmote?: string;
  emoteSeq?: number;
}

export interface RemoteMobState {
  id: string;
  type: MobType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  health: number;
  maxHealth: number;
  isHostile: boolean;
  hurtSeq: number;
}

export interface RemoteProjectileState {
  id: string;
  kind: ProjectileKind;
  ownerSessionId: string;
  fromPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface RemoteItemDropState {
  id: string;
  itemId: string;
  count: number;
  durability: number;
  maxDurability: number;
  x: number;
  y: number;
  z: number;
}

export interface RemoteVehicleState {
  id: string;
  type: VehicleType;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  driverSessionId: string;
}

export interface ContainerStateInbound {
  x: number;
  y: number;
  z: number;
  kind: ContainerKind;
  slots: (ItemStack | null)[];
  burnTime?: number;
  maxBurnTime?: number;
  cookTime?: number;
  maxCookTime?: number;
}

export interface MoveOutboundPayload {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSneaking: boolean;
  isMining: boolean;
  isFlying: boolean;
  isSprinting?: boolean;
  isDashing?: boolean;
  isSwimming?: boolean;
  isBlocking?: boolean;
  isSitting?: boolean;
  isSleeping?: boolean;
  oxygen?: number;
  armor?: number;
  heldItem: string;
  hasArmor: boolean;
  hasHelmet: boolean;
}

export interface WelcomeSnapshot {
  sessionId: string;
  roomId: string;
  worldSeed: number;
  timeOfDay: number;
  weather?: WeatherType;
  role: PlayerRole;
  gameMode: GameMode;
  isFlying: boolean;
  spawn: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
  };
  health: number;
  hunger: number;
  oxygen?: number;
  armor?: number;
  level?: number;
  experience?: number;
  kills?: number;
  deaths?: number;
  isDead?: boolean;
  isOverdrive?: boolean;
  overdriveRemainingMs?: number;
  spawnProtectionMs?: number;
  ackedClientInvSeq?: number;
  inventoryJson: string | null;
  waypointsJson?: string | null;
  advancementsJson?: string | null;
  respawnPoint?: RespawnPointData | null;
  sleepVote?: SleepVoteState;
  modifiedBlockCount?: number;
  wardenCount?: number;
  playerKey?: string;
  nickname?: string;
  requiresCustomization?: boolean;
  profileCompleted?: boolean;
  appearanceJson?: string | null;
  appearanceSeq?: number;
  seasonActive?: boolean;
}

export type BlockNetworkSource = 'build' | 'vein' | 'gravity' | 'fluid' | 'worldedit' | 'tnt' | 'farming' | 'decor';

export interface NetworkBlockDelta {
  x: number;
  y: number;
  z: number;
  type: BlockType;
  meta?: DecorStateData | null;
}

export interface BlockBatchInboundPayload {
  changes: NetworkBlockDelta[];
  source?: BlockNetworkSource;
  actorSessionId?: string;
  seq?: number;
}

export interface BlockAckInboundPayload {
  seq: number;
  changes: NetworkBlockDelta[];
}

export interface BlockRejectInboundPayload {
  reason?: string;
  changes: { x: number; y: number; z: number }[];
}

export interface ChunkModsInboundPayload {
  blocks: NetworkBlockDelta[];
  decor?: DecorRecord[];
}

export interface TntPrimedInboundPayload {
  x: number;
  y: number;
  z: number;
  fuseMs: number;
  actorSessionId?: string;
}

export interface TntExplodeInboundPayload {
  x: number;
  y: number;
  z: number;
  radius: number;
  explosionId: number;
}

export interface PvpHitInboundPayload {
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
  blocked?: boolean;
  knockbackX: number;
  knockbackZ: number;
  timestamp: number;
  totemSaved?: boolean;
}

export interface PvpDeathInboundPayload {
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

export interface PvpRespawnInboundPayload {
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

export interface LightningFxInboundPayload {
  tx: number;
  ty: number;
  tz: number;
  actorSessionId?: string;
}

export interface PlayerFxInboundPayload {
  sessionId: string;
  kind: 'dash' | 'grapple' | 'overdrive' | 'eat' | 'totem';
  x: number;
  y: number;
  z: number;
  tx?: number;
  ty?: number;
  tz?: number;
  health?: number;
  hunger?: number;
  isDead?: boolean;
  durationMs?: number;
}

export interface MobHitInboundPayload {
  mobId: string;
  mobType?: MobType;
  attackerSessionId: string;
  damage: number;
  killed: boolean;
  newHealth: number;
}

export interface BossDefeatedInboundPayload {
  bossType: MobType;
  killerName: string;
  dropItem?: string;
}

export interface ItemPickupInboundPayload {
  itemId: string;
  count: number;
  durability?: number;
  maxDurability?: number;
}

export interface ContainerClosedInboundPayload {
  x: number;
  y: number;
  z: number;
  reason?: string;
}

export interface KillFeedEntry {
  id: string;
  killerName: string;
  victimName: string;
  weaponName: string;
  isLocalKiller: boolean;
  isLocalVictim: boolean;
  timestamp: number;
}

export interface GlobalChatMessage {
  id: string;
  serverId?: number;
  senderName: string;
  role: PlayerRole | 'system';
  message: string;
  createdAt: number;
  isSystem?: boolean;
}

export interface OnlinePlayerEntry {
  sessionId: string;
  nickname: string;
  role: PlayerRole;
  gameMode: GameMode;
  isFlying: boolean;
  isLocal: boolean;
  health: number;
  kills: number;
  deaths: number;
  isDead: boolean;
  isSpawnProtected: boolean;
  appearanceJson?: string;
  appearanceSeq?: number;
  profileCompleted?: boolean;
}

export interface CustomizationSavedPayload {
  ok: boolean;
  displayName?: string;
  appearanceJson?: string;
  appearanceSeq?: number;
  profileCompleted?: boolean;
  requiresCustomization?: boolean;
  reason?: string;
  field?: string;
}

export interface PlayerEmoteEventPayload {
  sessionId: string;
  emote: string;
  emoteSeq: number;
  durationMs: number;
}

export interface WardenPresencePayload {
  count: number;
  active: boolean;
}

export type WaterKind = 'natural' | 'static' | 'bucket';

export const WATER_BUCKET_MAX_BLOCKS = 49;

export interface AdminWardenEntry {
  id: string;
  x: number;
  y: number;
  z: number;
  health: number;
  maxHealth: number;
  isAlive: boolean;
  source: 'loaded' | 'persisted' | 'both';
  updatedAt?: number;
}
