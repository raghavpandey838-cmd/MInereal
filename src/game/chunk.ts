/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType, DecorStateData } from './types';
import {
  CHUNK_SIZE_X,
  CHUNK_SIZE_Z,
  CHUNK_HEIGHT,
  BLOCK_DEFS,
  isFarmlandBlock,
  isCropBlock,
  isCustomDecorRendered,
  isChunkShapedBlock,
  isPlantBlock,
  isSlabBlock,
  isStairBlock,
  isFenceBlock,
  isFenceGateBlock,
  isWallBlock,
  isPaneBlock,
  isCarpetBlock,
} from './constants';
import { TextureManager } from './textures';

const FACE_DIRS: readonly [number, number, number][] = [
  [0, 1, 0],  // Top (+Y)
  [0, -1, 0], // Bottom (-Y)
  [0, 0, -1], // North (-Z)
  [0, 0, 1],  // South (+Z)
  [-1, 0, 0], // West (-X)
  [1, 0, 0],  // East (+X)
];

const FACE_SHADES: readonly number[] = [1.0, 0.48, 0.78, 0.78, 0.66, 0.66];

// Precomputed UV cache for tiles 0..255 to eliminate per-face allocations
const TILE_UV_CACHE: { uMin: number; uMax: number; vMin: number; vMax: number }[] = [];
for (let t = 0; t < 256; t++) {
  TILE_UV_CACHE.push(TextureManager.getTileUV(t));
}

// Fast flat LUTs indexed by BlockType (0..255) for zero object lookups inside triple-nested mesh loops
const BLOCK_TRANSPARENT_LUT = new Uint8Array(256);
const BLOCK_OCCLUDER_LUT = new Uint8Array(256);
const BLOCK_EMISSIVE_LUT = new Uint8Array(256);
const BLOCK_TOP_TILE = new Uint8Array(256);
const BLOCK_BOTTOM_TILE = new Uint8Array(256);
const BLOCK_SIDE_TILE = new Uint8Array(256);
const BLOCK_EXISTS_LUT = new Uint8Array(256);

for (const key of Object.keys(BLOCK_DEFS)) {
  const id = Number(key);
  const def = BLOCK_DEFS[id as BlockType];
  if (!def || id < 0 || id >= 256) continue;
  BLOCK_EXISTS_LUT[id] = 1;
  BLOCK_TRANSPARENT_LUT[id] = def.isTransparent ? 1 : 0;
  BLOCK_OCCLUDER_LUT[id] =
    id !== BlockType.AIR &&
    id !== BlockType.WATER &&
    id !== BlockType.GLASS &&
    !isFarmlandBlock(id as BlockType) &&
    !def.isTransparent
      ? 1
      : 0;
  BLOCK_EMISSIVE_LUT[id] =
    id === BlockType.LAVA ||
    id === BlockType.GLOWSTONE ||
    id === BlockType.SEA_LANTERN ||
    id === BlockType.TORCH ||
    id === BlockType.LANTERN ||
    id === BlockType.SOUL_LANTERN ||
    id === BlockType.REDSTONE_BLOCK
      ? 1
      : 0;
  BLOCK_TOP_TILE[id] = def.topTile;
  BLOCK_BOTTOM_TILE[id] = def.bottomTile;
  BLOCK_SIDE_TILE[id] = def.sideTile;
}

function canConnectSolid(neighbor: BlockType): boolean {
  return (
    BLOCK_EXISTS_LUT[neighbor] === 1 &&
    BLOCK_TRANSPARENT_LUT[neighbor] === 0 &&
    !isCustomDecorRendered(neighbor) &&
    !isChunkShapedBlock(neighbor)
  );
}

// Reusable typed scratch buffers for zero-GC chunk meshing (auto-grow if a dense chunk exceeds capacity)
const INITIAL_SOLID_VERTS = 16384;
const INITIAL_WATER_VERTS = 4096;
const INITIAL_CUTOUT_VERTS = 2048;

let solidPosBuf = new Float32Array(INITIAL_SOLID_VERTS * 3);
let solidNormBuf = new Float32Array(INITIAL_SOLID_VERTS * 3);
let solidColBuf = new Float32Array(INITIAL_SOLID_VERTS * 3);
let solidUvBuf = new Float32Array(INITIAL_SOLID_VERTS * 2);
let solidCapVerts = INITIAL_SOLID_VERTS;

let waterPosBuf = new Float32Array(INITIAL_WATER_VERTS * 3);
let waterNormBuf = new Float32Array(INITIAL_WATER_VERTS * 3);
let waterUvBuf = new Float32Array(INITIAL_WATER_VERTS * 2);
let waterCapVerts = INITIAL_WATER_VERTS;

let cutPosBuf = new Float32Array(INITIAL_CUTOUT_VERTS * 3);
let cutNormBuf = new Float32Array(INITIAL_CUTOUT_VERTS * 3);
let cutColBuf = new Float32Array(INITIAL_CUTOUT_VERTS * 3);
let cutUvBuf = new Float32Array(INITIAL_CUTOUT_VERTS * 2);
let cutWindBuf = new Float32Array(INITIAL_CUTOUT_VERTS);
let cutCapVerts = INITIAL_CUTOUT_VERTS;

function ensureSolidCapacity(neededVerts: number) {
  if (neededVerts <= solidCapVerts) return;
  const nextCap = Math.max(neededVerts + 4096, solidCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(solidPosBuf);
  solidPosBuf = nextPos;

  const nextNorm = new Float32Array(nextCap * 3);
  nextNorm.set(solidNormBuf);
  solidNormBuf = nextNorm;

  const nextCol = new Float32Array(nextCap * 3);
  nextCol.set(solidColBuf);
  solidColBuf = nextCol;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(solidUvBuf);
  solidUvBuf = nextUv;

  solidCapVerts = nextCap;
}

function ensureWaterCapacity(neededVerts: number) {
  if (neededVerts <= waterCapVerts) return;
  const nextCap = Math.max(neededVerts + 2048, waterCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(waterPosBuf);
  waterPosBuf = nextPos;

  const nextNorm = new Float32Array(nextCap * 3);
  nextNorm.set(waterNormBuf);
  waterNormBuf = nextNorm;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(waterUvBuf);
  waterUvBuf = nextUv;

  waterCapVerts = nextCap;
}

function ensureCutoutCapacity(neededVerts: number) {
  if (neededVerts <= cutCapVerts) return;
  const nextCap = Math.max(neededVerts + 1024, cutCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(cutPosBuf);
  cutPosBuf = nextPos;

  const nextNorm = new Float32Array(nextCap * 3);
  nextNorm.set(cutNormBuf);
  cutNormBuf = nextNorm;

  const nextCol = new Float32Array(nextCap * 3);
  nextCol.set(cutColBuf);
  cutColBuf = nextCol;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(cutUvBuf);
  cutUvBuf = nextUv;

  const nextWind = new Float32Array(nextCap);
  nextWind.set(cutWindBuf);
  cutWindBuf = nextWind;

  cutCapVerts = nextCap;
}

function appendSolidBox(
  solidVerts: number,
  bx0: number,
  by0: number,
  bz0: number,
  bx1: number,
  by1: number,
  bz1: number,
  topTile: number,
  sideTile: number,
  bottomTile: number,
  depthShade: number
): number {
  ensureSolidCapacity(solidVerts + 36);
  const faces: [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number][] = [
    // top (+Y)
    [bx0, by1, bz1, bx1, by1, bz1, bx1, by1, bz0, bx0, by1, bz0, 0, 1, 0, topTile],
    // bottom (-Y)
    [bx0, by0, bz0, bx1, by0, bz0, bx1, by0, bz1, bx0, by0, bz1, 0, -1, 0, bottomTile],
    // north (-Z)
    [bx1, by0, bz0, bx0, by0, bz0, bx0, by1, bz0, bx1, by1, bz0, 0, 0, -1, sideTile],
    // south (+Z)
    [bx0, by0, bz1, bx1, by0, bz1, bx1, by1, bz1, bx0, by1, bz1, 0, 0, 1, sideTile],
    // west (-X)
    [bx0, by0, bz0, bx0, by0, bz1, bx0, by1, bz1, bx0, by1, bz0, -1, 0, 0, sideTile],
    // east (+X)
    [bx1, by0, bz1, bx1, by0, bz0, bx1, by1, bz0, bx1, by1, bz1, 1, 0, 0, sideTile],
  ];

  let vo = solidVerts;
  for (let f = 0; f < 6; f++) {
    const fc = faces[f];
    const uv = TILE_UV_CACHE[fc[15]] || TILE_UV_CACHE[0];
    const shade = FACE_SHADES[f] * depthShade;
    const pIdx = vo * 3;
    const uIdx = vo * 2;

    solidPosBuf[pIdx] = fc[0]; solidPosBuf[pIdx + 1] = fc[1]; solidPosBuf[pIdx + 2] = fc[2];
    solidPosBuf[pIdx + 3] = fc[3]; solidPosBuf[pIdx + 4] = fc[4]; solidPosBuf[pIdx + 5] = fc[5];
    solidPosBuf[pIdx + 6] = fc[6]; solidPosBuf[pIdx + 7] = fc[7]; solidPosBuf[pIdx + 8] = fc[8];
    solidPosBuf[pIdx + 9] = fc[0]; solidPosBuf[pIdx + 10] = fc[1]; solidPosBuf[pIdx + 11] = fc[2];
    solidPosBuf[pIdx + 12] = fc[6]; solidPosBuf[pIdx + 13] = fc[7]; solidPosBuf[pIdx + 14] = fc[8];
    solidPosBuf[pIdx + 15] = fc[9]; solidPosBuf[pIdx + 16] = fc[10]; solidPosBuf[pIdx + 17] = fc[11];

    for (let k = 0; k < 18; k += 3) {
      solidNormBuf[pIdx + k] = fc[12];
      solidNormBuf[pIdx + k + 1] = fc[13];
      solidNormBuf[pIdx + k + 2] = fc[14];
      solidColBuf[pIdx + k] = shade;
      solidColBuf[pIdx + k + 1] = shade;
      solidColBuf[pIdx + k + 2] = shade;
    }

    solidUvBuf[uIdx] = uv.uMin; solidUvBuf[uIdx + 1] = uv.vMin;
    solidUvBuf[uIdx + 2] = uv.uMax; solidUvBuf[uIdx + 3] = uv.vMin;
    solidUvBuf[uIdx + 4] = uv.uMax; solidUvBuf[uIdx + 5] = uv.vMax;
    solidUvBuf[uIdx + 6] = uv.uMin; solidUvBuf[uIdx + 7] = uv.vMin;
    solidUvBuf[uIdx + 8] = uv.uMax; solidUvBuf[uIdx + 9] = uv.vMax;
    solidUvBuf[uIdx + 10] = uv.uMin; solidUvBuf[uIdx + 11] = uv.vMax;

    vo += 6;
  }
  return vo;
}

function appendCutoutQuad(
  vertOffset: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  shade: number
): number {
  const p = vertOffset * 3;
  const u = vertOffset * 2;
  // Tri 1: a, b, c
  cutPosBuf[p] = ax; cutPosBuf[p + 1] = ay; cutPosBuf[p + 2] = az;
  cutPosBuf[p + 3] = bx; cutPosBuf[p + 4] = by; cutPosBuf[p + 5] = bz;
  cutPosBuf[p + 6] = cx; cutPosBuf[p + 7] = cy; cutPosBuf[p + 8] = cz;
  // Tri 2: a, c, d
  cutPosBuf[p + 9] = ax; cutPosBuf[p + 10] = ay; cutPosBuf[p + 11] = az;
  cutPosBuf[p + 12] = cx; cutPosBuf[p + 13] = cy; cutPosBuf[p + 14] = cz;
  cutPosBuf[p + 15] = dx; cutPosBuf[p + 16] = dy; cutPosBuf[p + 17] = dz;

  for (let k = 0; k < 18; k += 3) {
    cutNormBuf[p + k] = 0;
    cutNormBuf[p + k + 1] = 1;
    cutNormBuf[p + k + 2] = 0;
    cutColBuf[p + k] = shade;
    cutColBuf[p + k + 1] = shade;
    cutColBuf[p + k + 2] = shade;
  }

  cutUvBuf[u] = uMin; cutUvBuf[u + 1] = vMin;
  cutUvBuf[u + 2] = uMax; cutUvBuf[u + 3] = vMin;
  cutUvBuf[u + 4] = uMax; cutUvBuf[u + 5] = vMax;
  cutUvBuf[u + 6] = uMin; cutUvBuf[u + 7] = vMin;
  cutUvBuf[u + 8] = uMax; cutUvBuf[u + 9] = vMax;
  cutUvBuf[u + 10] = uMin; cutUvBuf[u + 11] = vMax;

  // a, b are bottom corners (wind 0); c, d are top corners (wind 1)
  cutWindBuf[vertOffset] = 0;
  cutWindBuf[vertOffset + 1] = 0;
  cutWindBuf[vertOffset + 2] = 1;
  cutWindBuf[vertOffset + 3] = 0;
  cutWindBuf[vertOffset + 4] = 1;
  cutWindBuf[vertOffset + 5] = 1;

  return vertOffset + 6;
}

export class Chunk {
  public cx: number;
  public cz: number;
  public blocks: Uint8Array;
  public mesh: THREE.Mesh | null = null;
  public waterMesh: THREE.Mesh | null = null;
  public cutoutMesh: THREE.Mesh | null = null;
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

  private sampleNeighborFast(
    lx: number,
    y: number,
    lz: number,
    nxChunk: Chunk | undefined,
    pxChunk: Chunk | undefined,
    nzChunk: Chunk | undefined,
    pzChunk: Chunk | undefined,
    getFallbackBlock: (wx: number, wy: number, wz: number) => BlockType,
    wx0: number,
    wz0: number
  ): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR;
    if (lx >= 0 && lx < 16) {
      if (lz >= 0 && lz < 16) return this.blocks[lx + lz * 16 + y * 256] as BlockType;
      if (lz === -1 && nzChunk) return nzChunk.blocks[lx + 15 * 16 + y * 256] as BlockType;
      if (lz === 16 && pzChunk) return pzChunk.blocks[lx + y * 256] as BlockType;
    } else if (lz >= 0 && lz < 16) {
      if (lx === -1 && nxChunk) return nxChunk.blocks[15 + lz * 16 + y * 256] as BlockType;
      if (lx === 16 && pxChunk) return pxChunk.blocks[lz * 16 + y * 256] as BlockType;
    }
    return getFallbackBlock(wx0 + lx, y, wz0 + lz);
  }

  private sampleOccludingFast(
    lx: number,
    y: number,
    lz: number,
    nxChunk: Chunk | undefined,
    pxChunk: Chunk | undefined,
    nzChunk: Chunk | undefined,
    pzChunk: Chunk | undefined,
    getFallbackBlock: (wx: number, wy: number, wz: number) => BlockType,
    wx0: number,
    wz0: number
  ): number {
    if (y < 0 || y >= CHUNK_HEIGHT) return 0;
    const b = this.sampleNeighborFast(lx, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getFallbackBlock, wx0, wz0);
    return BLOCK_OCCLUDER_LUT[b];
  }

  private cornerAO(s1: number, s2: number, c: number): number {
    if (s1 && s2) return 0.50;
    const occ = s1 + s2 + c;
    return occ === 0 ? 1.0 : occ === 1 ? 0.82 : occ === 2 ? 0.66 : 0.50;
  }

  public buildMesh(
    getNeighborBlock: (wx: number, wy: number, wz: number) => BlockType,
    solidMaterial: THREE.Material,
    waterMaterial: THREE.Material,
    cutoutMaterial: THREE.Material,
    nxChunk?: Chunk,
    pxChunk?: Chunk,
    nzChunk?: Chunk,
    pzChunk?: Chunk,
    getDecorMeta?: (wx: number, wy: number, wz: number) => DecorStateData | undefined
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
    if (this.cutoutMesh) {
      this.scene.remove(this.cutoutMesh);
      this.cutoutMesh.geometry.dispose();
      this.cutoutMesh = null;
    }

    let solidVerts = 0;
    let waterVerts = 0;
    let cutoutVerts = 0;

    const wx0 = this.cx * CHUNK_SIZE_X;
    const wz0 = this.cz * CHUNK_SIZE_Z;
    const topScanY = Math.min(CHUNK_HEIGHT - 1, this.maxNonAirY + 1);
    const blocks = this.blocks;

    for (let y = 0; y <= topScanY; y++) {
      const yBase = y * 256;
      for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
        const zBase = yBase + lz * 16;
        const wz = wz0 + lz;
        const z0 = wz;
        const z1 = wz + 1;

        for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
          const block = blocks[zBase + lx] as BlockType;
          if (block === BlockType.AIR || !BLOCK_EXISTS_LUT[block]) continue;

          // Custom 3D composite decor & furniture blocks are rendered by DecorRenderer
          if (isCustomDecorRendered(block)) continue;

          const wx = wx0 + lx;
          const x0 = wx;
          const x1 = wx + 1;
          const y0 = y;

          if (isPlantBlock(block)) {
            const tileIdx = BLOCK_TOP_TILE[block];
            const uvRect = TILE_UV_CACHE[tileIdx] || TILE_UV_CACHE[0];
            const plantShade = y < 20 ? 0.8 : 0.98;
            ensureCutoutCapacity(cutoutVerts + 12);
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0 + 0.14, y0, z0 + 0.14,
              x0 + 0.86, y0, z0 + 0.86,
              x0 + 0.86, y0 + 0.92, z0 + 0.86,
              x0 + 0.14, y0 + 0.92, z0 + 0.14,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, plantShade
            );
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0 + 0.86, y0, z0 + 0.14,
              x0 + 0.14, y0, z0 + 0.86,
              x0 + 0.14, y0 + 0.92, z0 + 0.86,
              x0 + 0.86, y0 + 0.92, z0 + 0.14,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, plantShade
            );
            continue;
          }

          if (isChunkShapedBlock(block)) {
            const meta = getDecorMeta?.(wx, y, wz);
            const depthShade = y < 20 ? 0.78 : 1.0;
            const topTile = BLOCK_TOP_TILE[block];
            const sideTile = BLOCK_SIDE_TILE[block];
            const botTile = BLOCK_BOTTOM_TILE[block];

            if (isSlabBlock(block)) {
              const half = meta?.half || 'bottom';
              const sy0 = half === 'top' ? y0 + 0.5 : y0;
              const sy1 = half === 'bottom' ? y0 + 0.5 : y0 + 1.0;
              solidVerts = appendSolidBox(solidVerts, x0, sy0, z0, x1, sy1, z1, topTile, sideTile, botTile, depthShade);
            } else if (isCarpetBlock(block)) {
              solidVerts = appendSolidBox(solidVerts, x0, y0, z0, x1, y0 + 0.0625, z1, topTile, sideTile, botTile, depthShade);
            } else if (isStairBlock(block)) {
              const facing = meta?.facing ?? 0;
              const upsideDown = meta?.half === 'top';
              const baseY0 = upsideDown ? y0 + 0.5 : y0;
              const baseY1 = upsideDown ? y0 + 1.0 : y0 + 0.5;
              const stepY0 = upsideDown ? y0 : y0 + 0.5;
              const stepY1 = upsideDown ? y0 + 0.5 : y0 + 1.0;
              solidVerts = appendSolidBox(solidVerts, x0, baseY0, z0, x1, baseY1, z1, topTile, sideTile, botTile, depthShade);
              if (facing === 0) {
                solidVerts = appendSolidBox(solidVerts, x0, stepY0, z0, x1, stepY1, z0 + 0.5, topTile, sideTile, botTile, depthShade);
              } else if (facing === 1) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.5, stepY0, z0, x1, stepY1, z1, topTile, sideTile, botTile, depthShade);
              } else if (facing === 2) {
                solidVerts = appendSolidBox(solidVerts, x0, stepY0, z0 + 0.5, x1, stepY1, z1, topTile, sideTile, botTile, depthShade);
              } else {
                solidVerts = appendSolidBox(solidVerts, x0, stepY0, z0, x0 + 0.5, stepY1, z1, topTile, sideTile, botTile, depthShade);
              }
            } else if (isFenceBlock(block)) {
              // Center fence post
              solidVerts = appendSolidBox(solidVerts, x0 + 0.375, y0, z0 + 0.375, x0 + 0.625, y0 + 1.0, z0 + 0.625, topTile, sideTile, botTile, depthShade);
              const nN = this.sampleNeighborFast(lx, y, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nS = this.sampleNeighborFast(lx, y, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nW = this.sampleNeighborFast(lx - 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nE = this.sampleNeighborFast(lx + 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const connFence = (nb: BlockType) => isFenceBlock(nb) || isFenceGateBlock(nb) || canConnectSolid(nb);
              if (connFence(nN)) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0 + 0.75, z0, x0 + 0.5625, y0 + 0.9375, z0 + 0.375, topTile, sideTile, botTile, depthShade);
                solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0 + 0.375, z0, x0 + 0.5625, y0 + 0.5625, z0 + 0.375, topTile, sideTile, botTile, depthShade);
              }
              if (connFence(nS)) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0 + 0.75, z0 + 0.625, x0 + 0.5625, y0 + 0.9375, z1, topTile, sideTile, botTile, depthShade);
                solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0 + 0.375, z0 + 0.625, x0 + 0.5625, y0 + 0.5625, z1, topTile, sideTile, botTile, depthShade);
              }
              if (connFence(nW)) {
                solidVerts = appendSolidBox(solidVerts, x0, y0 + 0.75, z0 + 0.4375, x0 + 0.375, y0 + 0.9375, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
                solidVerts = appendSolidBox(solidVerts, x0, y0 + 0.375, z0 + 0.4375, x0 + 0.375, y0 + 0.5625, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
              }
              if (connFence(nE)) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.625, y0 + 0.75, z0 + 0.4375, x1, y0 + 0.9375, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
                solidVerts = appendSolidBox(solidVerts, x0 + 0.625, y0 + 0.375, z0 + 0.4375, x1, y0 + 0.5625, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
              }
            } else if (isWallBlock(block)) {
              solidVerts = appendSolidBox(solidVerts, x0 + 0.25, y0, z0 + 0.25, x0 + 0.75, y0 + 1.0, z0 + 0.75, topTile, sideTile, botTile, depthShade);
              const nN = this.sampleNeighborFast(lx, y, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nS = this.sampleNeighborFast(lx, y, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nW = this.sampleNeighborFast(lx - 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nE = this.sampleNeighborFast(lx + 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const connWall = (nb: BlockType) => isWallBlock(nb) || isFenceGateBlock(nb) || canConnectSolid(nb);
              if (connWall(nN)) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.3125, y0, z0, x0 + 0.6875, y0 + 0.875, z0 + 0.25, topTile, sideTile, botTile, depthShade);
              }
              if (connWall(nS)) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.3125, y0, z0 + 0.75, x0 + 0.6875, y0 + 0.875, z1, topTile, sideTile, botTile, depthShade);
              }
              if (connWall(nW)) {
                solidVerts = appendSolidBox(solidVerts, x0, y0, z0 + 0.3125, x0 + 0.25, y0 + 0.875, z0 + 0.6875, topTile, sideTile, botTile, depthShade);
              }
              if (connWall(nE)) {
                solidVerts = appendSolidBox(solidVerts, x0 + 0.75, y0, z0 + 0.3125, x1, y0 + 0.875, z0 + 0.6875, topTile, sideTile, botTile, depthShade);
              }
            } else if (isPaneBlock(block)) {
              const nN = this.sampleNeighborFast(lx, y, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nS = this.sampleNeighborFast(lx, y, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nW = this.sampleNeighborFast(lx - 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const nE = this.sampleNeighborFast(lx + 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
              const connPane = (nb: BlockType) => isPaneBlock(nb) || canConnectSolid(nb);
              const cN = connPane(nN);
              const cS = connPane(nS);
              const cW = connPane(nW);
              const cE = connPane(nE);
              solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0, z0 + 0.4375, x0 + 0.5625, y0 + 1.0, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
              if (cN) solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0, z0, x0 + 0.5625, y0 + 1.0, z0 + 0.4375, topTile, sideTile, botTile, depthShade);
              if (cS) solidVerts = appendSolidBox(solidVerts, x0 + 0.4375, y0, z0 + 0.5625, x0 + 0.5625, y0 + 1.0, z1, topTile, sideTile, botTile, depthShade);
              if (cW) solidVerts = appendSolidBox(solidVerts, x0, y0, z0 + 0.4375, x0 + 0.4375, y0 + 1.0, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
              if (cE) solidVerts = appendSolidBox(solidVerts, x0 + 0.5625, y0, z0 + 0.4375, x1, y0 + 1.0, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
            }
            continue;
          }

          if (isCropBlock(block)) {
            const belowBlock = this.sampleNeighborFast(
              lx,
              y - 1,
              lz,
              nxChunk,
              pxChunk,
              nzChunk,
              pzChunk,
              getNeighborBlock,
              wx0,
              wz0
            );
            const baseY = isFarmlandBlock(belowBlock) ? y0 - 0.0625 : y0;
            const topY = baseY + 1.0;
            const tileIdx = BLOCK_TOP_TILE[block];
            const uvRect = TILE_UV_CACHE[tileIdx] || TILE_UV_CACHE[0];
            const cropShade = y < 20 ? 0.78 : 0.96;

            ensureCutoutCapacity(cutoutVerts + 24);
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0, baseY, z0 + 0.25,
              x1, baseY, z0 + 0.25,
              x1, topY, z0 + 0.25,
              x0, topY, z0 + 0.25,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, cropShade
            );
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0, baseY, z0 + 0.75,
              x1, baseY, z0 + 0.75,
              x1, topY, z0 + 0.75,
              x0, topY, z0 + 0.75,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, cropShade
            );
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0 + 0.25, baseY, z0,
              x0 + 0.25, baseY, z1,
              x0 + 0.25, topY, z1,
              x0 + 0.25, topY, z0,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, cropShade
            );
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0 + 0.75, baseY, z0,
              x0 + 0.75, baseY, z1,
              x0 + 0.75, topY, z1,
              x0 + 0.75, topY, z0,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, cropShade
            );
            continue;
          }

          const isFarmlandSelf = isFarmlandBlock(block);
          const y1 = block === BlockType.WATER ? y + 0.9 : isFarmlandSelf ? y + 0.9375 : y + 1;
          const isEmissiveBlock = BLOCK_EMISSIVE_LUT[block] === 1;

          for (let f = 0; f < 6; f++) {
            const dir = FACE_DIRS[f];
            const nlx = lx + dir[0];
            const ny = y + dir[1];
            const nlz = lz + dir[2];

            const neighbor = this.sampleNeighborFast(
              nlx,
              ny,
              nlz,
              nxChunk,
              pxChunk,
              nzChunk,
              pzChunk,
              getNeighborBlock,
              wx0,
              wz0
            );

            const isFarmlandNeighbor = isFarmlandBlock(neighbor);
            const renderFace =
              block === BlockType.WATER
                ? neighbor === BlockType.AIR
                : f >= 2 && isFarmlandSelf && isFarmlandNeighbor
                ? false
                : !BLOCK_EXISTS_LUT[neighbor] ||
                  BLOCK_TRANSPARENT_LUT[neighbor] === 1 ||
                  (!isFarmlandSelf && isFarmlandNeighbor);
            if (!renderFace) continue;

            const tileIdx = f === 0 ? BLOCK_TOP_TILE[block] : f === 1 ? BLOCK_BOTTOM_TILE[block] : BLOCK_SIDE_TILE[block];
            const uvRect = TILE_UV_CACHE[tileIdx] || TILE_UV_CACHE[0];
            const uMin = uvRect.uMin;
            const uMax = uvRect.uMax;
            const vMin = uvRect.vMin;
            const vMax = uvRect.vMax;
            const nx = dir[0];
            const nvy = dir[1];
            const nz = dir[2];

            if (block === BlockType.WATER) {
              ensureWaterCapacity(waterVerts + 6);
              const pIdx = waterVerts * 3;
              const uIdx = waterVerts * 2;

              if (f === 0) {
                waterPosBuf[pIdx] = x0; waterPosBuf[pIdx + 1] = y1; waterPosBuf[pIdx + 2] = z1;
                waterPosBuf[pIdx + 3] = x1; waterPosBuf[pIdx + 4] = y1; waterPosBuf[pIdx + 5] = z1;
                waterPosBuf[pIdx + 6] = x1; waterPosBuf[pIdx + 7] = y1; waterPosBuf[pIdx + 8] = z0;
                waterPosBuf[pIdx + 9] = x0; waterPosBuf[pIdx + 10] = y1; waterPosBuf[pIdx + 11] = z1;
                waterPosBuf[pIdx + 12] = x1; waterPosBuf[pIdx + 13] = y1; waterPosBuf[pIdx + 14] = z0;
                waterPosBuf[pIdx + 15] = x0; waterPosBuf[pIdx + 16] = y1; waterPosBuf[pIdx + 17] = z0;
              } else if (f === 1) {
                waterPosBuf[pIdx] = x0; waterPosBuf[pIdx + 1] = y0; waterPosBuf[pIdx + 2] = z0;
                waterPosBuf[pIdx + 3] = x1; waterPosBuf[pIdx + 4] = y0; waterPosBuf[pIdx + 5] = z0;
                waterPosBuf[pIdx + 6] = x1; waterPosBuf[pIdx + 7] = y0; waterPosBuf[pIdx + 8] = z1;
                waterPosBuf[pIdx + 9] = x0; waterPosBuf[pIdx + 10] = y0; waterPosBuf[pIdx + 11] = z0;
                waterPosBuf[pIdx + 12] = x1; waterPosBuf[pIdx + 13] = y0; waterPosBuf[pIdx + 14] = z1;
                waterPosBuf[pIdx + 15] = x0; waterPosBuf[pIdx + 16] = y0; waterPosBuf[pIdx + 17] = z1;
              } else if (f === 2) {
                waterPosBuf[pIdx] = x1; waterPosBuf[pIdx + 1] = y0; waterPosBuf[pIdx + 2] = z0;
                waterPosBuf[pIdx + 3] = x0; waterPosBuf[pIdx + 4] = y0; waterPosBuf[pIdx + 5] = z0;
                waterPosBuf[pIdx + 6] = x0; waterPosBuf[pIdx + 7] = y1; waterPosBuf[pIdx + 8] = z0;
                waterPosBuf[pIdx + 9] = x1; waterPosBuf[pIdx + 10] = y0; waterPosBuf[pIdx + 11] = z0;
                waterPosBuf[pIdx + 12] = x0; waterPosBuf[pIdx + 13] = y1; waterPosBuf[pIdx + 14] = z0;
                waterPosBuf[pIdx + 15] = x1; waterPosBuf[pIdx + 16] = y1; waterPosBuf[pIdx + 17] = z0;
              } else if (f === 3) {
                waterPosBuf[pIdx] = x0; waterPosBuf[pIdx + 1] = y0; waterPosBuf[pIdx + 2] = z1;
                waterPosBuf[pIdx + 3] = x1; waterPosBuf[pIdx + 4] = y0; waterPosBuf[pIdx + 5] = z1;
                waterPosBuf[pIdx + 6] = x1; waterPosBuf[pIdx + 7] = y1; waterPosBuf[pIdx + 8] = z1;
                waterPosBuf[pIdx + 9] = x0; waterPosBuf[pIdx + 10] = y0; waterPosBuf[pIdx + 11] = z1;
                waterPosBuf[pIdx + 12] = x1; waterPosBuf[pIdx + 13] = y1; waterPosBuf[pIdx + 14] = z1;
                waterPosBuf[pIdx + 15] = x0; waterPosBuf[pIdx + 16] = y1; waterPosBuf[pIdx + 17] = z1;
              } else if (f === 4) {
                waterPosBuf[pIdx] = x0; waterPosBuf[pIdx + 1] = y0; waterPosBuf[pIdx + 2] = z0;
                waterPosBuf[pIdx + 3] = x0; waterPosBuf[pIdx + 4] = y0; waterPosBuf[pIdx + 5] = z1;
                waterPosBuf[pIdx + 6] = x0; waterPosBuf[pIdx + 7] = y1; waterPosBuf[pIdx + 8] = z1;
                waterPosBuf[pIdx + 9] = x0; waterPosBuf[pIdx + 10] = y0; waterPosBuf[pIdx + 11] = z0;
                waterPosBuf[pIdx + 12] = x0; waterPosBuf[pIdx + 13] = y1; waterPosBuf[pIdx + 14] = z1;
                waterPosBuf[pIdx + 15] = x0; waterPosBuf[pIdx + 16] = y1; waterPosBuf[pIdx + 17] = z0;
              } else {
                waterPosBuf[pIdx] = x1; waterPosBuf[pIdx + 1] = y0; waterPosBuf[pIdx + 2] = z1;
                waterPosBuf[pIdx + 3] = x1; waterPosBuf[pIdx + 4] = y0; waterPosBuf[pIdx + 5] = z0;
                waterPosBuf[pIdx + 6] = x1; waterPosBuf[pIdx + 7] = y1; waterPosBuf[pIdx + 8] = z0;
                waterPosBuf[pIdx + 9] = x1; waterPosBuf[pIdx + 10] = y0; waterPosBuf[pIdx + 11] = z1;
                waterPosBuf[pIdx + 12] = x1; waterPosBuf[pIdx + 13] = y1; waterPosBuf[pIdx + 14] = z0;
                waterPosBuf[pIdx + 15] = x1; waterPosBuf[pIdx + 16] = y1; waterPosBuf[pIdx + 17] = z1;
              }

              for (let k = 0; k < 18; k += 3) {
                waterNormBuf[pIdx + k] = nx;
                waterNormBuf[pIdx + k + 1] = nvy;
                waterNormBuf[pIdx + k + 2] = nz;
              }

              waterUvBuf[uIdx] = uMin; waterUvBuf[uIdx + 1] = vMin;
              waterUvBuf[uIdx + 2] = uMax; waterUvBuf[uIdx + 3] = vMin;
              waterUvBuf[uIdx + 4] = uMax; waterUvBuf[uIdx + 5] = vMax;
              waterUvBuf[uIdx + 6] = uMin; waterUvBuf[uIdx + 7] = vMin;
              waterUvBuf[uIdx + 8] = uMax; waterUvBuf[uIdx + 9] = vMax;
              waterUvBuf[uIdx + 10] = uMin; waterUvBuf[uIdx + 11] = vMax;

              waterVerts += 6;
            } else {
              let ao0 = 1.0, ao1 = 1.0, ao2 = 1.0, ao3 = 1.0;

              if (!isEmissiveBlock) {
                if (f === 0) {
                  const xp = this.sampleOccludingFast(lx + 1, ny, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const xn = this.sampleOccludingFast(lx - 1, ny, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const zp = this.sampleOccludingFast(lx, ny, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const zn = this.sampleOccludingFast(lx, ny, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  ao0 = this.cornerAO(xn, zp, this.sampleOccludingFast(lx - 1, ny, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao1 = this.cornerAO(xp, zp, this.sampleOccludingFast(lx + 1, ny, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao2 = this.cornerAO(xp, zn, this.sampleOccludingFast(lx + 1, ny, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao3 = this.cornerAO(xn, zn, this.sampleOccludingFast(lx - 1, ny, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                } else if (f === 2) {
                  const xp = this.sampleOccludingFast(lx + 1, y, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const xn = this.sampleOccludingFast(lx - 1, y, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yp = this.sampleOccludingFast(lx, y + 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yn = this.sampleOccludingFast(lx, y - 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  ao0 = this.cornerAO(xp, yn, this.sampleOccludingFast(lx + 1, y - 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao1 = this.cornerAO(xn, yn, this.sampleOccludingFast(lx - 1, y - 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao2 = this.cornerAO(xn, yp, this.sampleOccludingFast(lx - 1, y + 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao3 = this.cornerAO(xp, yp, this.sampleOccludingFast(lx + 1, y + 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                } else if (f === 3) {
                  const xp = this.sampleOccludingFast(lx + 1, y, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const xn = this.sampleOccludingFast(lx - 1, y, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yp = this.sampleOccludingFast(lx, y + 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yn = this.sampleOccludingFast(lx, y - 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  ao0 = this.cornerAO(xn, yn, this.sampleOccludingFast(lx - 1, y - 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao1 = this.cornerAO(xp, yn, this.sampleOccludingFast(lx + 1, y - 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao2 = this.cornerAO(xp, yp, this.sampleOccludingFast(lx + 1, y + 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao3 = this.cornerAO(xn, yp, this.sampleOccludingFast(lx - 1, y + 1, nlz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                } else if (f === 4) {
                  const zp = this.sampleOccludingFast(nlx, y, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const zn = this.sampleOccludingFast(nlx, y, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yp = this.sampleOccludingFast(nlx, y + 1, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yn = this.sampleOccludingFast(nlx, y - 1, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  ao0 = this.cornerAO(zn, yn, this.sampleOccludingFast(nlx, y - 1, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao1 = this.cornerAO(zp, yn, this.sampleOccludingFast(nlx, y - 1, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao2 = this.cornerAO(zp, yp, this.sampleOccludingFast(nlx, y + 1, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao3 = this.cornerAO(zn, yp, this.sampleOccludingFast(nlx, y + 1, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                } else if (f === 5) {
                  const zp = this.sampleOccludingFast(nlx, y, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const zn = this.sampleOccludingFast(nlx, y, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yp = this.sampleOccludingFast(nlx, y + 1, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  const yn = this.sampleOccludingFast(nlx, y - 1, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
                  ao0 = this.cornerAO(zp, yn, this.sampleOccludingFast(nlx, y - 1, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao1 = this.cornerAO(zn, yn, this.sampleOccludingFast(nlx, y - 1, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao2 = this.cornerAO(zn, yp, this.sampleOccludingFast(nlx, y + 1, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                  ao3 = this.cornerAO(zp, yp, this.sampleOccludingFast(nlx, y + 1, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0));
                }
              }

              const shoreTint =
                neighbor === BlockType.WATER
                  ? 0.66
                  : y <= 28 && (block === BlockType.SAND || block === BlockType.DIRT)
                  ? 0.80
                  : 1.0;
              const depthShade = y < 20 ? 0.78 : 1.0;
              const baseShade = (isEmissiveBlock ? 1.05 : FACE_SHADES[f] * depthShade) * shoreTint;
              const c0 = baseShade * ao0;
              const c1 = baseShade * ao1;
              const c2 = baseShade * ao2;
              const c3 = baseShade * ao3;
              const flipDiag = ao0 + ao2 < ao1 + ao3;

              ensureSolidCapacity(solidVerts + 6);
              const pIdx = solidVerts * 3;
              const uIdx = solidVerts * 2;

              if (f === 0) {
                if (flipDiag) {
                  solidPosBuf[pIdx] = x1; solidPosBuf[pIdx + 1] = y1; solidPosBuf[pIdx + 2] = z1;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y1; solidPosBuf[pIdx + 5] = z0;
                  solidPosBuf[pIdx + 6] = x0; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z0;
                  solidPosBuf[pIdx + 9] = x1; solidPosBuf[pIdx + 10] = y1; solidPosBuf[pIdx + 11] = z1;
                  solidPosBuf[pIdx + 12] = x0; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z0;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y1; solidPosBuf[pIdx + 17] = z1;
                } else {
                  solidPosBuf[pIdx] = x0; solidPosBuf[pIdx + 1] = y1; solidPosBuf[pIdx + 2] = z1;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y1; solidPosBuf[pIdx + 5] = z1;
                  solidPosBuf[pIdx + 6] = x1; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z0;
                  solidPosBuf[pIdx + 9] = x0; solidPosBuf[pIdx + 10] = y1; solidPosBuf[pIdx + 11] = z1;
                  solidPosBuf[pIdx + 12] = x1; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z0;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y1; solidPosBuf[pIdx + 17] = z0;
                }
              } else if (f === 1) {
                if (flipDiag) {
                  solidPosBuf[pIdx] = x1; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z0;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y0; solidPosBuf[pIdx + 5] = z1;
                  solidPosBuf[pIdx + 6] = x0; solidPosBuf[pIdx + 7] = y0; solidPosBuf[pIdx + 8] = z1;
                  solidPosBuf[pIdx + 9] = x1; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z0;
                  solidPosBuf[pIdx + 12] = x0; solidPosBuf[pIdx + 13] = y0; solidPosBuf[pIdx + 14] = z1;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y0; solidPosBuf[pIdx + 17] = z0;
                } else {
                  solidPosBuf[pIdx] = x0; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z0;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y0; solidPosBuf[pIdx + 5] = z0;
                  solidPosBuf[pIdx + 6] = x1; solidPosBuf[pIdx + 7] = y0; solidPosBuf[pIdx + 8] = z1;
                  solidPosBuf[pIdx + 9] = x0; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z0;
                  solidPosBuf[pIdx + 12] = x1; solidPosBuf[pIdx + 13] = y0; solidPosBuf[pIdx + 14] = z1;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y0; solidPosBuf[pIdx + 17] = z1;
                }
              } else if (f === 2) {
                if (flipDiag) {
                  solidPosBuf[pIdx] = x0; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z0;
                  solidPosBuf[pIdx + 3] = x0; solidPosBuf[pIdx + 4] = y1; solidPosBuf[pIdx + 5] = z0;
                  solidPosBuf[pIdx + 6] = x1; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z0;
                  solidPosBuf[pIdx + 9] = x0; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z0;
                  solidPosBuf[pIdx + 12] = x1; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z0;
                  solidPosBuf[pIdx + 15] = x1; solidPosBuf[pIdx + 16] = y0; solidPosBuf[pIdx + 17] = z0;
                } else {
                  solidPosBuf[pIdx] = x1; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z0;
                  solidPosBuf[pIdx + 3] = x0; solidPosBuf[pIdx + 4] = y0; solidPosBuf[pIdx + 5] = z0;
                  solidPosBuf[pIdx + 6] = x0; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z0;
                  solidPosBuf[pIdx + 9] = x1; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z0;
                  solidPosBuf[pIdx + 12] = x0; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z0;
                  solidPosBuf[pIdx + 15] = x1; solidPosBuf[pIdx + 16] = y1; solidPosBuf[pIdx + 17] = z0;
                }
              } else if (f === 3) {
                if (flipDiag) {
                  solidPosBuf[pIdx] = x1; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z1;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y1; solidPosBuf[pIdx + 5] = z1;
                  solidPosBuf[pIdx + 6] = x0; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z1;
                  solidPosBuf[pIdx + 9] = x1; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z1;
                  solidPosBuf[pIdx + 12] = x0; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z1;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y0; solidPosBuf[pIdx + 17] = z1;
                } else {
                  solidPosBuf[pIdx] = x0; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z1;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y0; solidPosBuf[pIdx + 5] = z1;
                  solidPosBuf[pIdx + 6] = x1; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z1;
                  solidPosBuf[pIdx + 9] = x0; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z1;
                  solidPosBuf[pIdx + 12] = x1; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z1;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y1; solidPosBuf[pIdx + 17] = z1;
                }
              } else if (f === 4) {
                if (flipDiag) {
                  solidPosBuf[pIdx] = x0; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z1;
                  solidPosBuf[pIdx + 3] = x0; solidPosBuf[pIdx + 4] = y1; solidPosBuf[pIdx + 5] = z1;
                  solidPosBuf[pIdx + 6] = x0; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z0;
                  solidPosBuf[pIdx + 9] = x0; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z1;
                  solidPosBuf[pIdx + 12] = x0; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z0;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y0; solidPosBuf[pIdx + 17] = z0;
                } else {
                  solidPosBuf[pIdx] = x0; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z0;
                  solidPosBuf[pIdx + 3] = x0; solidPosBuf[pIdx + 4] = y0; solidPosBuf[pIdx + 5] = z1;
                  solidPosBuf[pIdx + 6] = x0; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z1;
                  solidPosBuf[pIdx + 9] = x0; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z0;
                  solidPosBuf[pIdx + 12] = x0; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z1;
                  solidPosBuf[pIdx + 15] = x0; solidPosBuf[pIdx + 16] = y1; solidPosBuf[pIdx + 17] = z0;
                }
              } else {
                if (flipDiag) {
                  solidPosBuf[pIdx] = x1; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z0;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y1; solidPosBuf[pIdx + 5] = z0;
                  solidPosBuf[pIdx + 6] = x1; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z1;
                  solidPosBuf[pIdx + 9] = x1; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z0;
                  solidPosBuf[pIdx + 12] = x1; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z1;
                  solidPosBuf[pIdx + 15] = x1; solidPosBuf[pIdx + 16] = y0; solidPosBuf[pIdx + 17] = z1;
                } else {
                  solidPosBuf[pIdx] = x1; solidPosBuf[pIdx + 1] = y0; solidPosBuf[pIdx + 2] = z1;
                  solidPosBuf[pIdx + 3] = x1; solidPosBuf[pIdx + 4] = y0; solidPosBuf[pIdx + 5] = z0;
                  solidPosBuf[pIdx + 6] = x1; solidPosBuf[pIdx + 7] = y1; solidPosBuf[pIdx + 8] = z0;
                  solidPosBuf[pIdx + 9] = x1; solidPosBuf[pIdx + 10] = y0; solidPosBuf[pIdx + 11] = z1;
                  solidPosBuf[pIdx + 12] = x1; solidPosBuf[pIdx + 13] = y1; solidPosBuf[pIdx + 14] = z0;
                  solidPosBuf[pIdx + 15] = x1; solidPosBuf[pIdx + 16] = y1; solidPosBuf[pIdx + 17] = z1;
                }
              }

              for (let k = 0; k < 18; k += 3) {
                solidNormBuf[pIdx + k] = nx;
                solidNormBuf[pIdx + k + 1] = nvy;
                solidNormBuf[pIdx + k + 2] = nz;
              }

              if (flipDiag) {
                solidColBuf[pIdx] = c1; solidColBuf[pIdx + 1] = c1; solidColBuf[pIdx + 2] = c1;
                solidColBuf[pIdx + 3] = c2; solidColBuf[pIdx + 4] = c2; solidColBuf[pIdx + 5] = c2;
                solidColBuf[pIdx + 6] = c3; solidColBuf[pIdx + 7] = c3; solidColBuf[pIdx + 8] = c3;
                solidColBuf[pIdx + 9] = c1; solidColBuf[pIdx + 10] = c1; solidColBuf[pIdx + 11] = c1;
                solidColBuf[pIdx + 12] = c3; solidColBuf[pIdx + 13] = c3; solidColBuf[pIdx + 14] = c3;
                solidColBuf[pIdx + 15] = c0; solidColBuf[pIdx + 16] = c0; solidColBuf[pIdx + 17] = c0;

                solidUvBuf[uIdx] = uMax; solidUvBuf[uIdx + 1] = vMin;
                solidUvBuf[uIdx + 2] = uMax; solidUvBuf[uIdx + 3] = vMax;
                solidUvBuf[uIdx + 4] = uMin; solidUvBuf[uIdx + 5] = vMax;
                solidUvBuf[uIdx + 6] = uMax; solidUvBuf[uIdx + 7] = vMin;
                solidUvBuf[uIdx + 8] = uMin; solidUvBuf[uIdx + 9] = vMax;
                solidUvBuf[uIdx + 10] = uMin; solidUvBuf[uIdx + 11] = vMin;
              } else {
                solidColBuf[pIdx] = c0; solidColBuf[pIdx + 1] = c0; solidColBuf[pIdx + 2] = c0;
                solidColBuf[pIdx + 3] = c1; solidColBuf[pIdx + 4] = c1; solidColBuf[pIdx + 5] = c1;
                solidColBuf[pIdx + 6] = c2; solidColBuf[pIdx + 7] = c2; solidColBuf[pIdx + 8] = c2;
                solidColBuf[pIdx + 9] = c0; solidColBuf[pIdx + 10] = c0; solidColBuf[pIdx + 11] = c0;
                solidColBuf[pIdx + 12] = c2; solidColBuf[pIdx + 13] = c2; solidColBuf[pIdx + 14] = c2;
                solidColBuf[pIdx + 15] = c3; solidColBuf[pIdx + 16] = c3; solidColBuf[pIdx + 17] = c3;

                solidUvBuf[uIdx] = uMin; solidUvBuf[uIdx + 1] = vMin;
                solidUvBuf[uIdx + 2] = uMax; solidUvBuf[uIdx + 3] = vMin;
                solidUvBuf[uIdx + 4] = uMax; solidUvBuf[uIdx + 5] = vMax;
                solidUvBuf[uIdx + 6] = uMin; solidUvBuf[uIdx + 7] = vMin;
                solidUvBuf[uIdx + 8] = uMax; solidUvBuf[uIdx + 9] = vMax;
                solidUvBuf[uIdx + 10] = uMin; solidUvBuf[uIdx + 11] = vMax;
              }

              solidVerts += 6;
            }
          }
        }
      }
    }

    if (solidVerts > 0) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(solidPosBuf.slice(0, solidVerts * 3), 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(solidNormBuf.slice(0, solidVerts * 3), 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(solidUvBuf.slice(0, solidVerts * 2), 2));
      geom.setAttribute('color', new THREE.BufferAttribute(solidColBuf.slice(0, solidVerts * 3), 3));
      geom.computeBoundingSphere();

      this.mesh = new THREE.Mesh(geom, solidMaterial);
      this.mesh.receiveShadow = true;
      this.mesh.matrixAutoUpdate = false;
      this.mesh.updateMatrix();
      this.scene.add(this.mesh);
    }

    if (waterVerts > 0) {
      const wGeom = new THREE.BufferGeometry();
      wGeom.setAttribute('position', new THREE.BufferAttribute(waterPosBuf.slice(0, waterVerts * 3), 3));
      wGeom.setAttribute('normal', new THREE.BufferAttribute(waterNormBuf.slice(0, waterVerts * 3), 3));
      wGeom.setAttribute('uv', new THREE.BufferAttribute(waterUvBuf.slice(0, waterVerts * 2), 2));
      wGeom.computeBoundingSphere();

      this.waterMesh = new THREE.Mesh(wGeom, waterMaterial);
      this.waterMesh.receiveShadow = false;
      this.waterMesh.renderOrder = 2;
      this.waterMesh.matrixAutoUpdate = false;
      this.waterMesh.updateMatrix();
      this.scene.add(this.waterMesh);
    }

    if (cutoutVerts > 0) {
      const cGeom = new THREE.BufferGeometry();
      cGeom.setAttribute('position', new THREE.BufferAttribute(cutPosBuf.slice(0, cutoutVerts * 3), 3));
      cGeom.setAttribute('normal', new THREE.BufferAttribute(cutNormBuf.slice(0, cutoutVerts * 3), 3));
      cGeom.setAttribute('uv', new THREE.BufferAttribute(cutUvBuf.slice(0, cutoutVerts * 2), 2));
      cGeom.setAttribute('color', new THREE.BufferAttribute(cutColBuf.slice(0, cutoutVerts * 3), 3));
      cGeom.setAttribute('aWindWeight', new THREE.BufferAttribute(cutWindBuf.slice(0, cutoutVerts), 1));
      cGeom.computeBoundingSphere();

      this.cutoutMesh = new THREE.Mesh(cGeom, cutoutMaterial);
      this.cutoutMesh.receiveShadow = true;
      this.cutoutMesh.matrixAutoUpdate = false;
      this.cutoutMesh.updateMatrix();
      this.scene.add(this.cutoutMesh);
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
    if (this.cutoutMesh) {
      this.scene.remove(this.cutoutMesh);
      this.cutoutMesh.geometry.dispose();
      this.cutoutMesh = null;
    }
  }
}
