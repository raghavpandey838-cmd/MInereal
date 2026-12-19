/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ItemId, ItemStack } from './types';

export interface CraftingRecipe {
  name?: string;
  result: { id: ItemId; count: number };
  output?: { id: ItemId; count: number };
  pattern?: (ItemId | null)[][];
  grid?: (ItemId | null)[][];
}

export interface SmeltingRecipe {
  input: ItemId;
  output: ItemId;
}

export const SMELTING_RECIPES: SmeltingRecipe[] = [
  { input: 'raw_beef', output: 'cooked_beef' },
  { input: 'potato', output: 'baked_potato' },
  { input: 'iron_ore' as any, output: 'iron_ingot' },
  { input: 'gold_ore' as any, output: 'gold_ingot' },
  { input: 'sand', output: 'glass' },
  { input: 'cobblestone', output: 'stone' },
  { input: 'clay', output: 'bricks' },
];

export const FUEL_VALUES: Partial<Record<ItemId, number>> = {
  coal: 80,
  oak_wood: 15,
  oak_log: 15,
  spruce_log: 15,
  birch_log: 15,
  jungle_log: 15,
  acacia_log: 15,
  dark_oak_log: 15,
  mangrove_log: 15,
  cherry_log: 15,
  oak_planks: 15,
  spruce_planks: 15,
  birch_planks: 15,
  jungle_planks: 15,
  acacia_planks: 15,
  dark_oak_planks: 15,
  mangrove_planks: 15,
  cherry_planks: 15,
  stick: 5,
  crafting_table: 15,
};

export function findMatchingRecipe(grid: (ItemStack | null)[], size: number = 3): ItemStack | null {
  for (const recipe of CRAFTING_RECIPES) {
    const rawPat = recipe.pattern || recipe.grid;
    if (!rawPat) continue;
    const rH = rawPat.length;
    const rW = rawPat[0]?.length || 0;
    if (rH > size || rW > size) continue;

    const mirroredPat = rawPat.map((row) => [...row].reverse());
    const variants = rW > 1 ? [rawPat, mirroredPat] : [rawPat];

    for (const pat of variants) {
      for (let rOff = 0; rOff <= size - rH; rOff++) {
        for (let cOff = 0; cOff <= size - rW; cOff++) {
          let match = true;
          for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
              const inPat = r >= rOff && r < rOff + rH && c >= cOff && c < cOff + rW;
              const expected = inPat ? pat[r - rOff][c - cOff] : null;
              const actual = grid[r * size + c]?.id || null;
              if (expected !== actual) {
                match = false;
                break;
              }
            }
            if (!match) break;
          }
          if (match) {
            return { ...recipe.result };
          }
        }
      }
    }
  }
  return null;
}

const makeRecipe = (name: string, id: ItemId, count: number, grid: (ItemId | null)[][]): CraftingRecipe => ({
  name,
  result: { id, count },
  output: { id, count },
  grid,
});

const WOOD_RECIPE_SETS: { label: string; log: ItemId; planks: ItemId; door: ItemId; trapdoor: ItemId; fence: ItemId; gate: ItemId }[] = [
  { label: 'Oak', log: 'oak_log', planks: 'oak_planks', door: 'oak_door', trapdoor: 'oak_trapdoor', fence: 'oak_fence', gate: 'oak_fence_gate' },
  { label: 'Spruce', log: 'spruce_log', planks: 'spruce_planks', door: 'spruce_door', trapdoor: 'spruce_trapdoor', fence: 'spruce_fence', gate: 'spruce_fence_gate' },
  { label: 'Birch', log: 'birch_log', planks: 'birch_planks', door: 'birch_door', trapdoor: 'birch_trapdoor', fence: 'birch_fence', gate: 'birch_fence_gate' },
  { label: 'Jungle', log: 'jungle_log', planks: 'jungle_planks', door: 'jungle_door', trapdoor: 'jungle_trapdoor', fence: 'jungle_fence', gate: 'jungle_fence_gate' },
  { label: 'Acacia', log: 'acacia_log', planks: 'acacia_planks', door: 'acacia_door', trapdoor: 'acacia_trapdoor', fence: 'acacia_fence', gate: 'acacia_fence_gate' },
  { label: 'Dark Oak', log: 'dark_oak_log', planks: 'dark_oak_planks', door: 'dark_oak_door', trapdoor: 'dark_oak_trapdoor', fence: 'dark_oak_fence', gate: 'dark_oak_fence_gate' },
  { label: 'Mangrove', log: 'mangrove_log', planks: 'mangrove_planks', door: 'mangrove_door', trapdoor: 'mangrove_trapdoor', fence: 'mangrove_fence', gate: 'mangrove_fence_gate' },
  { label: 'Cherry', log: 'cherry_log', planks: 'cherry_planks', door: 'cherry_door', trapdoor: 'cherry_trapdoor', fence: 'cherry_fence', gate: 'cherry_fence_gate' },
];

const SLAB_RECIPE_PAIRS: { name: string; slab: ItemId; base: ItemId }[] = [
  { name: 'Oak Slab', slab: 'oak_slab', base: 'oak_planks' },
  { name: 'Spruce Slab', slab: 'spruce_slab', base: 'spruce_planks' },
  { name: 'Birch Slab', slab: 'birch_slab', base: 'birch_planks' },
  { name: 'Dark Oak Slab', slab: 'dark_oak_slab', base: 'dark_oak_planks' },
  { name: 'Cherry Slab', slab: 'cherry_slab', base: 'cherry_planks' },
  { name: 'Stone Slab', slab: 'stone_slab', base: 'stone' },
  { name: 'Cobblestone Slab', slab: 'cobblestone_slab', base: 'cobblestone' },
  { name: 'Stone Brick Slab', slab: 'stone_brick_slab', base: 'stone_bricks' },
  { name: 'Brick Slab', slab: 'brick_slab', base: 'bricks' },
  { name: 'Sandstone Slab', slab: 'sandstone_slab', base: 'sandstone' },
  { name: 'Quartz Slab', slab: 'quartz_slab', base: 'quartz_block' },
  { name: 'Smooth Stone Slab', slab: 'smooth_stone_slab', base: 'smooth_stone' },
  { name: 'Slate Roof Slab', slab: 'slate_roof_slab', base: 'slate_roof' },
];

const STAIR_RECIPE_PAIRS: { name: string; stairs: ItemId; base: ItemId }[] = [
  { name: 'Oak Stairs', stairs: 'oak_stairs', base: 'oak_planks' },
  { name: 'Spruce Stairs', stairs: 'spruce_stairs', base: 'spruce_planks' },
  { name: 'Birch Stairs', stairs: 'birch_stairs', base: 'birch_planks' },
  { name: 'Dark Oak Stairs', stairs: 'dark_oak_stairs', base: 'dark_oak_planks' },
  { name: 'Cherry Stairs', stairs: 'cherry_stairs', base: 'cherry_planks' },
  { name: 'Stone Stairs', stairs: 'stone_stairs', base: 'stone' },
  { name: 'Cobblestone Stairs', stairs: 'cobblestone_stairs', base: 'cobblestone' },
  { name: 'Stone Brick Stairs', stairs: 'stone_brick_stairs', base: 'stone_bricks' },
  { name: 'Brick Stairs', stairs: 'brick_stairs', base: 'bricks' },
  { name: 'Sandstone Stairs', stairs: 'sandstone_stairs', base: 'sandstone' },
  { name: 'Quartz Stairs', stairs: 'quartz_stairs', base: 'quartz_block' },
  { name: 'Terracotta Roof Stairs', stairs: 'roof_tile_stairs', base: 'terracotta_roof' },
  { name: 'Slate Roof Stairs', stairs: 'slate_roof_stairs', base: 'slate_roof' },
];

const WALL_RECIPE_PAIRS: { name: string; wall: ItemId; base: ItemId }[] = [
  { name: 'Stone Wall', wall: 'stone_wall', base: 'stone' },
  { name: 'Cobblestone Wall', wall: 'cobblestone_wall', base: 'cobblestone' },
  { name: 'Mossy Cobblestone Wall', wall: 'mossy_cobblestone_wall', base: 'mossy_cobblestone' },
  { name: 'Stone Brick Wall', wall: 'stone_brick_wall', base: 'stone_bricks' },
  { name: 'Brick Wall', wall: 'brick_wall', base: 'bricks' },
  { name: 'Sandstone Wall', wall: 'sandstone_wall', base: 'sandstone' },
];

export const CRAFTING_RECIPES: CraftingRecipe[] = [
  // Planks from Oak Wood
  {
    name: 'Oak Planks',
    result: { id: 'oak_planks', count: 4 },
    output: { id: 'oak_planks', count: 4 },
    grid: [['oak_wood']],
  },
  // Sticks from Planks
  {
    name: 'Sticks',
    result: { id: 'stick', count: 4 },
    output: { id: 'stick', count: 4 },
    grid: [
      ['oak_planks'],
      ['oak_planks'],
    ],
  },
  // Crafting Table
  {
    name: 'Crafting Table',
    result: { id: 'crafting_table', count: 1 },
    output: { id: 'crafting_table', count: 1 },
    grid: [
      ['oak_planks', 'oak_planks'],
      ['oak_planks', 'oak_planks'],
    ],
  },
  // Torch
  {
    name: 'Torches',
    result: { id: 'torch', count: 4 },
    output: { id: 'torch', count: 4 },
    grid: [
      ['coal'],
      ['stick'],
    ],
  },
  // Wooden Sword
  {
    name: 'Wooden Sword',
    result: { id: 'wooden_sword', count: 1 },
    output: { id: 'wooden_sword', count: 1 },
    grid: [
      ['oak_planks'],
      ['oak_planks'],
      ['stick'],
    ],
  },
  // Iron & Diamond Swords
  makeRecipe('Iron Sword', 'iron_sword', 1, [['iron_ingot'], ['iron_ingot'], ['stick']]),
  makeRecipe('Diamond Sword', 'diamond_sword', 1, [['diamond'], ['diamond'], ['stick']]),
  // Wooden Pickaxe
  {
    name: 'Wooden Pickaxe',
    result: { id: 'wooden_pickaxe', count: 1 },
    output: { id: 'wooden_pickaxe', count: 1 },
    grid: [
      ['oak_planks', 'oak_planks', 'oak_planks'],
      [null, 'stick', null],
      [null, 'stick', null],
    ],
  },
  // Stone Pickaxe
  {
    name: 'Stone Pickaxe',
    result: { id: 'stone_pickaxe', count: 1 },
    output: { id: 'stone_pickaxe', count: 1 },
    grid: [
      ['cobblestone', 'cobblestone', 'cobblestone'],
      [null, 'stick', null],
      [null, 'stick', null],
    ],
  },
  // Iron Pickaxe
  {
    name: 'Iron Pickaxe',
    result: { id: 'iron_pickaxe', count: 1 },
    output: { id: 'iron_pickaxe', count: 1 },
    grid: [
      ['iron_ingot', 'iron_ingot', 'iron_ingot'],
      [null, 'stick', null],
      [null, 'stick', null],
    ],
  },
  makeRecipe('Diamond Pickaxe', 'diamond_pickaxe', 1, [
    ['diamond', 'diamond', 'diamond'],
    [null, 'stick', null],
    [null, 'stick', null],
  ]),
  makeRecipe('Furnace', 'furnace', 1, [
    ['cobblestone', 'cobblestone', 'cobblestone'],
    ['cobblestone', null, 'cobblestone'],
    ['cobblestone', 'cobblestone', 'cobblestone'],
  ]),
  makeRecipe('Chest', 'chest', 1, [
    ['oak_planks', 'oak_planks', 'oak_planks'],
    ['oak_planks', null, 'oak_planks'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Bookshelf', 'bookshelf', 1, [
    ['oak_planks', 'oak_planks', 'oak_planks'],
    ['wheat', 'wheat', 'wheat'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('TNT', 'tnt', 1, [
    ['gunpowder', 'sand', 'gunpowder'],
    ['sand', 'gunpowder', 'sand'],
    ['gunpowder', 'sand', 'gunpowder'],
  ]),
  // Bow
  {
    name: 'Bow',
    result: { id: 'bow', count: 1 },
    output: { id: 'bow', count: 1 },
    grid: [
      [null, 'stick', 'string'],
      ['stick', null, 'string'],
      [null, 'stick', 'string'],
    ],
  },
  // Arrows (x4)
  {
    name: 'Arrows',
    result: { id: 'arrow', count: 4 },
    output: { id: 'arrow', count: 4 },
    grid: [
      ['iron_ingot'],
      ['stick'],
      ['feather'],
    ],
  },
  // Shield
  {
    name: 'Shield',
    result: { id: 'shield', count: 1 },
    output: { id: 'shield', count: 1 },
    grid: [
      ['oak_planks', 'iron_ingot', 'oak_planks'],
      ['oak_planks', 'oak_planks', 'oak_planks'],
      [null, 'oak_planks', null],
    ],
  },
  // Golden Apple
  {
    name: 'Golden Apple',
    result: { id: 'golden_apple', count: 1 },
    output: { id: 'golden_apple', count: 1 },
    grid: [
      ['gold_ingot', 'gold_ingot', 'gold_ingot'],
      ['gold_ingot', 'apple', 'gold_ingot'],
      ['gold_ingot', 'gold_ingot', 'gold_ingot'],
    ],
  },
  // Iron Bucket
  {
    name: 'Bucket',
    result: { id: 'bucket', count: 1 },
    output: { id: 'bucket', count: 1 },
    grid: [
      ['iron_ingot', null, 'iron_ingot'],
      [null, 'iron_ingot', null],
    ],
  },
  // Eye of Ender
  {
    name: 'Eye of Ender',
    result: { id: 'eye_of_ender', count: 1 },
    output: { id: 'eye_of_ender', count: 1 },
    grid: [
      ['ender_pearl', 'gunpowder'],
    ],
  },
  // Wooden Hoe
  {
    name: 'Wooden Hoe',
    result: { id: 'wooden_hoe', count: 1 },
    output: { id: 'wooden_hoe', count: 1 },
    grid: [
      ['oak_planks', 'oak_planks'],
      [null, 'stick'],
      [null, 'stick'],
    ],
  },
  // Stone Hoe
  {
    name: 'Stone Hoe',
    result: { id: 'stone_hoe', count: 1 },
    output: { id: 'stone_hoe', count: 1 },
    grid: [
      ['cobblestone', 'cobblestone'],
      [null, 'stick'],
      [null, 'stick'],
    ],
  },
  // Iron Hoe
  {
    name: 'Iron Hoe',
    result: { id: 'iron_hoe', count: 1 },
    output: { id: 'iron_hoe', count: 1 },
    grid: [
      ['iron_ingot', 'iron_ingot'],
      [null, 'stick'],
      [null, 'stick'],
    ],
  },
  // Diamond Hoe
  {
    name: 'Diamond Hoe',
    result: { id: 'diamond_hoe', count: 1 },
    output: { id: 'diamond_hoe', count: 1 },
    grid: [
      ['diamond', 'diamond'],
      [null, 'stick'],
      [null, 'stick'],
    ],
  },
  // Bread
  {
    name: 'Bread',
    result: { id: 'bread', count: 1 },
    output: { id: 'bread', count: 1 },
    grid: [
      ['wheat', 'wheat', 'wheat'],
    ],
  },

  // === WOOD VARIANTS: LOG -> PLANKS, DOORS, TRAPDOORS, FENCES, GATES ===
  ...WOOD_RECIPE_SETS.flatMap((w) => [
    makeRecipe(`${w.label} Planks`, w.planks, 4, [[w.log]]),
    makeRecipe(`${w.label} Door`, w.door, 3, [
      [w.planks, w.planks],
      [w.planks, w.planks],
      [w.planks, w.planks],
    ]),
    makeRecipe(`${w.label} Trapdoor`, w.trapdoor, 2, [
      [w.planks, w.planks, w.planks],
      [w.planks, w.planks, w.planks],
    ]),
    makeRecipe(`${w.label} Fence`, w.fence, 3, [
      [w.planks, 'stick', w.planks],
      [w.planks, 'stick', w.planks],
    ]),
    makeRecipe(`${w.label} Fence Gate`, w.gate, 1, [
      ['stick', w.planks, 'stick'],
      ['stick', w.planks, 'stick'],
    ]),
  ]),
  makeRecipe('Iron Door', 'iron_door', 3, [
    ['iron_ingot', 'iron_ingot'],
    ['iron_ingot', 'iron_ingot'],
    ['iron_ingot', 'iron_ingot'],
  ]),
  makeRecipe('Iron Trapdoor', 'iron_trapdoor', 1, [
    ['iron_ingot', 'iron_ingot'],
    ['iron_ingot', 'iron_ingot'],
  ]),

  // === STONE & MASONRY WALLS ===
  ...WALL_RECIPE_PAIRS.map((w) =>
    makeRecipe(w.name, w.wall, 6, [
      [w.base, w.base, w.base],
      [w.base, w.base, w.base],
    ])
  ),

  // === SLABS & STAIRS ===
  ...SLAB_RECIPE_PAIRS.map((s) => makeRecipe(s.name, s.slab, 6, [[s.base, s.base, s.base]])),
  ...STAIR_RECIPE_PAIRS.map((s) =>
    makeRecipe(s.name, s.stairs, 4, [
      [s.base, null, null],
      [s.base, s.base, null],
      [s.base, s.base, s.base],
    ])
  ),

  // === GLASS PANES ===
  makeRecipe('Glass Pane', 'glass_pane', 16, [
    ['glass', 'glass', 'glass'],
    ['glass', 'glass', 'glass'],
  ]),
  makeRecipe('Cyan Stained Glass Pane', 'stained_glass_pane_cyan', 16, [
    ['stained_glass_cyan', 'stained_glass_cyan', 'stained_glass_cyan'],
    ['stained_glass_cyan', 'stained_glass_cyan', 'stained_glass_cyan'],
  ]),
  makeRecipe('Red Stained Glass Pane', 'stained_glass_pane_red', 16, [
    ['stained_glass_red', 'stained_glass_red', 'stained_glass_red'],
    ['stained_glass_red', 'stained_glass_red', 'stained_glass_red'],
  ]),
  makeRecipe('White Stained Glass Pane', 'stained_glass_pane_white', 16, [
    ['stained_glass_white', 'stained_glass_white', 'stained_glass_white'],
    ['stained_glass_white', 'stained_glass_white', 'stained_glass_white'],
  ]),

  // === BEDS (ALL 8 COLORS) ===
  makeRecipe('White Bed', 'white_bed', 1, [
    ['string', 'string', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Red Bed', 'red_bed', 1, [
    ['string', 'poppy', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Blue Bed', 'blue_bed', 1, [
    ['string', 'blue_orchid', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Green Bed', 'green_bed', 1, [
    ['string', 'fern', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Yellow Bed', 'yellow_bed', 1, [
    ['string', 'dandelion', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Purple Bed', 'purple_bed', 1, [
    ['string', 'lavender', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Black Bed', 'black_bed', 1, [
    ['string', 'coal', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Cyan Bed', 'cyan_bed', 1, [
    ['string', 'lapis_block', 'string'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),

  // === FURNITURE ===
  makeRecipe('Oak Table', 'oak_table', 1, [
    ['oak_planks', 'oak_planks', 'oak_planks'],
    ['stick', null, 'stick'],
    ['stick', null, 'stick'],
  ]),
  makeRecipe('Spruce Table', 'spruce_table', 1, [
    ['spruce_planks', 'spruce_planks', 'spruce_planks'],
    ['stick', null, 'stick'],
    ['stick', null, 'stick'],
  ]),
  makeRecipe('Dark Oak Table', 'dark_oak_table', 1, [
    ['dark_oak_planks', 'dark_oak_planks', 'dark_oak_planks'],
    ['stick', null, 'stick'],
    ['stick', null, 'stick'],
  ]),
  makeRecipe('Stone Table', 'stone_table', 1, [
    ['smooth_stone', 'smooth_stone', 'smooth_stone'],
    ['cobblestone', null, 'cobblestone'],
    ['cobblestone', null, 'cobblestone'],
  ]),
  makeRecipe('Oak Chair', 'oak_chair', 2, [
    ['oak_planks', null],
    ['oak_planks', 'oak_planks'],
    ['stick', 'stick'],
  ]),
  makeRecipe('Spruce Chair', 'spruce_chair', 2, [
    ['spruce_planks', null],
    ['spruce_planks', 'spruce_planks'],
    ['stick', 'stick'],
  ]),
  makeRecipe('Dark Oak Chair', 'dark_oak_chair', 2, [
    ['dark_oak_planks', null],
    ['dark_oak_planks', 'dark_oak_planks'],
    ['stick', 'stick'],
  ]),
  makeRecipe('Wooden Stool', 'wooden_stool', 2, [
    ['oak_slab', 'oak_slab'],
    ['stick', 'stick'],
  ]),
  makeRecipe('Oak Storage Cabinet', 'oak_cabinet', 1, [
    ['oak_planks', 'oak_planks', 'oak_planks'],
    ['oak_planks', 'chest', 'oak_planks'],
    ['oak_planks', 'oak_planks', 'oak_planks'],
  ]),
  makeRecipe('Spruce Storage Cabinet', 'spruce_cabinet', 1, [
    ['spruce_planks', 'spruce_planks', 'spruce_planks'],
    ['spruce_planks', 'chest', 'spruce_planks'],
    ['spruce_planks', 'spruce_planks', 'spruce_planks'],
  ]),
  makeRecipe('Decorative Shelf', 'decorative_shelf', 1, [
    ['birch_planks', 'birch_planks', 'birch_planks'],
    ['stick', null, 'stick'],
    ['birch_planks', 'birch_planks', 'birch_planks'],
  ]),
  makeRecipe('Flower Pot', 'flower_pot', 1, [
    ['bricks', null, 'bricks'],
    [null, 'bricks', null],
  ]),
  makeRecipe('Potted Shrub', 'potted_shrub', 1, [
    ['oak_leaves'],
    ['flower_pot'],
  ]),
  makeRecipe('Armor Stand', 'armor_stand', 1, [
    ['stick', 'stick', 'stick'],
    [null, 'stick', null],
    ['stick', 'smooth_stone_slab', 'stick'],
  ]),

  // === PAINTINGS, ITEM FRAMES & WALL/HANGING DECOR ===
  makeRecipe('Painting', 'painting', 1, [
    ['stick', 'stick', 'stick'],
    ['stick', 'string', 'stick'],
    ['stick', 'stick', 'stick'],
  ]),
  makeRecipe('Item Frame', 'item_frame', 1, [
    ['stick', 'stick', 'stick'],
    ['stick', 'feather', 'stick'],
    ['stick', 'stick', 'stick'],
  ]),
  makeRecipe('Iron Chain', 'chain', 2, [
    ['iron_ingot'],
    ['stick'],
    ['iron_ingot'],
  ]),
  makeRecipe('Village Bell', 'bell', 1, [
    ['stick', 'stick', 'stick'],
    ['stone', 'gold_ingot', 'stone'],
    [null, 'gold_ingot', null],
  ]),

  // === LIGHTING & CANDLES ===
  makeRecipe('Lantern', 'lantern', 1, [
    ['iron_ingot', 'iron_ingot', 'iron_ingot'],
    ['iron_ingot', 'torch', 'iron_ingot'],
    ['iron_ingot', 'iron_ingot', 'iron_ingot'],
  ]),
  makeRecipe('Soul Lantern', 'soul_lantern', 1, [
    ['iron_ingot', 'iron_ingot', 'iron_ingot'],
    ['iron_ingot', 'coal', 'iron_ingot'],
    ['iron_ingot', 'iron_ingot', 'iron_ingot'],
  ]),
  makeRecipe('Candle', 'candle', 2, [
    ['string'],
    ['honey_block'],
  ]),
  makeRecipe('White Candle', 'white_candle', 2, [
    ['string'],
    ['white_concrete'],
  ]),
  makeRecipe('Soul Candle', 'soul_candle', 2, [
    ['string'],
    ['coal'],
  ]),
  makeRecipe('Red Candle', 'red_candle', 1, [['candle', 'poppy']]),
  makeRecipe('Blue Candle', 'blue_candle', 1, [['candle', 'blue_orchid']]),
  makeRecipe('Green Candle', 'green_candle', 1, [['candle', 'fern']]),
  makeRecipe('Purple Candle', 'purple_candle', 1, [['candle', 'lavender']]),

  // === CARPETS & BANNERS ===
  makeRecipe('White Carpet', 'white_carpet', 3, [['string', 'string']]),
  makeRecipe('Red Carpet', 'red_carpet', 3, [['string', 'poppy', 'string']]),
  makeRecipe('Blue Carpet', 'blue_carpet', 3, [['string', 'blue_orchid', 'string']]),
  makeRecipe('Green Carpet', 'green_carpet', 3, [['string', 'fern', 'string']]),
  makeRecipe('Yellow Carpet', 'yellow_carpet', 3, [['string', 'dandelion', 'string']]),
  makeRecipe('Purple Carpet', 'purple_carpet', 3, [['string', 'lavender', 'string']]),
  makeRecipe('Black Carpet', 'black_carpet', 3, [['string', 'coal', 'string']]),
  makeRecipe('Cyan Carpet', 'cyan_carpet', 3, [['string', 'diamond', 'string']]),

  makeRecipe('White Banner', 'white_banner', 1, [
    ['string', 'string', 'string'],
    ['string', 'string', 'string'],
    [null, 'stick', null],
  ]),
  makeRecipe('Red Banner', 'red_banner', 1, [
    ['poppy', 'string', 'poppy'],
    ['string', 'string', 'string'],
    [null, 'stick', null],
  ]),
  makeRecipe('Blue Banner', 'blue_banner', 1, [
    ['blue_orchid', 'string', 'blue_orchid'],
    ['string', 'string', 'string'],
    [null, 'stick', null],
  ]),
  makeRecipe('Gold Banner', 'gold_banner', 1, [
    ['gold_ingot', 'string', 'gold_ingot'],
    ['string', 'string', 'string'],
    [null, 'stick', null],
  ]),

  // === ARCHITECTURAL PILLARS, BEAMS, ROOFS & FLOORS ===
  makeRecipe('Quartz Pillar', 'quartz_pillar', 2, [
    ['quartz_block'],
    ['quartz_block'],
  ]),
  makeRecipe('Stone Pillar', 'stone_pillar', 2, [
    ['stone_bricks'],
    ['stone_bricks'],
  ]),
  makeRecipe('Wooden Beam', 'wooden_beam', 2, [
    ['oak_log'],
    ['iron_ingot'],
    ['oak_log'],
  ]),
  makeRecipe('Terracotta Roof', 'terracotta_roof', 4, [
    ['clay', 'bricks'],
    ['bricks', 'clay'],
  ]),
  makeRecipe('Slate Roof', 'slate_roof', 4, [
    ['cobblestone', 'coal'],
    ['coal', 'cobblestone'],
  ]),
  makeRecipe('Polished Andesite', 'polished_andesite', 4, [
    ['stone', 'stone'],
    ['stone', 'stone'],
  ]),
  makeRecipe('Checkered Marble Tile', 'checkered_tile', 4, [
    ['white_concrete', 'black_concrete'],
    ['black_concrete', 'white_concrete'],
  ]),
];
