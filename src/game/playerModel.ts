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
  private chestArmor: THREE.Mesh;
  private helmetArmor: THREE.Mesh;
  public walkCycle: number = 0;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc88f68, roughness: 0.78 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x3b2414, roughness: 0.9 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x0891b2, roughness: 0.82 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x223388, roughness: 0.85 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });
    const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x1d4ed8 });
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      metalness: 0.78,
      roughness: 0.22,
    });

    // Head with hair cap & eyes
    this.head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), skinMat);
    this.head.position.set(0, 1.48, 0);
    this.head.castShadow = true;

    const hairCap = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.14, 0.52), hairMat);
    hairCap.position.set(0, 0.2, 0);
    this.head.add(hairCap);

    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.02), eyeWhiteMat);
    eyeL.position.set(-0.11, 0.02, 0.252);
    this.head.add(eyeL);
    const pupilL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.06, 0.024), pupilMat);
    pupilL.position.set(-0.095, 0.02, 0.254);
    this.head.add(pupilL);

    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.02), eyeWhiteMat);
    eyeR.position.set(0.11, 0.02, 0.252);
    this.head.add(eyeR);
    const pupilR = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.06, 0.024), pupilMat);
    pupilR.position.set(0.095, 0.02, 0.254);
    this.head.add(pupilR);

    this.helmetArmor = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.34, 0.55), armorMat);
    this.helmetArmor.position.set(0, 0.11, 0);
    this.helmetArmor.visible = false;
    this.head.add(this.helmetArmor);

    this.group.add(this.head);

    // Torso & Chestplate
    this.body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.26), shirtMat);
    this.body.position.set(0, 0.86, 0);
    this.body.castShadow = true;

    this.chestArmor = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.62, 0.30), armorMat);
    this.chestArmor.position.set(0, 0.05, 0);
    this.chestArmor.visible = false;
    this.body.add(this.chestArmor);

    this.group.add(this.body);

    // Arms with cyan sleeves
    this.leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), skinMat);
    this.leftArm.position.set(-0.36, 0.86, 0);
    this.leftArm.castShadow = true;
    const sleeveL = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.24, 0.235), shirtMat);
    sleeveL.position.set(0, 0.25, 0);
    this.leftArm.add(sleeveL);
    this.group.add(this.leftArm);

    this.rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), skinMat);
    this.rightArm.position.set(0.36, 0.86, 0);
    this.rightArm.castShadow = true;
    const sleeveR = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.24, 0.235), shirtMat);
    sleeveR.position.set(0, 0.25, 0);
    this.rightArm.add(sleeveR);
    this.group.add(this.rightArm);

    // Legs with boots
    this.leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.24), pantsMat);
    this.leftLeg.position.set(-0.13, 0.38, 0);
    this.leftLeg.castShadow = true;
    const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.16, 0.26), bootMat);
    bootL.position.set(0, -0.3, 0.01);
    this.leftLeg.add(bootL);
    this.group.add(this.leftLeg);

    this.rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.24), pantsMat);
    this.rightLeg.position.set(0.13, 0.38, 0);
    this.rightLeg.castShadow = true;
    const bootR = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.16, 0.26), bootMat);
    bootR.position.set(0, -0.3, 0.01);
    this.rightLeg.add(bootR);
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
    hasArmor: boolean,
    hasHelmet: boolean,
    visible: boolean
  ) {
    this.group.visible = visible;
    if (!visible) return;

    this.chestArmor.visible = hasArmor;
    this.helmetArmor.visible = hasHelmet;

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
      this.rightArm.rotation.x = -Math.sin(performance.now() * 0.02) * 0.8 - 0.5;
    }

    if (isSneaking) {
      this.group.position.y = pos.y - 0.2;
    }
  }
}
