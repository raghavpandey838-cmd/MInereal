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

interface DecorEntry {
  type: BlockType;
  group: THREE.Group;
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

function disposeGroupResources(root: THREE.Object3D, sharedMats: Set<THREE.Material>) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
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

export class DecorRenderer {
  private scene: THREE.Scene;
  private entries: Map<string, DecorEntry> = new Map();
  private sharedMaterials: Map<string, THREE.MeshStandardMaterial> = new Map();
  private sharedMaterialSet: Set<THREE.Material> = new Set();
  private itemIconTexCache: Map<string, THREE.Texture> = new Map();
  private lightPool: THREE.PointLight[] = [];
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

  private getMat(
    key: string,
    opts: {
      color: string | number;
      roughness?: number;
      metalness?: number;
      emissive?: string | number;
      emissiveIntensity?: number;
    }
  ): THREE.MeshStandardMaterial {
    const existing = this.sharedMaterials.get(key);
    if (existing) return existing;
    const mat = new THREE.MeshStandardMaterial({
      color: opts.color,
      roughness: opts.roughness ?? 0.82,
      metalness: opts.metalness ?? 0.04,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0,
    });
    this.sharedMaterials.set(key, mat);
    this.sharedMaterialSet.add(mat);
    return mat;
  }

  private getItemIconTexture(itemId: string): THREE.Texture {
    const cached = this.itemIconTexCache.get(itemId);
    if (cached) return cached;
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

  private makeBox(
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow = true
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    return mesh;
  }

  public removeBlock(x: number, y: number, z: number) {
    const key = `${x},${y},${z}`;
    const existing = this.entries.get(key);
    if (!existing) return;
    this.scene.remove(existing.group);
    disposeGroupResources(existing.group, this.sharedMaterialSet);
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
      this.scene.remove(entry.group);
      disposeGroupResources(entry.group, this.sharedMaterialSet);
    }
    this.entries.clear();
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
    this.sharedMaterialSet.clear();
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
      this.scene.remove(prev.group);
      disposeGroupResources(prev.group, this.sharedMaterialSet);
      this.entries.delete(key);
    }

    const root = new THREE.Group();
    root.position.set(x + 0.5, y, z + 0.5);

    const rotContainer = new THREE.Group();
    rotContainer.rotation.y = getFacingRotationY(cleanMeta.facing);
    root.add(rotContainer);

    const entry: DecorEntry = {
      type,
      group: root,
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
      this.buildFenceGate(rotContainer, entry, type, cleanMeta, prevAngle, prevAngle2);
    } else if (isBedBlock(type)) {
      this.buildBed(rotContainer, type, cleanMeta);
    } else if (isTableBlock(type)) {
      this.buildTable(rotContainer, type);
    } else if (isChairBlock(type)) {
      this.buildChair(rotContainer, type);
    } else if (isCabinetBlock(type)) {
      this.buildCabinetOrShelf(rotContainer, type);
    } else if (type === BlockType.FLOWER_POT || type === BlockType.POTTED_SHRUB) {
      this.buildFlowerPot(rotContainer, type, cleanMeta);
    } else if (type === BlockType.ARMOR_STAND) {
      this.buildArmorStand(rotContainer, cleanMeta);
    } else if (type === BlockType.PAINTING) {
      this.buildPainting(rotContainer, cleanMeta);
    } else if (type === BlockType.ITEM_FRAME) {
      this.buildItemFrame(rotContainer, cleanMeta);
    } else if (type === BlockType.CHAIN) {
      this.buildChain(rotContainer);
    } else if (type === BlockType.BELL) {
      this.buildBell(rotContainer, entry);
    } else if (isLanternBlock(type)) {
      this.buildLantern(rotContainer, entry, type, cleanMeta);
    } else if (isCandleBlock(type)) {
      this.buildCandles(rotContainer, entry, type, cleanMeta);
    } else if (isBannerBlock(type)) {
      this.buildBanner(rotContainer, type, cleanMeta);
    }

    this.scene.add(root);
    this.entries.set(key, entry);
  }

  private buildDoor(
    parent: THREE.Group,
    entry: DecorEntry,
    type: BlockType,
    meta: DecorStateData,
    prevAngle?: number
  ) {
    const wood = getWoodColorHex(type);
    const mainMat = this.getMat(`wood_p_${wood.primary}`, {
      color: wood.primary,
      roughness: wood.isMetal ? 0.34 : 0.82,
      metalness: wood.isMetal ? 0.72 : 0.04,
    });
    const trimMat = this.getMat(`wood_t_${wood.trim}`, {
      color: wood.trim,
      roughness: wood.isMetal ? 0.38 : 0.86,
      metalness: wood.isMetal ? 0.65 : 0.04,
    });
    const knobMat = this.getMat(wood.isMetal ? 'iron_knob' : 'brass_knob', {
      color: wood.isMetal ? '#475569' : '#facc15',
      roughness: 0.28,
      metalness: 0.78,
    });
    const glassMat = this.getMat('door_glass', {
      color: '#93c5fd',
      roughness: 0.14,
      metalness: 0.1,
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

    // Side stiles & bottom/top rails
    leaf.add(this.makeBox(0.14, 1.0, 0.175, trimMat, -0.43, 0.5, 0));
    leaf.add(this.makeBox(0.14, 1.0, 0.175, trimMat, 0.43, 0.5, 0));
    leaf.add(this.makeBox(0.74, 0.12, 0.175, trimMat, 0, 0.06, 0));
    leaf.add(this.makeBox(0.74, 0.12, 0.175, trimMat, 0, 0.94, 0));

    if (!isUpper) {
      leaf.add(this.makeBox(0.74, 0.76, 0.13, mainMat, 0, 0.5, 0));
      leaf.add(this.makeBox(0.54, 0.52, 0.155, trimMat, 0, 0.5, 0));
    } else {
      // Upper half with inset windowed bars
      leaf.add(this.makeBox(0.74, 0.24, 0.14, mainMat, 0, 0.24, 0));
      leaf.add(this.makeBox(0.18, 0.5, 0.13, mainMat, -0.26, 0.62, 0));
      leaf.add(this.makeBox(0.18, 0.5, 0.13, mainMat, 0.26, 0.62, 0));
      leaf.add(this.makeBox(0.06, 0.46, 0.14, trimMat, 0, 0.62, 0));
      if (!wood.isMetal) {
        leaf.add(this.makeBox(0.36, 0.44, 0.06, glassMat, 0, 0.62, 0));
      }
      // Door handle on opposite side of hinge
      const handleX = isRightHinge ? -0.32 : 0.32;
      leaf.add(this.makeBox(0.08, 0.12, 0.23, knobMat, handleX, 0.16, 0));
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
    const wood = getWoodColorHex(type);
    const mainMat = this.getMat(`wood_p_${wood.primary}`, {
      color: wood.primary,
      roughness: wood.isMetal ? 0.34 : 0.82,
      metalness: wood.isMetal ? 0.72 : 0.04,
    });
    const trimMat = this.getMat(`wood_t_${wood.trim}`, {
      color: wood.trim,
      roughness: wood.isMetal ? 0.38 : 0.86,
      metalness: wood.isMetal ? 0.65 : 0.04,
    });

    const isTop = meta.half === 'top';
    const pivotY = isTop ? 0.90625 : 0.09375;
    const target = meta.open ? (isTop ? Math.PI * 0.5 : -Math.PI * 0.5) : 0;

    const pivot = new THREE.Group();
    pivot.position.set(0, pivotY, -0.40625);
    pivot.rotation.x = prevAngle ?? target;

    const slab = new THREE.Group();
    slab.position.set(0, 0, 0.40625);
    slab.add(this.makeBox(1.0, 0.16, 0.14, trimMat, 0, 0, -0.43));
    slab.add(this.makeBox(1.0, 0.16, 0.14, trimMat, 0, 0, 0.43));
    slab.add(this.makeBox(0.14, 0.16, 0.72, trimMat, -0.43, 0, 0));
    slab.add(this.makeBox(0.14, 0.16, 0.72, trimMat, 0.43, 0, 0));
    slab.add(this.makeBox(0.72, 0.11, 0.16, mainMat, 0, 0, 0));
    slab.add(this.makeBox(0.16, 0.11, 0.72, mainMat, 0, 0, 0));

    pivot.add(slab);
    parent.add(pivot);
    entry.pivot = pivot;
    entry.isTrapdoor = true;
    entry.targetAngle = target;
    entry.currentAngle = prevAngle ?? target;
  }

  private buildFenceGate(
    parent: THREE.Group,
    entry: DecorEntry,
    type: BlockType,
    meta: DecorStateData,
    prevAngle?: number,
    prevAngle2?: number
  ) {
    const wood = getWoodColorHex(type);
    const mainMat = this.getMat(`wood_p_${wood.primary}`, { color: wood.primary, roughness: 0.84 });
    const trimMat = this.getMat(`wood_t_${wood.trim}`, { color: wood.trim, roughness: 0.88 });

    // Side anchor posts
    parent.add(this.makeBox(0.14, 0.74, 0.16, trimMat, -0.43, 0.62, 0));
    parent.add(this.makeBox(0.14, 0.74, 0.16, trimMat, 0.43, 0.62, 0));

    const openTarget = meta.open ? Math.PI * 0.5 : 0;

    // Left leaf
    const pivotL = new THREE.Group();
    pivotL.position.set(-0.36, 0.56, 0);
    pivotL.rotation.y = prevAngle ?? -openTarget;
    pivotL.add(this.makeBox(0.36, 0.14, 0.12, mainMat, 0.18, 0.22, 0));
    pivotL.add(this.makeBox(0.36, 0.14, 0.12, mainMat, 0.18, -0.14, 0));
    pivotL.add(this.makeBox(0.1, 0.52, 0.12, trimMat, 0.31, 0.04, 0));
    parent.add(pivotL);

    // Right leaf
    const pivotR = new THREE.Group();
    pivotR.position.set(0.36, 0.56, 0);
    pivotR.rotation.y = prevAngle2 ?? openTarget;
    pivotR.add(this.makeBox(0.36, 0.14, 0.12, mainMat, -0.18, 0.22, 0));
    pivotR.add(this.makeBox(0.36, 0.14, 0.12, mainMat, -0.18, -0.14, 0));
    pivotR.add(this.makeBox(0.1, 0.52, 0.12, trimMat, -0.31, 0.04, 0));
    parent.add(pivotR);

    entry.pivot = pivotL;
    entry.pivot2 = pivotR;
    entry.targetAngle = -openTarget;
    entry.currentAngle = prevAngle ?? -openTarget;
    entry.targetAngle2 = openTarget;
    entry.currentAngle2 = prevAngle2 ?? openTarget;
  }

  private buildBed(parent: THREE.Group, type: BlockType, meta: DecorStateData) {
    const woolColor = getBedColorHex(type);
    const quiltMat = this.getMat(`bed_wool_${woolColor}`, { color: woolColor, roughness: 0.92 });
    const pillowMat = this.getMat('bed_pillow', { color: '#f8fafc', roughness: 0.9 });
    const frameMat = this.getMat('bed_frame', { color: '#6b4724', roughness: 0.85 });

    const isHead = meta.part === 'head';
    if (isHead) {
      // Head legs & headboard at -Z
      parent.add(this.makeBox(0.18, 0.25, 0.18, frameMat, -0.4, 0.125, -0.4));
      parent.add(this.makeBox(0.18, 0.25, 0.18, frameMat, 0.4, 0.125, -0.4));
      parent.add(this.makeBox(0.98, 0.62, 0.1, frameMat, 0, 0.52, -0.44));
      // Frame deck
      parent.add(this.makeBox(0.96, 0.14, 0.92, frameMat, 0, 0.25, 0.04));
      // White pillow + upper quilt meeting foot cleanly at +0.5
      parent.add(this.makeBox(0.92, 0.24, 0.42, pillowMat, 0, 0.43, -0.18));
      parent.add(this.makeBox(0.76, 0.08, 0.28, pillowMat, 0, 0.58, -0.22));
      parent.add(this.makeBox(0.94, 0.25, 0.52, quiltMat, 0, 0.44, 0.24));
    } else {
      // Foot legs at +Z & footboard trim
      parent.add(this.makeBox(0.18, 0.22, 0.18, frameMat, -0.4, 0.11, 0.4));
      parent.add(this.makeBox(0.18, 0.22, 0.18, frameMat, 0.4, 0.11, 0.4));
      parent.add(this.makeBox(0.96, 0.14, 0.94, frameMat, 0, 0.25, -0.02));
      parent.add(this.makeBox(0.94, 0.25, 0.92, quiltMat, 0, 0.44, -0.04));
      parent.add(this.makeBox(0.98, 0.34, 0.08, frameMat, 0, 0.36, 0.45));
    }
  }

  private buildTable(parent: THREE.Group, type: BlockType) {
    const wood = getWoodColorHex(type);
    const topMat = this.getMat(`wood_p_${wood.primary}`, { color: wood.primary, roughness: 0.78 });
    const legMat = this.getMat(`wood_t_${wood.trim}`, { color: wood.trim, roughness: 0.85 });

    parent.add(this.makeBox(0.98, 0.14, 0.98, topMat, 0, 0.93, 0));
    parent.add(this.makeBox(0.84, 0.08, 0.84, legMat, 0, 0.82, 0));
    if (type === BlockType.STONE_TABLE) {
      parent.add(this.makeBox(0.32, 0.72, 0.32, legMat, 0, 0.44, 0));
      parent.add(this.makeBox(0.64, 0.12, 0.64, legMat, 0, 0.06, 0));
    } else {
      parent.add(this.makeBox(0.14, 0.84, 0.14, legMat, -0.35, 0.42, -0.35));
      parent.add(this.makeBox(0.14, 0.84, 0.14, legMat, 0.35, 0.42, -0.35));
      parent.add(this.makeBox(0.14, 0.84, 0.14, legMat, -0.35, 0.42, 0.35));
      parent.add(this.makeBox(0.14, 0.84, 0.14, legMat, 0.35, 0.42, 0.35));
    }
  }

  private buildChair(parent: THREE.Group, type: BlockType) {
    const wood = getWoodColorHex(type);
    const seatMat = this.getMat(`wood_p_${wood.primary}`, { color: wood.primary, roughness: 0.82 });
    const legMat = this.getMat(`wood_t_${wood.trim}`, { color: wood.trim, roughness: 0.86 });

    if (type === BlockType.WOODEN_STOOL) {
      parent.add(this.makeBox(0.64, 0.12, 0.64, seatMat, 0, 0.46, 0));
      parent.add(this.makeBox(0.1, 0.42, 0.1, legMat, -0.2, 0.21, -0.2));
      parent.add(this.makeBox(0.1, 0.42, 0.1, legMat, 0.2, 0.21, -0.2));
      parent.add(this.makeBox(0.1, 0.42, 0.1, legMat, -0.2, 0.21, 0.2));
      parent.add(this.makeBox(0.1, 0.42, 0.1, legMat, 0.2, 0.21, 0.2));
      return;
    }

    // Standard dining/desk chair facing +Z
    parent.add(this.makeBox(0.72, 0.11, 0.72, seatMat, 0, 0.46, 0));
    parent.add(this.makeBox(0.11, 0.44, 0.11, legMat, -0.28, 0.22, -0.28));
    parent.add(this.makeBox(0.11, 0.44, 0.11, legMat, 0.28, 0.22, -0.28));
    parent.add(this.makeBox(0.11, 0.44, 0.11, legMat, -0.28, 0.22, 0.28));
    parent.add(this.makeBox(0.11, 0.44, 0.11, legMat, 0.28, 0.22, 0.28));

    // Backrest posts along -Z
    parent.add(this.makeBox(0.11, 0.62, 0.11, legMat, -0.28, 0.77, -0.28));
    parent.add(this.makeBox(0.11, 0.62, 0.11, legMat, 0.28, 0.77, -0.28));
    parent.add(this.makeBox(0.48, 0.12, 0.08, seatMat, 0, 0.96, -0.28));
    parent.add(this.makeBox(0.48, 0.12, 0.08, seatMat, 0, 0.72, -0.28));
  }

  private buildCabinetOrShelf(parent: THREE.Group, type: BlockType) {
    const wood = getWoodColorHex(type);
    const bodyMat = this.getMat(`wood_p_${wood.primary}`, { color: wood.primary, roughness: 0.82 });
    const trimMat = this.getMat(`wood_t_${wood.trim}`, { color: wood.trim, roughness: 0.86 });
    const knobMat = this.getMat('brass_knob', { color: '#facc15', roughness: 0.28, metalness: 0.78 });

    if (type === BlockType.DECORATIVE_SHELF) {
      // Back & sides + 3 shelves + props
      parent.add(this.makeBox(0.96, 0.96, 0.1, trimMat, 0, 0.5, -0.43));
      parent.add(this.makeBox(0.08, 0.96, 0.48, trimMat, -0.44, 0.5, -0.24));
      parent.add(this.makeBox(0.08, 0.96, 0.48, trimMat, 0.44, 0.5, -0.24));
      parent.add(this.makeBox(0.84, 0.07, 0.46, bodyMat, 0, 0.05, -0.23));
      parent.add(this.makeBox(0.84, 0.07, 0.46, bodyMat, 0, 0.48, -0.23));
      parent.add(this.makeBox(0.84, 0.07, 0.46, bodyMat, 0, 0.93, -0.23));
      // Decorative books & ceramic vase on shelves
      const book1 = this.getMat('shelf_book1', { color: '#b91c1c', roughness: 0.8 });
      const book2 = this.getMat('shelf_book2', { color: '#0284c7', roughness: 0.8 });
      const book3 = this.getMat('shelf_book3', { color: '#eab308', roughness: 0.8 });
      parent.add(this.makeBox(0.08, 0.28, 0.24, book1, -0.28, 0.66, -0.22));
      parent.add(this.makeBox(0.08, 0.26, 0.24, book2, -0.19, 0.65, -0.22));
      parent.add(this.makeBox(0.08, 0.24, 0.24, book3, -0.1, 0.64, -0.22));
      const vaseMat = this.getMat('shelf_vase', { color: '#0d9488', roughness: 0.35 });
      parent.add(this.makeBox(0.16, 0.22, 0.16, vaseMat, 0.22, 0.19, -0.22));
      return;
    }

    // Enclosed Storage Cabinet with twin framed doors & handles on +Z front
    parent.add(this.makeBox(0.94, 0.98, 0.86, bodyMat, 0, 0.5, -0.02));
    parent.add(this.makeBox(0.98, 0.08, 0.94, trimMat, 0, 0.96, 0));
    parent.add(this.makeBox(0.4, 0.8, 0.06, trimMat, -0.23, 0.48, 0.43));
    parent.add(this.makeBox(0.4, 0.8, 0.06, trimMat, 0.23, 0.48, 0.43));
    parent.add(this.makeBox(0.05, 0.14, 0.06, knobMat, -0.09, 0.52, 0.47));
    parent.add(this.makeBox(0.05, 0.14, 0.06, knobMat, 0.09, 0.52, 0.47));
  }

  private buildFlowerPot(parent: THREE.Group, type: BlockType, meta: DecorStateData) {
    const clayMat = this.getMat('terracotta_pot', { color: '#9b5239', roughness: 0.85 });
    const soilMat = this.getMat('pot_soil', { color: '#4a311e', roughness: 0.95 });

    // Hollowed look: 4 walls + base + inner soil
    parent.add(this.makeBox(0.375, 0.08, 0.375, clayMat, 0, 0.04, 0));
    parent.add(this.makeBox(0.375, 0.32, 0.06, clayMat, 0, 0.22, -0.1575));
    parent.add(this.makeBox(0.375, 0.32, 0.06, clayMat, 0, 0.22, 0.1575));
    parent.add(this.makeBox(0.06, 0.32, 0.255, clayMat, -0.1575, 0.22, 0));
    parent.add(this.makeBox(0.06, 0.32, 0.255, clayMat, 0.1575, 0.22, 0));
    parent.add(this.makeBox(0.255, 0.24, 0.255, soilMat, 0, 0.2, 0));

    const item = type === BlockType.POTTED_SHRUB ? 'fern' : meta.pottedItem;
    if (!item) return;

    const stemMat = this.getMat('plant_stem', { color: '#2f7a24', roughness: 0.85 });
    if (item === 'cactus') {
      const cactMat = this.getMat('pot_cactus', { color: '#3b6b1d', roughness: 0.84 });
      parent.add(this.makeBox(0.2, 0.48, 0.2, cactMat, 0, 0.52, 0));
      return;
    }
    if (item === 'oak_sapling') {
      const trunkMat = this.getMat('pot_trunk', { color: '#6b4724', roughness: 0.88 });
      const leafMat = this.getMat('pot_leaf', { color: '#2e8b2e', roughness: 0.84 });
      parent.add(this.makeBox(0.1, 0.3, 0.1, trunkMat, 0, 0.45, 0));
      parent.add(this.makeBox(0.34, 0.28, 0.34, leafMat, 0, 0.68, 0));
      return;
    }
    if (item === 'fern') {
      const leafMat = this.getMat('pot_fern', { color: '#22a13c', roughness: 0.82 });
      parent.add(this.makeBox(0.1, 0.34, 0.1, stemMat, 0, 0.45, 0));
      parent.add(this.makeBox(0.34, 0.08, 0.12, leafMat, 0, 0.52, 0));
      parent.add(this.makeBox(0.12, 0.08, 0.34, leafMat, 0, 0.52, 0));
      parent.add(this.makeBox(0.22, 0.14, 0.22, leafMat, 0, 0.62, 0));
      return;
    }

    // Flowers: poppy, dandelion, blue_orchid, lavender
    parent.add(this.makeBox(0.06, 0.38, 0.06, stemMat, 0, 0.49, 0));
    const petalColor =
      item === 'dandelion'
        ? '#facc15'
        : item === 'blue_orchid'
        ? '#38bdf8'
        : item === 'lavender'
        ? '#a855f7'
        : '#ef4444';
    const petalMat = this.getMat(`pot_petal_${petalColor}`, { color: petalColor, roughness: 0.72 });
    if (item === 'lavender') {
      parent.add(this.makeBox(0.14, 0.32, 0.14, petalMat, 0, 0.7, 0));
    } else {
      parent.add(this.makeBox(0.22, 0.16, 0.22, petalMat, 0, 0.72, 0));
      const coreMat = this.getMat('flower_core', { color: '#fef08a', roughness: 0.7 });
      parent.add(this.makeBox(0.1, 0.18, 0.1, coreMat, 0, 0.73, 0));
    }
  }

  private buildArmorStand(parent: THREE.Group, meta: DecorStateData) {
    if (meta.part === 'upper') return; // Rendered completely from lower anchor
    const stoneMat = this.getMat('stand_base', { color: '#787d85', roughness: 0.85 });
    const woodMat = this.getMat('stand_wood', { color: '#9c7241', roughness: 0.84 });

    // Base plate & upright wooden mannequin
    parent.add(this.makeBox(0.75, 0.065, 0.75, stoneMat, 0, 0.0325, 0));
    parent.add(this.makeBox(0.11, 0.72, 0.11, woodMat, -0.14, 0.42, 0));
    parent.add(this.makeBox(0.11, 0.72, 0.11, woodMat, 0.14, 0.42, 0));
    parent.add(this.makeBox(0.46, 0.1, 0.14, woodMat, 0, 0.78, 0));
    parent.add(this.makeBox(0.1, 0.58, 0.1, woodMat, -0.13, 1.12, 0));
    parent.add(this.makeBox(0.1, 0.58, 0.1, woodMat, 0.13, 1.12, 0));
    parent.add(this.makeBox(0.76, 0.11, 0.14, woodMat, 0, 1.4, 0));
    parent.add(this.makeBox(0.11, 0.46, 0.11, woodMat, 0, 1.66, 0));

    const armor = meta.armor || [];
    const armorColor = (itemId: string | null | undefined) =>
      !itemId ? null
      : itemId.includes('diamond') ? '#22d3ee'
      : itemId.includes('iron') ? '#e2e8f0'
      : itemId.includes('gold') ? '#facc15'
      : itemId.includes('shield') ? '#64748b'
      : '#854d0e';

    const helmCol = armorColor(armor[0]);
    if (helmCol) {
      const m = this.getMat(`stand_armor_${helmCol}`, { color: helmCol, metalness: 0.65, roughness: 0.25 });
      parent.add(this.makeBox(0.48, 0.36, 0.48, m, 0, 1.72, 0));
    }
    const chestCol = armorColor(armor[1]);
    if (chestCol) {
      const m = this.getMat(`stand_armor_${chestCol}`, { color: chestCol, metalness: 0.65, roughness: 0.25 });
      parent.add(this.makeBox(0.52, 0.56, 0.3, m, 0, 1.16, 0));
    }
    const legCol = armorColor(armor[2]);
    if (legCol) {
      const m = this.getMat(`stand_armor_${legCol}`, { color: legCol, metalness: 0.65, roughness: 0.25 });
      parent.add(this.makeBox(0.2, 0.46, 0.2, m, -0.14, 0.54, 0));
      parent.add(this.makeBox(0.2, 0.46, 0.2, m, 0.14, 0.54, 0));
    }
    const bootCol = armorColor(armor[3]);
    if (bootCol) {
      const m = this.getMat(`stand_armor_${bootCol}`, { color: bootCol, metalness: 0.65, roughness: 0.25 });
      parent.add(this.makeBox(0.22, 0.2, 0.24, m, -0.14, 0.17, 0.01));
      parent.add(this.makeBox(0.22, 0.2, 0.24, m, 0.14, 0.17, 0.01));
    }
  }

  private buildPainting(parent: THREE.Group, meta: DecorStateData) {
    const w = Math.max(1, Math.min(4, meta.artW ?? 1));
    const h = Math.max(1, Math.min(2, meta.artH ?? 1));
    const artId = meta.artId ?? 0;

    const frameMat = this.getMat('painting_frame', { color: '#5c3818', roughness: 0.85 });
    const tex = TextureManager.getPaintingTexture(artId, w, h);
    const canvasMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.72,
      metalness: 0.02,
    });

    const cx = (w - 1) * 0.5;
    const cy = 0.5 + (h - 1) * 0.5;
    const back = this.makeBox(w - 0.06, h - 0.06, 0.05, frameMat, cx, cy, -0.475);
    parent.add(back);

    const artPlane = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.16, h - 0.16), canvasMat);
    artPlane.position.set(cx, cy, -0.448);
    artPlane.receiveShadow = true;
    parent.add(artPlane);
  }

  private buildItemFrame(parent: THREE.Group, meta: DecorStateData) {
    const frameMat = this.getMat('item_frame_wood', { color: '#784e23', roughness: 0.84 });
    const backingMat = this.getMat('item_frame_leather', { color: '#9f6a43', roughness: 0.9 });

    // Border bars + leather backing flush against -Z wall
    parent.add(this.makeBox(0.76, 0.08, 0.06, frameMat, 0, 0.84, -0.47));
    parent.add(this.makeBox(0.76, 0.08, 0.06, frameMat, 0, 0.16, -0.47));
    parent.add(this.makeBox(0.08, 0.6, 0.06, frameMat, -0.34, 0.5, -0.47));
    parent.add(this.makeBox(0.08, 0.6, 0.06, frameMat, 0.34, 0.5, -0.47));
    parent.add(this.makeBox(0.6, 0.6, 0.035, backingMat, 0, 0.5, -0.48));

    if (meta.itemId) {
      const tex = this.getItemIconTexture(meta.itemId);
      const itemMat = new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        alphaTest: 0.15,
        roughness: 0.65,
      });
      const itemMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.48), itemMat);
      itemMesh.position.set(0, 0.5, -0.455);
      itemMesh.rotation.z = -(meta.rotation ?? 0) * (Math.PI * 0.25);
      parent.add(itemMesh);
    }
  }

  private buildChain(parent: THREE.Group) {
    const ironMat = this.getMat('chain_iron', { color: '#3b4252', metalness: 0.78, roughness: 0.36 });
    for (let i = 0; i < 4; i++) {
      const y = 0.125 + i * 0.25;
      if (i % 2 === 0) {
        parent.add(this.makeBox(0.14, 0.24, 0.05, ironMat, 0, y, 0));
      } else {
        parent.add(this.makeBox(0.05, 0.24, 0.14, ironMat, 0, y, 0));
      }
    }
  }

  private buildBell(parent: THREE.Group, entry: DecorEntry) {
    const beamMat = this.getMat('bell_beam', { color: '#593a1c', roughness: 0.88 });
    const stonePostMat = this.getMat('bell_post', { color: '#6b7280', roughness: 0.85 });
    const brassMat = this.getMat('bell_brass', {
      color: '#eab308',
      metalness: 0.72,
      roughness: 0.26,
      emissive: 0x713f12,
      emissiveIntensity: 0.15,
    });
    const clapperMat = this.getMat('bell_clapper', { color: '#334155', metalness: 0.6, roughness: 0.4 });

    // Top support frame & posts
    parent.add(this.makeBox(0.92, 0.12, 0.18, beamMat, 0, 0.9, 0));
    parent.add(this.makeBox(0.14, 0.94, 0.16, stonePostMat, -0.42, 0.47, 0));
    parent.add(this.makeBox(0.14, 0.94, 0.16, stonePostMat, 0.42, 0.47, 0));

    const pivot = new THREE.Group();
    pivot.position.set(0, 0.84, 0);
    pivot.add(this.makeBox(0.36, 0.34, 0.36, brassMat, 0, -0.22, 0));
    pivot.add(this.makeBox(0.46, 0.1, 0.46, brassMat, 0, -0.42, 0));
    pivot.add(this.makeBox(0.12, 0.12, 0.12, clapperMat, 0, -0.49, 0));
    parent.add(pivot);
    entry.pivot = pivot;
  }

  private buildLantern(parent: THREE.Group, entry: DecorEntry, type: BlockType, meta: DecorStateData) {
    const isSoul = type === BlockType.SOUL_LANTERN;
    const ironMat = this.getMat('lantern_iron', { color: '#1e293b', metalness: 0.72, roughness: 0.38 });
    const coreMat = this.getMat(isSoul ? 'lantern_core_soul' : 'lantern_core_warm', {
      color: isSoul ? '#38bdf8' : '#ffcc4d',
      emissive: isSoul ? '#0ea5e9' : '#ff8800',
      emissiveIntensity: 1.45,
      roughness: 0.25,
    });

    const baseY = meta.hanging ? 0.16 : 0;
    parent.add(this.makeBox(0.38, 0.08, 0.38, ironMat, 0, baseY + 0.04, 0));
    parent.add(this.makeBox(0.3, 0.34, 0.3, coreMat, 0, baseY + 0.25, 0, false));
    parent.add(this.makeBox(0.34, 0.08, 0.34, ironMat, 0, baseY + 0.46, 0));
    parent.add(this.makeBox(0.22, 0.08, 0.22, ironMat, 0, baseY + 0.54, 0));
    // Vertical cage corners
    for (const cx of [-0.15, 0.15]) {
      for (const cz of [-0.15, 0.15]) {
        parent.add(this.makeBox(0.05, 0.36, 0.05, ironMat, cx, baseY + 0.25, cz));
      }
    }
    if (meta.hanging) {
      parent.add(this.makeBox(0.08, 0.34, 0.08, ironMat, 0, baseY + 0.71, 0));
    }
    entry.lightKind = isSoul ? 'soul' : 'warm';
    entry.lightYOffset = baseY + 0.28;
  }

  private buildCandles(parent: THREE.Group, entry: DecorEntry, type: BlockType, meta: DecorStateData) {
    const isSoul = type === BlockType.SOUL_CANDLE;
    const waxHex =
      isSoul ? '#22d3ee'
      : type === BlockType.CANDLE ? '#fde68a'
      : getBedColorHex(type);
    const waxMat = this.getMat(`candle_wax_${waxHex}`, { color: waxHex, roughness: 0.65 });
    const wickMat = this.getMat('candle_wick', { color: '#111827', roughness: 0.9 });
    const flameMat = this.getMat(isSoul ? 'candle_flame_soul' : 'candle_flame_warm', {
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
      parent.add(this.makeBox(0.13, h, 0.13, waxMat, cx, h * 0.5, cz));
      parent.add(this.makeBox(0.03, 0.06, 0.03, wickMat, cx, h + 0.03, cz, false));
      if (lit) {
        const flame = this.makeBox(0.05, 0.09, 0.05, flameMat, cx, h + 0.1, cz, false);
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

  private buildBanner(parent: THREE.Group, type: BlockType, meta: DecorStateData) {
    const color = getBedColorHex(type);
    const clothMat = this.getMat(`banner_cloth_${color}`, { color, roughness: 0.9 });
    const trimMat = this.getMat('banner_trim', { color: '#fde047', roughness: 0.5, metalness: 0.3 });
    const poleMat = this.getMat('banner_pole', { color: '#6b4724', roughness: 0.85 });

    if (meta.wallMounted) {
      parent.add(this.makeBox(0.76, 0.08, 0.08, poleMat, 0, 0.92, -0.44));
      parent.add(this.makeBox(0.68, 1.35, 0.04, clothMat, 0, 0.22, -0.45));
      parent.add(this.makeBox(0.28, 0.28, 0.05, trimMat, 0, 0.35, -0.45));
    } else {
      parent.add(this.makeBox(0.1, 1.85, 0.1, poleMat, 0, 0.925, 0));
      parent.add(this.makeBox(0.76, 0.08, 0.08, poleMat, 0, 1.82, 0.06));
      parent.add(this.makeBox(0.68, 1.35, 0.05, clothMat, 0, 1.12, 0.07));
      parent.add(this.makeBox(0.28, 0.28, 0.06, trimMat, 0, 1.25, 0.07));
    }
  }

  public update(dt: number, cameraPos: THREE.Vector3, timeSec: number) {
    const lerpAlpha = Math.min(1, dt * 14);
    const nearbyLights: { distSq: number; pos: THREE.Vector3; kind: 'warm' | 'soul' | 'candle' | 'soul_candle'; yOff: number }[] = [];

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
