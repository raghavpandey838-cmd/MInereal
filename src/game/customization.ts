/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type CosmeticRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'special';

export type ModelPresetId = 'classic' | 'athletic' | 'compact' | 'mystic';

export type SkinId =
  | 'meadow_ranger'
  | 'stone_mason'
  | 'sky_wanderer'
  | 'ember_scout'
  | 'tide_voyager'
  | 'grove_keeper'
  | 'cinder_alchemist'
  | 'frost_sentinel'
  | 'dune_nomad'
  | 'astral_weaver'
  | 'shadow_tracker'
  | 'solstice_sovereign'
  | 'aurora_chronicle'
  | 'vault_architect';

export type FaceStyleId = 'friendly' | 'determined' | 'cheerful' | 'calm' | 'fierce' | 'starlit';
export type EyeStyleId = 'classic' | 'bright' | 'sharp' | 'wide' | 'glowing';
export type HairStyleId =
  | 'short_crop'
  | 'spiky_crest'
  | 'long_flow'
  | 'ponytail'
  | 'twin_braids'
  | 'side_sweep'
  | 'curly_cloud'
  | 'bald';

export type TopId =
  | 'none'
  | 'tunic'
  | 'tshirt'
  | 'jacket'
  | 'long_coat'
  | 'hoodie'
  | 'adventurer_vest'
  | 'cyber_plate'
  | 'royal_robe';

export type BottomId = 'none' | 'trousers' | 'shorts' | 'cargo_pants' | 'armored_greaves';
export type FootwearId = 'none' | 'boots' | 'sneakers' | 'heavy_greaves' | 'explorer_shoes';
export type GlovesId = 'none' | 'leather_gloves' | 'fingerless_wraps' | 'gauntlets';
export type HeadwearId =
  | 'none'
  | 'explorer_hat'
  | 'iron_helm'
  | 'hood'
  | 'crown'
  | 'beanie'
  | 'ranger_cap';
export type FacewearId = 'none' | 'visor_glasses' | 'round_specs' | 'bandana_mask' | 'explorer_goggles';
export type NeckwearId = 'none' | 'trail_scarf' | 'cape_clasp' | 'collar_mantle';
export type WaistId = 'none' | 'utility_belt' | 'sash' | 'buckle_belt';
export type CostumeId = 'none' | 'star_knight' | 'forest_druid' | 'neon_pilot';

export type BackAccessoryId =
  | 'none'
  | 'travel_backpack'
  | 'crimson_cape'
  | 'royal_cape'
  | 'feather_wings'
  | 'crystal_wings';
export type ShoulderAccessoryId = 'none' | 'pauldrons' | 'lantern_charm' | 'shoulder_banner';
export type CompanionId = 'none' | 'ember_wisp' | 'cloud_sprite' | 'mini_drone';
export type AuraEffectId = 'none' | 'emerald_motes' | 'frost_spark' | 'gold_halo' | 'violet_orbit';
export type TrailEffectId = 'none' | 'leaf_steps' | 'star_dust' | 'ember_sparks';

export type IdleStyleId = 'standard' | 'heroic' | 'relaxed' | 'alert';
export type EmoteId = 'wave' | 'greet' | 'celebrate' | 'dance' | 'victory' | 'sit';

export interface PlayerCustomizationColors {
  skinTone: string;
  hairColor: string;
  eyeColor: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
}

export interface PlayerOutfitSelection {
  top: TopId;
  bottom: BottomId;
  footwear: FootwearId;
  gloves: GlovesId;
  headwear: HeadwearId;
  facewear: FacewearId;
  neckwear: NeckwearId;
  waist: WaistId;
  costume: CostumeId;
}

export interface PlayerAccessorySelection {
  back: BackAccessoryId;
  shoulder: ShoulderAccessoryId;
  companion: CompanionId;
  aura: AuraEffectId;
  trail: TrailEffectId;
}

export interface PlayerCustomizationProfile {
  version: 1;
  displayName: string;
  modelPreset: ModelPresetId;
  skinId: SkinId;
  faceId: FaceStyleId;
  eyeStyle: EyeStyleId;
  hairStyle: HairStyleId;
  colors: PlayerCustomizationColors;
  outfit: PlayerOutfitSelection;
  accessories: PlayerAccessorySelection;
  idleStyle: IdleStyleId;
  defaultEmote: EmoteId;
  updatedAt: number;
}

export interface PlayerUnlockContext {
  level: number;
  kills: number;
  role: 'player' | 'admin';
  seasonActive?: boolean;
}

export interface CosmeticItemDef<T extends string = string> {
  id: T;
  name: string;
  category: string;
  assetRef: string;
  rarity: CosmeticRarity;
  theme?: string;
  seasonal?: boolean;
  unlockHint: string;
  requiresLevel?: number;
  requiresKills?: number;
  adminOnly?: boolean;
  colors?: Partial<PlayerCustomizationColors>;
  compatiblePresets?: ModelPresetId[];
}

export const CUSTOMIZATION_PROFILE_VERSION = 1;
export const CUSTOMIZATION_STORAGE_KEY = 'minereal_customization_v1';
export const MAX_CUSTOMIZATION_JSON_BYTES = 2048;

export const SKIN_TONE_PRESETS: { id: string; label: string; hex: string }[] = [
  { id: 'porcelain', label: 'Fair', hex: '#f4d1b8' },
  { id: 'light', label: 'Light', hex: '#e5b895' },
  { id: 'warm', label: 'Warm', hex: '#c88f68' },
  { id: 'tan', label: 'Medium', hex: '#a9714b' },
  { id: 'bronze', label: 'Bronze', hex: '#865335' },
  { id: 'deep', label: 'Dark', hex: '#5b3622' },
  { id: 'ebony', label: 'Rich', hex: '#3d2417' },
  { id: 'frost', label: 'Frost', hex: '#b8d7e8' },
  { id: 'moss', label: 'Sylvan', hex: '#7fa87f' },
];

export const PALETTE_SWATCHES: string[] = [
  '#0f172a', '#334155', '#64748b', '#e2e8f0', '#f8fafc',
  '#3b2414', '#6d3f1d', '#a16207', '#eab308', '#f59e0b',
  '#dc2626', '#f97316', '#ec4899', '#9333ea', '#6366f1',
  '#2563eb', '#0284c7', '#0891b2', '#059669', '#16a34a',
  '#4d7c0f', '#14b8a6', '#38bdf8', '#c084fc', '#fbbf24',
];

export const MODEL_PRESET_CATALOG: CosmeticItemDef<ModelPresetId>[] = [
  { id: 'classic', name: 'Classic Explorer', category: 'model', assetRef: 'rig:classic', rarity: 'common', unlockHint: 'Available by default' },
  { id: 'athletic', name: 'Athletic Ranger', category: 'model', assetRef: 'rig:athletic', rarity: 'common', unlockHint: 'Available by default' },
  { id: 'compact', name: 'Compact Scout', category: 'model', assetRef: 'rig:compact', rarity: 'common', unlockHint: 'Available by default' },
  { id: 'mystic', name: 'Mystic Scholar', category: 'model', assetRef: 'rig:mystic', rarity: 'uncommon', unlockHint: 'Available by default' },
];

export const SKIN_CATALOG: CosmeticItemDef<SkinId>[] = [
  {
    id: 'meadow_ranger', name: 'Meadow Ranger', category: 'skin', assetRef: 'skin:meadow_ranger', rarity: 'common',
    theme: 'Nature', unlockHint: 'Starter skin',
    colors: { skinTone: '#e5b895', hairColor: '#3b2414', eyeColor: '#1d4ed8', primaryColor: '#15803d', secondaryColor: '#3f3f46', accentColor: '#eab308' },
  },
  {
    id: 'stone_mason', name: 'Stone Mason', category: 'skin', assetRef: 'skin:stone_mason', rarity: 'common',
    theme: 'Adventure', unlockHint: 'Starter skin',
    colors: { skinTone: '#c88f68', hairColor: '#27272a', eyeColor: '#0284c7', primaryColor: '#0891b2', secondaryColor: '#1e3a5f', accentColor: '#f59e0b' },
  },
  {
    id: 'sky_wanderer', name: 'Sky Wanderer', category: 'skin', assetRef: 'skin:sky_wanderer', rarity: 'common',
    theme: 'Explorer', unlockHint: 'Starter skin',
    colors: { skinTone: '#a9714b', hairColor: '#1c1917', eyeColor: '#059669', primaryColor: '#0284c7', secondaryColor: '#334155', accentColor: '#e2e8f0' },
  },
  {
    id: 'ember_scout', name: 'Ember Scout', category: 'skin', assetRef: 'skin:ember_scout', rarity: 'common',
    theme: 'Frontier', unlockHint: 'Starter skin',
    colors: { skinTone: '#865335', hairColor: '#451a03', eyeColor: '#d97706', primaryColor: '#b91c1c', secondaryColor: '#292524', accentColor: '#fbbf24' },
  },
  {
    id: 'tide_voyager', name: 'Tide Voyager', category: 'skin', assetRef: 'skin:tide_voyager', rarity: 'uncommon',
    theme: 'Ocean', unlockHint: 'Free explorer skin',
    colors: { skinTone: '#f4d1b8', hairColor: '#1e3a8a', eyeColor: '#06b6d4', primaryColor: '#0e7490', secondaryColor: '#1e293b', accentColor: '#38bdf8' },
  },
  {
    id: 'grove_keeper', name: 'Grove Keeper', category: 'skin', assetRef: 'skin:grove_keeper', rarity: 'uncommon',
    theme: 'Nature', unlockHint: 'Free explorer skin',
    colors: { skinTone: '#5b3622', hairColor: '#14532d', eyeColor: '#22c55e', primaryColor: '#3f6212', secondaryColor: '#451a03', accentColor: '#a3e635' },
  },
  {
    id: 'cinder_alchemist', name: 'Cinder Alchemist', category: 'skin', assetRef: 'skin:cinder_alchemist', rarity: 'rare',
    theme: 'Fantasy', requiresLevel: 2, unlockHint: 'Reach Level 2',
    colors: { skinTone: '#c88f68', hairColor: '#7c2d12', eyeColor: '#f97316', primaryColor: '#9a3412', secondaryColor: '#1f2937', accentColor: '#facc15' },
  },
  {
    id: 'dune_nomad', name: 'Dune Nomad', category: 'skin', assetRef: 'skin:dune_nomad', rarity: 'rare',
    theme: 'Medieval', requiresLevel: 2, unlockHint: 'Reach Level 2',
    colors: { skinTone: '#a9714b', hairColor: '#1e293b', eyeColor: '#0f766e', primaryColor: '#a16207', secondaryColor: '#44403c', accentColor: '#fef08a' },
  },
  {
    id: 'frost_sentinel', name: 'Frost Sentinel', category: 'skin', assetRef: 'skin:frost_sentinel', rarity: 'rare',
    theme: 'Fantasy', requiresLevel: 3, unlockHint: 'Reach Level 3',
    colors: { skinTone: '#b8d7e8', hairColor: '#e2e8f0', eyeColor: '#38bdf8', primaryColor: '#1d4ed8', secondaryColor: '#0f172a', accentColor: '#7dd3fc' },
  },
  {
    id: 'shadow_tracker', name: 'Shadow Tracker', category: 'skin', assetRef: 'skin:shadow_tracker', rarity: 'epic',
    theme: 'Futuristic', requiresKills: 1, requiresLevel: 4, unlockHint: 'Level 4 or 1 PvP elimination',
    colors: { skinTone: '#3d2417', hairColor: '#0f172a', eyeColor: '#c084fc', primaryColor: '#1e293b', secondaryColor: '#09090b', accentColor: '#a855f7' },
  },
  {
    id: 'astral_weaver', name: 'Astral Weaver', category: 'skin', assetRef: 'skin:astral_weaver', rarity: 'epic',
    theme: 'Futuristic', requiresLevel: 5, unlockHint: 'Reach Level 5',
    colors: { skinTone: '#e5b895', hairColor: '#4c1d95', eyeColor: '#38bdf8', primaryColor: '#3730a3', secondaryColor: '#0f172a', accentColor: '#f472b6' },
  },
  {
    id: 'solstice_sovereign', name: 'Solstice Sovereign', category: 'skin', assetRef: 'skin:solstice_sovereign', rarity: 'legendary',
    theme: 'Medieval', requiresLevel: 8, unlockHint: 'Reach Level 8',
    colors: { skinTone: '#a9714b', hairColor: '#78350f', eyeColor: '#fbbf24', primaryColor: '#b45309', secondaryColor: '#450a0a', accentColor: '#fde047' },
  },
  {
    id: 'aurora_chronicle', name: 'Aurora Chronicle', category: 'skin', assetRef: 'skin:aurora_chronicle', rarity: 'special',
    theme: 'Seasonal', seasonal: true, requiresLevel: 10, unlockHint: 'Winter Event (Dec–Feb) or Level 10',
    colors: { skinTone: '#f4d1b8', hairColor: '#06b6d4', eyeColor: '#34d399', primaryColor: '#0f766e', secondaryColor: '#1e1b4b', accentColor: '#6ee7b7' },
  },
  {
    id: 'vault_architect', name: 'Vault Architect', category: 'skin', assetRef: 'skin:vault_architect', rarity: 'legendary',
    theme: 'Special', adminOnly: true, unlockHint: 'Server Admin exclusive',
    colors: { skinTone: '#e5b895', hairColor: '#f59e0b', eyeColor: '#fef08a', primaryColor: '#d97706', secondaryColor: '#1c1917', accentColor: '#fde047' },
  },
];

export const FACE_CATALOG: CosmeticItemDef<FaceStyleId>[] = [
  { id: 'friendly', name: 'Friendly', category: 'face', assetRef: 'face:friendly', rarity: 'common', unlockHint: 'Default' },
  { id: 'determined', name: 'Determined', category: 'face', assetRef: 'face:determined', rarity: 'common', unlockHint: 'Default' },
  { id: 'cheerful', name: 'Cheerful', category: 'face', assetRef: 'face:cheerful', rarity: 'common', unlockHint: 'Default' },
  { id: 'calm', name: 'Calm', category: 'face', assetRef: 'face:calm', rarity: 'common', unlockHint: 'Default' },
  { id: 'fierce', name: 'Fierce', category: 'face', assetRef: 'face:fierce', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'starlit', name: 'Starlit', category: 'face', assetRef: 'face:starlit', rarity: 'rare', unlockHint: 'Default' },
];

export const EYE_STYLE_CATALOG: CosmeticItemDef<EyeStyleId>[] = [
  { id: 'classic', name: 'Classic', category: 'eyes', assetRef: 'eyes:classic', rarity: 'common', unlockHint: 'Default' },
  { id: 'bright', name: 'Bright', category: 'eyes', assetRef: 'eyes:bright', rarity: 'common', unlockHint: 'Default' },
  { id: 'sharp', name: 'Sharp', category: 'eyes', assetRef: 'eyes:sharp', rarity: 'common', unlockHint: 'Default' },
  { id: 'wide', name: 'Wide', category: 'eyes', assetRef: 'eyes:wide', rarity: 'common', unlockHint: 'Default' },
  { id: 'glowing', name: 'Glowing', category: 'eyes', assetRef: 'eyes:glowing', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
];

export const HAIR_STYLE_CATALOG: CosmeticItemDef<HairStyleId>[] = [
  { id: 'short_crop', name: 'Short Crop', category: 'hair', assetRef: 'hair:short_crop', rarity: 'common', unlockHint: 'Default' },
  { id: 'spiky_crest', name: 'Spiky Crest', category: 'hair', assetRef: 'hair:spiky_crest', rarity: 'common', unlockHint: 'Default' },
  { id: 'side_sweep', name: 'Side Sweep', category: 'hair', assetRef: 'hair:side_sweep', rarity: 'common', unlockHint: 'Default' },
  { id: 'long_flow', name: 'Long Flow', category: 'hair', assetRef: 'hair:long_flow', rarity: 'common', unlockHint: 'Default' },
  { id: 'ponytail', name: 'Ponytail', category: 'hair', assetRef: 'hair:ponytail', rarity: 'common', unlockHint: 'Default' },
  { id: 'twin_braids', name: 'Twin Braids', category: 'hair', assetRef: 'hair:twin_braids', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'curly_cloud', name: 'Curly Cloud', category: 'hair', assetRef: 'hair:curly_cloud', rarity: 'common', unlockHint: 'Default' },
  { id: 'bald', name: 'Clean Shaven', category: 'hair', assetRef: 'hair:bald', rarity: 'common', unlockHint: 'Default' },
];

export const TOP_CATALOG: CosmeticItemDef<TopId>[] = [
  { id: 'none', name: 'None (Skin Base)', category: 'top', assetRef: 'top:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'tunic', name: 'Field Tunic', category: 'top', assetRef: 'top:tunic', rarity: 'common', unlockHint: 'Default' },
  { id: 'tshirt', name: 'Trail Tee', category: 'top', assetRef: 'top:tshirt', rarity: 'common', unlockHint: 'Default' },
  { id: 'jacket', name: 'Explorer Jacket', category: 'top', assetRef: 'top:jacket', rarity: 'common', unlockHint: 'Default' },
  { id: 'long_coat', name: 'Voyager Coat', category: 'top', assetRef: 'top:long_coat', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'hoodie', name: 'Campus Hoodie', category: 'top', assetRef: 'top:hoodie', rarity: 'common', unlockHint: 'Default' },
  { id: 'adventurer_vest', name: 'Ranger Vest', category: 'top', assetRef: 'top:adventurer_vest', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'cyber_plate', name: 'Circuit Plate', category: 'top', assetRef: 'top:cyber_plate', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'royal_robe', name: 'Citadel Robe', category: 'top', assetRef: 'top:royal_robe', rarity: 'epic', requiresLevel: 4, unlockHint: 'Reach Level 4' },
];

export const BOTTOM_CATALOG: CosmeticItemDef<BottomId>[] = [
  { id: 'none', name: 'None (Skin Base)', category: 'bottom', assetRef: 'bottom:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'trousers', name: 'Woven Trousers', category: 'bottom', assetRef: 'bottom:trousers', rarity: 'common', unlockHint: 'Default' },
  { id: 'shorts', name: 'Scout Shorts', category: 'bottom', assetRef: 'bottom:shorts', rarity: 'common', unlockHint: 'Default' },
  { id: 'cargo_pants', name: 'Cargo Pants', category: 'bottom', assetRef: 'bottom:cargo_pants', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'armored_greaves', name: 'Vanguard Greaves', category: 'bottom', assetRef: 'bottom:armored_greaves', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
];

export const FOOTWEAR_CATALOG: CosmeticItemDef<FootwearId>[] = [
  { id: 'none', name: 'Barefoot', category: 'footwear', assetRef: 'footwear:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'boots', name: 'Trail Boots', category: 'footwear', assetRef: 'footwear:boots', rarity: 'common', unlockHint: 'Default' },
  { id: 'sneakers', name: 'Runner Shoes', category: 'footwear', assetRef: 'footwear:sneakers', rarity: 'common', unlockHint: 'Default' },
  { id: 'explorer_shoes', name: 'Compass Shoes', category: 'footwear', assetRef: 'footwear:explorer_shoes', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'heavy_greaves', name: 'Bastion Boots', category: 'footwear', assetRef: 'footwear:heavy_greaves', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
];

export const GLOVES_CATALOG: CosmeticItemDef<GlovesId>[] = [
  { id: 'none', name: 'None', category: 'gloves', assetRef: 'gloves:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'leather_gloves', name: 'Leather Gloves', category: 'gloves', assetRef: 'gloves:leather_gloves', rarity: 'common', unlockHint: 'Default' },
  { id: 'fingerless_wraps', name: 'Hand Wraps', category: 'gloves', assetRef: 'gloves:fingerless_wraps', rarity: 'common', unlockHint: 'Default' },
  { id: 'gauntlets', name: 'Gilded Gauntlets', category: 'gloves', assetRef: 'gloves:gauntlets', rarity: 'rare', requiresLevel: 3, unlockHint: 'Reach Level 3' },
];

export const HEADWEAR_CATALOG: CosmeticItemDef<HeadwearId>[] = [
  { id: 'none', name: 'None', category: 'headwear', assetRef: 'headwear:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'explorer_hat', name: 'Sun Brim Hat', category: 'headwear', assetRef: 'headwear:explorer_hat', rarity: 'common', unlockHint: 'Default' },
  { id: 'beanie', name: 'Knit Beanie', category: 'headwear', assetRef: 'headwear:beanie', rarity: 'common', unlockHint: 'Default' },
  { id: 'ranger_cap', name: 'Ranger Cap', category: 'headwear', assetRef: 'headwear:ranger_cap', rarity: 'common', unlockHint: 'Default' },
  { id: 'hood', name: 'Travel Hood', category: 'headwear', assetRef: 'headwear:hood', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'iron_helm', name: 'Crested Helm', category: 'headwear', assetRef: 'headwear:iron_helm', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'crown', name: 'Sunburst Crown', category: 'headwear', assetRef: 'headwear:crown', rarity: 'legendary', requiresLevel: 5, unlockHint: 'Reach Level 5' },
];

export const FACEWEAR_CATALOG: CosmeticItemDef<FacewearId>[] = [
  { id: 'none', name: 'None', category: 'facewear', assetRef: 'facewear:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'round_specs', name: 'Round Glasses', category: 'facewear', assetRef: 'facewear:round_specs', rarity: 'common', unlockHint: 'Default' },
  { id: 'visor_glasses', name: 'Prism Visor', category: 'facewear', assetRef: 'facewear:visor_glasses', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'explorer_goggles', name: 'Brass Goggles', category: 'facewear', assetRef: 'facewear:explorer_goggles', rarity: 'common', unlockHint: 'Default' },
  { id: 'bandana_mask', name: 'Trail Mask', category: 'facewear', assetRef: 'facewear:bandana_mask', rarity: 'uncommon', unlockHint: 'Default' },
];

export const NECKWEAR_CATALOG: CosmeticItemDef<NeckwearId>[] = [
  { id: 'none', name: 'None', category: 'neckwear', assetRef: 'neckwear:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'trail_scarf', name: 'Trail Scarf', category: 'neckwear', assetRef: 'neckwear:trail_scarf', rarity: 'common', unlockHint: 'Default' },
  { id: 'cape_clasp', name: 'Bronze Clasp', category: 'neckwear', assetRef: 'neckwear:cape_clasp', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'collar_mantle', name: 'High Mantle', category: 'neckwear', assetRef: 'neckwear:collar_mantle', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
];

export const WAIST_CATALOG: CosmeticItemDef<WaistId>[] = [
  { id: 'none', name: 'None', category: 'waist', assetRef: 'waist:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'utility_belt', name: 'Utility Belt', category: 'waist', assetRef: 'waist:utility_belt', rarity: 'common', unlockHint: 'Default' },
  { id: 'buckle_belt', name: 'Buckle Belt', category: 'waist', assetRef: 'waist:buckle_belt', rarity: 'common', unlockHint: 'Default' },
  { id: 'sash', name: 'Silk Sash', category: 'waist', assetRef: 'waist:sash', rarity: 'uncommon', unlockHint: 'Default' },
];

export const COSTUME_CATALOG: CosmeticItemDef<CostumeId>[] = [
  { id: 'none', name: 'None (Custom Outfit)', category: 'costume', assetRef: 'costume:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'forest_druid', name: 'Forest Druid', category: 'costume', assetRef: 'costume:forest_druid', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'star_knight', name: 'Star Knight', category: 'costume', assetRef: 'costume:star_knight', rarity: 'epic', requiresLevel: 4, unlockHint: 'Reach Level 4' },
  { id: 'neon_pilot', name: 'Skyline Pilot', category: 'costume', assetRef: 'costume:neon_pilot', rarity: 'legendary', requiresLevel: 6, unlockHint: 'Reach Level 6' },
];

export const BACK_ACCESSORY_CATALOG: CosmeticItemDef<BackAccessoryId>[] = [
  { id: 'none', name: 'None', category: 'back', assetRef: 'acc:back:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'travel_backpack', name: 'Travel Backpack', category: 'back', assetRef: 'acc:back:travel_backpack', rarity: 'common', unlockHint: 'Default' },
  { id: 'crimson_cape', name: 'Ember Cape', category: 'back', assetRef: 'acc:back:crimson_cape', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'royal_cape', name: 'Royal Cape', category: 'back', assetRef: 'acc:back:royal_cape', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'feather_wings', name: 'Skylark Wings', category: 'back', assetRef: 'acc:back:feather_wings', rarity: 'epic', requiresLevel: 4, unlockHint: 'Reach Level 4' },
  { id: 'crystal_wings', name: 'Prism Wings', category: 'back', assetRef: 'acc:back:crystal_wings', rarity: 'legendary', requiresLevel: 6, unlockHint: 'Reach Level 6' },
];

export const SHOULDER_ACCESSORY_CATALOG: CosmeticItemDef<ShoulderAccessoryId>[] = [
  { id: 'none', name: 'None', category: 'shoulder', assetRef: 'acc:shoulder:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'pauldrons', name: 'Guard Pauldrons', category: 'shoulder', assetRef: 'acc:shoulder:pauldrons', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'lantern_charm', name: 'Lantern Charm', category: 'shoulder', assetRef: 'acc:shoulder:lantern_charm', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'shoulder_banner', name: 'Crest Pennant', category: 'shoulder', assetRef: 'acc:shoulder:shoulder_banner', rarity: 'epic', requiresLevel: 3, unlockHint: 'Reach Level 3' },
];

export const COMPANION_CATALOG: CosmeticItemDef<CompanionId>[] = [
  { id: 'none', name: 'None', category: 'companion', assetRef: 'acc:pet:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'ember_wisp', name: 'Ember Wisp', category: 'companion', assetRef: 'acc:pet:ember_wisp', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'cloud_sprite', name: 'Cloud Sprite', category: 'companion', assetRef: 'acc:pet:cloud_sprite', rarity: 'common', unlockHint: 'Default' },
  { id: 'mini_drone', name: 'Survey Drone', category: 'companion', assetRef: 'acc:pet:mini_drone', rarity: 'epic', requiresLevel: 4, unlockHint: 'Reach Level 4' },
];

export const AURA_CATALOG: CosmeticItemDef<AuraEffectId>[] = [
  { id: 'none', name: 'None', category: 'aura', assetRef: 'fx:aura:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'emerald_motes', name: 'Emerald Motes', category: 'aura', assetRef: 'fx:aura:emerald_motes', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'frost_spark', name: 'Frost Sparks', category: 'aura', assetRef: 'fx:aura:frost_spark', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'gold_halo', name: 'Solar Halo', category: 'aura', assetRef: 'fx:aura:gold_halo', rarity: 'legendary', requiresLevel: 5, unlockHint: 'Reach Level 5' },
  { id: 'violet_orbit', name: 'Astral Orbit', category: 'aura', assetRef: 'fx:aura:violet_orbit', rarity: 'epic', requiresLevel: 3, unlockHint: 'Reach Level 3' },
];

export const TRAIL_CATALOG: CosmeticItemDef<TrailEffectId>[] = [
  { id: 'none', name: 'None', category: 'trail', assetRef: 'fx:trail:none', rarity: 'common', unlockHint: 'Default' },
  { id: 'leaf_steps', name: 'Leaf Steps', category: 'trail', assetRef: 'fx:trail:leaf_steps', rarity: 'common', unlockHint: 'Default' },
  { id: 'star_dust', name: 'Stardust Trail', category: 'trail', assetRef: 'fx:trail:star_dust', rarity: 'rare', requiresLevel: 2, unlockHint: 'Reach Level 2' },
  { id: 'ember_sparks', name: 'Ember Sparks', category: 'trail', assetRef: 'fx:trail:ember_sparks', rarity: 'epic', requiresLevel: 3, unlockHint: 'Reach Level 3' },
];

export const IDLE_STYLE_CATALOG: CosmeticItemDef<IdleStyleId>[] = [
  { id: 'standard', name: 'Balanced', category: 'idle', assetRef: 'anim:idle:standard', rarity: 'common', unlockHint: 'Default' },
  { id: 'heroic', name: 'Heroic', category: 'idle', assetRef: 'anim:idle:heroic', rarity: 'common', unlockHint: 'Default' },
  { id: 'relaxed', name: 'Relaxed', category: 'idle', assetRef: 'anim:idle:relaxed', rarity: 'common', unlockHint: 'Default' },
  { id: 'alert', name: 'Alert', category: 'idle', assetRef: 'anim:idle:alert', rarity: 'uncommon', unlockHint: 'Default' },
];

export const EMOTE_CATALOG: CosmeticItemDef<EmoteId>[] = [
  { id: 'wave', name: 'Wave', category: 'emote', assetRef: 'anim:emote:wave', rarity: 'common', unlockHint: 'Default' },
  { id: 'greet', name: 'Salute', category: 'emote', assetRef: 'anim:emote:greet', rarity: 'common', unlockHint: 'Default' },
  { id: 'celebrate', name: 'Celebrate', category: 'emote', assetRef: 'anim:emote:celebrate', rarity: 'common', unlockHint: 'Default' },
  { id: 'dance', name: 'Dance', category: 'emote', assetRef: 'anim:emote:dance', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'victory', name: 'Victory', category: 'emote', assetRef: 'anim:emote:victory', rarity: 'uncommon', unlockHint: 'Default' },
  { id: 'sit', name: 'Sit', category: 'emote', assetRef: 'anim:emote:sit', rarity: 'common', unlockHint: 'Default' },
];

export const RARITY_COLORS: Record<CosmeticRarity, string> = {
  common: 'text-stone-300 border-stone-600 bg-stone-800/70',
  uncommon: 'text-emerald-300 border-emerald-600/70 bg-emerald-950/60',
  rare: 'text-sky-300 border-sky-500/70 bg-sky-950/60',
  epic: 'text-purple-300 border-purple-500/70 bg-purple-950/60',
  legendary: 'text-amber-300 border-amber-500/80 bg-amber-950/60',
  special: 'text-cyan-200 border-cyan-400/80 bg-cyan-950/70',
};

const BLOCKED_NAME_TERMS = [
  'admin', 'moderator', 'staff', 'owner', 'system', 'server',
  'fuck', 'shit', 'bitch', 'asshole', 'nigger', 'faggot', 'cunt', 'dick', 'pussy', 'slut',
];

export function isWinterSeasonActive(now: Date = new Date()): boolean {
  const m = now.getUTCMonth(); // 0=Jan, 1=Feb, 11=Dec
  return m === 11 || m === 0 || m === 1;
}

export function isCosmeticUnlocked<T extends string>(
  item: CosmeticItemDef<T>,
  ctx: PlayerUnlockContext
): boolean {
  if (ctx.role === 'admin') return true;
  if (item.adminOnly) return false;
  if (item.seasonal && (ctx.seasonActive ?? isWinterSeasonActive())) return true;
  const levelOk = item.requiresLevel === undefined || ctx.level >= item.requiresLevel;
  const killsOk = item.requiresKills !== undefined && ctx.kills >= item.requiresKills;
  if (item.requiresKills !== undefined && killsOk) return true;
  if (item.requiresLevel !== undefined && !levelOk) return false;
  return true;
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

export function validateDisplayName(raw: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string') return { ok: false, reason: 'Display name is required.' };
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 2) return { ok: false, reason: 'Display name must be at least 2 characters.' };
  if (cleaned.length > 18) return { ok: false, reason: 'Display name must be 18 characters or fewer.' };
  if (!/^[a-zA-Z0-9_\- ]+$/.test(cleaned)) {
    return { ok: false, reason: 'Use only letters, numbers, spaces, hyphens, or underscores.' };
  }
  const lower = cleaned.toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  for (const term of BLOCKED_NAME_TERMS) {
    if (lower.includes(term) || compact.includes(term)) {
      return { ok: false, reason: 'That display name is reserved or not allowed.' };
    }
  }
  return { ok: true, value: cleaned };
}

export function createDefaultCustomization(displayName = 'Explorer', role: 'player' | 'admin' = 'player'): PlayerCustomizationProfile {
  const isAdmin = role === 'admin';
  const skin = SKIN_CATALOG.find((s) => s.id === (isAdmin ? 'vault_architect' : 'stone_mason')) ?? SKIN_CATALOG[0];
  return {
    version: CUSTOMIZATION_PROFILE_VERSION,
    displayName: displayName.slice(0, 18) || 'Explorer',
    modelPreset: 'classic',
    skinId: skin.id,
    faceId: 'friendly',
    eyeStyle: 'classic',
    hairStyle: 'short_crop',
    colors: {
      skinTone: skin.colors?.skinTone || '#c88f68',
      hairColor: skin.colors?.hairColor || '#3b2414',
      eyeColor: skin.colors?.eyeColor || '#1d4ed8',
      primaryColor: skin.colors?.primaryColor || '#0891b2',
      secondaryColor: skin.colors?.secondaryColor || '#1e3a5f',
      accentColor: skin.colors?.accentColor || '#f59e0b',
    },
    outfit: {
      top: 'tunic',
      bottom: 'trousers',
      footwear: 'boots',
      gloves: 'none',
      headwear: 'none',
      facewear: 'none',
      neckwear: 'none',
      waist: 'utility_belt',
      costume: 'none',
    },
    accessories: {
      back: 'none',
      shoulder: 'none',
      companion: 'none',
      aura: 'none',
      trail: 'none',
    },
    idleStyle: 'standard',
    defaultEmote: 'wave',
    updatedAt: Date.now(),
  };
}

function pickId<T extends string>(raw: unknown, catalog: CosmeticItemDef<T>[], fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  return catalog.some((item) => item.id === raw) ? (raw as T) : fallback;
}

export function sanitizeCustomizationProfile(
  raw: unknown,
  fallbackDisplayName = 'Explorer',
  role: 'player' | 'admin' = 'player'
): PlayerCustomizationProfile {
  const def = createDefaultCustomization(fallbackDisplayName, role);
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Record<string, unknown>;
  const c = (r.colors && typeof r.colors === 'object' ? r.colors : {}) as Record<string, unknown>;
  const o = (r.outfit && typeof r.outfit === 'object' ? r.outfit : {}) as Record<string, unknown>;
  const a = (r.accessories && typeof r.accessories === 'object' ? r.accessories : {}) as Record<string, unknown>;

  const nameCheck = typeof r.displayName === 'string' && r.displayName.trim()
    ? r.displayName.replace(/[\u0000-\u001F\u007F<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 18)
    : def.displayName;

  return {
    version: CUSTOMIZATION_PROFILE_VERSION,
    displayName: nameCheck || def.displayName,
    modelPreset: pickId(r.modelPreset, MODEL_PRESET_CATALOG, def.modelPreset),
    skinId: pickId(r.skinId, SKIN_CATALOG, def.skinId),
    faceId: pickId(r.faceId, FACE_CATALOG, def.faceId),
    eyeStyle: pickId(r.eyeStyle, EYE_STYLE_CATALOG, def.eyeStyle),
    hairStyle: pickId(r.hairStyle, HAIR_STYLE_CATALOG, def.hairStyle),
    colors: {
      skinTone: isValidHexColor(c.skinTone) ? c.skinTone.toLowerCase() : def.colors.skinTone,
      hairColor: isValidHexColor(c.hairColor) ? c.hairColor.toLowerCase() : def.colors.hairColor,
      eyeColor: isValidHexColor(c.eyeColor) ? c.eyeColor.toLowerCase() : def.colors.eyeColor,
      primaryColor: isValidHexColor(c.primaryColor) ? c.primaryColor.toLowerCase() : def.colors.primaryColor,
      secondaryColor: isValidHexColor(c.secondaryColor) ? c.secondaryColor.toLowerCase() : def.colors.secondaryColor,
      accentColor: isValidHexColor(c.accentColor) ? c.accentColor.toLowerCase() : def.colors.accentColor,
    },
    outfit: {
      top: pickId(o.top, TOP_CATALOG, def.outfit.top),
      bottom: pickId(o.bottom, BOTTOM_CATALOG, def.outfit.bottom),
      footwear: pickId(o.footwear, FOOTWEAR_CATALOG, def.outfit.footwear),
      gloves: pickId(o.gloves, GLOVES_CATALOG, def.outfit.gloves),
      headwear: pickId(o.headwear, HEADWEAR_CATALOG, def.outfit.headwear),
      facewear: pickId(o.facewear, FACEWEAR_CATALOG, def.outfit.facewear),
      neckwear: pickId(o.neckwear, NECKWEAR_CATALOG, def.outfit.neckwear),
      waist: pickId(o.waist, WAIST_CATALOG, def.outfit.waist),
      costume: pickId(o.costume, COSTUME_CATALOG, def.outfit.costume),
    },
    accessories: {
      back: pickId(a.back, BACK_ACCESSORY_CATALOG, def.accessories.back),
      shoulder: pickId(a.shoulder, SHOULDER_ACCESSORY_CATALOG, def.accessories.shoulder),
      companion: pickId(a.companion, COMPANION_CATALOG, def.accessories.companion),
      aura: pickId(a.aura, AURA_CATALOG, def.accessories.aura),
      trail: pickId(a.trail, TRAIL_CATALOG, def.accessories.trail),
    },
    idleStyle: pickId(r.idleStyle, IDLE_STYLE_CATALOG, def.idleStyle),
    defaultEmote: pickId(r.defaultEmote, EMOTE_CATALOG, def.defaultEmote),
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
  };
}

export function parseCustomizationJson(
  json: string | null | undefined,
  fallbackDisplayName = 'Explorer',
  role: 'player' | 'admin' = 'player'
): PlayerCustomizationProfile {
  if (!json || typeof json !== 'string' || json.length > MAX_CUSTOMIZATION_JSON_BYTES * 2) {
    return createDefaultCustomization(fallbackDisplayName, role);
  }
  try {
    return sanitizeCustomizationProfile(JSON.parse(json), fallbackDisplayName, role);
  } catch {
    return createDefaultCustomization(fallbackDisplayName, role);
  }
}

export function loadLocalCustomization(fallbackName = 'Explorer'): PlayerCustomizationProfile {
  try {
    const raw = localStorage.getItem(CUSTOMIZATION_STORAGE_KEY);
    if (!raw) return createDefaultCustomization(fallbackName);
    return parseCustomizationJson(raw, fallbackName);
  } catch {
    return createDefaultCustomization(fallbackName);
  }
}

export function saveLocalCustomization(profile: PlayerCustomizationProfile): void {
  try {
    localStorage.setItem(CUSTOMIZATION_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCustomizationSignature(p: PlayerCustomizationProfile): string {
  return [
    p.version, p.modelPreset, p.skinId, p.faceId, p.eyeStyle, p.hairStyle,
    p.colors.skinTone, p.colors.hairColor, p.colors.eyeColor, p.colors.primaryColor, p.colors.secondaryColor, p.colors.accentColor,
    p.outfit.top, p.outfit.bottom, p.outfit.footwear, p.outfit.gloves, p.outfit.headwear, p.outfit.facewear, p.outfit.neckwear, p.outfit.waist, p.outfit.costume,
    p.accessories.back, p.accessories.shoulder, p.accessories.companion, p.accessories.aura, p.accessories.trail,
    p.idleStyle, p.defaultEmote,
  ].join('|');
}
