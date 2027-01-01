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

export const VALID_BLOCK_TYPES = new Set<number>(
  Object.values(BlockType).filter((v): v is number => typeof v === 'number')
);

export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator' | 'hardcore';
export type PlayerRole = 'player' | 'admin';
export type WeatherType = 'clear' | 'rain' | 'thunder' | 'snow' | 'fog';
export type VehicleType = 'car' | 'bike' | 'boat';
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

export type ProjectileKind =
  | 'arrow'
  | 'mob_arrow'
  | 'player_fireball'
  | 'dragon_fireball'
  | 'wither_skull'
  | 'sonic_boom'
  | 'ender_pearl';

export interface ItemStackData {
  id: string;
  count: number;
  durability?: number;
  maxDurability?: number;
}

export type ContainerKind = 'chest' | 'furnace' | 'cabinet' | 'shelf';

export interface ContainerStateData {
  x: number;
  y: number;
  z: number;
  kind: ContainerKind;
  slots: (ItemStackData | null)[];
  burnTime?: number;
  maxBurnTime?: number;
  cookTime?: number;
  maxCookTime?: number;
}

export interface PersistedMobRecord {
  id: string;
  type: MobType;
  x: number;
  y: number;
  z: number;
  yaw: number;
  health: number;
  maxHealth: number;
  isBoss: boolean;
  updatedAt: number;
}

export interface PersistedVehicleRecord {
  id: string;
  type: VehicleType;
  x: number;
  y: number;
  z: number;
  yaw: number;
  updatedAt: number;
}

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
  isSprinting?: boolean;
  isDashing?: boolean;
  isSwimming?: boolean;
  isBlocking?: boolean;
  isOverdrive?: boolean;
  isSitting?: boolean;
  isSleeping?: boolean;
  oxygen?: number;
  armor?: number;
  level?: number;
  experience?: number;
  heldItem?: string;
  hasArmor?: boolean;
  hasHelmet?: boolean;
}

export type WaterKind = 'natural' | 'static' | 'bucket';

export const WATER_BUCKET_MAX_BLOCKS = 49;

export interface WaterCellMeta {
  kind: WaterKind;
  sourceId?: string;
  ox?: number;
  oy?: number;
  oz?: number;
  remaining?: number;
}

export interface GlobalSpawnPoint {
  x: number;
  y: number;
  z: number;
  version: number;
}

export const DEFAULT_GLOBAL_SPAWN: GlobalSpawnPoint = {
  x: 1168,
  y: 33,
  z: 304,
  version: 2,
};

export interface WardenPresencePayload {
  count: number;
  active: boolean;
}

export interface BlockUpdatePayload {
  x: number;
  y: number;
  z: number;
  type: BlockType;
  waterSource?: 'bucket' | 'static';
  slotIndex?: number;
}

export interface BlockBatchPayload {
  changes: BlockDelta[];
  source?: 'build' | 'vein' | 'gravity' | 'fluid' | 'worldedit' | 'farming' | 'decor';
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

export interface AdminWeatherPayload {
  weather: WeatherType;
}

export interface AdminTimePayload {
  timeOfDay: number;
}

export interface PlayerStateSavePayload {
  health?: number;
  hunger?: number;
  oxygen?: number;
  armor?: number;
  level?: number;
  experience?: number;
  clientInvSeq?: number;
  inventoryJson?: string;
  waypointsJson?: string;
  advancementsJson?: string;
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
  oxygen?: number;
  kills: number;
  deaths: number;
  armor?: number;
  level?: number;
  experience?: number;
  isFlying: boolean;
  inventoryJson: string | null;
  waypointsJson?: string | null;
  advancementsJson?: string | null;
  respawnJson?: string | null;
  appearanceJson?: string | null;
  profileCompleted?: boolean;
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
  blocked?: boolean;
  knockbackX: number;
  knockbackZ: number;
  timestamp: number;
  totemSaved?: boolean;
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

export interface ContainerOpenPayload {
  x: number;
  y: number;
  z: number;
  kind: ContainerKind;
}

export interface ContainerClosePayload {
  x: number;
  y: number;
  z: number;
}

export interface ContainerActionPayload {
  x: number;
  y: number;
  z: number;
  action:
    | 'chest_click'
    | 'chest_move'
    | 'chest_swap_with_inv'
    | 'chest_deposit'
    | 'furnace_insert'
    | 'furnace_take'
    | 'furnace_collect';
  slots?: (ItemStackData | null)[];
  slotIndex?: number;
  fromIndex?: number;
  chestSlotIndex?: number;
  targetSlot?: 'input' | 'fuel' | 'output' | 'chest' | 'inv';
  item?: ItemStackData | null;
  isRightClick?: boolean;
  shiftKey?: boolean;
}

export interface ItemDropPayload {
  slotIndex: number;
  count?: number;
  dx?: number;
  dy?: number;
  dz?: number;
}

export interface MobAttackPayload {
  mobId: string;
  isCrit?: boolean;
}

export interface MobSpawnPayload {
  type: MobType;
  x?: number;
  y?: number;
  z?: number;
}

export interface ProjectileFirePayload {
  kind: ProjectileKind;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  slotIndex?: number;
}

export interface TridentStrikePayload {
  tx: number;
  ty: number;
  tz: number;
  slotIndex?: number;
}

export interface AbilityUsePayload {
  kind: 'dash' | 'grapple' | 'overdrive' | 'eat';
  tx?: number;
  ty?: number;
  tz?: number;
  itemId?: string;
  slotIndex?: number;
}

export interface VehicleSpawnPayload {
  type: VehicleType;
  x?: number;
  y?: number;
  z?: number;
}

export interface VehicleMountPayload {
  vehicleId?: string;
  x?: number;
  y?: number;
  z?: number;
}

export interface VehicleUpdatePayload {
  vehicleId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
}

export interface FarmTillPayload {
  x: number;
  y: number;
  z: number;
  slotIndex?: number;
  clientInvSeq?: number;
}

export interface FarmPlantPayload {
  x: number;
  y: number;
  z: number;
  slotIndex?: number;
  seedItem?: string;
  clientInvSeq?: number;
}

export interface FarmHarvestPayload {
  x: number;
  y: number;
  z: number;
}

export interface FarmTramplePayload {
  x: number;
  y: number;
  z: number;
}

export interface DecorPlacePayload {
  x: number;
  y: number;
  z: number;
  type: BlockType;
  slotIndex?: number;
  clientInvSeq?: number;
  facing?: CardinalFacing;
  half?: 'bottom' | 'top' | 'double';
  hanging?: boolean;
  wallMounted?: boolean;
  artId?: number;
}

export interface DecorInteractPayload {
  x: number;
  y: number;
  z: number;
  slotIndex?: number;
  clientInvSeq?: number;
}

export interface BedSleepPayload {
  x: number;
  y: number;
  z: number;
}

export interface SeatSitPayload {
  x: number;
  y: number;
  z: number;
}

export interface AdminRemoveMobPayload {
  mobId: string;
}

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

export interface AdminWardensPayload {
  wardens: AdminWardenEntry[];
}

export interface SaveCustomizationPayload {
  profile: Record<string, unknown>;
}

export interface EmotePlayPayload {
  emote: string;
}
