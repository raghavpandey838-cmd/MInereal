/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType } from './types';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, CHUNK_HEIGHT, BLOCK_DEFS } from './constants';
import { TextureManager } from './textures';

const FACE_DIRS: readonly [number, number, number][] = [
  [0, 1, 0],  // Top (+Y)
  [0, -1, 0], // Bottom (-Y)
  [0, 0, -1], // North (-Z)
  [0, 0, 1],  // South (+Z)
  [-1, 0, 0], // West (-X)
  [1, 0, 0],  // East (+X)
];

const FACE_SHADES: readonly number[] = [1.0, 0.44, 0.75, 0.75, 0.63, 0.63];

// Precomputed UV cache for tiles 0..63 to eliminate per-face allocations
const TILE_UV_CACHE: { uMin: number; uMax: number; vMin: number; vMax: number }[] = [];
for (let t = 0; t < 64; t++) {
  TILE_UV_CACHE.push(TextureManager.getTileUV(t));
}

export class Chunk {
  public cx: number;
  public cz: number;
  public blocks: Uint8Array;
  public mesh: THREE.Mesh | null = null;
  public waterMesh: THREE.Mesh | null = null;
  public scene: THREE.Scene;
  public isDirty: boolean = true;
  public maxNonAirY: number = 0;

  constructor(scene: THREE.Scene, cx: number, cz: number) {
    this.scene = scene;
    this.cx = cx;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK_SIZE_X * CHUNK_SIZE_Z * CHUNK_HEIGHT);
  }

  public getIndex(lx: number, y: number, lz: number): number {
    return lx + lz * CHUNK_SIZE_X + y * (CHUNK_SIZE_X * CHUNK_SIZE_Z);
  }

  public getBlock(lx: number, y: number, lz: number): BlockType {
    if (lx < 0 || lx >= CHUNK_SIZE_X || lz < 0 || lz >= CHUNK_SIZE_Z || y < 0 || y >= CHUNK_HEIGHT) {
      return BlockType.AIR;
    }
    return this.blocks[lx + lz * CHUNK_SIZE_X + y * 256];
  }

  public setBlock(lx: number, y: number, lz: number, type: BlockType) {
    if (lx < 0 || lx >= CHUNK_SIZE_X || lz < 0 || lz >= CHUNK_SIZE_Z || y < 0 || y >= CHUNK_HEIGHT) {
      return;
    }
    this.blocks[lx + lz * CHUNK_SIZE_X + y * 256] = type;
    if (type !== BlockType.AIR && y > this.maxNonAirY) {
      this.maxNonAirY = y;
    }
    this.isDirty = true;
  }

  private sampleOccluding(
    lx: number,
    y: number,
    lz: number,
    wx: number,
    wz: number,
    getNeighborBlock: (wx: number, wy: number, wz: number) => BlockType
  ): number {
    if (y < 0 || y >= CHUNK_HEIGHT) return 0;
    let b: BlockType;
    if (lx >= 0 && lx < 16 && lz >= 0 && lz < 16) {
      b = this.blocks[lx + lz * 16 + y * 256] as BlockType;
    } else {
      b = getNeighborBlock(wx, y, wz);
    }
    if (b === BlockType.AIR || b === BlockType.WATER || b === BlockType.GLASS) return 0;
    const d = BLOCK_DEFS[b];
    return d && !d.isTransparent ? 1 : 0;
  }

  private cornerAO(s1: number, s2: number, c: number): number {
    if (s1 && s2) return 0.44;
    const occ = s1 + s2 + c;
    return occ === 0 ? 1.0 : occ === 1 ? 0.80 : occ === 2 ? 0.62 : 0.44;
  }

  public buildMesh(
    getNeighborBlock: (wx: number, wy: number, wz: number) => BlockType,
    solidMaterial: THREE.Material,
    waterMaterial: THREE.Material
  ) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.waterMesh) {
      this.scene.remove(this.waterMesh);
      this.waterMesh.geometry.dispose();
      this.waterMesh = null;
    }

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];

    const waterPositions: number[] = [];
    const waterNormals: number[] = [];
    const waterUvs: number[] = [];

    const wx0 = this.cx * CHUNK_SIZE_X;
    const wz0 = this.cz * CHUNK_SIZE_Z;
    const topScanY = Math.min(CHUNK_HEIGHT - 1, this.maxNonAirY + 1);

    for (let y = 0; y <= topScanY; y++) {
      const yBase = y * 256;
      for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
        const zBase = yBase + lz * 16;
        const wz = wz0 + lz;
        for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
          const block = this.blocks[zBase + lx] as BlockType;
          if (block === BlockType.AIR) continue;

          const def = BLOCK_DEFS[block];
          if (!def) continue;

          const wx = wx0 + lx;
          const x0 = wx;
          const x1 = wx + 1;
          const y0 = y;
          const y1 = block === BlockType.WATER ? y + 0.9 : y + 1;
          const z0 = wz;
          const z1 = wz + 1;

          const isEmissiveBlock =
            block === BlockType.LAVA ||
            block === BlockType.GLOWSTONE ||
            block === BlockType.SEA_LANTERN ||
            block === BlockType.TORCH ||
            block === BlockType.LANTERN ||
            block === BlockType.SOUL_LANTERN ||
            block === BlockType.REDSTONE_BLOCK;

          for (let f = 0; f < 6; f++) {
            const dir = FACE_DIRS[f];
            const nlx = lx + dir[0];
            const ny = y + dir[1];
            const nlz = lz + dir[2];

            let neighbor: BlockType;
            if (nlx >= 0 && nlx < 16 && nlz >= 0 && nlz < 16) {
              if (ny < 0 || ny >= CHUNK_HEIGHT) neighbor = BlockType.AIR;
              else neighbor = this.blocks[nlx + nlz * 16 + ny * 256] as BlockType;
            } else {
              neighbor = getNeighborBlock(wx + dir[0], ny, wz + dir[2]);
            }

            let renderFace = false;
            if (block === BlockType.WATER) {
              renderFace = neighbor === BlockType.AIR;
            } else {
              const neighborDef = BLOCK_DEFS[neighbor];
              renderFace = !neighborDef || neighborDef.isTransparent;
            }
            if (!renderFace) continue;

            const tileIdx = f === 0 ? def.topTile : f === 1 ? def.bottomTile : def.sideTile;
            const uvRect = TILE_UV_CACHE[tileIdx] || TILE_UV_CACHE[0];
            const { uMin, uMax, vMin, vMax } = uvRect;
            const nx = dir[0];
            const nvy = dir[1];
            const nz = dir[2];

            if (block === BlockType.WATER) {
              if (f === 0) {
                waterPositions.push(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z1, x1, y1, z0, x0, y1, z0);
              } else if (f === 1) {
                waterPositions.push(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z0, x1, y0, z1, x0, y0, z1);
              } else if (f === 2) {
                waterPositions.push(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y0, z0, x0, y1, z0, x1, y1, z0);
              } else if (f === 3) {
                waterPositions.push(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y0, z1, x1, y1, z1, x0, y1, z1);
              } else if (f === 4) {
                waterPositions.push(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y0, z0, x0, y1, z1, x0, y1, z0);
              } else {
                waterPositions.push(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y0, z1, x1, y1, z0, x1, y1, z1);
              }
              waterNormals.push(nx, nvy, nz, nx, nvy, nz, nx, nvy, nz, nx, nvy, nz, nx, nvy, nz, nx, nvy, nz);
              waterUvs.push(uMin, vMin, uMax, vMin, uMax, vMax, uMin, vMin, uMax, vMax, uMin, vMax);
            } else {
              // Compute per-corner Ambient Occlusion for crisp architectural voxel crevices
              let ao0 = 1.0, ao1 = 1.0, ao2 = 1.0, ao3 = 1.0;

              if (!isEmissiveBlock) {
                if (f === 0) {
                  // Top (+Y): corners (x0,z1), (x1,z1), (x1,z0), (x0,z0)
                  const xp = this.sampleOccluding(lx + 1, ny, lz, wx + 1, wz, getNeighborBlock);
                  const xn = this.sampleOccluding(lx - 1, ny, lz, wx - 1, wz, getNeighborBlock);
                  const zp = this.sampleOccluding(lx, ny, lz + 1, wx, wz + 1, getNeighborBlock);
                  const zn = this.sampleOccluding(lx, ny, lz - 1, wx, wz - 1, getNeighborBlock);
                  ao0 = this.cornerAO(xn, zp, this.sampleOccluding(lx - 1, ny, lz + 1, wx - 1, wz + 1, getNeighborBlock));
                  ao1 = this.cornerAO(xp, zp, this.sampleOccluding(lx + 1, ny, lz + 1, wx + 1, wz + 1, getNeighborBlock));
                  ao2 = this.cornerAO(xp, zn, this.sampleOccluding(lx + 1, ny, lz - 1, wx + 1, wz - 1, getNeighborBlock));
                  ao3 = this.cornerAO(xn, zn, this.sampleOccluding(lx - 1, ny, lz - 1, wx - 1, wz - 1, getNeighborBlock));
                } else if (f === 2) {
                  // North (-Z): corners (x1,y0), (x0,y0), (x0,y1), (x1,y1)
                  const xp = this.sampleOccluding(lx + 1, y, nlz, wx + 1, wz - 1, getNeighborBlock);
                  const xn = this.sampleOccluding(lx - 1, y, nlz, wx - 1, wz - 1, getNeighborBlock);
                  const yp = this.sampleOccluding(lx, y + 1, nlz, wx, wz - 1, getNeighborBlock);
                  const yn = this.sampleOccluding(lx, y - 1, nlz, wx, wz - 1, getNeighborBlock);
                  ao0 = this.cornerAO(xp, yn, this.sampleOccluding(lx + 1, y - 1, nlz, wx + 1, wz - 1, getNeighborBlock));
                  ao1 = this.cornerAO(xn, yn, this.sampleOccluding(lx - 1, y - 1, nlz, wx - 1, wz - 1, getNeighborBlock));
                  ao2 = this.cornerAO(xn, yp, this.sampleOccluding(lx - 1, y + 1, nlz, wx - 1, wz - 1, getNeighborBlock));
                  ao3 = this.cornerAO(xp, yp, this.sampleOccluding(lx + 1, y + 1, nlz, wx + 1, wz - 1, getNeighborBlock));
                } else if (f === 3) {
                  // South (+Z): corners (x0,y0), (x1,y0), (x1,y1), (x0,y1)
                  const xp = this.sampleOccluding(lx + 1, y, nlz, wx + 1, wz + 1, getNeighborBlock);
                  const xn = this.sampleOccluding(lx - 1, y, nlz, wx - 1, wz + 1, getNeighborBlock);
                  const yp = this.sampleOccluding(lx, y + 1, nlz, wx, wz + 1, getNeighborBlock);
                  const yn = this.sampleOccluding(lx, y - 1, nlz, wx, wz + 1, getNeighborBlock);
                  ao0 = this.cornerAO(xn, yn, this.sampleOccluding(lx - 1, y - 1, nlz, wx - 1, wz + 1, getNeighborBlock));
                  ao1 = this.cornerAO(xp, yn, this.sampleOccluding(lx + 1, y - 1, nlz, wx + 1, wz + 1, getNeighborBlock));
                  ao2 = this.cornerAO(xp, yp, this.sampleOccluding(lx + 1, y + 1, nlz, wx + 1, wz + 1, getNeighborBlock));
                  ao3 = this.cornerAO(xn, yp, this.sampleOccluding(lx - 1, y + 1, nlz, wx - 1, wz + 1, getNeighborBlock));
                } else if (f === 4) {
                  // West (-X): corners (y0,z0), (y0,z1), (y1,z1), (y1,z0)
                  const zp = this.sampleOccluding(nlx, y, lz + 1, wx - 1, wz + 1, getNeighborBlock);
                  const zn = this.sampleOccluding(nlx, y, lz - 1, wx - 1, wz - 1, getNeighborBlock);
                  const yp = this.sampleOccluding(nlx, y + 1, lz, wx - 1, wz, getNeighborBlock);
                  const yn = this.sampleOccluding(nlx, y - 1, lz, wx - 1, wz, getNeighborBlock);
                  ao0 = this.cornerAO(zn, yn, this.sampleOccluding(nlx, y - 1, lz - 1, wx - 1, wz - 1, getNeighborBlock));
                  ao1 = this.cornerAO(zp, yn, this.sampleOccluding(nlx, y - 1, lz + 1, wx - 1, wz + 1, getNeighborBlock));
                  ao2 = this.cornerAO(zp, yp, this.sampleOccluding(nlx, y + 1, lz + 1, wx - 1, wz + 1, getNeighborBlock));
                  ao3 = this.cornerAO(zn, yp, this.sampleOccluding(nlx, y + 1, lz - 1, wx - 1, wz - 1, getNeighborBlock));
                } else if (f === 5) {
                  // East (+X): corners (y0,z1), (y0,z0), (y1,z0), (y1,z1)
                  const zp = this.sampleOccluding(nlx, y, lz + 1, wx + 1, wz + 1, getNeighborBlock);
                  const zn = this.sampleOccluding(nlx, y, lz - 1, wx + 1, wz - 1, getNeighborBlock);
                  const yp = this.sampleOccluding(nlx, y + 1, lz, wx + 1, wz, getNeighborBlock);
                  const yn = this.sampleOccluding(nlx, y - 1, lz, wx + 1, wz, getNeighborBlock);
                  ao0 = this.cornerAO(zp, yn, this.sampleOccluding(nlx, y - 1, lz + 1, wx + 1, wz + 1, getNeighborBlock));
                  ao1 = this.cornerAO(zn, yn, this.sampleOccluding(nlx, y - 1, lz - 1, wx + 1, wz - 1, getNeighborBlock));
                  ao2 = this.cornerAO(zn, yp, this.sampleOccluding(nlx, y + 1, lz - 1, wx + 1, wz - 1, getNeighborBlock));
                  ao3 = this.cornerAO(zp, yp, this.sampleOccluding(nlx, y + 1, lz + 1, wx + 1, wz + 1, getNeighborBlock));
                }
              }

              // Wet shoreline & underwater depth darkening so sandbars and seafloors look rich
              const shoreTint =
                neighbor === BlockType.WATER
                  ? 0.66
                  : y <= 28 && (block === BlockType.SAND || block === BlockType.DIRT)
                  ? 0.80
                  : 1.0;
              const depthShade = y < 20 ? 0.76 : 1.0;
              const baseShade = (isEmissiveBlock ? 1.18 : FACE_SHADES[f] * depthShade) * shoreTint;
              const c0 = baseShade * ao0;
              const c1 = baseShade * ao1;
              const c2 = baseShade * ao2;
              const c3 = baseShade * ao3;

              // Flip quad diagonal when needed to avoid AO anisotropy artifacts
              const flipDiag = ao0 + ao2 < ao1 + ao3;

              if (f === 0) {
                if (flipDiag) positions.push(x1, y1, z1, x1, y1, z0, x0, y1, z0, x1, y1, z1, x0, y1, z0, x0, y1, z1);
                else positions.push(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z1, x1, y1, z0, x0, y1, z0);
              } else if (f === 1) {
                if (flipDiag) positions.push(x1, y0, z0, x1, y0, z1, x0, y0, z1, x1, y0, z0, x0, y0, z1, x0, y0, z0);
                else positions.push(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z0, x1, y0, z1, x0, y0, z1);
              } else if (f === 2) {
                if (flipDiag) positions.push(x0, y0, z0, x0, y1, z0, x1, y1, z0, x0, y0, z0, x1, y1, z0, x1, y0, z0);
                else positions.push(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y0, z0, x0, y1, z0, x1, y1, z0);
              } else if (f === 3) {
                if (flipDiag) positions.push(x1, y0, z1, x1, y1, z1, x0, y1, z1, x1, y0, z1, x0, y1, z1, x0, y0, z1);
                else positions.push(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y0, z1, x1, y1, z1, x0, y1, z1);
              } else if (f === 4) {
                if (flipDiag) positions.push(x0, y0, z1, x0, y1, z1, x0, y1, z0, x0, y0, z1, x0, y1, z0, x0, y0, z0);
                else positions.push(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y0, z0, x0, y1, z1, x0, y1, z0);
              } else {
                if (flipDiag) positions.push(x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z0, x1, y1, z1, x1, y0, z1);
                else positions.push(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y0, z1, x1, y1, z0, x1, y1, z1);
              }

              normals.push(nx, nvy, nz, nx, nvy, nz, nx, nvy, nz, nx, nvy, nz, nx, nvy, nz, nx, nvy, nz);

              if (flipDiag) {
                colors.push(c1, c1, c1, c2, c2, c2, c3, c3, c3, c1, c1, c1, c3, c3, c3, c0, c0, c0);
                uvs.push(uMax, vMin, uMax, vMax, uMin, vMax, uMax, vMin, uMin, vMax, uMin, vMin);
              } else {
                colors.push(c0, c0, c0, c1, c1, c1, c2, c2, c2, c0, c0, c0, c2, c2, c2, c3, c3, c3);
                uvs.push(uMin, vMin, uMax, vMin, uMax, vMax, uMin, vMin, uMax, vMax, uMin, vMax);
              }
            }
          }
        }
      }
    }

    if (positions.length > 0) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

      this.mesh = new THREE.Mesh(geom, solidMaterial);
      this.mesh.receiveShadow = true;
      this.scene.add(this.mesh);
    }

    if (waterPositions.length > 0) {
      const wGeom = new THREE.BufferGeometry();
      wGeom.setAttribute('position', new THREE.Float32BufferAttribute(waterPositions, 3));
      wGeom.setAttribute('normal', new THREE.Float32BufferAttribute(waterNormals, 3));
      wGeom.setAttribute('uv', new THREE.Float32BufferAttribute(waterUvs, 2));

      this.waterMesh = new THREE.Mesh(wGeom, waterMaterial);
      this.waterMesh.receiveShadow = true;
      this.waterMesh.renderOrder = 2;
      this.scene.add(this.waterMesh);
    }

    this.isDirty = false;
  }

  public dispose() {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.waterMesh) {
      this.scene.remove(this.waterMesh);
      this.waterMesh.geometry.dispose();
      this.waterMesh = null;
    }
  }
}
