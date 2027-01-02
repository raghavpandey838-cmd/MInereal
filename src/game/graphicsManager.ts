/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';

/**
 * Primary Phase 5 graphics quality presets.
 * Every control inside GraphicsConfig maps 1:1 to a real implemented Three.js renderer,
 * shadow, atmosphere, texture-filtering, or particle-system setting.
 */
export type GraphicsPresetId = 'low' | 'medium' | 'high' | 'ultra';

export type ShadowQualityLevel = 'off' | 'low' | 'medium' | 'high';
export type TextureFilteringMode = 'nearest' | 'mipmapped' | 'aniso_low' | 'aniso_high';
export type ParticleQualityLevel = 'minimal' | 'reduced' | 'normal' | 'full';

export interface GraphicsAdvancedOverrides {
  renderDistance?: number; // 2..6 chunks
  shadowQuality?: ShadowQualityLevel;
  ambientEffects?: boolean;
  particleQuality?: ParticleQualityLevel;
  fogEnabled?: boolean;
  textureFiltering?: TextureFilteringMode;
  resolutionScale?: number; // 0.65..2.0 (clamped by device DPR & software WebGL)
  weatherEffects?: boolean;
  cloudsEnabled?: boolean;
  bloomEnabled?: boolean;
}

export interface GraphicsConfig {
  preset: GraphicsPresetId;
  renderDistance: number;
  shadowQuality: ShadowQualityLevel;
  shadowsEnabled: boolean;
  shadowMapSize: 512 | 1024 | 2048;
  shadowFrustumSize: number; // Half-extent around player
  shadowRadius: number;
  shadowSoft: boolean;
  resolutionScale: number; // Effective DPR cap / resolution multiplier
  textureFiltering: TextureFilteringMode;
  anisotropy: number; // Clamped to GPU maxAnisotropy
  fogEnabled: boolean;
  fogDistanceScale: number; // Multiplier on FogExp2 density (lower = clearer/further)
  ambientEffects: boolean; // Biome tinting, lava embers, sparkle glints, dynamic torch boost
  particleQuality: ParticleQualityLevel;
  particleDensity: number; // 0..1 multiplier for weather & ambient particles
  weatherEffects: boolean; // Rain/snow/storm streaks & atmospheric darkening
  cloudsEnabled: boolean;
  cloudCount: number; // Active instanced voxel clouds (0..44)
  bloomEnabled: boolean;
  bloomStrength: number;
  exposure: number; // Balanced ACESFilmic exposure
  envIntensityScale: number; // Modulates scene.environmentIntensity
  emissiveScale: number; // Modulates solidMaterial emissive glow (lava/glowstone/lanterns)
  windSwayDefault: boolean;
}

export interface DeviceCapabilities {
  webglVersion: 0 | 1 | 2;
  isSoftwareGl: boolean;
  maxTextureSize: number;
  maxCubeMapTextureSize: number;
  maxAnisotropy: number;
  deviceMemoryGb: number | null; // null if API unavailable
  hardwareConcurrency: number | null; // null if API unavailable
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  isTouchDevice: boolean;
  detectionSucceeded: boolean;
}

export interface GraphicsRecommendation {
  preset: GraphicsPresetId;
  reason: string;
  capabilities: DeviceCapabilities;
}

export interface SavedGraphicsPreferences {
  version: 1;
  selectedPreset: GraphicsPresetId;
  overrides: GraphicsAdvancedOverrides;
  hasConfirmedPreJoin: boolean;
}

export const GRAPHICS_STORAGE_KEY = 'minereal_graphics_prefs_v1';

export const GRAPHICS_PRESET_ORDER: readonly GraphicsPresetId[] = ['low', 'medium', 'high', 'ultra'];

export const GRAPHICS_PRESET_META: Record<
  GraphicsPresetId,
  {
    label: string;
    shortDesc: string;
    detail: string;
    highlights: string[];
  }
> = {
  low: {
    label: 'LOW',
    shortDesc: 'Maximum smoothness for older phones & laptops',
    detail: 'Shadows off, lighter fog & particles, crisp pixel filtering, lower resolution scale.',
    highlights: ['No shadows', '2-chunk default view', 'Minimal particles', 'Fastest rendering'],
  },
  medium: {
    label: 'MEDIUM',
    shortDesc: 'Balanced visuals and smooth responsiveness',
    detail: 'Basic soft lighting, 512px shadows, mipmapped textures, reduced weather & ambient effects.',
    highlights: ['512px shadows', '3-chunk default view', 'Mipmapped atlas', 'Balanced atmosphere'],
  },
  high: {
    label: 'HIGH',
    shortDesc: 'Sharp lighting, biome atmosphere & crisp PBR',
    detail: '1024px PCF shadows, anisotropic filtering, full clouds, rain/snow streaks & biome tinting.',
    highlights: ['1024px shadows', '4-chunk default view', 'Anisotropic PBR', 'Biome atmosphere'],
  },
  ultra: {
    label: 'ULTRA',
    shortDesc: 'Full atmosphere, HDR glow & rich detail',
    detail: '2048px soft shadows, HDR emissive bloom, max safe anisotropy, full particles & clouds.',
    highlights: ['2048px soft shadows', '5-chunk default view', 'HDR emissive glow', 'Full ambient FX'],
  },
};

export const BASE_GRAPHICS_PRESETS: Record<GraphicsPresetId, GraphicsConfig> = {
  low: {
    preset: 'low',
    renderDistance: 2,
    shadowQuality: 'off',
    shadowsEnabled: false,
    shadowMapSize: 512,
    shadowFrustumSize: 20,
    shadowRadius: 1,
    shadowSoft: false,
    resolutionScale: 0.85,
    textureFiltering: 'nearest',
    anisotropy: 1,
    fogEnabled: true,
    fogDistanceScale: 1.22,
    ambientEffects: false,
    particleQuality: 'minimal',
    particleDensity: 0.3,
    weatherEffects: true,
    cloudsEnabled: true,
    cloudCount: 16,
    bloomEnabled: false,
    bloomStrength: 0,
    exposure: 0.88,
    envIntensityScale: 0.72,
    emissiveScale: 0.9,
    windSwayDefault: false,
  },
  medium: {
    preset: 'medium',
    renderDistance: 3,
    shadowQuality: 'low',
    shadowsEnabled: true,
    shadowMapSize: 512,
    shadowFrustumSize: 26,
    shadowRadius: 1.5,
    shadowSoft: false,
    resolutionScale: 1.0,
    textureFiltering: 'mipmapped',
    anisotropy: 1,
    fogEnabled: true,
    fogDistanceScale: 1.0,
    ambientEffects: true,
    particleQuality: 'reduced',
    particleDensity: 0.55,
    weatherEffects: true,
    cloudsEnabled: true,
    cloudCount: 28,
    bloomEnabled: false,
    bloomStrength: 0,
    exposure: 0.91,
    envIntensityScale: 0.88,
    emissiveScale: 1.0,
    windSwayDefault: false,
  },
  high: {
    preset: 'high',
    renderDistance: 4,
    shadowQuality: 'medium',
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowFrustumSize: 32,
    shadowRadius: 2,
    shadowSoft: false,
    resolutionScale: 1.35,
    textureFiltering: 'aniso_low',
    anisotropy: 4,
    fogEnabled: true,
    fogDistanceScale: 0.86,
    ambientEffects: true,
    particleQuality: 'normal',
    particleDensity: 0.85,
    weatherEffects: true,
    cloudsEnabled: true,
    cloudCount: 38,
    bloomEnabled: false,
    bloomStrength: 0.12,
    exposure: 0.94,
    envIntensityScale: 1.0,
    emissiveScale: 1.08,
    windSwayDefault: true,
  },
  ultra: {
    preset: 'ultra',
    renderDistance: 5,
    shadowQuality: 'high',
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowFrustumSize: 40,
    shadowRadius: 2.5,
    shadowSoft: true,
    resolutionScale: 1.75,
    textureFiltering: 'aniso_high',
    anisotropy: 8,
    fogEnabled: true,
    fogDistanceScale: 0.74,
    ambientEffects: true,
    particleQuality: 'full',
    particleDensity: 1.0,
    weatherEffects: true,
    cloudsEnabled: true,
    cloudCount: 44,
    bloomEnabled: true,
    bloomStrength: 0.2,
    exposure: 0.96,
    envIntensityScale: 1.08,
    emissiveScale: 1.16,
    windSwayDefault: true,
  },
};

const VALID_PRESETS = new Set<string>(GRAPHICS_PRESET_ORDER);
const VALID_SHADOW_QUALITIES = new Set<string>(['off', 'low', 'medium', 'high']);
const VALID_TEXTURE_FILTERS = new Set<string>(['nearest', 'mipmapped', 'aniso_low', 'aniso_high']);
const VALID_PARTICLE_QUALITIES = new Set<string>(['minimal', 'reduced', 'normal', 'full']);

function clampNumber(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return val < min ? min : val > max ? max : val;
}

/**
 * Normalizes any preset string (including legacy 'cinematic' saved in older worlds)
 * into a supported Phase 5 GraphicsPresetId.
 */
export function normalizePresetId(input: unknown, fallback: GraphicsPresetId = 'medium'): GraphicsPresetId {
  if (typeof input !== 'string') return fallback;
  const lower = input.toLowerCase();
  if (lower === 'cinematic') return 'ultra';
  if (VALID_PRESETS.has(lower)) return lower as GraphicsPresetId;
  return fallback;
}

/**
 * Maps a GraphicsPresetId back to the GameSettings['graphicsPreset'] union.
 */
export function toLegacyPresetField(id: GraphicsPresetId): 'low' | 'medium' | 'high' | 'ultra' {
  return id;
}

/**
 * Safely probes browser and WebGL capabilities without exposing sensitive device identifiers,
 * never pretending to measure FPS, and never throwing when APIs or WebGL are unavailable.
 */
export function detectDeviceCapabilities(existingRenderer?: THREE.WebGLRenderer | null): DeviceCapabilities {
  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;

  const devicePixelRatio = isBrowser ? clampNumber(window.devicePixelRatio || 1, 0.5, 4, 1) : 1;
  const screenWidth = isBrowser ? Math.max(0, window.screen?.width || window.innerWidth || 0) : 0;
  const screenHeight = isBrowser ? Math.max(0, window.screen?.height || window.innerHeight || 0) : 0;
  const isTouchDevice = isBrowser
    ? 'ontouchstart' in window ||
      (nav?.maxTouchPoints ?? 0) > 0 ||
      Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
    : false;

  const deviceMemoryGb =
    nav && typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory) && nav.deviceMemory > 0
      ? nav.deviceMemory
      : null;

  const hardwareConcurrency =
    nav && typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency) && nav.hardwareConcurrency > 0
      ? nav.hardwareConcurrency
      : null;

  // Prefer inspecting an existing active renderer's context so we never spin up an extra WebGL context.
  if (existingRenderer) {
    try {
      const gl = existingRenderer.getContext();
      const isWebGL2 =
        typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      const rendererStr = getSafeRendererString(gl);
      const isSoftwareGl = isSoftwareRendererString(rendererStr);
      const maxTextureSize = safeGetParameter(gl, gl.MAX_TEXTURE_SIZE, 2048);
      const maxCubeMapTextureSize = safeGetParameter(gl, gl.MAX_CUBE_MAP_TEXTURE_SIZE, 512);
      const maxAnisotropy = Math.max(1, Math.min(16, existingRenderer.capabilities.getMaxAnisotropy() || 1));

      return {
        webglVersion: isWebGL2 ? 2 : 1,
        isSoftwareGl,
        maxTextureSize,
        maxCubeMapTextureSize,
        maxAnisotropy,
        deviceMemoryGb,
        hardwareConcurrency,
        screenWidth,
        screenHeight,
        devicePixelRatio,
        isTouchDevice,
        detectionSucceeded: true,
      };
    } catch {
      // Fall through to safe defaults
    }
  }

  if (!isBrowser) {
    return {
      webglVersion: 0,
      isSoftwareGl: true,
      maxTextureSize: 1024,
      maxCubeMapTextureSize: 256,
      maxAnisotropy: 1,
      deviceMemoryGb,
      hardwareConcurrency,
      screenWidth,
      screenHeight,
      devicePixelRatio,
      isTouchDevice,
      detectionSucceeded: false,
    };
  }

  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2');
    const gl1 = gl2 ? null : (canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
    gl = (gl2 || gl1) as WebGLRenderingContext | WebGL2RenderingContext | null;
    if (!gl) {
      return {
        webglVersion: 0,
        isSoftwareGl: true,
        maxTextureSize: 1024,
        maxCubeMapTextureSize: 256,
        maxAnisotropy: 1,
        deviceMemoryGb,
        hardwareConcurrency,
        screenWidth,
        screenHeight,
        devicePixelRatio,
        isTouchDevice,
        detectionSucceeded: false,
      };
    }

    const webglVersion: 1 | 2 = gl2 ? 2 : 1;
    const rendererStr = getSafeRendererString(gl);
    const isSoftwareGl = isSoftwareRendererString(rendererStr);
    const maxTextureSize = safeGetParameter(gl, gl.MAX_TEXTURE_SIZE, 2048);
    const maxCubeMapTextureSize = safeGetParameter(gl, gl.MAX_CUBE_MAP_TEXTURE_SIZE, 512);
    const anisoExt =
      gl.getExtension('EXT_texture_filter_anisotropic') ||
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic') ||
      gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
    const maxAnisotropy = anisoExt
      ? Math.max(1, Math.min(16, safeGetParameter(gl, anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT, 1)))
      : 1;

    return {
      webglVersion,
      isSoftwareGl,
      maxTextureSize,
      maxCubeMapTextureSize,
      maxAnisotropy,
      deviceMemoryGb,
      hardwareConcurrency,
      screenWidth,
      screenHeight,
      devicePixelRatio,
      isTouchDevice,
      detectionSucceeded: true,
    };
  } catch {
    return {
      webglVersion: 0,
      isSoftwareGl: true,
      maxTextureSize: 1024,
      maxCubeMapTextureSize: 256,
      maxAnisotropy: 1,
      deviceMemoryGb,
      hardwareConcurrency,
      screenWidth,
      screenHeight,
      devicePixelRatio,
      isTouchDevice,
      detectionSucceeded: false,
    };
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore cleanup error
    }
    canvas = null;
  }
}

function getSafeRendererString(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    return String(gl.getParameter(param) || '');
  } catch {
    return '';
  }
}

function isSoftwareRendererString(rendererStr: string): boolean {
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Subzero/i.test(rendererStr);
}

function safeGetParameter(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  pname: number,
  fallback: number
): number {
  try {
    const v = gl.getParameter(pname);
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Computes a conservative, hardware-aware GraphicsPresetId recommendation from device
 * capabilities only (never claims FPS measurements, never relies solely on user-agent).
 */
export function recommendGraphicsPreset(caps: DeviceCapabilities): GraphicsRecommendation {
  if (!caps.detectionSucceeded || caps.webglVersion === 0) {
    return {
      preset: 'medium',
      reason: 'Using balanced default because graphics hardware details are unavailable.',
      capabilities: caps,
    };
  }

  if (caps.isSoftwareGl) {
    return {
      preset: 'low',
      reason: 'Software rendering detected; LOW prioritizes responsive gameplay.',
      capabilities: caps,
    };
  }

  if (caps.webglVersion === 1 || caps.maxTextureSize < 4096) {
    return {
      preset: 'low',
      reason: 'Basic WebGL limits detected; LOW avoids exceeding GPU capacity.',
      capabilities: caps,
    };
  }

  // Score device capability signals (all optional APIs degrade gracefully).
  let score = 0;

  if (caps.maxTextureSize >= 16384) score += 2.5;
  else if (caps.maxTextureSize >= 8192) score += 2.0;
  else score += 1.0;

  if (caps.maxAnisotropy >= 16) score += 1.5;
  else if (caps.maxAnisotropy >= 8) score += 1.0;
  else if (caps.maxAnisotropy >= 4) score += 0.5;

  if (caps.deviceMemoryGb !== null) {
    if (caps.deviceMemoryGb >= 8) score += 2.0;
    else if (caps.deviceMemoryGb >= 6) score += 1.25;
    else if (caps.deviceMemoryGb >= 4) score += 0.75;
    else score -= 1.0;
  } else {
    // Neutral midpoint when browser omits deviceMemory (e.g. Safari/Firefox)
    score += 0.75;
  }

  if (caps.hardwareConcurrency !== null) {
    if (caps.hardwareConcurrency >= 8) score += 1.5;
    else if (caps.hardwareConcurrency >= 4) score += 0.75;
    else score -= 0.75;
  } else {
    score += 0.5;
  }

  if (caps.isTouchDevice) {
    // Mobile/tablet thermal & fill-rate conservatism
    score -= 1.5;
  }

  const totalPixels = caps.screenWidth * caps.screenHeight * caps.devicePixelRatio * caps.devicePixelRatio;
  if (totalPixels > 5_000_000 && caps.isTouchDevice) {
    score -= 0.5;
  }

  if (score >= 6.75 && caps.maxTextureSize >= 8192 && caps.maxCubeMapTextureSize >= 2048 && !caps.isTouchDevice) {
    return {
      preset: 'ultra',
      reason: 'High WebGL2 limits, anisotropic filtering, and system capacity detected.',
      capabilities: caps,
    };
  }
  if (score >= 4.75) {
    return {
      preset: 'high',
      reason: caps.isTouchDevice
        ? 'Capable mobile WebGL2 hardware detected with thermal headroom for HIGH.'
        : 'Strong WebGL2 capabilities detected for sharp lighting and biome atmosphere.',
      capabilities: caps,
    };
  }
  if (score >= 2.5) {
    return {
      preset: 'medium',
      reason: 'Balanced WebGL2 capabilities detected for smooth gameplay and shadows.',
      capabilities: caps,
    };
  }
  return {
    preset: 'low',
    reason: 'Conservative LOW preset selected to match detected hardware headroom.',
    capabilities: caps,
  };
}

/**
 * Sanitizes any untrusted/persisted overrides object so corrupted localStorage values
 * can never break the renderer or exceed supported ranges.
 */
export function sanitizeOverrides(raw: unknown): GraphicsAdvancedOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: GraphicsAdvancedOverrides = {};

  if (typeof obj.renderDistance === 'number' && Number.isFinite(obj.renderDistance)) {
    out.renderDistance = Math.round(clampNumber(obj.renderDistance, 2, 6, 3));
  }
  if (typeof obj.shadowQuality === 'string' && VALID_SHADOW_QUALITIES.has(obj.shadowQuality)) {
    out.shadowQuality = obj.shadowQuality as ShadowQualityLevel;
  }
  if (typeof obj.ambientEffects === 'boolean') {
    out.ambientEffects = obj.ambientEffects;
  }
  if (typeof obj.particleQuality === 'string' && VALID_PARTICLE_QUALITIES.has(obj.particleQuality)) {
    out.particleQuality = obj.particleQuality as ParticleQualityLevel;
  }
  if (typeof obj.fogEnabled === 'boolean') {
    out.fogEnabled = obj.fogEnabled;
  }
  if (typeof obj.textureFiltering === 'string' && VALID_TEXTURE_FILTERS.has(obj.textureFiltering)) {
    out.textureFiltering = obj.textureFiltering as TextureFilteringMode;
  }
  if (typeof obj.resolutionScale === 'number' && Number.isFinite(obj.resolutionScale)) {
    out.resolutionScale = Math.round(clampNumber(obj.resolutionScale, 0.65, 2.0, 1.0) * 100) / 100;
  }
  if (typeof obj.weatherEffects === 'boolean') {
    out.weatherEffects = obj.weatherEffects;
  }
  if (typeof obj.cloudsEnabled === 'boolean') {
    out.cloudsEnabled = obj.cloudsEnabled;
  }
  if (typeof obj.bloomEnabled === 'boolean') {
    out.bloomEnabled = obj.bloomEnabled;
  }

  return out;
}

/**
 * Resolves a complete, GPU-safe GraphicsConfig by combining the base preset,
 * manual user overrides, and hard hardware limits from DeviceCapabilities.
 */
export function resolveGraphicsConfig(
  presetInput: GraphicsPresetId,
  overridesInput?: GraphicsAdvancedOverrides,
  caps?: DeviceCapabilities | null
): GraphicsConfig {
  const preset = normalizePresetId(presetInput, 'medium');
  const base = BASE_GRAPHICS_PRESETS[preset];
  const ov = sanitizeOverrides(overridesInput);
  const cfg: GraphicsConfig = { ...base };

  if (ov.renderDistance !== undefined) cfg.renderDistance = ov.renderDistance;
  if (ov.shadowQuality !== undefined) {
    cfg.shadowQuality = ov.shadowQuality;
    if (ov.shadowQuality === 'off') {
      cfg.shadowsEnabled = false;
      cfg.shadowMapSize = 512;
      cfg.shadowSoft = false;
      cfg.shadowRadius = 1;
    } else if (ov.shadowQuality === 'low') {
      cfg.shadowsEnabled = true;
      cfg.shadowMapSize = 512;
      cfg.shadowFrustumSize = 26;
      cfg.shadowSoft = false;
      cfg.shadowRadius = 1.5;
    } else if (ov.shadowQuality === 'medium') {
      cfg.shadowsEnabled = true;
      cfg.shadowMapSize = 1024;
      cfg.shadowFrustumSize = 32;
      cfg.shadowSoft = false;
      cfg.shadowRadius = 2;
    } else {
      cfg.shadowsEnabled = true;
      cfg.shadowMapSize = 2048;
      cfg.shadowFrustumSize = 40;
      cfg.shadowSoft = true;
      cfg.shadowRadius = 2.5;
    }
  }
  if (ov.ambientEffects !== undefined) cfg.ambientEffects = ov.ambientEffects;
  if (ov.particleQuality !== undefined) {
    cfg.particleQuality = ov.particleQuality;
    cfg.particleDensity =
      ov.particleQuality === 'minimal'
        ? 0.3
        : ov.particleQuality === 'reduced'
        ? 0.55
        : ov.particleQuality === 'normal'
        ? 0.85
        : 1.0;
  }
  if (ov.fogEnabled !== undefined) cfg.fogEnabled = ov.fogEnabled;
  if (ov.textureFiltering !== undefined) {
    cfg.textureFiltering = ov.textureFiltering;
    cfg.anisotropy =
      ov.textureFiltering === 'aniso_high'
        ? 8
        : ov.textureFiltering === 'aniso_low'
        ? 4
        : 1;
  }
  if (ov.resolutionScale !== undefined) {
    cfg.resolutionScale = ov.resolutionScale;
  }
  if (ov.weatherEffects !== undefined) cfg.weatherEffects = ov.weatherEffects;
  if (ov.cloudsEnabled !== undefined) {
    cfg.cloudsEnabled = ov.cloudsEnabled;
    if (!ov.cloudsEnabled) cfg.cloudCount = 0;
  }
  if (ov.bloomEnabled !== undefined) {
    cfg.bloomEnabled = ov.bloomEnabled;
    cfg.bloomStrength = ov.bloomEnabled ? Math.max(0.16, base.bloomStrength || 0.18) : 0;
  }

  // Clamp strictly against real GPU limits & software WebGL safety
  if (caps) {
    const maxSafeShadow =
      caps.maxTextureSize >= 4096 ? 2048 : caps.maxTextureSize >= 2048 ? 1024 : 512;
    if (cfg.shadowMapSize > maxSafeShadow) {
      cfg.shadowMapSize = maxSafeShadow as 512 | 1024 | 2048;
    }
    cfg.anisotropy = Math.max(1, Math.min(cfg.anisotropy, caps.maxAnisotropy || 1));

    const maxDprCap = caps.isSoftwareGl ? 1.0 : Math.min(2.0, Math.max(1.0, caps.devicePixelRatio));
    cfg.resolutionScale = clampNumber(cfg.resolutionScale, 0.65, maxDprCap, 1.0);

    if (caps.isSoftwareGl) {
      cfg.shadowsEnabled = false;
      cfg.shadowQuality = 'off';
      cfg.bloomEnabled = false;
      cfg.bloomStrength = 0;
      cfg.anisotropy = 1;
      cfg.resolutionScale = 1.0;
    }
  } else {
    cfg.anisotropy = Math.max(1, Math.min(cfg.anisotropy, 16));
    cfg.resolutionScale = clampNumber(cfg.resolutionScale, 0.65, 2.0, 1.0);
  }

  return cfg;
}

/**
 * Computes effective WebGL pixel ratio from the resolved GraphicsConfig and current window DPR.
 */
export function computeEffectivePixelRatio(cfg: GraphicsConfig, devicePixelRatio: number, isSoftwareGl: boolean): number {
  if (isSoftwareGl) return 1;
  const dpr = clampNumber(devicePixelRatio || 1, 0.5, 4, 1);
  // If user chose <= 1.0, treat as downscale ratio relative to 1.0 for guaranteed savings;
  // otherwise cap the display's DPR smoothly without supersampling beyond 2.0.
  if (cfg.resolutionScale <= 1.0) {
    return clampNumber(cfg.resolutionScale, 0.65, 1.0, 1.0);
  }
  return clampNumber(Math.min(dpr, cfg.resolutionScale), 0.65, 2.0, 1.0);
}

/**
 * Safely reads saved graphics preferences from localStorage (client-only, never sent over network).
 * Returns null if missing, corrupt, or unavailable.
 */
export function loadGraphicsPreferences(storage?: Pick<Storage, 'getItem'> | null): SavedGraphicsPreferences | null {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return null;
    const raw = store.getItem(GRAPHICS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const p = parsed as Record<string, unknown>;
    if (typeof p.selectedPreset !== 'string') return null;

    const selectedPreset = normalizePresetId(p.selectedPreset, 'medium');
    if (!VALID_PRESETS.has(p.selectedPreset.toLowerCase()) && p.selectedPreset.toLowerCase() !== 'cinematic') {
      return null;
    }

    return {
      version: 1,
      selectedPreset,
      overrides: sanitizeOverrides(p.overrides),
      hasConfirmedPreJoin: Boolean(p.hasConfirmedPreJoin),
    };
  } catch {
    return null;
  }
}

/**
 * Safely saves graphics preferences to localStorage (client-only, never sent over network).
 */
export function saveGraphicsPreferences(
  prefs: SavedGraphicsPreferences,
  storage?: Pick<Storage, 'setItem'> | null
): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return false;
    const sanitized: SavedGraphicsPreferences = {
      version: 1,
      selectedPreset: normalizePresetId(prefs.selectedPreset, 'medium'),
      overrides: sanitizeOverrides(prefs.overrides),
      hasConfirmedPreJoin: Boolean(prefs.hasConfirmedPreJoin),
    };
    store.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds fresh default preferences using the device recommendation.
 */
export function createRecommendedPreferences(
  caps: DeviceCapabilities,
  hasConfirmedPreJoin: boolean = false
): SavedGraphicsPreferences {
  const rec = recommendGraphicsPreset(caps);
  return {
    version: 1,
    selectedPreset: rec.preset,
    overrides: {},
    hasConfirmedPreJoin,
  };
}

/**
 * Applies texture filtering mode & GPU-clamped anisotropy across shared voxel world PBR maps
 * without recreating textures or leaking GPU memory.
 */
export function applyAtlasTextureFiltering(
  textures: THREE.Texture[],
  mode: TextureFilteringMode,
  anisotropy: number
): void {
  const targetMinFilter =
    mode === 'nearest' ? THREE.NearestFilter : THREE.NearestMipmapLinearFilter;
  const targetAniso = mode === 'nearest' || mode === 'mipmapped' ? 1 : Math.max(1, anisotropy);

  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i];
    if (!tex) continue;
    let changed = false;
    if (tex.minFilter !== targetMinFilter) {
      tex.minFilter = targetMinFilter;
      changed = true;
    }
    if (tex.anisotropy !== targetAniso) {
      tex.anisotropy = targetAniso;
      changed = true;
    }
    if (changed) {
      tex.needsUpdate = true;
    }
  }
}
