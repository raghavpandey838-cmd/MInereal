/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BlockChange, BlockType, BuildBrushMode, BuildConfig, SymmetryMode } from './types';
import { CHUNK_HEIGHT } from './constants';
import { VoxelWorld } from './world';

export interface ClipboardBlock {
  dx: number;
  dy: number;
  dz: number;
  type: BlockType;
}

export class WorldBuilder {
  /**
   * Computes mirrored coordinates around an anchor for X, Z, or XZ 4-way symmetry.
   */
  public static getSymmetryCoords(
    x: number,
    y: number,
    z: number,
    symmetry: SymmetryMode,
    anchor: { x: number; z: number } | null
  ): { x: number; y: number; z: number }[] {
    const coords: { x: number; y: number; z: number }[] = [{ x, y, z }];
    if (!anchor || symmetry === 'none') return coords;

    const mx = 2 * anchor.x - x;
    const mz = 2 * anchor.z - z;

    if (symmetry === 'x' || symmetry === 'xz') {
      if (mx !== x) coords.push({ x: mx, y, z });
    }
    if (symmetry === 'z' || symmetry === 'xz') {
      if (mz !== z) coords.push({ x, y, z: mz });
    }
    if (symmetry === 'xz') {
      if (mx !== x && mz !== z) coords.push({ x: mx, y, z: mz });
    }
    return coords;
  }

  /**
   * Applies a multi-block brush or supertool at the targeted block coordinate.
   * Supports Undo/Redo via returned BlockChange[] history.
   */
  public static applyBrush(
    world: VoxelWorld,
    hitX: number,
    hitY: number,
    hitZ: number,
    normal: [number, number, number],
    heldBlock: BlockType,
    brush: BuildBrushMode,
    config: BuildConfig,
    cameraYaw: number,
    isBreaking: boolean = false,
    allowBedrock: boolean = true
  ): BlockChange[] {
    const changes: BlockChange[] = [];
    const seen = new Set<string>();

    const baseOriginX = isBreaking ? hitX : hitX + normal[0];
    const baseOriginY = isBreaking ? hitY : hitY + normal[1];
    const baseOriginZ = isBreaking ? hitZ : hitZ + normal[2];

    const recordSet = (wx: number, wy: number, wz: number, newType: BlockType) => {
      if (wy <= 0 || wy >= CHUNK_HEIGHT) return;
      const key = `${wx},${wy},${wz}`;
      if (seen.has(key)) return;
      seen.add(key);

      const symPoints = this.getSymmetryCoords(wx, wy, wz, config.symmetry, config.symmetryAnchor);
      for (const pt of symPoints) {
        if (pt.y <= 0 || pt.y >= CHUNK_HEIGHT) continue;
        const oldType = world.getBlock(pt.x, pt.y, pt.z);
        if (oldType === BlockType.BEDROCK && (!allowBedrock || pt.y <= 4)) continue;
        if (oldType === newType) continue;
        changes.push({ x: pt.x, y: pt.y, z: pt.z, oldType, newType });
        world.setBlock(pt.x, pt.y, pt.z, newType);
      }
    };

    const paintType = isBreaking ? BlockType.AIR : heldBlock;

    if (brush === 'single') {
      const targetX = config.replaceMode || isBreaking ? hitX : baseOriginX;
      const targetY = config.replaceMode || isBreaking ? hitY : baseOriginY;
      const targetZ = config.replaceMode || isBreaking ? hitZ : baseOriginZ;
      recordSet(targetX, targetY, targetZ, paintType);
    } else if (brush === 'cube3') {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            recordSet(baseOriginX + dx, baseOriginY + dy, baseOriginZ + dz, paintType);
          }
        }
      }
    } else if (brush === 'sphere3' || brush === 'sphere5') {
      const r = brush === 'sphere3' ? 2 : 3;
      const rSq = r * r + 0.5;
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dz = -r; dz <= r; dz++) {
            if (dx * dx + dy * dy + dz * dz <= rSq) {
              recordSet(baseOriginX + dx, baseOriginY + dy, baseOriginZ + dz, paintType);
            }
          }
        }
      }
    } else if (brush === 'wall3x3') {
      // Orient wall perpendicular to player look direction
      const lookX = Math.abs(Math.sin(cameraYaw));
      const lookZ = Math.abs(Math.cos(cameraYaw));
      const alongX = lookZ >= lookX;
      for (let w = -1; w <= 1; w++) {
        for (let h = 0; h <= 2; h++) {
          recordSet(
            baseOriginX + (alongX ? w : 0),
            baseOriginY + h,
            baseOriginZ + (alongX ? 0 : w),
            paintType
          );
        }
      }
    } else if (brush === 'floor5x5') {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          recordSet(baseOriginX + dx, baseOriginY, baseOriginZ + dz, paintType);
        }
      }
    } else if (brush === 'column4') {
      for (let dy = 0; dy < 5; dy++) {
        recordSet(baseOriginX, baseOriginY + dy, baseOriginZ, paintType);
      }
    } else if (brush === 'cylinder5') {
      const r = 2;
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (dx * dx + dz * dz <= r * r + 0.5) {
              recordSet(baseOriginX + dx, baseOriginY + dy, baseOriginZ + dz, paintType);
            }
          }
        }
      }
    } else if (brush === 'dome7') {
      const r = 4;
      const domeMat = isBreaking ? BlockType.AIR : heldBlock || BlockType.GLASS;
      for (let dy = 0; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq <= r * r + 0.5 && distSq >= (r - 1.2) * (r - 1.2)) {
              recordSet(baseOriginX + dx, baseOriginY + dy, baseOriginZ + dz, domeMat);
            }
          }
        }
      }
    } else if (brush === 'highway') {
      const fx = Math.round(-Math.sin(cameraYaw));
      const fz = Math.round(-Math.cos(cameraYaw));
      const rx = -fz;
      const rz = fx;
      const roadBlock = isBreaking ? BlockType.AIR : heldBlock || BlockType.SMOOTH_STONE;
      for (let step = 0; step < 12; step++) {
        for (let side = -1; side <= 1; side++) {
          const px = baseOriginX + fx * step + rx * side;
          const pz = baseOriginZ + fz * step + rz * side;
          recordSet(px, baseOriginY, pz, side === 0 && step % 3 === 1 && !isBreaking ? BlockType.WHITE_CONCRETE : roadBlock);
        }
      }
    } else if (brush === 'demolish') {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dz = -2; dz <= 2; dz++) {
            recordSet(hitX + dx, hitY + dy, hitZ + dz, BlockType.AIR);
          }
        }
      }
    } else if (brush === 'tntCluster') {
      const tnt = isBreaking ? BlockType.AIR : BlockType.TNT;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          recordSet(baseOriginX + dx, baseOriginY, baseOriginZ + dz, tnt);
        }
      }
    }

    if (changes.length > 0) {
      world.rebuildDirtyChunks();
    }
    return changes;
  }

  /**
   * Executes a WorldEdit region operation between pos1 and pos2.
   */
  public static applyRegionOperation(
    world: VoxelWorld,
    pos1: { x: number; y: number; z: number },
    pos2: { x: number; y: number; z: number },
    op: 'fill' | 'hollow' | 'walls' | 'clear' | 'replace',
    fillBlock: BlockType,
    replaceTarget?: BlockType
  ): BlockChange[] {
    const minX = Math.min(pos1.x, pos2.x);
    const maxX = Math.max(pos1.x, pos2.x);
    const minY = Math.max(1, Math.min(pos1.y, pos2.y));
    const maxY = Math.min(CHUNK_HEIGHT - 1, Math.max(pos1.y, pos2.y));
    const minZ = Math.min(pos1.z, pos2.z);
    const maxZ = Math.max(pos1.z, pos2.z);

    // Safety cap: max 32,768 blocks per single operation to keep frame rate silky
    const vol = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
    if (vol > 32768) {
      throw new Error(`Selection too large (${vol} blocks). Maximum allowed is 32,768 blocks.`);
    }

    const changes: BlockChange[] = [];
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const isEdgeX = x === minX || x === maxX;
          const isEdgeY = y === minY || y === maxY;
          const isEdgeZ = z === minZ || z === maxZ;

          let newType: BlockType | null = null;
          const oldType = world.getBlock(x, y, z);
          if (oldType === BlockType.BEDROCK && y <= 4) continue;

          if (op === 'clear') {
            newType = BlockType.AIR;
          } else if (op === 'fill') {
            newType = fillBlock;
          } else if (op === 'hollow') {
            newType = isEdgeX || isEdgeY || isEdgeZ ? fillBlock : BlockType.AIR;
          } else if (op === 'walls') {
            if (isEdgeX || isEdgeZ) newType = fillBlock;
          } else if (op === 'replace') {
            if (replaceTarget !== undefined && oldType === replaceTarget) {
              newType = fillBlock;
            }
          }

          if (newType !== null && newType !== oldType) {
            changes.push({ x, y, z, oldType, newType });
            world.setBlock(x, y, z, newType);
          }
        }
      }
    }

    if (changes.length > 0) {
      world.rebuildDirtyChunks();
    }
    return changes;
  }

  public static copyRegion(
    world: VoxelWorld,
    pos1: { x: number; y: number; z: number },
    pos2: { x: number; y: number; z: number },
    origin: { x: number; y: number; z: number }
  ): ClipboardBlock[] {
    const minX = Math.min(pos1.x, pos2.x);
    const maxX = Math.max(pos1.x, pos2.x);
    const minY = Math.max(1, Math.min(pos1.y, pos2.y));
    const maxY = Math.min(CHUNK_HEIGHT - 1, Math.max(pos1.y, pos2.y));
    const minZ = Math.min(pos1.z, pos2.z);
    const maxZ = Math.max(pos1.z, pos2.z);

    const vol = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
    if (vol > 16384) return [];

    const out: ClipboardBlock[] = [];
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const type = world.getBlock(x, y, z);
          if (type !== BlockType.AIR) {
            out.push({
              dx: x - origin.x,
              dy: y - origin.y,
              dz: z - origin.z,
              type,
            });
          }
        }
      }
    }
    return out;
  }

  public static pasteClipboard(
    world: VoxelWorld,
    clipboard: ClipboardBlock[],
    origin: { x: number; y: number; z: number }
  ): BlockChange[] {
    const changes: BlockChange[] = [];
    for (const b of clipboard) {
      const wx = origin.x + b.dx;
      const wy = origin.y + b.dy;
      const wz = origin.z + b.dz;
      if (wy <= 0 || wy >= CHUNK_HEIGHT) continue;
      const oldType = world.getBlock(wx, wy, wz);
      if (oldType !== b.type) {
        changes.push({ x: wx, y: wy, z: wz, oldType, newType: b.type });
        world.setBlock(wx, wy, wz, b.type);
      }
    }
    if (changes.length > 0) {
      world.rebuildDirtyChunks();
    }
    return changes;
  }

  public static undo(world: VoxelWorld, changes: BlockChange[]): void {
    for (let i = changes.length - 1; i >= 0; i--) {
      const c = changes[i];
      world.setBlock(c.x, c.y, c.z, c.oldType);
    }
    world.rebuildDirtyChunks();
  }

  public static redo(world: VoxelWorld, changes: BlockChange[]): void {
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i];
      world.setBlock(c.x, c.y, c.z, c.newType);
    }
    world.rebuildDirtyChunks();
  }
}
