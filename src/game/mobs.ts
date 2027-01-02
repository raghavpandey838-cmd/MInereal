/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import {
  MobEntity,
  MobType,
  ArrowEntity,
  EnderPearlEntity,
  DragonFireballEntity,
  GameMode,
  BlockType,
  RemoteMobState,
  RemoteProjectileState,
  RemoteItemDropState,
} from './types';
import { VoxelWorld } from './world';
import { PhysicsEngine } from './physics';
import { TextureManager } from './textures';
import { BLOCK_DEFS, ITEM_TO_BLOCK } from './constants';
import {
  buildMobFaceTexture,
  buildProceduralTexturePair,
  getCachedBoxGeometry,
  isCachedSharedGeometry,
  ProceduralPattern,
} from './proceduralMaterials';

interface ParticleItem {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  color: THREE.Color;
}

interface PrimedTNT {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
  mesh: THREE.Mesh;
  remoteOnly?: boolean;
}

interface FallingBlock {
  id: string;
  type: BlockType;
  x: number;
  y: number;
  z: number;
  vy: number;
  mesh: THREE.Mesh;
}

interface TransientFX {
  obj: THREE.Object3D;
  life: number;
  maxLife: number;
}

function setAtlasBoxUVs(geom: THREE.BoxGeometry, topTile: number, bottomTile: number, sideTile: number) {
  const uv = geom.attributes.uv;
  if (!uv) return;
  const faceTiles = [sideTile, sideTile, topTile, bottomTile, sideTile, sideTile];
  for (let face = 0; face < 6; face++) {
    const { uMin, uMax, vMin, vMax } = TextureManager.getTileUV(faceTiles[face]);
    const base = face * 4;
    uv.setXY(base + 0, uMin, vMax);
    uv.setXY(base + 1, uMax, vMax);
    uv.setXY(base + 2, uMin, vMin);
    uv.setXY(base + 3, uMax, vMin);
  }
  uv.needsUpdate = true;
}

/** Merge several small geometries with flat RGB vertex colors into one single-draw BufferGeometry. */
function buildColoredCompositeGeometry(
  parts: { geom: THREE.BufferGeometry; color: number; x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number }[]
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const tmpColor = new THREE.Color();
  const mat4 = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const posV = new THREE.Vector3();
  const scaleV = new THREE.Vector3(1, 1, 1);

  for (const part of parts) {
    const g = part.geom.index ? part.geom.toNonIndexed() : part.geom.clone();
    euler.set(part.rx ?? 0, part.ry ?? 0, part.rz ?? 0);
    quat.setFromEuler(euler);
    posV.set(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    mat4.compose(posV, quat, scaleV);
    g.applyMatrix4(mat4);

    const pAttr = g.attributes.position as THREE.BufferAttribute;
    const nAttr = g.attributes.normal as THREE.BufferAttribute;
    tmpColor.setHex(part.color);
    for (let i = 0; i < pAttr.count; i++) {
      positions.push(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i));
      normals.push(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    g.dispose();
    part.geom.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  out.computeBoundingSphere();
  return out;
}

const MAX_PARTICLES = 128;
const PARTICLE_GEOM = new THREE.BoxGeometry(0.11, 0.11, 0.11);
const PARTICLE_MAT = new THREE.MeshBasicMaterial({ color: 0xffffff });
const ARROW_GEOM = buildColoredCompositeGeometry([
  // Wooden shaft
  { geom: new THREE.CylinderGeometry(0.024, 0.024, 0.56, 5), color: 0x9a6b38, y: 0 },
  // Broadhead steel tip
  { geom: new THREE.ConeGeometry(0.058, 0.16, 4), color: 0xcbd5e1, y: 0.34, ry: Math.PI / 4 },
  // Rear feather fletching cross vanes
  { geom: new THREE.BoxGeometry(0.15, 0.14, 0.012), color: 0xf8fafc, y: -0.22 },
  { geom: new THREE.BoxGeometry(0.012, 0.14, 0.15), color: 0xe2e8f0, y: -0.22 },
]);
const ARROW_PLAYER_MAT = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  vertexColors: true,
  roughness: 0.58,
  metalness: 0.25,
});
const ARROW_MOB_MAT = new THREE.MeshStandardMaterial({
  color: 0xd6d3d1,
  vertexColors: true,
  roughness: 0.65,
  metalness: 0.18,
});
const PEARL_GEOM = new THREE.SphereGeometry(0.18, 8, 8);
const PEARL_MAT = new THREE.MeshStandardMaterial({
  color: 0x059669,
  emissive: 0x064e3b,
  roughness: 0.2,
  metalness: 0.3,
});
const FIREBALL_GEOM = new THREE.SphereGeometry(0.32, 8, 8);
const DRAGON_FIREBALL_MAT = new THREE.MeshStandardMaterial({
  color: 0xd946ef,
  emissive: 0xa21caf,
  emissiveIntensity: 2.0,
  roughness: 0.2,
});
const WITHER_SKULL_MAT = new THREE.MeshStandardMaterial({
  color: 0x1e293b,
  emissive: 0x38bdf8,
  emissiveIntensity: 1.5,
  roughness: 0.35,
});
const PLAYER_FIREBALL_MAT = new THREE.MeshStandardMaterial({
  color: 0xf97316,
  emissive: 0xea580c,
  emissiveIntensity: 2.2,
  roughness: 0.2,
});
const SONIC_BOOM_GEOM = new THREE.TorusGeometry(0.55, 0.11, 6, 14);
const SONIC_BOOM_MAT = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.9 });
const TNT_GEOM = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const FALL_BLOCK_GEOM_SAND = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const FALL_BLOCK_GEOM_GRAVEL = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const LIGHTNING_SEG_GEOM = new THREE.BoxGeometry(0.24, 1.0, 0.24);
const LIGHTNING_MAT = new THREE.MeshBasicMaterial({ color: 0x99f6e4 });
const GRAPPLE_MAT = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
const UP_AXIS = new THREE.Vector3(0, 1, 0);

const ITEM_DROP_CARD_GEOM = new THREE.PlaneGeometry(0.38, 0.38);
const ITEM_DROP_BLOCK_GEOMS = new Map<BlockType, THREE.BoxGeometry>();
let atlasUVsInitialized = false;

// Lazy atlas-backed PBR materials (kept refreshed if TextureManager resets shared textures)
let cachedAtlasMapRef: THREE.Texture | null = null;
let sharedAtlasSolidMat: THREE.MeshStandardMaterial | null = null;
let sharedAtlasTransparentMat: THREE.MeshStandardMaterial | null = null;
let sharedTntFlashMat: THREE.MeshStandardMaterial | null = null;

function ensureStaticAtlasUVs() {
  if (atlasUVsInitialized) return;
  atlasUVsInitialized = true;
  const sandDef = BLOCK_DEFS[BlockType.SAND];
  const gravelDef = BLOCK_DEFS[BlockType.GRAVEL];
  const tntDef = BLOCK_DEFS[BlockType.TNT];
  if (sandDef) setAtlasBoxUVs(FALL_BLOCK_GEOM_SAND, sandDef.topTile, sandDef.bottomTile, sandDef.sideTile);
  if (gravelDef) setAtlasBoxUVs(FALL_BLOCK_GEOM_GRAVEL, gravelDef.topTile, gravelDef.bottomTile, gravelDef.sideTile);
  if (tntDef) setAtlasBoxUVs(TNT_GEOM, tntDef.topTile, tntDef.bottomTile, tntDef.sideTile);
}

function getSharedAtlasMaterials(): {
  solid: THREE.MeshStandardMaterial;
  transparent: THREE.MeshStandardMaterial;
  tntFlash: THREE.MeshStandardMaterial;
} {
  ensureStaticAtlasUVs();
  const map = TextureManager.getAtlasTexture();
  if (!sharedAtlasSolidMat || !sharedAtlasTransparentMat || !sharedTntFlashMat || cachedAtlasMapRef !== map) {
    cachedAtlasMapRef = map;
    const normalMap = TextureManager.getNormalTexture();
    const roughnessMap = TextureManager.getRoughnessTexture();
    const metalnessMap = TextureManager.getMetalnessTexture();
    const emissiveMap = TextureManager.getEmissiveTexture();

    sharedAtlasSolidMat = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap,
      roughness: 1.0,
      metalnessMap,
      metalness: 1.0,
      emissive: 0xffffff,
      emissiveMap,
      emissiveIntensity: 0.85,
      envMapIntensity: 0.22,
    });
    sharedAtlasTransparentMat = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap,
      roughness: 1.0,
      metalnessMap,
      metalness: 1.0,
      emissive: 0xffffff,
      emissiveMap,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.84,
      envMapIntensity: 0.22,
    });
    sharedTntFlashMat = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      roughnessMap,
      roughness: 0.72,
      emissive: 0xffe4e6,
      emissiveIntensity: 1.35,
    });
    SHARED_MATS.add(sharedAtlasSolidMat);
    SHARED_MATS.add(sharedAtlasTransparentMat);
    SHARED_MATS.add(sharedTntFlashMat);
  }
  return {
    solid: sharedAtlasSolidMat,
    transparent: sharedAtlasTransparentMat,
    tntFlash: sharedTntFlashMat,
  };
}

function getBlockItemDropGeometry(blockType: BlockType): THREE.BoxGeometry {
  let geom = ITEM_DROP_BLOCK_GEOMS.get(blockType);
  if (!geom) {
    geom = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    const def = BLOCK_DEFS[blockType];
    if (def) {
      setAtlasBoxUVs(geom, def.topTile, def.bottomTile, def.sideTile);
    }
    ITEM_DROP_BLOCK_GEOMS.set(blockType, geom);
    SHARED_GEOMS.add(geom);
  }
  return geom;
}

// Module-level shared resources reused across EntityManager instances; never dispose per-instance
const SHARED_GEOMS = new Set<THREE.BufferGeometry>([
  PARTICLE_GEOM,
  ARROW_GEOM,
  PEARL_GEOM,
  FIREBALL_GEOM,
  SONIC_BOOM_GEOM,
  TNT_GEOM,
  FALL_BLOCK_GEOM_SAND,
  FALL_BLOCK_GEOM_GRAVEL,
  LIGHTNING_SEG_GEOM,
  ITEM_DROP_CARD_GEOM,
]);
const SHARED_MATS = new Set<THREE.Material>([
  PARTICLE_MAT,
  ARROW_PLAYER_MAT,
  ARROW_MOB_MAT,
  PEARL_MAT,
  DRAGON_FIREBALL_MAT,
  WITHER_SKULL_MAT,
  PLAYER_FIREBALL_MAT,
  SONIC_BOOM_MAT,
  LIGHTNING_MAT,
  GRAPPLE_MAT,
]);

const MOB_MAT_CACHE = new Map<string, THREE.MeshStandardMaterial>();
const MOB_BASIC_MAT_CACHE = new Map<number, THREE.MeshBasicMaterial>();
const MOB_FACE_MAT_CACHE = new Map<string, THREE.MeshStandardMaterial[]>();
const MOB_TEX_CACHE = new Map<string, THREE.DataTexture>();

function getMobPbrMat(
  pattern: ProceduralPattern,
  hex: number,
  seed: number,
  roughness = 0.85,
  metalness = 0.04,
  bumpScale = 0.035
): THREE.MeshStandardMaterial {
  const key = `${pattern}_${hex.toString(16)}_${seed}_${roughness}_${metalness}_${bumpScale}`;
  let mat = MOB_MAT_CACHE.get(key);
  if (!mat) {
    const pair = buildProceduralTexturePair(pattern, hex, seed);
    MOB_TEX_CACHE.set(`${key}_m`, pair.map);
    MOB_TEX_CACHE.set(`${key}_b`, pair.bumpMap);
    mat = new THREE.MeshStandardMaterial({
      map: pair.map,
      bumpMap: pair.bumpMap,
      bumpScale,
      roughness,
      metalness,
    });
    MOB_MAT_CACHE.set(key, mat);
    SHARED_MATS.add(mat);
  }
  return mat;
}

function getMobFaceMats(
  kind: string,
  baseHex: number,
  sideMat: THREE.MeshStandardMaterial,
  roughness = 0.84
): THREE.MeshStandardMaterial[] {
  const key = `${kind}_${baseHex.toString(16)}_${roughness}`;
  let mats = MOB_FACE_MAT_CACHE.get(key);
  if (!mats) {
    const faceTex = buildMobFaceTexture(kind, baseHex);
    MOB_TEX_CACHE.set(`face_${key}`, faceTex);
    const faceMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness,
      metalness: 0.02,
    });
    SHARED_MATS.add(faceMat);
    // BoxGeometry face order: +X, -X, +Y, -Y, +Z (front), -Z
    mats = [sideMat, sideMat, sideMat, sideMat, faceMat, sideMat];
    MOB_FACE_MAT_CACHE.set(key, mats);
  }
  return mats;
}

function getMobGlowMat(
  color: number,
  emissive: number,
  emissiveIntensity: number,
  roughness = 0.3
): THREE.MeshStandardMaterial {
  const key = `glow_${color.toString(16)}_${emissive.toString(16)}_${emissiveIntensity}`;
  let mat = MOB_MAT_CACHE.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity,
      roughness,
    });
    MOB_MAT_CACHE.set(key, mat);
    SHARED_MATS.add(mat);
  }
  return mat;
}

function getMobBasicMat(color: number): THREE.MeshBasicMaterial {
  let mat = MOB_BASIC_MAT_CACHE.get(color);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color });
    MOB_BASIC_MAT_CACHE.set(color, mat);
    SHARED_MATS.add(mat);
  }
  return mat;
}

function mobBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material | THREE.Material[],
  x = 0,
  y = 0,
  z = 0,
  noShadow = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(getCachedBoxGeometry(w, h, d, 1.0), mat);
  mesh.position.set(x, y, z);
  if (noShadow) mesh.userData.noShadow = true;
  return mesh;
}

function disposeEntityObject(root: THREE.Object3D, protectedMats?: Set<THREE.Material>) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const renderable = obj as THREE.Mesh | THREE.Line;
    const geom = renderable.geometry;
    if (geom && !SHARED_GEOMS.has(geom) && !isCachedSharedGeometry(geom) && !disposedGeoms.has(geom)) {
      geom.dispose();
      disposedGeoms.add(geom);
    }
    const mat = renderable.material;
    if (!mat) return;
    const mats = Array.isArray(mat) ? mat : [mat];
    for (const m of mats) {
      if (!SHARED_MATS.has(m) && !protectedMats?.has(m) && !disposedMats.has(m)) {
        m.dispose();
        disposedMats.add(m);
      }
    }
  });
}

export class EntityManager {
  public scene: THREE.Scene;
  private disposed = false;
  public mobs: Map<
    string,
    {
      entity: MobEntity;
      mesh: THREE.Group;
      hurtTimer: number;
      walkPhase: number;
      wasInWater: boolean;
      legL: THREE.Object3D | null;
      legR: THREE.Object3D | null;
      wingL: THREE.Object3D | null;
      wingR: THREE.Object3D | null;
      armL: THREE.Object3D | null;
      armR: THREE.Object3D | null;
      halo: THREE.Object3D | null;
      targetX?: number;
      targetY?: number;
      targetZ?: number;
      targetYaw?: number;
      lastHurtSeq?: number;
    }
  > = new Map();
  public arrows: Map<string, { entity: ArrowEntity; mesh: THREE.Mesh }> = new Map();
  public enderPearls: Map<string, { entity: EnderPearlEntity; mesh: THREE.Mesh }> = new Map();
  public fireballs: Map<string, { entity: DragonFireballEntity; mesh: THREE.Mesh }> = new Map();
  public remoteProjectiles: Map<
    string,
    { state: RemoteProjectileState; mesh: THREE.Mesh; targetX: number; targetY: number; targetZ: number; age: number }
  > = new Map();
  public itemDrops: Map<
    string,
    {
      state: RemoteItemDropState;
      mesh: THREE.Mesh;
      targetX: number;
      targetY: number;
      targetZ: number;
      bobPhase: number;
    }
  > = new Map();
  private itemDropMaterials: Map<string, THREE.MeshStandardMaterial> = new Map();
  private retainedAtlas = false;
  public primedTNTs: Map<string, PrimedTNT> = new Map();
  public fallingBlocks: Map<string, FallingBlock> = new Map();
  private transientFX: TransientFX[] = [];
  public particlePoolMesh: THREE.InstancedMesh;
  private activeParticles: ParticleItem[] = [];
  private particleColors: Map<string, THREE.Color> = new Map();
  private particleDummy = new THREE.Object3D();
  private scratchPos = new THREE.Vector3();
  private scratchVel = new THREE.Vector3();
  private scratchDir = new THREE.Vector3();
  private scratchKb = new THREE.Vector3();
  private scratchAim = new THREE.Vector3();
  public onDragonDefeated?: () => void;
  public onBossDefeated?: (type: MobType, x: number, y: number, z: number) => void;
  public onExplosion?: (x: number, y: number, z: number) => void;
  public onSplash?: (x: number, y: number, z: number, intensity: number, isExit?: boolean) => void;
  public onMobSound?: (type: MobEntity['type']) => void;
  public onSonicBoom?: () => void;
  public onFireballShoot?: () => void;
  public isMultiplayer: boolean = false;
  public onBlocksChanged?: (
    changes: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[],
    source: 'gravity' | 'build'
  ) => void;
  public onTntIgniteRequested?: (x: number, y: number, z: number) => void;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.particlePoolMesh = new THREE.InstancedMesh(PARTICLE_GEOM, PARTICLE_MAT, MAX_PARTICLES);
    this.particlePoolMesh.count = 0;
    this.particlePoolMesh.frustumCulled = false;
    this.particlePoolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.particlePoolMesh);
  }

  private ensureAtlasRetained() {
    if (!this.retainedAtlas) {
      this.retainedAtlas = true;
      TextureManager.retain();
    }
  }

  public spawnMob(type: MobEntity['type'], x: number, y: number, z: number): MobEntity {
    const id = Math.random().toString(36).substring(2, 9);
    const isHostile = ['zombie', 'skeleton', 'creeper', 'spider', 'enderman', 'ender_dragon', 'wither', 'warden'].includes(type);
    const maxHealth =
      type === 'wither'
        ? 300
        : type === 'warden'
        ? 260
        : type === 'ender_dragon'
        ? 200
        : type === 'iron_golem'
        ? 120
        : type === 'enderman'
        ? 40
        : 20;

    const entity: MobEntity = {
      id,
      type,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.random() * Math.PI * 2,
      pitch: 0,
      health: maxHealth,
      maxHealth,
      isHostile,
      attackCooldown: 0,
      stateTimer: 1.5 + Math.random() * 2.5,
    };

    const mesh = this.createMobMesh(type);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);

    this.mobs.set(id, {
      entity,
      mesh,
      hurtTimer: 0,
      walkPhase: Math.random() * 6,
      wasInWater: false,
      legL: mesh.getObjectByName('legL') || null,
      legR: mesh.getObjectByName('legR') || null,
      wingL: mesh.getObjectByName('wingL') || null,
      wingR: mesh.getObjectByName('wingR') || null,
      armL: mesh.getObjectByName('armL') || null,
      armR: mesh.getObjectByName('armR') || null,
      halo: mesh.getObjectByName('halo') || null,
    });
    return entity;
  }

  private createMobMesh(type: MobEntity['type']): THREE.Group {
    const group = new THREE.Group();

    if (type === 'ender_dragon') {
      const darkMat = getMobPbrMat('scales', 0x161622, 101, 0.56, 0.24, 0.05);
      const spineMat = getMobPbrMat('bone', 0x3b4252, 102, 0.45, 0.35, 0.04);
      const membraneMat = getMobPbrMat('leather', 0x231b2e, 103, 0.72, 0.08, 0.03);
      const purpleMat = getMobGlowMat(0xe879f9, 0xa21caf, 1.4, 0.25);

      const head = mobBox(1.4, 1.2, 2.0, darkMat, 0, 0.4, 2.8);
      const snout = mobBox(0.95, 0.46, 0.96, darkMat, 0, 0.34, 4.02);
      const jaw = mobBox(0.86, 0.2, 0.88, spineMat, 0, 0.02, 3.94);
      jaw.rotation.x = 0.14;
      const hornL = mobBox(0.22, 0.65, 0.22, spineMat, -0.45, 1.15, 2.15);
      hornL.rotation.x = -0.35;
      const hornR = mobBox(0.22, 0.65, 0.22, spineMat, 0.45, 1.15, 2.15);
      hornR.rotation.x = -0.35;
      const eyeL = mobBox(0.22, 0.16, 0.2, purpleMat, -0.62, 0.58, 3.45, true);
      const eyeR = mobBox(0.22, 0.16, 0.2, purpleMat, 0.62, 0.58, 3.45, true);
      const body = mobBox(2.0, 1.6, 3.8, darkMat, 0, 0, 0);
      const belly = mobBox(1.64, 0.28, 3.4, spineMat, 0, -0.82, 0);
      const neck = mobBox(0.82, 0.82, 1.45, darkMat, 0, 0.2, 1.9);
      const crest = mobBox(0.32, 0.46, 3.0, spineMat, 0, 0.98, 0);

      const wingL = new THREE.Group();
      wingL.name = 'wingL';
      wingL.position.set(-1.0, 0.72, 0.2);
      wingL.add(
        mobBox(3.6, 0.22, 0.24, spineMat, -1.8, 0.04, 0.92),
        mobBox(3.5, 0.08, 2.35, membraneMat, -1.85, -0.02, -0.2),
        mobBox(0.16, 0.14, 2.1, spineMat, -2.5, 0.02, -0.1)
      );
      const wingR = new THREE.Group();
      wingR.name = 'wingR';
      wingR.position.set(1.0, 0.72, 0.2);
      wingR.add(
        mobBox(3.6, 0.22, 0.24, spineMat, 1.8, 0.04, 0.92),
        mobBox(3.5, 0.08, 2.35, membraneMat, 1.85, -0.02, -0.2),
        mobBox(0.16, 0.14, 2.1, spineMat, 2.5, 0.02, -0.1)
      );
      const tail = mobBox(0.82, 0.78, 3.2, darkMat, 0, 0, -3.2);
      const tailRidge = mobBox(0.24, 0.34, 2.6, spineMat, 0, 0.5, -3.1);
      group.add(head, snout, jaw, hornL, hornR, eyeL, eyeR, neck, body, belly, crest, wingL, wingR, tail, tailRidge);
    } else if (type === 'wither') {
      const darkBone = getMobPbrMat('bone', 0x1e2028, 111, 0.52, 0.28, 0.045);
      const ribMat = getMobPbrMat('metal', 0x454a54, 112, 0.48, 0.42, 0.035);
      const eyeMat = getMobGlowMat(0x67e8f9, 0x06b6d4, 1.8, 0.25);

      const spine = mobBox(0.46, 2.1, 0.46, darkBone, 0, 1.1, 0);
      const shoulders = mobBox(2.34, 0.38, 0.5, ribMat, 0, 2.0, 0);
      for (let r = 0; r < 3; r++) {
        group.add(mobBox(1.42, 0.18, 0.42, ribMat, 0, 0.8 + r * 0.4, 0));
      }
      const centerHead = mobBox(0.86, 0.86, 0.86, darkBone, 0, 2.55, 0.12);
      const leftHead = mobBox(0.62, 0.62, 0.62, darkBone, -0.98, 2.35, 0.08);
      const rightHead = mobBox(0.62, 0.62, 0.62, darkBone, 0.98, 2.35, 0.08);
      const eyeC = mobBox(0.56, 0.14, 0.06, eyeMat, 0, 2.6, 0.56, true);
      const eyeL = mobBox(0.42, 0.12, 0.06, eyeMat, -0.98, 2.4, 0.4, true);
      const eyeR = mobBox(0.42, 0.12, 0.06, eyeMat, 0.98, 2.4, 0.4, true);
      const mouthC = mobBox(0.42, 0.1, 0.06, getMobBasicMat(0x0b0b0f), 0, 2.3, 0.56, true);
      const halo = new THREE.Group();
      halo.name = 'halo';
      halo.position.set(0, 1.4, 0);
      for (let s = 0; s < 4; s++) {
        const ang = (s / 4) * Math.PI * 2;
        halo.add(mobBox(0.22, 0.78, 0.22, eyeMat, Math.cos(ang) * 1.65, 0, Math.sin(ang) * 1.65, true));
      }
      group.add(spine, shoulders, centerHead, leftHead, rightHead, eyeC, eyeL, eyeR, mouthC, halo);
    } else if (type === 'warden') {
      const sculkMat = getMobPbrMat('sculk', 0x0b2532, 121, 0.72, 0.18, 0.055);
      const boneMat = getMobPbrMat('bone', 0xd6d3d1, 122, 0.52, 0.06, 0.04);
      const glowMat = getMobGlowMat(0x22d3ee, 0x0891b2, 1.7, 0.28);

      const head = mobBox(0.96, 0.86, 0.78, sculkMat, 0, 2.45, 0);
      const mouth = mobBox(0.46, 0.16, 0.08, getMobBasicMat(0x07131a), 0, 2.28, 0.39, true);
      const hornL = mobBox(0.22, 0.68, 0.16, glowMat, -0.62, 2.86, 0, true);
      hornL.rotation.z = 0.28;
      const hornR = mobBox(0.22, 0.68, 0.16, glowMat, 0.62, 2.86, 0, true);
      hornR.rotation.z = -0.28;
      const torso = mobBox(1.18, 1.18, 0.72, sculkMat, 0, 1.48, 0);
      const core = mobBox(0.56, 0.56, 0.76, glowMat, 0, 1.52, 0.02, true);
      const rib1 = mobBox(1.06, 0.14, 0.78, boneMat, 0, 1.84, 0);
      const rib2 = mobBox(0.96, 0.11, 0.76, boneMat, 0, 1.24, 0);
      const armL = mobBox(0.36, 1.25, 0.36, sculkMat, -0.82, 1.4, 0.1);
      armL.name = 'armL';
      const armR = mobBox(0.36, 1.25, 0.36, sculkMat, 0.82, 1.4, 0.1);
      armR.name = 'armR';
      const legL = mobBox(0.42, 0.88, 0.45, sculkMat, -0.32, 0.44, 0);
      legL.name = 'legL';
      const legR = mobBox(0.42, 0.88, 0.45, sculkMat, 0.32, 0.44, 0);
      legR.name = 'legR';
      group.add(head, mouth, hornL, hornR, torso, core, rib1, rib2, armL, armR, legL, legR);
    } else if (type === 'iron_golem') {
      const ironMat = getMobPbrMat('metal', 0xd8d5d0, 131, 0.46, 0.46, 0.045);
      const vineMat = getMobPbrMat('foliage', 0x417c26, 132, 0.88, 0.02, 0.035);
      const eyeMat = getMobGlowMat(0xef4444, 0xb91c1c, 1.0, 0.3);

      const head = mobBox(0.55, 0.65, 0.55, ironMat, 0, 2.38, 0.06);
      const brow = mobBox(0.58, 0.1, 0.1, ironMat, 0, 2.52, 0.32);
      const nose = mobBox(0.14, 0.24, 0.14, ironMat, 0, 2.24, 0.38);
      const eyes = mobBox(0.38, 0.09, 0.05, eyeMat, 0, 2.42, 0.34, true);
      const torso = mobBox(1.12, 0.96, 0.66, ironMat, 0, 1.62, 0);
      const waist = mobBox(0.66, 0.36, 0.48, ironMat, 0, 1.02, 0);
      const vine = mobBox(1.15, 0.22, 0.69, vineMat, 0, 1.72, 0);
      const vineShoulder = mobBox(0.34, 0.14, 0.7, vineMat, -0.4, 2.08, 0);
      const armL = mobBox(0.28, 1.32, 0.32, ironMat, -0.74, 1.36, 0);
      armL.name = 'armL';
      const armR = mobBox(0.28, 1.32, 0.32, ironMat, 0.74, 1.36, 0);
      armR.name = 'armR';
      const legL = mobBox(0.38, 0.88, 0.38, ironMat, -0.28, 0.44, 0);
      legL.name = 'legL';
      const legR = mobBox(0.38, 0.88, 0.38, ironMat, 0.28, 0.44, 0);
      legR.name = 'legR';
      group.add(head, brow, nose, eyes, torso, waist, vine, vineShoulder, armL, armR, legL, legR);
    } else if (type === 'enderman') {
      const darkMat = getMobPbrMat('chitin', 0x16161d, 141, 0.74, 0.1, 0.03);
      const eyeMat = getMobGlowMat(0xe879f9, 0xc026d3, 1.5, 0.2);

      const head = mobBox(0.42, 0.42, 0.42, darkMat, 0, 2.62, 0);
      const eyeL = mobBox(0.11, 0.055, 0.03, eyeMat, -0.11, 2.62, 0.22, true);
      const eyeR = mobBox(0.11, 0.055, 0.03, eyeMat, 0.11, 2.62, 0.22, true);
      const body = mobBox(0.36, 0.8, 0.22, darkMat, 0, 2.0, 0);
      const armL = mobBox(0.1, 1.35, 0.1, darkMat, -0.26, 1.72, 0.1);
      armL.name = 'armL';
      const armR = mobBox(0.1, 1.35, 0.1, darkMat, 0.26, 1.72, 0.1);
      armR.name = 'armR';
      const legL = mobBox(0.12, 1.6, 0.12, darkMat, -0.12, 0.8, 0);
      legL.name = 'legL';
      const legR = mobBox(0.12, 1.6, 0.12, darkMat, 0.12, 0.8, 0);
      legR.name = 'legR';
      group.add(head, eyeL, eyeR, body, armL, armR, legL, legR);
    } else if (type === 'zombie') {
      const greenSkin = getMobPbrMat('zombie_skin', 0x4f843a, 151, 0.82, 0.02, 0.035);
      const headMats = getMobFaceMats('zombie', 0x4f843a, greenSkin, 0.82);
      const blueShirt = getMobPbrMat('tunic', 0x0e7490, 152, 0.9, 0.0, 0.03);
      const pantsMat = getMobPbrMat('denim', 0x1e3a8a, 153, 0.92, 0.0, 0.028);
      const bootMat = getMobPbrMat('leather', 0x3b2f2f, 154, 0.88, 0.02, 0.03);

      const head = mobBox(0.5, 0.5, 0.5, headMats, 0, 1.5, 0);
      const body = mobBox(0.5, 0.72, 0.26, blueShirt, 0, 0.9, 0);
      const armL = mobBox(0.18, 0.2, 0.65, greenSkin, -0.34, 1.12, 0.28);
      armL.name = 'armL';
      const armR = mobBox(0.18, 0.2, 0.65, greenSkin, 0.34, 1.12, 0.28);
      armR.name = 'armR';
      const legL = new THREE.Group();
      legL.name = 'legL';
      legL.position.set(-0.13, 0.54, 0);
      legL.add(mobBox(0.22, 0.44, 0.22, pantsMat, 0, -0.22, 0), mobBox(0.23, 0.1, 0.24, bootMat, 0, -0.49, 0.01));
      const legR = new THREE.Group();
      legR.name = 'legR';
      legR.position.set(0.13, 0.54, 0);
      legR.add(mobBox(0.22, 0.44, 0.22, pantsMat, 0, -0.22, 0), mobBox(0.23, 0.1, 0.24, bootMat, 0, -0.49, 0.01));
      group.add(head, body, armL, armR, legL, legR);
    } else if (type === 'skeleton') {
      const boneMat = getMobPbrMat('bone', 0xe4e4e7, 161, 0.66, 0.04, 0.035);
      const headMats = getMobFaceMats('skeleton', 0xe4e4e7, boneMat, 0.66);
      const darkJoint = getMobBasicMat(0x27272a);
      const bowMat = getMobPbrMat('wood', 0x78350f, 162, 0.8, 0.02, 0.04);
      const stringMat = getMobBasicMat(0xe2e8f0);

      const head = mobBox(0.48, 0.48, 0.48, headMats, 0, 1.48, 0);
      const spine = mobBox(0.12, 0.72, 0.12, darkJoint, 0, 0.88, 0);
      const ribTop = mobBox(0.4, 0.14, 0.22, boneMat, 0, 1.12, 0);
      const ribMid = mobBox(0.38, 0.1, 0.21, boneMat, 0, 0.94, 0);
      const ribLow = mobBox(0.34, 0.1, 0.2, boneMat, 0, 0.78, 0);
      const pelvis = mobBox(0.36, 0.14, 0.2, boneMat, 0, 0.58, 0);
      const armL = mobBox(0.12, 0.65, 0.12, boneMat, -0.27, 0.94, 0.12);
      armL.name = 'armL';
      const armR = new THREE.Group();
      armR.name = 'armR';
      armR.position.set(0.27, 1.12, 0.05);
      armR.add(
        mobBox(0.12, 0.13, 0.58, boneMat, 0, 0, 0.24),
        mobBox(0.06, 0.42, 0.09, bowMat, 0.02, 0.02, 0.55),
        mobBox(0.05, 0.18, 0.08, bowMat, 0.02, 0.24, 0.48),
        mobBox(0.05, 0.18, 0.08, bowMat, 0.02, -0.2, 0.48),
        mobBox(0.015, 0.56, 0.015, stringMat, 0.02, 0.02, 0.45, true)
      );
      const legL = mobBox(0.13, 0.54, 0.13, boneMat, -0.12, 0.27, 0);
      legL.name = 'legL';
      const legR = mobBox(0.13, 0.54, 0.13, boneMat, 0.12, 0.27, 0);
      legR.name = 'legR';
      group.add(head, spine, ribTop, ribMid, ribLow, pelvis, armL, armR, legL, legR);
    } else if (type === 'creeper') {
      const greenMat = getMobPbrMat('creeper_skin', 0x38983a, 171, 0.88, 0.0, 0.04);
      const headMats = getMobFaceMats('creeper', 0x38983a, greenMat, 0.88);
      const head = mobBox(0.5, 0.5, 0.5, headMats, 0, 1.35, 0);
      const body = mobBox(0.42, 0.72, 0.26, greenMat, 0, 0.74, 0);
      // 4 articulated feet grouped diagonally for classic creeper waddle
      const legL = new THREE.Group();
      legL.name = 'legL';
      legL.position.set(0, 0.38, 0);
      legL.add(mobBox(0.2, 0.38, 0.2, greenMat, -0.13, -0.19, 0.18), mobBox(0.2, 0.38, 0.2, greenMat, 0.13, -0.19, -0.18));
      const legR = new THREE.Group();
      legR.name = 'legR';
      legR.position.set(0, 0.38, 0);
      legR.add(mobBox(0.2, 0.38, 0.2, greenMat, 0.13, -0.19, 0.18), mobBox(0.2, 0.38, 0.2, greenMat, -0.13, -0.19, -0.18));
      group.add(head, body, legL, legR);
    } else if (type === 'spider') {
      const spiderMat = getMobPbrMat('chitin', 0x2a1c17, 181, 0.82, 0.08, 0.045);
      const abdomenMat = getMobPbrMat('fur', 0x1e1512, 182, 0.88, 0.05, 0.04);
      const eyeMat = getMobGlowMat(0xef4444, 0xdc2626, 1.3, 0.2);

      const head = mobBox(0.44, 0.34, 0.42, spiderMat, 0, 0.36, 0.42);
      const fangL = mobBox(0.08, 0.1, 0.1, getMobBasicMat(0x111111), -0.12, 0.24, 0.64);
      const fangR = mobBox(0.08, 0.1, 0.1, getMobBasicMat(0x111111), 0.12, 0.24, 0.64);
      // 8 tiny glowing spider eyes
      const eyesGroup = new THREE.Group();
      const eyeOffsets: [number, number][] = [
        [-0.14, 0.42], [-0.06, 0.43], [0.06, 0.43], [0.14, 0.42],
        [-0.11, 0.34], [-0.04, 0.34], [0.04, 0.34], [0.11, 0.34],
      ];
      for (const [ex, ey] of eyeOffsets) {
        eyesGroup.add(mobBox(0.048, 0.048, 0.03, eyeMat, ex, ey, 0.635, true));
      }
      const thorax = mobBox(0.42, 0.28, 0.32, spiderMat, 0, 0.33, 0.14);
      const abdomen = mobBox(0.74, 0.48, 0.82, abdomenMat, 0, 0.38, -0.34);

      const legL = new THREE.Group();
      legL.name = 'legL';
      const legR = new THREE.Group();
      legR.name = 'legR';
      const zSpreads = [0.22, 0.06, -0.12, -0.3];
      for (let i = 0; i < 4; i++) {
        const lMesh = mobBox(0.72, 0.09, 0.1, spiderMat, -0.54, 0.22, zSpreads[i]);
        lMesh.rotation.z = 0.28;
        lMesh.rotation.y = (i - 1.5) * 0.26;
        legL.add(lMesh);
        const rMesh = mobBox(0.72, 0.09, 0.1, spiderMat, 0.54, 0.22, zSpreads[i]);
        rMesh.rotation.z = -0.28;
        rMesh.rotation.y = -(i - 1.5) * 0.26;
        legR.add(rMesh);
      }
      group.add(head, fangL, fangR, eyesGroup, thorax, abdomen, legL, legR);
    } else if (type === 'pig') {
      const skinMat = getMobPbrMat('fur', 0xf09ea0, 191, 0.88, 0.0, 0.03);
      const headMats = getMobFaceMats('pig', 0xf09ea0, skinMat, 0.88);
      const snoutMat = getMobPbrMat('leather', 0xf6b5b7, 192, 0.86, 0.0, 0.025);
      const nostrilMat = getMobBasicMat(0x6b2f35);

      const body = mobBox(0.62, 0.54, 0.94, skinMat, 0, 0.56, 0);
      const head = mobBox(0.46, 0.44, 0.46, headMats, 0, 0.72, 0.54);
      const snout = mobBox(0.24, 0.17, 0.1, snoutMat, 0, 0.65, 0.8);
      const nL = mobBox(0.05, 0.05, 0.02, nostrilMat, -0.065, 0.65, 0.855, true);
      const nR = mobBox(0.05, 0.05, 0.02, nostrilMat, 0.065, 0.65, 0.855, true);
      const earL = mobBox(0.11, 0.13, 0.06, snoutMat, -0.2, 0.9, 0.56);
      earL.rotation.z = 0.2;
      const earR = mobBox(0.11, 0.13, 0.06, snoutMat, 0.2, 0.9, 0.56);
      earR.rotation.z = -0.2;
      const tail = mobBox(0.09, 0.09, 0.09, snoutMat, 0, 0.68, -0.5);
      const legL = new THREE.Group();
      legL.name = 'legL';
      legL.position.set(0, 0.34, 0);
      legL.add(mobBox(0.18, 0.34, 0.18, skinMat, -0.19, -0.17, 0.3), mobBox(0.18, 0.34, 0.18, skinMat, 0.19, -0.17, -0.3));
      const legR = new THREE.Group();
      legR.name = 'legR';
      legR.position.set(0, 0.34, 0);
      legR.add(mobBox(0.18, 0.34, 0.18, skinMat, 0.19, -0.17, 0.3), mobBox(0.18, 0.34, 0.18, skinMat, -0.19, -0.17, -0.3));
      group.add(body, head, snout, nL, nR, earL, earR, tail, legL, legR);
    } else if (type === 'cow') {
      const hideMat = getMobPbrMat('hide_spotted', 0x5c3c24, 201, 0.88, 0.0, 0.035);
      const headMats = getMobFaceMats('cow', 0x5c3c24, hideMat, 0.88);
      const muzzleMat = getMobPbrMat('leather', 0xd6b6aa, 202, 0.86, 0.0, 0.025);
      const hornMat = getMobPbrMat('bone', 0xe2ddd2, 203, 0.65, 0.04, 0.03);
      const hoofMat = getMobBasicMat(0x27201b);
      const udderMat = getMobPbrMat('leather', 0xf2a8ad, 204, 0.85, 0.0, 0.02);

      const body = mobBox(0.68, 0.62, 1.02, hideMat, 0, 0.66, 0);
      const udder = mobBox(0.28, 0.1, 0.24, udderMat, 0, 0.32, -0.26);
      const head = mobBox(0.46, 0.44, 0.42, headMats, 0, 0.84, 0.6);
      const muzzle = mobBox(0.32, 0.2, 0.1, muzzleMat, 0, 0.72, 0.84);
      const hornL = mobBox(0.08, 0.18, 0.08, hornMat, -0.24, 1.08, 0.56);
      hornL.rotation.z = 0.22;
      const hornR = mobBox(0.08, 0.18, 0.08, hornMat, 0.24, 1.08, 0.56);
      hornR.rotation.z = -0.22;
      const tail = mobBox(0.07, 0.34, 0.07, hideMat, 0, 0.66, -0.54);
      const legL = new THREE.Group();
      legL.name = 'legL';
      legL.position.set(0, 0.42, 0);
      legL.add(
        mobBox(0.18, 0.34, 0.18, hideMat, -0.21, -0.17, 0.34),
        mobBox(0.18, 0.08, 0.18, hoofMat, -0.21, -0.38, 0.34),
        mobBox(0.18, 0.34, 0.18, hideMat, 0.21, -0.17, -0.34),
        mobBox(0.18, 0.08, 0.18, hoofMat, 0.21, -0.38, -0.34)
      );
      const legR = new THREE.Group();
      legR.name = 'legR';
      legR.position.set(0, 0.42, 0);
      legR.add(
        mobBox(0.18, 0.34, 0.18, hideMat, 0.21, -0.17, 0.34),
        mobBox(0.18, 0.08, 0.18, hoofMat, 0.21, -0.38, 0.34),
        mobBox(0.18, 0.34, 0.18, hideMat, -0.21, -0.17, -0.34),
        mobBox(0.18, 0.08, 0.18, hoofMat, -0.21, -0.38, -0.34)
      );
      group.add(body, udder, head, muzzle, hornL, hornR, tail, legL, legR);
    } else if (type === 'sheep') {
      const woolMat = getMobPbrMat('wool', 0xf3f4f6, 211, 0.96, 0.0, 0.05);
      const faceBaseMat = getMobPbrMat('fur', 0xd6b8a2, 212, 0.88, 0.0, 0.03);
      const headMats = getMobFaceMats('sheep', 0xd6b8a2, faceBaseMat, 0.88);
      const hoofMat = getMobBasicMat(0x3f332c);

      const fleece = mobBox(0.7, 0.62, 0.96, woolMat, 0, 0.66, 0);
      const head = mobBox(0.42, 0.4, 0.46, headMats, 0, 0.84, 0.56);
      const woolCap = mobBox(0.48, 0.18, 0.38, woolMat, 0, 1.02, 0.5);
      const earL = mobBox(0.12, 0.08, 0.12, faceBaseMat, -0.25, 0.88, 0.5);
      const earR = mobBox(0.12, 0.08, 0.12, faceBaseMat, 0.25, 0.88, 0.5);
      const legL = new THREE.Group();
      legL.name = 'legL';
      legL.position.set(0, 0.4, 0);
      legL.add(
        mobBox(0.19, 0.14, 0.19, woolMat, -0.19, -0.06, 0.28),
        mobBox(0.14, 0.24, 0.14, faceBaseMat, -0.19, -0.22, 0.28),
        mobBox(0.14, 0.06, 0.14, hoofMat, -0.19, -0.37, 0.28),
        mobBox(0.19, 0.14, 0.19, woolMat, 0.19, -0.06, -0.28),
        mobBox(0.14, 0.24, 0.14, faceBaseMat, 0.19, -0.22, -0.28),
        mobBox(0.14, 0.06, 0.14, hoofMat, 0.19, -0.37, -0.28)
      );
      const legR = new THREE.Group();
      legR.name = 'legR';
      legR.position.set(0, 0.4, 0);
      legR.add(
        mobBox(0.19, 0.14, 0.19, woolMat, 0.19, -0.06, 0.28),
        mobBox(0.14, 0.24, 0.14, faceBaseMat, 0.19, -0.22, 0.28),
        mobBox(0.14, 0.06, 0.14, hoofMat, 0.19, -0.37, 0.28),
        mobBox(0.19, 0.14, 0.19, woolMat, -0.19, -0.06, -0.28),
        mobBox(0.14, 0.24, 0.14, faceBaseMat, -0.19, -0.22, -0.28),
        mobBox(0.14, 0.06, 0.14, hoofMat, -0.19, -0.37, -0.28)
      );
      group.add(fleece, head, woolCap, earL, earR, legL, legR);
    } else {
      // Chicken: distinct feathered silhouette with beak, red comb & wattle, wings, and yellow feet
      const featherMat = getMobPbrMat('feathers', 0xf8fafc, 221, 0.9, 0.0, 0.032);
      const headMats = getMobFaceMats('chicken', 0xf8fafc, featherMat, 0.88);
      const beakMat = getMobPbrMat('wax', 0xf59e0b, 222, 0.52, 0.02, 0.015);
      const combMat = getMobPbrMat('fabric', 0xdc2626, 223, 0.72, 0.0, 0.02);

      const body = mobBox(0.42, 0.4, 0.54, featherMat, 0, 0.46, 0);
      const tail = mobBox(0.26, 0.18, 0.16, featherMat, 0, 0.6, -0.32);
      tail.rotation.x = 0.35;
      const head = mobBox(0.28, 0.3, 0.26, headMats, 0, 0.78, 0.26);
      const beak = mobBox(0.16, 0.09, 0.16, beakMat, 0, 0.76, 0.44);
      const comb = mobBox(0.06, 0.11, 0.2, combMat, 0, 0.97, 0.26);
      const wattle = mobBox(0.08, 0.11, 0.08, combMat, 0, 0.66, 0.38);
      const wingL = mobBox(0.07, 0.24, 0.38, featherMat, -0.24, 0.48, 0);
      wingL.name = 'wingL';
      const wingR = mobBox(0.07, 0.24, 0.38, featherMat, 0.24, 0.48, 0);
      wingR.name = 'wingR';
      const legL = new THREE.Group();
      legL.name = 'legL';
      legL.position.set(-0.1, 0.28, 0);
      legL.add(mobBox(0.055, 0.28, 0.055, beakMat, 0, -0.14, 0), mobBox(0.12, 0.035, 0.16, beakMat, 0, -0.27, 0.04));
      const legR = new THREE.Group();
      legR.name = 'legR';
      legR.position.set(0.1, 0.28, 0);
      legR.add(mobBox(0.055, 0.28, 0.055, beakMat, 0, -0.14, 0), mobBox(0.12, 0.035, 0.16, beakMat, 0, -0.27, 0.04));
      group.add(body, tail, head, beak, comb, wattle, wingL, wingR, legL, legR);
    }

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const noShadow = Boolean(obj.userData?.noShadow);
        obj.castShadow = !noShadow;
        obj.receiveShadow = !noShadow;
      }
    });

    return group;
  }

  public clearAll() {
    const cachedDropMats = new Set<THREE.Material>(this.itemDropMaterials.values());
    this.mobs.forEach(({ mesh }) => {
      this.scene.remove(mesh);
      disposeEntityObject(mesh, cachedDropMats);
    });
    this.mobs.clear();
    this.arrows.forEach(({ mesh }) => this.scene.remove(mesh));
    this.arrows.clear();
    this.fireballs.forEach(({ mesh }) => this.scene.remove(mesh));
    this.fireballs.clear();
    this.enderPearls.forEach(({ mesh }) => this.scene.remove(mesh));
    this.enderPearls.clear();
    this.remoteProjectiles.forEach(({ mesh }) => this.scene.remove(mesh));
    this.remoteProjectiles.clear();
    this.itemDrops.forEach(({ mesh }) => this.scene.remove(mesh));
    this.itemDrops.clear();
    this.primedTNTs.forEach((t) => this.scene.remove(t.mesh));
    this.primedTNTs.clear();
    this.fallingBlocks.forEach((f) => this.scene.remove(f.mesh));
    this.fallingBlocks.clear();
    for (const fx of this.transientFX) {
      this.scene.remove(fx.obj);
      disposeEntityObject(fx.obj, cachedDropMats);
    }
    this.transientFX.length = 0;
    this.activeParticles.length = 0;
    this.particlePoolMesh.count = 0;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearAll();
    this.scene.remove(this.particlePoolMesh);
    this.itemDropMaterials.forEach((mat) => {
      mat.map?.dispose();
      mat.dispose();
    });
    this.itemDropMaterials.clear();
    this.particleColors.clear();
    if (this.retainedAtlas) {
      this.retainedAtlas = false;
      TextureManager.release();
    }
    this.onDragonDefeated = undefined;
    this.onBossDefeated = undefined;
    this.onExplosion = undefined;
    this.onSplash = undefined;
    this.onMobSound = undefined;
    this.onSonicBoom = undefined;
    this.onFireballShoot = undefined;
    this.onBlocksChanged = undefined;
    this.onTntIgniteRequested = undefined;
  }

  private getItemDropMaterial(itemId: string): THREE.MeshStandardMaterial {
    const existing = this.itemDropMaterials.get(itemId);
    if (existing) return existing;
    if (typeof Image === 'undefined') {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xd6d3d1,
        roughness: 0.65,
        metalness: 0.12,
        side: THREE.DoubleSide,
      });
      this.itemDropMaterials.set(itemId, mat);
      return mat;
    }
    const iconUrl = TextureManager.getItemIcon(itemId);
    const tex = new THREE.TextureLoader().load(iconUrl);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.2,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.62,
      metalness: 0.08,
    });
    this.itemDropMaterials.set(itemId, mat);
    return mat;
  }

  public upsertRemoteMob(rm: RemoteMobState): void {
    let entry = this.mobs.get(rm.id);
    if (!entry) {
      const entity: MobEntity = {
        id: rm.id,
        type: rm.type,
        x: rm.x,
        y: rm.y,
        z: rm.z,
        vx: rm.vx,
        vy: rm.vy,
        vz: rm.vz,
        yaw: rm.yaw,
        pitch: 0,
        health: rm.health,
        maxHealth: rm.maxHealth,
        isHostile: rm.isHostile,
        attackCooldown: 0,
        stateTimer: 0,
      };
      const mesh = this.createMobMesh(rm.type);
      mesh.position.set(rm.x, rm.y, rm.z);
      mesh.rotation.y = rm.yaw;
      this.scene.add(mesh);
      entry = {
        entity,
        mesh,
        hurtTimer: 0,
        walkPhase: Math.random() * 6,
        wasInWater: false,
        legL: mesh.getObjectByName('legL') || null,
        legR: mesh.getObjectByName('legR') || null,
        wingL: mesh.getObjectByName('wingL') || null,
        wingR: mesh.getObjectByName('wingR') || null,
        armL: mesh.getObjectByName('armL') || null,
        armR: mesh.getObjectByName('armR') || null,
        halo: mesh.getObjectByName('halo') || null,
        targetX: rm.x,
        targetY: rm.y,
        targetZ: rm.z,
        targetYaw: rm.yaw,
        lastHurtSeq: rm.hurtSeq,
      };
      this.mobs.set(rm.id, entry);
      return;
    }

    if (rm.hurtSeq > (entry.lastHurtSeq ?? 0)) {
      entry.lastHurtSeq = rm.hurtSeq;
      entry.hurtTimer = 0.22;
      this.spawnParticleBurst(entry.entity.x, entry.entity.y + 0.9, entry.entity.z, '#ef4444', 10);
    }

    entry.entity.health = rm.health;
    entry.entity.maxHealth = rm.maxHealth;
    entry.entity.vx = rm.vx;
    entry.entity.vy = rm.vy;
    entry.entity.vz = rm.vz;
    entry.targetX = rm.x;
    entry.targetY = rm.y;
    entry.targetZ = rm.z;
    entry.targetYaw = rm.yaw;
  }

  public removeRemoteMob(id: string): void {
    const entry = this.mobs.get(id);
    if (!entry) return;
    if (entry.entity.health <= 0) {
      this.spawnParticleBurst(entry.entity.x, entry.entity.y + 1.1, entry.entity.z, '#facc15', 16);
    }
    this.scene.remove(entry.mesh);
    disposeEntityObject(entry.mesh);
    this.mobs.delete(id);
  }

  public upsertRemoteProjectile(rp: RemoteProjectileState): void {
    let entry = this.remoteProjectiles.get(rp.id);
    if (!entry) {
      let mesh: THREE.Mesh;
      if (rp.kind === 'ender_pearl') {
        mesh = new THREE.Mesh(PEARL_GEOM, PEARL_MAT);
      } else if (rp.kind === 'sonic_boom') {
        mesh = new THREE.Mesh(SONIC_BOOM_GEOM, SONIC_BOOM_MAT);
        mesh.lookAt(rp.x + rp.vx, rp.y + rp.vy, rp.z + rp.vz);
      } else if (
        rp.kind === 'player_fireball' ||
        rp.kind === 'wither_skull' ||
        rp.kind === 'dragon_fireball'
      ) {
        const mat =
          rp.kind === 'player_fireball'
            ? PLAYER_FIREBALL_MAT
            : rp.kind === 'wither_skull'
            ? WITHER_SKULL_MAT
            : DRAGON_FIREBALL_MAT;
        mesh = new THREE.Mesh(FIREBALL_GEOM, mat);
      } else {
        mesh = new THREE.Mesh(ARROW_GEOM, rp.fromPlayer ? ARROW_PLAYER_MAT : ARROW_MOB_MAT);
        const spd = Math.hypot(rp.vx, rp.vy, rp.vz);
        if (spd > 0.1) {
          this.scratchDir.set(rp.vx / spd, rp.vy / spd, rp.vz / spd);
          mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
        }
      }
      mesh.position.set(rp.x, rp.y, rp.z);
      mesh.castShadow = true;
      this.scene.add(mesh);
      entry = {
        state: { ...rp },
        mesh,
        targetX: rp.x,
        targetY: rp.y,
        targetZ: rp.z,
        age: 0,
      };
      this.remoteProjectiles.set(rp.id, entry);
      if (rp.kind === 'sonic_boom') this.onSonicBoom?.();
      else if (rp.kind === 'player_fireball' || rp.kind === 'wither_skull' || rp.kind === 'dragon_fireball') {
        this.onFireballShoot?.();
      }
      return;
    }

    entry.state = { ...rp };
    entry.targetX = rp.x;
    entry.targetY = rp.y;
    entry.targetZ = rp.z;
  }

  public removeRemoteProjectile(id: string): void {
    const entry = this.remoteProjectiles.get(id);
    if (!entry) return;
    if (entry.state.kind === 'ender_pearl') {
      this.spawnParticleBurst(entry.state.x, entry.state.y, entry.state.z, '#a855f7', 14);
    } else if (
      entry.state.kind === 'player_fireball' ||
      entry.state.kind === 'wither_skull' ||
      entry.state.kind === 'dragon_fireball'
    ) {
      this.spawnParticleBurst(entry.state.x, entry.state.y, entry.state.z, '#f97316', 18);
      this.onExplosion?.(entry.state.x, entry.state.y, entry.state.z);
    } else {
      this.spawnParticleBurst(entry.state.x, entry.state.y, entry.state.z, '#d6d3d1', 4);
    }
    this.scene.remove(entry.mesh);
    this.remoteProjectiles.delete(id);
  }

  public upsertRemoteItemDrop(rd: RemoteItemDropState): void {
    let entry = this.itemDrops.get(rd.id);
    if (!entry) {
      const blockType = ITEM_TO_BLOCK[rd.itemId];
      let mesh: THREE.Mesh;
      if (blockType && BLOCK_DEFS[blockType]) {
        this.ensureAtlasRetained();
        const mats = getSharedAtlasMaterials();
        const geom = getBlockItemDropGeometry(blockType);
        const def = BLOCK_DEFS[blockType];
        mesh = new THREE.Mesh(geom, def.isTransparent ? mats.transparent : mats.solid);
        mesh.castShadow = !def.isTransparent;
        mesh.receiveShadow = !def.isTransparent;
      } else {
        const mat = this.getItemDropMaterial(rd.itemId);
        mesh = new THREE.Mesh(ITEM_DROP_CARD_GEOM, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = false;
      }
      mesh.position.set(rd.x, rd.y + 0.2, rd.z);
      this.scene.add(mesh);
      entry = {
        state: { ...rd },
        mesh,
        targetX: rd.x,
        targetY: rd.y,
        targetZ: rd.z,
        bobPhase: Math.random() * Math.PI * 2,
      };
      this.itemDrops.set(rd.id, entry);
      return;
    }
    entry.state = { ...rd };
    entry.targetX = rd.x;
    entry.targetY = rd.y;
    entry.targetZ = rd.z;
  }

  public removeRemoteItemDrop(id: string): void {
    const entry = this.itemDrops.get(id);
    if (!entry) return;
    this.scene.remove(entry.mesh);
    this.itemDrops.delete(id);
  }

  public spawnInitialPack(world: VoxelWorld, px: number, pz: number, _mode: GameMode) {
    this.clearAll();

    const hostiles: MobEntity['type'][] = ['creeper', 'spider', 'zombie', 'skeleton'];
    hostiles.forEach((type, idx) => {
      const angle = (idx / hostiles.length) * Math.PI * 2;
      const dist = 16 + Math.random() * 6;
      const sx = px + Math.cos(angle) * dist;
      const sz = pz + Math.sin(angle) * dist;
      const safe = world.findSafeDryLandSpawn(sx, sz);
      this.spawnMob(type, safe.x + 0.5, safe.y + 0.1, safe.z + 0.5);
    });

    const animals: MobEntity['type'][] = ['cow', 'pig', 'sheep', 'chicken'];
    animals.forEach((type, idx) => {
      const angle = (idx / animals.length) * Math.PI * 2 + 0.5;
      const dist = 9 + Math.random() * 5;
      const sx = px + Math.cos(angle) * dist;
      const sz = pz + Math.sin(angle) * dist;
      const safe = world.findSafeDryLandSpawn(sx, sz);
      this.spawnMob(type, safe.x + 0.5, safe.y + 0.1, safe.z + 0.5);
    });

    // Spawn a friendly Iron Golem guardian near spawn village area
    const golemSpot = world.findSafeDryLandSpawn(px + 6, pz + 6);
    this.spawnMob('iron_golem', golemSpot.x + 0.5, golemSpot.y + 0.1, golemSpot.z + 0.5);
  }

  public spawnFallingBlock(world: VoxelWorld, bx: number, by: number, bz: number, blockType: BlockType) {
    if (this.isMultiplayer) return;
    if (blockType !== BlockType.SAND && blockType !== BlockType.GRAVEL) return;
    const below = world.getBlock(bx, by - 1, bz);
    if (below !== BlockType.AIR && below !== BlockType.WATER) return;

    world.setBlock(bx, by, bz, BlockType.AIR);
    world.rebuildDirtyChunks();

    const id = Math.random().toString(36).substring(2, 9);
    this.ensureAtlasRetained();
    const geom = blockType === BlockType.SAND ? FALL_BLOCK_GEOM_SAND : FALL_BLOCK_GEOM_GRAVEL;
    const mesh = new THREE.Mesh(geom, getSharedAtlasMaterials().solid);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.fallingBlocks.set(id, { id, type: blockType, x: bx + 0.5, y: by, z: bz + 0.5, vy: 0, mesh });
  }

  public damageMob(id: string, dmg: number, knockDir?: THREE.Vector3): boolean {
    const entry = this.mobs.get(id);
    if (!entry) return false;
    const { entity, mesh } = entry;
    entity.health -= dmg;
    entity.provoked = true;
    entry.hurtTimer = 0.2;

    if (knockDir) {
      const kbScale = entity.type === 'iron_golem' || entity.type === 'warden' || entity.type === 'wither' ? 3.5 : 7.5;
      entity.vx += knockDir.x * kbScale;
      entity.vz += knockDir.z * kbScale;
      entity.vy = Math.max(entity.vy, entity.type === 'wither' || entity.type === 'ender_dragon' ? 1.5 : 4.6);
    }

    this.spawnParticleBurst(entity.x, entity.y + 0.9, entity.z, '#ef4444', 10);

    if (entity.health <= 0) {
      if (entity.type === 'ender_dragon' && this.onDragonDefeated) {
        this.onDragonDefeated();
      }
      if ((entity.type === 'ender_dragon' || entity.type === 'wither' || entity.type === 'warden') && this.onBossDefeated) {
        this.onBossDefeated(entity.type, entity.x, entity.y, entity.z);
      }
      this.spawnParticleBurst(entity.x, entity.y + 1.2, entity.z, '#facc15', 18);
      this.scene.remove(mesh);
      disposeEntityObject(mesh);
      this.mobs.delete(id);
      return true;
    }
    return false;
  }

  public igniteTNT(world: VoxelWorld, bx: number, by: number, bz: number) {
    world.setBlock(bx, by, bz, BlockType.AIR);
    world.rebuildDirtyChunks();

    const id = Math.random().toString(36).substring(2, 9);
    this.ensureAtlasRetained();
    const mesh = new THREE.Mesh(TNT_GEOM, getSharedAtlasMaterials().solid);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.primedTNTs.set(id, {
      id,
      x: bx + 0.5,
      y: by + 0.05,
      z: bz + 0.5,
      vx: (Math.random() - 0.5) * 1.4,
      vy: 3.8,
      vz: (Math.random() - 0.5) * 1.4,
      fuse: 2.4,
      mesh,
    });
  }

  /**
   * Visual-only primed TNT spawned from authoritative server tnt_primed events.
   */
  public spawnVisualPrimedTNT(world: VoxelWorld, bx: number, by: number, bz: number, fuseSec: number = 2.5) {
    if (world.getBlock(bx, by, bz) === BlockType.TNT) {
      world.applyNetworkBlocks([{ x: bx, y: by, z: bz, type: BlockType.AIR }], true);
    }

    const id = `net_${bx}_${by}_${bz}_${Date.now().toString(36)}`;
    this.ensureAtlasRetained();
    const mesh = new THREE.Mesh(TNT_GEOM, getSharedAtlasMaterials().solid);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.primedTNTs.set(id, {
      id,
      x: bx + 0.5,
      y: by + 0.05,
      z: bz + 0.5,
      vx: 0,
      vy: 3.2,
      vz: 0,
      fuse: fuseSec,
      mesh,
      remoteOnly: true,
    });
  }

  public triggerRemoteExplosionFX(
    x: number,
    y: number,
    z: number,
    radius: number,
    playerPos?: THREE.Vector3,
    onPlayerDamage?: (dmg: number, kb?: THREE.Vector3) => void
  ) {
    // Remove matching visual primed TNT mesh if still ticking
    this.primedTNTs.forEach((tnt, id) => {
      if (tnt.remoteOnly && Math.hypot(tnt.x - (x + 0.5), tnt.z - (z + 0.5)) < 2.2) {
        this.scene.remove(tnt.mesh);
        this.primedTNTs.delete(id);
      }
    });

    if (this.onExplosion) this.onExplosion(x + 0.5, y + 0.5, z + 0.5);
    this.spawnParticleBurst(x + 0.5, y + 0.5, z + 0.5, '#f97316', 28);

    if (!this.isMultiplayer && playerPos && onPlayerDamage) {
      const dist = Math.hypot(playerPos.x - (x + 0.5), playerPos.y - (y + 0.5), playerPos.z - (z + 0.5));
      if (dist < radius * 2.1) {
        const scale = Math.max(0, 1 - dist / (radius * 2.1));
        const kb = new THREE.Vector3(playerPos.x - (x + 0.5), 1.2, playerPos.z - (z + 0.5))
          .normalize()
          .multiplyScalar(10 * scale);
        onPlayerDamage(Math.max(1, Math.round(12 * scale)), kb);
      }
    }
  }

  public spawnPlayerArrow(origin: THREE.Vector3, dir: THREE.Vector3, fromPlayer: boolean = true) {
    const id = Math.random().toString(36).substring(2, 9);
    const speed = fromPlayer ? 29.0 : 21.0;
    const arrow: ArrowEntity = {
      id,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * speed,
      vy: dir.y * speed + (fromPlayer ? 1.4 : 2.1),
      vz: dir.z * speed,
      fromPlayer,
      lifetime: 6.0,
    };

    const mesh = new THREE.Mesh(ARROW_GEOM, fromPlayer ? ARROW_PLAYER_MAT : ARROW_MOB_MAT);
    mesh.position.copy(origin);
    this.scratchDir.set(arrow.vx, arrow.vy, arrow.vz).normalize();
    mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.arrows.set(id, { entity: arrow, mesh });
  }

  public throwEnderPearl(origin: THREE.Vector3, dir: THREE.Vector3, onLand: (pos: THREE.Vector3) => void) {
    const id = Math.random().toString(36).substring(2, 9);
    const speed = 22.0;
    const pearl: EnderPearlEntity = {
      id,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * speed,
      vy: dir.y * speed + 3.0,
      vz: dir.z * speed,
      lifetime: 5.0,
      onLand,
    };

    const mesh = new THREE.Mesh(PEARL_GEOM, PEARL_MAT);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.enderPearls.set(id, { entity: pearl, mesh });
  }

  public spawnFireball(
    kind: DragonFireballEntity['kind'],
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    fromPlayer: boolean = false
  ) {
    const id = Math.random().toString(36).substring(2, 9);
    const speed =
      kind === 'sonic_boom' ? 32.0 : kind === 'player_fireball' ? 28.0 : kind === 'wither_skull' ? 22.0 : 18.0;
    const fb: DragonFireballEntity = {
      id,
      kind,
      fromPlayer,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * speed,
      vy: dir.y * speed,
      vz: dir.z * speed,
      radius: kind === 'sonic_boom' ? 0 : kind === 'player_fireball' ? 2.6 : kind === 'wither_skull' ? 2.4 : 2.8,
      damage: kind === 'player_fireball' ? 22 : kind === 'sonic_boom' ? 10 : 8,
      lifetime: 5.0,
    };

    const geom = kind === 'sonic_boom' ? SONIC_BOOM_GEOM : FIREBALL_GEOM;
    const mat =
      kind === 'sonic_boom'
        ? SONIC_BOOM_MAT
        : kind === 'player_fireball'
        ? PLAYER_FIREBALL_MAT
        : kind === 'wither_skull'
        ? WITHER_SKULL_MAT
        : DRAGON_FIREBALL_MAT;
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(origin);
    if (kind === 'sonic_boom') {
      mesh.lookAt(origin.x + dir.x, origin.y + dir.y, origin.z + dir.z);
    }
    this.scene.add(mesh);
    this.fireballs.set(id, { entity: fb, mesh });
    if (kind === 'sonic_boom') this.onSonicBoom?.();
    else this.onFireballShoot?.();
  }

  public spawnLightningBolt(
    world: VoxelWorld,
    tx: number,
    ty: number,
    tz: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (dmg: number, kb?: THREE.Vector3) => void
  ) {
    const boltGroup = new THREE.Group();
    const topY = ty + 28;
    const segments = 7;
    let curX = tx;
    let curZ = tz;
    for (let i = 0; i < segments; i++) {
      const y0 = topY - (i / segments) * 28;
      const y1 = topY - ((i + 1) / segments) * 28;
      const nextX = i === segments - 1 ? tx : tx + (Math.random() - 0.5) * 2.4;
      const nextZ = i === segments - 1 ? tz : tz + (Math.random() - 0.5) * 2.4;
      const midX = (curX + nextX) * 0.5;
      const midY = (y0 + y1) * 0.5;
      const midZ = (curZ + nextZ) * 0.5;
      const segLen = Math.hypot(nextX - curX, y1 - y0, nextZ - curZ);
      const segMesh = new THREE.Mesh(LIGHTNING_SEG_GEOM, LIGHTNING_MAT);
      segMesh.scale.set(1, segLen, 1);
      segMesh.position.set(midX, midY, midZ);
      this.scratchDir.set(nextX - curX, y1 - y0, nextZ - curZ).normalize();
      segMesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
      boltGroup.add(segMesh);
      curX = nextX;
      curZ = nextZ;
    }
    this.scene.add(boltGroup);
    this.transientFX.push({ obj: boltGroup, life: 0.26, maxLife: 0.26 });

    this.spawnParticleBurst(tx, ty + 0.5, tz, '#67e8f9', 22);

    // In singleplayer, apply local mob shock, TNT ignition, and close-range self shock; in multiplayer the server handles authoritative damage
    if (!this.isMultiplayer) {
      const hitTargets: { id: string; dir: THREE.Vector3 }[] = [];
      this.mobs.forEach(({ entity }, id) => {
        if (entity.type === 'iron_golem') return;
        const d = Math.hypot(entity.x - tx, entity.y - ty, entity.z - tz);
        if (d < 5.2) {
          hitTargets.push({
            id,
            dir: new THREE.Vector3(entity.x - tx, 1, entity.z - tz).normalize(),
          });
        }
      });
      for (const h of hitTargets) {
        this.damageMob(h.id, 22, h.dir);
      }

      const distP = Math.hypot(playerPos.x - tx, playerPos.y - ty, playerPos.z - tz);
      if (distP > 3.0) {
        const bx = Math.floor(tx);
        const by = Math.floor(ty);
        const bz = Math.floor(tz);
        const hitBlock = world.getBlock(bx, by, bz);
        if (hitBlock === BlockType.TNT) {
          this.igniteTNT(world, bx, by, bz);
        }
      } else if (distP < 2.2) {
        onPlayerDamage(4);
      }
    }
  }

  public spawnGrappleBeam(start: THREE.Vector3, end: THREE.Vector3) {
    const geom = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const line = new THREE.Line(geom, GRAPPLE_MAT);
    this.scene.add(line);
    this.transientFX.push({ obj: line, life: 0.3, maxLife: 0.3 });
    this.spawnParticleBurst(end.x, end.y, end.z, '#38bdf8', 10);
  }

  public updateMobs(
    world: VoxelWorld,
    dt: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (dmg: number, knockback?: THREE.Vector3) => void,
    isHostileAllowed: boolean = true
  ) {
    this.updateParticles(dt);

    // Update short-lived 3D beam FX (lightning bolts, grapple lines)
    for (let i = this.transientFX.length - 1; i >= 0; i--) {
      const fx = this.transientFX[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        this.scene.remove(fx.obj);
        disposeEntityObject(fx.obj);
        this.transientFX.splice(i, 1);
      }
    }

    // Update Falling Sand & Gravel blocks under real gravity
    this.fallingBlocks.forEach((fb, id) => {
      fb.vy = Math.max(-32, fb.vy - PhysicsEngine.GRAVITY * dt);
      fb.y += fb.vy * dt;
      const fx = Math.floor(fb.x);
      const fz = Math.floor(fb.z);
      const belowBlock = world.getBlock(fx, Math.floor(fb.y - 0.02), fz);
      if (belowBlock !== BlockType.AIR && belowBlock !== BlockType.WATER) {
        const settleY = Math.floor(fb.y - 0.02) + 1;
        const oldAtSettle = world.getBlock(fx, settleY, fz);
        world.setBlock(fx, settleY, fz, fb.type);
        world.rebuildDirtyChunks();
        if (this.isMultiplayer && this.onBlocksChanged) {
          this.onBlocksChanged([{ x: fx, y: settleY, z: fz, type: fb.type, oldType: oldAtSettle }], 'gravity');
        }
        this.spawnParticleBurst(fb.x, settleY + 0.2, fb.z, '#d6cbb0', 5);
        this.scene.remove(fb.mesh);
        this.fallingBlocks.delete(id);
      } else {
        fb.mesh.position.set(fb.x, fb.y + 0.5, fb.z);
      }
    });

    // Update Primed TNT physics & detonation
    this.primedTNTs.forEach((tnt, id) => {
      tnt.fuse -= dt;
      tnt.vy -= PhysicsEngine.GRAVITY * dt;
      this.scratchPos.set(tnt.x, tnt.y, tnt.z);
      this.scratchVel.set(tnt.vx, tnt.vy, tnt.vz);
      const res = PhysicsEngine.moveEntity(world, this.scratchPos, this.scratchVel, 0.45, 0.98, dt, false);
      tnt.x = this.scratchPos.x;
      tnt.y = this.scratchPos.y;
      tnt.z = this.scratchPos.z;
      tnt.vx = res.inWater ? this.scratchVel.x * 0.8 + res.waterFlowX * dt : res.isGrounded ? this.scratchVel.x * 0.6 : this.scratchVel.x;
      tnt.vy = res.inWater ? this.scratchVel.y * 0.82 : this.scratchVel.y;
      tnt.vz = res.inWater ? this.scratchVel.z * 0.8 + res.waterFlowZ * dt : res.isGrounded ? this.scratchVel.z * 0.6 : this.scratchVel.z;

      tnt.mesh.position.set(tnt.x, tnt.y + 0.49, tnt.z);
      const flash = Math.floor(tnt.fuse * 10) % 2 === 0;
      const atlasMats = getSharedAtlasMaterials();
      tnt.mesh.material = flash ? atlasMats.tntFlash : atlasMats.solid;

      if (tnt.fuse <= 0) {
        if (!tnt.remoteOnly && !this.isMultiplayer) {
          this.explodeAt(world, tnt.x, tnt.y + 0.5, tnt.z, 4.2, playerPos, onPlayerDamage);
        }
        this.scene.remove(tnt.mesh);
        this.primedTNTs.delete(id);
      }
    });

    // Interpolate 3D Item Drops (used in multiplayer)
    this.itemDrops.forEach((entry) => {
      entry.bobPhase += dt * 3.2;
      const alpha = 1 - Math.exp(-14 * dt);
      entry.state.x = THREE.MathUtils.lerp(entry.state.x, entry.targetX, alpha);
      entry.state.y = THREE.MathUtils.lerp(entry.state.y, entry.targetY, alpha);
      entry.state.z = THREE.MathUtils.lerp(entry.state.z, entry.targetZ, alpha);
      const bobOffset = Math.sin(entry.bobPhase) * 0.09 + 0.22;
      entry.mesh.position.set(entry.state.x, entry.state.y + bobOffset, entry.state.z);
      entry.mesh.rotation.y += dt * 2.2;
    });

    // Multiplayer mode: interpolate authoritative server mobs & projectiles and skip local AI
    if (this.isMultiplayer) {
      const alpha = 1 - Math.exp(-14 * dt);
      this.mobs.forEach((entry) => {
        const { entity, mesh } = entry;
        if (entry.hurtTimer > 0) {
          entry.hurtTimer = Math.max(0, entry.hurtTimer - dt);
          mesh.scale.setScalar(1 + entry.hurtTimer * 0.35);
        } else if (mesh.scale.x !== 1) {
          mesh.scale.setScalar(1);
        }
        if (entry.targetX !== undefined && entry.targetY !== undefined && entry.targetZ !== undefined) {
          entity.x = THREE.MathUtils.lerp(entity.x, entry.targetX, alpha);
          entity.y = THREE.MathUtils.lerp(entity.y, entry.targetY, alpha);
          entity.z = THREE.MathUtils.lerp(entity.z, entry.targetZ, alpha);
        }
        if (entry.targetYaw !== undefined) {
          const diff = Math.atan2(Math.sin(entry.targetYaw - entity.yaw), Math.cos(entry.targetYaw - entity.yaw));
          entity.yaw += diff * alpha;
        }
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        if (entity.type === 'ender_dragon') {
          entry.walkPhase += dt * 5.0;
          if (entry.wingL) entry.wingL.rotation.z = Math.sin(entry.walkPhase) * 0.38;
          if (entry.wingR) entry.wingR.rotation.z = -Math.sin(entry.walkPhase) * 0.38;
        } else if (entity.type === 'wither') {
          entry.walkPhase += dt * 4.2;
          if (entry.halo) entry.halo.rotation.y += dt * (entity.health < entity.maxHealth * 0.5 ? 5.2 : 2.6);
        } else {
          const horizSpeed = Math.hypot(entity.vx, entity.vz);
          if (horizSpeed > 0.25) {
            entry.walkPhase += dt * horizSpeed * 3.0;
            const swing = Math.sin(entry.walkPhase) * 0.45;
            if (entry.legL) entry.legL.rotation.x = swing;
            if (entry.legR) entry.legR.rotation.x = -swing;
            if (entry.armL) entry.armL.rotation.x = -swing * 0.8;
            if (entry.armR) entry.armR.rotation.x = swing * 0.8;
            if (entity.type === 'chicken') {
              const flap = Math.abs(Math.sin(entry.walkPhase * 1.4)) * 0.42;
              if (entry.wingL) entry.wingL.rotation.z = -flap;
              if (entry.wingR) entry.wingR.rotation.z = flap;
            }
          }
        }
      });

      this.remoteProjectiles.forEach((entry) => {
        entry.age += dt;
        // Extrapolate smoothly between 20Hz patches and blend towards authoritative target
        entry.state.x = THREE.MathUtils.lerp(entry.state.x + entry.state.vx * dt, entry.targetX, alpha);
        entry.state.y = THREE.MathUtils.lerp(entry.state.y + entry.state.vy * dt, entry.targetY, alpha);
        entry.state.z = THREE.MathUtils.lerp(entry.state.z + entry.state.vz * dt, entry.targetZ, alpha);
        entry.mesh.position.set(entry.state.x, entry.state.y, entry.state.z);
        if (entry.state.kind === 'sonic_boom') {
          entry.mesh.scale.setScalar(1 + entry.age * 0.35);
        } else if (
          entry.state.kind === 'player_fireball' ||
          entry.state.kind === 'wither_skull' ||
          entry.state.kind === 'dragon_fireball'
        ) {
          entry.mesh.rotation.y += dt * 6;
        } else if (entry.state.kind === 'arrow' || entry.state.kind === 'mob_arrow') {
          const spd = Math.hypot(entry.state.vx, entry.state.vy, entry.state.vz);
          if (spd > 0.2) {
            this.scratchDir.set(entry.state.vx / spd, entry.state.vy / spd, entry.state.vz / spd);
            entry.mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          }
        }
      });
      return;
    }

    // Update Mobs (Singleplayer)
    this.mobs.forEach((entry, id) => {
      const { entity, mesh } = entry;

      if (entry.hurtTimer > 0) {
        entry.hurtTimer = Math.max(0, entry.hurtTimer - dt);
        mesh.scale.setScalar(1 + entry.hurtTimer * 0.35);
      } else if (mesh.scale.x !== 1) {
        mesh.scale.setScalar(1);
      }

      if (entity.type === 'ender_dragon') {
        entry.walkPhase += dt * 5.0;
        const dx = playerPos.x - entity.x;
        const dz = playerPos.z - entity.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        // Swoop / circle around player and fire dragon fireballs
        const orbitYaw = Math.atan2(dx, dz) + (dist < 14 ? 0.85 : 0);
        entity.yaw = Math.atan2(dx, dz);
        entity.vx = Math.sin(orbitYaw) * 9.0;
        entity.vz = Math.cos(orbitYaw) * 9.0;
        entity.vy = (playerPos.y + 10.5 - entity.y) * 0.75;

        entity.x += entity.vx * dt;
        entity.y += entity.vy * dt;
        entity.z += entity.vz * dt;
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        if (entry.wingL) entry.wingL.rotation.z = Math.sin(entry.walkPhase) * 0.38;
        if (entry.wingR) entry.wingR.rotation.z = -Math.sin(entry.walkPhase) * 0.38;

        if (entity.attackCooldown > 0) entity.attackCooldown -= dt;
        if (isHostileAllowed && dist < 4.5 && entity.attackCooldown <= 0) {
          this.scratchKb.set(dx, 2, dz).normalize().multiplyScalar(8);
          onPlayerDamage(8, this.scratchKb);
          entity.attackCooldown = 2.0;
        } else if (isHostileAllowed && dist < 38 && dist >= 6 && entity.attackCooldown <= 0) {
          this.scratchAim.set(dx, playerPos.y + 1.0 - entity.y, dz).normalize();
          this.scratchPos.set(entity.x, entity.y - 0.3, entity.z);
          this.spawnFireball('dragon_fireball', this.scratchPos, this.scratchAim, false);
          entity.attackCooldown = 3.1;
        }
        return;
      }

      if (entity.type === 'wither') {
        entry.walkPhase += dt * 4.2;
        if (entry.halo) entry.halo.rotation.y += dt * (entity.health < entity.maxHealth * 0.5 ? 5.2 : 2.6);
        const dx = playerPos.x - entity.x;
        const dz = playerPos.z - entity.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        entity.yaw = Math.atan2(dx, dz);

        const enraged = entity.health < entity.maxHealth * 0.5;
        const hoverY = playerPos.y + (enraged ? 4.2 : 6.0) + Math.sin(entry.walkPhase * 0.6) * 0.8;
        const moveAng = entity.yaw + (dist < 10 ? 1.15 : 0.25);
        entity.vx = Math.sin(moveAng) * (enraged ? 7.5 : 5.2);
        entity.vz = Math.cos(moveAng) * (enraged ? 7.5 : 5.2);
        entity.vy = (hoverY - entity.y) * 1.6;

        entity.x += entity.vx * dt;
        entity.y += entity.vy * dt;
        entity.z += entity.vz * dt;
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        if (entity.attackCooldown > 0) entity.attackCooldown -= dt;
        if (isHostileAllowed && dist < 36 && entity.attackCooldown <= 0) {
          this.scratchAim.set(dx, playerPos.y + 1.1 - (entity.y + 2.0), dz).normalize();
          this.scratchPos.set(entity.x, entity.y + 2.0, entity.z);
          this.spawnFireball('wither_skull', this.scratchPos, this.scratchAim, false);
          entity.attackCooldown = enraged ? 1.45 : 2.35;
        }
        return;
      }

      const dx = playerPos.x - entity.x;
      const dz = playerPos.z - entity.z;
      const distSq = dx * dx + dz * dz;
      // Pause distant mob physics beyond 46 blocks so render thread stays silky smooth
      if (distSq > 46 * 46) return;
      const dist = Math.sqrt(distSq);

      if (dist < 18 && Math.random() < 0.004 && this.onMobSound) {
        this.onMobSound(entity.type);
      }

      if (entity.type === 'iron_golem') {
        // Friendly protector: hunts nearest hostile mob!
        let nearestHostile: { id: string; mob: MobEntity; d: number } | null = null;
        this.mobs.forEach((other, otherId) => {
          if (!other.entity.isHostile || other.entity.health <= 0) return;
          const od = Math.hypot(other.entity.x - entity.x, other.entity.y - entity.y, other.entity.z - entity.z);
          if (od < 22 && (!nearestHostile || od < nearestHostile.d)) {
            nearestHostile = { id: otherId, mob: other.entity, d: od };
          }
        });

        if (nearestHostile) {
          const target = (nearestHostile as { id: string; mob: MobEntity; d: number });
          const tx = target.mob.x - entity.x;
          const tz = target.mob.z - entity.z;
          entity.yaw = Math.atan2(tx, tz);
          entity.vx += (Math.sin(entity.yaw) * 4.4 - entity.vx) * Math.min(1, 7 * dt);
          entity.vz += (Math.cos(entity.yaw) * 4.4 - entity.vz) * Math.min(1, 7 * dt);
          if (target.d < 2.4 && entity.attackCooldown <= 0) {
            this.scratchKb.set(tx, 0, tz).normalize();
            this.damageMob(target.id, 14, this.scratchKb);
            const victim = this.mobs.get(target.id);
            if (victim) victim.entity.vy = 11.5;
            this.spawnParticleBurst(target.mob.x, target.mob.y + 1, target.mob.z, '#e2e8f0', 8);
            entity.attackCooldown = 1.25;
            if (this.onMobSound) this.onMobSound('iron_golem');
          }
        } else {
          entity.stateTimer -= dt;
          if (entity.stateTimer <= 0) {
            entity.stateTimer = 2.5 + Math.random() * 3.0;
            entity.yaw += (Math.random() - 0.5) * Math.PI;
            entity.targetX = Math.sin(entity.yaw) * 1.4;
            entity.targetZ = Math.cos(entity.yaw) * 1.4;
          }
          entity.vx += ((entity.targetX || 0) - entity.vx) * Math.min(1, 5 * dt);
          entity.vz += ((entity.targetZ || 0) - entity.vz) * Math.min(1, 5 * dt);
        }
      } else if (entity.isHostile && isHostileAllowed && dist < 26.0 && (entity.type !== 'enderman' || entity.provoked || dist < 6)) {
        entity.targetPlayer = true;
        entity.yaw = Math.atan2(dx, dz);

        if (entity.type === 'skeleton' && dist < 18.0 && dist > 3.5) {
          const strafe = Math.sin(entity.stateTimer * 2) * 1.6;
          entity.vx += (Math.cos(entity.yaw) * strafe - entity.vx) * 4 * dt;
          entity.vz += (-Math.sin(entity.yaw) * strafe - entity.vz) * 4 * dt;
          if (entity.attackCooldown <= 0) {
            this.scratchAim.set(dx, playerPos.y + 1.2 - (entity.y + 1.4), dz).normalize();
            this.scratchPos.set(entity.x, entity.y + 1.4, entity.z);
            this.spawnPlayerArrow(this.scratchPos, this.scratchAim, false);
            entity.attackCooldown = 2.0;
          }
        } else if (entity.type === 'warden') {
          const speed = 4.5;
          entity.vx += (Math.sin(entity.yaw) * speed - entity.vx) * Math.min(1, 7 * dt);
          entity.vz += (Math.cos(entity.yaw) * speed - entity.vz) * Math.min(1, 7 * dt);
          if (dist < 2.6 && Math.abs(playerPos.y - entity.y) < 2.8 && entity.attackCooldown <= 0) {
            this.scratchKb.set(dx, 0.7, dz).normalize().multiplyScalar(10.0);
            onPlayerDamage(10, this.scratchKb);
            entity.attackCooldown = 1.45;
          } else if (dist >= 5.0 && dist < 24.0 && entity.attackCooldown <= 0) {
            this.scratchAim.set(dx, playerPos.y + 1.0 - (entity.y + 1.6), dz).normalize();
            this.scratchPos.set(entity.x, entity.y + 1.6, entity.z);
            this.spawnFireball('sonic_boom', this.scratchPos, this.scratchAim, false);
            entity.attackCooldown = 3.6;
          }
        } else {
          const speed = entity.type === 'spider' ? 5.2 : entity.type === 'enderman' ? 6.2 : 3.9;
          const targetVx = Math.sin(entity.yaw) * speed;
          const targetVz = Math.cos(entity.yaw) * speed;
          entity.vx += (targetVx - entity.vx) * Math.min(1, 8 * dt);
          entity.vz += (targetVz - entity.vz) * Math.min(1, 8 * dt);

          if (dist < 1.9 && Math.abs(playerPos.y - entity.y) < 2.2 && entity.attackCooldown <= 0) {
            const dmg = entity.type === 'creeper' ? 14 : entity.type === 'enderman' ? 7 : 4;
            this.scratchKb.set(dx, 0.5, dz).normalize().multiplyScalar(6.5);
            onPlayerDamage(dmg, this.scratchKb);
            entity.attackCooldown = 1.1;
            if (entity.type === 'creeper') {
              this.explodeAt(world, entity.x, entity.y + 0.5, entity.z, 3.8, playerPos, onPlayerDamage);
              this.scene.remove(mesh);
              disposeEntityObject(mesh);
              this.mobs.delete(id);
              return;
            }
          }
        }
      } else {
        entity.stateTimer -= dt;
        if (entity.stateTimer <= 0) {
          entity.stateTimer = 2.0 + Math.random() * 3.5;
          if (Math.random() < 0.65) {
            entity.yaw += (Math.random() - 0.5) * Math.PI * 1.4;
            const wSpeed = entity.provoked ? 4.8 : 1.7;
            entity.targetX = Math.sin(entity.yaw) * wSpeed;
            entity.targetZ = Math.cos(entity.yaw) * wSpeed;
          } else {
            entity.targetX = 0;
            entity.targetZ = 0;
          }
        }
        entity.vx += ((entity.targetX || 0) - entity.vx) * Math.min(1, 5 * dt);
        entity.vz += ((entity.targetZ || 0) - entity.vz) * Math.min(1, 5 * dt);
      }

      if (entity.attackCooldown > 0) entity.attackCooldown -= dt;

      this.scratchPos.set(entity.x, entity.y, entity.z);
      this.scratchVel.set(entity.vx, Math.max(-35, entity.vy - PhysicsEngine.GRAVITY * dt), entity.vz);
      const mobHalfWidth = entity.type === 'warden' || entity.type === 'iron_golem' ? 0.55 : 0.35;
      const mobHeight = entity.type === 'warden' || entity.type === 'iron_golem' ? 2.6 : 1.8;
      const res = PhysicsEngine.moveEntity(world, this.scratchPos, this.scratchVel, mobHalfWidth, mobHeight, dt, false);

      if (res.hitWall && res.isGrounded) {
        this.scratchVel.y = 8.2;
      }

      if (res.inWater) {
        if (!entry.wasInWater) {
          if (dist < 28 && this.onSplash) this.onSplash(this.scratchPos.x, this.scratchPos.y + 0.5, this.scratchPos.z, 0.72, false);
        }
        this.scratchVel.x = this.scratchVel.x * Math.exp(-2.8 * dt) + res.waterFlowX * 2.0 * dt;
        this.scratchVel.z = this.scratchVel.z * Math.exp(-2.8 * dt) + res.waterFlowZ * 2.0 * dt;
        const buoy = PhysicsEngine.GRAVITY * 1.25 * res.waterSubmersion;
        this.scratchVel.y = (this.scratchVel.y + buoy * dt) * Math.exp(-3.5 * dt);
        if (res.hitWall) this.scratchVel.y = Math.max(this.scratchVel.y, 4.5);
      } else if (entry.wasInWater && this.scratchVel.y > 0.8) {
        if (dist < 28 && this.onSplash) this.onSplash(this.scratchPos.x, this.scratchPos.y + 0.4, this.scratchPos.z, 0.48, true);
      }
      entry.wasInWater = res.inWater;

      const horizSpeed = Math.hypot(this.scratchVel.x, this.scratchVel.z);
      if (horizSpeed > 0.25) {
        entry.walkPhase += dt * horizSpeed * 3.0;
        const swing = Math.sin(entry.walkPhase) * 0.45;
        if (entry.legL) entry.legL.rotation.x = swing;
        if (entry.legR) entry.legR.rotation.x = -swing;
        if (entry.armL) entry.armL.rotation.x = -swing * 0.8;
        if (entry.armR) entry.armR.rotation.x = swing * 0.8;
        if (entity.type === 'chicken') {
          const flap = Math.abs(Math.sin(entry.walkPhase * 1.4)) * 0.42;
          if (entry.wingL) entry.wingL.rotation.z = -flap;
          if (entry.wingR) entry.wingR.rotation.z = flap;
        }
      }

      entity.x = this.scratchPos.x;
      entity.y = this.scratchPos.y;
      entity.z = this.scratchPos.z;
      entity.vx = this.scratchVel.x;
      entity.vy = this.scratchVel.y;
      entity.vz = this.scratchVel.z;

      mesh.position.set(entity.x, entity.y, entity.z);
      mesh.rotation.y = entity.yaw;
    });

    // Update Dragon Fireballs, Wither Skulls, Player Fireballs & Warden Sonic Booms
    this.fireballs.forEach(({ entity, mesh }, id) => {
      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;
      mesh.position.set(entity.x, entity.y, entity.z);
      if (entity.kind !== 'sonic_boom') {
        mesh.rotation.y += dt * 6;
      } else {
        mesh.scale.setScalar(1 + (5.0 - entity.lifetime) * 0.35);
      }
      entity.lifetime -= dt;

      if (Math.random() < 0.32) {
        const trailCol =
          entity.kind === 'sonic_boom'
            ? '#22d3ee'
            : entity.kind === 'player_fireball'
            ? '#f97316'
            : entity.kind === 'wither_skull'
            ? '#38bdf8'
            : '#d946ef';
        this.spawnParticleBurst(entity.x, entity.y, entity.z, trailCol, 2);
      }

      // Check player hit for enemy projectiles
      if (!entity.fromPlayer && isHostileAllowed) {
        const pDist = Math.hypot(playerPos.x - entity.x, playerPos.y + 1.0 - entity.y, playerPos.z - entity.z);
        if (pDist < (entity.kind === 'sonic_boom' ? 1.4 : 1.1)) {
          if (entity.radius > 0) {
            this.explodeAt(world, entity.x, entity.y, entity.z, entity.radius, playerPos, onPlayerDamage);
          } else {
            this.scratchKb.set(entity.vx, 3.0, entity.vz).normalize().multiplyScalar(10);
            onPlayerDamage(entity.damage, this.scratchKb);
          }
          this.scene.remove(mesh);
          this.fireballs.delete(id);
          return;
        }
      }

      // Check mob hit for player fireballs
      if (entity.fromPlayer) {
        let hitMob = false;
        this.mobs.forEach(({ entity: mob }) => {
          if (hitMob || mob.type === 'iron_golem') return;
          const mDist = Math.hypot(mob.x - entity.x, mob.y + 1.0 - entity.y, mob.z - entity.z);
          if (mDist < 1.8) {
            this.explodeAt(world, entity.x, entity.y, entity.z, entity.radius, playerPos, onPlayerDamage);
            this.scene.remove(mesh);
            this.fireballs.delete(id);
            hitMob = true;
          }
        });
        if (hitMob) return;
      }

      // Check terrain impact (sonic boom passes through walls!)
      if (entity.kind !== 'sonic_boom') {
        const hitBlock = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
        if (hitBlock !== BlockType.AIR && hitBlock !== BlockType.WATER) {
          this.explodeAt(world, entity.x, entity.y, entity.z, entity.radius, playerPos, onPlayerDamage);
          this.scene.remove(mesh);
          this.fireballs.delete(id);
          return;
        }
      }

      if (entity.lifetime <= 0) {
        this.scene.remove(mesh);
        this.fireballs.delete(id);
      }
    });

    // Update Arrows
    this.arrows.forEach(({ entity, mesh }, id) => {
      const curBlock = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
      const inWater = curBlock === BlockType.WATER;
      const drag = Math.exp((inWater ? -4.5 : -0.3) * dt);

      entity.vx *= drag;
      entity.vz *= drag;
      entity.vy = (entity.vy - 18.0 * dt) * drag;

      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;
      mesh.position.set(entity.x, entity.y, entity.z);

      const spd = Math.hypot(entity.vx, entity.vy, entity.vz);
      if (spd > 0.2) {
        this.scratchDir.set(entity.vx / spd, entity.vy / spd, entity.vz / spd);
        mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
      }

      entity.lifetime -= dt;

      const hitBlock = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
      if (hitBlock !== BlockType.AIR && hitBlock !== BlockType.WATER) {
        this.spawnParticleBurst(entity.x, entity.y, entity.z, '#d6d3d1', 4);
        this.scene.remove(mesh);
        this.arrows.delete(id);
        return;
      }

      if (entity.fromPlayer) {
        let hitTarget = false;
        this.mobs.forEach(({ entity: mob }, mobId) => {
          if (hitTarget) return;
          const hitDist = Math.hypot(mob.x - entity.x, mob.y + 0.9 - entity.y, mob.z - entity.z);
          if (hitDist < 1.35) {
            this.scratchKb.set(entity.vx, 0, entity.vz).normalize();
            this.damageMob(mobId, 8, this.scratchKb);
            this.scene.remove(mesh);
            this.arrows.delete(id);
            hitTarget = true;
          }
        });
        if (hitTarget) return;
      } else if (isHostileAllowed) {
        const playerDist = Math.hypot(playerPos.x - entity.x, playerPos.y + 1.0 - entity.y, playerPos.z - entity.z);
        if (playerDist < 0.85) {
          this.scratchKb.set(entity.vx, 0.4, entity.vz).normalize().multiplyScalar(5.5);
          onPlayerDamage(4, this.scratchKb);
          this.scene.remove(mesh);
          this.arrows.delete(id);
          return;
        }
      }

      if (entity.lifetime <= 0) {
        this.scene.remove(mesh);
        this.arrows.delete(id);
      }
    });

    // Update Ender Pearls
    this.enderPearls.forEach(({ entity, mesh }, id) => {
      const drag = Math.exp(-0.22 * dt);
      entity.vx *= drag;
      entity.vz *= drag;
      entity.vy -= 22.0 * dt;
      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;
      mesh.position.set(entity.x, entity.y, entity.z);
      entity.lifetime -= dt;

      const block = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
      if ((block !== BlockType.AIR && block !== BlockType.WATER) || entity.lifetime <= 0) {
        this.scratchPos.set(entity.x, entity.y + 0.5, entity.z);
        entity.onLand(this.scratchPos);
        this.spawnParticleBurst(entity.x, entity.y, entity.z, '#a855f7', 16);
        this.scene.remove(mesh);
        this.enderPearls.delete(id);
      }
    });
  }

  public explodeAt(
    world: VoxelWorld,
    x: number,
    y: number,
    z: number,
    radius: number = 3.5,
    playerPos?: THREE.Vector3,
    onPlayerDamage?: (dmg: number, kb?: THREE.Vector3) => void
  ) {
    if (this.onExplosion) this.onExplosion(x, y, z);

    const rInt = Math.ceil(radius);
    const rSq = radius * radius;
    const craterChanges: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[] = [];
    for (let dx = -rInt; dx <= rInt; dx++) {
      for (let dy = -rInt; dy <= rInt; dy++) {
        for (let dz = -rInt; dz <= rInt; dz++) {
          if (dx * dx + dy * dy + dz * dz <= rSq) {
            const bx = Math.floor(x + dx);
            const by = Math.floor(y + dy);
            const bz = Math.floor(z + dz);
            if (by <= 0) continue;
            if (this.isMultiplayer && by <= 4) continue;
            const blk = world.getBlock(bx, by, bz);
            if (blk !== BlockType.AIR && blk !== BlockType.BEDROCK && blk !== BlockType.OBSIDIAN) {
              world.setBlock(bx, by, bz, BlockType.AIR);
              if (this.isMultiplayer) {
                craterChanges.push({ x: bx, y: by, z: bz, type: BlockType.AIR, oldType: blk });
              }
            }
          }
        }
      }
    }
    world.rebuildDirtyChunks();
    if (this.isMultiplayer && craterChanges.length > 0 && this.onBlocksChanged) {
      this.onBlocksChanged(craterChanges, 'build');
    }
    this.spawnParticleBurst(x, y, z, '#f97316', 28);

    if (playerPos && onPlayerDamage) {
      const dist = Math.hypot(playerPos.x - x, playerPos.y - y, playerPos.z - z);
      if (dist < radius * 1.8) {
        const scale = Math.max(0, 1 - dist / (radius * 1.8));
        const kb = new THREE.Vector3(playerPos.x - x, 1.2, playerPos.z - z).normalize().multiplyScalar(11 * scale);
        onPlayerDamage(Math.max(2, Math.round(14 * scale)), kb);
      }
    }

    const toHit: { id: string; dmg: number; dir: THREE.Vector3 }[] = [];
    this.mobs.forEach(({ entity }, id) => {
      const dist = Math.hypot(entity.x - x, entity.y - y, entity.z - z);
      if (dist < radius * 1.8) {
        const scale = Math.max(0, 1 - dist / (radius * 1.8));
        toHit.push({
          id,
          dmg: Math.max(2, Math.round(18 * scale)),
          dir: new THREE.Vector3(entity.x - x, 1, entity.z - z).normalize(),
        });
      }
    });
    for (const h of toHit) {
      this.damageMob(h.id, h.dmg, h.dir);
    }
  }

  public spawnParticleBurst(x: number, y: number, z: number, color: string, count: number = 10) {
    if (this.activeParticles.length >= MAX_PARTICLES) return;

    let col = this.particleColors.get(color);
    if (!col) {
      col = new THREE.Color(color);
      this.particleColors.set(color, col);
    }

    const available = MAX_PARTICLES - this.activeParticles.length;
    const spawnCount = Math.min(count, 24, available);
    for (let i = 0; i < spawnCount; i++) {
      this.activeParticles.push({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 6.5,
        vy: Math.random() * 5.0 + 1.5,
        vz: (Math.random() - 0.5) * 6.5,
        life: 0.45 + Math.random() * 0.25,
        color: col,
      });
    }
  }

  public updateParticles(dt: number) {
    const active = this.activeParticles;
    if (active.length === 0) {
      if (this.particlePoolMesh.count !== 0) {
        this.particlePoolMesh.count = 0;
      }
      return;
    }

    let i = active.length - 1;
    while (i >= 0) {
      const p = active[i];
      p.life -= dt;
      if (p.life <= 0) {
        active[i] = active[active.length - 1];
        active.pop();
      } else {
        p.vy -= 18.0 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
      i--;
    }

    const len = active.length;
    this.particlePoolMesh.count = len;
    if (len > 0) {
      const dummy = this.particleDummy;
      for (let j = 0; j < len; j++) {
        const p = active[j];
        dummy.position.set(p.x, p.y, p.z);
        dummy.updateMatrix();
        this.particlePoolMesh.setMatrixAt(j, dummy.matrix);
        this.particlePoolMesh.setColorAt(j, p.color);
      }
      this.particlePoolMesh.instanceMatrix.needsUpdate = true;
      if (this.particlePoolMesh.instanceColor) this.particlePoolMesh.instanceColor.needsUpdate = true;
    }
  }
}
