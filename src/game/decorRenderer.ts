/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType, DecorStateData } from './types';
import {
  getBedColorHex,
  getWoodColorHex,
  isBannerBlock,
  isBedBlock,
  isCabinetBlock,
  isCandleBlock,
  isChairBlock,
  isCustomDecorRendered,
  isDoorBlock,
  isFenceGateBlock,
  isLanternBlock,
  isTableBlock,
  isTrapdoorBlock,
} from './constants';
import { TextureManager } from './textures';
import {
  ProceduralPattern,
  buildProceduralTexturePair,
  getCachedBoxGeometry,
  isCachedSharedGeometry,
} from './proceduralMaterials';

interface StaticPart {
  geom: THREE.BufferGeometry;
  matKey: string;
  mat: THREE.Material;
  matrix: THREE.Matrix4;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
}

interface DecorEntry {
  type: BlockType;
  chunkKey: string;
  group: THREE.Group;
  hasDynamicChildren: boolean;
  staticParts: StaticPart[];
  meta: DecorStateData;
  basePos: THREE.Vector3;
  pivot?: THREE.Object3D;
  pivot2?: THREE.Object3D;
  targetAngle: number;
  currentAngle: number;
  targetAngle2: number;
  currentAngle2: number;
  isTrapdoor?: boolean;
  ringTimer: number;
  lightKind?: 'warm' | 'soul' | 'candle' | 'soul_candle';
  lightYOffset?: number;
  flames?: THREE.Object3D[];
}

interface ChunkBatch {
  meshes: THREE.Mesh[];
  geoms: THREE.BufferGeometry[];
}

interface NearbyLight {
  distSq: number;
  pos: THREE.Vector3;
  kind: 'warm' | 'soul' | 'candle' | 'soul_candle';
  yOff: number;
}

function disposeGroupResources(root: THREE.Object3D, sharedMats: Set<THREE.Material>) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry && !isCachedSharedGeometry(mesh.geometry) && !disposedGeoms.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposedGeoms.add(mesh.geometry);
      }
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (!sharedMats.has(m) && !disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      } else if (mat && !sharedMats.has(mat) && !disposedMats.has(mat)) {
        mat.dispose();
        disposedMats.add(mat);
      }
    }
  });
}

function getFacingRotationY(facing: number | undefined): number {
  const f = ((facing ?? 0) & 3) as 0 | 1 | 2 | 3;
  // 0: North (-Z), 1: East (+X), 2: South (+Z), 3: West (-X)
  if (f === 1) return -Math.PI * 0.5;
  if (f === 2) return Math.PI;
  if (f === 3) return Math.PI * 0.5;
  return 0;
}

function getChunkKey(x: number, z: number): string {
  return `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
}

// Reusable math scratch objects (zero GC per frame / per rebuild)
const _tmpMat4 = new THREE.Matrix4();
const _tmpLocal = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpPos = new THREE.Vector3();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpEuler = new THREE.Euler();
const _tmpNormMat = new THREE.Matrix3();
const _tmpV3 = new THREE.Vector3();

function mergeTransformedParts(parts: StaticPart[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (let i = 0; i < parts.length; i++) {
    const g = parts[i].geom;
    const index = g.getIndex();
    totalVerts += index ? index.count : g.attributes.position.count;
  }

  const posOut = new Float32Array(totalVerts * 3);
  const normOut = new Float32Array(totalVerts * 3);
  const uvOut = new Float32Array(totalVerts * 2);

  let writeVert = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const g = part.geom;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute | undefined;
    const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
    const index = g.getIndex();
    const count = index ? index.count : pos.count;
    _tmpNormMat.getNormalMatrix(part.matrix);

    for (let k = 0; k < count; k++) {
      const srcIdx = index ? index.getX(k) : k;
      const pDst = writeVert * 3;
      const uDst = writeVert * 2;

      _tmpV3.set(pos.getX(srcIdx), pos.getY(srcIdx), pos.getZ(srcIdx)).applyMatrix4(part.matrix);
      posOut[pDst] = _tmpV3.x;
      posOut[pDst + 1] = _tmpV3.y;
      posOut[pDst + 2] = _tmpV3.z;

      if (norm) {
        _tmpV3.set(norm.getX(srcIdx), norm.getY(srcIdx), norm.getZ(srcIdx)).applyMatrix3(_tmpNormMat).normalize();
        normOut[pDst] = _tmpV3.x;
        normOut[pDst + 1] = _tmpV3.y;
        normOut[pDst + 2] = _tmpV3.z;
      } else {
        normOut[pDst] = 0;
        normOut[pDst + 1] = 1;
        normOut[pDst + 2] = 0;
      }

      if (uv) {
        uvOut[uDst] = uv.getX(srcIdx);
        uvOut[uDst + 1] = uv.getY(srcIdx);
      }
      writeVert++;
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
  merged.computeBoundingSphere();
  return merged;
}

const _sharedPlaneCache = new Map<string, THREE.PlaneGeometry>();
function getCachedPlaneGeometry(w: number, h: number): THREE.PlaneGeometry {
  const key = `${w.toFixed(4)}_${h.toFixed(4)}`;
  let g = _sharedPlaneCache.get(key);
  if (!g) {
    g = new THREE.PlaneGeometry(w, h);
    _sharedPlaneCache.set(key, g);
  }
  return g;
}

export class DecorRenderer {
  private scene: THREE.Scene;
  private entries: Map<string, DecorEntry> = new Map();
  private chunkEntries: Map<string, Set<string>> = new Map();
  private chunkBatches: Map<string, ChunkBatch> = new Map();
  private dirtyChunks: Set<string> = new Set();

  private sharedMaterials: Map<string, THREE.MeshStandardMaterial> = new Map();
  private sharedMaterialSet: Set<THREE.Material> = new Set();
  private ownedTextures: THREE.Texture[] = [];
  private itemIconTexCache: Map<string, THREE.Texture> = new Map();
  private paintingMatCache: Map<string, THREE.MeshStandardMaterial> = new Map();
  private itemFrameMatCache: Map<string, THREE.MeshStandardMaterial> = new Map();
  private lightPool: THREE.PointLight[] = [];
  private nearbyLightsScratch: NearbyLight[] = [];
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    for (let i = 0; i < 6; i++) {
      const pl = new THREE.PointLight(0xffb44d, 0, 12, 1.8);
      pl.castShadow = false;
      this.scene.add(pl);
      this.lightPool.push(pl);
    }
  }

  private getTexturedMat(
    key: string,
    opts: {
      pattern?: ProceduralPattern;
      color: string | number;
      seed?: number;
      roughness?: number;
      metalness?: number;
      bumpScale?: number;
      emissive?: string | number;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      depthWrite?: boolean;
    }
  ): { key: string; mat: THREE.MeshStandardMaterial } {
    const existing = this.sharedMaterials.get(key);
    if (existing) return { key, mat: existing };

    let map: THREE.Texture | undefined;
    let bumpMap: THREE.Texture | undefined;
    if (opts.pattern) {
      const pair = buildProceduralTexturePair(opts.pattern, opts.color, opts.seed ?? 1);
      map = pair.map;
      bumpMap = pair.bumpMap;
      this.ownedTextures.push(pair.map, pair.bumpMap);
    }

    const params: THREE.MeshStandardMaterialParameters = {
      color: map ? 0xffffff : opts.color,
      roughness: opts.roughness ?? 0.82,
      metalness: opts.metalness ?? 0.04,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0,
      transparent: !!opts.transparent,
      opacity: opts.opacity ?? 1.0,
      depthWrite: opts.depthWrite ?? !opts.transparent,
    };
    if (map) params.map = map;
    if (bumpMap) {
      params.bumpMap = bumpMap;
      params.bumpScale = opts.bumpScale ?? 0.025;
    }
    const mat = new THREE.MeshStandardMaterial(params);
    this.sharedMaterials.set(key, mat);
    this.sharedMaterialSet.add(mat);
    return { key, mat };
  }

  private getItemIconTexture(itemId: string): THREE.Texture {
    const cached = this.itemIconTexCache.get(itemId);
    if (cached) return cached;
    if (typeof Image === 'undefined') {
      const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
      fallback.colorSpace = THREE.SRGBColorSpace;
      fallback.needsUpdate = true;
      this.itemIconTexCache.set(itemId, fallback);
      return fallback;
    }
    const dataUrl = TextureManager.getItemIcon(itemId);
    const img = new Image();
    const tex = new THREE.Texture(img);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    img.onload = () => {
      if (this.disposed) return;
      tex.needsUpdate = true;
    };
    img.src = dataUrl;
    this.itemIconTexCache.set(itemId, tex);
    return tex;
  }

  private getPaintingMaterial(artId: number, w: number, h: number): { key: string; mat: THREE.MeshStandardMaterial } {
    const key = `painting_art_${artId}_${w}x${h}`;
    const existing = this.paintingMatCache.get(key);
    if (existing) return { key, mat: existing };
    let tex: THREE.Texture;
    if (typeof document === 'undefined') {
      const fallback = new THREE.DataTexture(new Uint8Array([146, 114, 72, 255]), 1, 1, THREE.RGBAFormat);
      fallback.colorSpace = THREE.SRGBColorSpace;
      fallback.needsUpdate = true;
      this.ownedTextures.push(fallback);
      tex = fallback;
    } else {
      tex = TextureManager.getPaintingTexture(artId, w, h);
    }
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.68,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.paintingMatCache.set(key, mat);
    this.sharedMaterialSet.add(mat);
    return { key, mat };
  }

  private getItemFrameMaterial(itemId: string): { key: string; mat: THREE.MeshStandardMaterial } {
    const key = `item_frame_icon_${itemId}`;
    const existing = this.itemFrameMatCache.get(key);
    if (existing) return { key, mat: existing };
    const tex = this.getItemIconTexture(itemId);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      transparent: false,
      alphaTest: 0.2,
      roughness: 0.6,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.itemFrameMatCache.set(key, mat);
    this.sharedMaterialSet.add(mat);
    return { key, mat };
  }

  private makeBox(
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow = true,
    renderOrder = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(getCachedBoxGeometry(w, h, d, 1.0), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    if (renderOrder !== 0) mesh.renderOrder = renderOrder;
    return mesh;
  }

  /** Record a static box part in local rotated block space to be chunk-batched into a merged draw call. */
  private addStaticBox(
    entry: DecorEntry,
    rootMatrix: THREE.Matrix4,
    w: number,
    h: number,
    d: number,
    matInfo: { key: string; mat: THREE.Material },
    x: number,
    y: number,
    z: number,
    castShadow = true,
    renderOrder = 0,
    rotZ = 0,
    receiveShadow = true
  ) {
    _tmpPos.set(x, y, z);
    _tmpEuler.set(0, 0, rotZ);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpLocal.compose(_tmpPos, _tmpQuat, _tmpScale);
    const worldMat = new THREE.Matrix4().multiplyMatrices(rootMatrix, _tmpLocal);
    entry.staticParts.push({
      geom: getCachedBoxGeometry(w, h, d, 1.0),
      matKey: `${matInfo.key}|cs:${castShadow ? 1 : 0}|rs:${receiveShadow ? 1 : 0}|ro:${renderOrder}`,
      mat: matInfo.mat,
      matrix: worldMat,
      castShadow,
      receiveShadow,
      renderOrder,
    });
  }

  /** Record a static front-facing plane part (paintings, item frame icons). */
  private addStaticPlane(
    entry: DecorEntry,
    rootMatrix: THREE.Matrix4,
    w: number,
    h: number,
    matInfo: { key: string; mat: THREE.Material },
    x: number,
    y: number,
    z: number,
    rotZ = 0,
    receiveShadow = true,
    renderOrder = 0
  ) {
    _tmpPos.set(x, y, z);
    _tmpEuler.set(0, 0, rotZ);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpLocal.compose(_tmpPos, _tmpQuat, _tmpScale);
    const worldMat = new THREE.Matrix4().multiplyMatrices(rootMatrix, _tmpLocal);
    entry.staticParts.push({
      geom: getCachedPlaneGeometry(w, h),
      matKey: `${matInfo.key}|cs:0|rs:${receiveShadow ? 1 : 0}|ro:${renderOrder}`,
      mat: matInfo.mat,
      matrix: worldMat,
      castShadow: false,
      receiveShadow,
      renderOrder,
    });
  }

  private getRootMatrix(x: number, y: number, z: number, facing: number | undefined): THREE.Matrix4 {
    _tmpPos.set(x + 0.5, y, z + 0.5);
    _tmpEuler.set(0, getFacingRotationY(facing), 0);
    _tmpQuat.setFromEuler(_tmpEuler);
    return _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale).clone();
  }

  private disposeChunkBatch(chunkKey: string) {
    const batch = this.chunkBatches.get(chunkKey);
    if (!batch) return;
    for (const m of batch.meshes) {
      this.scene.remove(m);
    }
    for (const g of batch.geoms) {
      g.dispose();
    }
    this.chunkBatches.delete(chunkKey);
  }

  private rebuildChunkBatch(chunkKey: string) {
    this.disposeChunkBatch(chunkKey);
    const keys = this.chunkEntries.get(chunkKey);
    if (!keys || keys.size === 0) return;

    const groups = new Map<string, StaticPart[]>();
    for (const entryKey of keys) {
      const entry = this.entries.get(entryKey);
      if (!entry) continue;
      for (let i = 0; i < entry.staticParts.length; i++) {
        const part = entry.staticParts[i];
        let list = groups.get(part.matKey);
        if (!list) {
          list = [];
          groups.set(part.matKey, list);
        }
        list.push(part);
      }
    }

    if (groups.size === 0) return;

    const meshes: THREE.Mesh[] = [];
    const geoms: THREE.BufferGeometry[] = [];
    for (const list of groups.values()) {
      const sample = list[0];
      const merged = mergeTransformedParts(list);
      const mesh = new THREE.Mesh(merged, sample.mat);
      mesh.castShadow = sample.castShadow;
      mesh.receiveShadow = sample.receiveShadow;
      mesh.renderOrder = sample.renderOrder;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.scene.add(mesh);
      meshes.push(mesh);
      geoms.push(merged);
    }
    this.chunkBatches.set(chunkKey, { meshes, geoms });
  }

  public flushDirtyChunks() {
    if (this.dirtyChunks.size === 0) return;
    for (const chunkKey of this.dirtyChunks) {
      this.rebuildChunkBatch(chunkKey);
    }
    this.dirtyChunks.clear();
  }

  public getStats() {
    let staticPartCount = 0;
    let dynamicMeshes = 0;
    for (const entry of this.entries.values()) {
      staticPartCount += entry.staticParts.length;
      if (entry.hasDynamicChildren) {
        entry.group.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) dynamicMeshes++;
        });
      }
    }
    let staticBatchMeshes = 0;
    for (const b of this.chunkBatches.values()) {
      staticBatchMeshes += b.meshes.length;
    }
    return {
      entryCount: this.entries.size,
      chunkBatchCount: this.chunkBatches.size,
      staticBatchMeshes,
      dynamicMeshes,
      staticPartCount,
      cachedMaterials: this.sharedMaterials.size + this.paintingMatCache.size + this.itemFrameMatCache.size,
      dirtyChunks: this.dirtyChunks.size,
      totalDrawCalls: staticBatchMeshes + dynamicMeshes,
    };
  }

  public removeBlock(x: number, y: number, z: number) {
    const key = `${x},${y},${z}`;
    const existing = this.entries.get(key);
    if (!existing) return;
    if (existing.hasDynamicChildren) {
      this.scene.remove(existing.group);
      disposeGroupResources(existing.group, this.sharedMaterialSet);
    }
    const bucket = this.chunkEntries.get(existing.chunkKey);
    if (bucket) {
      bucket.delete(key);
      if (bucket.size === 0) this.chunkEntries.delete(existing.chunkKey);
    }
    if (existing.staticParts.length > 0) {
      this.dirtyChunks.add(existing.chunkKey);
    }
    this.entries.delete(key);
  }

  public triggerBellRing(x: number, y: number, z: number) {
    const entry = this.entries.get(`${x},${y},${z}`);
    if (entry && entry.type === BlockType.BELL) {
      entry.ringTimer = 1.85;
    }
  }

  public clear() {
    for (const entry of this.entries.values()) {
      if (entry.hasDynamicChildren) {
        this.scene.remove(entry.group);
        disposeGroupResources(entry.group, this.sharedMaterialSet);
      }
    }
    this.entries.clear();
    this.chunkEntries.clear();
    for (const ck of Array.from(this.chunkBatches.keys())) {
      this.disposeChunkBatch(ck);
    }
    this.dirtyChunks.clear();
    for (const pl of this.lightPool) {
      pl.intensity = 0;
    }
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    for (const mat of this.sharedMaterials.values()) {
      mat.dispose();
    }
    this.sharedMaterials.clear();
    for (const mat of this.paintingMatCache.values()) {
      // Do NOT dispose mat.map — owned by TextureManager.paintingCache
      mat.dispose();
    }
    this.paintingMatCache.clear();
    for (const mat of this.itemFrameMatCache.values()) {
      mat.dispose();
    }
    this.itemFrameMatCache.clear();
    this.sharedMaterialSet.clear();
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.length = 0;
    for (const tex of this.itemIconTexCache.values()) {
      tex.dispose();
    }
    this.itemIconTexCache.clear();
    for (const pl of this.lightPool) {
      this.scene.remove(pl);
    }
    this.lightPool = [];
  }

  public syncBlock(x: number, y: number, z: number, type: BlockType, meta?: DecorStateData | null) {
    const key = `${x},${y},${z}`;
    const prev = this.entries.get(key);
    if (!isCustomDecorRendered(type)) {
      if (prev) this.removeBlock(x, y, z);
      return;
    }

    const cleanMeta: DecorStateData = meta ? { ...meta } : {};
    const prevAngle = prev?.currentAngle;
    const prevAngle2 = prev?.currentAngle2;
    const prevRing = prev?.ringTimer ?? 0;

    if (prev) {
      this.removeBlock(x, y, z);
    }

    const chunkKey = getChunkKey(x, z);
    const rootMatrix = this.getRootMatrix(x, y, z, cleanMeta.facing);
    const root = new THREE.Group();
    root.position.set(x + 0.5, y, z + 0.5);

    const rotContainer = new THREE.Group();
    rotContainer.rotation.y = getFacingRotationY(cleanMeta.facing);
    root.add(rotContainer);

    const entry: DecorEntry = {
      type,
      chunkKey,
      group: root,
      hasDynamicChildren: false,
      staticParts: [],
      meta: cleanMeta,
      basePos: new THREE.Vector3(x + 0.5, y, z + 0.5),
      targetAngle: 0,
      currentAngle: 0,
      targetAngle2: 0,
      currentAngle2: 0,
      ringTimer: prevRing,
    };

    if (isDoorBlock(type)) {
      this.buildDoor(rotContainer, entry, type, cleanMeta, prevAngle);
    } else if (isTrapdoorBlock(type)) {
      this.buildTrapdoor(rotContainer, entry, type, cleanMeta, prevAngle);
    } else if (isFenceGateBlock(type)) {
      this.buildFenceGate(rotContainer, rootMatrix, entry, type, cleanMeta, prevAngle, prevAngle2);
    } else if (isBedBlock(type)) {
      this.buildBed(entry, rootMatrix, type, cleanMeta);
    } else if (isTableBlock(type)) {
      this.buildTable(entry, rootMatrix, type);
    } else if (isChairBlock(type)) {
      this.buildChair(entry, rootMatrix, type);
    } else if (isCabinetBlock(type)) {
      this.buildCabinetOrShelf(entry, rootMatrix, type);
    } else if (type === BlockType.FLOWER_POT || type === BlockType.POTTED_SHRUB) {
      this.buildFlowerPot(entry, rootMatrix, type, cleanMeta);
    } else if (type === BlockType.ARMOR_STAND) {
      this.buildArmorStand(entry, rootMatrix, cleanMeta);
    } else if (type === BlockType.PAINTING) {
      this.buildPainting(entry, rootMatrix, cleanMeta);
    } else if (type === BlockType.ITEM_FRAME) {
      this.buildItemFrame(entry, rootMatrix, cleanMeta);
    } else if (type === BlockType.CHAIN) {
      this.buildChain(entry, rootMatrix);
    } else if (type === BlockType.BELL) {
      this.buildBell(rotContainer, rootMatrix, entry);
    } else if (isLanternBlock(type)) {
      this.buildLantern(entry, rootMatrix, type, cleanMeta);
    } else if (isCandleBlock(type)) {
      this.buildCandles(rotContainer, rootMatrix, entry, type, cleanMeta);
    } else if (isBannerBlock(type)) {
      this.buildBanner(entry, rootMatrix, type, cleanMeta);
    }

    if (entry.hasDynamicChildren) {
      this.scene.add(root);
    }
    this.entries.set(key, entry);
    let bucket = this.chunkEntries.get(chunkKey);
    if (!bucket) {
      bucket = new Set();
      this.chunkEntries.set(chunkKey, bucket);
    }
    bucket.add(key);
    if (entry.staticParts.length > 0) {
      this.dirtyChunks.add(chunkKey);
    }
  }

  private getWoodPair(type: BlockType) {
    const wood = getWoodColorHex(type);
    const pat: ProceduralPattern = wood.isMetal ? 'metal' : type === BlockType.STONE_TABLE ? 'stone' : 'wood';
    const seed = type * 13 + 7;
    const main = this.getTexturedMat(`${pat}_p_${wood.primary}`, {
      pattern: pat,
      color: wood.primary,
      seed,
      roughness: wood.isMetal ? 0.30 : type === BlockType.STONE_TABLE ? 0.80 : 0.78,
      metalness: wood.isMetal ? 0.78 : 0.04,
      bumpScale: wood.isMetal ? 0.022 : 0.032,
    });
    const trim = this.getTexturedMat(`${pat}_t_${wood.trim}`, {
      pattern: pat,
      color: wood.trim,
      seed: seed + 5,
      roughness: wood.isMetal ? 0.36 : type === BlockType.STONE_TABLE ? 0.86 : 0.86,
      metalness: wood.isMetal ? 0.70 : 0.04,
      bumpScale: wood.isMetal ? 0.024 : 0.036,
    });
    return { wood, main, trim };
  }

  private buildDoor(
    parent: THREE.Group,
    entry: DecorEntry,
    type: BlockType,
    meta: DecorStateData,
    prevAngle?: number
  ) {
    entry.hasDynamicChildren = true;
    const { wood, main, trim } = this.getWoodPair(type);
    const knob = this.getTexturedMat(wood.isMetal ? 'iron_knob' : 'brass_knob', {
      pattern: wood.isMetal ? 'metal' : 'brass',
      color: wood.isMetal ? '#475569' : '#eab308',
      seed: 31,
      roughness: 0.24,
      metalness: 0.86,
      bumpScale: 0.015,
    });
    // True translucent glass pane (fixes opaque #93c5fd box!)
    const glass = this.getTexturedMat('door_glass_clear', {
      color: '#bfe3ff',
      roughness: 0.08,
      metalness: 0.06,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const hingeIron = this.getTexturedMat('door_hinge_iron', {
      pattern: 'metal',
      color: '#334155',
      seed: 37,
      roughness: 0.38,
      metalness: 0.80,
      bumpScale: 0.02,
    });

    const isRightHinge = meta.hinge === 'right';
    const isUpper = meta.part === 'upper';
    const hingeX = isRightHinge ? 0.40625 : -0.40625;
    const leafOffsetX = isRightHinge ? -0.40625 : 0.40625;
    const target = meta.open ? (isRightHinge ? Math.PI * 0.5 : -Math.PI * 0.5) : 0;

    const pivot = new THREE.Group();
    pivot.position.set(hingeX, 0, -0.40625);
    pivot.rotation.y = prevAngle ?? target;

    const leaf = new THREE.Group();
    leaf.position.set(leafOffsetX, 0, 0);

    // Side stiles & rails
    leaf.add(this.makeBox(0.14, 1.0, 0.175, trim.mat, -0.43, 0.5, 0));
    leaf.add(this.makeBox(0.14, 1.0, 0.175, trim.mat, 0.43, 0.5, 0));
    leaf.add(this.makeBox(0.74, 0.12, 0.175, trim.mat, 0, 0.06, 0));
    leaf.add(this.makeBox(0.74, 0.12, 0.175, trim.mat, 0, 0.94, 0));

    // Iron hinge plates on hinge side
    const hingeSideX = isRightHinge ? 0.43 : -0.43;
    leaf.add(this.makeBox(0.16, 0.08, 0.19, hingeIron.mat, hingeSideX, 0.22, 0));
    leaf.add(this.makeBox(0.16, 0.08, 0.19, hingeIron.mat, hingeSideX, 0.78, 0));

    if (!isUpper) {
      leaf.add(this.makeBox(0.74, 0.76, 0.125, main.mat, 0, 0.5, 0));
      leaf.add(this.makeBox(0.54, 0.52, 0.15, trim.mat, 0, 0.5, 0));
      leaf.add(this.makeBox(0.40, 0.38, 0.162, main.mat, 0, 0.5, 0));
    } else {
      leaf.add(this.makeBox(0.74, 0.24, 0.135, main.mat, 0, 0.24, 0));
      leaf.add(this.makeBox(0.18, 0.50, 0.13, main.mat, -0.26, 0.62, 0));
      leaf.add(this.makeBox(0.18, 0.50, 0.13, main.mat, 0.26, 0.62, 0));
      leaf.add(this.makeBox(0.055, 0.46, 0.142, trim.mat, 0, 0.62, 0));
      leaf.add(this.makeBox(0.38, 0.055, 0.142, trim.mat, 0, 0.62, 0));
      if (!wood.isMetal) {
        leaf.add(this.makeBox(0.36, 0.44, 0.035, glass.mat, 0, 0.62, 0, false, 1));
      }
      // Lock backplate & brass/iron handle
      const handleX = isRightHinge ? -0.32 : 0.32;
      leaf.add(this.makeBox(0.11, 0.18, 0.19, hingeIron.mat, handleX, 0.16, 0));
      leaf.add(this.makeBox(0.06, 0.08, 0.245, knob.mat, handleX, 0.16, 0));
    }

    pivot.add(leaf);
    parent.add(pivot);
    entry.pivot = pivot;
    entry.targetAngle = target;
    entry.currentAngle = prevAngle ?? target;
  }

  private buildTrapdoor(
    parent: THREE.Group,
    entry: DecorEntry,
    type: BlockType,
    meta: DecorStateData,
    prevAngle?: number
  ) {
    entry.hasDynamicChildren = true;
    const { wood, main, trim } = this.getWoodPair(type);
    const hingeIron = this.getTexturedMat('door_hinge_iron', {
      pattern: 'metal',
      color: '#334155',
      seed: 37,
      roughness: 0.38,
      metalness: 0.80,
      bumpScale: 0.02,
    });

    const isTop = meta.half === 'top';
    const pivotY = isTop ? 0.90625 : 0.09375;
    const target = meta.open ? (isTop ? Math.PI * 0.5 : -Math.PI * 0.5) : 0;

    const pivot = new THREE.Group();
    pivot.position.set(0, pivotY, -0.40625);
    pivot.rotation.x = prevAngle ?? target;

    const slab = new THREE.Group();
    slab.position.set(0, 0, 0.40625);
    slab.add(this.makeBox(1.0, 0.16, 0.14, trim.mat, 0, 0, -0.43));
    slab.add(this.makeBox(1.0, 0.16, 0.14, trim.mat, 0, 0, 0.43));
    slab.add(this.makeBox(0.14, 0.16, 0.72, trim.mat, -0.43, 0, 0));
    slab.add(this.makeBox(0.14, 0.16, 0.72, trim.mat, 0.43, 0, 0));
    slab.add(this.makeBox(0.72, 0.11, 0.16, main.mat, 0, 0, 0));
    slab.add(this.makeBox(0.16, 0.11, 0.72, main.mat, 0, 0, 0));
    // Corner hinge straps & pull ring
    slab.add(this.makeBox(0.12, 0.175, 0.12, hingeIron.mat, -0.26, 0, -0.43));
    slab.add(this.makeBox(0.12, 0.175, 0.12, hingeIron.mat, 0.26, 0, -0.43));
    if (!wood.isMetal) {
      slab.add(this.makeBox(0.12, 0.185, 0.06, hingeIron.mat, 0, 0, 0.41));
    }

    pivot.add(slab);
    parent.add(pivot);
    entry.pivot = pivot;
    entry.isTrapdoor = true;
    entry.targetAngle = target;
    entry.currentAngle = prevAngle ?? target;
  }

  private buildFenceGate(
    parent: THREE.Group,
    rootMatrix: THREE.Matrix4,
    entry: DecorEntry,
    type: BlockType,
    meta: DecorStateData,
    prevAngle?: number,
    prevAngle2?: number
  ) {
    entry.hasDynamicChildren = true;
    const { main, trim } = this.getWoodPair(type);
    const iron = this.getTexturedMat('door_hinge_iron', {
      pattern: 'metal',
      color: '#334155',
      seed: 37,
      roughness: 0.38,
      metalness: 0.80,
      bumpScale: 0.02,
    });

    // Static anchor posts batched per chunk!
    this.addStaticBox(entry, rootMatrix, 0.14, 0.74, 0.16, trim, -0.43, 0.62, 0);
    this.addStaticBox(entry, rootMatrix, 0.14, 0.74, 0.16, trim, 0.43, 0.62, 0);
    this.addStaticBox(entry, rootMatrix, 0.16, 0.06, 0.18, iron, -0.43, 0.96, 0);
    this.addStaticBox(entry, rootMatrix, 0.16, 0.06, 0.18, iron, 0.43, 0.96, 0);

    const openTarget = meta.open ? Math.PI * 0.5 : 0;

    // Left leaf
    const pivotL = new THREE.Group();
    pivotL.position.set(-0.36, 0.56, 0);
    pivotL.rotation.y = prevAngle ?? -openTarget;
    pivotL.add(this.makeBox(0.36, 0.14, 0.12, main.mat, 0.18, 0.22, 0));
    pivotL.add(this.makeBox(0.36, 0.14, 0.12, main.mat, 0.18, -0.14, 0));
    pivotL.add(this.makeBox(0.1, 0.52, 0.12, trim.mat, 0.31, 0.04, 0));
    pivotL.add(this.makeBox(0.08, 0.08, 0.145, iron.mat, 0.31, 0.04, 0));
    parent.add(pivotL);

    // Right leaf
    const pivotR = new THREE.Group();
    pivotR.position.set(0.36, 0.56, 0);
    pivotR.rotation.y = prevAngle2 ?? openTarget;
    pivotR.add(this.makeBox(0.36, 0.14, 0.12, main.mat, -0.18, 0.22, 0));
    pivotR.add(this.makeBox(0.36, 0.14, 0.12, main.mat, -0.18, -0.14, 0));
    pivotR.add(this.makeBox(0.1, 0.52, 0.12, trim.mat, -0.31, 0.04, 0));
    pivotR.add(this.makeBox(0.08, 0.08, 0.145, iron.mat, -0.31, 0.04, 0));
    parent.add(pivotR);

    entry.pivot = pivotL;
    entry.pivot2 = pivotR;
    entry.targetAngle = -openTarget;
    entry.currentAngle = prevAngle ?? -openTarget;
    entry.targetAngle2 = openTarget;
    entry.currentAngle2 = prevAngle2 ?? openTarget;
  }

  private buildBed(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType, meta: DecorStateData) {
    const woolColor = getBedColorHex(type);
    const quilt = this.getTexturedMat(`bed_quilt_${woolColor}`, {
      pattern: 'quilt',
      color: woolColor,
      seed: 101 + type,
      roughness: 0.92,
      bumpScale: 0.028,
    });
    const pillow = this.getTexturedMat('bed_pillow_tex', {
      pattern: 'fabric',
      color: '#f8fafc',
      seed: 102,
      roughness: 0.90,
      bumpScale: 0.020,
    });
    const frame = this.getTexturedMat('bed_frame_oak', {
      pattern: 'wood',
      color: '#6b4724',
      seed: 103,
      roughness: 0.84,
      bumpScale: 0.032,
    });
    const trim = this.getTexturedMat('bed_frame_dark', {
      pattern: 'wood',
      color: '#4a2f15',
      seed: 104,
      roughness: 0.88,
      bumpScale: 0.034,
    });

    if (meta.part === 'head') {
      this.addStaticBox(entry, rootMatrix, 0.16, 0.25, 0.16, trim, -0.4, 0.125, -0.4);
      this.addStaticBox(entry, rootMatrix, 0.16, 0.25, 0.16, trim, 0.4, 0.125, -0.4);
      this.addStaticBox(entry, rootMatrix, 0.98, 0.56, 0.1, frame, 0, 0.49, -0.44);
      this.addStaticBox(entry, rootMatrix, 1.0, 0.08, 0.13, trim, 0, 0.79, -0.44);
      this.addStaticBox(entry, rootMatrix, 0.96, 0.14, 0.92, frame, 0, 0.25, 0.04);
      this.addStaticBox(entry, rootMatrix, 0.92, 0.23, 0.42, pillow, 0, 0.43, -0.18);
      this.addStaticBox(entry, rootMatrix, 0.76, 0.09, 0.28, pillow, 0, 0.58, -0.22);
      // Folded sheet cuff separating pillow and quilt
      this.addStaticBox(entry, rootMatrix, 0.95, 0.26, 0.10, pillow, 0, 0.44, 0.02);
      this.addStaticBox(entry, rootMatrix, 0.94, 0.25, 0.44, quilt, 0, 0.44, 0.28);
    } else {
      this.addStaticBox(entry, rootMatrix, 0.16, 0.22, 0.16, trim, -0.4, 0.11, 0.4);
      this.addStaticBox(entry, rootMatrix, 0.16, 0.22, 0.16, trim, 0.4, 0.11, 0.4);
      this.addStaticBox(entry, rootMatrix, 0.96, 0.14, 0.94, frame, 0, 0.25, -0.02);
      this.addStaticBox(entry, rootMatrix, 0.94, 0.25, 0.92, quilt, 0, 0.44, -0.04);
      this.addStaticBox(entry, rootMatrix, 0.98, 0.30, 0.08, frame, 0, 0.35, 0.45);
      this.addStaticBox(entry, rootMatrix, 1.0, 0.07, 0.11, trim, 0, 0.52, 0.45);
    }
  }

  private buildTable(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType) {
    const { main, trim } = this.getWoodPair(type);
    // Beveled tabletop & apron skirt
    this.addStaticBox(entry, rootMatrix, 0.98, 0.12, 0.98, main, 0, 0.94, 0);
    this.addStaticBox(entry, rootMatrix, 0.84, 0.09, 0.84, trim, 0, 0.835, 0);
    if (type === BlockType.STONE_TABLE) {
      this.addStaticBox(entry, rootMatrix, 0.36, 0.10, 0.36, main, 0, 0.76, 0);
      this.addStaticBox(entry, rootMatrix, 0.30, 0.56, 0.30, trim, 0, 0.42, 0);
      this.addStaticBox(entry, rootMatrix, 0.64, 0.12, 0.64, trim, 0, 0.06, 0);
      this.addStaticBox(entry, rootMatrix, 0.48, 0.06, 0.48, main, 0, 0.15, 0);
    } else {
      for (const sx of [-0.35, 0.35]) {
        for (const sz of [-0.35, 0.35]) {
          this.addStaticBox(entry, rootMatrix, 0.13, 0.82, 0.13, trim, sx, 0.41, sz);
        }
      }
      // Subtle lower stretcher rails
      this.addStaticBox(entry, rootMatrix, 0.62, 0.06, 0.06, trim, 0, 0.24, -0.35);
      this.addStaticBox(entry, rootMatrix, 0.62, 0.06, 0.06, trim, 0, 0.24, 0.35);
    }
  }

  private buildChair(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType) {
    const { main, trim } = this.getWoodPair(type);
    if (type === BlockType.WOODEN_STOOL) {
      this.addStaticBox(entry, rootMatrix, 0.66, 0.10, 0.66, main, 0, 0.47, 0);
      this.addStaticBox(entry, rootMatrix, 0.52, 0.06, 0.52, trim, 0, 0.40, 0);
      for (const sx of [-0.21, 0.21]) {
        for (const sz of [-0.21, 0.21]) {
          this.addStaticBox(entry, rootMatrix, 0.095, 0.41, 0.095, trim, sx, 0.205, sz);
        }
      }
      this.addStaticBox(entry, rootMatrix, 0.38, 0.05, 0.05, trim, 0, 0.14, 0.21);
      this.addStaticBox(entry, rootMatrix, 0.38, 0.05, 0.05, trim, 0, 0.14, -0.21);
      return;
    }

    this.addStaticBox(entry, rootMatrix, 0.74, 0.10, 0.74, main, 0, 0.47, 0);
    this.addStaticBox(entry, rootMatrix, 0.60, 0.06, 0.60, trim, 0, 0.40, 0);
    for (const sx of [-0.28, 0.28]) {
      for (const sz of [-0.28, 0.28]) {
        this.addStaticBox(entry, rootMatrix, 0.105, 0.43, 0.105, trim, sx, 0.215, sz);
      }
    }
    this.addStaticBox(entry, rootMatrix, 0.50, 0.05, 0.05, trim, 0, 0.16, 0.28);
    // Backrest posts & slats
    this.addStaticBox(entry, rootMatrix, 0.105, 0.62, 0.105, trim, -0.28, 0.78, -0.28);
    this.addStaticBox(entry, rootMatrix, 0.105, 0.62, 0.105, trim, 0.28, 0.78, -0.28);
    this.addStaticBox(entry, rootMatrix, 0.50, 0.12, 0.075, main, 0, 0.97, -0.28);
    this.addStaticBox(entry, rootMatrix, 0.50, 0.10, 0.065, main, 0, 0.73, -0.28);
  }

  private buildCabinetOrShelf(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType) {
    const { main, trim } = this.getWoodPair(type);
    const knob = this.getTexturedMat('brass_knob', {
      pattern: 'brass',
      color: '#eab308',
      seed: 31,
      roughness: 0.24,
      metalness: 0.86,
      bumpScale: 0.015,
    });

    if (type === BlockType.DECORATIVE_SHELF) {
      this.addStaticBox(entry, rootMatrix, 0.96, 0.96, 0.10, trim, 0, 0.5, -0.43);
      this.addStaticBox(entry, rootMatrix, 0.08, 0.96, 0.48, trim, -0.44, 0.5, -0.24);
      this.addStaticBox(entry, rootMatrix, 0.08, 0.96, 0.48, trim, 0.44, 0.5, -0.24);
      this.addStaticBox(entry, rootMatrix, 0.84, 0.07, 0.46, main, 0, 0.05, -0.23);
      this.addStaticBox(entry, rootMatrix, 0.84, 0.07, 0.46, main, 0, 0.48, -0.23);
      this.addStaticBox(entry, rootMatrix, 0.84, 0.07, 0.46, main, 0, 0.93, -0.23);
      // Textured hardcover books + gold spine bands + glazed vase
      const b1 = this.getTexturedMat('shelf_book_red', { pattern: 'leather', color: '#b91c1c', seed: 201, roughness: 0.78 });
      const b2 = this.getTexturedMat('shelf_book_blue', { pattern: 'leather', color: '#0369a1', seed: 202, roughness: 0.78 });
      const b3 = this.getTexturedMat('shelf_book_amber', { pattern: 'leather', color: '#ca8a04', seed: 203, roughness: 0.78 });
      this.addStaticBox(entry, rootMatrix, 0.085, 0.28, 0.24, b1, -0.28, 0.655, -0.22);
      this.addStaticBox(entry, rootMatrix, 0.085, 0.26, 0.24, b2, -0.19, 0.645, -0.22);
      this.addStaticBox(entry, rootMatrix, 0.085, 0.23, 0.24, b3, -0.10, 0.630, -0.22);
      this.addStaticBox(entry, rootMatrix, 0.09, 0.03, 0.25, knob, -0.28, 0.68, -0.22);
      const vase = this.getTexturedMat('shelf_vase_teal', { pattern: 'terracotta', color: '#0d9488', seed: 204, roughness: 0.26 });
      this.addStaticBox(entry, rootMatrix, 0.16, 0.18, 0.16, vase, 0.22, 0.175, -0.22);
      this.addStaticBox(entry, rootMatrix, 0.10, 0.06, 0.10, vase, 0.22, 0.29, -0.22);
      this.addStaticBox(entry, rootMatrix, 0.13, 0.03, 0.13, vase, 0.22, 0.33, -0.22);
      return;
    }

    // Storage cabinet with crown molding, plinth base, framed doors, brass pulls
    this.addStaticBox(entry, rootMatrix, 0.94, 0.90, 0.86, main, 0, 0.50, -0.02);
    this.addStaticBox(entry, rootMatrix, 0.98, 0.07, 0.92, trim, 0, 0.035, -0.01);
    this.addStaticBox(entry, rootMatrix, 1.00, 0.08, 0.96, trim, 0, 0.96, 0.01);
    this.addStaticBox(entry, rootMatrix, 0.40, 0.78, 0.055, trim, -0.225, 0.49, 0.43);
    this.addStaticBox(entry, rootMatrix, 0.40, 0.78, 0.055, trim, 0.225, 0.49, 0.43);
    this.addStaticBox(entry, rootMatrix, 0.28, 0.62, 0.068, main, -0.225, 0.49, 0.43);
    this.addStaticBox(entry, rootMatrix, 0.28, 0.62, 0.068, main, 0.225, 0.49, 0.43);
    this.addStaticBox(entry, rootMatrix, 0.045, 0.14, 0.06, knob, -0.085, 0.52, 0.47);
    this.addStaticBox(entry, rootMatrix, 0.045, 0.14, 0.06, knob, 0.085, 0.52, 0.47);
  }

  private buildFlowerPot(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType, meta: DecorStateData) {
    const clay = this.getTexturedMat('terracotta_pot', { pattern: 'terracotta', color: '#a05237', seed: 301, roughness: 0.86, bumpScale: 0.03 });
    const clayRim = this.getTexturedMat('terracotta_rim', { pattern: 'terracotta', color: '#b46246', seed: 302, roughness: 0.82, bumpScale: 0.028 });
    const soil = this.getTexturedMat('pot_soil', { pattern: 'soil', color: '#4a311e', seed: 303, roughness: 0.96, bumpScale: 0.04 });

    // Hollowed pot + lip rim + inner soil
    this.addStaticBox(entry, rootMatrix, 0.375, 0.08, 0.375, clay, 0, 0.04, 0);
    this.addStaticBox(entry, rootMatrix, 0.375, 0.26, 0.06, clay, 0, 0.21, -0.1575);
    this.addStaticBox(entry, rootMatrix, 0.375, 0.26, 0.06, clay, 0, 0.21, 0.1575);
    this.addStaticBox(entry, rootMatrix, 0.06, 0.26, 0.255, clay, -0.1575, 0.21, 0);
    this.addStaticBox(entry, rootMatrix, 0.06, 0.26, 0.255, clay, 0.1575, 0.21, 0);
    this.addStaticBox(entry, rootMatrix, 0.41, 0.06, 0.065, clayRim, 0, 0.36, -0.172);
    this.addStaticBox(entry, rootMatrix, 0.41, 0.06, 0.065, clayRim, 0, 0.36, 0.172);
    this.addStaticBox(entry, rootMatrix, 0.065, 0.06, 0.28, clayRim, -0.172, 0.36, 0);
    this.addStaticBox(entry, rootMatrix, 0.065, 0.06, 0.28, clayRim, 0.172, 0.36, 0);
    this.addStaticBox(entry, rootMatrix, 0.255, 0.26, 0.255, soil, 0, 0.21, 0);

    const item = type === BlockType.POTTED_SHRUB ? 'fern' : meta.pottedItem;
    if (!item) return;

    const stem = this.getTexturedMat('plant_stem', { pattern: 'foliage', color: '#2f7a24', seed: 304, roughness: 0.86 });
    if (item === 'cactus') {
      const cact = this.getTexturedMat('pot_cactus', { pattern: 'foliage', color: '#3b6b1d', seed: 305, roughness: 0.84 });
      const bud = this.getTexturedMat('pot_petal_pink', { pattern: 'fabric', color: '#f472b6', seed: 306, roughness: 0.72 });
      this.addStaticBox(entry, rootMatrix, 0.20, 0.48, 0.20, cact, 0, 0.54, 0);
      this.addStaticBox(entry, rootMatrix, 0.08, 0.08, 0.08, bud, 0.03, 0.81, 0);
      return;
    }
    if (item === 'oak_sapling') {
      const trunk = this.getTexturedMat('pot_trunk', { pattern: 'wood', color: '#6b4724', seed: 307, roughness: 0.88 });
      const leaf = this.getTexturedMat('pot_leaf', { pattern: 'foliage', color: '#2e8b2e', seed: 308, roughness: 0.84 });
      this.addStaticBox(entry, rootMatrix, 0.09, 0.30, 0.09, trunk, 0, 0.47, 0);
      this.addStaticBox(entry, rootMatrix, 0.34, 0.22, 0.34, leaf, 0, 0.66, 0);
      this.addStaticBox(entry, rootMatrix, 0.22, 0.14, 0.22, leaf, 0, 0.80, 0);
      return;
    }
    if (item === 'fern') {
      const leaf = this.getTexturedMat('pot_fern', { pattern: 'foliage', color: '#22a13c', seed: 309, roughness: 0.82 });
      this.addStaticBox(entry, rootMatrix, 0.09, 0.34, 0.09, stem, 0, 0.46, 0);
      this.addStaticBox(entry, rootMatrix, 0.38, 0.07, 0.11, leaf, 0, 0.53, 0);
      this.addStaticBox(entry, rootMatrix, 0.11, 0.07, 0.38, leaf, 0, 0.53, 0);
      this.addStaticBox(entry, rootMatrix, 0.24, 0.12, 0.24, leaf, 0, 0.63, 0);
      return;
    }

    this.addStaticBox(entry, rootMatrix, 0.055, 0.38, 0.055, stem, 0, 0.50, 0);
    this.addStaticBox(entry, rootMatrix, 0.12, 0.05, 0.06, stem, 0.07, 0.46, 0);
    const petalColor =
      item === 'dandelion' ? '#facc15' : item === 'blue_orchid' ? '#38bdf8' : item === 'lavender' ? '#a855f7' : '#ef4444';
    const petal = this.getTexturedMat(`pot_petal_${petalColor}`, { pattern: 'fabric', color: petalColor, seed: 310, roughness: 0.72 });
    if (item === 'lavender') {
      this.addStaticBox(entry, rootMatrix, 0.14, 0.32, 0.14, petal, 0, 0.72, 0);
    } else {
      this.addStaticBox(entry, rootMatrix, 0.22, 0.15, 0.22, petal, 0, 0.73, 0);
      const core = this.getTexturedMat('flower_core', { pattern: 'fabric', color: '#fef08a', seed: 311, roughness: 0.7 });
      this.addStaticBox(entry, rootMatrix, 0.10, 0.18, 0.10, core, 0, 0.74, 0);
    }
  }

  private buildArmorStand(entry: DecorEntry, rootMatrix: THREE.Matrix4, meta: DecorStateData) {
    if (meta.part === 'upper') return;
    const stone = this.getTexturedMat('stand_base_stone', { pattern: 'stone', color: '#787d85', seed: 401, roughness: 0.86, bumpScale: 0.03 });
    const wood = this.getTexturedMat('stand_wood', { pattern: 'wood', color: '#9c7241', seed: 402, roughness: 0.84, bumpScale: 0.025 });

    this.addStaticBox(entry, rootMatrix, 0.76, 0.065, 0.76, stone, 0, 0.0325, 0);
    this.addStaticBox(entry, rootMatrix, 0.105, 0.72, 0.105, wood, -0.14, 0.42, 0);
    this.addStaticBox(entry, rootMatrix, 0.105, 0.72, 0.105, wood, 0.14, 0.42, 0);
    this.addStaticBox(entry, rootMatrix, 0.46, 0.10, 0.14, wood, 0, 0.78, 0);
    this.addStaticBox(entry, rootMatrix, 0.10, 0.58, 0.10, wood, -0.13, 1.12, 0);
    this.addStaticBox(entry, rootMatrix, 0.10, 0.58, 0.10, wood, 0.13, 1.12, 0);
    this.addStaticBox(entry, rootMatrix, 0.76, 0.11, 0.14, wood, 0, 1.4, 0);
    this.addStaticBox(entry, rootMatrix, 0.11, 0.46, 0.11, wood, 0, 1.66, 0);

    const armor = meta.armor || [];
    const armorStyle = (itemId: string | null | undefined) => {
      if (!itemId) return null;
      if (itemId.includes('diamond')) return { color: '#22d3ee', metalness: 0.62, roughness: 0.20, pat: 'metal' as ProceduralPattern };
      if (itemId.includes('iron')) return { color: '#e2e8f0', metalness: 0.82, roughness: 0.26, pat: 'metal' as ProceduralPattern };
      if (itemId.includes('gold')) return { color: '#facc15', metalness: 0.90, roughness: 0.22, pat: 'brass' as ProceduralPattern };
      if (itemId.includes('shield')) return { color: '#64748b', metalness: 0.70, roughness: 0.34, pat: 'metal' as ProceduralPattern };
      return { color: '#854d0e', metalness: 0.05, roughness: 0.82, pat: 'leather' as ProceduralPattern };
    };

    const h = armorStyle(armor[0]);
    if (h) {
      const m = this.getTexturedMat(`stand_armor_${h.color}`, { pattern: h.pat, color: h.color, seed: 410, metalness: h.metalness, roughness: h.roughness });
      this.addStaticBox(entry, rootMatrix, 0.48, 0.36, 0.48, m, 0, 1.72, 0);
    }
    const c = armorStyle(armor[1]);
    if (c) {
      const m = this.getTexturedMat(`stand_armor_${c.color}`, { pattern: c.pat, color: c.color, seed: 410, metalness: c.metalness, roughness: c.roughness });
      this.addStaticBox(entry, rootMatrix, 0.52, 0.56, 0.30, m, 0, 1.16, 0);
    }
    const l = armorStyle(armor[2]);
    if (l) {
      const m = this.getTexturedMat(`stand_armor_${l.color}`, { pattern: l.pat, color: l.color, seed: 410, metalness: l.metalness, roughness: l.roughness });
      this.addStaticBox(entry, rootMatrix, 0.20, 0.46, 0.20, m, -0.14, 0.54, 0);
      this.addStaticBox(entry, rootMatrix, 0.20, 0.46, 0.20, m, 0.14, 0.54, 0);
    }
    const b = armorStyle(armor[3]);
    if (b) {
      const m = this.getTexturedMat(`stand_armor_${b.color}`, { pattern: b.pat, color: b.color, seed: 410, metalness: b.metalness, roughness: b.roughness });
      this.addStaticBox(entry, rootMatrix, 0.22, 0.20, 0.24, m, -0.14, 0.17, 0.01);
      this.addStaticBox(entry, rootMatrix, 0.22, 0.20, 0.24, m, 0.14, 0.17, 0.01);
    }
  }

  private buildPainting(entry: DecorEntry, rootMatrix: THREE.Matrix4, meta: DecorStateData) {
    const w = Math.max(1, Math.min(4, meta.artW ?? 1));
    const h = Math.max(1, Math.min(2, meta.artH ?? 1));
    const artId = meta.artId ?? 0;

    const frame = this.getTexturedMat('painting_frame_wood', { pattern: 'wood', color: '#5c3818', seed: 501, roughness: 0.82, bumpScale: 0.032 });
    const canvasBack = this.getTexturedMat('painting_back_canvas', { pattern: 'fabric', color: '#3b2410', seed: 502, roughness: 0.90 });
    const art = this.getPaintingMaterial(artId, w, h);

    const cx = (w - 1) * 0.5;
    const cy = 0.5 + (h - 1) * 0.5;
    const fw = w - 0.06;
    const fh = h - 0.06;
    const rim = 0.065;

    // Backing panel + 4 carved outer frame moulding bars for real depth (no flat box!)
    this.addStaticBox(entry, rootMatrix, fw, fh, 0.04, canvasBack, cx, cy, -0.48);
    this.addStaticBox(entry, rootMatrix, fw, rim, 0.065, frame, cx, cy + fh * 0.5 - rim * 0.5, -0.4675);
    this.addStaticBox(entry, rootMatrix, fw, rim, 0.065, frame, cx, cy - fh * 0.5 + rim * 0.5, -0.4675);
    this.addStaticBox(entry, rootMatrix, rim, fh - rim * 2, 0.065, frame, cx - fw * 0.5 + rim * 0.5, cy, -0.4675);
    this.addStaticBox(entry, rootMatrix, rim, fh - rim * 2, 0.065, frame, cx + fw * 0.5 - rim * 0.5, cy, -0.4675);

    // Clean Z-offset (0.014 forward of backing front -0.46) + polygonOffset prevents z-fighting
    this.addStaticPlane(entry, rootMatrix, fw - rim * 2, fh - rim * 2, art, cx, cy, -0.446);
  }

  private buildItemFrame(entry: DecorEntry, rootMatrix: THREE.Matrix4, meta: DecorStateData) {
    const frame = this.getTexturedMat('item_frame_wood', { pattern: 'wood', color: '#784e23', seed: 511, roughness: 0.82, bumpScale: 0.03 });
    const backing = this.getTexturedMat('item_frame_leather', { pattern: 'leather', color: '#9f6a43', seed: 512, roughness: 0.88, bumpScale: 0.03 });

    this.addStaticBox(entry, rootMatrix, 0.76, 0.08, 0.065, frame, 0, 0.84, -0.4675);
    this.addStaticBox(entry, rootMatrix, 0.76, 0.08, 0.065, frame, 0, 0.16, -0.4675);
    this.addStaticBox(entry, rootMatrix, 0.08, 0.60, 0.065, frame, -0.34, 0.5, -0.4675);
    this.addStaticBox(entry, rootMatrix, 0.08, 0.60, 0.065, frame, 0.34, 0.5, -0.4675);
    this.addStaticBox(entry, rootMatrix, 0.60, 0.60, 0.035, backing, 0, 0.5, -0.4825);

    if (meta.itemId) {
      const iconMat = this.getItemFrameMaterial(meta.itemId);
      const rotZ = -(meta.rotation ?? 0) * (Math.PI * 0.25);
      // Clean Z-offset (0.015 forward of backing front -0.465) + polygonOffset
      this.addStaticPlane(entry, rootMatrix, 0.48, 0.48, iconMat, 0, 0.5, -0.450, rotZ, true, 0);
    }
  }

  private buildChain(entry: DecorEntry, rootMatrix: THREE.Matrix4) {
    const iron = this.getTexturedMat('chain_iron', { pattern: 'metal', color: '#3b4252', seed: 601, metalness: 0.86, roughness: 0.34, bumpScale: 0.02 });
    // Hollow 4-bar interlocking forged links alternating X/Z axes
    for (let i = 0; i < 4; i++) {
      const y = 0.125 + i * 0.25;
      if (i % 2 === 0) {
        this.addStaticBox(entry, rootMatrix, 0.04, 0.22, 0.045, iron, -0.055, y, 0);
        this.addStaticBox(entry, rootMatrix, 0.04, 0.22, 0.045, iron, 0.055, y, 0);
        this.addStaticBox(entry, rootMatrix, 0.15, 0.045, 0.045, iron, 0, y + 0.095, 0);
        this.addStaticBox(entry, rootMatrix, 0.15, 0.045, 0.045, iron, 0, y - 0.095, 0);
      } else {
        this.addStaticBox(entry, rootMatrix, 0.045, 0.22, 0.04, iron, 0, y, -0.055);
        this.addStaticBox(entry, rootMatrix, 0.045, 0.22, 0.04, iron, 0, y, 0.055);
        this.addStaticBox(entry, rootMatrix, 0.045, 0.045, 0.15, iron, 0, y + 0.095, 0);
        this.addStaticBox(entry, rootMatrix, 0.045, 0.045, 0.15, iron, 0, y - 0.095, 0);
      }
    }
  }

  private buildBell(parent: THREE.Group, rootMatrix: THREE.Matrix4, entry: DecorEntry) {
    entry.hasDynamicChildren = true;
    const beam = this.getTexturedMat('bell_beam', { pattern: 'wood', color: '#593a1c', seed: 611, roughness: 0.86, bumpScale: 0.032 });
    const post = this.getTexturedMat('bell_post', { pattern: 'stone', color: '#6b7280', seed: 612, roughness: 0.84, bumpScale: 0.035 });
    const brass = this.getTexturedMat('bell_brass', {
      pattern: 'brass',
      color: '#eab308',
      seed: 613,
      metalness: 0.84,
      roughness: 0.24,
      emissive: 0x713f12,
      emissiveIntensity: 0.14,
      bumpScale: 0.02,
    });
    const iron = this.getTexturedMat('bell_clapper', { pattern: 'metal', color: '#334155', seed: 614, metalness: 0.78, roughness: 0.36 });

    // Static support frame & posts batched per chunk
    this.addStaticBox(entry, rootMatrix, 0.94, 0.12, 0.18, beam, 0, 0.9, 0);
    this.addStaticBox(entry, rootMatrix, 0.14, 0.94, 0.16, post, -0.42, 0.47, 0);
    this.addStaticBox(entry, rootMatrix, 0.14, 0.94, 0.16, post, 0.42, 0.47, 0);
    this.addStaticBox(entry, rootMatrix, 0.18, 0.08, 0.20, post, -0.42, 0.04, 0);
    this.addStaticBox(entry, rootMatrix, 0.18, 0.08, 0.20, post, 0.42, 0.04, 0);
    this.addStaticBox(entry, rootMatrix, 0.16, 0.14, 0.20, iron, -0.42, 0.9, 0);
    this.addStaticBox(entry, rootMatrix, 0.16, 0.14, 0.20, iron, 0.42, 0.9, 0);

    // Animated cast brass bell body
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.84, 0);
    pivot.add(this.makeBox(0.24, 0.10, 0.24, iron.mat, 0, -0.05, 0));
    pivot.add(this.makeBox(0.32, 0.10, 0.32, brass.mat, 0, -0.14, 0));
    pivot.add(this.makeBox(0.38, 0.22, 0.38, brass.mat, 0, -0.29, 0));
    pivot.add(this.makeBox(0.48, 0.09, 0.48, brass.mat, 0, -0.43, 0));
    pivot.add(this.makeBox(0.11, 0.11, 0.11, iron.mat, 0, -0.50, 0));
    parent.add(pivot);
    entry.pivot = pivot;
  }

  private buildLantern(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType, meta: DecorStateData) {
    const isSoul = type === BlockType.SOUL_LANTERN;
    const iron = this.getTexturedMat('lantern_iron', { pattern: 'metal', color: '#1e293b', seed: 701, metalness: 0.80, roughness: 0.36, bumpScale: 0.02 });
    const core = this.getTexturedMat(isSoul ? 'lantern_core_soul' : 'lantern_core_warm', {
      pattern: 'fabric',
      color: isSoul ? '#38bdf8' : '#ffcc4d',
      seed: 702,
      emissive: isSoul ? '#0ea5e9' : '#ff8800',
      emissiveIntensity: 1.45,
      roughness: 0.22,
      bumpScale: 0.01,
    });

    const baseY = meta.hanging ? 0.16 : 0;
    this.addStaticBox(entry, rootMatrix, 0.40, 0.08, 0.40, iron, 0, baseY + 0.04, 0);
    // Glowing glass core does NOT cast shadow
    this.addStaticBox(entry, rootMatrix, 0.29, 0.34, 0.29, core, 0, baseY + 0.25, 0, false, 0, 0, false);
    this.addStaticBox(entry, rootMatrix, 0.38, 0.08, 0.38, iron, 0, baseY + 0.46, 0);
    this.addStaticBox(entry, rootMatrix, 0.26, 0.08, 0.26, iron, 0, baseY + 0.54, 0);
    // Vertical cage bars
    for (const cx of [-0.155, 0.155]) {
      for (const cz of [-0.155, 0.155]) {
        this.addStaticBox(entry, rootMatrix, 0.05, 0.36, 0.05, iron, cx, baseY + 0.25, cz);
      }
    }
    if (meta.hanging) {
      this.addStaticBox(entry, rootMatrix, 0.04, 0.28, 0.04, iron, -0.045, baseY + 0.72, 0);
      this.addStaticBox(entry, rootMatrix, 0.04, 0.28, 0.04, iron, 0.045, baseY + 0.72, 0);
      this.addStaticBox(entry, rootMatrix, 0.13, 0.04, 0.045, iron, 0, baseY + 0.84, 0);
    } else {
      this.addStaticBox(entry, rootMatrix, 0.14, 0.06, 0.05, iron, 0, baseY + 0.61, 0);
    }
    entry.lightKind = isSoul ? 'soul' : 'warm';
    entry.lightYOffset = baseY + 0.28;
  }

  private buildCandles(
    parent: THREE.Group,
    rootMatrix: THREE.Matrix4,
    entry: DecorEntry,
    type: BlockType,
    meta: DecorStateData
  ) {
    const isSoul = type === BlockType.SOUL_CANDLE;
    const waxHex = isSoul ? '#22d3ee' : type === BlockType.CANDLE ? '#fde68a' : getBedColorHex(type);
    const wax = this.getTexturedMat(`candle_wax_${waxHex}`, { pattern: 'wax', color: waxHex, seed: 720 + type, roughness: 0.62, bumpScale: 0.025 });
    const wick = this.getTexturedMat('candle_wick', { color: '#111827', roughness: 0.92 });
    const flameMat = this.getTexturedMat(isSoul ? 'candle_flame_soul' : 'candle_flame_warm', {
      color: isSoul ? '#67e8f9' : '#fef08a',
      emissive: isSoul ? '#06b6d4' : '#f97316',
      emissiveIntensity: 1.7,
      roughness: 0.2,
    });

    const count = Math.max(1, Math.min(4, meta.candles ?? 1));
    const lit = meta.lit !== false;
    const layouts: [number, number, number][][] = [
      [[0, 0, 0.34]],
      [[-0.14, -0.06, 0.34], [0.14, 0.08, 0.26]],
      [[-0.16, 0.1, 0.34], [0.16, 0.12, 0.28], [0, -0.16, 0.22]],
      [[-0.16, -0.14, 0.36], [0.16, -0.12, 0.3], [-0.14, 0.16, 0.26], [0.16, 0.14, 0.2]],
    ];
    const stalks = layouts[count - 1];
    const flames: THREE.Object3D[] = [];

    for (const [cx, cz, h] of stalks) {
      // Static wax stalk + melted collar batched per chunk
      this.addStaticBox(entry, rootMatrix, 0.13, h, 0.13, wax, cx, h * 0.5, cz, false);
      this.addStaticBox(entry, rootMatrix, 0.15, 0.04, 0.15, wax, cx, h - 0.02, cz, false);
      this.addStaticBox(entry, rootMatrix, 0.028, 0.06, 0.028, wick, cx, h + 0.03, cz, false, 0, 0, false);
      if (lit) {
        entry.hasDynamicChildren = true;
        const flame = this.makeBox(0.05, 0.09, 0.05, flameMat.mat, cx, h + 0.10, cz, false);
        parent.add(flame);
        flames.push(flame);
      }
    }

    if (lit) {
      entry.lightKind = isSoul ? 'soul_candle' : 'candle';
      entry.lightYOffset = 0.45;
      entry.flames = flames;
    }
  }

  private buildBanner(entry: DecorEntry, rootMatrix: THREE.Matrix4, type: BlockType, meta: DecorStateData) {
    const color = getBedColorHex(type);
    const cloth = this.getTexturedMat(`banner_cloth_${color}`, { pattern: 'fabric', color, seed: 801 + type, roughness: 0.90, bumpScale: 0.024 });
    const trim = this.getTexturedMat('banner_trim_gold', { pattern: 'brass', color: '#facc15', seed: 802, roughness: 0.42, metalness: 0.45, bumpScale: 0.015 });
    const pole = this.getTexturedMat('banner_pole_wood', { pattern: 'wood', color: '#6b4724', seed: 803, roughness: 0.85, bumpScale: 0.03 });

    if (meta.wallMounted) {
      this.addStaticBox(entry, rootMatrix, 0.78, 0.08, 0.08, pole, 0, 0.92, -0.44);
      this.addStaticBox(entry, rootMatrix, 0.07, 0.11, 0.11, trim, -0.40, 0.92, -0.44);
      this.addStaticBox(entry, rootMatrix, 0.07, 0.11, 0.11, trim, 0.40, 0.92, -0.44);
      this.addStaticBox(entry, rootMatrix, 0.68, 1.35, 0.04, cloth, 0, 0.22, -0.45);
      this.addStaticBox(entry, rootMatrix, 0.24, 0.24, 0.052, trim, 0, 0.35, -0.45, false, 0, Math.PI * 0.25);
      this.addStaticBox(entry, rootMatrix, 0.68, 0.06, 0.05, trim, 0, -0.42, -0.45, false);
    } else {
      this.addStaticBox(entry, rootMatrix, 0.10, 1.85, 0.10, pole, 0, 0.925, 0);
      this.addStaticBox(entry, rootMatrix, 0.78, 0.08, 0.08, pole, 0, 1.82, 0.06);
      this.addStaticBox(entry, rootMatrix, 0.07, 0.11, 0.11, trim, -0.40, 1.82, 0.06);
      this.addStaticBox(entry, rootMatrix, 0.07, 0.11, 0.11, trim, 0.40, 1.82, 0.06);
      this.addStaticBox(entry, rootMatrix, 0.68, 1.35, 0.048, cloth, 0, 1.12, 0.07);
      this.addStaticBox(entry, rootMatrix, 0.24, 0.24, 0.06, trim, 0, 1.25, 0.07, false, 0, Math.PI * 0.25);
      this.addStaticBox(entry, rootMatrix, 0.68, 0.06, 0.058, trim, 0, 0.48, 0.07, false);
    }
  }

  public update(dt: number, cameraPos: THREE.Vector3, timeSec: number) {
    this.flushDirtyChunks();

    const lerpAlpha = Math.min(1, dt * 14);
    const nearbyLights = this.nearbyLightsScratch;
    nearbyLights.length = 0;

    for (const entry of this.entries.values()) {
      if (entry.pivot) {
        if (entry.type === BlockType.BELL) {
          if (entry.ringTimer > 0) {
            entry.ringTimer = Math.max(0, entry.ringTimer - dt);
            const decay = entry.ringTimer / 1.85;
            entry.pivot.rotation.z = Math.sin((1.85 - entry.ringTimer) * 18) * 0.42 * decay;
          } else if (entry.pivot.rotation.z !== 0) {
            entry.pivot.rotation.z = THREE.MathUtils.lerp(entry.pivot.rotation.z, 0, lerpAlpha);
            if (Math.abs(entry.pivot.rotation.z) < 0.002) entry.pivot.rotation.z = 0;
          }
        } else {
          if (Math.abs(entry.currentAngle - entry.targetAngle) > 0.002) {
            entry.currentAngle = THREE.MathUtils.lerp(entry.currentAngle, entry.targetAngle, lerpAlpha);
            if (entry.isTrapdoor) {
              entry.pivot.rotation.x = entry.currentAngle;
            } else {
              entry.pivot.rotation.y = entry.currentAngle;
            }
          }
          if (entry.pivot2 && Math.abs(entry.currentAngle2 - entry.targetAngle2) > 0.002) {
            entry.currentAngle2 = THREE.MathUtils.lerp(entry.currentAngle2, entry.targetAngle2, lerpAlpha);
            entry.pivot2.rotation.y = entry.currentAngle2;
          }
        }
      }

      if (entry.flames && entry.flames.length > 0) {
        const flicker = 0.88 + Math.sin(timeSec * 11 + entry.basePos.x * 3.1 + entry.basePos.z * 2.7) * 0.16;
        for (const f of entry.flames) {
          f.scale.set(1, flicker, 1);
        }
      }

      if (entry.lightKind) {
        const dx = entry.basePos.x - cameraPos.x;
        const dy = entry.basePos.y - cameraPos.y;
        const dz = entry.basePos.z - cameraPos.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq <= 784) {
          nearbyLights.push({
            distSq,
            pos: entry.basePos,
            kind: entry.lightKind,
            yOff: entry.lightYOffset ?? 0.4,
          });
        }
      }
    }

    if (nearbyLights.length > 1) {
      nearbyLights.sort((a, b) => a.distSq - b.distSq);
    }

    for (let i = 0; i < this.lightPool.length; i++) {
      const pl = this.lightPool[i];
      if (i < nearbyLights.length) {
        const src = nearbyLights[i];
        pl.position.set(src.pos.x, src.pos.y + src.yOff, src.pos.z);
        if (src.kind === 'soul' || src.kind === 'soul_candle') {
          pl.color.setHex(0x38bdf8);
        } else {
          pl.color.setHex(0xffb44d);
        }
        const isCandle = src.kind === 'candle' || src.kind === 'soul_candle';
        const flicker = isCandle ? 0.92 + Math.sin(timeSec * 9.5 + i * 2.1) * 0.12 : 1.0;
        pl.intensity = (isCandle ? 1.6 : 2.8) * flicker;
        pl.distance = isCandle ? 9 : 13;
      } else {
        pl.intensity = 0;
      }
    }
  }
}
