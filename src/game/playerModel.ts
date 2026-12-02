/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId, PlayerRole, RemotePlayerState } from './types';

export interface PlayerModelOptions {
  nickname?: string;
  role?: PlayerRole;
  isRemote?: boolean;
}

function createNametagSprite(nickname: string, role: PlayerRole): {
  sprite: THREE.Sprite;
  texture: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const label = role === 'admin' ? `[ADMIN] ${nickname}` : nickname;
    ctx.font = 'bold 38px monospace';
    const textWidth = ctx.measureText(label).width;
    const boxWidth = Math.min(canvas.width - 24, Math.max(150, textWidth + 44));
    const boxX = (canvas.width - boxWidth) * 0.5;
    const boxY = 18;
    const boxH = 74;

    ctx.fillStyle = role === 'admin' ? 'rgba(69, 26, 3, 0.78)' : 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxWidth, boxH, 12);
    ctx.fill();

    ctx.strokeStyle = role === 'admin' ? 'rgba(251, 191, 36, 0.85)' : 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000000';
    ctx.fillText(label, canvas.width * 0.5 + 2, boxY + boxH * 0.5 + 2);
    ctx.fillStyle = role === 'admin' ? '#fde68a' : '#f8fafc';
    ctx.fillText(label, canvas.width * 0.5, boxY + boxH * 0.5);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  const sprite = new THREE.Sprite(material);
  sprite.position.set(0, 2.2, 0);
  sprite.scale.set(2.1, 0.46, 1);
  return { sprite, texture };
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PlayerModel {
  private scene: THREE.Scene;
  public group: THREE.Group;
  public head: THREE.Mesh;
  public body: THREE.Mesh;
  public leftArm: THREE.Mesh;
  public rightArm: THREE.Mesh;
  public leftLeg: THREE.Mesh;
  public rightLeg: THREE.Mesh;
  private chestArmor: THREE.Mesh;
  private helmetArmor: THREE.Mesh;
  private nametagSprite: THREE.Sprite | null = null;
  private nametagTexture: THREE.CanvasTexture | null = null;
  private currentNickname = '';
  private currentRole: PlayerRole = 'player';
  public walkCycle: number = 0;

  // Remote interpolation state
  private targetPos = new THREE.Vector3(0, 42, 0);
  private currentPos = new THREE.Vector3(0, 42, 0);
  private targetYaw = 0;
  private currentYaw = 0;
  private targetPitch = 0;
  private currentPitch = 0;
  private remoteMoving = false;
  private remoteSneaking = false;
  private remoteMining = false;
  private remoteArmor = false;
  private remoteHelmet = false;
  private hasRemoteSnapshot = false;

  constructor(scene: THREE.Scene, options?: PlayerModelOptions) {
    this.scene = scene;
    this.group = new THREE.Group();

    const shirtColor = options?.role === 'admin' ? 0xd97706 : options?.isRemote ? 0x059669 : 0x0891b2;
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc88f68, roughness: 0.78 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x3b2414, roughness: 0.9 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.82 });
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

    this.chestArmor = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.62, 0.3), armorMat);
    this.chestArmor.position.set(0, 0.05, 0);
    this.chestArmor.visible = false;
    this.body.add(this.chestArmor);

    this.group.add(this.body);

    // Arms with shirt sleeves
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

    if (options?.nickname) {
      this.setNickname(options.nickname, options.role || 'player');
    }

    this.scene.add(this.group);
  }

  public setNickname(nickname: string, role: PlayerRole = 'player'): void {
    if (this.currentNickname === nickname && this.currentRole === role && this.nametagSprite) {
      return;
    }
    this.currentNickname = nickname;
    this.currentRole = role;

    if (this.nametagSprite) {
      this.group.remove(this.nametagSprite);
      this.nametagSprite.material.dispose();
      this.nametagTexture?.dispose();
      this.nametagSprite = null;
      this.nametagTexture = null;
    }

    const { sprite, texture } = createNametagSprite(nickname, role);
    this.nametagSprite = sprite;
    this.nametagTexture = texture;
    this.group.add(sprite);
  }

  public setRemoteTarget(remote: RemotePlayerState): void {
    this.setNickname(remote.nickname, remote.role);

    if (!this.hasRemoteSnapshot) {
      this.currentPos.set(remote.x, remote.y, remote.z);
      this.currentYaw = remote.yaw;
      this.currentPitch = remote.pitch;
      this.hasRemoteSnapshot = true;
    }

    this.targetPos.set(remote.x, remote.y, remote.z);
    this.targetYaw = remote.yaw;
    this.targetPitch = remote.pitch;
    this.remoteMoving = remote.isMoving;
    this.remoteSneaking = remote.isSneaking;
    this.remoteMining = remote.isMining;
    this.remoteArmor = remote.hasArmor;
    this.remoteHelmet = remote.hasHelmet;
  }

  public interpolateRemote(dt: number, nowMs: number): void {
    if (!this.hasRemoteSnapshot) return;

    const distSq = this.currentPos.distanceToSquared(this.targetPos);
    if (distSq > 324) {
      // Snap cleanly on long warps / respawn (> 18 blocks)
      this.currentPos.copy(this.targetPos);
      this.currentYaw = this.targetYaw;
      this.currentPitch = this.targetPitch;
    } else {
      const posAlpha = 1 - Math.exp(-15 * dt);
      const rotAlpha = 1 - Math.exp(-18 * dt);
      this.currentPos.lerp(this.targetPos, posAlpha);
      this.currentYaw += shortestAngleDiff(this.currentYaw, this.targetYaw) * rotAlpha;
      this.currentPitch += (this.targetPitch - this.currentPitch) * rotAlpha;
    }

    this.applyPose(
      this.currentPos,
      this.currentYaw,
      this.currentPitch,
      this.remoteMoving,
      this.remoteSneaking,
      this.remoteMining,
      this.remoteArmor,
      this.remoteHelmet,
      true,
      dt,
      nowMs
    );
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
    this.applyPose(
      pos,
      yaw,
      pitch,
      isMoving,
      isSneaking,
      isMining,
      hasArmor,
      hasHelmet,
      visible,
      0.016,
      performance.now()
    );
  }

  private applyPose(
    pos: THREE.Vector3,
    yaw: number,
    pitch: number,
    isMoving: boolean,
    isSneaking: boolean,
    isMining: boolean,
    hasArmor: boolean,
    hasHelmet: boolean,
    visible: boolean,
    dt: number,
    nowMs: number
  ): void {
    this.group.visible = visible;
    if (!visible) return;

    this.chestArmor.visible = hasArmor;
    this.helmetArmor.visible = hasHelmet;

    this.group.position.copy(pos);
    this.group.rotation.y = yaw + Math.PI;
    this.head.rotation.x = pitch;

    if (isMoving) {
      this.walkCycle += Math.min(0.25, dt * 7.2);
      const swing = Math.sin(this.walkCycle) * 0.6;
      this.leftArm.rotation.x = swing;
      this.rightArm.rotation.x = -swing;
      this.leftLeg.rotation.x = -swing;
      this.rightLeg.rotation.x = swing;
    } else {
      const relax = 1 - Math.exp(-14 * dt);
      this.leftArm.rotation.x *= 1 - relax;
      this.rightArm.rotation.x *= 1 - relax;
      this.leftLeg.rotation.x *= 1 - relax;
      this.rightLeg.rotation.x *= 1 - relax;
    }

    if (isMining) {
      this.rightArm.rotation.x = -Math.sin(nowMs * 0.02) * 0.8 - 0.5;
    }

    if (isSneaking) {
      this.group.position.y = pos.y - 0.2;
    }
  }

  public dispose(): void {
    this.scene.remove(this.group);
    const disposedGeoms = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposedGeoms.add(mesh.geometry);
      }
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      }
    });

    if (this.nametagTexture) {
      this.nametagTexture.dispose();
      this.nametagTexture = null;
    }
    this.nametagSprite = null;
  }
}
