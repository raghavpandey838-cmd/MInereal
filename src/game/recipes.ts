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
  { input: 'iron_ore' as any, output: 'iron_ingot' },
  { input: 'gold_ore' as any, output: 'gold_ingot' },
  { input: 'sand', output: 'glass' },
  { input: 'cobblestone', output: 'stone' },
  { input: 'clay', output: 'bricks' },
];

export const FUEL_VALUES: Partial<Record<ItemId, number>> = {
  coal: 80,
  oak_wood: 15,
  oak_planks: 15,
  stick: 5,
  crafting_table: 15,
};

export function findMatchingRecipe(grid: (ItemStack | null)[], size: number = 3): ItemStack | null {
  for (const recipe of CRAFTING_RECIPES) {
    const pat = recipe.pattern || recipe.grid;
    if (!pat) continue;
    const rH = pat.length;
    const rW = pat[0]?.length || 0;
    if (rH > size || rW > size) continue;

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
  return null;
}


export const CRAFTING_RECIPES: CraftingRecipe[] = [
  // Planks from Oak Wood
  {
    name: 'Oak Planks',
    result: { id: 'oak_planks', count: 4 },
    output: { id: 'oak_planks', count: 4 },
    grid: [[ 'oak_wood' ]],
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
];
