/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';

export class HandRenderer {
  public camera: THREE.PerspectiveCamera;
  public handGroup: THREE.Group;
  public heldItemMesh: THREE.Mesh | null = null;
  public swingProgress: number = 0;
  public isSwinging: boolean = false;
  public currentItem: ItemId | null = null;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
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

    if (this.heldItemMesh) {
      this.handGroup.remove(this.heldItemMesh);
      this.heldItemMesh.geometry.dispose();
      this.heldItemMesh = null;
    }

    if (!itemId) {
      // Steve Arm
      const geom = new THREE.BoxGeometry(0.14, 0.35, 0.14);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc48c66,
        roughness: 0.8,
      });
      this.heldItemMesh = new THREE.Mesh(geom, mat);
      this.heldItemMesh.position.set(0, 0, 0);
      this.heldItemMesh.rotation.set(-0.3, 0.2, -0.2);
      this.handGroup.add(this.heldItemMesh);
    } else if (itemId.includes('sword') || itemId.includes('pickaxe') || itemId.includes('axe') || itemId.includes('shovel') || itemId === 'bow') {
      const geom = new THREE.BoxGeometry(0.08, 0.45, 0.08);
      const isDiamond = itemId.includes('diamond');
      const isIron = itemId.includes('iron');
      const mat = new THREE.MeshStandardMaterial({
        color: isDiamond ? 0x4dedeb : isIron ? 0xd0d0d0 : itemId === 'bow' ? 0x8b5a2b : 0x855428,
        metalness: isIron || isDiamond ? 0.3 : 0.05,
        roughness: 0.5,
      });
      this.heldItemMesh = new THREE.Mesh(geom, mat);
      this.heldItemMesh.position.set(0, 0.1, 0);
      this.heldItemMesh.rotation.set(-0.6, 0.3, -0.3);
      this.handGroup.add(this.heldItemMesh);
    } else if (itemId === 'bucket' || itemId === 'water_bucket' || itemId === 'lava_bucket') {
      const geom = new THREE.CylinderGeometry(0.11, 0.085, 0.22, 8);
      const color = itemId === 'water_bucket' ? 0x0b3d8c : itemId === 'lava_bucket' ? 0xd9480f : 0x94a3b8;
      const mat = new THREE.MeshStandardMaterial({
        color,
        metalness: itemId === 'bucket' ? 0.65 : 0.35,
        roughness: 0.38,
        emissive: itemId === 'lava_bucket' ? 0x9a2504 : 0x000000,
        emissiveIntensity: itemId === 'lava_bucket' ? 0.65 : 0,
      });
      this.heldItemMesh = new THREE.Mesh(geom, mat);
      this.heldItemMesh.position.set(0, 0.02, 0);
      this.heldItemMesh.rotation.set(0.25, 0.3, -0.1);
      this.handGroup.add(this.heldItemMesh);
    } else {
      const geom = new THREE.BoxGeometry(0.2, 0.2, 0.2);
      const isWarmLight = itemId === 'torch' || itemId === 'lantern' || itemId === 'glowstone';
      const isSoul = itemId === 'soul_lantern' || itemId === 'sea_lantern';
      const mat = new THREE.MeshStandardMaterial({
        color:
          itemId === 'tnt'
            ? 0xdd3333
            : isWarmLight
            ? 0xffaa33
            : isSoul
            ? 0x38bdf8
            : itemId === 'golden_apple'
            ? 0xfacc15
            : itemId === 'bedrock'
            ? 0x262626
            : 0x5c852d,
        emissive: isWarmLight ? 0xff7b1c : isSoul ? 0x0284c7 : 0x000000,
        emissiveIntensity: isWarmLight || isSoul ? 0.6 : 0,
        roughness: 0.7,
      });
      this.heldItemMesh = new THREE.Mesh(geom, mat);
      this.heldItemMesh.position.set(0, 0.05, 0);
      this.heldItemMesh.rotation.set(0.3, 0.5, 0);
      this.handGroup.add(this.heldItemMesh);
    }
  }

  public update(dt: number, isMoving: boolean) {
    if (this.isSwinging) {
      this.swingProgress += dt * 6.5;
      if (this.swingProgress >= 1) {
        this.swingProgress = 0;
        this.isSwinging = false;
      }
    }

    const walkBobTime = Date.now() * 0.009;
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
    if (this.heldItemMesh) {
      this.handGroup.remove(this.heldItemMesh);
      this.heldItemMesh.geometry.dispose();
    }
    this.camera.remove(this.handGroup);
  }
}

export class BlockHighlightManager {
  public outlineMesh: THREE.LineSegments;
  public selectionBox: THREE.LineSegments;
  public symmetryMarker: THREE.Line;
  public scene: THREE.Scene;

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
}
