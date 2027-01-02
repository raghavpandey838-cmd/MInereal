/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';
import { BLOCK_DEFS, ITEM_TO_BLOCK } from './constants';
import { TextureManager } from './textures';

function disposeObjectTree(root: THREE.Object3D) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposedGeoms.add(mesh.geometry);
      }
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (!disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      } else if (mat && !disposedMats.has(mat)) {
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

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    TextureManager.retain();
    this.handGroup = new THREE.Group();
    this.handGroup.position.set(0.35, -0.32, -0.6);
    this.camera.add(this.handGroup);

    this.updateHeldItem(null);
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
      disposeObjectTree(this.heldItemObject);
      this.heldItemObject = null;
    }

    if (!itemId) {
      // Composite Steve Forearm + Sleeve Cuff
      const armGroup = new THREE.Group();
      const skinMat = new THREE.MeshStandardMaterial({ color: 0xc88f68, roughness: 0.78 });
      const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x0891b2, roughness: 0.84 });

      const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.14), skinMat);
      armGroup.add(armMesh);

      const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.15), sleeveMat);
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

      const handleMat = new THREE.MeshStandardMaterial({ color: 0x6d4220, roughness: 0.85 });
      const headColor = isDiamond ? 0x22d3ee : isIron ? 0xe2e8f0 : isStone ? 0x94a3b8 : 0x9a6b38;
      const headMat = new THREE.MeshStandardMaterial({
        color: headColor,
        metalness: isDiamond || isIron ? 0.72 : 0.12,
        roughness: isDiamond ? 0.18 : isIron ? 0.28 : 0.65,
        emissive: isDiamond ? 0x0891b2 : 0x000000,
        emissiveIntensity: isDiamond ? 0.22 : 0,
      });

      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.28, 0.045), handleMat);
      grip.position.set(0, 0, 0);
      toolGroup.add(grip);

      if (itemId.includes('sword')) {
        const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.045, 0.065), headMat);
        pommel.position.set(0, -0.14, 0);
        toolGroup.add(pommel);

        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.04, 0.06), headMat);
        guard.position.set(0, 0.09, 0);
        toolGroup.add(guard);

        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.34, 0.025), headMat);
        blade.position.set(0, 0.28, 0);
        toolGroup.add(blade);

        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.06, 0.022), headMat);
        tip.position.set(0, 0.47, 0);
        toolGroup.add(tip);
      } else if (itemId.includes('pickaxe')) {
        const cross = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.065, 0.055), headMat);
        cross.position.set(0, 0.15, 0);
        toolGroup.add(cross);

        const prongL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.075, 0.05), headMat);
        prongL.position.set(-0.14, 0.115, 0);
        prongL.rotation.z = 0.35;
        toolGroup.add(prongL);

        const prongR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.075, 0.05), headMat);
        prongR.position.set(0.14, 0.115, 0);
        prongR.rotation.z = -0.35;
        toolGroup.add(prongR);
      } else if (itemId.includes('hoe')) {
        const collar = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.055, 0.055), headMat);
        collar.position.set(0, 0.145, 0);
        toolGroup.add(collar);

        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.05, 0.045), headMat);
        blade.position.set(0.075, 0.145, 0);
        toolGroup.add(blade);

        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.075, 0.042), headMat);
        tip.position.set(0.14, 0.11, 0);
        toolGroup.add(tip);
      } else if (itemId.includes('axe')) {
        const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.05), headMat);
        cheek.position.set(0.06, 0.12, 0);
        toolGroup.add(cheek);

        const edge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.03), headMat);
        edge.position.set(0.13, 0.11, 0);
        toolGroup.add(edge);
      } else {
        const neck = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.04), headMat);
        neck.position.set(0, 0.15, 0);
        toolGroup.add(neck);

        const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.14, 0.025), headMat);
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
      const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4a24, roughness: 0.78 });
      const stringMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });

      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.05), woodMat);
      bowGroup.add(grip);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.18, 0.042), woodMat);
      upper.position.set(0, 0.14, 0.055);
      upper.rotation.x = 0.45;
      bowGroup.add(upper);

      const lower = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.18, 0.042), woodMat);
      lower.position.set(0, -0.14, 0.055);
      lower.rotation.x = -0.45;
      bowGroup.add(lower);

      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42, 4), stringMat);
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
        new THREE.BoxGeometry(0.065, 0.30, 0.065),
        new THREE.MeshStandardMaterial({ color: 0x5c3d1e, roughness: 0.88 })
      );
      torchGroup.add(stick);

      const ember = new THREE.Mesh(
        new THREE.BoxGeometry(0.075, 0.075, 0.075),
        new THREE.MeshStandardMaterial({
          color: 0xffaa00,
          emissive: 0xff7b00,
          emissiveIntensity: 1.05,
          roughness: 0.38,
        })
      );
      ember.position.set(0, 0.17, 0);
      torchGroup.add(ember);

      const flame = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.065, 0.05),
        new THREE.MeshBasicMaterial({ color: 0xfef08a })
      );
      flame.position.set(0, 0.22, 0);
      torchGroup.add(flame);

      torchGroup.position.set(0, 0.04, 0);
      torchGroup.rotation.set(-0.35, 0.25, -0.18);
      this.heldItemObject = torchGroup;
      this.handGroup.add(torchGroup);
      return;
    }

    // Detailed Caged Lantern / Soul Lantern
    if (itemId === 'lantern' || itemId === 'soul_lantern') {
      const isSoul = itemId === 'soul_lantern';
      const lGroup = new THREE.Group();
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.42 });
      const coreMat = new THREE.MeshStandardMaterial({
        color: isSoul ? 0x38bdf8 : 0xffcc4d,
        emissive: isSoul ? 0x0ea5e9 : 0xff8800,
        emissiveIntensity: 1.05,
        roughness: 0.3,
      });

      const base = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.16), frameMat);
      base.position.set(0, -0.09, 0);
      lGroup.add(base);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.14), frameMat);
      cap.position.set(0, 0.09, 0);
      lGroup.add(cap);

      const core = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.12), coreMat);
      lGroup.add(core);

      lGroup.position.set(0, 0.04, 0);
      lGroup.rotation.set(0.15, 0.4, 0);
      this.heldItemObject = lGroup;
      this.handGroup.add(lGroup);
      return;
    }

    // Composite Metallic Bucket with Liquid Core
    if (itemId === 'bucket' || itemId === 'water_bucket' || itemId === 'lava_bucket') {
      const bGroup = new THREE.Group();
      const metalMat = new THREE.MeshStandardMaterial({ color: 0xb8c4d4, metalness: 0.85, roughness: 0.26 });

      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.08, 0.20, 8), metalMat);
      bGroup.add(body);

      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.03, 8), metalMat);
      rim.position.set(0, 0.095, 0);
      bGroup.add(rim);

      if (itemId !== 'bucket') {
        const isLava = itemId === 'lava_bucket';
        const liq = new THREE.Mesh(
          new THREE.CylinderGeometry(0.096, 0.096, 0.025, 8),
          new THREE.MeshStandardMaterial({
            color: isLava ? 0xf97316 : 0x0a3880,
            emissive: isLava ? 0xea580c : 0x000000,
            emissiveIntensity: isLava ? 1.5 : 0,
            roughness: isLava ? 0.3 : 0.1,
          })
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
      const shaftMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, metalness: 0.55, roughness: 0.3 });
      const prongMat = new THREE.MeshStandardMaterial({
        color: 0x67e8f9,
        emissive: 0x06b6d4,
        emissiveIntensity: 0.85,
        metalness: 0.65,
        roughness: 0.24,
      });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.56, 6), shaftMat);
      tGroup.add(shaft);
      const cross = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.036, 0.045), prongMat);
      cross.position.set(0, 0.25, 0);
      tGroup.add(cross);
      const centerProng = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.22, 0.025), prongMat);
      centerProng.position.set(0, 0.37, 0);
      tGroup.add(centerProng);
      const leftProng = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.16, 0.024), prongMat);
      leftProng.position.set(-0.095, 0.34, 0);
      tGroup.add(leftProng);
      const rightProng = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.16, 0.024), prongMat);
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
      const woodMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.86 });
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.68, roughness: 0.3 });
      const orbMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0xea580c,
        emissiveIntensity: 1.15,
        roughness: 0.28,
      });
      const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.5, 6), woodMat);
      fGroup.add(staff);
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.09), goldMat);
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
      const gripMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.4 });
      const hookMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.65,
        metalness: 0.68,
        roughness: 0.26,
      });
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.06), gripMat);
      gGroup.add(handle);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.2, 6), gripMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.1, -0.08);
      gGroup.add(barrel);
      const claw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.07), hookMat);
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
      const goldMat = new THREE.MeshStandardMaterial({
        color: isStar ? 0xf8fafc : 0xfacc15,
        emissive: isStar ? 0xbae6fd : 0xca8a04,
        emissiveIntensity: isStar ? 0.95 : 0.45,
        metalness: 0.68,
        roughness: 0.28,
      });
      const body = new THREE.Mesh(
        isStar ? new THREE.OctahedronGeometry(0.11, 0) : new THREE.BoxGeometry(0.12, 0.22, 0.05),
        goldMat
      );
      tGroup.add(body);
      if (!isStar) {
        const wings = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.04), goldMat);
        wings.position.set(0, 0.02, 0);
        tGroup.add(wings);
        const eyes = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.03, 0.055),
          new THREE.MeshBasicMaterial({ color: 0x10b981 })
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

    // Textured 3D Voxel Block using real Atlas PBR textures
    const blockType = ITEM_TO_BLOCK[itemId];
    if (blockType && BLOCK_DEFS[blockType]) {
      const def = BLOCK_DEFS[blockType];
      const geom = new THREE.BoxGeometry(0.21, 0.21, 0.21);
      setBoxFaceUVs(geom, def.topTile, def.bottomTile, def.sideTile);

      const mat = new THREE.MeshStandardMaterial({
        map: TextureManager.getAtlasTexture(),
        normalMap: TextureManager.getNormalTexture(),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: TextureManager.getRoughnessTexture(),
        roughness: 1.0,
        metalness: 0.02,
        emissive: 0xffffff,
        emissiveMap: TextureManager.getEmissiveTexture(),
        emissiveIntensity: 0.85,
        envMapIntensity: 0.12,
        transparent: !!def.isTransparent,
        opacity: def.isTransparent ? 0.85 : 1.0,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(0, 0.04, 0);
      mesh.rotation.set(0.28, 0.52, 0);
      this.heldItemObject = mesh;
      this.handGroup.add(mesh);
      return;
    }

    // Fallback item swatch prism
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
        ? new THREE.BoxGeometry(0.11, 0.11, 0.03)
        : itemId === 'carrot'
        ? new THREE.BoxGeometry(0.08, 0.18, 0.06)
        : new THREE.BoxGeometry(0.14, 0.14, 0.06),
      new THREE.MeshStandardMaterial({
        color: fallbackColor,
        metalness: itemId.includes('ingot') || itemId === 'diamond' || itemId === 'golden_apple' ? 0.6 : 0.1,
        roughness: 0.35,
      })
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
      disposeObjectTree(this.heldItemObject);
      this.heldItemObject = null;
    }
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
