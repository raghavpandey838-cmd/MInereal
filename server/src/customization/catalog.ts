/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type CosmeticRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'special';

export interface PlayerUnlockContext {
  level: number;
  kills: number;
  role: 'player' | 'admin';
  seasonActive?: boolean;
}

export interface ServerCosmeticRule {
  id: string;
  rarity: CosmeticRarity;
  seasonal?: boolean;
  requiresLevel?: number;
  requiresKills?: number;
  adminOnly?: boolean;
}

export interface PlayerCustomizationColors {
  skinTone: string;
  hairColor: string;
  eyeColor: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
}

export interface PlayerOutfitSelection {
  top: string;
  bottom: string;
  footwear: string;
  gloves: string;
  headwear: string;
  facewear: string;
  neckwear: string;
  waist: string;
  costume: string;
}

export interface PlayerAccessorySelection {
  back: string;
  shoulder: string;
  companion: string;
  aura: string;
  trail: string;
}

export interface PlayerCustomizationProfile {
  version: 1;
  displayName: string;
  modelPreset: string;
  skinId: string;
  faceId: string;
  eyeStyle: string;
  hairStyle: string;
  colors: PlayerCustomizationColors;
  outfit: PlayerOutfitSelection;
  accessories: PlayerAccessorySelection;
  idleStyle: string;
  defaultEmote: string;
  updatedAt: number;
}

export const CUSTOMIZATION_PROFILE_VERSION = 1;
export const MAX_CUSTOMIZATION_JSON_BYTES = 2048;

export const MODEL_PRESET_RULES: ServerCosmeticRule[] = [
  { id: 'classic', rarity: 'common' },
  { id: 'athletic', rarity: 'common' },
  { id: 'compact', rarity: 'common' },
  { id: 'mystic', rarity: 'uncommon' },
];

export const SKIN_RULES: ServerCosmeticRule[] = [
  { id: 'meadow_ranger', rarity: 'common' },
  { id: 'stone_mason', rarity: 'common' },
  { id: 'sky_wanderer', rarity: 'common' },
  { id: 'ember_scout', rarity: 'common' },
  { id: 'tide_voyager', rarity: 'uncommon' },
  { id: 'grove_keeper', rarity: 'uncommon' },
  { id: 'cinder_alchemist', rarity: 'rare', requiresLevel: 2 },
  { id: 'dune_nomad', rarity: 'rare', requiresLevel: 2 },
  { id: 'frost_sentinel', rarity: 'rare', requiresLevel: 3 },
  { id: 'shadow_tracker', rarity: 'epic', requiresKills: 1, requiresLevel: 4 },
  { id: 'astral_weaver', rarity: 'epic', requiresLevel: 5 },
  { id: 'solstice_sovereign', rarity: 'legendary', requiresLevel: 8 },
  { id: 'aurora_chronicle', rarity: 'special', seasonal: true, requiresLevel: 10 },
  { id: 'vault_architect', rarity: 'legendary', adminOnly: true },
];

export const FACE_RULES: ServerCosmeticRule[] = [
  { id: 'friendly', rarity: 'common' },
  { id: 'determined', rarity: 'common' },
  { id: 'cheerful', rarity: 'common' },
  { id: 'calm', rarity: 'common' },
  { id: 'fierce', rarity: 'uncommon' },
  { id: 'starlit', rarity: 'rare' },
];

export const EYE_RULES: ServerCosmeticRule[] = [
  { id: 'classic', rarity: 'common' },
  { id: 'bright', rarity: 'common' },
  { id: 'sharp', rarity: 'common' },
  { id: 'wide', rarity: 'common' },
  { id: 'glowing', rarity: 'rare', requiresLevel: 2 },
];

export const HAIR_RULES: ServerCosmeticRule[] = [
  { id: 'short_crop', rarity: 'common' },
  { id: 'spiky_crest', rarity: 'common' },
  { id: 'side_sweep', rarity: 'common' },
  { id: 'long_flow', rarity: 'common' },
  { id: 'ponytail', rarity: 'common' },
  { id: 'twin_braids', rarity: 'uncommon' },
  { id: 'curly_cloud', rarity: 'common' },
  { id: 'bald', rarity: 'common' },
];

export const TOP_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'tunic', rarity: 'common' },
  { id: 'tshirt', rarity: 'common' },
  { id: 'jacket', rarity: 'common' },
  { id: 'long_coat', rarity: 'uncommon' },
  { id: 'hoodie', rarity: 'common' },
  { id: 'adventurer_vest', rarity: 'uncommon' },
  { id: 'cyber_plate', rarity: 'rare', requiresLevel: 2 },
  { id: 'royal_robe', rarity: 'epic', requiresLevel: 4 },
];

export const BOTTOM_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'trousers', rarity: 'common' },
  { id: 'shorts', rarity: 'common' },
  { id: 'cargo_pants', rarity: 'uncommon' },
  { id: 'armored_greaves', rarity: 'rare', requiresLevel: 2 },
];

export const FOOTWEAR_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'boots', rarity: 'common' },
  { id: 'sneakers', rarity: 'common' },
  { id: 'explorer_shoes', rarity: 'uncommon' },
  { id: 'heavy_greaves', rarity: 'rare', requiresLevel: 2 },
];

export const GLOVES_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'leather_gloves', rarity: 'common' },
  { id: 'fingerless_wraps', rarity: 'common' },
  { id: 'gauntlets', rarity: 'rare', requiresLevel: 3 },
];

export const HEADWEAR_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'explorer_hat', rarity: 'common' },
  { id: 'beanie', rarity: 'common' },
  { id: 'ranger_cap', rarity: 'common' },
  { id: 'hood', rarity: 'uncommon' },
  { id: 'iron_helm', rarity: 'rare', requiresLevel: 2 },
  { id: 'crown', rarity: 'legendary', requiresLevel: 5 },
];

export const FACEWEAR_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'round_specs', rarity: 'common' },
  { id: 'visor_glasses', rarity: 'uncommon' },
  { id: 'explorer_goggles', rarity: 'common' },
  { id: 'bandana_mask', rarity: 'uncommon' },
];

export const NECKWEAR_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'trail_scarf', rarity: 'common' },
  { id: 'cape_clasp', rarity: 'uncommon' },
  { id: 'collar_mantle', rarity: 'rare', requiresLevel: 2 },
];

export const WAIST_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'utility_belt', rarity: 'common' },
  { id: 'buckle_belt', rarity: 'common' },
  { id: 'sash', rarity: 'uncommon' },
];

export const COSTUME_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'forest_druid', rarity: 'rare', requiresLevel: 2 },
  { id: 'star_knight', rarity: 'epic', requiresLevel: 4 },
  { id: 'neon_pilot', rarity: 'legendary', requiresLevel: 6 },
];

export const BACK_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'travel_backpack', rarity: 'common' },
  { id: 'crimson_cape', rarity: 'uncommon' },
  { id: 'royal_cape', rarity: 'rare', requiresLevel: 2 },
  { id: 'feather_wings', rarity: 'epic', requiresLevel: 4 },
  { id: 'crystal_wings', rarity: 'legendary', requiresLevel: 6 },
];

export const SHOULDER_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'pauldrons', rarity: 'uncommon' },
  { id: 'lantern_charm', rarity: 'rare', requiresLevel: 2 },
  { id: 'shoulder_banner', rarity: 'epic', requiresLevel: 3 },
];

export const COMPANION_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'ember_wisp', rarity: 'rare', requiresLevel: 2 },
  { id: 'cloud_sprite', rarity: 'common' },
  { id: 'mini_drone', rarity: 'epic', requiresLevel: 4 },
];

export const AURA_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'emerald_motes', rarity: 'uncommon' },
  { id: 'frost_spark', rarity: 'rare', requiresLevel: 2 },
  { id: 'gold_halo', rarity: 'legendary', requiresLevel: 5 },
  { id: 'violet_orbit', rarity: 'epic', requiresLevel: 3 },
];

export const TRAIL_RULES: ServerCosmeticRule[] = [
  { id: 'none', rarity: 'common' },
  { id: 'leaf_steps', rarity: 'common' },
  { id: 'star_dust', rarity: 'rare', requiresLevel: 2 },
  { id: 'ember_sparks', rarity: 'epic', requiresLevel: 3 },
];

export const IDLE_RULES: ServerCosmeticRule[] = [
  { id: 'standard', rarity: 'common' },
  { id: 'heroic', rarity: 'common' },
  { id: 'relaxed', rarity: 'common' },
  { id: 'alert', rarity: 'uncommon' },
];

export const EMOTE_RULES: ServerCosmeticRule[] = [
  { id: 'wave', rarity: 'common' },
  { id: 'greet', rarity: 'common' },
  { id: 'celebrate', rarity: 'common' },
  { id: 'dance', rarity: 'uncommon' },
  { id: 'victory', rarity: 'uncommon' },
  { id: 'sit', rarity: 'common' },
];

export const VALID_EMOTE_IDS = new Set(EMOTE_RULES.map((e) => e.id));

const BLOCKED_NAME_TERMS = [
  'admin', 'moderator', 'staff', 'owner', 'system', 'server',
  'fuck', 'shit', 'bitch', 'asshole', 'nigger', 'faggot', 'cunt', 'dick', 'pussy', 'slut',
];

export function isWinterSeasonActive(now: Date = new Date()): boolean {
  const m = now.getUTCMonth();
  return m === 11 || m === 0 || m === 1;
}

export function isRuleUnlocked(rule: ServerCosmeticRule, ctx: PlayerUnlockContext): boolean {
  if (ctx.role === 'admin') return true;
  if (rule.adminOnly) return false;
  if (rule.seasonal && (ctx.seasonActive ?? isWinterSeasonActive())) return true;
  const levelOk = rule.requiresLevel === undefined || ctx.level >= rule.requiresLevel;
  const killsOk = rule.requiresKills !== undefined && ctx.kills >= rule.requiresKills;
  if (rule.requiresKills !== undefined && killsOk) return true;
  if (rule.requiresLevel !== undefined && !levelOk) return false;
  return true;
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

export function validateDisplayNameStrict(
  raw: unknown,
  allowReservedForAdmin = false
): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string') return { ok: false, reason: 'Display name is required.' };
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 2) return { ok: false, reason: 'Display name must be at least 2 characters.' };
  if (cleaned.length > 18) return { ok: false, reason: 'Display name must be 18 characters or fewer.' };
  if (!/^[a-zA-Z0-9_\- ]+$/.test(cleaned)) {
    return { ok: false, reason: 'Display name may only contain letters, numbers, spaces, hyphens, and underscores.' };
  }
  const lower = cleaned.toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  for (const term of BLOCKED_NAME_TERMS) {
    if (allowReservedForAdmin && (term === 'admin' || term === 'staff' || term === 'owner')) continue;
    if (lower.includes(term) || compact.includes(term)) {
      return { ok: false, reason: 'That display name is reserved or not allowed.' };
    }
  }
  return { ok: true, value: cleaned };
}

export function createServerDefaultCustomization(
  displayName: string,
  role: 'player' | 'admin' = 'player'
): PlayerCustomizationProfile {
  const isAdmin = role === 'admin';
  return {
    version: CUSTOMIZATION_PROFILE_VERSION,
    displayName: displayName.slice(0, 18) || 'Explorer',
    modelPreset: 'classic',
    skinId: isAdmin ? 'vault_architect' : 'stone_mason',
    faceId: 'friendly',
    eyeStyle: 'classic',
    hairStyle: 'short_crop',
    colors: {
      skinTone: isAdmin ? '#e5b895' : '#c88f68',
      hairColor: isAdmin ? '#f59e0b' : '#3b2414',
      eyeColor: isAdmin ? '#fef08a' : '#1d4ed8',
      primaryColor: isAdmin ? '#d97706' : '#0891b2',
      secondaryColor: isAdmin ? '#1c1917' : '#1e3a5f',
      accentColor: isAdmin ? '#fde047' : '#f59e0b',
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

export function validateCustomizationSubmission(
  raw: unknown,
  ctx: PlayerUnlockContext,
  fallbackDisplayName: string
): { ok: true; profile: PlayerCustomizationProfile; json: string } | { ok: false; reason: string; field: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'Invalid customization payload.', field: 'profile' };
  }
  const serializedLen = JSON.stringify(raw).length;
  if (serializedLen > MAX_CUSTOMIZATION_JSON_BYTES * 2) {
    return { ok: false, reason: 'Customization profile exceeds maximum allowed size.', field: 'profile' };
  }

  const r = raw as Record<string, unknown>;
  const nameRes = validateDisplayNameStrict(r.displayName ?? fallbackDisplayName, ctx.role === 'admin');
  if (!nameRes.ok) {
    return { ok: false, reason: nameRes.reason, field: 'displayName' };
  }

  const checkSlot = (
    rawVal: unknown,
    rules: ServerCosmeticRule[],
    field: string,
    defaultId: string
  ): { ok: true; id: string } | { ok: false; reason: string; field: string } => {
    const id = rawVal === undefined ? defaultId : rawVal;
    if (typeof id !== 'string') {
      return { ok: false, reason: `Invalid ${field} value.`, field };
    }
    const rule = rules.find((entry) => entry.id === id);
    if (!rule) {
      return { ok: false, reason: `Unknown ${field} item: "${id}".`, field };
    }
    if (!isRuleUnlocked(rule, ctx)) {
      return { ok: false, reason: `Item "${id}" in ${field} is not unlocked for your account yet.`, field };
    }
    return { ok: true, id: rule.id };
  };

  const def = createServerDefaultCustomization(nameRes.value, ctx.role);

  const modelPreset = checkSlot(r.modelPreset, MODEL_PRESET_RULES, 'modelPreset', def.modelPreset);
  if (!modelPreset.ok) return modelPreset;
  const skinId = checkSlot(r.skinId, SKIN_RULES, 'skinId', def.skinId);
  if (!skinId.ok) return skinId;
  const faceId = checkSlot(r.faceId, FACE_RULES, 'faceId', def.faceId);
  if (!faceId.ok) return faceId;
  const eyeStyle = checkSlot(r.eyeStyle, EYE_RULES, 'eyeStyle', def.eyeStyle);
  if (!eyeStyle.ok) return eyeStyle;
  const hairStyle = checkSlot(r.hairStyle, HAIR_RULES, 'hairStyle', def.hairStyle);
  if (!hairStyle.ok) return hairStyle;
  const idleStyle = checkSlot(r.idleStyle, IDLE_RULES, 'idleStyle', def.idleStyle);
  if (!idleStyle.ok) return idleStyle;
  const defaultEmote = checkSlot(r.defaultEmote, EMOTE_RULES, 'defaultEmote', def.defaultEmote);
  if (!defaultEmote.ok) return defaultEmote;

  const colorsRaw = (r.colors && typeof r.colors === 'object' ? r.colors : {}) as Record<string, unknown>;
  const checkColor = (key: keyof PlayerCustomizationColors): { ok: true; value: string } | { ok: false; reason: string; field: string } => {
    const val = colorsRaw[key] ?? def.colors[key];
    if (!isValidHexColor(val)) {
      return { ok: false, reason: `Invalid hex color for ${key}.`, field: `colors.${key}` };
    }
    return { ok: true, value: val.trim().toLowerCase() };
  };

  const skinTone = checkColor('skinTone');
  if (!skinTone.ok) return skinTone;
  const hairColor = checkColor('hairColor');
  if (!hairColor.ok) return hairColor;
  const eyeColor = checkColor('eyeColor');
  if (!eyeColor.ok) return eyeColor;
  const primaryColor = checkColor('primaryColor');
  if (!primaryColor.ok) return primaryColor;
  const secondaryColor = checkColor('secondaryColor');
  if (!secondaryColor.ok) return secondaryColor;
  const accentColor = checkColor('accentColor');
  if (!accentColor.ok) return accentColor;

  const outfitRaw = (r.outfit && typeof r.outfit === 'object' ? r.outfit : {}) as Record<string, unknown>;
  const top = checkSlot(outfitRaw.top, TOP_RULES, 'outfit.top', def.outfit.top);
  if (!top.ok) return top;
  const bottom = checkSlot(outfitRaw.bottom, BOTTOM_RULES, 'outfit.bottom', def.outfit.bottom);
  if (!bottom.ok) return bottom;
  const footwear = checkSlot(outfitRaw.footwear, FOOTWEAR_RULES, 'outfit.footwear', def.outfit.footwear);
  if (!footwear.ok) return footwear;
  const gloves = checkSlot(outfitRaw.gloves, GLOVES_RULES, 'outfit.gloves', def.outfit.gloves);
  if (!gloves.ok) return gloves;
  const headwear = checkSlot(outfitRaw.headwear, HEADWEAR_RULES, 'outfit.headwear', def.outfit.headwear);
  if (!headwear.ok) return headwear;
  const facewear = checkSlot(outfitRaw.facewear, FACEWEAR_RULES, 'outfit.facewear', def.outfit.facewear);
  if (!facewear.ok) return facewear;
  const neckwear = checkSlot(outfitRaw.neckwear, NECKWEAR_RULES, 'outfit.neckwear', def.outfit.neckwear);
  if (!neckwear.ok) return neckwear;
  const waist = checkSlot(outfitRaw.waist, WAIST_RULES, 'outfit.waist', def.outfit.waist);
  if (!waist.ok) return waist;
  const costume = checkSlot(outfitRaw.costume, COSTUME_RULES, 'outfit.costume', def.outfit.costume);
  if (!costume.ok) return costume;

  const accRaw = (r.accessories && typeof r.accessories === 'object' ? r.accessories : {}) as Record<string, unknown>;
  const back = checkSlot(accRaw.back, BACK_RULES, 'accessories.back', def.accessories.back);
  if (!back.ok) return back;
  const shoulder = checkSlot(accRaw.shoulder, SHOULDER_RULES, 'accessories.shoulder', def.accessories.shoulder);
  if (!shoulder.ok) return shoulder;
  const companion = checkSlot(accRaw.companion, COMPANION_RULES, 'accessories.companion', def.accessories.companion);
  if (!companion.ok) return companion;
  const aura = checkSlot(accRaw.aura, AURA_RULES, 'accessories.aura', def.accessories.aura);
  if (!aura.ok) return aura;
  const trail = checkSlot(accRaw.trail, TRAIL_RULES, 'accessories.trail', def.accessories.trail);
  if (!trail.ok) return trail;

  const profile: PlayerCustomizationProfile = {
    version: CUSTOMIZATION_PROFILE_VERSION,
    displayName: nameRes.value,
    modelPreset: modelPreset.id,
    skinId: skinId.id,
    faceId: faceId.id,
    eyeStyle: eyeStyle.id,
    hairStyle: hairStyle.id,
    colors: {
      skinTone: skinTone.value,
      hairColor: hairColor.value,
      eyeColor: eyeColor.value,
      primaryColor: primaryColor.value,
      secondaryColor: secondaryColor.value,
      accentColor: accentColor.value,
    },
    outfit: {
      top: top.id,
      bottom: bottom.id,
      footwear: footwear.id,
      gloves: gloves.id,
      headwear: headwear.id,
      facewear: facewear.id,
      neckwear: neckwear.id,
      waist: waist.id,
      costume: costume.id,
    },
    accessories: {
      back: back.id,
      shoulder: shoulder.id,
      companion: companion.id,
      aura: aura.id,
      trail: trail.id,
    },
    idleStyle: idleStyle.id,
    defaultEmote: defaultEmote.id,
    updatedAt: Date.now(),
  };

  const json = JSON.stringify(profile);
  if (json.length > MAX_CUSTOMIZATION_JSON_BYTES) {
    return { ok: false, reason: 'Encoded profile exceeds storage budget.', field: 'profile' };
  }
  return { ok: true, profile, json };
}

export function sanitizeStoredCustomizationJson(
  rawJson: string | null | undefined,
  fallbackDisplayName: string,
  role: 'player' | 'admin'
): { profile: PlayerCustomizationProfile; json: string } {
  if (rawJson && typeof rawJson === 'string' && rawJson.length <= MAX_CUSTOMIZATION_JSON_BYTES * 2) {
    try {
      const parsed = JSON.parse(rawJson);
      const checked = validateCustomizationSubmission(
        parsed,
        { level: 999, kills: 999, role: 'admin', seasonActive: true },
        fallbackDisplayName
      );
      if (checked.ok) {
        return { profile: checked.profile, json: checked.json };
      }
    } catch {
      // Fall through to safe default
    }
  }
  const fallback = createServerDefaultCustomization(fallbackDisplayName, role);
  return { profile: fallback, json: JSON.stringify(fallback) };
}

export function getCatalogSummary() {
  return {
    version: CUSTOMIZATION_PROFILE_VERSION,
    seasonActive: isWinterSeasonActive(),
    counts: {
      models: MODEL_PRESET_RULES.length,
      skins: SKIN_RULES.length,
      faces: FACE_RULES.length,
      eyes: EYE_RULES.length,
      hairStyles: HAIR_RULES.length,
      tops: TOP_RULES.length,
      bottoms: BOTTOM_RULES.length,
      footwear: FOOTWEAR_RULES.length,
      gloves: GLOVES_RULES.length,
      headwear: HEADWEAR_RULES.length,
      facewear: FACEWEAR_RULES.length,
      neckwear: NECKWEAR_RULES.length,
      waist: WAIST_RULES.length,
      costumes: COSTUME_RULES.length,
      backAccessories: BACK_RULES.length,
      shoulderAccessories: SHOULDER_RULES.length,
      companions: COMPANION_RULES.length,
      auras: AURA_RULES.length,
      trails: TRAIL_RULES.length,
      idleStyles: IDLE_RULES.length,
      emotes: EMOTE_RULES.length,
    },
  };
}
