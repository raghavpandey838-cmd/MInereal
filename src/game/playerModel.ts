/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import {
  createDefaultCustomization,
  type EmoteId,
  type EyeStyleId,
  type FaceStyleId,
  getCustomizationSignature,
  type IdleStyleId,
  type ModelPresetId,
  parseCustomizationJson,
  type PlayerCustomizationProfile,
} from './customization';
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

function shadeHex(hex: string, factor: number): string {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#888888';
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(1, 3), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(3, 5), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(5, 7), 16) * factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

// Bounded texture caches shared safely across live players & preview models
const MAX_CACHE_ENTRIES = 96;
const FABRIC_TEX_CACHE = new Map<string, THREE.CanvasTexture>();
const FACE_TEX_CACHE = new Map<string, THREE.CanvasTexture>();

function getCachedFabricTexture(hex: string, pattern: 'skin' | 'cloth' | 'armor' = 'cloth'): THREE.CanvasTexture {
  const key = `${pattern}:${hex}`;
  const existing = FABRIC_TEX_CACHE.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, 16, 16);
    const light = shadeHex(hex, pattern === 'armor' ? 1.24 : 1.09);
    const dark = shadeHex(hex, pattern === 'armor' ? 0.78 : 0.89);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const hash = (x * 37 + y * 17 + hex.charCodeAt(1) * 7) & 15;
        if (pattern === 'skin') {
          if (hash === 0 || hash === 11) {
            ctx.fillStyle = dark;
            ctx.fillRect(x, y, 1, 1);
          } else if (hash === 6) {
            ctx.fillStyle = light;
            ctx.fillRect(x, y, 1, 1);
          }
        } else if (pattern === 'armor') {
          if (x === 0 || y === 0 || x === 15 || y === 15) {
            ctx.fillStyle = dark;
            ctx.fillRect(x, y, 1, 1);
          } else if (x + y < 8 || hash === 3) {
            ctx.fillStyle = light;
            ctx.fillRect(x, y, 1, 1);
          }
        } else {
          if ((x + y) % 4 === 0) {
            ctx.fillStyle = dark;
            ctx.fillRect(x, y, 1, 1);
          } else if (hash === 5) {
            ctx.fillStyle = light;
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  if (FABRIC_TEX_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = FABRIC_TEX_CACHE.keys().next().value;
    if (oldestKey) {
      FABRIC_TEX_CACHE.get(oldestKey)?.dispose();
      FABRIC_TEX_CACHE.delete(oldestKey);
    }
  }
  FABRIC_TEX_CACHE.set(key, tex);
  return tex;
}

function getCachedFaceTexture(
  skinHex: string,
  faceId: FaceStyleId,
  eyeStyle: EyeStyleId,
  eyeHex: string,
  hairHex: string
): THREE.CanvasTexture {
  const key = `${skinHex}|${faceId}|${eyeStyle}|${eyeHex}|${hairHex}`;
  const existing = FACE_TEX_CACHE.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Base skin with subtle pixel grain
    ctx.fillStyle = skinHex;
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = shadeHex(skinHex, 0.92);
    ctx.fillRect(0, 56, 64, 8); // chin shadow
    ctx.fillStyle = shadeHex(skinHex, 1.07);
    ctx.fillRect(10, 12, 44, 10); // forehead highlight

    // Hair bangs shadow
    ctx.fillStyle = shadeHex(hairHex, 0.85);
    ctx.fillRect(0, 0, 64, 8);

    // Eyebrows
    ctx.fillStyle = shadeHex(hairHex, 0.9);
    if (faceId === 'determined' || faceId === 'fierce') {
      ctx.fillRect(11, 21, 14, 3);
      ctx.fillRect(19, 23, 6, 3);
      ctx.fillRect(39, 21, 14, 3);
      ctx.fillRect(39, 23, 6, 3);
    } else if (faceId === 'cheerful' || faceId === 'starlit') {
      ctx.fillRect(11, 20, 14, 3);
      ctx.fillRect(39, 20, 14, 3);
    } else {
      ctx.fillRect(12, 22, 13, 3);
      ctx.fillRect(39, 22, 13, 3);
    }

    // Eyes
    const eyeH = eyeStyle === 'wide' ? 12 : eyeStyle === 'sharp' ? 6 : 9;
    const eyeY = eyeStyle === 'wide' ? 26 : eyeStyle === 'sharp' ? 29 : 27;

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(11, eyeY, 15, eyeH);
    ctx.fillRect(38, eyeY, 15, eyeH);

    // Irises
    ctx.fillStyle = eyeStyle === 'glowing' ? shadeHex(eyeHex, 1.35) : eyeHex;
    ctx.fillRect(15, eyeY, 9, eyeH);
    ctx.fillRect(40, eyeY, 9, eyeH);

    // Pupil core & specular highlight
    if (eyeStyle !== 'glowing') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(17, eyeY + 2, 5, Math.max(3, eyeH - 4));
      ctx.fillRect(42, eyeY + 2, 5, Math.max(3, eyeH - 4));
    }
    if (eyeStyle === 'bright' || eyeStyle === 'wide' || eyeStyle === 'glowing' || faceId === 'starlit') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(16, eyeY + 1, 3, 3);
      ctx.fillRect(41, eyeY + 1, 3, 3);
    }

    // Cheek accents
    if (faceId === 'cheerful' || faceId === 'friendly') {
      ctx.fillStyle = 'rgba(244, 114, 182, 0.25)';
      ctx.fillRect(8, 39, 8, 5);
      ctx.fillRect(48, 39, 8, 5);
    } else if (faceId === 'starlit') {
      ctx.fillStyle = '#fde047';
      ctx.fillRect(9, 39, 4, 4);
      ctx.fillRect(51, 39, 4, 4);
    } else if (faceId === 'fierce') {
      ctx.fillStyle = shadeHex(skinHex, 0.72);
      ctx.fillRect(8, 37, 10, 3);
      ctx.fillRect(46, 37, 10, 3);
    }

    // Subtle nose
    ctx.fillStyle = shadeHex(skinHex, 0.82);
    ctx.fillRect(29, 38, 6, 5);

    // Mouth expression
    ctx.fillStyle = shadeHex(skinHex, 0.52);
    if (faceId === 'cheerful') {
      ctx.fillRect(22, 48, 20, 4);
      ctx.fillRect(20, 46, 3, 3);
      ctx.fillRect(41, 46, 3, 3);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(25, 48, 14, 2);
    } else if (faceId === 'friendly') {
      ctx.fillRect(24, 49, 16, 3);
      ctx.fillRect(22, 47, 3, 3);
      ctx.fillRect(39, 47, 3, 3);
    } else if (faceId === 'fierce') {
      ctx.fillRect(23, 49, 18, 4);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(25, 50, 4, 2);
      ctx.fillRect(35, 50, 4, 2);
    } else if (faceId === 'determined') {
      ctx.fillRect(24, 50, 16, 3);
    } else if (faceId === 'starlit') {
      ctx.fillRect(26, 48, 12, 4);
      ctx.fillStyle = '#fda4af';
      ctx.fillRect(28, 50, 8, 2);
    } else {
      ctx.fillRect(26, 50, 12, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  if (FACE_TEX_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = FACE_TEX_CACHE.keys().next().value;
    if (oldestKey) {
      FACE_TEX_CACHE.get(oldestKey)?.dispose();
      FACE_TEX_CACHE.delete(oldestKey);
    }
  }
  FACE_TEX_CACHE.set(key, tex);
  return tex;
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

interface ModelPresetMetrics {
  headScale: number;
  bodyScaleX: number;
  bodyScaleY: number;
  bodyScaleZ: number;
  armScaleX: number;
  armScaleY: number;
  legScaleX: number;
  legScaleY: number;
  globalScale: number;
}

const PRESET_METRICS: Record<ModelPresetId, ModelPresetMetrics> = {
  classic: {
    headScale: 1.0,
    bodyScaleX: 1.0,
    bodyScaleY: 1.0,
    bodyScaleZ: 1.0,
    armScaleX: 1.0,
    armScaleY: 1.0,
    legScaleX: 1.0,
    legScaleY: 1.0,
    globalScale: 1.0,
  },
  athletic: {
    headScale: 0.96,
    bodyScaleX: 1.06,
    bodyScaleY: 1.05,
    bodyScaleZ: 1.0,
    armScaleX: 1.04,
    armScaleY: 1.05,
    legScaleX: 1.0,
    legScaleY: 1.06,
    globalScale: 1.02,
  },
  compact: {
    headScale: 1.12,
    bodyScaleX: 0.94,
    bodyScaleY: 0.88,
    bodyScaleZ: 1.02,
    armScaleX: 0.92,
    armScaleY: 0.88,
    legScaleX: 0.94,
    legScaleY: 0.86,
    globalScale: 0.93,
  },
  mystic: {
    headScale: 1.02,
    bodyScaleX: 0.9,
    bodyScaleY: 1.04,
    bodyScaleZ: 0.92,
    armScaleX: 0.88,
    armScaleY: 1.06,
    legScaleX: 0.9,
    legScaleY: 1.04,
    globalScale: 1.0,
  },
};

export interface PlayerModelOptions {
  nickname?: string;
  role?: PlayerRole;
  isRemote?: boolean;
  customization?: PlayerCustomizationProfile;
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

  // Base materials updated by customization
  private skinMat: THREE.MeshStandardMaterial;
  private faceMat: THREE.MeshStandardMaterial;
  private hairMat: THREE.MeshStandardMaterial;
  private shirtMat: THREE.MeshStandardMaterial;
  private pantsMat: THREE.MeshStandardMaterial;
  private bootMat: THREE.MeshStandardMaterial;
  private armorMat: THREE.MeshStandardMaterial;
  private flashMaterials: THREE.MeshStandardMaterial[] = [];

  // Dynamic customization layer groups (disposed cleanly on rebuild)
  private headDecorGroup: THREE.Group;
  private bodyDecorGroup: THREE.Group;
  private leftArmDecorGroup: THREE.Group;
  private rightArmDecorGroup: THREE.Group;
  private leftLegDecorGroup: THREE.Group;
  private rightLegDecorGroup: THREE.Group;
  private fxGroup: THREE.Group;
  private dynamicGeometries: THREE.BufferGeometry[] = [];
  private dynamicMaterials: THREE.Material[] = [];

  // Animated accessory references
  private capePivot: THREE.Group | null = null;
  private wingLeftPivot: THREE.Group | null = null;
  private wingRightPivot: THREE.Group | null = null;
  private companionPivot: THREE.Group | null = null;
  private auraPivot: THREE.Group | null = null;
  private trailPivots: THREE.Mesh[] = [];
  private auraMotes: { mesh: THREE.Mesh; angle: number; radius: number; height: number; speed: number }[] = [];

  private currentCustomization: PlayerCustomizationProfile;
  private appliedCustomizationSig = '';
  private appliedRawAppearanceJson = '';
  private lastRemoteAppearanceSeq = -1;
  private currentIdleStyle: IdleStyleId = 'standard';

  // Emote state
  private activeEmote: EmoteId | '' = '';
  private emoteTimer = 0;
  private emoteDuration = 0;
  private emoteElapsed = 0;
  private lastRemoteEmoteSeq = 0;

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

    const defaultRole: PlayerRole = options?.role || 'player';
    this.currentRole = defaultRole;
    this.currentCustomization = options?.customization
      ? options.customization
      : createDefaultCustomization(options?.nickname || 'Explorer', defaultRole);

    const shirtColor = defaultRole === 'admin' ? 0xd97706 : options?.isRemote ? 0x059669 : 0x0891b2;
    this.skinMat = new THREE.MeshStandardMaterial({ color: 0xc88f68, roughness: 0.78 });
    this.faceMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.76 });
    this.hairMat = new THREE.MeshStandardMaterial({ color: 0x3b2414, roughness: 0.88 });
    this.shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.82 });
    this.pantsMat = new THREE.MeshStandardMaterial({ color: 0x223388, roughness: 0.85 });
    this.bootMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });
    this.armorMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      metalness: 0.78,
      roughness: 0.22,
    });
    this.flashMaterials = [
      this.skinMat,
      this.faceMat,
      this.hairMat,
      this.shirtMat,
      this.pantsMat,
      this.bootMat,
      this.armorMat,
    ];

    // Head uses faceMat on +Z front side and skinMat on remaining 5 faces
    this.head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), [
      this.skinMat,
      this.skinMat,
      this.skinMat,
      this.skinMat,
      this.faceMat,
      this.skinMat,
    ]);
    this.head.position.set(0, 1.48, 0);
    this.head.castShadow = true;

    this.headDecorGroup = new THREE.Group();
    this.head.add(this.headDecorGroup);

    this.helmetArmor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.56), this.armorMat);
    this.helmetArmor.position.set(0, 0.11, 0);
    this.helmetArmor.visible = false;
    this.head.add(this.helmetArmor);

    this.group.add(this.head);

    this.body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.26), this.shirtMat);
    this.body.position.set(0, 0.86, 0);
    this.body.castShadow = true;

    this.bodyDecorGroup = new THREE.Group();
    this.body.add(this.bodyDecorGroup);

    this.chestArmor = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.64, 0.32), this.armorMat);
    this.chestArmor.position.set(0, 0.05, 0);
    this.chestArmor.visible = false;
    this.body.add(this.chestArmor);

    this.group.add(this.body);

    this.leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), this.skinMat);
    this.leftArm.position.set(-0.36, 0.86, 0);
    this.leftArm.castShadow = true;
    this.leftArmDecorGroup = new THREE.Group();
    this.leftArm.add(this.leftArmDecorGroup);
    this.group.add(this.leftArm);

    this.rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), this.skinMat);
    this.rightArm.position.set(0.36, 0.86, 0);
    this.rightArm.castShadow = true;
    this.rightArmDecorGroup = new THREE.Group();
    this.rightArm.add(this.rightArmDecorGroup);

    this.heldItemGroup = new THREE.Group();
    this.heldItemGroup.position.set(0.02, -0.34, 0.18);
    this.rightArm.add(this.heldItemGroup);
    this.group.add(this.rightArm);

    this.leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.24), this.pantsMat);
    this.leftLeg.position.set(-0.13, 0.38, 0);
    this.leftLeg.castShadow = true;
    this.leftLegDecorGroup = new THREE.Group();
    this.leftLeg.add(this.leftLegDecorGroup);
    this.group.add(this.leftLeg);

    this.rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 0.24), this.pantsMat);
    this.rightLeg.position.set(0.13, 0.38, 0);
    this.rightLeg.castShadow = true;
    this.rightLegDecorGroup = new THREE.Group();
    this.rightLeg.add(this.rightLegDecorGroup);
    this.group.add(this.rightLeg);

    this.fxGroup = new THREE.Group();
    this.group.add(this.fxGroup);

    this.applyCustomization(this.currentCustomization);

    if (options?.nickname) {
      this.setNickname(options.nickname, defaultRole);
    }

    if (options?.isRemote) {
      this.initHealthBarSprite();
    }

    this.scene.add(this.group);
  }

  private trackGeom<T extends THREE.BufferGeometry>(geom: T): T {
    this.dynamicGeometries.push(geom);
    return geom;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.dynamicMaterials.push(mat);
    return mat;
  }

  private makeStdMat(
    hex: string,
    opts?: {
      pattern?: 'skin' | 'cloth' | 'armor';
      roughness?: number;
      metalness?: number;
      emissive?: string;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      doubleSide?: boolean;
    }
  ): THREE.MeshStandardMaterial {
    const tex = opts?.pattern ? getCachedFabricTexture(hex, opts.pattern) : undefined;
    return this.trackMat(
      new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : hex,
        map: tex,
        roughness: opts?.roughness ?? 0.8,
        metalness: opts?.metalness ?? 0.05,
        emissive: opts?.emissive ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
        emissiveIntensity: opts?.emissiveIntensity ?? 0,
        transparent: Boolean(opts?.transparent),
        opacity: opts?.opacity ?? 1,
        side: opts?.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      })
    );
  }

  private addBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.trackGeom(new THREE.BoxGeometry(w, h, d)), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private clearCustomizationMeshes(): void {
    const groups = [
      this.headDecorGroup,
      this.bodyDecorGroup,
      this.leftArmDecorGroup,
      this.rightArmDecorGroup,
      this.leftLegDecorGroup,
      this.rightLegDecorGroup,
      this.fxGroup,
    ];
    for (const g of groups) {
      while (g.children.length > 0) {
        g.remove(g.children[0]);
      }
    }
    for (const geom of this.dynamicGeometries) geom.dispose();
    for (const mat of this.dynamicMaterials) mat.dispose();
    this.dynamicGeometries = [];
    this.dynamicMaterials = [];
    this.capePivot = null;
    this.wingLeftPivot = null;
    this.wingRightPivot = null;
    this.companionPivot = null;
    this.auraPivot = null;
    this.trailPivots = [];
    this.auraMotes = [];
  }

  public applyCustomization(profile: PlayerCustomizationProfile): void {
    const sig = getCustomizationSignature(profile);
    if (sig === this.appliedCustomizationSig) return;
    this.appliedCustomizationSig = sig;
    this.currentCustomization = profile;
    this.currentIdleStyle = profile.idleStyle;

    // 1. Update base textures & colors
    this.skinMat.map = getCachedFabricTexture(profile.colors.skinTone, 'skin');
    this.skinMat.color.setHex(0xffffff);
    this.skinMat.needsUpdate = true;

    this.faceMat.map = getCachedFaceTexture(
      profile.colors.skinTone,
      profile.faceId,
      profile.eyeStyle,
      profile.colors.eyeColor,
      profile.colors.hairColor
    );
    this.faceMat.emissive.set(profile.eyeStyle === 'glowing' ? profile.colors.eyeColor : '#000000');
    this.faceMat.emissiveIntensity = profile.eyeStyle === 'glowing' ? 0.25 : 0;
    this.faceMat.needsUpdate = true;

    this.hairMat.map = getCachedFabricTexture(profile.colors.hairColor, 'cloth');
    this.hairMat.color.setHex(0xffffff);
    this.hairMat.needsUpdate = true;

    this.shirtMat.map = getCachedFabricTexture(profile.colors.primaryColor, 'cloth');
    this.shirtMat.color.setHex(0xffffff);
    this.shirtMat.needsUpdate = true;

    this.pantsMat.map = getCachedFabricTexture(profile.colors.secondaryColor, 'cloth');
    this.pantsMat.color.setHex(0xffffff);
    this.pantsMat.needsUpdate = true;

    this.bootMat.map = getCachedFabricTexture(shadeHex(profile.colors.secondaryColor, 0.72), 'cloth');
    this.bootMat.color.setHex(0xffffff);
    this.bootMat.needsUpdate = true;

    // 2. Apply model preset proportions (cosmetic only)
    const m = PRESET_METRICS[profile.modelPreset] || PRESET_METRICS.classic;
    this.head.scale.set(m.headScale, m.headScale, m.headScale);
    this.body.scale.set(m.bodyScaleX, m.bodyScaleY, m.bodyScaleZ);
    this.leftArm.scale.set(m.armScaleX, m.armScaleY, m.armScaleX);
    this.rightArm.scale.set(m.armScaleX, m.armScaleY, m.armScaleX);
    this.leftLeg.scale.set(m.legScaleX, m.legScaleY, m.legScaleX);
    this.rightLeg.scale.set(m.legScaleX, m.legScaleY, m.legScaleX);

    const legTop = 0.75 * m.legScaleY;
    const bodyCenterY = legTop + 0.375 * m.bodyScaleY;
    const headCenterY = legTop + 0.75 * m.bodyScaleY + 0.25 * m.headScale;
    const armX = 0.25 * m.bodyScaleX + 0.11 * m.armScaleX;
    this.leftLeg.position.set(-0.13 * m.bodyScaleX, legTop * 0.5, 0);
    this.rightLeg.position.set(0.13 * m.bodyScaleX, legTop * 0.5, 0);
    this.body.position.set(0, bodyCenterY, 0);
    this.leftArm.position.set(-armX, bodyCenterY, 0);
    this.rightArm.position.set(armX, bodyCenterY, 0);
    this.head.position.set(0, headCenterY, 0);

    if (this.nametagSprite) {
      this.nametagSprite.position.y = headCenterY + 0.25 * m.headScale + 0.65;
    }
    if (this.healthBarSprite) {
      this.healthBarSprite.position.y = headCenterY + 0.25 * m.headScale + 0.31;
    }

    // 3. Rebuild modular 3D clothing, hair, accessories & FX
    this.clearCustomizationMeshes();

    const primaryMat = this.makeStdMat(profile.colors.primaryColor, { pattern: 'cloth' });
    const secondaryMat = this.makeStdMat(profile.colors.secondaryColor, { pattern: 'cloth' });
    const accentMat = this.makeStdMat(profile.colors.accentColor, { pattern: 'armor', metalness: 0.35, roughness: 0.4 });
    const darkMat = this.makeStdMat('#1e293b', { pattern: 'cloth', roughness: 0.9 });
    const leatherMat = this.makeStdMat('#6d3f1d', { pattern: 'cloth', roughness: 0.85 });
    const metalMat = this.makeStdMat('#cbd5e1', { pattern: 'armor', metalness: 0.75, roughness: 0.25 });
    const goldMat = this.makeStdMat('#fbbf24', { pattern: 'armor', metalness: 0.8, roughness: 0.22, emissive: '#92400e', emissiveIntensity: 0.15 });
    const hairMat = this.makeStdMat(profile.colors.hairColor, { pattern: 'cloth', roughness: 0.88 });

    // Skin base sleeve/pant tone if player chooses "none"
    if (profile.outfit.top === 'none') {
      this.shirtMat.map = getCachedFabricTexture(profile.colors.skinTone, 'skin');
      this.shirtMat.needsUpdate = true;
    }
    if (profile.outfit.bottom === 'none') {
      this.pantsMat.map = getCachedFabricTexture(profile.colors.skinTone, 'skin');
      this.pantsMat.needsUpdate = true;
    }

    // Hair styles (8 real 3D meshes)
    const hStyle = profile.hairStyle;
    const hideTallHair = profile.outfit.headwear === 'iron_helm' || profile.outfit.headwear === 'hood';
    if (hStyle !== 'bald' && !hideTallHair) {
      this.addBox(this.headDecorGroup, 0.53, 0.13, 0.53, hairMat, 0, 0.22, 0);
      this.addBox(this.headDecorGroup, 0.53, 0.26, 0.08, hairMat, 0, 0.07, -0.23);
      if (hStyle === 'spiky_crest') {
        this.addBox(this.headDecorGroup, 0.12, 0.14, 0.12, hairMat, 0, 0.33, 0.06, -0.25);
        this.addBox(this.headDecorGroup, 0.11, 0.12, 0.11, hairMat, -0.14, 0.31, 0.02, -0.2, 0, 0.25);
        this.addBox(this.headDecorGroup, 0.11, 0.12, 0.11, hairMat, 0.14, 0.31, 0.02, -0.2, 0, -0.25);
        this.addBox(this.headDecorGroup, 0.1, 0.11, 0.1, hairMat, 0, 0.3, -0.12, -0.4);
      } else if (hStyle === 'side_sweep') {
        this.addBox(this.headDecorGroup, 0.36, 0.1, 0.12, hairMat, 0.09, 0.17, 0.23, 0, 0, -0.18);
        this.addBox(this.headDecorGroup, 0.09, 0.24, 0.32, hairMat, 0.24, 0.08, 0.05);
      } else if (hStyle === 'long_flow') {
        this.addBox(this.headDecorGroup, 0.5, 0.48, 0.1, hairMat, 0, -0.16, -0.24);
        this.addBox(this.headDecorGroup, 0.08, 0.36, 0.24, hairMat, -0.24, -0.04, -0.08);
        this.addBox(this.headDecorGroup, 0.08, 0.36, 0.24, hairMat, 0.24, -0.04, -0.08);
      } else if (hStyle === 'ponytail') {
        this.addBox(this.headDecorGroup, 0.14, 0.1, 0.1, accentMat, 0, 0.08, -0.3);
        this.addBox(this.headDecorGroup, 0.16, 0.36, 0.12, hairMat, 0, -0.08, -0.34, 0.2);
      } else if (hStyle === 'twin_braids') {
        this.addBox(this.headDecorGroup, 0.11, 0.38, 0.11, hairMat, -0.26, -0.08, -0.05, 0, 0, 0.08);
        this.addBox(this.headDecorGroup, 0.11, 0.38, 0.11, hairMat, 0.26, -0.08, -0.05, 0, 0, -0.08);
        this.addBox(this.headDecorGroup, 0.12, 0.06, 0.12, accentMat, -0.27, -0.2, -0.05);
        this.addBox(this.headDecorGroup, 0.12, 0.06, 0.12, accentMat, 0.27, -0.2, -0.05);
      } else if (hStyle === 'curly_cloud') {
        this.addBox(this.headDecorGroup, 0.58, 0.18, 0.56, hairMat, 0, 0.24, -0.01);
        this.addBox(this.headDecorGroup, 0.14, 0.2, 0.42, hairMat, -0.26, 0.12, -0.02);
        this.addBox(this.headDecorGroup, 0.14, 0.2, 0.42, hairMat, 0.26, 0.12, -0.02);
      } else {
        // short_crop sideburns
        this.addBox(this.headDecorGroup, 0.07, 0.16, 0.22, hairMat, -0.24, 0.09, 0.06);
        this.addBox(this.headDecorGroup, 0.07, 0.16, 0.22, hairMat, 0.24, 0.09, 0.06);
      }
    }

    // Tops (independent chest & sleeve layers)
    const top = profile.outfit.top;
    if (top === 'tunic' || top === 'tshirt') {
      this.addBox(this.leftArmDecorGroup, 0.245, 0.26, 0.245, primaryMat, 0, 0.24, 0);
      this.addBox(this.rightArmDecorGroup, 0.245, 0.26, 0.245, primaryMat, 0, 0.24, 0);
      if (top === 'tunic') {
        this.addBox(this.bodyDecorGroup, 0.525, 0.18, 0.285, accentMat, 0, -0.34, 0);
        this.addBox(this.bodyDecorGroup, 0.18, 0.08, 0.285, accentMat, 0, 0.34, 0);
      }
    } else if (top === 'jacket') {
      this.addBox(this.leftArmDecorGroup, 0.245, 0.56, 0.245, primaryMat, 0, 0.1, 0);
      this.addBox(this.rightArmDecorGroup, 0.245, 0.56, 0.245, primaryMat, 0, 0.1, 0);
      this.addBox(this.bodyDecorGroup, 0.12, 0.72, 0.29, accentMat, -0.17, 0, 0.01);
      this.addBox(this.bodyDecorGroup, 0.12, 0.72, 0.29, accentMat, 0.17, 0, 0.01);
      this.addBox(this.bodyDecorGroup, 0.16, 0.12, 0.29, darkMat, 0, 0.3, 0);
    } else if (top === 'long_coat') {
      this.addBox(this.leftArmDecorGroup, 0.25, 0.58, 0.25, primaryMat, 0, 0.08, 0);
      this.addBox(this.rightArmDecorGroup, 0.25, 0.58, 0.25, primaryMat, 0, 0.08, 0);
      this.addBox(this.bodyDecorGroup, 0.54, 0.32, 0.3, primaryMat, 0, -0.44, -0.02);
      this.addBox(this.bodyDecorGroup, 0.08, 0.76, 0.3, accentMat, 0, -0.02, 0.01);
    } else if (top === 'hoodie') {
      this.addBox(this.leftArmDecorGroup, 0.25, 0.55, 0.25, primaryMat, 0, 0.1, 0);
      this.addBox(this.rightArmDecorGroup, 0.25, 0.55, 0.25, primaryMat, 0, 0.1, 0);
      this.addBox(this.bodyDecorGroup, 0.42, 0.16, 0.12, accentMat, 0, 0.34, -0.16);
      this.addBox(this.bodyDecorGroup, 0.28, 0.18, 0.06, secondaryMat, 0, -0.16, 0.14);
    } else if (top === 'adventurer_vest') {
      this.addBox(this.bodyDecorGroup, 0.54, 0.58, 0.3, leatherMat, 0, 0.06, 0);
      this.addBox(this.bodyDecorGroup, 0.12, 0.14, 0.06, accentMat, -0.14, -0.04, 0.15);
      this.addBox(this.bodyDecorGroup, 0.12, 0.14, 0.06, accentMat, 0.14, -0.04, 0.15);
    } else if (top === 'cyber_plate') {
      const glowMat = this.makeStdMat(profile.colors.accentColor, { emissive: profile.colors.accentColor, emissiveIntensity: 0.75 });
      this.addBox(this.bodyDecorGroup, 0.55, 0.62, 0.32, metalMat, 0, 0.05, 0);
      this.addBox(this.bodyDecorGroup, 0.18, 0.18, 0.05, glowMat, 0, 0.12, 0.155);
      this.addBox(this.leftArmDecorGroup, 0.255, 0.3, 0.255, metalMat, 0, 0.2, 0);
      this.addBox(this.rightArmDecorGroup, 0.255, 0.3, 0.255, metalMat, 0, 0.2, 0);
    } else if (top === 'royal_robe') {
      this.addBox(this.leftArmDecorGroup, 0.26, 0.62, 0.26, primaryMat, 0, 0.06, 0);
      this.addBox(this.rightArmDecorGroup, 0.26, 0.62, 0.26, primaryMat, 0, 0.06, 0);
      this.addBox(this.bodyDecorGroup, 0.55, 0.88, 0.31, primaryMat, 0, -0.12, 0);
      this.addBox(this.bodyDecorGroup, 0.12, 0.88, 0.33, goldMat, 0, -0.12, 0);
    }

    // Bottoms
    const bottom = profile.outfit.bottom;
    if (bottom === 'shorts') {
      this.addBox(this.leftLegDecorGroup, 0.252, 0.32, 0.252, secondaryMat, 0, 0.22, 0);
      this.addBox(this.rightLegDecorGroup, 0.252, 0.32, 0.252, secondaryMat, 0, 0.22, 0);
    } else if (bottom === 'cargo_pants') {
      this.addBox(this.leftLegDecorGroup, 0.08, 0.18, 0.18, leatherMat, -0.13, 0.05, 0);
      this.addBox(this.rightLegDecorGroup, 0.08, 0.18, 0.18, leatherMat, 0.13, 0.05, 0);
    } else if (bottom === 'armored_greaves') {
      this.addBox(this.leftLegDecorGroup, 0.27, 0.5, 0.27, metalMat, 0, -0.02, 0);
      this.addBox(this.rightLegDecorGroup, 0.27, 0.5, 0.27, metalMat, 0, -0.02, 0);
    }

    // Footwear
    const fw = profile.outfit.footwear;
    if (fw !== 'none') {
      const fMat = fw === 'heavy_greaves' ? metalMat : fw === 'sneakers' ? accentMat : fw === 'explorer_shoes' ? leatherMat : darkMat;
      const bootH = fw === 'boots' || fw === 'heavy_greaves' ? 0.22 : 0.14;
      this.addBox(this.leftLegDecorGroup, 0.26, bootH, 0.285, fMat, 0, -0.375 + bootH * 0.5, 0.015);
      this.addBox(this.rightLegDecorGroup, 0.26, bootH, 0.285, fMat, 0, -0.375 + bootH * 0.5, 0.015);
      if (fw === 'sneakers') {
        const soleMat = this.makeStdMat('#f8fafc', { roughness: 0.7 });
        this.addBox(this.leftLegDecorGroup, 0.265, 0.045, 0.295, soleMat, 0, -0.355, 0.018);
        this.addBox(this.rightLegDecorGroup, 0.265, 0.045, 0.295, soleMat, 0, -0.355, 0.018);
      }
    }

    // Gloves
    const gloves = profile.outfit.gloves;
    if (gloves !== 'none') {
      const gMat = gloves === 'gauntlets' ? goldMat : gloves === 'fingerless_wraps' ? accentMat : leatherMat;
      const gH = gloves === 'gauntlets' ? 0.22 : 0.15;
      this.addBox(this.leftArmDecorGroup, 0.25, gH, 0.25, gMat, 0, -0.375 + gH * 0.5, 0);
      this.addBox(this.rightArmDecorGroup, 0.25, gH, 0.25, gMat, 0, -0.375 + gH * 0.5, 0);
    }

    // Headwear
    const hw = profile.outfit.headwear;
    if (hw === 'explorer_hat') {
      this.addBox(this.headDecorGroup, 0.84, 0.06, 0.84, leatherMat, 0, 0.26, 0);
      this.addBox(this.headDecorGroup, 0.56, 0.18, 0.56, leatherMat, 0, 0.36, 0);
      this.addBox(this.headDecorGroup, 0.58, 0.06, 0.58, accentMat, 0, 0.3, 0);
    } else if (hw === 'beanie') {
      this.addBox(this.headDecorGroup, 0.55, 0.22, 0.55, accentMat, 0, 0.24, 0);
      this.addBox(this.headDecorGroup, 0.58, 0.09, 0.58, secondaryMat, 0, 0.17, 0);
      this.addBox(this.headDecorGroup, 0.12, 0.12, 0.12, secondaryMat, 0, 0.38, 0);
    } else if (hw === 'ranger_cap') {
      this.addBox(this.headDecorGroup, 0.56, 0.18, 0.56, primaryMat, 0, 0.25, 0);
      this.addBox(this.headDecorGroup, 0.44, 0.05, 0.24, primaryMat, 0, 0.17, 0.33);
    } else if (hw === 'hood') {
      this.addBox(this.headDecorGroup, 0.59, 0.58, 0.58, secondaryMat, 0, 0.06, -0.04);
      this.addBox(this.headDecorGroup, 0.6, 0.08, 0.16, accentMat, 0, 0.28, 0.2);
    } else if (hw === 'iron_helm') {
      this.addBox(this.headDecorGroup, 0.58, 0.36, 0.58, metalMat, 0, 0.15, 0);
      this.addBox(this.headDecorGroup, 0.1, 0.16, 0.54, accentMat, 0, 0.37, 0);
      this.addBox(this.headDecorGroup, 0.1, 0.2, 0.06, metalMat, 0, 0.04, 0.28);
    } else if (hw === 'crown') {
      this.addBox(this.headDecorGroup, 0.54, 0.1, 0.54, goldMat, 0, 0.29, 0);
      this.addBox(this.headDecorGroup, 0.09, 0.12, 0.09, goldMat, -0.2, 0.38, 0.2);
      this.addBox(this.headDecorGroup, 0.09, 0.16, 0.09, goldMat, 0, 0.4, 0.22);
      this.addBox(this.headDecorGroup, 0.09, 0.12, 0.09, goldMat, 0.2, 0.38, 0.2);
      this.addBox(this.headDecorGroup, 0.09, 0.12, 0.09, goldMat, 0, 0.38, -0.22);
    }

    // Facewear
    const facew = profile.outfit.facewear;
    if (facew === 'round_specs') {
      const frameMat = this.makeStdMat('#1e293b', { metalness: 0.7, roughness: 0.3 });
      this.addBox(this.headDecorGroup, 0.17, 0.12, 0.03, frameMat, -0.12, 0.01, 0.265);
      this.addBox(this.headDecorGroup, 0.17, 0.12, 0.03, frameMat, 0.12, 0.01, 0.265);
      this.addBox(this.headDecorGroup, 0.09, 0.03, 0.03, frameMat, 0, 0.02, 0.265);
    } else if (facew === 'visor_glasses') {
      const visorMat = this.makeStdMat(profile.colors.accentColor, {
        metalness: 0.6,
        roughness: 0.15,
        transparent: true,
        opacity: 0.78,
        emissive: profile.colors.accentColor,
        emissiveIntensity: 0.35,
      });
      this.addBox(this.headDecorGroup, 0.52, 0.13, 0.05, visorMat, 0, 0.01, 0.27);
    } else if (facew === 'explorer_goggles') {
      const glassMat = this.makeStdMat('#38bdf8', { metalness: 0.5, roughness: 0.15, emissive: '#0284c7', emissiveIntensity: 0.25 });
      this.addBox(this.headDecorGroup, 0.54, 0.08, 0.54, leatherMat, 0, 0.14, 0);
      this.addBox(this.headDecorGroup, 0.18, 0.13, 0.08, goldMat, -0.12, 0.14, 0.27);
      this.addBox(this.headDecorGroup, 0.18, 0.13, 0.08, goldMat, 0.12, 0.14, 0.27);
      this.addBox(this.headDecorGroup, 0.12, 0.08, 0.09, glassMat, -0.12, 0.14, 0.275);
      this.addBox(this.headDecorGroup, 0.12, 0.08, 0.09, glassMat, 0.12, 0.14, 0.275);
    } else if (facew === 'bandana_mask') {
      this.addBox(this.headDecorGroup, 0.52, 0.18, 0.52, accentMat, 0, -0.15, 0.01);
    }

    // Neckwear
    const nw = profile.outfit.neckwear;
    if (nw === 'trail_scarf') {
      this.addBox(this.bodyDecorGroup, 0.56, 0.11, 0.32, accentMat, 0, 0.35, 0);
      this.addBox(this.bodyDecorGroup, 0.14, 0.32, 0.05, accentMat, 0.14, 0.18, 0.16, -0.06);
    } else if (nw === 'cape_clasp') {
      this.addBox(this.bodyDecorGroup, 0.36, 0.06, 0.06, goldMat, 0, 0.31, 0.15);
      this.addBox(this.bodyDecorGroup, 0.1, 0.1, 0.07, goldMat, 0, 0.31, 0.16);
    } else if (nw === 'collar_mantle') {
      this.addBox(this.bodyDecorGroup, 0.62, 0.16, 0.36, secondaryMat, 0, 0.37, -0.01);
      this.addBox(this.bodyDecorGroup, 0.58, 0.05, 0.38, goldMat, 0, 0.32, -0.01);
    }

    // Waist
    const waist = profile.outfit.waist;
    if (waist === 'utility_belt' || waist === 'buckle_belt') {
      this.addBox(this.bodyDecorGroup, 0.535, 0.09, 0.295, leatherMat, 0, -0.32, 0);
      this.addBox(this.bodyDecorGroup, 0.12, 0.1, 0.05, goldMat, 0, -0.32, 0.155);
      if (waist === 'utility_belt') {
        this.addBox(this.bodyDecorGroup, 0.1, 0.14, 0.09, darkMat, -0.22, -0.32, 0.12);
        this.addBox(this.bodyDecorGroup, 0.1, 0.14, 0.09, darkMat, 0.22, -0.32, 0.12);
      }
    } else if (waist === 'sash') {
      this.addBox(this.bodyDecorGroup, 0.545, 0.12, 0.3, accentMat, 0, -0.31, 0);
      this.addBox(this.bodyDecorGroup, 0.12, 0.28, 0.05, accentMat, -0.16, -0.45, 0.15, -0.08);
    }

    // Full Costume overlay (adds signature silhouette accents)
    const costume = profile.outfit.costume;
    if (costume === 'forest_druid') {
      const mossMat = this.makeStdMat('#3f6212', { pattern: 'cloth' });
      const leafMat = this.makeStdMat('#a3e635', { emissive: '#3f6212', emissiveIntensity: 0.25 });
      this.addBox(this.bodyDecorGroup, 0.56, 0.68, 0.32, mossMat, 0, 0.02, 0);
      this.addBox(this.headDecorGroup, 0.07, 0.24, 0.07, leafMat, -0.24, 0.36, 0.04, 0, 0, 0.35);
      this.addBox(this.headDecorGroup, 0.07, 0.24, 0.07, leafMat, 0.24, 0.36, 0.04, 0, 0, -0.35);
    } else if (costume === 'star_knight') {
      const starMat = this.makeStdMat('#312e81', { pattern: 'armor', metalness: 0.75, roughness: 0.25 });
      this.addBox(this.bodyDecorGroup, 0.57, 0.66, 0.33, starMat, 0, 0.04, 0);
      this.addBox(this.bodyDecorGroup, 0.18, 0.18, 0.05, goldMat, 0, 0.12, 0.175);
      this.addBox(this.leftArmDecorGroup, 0.27, 0.24, 0.27, starMat, 0, 0.24, 0);
      this.addBox(this.rightArmDecorGroup, 0.27, 0.24, 0.27, starMat, 0, 0.24, 0);
    } else if (costume === 'neon_pilot') {
      const pilotMat = this.makeStdMat('#0f172a', { pattern: 'armor', metalness: 0.55, roughness: 0.3 });
      const neonMat = this.makeStdMat('#38bdf8', { emissive: '#38bdf8', emissiveIntensity: 0.9 });
      this.addBox(this.bodyDecorGroup, 0.55, 0.64, 0.31, pilotMat, 0, 0.04, 0);
      this.addBox(this.bodyDecorGroup, 0.06, 0.56, 0.04, neonMat, -0.18, 0.04, 0.16);
      this.addBox(this.bodyDecorGroup, 0.06, 0.56, 0.04, neonMat, 0.18, 0.04, 0.16);
    }

    // Back Accessory (cape / backpack / wings)
    const back = profile.accessories.back;
    if (back === 'travel_backpack') {
      this.addBox(this.bodyDecorGroup, 0.42, 0.5, 0.24, leatherMat, 0, 0.05, -0.25);
      this.addBox(this.bodyDecorGroup, 0.36, 0.18, 0.08, accentMat, 0, -0.06, -0.37);
      this.addBox(this.bodyDecorGroup, 0.38, 0.1, 0.1, goldMat, 0, 0.26, -0.25);
    } else if (back === 'crimson_cape' || back === 'royal_cape') {
      const capePivot = new THREE.Group();
      capePivot.position.set(0, 0.34, -0.145);
      const cMat = back === 'royal_cape'
        ? this.makeStdMat(profile.colors.primaryColor, { pattern: 'cloth', doubleSide: true })
        : this.makeStdMat('#b91c1c', { pattern: 'cloth', doubleSide: true });
      this.addBox(capePivot, 0.52, 0.96, 0.045, cMat, 0, -0.48, -0.03);
      if (back === 'royal_cape') {
        this.addBox(capePivot, 0.54, 0.09, 0.055, goldMat, 0, -0.92, -0.03);
      }
      this.bodyDecorGroup.add(capePivot);
      this.capePivot = capePivot;
    } else if (back === 'feather_wings' || back === 'crystal_wings') {
      const wMat = back === 'crystal_wings'
        ? this.makeStdMat('#38bdf8', {
            emissive: '#0284c7',
            emissiveIntensity: 0.65,
            transparent: true,
            opacity: 0.82,
            doubleSide: true,
          })
        : this.makeStdMat('#f8fafc', { pattern: 'cloth', doubleSide: true });
      const wTrim = back === 'crystal_wings' ? goldMat : accentMat;

      const leftW = new THREE.Group();
      leftW.position.set(-0.1, 0.18, -0.16);
      this.addBox(leftW, 0.56, 0.2, 0.04, wMat, -0.28, 0.1, -0.02, 0, 0, 0.25);
      this.addBox(leftW, 0.42, 0.16, 0.04, wMat, -0.24, -0.08, -0.02, 0, 0, 0.05);
      this.addBox(leftW, 0.58, 0.05, 0.05, wTrim, -0.28, 0.2, -0.02, 0, 0, 0.25);
      this.bodyDecorGroup.add(leftW);
      this.wingLeftPivot = leftW;

      const rightW = new THREE.Group();
      rightW.position.set(0.1, 0.18, -0.16);
      this.addBox(rightW, 0.56, 0.2, 0.04, wMat, 0.28, 0.1, -0.02, 0, 0, -0.25);
      this.addBox(rightW, 0.42, 0.16, 0.04, wMat, 0.24, -0.08, -0.02, 0, 0, -0.05);
      this.addBox(rightW, 0.58, 0.05, 0.05, wTrim, 0.28, 0.2, -0.02, 0, 0, -0.25);
      this.bodyDecorGroup.add(rightW);
      this.wingRightPivot = rightW;
    }

    // Shoulder Accessories
    const shoulder = profile.accessories.shoulder;
    if (shoulder === 'pauldrons') {
      this.addBox(this.bodyDecorGroup, 0.26, 0.16, 0.3, metalMat, -0.35, 0.33, 0, 0, 0, 0.2);
      this.addBox(this.bodyDecorGroup, 0.26, 0.16, 0.3, metalMat, 0.35, 0.33, 0, 0, 0, -0.2);
      this.addBox(this.bodyDecorGroup, 0.28, 0.05, 0.32, goldMat, -0.35, 0.4, 0, 0, 0, 0.2);
      this.addBox(this.bodyDecorGroup, 0.28, 0.05, 0.32, goldMat, 0.35, 0.4, 0, 0, 0, -0.2);
    } else if (shoulder === 'lantern_charm') {
      const lampMat = this.makeStdMat('#fde047', { emissive: '#f59e0b', emissiveIntensity: 1.1 });
      this.addBox(this.bodyDecorGroup, 0.08, 0.14, 0.08, darkMat, -0.36, 0.4, 0.1);
      this.addBox(this.bodyDecorGroup, 0.12, 0.14, 0.12, lampMat, -0.36, 0.26, 0.14);
    } else if (shoulder === 'shoulder_banner') {
      this.addBox(this.bodyDecorGroup, 0.04, 0.72, 0.04, goldMat, 0.3, 0.56, -0.14);
      this.addBox(this.bodyDecorGroup, 0.26, 0.34, 0.03, accentMat, 0.42, 0.72, -0.14);
    }

    // Companion (animated orbiting mini-pet)
    const comp = profile.accessories.companion;
    if (comp !== 'none') {
      const pivot = new THREE.Group();
      pivot.position.set(0.66, 1.72, -0.1);
      if (comp === 'ember_wisp') {
        const wispMat = this.makeStdMat('#fb923c', { emissive: '#ea580c', emissiveIntensity: 1.0 });
        this.addBox(pivot, 0.2, 0.2, 0.2, wispMat, 0, 0, 0, 0.4, 0.4);
        this.addBox(pivot, 0.08, 0.12, 0.08, goldMat, 0, 0.16, 0);
      } else if (comp === 'cloud_sprite') {
        const cloudMat = this.makeStdMat('#f8fafc', { roughness: 0.65, emissive: '#bae6fd', emissiveIntensity: 0.2 });
        this.addBox(pivot, 0.24, 0.18, 0.2, cloudMat, 0, 0, 0);
        this.addBox(pivot, 0.06, 0.06, 0.04, darkMat, -0.05, 0.01, 0.1);
        this.addBox(pivot, 0.06, 0.06, 0.04, darkMat, 0.05, 0.01, 0.1);
      } else if (comp === 'mini_drone') {
        const droneMat = this.makeStdMat('#38bdf8', { emissive: '#0284c7', emissiveIntensity: 0.65, metalness: 0.6 });
        this.addBox(pivot, 0.26, 0.14, 0.18, metalMat, 0, 0, 0);
        this.addBox(pivot, 0.18, 0.07, 0.05, droneMat, 0, 0, 0.095);
        this.addBox(pivot, 0.16, 0.03, 0.06, goldMat, -0.18, 0.1, 0);
        this.addBox(pivot, 0.16, 0.03, 0.06, goldMat, 0.18, 0.1, 0);
      }
      this.fxGroup.add(pivot);
      this.companionPivot = pivot;
    }

    // Aura FX
    const aura = profile.accessories.aura;
    if (aura !== 'none') {
      const auraPivot = new THREE.Group();
      const auraHex =
        aura === 'emerald_motes'
          ? '#10b981'
          : aura === 'frost_spark'
          ? '#38bdf8'
          : aura === 'gold_halo'
          ? '#fbbf24'
          : '#c084fc';
      const auraMat = this.makeStdMat(auraHex, {
        emissive: auraHex,
        emissiveIntensity: 1.0,
        transparent: true,
        opacity: 0.88,
      });
      if (aura === 'gold_halo') {
        const halo = new THREE.Mesh(this.trackGeom(new THREE.TorusGeometry(0.32, 0.032, 8, 24)), auraMat);
        halo.rotation.x = Math.PI * 0.5;
        halo.position.set(0, headCenterY + 0.36 * m.headScale, 0);
        auraPivot.add(halo);
      }
      const moteCount = aura === 'violet_orbit' ? 6 : 5;
      for (let i = 0; i < moteCount; i++) {
        const mote = new THREE.Mesh(this.trackGeom(new THREE.BoxGeometry(0.08, 0.08, 0.08)), auraMat);
        auraPivot.add(mote);
        this.auraMotes.push({
          mesh: mote,
          angle: (i / moteCount) * Math.PI * 2,
          radius: aura === 'violet_orbit' ? 0.62 : 0.54,
          height: 0.35 + (i % 3) * 0.42,
          speed: aura === 'violet_orbit' ? 2.2 : 1.5,
        });
      }
      this.fxGroup.add(auraPivot);
      this.auraPivot = auraPivot;
    }

    // Trail FX
    const trail = profile.accessories.trail;
    if (trail !== 'none') {
      const tHex = trail === 'leaf_steps' ? '#4ade80' : trail === 'star_dust' ? '#fde047' : '#f97316';
      const tMat = this.makeStdMat(tHex, {
        emissive: tHex,
        emissiveIntensity: 0.85,
        transparent: true,
        opacity: 0.8,
      });
      for (let i = 0; i < 4; i++) {
        const p = new THREE.Mesh(this.trackGeom(new THREE.BoxGeometry(0.09, 0.09, 0.09)), tMat);
        p.visible = false;
        this.fxGroup.add(p);
        this.trailPivots.push(p);
      }
    }
  }

  public getCustomization(): PlayerCustomizationProfile {
    return this.currentCustomization;
  }

  public triggerEmote(emote: EmoteId | '', durationMs?: number): void {
    this.activeEmote = emote;
    this.emoteElapsed = 0;
    if (!emote) {
      this.emoteTimer = 0;
      this.emoteDuration = 0;
      return;
    }
    const defaultMs = emote === 'sit' ? 0 : emote === 'celebrate' || emote === 'dance' ? 4500 : 3000;
    const ms = durationMs !== undefined ? durationMs : defaultMs;
    this.emoteDuration = ms / 1000;
    this.emoteTimer = ms > 0 ? ms / 1000 : -1; // -1 means persistent until movement/stop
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

    const incomingAppSeq =
      typeof remote.appearanceSeq === 'number' && Number.isFinite(remote.appearanceSeq)
        ? remote.appearanceSeq
        : -1;
    if (incomingAppSeq >= 0 && incomingAppSeq < this.lastRemoteAppearanceSeq) {
      // Ignore stale out-of-order appearance snapshot
    } else if (
      remote.appearanceJson &&
      (incomingAppSeq > this.lastRemoteAppearanceSeq ||
        remote.appearanceJson !== this.appliedRawAppearanceJson)
    ) {
      if (incomingAppSeq >= 0) this.lastRemoteAppearanceSeq = incomingAppSeq;
      this.appliedRawAppearanceJson = remote.appearanceJson;
      const parsed = parseCustomizationJson(remote.appearanceJson, remote.nickname, remote.role);
      this.applyCustomization(parsed);
    }

    if (typeof remote.emoteSeq === 'number' && remote.emoteSeq > this.lastRemoteEmoteSeq) {
      this.lastRemoteEmoteSeq = remote.emoteSeq;
      if (remote.activeEmote) {
        this.triggerEmote(remote.activeEmote as EmoteId);
      } else {
        this.triggerEmote('');
      }
    }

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
        if (mat !== this.faceMat && mat.emissiveIntensity !== 0) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      }
      const isGlowEyes = this.currentCustomization.eyeStyle === 'glowing';
      if (this.faceMat.emissiveIntensity !== (isGlowEyes ? 0.25 : 0)) {
        this.faceMat.emissive.set(isGlowEyes ? this.currentCustomization.colors.eyeColor : '#000000');
        this.faceMat.emissiveIntensity = isGlowEyes ? 0.25 : 0;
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

  /** Used by CharacterCreatorModal 3D preview to play live animations and FX. */
  public updatePreview(dt: number, nowMs: number, mode: 'idle' | 'walk' | 'sprint' = 'idle'): void {
    const pos = this.currentPos.set(0, 0, 0);
    this.applyPose(
      pos,
      Math.PI, // face preview camera (+Z)
      0,
      mode !== 'idle',
      false,
      false,
      false,
      false,
      true,
      dt,
      nowMs,
      mode === 'sprint',
      false,
      false,
      false,
      false,
      true
    );
  }

  private animateAccessories(dt: number, nowMs: number, isMoving: boolean, isSprinting: boolean, showTrailAlways: boolean): void {
    const t = nowMs * 0.001;
    if (this.capePivot) {
      const targetSway = isMoving ? (isSprinting ? 0.55 : 0.34) + Math.sin(t * 7) * 0.08 : 0.08 + Math.sin(t * 2.2) * 0.04;
      this.capePivot.rotation.x = THREE.MathUtils.lerp(this.capePivot.rotation.x, targetSway, Math.min(1, dt * 10));
    }
    if (this.wingLeftPivot && this.wingRightPivot) {
      const flap = Math.sin(t * (isMoving ? 9.5 : 3.2)) * (isMoving ? 0.36 : 0.14);
      this.wingLeftPivot.rotation.y = 0.22 + flap;
      this.wingRightPivot.rotation.y = -0.22 - flap;
    }
    if (this.companionPivot) {
      this.companionPivot.position.set(
        0.68 + Math.sin(t * 1.4) * 0.09,
        1.7 + Math.sin(t * 2.8) * 0.08,
        -0.06 + Math.cos(t * 1.4) * 0.09
      );
      this.companionPivot.rotation.y = Math.sin(t * 1.2) * 0.3;
    }
    if (this.auraMotes.length > 0) {
      for (const m of this.auraMotes) {
        const ang = m.angle + t * m.speed;
        m.mesh.position.set(
          Math.cos(ang) * m.radius,
          m.height + Math.sin(t * 2.6 + m.angle) * 0.12,
          Math.sin(ang) * m.radius
        );
        m.mesh.rotation.y = ang;
      }
    }
    if (this.trailPivots.length > 0) {
      const active = isMoving || showTrailAlways;
      for (let i = 0; i < this.trailPivots.length; i++) {
        const p = this.trailPivots[i];
        p.visible = active;
        if (active) {
          const phase = (t * 2.6 + i * 0.25) % 1;
          p.position.set(
            (i % 2 === 0 ? -0.14 : 0.14) + Math.sin(t * 3 + i) * 0.06,
            0.08 + phase * 0.24,
            -0.18 - phase * 0.72
          );
          const s = (1 - phase) * 1.0 + 0.2;
          p.scale.set(s, s, s);
        }
      }
    }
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
    isSleeping = false,
    isPreview = false
  ): void {
    this.group.visible = visible;
    if (!visible) return;

    this.chestArmor.visible = hasArmor;
    this.helmetArmor.visible = hasHelmet;

    this.group.position.copy(pos);
    this.group.rotation.y = yaw + Math.PI;
    this.head.rotation.x = isSleeping ? 0 : pitch;
    this.head.rotation.y = 0;
    this.head.rotation.z = 0;
    this.group.rotation.x = isSleeping
      ? -Math.PI * 0.5
      : isSwimming
      ? 0.55
      : isSprinting && isMoving
      ? 0.12
      : 0;
    this.group.rotation.z = 0;

    // Reset arm lateral rotations before pose/emote
    this.leftArm.rotation.z = 0;
    this.rightArm.rotation.z = 0;
    this.leftArm.rotation.y = 0;
    this.rightArm.rotation.y = 0;

    // Auto-clear timed emotes & cancel active emote on movement
    if (isMoving && this.activeEmote && !isPreview) {
      this.activeEmote = '';
      this.emoteTimer = 0;
    } else if (this.activeEmote && this.emoteTimer > 0) {
      this.emoteTimer -= dt;
      this.emoteElapsed += dt;
      if (this.emoteTimer <= 0) {
        this.activeEmote = '';
        this.emoteTimer = 0;
      }
    } else if (this.activeEmote) {
      this.emoteElapsed += dt;
    }

    if (isSleeping) {
      this.group.position.y = pos.y + 0.34;
      this.leftArm.rotation.x = 0;
      this.rightArm.rotation.x = 0;
      this.leftLeg.rotation.x = 0;
      this.rightLeg.rotation.x = 0;
      this.animateAccessories(dt, nowMs, false, false, false);
      return;
    }

    if (isSitting || this.activeEmote === 'sit') {
      this.group.position.y = pos.y - 0.36;
      this.leftLeg.rotation.x = -Math.PI * 0.44;
      this.rightLeg.rotation.x = -Math.PI * 0.44;
      this.leftArm.rotation.x = -0.22;
      this.rightArm.rotation.x = isMining ? -Math.sin(nowMs * 0.024) * 0.9 - 0.55 : -0.22;
      this.animateAccessories(dt, nowMs, false, false, isPreview);
      return;
    }

    // Active emote animation (non-combat)
    if (this.activeEmote && !isMoving) {
      const e = this.emoteElapsed;
      this.leftLeg.rotation.x = 0;
      this.rightLeg.rotation.x = 0;
      if (this.activeEmote === 'wave') {
        this.rightArm.rotation.x = -Math.PI * 0.78;
        this.rightArm.rotation.z = -0.45 - Math.sin(e * 10) * 0.36;
        this.leftArm.rotation.x = 0.08;
        this.head.rotation.z = Math.sin(e * 4) * 0.06;
      } else if (this.activeEmote === 'greet') {
        this.rightArm.rotation.x = -1.65;
        this.rightArm.rotation.z = 0.25;
        this.rightArm.rotation.y = 0.32;
        this.head.rotation.x = 0.16;
      } else if (this.activeEmote === 'celebrate') {
        const bounce = Math.abs(Math.sin(e * 7.5)) * 0.14;
        this.group.position.y = pos.y + bounce;
        this.leftArm.rotation.x = -Math.PI * 0.85 + Math.sin(e * 9) * 0.16;
        this.rightArm.rotation.x = -Math.PI * 0.85 - Math.sin(e * 9) * 0.16;
        this.leftArm.rotation.z = 0.25;
        this.rightArm.rotation.z = -0.25;
      } else if (this.activeEmote === 'dance') {
        const sway = Math.sin(e * 6.5);
        this.group.position.y = pos.y + Math.abs(Math.sin(e * 6.5)) * 0.08;
        this.group.rotation.z = sway * 0.08;
        this.leftArm.rotation.x = -0.9 + sway * 0.6;
        this.rightArm.rotation.x = -0.9 - sway * 0.6;
        this.leftLeg.rotation.x = sway * 0.28;
        this.rightLeg.rotation.x = -sway * 0.28;
        this.head.rotation.y = sway * 0.22;
      } else if (this.activeEmote === 'victory') {
        this.leftArm.rotation.x = -0.35;
        this.leftArm.rotation.z = 0.3;
        this.rightArm.rotation.x = -Math.PI * 0.92;
        this.rightArm.rotation.z = -0.28;
        this.head.rotation.x = -0.14;
      }
      this.animateAccessories(dt, nowMs, false, false, isPreview);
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
      const t = nowMs * 0.001;
      const idle = this.currentIdleStyle;
      if (idle === 'heroic') {
        this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, -0.06, relax);
        this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, -0.06, relax);
        this.leftArm.rotation.z = 0.14 + Math.sin(t * 2) * 0.025;
        this.rightArm.rotation.z = -0.14 - Math.sin(t * 2) * 0.025;
      } else if (idle === 'relaxed') {
        this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, 0.04 + Math.sin(t * 1.5) * 0.04, relax);
        this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, -0.04 - Math.sin(t * 1.5) * 0.04, relax);
        this.head.rotation.y = Math.sin(t * 0.9) * 0.12;
      } else if (idle === 'alert') {
        this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, -0.24, relax);
        this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, -0.32, relax);
        this.head.rotation.y = Math.sin(t * 2.2) * 0.2;
      } else {
        this.leftArm.rotation.x *= 1 - relax;
        this.rightArm.rotation.x *= 1 - relax;
        this.leftArm.rotation.z = Math.sin(t * 1.8) * 0.02 + 0.03;
        this.rightArm.rotation.z = -Math.sin(t * 1.8) * 0.02 - 0.03;
      }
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

    this.animateAccessories(dt, nowMs, isMoving, isSprinting, isPreview);
  }

  public dispose(): void {
    this.clearCustomizationMeshes();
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
