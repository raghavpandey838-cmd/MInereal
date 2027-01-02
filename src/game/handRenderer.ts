/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';
import { BLOCK_DEFS, ITEM_TO_BLOCK } from './constants';
import { TextureManager } from './textures';
import {
  buildProceduralTexturePair,
  getCachedBoxGeometry,
  isCachedSharedGeometry,
  ProceduralPattern,
} from './proceduralMaterials';

function disposeObjectTree(
  root: THREE.Object3D,
  protectedGeoms: Set<THREE.BufferGeometry>,
  protectedMats: Set<THREE.Material>
) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      if (
        mesh.geometry &&
        !protectedGeoms.has(mesh.geometry) &&
        !isCachedSharedGeometry(mesh.geometry) &&
        !disposedGeoms.has(mesh.geometry)
      ) {
        mesh.geometry.dispose();
        disposedGeoms.add(mesh.geometry);
      }
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (!protectedMats.has(m) && !disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      } else if (mat && !protectedMats.has(mat) && !disposedMats.has(mat)) {
        mat.dispose();
        disposedMats.add(mat);
      }
    }
  });
}

function setBoxFaceUVs(geom: THREE.BoxGeometry, topTile: number, bottomTile: number, sideTile: number) {
  const uv = geom.attributes.uv;
  if (!uv) return;
  // BoxGeometry face order: +X, -X, +Y (top), -Y (bottom), +Z, -Z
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

export class HandRenderer {
  public camera: THREE.PerspectiveCamera;
  public handGroup: THREE.Group;
  public heldItemObject: THREE.Object3D | null = null;
  public swingProgress: number = 0;
  public isSwinging: boolean = false;
  public currentItem: ItemId | null = null;
  private disposed = false;
  private ownedMats = new Set<THREE.Material>();
  private ownedGeoms = new Set<THREE.BufferGeometry>();
  private ownedTextures: THREE.Texture[] = [];
  private pbrMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private iconMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private basicMatCache = new Map<number, THREE.MeshBasicMaterial>();
  private glowMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private iconCardGeom: THREE.PlaneGeometry;
  private cachedAtlasRef: THREE.Texture | null = null;
  private atlasSolidMat: THREE.MeshStandardMaterial | null = null;
  private atlasTransMat: THREE.MeshStandardMaterial | null = null;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    TextureManager.retain();
    this.handGroup = new THREE.Group();
    this.handGroup.position.set(0.35, -0.32, -0.6);
    this.camera.add(this.handGroup);
    this.iconCardGeom = new THREE.PlaneGeometry(0.24, 0.24);
    this.ownedGeoms.add(this.iconCardGeom);

    this.updateHeldItem(null);
  }

  private getPbrMat(
    pattern: ProceduralPattern,
    hex: number,
    seed: number,
    roughness: number,
    metalness: number,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.MeshStandardMaterial {
    const key = `${pattern}_${hex.toString(16)}_${seed}_${roughness}_${metalness}_${emissive.toString(16)}_${emissiveIntensity}`;
    let m = this.pbrMatCache.get(key);
    if (!m) {
      const pair = buildProceduralTexturePair(pattern, hex, seed);
      this.ownedTextures.push(pair.map, pair.bumpMap);
      m = new THREE.MeshStandardMaterial({
        map: pair.map,
        bumpMap: pair.bumpMap,
        bumpScale: 0.025,
        roughness,
        metalness,
        emissive,
        emissiveIntensity,
      });
      this.pbrMatCache.set(key, m);
      this.ownedMats.add(m);
    }
    return m;
  }

  private getGlowMat(color: number, emissive: number, intensity: number, roughness = 0.3): THREE.MeshStandardMaterial {
    const key = `${color.toString(16)}_${emissive.toString(16)}_${intensity}_${roughness}`;
    let m = this.glowMatCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness });
      this.glowMatCache.set(key, m);
      this.ownedMats.add(m);
    }
    return m;
  }

  private getBasicMat(color: number): THREE.MeshBasicMaterial {
    let m = this.basicMatCache.get(color);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color });
      this.basicMatCache.set(color, m);
      this.ownedMats.add(m);
    }
    return m;
  }

  private getIconMat(itemId: string): THREE.MeshStandardMaterial | null {
    const existing = this.iconMatCache.get(itemId);
    if (existing) return existing;
    if (typeof Image === 'undefined') return null;
    const url = TextureManager.getItemIcon(itemId);
    const tex = new THREE.TextureLoader().load(url);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTextures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.2,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.56,
      metalness: 0.08,
    });
    this.iconMatCache.set(itemId, mat);
    this.ownedMats.add(mat);
    return mat;
  }

  private getAtlasMats(): { solid: THREE.MeshStandardMaterial; transparent: THREE.MeshStandardMaterial } {
    const map = TextureManager.getAtlasTexture();
    if (!this.atlasSolidMat || !this.atlasTransMat || this.cachedAtlasRef !== map) {
      this.cachedAtlasRef = map;
      const normalMap = TextureManager.getNormalTexture();
      const roughnessMap = TextureManager.getRoughnessTexture();
      const metalnessMap = TextureManager.getMetalnessTexture();
      const emissiveMap = TextureManager.getEmissiveTexture();
      this.atlasSolidMat = new THREE.MeshStandardMaterial({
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
      this.atlasTransMat = new THREE.MeshStandardMaterial({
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
        transparent: true,
        opacity: 0.85,
      });
      this.ownedMats.add(this.atlasSolidMat);
      this.ownedMats.add(this.atlasTransMat);
    }
    return { solid: this.atlasSolidMat, transparent: this.atlasTransMat };
  }

  public setVisible(visible: boolean) {
    this.handGroup.visible = visible;
  }

  public swing() {
    if (!this.isSwinging) {
      this.isSwinging = true;
      this.swingProgress = 0;
    }
  }

  public updateHeldItem(itemId: ItemId | null) {
    this.currentItem = itemId;

    if (this.heldItemObject) {
      this.handGroup.remove(this.heldItemObject);
      disposeObjectTree(this.heldItemObject, this.ownedGeoms, this.ownedMats);
      this.heldItemObject = null;
    }

    if (!itemId) {
      // Composite Steve Forearm + Sleeve Cuff with procedural skin/fabric PBR
      const armGroup = new THREE.Group();
      const skinMat = this.getPbrMat('leather', 0xc88f68, 401, 0.78, 0.02);
      const sleeveMat = this.getPbrMat('fabric', 0x0891b2, 402, 0.86, 0.0);

      const armMesh = new THREE.Mesh(getCachedBoxGeometry(0.14, 0.34, 0.14), skinMat);
      armGroup.add(armMesh);

      const cuff = new THREE.Mesh(getCachedBoxGeometry(0.15, 0.11, 0.15), sleeveMat);
      cuff.position.set(0, -0.13, 0);
      armGroup.add(cuff);

      armGroup.rotation.set(-0.3, 0.2, -0.2);
      this.heldItemObject = armGroup;
      this.handGroup.add(armGroup);
      return;
    }

    // 3D Composite Tools & Weapons (Sword, Pickaxe, Axe, Shovel, Hoe)
    if (
      itemId.includes('sword') ||
      itemId.includes('pickaxe') ||
      itemId.includes('axe') ||
      itemId.includes('shovel') ||
      itemId.includes('hoe')
    ) {
      const toolGroup = new THREE.Group();
      const isDiamond = itemId.includes('diamond');
      const isIron = itemId.includes('iron');
      const isStone = itemId.includes('stone');

      const handleMat = this.getPbrMat('wood', 0x6d4220, 411, 0.84, 0.02);
      const headMat = isDiamond
        ? this.getPbrMat('metal', 0x22d3ee, 412, 0.18, 0.74, 0x0891b2, 0.22)
        : isIron
        ? this.getPbrMat('metal', 0xe2e8f0, 413, 0.26, 0.82)
        : isStone
        ? this.getPbrMat('stone', 0x94a3b8, 414, 0.8, 0.08)
        : this.getPbrMat('wood', 0x9a6b38, 415, 0.78, 0.02);

      const grip = new THREE.Mesh(getCachedBoxGeometry(0.045, 0.28, 0.045), handleMat);
      toolGroup.add(grip);

      if (itemId.includes('sword')) {
        const pommel = new THREE.Mesh(getCachedBoxGeometry(0.065, 0.045, 0.065), headMat);
        pommel.position.set(0, -0.14, 0);
        toolGroup.add(pommel);

        const guard = new THREE.Mesh(getCachedBoxGeometry(0.19, 0.04, 0.06), headMat);
        guard.position.set(0, 0.09, 0);
        toolGroup.add(guard);

        const blade = new THREE.Mesh(getCachedBoxGeometry(0.072, 0.34, 0.025), headMat);
        blade.position.set(0, 0.28, 0);
        toolGroup.add(blade);

        const tip = new THREE.Mesh(getCachedBoxGeometry(0.042, 0.06, 0.022), headMat);
        tip.position.set(0, 0.47, 0);
        toolGroup.add(tip);
      } else if (itemId.includes('pickaxe')) {
        const cross = new THREE.Mesh(getCachedBoxGeometry(0.28, 0.065, 0.055), headMat);
        cross.position.set(0, 0.15, 0);
        toolGroup.add(cross);

        const prongL = new THREE.Mesh(getCachedBoxGeometry(0.06, 0.075, 0.05), headMat);
        prongL.position.set(-0.14, 0.115, 0);
        prongL.rotation.z = 0.35;
        toolGroup.add(prongL);

        const prongR = new THREE.Mesh(getCachedBoxGeometry(0.06, 0.075, 0.05), headMat);
        prongR.position.set(0.14, 0.115, 0);
        prongR.rotation.z = -0.35;
        toolGroup.add(prongR);
      } else if (itemId.includes('hoe')) {
        const collar = new THREE.Mesh(getCachedBoxGeometry(0.065, 0.055, 0.055), headMat);
        collar.position.set(0, 0.145, 0);
        toolGroup.add(collar);

        const blade = new THREE.Mesh(getCachedBoxGeometry(0.17, 0.05, 0.045), headMat);
        blade.position.set(0.075, 0.145, 0);
        toolGroup.add(blade);

        const tip = new THREE.Mesh(getCachedBoxGeometry(0.05, 0.075, 0.042), headMat);
        tip.position.set(0.14, 0.11, 0);
        toolGroup.add(tip);
      } else if (itemId.includes('axe')) {
        const cheek = new THREE.Mesh(getCachedBoxGeometry(0.14, 0.14, 0.05), headMat);
        cheek.position.set(0.06, 0.12, 0);
        toolGroup.add(cheek);

        const edge = new THREE.Mesh(getCachedBoxGeometry(0.06, 0.18, 0.03), headMat);
        edge.position.set(0.13, 0.11, 0);
        toolGroup.add(edge);
      } else {
        const neck = new THREE.Mesh(getCachedBoxGeometry(0.05, 0.06, 0.04), headMat);
        neck.position.set(0, 0.15, 0);
        toolGroup.add(neck);

        const scoop = new THREE.Mesh(getCachedBoxGeometry(0.13, 0.14, 0.025), headMat);
        scoop.position.set(0, 0.24, 0);
        toolGroup.add(scoop);
      }

      toolGroup.position.set(0, 0.06, 0);
      toolGroup.rotation.set(-0.58, 0.34, -0.26);
      this.heldItemObject = toolGroup;
      this.handGroup.add(toolGroup);
      return;
    }

    // Composite Curved Bow
    if (itemId === 'bow') {
      const bowGroup = new THREE.Group();
      const woodMat = this.getPbrMat('wood', 0x7c4a24, 421, 0.78, 0.02);
      const stringMat = this.getBasicMat(0xe2e8f0);

      const grip = new THREE.Mesh(getCachedBoxGeometry(0.04, 0.16, 0.05), woodMat);
      bowGroup.add(grip);

      const upper = new THREE.Mesh(getCachedBoxGeometry(0.036, 0.18, 0.042), woodMat);
      upper.position.set(0, 0.14, 0.055);
      upper.rotation.x = 0.45;
      bowGroup.add(upper);

      const lower = new THREE.Mesh(getCachedBoxGeometry(0.036, 0.18, 0.042), woodMat);
      lower.position.set(0, -0.14, 0.055);
      lower.rotation.x = -0.45;
      bowGroup.add(lower);

      const cord = new THREE.Mesh(getCachedBoxGeometry(0.01, 0.42, 0.01), stringMat);
      cord.position.set(0, 0, 0.095);
      bowGroup.add(cord);

      bowGroup.position.set(0.02, 0.05, 0);
      bowGroup.rotation.set(-0.25, -0.35, 0.1);
      this.heldItemObject = bowGroup;
      this.handGroup.add(bowGroup);
      return;
    }

    // Detailed Composite Torch
    if (itemId === 'torch') {
      const torchGroup = new THREE.Group();
      const stick = new THREE.Mesh(
        getCachedBoxGeometry(0.065, 0.30, 0.065),
        this.getPbrMat('wood', 0x5c3d1e, 422, 0.88, 0.02)
      );
      torchGroup.add(stick);

      const ember = new THREE.Mesh(
        getCachedBoxGeometry(0.075, 0.075, 0.075),
        this.getGlowMat(0xffaa00, 0xff7b00, 1.05, 0.38)
      );
      ember.position.set(0, 0.17, 0);
      torchGroup.add(ember);

      const flame = new THREE.Mesh(
        getCachedBoxGeometry(0.05, 0.065, 0.05),
        this.getBasicMat(0xfef08a)
      );
      flame.position.set(0, 0.22, 0);
      torchGroup.add(flame);

      torchGroup.position.set(0, 0.04, 0);
      torchGroup.rotation.set(-0.35, 0.25, -0.18);
      this.heldItemObject = torchGroup;
      this.handGroup.add(torchGroup);
      return;
    }

    // Detailed Caged Lantern / Soul Lantern with 4 corner cage bars & ring
    if (itemId === 'lantern' || itemId === 'soul_lantern') {
      const isSoul = itemId === 'soul_lantern';
      const lGroup = new THREE.Group();
      const frameMat = this.getPbrMat('metal', 0x1e293b, 423, 0.42, 0.72);
      const coreMat = isSoul
        ? this.getGlowMat(0x38bdf8, 0x0ea5e9, 1.1, 0.28)
        : this.getGlowMat(0xffcc4d, 0xff8800, 1.1, 0.28);

      const base = new THREE.Mesh(getCachedBoxGeometry(0.16, 0.036, 0.16), frameMat);
      base.position.set(0, -0.09, 0);
      lGroup.add(base);

      const cap = new THREE.Mesh(getCachedBoxGeometry(0.15, 0.036, 0.15), frameMat);
      cap.position.set(0, 0.09, 0);
      lGroup.add(cap);

      const ring = new THREE.Mesh(getCachedBoxGeometry(0.06, 0.045, 0.018), frameMat);
      ring.position.set(0, 0.13, 0);
      lGroup.add(ring);

      const cornerGeom = getCachedBoxGeometry(0.02, 0.16, 0.02);
      for (const sx of [-0.068, 0.068]) {
        for (const sz of [-0.068, 0.068]) {
          const bar = new THREE.Mesh(cornerGeom, frameMat);
          bar.position.set(sx, 0, sz);
          lGroup.add(bar);
        }
      }

      const core = new THREE.Mesh(getCachedBoxGeometry(0.11, 0.13, 0.11), coreMat);
      lGroup.add(core);

      lGroup.position.set(0, 0.04, 0);
      lGroup.rotation.set(0.15, 0.4, 0);
      this.heldItemObject = lGroup;
      this.handGroup.add(lGroup);
      return;
    }

    // Composite Metallic Bucket with Bail Handle & Liquid Core
    if (itemId === 'bucket' || itemId === 'water_bucket' || itemId === 'lava_bucket') {
      const bGroup = new THREE.Group();
      const metalMat = this.getPbrMat('metal', 0xb8c4d4, 424, 0.26, 0.86);

      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.08, 0.20, 8), metalMat);
      bGroup.add(body);

      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.03, 8), metalMat);
      rim.position.set(0, 0.095, 0);
      bGroup.add(rim);

      const bail = new THREE.Mesh(getCachedBoxGeometry(0.24, 0.016, 0.016), metalMat);
      bail.position.set(0, 0.145, 0.02);
      bGroup.add(bail);

      if (itemId !== 'bucket') {
        const isLava = itemId === 'lava_bucket';
        const liq = new THREE.Mesh(
          new THREE.CylinderGeometry(0.096, 0.096, 0.025, 8),
          isLava ? this.getGlowMat(0xf97316, 0xea580c, 1.5, 0.3) : this.getGlowMat(0x0a3880, 0x000000, 0, 0.1)
        );
        liq.position.set(0, 0.085, 0);
        bGroup.add(liq);
      }

      bGroup.position.set(0, 0.02, 0);
      bGroup.rotation.set(0.28, 0.3, -0.1);
      this.heldItemObject = bGroup;
      this.handGroup.add(bGroup);
      return;
    }

    // Mythic Storm Trident
    if (itemId === 'lightning_trident') {
      const tGroup = new THREE.Group();
      const shaftMat = this.getPbrMat('metal', 0x0f766e, 425, 0.3, 0.58);
      const prongMat = this.getPbrMat('metal', 0x67e8f9, 426, 0.24, 0.65, 0x06b6d4, 0.85);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.56, 6), shaftMat);
      tGroup.add(shaft);
      const cross = new THREE.Mesh(getCachedBoxGeometry(0.22, 0.036, 0.045), prongMat);
      cross.position.set(0, 0.25, 0);
      tGroup.add(cross);
      const centerProng = new THREE.Mesh(getCachedBoxGeometry(0.038, 0.22, 0.025), prongMat);
      centerProng.position.set(0, 0.37, 0);
      tGroup.add(centerProng);
      const leftProng = new THREE.Mesh(getCachedBoxGeometry(0.032, 0.16, 0.024), prongMat);
      leftProng.position.set(-0.095, 0.34, 0);
      tGroup.add(leftProng);
      const rightProng = new THREE.Mesh(getCachedBoxGeometry(0.032, 0.16, 0.024), prongMat);
      rightProng.position.set(0.095, 0.34, 0);
      tGroup.add(rightProng);
      tGroup.position.set(0, 0.04, 0);
      tGroup.rotation.set(-0.52, 0.3, -0.2);
      this.heldItemObject = tGroup;
      this.handGroup.add(tGroup);
      return;
    }

    // Hellfire Staff
    if (itemId === 'fire_staff') {
      const fGroup = new THREE.Group();
      const woodMat = this.getPbrMat('wood', 0x451a03, 427, 0.86, 0.02);
      const goldMat = this.getPbrMat('brass', 0xf59e0b, 428, 0.3, 0.72);
      const orbMat = this.getGlowMat(0xf97316, 0xea580c, 1.15, 0.28);
      const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.5, 6), woodMat);
      fGroup.add(staff);
      const collar = new THREE.Mesh(getCachedBoxGeometry(0.09, 0.05, 0.09), goldMat);
      collar.position.set(0, 0.24, 0);
      fGroup.add(collar);
      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), orbMat);
      orb.position.set(0, 0.34, 0);
      fGroup.add(orb);
      fGroup.position.set(0, 0.02, 0);
      fGroup.rotation.set(-0.46, 0.25, -0.18);
      this.heldItemObject = fGroup;
      this.handGroup.add(fGroup);
      return;
    }

    // Kinetic Grappling Hook
    if (itemId === 'grappling_hook') {
      const gGroup = new THREE.Group();
      const gripMat = this.getPbrMat('metal', 0x334155, 429, 0.4, 0.68);
      const hookMat = this.getPbrMat('metal', 0x38bdf8, 430, 0.26, 0.7, 0x0284c7, 0.65);
      const handle = new THREE.Mesh(getCachedBoxGeometry(0.05, 0.24, 0.06), gripMat);
      gGroup.add(handle);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.2, 6), gripMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.1, -0.08);
      gGroup.add(barrel);
      const claw = new THREE.Mesh(getCachedBoxGeometry(0.16, 0.035, 0.07), hookMat);
      claw.position.set(0, 0.1, -0.2);
      gGroup.add(claw);
      gGroup.position.set(0, 0.03, 0);
      gGroup.rotation.set(-0.15, 0.25, 0);
      this.heldItemObject = gGroup;
      this.handGroup.add(gGroup);
      return;
    }

    // Totem of Undying / Nether Star
    if (itemId === 'totem_of_undying' || itemId === 'nether_star') {
      const tGroup = new THREE.Group();
      const isStar = itemId === 'nether_star';
      const goldMat = isStar
        ? this.getGlowMat(0xf8fafc, 0xbae6fd, 0.95, 0.22)
        : this.getPbrMat('brass', 0xfacc15, 431, 0.28, 0.72, 0xca8a04, 0.45);
      const body = new THREE.Mesh(
        isStar ? new THREE.OctahedronGeometry(0.11, 0) : getCachedBoxGeometry(0.12, 0.22, 0.05),
        goldMat
      );
      tGroup.add(body);
      if (!isStar) {
        const wings = new THREE.Mesh(getCachedBoxGeometry(0.24, 0.06, 0.04), goldMat);
        wings.position.set(0, 0.02, 0);
        tGroup.add(wings);
        const eyes = new THREE.Mesh(
          getCachedBoxGeometry(0.08, 0.03, 0.055),
          this.getBasicMat(0x10b981)
        );
        eyes.position.set(0, 0.06, 0);
        tGroup.add(eyes);
      }
      tGroup.position.set(0, 0.04, 0);
      tGroup.rotation.set(0.2, 0.35, 0);
      this.heldItemObject = tGroup;
      this.handGroup.add(tGroup);
      return;
    }

    // Textured 3D Voxel Block using shared Phase 3 Atlas PBR material
    const blockType = ITEM_TO_BLOCK[itemId];
    if (blockType && BLOCK_DEFS[blockType]) {
      const def = BLOCK_DEFS[blockType];
      const geom = new THREE.BoxGeometry(0.21, 0.21, 0.21);
      setBoxFaceUVs(geom, def.topTile, def.bottomTile, def.sideTile);

      const mats = this.getAtlasMats();
      const mesh = new THREE.Mesh(geom, def.isTransparent ? mats.transparent : mats.solid);
      mesh.position.set(0, 0.04, 0);
      mesh.rotation.set(0.28, 0.52, 0);
      this.heldItemObject = mesh;
      this.handGroup.add(mesh);
      return;
    }

    // Alpha-cutout item icon card matching dropped world items (falls back to textured prism in headless Node)
    const iconMat = this.getIconMat(itemId);
    if (iconMat) {
      const card = new THREE.Mesh(this.iconCardGeom, iconMat);
      card.position.set(0, 0.04, 0);
      card.rotation.set(0.08, -0.35, 0);
      this.heldItemObject = card;
      this.handGroup.add(card);
      return;
    }

    // Fallback item swatch prism (headless / missing Image API)
    const fallbackColor =
      itemId === 'golden_apple'
        ? 0xfacc15
        : itemId === 'ender_pearl'
        ? 0x10b981
        : itemId === 'diamond'
        ? 0x22d3ee
        : itemId === 'iron_ingot'
        ? 0xe2e8f0
        : itemId === 'gold_ingot'
        ? 0xfbbf24
        : itemId === 'wheat_seeds'
        ? 0x65a30d
        : itemId === 'wheat'
        ? 0xeab308
        : itemId === 'carrot'
        ? 0xf97316
        : itemId === 'potato'
        ? 0xd6a45a
        : itemId === 'baked_potato'
        ? 0xb45309
        : itemId === 'bread'
        ? 0xd97706
        : 0xa16207;
    const mesh = new THREE.Mesh(
      itemId === 'wheat_seeds'
        ? getCachedBoxGeometry(0.11, 0.11, 0.03)
        : itemId === 'carrot'
        ? getCachedBoxGeometry(0.08, 0.18, 0.06)
        : getCachedBoxGeometry(0.14, 0.14, 0.06),
      this.getPbrMat(
        itemId.includes('ingot') || itemId === 'diamond' || itemId === 'golden_apple' ? 'metal' : 'fabric',
        fallbackColor,
        440,
        0.38,
        itemId.includes('ingot') || itemId === 'diamond' || itemId === 'golden_apple' ? 0.65 : 0.1
      )
    );
    mesh.position.set(0, 0.03, 0);
    mesh.rotation.set(0.2, 0.4, 0);
    this.heldItemObject = mesh;
    this.handGroup.add(mesh);
  }

  public update(dt: number, isMoving: boolean, timeMs: number = performance.now()) {
    if (this.isSwinging) {
      this.swingProgress += dt * 6.5;
      if (this.swingProgress >= 1) {
        this.swingProgress = 0;
        this.isSwinging = false;
      }
    }

    const walkBobTime = timeMs * 0.009;
    const bobX = isMoving ? Math.cos(walkBobTime * 0.5) * 0.015 : 0;
    const bobY = isMoving ? Math.sin(walkBobTime) * 0.015 : 0;

    const swingSin = Math.sin(this.swingProgress * Math.PI);
    const swingRotX = -swingSin * 0.9;
    const swingRotY = swingSin * 0.5;
    const swingPushZ = -swingSin * 0.15;

    this.handGroup.position.set(0.35 + bobX, -0.32 + bobY, -0.6 + swingPushZ);
    this.handGroup.rotation.set(swingRotX, swingRotY, 0);
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.heldItemObject) {
      this.handGroup.remove(this.heldItemObject);
      disposeObjectTree(this.heldItemObject, this.ownedGeoms, this.ownedMats);
      this.heldItemObject = null;
    }
    this.ownedGeoms.forEach((g) => g.dispose());
    this.ownedGeoms.clear();
    this.ownedMats.forEach((m) => m.dispose());
    this.ownedMats.clear();
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.length = 0;
    this.pbrMatCache.clear();
    this.iconMatCache.clear();
    this.basicMatCache.clear();
    this.glowMatCache.clear();
    this.atlasSolidMat = null;
    this.atlasTransMat = null;
    this.cachedAtlasRef = null;
    this.camera.remove(this.handGroup);
    TextureManager.release();
  }
}

export class BlockHighlightManager {
  public outlineMesh: THREE.LineSegments;
  public selectionBox: THREE.LineSegments;
  public symmetryMarker: THREE.Line;
  public scene: THREE.Scene;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const wireGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
    const wireMat = new THREE.LineBasicMaterial({ color: 0x000000, linewidth: 2 });
    this.outlineMesh = new THREE.LineSegments(wireGeom, wireMat);
    this.outlineMesh.visible = false;
    this.scene.add(this.outlineMesh);

    const selGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    const selMat = new THREE.LineBasicMaterial({ color: 0x10b981 });
    this.selectionBox = new THREE.LineSegments(selGeom, selMat);
    this.selectionBox.visible = false;
    this.scene.add(this.selectionBox);

    const symGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -32, 0),
      new THREE.Vector3(0, 64, 0),
    ]);
    const symMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 });
    this.symmetryMarker = new THREE.Line(symGeom, symMat);
    this.symmetryMarker.visible = false;
    this.scene.add(this.symmetryMarker);
  }

  public show(x: number, y: number, z: number, brushScale: number = 1, isBuildBrush: boolean = false) {
    this.outlineMesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.outlineMesh.scale.set(brushScale, brushScale, brushScale);
    (this.outlineMesh.material as THREE.LineBasicMaterial).color.setHex(isBuildBrush ? 0x10b981 : 0x000000);
    this.outlineMesh.visible = true;
  }

  public hide() {
    this.outlineMesh.visible = false;
  }

  public updateSelectionBox(
    pos1: { x: number; y: number; z: number } | null,
    pos2: { x: number; y: number; z: number } | null
  ) {
    if (!pos1 || !pos2) {
      if (pos1) {
        this.selectionBox.position.set(pos1.x + 0.5, pos1.y + 0.5, pos1.z + 0.5);
        this.selectionBox.scale.set(1.04, 1.04, 1.04);
        this.selectionBox.visible = true;
      } else {
        this.selectionBox.visible = false;
      }
      return;
    }

    const minX = Math.min(pos1.x, pos2.x);
    const maxX = Math.max(pos1.x, pos2.x) + 1;
    const minY = Math.min(pos1.y, pos2.y);
    const maxY = Math.max(pos1.y, pos2.y) + 1;
    const minZ = Math.min(pos1.z, pos2.z);
    const maxZ = Math.max(pos1.z, pos2.z) + 1;

    this.selectionBox.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    this.selectionBox.scale.set(maxX - minX + 0.04, maxY - minY + 0.04, maxZ - minZ + 0.04);
    this.selectionBox.visible = true;
  }

  public updateSymmetryMarker(anchor: { x: number; z: number } | null, y: number) {
    if (!anchor) {
      this.symmetryMarker.visible = false;
      return;
    }
    this.symmetryMarker.position.set(anchor.x + 0.5, y, anchor.z + 0.5);
    this.symmetryMarker.visible = true;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.outlineMesh);
    this.outlineMesh.geometry.dispose();
    (this.outlineMesh.material as THREE.Material).dispose();

    this.scene.remove(this.selectionBox);
    this.selectionBox.geometry.dispose();
    (this.selectionBox.material as THREE.Material).dispose();

    this.scene.remove(this.symmetryMarker);
    this.symmetryMarker.geometry.dispose();
    (this.symmetryMarker.material as THREE.Material).dispose();
  }
}
