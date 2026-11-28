/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType } from './types';
import { VoxelWorld } from './world';
import { BLOCK_DEFS } from './constants';

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface MoveResult {
  isGrounded: boolean;
  hitCeiling: boolean;
  hitWall: boolean;
  inWater: boolean;
  headInWater: boolean;
  waterSubmersion: number;
  waterFlowX: number;
  waterFlowZ: number;
  inLava: boolean;
  onIce: boolean;
  onSlime: boolean;
  onHoney: boolean;
  touchingHoneyWall: boolean;
  groundMaterial: string;
  impactVy: number;
}

const EPS = 0.0005;

export function getBlockMaterialName(block: BlockType): string {
  switch (block) {
    case BlockType.WATER:
      return 'water';
    case BlockType.SAND:
    case BlockType.SANDSTONE:
    case BlockType.RED_SANDSTONE:
      return 'sand';
    case BlockType.GRAVEL:
    case BlockType.CLAY:
      return 'gravel';
    case BlockType.SNOW:
      return 'snow';
    case BlockType.ICE:
      return 'ice';
    case BlockType.SLIME_BLOCK:
      return 'slime';
    case BlockType.HONEY_BLOCK:
      return 'honey';
    case BlockType.GLASS:
    case BlockType.STAINED_GLASS_CYAN:
    case BlockType.STAINED_GLASS_RED:
    case BlockType.STAINED_GLASS_WHITE:
    case BlockType.SEA_LANTERN:
    case BlockType.GLOWSTONE:
      return 'glass';
    case BlockType.OAK_WOOD:
    case BlockType.OAK_LOG:
    case BlockType.OAK_PLANKS:
    case BlockType.CRAFTING_TABLE:
    case BlockType.CHEST:
    case BlockType.BOOKSHELF:
      return 'wood';
    case BlockType.STONE:
    case BlockType.COBBLESTONE:
    case BlockType.MOSSY_COBBLESTONE:
    case BlockType.BEDROCK:
    case BlockType.OBSIDIAN:
    case BlockType.STONE_BRICKS:
    case BlockType.CRACKED_STONE_BRICKS:
    case BlockType.SMOOTH_STONE:
    case BlockType.IRON_BLOCK:
    case BlockType.GOLD_BLOCK:
    case BlockType.DIAMOND_BLOCK:
    case BlockType.EMERALD_BLOCK:
    case BlockType.QUARTZ_BLOCK:
    case BlockType.FURNACE:
    case BlockType.BRICKS:
    case BlockType.COAL_ORE:
    case BlockType.IRON_ORE:
    case BlockType.GOLD_ORE:
    case BlockType.DIAMOND_ORE:
    case BlockType.REDSTONE_ORE:
    case BlockType.NETHERRACK:
      return 'stone';
    default:
      return 'grass';
  }
}

export class PhysicsEngine {
  public static GRAVITY = 28.0;
  public static TERMINAL_VELOCITY = 44.0;
  public static JUMP_SPEED = 8.9;
  public static WALK_SPEED = 4.4;
  public static SPRINT_SPEED = 6.7;
  public static SNEAK_SPEED = 2.05;
  public static SWIM_SPEED = 3.6;

  public static isSolidBlock(world: VoxelWorld, x: number, y: number, z: number): boolean {
    const block = world.getBlock(x, y, z);
    const def = BLOCK_DEFS[block];
    return !!(def && def.isSolid);
  }

  public static isWaterBlock(world: VoxelWorld, x: number, y: number, z: number): boolean {
    return world.getBlock(x, y, z) === BlockType.WATER;
  }

  public static checkCollision(world: VoxelWorld, box: AABB): boolean {
    const minX = Math.floor(box.minX);
    const maxX = Math.floor(box.maxX);
    const minY = Math.floor(box.minY);
    const maxY = Math.floor(box.maxY);
    const minZ = Math.floor(box.minZ);
    const maxZ = Math.floor(box.maxZ);

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (this.isSolidBlock(world, x, y, z)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  private static hasSupportAt(world: VoxelWorld, px: number, py: number, pz: number, halfWidth: number): boolean {
    const probe: AABB = {
      minX: px - halfWidth + 0.05,
      maxX: px + halfWidth - 0.05,
      minY: py - 0.85,
      maxY: py - 0.02,
      minZ: pz - halfWidth + 0.05,
      maxZ: pz + halfWidth - 0.05,
    };
    return this.checkCollision(world, probe);
  }

  private static findHighestFloorY(world: VoxelWorld, box: AABB): number {
    const minX = Math.floor(box.minX);
    const maxX = Math.floor(box.maxX);
    const minY = Math.floor(box.minY);
    const maxY = Math.floor(box.maxY);
    const minZ = Math.floor(box.minZ);
    const maxZ = Math.floor(box.maxZ);

    let topY = -Infinity;
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (this.isSolidBlock(world, x, y, z) && y + 1 > topY) {
            topY = y + 1;
          }
        }
      }
    }
    return topY;
  }

  private static findLowestCeilingY(world: VoxelWorld, box: AABB): number {
    const minX = Math.floor(box.minX);
    const maxX = Math.floor(box.maxX);
    const minY = Math.floor(box.minY);
    const maxY = Math.floor(box.maxY);
    const minZ = Math.floor(box.minZ);
    const maxZ = Math.floor(box.maxZ);

    let botY = Infinity;
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (this.isSolidBlock(world, x, y, z) && y < botY) {
            botY = y;
          }
        }
      }
    }
    return botY;
  }

  private static findBlockingWallX(world: VoxelWorld, box: AABB, movingPos: boolean): number {
    const minX = Math.floor(box.minX);
    const maxX = Math.floor(box.maxX);
    const minY = Math.floor(box.minY);
    const maxY = Math.floor(box.maxY);
    const minZ = Math.floor(box.minZ);
    const maxZ = Math.floor(box.maxZ);

    let edge = movingPos ? Infinity : -Infinity;
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (this.isSolidBlock(world, x, y, z)) {
            if (movingPos && x < edge) edge = x;
            if (!movingPos && x + 1 > edge) edge = x + 1;
          }
        }
      }
    }
    return edge;
  }

  private static findBlockingWallZ(world: VoxelWorld, box: AABB, movingPos: boolean): number {
    const minX = Math.floor(box.minX);
    const maxX = Math.floor(box.maxX);
    const minY = Math.floor(box.minY);
    const maxY = Math.floor(box.maxY);
    const minZ = Math.floor(box.minZ);
    const maxZ = Math.floor(box.maxZ);

    let edge = movingPos ? Infinity : -Infinity;
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (this.isSolidBlock(world, x, y, z)) {
            if (movingPos && z < edge) edge = z;
            if (!movingPos && z + 1 > edge) edge = z + 1;
          }
        }
      }
    }
    return edge;
  }

  /**
   * Swept 3-axis AABB physics solver with sub-stepping, exact face clamping (zero wall-sticking),
   * true Archimedes water submersion + flow currents, honey wall-slide, and sneak cliff-guard.
   */
  public static moveEntity(
    world: VoxelWorld,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    halfWidth: number,
    height: number,
    dt: number,
    canStep: boolean = false,
    noclip: boolean = false,
    sneakEdgeGuard: boolean = false
  ): MoveResult {
    if (noclip) {
      pos.x += vel.x * dt;
      pos.y += vel.y * dt;
      pos.z += vel.z * dt;
      return {
        isGrounded: false,
        hitCeiling: false,
        hitWall: false,
        inWater: false,
        headInWater: false,
        waterSubmersion: 0,
        waterFlowX: 0,
        waterFlowZ: 0,
        inLava: false,
        onIce: false,
        onSlime: false,
        onHoney: false,
        touchingHoneyWall: false,
        groundMaterial: 'grass',
        impactVy: 0,
      };
    }

    let isGrounded = false;
    let hitCeiling = false;
    let hitWall = false;
    let impactVy = 0;

    // Initial ground probe before horizontal moves (used by sneakEdgeGuard)
    const startGroundBox: AABB = {
      minX: pos.x - halfWidth + 0.04,
      maxX: pos.x + halfWidth - 0.04,
      minY: pos.y - 0.06,
      maxY: pos.y,
      minZ: pos.z - halfWidth + 0.04,
      maxZ: pos.z + halfWidth - 0.04,
    };
    const wasGrounded = this.checkCollision(world, startGroundBox);

    const totalDx = vel.x * dt;
    const totalDy = vel.y * dt;
    const totalDz = vel.z * dt;

    const maxDisp = Math.max(Math.abs(totalDx), Math.abs(totalDy), Math.abs(totalDz));
    const subSteps = Math.min(8, Math.max(1, Math.ceil(maxDisp / 0.18)));
    const stepDx = totalDx / subSteps;
    const stepDy = totalDy / subSteps;
    const stepDz = totalDz / subSteps;
    const stepHeight = canStep ? 0.55 : 0.0;

    const box: AABB = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };

    for (let s = 0; s < subSteps; s++) {
      // --- 1. Y AXIS ---
      if (stepDy !== 0) {
        box.minX = pos.x - halfWidth + EPS;
        box.maxX = pos.x + halfWidth - EPS;
        box.minY = pos.y + stepDy;
        box.maxY = pos.y + height + stepDy;
        box.minZ = pos.z - halfWidth + EPS;
        box.maxZ = pos.z + halfWidth - EPS;

        if (this.checkCollision(world, box)) {
          if (stepDy < 0) {
            const floorY = this.findHighestFloorY(world, box);
            if (floorY > -Infinity) pos.y = floorY + EPS;
            isGrounded = true;
            impactVy = Math.max(impactVy, Math.abs(vel.y));
          } else {
            const ceilY = this.findLowestCeilingY(world, box);
            if (ceilY < Infinity) pos.y = ceilY - height - EPS;
            hitCeiling = true;
          }
          vel.y = 0;
        } else {
          pos.y += stepDy;
        }
      }

      // --- 2. X AXIS ---
      if (stepDx !== 0) {
        if (sneakEdgeGuard && wasGrounded && !this.hasSupportAt(world, pos.x + stepDx, pos.y, pos.z, halfWidth)) {
          vel.x = 0;
        } else {
          box.minX = pos.x + stepDx - halfWidth;
          box.maxX = pos.x + stepDx + halfWidth;
          box.minY = pos.y + EPS;
          box.maxY = pos.y + height - EPS;
          box.minZ = pos.z - halfWidth + EPS;
          box.maxZ = pos.z + halfWidth - EPS;

          if (this.checkCollision(world, box)) {
            let stepped = false;
            if (canStep && isGrounded && stepHeight > 0) {
              const stepBoxX: AABB = {
                minX: box.minX,
                maxX: box.maxX,
                minY: pos.y + stepHeight,
                maxY: pos.y + height + stepHeight,
                minZ: box.minZ,
                maxZ: box.maxZ,
              };
              if (!this.checkCollision(world, stepBoxX)) {
                pos.y += stepHeight;
                pos.x += stepDx;
                stepped = true;
              }
            }
            if (!stepped) {
              const edgeX = this.findBlockingWallX(world, box, stepDx > 0);
              if (Number.isFinite(edgeX)) {
                pos.x = stepDx > 0 ? edgeX - halfWidth - EPS : edgeX + halfWidth + EPS;
              }
              vel.x = 0;
              hitWall = true;
            }
          } else {
            pos.x += stepDx;
          }
        }
      }

      // --- 3. Z AXIS ---
      if (stepDz !== 0) {
        if (sneakEdgeGuard && wasGrounded && !this.hasSupportAt(world, pos.x, pos.y, pos.z + stepDz, halfWidth)) {
          vel.z = 0;
        } else {
          box.minX = pos.x - halfWidth + EPS;
          box.maxX = pos.x + halfWidth - EPS;
          box.minY = pos.y + EPS;
          box.maxY = pos.y + height - EPS;
          box.minZ = pos.z + stepDz - halfWidth;
          box.maxZ = pos.z + stepDz + halfWidth;

          if (this.checkCollision(world, box)) {
            let stepped = false;
            if (canStep && isGrounded && stepHeight > 0) {
              const stepBoxZ: AABB = {
                minX: box.minX,
                maxX: box.maxX,
                minY: pos.y + stepHeight,
                maxY: pos.y + height + stepHeight,
                minZ: box.minZ,
                maxZ: box.maxZ,
              };
              if (!this.checkCollision(world, stepBoxZ)) {
                pos.y += stepHeight;
                pos.z += stepDz;
                stepped = true;
              }
            }
            if (!stepped) {
              const edgeZ = this.findBlockingWallZ(world, box, stepDz > 0);
              if (Number.isFinite(edgeZ)) {
                pos.z = stepDz > 0 ? edgeZ - halfWidth - EPS : edgeZ + halfWidth + EPS;
              }
              vel.z = 0;
              hitWall = true;
            }
          } else {
            pos.z += stepDz;
          }
        }
      }
    }

    // Hard world-bottom Bedrock safety barrier (prevents falling into void)
    if (pos.y < 1.0) {
      pos.y = 1.0;
      if (vel.y < 0) vel.y = 0;
      isGrounded = true;
    }

    // Final ground probe
    box.minX = pos.x - halfWidth + 0.04;
    box.maxX = pos.x + halfWidth - 0.04;
    box.minY = pos.y - 0.06;
    box.maxY = pos.y;
    box.minZ = pos.z - halfWidth + 0.04;
    box.maxZ = pos.z + halfWidth - 0.04;
    if (this.checkCollision(world, box)) {
      isGrounded = true;
    }

    // Surface & multi-slice water submersion probe
    const bx = Math.floor(pos.x);
    const bz = Math.floor(pos.z);
    const byFeet = Math.floor(pos.y + 0.12);
    const byWaist = Math.floor(pos.y + height * 0.52);
    const byHead = Math.floor(pos.y + height * 0.85);

    const feetBlock = world.getBlock(bx, byFeet, bz);
    const waistBlock = world.getBlock(bx, byWaist, bz);
    const headBlock = world.getBlock(bx, byHead, bz);
    const underBlock = world.getBlock(bx, Math.floor(pos.y - 0.12), bz);

    let waterTopY = -Infinity;
    if (headBlock === BlockType.WATER) waterTopY = byHead + 0.9;
    else if (waistBlock === BlockType.WATER) waterTopY = byWaist + 0.9;
    else if (feetBlock === BlockType.WATER) waterTopY = byFeet + 0.9;

    const inWater = waterTopY > -Infinity;
    const headInWater = headBlock === BlockType.WATER;
    const waterSubmersion = inWater ? Math.max(0, Math.min(1, (waterTopY - pos.y) / height)) : 0;

    // Real water flow current vector: pushes slightly toward adjacent air/lower edges (waterfalls/streams)
    let waterFlowX = 0;
    let waterFlowZ = 0;
    if (inWater) {
      const flowY = feetBlock === BlockType.WATER ? byFeet : byWaist;
      if (world.getBlock(bx + 1, flowY, bz) === BlockType.AIR || world.getBlock(bx + 1, flowY - 1, bz) === BlockType.AIR) {
        waterFlowX += 1.6;
      }
      if (world.getBlock(bx - 1, flowY, bz) === BlockType.AIR || world.getBlock(bx - 1, flowY - 1, bz) === BlockType.AIR) {
        waterFlowX -= 1.6;
      }
      if (world.getBlock(bx, flowY, bz + 1) === BlockType.AIR || world.getBlock(bx, flowY - 1, bz + 1) === BlockType.AIR) {
        waterFlowZ += 1.6;
      }
      if (world.getBlock(bx, flowY, bz - 1) === BlockType.AIR || world.getBlock(bx, flowY - 1, bz - 1) === BlockType.AIR) {
        waterFlowZ -= 1.6;
      }
    }

    const inLava = feetBlock === BlockType.LAVA || waistBlock === BlockType.LAVA || headBlock === BlockType.LAVA;
    const onIce = isGrounded && underBlock === BlockType.ICE;
    const onSlime = isGrounded && underBlock === BlockType.SLIME_BLOCK;
    const onHoney = isGrounded && underBlock === BlockType.HONEY_BLOCK;

    // Check honey wall contact for sticky slow-fall sliding
    const honeyCheckY = Math.floor(pos.y + 0.9);
    const touchingHoneyWall =
      world.getBlock(Math.floor(pos.x + halfWidth + 0.08), honeyCheckY, bz) === BlockType.HONEY_BLOCK ||
      world.getBlock(Math.floor(pos.x - halfWidth - 0.08), honeyCheckY, bz) === BlockType.HONEY_BLOCK ||
      world.getBlock(bx, honeyCheckY, Math.floor(pos.z + halfWidth + 0.08)) === BlockType.HONEY_BLOCK ||
      world.getBlock(bx, honeyCheckY, Math.floor(pos.z - halfWidth - 0.08)) === BlockType.HONEY_BLOCK;

    const groundMaterial =
      inWater && waterSubmersion < 0.45 && !isGrounded
        ? 'water'
        : inWater && isGrounded && feetBlock === BlockType.WATER
        ? 'water'
        : getBlockMaterialName(underBlock);

    return {
      isGrounded,
      hitCeiling,
      hitWall,
      inWater,
      headInWater,
      waterSubmersion,
      waterFlowX,
      waterFlowZ,
      inLava,
      onIce,
      onSlime,
      onHoney,
      touchingHoneyWall,
      groundMaterial,
      impactVy,
    };
  }
}
