/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType, GameSettings } from './types';
import { CHUNK_HEIGHT, CHUNK_SIZE_X, CHUNK_SIZE_Z, SEA_LEVEL } from './constants';
import { VoxelWorld } from './world';

/**
 * Water particle visual archetype rendered in a single Points ShaderMaterial draw call.
 * 0 = splash droplet (crisp bead with gravity)
 * 1 = surface sparkle (4-point twinkling star glint)
 * 2 = rising bubble (hollow ring with specular rim)
 * 3 = waterfall mist / steam puff (soft wide Gaussian cloud)
 * 4 = directional flow streak (gliding current shimmer)
 * 5 = rising lava ember (warm glowing spark drifting upward from exposed lava)
 */
const enum ParticleKind {
  Droplet = 0,
  Sparkle = 1,
  Bubble = 2,
  Mist = 3,
  FlowStreak = 4,
  Ember = 5,
}

interface QualityProfile {
  maxPoints: number;
  maxRipples: number;
  maxDist: number;
  scanRadius: number;
  ambientDensity: number;
  columnsPerFrame: number;
  sparkleEnabled: boolean;
}

interface SurfaceCell {
  x: number;
  y: number;
  z: number;
  cx: number;
  cz: number;
  hash: number;
  openSky: boolean;
}

interface FlowCell {
  x: number;
  y: number;
  z: number;
  cx: number;
  cz: number;
  fx: number;
  fz: number;
  isEdge: boolean;
  hash: number;
}

interface WaterfallCell {
  x: number;
  z: number;
  cx: number;
  cz: number;
  topY: number;
  baseY: number;
  outX: number;
  outZ: number;
  height: number;
  hitsWater: boolean;
  hash: number;
}

interface ScanCoord {
  dx: number;
  dz: number;
  distSq: number;
}

const MAX_POOL_POINTS = 1200;
const MAX_POOL_RIPPLES = 80;
const WATER_SURFACE_OFFSET = 0.9; // Matches Chunk.buildMesh & PhysicsEngine.moveEntity
const RIPPLE_Y_BIAS = 0.055; // Clears wave crest displacement (max ~0.067) without floating noticeably

const MAX_SURFACE_CELLS = 180;
const MAX_FLOW_CELLS = 96;
const MAX_WATERFALL_CELLS = 44;
const MAX_LAVA_CELLS = 48;

const POINT_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aKind;

  uniform float uPixelRatio;
  uniform float uMaxDist;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vKind;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvPosition.z, 0.35);
    float distFade = 1.0 - smoothstep(uMaxDist * 0.65, uMaxDist, dist);

    vColor = aColor;
    vAlpha = aAlpha * distFade;
    vKind = aKind;

    float rawSize = aSize * uPixelRatio * (230.0 / dist);
    gl_PointSize = clamp(rawSize, 1.5, 58.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const POINT_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vKind;

  void main() {
    if (vAlpha <= 0.01) discard;

    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r = length(uv);
    if (r > 1.0) discard;

    float mask = 0.0;
    vec3 col = vColor;

    if (vKind < 0.5) {
      // 0: Splash droplet — crisp bright bead with subtle core highlight
      float core = smoothstep(0.95, 0.18, r);
      float spec = smoothstep(0.42, 0.0, length(uv - vec2(-0.22, -0.24)));
      mask = core * 0.92;
      col = mix(vColor, vec3(0.95, 0.99, 1.0), spec * 0.65);
    } else if (vKind < 1.5) {
      // 1: Water surface sparkle — crisp 4-point star glint
      vec2 a = abs(uv);
      float crossArm = max(
        smoothstep(0.24, 0.0, a.x) * smoothstep(1.0, 0.08, a.y),
        smoothstep(0.24, 0.0, a.y) * smoothstep(1.0, 0.08, a.x)
      );
      float centerGlow = smoothstep(0.48, 0.0, r);
      mask = clamp(crossArm * 0.9 + centerGlow * 0.85, 0.0, 1.0);
      col = mix(vColor, vec3(1.0, 0.99, 0.95), centerGlow * 0.7);
    } else if (vKind < 2.5) {
      // 2: Underwater bubble — translucent hollow ring with bright specular dot
      float ring = smoothstep(0.98, 0.72, r) * smoothstep(0.36, 0.72, r);
      float body = smoothstep(0.9, 0.0, r) * 0.18;
      float glint = smoothstep(0.3, 0.0, length(uv - vec2(-0.32, -0.34)));
      mask = clamp(ring * 0.92 + body + glint * 0.9, 0.0, 1.0);
      col = mix(vColor, vec3(0.96, 1.0, 1.0), glint * 0.85 + ring * 0.25);
    } else if (vKind < 3.5) {
      // 3: Waterfall mist / steam puff — very soft wide Gaussian cloud
      float soft = exp(-r * r * 3.2) * (1.0 - r);
      mask = clamp(soft * 0.72, 0.0, 1.0);
    } else if (vKind < 4.5) {
      // 4: Directional flow streak — luminous elongated bead
      vec2 e = vec2(uv.x * 1.15, uv.y * 1.65);
      float er = length(e);
      mask = smoothstep(1.0, 0.15, er) * 0.78;
      col = mix(vColor, vec3(0.92, 0.98, 1.0), smoothstep(0.55, 0.0, er) * 0.45);
    } else {
      // 5: Rising lava ember — bright hot core with soft warm halo
      float core = smoothstep(0.45, 0.0, r);
      float halo = exp(-r * r * 4.5) * (1.0 - r);
      mask = clamp(core * 0.95 + halo * 0.55, 0.0, 1.0);
      col = mix(vColor, vec3(1.0, 0.96, 0.72), core * 0.75);
    }

    float outAlpha = mask * vAlpha;
    if (outAlpha <= 0.01) discard;
    gl_FragColor = vec4(col, outAlpha);
  }
`;

const RIPPLE_VERTEX_SHADER = /* glsl */ `
  attribute float aRippleAlpha;
  attribute vec3 aRippleColor;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vUv = uv;
    vAlpha = aRippleAlpha;
    vColor = aRippleColor;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const RIPPLE_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.01) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0 || r < 0.15) discard;

    // Crisp outer crest + delicate trailing echo ring
    float outerRing = smoothstep(0.98, 0.88, r) * smoothstep(0.70, 0.86, r);
    float innerRing = smoothstep(0.66, 0.56, r) * smoothstep(0.42, 0.54, r) * 0.45;
    float alpha = (outerRing + innerRing) * vAlpha;
    if (alpha <= 0.01) discard;

    gl_FragColor = vec4(vColor, alpha);
  }
`;

/** Deterministic stateless 0..1 hash for visually coherent ambient particle timing. */
function hashCoord(x: number, y: number, z: number, salt: number = 0): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + salt * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function getQualityProfile(
  preset: GameSettings['graphicsPreset'],
  isMobile: boolean,
  isSoftwareGl: boolean
): QualityProfile {
  if (isSoftwareGl || preset === 'low') {
    return {
      maxPoints: isMobile ? 140 : 180,
      maxRipples: isMobile ? 14 : 18,
      maxDist: 18,
      scanRadius: 10,
      ambientDensity: isMobile ? 0.28 : 0.38,
      columnsPerFrame: 14,
      sparkleEnabled: !isMobile,
    };
  }
  if (preset === 'medium') {
    return {
      maxPoints: isMobile ? 320 : 420,
      maxRipples: isMobile ? 24 : 34,
      maxDist: isMobile ? 22 : 26,
      scanRadius: isMobile ? 12 : 14,
      ambientDensity: isMobile ? 0.52 : 0.7,
      columnsPerFrame: isMobile ? 18 : 24,
      sparkleEnabled: true,
    };
  }
  if (preset === 'high') {
    return {
      maxPoints: isMobile ? 460 : 640,
      maxRipples: isMobile ? 34 : 46,
      maxDist: isMobile ? 26 : 30,
      scanRadius: 16,
      ambientDensity: isMobile ? 0.7 : 0.92,
      columnsPerFrame: 28,
      sparkleEnabled: true,
    };
  }
  if (preset === 'cinematic' || preset === 'ultra') {
    return {
      maxPoints: isMobile ? 640 : 1200,
      maxRipples: isMobile ? 44 : 76,
      maxDist: isMobile ? 30 : 38,
      scanRadius: 20,
      ambientDensity: isMobile ? 0.85 : 1.25,
      columnsPerFrame: 34,
      sparkleEnabled: true,
    };
  }
  // ultra (desktop default)
  return {
    maxPoints: isMobile ? 540 : 900,
    maxRipples: isMobile ? 40 : 60,
    maxDist: isMobile ? 28 : 34,
    scanRadius: 18,
    ambientDensity: isMobile ? 0.78 : 1.15,
    columnsPerFrame: 32,
    sparkleEnabled: true,
  };
}

export class WaterParticleSystem {
  private scene: THREE.Scene;
  private isMobile: boolean;
  private isSoftwareGl: boolean;
  private profile: QualityProfile;

  // --- Draw Call 1: Soft Sprite Points Pool (SoA typed arrays, zero per-frame GC) ---
  private pointGeometry: THREE.BufferGeometry;
  private pointMaterial: THREE.ShaderMaterial;
  private pointsMesh: THREE.Points;

  private posArr = new Float32Array(MAX_POOL_POINTS * 3);
  private colArr = new Float32Array(MAX_POOL_POINTS * 3);
  private sizeArr = new Float32Array(MAX_POOL_POINTS);
  private alphaArr = new Float32Array(MAX_POOL_POINTS);
  private kindArr = new Float32Array(MAX_POOL_POINTS);

  private pActiveCount = 0;
  private pVx = new Float32Array(MAX_POOL_POINTS);
  private pVy = new Float32Array(MAX_POOL_POINTS);
  private pVz = new Float32Array(MAX_POOL_POINTS);
  private pAge = new Float32Array(MAX_POOL_POINTS);
  private pLife = new Float32Array(MAX_POOL_POINTS);
  private pBaseSize = new Float32Array(MAX_POOL_POINTS);
  private pBaseAlpha = new Float32Array(MAX_POOL_POINTS);
  private pGravity = new Float32Array(MAX_POOL_POINTS);
  private pPhase = new Float32Array(MAX_POOL_POINTS);
  private pOriginCx = new Int32Array(MAX_POOL_POINTS);
  private pOriginCz = new Int32Array(MAX_POOL_POINTS);
  private pHasChunk = new Uint8Array(MAX_POOL_POINTS);
  private pSurfaceY = new Float32Array(MAX_POOL_POINTS); // Used to pop bubbles / bounce droplets

  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private sizeAttr: THREE.BufferAttribute;
  private alphaAttr: THREE.BufferAttribute;
  private kindAttr: THREE.BufferAttribute;

  // --- Draw Call 2: Circular Expanding Surface Ripples (InstancedMesh Pool) ---
  private rippleGeometry: THREE.PlaneGeometry;
  private rippleMaterial: THREE.ShaderMaterial;
  private rippleMesh: THREE.InstancedMesh;
  private rippleAlphaArr = new Float32Array(MAX_POOL_RIPPLES);
  private rippleColorArr = new Float32Array(MAX_POOL_RIPPLES * 3);
  private rippleAlphaAttr: THREE.InstancedBufferAttribute;
  private rippleColorAttr: THREE.InstancedBufferAttribute;

  private rActiveCount = 0;
  private disposed = false;
  private rX = new Float32Array(MAX_POOL_RIPPLES);
  private rY = new Float32Array(MAX_POOL_RIPPLES);
  private rZ = new Float32Array(MAX_POOL_RIPPLES);
  private rAge = new Float32Array(MAX_POOL_RIPPLES);
  private rLife = new Float32Array(MAX_POOL_RIPPLES);
  private rStartRadius = new Float32Array(MAX_POOL_RIPPLES);
  private rEndRadius = new Float32Array(MAX_POOL_RIPPLES);
  private rBaseAlpha = new Float32Array(MAX_POOL_RIPPLES);
  private rOriginCx = new Int32Array(MAX_POOL_RIPPLES);
  private rOriginCz = new Int32Array(MAX_POOL_RIPPLES);
  private rHasChunk = new Uint8Array(MAX_POOL_RIPPLES);

  // Reusable math scratch (zero GC in loop)
  private scratchMat = new THREE.Matrix4();
  private scratchPos = new THREE.Vector3();
  private scratchScale = new THREE.Vector3();
  private scratchQuat = new THREE.Quaternion();

  // --- Lightweight Time-Sliced Ambient Water Feature Cache ---
  private scanCoords: ScanCoord[] = [];
  private scanRadiusBuilt = -1;
  private scanCursor = 0;
  private scanAnchorX = 999999;
  private scanAnchorY = 999999;
  private scanAnchorZ = 999999;

  private surfaceCells: SurfaceCell[] = [];
  private flowCells: FlowCell[] = [];
  private waterfallCells: WaterfallCell[] = [];
  private lavaCells: SurfaceCell[] = [];
  private ambientEnabled = true;
  private densityScale = 1.0;

  private sparkleAccum = 0;
  private flowAccum = 0;
  private waterfallAccum = 0;
  private bubbleAccum = 0;
  private rainRippleAccum = 0;
  private emberAccum = 0;
  private elapsedSec = 0;
  private rngState = 133791;

  // Remote player water crossing tracker (local-only, zero network traffic)
  private remoteWaterState: Map<string, { inWater: boolean; lastRippleAt: number }> = new Map();

  constructor(
    scene: THREE.Scene,
    preset: GameSettings['graphicsPreset'] = 'ultra',
    isMobile: boolean = false,
    isSoftwareGl: boolean = false,
    pixelRatio: number = 1
  ) {
    this.scene = scene;
    this.isMobile = isMobile;
    this.isSoftwareGl = isSoftwareGl;
    this.profile = getQualityProfile(preset, isMobile, isSoftwareGl);

    // 1. Points BufferGeometry + ShaderMaterial
    this.pointGeometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.posArr, 3);
    this.colAttr = new THREE.BufferAttribute(this.colArr, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizeArr, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphaArr, 1);
    this.kindAttr = new THREE.BufferAttribute(this.kindArr, 1);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.kindAttr.setUsage(THREE.DynamicDrawUsage);

    this.pointGeometry.setAttribute('position', this.posAttr);
    this.pointGeometry.setAttribute('aColor', this.colAttr);
    this.pointGeometry.setAttribute('aSize', this.sizeAttr);
    this.pointGeometry.setAttribute('aAlpha', this.alphaAttr);
    this.pointGeometry.setAttribute('aKind', this.kindAttr);
    this.pointGeometry.setDrawRange(0, 0);

    this.pointMaterial = new THREE.ShaderMaterial({
      vertexShader: POINT_VERTEX_SHADER,
      fragmentShader: POINT_FRAGMENT_SHADER,
      uniforms: {
        uPixelRatio: { value: isSoftwareGl ? 1 : Math.min(2, pixelRatio) },
        uMaxDist: { value: this.profile.maxDist },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.pointsMesh = new THREE.Points(this.pointGeometry, this.pointMaterial);
    this.pointsMesh.frustumCulled = false;
    this.pointsMesh.renderOrder = 4;
    this.scene.add(this.pointsMesh);

    // 2. Horizontal Ripple InstancedMesh
    this.rippleGeometry = new THREE.PlaneGeometry(2, 2);
    this.rippleGeometry.rotateX(-Math.PI / 2);

    this.rippleAlphaAttr = new THREE.InstancedBufferAttribute(this.rippleAlphaArr, 1);
    this.rippleColorAttr = new THREE.InstancedBufferAttribute(this.rippleColorArr, 3);
    this.rippleAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.rippleColorAttr.setUsage(THREE.DynamicDrawUsage);
    this.rippleGeometry.setAttribute('aRippleAlpha', this.rippleAlphaAttr);
    this.rippleGeometry.setAttribute('aRippleColor', this.rippleColorAttr);

    this.rippleMaterial = new THREE.ShaderMaterial({
      vertexShader: RIPPLE_VERTEX_SHADER,
      fragmentShader: RIPPLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.rippleMesh = new THREE.InstancedMesh(
      this.rippleGeometry,
      this.rippleMaterial,
      MAX_POOL_RIPPLES
    );
    this.rippleMesh.count = 0;
    this.rippleMesh.frustumCulled = false;
    this.rippleMesh.renderOrder = 3;
    this.rippleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.rippleMesh);

    this.rebuildScanCoords(this.profile.scanRadius);
  }

  /** Fast inline PRNG (zero allocations). */
  private rand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return (x >>> 0) / 4294967296;
  }

  private rebuildScanCoords(radius: number) {
    if (this.scanRadiusBuilt === radius) return;
    this.scanRadiusBuilt = radius;
    const coords: ScanCoord[] = [];
    const rSq = radius * radius;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const dSq = dx * dx + dz * dz;
        if (dSq <= rSq) coords.push({ dx, dz, distSq: dSq });
      }
    }
    coords.sort((a, b) => a.distSq - b.distSq);
    this.scanCoords = coords;
    this.scanCursor = 0;
  }

  public setQuality(
    preset: GameSettings['graphicsPreset'],
    pixelRatio: number,
    isMobile: boolean = this.isMobile
  ) {
    this.isMobile = isMobile;
    this.profile = getQualityProfile(preset, isMobile, this.isSoftwareGl);
    this.pointMaterial.uniforms.uPixelRatio.value = this.isSoftwareGl ? 1 : Math.min(2, pixelRatio);
    this.pointMaterial.uniforms.uMaxDist.value = this.profile.maxDist;
    this.rebuildScanCoords(this.profile.scanRadius);
    if (this.pActiveCount > this.profile.maxPoints) {
      this.pActiveCount = this.profile.maxPoints;
    }
    if (this.rActiveCount > this.profile.maxRipples) {
      this.rActiveCount = this.profile.maxRipples;
    }
  }

  public setAmbientEnabled(enabled: boolean) {
    this.ambientEnabled = enabled;
  }

  public setDensityScale(scale: number) {
    this.densityScale = Number.isFinite(scale) ? Math.max(0.1, Math.min(1.5, scale)) : 1.0;
  }

  /** Clears all active particles, ripples, and cached water cells (on world reset/quit). */
  public clear() {
    this.pActiveCount = 0;
    this.rActiveCount = 0;
    this.pointGeometry.setDrawRange(0, 0);
    this.rippleMesh.count = 0;
    this.surfaceCells.length = 0;
    this.flowCells.length = 0;
    this.waterfallCells.length = 0;
    this.lavaCells.length = 0;
    this.remoteWaterState.clear();
    this.scanAnchorX = 999999;
    this.scanAnchorY = 999999;
    this.scanAnchorZ = 999999;
    this.scanCursor = 0;
  }

  /** Purges cached water feature cells and ambient particles belonging to an unloaded chunk. */
  public removeChunk(cx: number, cz: number) {
    for (let i = this.surfaceCells.length - 1; i >= 0; i--) {
      if (this.surfaceCells[i].cx === cx && this.surfaceCells[i].cz === cz) {
        this.surfaceCells.splice(i, 1);
      }
    }
    for (let i = this.flowCells.length - 1; i >= 0; i--) {
      if (this.flowCells[i].cx === cx && this.flowCells[i].cz === cz) {
        this.flowCells.splice(i, 1);
      }
    }
    for (let i = this.waterfallCells.length - 1; i >= 0; i--) {
      if (this.waterfallCells[i].cx === cx && this.waterfallCells[i].cz === cz) {
        this.waterfallCells.splice(i, 1);
      }
    }
    for (let i = this.lavaCells.length - 1; i >= 0; i--) {
      if (this.lavaCells[i].cx === cx && this.lavaCells[i].cz === cz) {
        this.lavaCells.splice(i, 1);
      }
    }
    for (let i = this.pActiveCount - 1; i >= 0; i--) {
      if (this.pHasChunk[i] && this.pOriginCx[i] === cx && this.pOriginCz[i] === cz) {
        this.swapRemovePoint(i);
      }
    }
    for (let i = this.rActiveCount - 1; i >= 0; i--) {
      if (this.rHasChunk[i] && this.rOriginCx[i] === cx && this.rOriginCz[i] === cz) {
        this.swapRemoveRipple(i);
      }
    }
  }

  public pruneRemotePlayer(sessionId: string) {
    this.remoteWaterState.delete(sessionId);
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.scene.remove(this.pointsMesh);
    this.scene.remove(this.rippleMesh);
    this.pointGeometry.dispose();
    this.pointMaterial.dispose();
    this.rippleGeometry.dispose();
    this.rippleMaterial.dispose();
  }

  private swapRemovePoint(i: number) {
    const last = --this.pActiveCount;
    if (i === last) return;
    const i3 = i * 3;
    const l3 = last * 3;
    this.posArr[i3] = this.posArr[l3];
    this.posArr[i3 + 1] = this.posArr[l3 + 1];
    this.posArr[i3 + 2] = this.posArr[l3 + 2];
    this.colArr[i3] = this.colArr[l3];
    this.colArr[i3 + 1] = this.colArr[l3 + 1];
    this.colArr[i3 + 2] = this.colArr[l3 + 2];
    this.sizeArr[i] = this.sizeArr[last];
    this.alphaArr[i] = this.alphaArr[last];
    this.kindArr[i] = this.kindArr[last];
    this.pVx[i] = this.pVx[last];
    this.pVy[i] = this.pVy[last];
    this.pVz[i] = this.pVz[last];
    this.pAge[i] = this.pAge[last];
    this.pLife[i] = this.pLife[last];
    this.pBaseSize[i] = this.pBaseSize[last];
    this.pBaseAlpha[i] = this.pBaseAlpha[last];
    this.pGravity[i] = this.pGravity[last];
    this.pPhase[i] = this.pPhase[last];
    this.pOriginCx[i] = this.pOriginCx[last];
    this.pOriginCz[i] = this.pOriginCz[last];
    this.pHasChunk[i] = this.pHasChunk[last];
    this.pSurfaceY[i] = this.pSurfaceY[last];
  }

  private swapRemoveRipple(i: number) {
    const last = --this.rActiveCount;
    if (i === last) return;
    const i3 = i * 3;
    const l3 = last * 3;
    this.rX[i] = this.rX[last];
    this.rY[i] = this.rY[last];
    this.rZ[i] = this.rZ[last];
    this.rAge[i] = this.rAge[last];
    this.rLife[i] = this.rLife[last];
    this.rStartRadius[i] = this.rStartRadius[last];
    this.rEndRadius[i] = this.rEndRadius[last];
    this.rBaseAlpha[i] = this.rBaseAlpha[last];
    this.rOriginCx[i] = this.rOriginCx[last];
    this.rOriginCz[i] = this.rOriginCz[last];
    this.rHasChunk[i] = this.rHasChunk[last];
    this.rippleAlphaArr[i] = this.rippleAlphaArr[last];
    this.rippleColorArr[i3] = this.rippleColorArr[l3];
    this.rippleColorArr[i3 + 1] = this.rippleColorArr[l3 + 1];
    this.rippleColorArr[i3 + 2] = this.rippleColorArr[l3 + 2];
  }

  private pushPoint(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    size: number,
    alpha: number,
    life: number,
    gravity: number,
    kind: ParticleKind,
    phase: number = 0,
    surfaceY: number = -999,
    hasChunk: boolean = false,
    cx: number = 0,
    cz: number = 0
  ) {
    if (this.pActiveCount >= this.profile.maxPoints) return;
    const i = this.pActiveCount++;
    const i3 = i * 3;
    this.posArr[i3] = x;
    this.posArr[i3 + 1] = y;
    this.posArr[i3 + 2] = z;
    this.colArr[i3] = r;
    this.colArr[i3 + 1] = g;
    this.colArr[i3 + 2] = b;
    this.sizeArr[i] = size;
    this.alphaArr[i] = alpha;
    this.kindArr[i] = kind;
    this.pVx[i] = vx;
    this.pVy[i] = vy;
    this.pVz[i] = vz;
    this.pAge[i] = 0;
    this.pLife[i] = life;
    this.pBaseSize[i] = size;
    this.pBaseAlpha[i] = alpha;
    this.pGravity[i] = gravity;
    this.pPhase[i] = phase;
    this.pSurfaceY[i] = surfaceY;
    this.pHasChunk[i] = hasChunk ? 1 : 0;
    this.pOriginCx[i] = cx;
    this.pOriginCz[i] = cz;
  }

  public spawnRipple(
    x: number,
    surfaceY: number,
    z: number,
    startRadius: number = 0.22,
    endRadius: number = 1.45,
    life: number = 1.05,
    alpha: number = 0.62,
    r: number = 0.78,
    g: number = 0.94,
    b: number = 1.0,
    hasChunk: boolean = false,
    cx: number = 0,
    cz: number = 0
  ) {
    if (this.rActiveCount >= this.profile.maxRipples) return;
    const i = this.rActiveCount++;
    const i3 = i * 3;
    this.rX[i] = x;
    this.rY[i] = surfaceY + RIPPLE_Y_BIAS;
    this.rZ[i] = z;
    this.rAge[i] = 0;
    this.rLife[i] = life;
    this.rStartRadius[i] = startRadius;
    this.rEndRadius[i] = endRadius;
    this.rBaseAlpha[i] = alpha;
    this.rHasChunk[i] = hasChunk ? 1 : 0;
    this.rOriginCx[i] = cx;
    this.rOriginCz[i] = cz;
    this.rippleAlphaArr[i] = alpha;
    this.rippleColorArr[i3] = r;
    this.rippleColorArr[i3 + 1] = g;
    this.rippleColorArr[i3 + 2] = b;
  }

  /** Finds exact water top surface Y around (x, approxY, z), or -Infinity if not near surface. */
  private findWaterSurfaceY(world: VoxelWorld, x: number, approxY: number, z: number): number {
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    const baseY = Math.floor(approxY);
    for (let dy = 2; dy >= -2; dy--) {
      const cy = baseY + dy;
      if (cy <= 0 || cy >= CHUNK_HEIGHT - 1) continue;
      if (
        world.getBlock(bx, cy, bz) === BlockType.WATER &&
        world.getBlock(bx, cy + 1, bz) === BlockType.AIR
      ) {
        return cy + WATER_SURFACE_OFFSET;
      }
    }
    return -Infinity;
  }

  // ---------------------------------------------------------------------------
  // Gameplay Event Emitters (100% local, zero multiplayer traffic)
  // ---------------------------------------------------------------------------

  /** Water splash when player, mob, remote player, or projectile enters or exits water. */
  public spawnSplash(
    world: VoxelWorld,
    x: number,
    y: number,
    z: number,
    intensity: number = 1.0,
    isExit: boolean = false,
    camPos?: THREE.Vector3
  ) {
    if (camPos) {
      const maxD = this.profile.maxDist;
      const dx = x - camPos.x;
      const dy = y - camPos.y;
      const dz = z - camPos.z;
      if (dx * dx + dy * dy + dz * dz > maxD * maxD) return;
    }

    const clamped = Math.max(0.25, Math.min(2.0, intensity));
    const surfaceY = this.findWaterSurfaceY(world, x, y, z);
    const spawnY = Number.isFinite(surfaceY) ? surfaceY : y + 0.15;

    // Circular expanding ripple(s)
    if (Number.isFinite(surfaceY)) {
      this.spawnRipple(
        x,
        surfaceY,
        z,
        isExit ? 0.28 : 0.2,
        (isExit ? 1.15 : 1.55) * (0.75 + clamped * 0.4),
        isExit ? 0.85 : 1.15,
        Math.min(0.75, (isExit ? 0.42 : 0.62) * clamped)
      );
      if (!isExit && clamped >= 0.85 && !this.isMobile) {
        this.spawnRipple(x, surfaceY, z, 0.12, 2.25 * Math.min(1.4, clamped), 1.45, 0.36);
      }
    }

    // Arcing ballistic water droplets
    const baseDrops = isExit ? 6 : 12;
    const count = Math.max(3, Math.round(baseDrops * clamped * this.profile.ambientDensity));
    for (let i = 0; i < count; i++) {
      const angle = this.rand() * Math.PI * 2;
      const speed = (isExit ? 0.7 : 1.1 + clamped * 1.15) * (0.45 + this.rand() * 0.75);
      const vy = (isExit ? 1.8 : 2.5 + clamped * 2.0) * (0.6 + this.rand() * 0.65);
      const tint = this.rand();
      this.pushPoint(
        x + Math.cos(angle) * 0.18,
        spawnY + 0.04,
        z + Math.sin(angle) * 0.18,
        Math.cos(angle) * speed,
        vy,
        Math.sin(angle) * speed,
        0.58 + tint * 0.34,
        0.82 + tint * 0.15,
        0.96 + tint * 0.04,
        0.11 + this.rand() * 0.09,
        0.85,
        0.48 + this.rand() * 0.32,
        14.5,
        ParticleKind.Droplet,
        0,
        Number.isFinite(surfaceY) ? surfaceY : -999
      );
    }

    // Subtle spray mist halo on medium/strong splashes
    if (clamped >= 0.55) {
      const mistCount = Math.max(1, Math.round((isExit ? 1 : 3) * this.profile.ambientDensity));
      for (let i = 0; i < mistCount; i++) {
        const angle = this.rand() * Math.PI * 2;
        this.pushPoint(
          x + Math.cos(angle) * 0.28,
          spawnY + 0.08,
          z + Math.sin(angle) * 0.28,
          Math.cos(angle) * (0.35 + this.rand() * 0.4),
          0.35 + this.rand() * 0.55,
          Math.sin(angle) * (0.35 + this.rand() * 0.4),
          0.84,
          0.95,
          1.0,
          0.55 + clamped * 0.25,
          0.30,
          0.65 + this.rand() * 0.35,
          -0.2,
          ParticleKind.Mist
        );
      }
    }
  }

  /** Subtle wading or boat wake ripples + droplets. */
  public spawnWake(world: VoxelWorld, x: number, y: number, z: number, speed: number = 1.0) {
    const surfaceY = this.findWaterSurfaceY(world, x, y, z);
    const spawnY = Number.isFinite(surfaceY) ? surfaceY : y;
    if (Number.isFinite(surfaceY)) {
      this.spawnRipple(x, surfaceY, z, 0.16, 0.95 + Math.min(0.65, speed * 0.14), 0.85, 0.38);
    }
    const drops = Math.max(1, Math.round(2 * this.profile.ambientDensity));
    for (let i = 0; i < drops; i++) {
      const a = this.rand() * Math.PI * 2;
      this.pushPoint(
        x + Math.cos(a) * 0.16,
        spawnY + 0.05,
        z + Math.sin(a) * 0.16,
        Math.cos(a) * (0.45 + this.rand() * 0.6),
        1.1 + this.rand() * 1.1,
        Math.sin(a) * (0.45 + this.rand() * 0.6),
        0.72,
        0.90,
        1.0,
        0.09 + this.rand() * 0.05,
        0.78,
        0.35 + this.rand() * 0.2,
        12.5,
        ParticleKind.Droplet
      );
    }
  }

  /** Rising hollow underwater bubbles (player breathing, submerged swimming, diving). */
  public spawnBubbles(
    world: VoxelWorld,
    x: number,
    y: number,
    z: number,
    count: number = 3,
    flowX: number = 0,
    flowZ: number = 0
  ) {
    const actualCount = Math.max(1, Math.round(count * Math.max(0.5, this.profile.ambientDensity)));
    // Find upper surface to pop cleanly at water line
    let surfaceY = y + 24;
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    for (let cy = Math.floor(y); cy < Math.min(CHUNK_HEIGHT - 1, Math.floor(y) + 18); cy++) {
      if (world.getBlock(bx, cy, bz) !== BlockType.WATER) {
        surfaceY = cy - 1 + WATER_SURFACE_OFFSET;
        break;
      }
    }
    for (let i = 0; i < actualCount; i++) {
      this.pushPoint(
        x + (this.rand() - 0.5) * 0.45,
        y + (this.rand() - 0.5) * 0.22,
        z + (this.rand() - 0.5) * 0.45,
        flowX * 0.35 + (this.rand() - 0.5) * 0.16,
        0.75 + this.rand() * 0.85,
        flowZ * 0.35 + (this.rand() - 0.5) * 0.16,
        0.72,
        0.92,
        1.0,
        0.13 + this.rand() * 0.09,
        0.76,
        1.3 + this.rand() * 1.1,
        -0.35,
        ParticleKind.Bubble,
        this.rand() * Math.PI * 2,
        surfaceY
      );
    }
  }

  /** Subtle interaction particles when blocks are placed/broken in or next to water, buckets used, or lava reacts. */
  public spawnBlockInteraction(
    world: VoxelWorld,
    x: number,
    y: number,
    z: number,
    kind: 'place' | 'break' | 'scoop' | 'pour' | 'lava_react' = 'place'
  ) {
    const cx = x + 0.5;
    const cy = y + 0.5;
    const cz = z + 0.5;
    const surfaceY = this.findWaterSurfaceY(world, cx, cy, cz);

    if (kind === 'lava_react') {
      const mistN = Math.max(3, Math.round(7 * this.profile.ambientDensity));
      for (let i = 0; i < mistN; i++) {
        this.pushPoint(
          cx + (this.rand() - 0.5) * 0.55,
          y + 0.88,
          cz + (this.rand() - 0.5) * 0.55,
          (this.rand() - 0.5) * 0.65,
          0.95 + this.rand() * 1.1,
          (this.rand() - 0.5) * 0.65,
          0.88,
          0.92,
          0.96,
          0.55 + this.rand() * 0.35,
          0.48,
          0.85 + this.rand() * 0.5,
          -0.25,
          ParticleKind.Mist
        );
      }
      this.spawnSplash(world, cx, y + 0.9, cz, 0.55, false);
      return;
    }

    if (Number.isFinite(surfaceY)) {
      this.spawnRipple(cx, surfaceY, cz, 0.14, kind === 'pour' ? 1.55 : 1.05, 0.85, 0.45);
    }

    const dropCount = kind === 'pour' ? 7 : kind === 'scoop' ? 5 : 4;
    const scaled = Math.max(2, Math.round(dropCount * this.profile.ambientDensity));
    for (let i = 0; i < scaled; i++) {
      const a = this.rand() * Math.PI * 2;
      const spd = kind === 'scoop' ? 0.45 + this.rand() * 0.5 : 0.6 + this.rand() * 0.85;
      this.pushPoint(
        cx + (this.rand() - 0.5) * 0.5,
        Number.isFinite(surfaceY) ? surfaceY + 0.04 : cy + 0.15,
        cz + (this.rand() - 0.5) * 0.5,
        Math.cos(a) * spd,
        (kind === 'scoop' ? 1.6 : 1.35) + this.rand() * 1.2,
        Math.sin(a) * spd,
        0.65,
        0.88,
        1.0,
        0.09 + this.rand() * 0.06,
        0.72,
        0.42 + this.rand() * 0.25,
        13.0,
        ParticleKind.Droplet
      );
    }

    if (kind === 'place' || kind === 'break') {
      // A couple of subtle escaping bubbles underwater
      if (world.getBlock(x, y, z) === BlockType.WATER || world.getBlock(x, y + 1, z) === BlockType.WATER) {
        this.spawnBubbles(world, cx, cy + 0.15, cz, 2);
      }
    }
  }

  /** Helper: returns true if (x, y, z) touches water on any cardinal face or above/below. */
  public isAdjacentToWater(world: VoxelWorld, x: number, y: number, z: number): boolean {
    return (
      world.getBlock(x, y, z) === BlockType.WATER ||
      world.getBlock(x + 1, y, z) === BlockType.WATER ||
      world.getBlock(x - 1, y, z) === BlockType.WATER ||
      world.getBlock(x, y, z + 1) === BlockType.WATER ||
      world.getBlock(x, y, z - 1) === BlockType.WATER ||
      world.getBlock(x, y + 1, z) === BlockType.WATER ||
      world.getBlock(x, y - 1, z) === BlockType.WATER
    );
  }

  /** Tracks remote multiplayer avatars locally to spawn splash/wake FX with zero extra network traffic. */
  public trackRemotePlayer(
    world: VoxelWorld,
    sessionId: string,
    x: number,
    y: number,
    z: number,
    camPos: THREE.Vector3
  ) {
    const dx = x - camPos.x;
    const dy = y - camPos.y;
    const dz = z - camPos.z;
    if (dx * dx + dy * dy + dz * dz > this.profile.maxDist * this.profile.maxDist) {
      return;
    }
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    const inWater =
      world.getBlock(bx, Math.floor(y + 0.15), bz) === BlockType.WATER ||
      world.getBlock(bx, Math.floor(y + 0.9), bz) === BlockType.WATER;

    const prev = this.remoteWaterState.get(sessionId);
    if (!prev) {
      this.remoteWaterState.set(sessionId, { inWater, lastRippleAt: this.elapsedSec });
      return;
    }
    if (!prev.inWater && inWater) {
      this.spawnSplash(world, x, y + 0.7, z, 0.85, false, camPos);
      prev.lastRippleAt = this.elapsedSec;
    } else if (prev.inWater && !inWater) {
      this.spawnSplash(world, x, y + 0.5, z, 0.55, true, camPos);
      prev.lastRippleAt = this.elapsedSec;
    } else if (inWater && this.elapsedSec - prev.lastRippleAt >= 0.45) {
      this.spawnWake(world, x, y + 0.4, z, 1.0);
      prev.lastRippleAt = this.elapsedSec;
    }
    prev.inWater = inWater;
  }

  // ---------------------------------------------------------------------------
  // Time-Sliced Ambient Water Scanner (respects existing water physics & flow)
  // ---------------------------------------------------------------------------

  private updateAmbientScan(world: VoxelWorld, playerPos: THREE.Vector3) {
    const px = Math.floor(playerPos.x);
    const py = Math.floor(playerPos.y);
    const pz = Math.floor(playerPos.z);

    // Restart spiral scan when player moves >= 3 blocks
    if (
      Math.abs(px - this.scanAnchorX) >= 3 ||
      Math.abs(py - this.scanAnchorY) >= 4 ||
      Math.abs(pz - this.scanAnchorZ) >= 3
    ) {
      this.scanAnchorX = px;
      this.scanAnchorY = py;
      this.scanAnchorZ = pz;
      this.scanCursor = 0;
    }

    const total = this.scanCoords.length;
    if (total === 0) return;

    const budget = this.profile.columnsPerFrame;
    const minY = Math.max(2, Math.min(SEA_LEVEL - 6, py - 10));
    const maxY = Math.min(CHUNK_HEIGHT - 2, Math.max(SEA_LEVEL + 6, py + 12));
    const maxDistSq = this.profile.scanRadius * this.profile.scanRadius;

    // Trim stale far cells lazily
    for (let i = this.surfaceCells.length - 1; i >= 0; i--) {
      const c = this.surfaceCells[i];
      const dx = c.x - px;
      const dz = c.z - pz;
      if (dx * dx + dz * dz > maxDistSq + 16) this.surfaceCells.splice(i, 1);
    }
    for (let i = this.flowCells.length - 1; i >= 0; i--) {
      const c = this.flowCells[i];
      const dx = c.x - px;
      const dz = c.z - pz;
      if (dx * dx + dz * dz > maxDistSq + 16) this.flowCells.splice(i, 1);
    }
    for (let i = this.waterfallCells.length - 1; i >= 0; i--) {
      const c = this.waterfallCells[i];
      const dx = c.x - px;
      const dz = c.z - pz;
      if (dx * dx + dz * dz > maxDistSq + 24) this.waterfallCells.splice(i, 1);
    }

    for (let b = 0; b < budget; b++) {
      if (this.scanCursor >= total) {
        this.scanCursor = 0;
        break;
      }
      const sc = this.scanCoords[this.scanCursor++];
      const wx = this.scanAnchorX + sc.dx;
      const wz = this.scanAnchorZ + sc.dz;
      const cx = Math.floor(wx / CHUNK_SIZE_X);
      const cz = Math.floor(wz / CHUNK_SIZE_Z);

      let foundTopWater = false;
      for (let y = maxY; y >= minY; y--) {
        const b = world.getBlock(wx, y, wz);
        if (b === BlockType.LAVA) {
          if (world.getBlock(wx, y + 1, wz) === BlockType.AIR && this.lavaCells.length < MAX_LAVA_CELLS) {
            let existsL = false;
            for (let i = 0; i < this.lavaCells.length; i++) {
              const c = this.lavaCells[i];
              if (c.x === wx && c.y === y && c.z === wz) {
                existsL = true;
                break;
              }
            }
            if (!existsL) {
              this.lavaCells.push({
                x: wx,
                y,
                z: wz,
                cx,
                cz,
                hash: hashCoord(wx, y, wz, 43),
                openSky: true,
              });
            }
          }
          continue;
        }
        if (b !== BlockType.WATER) continue;
        const above = world.getBlock(wx, y + 1, wz);

        if (above === BlockType.AIR && !foundTopWater) {
          foundTopWater = true;

          // Compute exact same directional flow vector as PhysicsEngine.moveEntity
          const airXP = world.getBlock(wx + 1, y, wz) === BlockType.AIR || world.getBlock(wx + 1, y - 1, wz) === BlockType.AIR;
          const airXN = world.getBlock(wx - 1, y, wz) === BlockType.AIR || world.getBlock(wx - 1, y - 1, wz) === BlockType.AIR;
          const airZP = world.getBlock(wx, y, wz + 1) === BlockType.AIR || world.getBlock(wx, y - 1, wz + 1) === BlockType.AIR;
          const airZN = world.getBlock(wx, y, wz - 1) === BlockType.AIR || world.getBlock(wx, y - 1, wz - 1) === BlockType.AIR;
          const fx = (airXP ? 1 : 0) - (airXN ? 1 : 0);
          const fz = (airZP ? 1 : 0) - (airZN ? 1 : 0);
          const isEdge =
            (airXP && world.getBlock(wx + 1, y - 1, wz) === BlockType.AIR) ||
            (airXN && world.getBlock(wx - 1, y - 1, wz) === BlockType.AIR) ||
            (airZP && world.getBlock(wx, y - 1, wz + 1) === BlockType.AIR) ||
            (airZN && world.getBlock(wx, y - 1, wz - 1) === BlockType.AIR);

          const h = hashCoord(wx, y, wz, 7);

          // Add or refresh surface cell
          let existsS = false;
          for (let i = 0; i < this.surfaceCells.length; i++) {
            const c = this.surfaceCells[i];
            if (c.x === wx && c.y === y && c.z === wz) {
              existsS = true;
              break;
            }
          }
          if (!existsS && this.surfaceCells.length < MAX_SURFACE_CELLS) {
            this.surfaceCells.push({
              x: wx,
              y,
              z: wz,
              cx,
              cz,
              hash: h,
              openSky: world.getBlock(wx, y + 2, wz) === BlockType.AIR,
            });
          } else if (!existsS && this.surfaceCells.length >= MAX_SURFACE_CELLS) {
            // Deterministic rotating replacement so nearby water stays populated
            const repIdx = Math.floor(h * MAX_SURFACE_CELLS);
            const cur = this.surfaceCells[repIdx];
            const curDist = (cur.x - px) ** 2 + (cur.z - pz) ** 2;
            const newDist = (wx - px) ** 2 + (wz - pz) ** 2;
            if (newDist < curDist) {
              cur.x = wx;
              cur.y = y;
              cur.z = wz;
              cur.cx = cx;
              cur.cz = cz;
              cur.hash = h;
              cur.openSky = world.getBlock(wx, y + 2, wz) === BlockType.AIR;
            }
          }

          // Track directional flowing water cells
          if ((fx !== 0 || fz !== 0) && this.flowCells.length < MAX_FLOW_CELLS) {
            let existsF = false;
            for (let i = 0; i < this.flowCells.length; i++) {
              const c = this.flowCells[i];
              if (c.x === wx && c.y === y && c.z === wz) {
                c.fx = fx;
                c.fz = fz;
                c.isEdge = isEdge;
                existsF = true;
                break;
              }
            }
            if (!existsF) {
              this.flowCells.push({ x: wx, y, z: wz, cx, cz, fx, fz, isEdge, hash: h });
            }
          }
        }

        // Detect exposed vertical waterfall column (>= 2 blocks high with air face)
        const nXP = world.getBlock(wx + 1, y, wz) === BlockType.AIR;
        const nXN = world.getBlock(wx - 1, y, wz) === BlockType.AIR;
        const nZP = world.getBlock(wx, y, wz + 1) === BlockType.AIR;
        const nZN = world.getBlock(wx, y, wz - 1) === BlockType.AIR;
        if (nXP || nXN || nZP || nZN) {
          const below = world.getBlock(wx, y - 1, wz);
          if (below === BlockType.WATER) {
            // Walk down column to find base of waterfall
            let topY = y;
            while (topY < maxY && world.getBlock(wx, topY + 1, wz) === BlockType.WATER) {
              topY++;
            }
            let baseY = y - 1;
            let hitsWater = false;
            while (baseY > 1) {
              const bBelow = world.getBlock(wx, baseY - 1, wz);
              if (bBelow === BlockType.WATER) {
                // Check if this water block is part of a wider pool
                const poolSides =
                  (world.getBlock(wx + 1, baseY - 1, wz) === BlockType.WATER ? 1 : 0) +
                  (world.getBlock(wx - 1, baseY - 1, wz) === BlockType.WATER ? 1 : 0) +
                  (world.getBlock(wx, baseY - 1, wz + 1) === BlockType.WATER ? 1 : 0) +
                  (world.getBlock(wx, baseY - 1, wz - 1) === BlockType.WATER ? 1 : 0);
                if (poolSides >= 2) {
                  hitsWater = true;
                  break;
                }
                baseY--;
              } else {
                break;
              }
            }
            const fallHeight = topY - baseY + 1;
            if (fallHeight >= 2) {
              const outX = (nXP ? 1 : 0) - (nXN ? 1 : 0);
              const outZ = (nZP ? 1 : 0) - (nZN ? 1 : 0);
              let existsW = false;
              for (let i = 0; i < this.waterfallCells.length; i++) {
                const c = this.waterfallCells[i];
                if (c.x === wx && c.z === wz) {
                  c.topY = topY;
                  c.baseY = baseY;
                  c.height = fallHeight;
                  c.hitsWater = hitsWater;
                  existsW = true;
                  break;
                }
              }
              if (!existsW && this.waterfallCells.length < MAX_WATERFALL_CELLS) {
                this.waterfallCells.push({
                  x: wx,
                  z: wz,
                  cx,
                  cz,
                  topY,
                  baseY,
                  outX,
                  outZ,
                  height: fallHeight,
                  hitsWater,
                  hash: hashCoord(wx, baseY, wz, 29),
                });
              }
            }
            break; // Column already classified as waterfall
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Main Per-Frame Update
  // ---------------------------------------------------------------------------

  public update(
    dt: number,
    world: VoxelWorld,
    playerPos: THREE.Vector3,
    isUnderwater: boolean,
    sunDir: THREE.Vector3,
    weather: string = 'clear'
  ) {
    this.elapsedSec += dt;
    const density = this.profile.ambientDensity * this.densityScale;

    // 1. Time-sliced local water & lava feature discovery
    this.updateAmbientScan(world, playerPos);

    // 2. Water Surface Sparkles (sunlit & moonlight glints)
    if (this.ambientEnabled && this.profile.sparkleEnabled && this.surfaceCells.length > 0) {
      const sunFactor = Math.max(0.2, Math.min(1.0, sunDir.y * 1.15 + 0.2));
      this.sparkleAccum += dt * density * sunFactor * 16;
      const toSpawn = Math.min(6, Math.floor(this.sparkleAccum));
      this.sparkleAccum -= toSpawn;
      for (let s = 0; s < toSpawn; s++) {
        const idx = Math.floor(this.rand() * this.surfaceCells.length);
        const cell = this.surfaceCells[idx];
        if (!cell.openSky) continue;
        // Re-verify cell hasn't been covered or removed since scan
        if (
          world.getBlock(cell.x, cell.y, cell.z) !== BlockType.WATER ||
          world.getBlock(cell.x, cell.y + 1, cell.z) !== BlockType.AIR
        ) {
          this.surfaceCells.splice(idx, 1);
          continue;
        }
        const ox = 0.1 + hashCoord(cell.x, cell.y, cell.z, Math.floor(this.elapsedSec * 2 + s)) * 0.8;
        const oz = 0.1 + hashCoord(cell.x, cell.y, cell.z, Math.floor(this.elapsedSec * 2 + s + 11)) * 0.8;
        const warmSun = sunDir.y > 0.1;
        this.pushPoint(
          cell.x + ox,
          cell.y + WATER_SURFACE_OFFSET + 0.06,
          cell.z + oz,
          0,
          0.06 + this.rand() * 0.06,
          0,
          warmSun ? 0.94 : 0.72,
          warmSun ? 0.98 : 0.88,
          1.0,
          0.16 + this.rand() * 0.14,
          0.72 * sunFactor,
          0.5 + this.rand() * 0.45,
          0,
          ParticleKind.Sparkle,
          cell.hash * Math.PI * 2,
          -999,
          true,
          cell.cx,
          cell.cz
        );
      }
    }

    // 3. Directional Flowing Water Particles (respects PhysicsEngine edge/drop-off vector)
    if (this.flowCells.length > 0) {
      this.flowAccum += dt * density * 12;
      const toSpawn = Math.min(5, Math.floor(this.flowAccum));
      this.flowAccum -= toSpawn;
      for (let f = 0; f < toSpawn; f++) {
        const idx = Math.floor(this.rand() * this.flowCells.length);
        const cell = this.flowCells[idx];
        if (world.getBlock(cell.x, cell.y, cell.z) !== BlockType.WATER) {
          this.flowCells.splice(idx, 1);
          continue;
        }
        const mag = Math.hypot(cell.fx, cell.fz) || 1;
        const nx = cell.fx / mag;
        const nz = cell.fz / mag;
        const speed = cell.isEdge ? 1.55 : 0.95;
        this.pushPoint(
          cell.x + 0.25 + this.rand() * 0.5,
          cell.y + WATER_SURFACE_OFFSET + 0.04,
          cell.z + 0.25 + this.rand() * 0.5,
          nx * speed,
          cell.isEdge ? -0.35 : 0.02,
          nz * speed,
          0.78,
          0.94,
          1.0,
          cell.isEdge ? 0.14 : 0.11,
          cell.isEdge ? 0.65 : 0.48,
          cell.isEdge ? 0.62 : 0.72,
          cell.isEdge ? 5.2 : 0,
          ParticleKind.FlowStreak,
          0,
          -999,
          true,
          cell.cx,
          cell.cz
        );
      }
    }

    // 4. Waterfall Mist, Falling Spray & Pool Base Splashes
    if (this.waterfallCells.length > 0) {
      this.waterfallAccum += dt * density * 15;
      const toSpawn = Math.min(6, Math.floor(this.waterfallAccum));
      this.waterfallAccum -= toSpawn;
      for (let w = 0; w < toSpawn; w++) {
        const idx = Math.floor(this.rand() * this.waterfallCells.length);
        const wf = this.waterfallCells[idx];
        if (world.getBlock(wf.x, wf.topY, wf.z) !== BlockType.WATER) {
          this.waterfallCells.splice(idx, 1);
          continue;
        }
        const baseOutX = wf.outX !== 0 ? wf.outX : (this.rand() - 0.5) * 0.6;
        const baseOutZ = wf.outZ !== 0 ? wf.outZ : (this.rand() - 0.5) * 0.6;

        // Billowing soft mist cloud at base of waterfall
        this.pushPoint(
          wf.x + 0.5 + baseOutX * 0.58 + (this.rand() - 0.5) * 0.5,
          wf.baseY + 0.25 + this.rand() * 0.35,
          wf.z + 0.5 + baseOutZ * 0.58 + (this.rand() - 0.5) * 0.5,
          baseOutX * (0.35 + this.rand() * 0.45),
          0.35 + this.rand() * 0.55,
          baseOutZ * (0.35 + this.rand() * 0.45),
          0.86,
          0.95,
          1.0,
          0.75 + Math.min(0.65, wf.height * 0.08),
          0.30,
          1.0 + this.rand() * 0.65,
          -0.18,
          ParticleKind.Mist,
          0,
          -999,
          true,
          wf.cx,
          wf.cz
        );

        // Spray droplets bouncing up from waterfall base
        this.pushPoint(
          wf.x + 0.5 + baseOutX * 0.52 + (this.rand() - 0.5) * 0.4,
          wf.baseY + 0.22,
          wf.z + 0.5 + baseOutZ * 0.52 + (this.rand() - 0.5) * 0.4,
          baseOutX * (0.7 + this.rand() * 0.8),
          1.4 + this.rand() * 1.4,
          baseOutZ * (0.7 + this.rand() * 0.8),
          0.78,
          0.94,
          1.0,
          0.11 + this.rand() * 0.06,
          0.74,
          0.45 + this.rand() * 0.25,
          12.0,
          ParticleKind.Droplet,
          0,
          -999,
          true,
          wf.cx,
          wf.cz
        );

        // Periodic base ripple when waterfall strikes a pool
        if (wf.hitsWater && this.rand() < 0.35) {
          this.spawnRipple(
            wf.x + 0.5 + baseOutX * 0.6,
            wf.baseY - 1 + WATER_SURFACE_OFFSET,
            wf.z + 0.5 + baseOutZ * 0.6,
            0.22,
            1.45 + this.rand() * 0.5,
            1.1,
            0.42,
            0.84,
            0.96,
            1.0,
            true,
            wf.cx,
            wf.cz
          );
        }
      }
    }

    // 5. Ambient Rising Underwater Bubbles (richer when player is submerged!)
    if (isUnderwater || this.surfaceCells.length > 0) {
      const rate = isUnderwater ? 11.0 : 2.2;
      this.bubbleAccum += dt * density * rate;
      const toSpawn = Math.min(4, Math.floor(this.bubbleAccum));
      this.bubbleAccum -= toSpawn;
      for (let b = 0; b < toSpawn; b++) {
        if (isUnderwater) {
          const bx = playerPos.x + (this.rand() - 0.5) * 9.0;
          const by = playerPos.y - 2.5 + this.rand() * 3.8;
          const bz = playerPos.z + (this.rand() - 0.5) * 9.0;
          const ibx = Math.floor(bx);
          const iby = Math.floor(by);
          const ibz = Math.floor(bz);
          if (world.getBlock(ibx, iby, ibz) === BlockType.WATER) {
            this.spawnBubbles(world, bx, by, bz, 1);
          }
        } else if (this.surfaceCells.length > 0) {
          const cell = this.surfaceCells[Math.floor(this.rand() * this.surfaceCells.length)];
          if (
            (cell.x - playerPos.x) ** 2 + (cell.z - playerPos.z) ** 2 < 144 &&
            world.getBlock(cell.x, cell.y - 1, cell.z) === BlockType.WATER
          ) {
            this.pushPoint(
              cell.x + 0.2 + this.rand() * 0.6,
              cell.y - 0.85,
              cell.z + 0.2 + this.rand() * 0.6,
              (this.rand() - 0.5) * 0.08,
              0.55 + this.rand() * 0.45,
              (this.rand() - 0.5) * 0.08,
              0.72,
              0.92,
              1.0,
              0.10 + this.rand() * 0.06,
              0.68,
              1.5 + this.rand() * 0.6,
              -0.15,
              ParticleKind.Bubble,
              this.rand() * Math.PI * 2,
              cell.y + WATER_SURFACE_OFFSET,
              true,
              cell.cx,
              cell.cz
            );
          }
        }
      }
    }

    // 6. Raindrops hitting open-sky water surface create crisp circular ripples
    if ((weather === 'rain' || weather === 'thunder') && this.surfaceCells.length > 0) {
      const rainRate = weather === 'thunder' ? 18 : 11;
      this.rainRippleAccum += dt * density * rainRate;
      const drops = Math.min(5, Math.floor(this.rainRippleAccum));
      this.rainRippleAccum -= drops;
      for (let i = 0; i < drops; i++) {
        const cell = this.surfaceCells[Math.floor(this.rand() * this.surfaceCells.length)];
        if (!cell.openSky) continue;
        const dSq = (cell.x - playerPos.x) ** 2 + (cell.z - playerPos.z) ** 2;
        if (dSq > 196) continue;
        this.spawnRipple(
          cell.x + 0.15 + this.rand() * 0.7,
          cell.y + WATER_SURFACE_OFFSET,
          cell.z + 0.15 + this.rand() * 0.7,
          0.08,
          0.62 + this.rand() * 0.28,
          0.55 + this.rand() * 0.2,
          0.46,
          0.82,
          0.94,
          1.0,
          true,
          cell.cx,
          cell.cz
        );
      }
    }

    // 6b. Ambient Rising Lava Embers (reuses single Points pool, zero extra draw calls)
    if (this.ambientEnabled && this.lavaCells.length > 0) {
      this.emberAccum += dt * density * 5.2;
      const toSpawn = Math.min(3, Math.floor(this.emberAccum));
      this.emberAccum -= toSpawn;
      for (let e = 0; e < toSpawn; e++) {
        const idx = Math.floor(this.rand() * this.lavaCells.length);
        const cell = this.lavaCells[idx];
        if (
          world.getBlock(cell.x, cell.y, cell.z) !== BlockType.LAVA ||
          world.getBlock(cell.x, cell.y + 1, cell.z) !== BlockType.AIR
        ) {
          this.lavaCells.splice(idx, 1);
          continue;
        }
        const warm = this.rand();
        this.pushPoint(
          cell.x + 0.15 + this.rand() * 0.7,
          cell.y + 0.96,
          cell.z + 0.15 + this.rand() * 0.7,
          (this.rand() - 0.5) * 0.25,
          0.65 + this.rand() * 0.85,
          (this.rand() - 0.5) * 0.25,
          1.0,
          0.38 + warm * 0.44,
          0.06 + warm * 0.14,
          0.075 + this.rand() * 0.055,
          0.92,
          1.0 + this.rand() * 0.9,
          -0.25,
          ParticleKind.Ember,
          this.rand() * Math.PI * 2,
          -999,
          true,
          cell.cx,
          cell.cz
        );
      }
    }

    // 7. Integrate active point particles in-place (zero allocations)
    for (let i = this.pActiveCount - 1; i >= 0; i--) {
      const age = this.pAge[i] + dt;
      const life = this.pLife[i];
      if (age >= life) {
        this.swapRemovePoint(i);
        continue;
      }
      this.pAge[i] = age;
      const t = age / life;
      const i3 = i * 3;
      const kind = this.kindArr[i];

      let vy = this.pVy[i] - this.pGravity[i] * dt;
      this.pVy[i] = vy;

      let nx = this.posArr[i3] + this.pVx[i] * dt;
      let ny = this.posArr[i3 + 1] + vy * dt;
      let nz = this.posArr[i3 + 2] + this.pVz[i] * dt;

      if (kind === ParticleKind.Bubble) {
        // Gentle sinusoidal wobble as bubbles rise toward the surface
        const wobble = Math.sin(this.elapsedSec * 5.2 + this.pPhase[i]) * 0.22;
        nx += wobble * dt;
        nz += Math.cos(this.elapsedSec * 4.4 + this.pPhase[i]) * 0.22 * dt;
        // Pop bubble cleanly when breaching water surface
        if (this.pSurfaceY[i] > -500 && ny >= this.pSurfaceY[i]) {
          this.swapRemovePoint(i);
          continue;
        }
        this.alphaArr[i] = this.pBaseAlpha[i] * (t < 0.15 ? t / 0.15 : 1.0 - t * 0.45);
        this.sizeArr[i] = this.pBaseSize[i] * (0.85 + t * 0.35);
      } else if (kind === ParticleKind.Sparkle) {
        // Crisp bell-curve twinkle
        const twinkle = Math.sin(t * Math.PI);
        const shimmer = 0.72 + 0.28 * Math.sin(this.elapsedSec * 11.0 + this.pPhase[i]);
        this.alphaArr[i] = this.pBaseAlpha[i] * twinkle * shimmer;
        this.sizeArr[i] = this.pBaseSize[i] * (0.55 + twinkle * 0.75);
      } else if (kind === ParticleKind.Mist) {
        this.pVx[i] *= Math.exp(-1.6 * dt);
        this.pVz[i] *= Math.exp(-1.6 * dt);
        this.alphaArr[i] = this.pBaseAlpha[i] * Math.sin(t * Math.PI) * (1.0 - t * 0.25);
        this.sizeArr[i] = this.pBaseSize[i] * (0.8 + t * 1.15);
      } else if (kind === ParticleKind.FlowStreak) {
        this.alphaArr[i] = this.pBaseAlpha[i] * Math.sin(t * Math.PI);
        this.sizeArr[i] = this.pBaseSize[i] * (0.9 + 0.2 * Math.sin(t * Math.PI));
      } else if (kind === ParticleKind.Ember) {
        nx += Math.sin(this.elapsedSec * 4.2 + this.pPhase[i]) * 0.28 * dt;
        nz += Math.cos(this.elapsedSec * 3.7 + this.pPhase[i]) * 0.28 * dt;
        const flicker = 0.72 + 0.28 * Math.sin(this.elapsedSec * 16.0 + this.pPhase[i]);
        this.alphaArr[i] = this.pBaseAlpha[i] * Math.sin(t * Math.PI) * flicker;
        this.sizeArr[i] = this.pBaseSize[i] * (1.0 - t * 0.45);
      } else {
        // Droplet hits water surface → miniature pop/retire
        if (vy < 0 && this.pSurfaceY[i] > -500 && ny <= this.pSurfaceY[i]) {
          this.swapRemovePoint(i);
          continue;
        }
        this.alphaArr[i] = this.pBaseAlpha[i] * (1.0 - t * t);
      }

      this.posArr[i3] = nx;
      this.posArr[i3 + 1] = ny;
      this.posArr[i3 + 2] = nz;
    }

    // Upload active particle slice to GPU
    this.pointGeometry.setDrawRange(0, this.pActiveCount);
    if (this.pActiveCount > 0) {
      this.posAttr.needsUpdate = true;
      this.colAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.kindAttr.needsUpdate = true;
    }

    // 8. Integrate expanding circular surface ripples
    for (let i = this.rActiveCount - 1; i >= 0; i--) {
      const age = this.rAge[i] + dt;
      const life = this.rLife[i];
      if (age >= life) {
        this.swapRemoveRipple(i);
        continue;
      }
      this.rAge[i] = age;
      const t = age / life;
      // Fast initial expansion easing into calm gentle drift
      const ease = 1.0 - (1.0 - t) * (1.0 - t);
      const radius = this.rStartRadius[i] + (this.rEndRadius[i] - this.rStartRadius[i]) * ease;
      const alpha = this.rBaseAlpha[i] * (t < 0.12 ? t / 0.12 : (1.0 - t) * (1.0 - t));
      this.rippleAlphaArr[i] = alpha;

      this.scratchPos.set(this.rX[i], this.rY[i], this.rZ[i]);
      this.scratchScale.set(radius, 1, radius);
      this.scratchMat.compose(this.scratchPos, this.scratchQuat, this.scratchScale);
      this.rippleMesh.setMatrixAt(i, this.scratchMat);
    }

    this.rippleMesh.count = this.rActiveCount;
    if (this.rActiveCount > 0) {
      this.rippleMesh.instanceMatrix.needsUpdate = true;
      this.rippleAlphaAttr.needsUpdate = true;
      this.rippleColorAttr.needsUpdate = true;
    }
  }
}
