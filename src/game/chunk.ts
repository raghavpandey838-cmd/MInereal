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
const BLOCK_GLASS_LUT = new Uint8Array(256);
const BLOCK_TRANSLUCENT_SOLID_LUT = new Uint8Array(256);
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
  BLOCK_GLASS_LUT[id] =
    id === BlockType.GLASS ||
    id === BlockType.STAINED_GLASS_CYAN ||
    id === BlockType.STAINED_GLASS_RED ||
    id === BlockType.STAINED_GLASS_WHITE ||
    isPaneBlock(id as BlockType)
      ? 1
      : 0;
  BLOCK_TRANSLUCENT_SOLID_LUT[id] =
    id === BlockType.ICE ||
    id === BlockType.SLIME_BLOCK ||
    id === BlockType.HONEY_BLOCK
      ? 1
      : 0;
  BLOCK_OCCLUDER_LUT[id] =
    id !== BlockType.AIR &&
    id !== BlockType.WATER &&
    id !== BlockType.LAVA &&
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
const INITIAL_CUTOUT_VERTS = 4096;
const INITIAL_GLASS_VERTS = 2048;
const INITIAL_TRANS_VERTS = 2048;
const INITIAL_LAVA_VERTS = 1024;
const INITIAL_FLAME_VERTS = 512;

// Lazy per-chunk column biome tint caches (zero GC allocations)
const grassTintCache = new Float32Array(256 * 3);
const grassTintFlags = new Uint8Array(256);
const leafTintCache = new Float32Array(256 * 3);
const leafTintFlags = new Uint8Array(256);
const tintTmp: [number, number, number] = [1, 1, 1];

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

let glassPosBuf = new Float32Array(INITIAL_GLASS_VERTS * 3);
let glassNormBuf = new Float32Array(INITIAL_GLASS_VERTS * 3);
let glassColBuf = new Float32Array(INITIAL_GLASS_VERTS * 3);
let glassUvBuf = new Float32Array(INITIAL_GLASS_VERTS * 2);
let glassCapVerts = INITIAL_GLASS_VERTS;

let transPosBuf = new Float32Array(INITIAL_TRANS_VERTS * 3);
let transNormBuf = new Float32Array(INITIAL_TRANS_VERTS * 3);
let transColBuf = new Float32Array(INITIAL_TRANS_VERTS * 3);
let transUvBuf = new Float32Array(INITIAL_TRANS_VERTS * 2);
let transCapVerts = INITIAL_TRANS_VERTS;

let lavaPosBuf = new Float32Array(INITIAL_LAVA_VERTS * 3);
let lavaNormBuf = new Float32Array(INITIAL_LAVA_VERTS * 3);
let lavaUvBuf = new Float32Array(INITIAL_LAVA_VERTS * 2);
let lavaCapVerts = INITIAL_LAVA_VERTS;

let flamePosBuf = new Float32Array(INITIAL_FLAME_VERTS * 3);
let flameUvBuf = new Float32Array(INITIAL_FLAME_VERTS * 2);
let flamePhaseBuf = new Float32Array(INITIAL_FLAME_VERTS);
let flameCapVerts = INITIAL_FLAME_VERTS;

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

function ensureGlassCapacity(neededVerts: number) {
  if (neededVerts <= glassCapVerts) return;
  const nextCap = Math.max(neededVerts + 1024, glassCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(glassPosBuf);
  glassPosBuf = nextPos;

  const nextNorm = new Float32Array(nextCap * 3);
  nextNorm.set(glassNormBuf);
  glassNormBuf = nextNorm;

  const nextCol = new Float32Array(nextCap * 3);
  nextCol.set(glassColBuf);
  glassColBuf = nextCol;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(glassUvBuf);
  glassUvBuf = nextUv;

  glassCapVerts = nextCap;
}

function ensureTransCapacity(neededVerts: number) {
  if (neededVerts <= transCapVerts) return;
  const nextCap = Math.max(neededVerts + 1024, transCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(transPosBuf);
  transPosBuf = nextPos;

  const nextNorm = new Float32Array(nextCap * 3);
  nextNorm.set(transNormBuf);
  transNormBuf = nextNorm;

  const nextCol = new Float32Array(nextCap * 3);
  nextCol.set(transColBuf);
  transColBuf = nextCol;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(transUvBuf);
  transUvBuf = nextUv;

  transCapVerts = nextCap;
}

function ensureLavaCapacity(neededVerts: number) {
  if (neededVerts <= lavaCapVerts) return;
  const nextCap = Math.max(neededVerts + 512, lavaCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(lavaPosBuf);
  lavaPosBuf = nextPos;

  const nextNorm = new Float32Array(nextCap * 3);
  nextNorm.set(lavaNormBuf);
  lavaNormBuf = nextNorm;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(lavaUvBuf);
  lavaUvBuf = nextUv;

  lavaCapVerts = nextCap;
}

function ensureFlameCapacity(neededVerts: number) {
  if (neededVerts <= flameCapVerts) return;
  const nextCap = Math.max(neededVerts + 256, flameCapVerts * 2);
  const nextPos = new Float32Array(nextCap * 3);
  nextPos.set(flamePosBuf);
  flamePosBuf = nextPos;

  const nextUv = new Float32Array(nextCap * 2);
  nextUv.set(flameUvBuf);
  flameUvBuf = nextUv;

  const nextPhase = new Float32Array(nextCap);
  nextPhase.set(flamePhaseBuf);
  flamePhaseBuf = nextPhase;

  flameCapVerts = nextCap;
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
  shade: number,
  tr: number = 1,
  tg: number = 1,
  tb: number = 1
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

  const cr = shade * tr;
  const cg = shade * tg;
  const cb = shade * tb;
  for (let k = 0; k < 18; k += 3) {
    cutNormBuf[p + k] = 0;
    cutNormBuf[p + k + 1] = 1;
    cutNormBuf[p + k + 2] = 0;
    cutColBuf[p + k] = cr;
    cutColBuf[p + k + 1] = cg;
    cutColBuf[p + k + 2] = cb;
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

function appendGlassBox(
  glassVerts: number,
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
  ensureGlassCapacity(glassVerts + 36);
  const faces: [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number][] = [
    [bx0, by1, bz1, bx1, by1, bz1, bx1, by1, bz0, bx0, by1, bz0, 0, 1, 0, topTile],
    [bx0, by0, bz0, bx1, by0, bz0, bx1, by0, bz1, bx0, by0, bz1, 0, -1, 0, bottomTile],
    [bx1, by0, bz0, bx0, by0, bz0, bx0, by1, bz0, bx1, by1, bz0, 0, 0, -1, sideTile],
    [bx0, by0, bz1, bx1, by0, bz1, bx1, by1, bz1, bx0, by1, bz1, 0, 0, 1, sideTile],
    [bx0, by0, bz0, bx0, by0, bz1, bx0, by1, bz1, bx0, by1, bz0, -1, 0, 0, sideTile],
    [bx1, by0, bz1, bx1, by0, bz0, bx1, by1, bz0, bx1, by1, bz1, 1, 0, 0, sideTile],
  ];
  let vo = glassVerts;
  for (let f = 0; f < 6; f++) {
    const fc = faces[f];
    const uv = TILE_UV_CACHE[fc[15]] || TILE_UV_CACHE[0];
    const shade = (0.90 + FACE_SHADES[f] * 0.10) * depthShade;
    const pIdx = vo * 3;
    const uIdx = vo * 2;
    glassPosBuf[pIdx] = fc[0]; glassPosBuf[pIdx + 1] = fc[1]; glassPosBuf[pIdx + 2] = fc[2];
    glassPosBuf[pIdx + 3] = fc[3]; glassPosBuf[pIdx + 4] = fc[4]; glassPosBuf[pIdx + 5] = fc[5];
    glassPosBuf[pIdx + 6] = fc[6]; glassPosBuf[pIdx + 7] = fc[7]; glassPosBuf[pIdx + 8] = fc[8];
    glassPosBuf[pIdx + 9] = fc[0]; glassPosBuf[pIdx + 10] = fc[1]; glassPosBuf[pIdx + 11] = fc[2];
    glassPosBuf[pIdx + 12] = fc[6]; glassPosBuf[pIdx + 13] = fc[7]; glassPosBuf[pIdx + 14] = fc[8];
    glassPosBuf[pIdx + 15] = fc[9]; glassPosBuf[pIdx + 16] = fc[10]; glassPosBuf[pIdx + 17] = fc[11];
    for (let k = 0; k < 18; k += 3) {
      glassNormBuf[pIdx + k] = fc[12];
      glassNormBuf[pIdx + k + 1] = fc[13];
      glassNormBuf[pIdx + k + 2] = fc[14];
      glassColBuf[pIdx + k] = shade;
      glassColBuf[pIdx + k + 1] = shade;
      glassColBuf[pIdx + k + 2] = shade;
    }
    glassUvBuf[uIdx] = uv.uMin; glassUvBuf[uIdx + 1] = uv.vMin;
    glassUvBuf[uIdx + 2] = uv.uMax; glassUvBuf[uIdx + 3] = uv.vMin;
    glassUvBuf[uIdx + 4] = uv.uMax; glassUvBuf[uIdx + 5] = uv.vMax;
    glassUvBuf[uIdx + 6] = uv.uMin; glassUvBuf[uIdx + 7] = uv.vMin;
    glassUvBuf[uIdx + 8] = uv.uMax; glassUvBuf[uIdx + 9] = uv.vMax;
    glassUvBuf[uIdx + 10] = uv.uMin; glassUvBuf[uIdx + 11] = uv.vMax;
    vo += 6;
  }
  return vo;
}

function appendCubeFaceTo(
  posBuf: Float32Array,
  normBuf: Float32Array,
  colBuf: Float32Array,
  uvBuf: Float32Array,
  vertOffset: number,
  f: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  nx: number,
  ny: number,
  nz: number,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  flipDiag: boolean,
  tr: number = 1,
  tg: number = 1,
  tb: number = 1
): number {
  const pIdx = vertOffset * 3;
  const uIdx = vertOffset * 2;
  if (f === 0) {
    if (flipDiag) {
      posBuf[pIdx] = x1; posBuf[pIdx + 1] = y1; posBuf[pIdx + 2] = z1;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y1; posBuf[pIdx + 5] = z0;
      posBuf[pIdx + 6] = x0; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z0;
      posBuf[pIdx + 9] = x1; posBuf[pIdx + 10] = y1; posBuf[pIdx + 11] = z1;
      posBuf[pIdx + 12] = x0; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z0;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y1; posBuf[pIdx + 17] = z1;
    } else {
      posBuf[pIdx] = x0; posBuf[pIdx + 1] = y1; posBuf[pIdx + 2] = z1;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y1; posBuf[pIdx + 5] = z1;
      posBuf[pIdx + 6] = x1; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z0;
      posBuf[pIdx + 9] = x0; posBuf[pIdx + 10] = y1; posBuf[pIdx + 11] = z1;
      posBuf[pIdx + 12] = x1; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z0;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y1; posBuf[pIdx + 17] = z0;
    }
  } else if (f === 1) {
    if (flipDiag) {
      posBuf[pIdx] = x1; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z0;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y0; posBuf[pIdx + 5] = z1;
      posBuf[pIdx + 6] = x0; posBuf[pIdx + 7] = y0; posBuf[pIdx + 8] = z1;
      posBuf[pIdx + 9] = x1; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z0;
      posBuf[pIdx + 12] = x0; posBuf[pIdx + 13] = y0; posBuf[pIdx + 14] = z1;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y0; posBuf[pIdx + 17] = z0;
    } else {
      posBuf[pIdx] = x0; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z0;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y0; posBuf[pIdx + 5] = z0;
      posBuf[pIdx + 6] = x1; posBuf[pIdx + 7] = y0; posBuf[pIdx + 8] = z1;
      posBuf[pIdx + 9] = x0; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z0;
      posBuf[pIdx + 12] = x1; posBuf[pIdx + 13] = y0; posBuf[pIdx + 14] = z1;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y0; posBuf[pIdx + 17] = z1;
    }
  } else if (f === 2) {
    if (flipDiag) {
      posBuf[pIdx] = x0; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z0;
      posBuf[pIdx + 3] = x0; posBuf[pIdx + 4] = y1; posBuf[pIdx + 5] = z0;
      posBuf[pIdx + 6] = x1; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z0;
      posBuf[pIdx + 9] = x0; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z0;
      posBuf[pIdx + 12] = x1; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z0;
      posBuf[pIdx + 15] = x1; posBuf[pIdx + 16] = y0; posBuf[pIdx + 17] = z0;
    } else {
      posBuf[pIdx] = x1; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z0;
      posBuf[pIdx + 3] = x0; posBuf[pIdx + 4] = y0; posBuf[pIdx + 5] = z0;
      posBuf[pIdx + 6] = x0; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z0;
      posBuf[pIdx + 9] = x1; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z0;
      posBuf[pIdx + 12] = x0; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z0;
      posBuf[pIdx + 15] = x1; posBuf[pIdx + 16] = y1; posBuf[pIdx + 17] = z0;
    }
  } else if (f === 3) {
    if (flipDiag) {
      posBuf[pIdx] = x1; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z1;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y1; posBuf[pIdx + 5] = z1;
      posBuf[pIdx + 6] = x0; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z1;
      posBuf[pIdx + 9] = x1; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z1;
      posBuf[pIdx + 12] = x0; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z1;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y0; posBuf[pIdx + 17] = z1;
    } else {
      posBuf[pIdx] = x0; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z1;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y0; posBuf[pIdx + 5] = z1;
      posBuf[pIdx + 6] = x1; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z1;
      posBuf[pIdx + 9] = x0; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z1;
      posBuf[pIdx + 12] = x1; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z1;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y1; posBuf[pIdx + 17] = z1;
    }
  } else if (f === 4) {
    if (flipDiag) {
      posBuf[pIdx] = x0; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z1;
      posBuf[pIdx + 3] = x0; posBuf[pIdx + 4] = y1; posBuf[pIdx + 5] = z1;
      posBuf[pIdx + 6] = x0; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z0;
      posBuf[pIdx + 9] = x0; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z1;
      posBuf[pIdx + 12] = x0; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z0;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y0; posBuf[pIdx + 17] = z0;
    } else {
      posBuf[pIdx] = x0; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z0;
      posBuf[pIdx + 3] = x0; posBuf[pIdx + 4] = y0; posBuf[pIdx + 5] = z1;
      posBuf[pIdx + 6] = x0; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z1;
      posBuf[pIdx + 9] = x0; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z0;
      posBuf[pIdx + 12] = x0; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z1;
      posBuf[pIdx + 15] = x0; posBuf[pIdx + 16] = y1; posBuf[pIdx + 17] = z0;
    }
  } else {
    if (flipDiag) {
      posBuf[pIdx] = x1; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z0;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y1; posBuf[pIdx + 5] = z0;
      posBuf[pIdx + 6] = x1; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z1;
      posBuf[pIdx + 9] = x1; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z0;
      posBuf[pIdx + 12] = x1; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z1;
      posBuf[pIdx + 15] = x1; posBuf[pIdx + 16] = y0; posBuf[pIdx + 17] = z1;
    } else {
      posBuf[pIdx] = x1; posBuf[pIdx + 1] = y0; posBuf[pIdx + 2] = z1;
      posBuf[pIdx + 3] = x1; posBuf[pIdx + 4] = y0; posBuf[pIdx + 5] = z0;
      posBuf[pIdx + 6] = x1; posBuf[pIdx + 7] = y1; posBuf[pIdx + 8] = z0;
      posBuf[pIdx + 9] = x1; posBuf[pIdx + 10] = y0; posBuf[pIdx + 11] = z1;
      posBuf[pIdx + 12] = x1; posBuf[pIdx + 13] = y1; posBuf[pIdx + 14] = z0;
      posBuf[pIdx + 15] = x1; posBuf[pIdx + 16] = y1; posBuf[pIdx + 17] = z1;
    }
  }
  for (let k = 0; k < 18; k += 3) {
    normBuf[pIdx + k] = nx;
    normBuf[pIdx + k + 1] = ny;
    normBuf[pIdx + k + 2] = nz;
  }
  if (flipDiag) {
    colBuf[pIdx] = c1 * tr; colBuf[pIdx + 1] = c1 * tg; colBuf[pIdx + 2] = c1 * tb;
    colBuf[pIdx + 3] = c2 * tr; colBuf[pIdx + 4] = c2 * tg; colBuf[pIdx + 5] = c2 * tb;
    colBuf[pIdx + 6] = c3 * tr; colBuf[pIdx + 7] = c3 * tg; colBuf[pIdx + 8] = c3 * tb;
    colBuf[pIdx + 9] = c1 * tr; colBuf[pIdx + 10] = c1 * tg; colBuf[pIdx + 11] = c1 * tb;
    colBuf[pIdx + 12] = c3 * tr; colBuf[pIdx + 13] = c3 * tg; colBuf[pIdx + 14] = c3 * tb;
    colBuf[pIdx + 15] = c0 * tr; colBuf[pIdx + 16] = c0 * tg; colBuf[pIdx + 17] = c0 * tb;
    uvBuf[uIdx] = uMax; uvBuf[uIdx + 1] = vMin;
    uvBuf[uIdx + 2] = uMax; uvBuf[uIdx + 3] = vMax;
    uvBuf[uIdx + 4] = uMin; uvBuf[uIdx + 5] = vMax;
    uvBuf[uIdx + 6] = uMax; uvBuf[uIdx + 7] = vMin;
    uvBuf[uIdx + 8] = uMin; uvBuf[uIdx + 9] = vMax;
    uvBuf[uIdx + 10] = uMin; uvBuf[uIdx + 11] = vMin;
  } else {
    colBuf[pIdx] = c0 * tr; colBuf[pIdx + 1] = c0 * tg; colBuf[pIdx + 2] = c0 * tb;
    colBuf[pIdx + 3] = c1 * tr; colBuf[pIdx + 4] = c1 * tg; colBuf[pIdx + 5] = c1 * tb;
    colBuf[pIdx + 6] = c2 * tr; colBuf[pIdx + 7] = c2 * tg; colBuf[pIdx + 8] = c2 * tb;
    colBuf[pIdx + 9] = c0 * tr; colBuf[pIdx + 10] = c0 * tg; colBuf[pIdx + 11] = c0 * tb;
    colBuf[pIdx + 12] = c2 * tr; colBuf[pIdx + 13] = c2 * tg; colBuf[pIdx + 14] = c2 * tb;
    colBuf[pIdx + 15] = c3 * tr; colBuf[pIdx + 16] = c3 * tg; colBuf[pIdx + 17] = c3 * tb;
    uvBuf[uIdx] = uMin; uvBuf[uIdx + 1] = vMin;
    uvBuf[uIdx + 2] = uMax; uvBuf[uIdx + 3] = vMin;
    uvBuf[uIdx + 4] = uMax; uvBuf[uIdx + 5] = vMax;
    uvBuf[uIdx + 6] = uMin; uvBuf[uIdx + 7] = vMin;
    uvBuf[uIdx + 8] = uMax; uvBuf[uIdx + 9] = vMax;
    uvBuf[uIdx + 10] = uMin; uvBuf[uIdx + 11] = vMax;
  }
  return vertOffset + 6;
}

// Cropped UV helper for 3D torch wood stick & ember head using tile 35 texels (zero black background)
const TORCH_TILE_UV = TILE_UV_CACHE[35] || TILE_UV_CACHE[0];
const TORCH_STICK_U0 = TORCH_TILE_UV.uMin + (TORCH_TILE_UV.uMax - TORCH_TILE_UV.uMin) * (7.05 / 16);
const TORCH_STICK_U1 = TORCH_TILE_UV.uMin + (TORCH_TILE_UV.uMax - TORCH_TILE_UV.uMin) * (8.95 / 16);
const TORCH_STICK_V1 = TORCH_TILE_UV.vMax + (TORCH_TILE_UV.vMin - TORCH_TILE_UV.vMax) * (6.1 / 16);
const TORCH_STICK_V0 = TORCH_TILE_UV.vMax + (TORCH_TILE_UV.vMin - TORCH_TILE_UV.vMax) * (15.9 / 16);
const TORCH_HEAD_U0 = TORCH_TILE_UV.uMin + (TORCH_TILE_UV.uMax - TORCH_TILE_UV.uMin) * (6.1 / 16);
const TORCH_HEAD_U1 = TORCH_TILE_UV.uMin + (TORCH_TILE_UV.uMax - TORCH_TILE_UV.uMin) * (9.9 / 16);
const TORCH_HEAD_V1 = TORCH_TILE_UV.vMax + (TORCH_TILE_UV.vMin - TORCH_TILE_UV.vMax) * (3.1 / 16);
const TORCH_HEAD_V0 = TORCH_TILE_UV.vMax + (TORCH_TILE_UV.vMin - TORCH_TILE_UV.vMax) * (5.9 / 16);

function appendOrientedSolidBox(
  solidVerts: number,
  ox: number,
  oy: number,
  oz: number,
  rx: number,
  ry: number,
  rz: number,
  ux: number,
  uy: number,
  uz: number,
  fx: number,
  fy: number,
  fz: number,
  hw: number,
  y0: number,
  y1: number,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  shade: number
): number {
  ensureSolidCapacity(solidVerts + 36);
  const pt = (sx: number, sy: number, sz: number): [number, number, number] => [
    ox + rx * sx + ux * sy + fx * sz,
    oy + ry * sx + uy * sy + fy * sz,
    oz + rz * sx + uz * sy + fz * sz,
  ];
  const p000 = pt(-hw, y0, -hw);
  const p100 = pt(hw, y0, -hw);
  const p101 = pt(hw, y0, hw);
  const p001 = pt(-hw, y0, hw);
  const p010 = pt(-hw, y1, -hw);
  const p110 = pt(hw, y1, -hw);
  const p111 = pt(hw, y1, hw);
  const p011 = pt(-hw, y1, hw);

  const quads: [[number, number, number], [number, number, number], [number, number, number], [number, number, number], number, number, number, number][] = [
    [p011, p111, p110, p010, ux, uy, uz, 1.0],      // top
    [p000, p100, p101, p001, -ux, -uy, -uz, 0.55],  // bottom
    [p100, p000, p010, p110, -fx, -fy, -fz, 0.80],  // north
    [p001, p101, p111, p011, fx, fy, fz, 0.80],     // south
    [p000, p001, p011, p010, -rx, -ry, -rz, 0.70],  // west
    [p101, p100, p110, p111, rx, ry, rz, 0.70],     // east
  ];

  let vo = solidVerts;
  for (let i = 0; i < 6; i++) {
    const q = quads[i];
    const [a, b, c, d, nx, ny, nz, fs] = q;
    const pIdx = vo * 3;
    const uIdx = vo * 2;
    const s = shade * fs;
    solidPosBuf[pIdx] = a[0]; solidPosBuf[pIdx + 1] = a[1]; solidPosBuf[pIdx + 2] = a[2];
    solidPosBuf[pIdx + 3] = b[0]; solidPosBuf[pIdx + 4] = b[1]; solidPosBuf[pIdx + 5] = b[2];
    solidPosBuf[pIdx + 6] = c[0]; solidPosBuf[pIdx + 7] = c[1]; solidPosBuf[pIdx + 8] = c[2];
    solidPosBuf[pIdx + 9] = a[0]; solidPosBuf[pIdx + 10] = a[1]; solidPosBuf[pIdx + 11] = a[2];
    solidPosBuf[pIdx + 12] = c[0]; solidPosBuf[pIdx + 13] = c[1]; solidPosBuf[pIdx + 14] = c[2];
    solidPosBuf[pIdx + 15] = d[0]; solidPosBuf[pIdx + 16] = d[1]; solidPosBuf[pIdx + 17] = d[2];
    for (let k = 0; k < 18; k += 3) {
      solidNormBuf[pIdx + k] = nx;
      solidNormBuf[pIdx + k + 1] = ny;
      solidNormBuf[pIdx + k + 2] = nz;
      solidColBuf[pIdx + k] = s;
      solidColBuf[pIdx + k + 1] = s;
      solidColBuf[pIdx + k + 2] = s;
    }
    solidUvBuf[uIdx] = uMin; solidUvBuf[uIdx + 1] = vMin;
    solidUvBuf[uIdx + 2] = uMax; solidUvBuf[uIdx + 3] = vMin;
    solidUvBuf[uIdx + 4] = uMax; solidUvBuf[uIdx + 5] = vMax;
    solidUvBuf[uIdx + 6] = uMin; solidUvBuf[uIdx + 7] = vMin;
    solidUvBuf[uIdx + 8] = uMax; solidUvBuf[uIdx + 9] = vMax;
    solidUvBuf[uIdx + 10] = uMin; solidUvBuf[uIdx + 11] = vMax;
    vo += 6;
  }
  return vo;
}

function appendFlameQuad(
  vertOffset: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  height: number,
  phase: number
): number {
  const p = vertOffset * 3;
  const u = vertOffset * 2;
  const ay1 = ay + height;
  const by1 = by + height;
  // Tri 1: a, b, bTop
  flamePosBuf[p] = ax; flamePosBuf[p + 1] = ay; flamePosBuf[p + 2] = az;
  flamePosBuf[p + 3] = bx; flamePosBuf[p + 4] = by; flamePosBuf[p + 5] = bz;
  flamePosBuf[p + 6] = bx; flamePosBuf[p + 7] = by1; flamePosBuf[p + 8] = bz;
  // Tri 2: a, bTop, aTop
  flamePosBuf[p + 9] = ax; flamePosBuf[p + 10] = ay; flamePosBuf[p + 11] = az;
  flamePosBuf[p + 12] = bx; flamePosBuf[p + 13] = by1; flamePosBuf[p + 14] = bz;
  flamePosBuf[p + 15] = ax; flamePosBuf[p + 16] = ay1; flamePosBuf[p + 17] = az;

  flameUvBuf[u] = 0; flameUvBuf[u + 1] = 0;
  flameUvBuf[u + 2] = 1; flameUvBuf[u + 3] = 0;
  flameUvBuf[u + 4] = 1; flameUvBuf[u + 5] = 1;
  flameUvBuf[u + 6] = 0; flameUvBuf[u + 7] = 0;
  flameUvBuf[u + 8] = 1; flameUvBuf[u + 9] = 1;
  flameUvBuf[u + 10] = 0; flameUvBuf[u + 11] = 1;

  for (let k = 0; k < 6; k++) {
    flamePhaseBuf[vertOffset + k] = phase;
  }
  return vertOffset + 6;
}

export class Chunk {
  public cx: number;
  public cz: number;
  public blocks: Uint8Array;
  public mesh: THREE.Mesh | null = null;
  public waterMesh: THREE.Mesh | null = null;
  public cutoutMesh: THREE.Mesh | null = null;
  public glassMesh: THREE.Mesh | null = null;
  public translucentMesh: THREE.Mesh | null = null;
  public lavaMesh: THREE.Mesh | null = null;
  public torchFlameMesh: THREE.Mesh | null = null;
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

  private clearMeshes() {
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
    if (this.glassMesh) {
      this.scene.remove(this.glassMesh);
      this.glassMesh.geometry.dispose();
      this.glassMesh = null;
    }
    if (this.translucentMesh) {
      this.scene.remove(this.translucentMesh);
      this.translucentMesh.geometry.dispose();
      this.translucentMesh = null;
    }
    if (this.lavaMesh) {
      this.scene.remove(this.lavaMesh);
      this.lavaMesh.geometry.dispose();
      this.lavaMesh = null;
    }
    if (this.torchFlameMesh) {
      this.scene.remove(this.torchFlameMesh);
      this.torchFlameMesh.geometry.dispose();
      this.torchFlameMesh = null;
    }
  }

  public buildMesh(
    getNeighborBlock: (wx: number, wy: number, wz: number) => BlockType,
    solidMaterial: THREE.Material,
    waterMaterial: THREE.Material,
    cutoutMaterial: THREE.Material,
    glassMaterial: THREE.Material,
    translucentMaterial: THREE.Material,
    lavaMaterial: THREE.Material,
    torchFlameMaterial: THREE.Material,
    nxChunk?: Chunk,
    pxChunk?: Chunk,
    nzChunk?: Chunk,
    pzChunk?: Chunk,
    getDecorMeta?: (wx: number, wy: number, wz: number) => DecorStateData | undefined,
    getBiomeTint?: (wx: number, wz: number, isLeaf: boolean, out: [number, number, number]) => void
  ) {
    this.clearMeshes();

    if (getBiomeTint) {
      grassTintFlags.fill(0);
      leafTintFlags.fill(0);
    }

    let solidVerts = 0;
    let waterVerts = 0;
    let cutoutVerts = 0;
    let glassVerts = 0;
    let transVerts = 0;
    let lavaVerts = 0;
    let flameVerts = 0;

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
            let tr = 1, tg = 1, tb = 1;
            if (getBiomeTint && block === BlockType.FERN) {
              const colIdx = lx + (lz << 4);
              if (grassTintFlags[colIdx] === 0) {
                getBiomeTint(wx, wz, false, tintTmp);
                grassTintCache[colIdx * 3] = tintTmp[0];
                grassTintCache[colIdx * 3 + 1] = tintTmp[1];
                grassTintCache[colIdx * 3 + 2] = tintTmp[2];
                grassTintFlags[colIdx] = 1;
              }
              tr = grassTintCache[colIdx * 3];
              tg = grassTintCache[colIdx * 3 + 1];
              tb = grassTintCache[colIdx * 3 + 2];
            }
            ensureCutoutCapacity(cutoutVerts + 12);
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0 + 0.14, y0, z0 + 0.14,
              x0 + 0.86, y0, z0 + 0.86,
              x0 + 0.86, y0 + 0.92, z0 + 0.86,
              x0 + 0.14, y0 + 0.92, z0 + 0.14,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, plantShade, tr, tg, tb
            );
            cutoutVerts = appendCutoutQuad(
              cutoutVerts,
              x0 + 0.86, y0, z0 + 0.14,
              x0 + 0.14, y0, z0 + 0.86,
              x0 + 0.14, y0 + 0.92, z0 + 0.86,
              x0 + 0.86, y0 + 0.92, z0 + 0.14,
              uvRect.uMin, uvRect.uMax, uvRect.vMin, uvRect.vMax, plantShade, tr, tg, tb
            );
            continue;
          }

          if (block === BlockType.TORCH) {
            const below = this.sampleNeighborFast(lx, y - 1, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0);
            const hasSolidFloor = BLOCK_OCCLUDER_LUT[below] === 1;
            let wallDx = 0;
            let wallDz = 0;
            if (!hasSolidFloor) {
              if (BLOCK_OCCLUDER_LUT[this.sampleNeighborFast(lx, y, lz - 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0)] === 1) {
                wallDz = -1;
              } else if (BLOCK_OCCLUDER_LUT[this.sampleNeighborFast(lx, y, lz + 1, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0)] === 1) {
                wallDz = 1;
              } else if (BLOCK_OCCLUDER_LUT[this.sampleNeighborFast(lx - 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0)] === 1) {
                wallDx = -1;
              } else if (BLOCK_OCCLUDER_LUT[this.sampleNeighborFast(lx + 1, y, lz, nxChunk, pxChunk, nzChunk, pzChunk, getNeighborBlock, wx0, wz0)] === 1) {
                wallDx = 1;
              }
            }

            const torchShade = y < 20 ? 0.88 : 1.0;
            const isWallTorch = wallDx !== 0 || wallDz !== 0;
            let tipX = x0 + 0.5;
            let tipY = y0 + 0.58;
            let tipZ = z0 + 0.5;

            if (isWallTorch) {
              const tiltSin = 0.352; // ~20.6 deg away from wall
              const tiltCos = 0.936;
              const ox = x0 + 0.5 + wallDx * 0.30;
              const oy = y0 + 0.22;
              const oz = z0 + 0.5 + wallDz * 0.30;
              const ux = -wallDx * tiltSin;
              const uy = tiltCos;
              const uz = -wallDz * tiltSin;
              // Orthogonal right & forward vectors
              let rx = 1, ry = 0, rz = 0;
              let fx = 0, fy = 0, fz = 1;
              if (wallDx !== 0) {
                rx = tiltCos;
                ry = wallDx * tiltSin;
                rz = 0;
                fx = 0; fy = 0; fz = 1;
              } else {
                rx = 1; ry = 0; rz = 0;
                fx = 0;
                fy = wallDz * tiltSin;
                fz = tiltCos;
              }
              solidVerts = appendOrientedSolidBox(
                solidVerts, ox, oy, oz, rx, ry, rz, ux, uy, uz, fx, fy, fz,
                0.0625, 0.0, 0.54, TORCH_STICK_U0, TORCH_STICK_U1, TORCH_STICK_V0, TORCH_STICK_V1, torchShade
              );
              solidVerts = appendOrientedSolidBox(
                solidVerts, ox, oy, oz, rx, ry, rz, ux, uy, uz, fx, fy, fz,
                0.068, 0.52, 0.61, TORCH_HEAD_U0, TORCH_HEAD_U1, TORCH_HEAD_V0, TORCH_HEAD_V1, 1.08
              );
              tipX = ox + ux * 0.57;
              tipY = oy + uy * 0.57;
              tipZ = oz + uz * 0.57;
            } else {
              solidVerts = appendOrientedSolidBox(
                solidVerts, x0 + 0.5, y0, z0 + 0.5, 1, 0, 0, 0, 1, 0, 0, 0, 1,
                0.0625, 0.0, 0.55, TORCH_STICK_U0, TORCH_STICK_U1, TORCH_STICK_V0, TORCH_STICK_V1, torchShade
              );
              solidVerts = appendOrientedSolidBox(
                solidVerts, x0 + 0.5, y0, z0 + 0.5, 1, 0, 0, 0, 1, 0, 0, 0, 1,
                0.068, 0.53, 0.625, TORCH_HEAD_U0, TORCH_HEAD_U1, TORCH_HEAD_V0, TORCH_HEAD_V1, 1.08
              );
              tipY = y0 + 0.58;
            }

            ensureFlameCapacity(flameVerts + 12);
            const flamePhase = ((wx * 73 + y * 151 + wz * 283) & 1023) / 1024;
            const fr = 0.092;
            flameVerts = appendFlameQuad(flameVerts, tipX - fr, tipY, tipZ - fr, tipX + fr, tipY, tipZ + fr, 0.30, flamePhase);
            flameVerts = appendFlameQuad(flameVerts, tipX + fr, tipY, tipZ - fr, tipX - fr, tipY, tipZ + fr, 0.30, flamePhase);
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
              glassVerts = appendGlassBox(glassVerts, x0 + 0.4375, y0, z0 + 0.4375, x0 + 0.5625, y0 + 1.0, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
              if (cN) glassVerts = appendGlassBox(glassVerts, x0 + 0.4375, y0, z0, x0 + 0.5625, y0 + 1.0, z0 + 0.4375, topTile, sideTile, botTile, depthShade);
              if (cS) glassVerts = appendGlassBox(glassVerts, x0 + 0.4375, y0, z0 + 0.5625, x0 + 0.5625, y0 + 1.0, z1, topTile, sideTile, botTile, depthShade);
              if (cW) glassVerts = appendGlassBox(glassVerts, x0, y0, z0 + 0.4375, x0 + 0.4375, y0 + 1.0, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
              if (cE) glassVerts = appendGlassBox(glassVerts, x0 + 0.5625, y0, z0 + 0.4375, x1, y0 + 1.0, z0 + 0.5625, topTile, sideTile, botTile, depthShade);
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
          const isGlassSelf = BLOCK_GLASS_LUT[block] === 1;
          const isTransSolidSelf = BLOCK_TRANSLUCENT_SOLID_LUT[block] === 1;
          const isLeavesSelf = block === BlockType.OAK_LEAVES;
          const isLavaSelf = block === BlockType.LAVA;
          const y1 =
            block === BlockType.WATER
              ? y + 0.9
              : isLavaSelf
              ? y + 0.875
              : isFarmlandSelf
              ? y + 0.9375
              : y + 1;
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
                : isLavaSelf
                ? neighbor !== BlockType.LAVA && BLOCK_OCCLUDER_LUT[neighbor] === 0
                : isGlassSelf || isTransSolidSelf
                ? neighbor !== block && BLOCK_OCCLUDER_LUT[neighbor] === 0
                : isLeavesSelf
                ? BLOCK_OCCLUDER_LUT[neighbor] === 0
                : f >= 2 && isFarmlandSelf && isFarmlandNeighbor
                ? false
                : !BLOCK_EXISTS_LUT[neighbor] ||
                  BLOCK_TRANSPARENT_LUT[neighbor] === 1 ||
                  (f >= 2 && neighbor === BlockType.LAVA) ||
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
            } else if (isLavaSelf) {
              ensureLavaCapacity(lavaVerts + 6);
              const pIdx = lavaVerts * 3;
              const uIdx = lavaVerts * 2;
              if (f === 0) {
                lavaPosBuf[pIdx] = x0; lavaPosBuf[pIdx + 1] = y1; lavaPosBuf[pIdx + 2] = z1;
                lavaPosBuf[pIdx + 3] = x1; lavaPosBuf[pIdx + 4] = y1; lavaPosBuf[pIdx + 5] = z1;
                lavaPosBuf[pIdx + 6] = x1; lavaPosBuf[pIdx + 7] = y1; lavaPosBuf[pIdx + 8] = z0;
                lavaPosBuf[pIdx + 9] = x0; lavaPosBuf[pIdx + 10] = y1; lavaPosBuf[pIdx + 11] = z1;
                lavaPosBuf[pIdx + 12] = x1; lavaPosBuf[pIdx + 13] = y1; lavaPosBuf[pIdx + 14] = z0;
                lavaPosBuf[pIdx + 15] = x0; lavaPosBuf[pIdx + 16] = y1; lavaPosBuf[pIdx + 17] = z0;
              } else if (f === 1) {
                lavaPosBuf[pIdx] = x0; lavaPosBuf[pIdx + 1] = y0; lavaPosBuf[pIdx + 2] = z0;
                lavaPosBuf[pIdx + 3] = x1; lavaPosBuf[pIdx + 4] = y0; lavaPosBuf[pIdx + 5] = z0;
                lavaPosBuf[pIdx + 6] = x1; lavaPosBuf[pIdx + 7] = y0; lavaPosBuf[pIdx + 8] = z1;
                lavaPosBuf[pIdx + 9] = x0; lavaPosBuf[pIdx + 10] = y0; lavaPosBuf[pIdx + 11] = z0;
                lavaPosBuf[pIdx + 12] = x1; lavaPosBuf[pIdx + 13] = y0; lavaPosBuf[pIdx + 14] = z1;
                lavaPosBuf[pIdx + 15] = x0; lavaPosBuf[pIdx + 16] = y0; lavaPosBuf[pIdx + 17] = z1;
              } else if (f === 2) {
                lavaPosBuf[pIdx] = x1; lavaPosBuf[pIdx + 1] = y0; lavaPosBuf[pIdx + 2] = z0;
                lavaPosBuf[pIdx + 3] = x0; lavaPosBuf[pIdx + 4] = y0; lavaPosBuf[pIdx + 5] = z0;
                lavaPosBuf[pIdx + 6] = x0; lavaPosBuf[pIdx + 7] = y1; lavaPosBuf[pIdx + 8] = z0;
                lavaPosBuf[pIdx + 9] = x1; lavaPosBuf[pIdx + 10] = y0; lavaPosBuf[pIdx + 11] = z0;
                lavaPosBuf[pIdx + 12] = x0; lavaPosBuf[pIdx + 13] = y1; lavaPosBuf[pIdx + 14] = z0;
                lavaPosBuf[pIdx + 15] = x1; lavaPosBuf[pIdx + 16] = y1; lavaPosBuf[pIdx + 17] = z0;
              } else if (f === 3) {
                lavaPosBuf[pIdx] = x0; lavaPosBuf[pIdx + 1] = y0; lavaPosBuf[pIdx + 2] = z1;
                lavaPosBuf[pIdx + 3] = x1; lavaPosBuf[pIdx + 4] = y0; lavaPosBuf[pIdx + 5] = z1;
                lavaPosBuf[pIdx + 6] = x1; lavaPosBuf[pIdx + 7] = y1; lavaPosBuf[pIdx + 8] = z1;
                lavaPosBuf[pIdx + 9] = x0; lavaPosBuf[pIdx + 10] = y0; lavaPosBuf[pIdx + 11] = z1;
                lavaPosBuf[pIdx + 12] = x1; lavaPosBuf[pIdx + 13] = y1; lavaPosBuf[pIdx + 14] = z1;
                lavaPosBuf[pIdx + 15] = x0; lavaPosBuf[pIdx + 16] = y1; lavaPosBuf[pIdx + 17] = z1;
              } else if (f === 4) {
                lavaPosBuf[pIdx] = x0; lavaPosBuf[pIdx + 1] = y0; lavaPosBuf[pIdx + 2] = z0;
                lavaPosBuf[pIdx + 3] = x0; lavaPosBuf[pIdx + 4] = y0; lavaPosBuf[pIdx + 5] = z1;
                lavaPosBuf[pIdx + 6] = x0; lavaPosBuf[pIdx + 7] = y1; lavaPosBuf[pIdx + 8] = z1;
                lavaPosBuf[pIdx + 9] = x0; lavaPosBuf[pIdx + 10] = y0; lavaPosBuf[pIdx + 11] = z0;
                lavaPosBuf[pIdx + 12] = x0; lavaPosBuf[pIdx + 13] = y1; lavaPosBuf[pIdx + 14] = z1;
                lavaPosBuf[pIdx + 15] = x0; lavaPosBuf[pIdx + 16] = y1; lavaPosBuf[pIdx + 17] = z0;
              } else {
                lavaPosBuf[pIdx] = x1; lavaPosBuf[pIdx + 1] = y0; lavaPosBuf[pIdx + 2] = z1;
                lavaPosBuf[pIdx + 3] = x1; lavaPosBuf[pIdx + 4] = y0; lavaPosBuf[pIdx + 5] = z0;
                lavaPosBuf[pIdx + 6] = x1; lavaPosBuf[pIdx + 7] = y1; lavaPosBuf[pIdx + 8] = z0;
                lavaPosBuf[pIdx + 9] = x1; lavaPosBuf[pIdx + 10] = y0; lavaPosBuf[pIdx + 11] = z1;
                lavaPosBuf[pIdx + 12] = x1; lavaPosBuf[pIdx + 13] = y1; lavaPosBuf[pIdx + 14] = z0;
                lavaPosBuf[pIdx + 15] = x1; lavaPosBuf[pIdx + 16] = y1; lavaPosBuf[pIdx + 17] = z1;
              }
              for (let k = 0; k < 18; k += 3) {
                lavaNormBuf[pIdx + k] = nx;
                lavaNormBuf[pIdx + k + 1] = nvy;
                lavaNormBuf[pIdx + k + 2] = nz;
              }
              lavaUvBuf[uIdx] = uMin; lavaUvBuf[uIdx + 1] = vMin;
              lavaUvBuf[uIdx + 2] = uMax; lavaUvBuf[uIdx + 3] = vMin;
              lavaUvBuf[uIdx + 4] = uMax; lavaUvBuf[uIdx + 5] = vMax;
              lavaUvBuf[uIdx + 6] = uMin; lavaUvBuf[uIdx + 7] = vMin;
              lavaUvBuf[uIdx + 8] = uMax; lavaUvBuf[uIdx + 9] = vMax;
              lavaUvBuf[uIdx + 10] = uMin; lavaUvBuf[uIdx + 11] = vMax;
              lavaVerts += 6;
            } else if (isGlassSelf) {
              ensureGlassCapacity(glassVerts + 6);
              const depthShade = y < 20 ? 0.85 : 1.0;
              const s = (0.90 + FACE_SHADES[f] * 0.10) * depthShade;
              glassVerts = appendCubeFaceTo(
                glassPosBuf, glassNormBuf, glassColBuf, glassUvBuf,
                glassVerts, f, x0, y0, z0, x1, y1, z1, nx, nvy, nz,
                uMin, uMax, vMin, vMax, s, s, s, s, false
              );
            } else if (isTransSolidSelf) {
              ensureTransCapacity(transVerts + 6);
              const depthShade = y < 20 ? 0.82 : 1.0;
              const s = (0.82 + FACE_SHADES[f] * 0.18) * depthShade;
              transVerts = appendCubeFaceTo(
                transPosBuf, transNormBuf, transColBuf, transUvBuf,
                transVerts, f, x0, y0, z0, x1, y1, z1, nx, nvy, nz,
                uMin, uMax, vMin, vMax, s, s, s, s, false
              );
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

              if (isLeavesSelf) {
                let tr = 1, tg = 1, tb = 1;
                if (getBiomeTint) {
                  const colIdx = lx + (lz << 4);
                  if (leafTintFlags[colIdx] === 0) {
                    getBiomeTint(wx, wz, true, tintTmp);
                    leafTintCache[colIdx * 3] = tintTmp[0];
                    leafTintCache[colIdx * 3 + 1] = tintTmp[1];
                    leafTintCache[colIdx * 3 + 2] = tintTmp[2];
                    leafTintFlags[colIdx] = 1;
                  }
                  tr = leafTintCache[colIdx * 3];
                  tg = leafTintCache[colIdx * 3 + 1];
                  tb = leafTintCache[colIdx * 3 + 2];
                }
                ensureCutoutCapacity(cutoutVerts + 6);
                const leafStart = cutoutVerts;
                cutoutVerts = appendCubeFaceTo(
                  cutPosBuf, cutNormBuf, cutColBuf, cutUvBuf,
                  cutoutVerts, f, x0, y0, z0, x1, y1, z1, nx, nvy, nz,
                  uMin, uMax, vMin, vMax, c0, c1, c2, c3, flipDiag, tr, tg, tb
                );
                // Uniform world-space sway weight on all 6 vertices prevents seam cracking between adjacent leaf cubes
                for (let k = 0; k < 6; k++) {
                  cutWindBuf[leafStart + k] = 0.22;
                }
              } else {
                let tr = 1, tg = 1, tb = 1;
                if (getBiomeTint && block === BlockType.GRASS && f === 0) {
                  const colIdx = lx + (lz << 4);
                  if (grassTintFlags[colIdx] === 0) {
                    getBiomeTint(wx, wz, false, tintTmp);
                    grassTintCache[colIdx * 3] = tintTmp[0];
                    grassTintCache[colIdx * 3 + 1] = tintTmp[1];
                    grassTintCache[colIdx * 3 + 2] = tintTmp[2];
                    grassTintFlags[colIdx] = 1;
                  }
                  tr = grassTintCache[colIdx * 3];
                  tg = grassTintCache[colIdx * 3 + 1];
                  tb = grassTintCache[colIdx * 3 + 2];
                }
                ensureSolidCapacity(solidVerts + 6);
                solidVerts = appendCubeFaceTo(
                  solidPosBuf, solidNormBuf, solidColBuf, solidUvBuf,
                  solidVerts, f, x0, y0, z0, x1, y1, z1, nx, nvy, nz,
                  uMin, uMax, vMin, vMax, c0, c1, c2, c3, flipDiag, tr, tg, tb
                );
              }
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

    if (glassVerts > 0) {
      const gGeom = new THREE.BufferGeometry();
      gGeom.setAttribute('position', new THREE.BufferAttribute(glassPosBuf.slice(0, glassVerts * 3), 3));
      gGeom.setAttribute('normal', new THREE.BufferAttribute(glassNormBuf.slice(0, glassVerts * 3), 3));
      gGeom.setAttribute('uv', new THREE.BufferAttribute(glassUvBuf.slice(0, glassVerts * 2), 2));
      gGeom.setAttribute('color', new THREE.BufferAttribute(glassColBuf.slice(0, glassVerts * 3), 3));
      gGeom.computeBoundingSphere();

      this.glassMesh = new THREE.Mesh(gGeom, glassMaterial);
      this.glassMesh.receiveShadow = false;
      this.glassMesh.renderOrder = 1;
      this.glassMesh.matrixAutoUpdate = false;
      this.glassMesh.updateMatrix();
      this.scene.add(this.glassMesh);
    }

    if (transVerts > 0) {
      const tGeom = new THREE.BufferGeometry();
      tGeom.setAttribute('position', new THREE.BufferAttribute(transPosBuf.slice(0, transVerts * 3), 3));
      tGeom.setAttribute('normal', new THREE.BufferAttribute(transNormBuf.slice(0, transVerts * 3), 3));
      tGeom.setAttribute('uv', new THREE.BufferAttribute(transUvBuf.slice(0, transVerts * 2), 2));
      tGeom.setAttribute('color', new THREE.BufferAttribute(transColBuf.slice(0, transVerts * 3), 3));
      tGeom.computeBoundingSphere();

      this.translucentMesh = new THREE.Mesh(tGeom, translucentMaterial);
      this.translucentMesh.receiveShadow = false;
      this.translucentMesh.renderOrder = 1;
      this.translucentMesh.matrixAutoUpdate = false;
      this.translucentMesh.updateMatrix();
      this.scene.add(this.translucentMesh);
    }

    if (lavaVerts > 0) {
      const lGeom = new THREE.BufferGeometry();
      lGeom.setAttribute('position', new THREE.BufferAttribute(lavaPosBuf.slice(0, lavaVerts * 3), 3));
      lGeom.setAttribute('normal', new THREE.BufferAttribute(lavaNormBuf.slice(0, lavaVerts * 3), 3));
      lGeom.setAttribute('uv', new THREE.BufferAttribute(lavaUvBuf.slice(0, lavaVerts * 2), 2));
      lGeom.computeBoundingSphere();

      this.lavaMesh = new THREE.Mesh(lGeom, lavaMaterial);
      this.lavaMesh.receiveShadow = false;
      this.lavaMesh.matrixAutoUpdate = false;
      this.lavaMesh.updateMatrix();
      this.scene.add(this.lavaMesh);
    }

    if (flameVerts > 0) {
      const fGeom = new THREE.BufferGeometry();
      fGeom.setAttribute('position', new THREE.BufferAttribute(flamePosBuf.slice(0, flameVerts * 3), 3));
      fGeom.setAttribute('uv', new THREE.BufferAttribute(flameUvBuf.slice(0, flameVerts * 2), 2));
      fGeom.setAttribute('aFlamePhase', new THREE.BufferAttribute(flamePhaseBuf.slice(0, flameVerts), 1));
      fGeom.computeBoundingSphere();

      this.torchFlameMesh = new THREE.Mesh(fGeom, torchFlameMaterial);
      this.torchFlameMesh.receiveShadow = false;
      this.torchFlameMesh.renderOrder = 3;
      this.torchFlameMesh.matrixAutoUpdate = false;
      this.torchFlameMesh.updateMatrix();
      this.scene.add(this.torchFlameMesh);
    }

    this.isDirty = false;
  }

  public dispose() {
    this.clearMeshes();
  }
}
