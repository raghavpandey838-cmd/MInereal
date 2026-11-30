/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface Advancement {
  id: string;
  title: string;
  description: string;
  icon: string;
  category?: string;
  unlocked?: boolean;
  unlockedAt?: number;
}

export const ADVANCEMENTS: Advancement[] = [
  { id: 'stone_age', title: 'Stone Age', description: 'Mine stone with your new pickaxe', icon: '⛏️' },
  { id: 'benchmarking', title: 'Benchmarking', description: 'Craft a crafting table', icon: '🪓' },
  { id: 'monster_hunter', title: 'Monster Hunter', description: 'Attack and defeat a hostile monster', icon: '⚔️' },
  { id: 'free_end', title: 'Free the End', description: 'Defeat the ferocious Ender Dragon', icon: '🐉' },
  { id: 'wither_slayer', title: 'Withering Heights', description: 'Vanquish the 3-headed Wither Boss', icon: '💀' },
  { id: 'deep_dark_conqueror', title: 'Sculk Silencer', description: 'Slay the Deep-Dark Warden Titan', icon: '🔱' },
  { id: 'storm_bringer', title: 'Storm Bringer', description: 'Call down sky lightning with the Storm Trident', icon: '⚡' },
  { id: 'postmortal', title: 'Postmortal', description: 'Cheat death using a Totem of Undying', icon: '🏆' },
  { id: 'time_lord', title: 'Time Lord', description: 'Change the celestial cycle', icon: '☀️' },
  { id: 'life_creator', title: 'Life Creator', description: 'Spawn a living creature into the world', icon: '✨' },
];
