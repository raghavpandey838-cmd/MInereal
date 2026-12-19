/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId, PlayerRole, RemotePlayerState } from './types';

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
  sprite.position.set(0, 2.38, 0);
  sprite.scale.set(2.1, 0.46, 1);
  return { sprite, texture };
}

function drawHealthBarCanvas(
  canvas: HTMLCanvasElement,
  health: number,
  maxHealth: number,
  isDead: boolean,
  isSpawnProtected: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const barW = 240;
  const barH = 32;
  const barX = (w - barW) * 0.5;
  const barY = 12;

  ctx.fillStyle = 'rgba(10, 15, 28, 0.84)';
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, barH, 8);
  ctx.fill();

  const ratio = isDead ? 0 : Math.max(0, Math.min(1, health / Math.max(1, maxHealth)));
  if (ratio > 0) {
    const innerPad = 4;
    const fillW = Math.max(6, (barW - innerPad * 2) * ratio);
    ctx.fillStyle = isSpawnProtected
      ? '#38bdf8'
      : ratio > 0.6
      ? '#10b981'
      : ratio > 0.3
      ? '#f59e0b'
      : '#ef4444';
    ctx.beginPath();
    ctx.roundRect(barX + innerPad, barY + innerPad, fillW, barH - innerPad * 2, 5);
    ctx.fill();
  }

  ctx.strokeStyle = isDead
    ? 'rgba(239, 68, 68, 0.9)'
    : isSpawnProtected
    ? 'rgba(56, 189, 248, 0.95)'
    : 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, barH, 8);
  ctx.stroke();

  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = isDead
    ? 'DEFEATED'
    : isSpawnProtected
    ? `SHIELD ${Math.ceil(health)}/${maxHealth}`
    : `${Math.ceil(health)}/${maxHealth} HP`;
  ctx.fillStyle = '#000000';
  ctx.fillText(text, w * 0.5 + 1.5, barY + barH * 0.5 + 1.5);
  ctx.fillStyle = isDead ? '#fca5a5' : isSpawnProtected ? '#bae6fd' : '#ffffff';
  ctx.fillText(text, w * 0.5, barY + barH * 0.5);
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const HELD_BLOCK_MAT = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.75 });
const HELD_WOOD_MAT = new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.85 });
const HELD_STONE_MAT = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.8 });
const HELD_IRON_MAT = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.65, roughness: 0.25 });
const HELD_DIAMOND_MAT = new THREE.MeshStandardMaterial({ color: 0x22d3ee, metalness: 0.45, roughness: 0.2 });
const HELD_TRIDENT_MAT = new THREE.MeshStandardMaterial({
  color: 0x38bdf8,
  emissive: 0x0284c7,
  emissiveIntensity: 0.9,
  metalness: 0.7,
});
const HELD_FIRE_MAT = new THREE.MeshStandardMaterial({
  color: 0xf97316,
  emissive: 0xea580c,
  emissiveIntensity: 1.3,
});
const HELD_SHIELD_MAT = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.65, roughness: 0.35 });

export interface PlayerModelOptions {
  nickname?: string;
  role?: PlayerRole;
  isRemote?: boolean;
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
  private heldItemGroup: THREE.Group;
  private currentHeldItemKey = '';
  private nametagSprite: THREE.Sprite | null = null;
  private nametagTexture: THREE.CanvasTexture | null = null;
  private healthBarSprite: THREE.Sprite | null = null;
  private healthBarCanvas: HTMLCanvasElement | null = null;
  private healthBarTexture: THREE.CanvasTexture | null = null;
  private flashMaterials: THREE.MeshStandardMaterial[] = [];
  private currentNickname = '';
  private currentRole: PlayerRole = 'player';
  public walkCycle: number = 0;

  // Remote interpolation & visual state
  private targetPos = new THREE.Vector3(0, 42, 0);
  public currentPos = new THREE.Vector3(0, 42, 0);
  private targetYaw = 0;
  private currentYaw = 0;
  private targetPitch = 0;
  private currentPitch = 0;
  private remoteMoving = false;
  private remoteSneaking = false;
  private remoteMining = false;
  private remoteSprinting = false;
  private remoteBlocking = false;
  private remoteOverdrive = false;
  private remoteSwimming = false;
  private remoteSitting = false;
  private remoteSleeping = false;
  private remoteArmor = false;
  private remoteHelmet = false;
  private remoteDead = false;
  private remoteSpawnProtected = false;
  private remoteHealth = 20;
  private lastDrawnHealthKey = '';
  private hasRemoteSnapshot = false;
  private hurtFlashTimer = 0;
  private attackSwingTimer = 0;
  private deathCollapseTimer = 0;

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
    this.flashMaterials = [skinMat, hairMat, shirtMat, pantsMat, bootMat, armorMat];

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

    this.body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.26), shirtMat);
    this.body.position.set(0, 0.86, 0);
    this.body.castShadow = true;

    this.chestArmor = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.62, 0.3), armorMat);
    this.chestArmor.position.set(0, 0.05, 0);
    this.chestArmor.visible = false;
    this.body.add(this.chestArmor);

    this.group.add(this.body);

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

    this.heldItemGroup = new THREE.Group();
    this.heldItemGroup.position.set(0.02, -0.34, 0.18);
    this.rightArm.add(this.heldItemGroup);
    this.group.add(this.rightArm);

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

    if (options?.isRemote) {
      this.initHealthBarSprite();
    }

    this.scene.add(this.group);
  }

  private setHeldItemMesh(itemId: string): void {
    const clean = (itemId || '').trim().toLowerCase();
    if (clean === this.currentHeldItemKey) return;
    this.currentHeldItemKey = clean;

    while (this.heldItemGroup.children.length > 0) {
      const child = this.heldItemGroup.children[0] as THREE.Mesh;
      this.heldItemGroup.remove(child);
      child.geometry?.dispose();
    }

    if (!clean) return;

    if (clean === 'shield') {
      const shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.08), HELD_SHIELD_MAT);
      shieldPlate.position.set(0.08, 0.05, 0.14);
      this.heldItemGroup.add(shieldPlate);
      return;
    }

    if (clean === 'bow') {
      const arc = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.62, 0.14), HELD_WOOD_MAT);
      arc.position.set(0, 0.05, 0.16);
      this.heldItemGroup.add(arc);
      return;
    }

    if (
      clean.includes('sword') ||
      clean.includes('pickaxe') ||
      clean.includes('axe') ||
      clean.includes('shovel') ||
      clean.includes('hoe') ||
      clean === 'lightning_trident' ||
      clean === 'fire_staff' ||
      clean === 'grappling_hook'
    ) {
      const mat =
        clean === 'lightning_trident'
          ? HELD_TRIDENT_MAT
          : clean === 'fire_staff'
          ? HELD_FIRE_MAT
          : clean.includes('diamond')
          ? HELD_DIAMOND_MAT
          : clean.includes('iron') || clean === 'grappling_hook'
          ? HELD_IRON_MAT
          : clean.includes('stone')
          ? HELD_STONE_MAT
          : HELD_WOOD_MAT;

      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.06), HELD_WOOD_MAT);
      handle.rotation.x = Math.PI * 0.28;
      handle.position.set(0, 0.02, 0.12);
      this.heldItemGroup.add(handle);

      const headGeom =
        clean.includes('pickaxe') || clean === 'lightning_trident' || clean.includes('hoe')
          ? new THREE.BoxGeometry(clean.includes('hoe') ? 0.22 : 0.32, 0.08, 0.08)
          : new THREE.BoxGeometry(0.1, 0.48, 0.08);
      const blade = new THREE.Mesh(headGeom, mat);
      blade.rotation.x = Math.PI * 0.28;
      blade.position.set(clean.includes('hoe') ? 0.07 : 0, 0.14, 0.28);
      this.heldItemGroup.add(blade);
      return;
    }

    const blockMat =
      clean === 'nether_star' || clean === 'glowstone'
        ? HELD_FIRE_MAT
        : clean.includes('diamond')
        ? HELD_DIAMOND_MAT
        : clean.includes('iron')
        ? HELD_IRON_MAT
        : clean.includes('wood') || clean.includes('plank')
        ? HELD_WOOD_MAT
        : HELD_BLOCK_MAT;
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), blockMat);
    cube.position.set(0, 0, 0.1);
    this.heldItemGroup.add(cube);
  }

  private initHealthBarSprite(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 280;
    canvas.height = 56;
    drawHealthBarCanvas(canvas, 20, 20, false, false);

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
    sprite.position.set(0, 2.04, 0);
    sprite.scale.set(1.42, 0.28, 1);
    this.healthBarCanvas = canvas;
    this.healthBarTexture = texture;
    this.healthBarSprite = sprite;
    this.lastDrawnHealthKey = '20|0|0';
    this.group.add(sprite);
  }

  public updateHealthBar(health: number, isDead: boolean, isSpawnProtected: boolean): void {
    const effectiveProtected = this.currentRole === 'admin' ? false : isSpawnProtected;
    this.remoteHealth = health;
    this.remoteDead = isDead;
    this.remoteSpawnProtected = effectiveProtected;

    if (!this.healthBarCanvas || !this.healthBarTexture) return;
    const key = `${Math.round(health * 10)}|${isDead ? 1 : 0}|${effectiveProtected ? 1 : 0}`;
    if (key === this.lastDrawnHealthKey) return;
    this.lastDrawnHealthKey = key;

    drawHealthBarCanvas(this.healthBarCanvas, health, 20, isDead, effectiveProtected);
    this.healthBarTexture.needsUpdate = true;
  }

  public triggerHurtFlash(): void {
    this.hurtFlashTimer = 0.28;
  }

  public triggerAttackSwing(): void {
    this.attackSwingTimer = 0.24;
  }

  public triggerDeath(): void {
    this.remoteDead = true;
    this.deathCollapseTimer = 0.85;
    this.hurtFlashTimer = 0.35;
    this.updateHealthBar(0, true, false);
  }

  public triggerRespawn(
    x: number,
    y: number,
    z: number,
    health: number = 20,
    isSpawnProtected?: boolean
  ): void {
    this.remoteDead = false;
    this.deathCollapseTimer = 0;
    this.hurtFlashTimer = 0;
    this.group.rotation.z = 0;
    this.currentPos.set(x, y, z);
    this.targetPos.set(x, y, z);
    const effectiveProtected =
      this.currentRole === 'admin' ? false : isSpawnProtected ?? false;
    this.updateHealthBar(health, false, effectiveProtected);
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

    const wasDead = this.remoteDead;
    if (!wasDead && remote.isDead) {
      this.deathCollapseTimer = 0.85;
    } else if (wasDead && !remote.isDead) {
      this.deathCollapseTimer = 0;
      this.group.rotation.z = 0;
    }

    this.targetPos.set(remote.x, remote.y, remote.z);
    this.targetYaw = remote.yaw;
    this.targetPitch = remote.pitch;
    this.remoteMoving = remote.isMoving;
    this.remoteSneaking = remote.isSneaking;
    this.remoteMining = remote.isMining;
    this.remoteSprinting = Boolean(remote.isSprinting || remote.isDashing);
    this.remoteBlocking = Boolean(remote.isBlocking);
    this.remoteOverdrive = Boolean(remote.isOverdrive);
    this.remoteSwimming = Boolean(remote.isSwimming);
    this.remoteSitting = Boolean(remote.isSitting);
    this.remoteSleeping = Boolean(remote.isSleeping);
    this.remoteArmor = remote.hasArmor;
    this.remoteHelmet = remote.hasHelmet;
    this.setHeldItemMesh(remote.heldItem);

    const effectiveProtected = remote.role === 'admin' ? false : remote.isSpawnProtected;
    this.updateHealthBar(remote.health, remote.isDead, effectiveProtected);
  }

  public interpolateRemote(dt: number, nowMs: number): void {
    if (!this.hasRemoteSnapshot) return;

    if (this.hurtFlashTimer > 0) {
      this.hurtFlashTimer = Math.max(0, this.hurtFlashTimer - dt);
    }
    if (this.attackSwingTimer > 0) {
      this.attackSwingTimer = Math.max(0, this.attackSwingTimer - dt);
    }

    if (this.hurtFlashTimer > 0) {
      const intensity = Math.min(0.85, this.hurtFlashTimer * 3.0);
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0xef4444);
        mat.emissiveIntensity = intensity;
      }
    } else if (this.remoteOverdrive && !this.remoteDead) {
      const pulse = 0.25 + Math.sin(nowMs * 0.015) * 0.12;
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0xfbbf24);
        mat.emissiveIntensity = pulse;
      }
    } else if (this.remoteSpawnProtected && this.currentRole !== 'admin' && !this.remoteDead) {
      const pulse = 0.14 + Math.sin(nowMs * 0.012) * 0.1;
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0x38bdf8);
        mat.emissiveIntensity = pulse;
      }
    } else {
      for (const mat of this.flashMaterials) {
        if (mat.emissiveIntensity !== 0) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      }
    }

    if (this.remoteDead) {
      if (this.deathCollapseTimer > 0) {
        this.deathCollapseTimer = Math.max(0, this.deathCollapseTimer - dt);
        this.group.visible = true;
        this.group.position.set(this.currentPos.x, this.currentPos.y - 0.18, this.currentPos.z);
        this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, Math.PI * 0.45, Math.min(1, dt * 12));
      } else {
        this.group.visible = false;
      }
      return;
    }
    this.group.rotation.z = 0;

    const distSq = this.currentPos.distanceToSquared(this.targetPos);
    if (distSq > 324) {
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
      this.remoteMining || this.attackSwingTimer > 0,
      this.remoteArmor,
      this.remoteHelmet,
      true,
      dt,
      nowMs,
      this.remoteSprinting,
      this.remoteBlocking,
      this.remoteSwimming,
      this.remoteSitting,
      this.remoteSleeping
    );
  }

  public update(
    pos: THREE.Vector3,
    yaw: number,
    pitch: number,
    isMoving: boolean,
    isSneaking: boolean,
    isMining: boolean,
    heldItem: ItemId | null,
    hasArmor: boolean,
    hasHelmet: boolean,
    visible: boolean,
    isBlocking = false,
    isSprinting = false,
    isSwimming = false,
    isSitting = false,
    isSleeping = false
  ) {
    this.setHeldItemMesh(heldItem || '');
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
      performance.now(),
      isSprinting,
      isBlocking,
      isSwimming,
      isSitting,
      isSleeping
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
    nowMs: number,
    isSprinting = false,
    isBlocking = false,
    isSwimming = false,
    isSitting = false,
    isSleeping = false
  ): void {
    this.group.visible = visible;
    if (!visible) return;

    this.chestArmor.visible = hasArmor;
    this.helmetArmor.visible = hasHelmet;

    this.group.position.copy(pos);
    this.group.rotation.y = yaw + Math.PI;
    this.head.rotation.x = isSleeping ? 0 : pitch;
    this.group.rotation.x = isSleeping
      ? -Math.PI * 0.5
      : isSwimming
      ? 0.55
      : isSprinting && isMoving
      ? 0.12
      : 0;

    if (isSleeping) {
      this.group.position.y = pos.y + 0.34;
      this.leftArm.rotation.x = 0;
      this.rightArm.rotation.x = 0;
      this.leftLeg.rotation.x = 0;
      this.rightLeg.rotation.x = 0;
      return;
    }

    if (isSitting) {
      this.group.position.y = pos.y - 0.36;
      this.leftLeg.rotation.x = -Math.PI * 0.44;
      this.rightLeg.rotation.x = -Math.PI * 0.44;
      this.leftArm.rotation.x = -0.22;
      this.rightArm.rotation.x = isMining ? -Math.sin(nowMs * 0.024) * 0.9 - 0.55 : -0.22;
      return;
    }

    if (isMoving) {
      const rate = isSprinting ? 11.5 : 7.2;
      this.walkCycle += Math.min(0.35, dt * rate);
      const swing = Math.sin(this.walkCycle) * (isSprinting ? 0.85 : 0.6);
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

    if (isBlocking) {
      this.rightArm.rotation.x = -0.95;
      this.rightArm.rotation.y = 0.42;
    } else {
      this.rightArm.rotation.y = 0;
    }

    if (isMining) {
      this.rightArm.rotation.x = -Math.sin(nowMs * 0.024) * 0.9 - 0.55;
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

    if (this.healthBarTexture) {
      this.healthBarTexture.dispose();
      this.healthBarTexture = null;
    }
    this.healthBarSprite = null;
    this.healthBarCanvas = null;
  }
}
