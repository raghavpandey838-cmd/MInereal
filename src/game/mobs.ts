/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import {
  MobEntity,
  MobType,
  ArrowEntity,
  EnderPearlEntity,
  DragonFireballEntity,
  GameMode,
  BlockType,
  RemoteMobState,
  RemoteProjectileState,
  RemoteItemDropState,
} from './types';
import { VoxelWorld } from './world';
import { PhysicsEngine } from './physics';
import { TextureManager } from './textures';

interface ParticleItem {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  color: THREE.Color;
}

interface PrimedTNT {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
  mesh: THREE.Mesh;
  remoteOnly?: boolean;
}

interface FallingBlock {
  id: string;
  type: BlockType;
  x: number;
  y: number;
  z: number;
  vy: number;
  mesh: THREE.Mesh;
}

interface TransientFX {
  obj: THREE.Object3D;
  life: number;
  maxLife: number;
}

const MAX_PARTICLES = 128;
const PARTICLE_GEOM = new THREE.BoxGeometry(0.11, 0.11, 0.11);
const PARTICLE_MAT = new THREE.MeshBasicMaterial({ color: 0xffffff });
const ARROW_GEOM = new THREE.CylinderGeometry(0.032, 0.032, 0.7);
const ARROW_PLAYER_MAT = new THREE.MeshStandardMaterial({ color: 0xa16207, roughness: 0.6, metalness: 0.2 });
const ARROW_MOB_MAT = new THREE.MeshStandardMaterial({ color: 0xe5e5e5, roughness: 0.6, metalness: 0.2 });
const PEARL_GEOM = new THREE.SphereGeometry(0.18, 8, 8);
const PEARL_MAT = new THREE.MeshStandardMaterial({
  color: 0x059669,
  emissive: 0x064e3b,
  roughness: 0.2,
  metalness: 0.3,
});
const FIREBALL_GEOM = new THREE.SphereGeometry(0.32, 8, 8);
const DRAGON_FIREBALL_MAT = new THREE.MeshStandardMaterial({
  color: 0xd946ef,
  emissive: 0xa21caf,
  emissiveIntensity: 2.0,
  roughness: 0.2,
});
const WITHER_SKULL_MAT = new THREE.MeshStandardMaterial({
  color: 0x1e293b,
  emissive: 0x38bdf8,
  emissiveIntensity: 1.5,
  roughness: 0.35,
});
const PLAYER_FIREBALL_MAT = new THREE.MeshStandardMaterial({
  color: 0xf97316,
  emissive: 0xea580c,
  emissiveIntensity: 2.2,
  roughness: 0.2,
});
const SONIC_BOOM_GEOM = new THREE.TorusGeometry(0.55, 0.11, 6, 14);
const SONIC_BOOM_MAT = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.9 });
const TNT_GEOM = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const TNT_MAT_RED = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.7 });
const TNT_MAT_FLASH = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x991b1b, roughness: 0.7 });
const FALL_BLOCK_GEOM = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const SAND_FALL_MAT = new THREE.MeshStandardMaterial({ color: 0xe3d6a3, roughness: 0.92 });
const GRAVEL_FALL_MAT = new THREE.MeshStandardMaterial({ color: 0x777271, roughness: 0.92 });
const LIGHTNING_MAT = new THREE.MeshBasicMaterial({ color: 0x99f6e4 });
const GRAPPLE_MAT = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
const UP_AXIS = new THREE.Vector3(0, 1, 0);

const ITEM_DROP_GEOM = new THREE.BoxGeometry(0.32, 0.32, 0.32);

// Module-level shared resources reused across EntityManager instances; never dispose per-instance
const SHARED_GEOMS = new Set<THREE.BufferGeometry>([
  PARTICLE_GEOM,
  ARROW_GEOM,
  PEARL_GEOM,
  FIREBALL_GEOM,
  SONIC_BOOM_GEOM,
  TNT_GEOM,
  FALL_BLOCK_GEOM,
  ITEM_DROP_GEOM,
]);
const SHARED_MATS = new Set<THREE.Material>([
  PARTICLE_MAT,
  ARROW_PLAYER_MAT,
  ARROW_MOB_MAT,
  PEARL_MAT,
  DRAGON_FIREBALL_MAT,
  WITHER_SKULL_MAT,
  PLAYER_FIREBALL_MAT,
  SONIC_BOOM_MAT,
  TNT_MAT_RED,
  TNT_MAT_FLASH,
  SAND_FALL_MAT,
  GRAVEL_FALL_MAT,
  LIGHTNING_MAT,
  GRAPPLE_MAT,
]);

function disposeEntityObject(root: THREE.Object3D, protectedMats?: Set<THREE.Material>) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const renderable = obj as THREE.Mesh | THREE.Line;
    const geom = renderable.geometry;
    if (geom && !SHARED_GEOMS.has(geom) && !disposedGeoms.has(geom)) {
      geom.dispose();
      disposedGeoms.add(geom);
    }
    const mat = renderable.material;
    if (!mat) return;
    const mats = Array.isArray(mat) ? mat : [mat];
    for (const m of mats) {
      if (!SHARED_MATS.has(m) && !protectedMats?.has(m) && !disposedMats.has(m)) {
        m.dispose();
        disposedMats.add(m);
      }
    }
  });
}

export class EntityManager {
  public scene: THREE.Scene;
  private disposed = false;
  public mobs: Map<
    string,
    {
      entity: MobEntity;
      mesh: THREE.Group;
      hurtTimer: number;
      walkPhase: number;
      wasInWater: boolean;
      legL: THREE.Object3D | null;
      legR: THREE.Object3D | null;
      wingL: THREE.Object3D | null;
      wingR: THREE.Object3D | null;
      armL: THREE.Object3D | null;
      armR: THREE.Object3D | null;
      halo: THREE.Object3D | null;
      targetX?: number;
      targetY?: number;
      targetZ?: number;
      targetYaw?: number;
      lastHurtSeq?: number;
    }
  > = new Map();
  public arrows: Map<string, { entity: ArrowEntity; mesh: THREE.Mesh }> = new Map();
  public enderPearls: Map<string, { entity: EnderPearlEntity; mesh: THREE.Mesh }> = new Map();
  public fireballs: Map<string, { entity: DragonFireballEntity; mesh: THREE.Mesh }> = new Map();
  public remoteProjectiles: Map<
    string,
    { state: RemoteProjectileState; mesh: THREE.Mesh; targetX: number; targetY: number; targetZ: number; age: number }
  > = new Map();
  public itemDrops: Map<
    string,
    {
      state: RemoteItemDropState;
      mesh: THREE.Mesh;
      targetX: number;
      targetY: number;
      targetZ: number;
      bobPhase: number;
    }
  > = new Map();
  private itemDropMaterials: Map<string, THREE.MeshStandardMaterial> = new Map();
  public primedTNTs: Map<string, PrimedTNT> = new Map();
  public fallingBlocks: Map<string, FallingBlock> = new Map();
  private transientFX: TransientFX[] = [];
  public particlePoolMesh: THREE.InstancedMesh;
  private activeParticles: ParticleItem[] = [];
  private particleColors: Map<string, THREE.Color> = new Map();
  private particleDummy = new THREE.Object3D();
  private scratchPos = new THREE.Vector3();
  private scratchVel = new THREE.Vector3();
  private scratchDir = new THREE.Vector3();
  private scratchKb = new THREE.Vector3();
  private scratchAim = new THREE.Vector3();
  public onDragonDefeated?: () => void;
  public onBossDefeated?: (type: MobType, x: number, y: number, z: number) => void;
  public onExplosion?: (x: number, y: number, z: number) => void;
  public onSplash?: (x: number, y: number, z: number, intensity: number, isExit?: boolean) => void;
  public onMobSound?: (type: MobEntity['type']) => void;
  public onSonicBoom?: () => void;
  public onFireballShoot?: () => void;
  public isMultiplayer: boolean = false;
  public onBlocksChanged?: (
    changes: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[],
    source: 'gravity' | 'build'
  ) => void;
  public onTntIgniteRequested?: (x: number, y: number, z: number) => void;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.particlePoolMesh = new THREE.InstancedMesh(PARTICLE_GEOM, PARTICLE_MAT, MAX_PARTICLES);
    this.particlePoolMesh.count = 0;
    this.particlePoolMesh.frustumCulled = false;
    this.particlePoolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.particlePoolMesh);
  }

  public spawnMob(type: MobEntity['type'], x: number, y: number, z: number): MobEntity {
    const id = Math.random().toString(36).substring(2, 9);
    const isHostile = ['zombie', 'skeleton', 'creeper', 'spider', 'enderman', 'ender_dragon', 'wither', 'warden'].includes(type);
    const maxHealth =
      type === 'wither'
        ? 300
        : type === 'warden'
        ? 260
        : type === 'ender_dragon'
        ? 200
        : type === 'iron_golem'
        ? 120
        : type === 'enderman'
        ? 40
        : 20;

    const entity: MobEntity = {
      id,
      type,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.random() * Math.PI * 2,
      pitch: 0,
      health: maxHealth,
      maxHealth,
      isHostile,
      attackCooldown: 0,
      stateTimer: 1.5 + Math.random() * 2.5,
    };

    const mesh = this.createMobMesh(type);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);

    this.mobs.set(id, {
      entity,
      mesh,
      hurtTimer: 0,
      walkPhase: Math.random() * 6,
      wasInWater: false,
      legL: mesh.getObjectByName('legL') || null,
      legR: mesh.getObjectByName('legR') || null,
      wingL: mesh.getObjectByName('wingL') || null,
      wingR: mesh.getObjectByName('wingR') || null,
      armL: mesh.getObjectByName('armL') || null,
      armR: mesh.getObjectByName('armR') || null,
      halo: mesh.getObjectByName('halo') || null,
    });
    return entity;
  }

  private createMobMesh(type: MobEntity['type']): THREE.Group {
    const group = new THREE.Group();

    if (type === 'ender_dragon') {
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x111118, roughness: 0.52, metalness: 0.25 });
      const spineMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.45 });
      const purpleMat = new THREE.MeshStandardMaterial({ color: 0xe879f9, emissive: 0xa21caf, emissiveIntensity: 1.4 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.2, 2.0), darkMat);
      head.position.set(0, 0.4, 2.8);
      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.9), spineMat);
      snout.position.set(0, 0.2, 4.0);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.2), purpleMat);
      eyeL.position.set(-0.6, 0.6, 3.4);
      const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.2), purpleMat);
      eyeR.position.set(0.6, 0.6, 3.4);
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.6, 3.8), darkMat);
      const crest = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.5, 3.0), spineMat);
      crest.position.set(0, 1.0, 0);
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 2.5), darkMat);
      wingL.position.set(-2.9, 0.8, 0);
      wingL.name = 'wingL';
      const wingR = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 2.5), darkMat);
      wingR.position.set(2.9, 0.8, 0);
      wingR.name = 'wingR';
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 3.2), darkMat);
      tail.position.set(0, 0, -3.2);
      group.add(head, snout, eyeL, eyeR, body, crest, wingL, wingR, tail);
    } else if (type === 'wither') {
      const darkBone = new THREE.MeshStandardMaterial({ color: 0x18181f, roughness: 0.45, metalness: 0.35 });
      const ribMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.5, metalness: 0.4 });
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0x67e8f9, emissive: 0x06b6d4, emissiveIntensity: 1.8 });
      const spine = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.1, 0.45), darkBone);
      spine.position.set(0, 1.1, 0);
      const shoulders = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.38, 0.48), ribMat);
      shoulders.position.set(0, 2.0, 0);
      for (let r = 0; r < 3; r++) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.18, 0.4), ribMat);
        rib.position.set(0, 0.8 + r * 0.4, 0);
        group.add(rib);
      }
      const centerHead = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 0.85), darkBone);
      centerHead.position.set(0, 2.55, 0.12);
      const leftHead = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), darkBone);
      leftHead.position.set(-0.98, 2.35, 0.08);
      const rightHead = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), darkBone);
      rightHead.position.set(0.98, 2.35, 0.08);
      const eyeC = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.06), eyeMat);
      eyeC.position.set(0, 2.6, 0.56);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.06), eyeMat);
      eyeL.position.set(-0.98, 2.4, 0.4);
      const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.06), eyeMat);
      eyeR.position.set(0.98, 2.4, 0.4);
      const halo = new THREE.Group();
      halo.name = 'halo';
      halo.position.set(0, 1.4, 0);
      for (let s = 0; s < 4; s++) {
        const shard = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.75, 0.22), eyeMat);
        const ang = (s / 4) * Math.PI * 2;
        shard.position.set(Math.cos(ang) * 1.65, 0, Math.sin(ang) * 1.65);
        halo.add(shard);
      }
      group.add(spine, shoulders, centerHead, leftHead, rightHead, eyeC, eyeL, eyeR, halo);
    } else if (type === 'warden') {
      const sculkMat = new THREE.MeshStandardMaterial({ color: 0x0b1f29, roughness: 0.72, metalness: 0.18 });
      const boneMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.45 });
      const glowMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0891b2, emissiveIntensity: 1.7 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.86, 0.78), sculkMat);
      head.position.set(0, 2.45, 0);
      const hornL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.65, 0.18), glowMat);
      hornL.position.set(-0.62, 2.85, 0);
      hornL.rotation.z = 0.28;
      const hornR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.65, 0.18), glowMat);
      hornR.position.set(0.62, 2.85, 0);
      hornR.rotation.z = -0.28;
      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.18, 0.72), sculkMat);
      torso.position.set(0, 1.48, 0);
      const core = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.54, 0.76), glowMat);
      core.position.set(0, 1.52, 0.02);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.14, 0.75), boneMat);
      rib.position.set(0, 1.85, 0);
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.25, 0.36), sculkMat);
      armL.position.set(-0.82, 1.4, 0.1);
      armL.name = 'armL';
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.25, 0.36), sculkMat);
      armR.position.set(0.82, 1.4, 0.1);
      armR.name = 'armR';
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.88, 0.45), sculkMat);
      legL.position.set(-0.32, 0.44, 0);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.88, 0.45), sculkMat);
      legR.position.set(0.32, 0.44, 0);
      legR.name = 'legR';
      group.add(head, hornL, hornR, torso, core, rib, armL, armR, legL, legR);
    } else if (type === 'iron_golem') {
      const ironMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.45, metalness: 0.42 });
      const vineMat = new THREE.MeshStandardMaterial({ color: 0x3f7a24, roughness: 0.85 });
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xb91c1c, emissiveIntensity: 1.0 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.65, 0.55), ironMat);
      head.position.set(0, 2.38, 0.06);
      const nose = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.14), ironMat);
      nose.position.set(0, 2.24, 0.38);
      const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.09, 0.05), eyeMat);
      eyes.position.set(0, 2.42, 0.34);
      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.96, 0.66), ironMat);
      torso.position.set(0, 1.62, 0);
      const waist = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.36, 0.48), ironMat);
      waist.position.set(0, 1.02, 0);
      const vine = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.22, 0.68), vineMat);
      vine.position.set(0, 1.72, 0);
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.32, 0.32), ironMat);
      armL.position.set(-0.74, 1.36, 0);
      armL.name = 'armL';
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.32, 0.32), ironMat);
      armR.position.set(0.74, 1.36, 0);
      armR.name = 'armR';
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.88, 0.38), ironMat);
      legL.position.set(-0.28, 0.44, 0);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.88, 0.38), ironMat);
      legR.position.set(0.28, 0.44, 0);
      legR.name = 'legR';
      group.add(head, nose, eyes, torso, waist, vine, armL, armR, legL, legR);
    } else if (type === 'enderman') {
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x15151a, roughness: 0.78 });
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0xe879f9, emissive: 0xc026d3, emissiveIntensity: 1.5 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), darkMat);
      head.position.set(0, 2.62, 0);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.03), eyeMat);
      eyeL.position.set(-0.11, 2.62, 0.22);
      const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.03), eyeMat);
      eyeR.position.set(0.11, 2.62, 0.22);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.8, 0.22), darkMat);
      body.position.set(0, 2.0, 0);
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.35, 0.1), darkMat);
      armL.position.set(-0.26, 1.72, 0.1);
      armL.name = 'armL';
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.35, 0.1), darkMat);
      armR.position.set(0.26, 1.72, 0.1);
      armR.name = 'armR';
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.12), darkMat);
      legL.position.set(-0.12, 0.8, 0);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.12), darkMat);
      legR.position.set(0.12, 0.8, 0);
      legR.name = 'legR';
      group.add(head, eyeL, eyeR, body, armL, armR, legL, legR);
    } else if (type === 'zombie') {
      const greenSkin = new THREE.MeshStandardMaterial({ color: 0x4a7c36, roughness: 0.82 });
      const blueShirt = new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.9 });
      const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.92 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), greenSkin);
      head.position.set(0, 1.5, 0);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.03), eyeMat);
      eyeL.position.set(-0.11, 1.52, 0.25);
      const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.03), eyeMat);
      eyeR.position.set(0.11, 1.52, 0.25);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.72, 0.26), blueShirt);
      body.position.set(0, 0.9, 0);
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.65), greenSkin);
      armL.position.set(-0.34, 1.12, 0.28);
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.65), greenSkin);
      armR.position.set(0.34, 1.12, 0.28);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.54, 0.22), pantsMat);
      legL.position.set(-0.13, 0.27, 0);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.54, 0.22), pantsMat);
      legR.position.set(0.13, 0.27, 0);
      legR.name = 'legR';
      group.add(head, eyeL, eyeR, body, armL, armR, legL, legR);
    } else if (type === 'skeleton') {
      const boneMat = new THREE.MeshStandardMaterial({ color: 0xe5e5e5, roughness: 0.65 });
      const bowMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.8 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.48), boneMat);
      head.position.set(0, 1.48, 0);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.72, 0.2), boneMat);
      body.position.set(0, 0.88, 0);
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.65, 0.12), boneMat);
      armL.position.set(-0.27, 0.94, 0.12);
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.62), boneMat);
      armR.position.set(0.27, 1.12, 0.28);
      const bow = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.58, 0.14), bowMat);
      bow.position.set(0.29, 1.14, 0.58);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.54, 0.14), boneMat);
      legL.position.set(-0.12, 0.27, 0);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.54, 0.14), boneMat);
      legR.position.set(0.12, 0.27, 0);
      legR.name = 'legR';
      group.add(head, body, armL, armR, bow, legL, legR);
    } else if (type === 'creeper') {
      const greenMat = new THREE.MeshStandardMaterial({ color: 0x228b22, roughness: 0.88 });
      const faceMat = new THREE.MeshBasicMaterial({ color: 0x0a0a0a });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), greenMat);
      head.position.set(0, 1.35, 0);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.03), faceMat);
      eyeL.position.set(-0.1, 1.42, 0.25);
      const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.03), faceMat);
      eyeR.position.set(0.1, 1.42, 0.25);
      const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.03), faceMat);
      mouth.position.set(0, 1.24, 0.25);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.7, 0.25), greenMat);
      body.position.set(0, 0.75, 0);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.22), greenMat);
      legL.position.set(-0.12, 0.2, 0.1);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.22), greenMat);
      legR.position.set(0.12, 0.2, -0.1);
      legR.name = 'legR';
      group.add(head, eyeL, eyeR, mouth, body, legL, legR);
    } else if (type === 'spider') {
      const spiderMat = new THREE.MeshStandardMaterial({ color: 0x271a14, roughness: 0.85 });
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.2 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.42), spiderMat);
      head.position.set(0, 0.35, 0.42);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.05), eyeMat);
      eye.position.set(0, 0.38, 0.63);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.42, 0.85), spiderMat);
      body.position.set(0, 0.35, -0.2);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.1, 0.12), spiderMat);
      legL.position.set(-0.55, 0.2, 0.05);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.1, 0.12), spiderMat);
      legR.position.set(0.55, 0.2, 0.05);
      legR.name = 'legR';
      group.add(head, eye, body, legL, legR);
    } else {
      const color = type === 'pig' ? 0xf08080 : type === 'cow' ? 0x654321 : type === 'sheep' ? 0xf1f5f9 : 0xeab308;
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.88 });
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.9 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.55, 0.92), mat);
      body.position.set(0, 0.55, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), mat);
      head.position.set(0, 0.82, 0.54);
      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.1), darkMat);
      snout.position.set(0, 0.74, 0.76);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.38, 0.18), mat);
      legL.position.set(-0.18, 0.19, 0.28);
      legL.name = 'legL';
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.38, 0.18), mat);
      legR.position.set(0.18, 0.19, -0.28);
      legR.name = 'legR';
      group.add(body, head, snout, legL, legR);
    }

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    return group;
  }

  public clearAll() {
    const cachedDropMats = new Set<THREE.Material>(this.itemDropMaterials.values());
    this.mobs.forEach(({ mesh }) => {
      this.scene.remove(mesh);
      disposeEntityObject(mesh, cachedDropMats);
    });
    this.mobs.clear();
    this.arrows.forEach(({ mesh }) => this.scene.remove(mesh));
    this.arrows.clear();
    this.fireballs.forEach(({ mesh }) => this.scene.remove(mesh));
    this.fireballs.clear();
    this.enderPearls.forEach(({ mesh }) => this.scene.remove(mesh));
    this.enderPearls.clear();
    this.remoteProjectiles.forEach(({ mesh }) => this.scene.remove(mesh));
    this.remoteProjectiles.clear();
    this.itemDrops.forEach(({ mesh }) => this.scene.remove(mesh));
    this.itemDrops.clear();
    this.primedTNTs.forEach((t) => this.scene.remove(t.mesh));
    this.primedTNTs.clear();
    this.fallingBlocks.forEach((f) => this.scene.remove(f.mesh));
    this.fallingBlocks.clear();
    for (const fx of this.transientFX) {
      this.scene.remove(fx.obj);
      disposeEntityObject(fx.obj, cachedDropMats);
    }
    this.transientFX.length = 0;
    this.activeParticles.length = 0;
    this.particlePoolMesh.count = 0;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearAll();
    this.scene.remove(this.particlePoolMesh);
    this.itemDropMaterials.forEach((mat) => {
      mat.map?.dispose();
      mat.dispose();
    });
    this.itemDropMaterials.clear();
    this.particleColors.clear();
    this.onDragonDefeated = undefined;
    this.onBossDefeated = undefined;
    this.onExplosion = undefined;
    this.onSplash = undefined;
    this.onMobSound = undefined;
    this.onSonicBoom = undefined;
    this.onFireballShoot = undefined;
    this.onBlocksChanged = undefined;
    this.onTntIgniteRequested = undefined;
  }

  private getItemDropMaterial(itemId: string): THREE.MeshStandardMaterial {
    const existing = this.itemDropMaterials.get(itemId);
    if (existing) return existing;
    const iconUrl = TextureManager.getItemIcon(itemId);
    const tex = new THREE.TextureLoader().load(iconUrl);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.55,
      metalness: 0.1,
    });
    this.itemDropMaterials.set(itemId, mat);
    return mat;
  }

  public upsertRemoteMob(rm: RemoteMobState): void {
    let entry = this.mobs.get(rm.id);
    if (!entry) {
      const entity: MobEntity = {
        id: rm.id,
        type: rm.type,
        x: rm.x,
        y: rm.y,
        z: rm.z,
        vx: rm.vx,
        vy: rm.vy,
        vz: rm.vz,
        yaw: rm.yaw,
        pitch: 0,
        health: rm.health,
        maxHealth: rm.maxHealth,
        isHostile: rm.isHostile,
        attackCooldown: 0,
        stateTimer: 0,
      };
      const mesh = this.createMobMesh(rm.type);
      mesh.position.set(rm.x, rm.y, rm.z);
      mesh.rotation.y = rm.yaw;
      this.scene.add(mesh);
      entry = {
        entity,
        mesh,
        hurtTimer: 0,
        walkPhase: Math.random() * 6,
        wasInWater: false,
        legL: mesh.getObjectByName('legL') || null,
        legR: mesh.getObjectByName('legR') || null,
        wingL: mesh.getObjectByName('wingL') || null,
        wingR: mesh.getObjectByName('wingR') || null,
        armL: mesh.getObjectByName('armL') || null,
        armR: mesh.getObjectByName('armR') || null,
        halo: mesh.getObjectByName('halo') || null,
        targetX: rm.x,
        targetY: rm.y,
        targetZ: rm.z,
        targetYaw: rm.yaw,
        lastHurtSeq: rm.hurtSeq,
      };
      this.mobs.set(rm.id, entry);
      return;
    }

    if (rm.hurtSeq > (entry.lastHurtSeq ?? 0)) {
      entry.lastHurtSeq = rm.hurtSeq;
      entry.hurtTimer = 0.22;
      this.spawnParticleBurst(entry.entity.x, entry.entity.y + 0.9, entry.entity.z, '#ef4444', 10);
    }

    entry.entity.health = rm.health;
    entry.entity.maxHealth = rm.maxHealth;
    entry.entity.vx = rm.vx;
    entry.entity.vy = rm.vy;
    entry.entity.vz = rm.vz;
    entry.targetX = rm.x;
    entry.targetY = rm.y;
    entry.targetZ = rm.z;
    entry.targetYaw = rm.yaw;
  }

  public removeRemoteMob(id: string): void {
    const entry = this.mobs.get(id);
    if (!entry) return;
    if (entry.entity.health <= 0) {
      this.spawnParticleBurst(entry.entity.x, entry.entity.y + 1.1, entry.entity.z, '#facc15', 16);
    }
    this.scene.remove(entry.mesh);
    disposeEntityObject(entry.mesh);
    this.mobs.delete(id);
  }

  public upsertRemoteProjectile(rp: RemoteProjectileState): void {
    let entry = this.remoteProjectiles.get(rp.id);
    if (!entry) {
      let mesh: THREE.Mesh;
      if (rp.kind === 'ender_pearl') {
        mesh = new THREE.Mesh(PEARL_GEOM, PEARL_MAT);
      } else if (rp.kind === 'sonic_boom') {
        mesh = new THREE.Mesh(SONIC_BOOM_GEOM, SONIC_BOOM_MAT);
        mesh.lookAt(rp.x + rp.vx, rp.y + rp.vy, rp.z + rp.vz);
      } else if (
        rp.kind === 'player_fireball' ||
        rp.kind === 'wither_skull' ||
        rp.kind === 'dragon_fireball'
      ) {
        const mat =
          rp.kind === 'player_fireball'
            ? PLAYER_FIREBALL_MAT
            : rp.kind === 'wither_skull'
            ? WITHER_SKULL_MAT
            : DRAGON_FIREBALL_MAT;
        mesh = new THREE.Mesh(FIREBALL_GEOM, mat);
      } else {
        mesh = new THREE.Mesh(ARROW_GEOM, rp.fromPlayer ? ARROW_PLAYER_MAT : ARROW_MOB_MAT);
        const spd = Math.hypot(rp.vx, rp.vy, rp.vz);
        if (spd > 0.1) {
          this.scratchDir.set(rp.vx / spd, rp.vy / spd, rp.vz / spd);
          mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
        }
      }
      mesh.position.set(rp.x, rp.y, rp.z);
      mesh.castShadow = true;
      this.scene.add(mesh);
      entry = {
        state: { ...rp },
        mesh,
        targetX: rp.x,
        targetY: rp.y,
        targetZ: rp.z,
        age: 0,
      };
      this.remoteProjectiles.set(rp.id, entry);
      if (rp.kind === 'sonic_boom') this.onSonicBoom?.();
      else if (rp.kind === 'player_fireball' || rp.kind === 'wither_skull' || rp.kind === 'dragon_fireball') {
        this.onFireballShoot?.();
      }
      return;
    }

    entry.state = { ...rp };
    entry.targetX = rp.x;
    entry.targetY = rp.y;
    entry.targetZ = rp.z;
  }

  public removeRemoteProjectile(id: string): void {
    const entry = this.remoteProjectiles.get(id);
    if (!entry) return;
    if (entry.state.kind === 'ender_pearl') {
      this.spawnParticleBurst(entry.state.x, entry.state.y, entry.state.z, '#a855f7', 14);
    } else if (
      entry.state.kind === 'player_fireball' ||
      entry.state.kind === 'wither_skull' ||
      entry.state.kind === 'dragon_fireball'
    ) {
      this.spawnParticleBurst(entry.state.x, entry.state.y, entry.state.z, '#f97316', 18);
      this.onExplosion?.(entry.state.x, entry.state.y, entry.state.z);
    } else {
      this.spawnParticleBurst(entry.state.x, entry.state.y, entry.state.z, '#d6d3d1', 4);
    }
    this.scene.remove(entry.mesh);
    this.remoteProjectiles.delete(id);
  }

  public upsertRemoteItemDrop(rd: RemoteItemDropState): void {
    let entry = this.itemDrops.get(rd.id);
    if (!entry) {
      const mat = this.getItemDropMaterial(rd.itemId);
      const mesh = new THREE.Mesh(ITEM_DROP_GEOM, mat);
      mesh.position.set(rd.x, rd.y + 0.2, rd.z);
      mesh.castShadow = true;
      this.scene.add(mesh);
      entry = {
        state: { ...rd },
        mesh,
        targetX: rd.x,
        targetY: rd.y,
        targetZ: rd.z,
        bobPhase: Math.random() * Math.PI * 2,
      };
      this.itemDrops.set(rd.id, entry);
      return;
    }
    entry.state = { ...rd };
    entry.targetX = rd.x;
    entry.targetY = rd.y;
    entry.targetZ = rd.z;
  }

  public removeRemoteItemDrop(id: string): void {
    const entry = this.itemDrops.get(id);
    if (!entry) return;
    this.scene.remove(entry.mesh);
    this.itemDrops.delete(id);
  }

  public spawnInitialPack(world: VoxelWorld, px: number, pz: number, _mode: GameMode) {
    this.clearAll();

    const hostiles: MobEntity['type'][] = ['creeper', 'spider', 'zombie', 'skeleton'];
    hostiles.forEach((type, idx) => {
      const angle = (idx / hostiles.length) * Math.PI * 2;
      const dist = 16 + Math.random() * 6;
      const sx = px + Math.cos(angle) * dist;
      const sz = pz + Math.sin(angle) * dist;
      const safe = world.findSafeDryLandSpawn(sx, sz);
      this.spawnMob(type, safe.x + 0.5, safe.y + 0.1, safe.z + 0.5);
    });

    const animals: MobEntity['type'][] = ['cow', 'pig', 'sheep', 'chicken'];
    animals.forEach((type, idx) => {
      const angle = (idx / animals.length) * Math.PI * 2 + 0.5;
      const dist = 9 + Math.random() * 5;
      const sx = px + Math.cos(angle) * dist;
      const sz = pz + Math.sin(angle) * dist;
      const safe = world.findSafeDryLandSpawn(sx, sz);
      this.spawnMob(type, safe.x + 0.5, safe.y + 0.1, safe.z + 0.5);
    });

    // Spawn a friendly Iron Golem guardian near spawn village area
    const golemSpot = world.findSafeDryLandSpawn(px + 6, pz + 6);
    this.spawnMob('iron_golem', golemSpot.x + 0.5, golemSpot.y + 0.1, golemSpot.z + 0.5);
  }

  public spawnFallingBlock(world: VoxelWorld, bx: number, by: number, bz: number, blockType: BlockType) {
    if (this.isMultiplayer) return;
    if (blockType !== BlockType.SAND && blockType !== BlockType.GRAVEL) return;
    const below = world.getBlock(bx, by - 1, bz);
    if (below !== BlockType.AIR && below !== BlockType.WATER) return;

    world.setBlock(bx, by, bz, BlockType.AIR);
    world.rebuildDirtyChunks();

    const id = Math.random().toString(36).substring(2, 9);
    const mat = blockType === BlockType.SAND ? SAND_FALL_MAT : GRAVEL_FALL_MAT;
    const mesh = new THREE.Mesh(FALL_BLOCK_GEOM, mat);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.fallingBlocks.set(id, { id, type: blockType, x: bx + 0.5, y: by, z: bz + 0.5, vy: 0, mesh });
  }

  public damageMob(id: string, dmg: number, knockDir?: THREE.Vector3): boolean {
    const entry = this.mobs.get(id);
    if (!entry) return false;
    const { entity, mesh } = entry;
    entity.health -= dmg;
    entity.provoked = true;
    entry.hurtTimer = 0.2;

    if (knockDir) {
      const kbScale = entity.type === 'iron_golem' || entity.type === 'warden' || entity.type === 'wither' ? 3.5 : 7.5;
      entity.vx += knockDir.x * kbScale;
      entity.vz += knockDir.z * kbScale;
      entity.vy = Math.max(entity.vy, entity.type === 'wither' || entity.type === 'ender_dragon' ? 1.5 : 4.6);
    }

    this.spawnParticleBurst(entity.x, entity.y + 0.9, entity.z, '#ef4444', 10);

    if (entity.health <= 0) {
      if (entity.type === 'ender_dragon' && this.onDragonDefeated) {
        this.onDragonDefeated();
      }
      if ((entity.type === 'ender_dragon' || entity.type === 'wither' || entity.type === 'warden') && this.onBossDefeated) {
        this.onBossDefeated(entity.type, entity.x, entity.y, entity.z);
      }
      this.spawnParticleBurst(entity.x, entity.y + 1.2, entity.z, '#facc15', 18);
      this.scene.remove(mesh);
      disposeEntityObject(mesh);
      this.mobs.delete(id);
      return true;
    }
    return false;
  }

  public igniteTNT(world: VoxelWorld, bx: number, by: number, bz: number) {
    world.setBlock(bx, by, bz, BlockType.AIR);
    world.rebuildDirtyChunks();

    const id = Math.random().toString(36).substring(2, 9);
    const mesh = new THREE.Mesh(TNT_GEOM, TNT_MAT_RED);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.primedTNTs.set(id, {
      id,
      x: bx + 0.5,
      y: by + 0.05,
      z: bz + 0.5,
      vx: (Math.random() - 0.5) * 1.4,
      vy: 3.8,
      vz: (Math.random() - 0.5) * 1.4,
      fuse: 2.4,
      mesh,
    });
  }

  /**
   * Visual-only primed TNT spawned from authoritative server tnt_primed events.
   */
  public spawnVisualPrimedTNT(world: VoxelWorld, bx: number, by: number, bz: number, fuseSec: number = 2.5) {
    if (world.getBlock(bx, by, bz) === BlockType.TNT) {
      world.applyNetworkBlocks([{ x: bx, y: by, z: bz, type: BlockType.AIR }], true);
    }

    const id = `net_${bx}_${by}_${bz}_${Date.now().toString(36)}`;
    const mesh = new THREE.Mesh(TNT_GEOM, TNT_MAT_RED);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.primedTNTs.set(id, {
      id,
      x: bx + 0.5,
      y: by + 0.05,
      z: bz + 0.5,
      vx: 0,
      vy: 3.2,
      vz: 0,
      fuse: fuseSec,
      mesh,
      remoteOnly: true,
    });
  }

  public triggerRemoteExplosionFX(
    x: number,
    y: number,
    z: number,
    radius: number,
    playerPos?: THREE.Vector3,
    onPlayerDamage?: (dmg: number, kb?: THREE.Vector3) => void
  ) {
    // Remove matching visual primed TNT mesh if still ticking
    this.primedTNTs.forEach((tnt, id) => {
      if (tnt.remoteOnly && Math.hypot(tnt.x - (x + 0.5), tnt.z - (z + 0.5)) < 2.2) {
        this.scene.remove(tnt.mesh);
        this.primedTNTs.delete(id);
      }
    });

    if (this.onExplosion) this.onExplosion(x + 0.5, y + 0.5, z + 0.5);
    this.spawnParticleBurst(x + 0.5, y + 0.5, z + 0.5, '#f97316', 28);

    if (!this.isMultiplayer && playerPos && onPlayerDamage) {
      const dist = Math.hypot(playerPos.x - (x + 0.5), playerPos.y - (y + 0.5), playerPos.z - (z + 0.5));
      if (dist < radius * 2.1) {
        const scale = Math.max(0, 1 - dist / (radius * 2.1));
        const kb = new THREE.Vector3(playerPos.x - (x + 0.5), 1.2, playerPos.z - (z + 0.5))
          .normalize()
          .multiplyScalar(10 * scale);
        onPlayerDamage(Math.max(1, Math.round(12 * scale)), kb);
      }
    }
  }

  public spawnPlayerArrow(origin: THREE.Vector3, dir: THREE.Vector3, fromPlayer: boolean = true) {
    const id = Math.random().toString(36).substring(2, 9);
    const speed = fromPlayer ? 29.0 : 21.0;
    const arrow: ArrowEntity = {
      id,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * speed,
      vy: dir.y * speed + (fromPlayer ? 1.4 : 2.1),
      vz: dir.z * speed,
      fromPlayer,
      lifetime: 6.0,
    };

    const mesh = new THREE.Mesh(ARROW_GEOM, fromPlayer ? ARROW_PLAYER_MAT : ARROW_MOB_MAT);
    mesh.position.copy(origin);
    this.scratchDir.set(arrow.vx, arrow.vy, arrow.vz).normalize();
    mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.arrows.set(id, { entity: arrow, mesh });
  }

  public throwEnderPearl(origin: THREE.Vector3, dir: THREE.Vector3, onLand: (pos: THREE.Vector3) => void) {
    const id = Math.random().toString(36).substring(2, 9);
    const speed = 22.0;
    const pearl: EnderPearlEntity = {
      id,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * speed,
      vy: dir.y * speed + 3.0,
      vz: dir.z * speed,
      lifetime: 5.0,
      onLand,
    };

    const mesh = new THREE.Mesh(PEARL_GEOM, PEARL_MAT);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.enderPearls.set(id, { entity: pearl, mesh });
  }

  public spawnFireball(
    kind: DragonFireballEntity['kind'],
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    fromPlayer: boolean = false
  ) {
    const id = Math.random().toString(36).substring(2, 9);
    const speed =
      kind === 'sonic_boom' ? 32.0 : kind === 'player_fireball' ? 28.0 : kind === 'wither_skull' ? 22.0 : 18.0;
    const fb: DragonFireballEntity = {
      id,
      kind,
      fromPlayer,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: dir.x * speed,
      vy: dir.y * speed,
      vz: dir.z * speed,
      radius: kind === 'sonic_boom' ? 0 : kind === 'player_fireball' ? 2.6 : kind === 'wither_skull' ? 2.4 : 2.8,
      damage: kind === 'player_fireball' ? 22 : kind === 'sonic_boom' ? 10 : 8,
      lifetime: 5.0,
    };

    const geom = kind === 'sonic_boom' ? SONIC_BOOM_GEOM : FIREBALL_GEOM;
    const mat =
      kind === 'sonic_boom'
        ? SONIC_BOOM_MAT
        : kind === 'player_fireball'
        ? PLAYER_FIREBALL_MAT
        : kind === 'wither_skull'
        ? WITHER_SKULL_MAT
        : DRAGON_FIREBALL_MAT;
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(origin);
    if (kind === 'sonic_boom') {
      mesh.lookAt(origin.x + dir.x, origin.y + dir.y, origin.z + dir.z);
    }
    this.scene.add(mesh);
    this.fireballs.set(id, { entity: fb, mesh });
    if (kind === 'sonic_boom') this.onSonicBoom?.();
    else this.onFireballShoot?.();
  }

  public spawnLightningBolt(
    world: VoxelWorld,
    tx: number,
    ty: number,
    tz: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (dmg: number, kb?: THREE.Vector3) => void
  ) {
    const boltGroup = new THREE.Group();
    const topY = ty + 28;
    const segments = 7;
    let curX = tx;
    let curZ = tz;
    for (let i = 0; i < segments; i++) {
      const y0 = topY - (i / segments) * 28;
      const y1 = topY - ((i + 1) / segments) * 28;
      const nextX = i === segments - 1 ? tx : tx + (Math.random() - 0.5) * 2.4;
      const nextZ = i === segments - 1 ? tz : tz + (Math.random() - 0.5) * 2.4;
      const midX = (curX + nextX) * 0.5;
      const midY = (y0 + y1) * 0.5;
      const midZ = (curZ + nextZ) * 0.5;
      const segLen = Math.hypot(nextX - curX, y1 - y0, nextZ - curZ);
      const segGeom = new THREE.BoxGeometry(0.24, segLen, 0.24);
      const segMesh = new THREE.Mesh(segGeom, LIGHTNING_MAT);
      segMesh.position.set(midX, midY, midZ);
      this.scratchDir.set(nextX - curX, y1 - y0, nextZ - curZ).normalize();
      segMesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
      boltGroup.add(segMesh);
      curX = nextX;
      curZ = nextZ;
    }
    this.scene.add(boltGroup);
    this.transientFX.push({ obj: boltGroup, life: 0.26, maxLife: 0.26 });

    this.spawnParticleBurst(tx, ty + 0.5, tz, '#67e8f9', 22);

    // In singleplayer, apply local mob shock, TNT ignition, and close-range self shock; in multiplayer the server handles authoritative damage
    if (!this.isMultiplayer) {
      const hitTargets: { id: string; dir: THREE.Vector3 }[] = [];
      this.mobs.forEach(({ entity }, id) => {
        if (entity.type === 'iron_golem') return;
        const d = Math.hypot(entity.x - tx, entity.y - ty, entity.z - tz);
        if (d < 5.2) {
          hitTargets.push({
            id,
            dir: new THREE.Vector3(entity.x - tx, 1, entity.z - tz).normalize(),
          });
        }
      });
      for (const h of hitTargets) {
        this.damageMob(h.id, 22, h.dir);
      }

      const distP = Math.hypot(playerPos.x - tx, playerPos.y - ty, playerPos.z - tz);
      if (distP > 3.0) {
        const bx = Math.floor(tx);
        const by = Math.floor(ty);
        const bz = Math.floor(tz);
        const hitBlock = world.getBlock(bx, by, bz);
        if (hitBlock === BlockType.TNT) {
          this.igniteTNT(world, bx, by, bz);
        }
      } else if (distP < 2.2) {
        onPlayerDamage(4);
      }
    }
  }

  public spawnGrappleBeam(start: THREE.Vector3, end: THREE.Vector3) {
    const geom = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const line = new THREE.Line(geom, GRAPPLE_MAT);
    this.scene.add(line);
    this.transientFX.push({ obj: line, life: 0.3, maxLife: 0.3 });
    this.spawnParticleBurst(end.x, end.y, end.z, '#38bdf8', 10);
  }

  public updateMobs(
    world: VoxelWorld,
    dt: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (dmg: number, knockback?: THREE.Vector3) => void,
    isHostileAllowed: boolean = true
  ) {
    this.updateParticles(dt);

    // Update short-lived 3D beam FX (lightning bolts, grapple lines)
    for (let i = this.transientFX.length - 1; i >= 0; i--) {
      const fx = this.transientFX[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        this.scene.remove(fx.obj);
        disposeEntityObject(fx.obj);
        this.transientFX.splice(i, 1);
      }
    }

    // Update Falling Sand & Gravel blocks under real gravity
    this.fallingBlocks.forEach((fb, id) => {
      fb.vy = Math.max(-32, fb.vy - PhysicsEngine.GRAVITY * dt);
      fb.y += fb.vy * dt;
      const fx = Math.floor(fb.x);
      const fz = Math.floor(fb.z);
      const belowBlock = world.getBlock(fx, Math.floor(fb.y - 0.02), fz);
      if (belowBlock !== BlockType.AIR && belowBlock !== BlockType.WATER) {
        const settleY = Math.floor(fb.y - 0.02) + 1;
        const oldAtSettle = world.getBlock(fx, settleY, fz);
        world.setBlock(fx, settleY, fz, fb.type);
        world.rebuildDirtyChunks();
        if (this.isMultiplayer && this.onBlocksChanged) {
          this.onBlocksChanged([{ x: fx, y: settleY, z: fz, type: fb.type, oldType: oldAtSettle }], 'gravity');
        }
        this.spawnParticleBurst(fb.x, settleY + 0.2, fb.z, '#d6cbb0', 5);
        this.scene.remove(fb.mesh);
        this.fallingBlocks.delete(id);
      } else {
        fb.mesh.position.set(fb.x, fb.y + 0.5, fb.z);
      }
    });

    // Update Primed TNT physics & detonation
    this.primedTNTs.forEach((tnt, id) => {
      tnt.fuse -= dt;
      tnt.vy -= PhysicsEngine.GRAVITY * dt;
      this.scratchPos.set(tnt.x, tnt.y, tnt.z);
      this.scratchVel.set(tnt.vx, tnt.vy, tnt.vz);
      const res = PhysicsEngine.moveEntity(world, this.scratchPos, this.scratchVel, 0.45, 0.98, dt, false);
      tnt.x = this.scratchPos.x;
      tnt.y = this.scratchPos.y;
      tnt.z = this.scratchPos.z;
      tnt.vx = res.inWater ? this.scratchVel.x * 0.8 + res.waterFlowX * dt : res.isGrounded ? this.scratchVel.x * 0.6 : this.scratchVel.x;
      tnt.vy = res.inWater ? this.scratchVel.y * 0.82 : this.scratchVel.y;
      tnt.vz = res.inWater ? this.scratchVel.z * 0.8 + res.waterFlowZ * dt : res.isGrounded ? this.scratchVel.z * 0.6 : this.scratchVel.z;

      tnt.mesh.position.set(tnt.x, tnt.y + 0.49, tnt.z);
      const flash = Math.floor(tnt.fuse * 10) % 2 === 0;
      tnt.mesh.material = flash ? TNT_MAT_FLASH : TNT_MAT_RED;

      if (tnt.fuse <= 0) {
        if (!tnt.remoteOnly && !this.isMultiplayer) {
          this.explodeAt(world, tnt.x, tnt.y + 0.5, tnt.z, 4.2, playerPos, onPlayerDamage);
        }
        this.scene.remove(tnt.mesh);
        this.primedTNTs.delete(id);
      }
    });

    // Interpolate 3D Item Drops (used in multiplayer)
    this.itemDrops.forEach((entry) => {
      entry.bobPhase += dt * 3.2;
      const alpha = 1 - Math.exp(-14 * dt);
      entry.state.x = THREE.MathUtils.lerp(entry.state.x, entry.targetX, alpha);
      entry.state.y = THREE.MathUtils.lerp(entry.state.y, entry.targetY, alpha);
      entry.state.z = THREE.MathUtils.lerp(entry.state.z, entry.targetZ, alpha);
      const bobOffset = Math.sin(entry.bobPhase) * 0.09 + 0.22;
      entry.mesh.position.set(entry.state.x, entry.state.y + bobOffset, entry.state.z);
      entry.mesh.rotation.y += dt * 2.2;
    });

    // Multiplayer mode: interpolate authoritative server mobs & projectiles and skip local AI
    if (this.isMultiplayer) {
      const alpha = 1 - Math.exp(-14 * dt);
      this.mobs.forEach((entry) => {
        const { entity, mesh } = entry;
        if (entry.hurtTimer > 0) {
          entry.hurtTimer = Math.max(0, entry.hurtTimer - dt);
          mesh.scale.setScalar(1 + entry.hurtTimer * 0.35);
        } else if (mesh.scale.x !== 1) {
          mesh.scale.setScalar(1);
        }
        if (entry.targetX !== undefined && entry.targetY !== undefined && entry.targetZ !== undefined) {
          entity.x = THREE.MathUtils.lerp(entity.x, entry.targetX, alpha);
          entity.y = THREE.MathUtils.lerp(entity.y, entry.targetY, alpha);
          entity.z = THREE.MathUtils.lerp(entity.z, entry.targetZ, alpha);
        }
        if (entry.targetYaw !== undefined) {
          const diff = Math.atan2(Math.sin(entry.targetYaw - entity.yaw), Math.cos(entry.targetYaw - entity.yaw));
          entity.yaw += diff * alpha;
        }
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        if (entity.type === 'ender_dragon') {
          entry.walkPhase += dt * 5.0;
          if (entry.wingL) entry.wingL.rotation.z = Math.sin(entry.walkPhase) * 0.38;
          if (entry.wingR) entry.wingR.rotation.z = -Math.sin(entry.walkPhase) * 0.38;
        } else if (entity.type === 'wither') {
          entry.walkPhase += dt * 4.2;
          if (entry.halo) entry.halo.rotation.y += dt * (entity.health < entity.maxHealth * 0.5 ? 5.2 : 2.6);
        } else {
          const horizSpeed = Math.hypot(entity.vx, entity.vz);
          if (horizSpeed > 0.25) {
            entry.walkPhase += dt * horizSpeed * 3.0;
            const swing = Math.sin(entry.walkPhase) * 0.45;
            if (entry.legL) entry.legL.rotation.x = swing;
            if (entry.legR) entry.legR.rotation.x = -swing;
            if (entry.armL) entry.armL.rotation.x = -swing * 0.8;
            if (entry.armR) entry.armR.rotation.x = swing * 0.8;
          }
        }
      });

      this.remoteProjectiles.forEach((entry) => {
        entry.age += dt;
        // Extrapolate smoothly between 20Hz patches and blend towards authoritative target
        entry.state.x = THREE.MathUtils.lerp(entry.state.x + entry.state.vx * dt, entry.targetX, alpha);
        entry.state.y = THREE.MathUtils.lerp(entry.state.y + entry.state.vy * dt, entry.targetY, alpha);
        entry.state.z = THREE.MathUtils.lerp(entry.state.z + entry.state.vz * dt, entry.targetZ, alpha);
        entry.mesh.position.set(entry.state.x, entry.state.y, entry.state.z);
        if (entry.state.kind === 'sonic_boom') {
          entry.mesh.scale.setScalar(1 + entry.age * 0.35);
        } else if (
          entry.state.kind === 'player_fireball' ||
          entry.state.kind === 'wither_skull' ||
          entry.state.kind === 'dragon_fireball'
        ) {
          entry.mesh.rotation.y += dt * 6;
        } else if (entry.state.kind === 'arrow' || entry.state.kind === 'mob_arrow') {
          const spd = Math.hypot(entry.state.vx, entry.state.vy, entry.state.vz);
          if (spd > 0.2) {
            this.scratchDir.set(entry.state.vx / spd, entry.state.vy / spd, entry.state.vz / spd);
            entry.mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          }
        }
      });
      return;
    }

    // Update Mobs (Singleplayer)
    this.mobs.forEach((entry, id) => {
      const { entity, mesh } = entry;

      if (entry.hurtTimer > 0) {
        entry.hurtTimer = Math.max(0, entry.hurtTimer - dt);
        mesh.scale.setScalar(1 + entry.hurtTimer * 0.35);
      } else if (mesh.scale.x !== 1) {
        mesh.scale.setScalar(1);
      }

      if (entity.type === 'ender_dragon') {
        entry.walkPhase += dt * 5.0;
        const dx = playerPos.x - entity.x;
        const dz = playerPos.z - entity.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        // Swoop / circle around player and fire dragon fireballs
        const orbitYaw = Math.atan2(dx, dz) + (dist < 14 ? 0.85 : 0);
        entity.yaw = Math.atan2(dx, dz);
        entity.vx = Math.sin(orbitYaw) * 9.0;
        entity.vz = Math.cos(orbitYaw) * 9.0;
        entity.vy = (playerPos.y + 10.5 - entity.y) * 0.75;

        entity.x += entity.vx * dt;
        entity.y += entity.vy * dt;
        entity.z += entity.vz * dt;
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        if (entry.wingL) entry.wingL.rotation.z = Math.sin(entry.walkPhase) * 0.38;
        if (entry.wingR) entry.wingR.rotation.z = -Math.sin(entry.walkPhase) * 0.38;

        if (entity.attackCooldown > 0) entity.attackCooldown -= dt;
        if (isHostileAllowed && dist < 4.5 && entity.attackCooldown <= 0) {
          this.scratchKb.set(dx, 2, dz).normalize().multiplyScalar(8);
          onPlayerDamage(8, this.scratchKb);
          entity.attackCooldown = 2.0;
        } else if (isHostileAllowed && dist < 38 && dist >= 6 && entity.attackCooldown <= 0) {
          this.scratchAim.set(dx, playerPos.y + 1.0 - entity.y, dz).normalize();
          this.scratchPos.set(entity.x, entity.y - 0.3, entity.z);
          this.spawnFireball('dragon_fireball', this.scratchPos, this.scratchAim, false);
          entity.attackCooldown = 3.1;
        }
        return;
      }

      if (entity.type === 'wither') {
        entry.walkPhase += dt * 4.2;
        if (entry.halo) entry.halo.rotation.y += dt * (entity.health < entity.maxHealth * 0.5 ? 5.2 : 2.6);
        const dx = playerPos.x - entity.x;
        const dz = playerPos.z - entity.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        entity.yaw = Math.atan2(dx, dz);

        const enraged = entity.health < entity.maxHealth * 0.5;
        const hoverY = playerPos.y + (enraged ? 4.2 : 6.0) + Math.sin(entry.walkPhase * 0.6) * 0.8;
        const moveAng = entity.yaw + (dist < 10 ? 1.15 : 0.25);
        entity.vx = Math.sin(moveAng) * (enraged ? 7.5 : 5.2);
        entity.vz = Math.cos(moveAng) * (enraged ? 7.5 : 5.2);
        entity.vy = (hoverY - entity.y) * 1.6;

        entity.x += entity.vx * dt;
        entity.y += entity.vy * dt;
        entity.z += entity.vz * dt;
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        if (entity.attackCooldown > 0) entity.attackCooldown -= dt;
        if (isHostileAllowed && dist < 36 && entity.attackCooldown <= 0) {
          this.scratchAim.set(dx, playerPos.y + 1.1 - (entity.y + 2.0), dz).normalize();
          this.scratchPos.set(entity.x, entity.y + 2.0, entity.z);
          this.spawnFireball('wither_skull', this.scratchPos, this.scratchAim, false);
          entity.attackCooldown = enraged ? 1.45 : 2.35;
        }
        return;
      }

      const dx = playerPos.x - entity.x;
      const dz = playerPos.z - entity.z;
      const distSq = dx * dx + dz * dz;
      // Pause distant mob physics beyond 46 blocks so render thread stays silky smooth
      if (distSq > 46 * 46) return;
      const dist = Math.sqrt(distSq);

      if (dist < 18 && Math.random() < 0.004 && this.onMobSound) {
        this.onMobSound(entity.type);
      }

      if (entity.type === 'iron_golem') {
        // Friendly protector: hunts nearest hostile mob!
        let nearestHostile: { id: string; mob: MobEntity; d: number } | null = null;
        this.mobs.forEach((other, otherId) => {
          if (!other.entity.isHostile || other.entity.health <= 0) return;
          const od = Math.hypot(other.entity.x - entity.x, other.entity.y - entity.y, other.entity.z - entity.z);
          if (od < 22 && (!nearestHostile || od < nearestHostile.d)) {
            nearestHostile = { id: otherId, mob: other.entity, d: od };
          }
        });

        if (nearestHostile) {
          const target = (nearestHostile as { id: string; mob: MobEntity; d: number });
          const tx = target.mob.x - entity.x;
          const tz = target.mob.z - entity.z;
          entity.yaw = Math.atan2(tx, tz);
          entity.vx += (Math.sin(entity.yaw) * 4.4 - entity.vx) * Math.min(1, 7 * dt);
          entity.vz += (Math.cos(entity.yaw) * 4.4 - entity.vz) * Math.min(1, 7 * dt);
          if (target.d < 2.4 && entity.attackCooldown <= 0) {
            this.scratchKb.set(tx, 0, tz).normalize();
            this.damageMob(target.id, 14, this.scratchKb);
            const victim = this.mobs.get(target.id);
            if (victim) victim.entity.vy = 11.5;
            this.spawnParticleBurst(target.mob.x, target.mob.y + 1, target.mob.z, '#e2e8f0', 8);
            entity.attackCooldown = 1.25;
            if (this.onMobSound) this.onMobSound('iron_golem');
          }
        } else {
          entity.stateTimer -= dt;
          if (entity.stateTimer <= 0) {
            entity.stateTimer = 2.5 + Math.random() * 3.0;
            entity.yaw += (Math.random() - 0.5) * Math.PI;
            entity.targetX = Math.sin(entity.yaw) * 1.4;
            entity.targetZ = Math.cos(entity.yaw) * 1.4;
          }
          entity.vx += ((entity.targetX || 0) - entity.vx) * Math.min(1, 5 * dt);
          entity.vz += ((entity.targetZ || 0) - entity.vz) * Math.min(1, 5 * dt);
        }
      } else if (entity.isHostile && isHostileAllowed && dist < 26.0 && (entity.type !== 'enderman' || entity.provoked || dist < 6)) {
        entity.targetPlayer = true;
        entity.yaw = Math.atan2(dx, dz);

        if (entity.type === 'skeleton' && dist < 18.0 && dist > 3.5) {
          const strafe = Math.sin(entity.stateTimer * 2) * 1.6;
          entity.vx += (Math.cos(entity.yaw) * strafe - entity.vx) * 4 * dt;
          entity.vz += (-Math.sin(entity.yaw) * strafe - entity.vz) * 4 * dt;
          if (entity.attackCooldown <= 0) {
            this.scratchAim.set(dx, playerPos.y + 1.2 - (entity.y + 1.4), dz).normalize();
            this.scratchPos.set(entity.x, entity.y + 1.4, entity.z);
            this.spawnPlayerArrow(this.scratchPos, this.scratchAim, false);
            entity.attackCooldown = 2.0;
          }
        } else if (entity.type === 'warden') {
          const speed = 4.5;
          entity.vx += (Math.sin(entity.yaw) * speed - entity.vx) * Math.min(1, 7 * dt);
          entity.vz += (Math.cos(entity.yaw) * speed - entity.vz) * Math.min(1, 7 * dt);
          if (dist < 2.6 && Math.abs(playerPos.y - entity.y) < 2.8 && entity.attackCooldown <= 0) {
            this.scratchKb.set(dx, 0.7, dz).normalize().multiplyScalar(10.0);
            onPlayerDamage(10, this.scratchKb);
            entity.attackCooldown = 1.45;
          } else if (dist >= 5.0 && dist < 24.0 && entity.attackCooldown <= 0) {
            this.scratchAim.set(dx, playerPos.y + 1.0 - (entity.y + 1.6), dz).normalize();
            this.scratchPos.set(entity.x, entity.y + 1.6, entity.z);
            this.spawnFireball('sonic_boom', this.scratchPos, this.scratchAim, false);
            entity.attackCooldown = 3.6;
          }
        } else {
          const speed = entity.type === 'spider' ? 5.2 : entity.type === 'enderman' ? 6.2 : 3.9;
          const targetVx = Math.sin(entity.yaw) * speed;
          const targetVz = Math.cos(entity.yaw) * speed;
          entity.vx += (targetVx - entity.vx) * Math.min(1, 8 * dt);
          entity.vz += (targetVz - entity.vz) * Math.min(1, 8 * dt);

          if (dist < 1.9 && Math.abs(playerPos.y - entity.y) < 2.2 && entity.attackCooldown <= 0) {
            const dmg = entity.type === 'creeper' ? 14 : entity.type === 'enderman' ? 7 : 4;
            this.scratchKb.set(dx, 0.5, dz).normalize().multiplyScalar(6.5);
            onPlayerDamage(dmg, this.scratchKb);
            entity.attackCooldown = 1.1;
            if (entity.type === 'creeper') {
              this.explodeAt(world, entity.x, entity.y + 0.5, entity.z, 3.8, playerPos, onPlayerDamage);
              this.scene.remove(mesh);
              disposeEntityObject(mesh);
              this.mobs.delete(id);
              return;
            }
          }
        }
      } else {
        entity.stateTimer -= dt;
        if (entity.stateTimer <= 0) {
          entity.stateTimer = 2.0 + Math.random() * 3.5;
          if (Math.random() < 0.65) {
            entity.yaw += (Math.random() - 0.5) * Math.PI * 1.4;
            const wSpeed = entity.provoked ? 4.8 : 1.7;
            entity.targetX = Math.sin(entity.yaw) * wSpeed;
            entity.targetZ = Math.cos(entity.yaw) * wSpeed;
          } else {
            entity.targetX = 0;
            entity.targetZ = 0;
          }
        }
        entity.vx += ((entity.targetX || 0) - entity.vx) * Math.min(1, 5 * dt);
        entity.vz += ((entity.targetZ || 0) - entity.vz) * Math.min(1, 5 * dt);
      }

      if (entity.attackCooldown > 0) entity.attackCooldown -= dt;

      this.scratchPos.set(entity.x, entity.y, entity.z);
      this.scratchVel.set(entity.vx, Math.max(-35, entity.vy - PhysicsEngine.GRAVITY * dt), entity.vz);
      const mobHalfWidth = entity.type === 'warden' || entity.type === 'iron_golem' ? 0.55 : 0.35;
      const mobHeight = entity.type === 'warden' || entity.type === 'iron_golem' ? 2.6 : 1.8;
      const res = PhysicsEngine.moveEntity(world, this.scratchPos, this.scratchVel, mobHalfWidth, mobHeight, dt, false);

      if (res.hitWall && res.isGrounded) {
        this.scratchVel.y = 8.2;
      }

      if (res.inWater) {
        if (!entry.wasInWater) {
          if (dist < 28 && this.onSplash) this.onSplash(this.scratchPos.x, this.scratchPos.y + 0.5, this.scratchPos.z, 0.72, false);
        }
        this.scratchVel.x = this.scratchVel.x * Math.exp(-2.8 * dt) + res.waterFlowX * 2.0 * dt;
        this.scratchVel.z = this.scratchVel.z * Math.exp(-2.8 * dt) + res.waterFlowZ * 2.0 * dt;
        const buoy = PhysicsEngine.GRAVITY * 1.25 * res.waterSubmersion;
        this.scratchVel.y = (this.scratchVel.y + buoy * dt) * Math.exp(-3.5 * dt);
        if (res.hitWall) this.scratchVel.y = Math.max(this.scratchVel.y, 4.5);
      } else if (entry.wasInWater && this.scratchVel.y > 0.8) {
        if (dist < 28 && this.onSplash) this.onSplash(this.scratchPos.x, this.scratchPos.y + 0.4, this.scratchPos.z, 0.48, true);
      }
      entry.wasInWater = res.inWater;

      const horizSpeed = Math.hypot(this.scratchVel.x, this.scratchVel.z);
      if (horizSpeed > 0.25) {
        entry.walkPhase += dt * horizSpeed * 3.0;
        const swing = Math.sin(entry.walkPhase) * 0.45;
        if (entry.legL) entry.legL.rotation.x = swing;
        if (entry.legR) entry.legR.rotation.x = -swing;
        if (entry.armL) entry.armL.rotation.x = -swing * 0.8;
        if (entry.armR) entry.armR.rotation.x = swing * 0.8;
      }

      entity.x = this.scratchPos.x;
      entity.y = this.scratchPos.y;
      entity.z = this.scratchPos.z;
      entity.vx = this.scratchVel.x;
      entity.vy = this.scratchVel.y;
      entity.vz = this.scratchVel.z;

      mesh.position.set(entity.x, entity.y, entity.z);
      mesh.rotation.y = entity.yaw;
    });

    // Update Dragon Fireballs, Wither Skulls, Player Fireballs & Warden Sonic Booms
    this.fireballs.forEach(({ entity, mesh }, id) => {
      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;
      mesh.position.set(entity.x, entity.y, entity.z);
      if (entity.kind !== 'sonic_boom') {
        mesh.rotation.y += dt * 6;
      } else {
        mesh.scale.setScalar(1 + (5.0 - entity.lifetime) * 0.35);
      }
      entity.lifetime -= dt;

      if (Math.random() < 0.32) {
        const trailCol =
          entity.kind === 'sonic_boom'
            ? '#22d3ee'
            : entity.kind === 'player_fireball'
            ? '#f97316'
            : entity.kind === 'wither_skull'
            ? '#38bdf8'
            : '#d946ef';
        this.spawnParticleBurst(entity.x, entity.y, entity.z, trailCol, 2);
      }

      // Check player hit for enemy projectiles
      if (!entity.fromPlayer && isHostileAllowed) {
        const pDist = Math.hypot(playerPos.x - entity.x, playerPos.y + 1.0 - entity.y, playerPos.z - entity.z);
        if (pDist < (entity.kind === 'sonic_boom' ? 1.4 : 1.1)) {
          if (entity.radius > 0) {
            this.explodeAt(world, entity.x, entity.y, entity.z, entity.radius, playerPos, onPlayerDamage);
          } else {
            this.scratchKb.set(entity.vx, 3.0, entity.vz).normalize().multiplyScalar(10);
            onPlayerDamage(entity.damage, this.scratchKb);
          }
          this.scene.remove(mesh);
          this.fireballs.delete(id);
          return;
        }
      }

      // Check mob hit for player fireballs
      if (entity.fromPlayer) {
        let hitMob = false;
        this.mobs.forEach(({ entity: mob }) => {
          if (hitMob || mob.type === 'iron_golem') return;
          const mDist = Math.hypot(mob.x - entity.x, mob.y + 1.0 - entity.y, mob.z - entity.z);
          if (mDist < 1.8) {
            this.explodeAt(world, entity.x, entity.y, entity.z, entity.radius, playerPos, onPlayerDamage);
            this.scene.remove(mesh);
            this.fireballs.delete(id);
            hitMob = true;
          }
        });
        if (hitMob) return;
      }

      // Check terrain impact (sonic boom passes through walls!)
      if (entity.kind !== 'sonic_boom') {
        const hitBlock = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
        if (hitBlock !== BlockType.AIR && hitBlock !== BlockType.WATER) {
          this.explodeAt(world, entity.x, entity.y, entity.z, entity.radius, playerPos, onPlayerDamage);
          this.scene.remove(mesh);
          this.fireballs.delete(id);
          return;
        }
      }

      if (entity.lifetime <= 0) {
        this.scene.remove(mesh);
        this.fireballs.delete(id);
      }
    });

    // Update Arrows
    this.arrows.forEach(({ entity, mesh }, id) => {
      const curBlock = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
      const inWater = curBlock === BlockType.WATER;
      const drag = Math.exp((inWater ? -4.5 : -0.3) * dt);

      entity.vx *= drag;
      entity.vz *= drag;
      entity.vy = (entity.vy - 18.0 * dt) * drag;

      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;
      mesh.position.set(entity.x, entity.y, entity.z);

      const spd = Math.hypot(entity.vx, entity.vy, entity.vz);
      if (spd > 0.2) {
        this.scratchDir.set(entity.vx / spd, entity.vy / spd, entity.vz / spd);
        mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
      }

      entity.lifetime -= dt;

      const hitBlock = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
      if (hitBlock !== BlockType.AIR && hitBlock !== BlockType.WATER) {
        this.spawnParticleBurst(entity.x, entity.y, entity.z, '#d6d3d1', 4);
        this.scene.remove(mesh);
        this.arrows.delete(id);
        return;
      }

      if (entity.fromPlayer) {
        let hitTarget = false;
        this.mobs.forEach(({ entity: mob }, mobId) => {
          if (hitTarget) return;
          const hitDist = Math.hypot(mob.x - entity.x, mob.y + 0.9 - entity.y, mob.z - entity.z);
          if (hitDist < 1.35) {
            this.scratchKb.set(entity.vx, 0, entity.vz).normalize();
            this.damageMob(mobId, 8, this.scratchKb);
            this.scene.remove(mesh);
            this.arrows.delete(id);
            hitTarget = true;
          }
        });
        if (hitTarget) return;
      } else if (isHostileAllowed) {
        const playerDist = Math.hypot(playerPos.x - entity.x, playerPos.y + 1.0 - entity.y, playerPos.z - entity.z);
        if (playerDist < 0.85) {
          this.scratchKb.set(entity.vx, 0.4, entity.vz).normalize().multiplyScalar(5.5);
          onPlayerDamage(4, this.scratchKb);
          this.scene.remove(mesh);
          this.arrows.delete(id);
          return;
        }
      }

      if (entity.lifetime <= 0) {
        this.scene.remove(mesh);
        this.arrows.delete(id);
      }
    });

    // Update Ender Pearls
    this.enderPearls.forEach(({ entity, mesh }, id) => {
      const drag = Math.exp(-0.22 * dt);
      entity.vx *= drag;
      entity.vz *= drag;
      entity.vy -= 22.0 * dt;
      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;
      mesh.position.set(entity.x, entity.y, entity.z);
      entity.lifetime -= dt;

      const block = world.getBlock(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
      if ((block !== BlockType.AIR && block !== BlockType.WATER) || entity.lifetime <= 0) {
        this.scratchPos.set(entity.x, entity.y + 0.5, entity.z);
        entity.onLand(this.scratchPos);
        this.spawnParticleBurst(entity.x, entity.y, entity.z, '#a855f7', 16);
        this.scene.remove(mesh);
        this.enderPearls.delete(id);
      }
    });
  }

  public explodeAt(
    world: VoxelWorld,
    x: number,
    y: number,
    z: number,
    radius: number = 3.5,
    playerPos?: THREE.Vector3,
    onPlayerDamage?: (dmg: number, kb?: THREE.Vector3) => void
  ) {
    if (this.onExplosion) this.onExplosion(x, y, z);

    const rInt = Math.ceil(radius);
    const rSq = radius * radius;
    const craterChanges: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[] = [];
    for (let dx = -rInt; dx <= rInt; dx++) {
      for (let dy = -rInt; dy <= rInt; dy++) {
        for (let dz = -rInt; dz <= rInt; dz++) {
          if (dx * dx + dy * dy + dz * dz <= rSq) {
            const bx = Math.floor(x + dx);
            const by = Math.floor(y + dy);
            const bz = Math.floor(z + dz);
            if (by <= 0) continue;
            if (this.isMultiplayer && by <= 4) continue;
            const blk = world.getBlock(bx, by, bz);
            if (blk !== BlockType.AIR && blk !== BlockType.BEDROCK && blk !== BlockType.OBSIDIAN) {
              world.setBlock(bx, by, bz, BlockType.AIR);
              if (this.isMultiplayer) {
                craterChanges.push({ x: bx, y: by, z: bz, type: BlockType.AIR, oldType: blk });
              }
            }
          }
        }
      }
    }
    world.rebuildDirtyChunks();
    if (this.isMultiplayer && craterChanges.length > 0 && this.onBlocksChanged) {
      this.onBlocksChanged(craterChanges, 'build');
    }
    this.spawnParticleBurst(x, y, z, '#f97316', 28);

    if (playerPos && onPlayerDamage) {
      const dist = Math.hypot(playerPos.x - x, playerPos.y - y, playerPos.z - z);
      if (dist < radius * 1.8) {
        const scale = Math.max(0, 1 - dist / (radius * 1.8));
        const kb = new THREE.Vector3(playerPos.x - x, 1.2, playerPos.z - z).normalize().multiplyScalar(11 * scale);
        onPlayerDamage(Math.max(2, Math.round(14 * scale)), kb);
      }
    }

    const toHit: { id: string; dmg: number; dir: THREE.Vector3 }[] = [];
    this.mobs.forEach(({ entity }, id) => {
      const dist = Math.hypot(entity.x - x, entity.y - y, entity.z - z);
      if (dist < radius * 1.8) {
        const scale = Math.max(0, 1 - dist / (radius * 1.8));
        toHit.push({
          id,
          dmg: Math.max(2, Math.round(18 * scale)),
          dir: new THREE.Vector3(entity.x - x, 1, entity.z - z).normalize(),
        });
      }
    });
    for (const h of toHit) {
      this.damageMob(h.id, h.dmg, h.dir);
    }
  }

  public spawnParticleBurst(x: number, y: number, z: number, color: string, count: number = 10) {
    if (this.activeParticles.length >= MAX_PARTICLES) return;

    let col = this.particleColors.get(color);
    if (!col) {
      col = new THREE.Color(color);
      this.particleColors.set(color, col);
    }

    const available = MAX_PARTICLES - this.activeParticles.length;
    const spawnCount = Math.min(count, 24, available);
    for (let i = 0; i < spawnCount; i++) {
      this.activeParticles.push({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 6.5,
        vy: Math.random() * 5.0 + 1.5,
        vz: (Math.random() - 0.5) * 6.5,
        life: 0.45 + Math.random() * 0.25,
        color: col,
      });
    }
  }

  public updateParticles(dt: number) {
    const active = this.activeParticles;
    if (active.length === 0) {
      if (this.particlePoolMesh.count !== 0) {
        this.particlePoolMesh.count = 0;
      }
      return;
    }

    let i = active.length - 1;
    while (i >= 0) {
      const p = active[i];
      p.life -= dt;
      if (p.life <= 0) {
        active[i] = active[active.length - 1];
        active.pop();
      } else {
        p.vy -= 18.0 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
      i--;
    }

    const len = active.length;
    this.particlePoolMesh.count = len;
    if (len > 0) {
      const dummy = this.particleDummy;
      for (let j = 0; j < len; j++) {
        const p = active[j];
        dummy.position.set(p.x, p.y, p.z);
        dummy.updateMatrix();
        this.particlePoolMesh.setMatrixAt(j, dummy.matrix);
        this.particlePoolMesh.setColorAt(j, p.color);
      }
      this.particlePoolMesh.instanceMatrix.needsUpdate = true;
      if (this.particlePoolMesh.instanceColor) this.particlePoolMesh.instanceColor.needsUpdate = true;
    }
  }
}
