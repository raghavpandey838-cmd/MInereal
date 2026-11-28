/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';

export class PlayerModel {
  public group: THREE.Group;
  public head: THREE.Mesh;
  public body: THREE.Mesh;
  public leftArm: THREE.Mesh;
  public rightArm: THREE.Mesh;
  public leftLeg: THREE.Mesh;
  public rightLeg: THREE.Mesh;
  public walkCycle: number = 0;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc48c66, roughness: 0.8 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x00aaaa, roughness: 0.8 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x223388, roughness: 0.8 });

    // Head
    this.head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), skinMat);
    this.head.position.set(0, 1.45, 0);
    this.head.castShadow = true;
    this.group.add(this.head);

    // Torso
    this.body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.25), shirtMat);
    this.body.position.set(0, 0.85, 0);
    this.body.castShadow = true;
    this.group.add(this.body);

    // Arms
    this.leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), skinMat);
    this.leftArm.position.set(-0.36, 0.85, 0);
    this.leftArm.castShadow = true;
    this.group.add(this.leftArm);

    this.rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), skinMat);
    this.rightArm.position.set(0.36, 0.85, 0);
    this.rightArm.castShadow = true;
    this.group.add(this.rightArm);

    // Legs
    this.leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.24), pantsMat);
    this.leftLeg.position.set(-0.13, 0.38, 0);
    this.leftLeg.castShadow = true;
    this.group.add(this.leftLeg);

    this.rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.24), pantsMat);
    this.rightLeg.position.set(0.13, 0.38, 0);
    this.rightLeg.castShadow = true;
    this.group.add(this.rightLeg);

    scene.add(this.group);
  }

  public update(
    pos: THREE.Vector3,
    yaw: number,
    pitch: number,
    isMoving: boolean,
    isSneaking: boolean,
    isMining: boolean,
    _heldItem: ItemId | null,
    _hasArmor: boolean,
    _hasHelmet: boolean,
    visible: boolean
  ) {
    this.group.visible = visible;
    if (!visible) return;

    this.group.position.copy(pos);
    this.group.rotation.y = yaw + Math.PI;

    this.head.rotation.x = pitch;

    if (isMoving) {
      this.walkCycle += 0.12;
      const swing = Math.sin(this.walkCycle) * 0.6;
      this.leftArm.rotation.x = swing;
      this.rightArm.rotation.x = -swing;
      this.leftLeg.rotation.x = -swing;
      this.rightLeg.rotation.x = swing;
    } else {
      this.leftArm.rotation.x = 0;
      this.rightArm.rotation.x = 0;
      this.leftLeg.rotation.x = 0;
      this.rightLeg.rotation.x = 0;
    }

    if (isMining) {
      this.rightArm.rotation.x = -Math.sin(Date.now() * 0.02) * 0.8 - 0.5;
    }

    if (isSneaking) {
      this.group.position.y = pos.y - 0.2;
    }
  }
}
