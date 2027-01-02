/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType, DecorRecord, DecorStateData, WATER_BUCKET_MAX_BLOCKS, WaterKind } from './types';
import { Chunk } from './chunk';
import { SimplexNoise } from './noise';
import { DEFAULT_WORLD_SEED, WorldGenerator } from './worldGen';
import {
  CHUNK_SIZE_X,
  CHUNK_SIZE_Z,
  CHUNK_HEIGHT,
  SEA_LEVEL,
  BLOCK_DEFS,
  isFarmlandBlock,
  isCropBlock,
  isMatureCrop,
  getNextCropStage,
  isCustomDecorRendered,
  isChunkShapedBlock,
  isDoorBlock,
  isTrapdoorBlock,
  isFenceBlock,
  isFenceGateBlock,
  isWallBlock,
  isBedBlock,
  isTableBlock,
  isChairBlock,
  isCabinetBlock,
  isSlabBlock,
  isStairBlock,
  isPaneBlock,
  isLanternBlock,
} from './constants';
import { TextureManager } from './textures';
import { DecorRenderer } from './decorRenderer';
import { applyAtlasTextureFiltering, TextureFilteringMode } from './graphicsManager';

function chunkHash(cx: number, cz: number): number {
  return (cx + 524288) * 1048576 + (cz + 524288);
}

function blockHash(x: number, y: number, z: number): number {
  return ((x + 524288) * 1048576 + (z + 524288)) * 128 + y;
}

export class VoxelWorld {
  public scene: THREE.Scene;
  public seed: number;
  public chunks: Map<string, Chunk> = new Map();
  public modifiedBlocks: Map<string, BlockType> = new Map();
  private chunkHashMap: Map<number, Chunk> = new Map();
  private modHashMap: Map<number, BlockType> = new Map();
  private modEntriesByChunk: Map<number, Map<number, BlockType>> = new Map();
  public onChunksGenerated?: (chunks: { cx: number; cz: number }[]) => void;
  public onChunkUnloaded?: (cx: number, cz: number) => void;

  public noise: SimplexNoise;
  public generator: WorldGenerator;
  public atlasTexture: THREE.Texture;
  public normalTexture: THREE.Texture;
  public roughnessTexture: THREE.Texture;
  public metalnessTexture: THREE.Texture;
  public emissiveTexture: THREE.Texture;
  public solidMaterial: THREE.MeshStandardMaterial;
  public waterMaterial: THREE.MeshStandardMaterial;
  public cutoutMaterial: THREE.MeshStandardMaterial;
  public glassMaterial: THREE.MeshStandardMaterial;
  public translucentMaterial: THREE.MeshStandardMaterial;
  public lavaMaterial: THREE.MeshStandardMaterial;
  public torchFlameMaterial: THREE.ShaderMaterial;
  public timeUniform = { value: 0 };
  public windUniform = { value: 0 };
  public emissiveScaleUniform = { value: 1.0 };
  public sunDirUniform = { value: new THREE.Vector3(0.35, 0.85, 0.25) };
  public skyReflectUniform = { value: new THREE.Color(0x6ba6eb) };
  private rayDir = new THREE.Vector3();
  private rayCur = new THREE.Vector3();
  private fluidQueue: { x: number; y: number; z: number; type: BlockType.WATER | BlockType.LAVA; spread: number }[] = [];
  private fluidHead = 0;
  private fluidQueuedKeys: Set<number> = new Set();
  private fluidAccum = 0;
  private fluidTickCount = 0;
  private waterMeta = new Map<string, { kind: WaterKind; sourceId?: string; ox?: number; oy?: number; oz?: number; remaining?: number }>();
  private waterSourceCounter = 1;
  private activeFarmland: Map<string, { x: number; y: number; z: number; drySeconds: number }> = new Map();
  private activeCrops: Map<string, { x: number; y: number; z: number; growthAccum: number }> = new Map();
  private farmAccum = 0;
  private lastStreamCx = 999999;
  private lastStreamCz = 999999;
  private lastStreamRadius = -1;
  private missingChunksCache: { cx: number; cz: number; distSq: number }[] = [];
  private hasPendingMissing = true;
  public decorMeta: Map<string, DecorRecord> = new Map();
  public decorRenderer: DecorRenderer;
  private disposed = false;

  constructor(scene: THREE.Scene, seed: number = DEFAULT_WORLD_SEED) {
    this.scene = scene;
    this.decorRenderer = new DecorRenderer(scene);
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.generator = new WorldGenerator(seed);
    TextureManager.retain();
    this.atlasTexture = TextureManager.getAtlasTexture();
    this.normalTexture = TextureManager.getNormalTexture();
    this.roughnessTexture = TextureManager.getRoughnessTexture();
    this.metalnessTexture = TextureManager.getMetalnessTexture();
    this.emissiveTexture = TextureManager.getEmissiveTexture();

    this.solidMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      normalMap: this.normalTexture,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.roughnessTexture,
      roughness: 1.0,
      metalnessMap: this.metalnessTexture,
      metalness: 1.0,
      emissive: 0xffffff,
      emissiveMap: this.emissiveTexture,
      emissiveIntensity: 1.05,
      vertexColors: true,
      envMapIntensity: 0.24,
    });

    this.solidMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.vertexShader =
        `varying vec3 vWorldPos;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 solidWp = modelMatrix * vec4(position, 1.0);
          vWorldPos = solidWp.xyz;`
        );

      shader.fragmentShader =
        `uniform float uTime;\nvarying vec3 vWorldPos;\n` +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float pulse = 0.88 + 0.16 * sin(uTime * 2.6 + vWorldPos.x * 1.1 + vWorldPos.z * 1.1);
          totalEmissiveRadiance *= pulse;`
        );
    };

    this.waterMaterial = new THREE.MeshStandardMaterial({
      color: 0x051a3d,
      roughness: 0.14,
      metalness: 0.10,
      envMapIntensity: 0.42,
      transparent: true,
      opacity: 0.88,
      side: THREE.FrontSide,
      depthWrite: false,
    });

    this.waterMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.uniforms.uSunDir = this.sunDirUniform;
      shader.uniforms.uSkyReflect = this.skyReflectUniform;

      shader.vertexShader =
        `uniform float uTime;\nvarying vec3 vWaterWorldPos;\nvarying vec3 vWaterBaseNormal;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 wpTmp = modelMatrix * vec4(position, 1.0);
          vWaterBaseNormal = normalize(mat3(modelMatrix) * normal);
          float w1 = sin(wpTmp.x * 1.35 + uTime * 2.15) * cos(wpTmp.z * 1.15 + uTime * 1.75);
          float w2 = sin((wpTmp.x - wpTmp.z) * 2.25 - uTime * 2.65);
          if (normal.y > 0.5) {
            transformed.y += w1 * 0.045 + w2 * 0.022;
          }
          vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader =
        `uniform float uTime;\nuniform vec3 uSunDir;\nuniform vec3 uSkyReflect;\nvarying vec3 vWaterWorldPos;\nvarying vec3 vWaterBaseNormal;\n` +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float c1 = sin(vWaterWorldPos.x * 2.6 + uTime * 2.3 + cos(vWaterWorldPos.z * 2.3 - uTime * 1.8));
            float c2 = cos(vWaterWorldPos.z * 3.1 - uTime * 2.1 + sin(vWaterWorldPos.x * 2.0 + uTime * 1.5));
            float caustic = smoothstep(0.52, 1.0, (c1 + c2) * 0.5 + 0.36);
            vec3 deepOcean = vec3(0.012, 0.075, 0.24);
            vec3 sunlitShallow = vec3(0.035, 0.22, 0.48);
            diffuseColor.rgb = mix(deepOcean, sunlitShallow, caustic * 0.46);`
          )
          .replace(
            '#include <dithering_fragment>',
            `vec3 viewDirW = normalize(cameraPosition - vWaterWorldPos);
            // Analytical multi-wave ripple normal for realistic shader-pack water sparkles
            float rx = cos(vWaterWorldPos.x * 3.4 + uTime * 2.7) * 0.09 + sin(vWaterWorldPos.z * 5.1 - uTime * 3.2) * 0.06;
            float rz = sin(vWaterWorldPos.z * 3.8 + uTime * 2.4) * 0.09 + cos(vWaterWorldPos.x * 4.7 + uTime * 2.9) * 0.06;
            vec3 waveNormal = normalize(vWaterBaseNormal + vec3(rx, 0.0, rz));
            float ndv = max(dot(viewDirW, waveNormal), 0.0);
            float fresnel = pow(1.0 - ndv, 3.5);
            vec3 reflDir = reflect(-viewDirW, waveNormal);
            float sunSpec = pow(max(dot(reflDir, normalize(uSunDir)), 0.0), 90.0) * max(uSunDir.y * 1.25, 0.14);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyReflect, fresnel * 0.48);
            gl_FragColor.rgb += vec3(1.0, 0.93, 0.78) * sunSpec * 0.75;
            gl_FragColor.a = clamp(0.78 + fresnel * 0.18 + sunSpec * 0.14, 0.78, 0.98);
            #include <dithering_fragment>`
          );
    };

    this.cutoutMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      normalMap: this.normalTexture,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: this.roughnessTexture,
      roughness: 0.9,
      metalness: 0.0,
      alphaTest: 0.5,
      transparent: false,
      side: THREE.DoubleSide,
      vertexColors: true,
      envMapIntensity: 0.12,
    });

    this.cutoutMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.uniforms.uWind = this.windUniform;
      shader.vertexShader =
        `attribute float aWindWeight;\nuniform float uTime;\nuniform float uWind;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          if (uWind > 0.5 && aWindWeight > 0.1) {
            vec4 cwp = modelMatrix * vec4(position, 1.0);
            float swayX = sin(uTime * 2.4 + cwp.x * 0.9 + cwp.z * 0.7) * 0.05 * aWindWeight;
            float swayZ = cos(uTime * 2.1 + cwp.z * 0.85 + cwp.x * 0.6) * 0.04 * aWindWeight;
            transformed.x += swayX;
            transformed.z += swayZ;
          }`
        );
    };

    // Dedicated glass / stained-glass / pane material with crisp translucency and subtle Fresnel edge sheen
    this.glassMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      normalMap: this.normalTexture,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: this.roughnessTexture,
      roughness: 1.0,
      metalness: 0.05,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      side: THREE.FrontSide,
      vertexColors: true,
      envMapIntensity: 0.42,
    });

    this.glassMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uSkyReflect = this.skyReflectUniform;
      shader.vertexShader =
        `varying vec3 vGlassWorldPos;\nvarying vec3 vGlassWorldNormal;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 gwp = modelMatrix * vec4(position, 1.0);
          vGlassWorldPos = gwp.xyz;
          vGlassWorldNormal = normalize(mat3(modelMatrix) * normal);`
        );
      shader.fragmentShader =
        `uniform vec3 uSkyReflect;\nvarying vec3 vGlassWorldPos;\nvarying vec3 vGlassWorldNormal;\n` +
        shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `vec3 gView = normalize(cameraPosition - vGlassWorldPos);
          float gNdv = max(dot(gView, normalize(vGlassWorldNormal)), 0.0);
          float gFresnel = pow(1.0 - gNdv, 3.0);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyReflect, gFresnel * 0.34);
          gl_FragColor.a = clamp(gl_FragColor.a + gFresnel * 0.22, 0.0, 0.98);
          #include <dithering_fragment>`
        );
    };

    // Dedicated translucent solid material for ice, slime, and honey blocks
    this.translucentMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      normalMap: this.normalTexture,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: this.roughnessTexture,
      roughness: 1.0,
      metalness: 0.02,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      side: THREE.FrontSide,
      vertexColors: true,
      envMapIntensity: 0.28,
    });

    // Dedicated animated procedural molten lava material (reuses uTime, glows above bloom threshold 1.02)
    this.lavaMaterial = new THREE.MeshStandardMaterial({
      color: 0x3b1206,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.FrontSide,
      envMapIntensity: 0.08,
    });

    this.lavaMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.uniforms.uEmissiveScale = this.emissiveScaleUniform;
      shader.vertexShader =
        `uniform float uTime;\nvarying vec3 vLavaWorldPos;\nvarying vec3 vLavaBaseNormal;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 lwpTmp = modelMatrix * vec4(position, 1.0);
          vLavaBaseNormal = normalize(mat3(modelMatrix) * normal);
          if (normal.y > 0.5) {
            float lBubble = sin(lwpTmp.x * 1.9 + uTime * 1.25) * cos(lwpTmp.z * 1.7 - uTime * 1.05);
            transformed.y += lBubble * 0.015;
          }
          vLavaWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader =
        `uniform float uTime;\nuniform float uEmissiveScale;\nvarying vec3 vLavaWorldPos;\nvarying vec3 vLavaBaseNormal;\n` +
        `float lavaHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }\n` +
        `float lavaNoise(vec2 p) {\n` +
        `  vec2 i = floor(p);\n` +
        `  vec2 f = fract(p);\n` +
        `  vec2 u = f * f * (3.0 - 2.0 * f);\n` +
        `  return mix(mix(lavaHash(i), lavaHash(i + vec2(1.0, 0.0)), u.x), mix(lavaHash(i + vec2(0.0, 1.0)), lavaHash(i + vec2(1.0, 1.0)), u.x), u.y);\n` +
        `}\n` +
        `float lavaFbm(vec2 p) {\n` +
        `  float v = 0.0;\n` +
        `  v += 0.55 * lavaNoise(p);\n` +
        `  v += 0.30 * lavaNoise(p * 2.13 + vec2(4.2, 1.7));\n` +
        `  v += 0.15 * lavaNoise(p * 4.21 - vec2(2.3, 3.8));\n` +
        `  return v;\n` +
        `}\n` +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            bool lavaIsSide = abs(vLavaBaseNormal.y) < 0.5;
            vec2 lUv;
            if (lavaIsSide) {
              float horiz = abs(vLavaBaseNormal.x) > 0.5 ? vLavaWorldPos.z : vLavaWorldPos.x;
              lUv = vec2(horiz, vLavaWorldPos.y + uTime * 0.34);
            } else {
              lUv = vLavaWorldPos.xz + vec2(uTime * 0.11, -uTime * 0.08);
            }
            float lWarp1 = lavaFbm(lUv * 1.15 + vec2(uTime * 0.09, uTime * 0.06));
            float lWarp2 = lavaFbm(lUv * 1.45 - vec2(uTime * 0.13, -uTime * 0.10) + vec2(lWarp1 * 1.25));
            float lRidge = abs(lWarp1 - lWarp2);
            float lHeat = 1.0 - smoothstep(0.03, 0.24, lRidge);
            float lCore = 1.0 - smoothstep(0.0, 0.075, lRidge);
            float lPulse = 0.90 + 0.14 * sin(uTime * 2.4 + lWarp2 * 6.0);
            vec3 lCrust = vec3(0.165, 0.043, 0.024);
            vec3 lMidCrust = vec3(0.35, 0.078, 0.024);
            vec3 lOrange = vec3(0.85, 0.28, 0.059);
            vec3 lGold = vec3(1.0, 0.745, 0.231);
            vec3 lWhiteHot = vec3(1.0, 0.941, 0.659);
            vec3 lCol = mix(lCrust, lMidCrust, smoothstep(0.28, 0.65, lWarp2));
            lCol = mix(lCol, lOrange, lHeat);
            lCol = mix(lCol, lGold, lCore * 0.9);
            lCol = mix(lCol, lWhiteHot, pow(lCore, 2.2) * 0.75);
            diffuseColor.rgb = lCol * 0.45;`
          )
          .replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            totalEmissiveRadiance = lCol * (0.55 + lHeat * 0.85 + lCore * 0.55) * lPulse * uEmissiveScale;`
          );
    };

    // Dedicated animated procedural torch flame shader (zero extra PointLights, smooth alpha teardrop)
    this.torchFlameMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.timeUniform,
      },
      vertexShader: `
        attribute float aFlamePhase;
        uniform float uTime;
        varying vec2 vUv;
        varying float vPhase;
        void main() {
          vUv = uv;
          vPhase = aFlamePhase;
          vec3 p = position;
          float tip = smoothstep(0.1, 1.0, uv.y);
          float sway = sin(uTime * 7.2 + aFlamePhase * 6.2831) * 0.018 * tip;
          float swayZ = cos(uTime * 5.9 + aFlamePhase * 4.7123) * 0.014 * tip;
          float stretch = 1.0 + 0.09 * sin(uTime * 11.4 + aFlamePhase * 9.0) * tip;
          p.x += sway;
          p.z += swayZ;
          p.y += (stretch - 1.0) * 0.08 * tip;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        varying float vPhase;
        void main() {
          vec2 c = vec2(vUv.x - 0.5, vUv.y);
          float halfWidth = mix(0.28, 0.02, pow(clamp(c.y, 0.0, 1.0), 1.35)) * smoothstep(0.0, 0.16, c.y);
          float d = abs(c.x) / max(halfWidth, 0.001);
          float topFade = smoothstep(0.98, 0.72, c.y);
          float botFade = smoothstep(0.02, 0.15, c.y);
          float body = (1.0 - smoothstep(0.55, 1.0, d)) * topFade * botFade;
          if (body < 0.04) discard;
          float flicker = 0.90 + 0.12 * sin(uTime * 13.7 + vPhase * 12.0) * sin(uTime * 5.3 + vPhase * 3.1);
          float core = (1.0 - smoothstep(0.0, 0.52, d)) * (1.0 - smoothstep(0.18, 0.62, c.y)) * smoothstep(0.06, 0.22, c.y);
          vec3 outerCol = vec3(0.92, 0.345, 0.047);
          vec3 midCol = vec3(1.0, 0.62, 0.08);
          vec3 coreCol = vec3(1.18, 1.12, 0.80);
          vec3 col = mix(outerCol, midCol, smoothstep(0.18, 0.75, 1.0 - c.y * 0.6));
          col = mix(col, coreCol, core);
          gl_FragColor = vec4(col * flicker, clamp(body * 0.96, 0.0, 1.0));
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }

  public setUnderwaterCulling(isUnderwater: boolean) {
    const targetSide = isUnderwater ? THREE.DoubleSide : THREE.FrontSide;
    if (this.waterMaterial.side !== targetSide) {
      this.waterMaterial.side = targetSide;
    }
  }

  public updateShaders(
    elapsedSec: number,
    sunDir?: THREE.Vector3,
    skyHorizonColor?: THREE.Color,
    windSway: boolean = false
  ) {
    this.timeUniform.value = elapsedSec;
    this.windUniform.value = windSway ? 1.0 : 0.0;
    if (sunDir) this.sunDirUniform.value.copy(sunDir);
    if (skyHorizonColor) this.skyReflectUniform.value.copy(skyHorizonColor);
  }

  /**
   * Live-updates PBR atlas filtering & anisotropy across all 5 shared maps
   * without recreating textures or leaking GPU memory.
   */
  public applyGraphicsFiltering(mode: TextureFilteringMode, anisotropy: number) {
    applyAtlasTextureFiltering(
      [
        this.atlasTexture,
        this.normalTexture,
        this.roughnessTexture,
        this.metalnessTexture,
        this.emissiveTexture,
      ],
      mode,
      anisotropy
    );
  }

  /**
   * Modulates emissive intensity across glowing blocks and molten lava based on
   * day/night darkness and the active graphics preset without exceeding tone-mapping balance.
   */
  public updateAtmosphereEmissive(nightFactor: number, emissiveScale: number) {
    const safeNight = Number.isFinite(nightFactor) ? Math.max(0, Math.min(1, nightFactor)) : 0;
    const safeScale = Number.isFinite(emissiveScale) ? Math.max(0.5, Math.min(1.6, emissiveScale)) : 1.0;
    const boost = 0.92 + safeNight * 0.42;
    this.solidMaterial.emissiveIntensity = safeScale * boost;
    this.emissiveScaleUniform.value = safeScale * (0.94 + safeNight * 0.28);
  }

  public setSeed(seed: number) {
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.generator.setSeed(seed);
  }

  public chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public blockKey(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  public clearWorldData() {
    this.chunks.forEach((c) => c.dispose());
    this.chunks.clear();
    this.chunkHashMap.clear();
    this.modifiedBlocks.clear();
    this.modHashMap.clear();
    this.modEntriesByChunk.clear();
    this.activeFarmland.clear();
    this.activeCrops.clear();
    this.farmAccum = 0;
    this.resetFluidSimulation();
    this.lastStreamCx = 999999;
    this.lastStreamCz = 999999;
    this.lastStreamRadius = -1;
    this.missingChunksCache.length = 0;
    this.hasPendingMissing = true;
    this.decorMeta.clear();
    this.decorRenderer.clear();
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearWorldData();
    this.decorRenderer.dispose();
    this.solidMaterial.dispose();
    this.waterMaterial.dispose();
    this.cutoutMaterial.dispose();
    this.glassMaterial.dispose();
    this.translucentMaterial.dispose();
    this.lavaMaterial.dispose();
    this.torchFlameMaterial.dispose();
    this.onChunksGenerated = undefined;
    this.onChunkUnloaded = undefined;
    TextureManager.release();
  }

  public getDecorMeta(x: number, y: number, z: number): DecorRecord | undefined {
    return this.decorMeta.get(`${x},${y},${z}`);
  }

  public setDecorMeta(x: number, y: number, z: number, meta: DecorStateData | null | undefined, syncVisual: boolean = true) {
    const k = `${x},${y},${z}`;
    const b = this.getBlock(x, y, z);
    if (!meta || b === BlockType.AIR) {
      this.decorMeta.delete(k);
      if (syncVisual) {
        this.decorRenderer.removeBlock(x, y, z);
      }
      return;
    }
    const rec: DecorRecord = { x, y, z, ...meta };
    this.decorMeta.set(k, rec);
    if (syncVisual) {
      if (isCustomDecorRendered(b)) {
        this.decorRenderer.syncBlock(x, y, z, b, rec);
      } else if (isChunkShapedBlock(b)) {
        const cx = Math.floor(x / CHUNK_SIZE_X);
        const cz = Math.floor(z / CHUNK_SIZE_Z);
        const chunk = this.chunkHashMap.get(chunkHash(cx, cz));
        if (chunk) chunk.isDirty = true;
      }
    }
  }

  public deleteDecorMeta(x: number, y: number, z: number) {
    this.decorMeta.delete(`${x},${y},${z}`);
    this.decorRenderer.removeBlock(x, y, z);
  }

  public importDecorRecords(records: DecorRecord[]) {
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) continue;
      const k = `${r.x},${r.y},${r.z}`;
      this.decorMeta.set(k, r);
      const b = this.getBlock(r.x, r.y, r.z);
      if (isCustomDecorRendered(b)) {
        this.decorRenderer.syncBlock(r.x, r.y, r.z, b, r);
      } else if (isChunkShapedBlock(b)) {
        const cx = Math.floor(r.x / CHUNK_SIZE_X);
        const cz = Math.floor(r.z / CHUNK_SIZE_Z);
        const chunk = this.chunkHashMap.get(chunkHash(cx, cz));
        if (chunk) chunk.isDirty = true;
      }
    }
  }

  public updateDecor(dt: number, cameraPos: THREE.Vector3, timeSec: number) {
    this.decorRenderer.update(dt, cameraPos, timeSec);
  }

  public importModifiedBlocks(entries: [string, BlockType][]) {
    this.modifiedBlocks.clear();
    this.modHashMap.clear();
    this.modEntriesByChunk.clear();
    this.activeFarmland.clear();
    this.activeCrops.clear();
    this.decorRenderer.clear();
    for (let i = 0; i < entries.length; i++) {
      const [k, v] = entries[i];
      this.modifiedBlocks.set(k, v);
      const parts = k.split(',');
      if (parts.length === 3) {
        const bx = Number(parts[0]);
        const by = Number(parts[1]);
        const bz = Number(parts[2]);
        if (by >= 0 && by < CHUNK_HEIGHT) {
          this.modHashMap.set(blockHash(bx, by, bz), v);
          this.addChunkModEntry(bx, by, bz, v);
          if (isFarmlandBlock(v)) {
            this.activeFarmland.set(k, { x: bx, y: by, z: bz, drySeconds: 0 });
          } else if (isCropBlock(v)) {
            this.activeCrops.set(k, { x: bx, y: by, z: bz, growthAccum: 0 });
          } else if (isCustomDecorRendered(v)) {
            this.decorRenderer.syncBlock(bx, by, bz, v, this.decorMeta.get(k));
          }
        }
      }
    }
  }

  private addChunkModEntry(x: number, y: number, z: number, type: BlockType) {
    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const cHash = chunkHash(cx, cz);
    const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
    const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
    let map = this.modEntriesByChunk.get(cHash);
    if (!map) {
      map = new Map<number, BlockType>();
      this.modEntriesByChunk.set(cHash, map);
    }
    const packed = lx | (lz << 4) | (y << 8);
    map.set(packed, type);
  }

  public getBlock(x: number, y: number, z: number): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR;

    if (this.modHashMap.size > 0) {
      const mod = this.modHashMap.get(blockHash(x, y, z));
      if (mod !== undefined) return mod;
    }

    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const chunk = this.chunkHashMap.get(chunkHash(cx, cz));
    if (!chunk) return BlockType.AIR;

    const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
    const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
    return chunk.blocks[lx + lz * 16 + y * 256] as BlockType;
  }

  public resetFluidSimulation() {
    this.fluidQueue.length = 0;
    this.fluidHead = 0;
    this.fluidQueuedKeys.clear();
    this.fluidAccum = 0;
  }

  private enqueueFluidCell(
    x: number,
    y: number,
    z: number,
    type: BlockType.WATER | BlockType.LAVA,
    spread: number
  ) {
    if (y <= 0 || y >= CHUNK_HEIGHT) return;
    const key = blockHash(x, y, z);
    if (this.fluidQueuedKeys.has(key)) return;
    if (this.fluidQueue.length - this.fluidHead >= 1600) return;
    this.fluidQueuedKeys.add(key);
    this.fluidQueue.push({ x, y, z, type, spread });
  }

  private writeBlockOnly(x: number, y: number, z: number, type: BlockType) {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    if (y === 0 && type !== BlockType.BEDROCK) return;

    const k = `${x},${y},${z}`;
    this.modifiedBlocks.set(k, type);
    this.modHashMap.set(blockHash(x, y, z), type);
    this.addChunkModEntry(x, y, z, type);

    if (isFarmlandBlock(type)) {
      if (!this.activeFarmland.has(k)) {
        this.activeFarmland.set(k, { x, y, z, drySeconds: 0 });
      }
    } else {
      this.activeFarmland.delete(k);
    }
    if (isCropBlock(type)) {
      if (!this.activeCrops.has(k)) {
        this.activeCrops.set(k, { x, y, z, growthAccum: 0 });
      }
    } else {
      this.activeCrops.delete(k);
    }
    if (type === BlockType.AIR || (!isCustomDecorRendered(type) && !isChunkShapedBlock(type))) {
      this.decorMeta.delete(k);
      this.decorRenderer.removeBlock(x, y, z);
    } else if (isCustomDecorRendered(type)) {
      this.decorRenderer.syncBlock(x, y, z, type, this.decorMeta.get(k));
    } else {
      this.decorRenderer.removeBlock(x, y, z);
    }

    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const chunk = this.chunkHashMap.get(chunkHash(cx, cz));
    if (chunk) {
      const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
      const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
      chunk.setBlock(lx, y, lz, type);

      if (lx === 0) {
        const n = this.chunkHashMap.get(chunkHash(cx - 1, cz));
        if (n) n.isDirty = true;
      } else if (lx === CHUNK_SIZE_X - 1) {
        const n = this.chunkHashMap.get(chunkHash(cx + 1, cz));
        if (n) n.isDirty = true;
      }
      if (lz === 0) {
        const n = this.chunkHashMap.get(chunkHash(cx, cz - 1));
        if (n) n.isDirty = true;
      } else if (lz === CHUNK_SIZE_Z - 1) {
        const n = this.chunkHashMap.get(chunkHash(cx, cz + 1));
        if (n) n.isDirty = true;
      }
    }
  }

  private canWaterCellSpread(x: number, y: number, z: number): boolean {
    const meta = this.waterMeta.get(`${x},${y},${z}`);
    if (!meta || meta.kind === 'natural') return true;
    if (meta.kind === 'static') return false;
    const ox = meta.ox ?? x;
    const oy = meta.oy ?? y;
    const oz = meta.oz ?? z;
    const origin = this.waterMeta.get(`${ox},${oy},${oz}`);
    if (!origin || origin.kind !== 'bucket' || origin.sourceId !== meta.sourceId) return false;
    return (origin.remaining ?? 0) > 0;
  }

  public setBlock(
    x: number,
    y: number,
    z: number,
    type: BlockType,
    options?: { waterKind?: WaterKind }
  ) {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    const existing = this.getBlock(x, y, z);
    this.writeBlockOnly(x, y, z, type);

    const k = `${x},${y},${z}`;
    if (type === BlockType.WATER) {
      // Normal water block placement defaults to 'static' (1 block, no spread).
      // Water bucket passes waterKind: 'bucket' (49-block finite spread).
      // Natural terrain water is untagged (infinite spread).
      const waterKind: WaterKind = options?.waterKind ?? 'static';
      if (waterKind === 'static') {
        this.waterMeta.set(k, { kind: 'static' });
      } else if (waterKind === 'bucket') {
        const sourceId = `wb_local_${this.waterSourceCounter++}`;
        const remaining = Math.max(0, existing === BlockType.WATER ? WATER_BUCKET_MAX_BLOCKS : WATER_BUCKET_MAX_BLOCKS - 1);
        this.waterMeta.set(k, { kind: 'bucket', sourceId, ox: x, oy: y, oz: z, remaining });
        if (remaining > 0) {
          this.enqueueFluidCell(x, y, z, type, 0);
        }
      } else {
        this.waterMeta.delete(k);
        this.enqueueFluidCell(x, y, z, type, 0);
      }
    } else {
      this.waterMeta.delete(k);
      if (type === BlockType.LAVA) {
        this.enqueueFluidCell(x, y, z, type, 0);
      }
    }

    const dirs: readonly [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (let i = 0; i < 6; i++) {
      const nx = x + dirs[i][0];
      const ny = y + dirs[i][1];
      const nz = z + dirs[i][2];
      const nb = this.getBlock(nx, ny, nz);
      if (nb === BlockType.LAVA || (nb === BlockType.WATER && this.canWaterCellSpread(nx, ny, nz))) {
        this.enqueueFluidCell(nx, ny, nz, nb, 0);
      }
    }
  }

  /**
   * Applies authoritative server block deltas locally without triggering fluid simulation or outbound network echoes.
   */
  public applyNetworkBlocks(
    changes: { x: number; y: number; z: number; type: BlockType; meta?: DecorStateData | null }[],
    rebuildNow: boolean = true
  ) {
    if (!changes || changes.length === 0) return;
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i];
      if (c.meta !== undefined) {
        if (c.meta && c.type !== BlockType.AIR) {
          this.decorMeta.set(`${c.x},${c.y},${c.z}`, { x: c.x, y: c.y, z: c.z, ...c.meta });
        } else {
          this.decorMeta.delete(`${c.x},${c.y},${c.z}`);
        }
      }
      this.writeBlockOnly(c.x, c.y, c.z, c.type);
    }
    if (rebuildNow) {
      this.rebuildDirtyChunks(18, 12);
    }
  }

  public getLoadedChunkCoords(): { cx: number; cz: number }[] {
    const out: { cx: number; cz: number }[] = [];
    this.chunks.forEach((chunk) => {
      out.push({ cx: chunk.cx, cz: chunk.cz });
    });
    return out;
  }

  /**
   * Cellular-automata fluid flow with O(1) ring-head dequeuing and bounded budget.
   */
  public stepFluids(
    dt: number,
    playerPos: THREE.Vector3,
    onLiquidReaction?: (x: number, y: number, z: number, resultBlock: BlockType) => void,
    onFluidBatch?: (changes: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[]) => void
  ): boolean {
    const pending = this.fluidQueue.length - this.fluidHead;
    if (pending <= 0) return false;
    this.fluidAccum += dt;
    if (this.fluidAccum < 0.14) return false;
    this.fluidAccum = 0;
    this.fluidTickCount++;

    const budget = Math.min(24, pending);
    let anyChanged = false;
    const fluidChanges: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[] = [];
    const horizDirs: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (let i = 0; i < budget; i++) {
      const cell = this.fluidQueue[this.fluidHead++];
      const key = blockHash(cell.x, cell.y, cell.z);
      this.fluidQueuedKeys.delete(key);

      if (Math.abs(cell.x - playerPos.x) > 40 || Math.abs(cell.z - playerPos.z) > 40) {
        continue;
      }

      const cur = this.getBlock(cell.x, cell.y, cell.z);
      if (cur !== cell.type) continue;

      if (cell.type === BlockType.LAVA && this.fluidTickCount % 3 !== 0) {
        this.enqueueFluidCell(cell.x, cell.y, cell.z, cell.type, cell.spread);
        continue;
      }

      const waterMeta = cell.type === BlockType.WATER ? this.waterMeta.get(`${cell.x},${cell.y},${cell.z}`) : undefined;
      if (cell.type === BlockType.WATER) {
        if (waterMeta?.kind === 'static') continue;
        if (waterMeta?.kind === 'bucket') {
          const origin = this.waterMeta.get(`${waterMeta.ox ?? cell.x},${waterMeta.oy ?? cell.y},${waterMeta.oz ?? cell.z}`);
          if (!origin || origin.kind !== 'bucket' || origin.sourceId !== waterMeta.sourceId || (origin.remaining ?? 0) <= 0) {
            continue;
          }
        }
      }

      const spreadWaterCell = (nx: number, ny: number, nz: number, oldBlock: BlockType, nextSpread: number): boolean => {
        if (waterMeta?.kind === 'bucket') {
          const ox = waterMeta.ox ?? cell.x;
          const oy = waterMeta.oy ?? cell.y;
          const oz = waterMeta.oz ?? cell.z;
          const origin = this.waterMeta.get(`${ox},${oy},${oz}`);
          if (!origin || origin.kind !== 'bucket' || origin.sourceId !== waterMeta.sourceId || (origin.remaining ?? 0) <= 0) {
            return false;
          }
          origin.remaining = Math.max(0, (origin.remaining ?? 0) - 1);
          this.writeBlockOnly(nx, ny, nz, BlockType.WATER);
          this.waterMeta.set(`${nx},${ny},${nz}`, { kind: 'bucket', sourceId: origin.sourceId, ox, oy, oz });
          fluidChanges.push({ x: nx, y: ny, z: nz, type: BlockType.WATER, oldType: oldBlock });
          if (origin.remaining > 0) {
            this.enqueueFluidCell(nx, ny, nz, BlockType.WATER, nextSpread);
          }
          return true;
        }
        this.writeBlockOnly(nx, ny, nz, BlockType.WATER);
        fluidChanges.push({ x: nx, y: ny, z: nz, type: BlockType.WATER, oldType: oldBlock });
        this.enqueueFluidCell(nx, ny, nz, BlockType.WATER, nextSpread);
        return true;
      };

      if (cell.y > 1) {
        const belowBlock = this.getBlock(cell.x, cell.y - 1, cell.z);
        if (belowBlock === BlockType.AIR || (cell.type === BlockType.WATER && isCropBlock(belowBlock))) {
          if (cell.type === BlockType.WATER) {
            if (spreadWaterCell(cell.x, cell.y - 1, cell.z, belowBlock, 0)) {
              anyChanged = true;
            }
          } else {
            this.writeBlockOnly(cell.x, cell.y - 1, cell.z, cell.type);
            fluidChanges.push({ x: cell.x, y: cell.y - 1, z: cell.z, type: cell.type, oldType: belowBlock });
            this.enqueueFluidCell(cell.x, cell.y - 1, cell.z, cell.type, 0);
            anyChanged = true;
          }
          continue;
        } else if (cell.type === BlockType.WATER && belowBlock === BlockType.LAVA) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, BlockType.OBSIDIAN);
          fluidChanges.push({ x: cell.x, y: cell.y - 1, z: cell.z, type: BlockType.OBSIDIAN, oldType: belowBlock });
          onLiquidReaction?.(cell.x, cell.y - 1, cell.z, BlockType.OBSIDIAN);
          anyChanged = true;
        } else if (cell.type === BlockType.LAVA && belowBlock === BlockType.WATER) {
          this.waterMeta.delete(`${cell.x},${cell.y - 1},${cell.z}`);
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, BlockType.STONE);
          fluidChanges.push({ x: cell.x, y: cell.y - 1, z: cell.z, type: BlockType.STONE, oldType: belowBlock });
          onLiquidReaction?.(cell.x, cell.y - 1, cell.z, BlockType.STONE);
          anyChanged = true;
        }
      }

      const maxSpread =
        cell.type === BlockType.LAVA
          ? 3
          : waterMeta?.kind === 'bucket'
          ? WATER_BUCKET_MAX_BLOCKS
          : cell.y <= SEA_LEVEL
          ? 12
          : 7;
      if (cell.spread < maxSpread) {
        for (let d = 0; d < 4; d++) {
          const nx = cell.x + horizDirs[d][0];
          const nz = cell.z + horizDirs[d][1];
          const nb = this.getBlock(nx, cell.y, nz);
          if (nb === BlockType.AIR || (cell.type === BlockType.WATER && isCropBlock(nb))) {
            if (cell.type === BlockType.WATER) {
              if (spreadWaterCell(nx, cell.y, nz, nb, cell.spread + 1)) {
                anyChanged = true;
              }
            } else {
              this.writeBlockOnly(nx, cell.y, nz, cell.type);
              fluidChanges.push({ x: nx, y: cell.y, z: nz, type: cell.type, oldType: nb });
              this.enqueueFluidCell(nx, cell.y, nz, cell.type, cell.spread + 1);
              anyChanged = true;
            }
          } else if (
            (cell.type === BlockType.WATER && nb === BlockType.LAVA) ||
            (cell.type === BlockType.LAVA && nb === BlockType.WATER)
          ) {
            if (nb === BlockType.WATER) {
              this.waterMeta.delete(`${nx},${cell.y},${nz}`);
            }
            this.writeBlockOnly(nx, cell.y, nz, BlockType.COBBLESTONE);
            fluidChanges.push({ x: nx, y: cell.y, z: nz, type: BlockType.COBBLESTONE, oldType: nb });
            onLiquidReaction?.(nx, cell.y, nz, BlockType.COBBLESTONE);
            anyChanged = true;
          }
        }
      }
    }

    // Compact processed prefix cleanly without O(n) Array.shift per item
    if (this.fluidHead >= this.fluidQueue.length) {
      this.fluidQueue.length = 0;
      this.fluidHead = 0;
    } else if (this.fluidHead > 256) {
      this.fluidQueue.splice(0, this.fluidHead);
      this.fluidHead = 0;
    }

    if (anyChanged) {
      this.rebuildDirtyChunks(3, 5.0);
      if (fluidChanges.length > 0 && onFluidBatch) {
        onFluidBatch(fluidChanges);
      }
    }
    return anyChanged;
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

  public isFarmlandHydrated(x: number, y: number, z: number, weather: string = 'clear'): boolean {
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

  public onBlocksChangedForFarming(
    changes: { x: number; y: number; z: number; type: BlockType }[]
  ): { cropPops: { x: number; y: number; z: number; cropType: BlockType }[] } {
    const cropPops: { x: number; y: number; z: number; cropType: BlockType }[] = [];
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i];
      const def = BLOCK_DEFS[c.type];
      if (def?.isSolid && c.y > 1) {
        const below = this.getBlock(c.x, c.y - 1, c.z);
        if (isFarmlandBlock(below)) {
          this.writeBlockOnly(c.x, c.y - 1, c.z, BlockType.DIRT);
        }
      }
      if (!isFarmlandBlock(c.type) && c.y < CHUNK_HEIGHT - 1) {
        const above = this.getBlock(c.x, c.y + 1, c.z);
        if (isCropBlock(above)) {
          this.writeBlockOnly(c.x, c.y + 1, c.z, BlockType.AIR);
          cropPops.push({ x: c.x, y: c.y + 1, z: c.z, cropType: above });
        }
      }
    }
    if (cropPops.length > 0) {
      this.rebuildDirtyChunks(6, 5.0);
    }
    return { cropPops };
  }

  public stepFarming(
    dt: number,
    weather: string = 'clear'
  ): { changed: boolean; cropPops: { x: number; y: number; z: number; cropType: BlockType }[] } {
    if (this.activeFarmland.size === 0 && this.activeCrops.size === 0) {
      this.farmAccum = 0;
      return { changed: false, cropPops: [] };
    }
    this.farmAccum += dt;
    if (this.farmAccum < 1.0) {
      return { changed: false, cropPops: [] };
    }
    const stepDt = this.farmAccum;
    this.farmAccum = 0;

    let changed = false;
    const cropPops: { x: number; y: number; z: number; cropType: BlockType }[] = [];

    for (const [key, entry] of this.activeFarmland.entries()) {
      const cur = this.getBlock(entry.x, entry.y, entry.z);
      if (!isFarmlandBlock(cur)) {
        this.activeFarmland.delete(key);
        continue;
      }
      const above = this.getBlock(entry.x, entry.y + 1, entry.z);
      if (BLOCK_DEFS[above]?.isSolid) {
        this.writeBlockOnly(entry.x, entry.y, entry.z, BlockType.DIRT);
        changed = true;
        continue;
      }
      const hydrated = this.isFarmlandHydrated(entry.x, entry.y, entry.z, weather);
      if (hydrated) {
        entry.drySeconds = 0;
        if (cur !== BlockType.FARMLAND_WET) {
          this.writeBlockOnly(entry.x, entry.y, entry.z, BlockType.FARMLAND_WET);
          changed = true;
        }
      } else {
        if (cur !== BlockType.FARMLAND) {
          this.writeBlockOnly(entry.x, entry.y, entry.z, BlockType.FARMLAND);
          changed = true;
        }
        if (!isCropBlock(above)) {
          entry.drySeconds += stepDt;
          if (entry.drySeconds >= 40) {
            this.writeBlockOnly(entry.x, entry.y, entry.z, BlockType.DIRT);
            changed = true;
          }
        } else {
          entry.drySeconds = 0;
        }
      }
    }

    for (const [key, crop] of this.activeCrops.entries()) {
      const cur = this.getBlock(crop.x, crop.y, crop.z);
      if (!isCropBlock(cur)) {
        this.activeCrops.delete(key);
        continue;
      }
      const below = this.getBlock(crop.x, crop.y - 1, crop.z);
      if (!isFarmlandBlock(below)) {
        this.writeBlockOnly(crop.x, crop.y, crop.z, BlockType.AIR);
        cropPops.push({ x: crop.x, y: crop.y, z: crop.z, cropType: cur });
        changed = true;
        continue;
      }
      if (isMatureCrop(cur)) continue;
      const above = this.getBlock(crop.x, crop.y + 1, crop.z);
      if (below !== BlockType.FARMLAND_WET || BLOCK_DEFS[above]?.isSolid) {
        continue;
      }
      crop.growthAccum += stepDt;
      if (crop.growthAccum >= 10) {
        crop.growthAccum = 0;
        const nextStage = getNextCropStage(cur);
        if (nextStage !== null) {
          this.writeBlockOnly(crop.x, crop.y, crop.z, nextStage);
          changed = true;
        }
      }
    }

    if (changed) {
      this.rebuildDirtyChunks(6, 5.0);
    }
    return { changed, cropPops };
  }

  private sampleBiomeTint(wx: number, wz: number, isLeaf: boolean, out: [number, number, number]): void {
    const col = this.generator.getColumnInfo(wx, wz);
    const warm = col.temp < -1 ? 0 : col.temp > 1 ? 1 : col.temp * 0.5 + 0.5;
    const wet = col.moisture < -1 ? 0 : col.moisture > 1 ? 1 : col.moisture * 0.5 + 0.5;
    const dryFactor = (1.0 - wet) * warm;
    const lushFactor = wet * warm;
    const coldFactor = 1.0 - warm;
    if (isLeaf) {
      out[0] = 0.94 + dryFactor * 0.14 - coldFactor * 0.06 - lushFactor * 0.05;
      out[1] = 0.98 + lushFactor * 0.06 + dryFactor * 0.02 - coldFactor * 0.02;
      out[2] = 0.92 + coldFactor * 0.12 - dryFactor * 0.10 - lushFactor * 0.02;
    } else {
      out[0] = 0.93 + dryFactor * 0.16 - coldFactor * 0.06 - lushFactor * 0.06;
      out[1] = 0.98 + lushFactor * 0.07 + dryFactor * 0.03 - coldFactor * 0.03;
      out[2] = 0.91 + coldFactor * 0.13 - dryFactor * 0.11 - lushFactor * 0.03;
    }
  }

  public rebuildDirtyChunks(maxChunks: number = Infinity, timeBudgetMs: number = Infinity) {
    let built = 0;
    const startMs = timeBudgetMs < Infinity ? performance.now() : 0;
    const getBlockBound = (nx: number, ny: number, nz: number) => this.getBlock(nx, ny, nz);
    const getDecorBound = (wx: number, wy: number, wz: number) => this.decorMeta.get(`${wx},${wy},${wz}`);
    const getBiomeTintBound = (wx: number, wz: number, isLeaf: boolean, out: [number, number, number]) =>
      this.sampleBiomeTint(wx, wz, isLeaf, out);

    for (const chunk of this.chunkHashMap.values()) {
      if (chunk.isDirty) {
        const nxChunk = this.chunkHashMap.get(chunkHash(chunk.cx - 1, chunk.cz));
        const pxChunk = this.chunkHashMap.get(chunkHash(chunk.cx + 1, chunk.cz));
        const nzChunk = this.chunkHashMap.get(chunkHash(chunk.cx, chunk.cz - 1));
        const pzChunk = this.chunkHashMap.get(chunkHash(chunk.cx, chunk.cz + 1));

        chunk.buildMesh(
          getBlockBound,
          this.solidMaterial,
          this.waterMaterial,
          this.cutoutMaterial,
          this.glassMaterial,
          this.translucentMaterial,
          this.lavaMaterial,
          this.torchFlameMaterial,
          nxChunk,
          pxChunk,
          nzChunk,
          pzChunk,
          getDecorBound,
          getBiomeTintBound
        );
        built++;
        if (built >= maxChunks) break;
        if (timeBudgetMs < Infinity && performance.now() - startMs >= timeBudgetMs) break;
      }
    }
  }

  public forEachBlockCollider(
    x: number,
    y: number,
    z: number,
    cb: (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) => void
  ): void {
    const b = this.getBlock(x, y, z);
    if (b === BlockType.AIR || !BLOCK_DEFS[b]?.isSolid) return;

    if (!isChunkShapedBlock(b) && !isCustomDecorRendered(b)) {
      cb(x, y, z, x + 1, y + 1, z + 1);
      return;
    }

    const meta = this.decorMeta.get(`${x},${y},${z}`);
    if (isSlabBlock(b)) {
      const half = meta?.half || 'bottom';
      if (half === 'double') {
        cb(x, y, z, x + 1, y + 1, z + 1);
      } else if (half === 'top') {
        cb(x, y + 0.5, z, x + 1, y + 1, z + 1);
      } else {
        cb(x, y, z, x + 1, y + 0.5, z + 1);
      }
      return;
    }

    if (isStairBlock(b)) {
      const facing = meta?.facing ?? 0;
      const top = meta?.half === 'top';
      cb(x, top ? y + 0.5 : y, z, x + 1, top ? y + 1 : y + 0.5, z + 1);
      const sy0 = top ? y : y + 0.5;
      const sy1 = top ? y + 0.5 : y + 1;
      if (facing === 0) cb(x, sy0, z, x + 1, sy1, z + 0.5);
      else if (facing === 1) cb(x + 0.5, sy0, z, x + 1, sy1, z + 1);
      else if (facing === 2) cb(x, sy0, z + 0.5, x + 1, sy1, z + 1);
      else cb(x, sy0, z, x + 0.5, sy1, z + 1);
      return;
    }

    if (isFenceBlock(b)) {
      cb(x + 0.375, y, z + 0.375, x + 0.625, y + 1.5, z + 0.625);
      const conn = (nb: BlockType) =>
        isFenceBlock(nb) ||
        isFenceGateBlock(nb) ||
        (BLOCK_DEFS[nb]?.isSolid && !BLOCK_DEFS[nb]?.isTransparent && !isCustomDecorRendered(nb) && !isChunkShapedBlock(nb));
      if (conn(this.getBlock(x, y, z - 1))) cb(x + 0.4375, y, z, x + 0.5625, y + 1.5, z + 0.375);
      if (conn(this.getBlock(x, y, z + 1))) cb(x + 0.4375, y, z + 0.625, x + 0.5625, y + 1.5, z + 1);
      if (conn(this.getBlock(x - 1, y, z))) cb(x, y, z + 0.4375, x + 0.375, y + 1.5, z + 0.5625);
      if (conn(this.getBlock(x + 1, y, z))) cb(x + 0.625, y, z + 0.4375, x + 1, y + 1.5, z + 0.5625);
      return;
    }

    if (isWallBlock(b)) {
      cb(x + 0.25, y, z + 0.25, x + 0.75, y + 1.5, z + 0.75);
      const conn = (nb: BlockType) =>
        isWallBlock(nb) ||
        isFenceGateBlock(nb) ||
        (BLOCK_DEFS[nb]?.isSolid && !BLOCK_DEFS[nb]?.isTransparent && !isCustomDecorRendered(nb) && !isChunkShapedBlock(nb));
      if (conn(this.getBlock(x, y, z - 1))) cb(x + 0.3125, y, z, x + 0.6875, y + 1.5, z + 0.25);
      if (conn(this.getBlock(x, y, z + 1))) cb(x + 0.3125, y, z + 0.75, x + 0.6875, y + 1.5, z + 1);
      if (conn(this.getBlock(x - 1, y, z))) cb(x, y, z + 0.3125, x + 0.25, y + 1.5, z + 0.6875);
      if (conn(this.getBlock(x + 1, y, z))) cb(x + 0.75, y, z + 0.3125, x + 1, y + 1.5, z + 0.6875);
      return;
    }

    if (isFenceGateBlock(b)) {
      if (meta?.open) return; // Open gate is completely passable
      const f = meta?.facing ?? 0;
      if (f === 1 || f === 3) {
        cb(x + 0.375, y, z, x + 0.625, y + 1.5, z + 1);
      } else {
        cb(x, y, z + 0.375, x + 1, y + 1.5, z + 0.625);
      }
      return;
    }

    if (isDoorBlock(b)) {
      const f = meta?.facing ?? 0;
      const right = meta?.hinge === 'right';
      const emitEdge = (edge: 0 | 1 | 2 | 3) => {
        if (edge === 0) cb(x, y, z, x + 1, y + 1, z + 0.16);
        else if (edge === 1) cb(x + 0.84, y, z, x + 1, y + 1, z + 1);
        else if (edge === 2) cb(x, y, z + 0.84, x + 1, y + 1, z + 1);
        else cb(x, y, z, x + 0.16, y + 1, z + 1);
      };
      if (!meta?.open) {
        emitEdge((f & 3) as 0 | 1 | 2 | 3);
      } else {
        // Swing onto left or right side jamb matching DecorRenderer
        const openEdge = (((right ? f + 1 : f + 3) % 4) & 3) as 0 | 1 | 2 | 3;
        emitEdge(openEdge);
      }
      return;
    }

    if (isTrapdoorBlock(b)) {
      if (!meta?.open) {
        if (meta?.half === 'top') cb(x, y + 0.8125, z, x + 1, y + 1, z + 1);
        else cb(x, y, z, x + 1, y + 0.1875, z + 1);
      } else {
        const f = meta?.facing ?? 0;
        if (f === 0) cb(x, y, z, x + 1, y + 1, z + 0.1875);
        else if (f === 1) cb(x + 0.8125, y, z, x + 1, y + 1, z + 1);
        else if (f === 2) cb(x, y, z + 0.8125, x + 1, y + 1, z + 1);
        else cb(x, y, z, x + 0.1875, y + 1, z + 1);
      }
      return;
    }

    if (isBedBlock(b)) {
      cb(x, y, z, x + 1, y + 0.5625, z + 1);
      return;
    }
    if (isTableBlock(b)) {
      cb(x + 0.02, y, z + 0.02, x + 0.98, y + 1, z + 0.98);
      return;
    }
    if (isChairBlock(b)) {
      cb(x + 0.14, y, z + 0.14, x + 0.86, y + 0.52, z + 0.86);
      return;
    }
    if (isCabinetBlock(b)) {
      cb(x + 0.03, y, z + 0.03, x + 0.97, y + 1, z + 0.97);
      return;
    }
    if (b === BlockType.ARMOR_STAND) {
      cb(x + 0.22, y, z + 0.22, x + 0.78, y + 1, z + 0.78);
      return;
    }
    if (b === BlockType.BELL) {
      cb(x + 0.12, y + 0.35, z + 0.12, x + 0.88, y + 0.96, z + 0.88);
      return;
    }
    if (isLanternBlock(b)) {
      const baseY = meta?.hanging ? 0.16 : 0;
      cb(x + 0.31, y + baseY, z + 0.31, x + 0.69, y + baseY + 0.56, z + 0.69);
      return;
    }
    if (isPaneBlock(b)) {
      cb(x + 0.4375, y, z + 0.4375, x + 0.5625, y + 1, z + 0.5625);
      const conn = (nb: BlockType) =>
        isPaneBlock(nb) ||
        (BLOCK_DEFS[nb]?.isSolid && !BLOCK_DEFS[nb]?.isTransparent && !isCustomDecorRendered(nb) && !isChunkShapedBlock(nb));
      if (conn(this.getBlock(x, y, z - 1))) cb(x + 0.4375, y, z, x + 0.5625, y + 1, z + 0.4375);
      if (conn(this.getBlock(x, y, z + 1))) cb(x + 0.4375, y, z + 0.5625, x + 0.5625, y + 1, z + 1);
      if (conn(this.getBlock(x - 1, y, z))) cb(x, y, z + 0.4375, x + 0.4375, y + 1, z + 0.5625);
      if (conn(this.getBlock(x + 1, y, z))) cb(x + 0.5625, y, z + 0.4375, x + 1, y + 1, z + 0.5625);
      return;
    }

    cb(x, y, z, x + 1, y + 1, z + 1);
  }

  public generateChunkData(cx: number, cz: number): Chunk {
    const chunk = new Chunk(this.scene, cx, cz);
    const wx0 = cx * CHUNK_SIZE_X;
    const wz0 = cz * CHUNK_SIZE_Z;

    for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
        const wx = wx0 + lx;
        const wz = wz0 + lz;
        const col = this.generator.getColumnInfo(wx, wz);
        const maxY = Math.min(CHUNK_HEIGHT - 1, Math.max(SEA_LEVEL, col.height) + 15);
        for (let y = 0; y <= maxY; y++) {
          const b = this.generator.getBlockAt(wx, y, wz);
          if (b !== BlockType.AIR) {
            chunk.setBlock(lx, y, lz, b);
          }
        }
      }
    }

    // Re-apply persisted modifications inside this chunk in O(mods in chunk) instead of 32k lookups
    const chunkMods = this.modEntriesByChunk.get(chunkHash(cx, cz));
    if (chunkMods) {
      chunkMods.forEach((type, packed) => {
        const lx = packed & 15;
        const lz = (packed >> 4) & 15;
        const y = packed >> 8;
        chunk.setBlock(lx, y, lz, type);
      });
    }

    return chunk;
  }

  public generateInitialWorld(centerX: number, centerZ: number, radius: number = 3) {
    const centerCx = Math.floor(centerX / CHUNK_SIZE_X);
    const centerCz = Math.floor(centerZ / CHUNK_SIZE_Z);
    const created: { cx: number; cz: number }[] = [];

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const cHash = chunkHash(cx, cz);
        if (!this.chunkHashMap.has(cHash)) {
          const chunk = this.generateChunkData(cx, cz);
          this.chunkHashMap.set(cHash, chunk);
          this.chunks.set(`${cx},${cz}`, chunk);
          created.push({ cx, cz });
        }
      }
    }

    this.rebuildDirtyChunks();
    if (created.length > 0 && this.onChunksGenerated) {
      this.onChunksGenerated(created);
    }
  }

  /**
   * Streams missing chunks within strict per-frame time budgets and unloads far chunks
   * so exploration stays hitch-free on both desktop and mobile devices.
   */
  public updateChunksAroundPlayer(playerX: number, playerZ: number, radius: number = 3) {
    const centerCx = Math.floor(playerX / CHUNK_SIZE_X);
    const centerCz = Math.floor(playerZ / CHUNK_SIZE_Z);
    const created: { cx: number; cz: number }[] = [];

    const movedChunk =
      centerCx !== this.lastStreamCx || centerCz !== this.lastStreamCz || radius !== this.lastStreamRadius;

    if (movedChunk || this.hasPendingMissing) {
      this.lastStreamCx = centerCx;
      this.lastStreamCz = centerCz;
      this.lastStreamRadius = radius;

      const missing = this.missingChunksCache;
      missing.length = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const cx = centerCx + dx;
          const cz = centerCz + dz;
          if (!this.chunkHashMap.has(chunkHash(cx, cz))) {
            missing.push({ cx, cz, distSq: dx * dx + dz * dz });
          }
        }
      }

      if (missing.length > 0) {
        missing.sort((a, b) => a.distSq - b.distSq);
        const startMs = performance.now();
        const batch = Math.min(2, missing.length);
        for (let i = 0; i < batch; i++) {
          if (i > 0 && performance.now() - startMs > 4.5) break;
          const { cx, cz } = missing[i];
          const chunk = this.generateChunkData(cx, cz);
          this.chunkHashMap.set(chunkHash(cx, cz), chunk);
          this.chunks.set(`${cx},${cz}`, chunk);
          created.push({ cx, cz });
        }
        this.hasPendingMissing = true;
      } else {
        this.hasPendingMissing = false;
      }

      if (movedChunk) {
        const unloadDist = radius + 3;
        for (const [key, chunk] of this.chunks.entries()) {
          if (Math.abs(chunk.cx - centerCx) > unloadDist || Math.abs(chunk.cz - centerCz) > unloadDist) {
            const ucx = chunk.cx;
            const ucz = chunk.cz;
            chunk.dispose();
            this.chunks.delete(key);
            this.chunkHashMap.delete(chunkHash(ucx, ucz));
            this.onChunkUnloaded?.(ucx, ucz);
          }
        }
      }
    }

    this.rebuildDirtyChunks(2, 5.5);
    if (created.length > 0 && this.onChunksGenerated) {
      this.onChunksGenerated(created);
    }
  }

  public findHighestSolidY(x: number, z: number): number {
    for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
      const b = this.getBlock(x, y, z);
      if (b !== BlockType.AIR && b !== BlockType.WATER) {
        return y;
      }
    }
    return 30;
  }

  public findSafeDryLandSpawn(targetX: number, targetZ: number): { x: number; y: number; z: number } {
    const tx = Math.floor(targetX);
    const tz = Math.floor(targetZ);
    for (let r = 0; r <= 32; r += 2) {
      for (let dx = -r; dx <= r; dx += 2) {
        for (let dz = -r; dz <= r; dz += 2) {
          const x = tx + dx;
          const z = tz + dz;
          const y = this.findHighestSolidY(x, z);
          if (y > SEA_LEVEL && this.getBlock(x, y, z) !== BlockType.WATER) {
            return { x, y: y + 1, z };
          }
        }
      }
    }
    return { x: tx, y: 35, z: tz };
  }

  public raycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number = 6.0,
    includeLiquids: boolean = false
  ): {
    hit: boolean;
    x: number;
    y: number;
    z: number;
    block: BlockType;
    normal: [number, number, number];
    distance: number;
    point: [number, number, number];
  } {
    this.rayDir.copy(direction).normalize();
    const step = 0.08;
    let dist = 0;
    this.rayCur.copy(origin);
    let lastX = Math.floor(this.rayCur.x);
    let lastY = Math.floor(this.rayCur.y);
    let lastZ = Math.floor(this.rayCur.z);

    while (dist <= maxDistance) {
      this.rayCur.addScaledVector(this.rayDir, step);
      dist += step;

      const bx = Math.floor(this.rayCur.x);
      const by = Math.floor(this.rayCur.y);
      const bz = Math.floor(this.rayCur.z);

      if (bx !== lastX || by !== lastY || bz !== lastZ) {
        const block = this.getBlock(bx, by, bz);
        const isHit = includeLiquids
          ? block !== BlockType.AIR
          : block !== BlockType.AIR && block !== BlockType.WATER;
        if (isHit) {
          return {
            hit: true,
            x: bx,
            y: by,
            z: bz,
            block,
            normal: [lastX - bx, lastY - by, lastZ - bz],
            distance: dist,
            point: [this.rayCur.x, this.rayCur.y, this.rayCur.z],
          };
        }
        lastX = bx;
        lastY = by;
        lastZ = bz;
      }
    }

    return {
      hit: false,
      x: 0,
      y: 0,
      z: 0,
      block: BlockType.AIR,
      normal: [0, 1, 0],
      distance: maxDistance,
      point: [0, 0, 0],
    };
  }
}
