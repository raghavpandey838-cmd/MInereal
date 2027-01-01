/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  type AdminWardenEntry,
  BlockDelta,
  BlockType,
  CHUNK_HEIGHT,
  type ContainerStateData,
  type ItemStackData,
  type MobType,
  type PersistedMobRecord,
  type ProjectileKind,
  type WaterCellMeta,
} from '../types/world.js';
import { SERVER_CONFIG } from '../config.js';
import { GlobalWorldState, ItemDropSchema, MobSchema, PlayerSchema, ProjectileSchema } from '../schema/WorldState.js';
import { WorldStore } from '../persistence/WorldStore.js';
import { TerrainHelper } from '../world/TerrainHelper.js';

export const SMELTING_MAP: Record<string, string> = {
  raw_beef: 'cooked_beef',
  potato: 'baked_potato',
  iron_ore: 'iron_ingot',
  gold_ore: 'gold_ingot',
  sand: 'glass',
  cobblestone: 'stone',
  clay: 'bricks',
};

export const FUEL_MAP: Record<string, number> = {
  coal: 80,
  oak_wood: 15,
  oak_planks: 15,
  stick: 5,
  crafting_table: 15,
};

interface MobRuntimeMeta {
  isBoss: boolean;
  speed: number;
  damage: number;
  attackCooldown: number;
  wanderTimer: number;
  targetYaw: number;
  provokedBy: string | null;
  fuseTimer: number;
  persistCounter: number;
}

interface ProjectileRuntimeMeta {
  radius: number;
  damage: number;
  gravity: number;
  ttlMs: number;
  createdAt: number;
}

const MOB_STATS: Record<
  MobType,
  { health: number; hostile: boolean; boss: boolean; speed: number; damage: number; drop: string; dropCount: number; xp: number }
> = {
  pig: { health: 10, hostile: false, boss: false, speed: 2.2, damage: 0, drop: 'raw_beef', dropCount: 1, xp: 3 },
  cow: { health: 10, hostile: false, boss: false, speed: 2.0, damage: 0, drop: 'leather', dropCount: 1, xp: 4 },
  sheep: { health: 8, hostile: false, boss: false, speed: 2.1, damage: 0, drop: 'string', dropCount: 1, xp: 3 },
  chicken: { health: 4, hostile: false, boss: false, speed: 2.6, damage: 0, drop: 'feather', dropCount: 2, xp: 3 },
  iron_golem: { health: 120, hostile: false, boss: false, speed: 2.5, damage: 14, drop: 'iron_ingot', dropCount: 3, xp: 20 },
  zombie: { health: 20, hostile: true, boss: false, speed: 2.8, damage: 3, drop: 'iron_ingot', dropCount: 1, xp: 8 },
  skeleton: { health: 20, hostile: true, boss: false, speed: 2.6, damage: 3, drop: 'arrow', dropCount: 3, xp: 9 },
  creeper: { health: 20, hostile: true, boss: false, speed: 2.7, damage: 10, drop: 'gunpowder', dropCount: 2, xp: 10 },
  spider: { health: 16, hostile: true, boss: false, speed: 3.4, damage: 2.5, drop: 'string', dropCount: 2, xp: 8 },
  enderman: { health: 40, hostile: false, boss: false, speed: 3.8, damage: 6, drop: 'ender_pearl', dropCount: 1, xp: 15 },
  ender_dragon: { health: 200, hostile: true, boss: true, speed: 7.5, damage: 8, drop: 'dragon_egg', dropCount: 1, xp: 120 },
  wither: { health: 300, hostile: true, boss: true, speed: 6.0, damage: 7, drop: 'nether_star', dropCount: 1, xp: 140 },
  warden: { health: 260, hostile: true, boss: true, speed: 3.3, damage: 11, drop: 'totem_of_undying', dropCount: 1, xp: 140 },
};

export const VALID_MOB_TYPES = new Set<MobType>(Object.keys(MOB_STATS) as MobType[]);

export const ITEM_MAX_DURABILITY: Record<string, number> = {
  wooden_sword: 60,
  wooden_pickaxe: 60,
  wooden_axe: 60,
  wooden_shovel: 60,
  wooden_hoe: 60,
  stone_sword: 132,
  stone_pickaxe: 132,
  stone_axe: 132,
  stone_shovel: 132,
  stone_hoe: 132,
  iron_sword: 251,
  iron_pickaxe: 251,
  iron_axe: 251,
  iron_shovel: 251,
  iron_hoe: 251,
  diamond_sword: 1562,
  diamond_pickaxe: 1562,
  diamond_axe: 1562,
  diamond_shovel: 1562,
  diamond_hoe: 1562,
  shield: 336,
  bow: 384,
  lightning_trident: 512,
  fire_staff: 384,
  grappling_hook: 384,
};

export function getMobHeight(type: string): number {
  if (type === 'ender_dragon') return 4.0;
  if (type === 'warden' || type === 'wither') return 2.8;
  if (type === 'iron_golem') return 2.6;
  return 1.8;
}

export function getMobHitRadius(type: string): number {
  if (type === 'ender_dragon') return 3.5;
  if (type === 'wither') return 1.6;
  if (type === 'warden') return 1.45;
  if (type === 'iron_golem') return 1.3;
  return 1.35;
}

export const SEED_TO_CROP: Record<string, BlockType> = {
  wheat_seeds: BlockType.WHEAT_0,
  carrot: BlockType.CARROTS_0,
  potato: BlockType.POTATOES_0,
};

export function isHoeItem(itemId: string): boolean {
  return (
    itemId === 'wooden_hoe' ||
    itemId === 'stone_hoe' ||
    itemId === 'iron_hoe' ||
    itemId === 'diamond_hoe'
  );
}

export function isFarmlandBlock(type: BlockType | number): boolean {
  return type === BlockType.FARMLAND || type === BlockType.FARMLAND_WET;
}

export function isCropBlock(type: BlockType | number): boolean {
  return type >= BlockType.WHEAT_0 && type <= BlockType.POTATOES_3;
}

export function isMatureCrop(type: BlockType | number): boolean {
  return type === BlockType.WHEAT_7 || type === BlockType.CARROTS_3 || type === BlockType.POTATOES_3;
}

export function getNextCropStage(type: BlockType): BlockType | null {
  if (type >= BlockType.WHEAT_0 && type < BlockType.WHEAT_7) return (type + 1) as BlockType;
  if (type >= BlockType.CARROTS_0 && type < BlockType.CARROTS_3) return (type + 1) as BlockType;
  if (type >= BlockType.POTATOES_0 && type < BlockType.POTATOES_3) return (type + 1) as BlockType;
  return null;
}

export function computeCropDrops(
  cropType: BlockType,
  rng: () => number = Math.random
): { itemId: string; count: number }[] {
  if (cropType === BlockType.WHEAT_7) {
    const seedCount = 1 + Math.floor(rng() * 3); // 1..3 seeds
    return [
      { itemId: 'wheat', count: 1 },
      { itemId: 'wheat_seeds', count: seedCount },
    ];
  }
  if (cropType >= BlockType.WHEAT_0 && cropType < BlockType.WHEAT_7) {
    return [{ itemId: 'wheat_seeds', count: 1 }];
  }
  if (cropType === BlockType.CARROTS_3) {
    return [{ itemId: 'carrot', count: 1 + Math.floor(rng() * 4) }]; // 1..4 carrots
  }
  if (cropType >= BlockType.CARROTS_0 && cropType < BlockType.CARROTS_3) {
    return [{ itemId: 'carrot', count: 1 }];
  }
  if (cropType === BlockType.POTATOES_3) {
    return [{ itemId: 'potato', count: 1 + Math.floor(rng() * 4) }]; // 1..4 potatoes
  }
  if (cropType >= BlockType.POTATOES_0 && cropType < BlockType.POTATOES_3) {
    return [{ itemId: 'potato', count: 1 }];
  }
  return [];
}

export function isDoorBlock(type: BlockType | number): boolean {
  return type >= BlockType.OAK_DOOR && type <= BlockType.IRON_DOOR;
}

export function isTrapdoorBlock(type: BlockType | number): boolean {
  return type >= BlockType.OAK_TRAPDOOR && type <= BlockType.IRON_TRAPDOOR;
}

export function isFenceBlock(type: BlockType | number): boolean {
  return type >= BlockType.OAK_FENCE && type <= BlockType.CHERRY_FENCE;
}

export function isFenceGateBlock(type: BlockType | number): boolean {
  return type >= BlockType.OAK_FENCE_GATE && type <= BlockType.CHERRY_FENCE_GATE;
}

export function isWallBlock(type: BlockType | number): boolean {
  return type >= BlockType.STONE_WALL && type <= BlockType.SANDSTONE_WALL;
}

export function isBedBlock(type: BlockType | number): boolean {
  return type >= BlockType.RED_BED && type <= BlockType.CYAN_BED;
}

export function isTableBlock(type: BlockType | number): boolean {
  return type >= BlockType.OAK_TABLE && type <= BlockType.STONE_TABLE;
}

export function isChairBlock(type: BlockType | number): boolean {
  return type >= BlockType.OAK_CHAIR && type <= BlockType.WOODEN_STOOL;
}

export function isCabinetBlock(type: BlockType | number): boolean {
  return type === BlockType.OAK_CABINET || type === BlockType.SPRUCE_CABINET || type === BlockType.DECORATIVE_SHELF;
}

export function isCarpetBlock(type: BlockType | number): boolean {
  return type >= BlockType.RED_CARPET && type <= BlockType.CYAN_CARPET;
}

export function isBannerBlock(type: BlockType | number): boolean {
  return type >= BlockType.RED_BANNER && type <= BlockType.GOLD_BANNER;
}

export function isCandleBlock(type: BlockType | number): boolean {
  return type === BlockType.CANDLE || type === BlockType.SOUL_CANDLE || (type >= BlockType.WHITE_CANDLE && type <= BlockType.PURPLE_CANDLE);
}

export function isLanternBlock(type: BlockType | number): boolean {
  return type === BlockType.LANTERN || type === BlockType.SOUL_LANTERN;
}

export function isSlabBlock(type: BlockType | number): boolean {
  return (type >= BlockType.OAK_SLAB && type <= BlockType.SMOOTH_STONE_SLAB) || type === BlockType.SLATE_ROOF_SLAB;
}

export function isStairBlock(type: BlockType | number): boolean {
  return (type >= BlockType.OAK_STAIRS && type <= BlockType.ROOF_TILE_STAIRS) || type === BlockType.SLATE_ROOF_STAIRS;
}

export function isPaneBlock(type: BlockType | number): boolean {
  return type >= BlockType.GLASS_PANE && type <= BlockType.STAINED_GLASS_PANE_WHITE;
}

export function isCustomDecorRendered(type: BlockType | number): boolean {
  return (
    isDoorBlock(type) ||
    isTrapdoorBlock(type) ||
    isFenceGateBlock(type) ||
    isBedBlock(type) ||
    isTableBlock(type) ||
    isChairBlock(type) ||
    isCabinetBlock(type) ||
    type === BlockType.FLOWER_POT ||
    type === BlockType.POTTED_SHRUB ||
    type === BlockType.ARMOR_STAND ||
    type === BlockType.PAINTING ||
    type === BlockType.ITEM_FRAME ||
    type === BlockType.CHAIN ||
    type === BlockType.BELL ||
    isLanternBlock(type) ||
    isCandleBlock(type) ||
    isBannerBlock(type)
  );
}

export function isChunkShapedBlock(type: BlockType | number): boolean {
  return (
    isSlabBlock(type) ||
    isStairBlock(type) ||
    isFenceBlock(type) ||
    isWallBlock(type) ||
    isPaneBlock(type) ||
    isCarpetBlock(type)
  );
}

export function isArmorStandBlock(type: BlockType | number): boolean {
  return type === BlockType.ARMOR_STAND;
}

export function isWallAttachableDecor(type: BlockType | number): boolean {
  return type === BlockType.PAINTING || type === BlockType.ITEM_FRAME;
}

export const POTTABLE_ITEMS = new Set<string>([
  'poppy',
  'dandelion',
  'blue_orchid',
  'fern',
  'lavender',
  'oak_sapling',
  'cactus',
]);

export function getArmorSlotIndex(itemId: string): number {
  if (itemId.endsWith('_helmet')) return 0;
  if (itemId.endsWith('_chestplate')) return 1;
  if (itemId.endsWith('_leggings')) return 2;
  if (itemId.endsWith('_boots')) return 3;
  return -1;
}

export const PAINTING_ARTWORKS: { artId: number; w: number; h: number }[] = [
  { artId: 0, w: 1, h: 1 },
  { artId: 1, w: 1, h: 1 },
  { artId: 2, w: 2, h: 1 },
  { artId: 3, w: 1, h: 2 },
  { artId: 4, w: 2, h: 2 },
  { artId: 5, w: 2, h: 2 },
  { artId: 6, w: 4, h: 2 },
  { artId: 7, w: 2, h: 1 },
];

export const BLOCK_TO_ITEM: Record<number, string> = {
  [BlockType.GRASS]: 'dirt',
  [BlockType.DIRT]: 'dirt',
  [BlockType.STONE]: 'cobblestone',
  [BlockType.COBBLESTONE]: 'cobblestone',
  [BlockType.OAK_WOOD]: 'oak_wood',
  [BlockType.OAK_LEAVES]: 'oak_sapling',
  [BlockType.SAND]: 'sand',
  [BlockType.GRAVEL]: 'gravel',
  [BlockType.GLASS]: 'glass',
  [BlockType.OAK_PLANKS]: 'oak_planks',
  [BlockType.BRICKS]: 'bricks',
  [BlockType.COAL_ORE]: 'coal',
  [BlockType.IRON_ORE]: 'iron_ore',
  [BlockType.GOLD_ORE]: 'gold_ore',
  [BlockType.DIAMOND_ORE]: 'diamond',
  [BlockType.CRAFTING_TABLE]: 'crafting_table',
  [BlockType.FURNACE]: 'furnace',
  [BlockType.CHEST]: 'chest',
  [BlockType.BOOKSHELF]: 'bookshelf',
  [BlockType.TNT]: 'tnt',
  [BlockType.OBSIDIAN]: 'obsidian',
  [BlockType.SNOW]: 'snow',
  [BlockType.CACTUS]: 'cactus',
  [BlockType.CLAY]: 'clay',
  [BlockType.MOSSY_COBBLESTONE]: 'mossy_cobblestone',
  [BlockType.TORCH]: 'torch',
  [BlockType.WHITE_CONCRETE]: 'white_concrete',
  [BlockType.BLACK_CONCRETE]: 'black_concrete',
  [BlockType.YELLOW_CONCRETE]: 'yellow_concrete',
  [BlockType.RED_CONCRETE]: 'red_concrete',
  [BlockType.STONE_BRICKS]: 'stone_bricks',
  [BlockType.CRACKED_STONE_BRICKS]: 'cracked_stone_bricks',
  [BlockType.SMOOTH_STONE]: 'smooth_stone',
  [BlockType.IRON_BLOCK]: 'iron_block',
  [BlockType.GOLD_BLOCK]: 'gold_block',
  [BlockType.DIAMOND_BLOCK]: 'diamond_block',
  [BlockType.EMERALD_BLOCK]: 'emerald_block',
  [BlockType.LAPIS_BLOCK]: 'lapis_block',
  [BlockType.REDSTONE_BLOCK]: 'redstone_block',
  [BlockType.COAL_BLOCK]: 'coal_block',
  [BlockType.SLIME_BLOCK]: 'slime_block',
  [BlockType.HONEY_BLOCK]: 'honey_block',
  [BlockType.REDSTONE_ORE]: 'redstone',
  [BlockType.LANTERN]: 'lantern',
  [BlockType.SOUL_LANTERN]: 'soul_lantern',
  [BlockType.CANDLE]: 'candle',
  [BlockType.SOUL_CANDLE]: 'soul_candle',
  [BlockType.REDSTONE_LAMP]: 'redstone_lamp',
  [BlockType.SEA_LANTERN]: 'sea_lantern',
  [BlockType.GLOWSTONE]: 'glowstone',
  [BlockType.QUARTZ_BLOCK]: 'quartz_block',
  [BlockType.SANDSTONE]: 'sandstone',
  [BlockType.RED_SANDSTONE]: 'red_sandstone',
  [BlockType.STAINED_GLASS_CYAN]: 'stained_glass_cyan',
  [BlockType.STAINED_GLASS_RED]: 'stained_glass_red',
  [BlockType.STAINED_GLASS_WHITE]: 'stained_glass_white',
  [BlockType.OAK_LOG]: 'oak_log',
  [BlockType.POPPY]: 'poppy',
  [BlockType.DANDELION]: 'dandelion',
  [BlockType.BLUE_ORCHID]: 'blue_orchid',
  [BlockType.NETHERRACK]: 'netherrack',
  [BlockType.FARMLAND]: 'dirt',
  [BlockType.FARMLAND_WET]: 'dirt',
  [BlockType.SPRUCE_PLANKS]: 'spruce_planks',
  [BlockType.BIRCH_PLANKS]: 'birch_planks',
  [BlockType.JUNGLE_PLANKS]: 'jungle_planks',
  [BlockType.ACACIA_PLANKS]: 'acacia_planks',
  [BlockType.DARK_OAK_PLANKS]: 'dark_oak_planks',
  [BlockType.MANGROVE_PLANKS]: 'mangrove_planks',
  [BlockType.CHERRY_PLANKS]: 'cherry_planks',
  [BlockType.SPRUCE_LOG]: 'spruce_log',
  [BlockType.BIRCH_LOG]: 'birch_log',
  [BlockType.JUNGLE_LOG]: 'jungle_log',
  [BlockType.ACACIA_LOG]: 'acacia_log',
  [BlockType.DARK_OAK_LOG]: 'dark_oak_log',
  [BlockType.MANGROVE_LOG]: 'mangrove_log',
  [BlockType.CHERRY_LOG]: 'cherry_log',
  [BlockType.OAK_DOOR]: 'oak_door',
  [BlockType.SPRUCE_DOOR]: 'spruce_door',
  [BlockType.BIRCH_DOOR]: 'birch_door',
  [BlockType.JUNGLE_DOOR]: 'jungle_door',
  [BlockType.ACACIA_DOOR]: 'acacia_door',
  [BlockType.DARK_OAK_DOOR]: 'dark_oak_door',
  [BlockType.MANGROVE_DOOR]: 'mangrove_door',
  [BlockType.CHERRY_DOOR]: 'cherry_door',
  [BlockType.IRON_DOOR]: 'iron_door',
  [BlockType.OAK_TRAPDOOR]: 'oak_trapdoor',
  [BlockType.SPRUCE_TRAPDOOR]: 'spruce_trapdoor',
  [BlockType.BIRCH_TRAPDOOR]: 'birch_trapdoor',
  [BlockType.JUNGLE_TRAPDOOR]: 'jungle_trapdoor',
  [BlockType.ACACIA_TRAPDOOR]: 'acacia_trapdoor',
  [BlockType.DARK_OAK_TRAPDOOR]: 'dark_oak_trapdoor',
  [BlockType.MANGROVE_TRAPDOOR]: 'mangrove_trapdoor',
  [BlockType.CHERRY_TRAPDOOR]: 'cherry_trapdoor',
  [BlockType.IRON_TRAPDOOR]: 'iron_trapdoor',
  [BlockType.OAK_FENCE]: 'oak_fence',
  [BlockType.SPRUCE_FENCE]: 'spruce_fence',
  [BlockType.BIRCH_FENCE]: 'birch_fence',
  [BlockType.JUNGLE_FENCE]: 'jungle_fence',
  [BlockType.ACACIA_FENCE]: 'acacia_fence',
  [BlockType.DARK_OAK_FENCE]: 'dark_oak_fence',
  [BlockType.MANGROVE_FENCE]: 'mangrove_fence',
  [BlockType.CHERRY_FENCE]: 'cherry_fence',
  [BlockType.OAK_FENCE_GATE]: 'oak_fence_gate',
  [BlockType.SPRUCE_FENCE_GATE]: 'spruce_fence_gate',
  [BlockType.BIRCH_FENCE_GATE]: 'birch_fence_gate',
  [BlockType.JUNGLE_FENCE_GATE]: 'jungle_fence_gate',
  [BlockType.ACACIA_FENCE_GATE]: 'acacia_fence_gate',
  [BlockType.DARK_OAK_FENCE_GATE]: 'dark_oak_fence_gate',
  [BlockType.MANGROVE_FENCE_GATE]: 'mangrove_fence_gate',
  [BlockType.CHERRY_FENCE_GATE]: 'cherry_fence_gate',
  [BlockType.STONE_WALL]: 'stone_wall',
  [BlockType.COBBLESTONE_WALL]: 'cobblestone_wall',
  [BlockType.MOSSY_COBBLESTONE_WALL]: 'mossy_cobblestone_wall',
  [BlockType.STONE_BRICK_WALL]: 'stone_brick_wall',
  [BlockType.BRICK_WALL]: 'brick_wall',
  [BlockType.SANDSTONE_WALL]: 'sandstone_wall',
  [BlockType.RED_BED]: 'red_bed',
  [BlockType.WHITE_BED]: 'white_bed',
  [BlockType.BLUE_BED]: 'blue_bed',
  [BlockType.GREEN_BED]: 'green_bed',
  [BlockType.YELLOW_BED]: 'yellow_bed',
  [BlockType.PURPLE_BED]: 'purple_bed',
  [BlockType.BLACK_BED]: 'black_bed',
  [BlockType.CYAN_BED]: 'cyan_bed',
  [BlockType.OAK_TABLE]: 'oak_table',
  [BlockType.SPRUCE_TABLE]: 'spruce_table',
  [BlockType.DARK_OAK_TABLE]: 'dark_oak_table',
  [BlockType.STONE_TABLE]: 'stone_table',
  [BlockType.OAK_CHAIR]: 'oak_chair',
  [BlockType.SPRUCE_CHAIR]: 'spruce_chair',
  [BlockType.DARK_OAK_CHAIR]: 'dark_oak_chair',
  [BlockType.WOODEN_STOOL]: 'wooden_stool',
  [BlockType.OAK_CABINET]: 'oak_cabinet',
  [BlockType.SPRUCE_CABINET]: 'spruce_cabinet',
  [BlockType.DECORATIVE_SHELF]: 'decorative_shelf',
  [BlockType.FLOWER_POT]: 'flower_pot',
  [BlockType.ARMOR_STAND]: 'armor_stand',
  [BlockType.PAINTING]: 'painting',
  [BlockType.ITEM_FRAME]: 'item_frame',
  [BlockType.CHAIN]: 'chain',
  [BlockType.BELL]: 'bell',
  [BlockType.WHITE_CANDLE]: 'white_candle',
  [BlockType.RED_CANDLE]: 'red_candle',
  [BlockType.BLUE_CANDLE]: 'blue_candle',
  [BlockType.GREEN_CANDLE]: 'green_candle',
  [BlockType.PURPLE_CANDLE]: 'purple_candle',
  [BlockType.RED_CARPET]: 'red_carpet',
  [BlockType.WHITE_CARPET]: 'white_carpet',
  [BlockType.BLUE_CARPET]: 'blue_carpet',
  [BlockType.GREEN_CARPET]: 'green_carpet',
  [BlockType.YELLOW_CARPET]: 'yellow_carpet',
  [BlockType.PURPLE_CARPET]: 'purple_carpet',
  [BlockType.BLACK_CARPET]: 'black_carpet',
  [BlockType.CYAN_CARPET]: 'cyan_carpet',
  [BlockType.RED_BANNER]: 'red_banner',
  [BlockType.BLUE_BANNER]: 'blue_banner',
  [BlockType.WHITE_BANNER]: 'white_banner',
  [BlockType.GOLD_BANNER]: 'gold_banner',
  [BlockType.FERN]: 'fern',
  [BlockType.LAVENDER]: 'lavender',
  [BlockType.POTTED_SHRUB]: 'potted_shrub',
  [BlockType.OAK_SAPLING]: 'oak_sapling',
  [BlockType.OAK_SLAB]: 'oak_slab',
  [BlockType.SPRUCE_SLAB]: 'spruce_slab',
  [BlockType.BIRCH_SLAB]: 'birch_slab',
  [BlockType.DARK_OAK_SLAB]: 'dark_oak_slab',
  [BlockType.CHERRY_SLAB]: 'cherry_slab',
  [BlockType.STONE_SLAB]: 'stone_slab',
  [BlockType.COBBLESTONE_SLAB]: 'cobblestone_slab',
  [BlockType.STONE_BRICK_SLAB]: 'stone_brick_slab',
  [BlockType.BRICK_SLAB]: 'brick_slab',
  [BlockType.SANDSTONE_SLAB]: 'sandstone_slab',
  [BlockType.QUARTZ_SLAB]: 'quartz_slab',
  [BlockType.SMOOTH_STONE_SLAB]: 'smooth_stone_slab',
  [BlockType.OAK_STAIRS]: 'oak_stairs',
  [BlockType.SPRUCE_STAIRS]: 'spruce_stairs',
  [BlockType.BIRCH_STAIRS]: 'birch_stairs',
  [BlockType.DARK_OAK_STAIRS]: 'dark_oak_stairs',
  [BlockType.CHERRY_STAIRS]: 'cherry_stairs',
  [BlockType.STONE_STAIRS]: 'stone_stairs',
  [BlockType.COBBLESTONE_STAIRS]: 'cobblestone_stairs',
  [BlockType.STONE_BRICK_STAIRS]: 'stone_brick_stairs',
  [BlockType.BRICK_STAIRS]: 'brick_stairs',
  [BlockType.SANDSTONE_STAIRS]: 'sandstone_stairs',
  [BlockType.QUARTZ_STAIRS]: 'quartz_stairs',
  [BlockType.ROOF_TILE_STAIRS]: 'roof_tile_stairs',
  [BlockType.GLASS_PANE]: 'glass_pane',
  [BlockType.STAINED_GLASS_PANE_CYAN]: 'stained_glass_pane_cyan',
  [BlockType.STAINED_GLASS_PANE_RED]: 'stained_glass_pane_red',
  [BlockType.STAINED_GLASS_PANE_WHITE]: 'stained_glass_pane_white',
  [BlockType.QUARTZ_PILLAR]: 'quartz_pillar',
  [BlockType.STONE_PILLAR]: 'stone_pillar',
  [BlockType.WOODEN_BEAM]: 'wooden_beam',
  [BlockType.TERRACOTTA_ROOF]: 'terracotta_roof',
  [BlockType.SLATE_ROOF]: 'slate_roof',
  [BlockType.SLATE_ROOF_STAIRS]: 'slate_roof_stairs',
  [BlockType.SLATE_ROOF_SLAB]: 'slate_roof_slab',
  [BlockType.POLISHED_ANDESITE]: 'polished_andesite',
  [BlockType.CHECKERED_TILE]: 'checkered_tile',
};

export function getBlockDropItemId(type: BlockType | number): string | null {
  return BLOCK_TO_ITEM[type] ?? null;
}

export function addItemToSlots(
  slots: (ItemStackData | null)[],
  itemId: string,
  count: number,
  durability?: number,
  maxDurability?: number
): number {
  let remaining = count;
  const maxDur = maxDurability ?? ITEM_MAX_DURABILITY[itemId];
  const stackLimit = maxDur ? 1 : 64;

  if (stackLimit > 1) {
    for (let i = 0; i < slots.length && remaining > 0; i++) {
      const s = slots[i];
      if (s && s.id === itemId && s.count < stackLimit) {
        const add = Math.min(stackLimit - s.count, remaining);
        s.count += add;
        remaining -= add;
      }
    }
  }

  for (let i = 0; i < slots.length && remaining > 0; i++) {
    if (!slots[i]) {
      const add = Math.min(stackLimit, remaining);
      slots[i] = maxDur
        ? { id: itemId, count: add, durability: durability ?? maxDur, maxDurability: maxDur }
        : { id: itemId, count: add };
      remaining -= add;
    }
  }

  return count - remaining;
}

export function stepFurnaceContainer(container: ContainerStateData, dtSec: number): boolean {
  if (container.kind !== 'furnace') return false;
  let dirty = false;
  if (!Array.isArray(container.slots) || container.slots.length < 3) {
    container.slots = [null, null, null];
    dirty = true;
  }

  const input = container.slots[0];
  const fuel = container.slots[1];
  const output = container.slots[2];

  const smeltedId = input ? SMELTING_MAP[input.id] : undefined;
  const canSmelt =
    Boolean(smeltedId) && (!output || (output.id === smeltedId && output.count < 64));

  let burnTime = container.burnTime ?? 0;
  let maxBurnTime = container.maxBurnTime ?? 0;
  let cookTime = container.cookTime ?? 0;
  const maxCookTime = container.maxCookTime ?? 4;

  if (burnTime > 0) {
    burnTime = Math.max(0, burnTime - dtSec);
    dirty = true;
  }

  if (burnTime <= 0 && canSmelt && fuel && FUEL_MAP[fuel.id]) {
    const val = FUEL_MAP[fuel.id]!;
    burnTime = val;
    maxBurnTime = val;
    if (fuel.count > 1) {
      fuel.count -= 1;
    } else {
      container.slots[1] = null;
    }
    dirty = true;
  }

  if (burnTime > 0 && canSmelt && smeltedId) {
    cookTime += dtSec;
    dirty = true;
    if (cookTime >= maxCookTime) {
      cookTime = 0;
      if (input!.count > 1) {
        input!.count -= 1;
      } else {
        container.slots[0] = null;
      }
      if (!output) {
        container.slots[2] = { id: smeltedId, count: 1 };
      } else {
        output.count += 1;
      }
    }
  } else if (cookTime > 0) {
    cookTime = 0;
    dirty = true;
  }

  container.burnTime = burnTime;
  container.maxBurnTime = maxBurnTime;
  container.cookTime = cookTime;
  container.maxCookTime = maxCookTime;

  return dirty;
}

export class ServerSimulation {
  private mobMeta = new Map<string, MobRuntimeMeta>();
  private projectileMeta = new Map<string, ProjectileRuntimeMeta>();
  private fluidQueue: { x: number; y: number; z: number; type: BlockType.WATER | BlockType.LAVA; spread: number }[] = [];
  private fluidQueuedKeys = new Set<string>();
  private fluidTick = 0;
  private entityCounter = 1;
  private activeFarmland = new Map<string, { x: number; y: number; z: number; drySeconds: number }>();
  private activeCrops = new Map<string, { x: number; y: number; z: number; growthAccum: number }>();

  constructor(
    private readonly state: GlobalWorldState,
    private readonly worldStore: WorldStore,
    private readonly terrain: TerrainHelper
  ) {}

  private nextId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${this.entityCounter++}`;
  }

  public hydratePersistentEntities(): void {
    this.activeFarmland.clear();
    this.activeCrops.clear();
    const modEntries = this.worldStore.getModifiedBlockEntries();
    for (const [key, blockType] of modEntries) {
      if (!isFarmlandBlock(blockType) && !isCropBlock(blockType)) continue;
      const parts = key.split(',');
      if (parts.length !== 3) continue;
      const bx = Number(parts[0]);
      const by = Number(parts[1]);
      const bz = Number(parts[2]);
      if (!Number.isInteger(bx) || !Number.isInteger(by) || !Number.isInteger(bz)) continue;
      if (isFarmlandBlock(blockType)) {
        this.activeFarmland.set(key, { x: bx, y: by, z: bz, drySeconds: 0 });
      } else if (isCropBlock(blockType)) {
        this.activeCrops.set(key, { x: bx, y: by, z: bz, growthAccum: 0 });
      }
    }

    const savedMobs = this.worldStore.getAllMobs();
    let hydratedWardens = 0;
    for (const m of savedMobs) {
      if (!VALID_MOB_TYPES.has(m.type)) continue;
      const stats = MOB_STATS[m.type];
      const schema = new MobSchema();
      schema.id = m.id;
      schema.type = m.type;
      schema.x = m.x;
      schema.y = m.y;
      schema.z = m.z;
      schema.yaw = m.yaw;
      const rawMax = Number.isFinite(m.maxHealth) && m.maxHealth > 0 ? m.maxHealth : stats.health;
      const safeMaxHealth = stats.health;
      const rawHealth = Number.isFinite(m.health) ? m.health : rawMax;
      schema.health = Math.max(1, Math.min(safeMaxHealth, rawHealth > 0 ? rawHealth : safeMaxHealth));
      schema.maxHealth = safeMaxHealth;
      schema.isHostile = stats.hostile;
      this.state.mobs.set(m.id, schema);
      this.mobMeta.set(m.id, {
        isBoss: stats.boss,
        speed: stats.speed,
        damage: stats.damage,
        attackCooldown: 0,
        wanderTimer: Math.random() * 2,
        targetYaw: m.yaw,
        provokedBy: null,
        fuseTimer: 0,
        persistCounter: 0,
      });
      if (m.type === 'warden') {
        hydratedWardens++;
      }
    }

    if (hydratedWardens > 0) {
      console.log(`[ServerSimulation] Hydrated ${hydratedWardens} persisted Warden(s) from world_mobs.`);
    }

    if (this.state.mobs.size === 0) {
      this.spawnInitialPack();
    }
  }

  public spawnInitialPack(): void {
    const initialTypes: { type: MobType; angle: number; dist: number }[] = [
      { type: 'pig', angle: 0.4, dist: 14 },
      { type: 'cow', angle: 1.5, dist: 18 },
      { type: 'sheep', angle: 2.6, dist: 16 },
      { type: 'chicken', angle: 3.7, dist: 13 },
      { type: 'iron_golem', angle: 4.5, dist: 11 },
      { type: 'zombie', angle: 5.2, dist: 24 },
      { type: 'skeleton', angle: 0.9, dist: 27 },
      { type: 'spider', angle: 2.1, dist: 26 },
    ];
    for (const item of initialTypes) {
      const x = Math.cos(item.angle) * item.dist;
      const z = Math.sin(item.angle) * item.dist;
      const y = this.terrain.findSafeSurfaceY(x, z, undefined, (bx, by, bz) =>
        this.worldStore.getModifiedBlock(bx, by, bz)
      );
      this.spawnMob(item.type, x, y, z, true);
    }
  }

  public spawnMob(type: MobType, x: number, y: number, z: number, persist = true): MobSchema | null {
    if (!VALID_MOB_TYPES.has(type)) return null;
    const stats = MOB_STATS[type];
    if (!stats.boss && this.state.mobs.size >= 36) {
      return null;
    }

    const id = this.nextId('mob');
    const safeY =
      type === 'ender_dragon' || type === 'wither'
        ? Math.max(y, 44)
        : this.terrain.findSafeSurfaceY(x, z, y, (bx, by, bz) =>
            this.worldStore.getModifiedBlock(bx, by, bz)
          );

    const mob = new MobSchema();
    mob.id = id;
    mob.type = type;
    mob.x = x;
    mob.y = safeY;
    mob.z = z;
    mob.yaw = Math.random() * Math.PI * 2;
    mob.health = stats.health;
    mob.maxHealth = stats.health;
    mob.isHostile = stats.hostile;
    mob.hurtSeq = 0;

    this.state.mobs.set(id, mob);
    this.mobMeta.set(id, {
      isBoss: stats.boss,
      speed: stats.speed,
      damage: stats.damage,
      attackCooldown: 0.5,
      wanderTimer: Math.random() * 2,
      targetYaw: mob.yaw,
      provokedBy: null,
      fuseTimer: 0,
      persistCounter: 0,
    });

    if (persist) {
      this.worldStore.saveMob({
        id,
        type,
        x: mob.x,
        y: mob.y,
        z: mob.z,
        yaw: mob.yaw,
        health: mob.health,
        maxHealth: mob.maxHealth,
        isBoss: stats.boss,
        updatedAt: Date.now(),
      });
    }
    return mob;
  }

  public spawnItemDrop(
    itemId: string,
    count: number,
    x: number,
    y: number,
    z: number,
    vx = 0,
    vy = 4.2,
    vz = 0,
    durability?: number,
    maxDurability?: number
  ): ItemDropSchema {
    // Cap item drops at 96 globally so the server stays fast
    if (this.state.itemDrops.size >= 96) {
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      this.state.itemDrops.forEach((drop, key) => {
        if (drop.createdAt < oldestAt) {
          oldestAt = drop.createdAt;
          oldestKey = key;
        }
      });
      if (oldestKey) this.state.itemDrops.delete(oldestKey);
    }

    const drop = new ItemDropSchema();
    drop.id = this.nextId('drop');
    drop.itemId = itemId;
    drop.count = Math.max(1, Math.min(64, Math.floor(count)));
    drop.durability = durability ?? 0;
    drop.maxDurability = maxDurability ?? 0;
    drop.x = x;
    drop.y = y;
    drop.z = z;
    drop.vx = vx;
    drop.vy = vy;
    drop.vz = vz;
    drop.createdAt = Date.now();
    this.state.itemDrops.set(drop.id, drop);
    return drop;
  }

  public spawnProjectile(
    kind: ProjectileKind,
    ownerSessionId: string,
    fromPlayer: boolean,
    ox: number,
    oy: number,
    oz: number,
    vx: number,
    vy: number,
    vz: number,
    damage: number,
    radius = 0
  ): ProjectileSchema {
    if (this.state.projectiles.size >= 80) {
      const firstKey = this.state.projectiles.keys().next().value as string | undefined;
      if (firstKey) {
        this.state.projectiles.delete(firstKey);
        this.projectileMeta.delete(firstKey);
      }
    }

    const p = new ProjectileSchema();
    p.id = this.nextId('proj');
    p.kind = kind;
    p.ownerSessionId = ownerSessionId;
    p.fromPlayer = fromPlayer;
    p.x = ox;
    p.y = oy;
    p.z = oz;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    this.state.projectiles.set(p.id, p);

    const gravity =
      kind === 'arrow' || kind === 'mob_arrow'
        ? 14
        : kind === 'ender_pearl'
        ? 18
        : 0;
    this.projectileMeta.set(p.id, {
      radius,
      damage,
      gravity,
      ttlMs: kind === 'sonic_boom' ? 1400 : 4500,
      createdAt: Date.now(),
    });
    return p;
  }

  public damageMob(
    mobId: string,
    damage: number,
    knockX: number,
    knockZ: number,
    attacker?: PlayerSchema
  ): {
    hit: boolean;
    killed: boolean;
    mobType?: MobType;
    isBoss?: boolean;
    dropItem?: string;
    xp?: number;
    newHealth?: number;
  } {
    const mob = this.state.mobs.get(mobId);
    const meta = this.mobMeta.get(mobId);
    if (!mob || !meta) return { hit: false, killed: false };
    const mobType = mob.type as MobType;
    const stats = MOB_STATS[mobType];
    if (!Number.isFinite(mob.maxHealth) || mob.maxHealth <= 0) {
      mob.maxHealth = stats.health;
    }
    if (!Number.isFinite(mob.health)) {
      mob.health = mob.maxHealth;
    }
    if (mob.health <= 0) return { hit: false, killed: false };

    const safeDamage = Number.isFinite(damage) && damage > 0 ? damage : 0;
    mob.health = Math.max(0, Math.round((mob.health - safeDamage) * 10) / 10);
    mob.hurtSeq += 1;
    const clampedKx = Number.isFinite(knockX) ? Math.max(-14, Math.min(14, knockX)) : 0;
    const clampedKz = Number.isFinite(knockZ) ? Math.max(-14, Math.min(14, knockZ)) : 0;
    mob.vx = Math.max(-14, Math.min(14, mob.vx + clampedKx));
    mob.vy = Math.max(mob.vy, meta.isBoss ? 1.5 : 4.2);
    mob.vz = Math.max(-14, Math.min(14, mob.vz + clampedKz));
    if (attacker) {
      meta.provokedBy = attacker.sessionId;
    }

    if (mob.health <= 0) {
      const mx = mob.x;
      const my = mob.y;
      const mz = mob.z;
      this.state.mobs.delete(mobId);
      this.mobMeta.delete(mobId);
      this.worldStore.deleteMob(mobId);

      // Spawn shared item drop on death
      this.spawnItemDrop(
        stats.drop,
        stats.dropCount,
        mx,
        my + 0.6,
        mz,
        (Math.random() - 0.5) * 2.5,
        4.5,
        (Math.random() - 0.5) * 2.5
      );

      if (attacker) {
        attacker.experience += stats.xp;
        while (attacker.experience >= attacker.level * 50) {
          attacker.experience -= attacker.level * 50;
          attacker.level += 1;
        }
      }

      return {
        hit: true,
        killed: true,
        mobType,
        isBoss: stats.boss,
        dropItem: stats.drop,
        xp: stats.xp,
        newHealth: 0,
      };
    }

    // Persist partial boss HP immediately so restarts never restore full health on damaged bosses
    if (meta.isBoss) {
      meta.persistCounter = 0;
      this.worldStore.saveMob({
        id: mob.id,
        type: mobType,
        x: mob.x,
        y: mob.y,
        z: mob.z,
        yaw: mob.yaw,
        health: mob.health,
        maxHealth: mob.maxHealth,
        isBoss: true,
        updatedAt: Date.now(),
      });
    }

    return { hit: true, killed: false, mobType, isBoss: stats.boss, newHealth: mob.health };
  }

  /**
   * Lists ALL Wardens across both live Colyseus state and persisted world_mobs records,
   * deduplicated by exact ID with no distance filtering.
   */
  public getAllWardensForAdmin(): AdminWardenEntry[] {
    const byId = new Map<string, AdminWardenEntry>();

    this.state.mobs.forEach((mob, id) => {
      if (mob.type !== 'warden') return;
      byId.set(id, {
        id,
        x: mob.x,
        y: mob.y,
        z: mob.z,
        health: mob.health,
        maxHealth: mob.maxHealth,
        isAlive: mob.health > 0,
        source: 'loaded',
      });
    });

    for (const m of this.worldStore.getAllMobs()) {
      if (m.type !== 'warden') continue;
      const existing = byId.get(m.id);
      if (existing) {
        existing.source = 'both';
        existing.updatedAt = m.updatedAt;
      } else {
        byId.set(m.id, {
          id: m.id,
          x: m.x,
          y: m.y,
          z: m.z,
          health: m.health,
          maxHealth: m.maxHealth,
          isAlive: m.health > 0,
          source: 'persisted',
          updatedAt: m.updatedAt,
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Safely removes exactly ONE mob by its authoritative ID from both live state and persistence.
   * Never performs mass deletion.
   */
  public removeMobById(
    mobId: string,
    expectedType?: MobType
  ): { removed: boolean; mob?: PersistedMobRecord; reason?: string } {
    const cleanId = mobId.trim();
    if (!cleanId) {
      return { removed: false, reason: 'Invalid mob ID.' };
    }

    const live = this.state.mobs.get(cleanId);
    const persisted = this.worldStore.getAllMobs().find((m) => m.id === cleanId);

    if (!live && !persisted) {
      return { removed: false, reason: `Mob "${cleanId}" was not found.` };
    }

    const actualType = (live?.type ?? persisted?.type) as MobType;
    if (expectedType && actualType !== expectedType) {
      return {
        removed: false,
        reason: `Mob "${cleanId}" is type "${actualType}", not "${expectedType}".`,
      };
    }

    const snapshot: PersistedMobRecord = {
      id: cleanId,
      type: actualType,
      x: live ? live.x : persisted!.x,
      y: live ? live.y : persisted!.y,
      z: live ? live.z : persisted!.z,
      yaw: live ? live.yaw : persisted!.yaw,
      health: live ? live.health : persisted!.health,
      maxHealth: live ? live.maxHealth : persisted!.maxHealth,
      isBoss: MOB_STATS[actualType]?.boss ?? Boolean(persisted?.isBoss),
      updatedAt: Date.now(),
    };

    if (live) {
      this.state.mobs.delete(cleanId);
      this.mobMeta.delete(cleanId);
    }
    this.worldStore.deleteMob(cleanId);

    return { removed: true, mob: snapshot };
  }

  public registerWaterBucketPlacement(x: number, y: number, z: number, existingType: BlockType, maxBlocks = 49): string {
    const sourceId = this.nextId('wb');
    const originAlreadyWater = existingType === BlockType.WATER;
    const remaining = Math.max(0, originAlreadyWater ? maxBlocks : maxBlocks - 1);
    this.worldStore.saveWaterMetaBatch([
      {
        x,
        y,
        z,
        meta: {
          kind: 'bucket',
          sourceId,
          ox: x,
          oy: y,
          oz: z,
          remaining,
        },
      },
    ]);
    return sourceId;
  }

  public getWaterKind(x: number, y: number, z: number): 'natural' | 'static' | 'bucket' {
    const meta = this.worldStore.getWaterMeta(x, y, z);
    if (!meta) return 'natural';
    return meta.kind;
  }

  public getBucketRemaining(x: number, y: number, z: number): number {
    const meta = this.worldStore.getWaterMeta(x, y, z);
    if (!meta || meta.kind !== 'bucket') return 0;
    const ox = meta.ox ?? x;
    const oy = meta.oy ?? y;
    const oz = meta.oz ?? z;
    const origin = this.worldStore.getWaterMeta(ox, oy, oz);
    if (!origin || origin.kind !== 'bucket' || origin.sourceId !== meta.sourceId) return 0;
    return Math.max(0, origin.remaining ?? 0);
  }

  private canWaterCellSpread(x: number, y: number, z: number): boolean {
    const meta = this.worldStore.getWaterMeta(x, y, z);
    if (!meta || meta.kind === 'natural') return true;
    if (meta.kind === 'static') return false;
    return this.getBucketRemaining(x, y, z) > 0;
  }

  public queueFluidAndGravityAround(changes: BlockDelta[]): BlockDelta[] {
    const gravityDeltas: BlockDelta[] = [];
    const seenCols = new Set<string>();

    for (const c of changes) {
      if (c.type === BlockType.WATER || c.type === BlockType.LAVA) {
        if (c.type === BlockType.LAVA || this.canWaterCellSpread(c.x, c.y, c.z)) {
          this.enqueueFluid(c.x, c.y, c.z, c.type, 0);
        }
      } else {
        // Wake neighbor fluids when a block changes (skip static water & exhausted bucket water)
        const neighbors = [
          [c.x + 1, c.y, c.z],
          [c.x - 1, c.y, c.z],
          [c.x, c.y + 1, c.z],
          [c.x, c.y - 1, c.z],
          [c.x, c.y, c.z + 1],
          [c.x, c.y, c.z - 1],
        ];
        for (const [nx, ny, nz] of neighbors) {
          const nb = this.getBlock(nx, ny, nz);
          if (nb === BlockType.LAVA || (nb === BlockType.WATER && this.canWaterCellSpread(nx, ny, nz))) {
            this.enqueueFluid(nx, ny, nz, nb, 0);
          }
        }
      }

      // Check gravity for Sand/Gravel placed directly OR columns above mined blocks
      const colKey = `${c.x},${c.z}`;
      if (!seenCols.has(colKey)) {
        seenCols.add(colKey);
        const startY = c.type === BlockType.SAND || c.type === BlockType.GRAVEL ? c.y : c.y + 1;
        let scanY = startY;
        while (scanY < CHUNK_HEIGHT - 1) {
          const b = this.getBlock(c.x, scanY, c.z);
          if (b !== BlockType.SAND && b !== BlockType.GRAVEL) break;
          let targetY = scanY;
          while (targetY > 1) {
            const below = this.getBlock(c.x, targetY - 1, c.z);
            if (below === BlockType.AIR || below === BlockType.WATER || below === BlockType.LAVA) {
              targetY--;
            } else {
              break;
            }
          }
          if (targetY !== scanY) {
            gravityDeltas.push({ x: c.x, y: scanY, z: c.z, type: BlockType.AIR });
            gravityDeltas.push({ x: c.x, y: targetY, z: c.z, type: b });
          }
          scanY++;
        }
      }
    }

    return gravityDeltas;
  }

  private enqueueFluid(x: number, y: number, z: number, type: BlockType.WATER | BlockType.LAVA, spread: number): void {
    if (y <= 1 || y >= CHUNK_HEIGHT - 1) return;
    const key = `${x},${y},${z},${type}`;
    if (this.fluidQueuedKeys.has(key) || this.fluidQueue.length > 1200) return;
    this.fluidQueuedKeys.add(key);
    this.fluidQueue.push({ x, y, z, type, spread });
  }

  public stepFluids(): BlockDelta[] {
    if (this.fluidQueue.length === 0) return [];
    this.fluidTick++;
    const batch: BlockDelta[] = [];
    const waterMetaUpserts: { x: number; y: number; z: number; meta: WaterCellMeta }[] = [];
    const dirtyOrigins = new Map<string, { x: number; y: number; z: number; meta: WaterCellMeta }>();
    const deferredLava: { x: number; y: number; z: number; type: BlockType.WATER | BlockType.LAVA; spread: number }[] = [];
    const touchedCoords = new Set<string>();
    const maxOps = 18;
    const initialLen = this.fluidQueue.length;
    let inspected = 0;
    let ops = 0;

    const pushFluidDelta = (x: number, y: number, z: number, type: BlockType) => {
      const ck = `${x},${y},${z}`;
      if (touchedCoords.has(ck)) return false;
      touchedCoords.add(ck);
      batch.push({ x, y, z, type });
      return true;
    };

    const resolveBucketOrigin = (
      x: number,
      y: number,
      z: number,
      cellMeta: WaterCellMeta
    ): { ox: number; oy: number; oz: number; origin: WaterCellMeta } | null => {
      if (cellMeta.kind !== 'bucket' || !cellMeta.sourceId) return null;
      const ox = cellMeta.ox ?? x;
      const oy = cellMeta.oy ?? y;
      const oz = cellMeta.oz ?? z;
      const originKey = `${ox},${oy},${oz}`;
      const origin = dirtyOrigins.get(originKey)?.meta ?? this.worldStore.getWaterMeta(ox, oy, oz);
      if (!origin || origin.kind !== 'bucket' || origin.sourceId !== cellMeta.sourceId) return null;
      return { ox, oy, oz, origin };
    };

    const trySpreadWaterCell = (
      nx: number,
      ny: number,
      nz: number,
      sourceMeta: WaterCellMeta | undefined,
      sourceX: number,
      sourceY: number,
      sourceZ: number,
      nextSpread: number
    ): boolean => {
      const ck = `${nx},${ny},${nz}`;
      if (touchedCoords.has(ck)) return false;

      if (sourceMeta?.kind === 'bucket') {
        const resolved = resolveBucketOrigin(sourceX, sourceY, sourceZ, sourceMeta);
        if (!resolved || (resolved.origin.remaining ?? 0) <= 0) return false;
        if (!pushFluidDelta(nx, ny, nz, BlockType.WATER)) return false;
        const nextRemaining = Math.max(0, (resolved.origin.remaining ?? 0) - 1);
        const updatedOrigin: WaterCellMeta = { ...resolved.origin, remaining: nextRemaining };
        dirtyOrigins.set(`${resolved.ox},${resolved.oy},${resolved.oz}`, {
          x: resolved.ox,
          y: resolved.oy,
          z: resolved.oz,
          meta: updatedOrigin,
        });
        waterMetaUpserts.push({
          x: nx,
          y: ny,
          z: nz,
          meta: {
            kind: 'bucket',
            sourceId: resolved.origin.sourceId,
            ox: resolved.ox,
            oy: resolved.oy,
            oz: resolved.oz,
          },
        });
        if (nextRemaining > 0) {
          this.enqueueFluid(nx, ny, nz, BlockType.WATER, nextSpread);
        }
        return true;
      }

      // Natural water retains infinite spreading/replenishing with no budget cap
      if (!pushFluidDelta(nx, ny, nz, BlockType.WATER)) return false;
      this.enqueueFluid(nx, ny, nz, BlockType.WATER, nextSpread);
      return true;
    };

    while (this.fluidQueue.length > 0 && ops < maxOps && inspected < initialLen) {
      const head = this.fluidQueue.shift()!;
      inspected++;
      if (head.type === BlockType.LAVA && this.fluidTick % 3 !== 0) {
        deferredLava.push(head);
        continue;
      }
      this.fluidQueuedKeys.delete(`${head.x},${head.y},${head.z},${head.type}`);
      ops++;

      const cur = this.getBlock(head.x, head.y, head.z);
      if (cur !== head.type) continue;

      const waterMeta =
        head.type === BlockType.WATER ? this.worldStore.getWaterMeta(head.x, head.y, head.z) : undefined;
      if (head.type === BlockType.WATER) {
        if (waterMeta?.kind === 'static') continue;
        if (waterMeta?.kind === 'bucket') {
          const resolved = resolveBucketOrigin(head.x, head.y, head.z, waterMeta);
          if (!resolved || (resolved.origin.remaining ?? 0) <= 0) continue;
        }
      }

      const below = this.getBlock(head.x, head.y - 1, head.z);
      if (head.y > 2 && (below === BlockType.AIR || (head.type === BlockType.WATER && isCropBlock(below)))) {
        if (head.type === BlockType.WATER) {
          trySpreadWaterCell(head.x, head.y - 1, head.z, waterMeta, head.x, head.y, head.z, 0);
        } else {
          pushFluidDelta(head.x, head.y - 1, head.z, head.type);
          this.enqueueFluid(head.x, head.y - 1, head.z, head.type, 0);
        }
        continue;
      }
      if (head.type === BlockType.WATER && below === BlockType.LAVA) {
        pushFluidDelta(head.x, head.y - 1, head.z, BlockType.OBSIDIAN);
        continue;
      }
      if (head.type === BlockType.LAVA && below === BlockType.WATER) {
        pushFluidDelta(head.x, head.y - 1, head.z, BlockType.STONE);
        continue;
      }

      // Bucket water can flow up to its full 49-block budget (including narrow channels);
      // natural water keeps its normal spread radius with infinite replenishing.
      const maxSpread =
        head.type === BlockType.LAVA ? 3 : waterMeta?.kind === 'bucket' ? 49 : 5;
      if (head.spread >= maxSpread) continue;

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dz] of dirs) {
        if (waterMeta?.kind === 'bucket') {
          const resolved = resolveBucketOrigin(head.x, head.y, head.z, waterMeta);
          if (!resolved || (resolved.origin.remaining ?? 0) <= 0) break;
        }
        const nx = head.x + dx;
        const nz = head.z + dz;
        const nb = this.getBlock(nx, head.y, nz);
        if (nb === BlockType.AIR || (head.type === BlockType.WATER && isCropBlock(nb))) {
          if (head.type === BlockType.WATER) {
            trySpreadWaterCell(nx, head.y, nz, waterMeta, head.x, head.y, head.z, head.spread + 1);
          } else {
            pushFluidDelta(nx, head.y, nz, head.type);
            this.enqueueFluid(nx, head.y, nz, head.type, head.spread + 1);
          }
        } else if (head.type === BlockType.WATER && nb === BlockType.LAVA) {
          pushFluidDelta(nx, head.y, nz, BlockType.COBBLESTONE);
        } else if (head.type === BlockType.LAVA && nb === BlockType.WATER) {
          pushFluidDelta(nx, head.y, nz, BlockType.COBBLESTONE);
        }
      }
    }

    if (deferredLava.length > 0) {
      this.fluidQueue.unshift(...deferredLava);
    }

    if (waterMetaUpserts.length > 0 || dirtyOrigins.size > 0) {
      this.worldStore.saveWaterMetaBatch([...waterMetaUpserts, ...dirtyOrigins.values()]);
    }

    return batch;
  }

  public getBlock(x: number, y: number, z: number): BlockType {
    return this.terrain.getBlock(x, y, z, (bx, by, bz) => this.worldStore.getModifiedBlock(bx, by, bz));
  }

  public registerFarmland(x: number, y: number, z: number): void {
    const key = `${x},${y},${z}`;
    const existing = this.activeFarmland.get(key);
    if (existing) {
      existing.drySeconds = 0;
    } else {
      this.activeFarmland.set(key, { x, y, z, drySeconds: 0 });
    }
  }

  public unregisterFarmland(x: number, y: number, z: number): void {
    this.activeFarmland.delete(`${x},${y},${z}`);
  }

  public registerCrop(x: number, y: number, z: number): void {
    const key = `${x},${y},${z}`;
    this.activeCrops.set(key, { x, y, z, growthAccum: 0 });
  }

  public unregisterCrop(x: number, y: number, z: number): void {
    this.activeCrops.delete(`${x},${y},${z}`);
  }

  public getTrackedFarmCounts(): { farmland: number; crops: number } {
    return { farmland: this.activeFarmland.size, crops: this.activeCrops.size };
  }

  public hasOpenSky(x: number, y: number, z: number): boolean {
    for (let cy = y + 1; cy < CHUNK_HEIGHT; cy++) {
      const b = this.getBlock(x, cy, z);
      if (b !== BlockType.AIR && !isCropBlock(b)) {
        return false;
      }
    }
    return true;
  }

  public isFarmlandHydrated(x: number, y: number, z: number, weather: string = this.state.weather): boolean {
    for (let dy = 0; dy <= 1; dy++) {
      const cy = y + dy;
      if (cy <= 0 || cy >= CHUNK_HEIGHT) continue;
      for (let dx = -4; dx <= 4; dx++) {
        for (let dz = -4; dz <= 4; dz++) {
          if (this.getBlock(x + dx, cy, z + dz) === BlockType.WATER) {
            return true;
          }
        }
      }
    }
    if ((weather === 'rain' || weather === 'thunder') && this.hasOpenSky(x, y, z)) {
      return true;
    }
    return false;
  }

  public spawnCropDropsAt(cropType: BlockType, x: number, y: number, z: number): { itemId: string; count: number }[] {
    const drops = computeCropDrops(cropType);
    for (const d of drops) {
      if (d.count <= 0) continue;
      this.spawnItemDrop(
        d.itemId,
        d.count,
        x + 0.5,
        y + 0.35,
        z + 0.5,
        (Math.random() - 0.5) * 1.8,
        3.2,
        (Math.random() - 0.5) * 1.8
      );
    }
    return drops;
  }

  public onBlocksChangedForFarming(changes: BlockDelta[]): {
    cascadeDeltas: BlockDelta[];
    cropPops: { x: number; y: number; z: number; cropType: BlockType }[];
  } {
    const cascadeDeltas: BlockDelta[] = [];
    const cropPops: { x: number; y: number; z: number; cropType: BlockType }[] = [];
    const replacedSet = new Set<string>(changes.map((c) => `${c.x},${c.y},${c.z}`));

    for (const c of changes) {
      if (isFarmlandBlock(c.type)) {
        this.registerFarmland(c.x, c.y, c.z);
      } else {
        this.unregisterFarmland(c.x, c.y, c.z);
      }

      if (isCropBlock(c.type)) {
        this.registerCrop(c.x, c.y, c.z);
      } else {
        this.unregisterCrop(c.x, c.y, c.z);
      }

      // Placing a solid block onto farmland reverts farmland to dirt
      if (this.terrain.isSolid(c.type) && c.y > 1) {
        const below = this.getBlock(c.x, c.y - 1, c.z);
        if (isFarmlandBlock(below) && !replacedSet.has(`${c.x},${c.y - 1},${c.z}`)) {
          this.unregisterFarmland(c.x, c.y - 1, c.z);
          cascadeDeltas.push({ x: c.x, y: c.y - 1, z: c.z, type: BlockType.DIRT });
          replacedSet.add(`${c.x},${c.y - 1},${c.z}`);
        }
      }

      // Breaking or replacing farmland beneath a crop pops the crop
      if (!isFarmlandBlock(c.type) && c.y < CHUNK_HEIGHT - 1) {
        const aboveKey = `${c.x},${c.y + 1},${c.z}`;
        if (!replacedSet.has(aboveKey)) {
          const above = this.getBlock(c.x, c.y + 1, c.z);
          if (isCropBlock(above)) {
            this.unregisterCrop(c.x, c.y + 1, c.z);
            cascadeDeltas.push({ x: c.x, y: c.y + 1, z: c.z, type: BlockType.AIR });
            cropPops.push({ x: c.x, y: c.y + 1, z: c.z, cropType: above });
            replacedSet.add(aboveKey);
          }
        }
      }
    }

    return { cascadeDeltas, cropPops };
  }

  public stepFarming(
    dtSec: number,
    weather: string = this.state.weather,
    options?: { stageDurationSec?: number; dryRevertSec?: number }
  ): { deltas: BlockDelta[]; cropPops: { x: number; y: number; z: number; cropType: BlockType }[] } {
    const stageDurationSec = options?.stageDurationSec ?? 10;
    const dryRevertSec = options?.dryRevertSec ?? 40;
    const deltas: BlockDelta[] = [];
    const cropPops: { x: number; y: number; z: number; cropType: BlockType }[] = [];

    // 1. Update Farmland hydration & reversion
    for (const [key, entry] of this.activeFarmland.entries()) {
      const cur = this.getBlock(entry.x, entry.y, entry.z);
      if (!isFarmlandBlock(cur)) {
        this.activeFarmland.delete(key);
        continue;
      }

      const above = this.getBlock(entry.x, entry.y + 1, entry.z);
      if (this.terrain.isSolid(above)) {
        deltas.push({ x: entry.x, y: entry.y, z: entry.z, type: BlockType.DIRT });
        this.activeFarmland.delete(key);
        continue;
      }

      const hydrated = this.isFarmlandHydrated(entry.x, entry.y, entry.z, weather);
      if (hydrated) {
        entry.drySeconds = 0;
        if (cur !== BlockType.FARMLAND_WET) {
          deltas.push({ x: entry.x, y: entry.y, z: entry.z, type: BlockType.FARMLAND_WET });
        }
      } else {
        if (cur !== BlockType.FARMLAND) {
          deltas.push({ x: entry.x, y: entry.y, z: entry.z, type: BlockType.FARMLAND });
        }
        if (!isCropBlock(above)) {
          entry.drySeconds += dtSec;
          if (entry.drySeconds >= dryRevertSec) {
            deltas.push({ x: entry.x, y: entry.y, z: entry.z, type: BlockType.DIRT });
            this.activeFarmland.delete(key);
          }
        } else {
          entry.drySeconds = 0;
        }
      }
    }

    // 2. Update Crop support & growth stages
    for (const [key, crop] of this.activeCrops.entries()) {
      const cur = this.getBlock(crop.x, crop.y, crop.z);
      if (!isCropBlock(cur)) {
        this.activeCrops.delete(key);
        continue;
      }

      const below = this.getBlock(crop.x, crop.y - 1, crop.z);
      if (!isFarmlandBlock(below)) {
        deltas.push({ x: crop.x, y: crop.y, z: crop.z, type: BlockType.AIR });
        cropPops.push({ x: crop.x, y: crop.y, z: crop.z, cropType: cur });
        this.activeCrops.delete(key);
        continue;
      }

      if (isMatureCrop(cur)) continue;

      const hydratedBelow = below === BlockType.FARMLAND_WET;
      const above = this.getBlock(crop.x, crop.y + 1, crop.z);
      const unsuitable = !hydratedBelow || this.terrain.isSolid(above);
      if (unsuitable) {
        continue;
      }

      crop.growthAccum += dtSec;
      if (crop.growthAccum >= stageDurationSec) {
        const nextStage = getNextCropStage(cur);
        crop.growthAccum = 0;
        if (nextStage !== null) {
          deltas.push({ x: crop.x, y: crop.y, z: crop.z, type: nextStage });
        }
      }
    }

    return { deltas, cropPops };
  }

  public stepEntities(
    dtSec: number,
    callbacks: {
      isPlayerSpawnProtected: (sessionId: string) => boolean;
      onMobHitPlayer: (
        target: PlayerSchema,
        mob: MobSchema,
        damage: number,
        kbX: number,
        kbZ: number
      ) => void;
      onCreeperExplode: (cx: number, cy: number, cz: number, mob: MobSchema) => void;
      onProjectileBlockImpact: (
        proj: ProjectileSchema,
        radius: number,
        damage: number,
        excludeMobId?: string
      ) => void;
      onMobDamaged?: (
        mobId: string,
        attacker: PlayerSchema | undefined,
        damage: number,
        result: {
          hit: boolean;
          killed: boolean;
          mobType?: MobType;
          isBoss?: boolean;
          dropItem?: string;
          xp?: number;
          newHealth?: number;
        }
      ) => void;
      onPearlTeleport: (ownerSessionId: string, x: number, y: number, z: number) => void;
      onItemPickup: (player: PlayerSchema, drop: ItemDropSchema) => void;
    }
  ): void {
    const now = Date.now();
    const clampedDt = Math.min(0.1, dtSec);

    // 1. Step Mobs
    if (this.state.players.size > 0) {
      this.state.mobs.forEach((mob, id) => {
        const meta = this.mobMeta.get(id);
        if (!meta) return;
        meta.attackCooldown = Math.max(0, meta.attackCooldown - clampedDt);

        // Find nearest alive attackable player
        let nearest: PlayerSchema | null = null;
        let nearestDist = Infinity;
        this.state.players.forEach((pl) => {
          if (pl.isDead || pl.gameMode === 'spectator' || pl.gameMode === 'creative') return;
          const d = Math.hypot(pl.x - mob.x, pl.y - mob.y, pl.z - mob.z);
          if (d < nearestDist) {
            nearestDist = d;
            nearest = pl;
          }
        });

        const mobType = mob.type as MobType;
        let ironGolemTarget: { id: string; mob: MobSchema; d: number } | null = null;
        if (mobType === 'iron_golem' && meta.provokedBy === null) {
          this.state.mobs.forEach((other, otherId) => {
            if (otherId === id || !other.isHostile || other.health <= 0) return;
            const od = Math.hypot(other.x - mob.x, other.y - mob.y, other.z - mob.z);
            if (od < 22 && (!ironGolemTarget || od < ironGolemTarget.d)) {
              ironGolemTarget = { id: otherId, mob: other, d: od };
            }
          });
        }

        const shouldChase =
          nearest !== null &&
          (mob.isHostile || meta.provokedBy !== null) &&
          nearestDist < (meta.isBoss ? 64 : 24);

        if (ironGolemTarget) {
          const gTarget = ironGolemTarget as { id: string; mob: MobSchema; d: number };
          const gx = gTarget.mob.x - mob.x;
          const gz = gTarget.mob.z - mob.z;
          const horiz = Math.max(0.001, Math.hypot(gx, gz));
          meta.targetYaw = Math.atan2(-gx, -gz);
          meta.fuseTimer = 0;
          mob.vx = (gx / horiz) * meta.speed;
          mob.vz = (gz / horiz) * meta.speed;
          if (gTarget.d < 2.4 && meta.attackCooldown <= 0) {
            meta.attackCooldown = 1.25;
            const res = this.damageMob(
              gTarget.id,
              meta.damage,
              (gx / horiz) * 6.5,
              (gz / horiz) * 6.5
            );
            const victim = this.state.mobs.get(gTarget.id);
            if (victim) victim.vy = 11.5;
            if (res.hit) {
              callbacks.onMobDamaged?.(gTarget.id, undefined, meta.damage, res);
            }
          }
        } else if (shouldChase && nearest) {
          const target = nearest as PlayerSchema;
          const dx = target.x - mob.x;
          const dy = target.y + (meta.isBoss ? 8 : 0) - mob.y;
          const dz = target.z - mob.z;
          const horiz = Math.max(0.001, Math.hypot(dx, dz));
          meta.targetYaw = Math.atan2(-dx, -dz);

          if (mobType === 'creeper' && nearestDist < 3.2) {
            meta.fuseTimer += clampedDt;
            mob.vx *= 0.6;
            mob.vz *= 0.6;
            if (meta.fuseTimer >= 1.35) {
              this.state.mobs.delete(id);
              this.mobMeta.delete(id);
              this.worldStore.deleteMob(id);
              callbacks.onCreeperExplode(Math.round(mob.x), Math.round(mob.y), Math.round(mob.z), mob);
              return;
            }
          } else {
            meta.fuseTimer = 0;
            const witherEnraged = mobType === 'wither' && mob.health < mob.maxHealth * 0.5;
            const moveSpeed = witherEnraged ? meta.speed * 1.25 : meta.speed;
            mob.vx = (dx / horiz) * moveSpeed;
            mob.vz = (dz / horiz) * moveSpeed;
          }

          if (meta.isBoss && mobType !== 'warden') {
            mob.vy = Math.max(-4, Math.min(4, dy * 1.4));
            if (meta.attackCooldown <= 0 && nearestDist < 48) {
              const witherEnraged = mobType === 'wither' && mob.health < mob.maxHealth * 0.5;
              meta.attackCooldown = mobType === 'ender_dragon' ? 3.2 : witherEnraged ? 1.45 : 2.35;
              const dist3 = Math.max(0.1, Math.hypot(dx, target.y + 1.0 - mob.y, dz));
              const speed = 22;
              this.spawnProjectile(
                mobType === 'ender_dragon' ? 'dragon_fireball' : 'wither_skull',
                id,
                false,
                mob.x,
                mob.y + 1.2,
                mob.z,
                (dx / dist3) * speed,
                ((target.y + 1.0 - mob.y) / dist3) * speed,
                (dz / dist3) * speed,
                meta.damage,
                mobType === 'ender_dragon' ? 3 : 2
              );
            }
          } else if (mobType === 'skeleton' && nearestDist < 18 && nearestDist > 4) {
            mob.vx *= 0.35;
            mob.vz *= 0.35;
            if (meta.attackCooldown <= 0) {
              meta.attackCooldown = 2.4;
              const dist3 = Math.max(0.1, Math.hypot(dx, target.y + 1.0 - (mob.y + 1.4), dz));
              const speed = 24;
              this.spawnProjectile(
                'mob_arrow',
                id,
                false,
                mob.x,
                mob.y + 1.4,
                mob.z,
                (dx / dist3) * speed,
                ((target.y + 1.1 - (mob.y + 1.4)) / dist3) * speed + 1.6,
                (dz / dist3) * speed,
                meta.damage,
                0
              );
            }
          } else if (mobType === 'warden' && nearestDist < 16 && nearestDist > 3.5 && meta.attackCooldown <= 0) {
            meta.attackCooldown = 3.0;
            const dist3 = Math.max(0.1, Math.hypot(dx, target.y + 1.0 - (mob.y + 1.5), dz));
            this.spawnProjectile(
              'sonic_boom',
              id,
              false,
              mob.x,
              mob.y + 1.5,
              mob.z,
              (dx / dist3) * 32,
              ((target.y + 1.0 - (mob.y + 1.5)) / dist3) * 32,
              (dz / dist3) * 32,
              meta.damage,
              0
            );
          } else if (nearestDist < 2.25 && meta.attackCooldown <= 0 && meta.damage > 0) {
            meta.attackCooldown = 1.25;
            if (!callbacks.isPlayerSpawnProtected(target.sessionId)) {
              callbacks.onMobHitPlayer(target, mob, meta.damage, (dx / horiz) * 7, (dz / horiz) * 7);
            }
          }
        } else {
          meta.fuseTimer = 0;
          meta.wanderTimer -= clampedDt;
          if (meta.wanderTimer <= 0) {
            meta.wanderTimer = 2.0 + Math.random() * 3.5;
            if (Math.random() < 0.65) {
              meta.targetYaw = Math.random() * Math.PI * 2;
              mob.vx = -Math.sin(meta.targetYaw) * (meta.speed * 0.45);
              mob.vz = -Math.cos(meta.targetYaw) * (meta.speed * 0.45);
            } else {
              mob.vx = 0;
              mob.vz = 0;
            }
          }
        }

        mob.yaw = meta.targetYaw;

        if (!meta.isBoss || mobType === 'warden') {
          mob.vy -= 20 * clampedDt;
        }

        const mobHeight = getMobHeight(mobType);
        const topHeadOffset = mobHeight > 2.1 ? 2 : 1;

        // Recover gracefully if a ground mob/boss ever becomes embedded in solid blocks
        if (!meta.isBoss || mobType === 'warden') {
          const curFx = Math.floor(mob.x);
          const curFz = Math.floor(mob.z);
          const curFeetSolid = this.terrain.isSolid(this.getBlock(curFx, Math.floor(mob.y + 0.1), curFz));
          const curTopSolid = this.terrain.isSolid(this.getBlock(curFx, Math.floor(mob.y + topHeadOffset), curFz));
          if (curFeetSolid || curTopSolid) {
            mob.y = this.terrain.findSafeSurfaceY(mob.x, mob.z, mob.y + 1, (bx, by, bz) =>
              this.worldStore.getModifiedBlock(bx, by, bz)
            );
            mob.vy = Math.max(mob.vy, 0);
          }
        }

        const nextX = mob.x + mob.vx * clampedDt;
        const nextZ = mob.z + mob.vz * clampedDt;
        const feetSolidAhead = this.terrain.isSolid(
          this.getBlock(Math.floor(nextX), Math.floor(mob.y), Math.floor(nextZ))
        );
        const headClearAhead =
          !this.terrain.isSolid(this.getBlock(Math.floor(nextX), Math.floor(mob.y + 1), Math.floor(nextZ))) &&
          (topHeadOffset < 2 ||
            !this.terrain.isSolid(this.getBlock(Math.floor(nextX), Math.floor(mob.y + 2), Math.floor(nextZ))));
        if (feetSolidAhead && headClearAhead) {
          mob.vy = Math.max(mob.vy, 6.8);
        } else if ((!feetSolidAhead && headClearAhead) || (meta.isBoss && mobType !== 'warden')) {
          mob.x = nextX;
          mob.z = nextZ;
        } else {
          mob.vx *= -0.5;
          mob.vz *= -0.5;
          meta.targetYaw += Math.PI * 0.7;
        }

        mob.y += mob.vy * clampedDt;
        if (!meta.isBoss || mobType === 'warden') {
          const groundCheck = this.getBlock(Math.floor(mob.x), Math.floor(mob.y - 0.05), Math.floor(mob.z));
          if (this.terrain.isSolid(groundCheck) && mob.vy <= 0) {
            mob.y = Math.floor(mob.y - 0.05) + 1.0;
            mob.vy = 0;
          } else if (mob.y < 2) {
            mob.y = this.terrain.findSafeSurfaceY(mob.x, mob.z, 35, (bx, by, bz) =>
              this.worldStore.getModifiedBlock(bx, by, bz)
            );
            mob.vy = 0;
          }
        } else {
          mob.y = Math.max(36, Math.min(CHUNK_HEIGHT - 8, mob.y));
        }

        meta.persistCounter++;
        if (meta.persistCounter >= 200) {
          meta.persistCounter = 0;
          this.worldStore.saveMob({
            id,
            type: mobType,
            x: mob.x,
            y: mob.y,
            z: mob.z,
            yaw: mob.yaw,
            health: mob.health,
            maxHealth: mob.maxHealth,
            isBoss: meta.isBoss,
            updatedAt: now,
          });
        }
      });
    }

    // 2. Step Projectiles
    const toRemoveProj: string[] = [];
    this.state.projectiles.forEach((proj, pid) => {
      const meta = this.projectileMeta.get(pid);
      if (!meta || now - meta.createdAt > meta.ttlMs) {
        toRemoveProj.push(pid);
        return;
      }

      proj.vy -= meta.gravity * clampedDt;
      proj.x += proj.vx * clampedDt;
      proj.y += proj.vy * clampedDt;
      proj.z += proj.vz * clampedDt;

      // Hit mob check (only player projectiles)
      if (proj.fromPlayer && proj.kind !== 'ender_pearl') {
        let hitMobId: string | null = null;
        this.state.mobs.forEach((mob, mid) => {
          if (hitMobId) return;
          const mHeight = getMobHeight(mob.type);
          const mRadius = getMobHitRadius(mob.type);
          const clampedY = Math.max(mob.y + 0.25, Math.min(mob.y + mHeight, proj.y));
          const dist = Math.hypot(mob.x - proj.x, clampedY - proj.y, mob.z - proj.z);
          if (dist < mRadius) {
            hitMobId = mid;
          }
        });
        if (hitMobId) {
          const owner = this.state.players.get(proj.ownerSessionId);
          const res = this.damageMob(hitMobId, meta.damage, proj.vx * 0.15, proj.vz * 0.15, owner);
          if (res.hit) {
            callbacks.onMobDamaged?.(hitMobId, owner, meta.damage, res);
          }
          if (meta.radius > 0) {
            callbacks.onProjectileBlockImpact(proj, meta.radius, meta.damage, hitMobId);
          }
          toRemoveProj.push(pid);
          return;
        }
      }

      // Hit player check
      if (proj.kind !== 'ender_pearl') {
        let hitPlayer: PlayerSchema | null = null;
        this.state.players.forEach((pl) => {
          if (hitPlayer) return;
          if (pl.isDead || pl.gameMode === 'creative' || pl.gameMode === 'spectator') return;
          if (proj.fromPlayer && pl.sessionId === proj.ownerSessionId) return;
          if (Math.hypot(pl.x - proj.x, pl.y + 0.9 - proj.y, pl.z - proj.z) < 1.15) {
            hitPlayer = pl;
          }
        });
        if (hitPlayer) {
          const target = hitPlayer as PlayerSchema;
          if (meta.radius > 0) {
            // Explosive projectiles (Dragon Fireball, Wither Skull, Player Fireball) deal single authoritative explosion damage
            callbacks.onProjectileBlockImpact(proj, meta.radius, meta.damage);
          } else if (!callbacks.isPlayerSpawnProtected(target.sessionId)) {
            const dummyMob = new MobSchema();
            dummyMob.id = proj.ownerSessionId;
            dummyMob.type = proj.kind;
            callbacks.onMobHitPlayer(target, dummyMob, meta.damage, proj.vx * 0.2, proj.vz * 0.2);
          }
          toRemoveProj.push(pid);
          return;
        }
      }

      // Hit solid terrain block check
      const hitBlock = this.getBlock(Math.floor(proj.x), Math.floor(proj.y), Math.floor(proj.z));
      if (this.terrain.isSolid(hitBlock) || proj.y <= 1) {
        if (proj.kind === 'ender_pearl') {
          const safeY = this.terrain.findSafeSurfaceY(proj.x, proj.z, proj.y + 1, (bx, by, bz) =>
            this.worldStore.getModifiedBlock(bx, by, bz)
          );
          callbacks.onPearlTeleport(proj.ownerSessionId, proj.x, safeY, proj.z);
        } else if (meta.radius > 0) {
          callbacks.onProjectileBlockImpact(proj, meta.radius, meta.damage);
        }
        toRemoveProj.push(pid);
      }
    });
    for (const pid of toRemoveProj) {
      this.state.projectiles.delete(pid);
      this.projectileMeta.delete(pid);
    }

    // 3. Step Item Drops (gravity + atomic pickup)
    const pickedDrops: string[] = [];
    this.state.itemDrops.forEach((drop, did) => {
      if (now - drop.createdAt > 180_000) {
        pickedDrops.push(did);
        return;
      }
      drop.vy -= 18 * clampedDt;
      drop.x += drop.vx * clampedDt;
      drop.y += drop.vy * clampedDt;
      drop.z += drop.vz * clampedDt;
      drop.vx *= 0.85;
      drop.vz *= 0.85;

      const below = this.getBlock(Math.floor(drop.x), Math.floor(drop.y - 0.15), Math.floor(drop.z));
      if (this.terrain.isSolid(below) && drop.vy <= 0) {
        drop.y = Math.floor(drop.y - 0.15) + 1.05;
        drop.vy = 0;
        drop.vx = 0;
        drop.vz = 0;
      }

      if (now - drop.createdAt >= 650) {
        let collector: PlayerSchema | null = null;
        let bestDist = 1.95;
        this.state.players.forEach((pl) => {
          if (pl.isDead || pl.gameMode === 'spectator') return;
          const d = Math.hypot(pl.x - drop.x, pl.y + 0.6 - drop.y, pl.z - drop.z);
          if (d < bestDist) {
            bestDist = d;
            collector = pl;
          }
        });
        if (collector) {
          pickedDrops.push(did);
          callbacks.onItemPickup(collector, drop);
        }
      }
    });
    for (const did of pickedDrops) {
      this.state.itemDrops.delete(did);
    }
  }
}
