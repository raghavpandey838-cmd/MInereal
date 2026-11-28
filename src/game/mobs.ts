/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { MobEntity, ArrowEntity, EnderPearlEntity, DragonFireballEntity, GameMode, BlockType } from './types';
import { VoxelWorld } from './world';
import { PhysicsEngine } from './physics';

interface ParticleItem {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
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

const PARTICLE_GEOM = new THREE.BoxGeometry(0.11, 0.11, 0.11);
const ARROW_GEOM = new THREE.CylinderGeometry(0.032, 0.032, 0.7);
const PEARL_GEOM = new THREE.SphereGeometry(0.18, 8, 8);
const TNT_GEOM = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const FALL_BLOCK_GEOM = new THREE.BoxGeometry(0.98, 0.98, 0.98);
const UP_AXIS = new THREE.Vector3(0, 1, 0);

export class EntityManager {
  public scene: THREE.Scene;
  public mobs: Map<
    string,
    { entity: MobEntity; mesh: THREE.Group; hurtTimer: number; walkPhase: number; wasInWater: boolean }
  > = new Map();
  public arrows: Map<string, { entity: ArrowEntity; mesh: THREE.Mesh }> = new Map();
  public enderPearls: Map<string, { entity: EnderPearlEntity; mesh: THREE.Mesh }> = new Map();
  public fireballs: Map<string, { entity: DragonFireballEntity; mesh: THREE.Mesh }> = new Map();
  public primedTNTs: Map<string, PrimedTNT> = new Map();
  public fallingBlocks: Map<string, FallingBlock> = new Map();
  public particles: THREE.Group;
  private activeParticles: ParticleItem[] = [];
  private particleMaterials: Map<string, THREE.MeshBasicMaterial> = new Map();
  private scratchPos = new THREE.Vector3();
  private scratchVel = new THREE.Vector3();
  private scratchDir = new THREE.Vector3();
  public onDragonDefeated?: () => void;
  public onExplosion?: (x: number, y: number, z: number) => void;
  public onSplash?: (x: number, y: number, z: number, intensity: number) => void;
  public onMobSound?: (type: MobEntity['type']) => void;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.particles = new THREE.Group();
    this.scene.add(this.particles);
  }

  public spawnMob(type: MobEntity['type'], x: number, y: number, z: number): MobEntity {
    const id = Math.random().toString(36).substring(2, 9);
    const isHostile = ['zombie', 'skeleton', 'creeper', 'spider', 'enderman', 'ender_dragon'].includes(type);
    const maxHealth = type === 'ender_dragon' ? 200 : type === 'enderman' ? 40 : 20;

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

    this.mobs.set(id, { entity, mesh, hurtTimer: 0, walkPhase: Math.random() * 6, wasInWater: false });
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

  public spawnInitialPack(world: VoxelWorld, px: number, pz: number, _mode: GameMode) {
    this.mobs.forEach(({ mesh }) => this.scene.remove(mesh));
    this.mobs.clear();
    this.arrows.forEach(({ mesh }) => this.scene.remove(mesh));
    this.arrows.clear();
    this.primedTNTs.forEach((t) => this.scene.remove(t.mesh));
    this.primedTNTs.clear();
    this.fallingBlocks.forEach((f) => this.scene.remove(f.mesh));
    this.fallingBlocks.clear();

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
  }

  public spawnFallingBlock(world: VoxelWorld, bx: number, by: number, bz: number, blockType: BlockType) {
    if (blockType !== BlockType.SAND && blockType !== BlockType.GRAVEL) return;
    const below = world.getBlock(bx, by - 1, bz);
    if (below !== BlockType.AIR && below !== BlockType.WATER) return;

    world.setBlock(bx, by, bz, BlockType.AIR);
    world.rebuildDirtyChunks();

    const id = Math.random().toString(36).substring(2, 9);
    const mat = new THREE.MeshStandardMaterial({
      color: blockType === BlockType.SAND ? 0xe3d6a3 : 0x777271,
      roughness: 0.92,
    });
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
      entity.vx += knockDir.x * 7.5;
      entity.vz += knockDir.z * 7.5;
      entity.vy = Math.max(entity.vy, 4.6);
    }

    this.spawnParticleBurst(entity.x, entity.y + 0.9, entity.z, '#ef4444', 10);

    if (entity.health <= 0) {
      if (entity.type === 'ender_dragon' && this.onDragonDefeated) {
        this.onDragonDefeated();
      }
      this.scene.remove(mesh);
      this.mobs.delete(id);
      return true;
    }
    return false;
  }

  public igniteTNT(world: VoxelWorld, bx: number, by: number, bz: number) {
    world.setBlock(bx, by, bz, BlockType.AIR);
    world.rebuildDirtyChunks();

    const id = Math.random().toString(36).substring(2, 9);
    const mat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.7 });
    const mesh = new THREE.Mesh(TNT_GEOM, mat);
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

    const mat = new THREE.MeshStandardMaterial({
      color: fromPlayer ? 0xa16207 : 0xe5e5e5,
      roughness: 0.6,
      metalness: 0.2,
    });
    const mesh = new THREE.Mesh(ARROW_GEOM, mat);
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

    const mat = new THREE.MeshStandardMaterial({
      color: 0x059669,
      emissive: 0x064e3b,
      roughness: 0.2,
      metalness: 0.3,
    });
    const mesh = new THREE.Mesh(PEARL_GEOM, mat);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.enderPearls.set(id, { entity: pearl, mesh });
  }

  public updateMobs(
    world: VoxelWorld,
    dt: number,
    playerPos: THREE.Vector3,
    onPlayerDamage: (dmg: number, knockback?: THREE.Vector3) => void,
    isHostileAllowed: boolean = true
  ) {
    this.updateParticles(dt);

    // Update Falling Sand & Gravel blocks under real gravity
    this.fallingBlocks.forEach((fb, id) => {
      fb.vy = Math.max(-32, fb.vy - PhysicsEngine.GRAVITY * dt);
      fb.y += fb.vy * dt;
      const belowBlock = world.getBlock(Math.floor(fb.x), Math.floor(fb.y - 0.02), Math.floor(fb.z));
      if (belowBlock !== BlockType.AIR && belowBlock !== BlockType.WATER) {
        const settleY = Math.floor(fb.y - 0.02) + 1;
        world.setBlock(Math.floor(fb.x), settleY, Math.floor(fb.z), fb.type);
        world.rebuildDirtyChunks();
        this.spawnParticleBurst(fb.x, settleY + 0.2, fb.z, '#d6cbb0', 5);
        this.scene.remove(fb.mesh);
        (fb.mesh.material as THREE.Material).dispose();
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
      const m = tnt.mesh.material as THREE.MeshStandardMaterial;
      m.color.setHex(flash ? 0xffffff : 0xdc2626);
      m.emissive.setHex(flash ? 0x991b1b : 0x000000);

      if (tnt.fuse <= 0) {
        this.explodeAt(world, tnt.x, tnt.y + 0.5, tnt.z, 4.2, playerPos, onPlayerDamage);
        this.scene.remove(tnt.mesh);
        (tnt.mesh.material as THREE.Material).dispose();
        this.primedTNTs.delete(id);
      }
    });

    // Update Mobs
    this.mobs.forEach((entry, id) => {
      const { entity, mesh } = entry;

      if (entry.hurtTimer > 0) {
        entry.hurtTimer = Math.max(0, entry.hurtTimer - dt);
        mesh.scale.setScalar(1 + entry.hurtTimer * 0.35);
      } else {
        mesh.scale.setScalar(1);
      }

      if (entity.type === 'ender_dragon') {
        entry.walkPhase += dt * 5.0;
        const dx = playerPos.x - entity.x;
        const dz = playerPos.z - entity.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        entity.yaw = Math.atan2(dx, dz);
        entity.vx = Math.sin(entity.yaw) * 8.0;
        entity.vz = Math.cos(entity.yaw) * 8.0;
        entity.vy = (playerPos.y + 11 - entity.y) * 0.6;

        entity.x += entity.vx * dt;
        entity.y += entity.vy * dt;
        entity.z += entity.vz * dt;
        mesh.position.set(entity.x, entity.y, entity.z);
        mesh.rotation.y = entity.yaw;

        const wL = mesh.getObjectByName('wingL');
        const wR = mesh.getObjectByName('wingR');
        if (wL) wL.rotation.z = Math.sin(entry.walkPhase) * 0.35;
        if (wR) wR.rotation.z = -Math.sin(entry.walkPhase) * 0.35;

        if (isHostileAllowed && dist < 4.5 && entity.attackCooldown <= 0) {
          onPlayerDamage(8, new THREE.Vector3(dx, 2, dz).normalize().multiplyScalar(8));
          entity.attackCooldown = 2.0;
        }
        if (entity.attackCooldown > 0) entity.attackCooldown -= dt;
        return;
      }

      const dx = playerPos.x - entity.x;
      const dz = playerPos.z - entity.z;
      const dist = Math.sqrt(dx * dx + dz * dz);

      if (dist < 18 && Math.random() < 0.004 && this.onMobSound) {
        this.onMobSound(entity.type);
      }

      if (entity.isHostile && isHostileAllowed && dist < 24.0 && (entity.type !== 'enderman' || entity.provoked || dist < 6)) {
        entity.targetPlayer = true;
        entity.yaw = Math.atan2(dx, dz);

        if (entity.type === 'skeleton' && dist < 18.0 && dist > 3.5) {
          const strafe = Math.sin(entity.stateTimer * 2) * 1.6;
          entity.vx += (Math.cos(entity.yaw) * strafe - entity.vx) * 4 * dt;
          entity.vz += (-Math.sin(entity.yaw) * strafe - entity.vz) * 4 * dt;
          if (entity.attackCooldown <= 0) {
            const aim = new THREE.Vector3(dx, playerPos.y + 1.2 - (entity.y + 1.4), dz).normalize();
            this.spawnPlayerArrow(new THREE.Vector3(entity.x, entity.y + 1.4, entity.z), aim, false);
            entity.attackCooldown = 2.0;
          }
        } else {
          const speed = entity.type === 'spider' ? 5.2 : entity.type === 'enderman' ? 6.2 : 3.9;
          const targetVx = Math.sin(entity.yaw) * speed;
          const targetVz = Math.cos(entity.yaw) * speed;
          entity.vx += (targetVx - entity.vx) * Math.min(1, 8 * dt);
          entity.vz += (targetVz - entity.vz) * Math.min(1, 8 * dt);

          if (dist < 1.9 && Math.abs(playerPos.y - entity.y) < 2.2 && entity.attackCooldown <= 0) {
            const dmg = entity.type === 'creeper' ? 14 : entity.type === 'enderman' ? 7 : 4;
            const kb = new THREE.Vector3(dx, 0.5, dz).normalize().multiplyScalar(6.5);
            onPlayerDamage(dmg, kb);
            entity.attackCooldown = 1.1;
            if (entity.type === 'creeper') {
              this.explodeAt(world, entity.x, entity.y + 0.5, entity.z, 3.8, playerPos, onPlayerDamage);
              this.scene.remove(mesh);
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
      const res = PhysicsEngine.moveEntity(world, this.scratchPos, this.scratchVel, 0.35, 1.8, dt, false);

      if (res.hitWall && res.isGrounded) {
        this.scratchVel.y = 8.2;
      }

      // True Archimedes buoyancy & water drag on mobs
      if (res.inWater) {
        if (!entry.wasInWater) {
          this.spawnParticleBurst(this.scratchPos.x, this.scratchPos.y + 0.6, this.scratchPos.z, '#7dd3fc', 8);
          if (dist < 18 && this.onSplash) this.onSplash(this.scratchPos.x, this.scratchPos.y, this.scratchPos.z, 0.65);
        }
        this.scratchVel.x = this.scratchVel.x * Math.exp(-2.8 * dt) + res.waterFlowX * 2.0 * dt;
        this.scratchVel.z = this.scratchVel.z * Math.exp(-2.8 * dt) + res.waterFlowZ * 2.0 * dt;
        const buoy = PhysicsEngine.GRAVITY * 1.25 * res.waterSubmersion;
        this.scratchVel.y = (this.scratchVel.y + buoy * dt) * Math.exp(-3.5 * dt);
        if (res.hitWall) this.scratchVel.y = Math.max(this.scratchVel.y, 4.5);
      }
      entry.wasInWater = res.inWater;

      // Animate legs while walking/swimming
      const horizSpeed = Math.hypot(this.scratchVel.x, this.scratchVel.z);
      if (horizSpeed > 0.25) {
        entry.walkPhase += dt * horizSpeed * 3.0;
        const swing = Math.sin(entry.walkPhase) * 0.45;
        const legL = mesh.getObjectByName('legL');
        const legR = mesh.getObjectByName('legR');
        if (legL) legL.rotation.x = swing;
        if (legR) legR.rotation.x = -swing;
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

    // Update Arrows (aerodynamic drag + velocity-aligned tilt + water drag + terrain/entity collision)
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

      // Align arrow shaft seamlessly along trajectory tangent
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
        (mesh.material as THREE.Material).dispose();
        this.arrows.delete(id);
        return;
      }

      if (entity.fromPlayer) {
        let hitTarget = false;
        this.mobs.forEach(({ entity: mob }, mobId) => {
          if (hitTarget) return;
          const hitDist = Math.hypot(mob.x - entity.x, mob.y + 0.9 - entity.y, mob.z - entity.z);
          if (hitDist < 1.35) {
            const kb = new THREE.Vector3(entity.vx, 0, entity.vz).normalize();
            this.damageMob(mobId, 8, kb);
            this.scene.remove(mesh);
            (mesh.material as THREE.Material).dispose();
            this.arrows.delete(id);
            hitTarget = true;
          }
        });
        if (hitTarget) return;
      } else if (isHostileAllowed) {
        const playerDist = Math.hypot(playerPos.x - entity.x, playerPos.y + 1.0 - entity.y, playerPos.z - entity.z);
        if (playerDist < 0.85) {
          const kb = new THREE.Vector3(entity.vx, 0.4, entity.vz).normalize().multiplyScalar(5.5);
          onPlayerDamage(4, kb);
          this.scene.remove(mesh);
          (mesh.material as THREE.Material).dispose();
          this.arrows.delete(id);
          return;
        }
      }

      if (entity.lifetime <= 0) {
        this.scene.remove(mesh);
        (mesh.material as THREE.Material).dispose();
        this.arrows.delete(id);
      }
    });

    // Update Ender Pearls with aerodynamic drag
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
        entity.onLand(new THREE.Vector3(entity.x, entity.y + 0.5, entity.z));
        this.spawnParticleBurst(entity.x, entity.y, entity.z, '#a855f7', 16);
        this.scene.remove(mesh);
        (mesh.material as THREE.Material).dispose();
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
    for (let dx = -rInt; dx <= rInt; dx++) {
      for (let dy = -rInt; dy <= rInt; dy++) {
        for (let dz = -rInt; dz <= rInt; dz++) {
          if (dx * dx + dy * dy + dz * dz <= rSq) {
            const bx = Math.floor(x + dx);
            const by = Math.floor(y + dy);
            const bz = Math.floor(z + dz);
            const blk = world.getBlock(bx, by, bz);
            if (blk !== BlockType.BEDROCK && blk !== BlockType.OBSIDIAN) {
              world.setBlock(bx, by, bz, BlockType.AIR);
            }
          }
        }
      }
    }
    world.rebuildDirtyChunks();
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
    if (this.activeParticles.length > 120) return;

    let mat = this.particleMaterials.get(color);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color });
      this.particleMaterials.set(color, mat);
    }

    const spawnCount = Math.min(count, 28);
    for (let i = 0; i < spawnCount; i++) {
      const mesh = new THREE.Mesh(PARTICLE_GEOM, mat);
      mesh.position.set(x, y, z);
      this.particles.add(mesh);
      this.activeParticles.push({
        mesh,
        vx: (Math.random() - 0.5) * 6.5,
        vy: Math.random() * 5.0 + 1.5,
        vz: (Math.random() - 0.5) * 6.5,
        life: 0.45 + Math.random() * 0.25,
      });
    }
  }

  public updateParticles(dt: number) {
    for (let i = this.activeParticles.length - 1; i >= 0; i--) {
      const p = this.activeParticles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.remove(p.mesh);
        this.activeParticles.splice(i, 1);
      } else {
        p.vy -= 18.0 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
      }
    }
  }
}
