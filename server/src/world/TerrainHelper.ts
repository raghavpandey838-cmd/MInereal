/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BlockType, CHUNK_HEIGHT, SEA_LEVEL } from '../types/world.js';

export const DEFAULT_WORLD_SEED = 42817;

class ServerSimplexNoise {
  private p: number[] = [];
  private perm: number[] = [];

  constructor(seed: number = 0) {
    this.init(seed);
  }

  private init(seed: number): void {
    const p: number[] = [];
    for (let i = 0; i < 256; i++) {
      p[i] = i;
    }
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    for (let i = 255; i > 0; i--) {
      s = (s * 16807) % 2147483647;
      const j = Math.floor((s / 2147483647) * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    this.p = p;
    this.perm = new Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = this.p[i & 255];
    }
  }

  private grad2d(hash: number, x: number, y: number): number {
    const h = hash & 7;
    const u = h < 4 ? x : y;
    const v = h < 4 ? y : x;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }

  public noise2D(xin: number, yin: number): number {
    const F2 = 0.5 * (Math.sqrt(3.0) - 1.0);
    const G2 = (3.0 - Math.sqrt(3.0)) / 6.0;

    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const X0 = i - t;
    const Y0 = j - t;
    const x0 = xin - X0;
    const y0 = yin - Y0;

    let i1 = 0;
    let j1 = 1;
    if (x0 > y0) {
      i1 = 1;
      j1 = 0;
    }

    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1.0 + 2.0 * G2;
    const y2 = y0 - 1.0 + 2.0 * G2;

    const ii = i & 255;
    const jj = j & 255;

    let n0 = 0;
    let n1 = 0;
    let n2 = 0;

    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) {
      const gi0 = this.perm[ii + this.perm[jj]];
      t0 *= t0;
      n0 = t0 * t0 * this.grad2d(gi0, x0, y0);
    }

    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) {
      const gi1 = this.perm[ii + i1 + this.perm[jj + j1]];
      t1 *= t1;
      n1 = t1 * t1 * this.grad2d(gi1, x1, y1);
    }

    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) {
      const gi2 = this.perm[ii + 1 + this.perm[jj + 1]];
      t2 *= t2;
      n2 = t2 * t2 * this.grad2d(gi2, x2, y2);
    }

    return 70.0 * (n0 + n1 + n2);
  }

  public fbm2D(x: number, y: number, octaves: number = 4, lacunarity: number = 2.0, gain: number = 0.5): number {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let maxValue = 0;
    for (let i = 0; i < octaves; i++) {
      total += this.noise2D(x * frequency, y * frequency) * amplitude;
      maxValue += amplitude;
      amplitude *= gain;
      frequency *= lacunarity;
    }
    return total / maxValue;
  }
}

const NON_SOLID_BLOCKS = new Set<number>([
  BlockType.AIR,
  BlockType.WATER,
  BlockType.LAVA,
  BlockType.TORCH,
  BlockType.POPPY,
  BlockType.DANDELION,
  BlockType.BLUE_ORCHID,
  BlockType.CANDLE,
  BlockType.SOUL_CANDLE,
  BlockType.WHEAT_0,
  BlockType.WHEAT_1,
  BlockType.WHEAT_2,
  BlockType.WHEAT_3,
  BlockType.WHEAT_4,
  BlockType.WHEAT_5,
  BlockType.WHEAT_6,
  BlockType.WHEAT_7,
  BlockType.CARROTS_0,
  BlockType.CARROTS_1,
  BlockType.CARROTS_2,
  BlockType.CARROTS_3,
  BlockType.POTATOES_0,
  BlockType.POTATOES_1,
  BlockType.POTATOES_2,
  BlockType.POTATOES_3,
  BlockType.FLOWER_POT,
  BlockType.PAINTING,
  BlockType.ITEM_FRAME,
  BlockType.CHAIN,
  BlockType.WHITE_CANDLE,
  BlockType.RED_CANDLE,
  BlockType.BLUE_CANDLE,
  BlockType.GREEN_CANDLE,
  BlockType.PURPLE_CANDLE,
  BlockType.RED_CARPET,
  BlockType.WHITE_CARPET,
  BlockType.BLUE_CARPET,
  BlockType.GREEN_CARPET,
  BlockType.YELLOW_CARPET,
  BlockType.PURPLE_CARPET,
  BlockType.BLACK_CARPET,
  BlockType.CYAN_CARPET,
  BlockType.RED_BANNER,
  BlockType.BLUE_BANNER,
  BlockType.WHITE_BANNER,
  BlockType.GOLD_BANNER,
  BlockType.FERN,
  BlockType.LAVENDER,
  BlockType.POTTED_SHRUB,
  BlockType.OAK_SAPLING,
]);

export class TerrainHelper {
  private seed: number;
  private noise: ServerSimplexNoise;
  private columnHeightCache = new Map<string, number>();

  constructor(seed: number = DEFAULT_WORLD_SEED) {
    this.seed = seed;
    this.noise = new ServerSimplexNoise(seed);
  }

  public setSeed(seed: number): void {
    if (seed !== this.seed) {
      this.seed = seed;
      this.noise = new ServerSimplexNoise(seed);
      this.columnHeightCache.clear();
    }
  }

  public getColumnHeight(wx: number, wz: number): number {
    const key = `${wx},${wz}`;
    const cached = this.columnHeightCache.get(key);
    if (cached !== undefined) return cached;

    const nBase = this.noise.fbm2D(wx * 0.008, wz * 0.008, 4);
    const nMountain = Math.max(0, this.noise.noise2D(wx * 0.02, wz * 0.02)) * 14;
    const height = Math.floor(SEA_LEVEL + 4 + nBase * 18 + nMountain);

    if (this.columnHeightCache.size > 24000) {
      this.columnHeightCache.clear();
    }
    this.columnHeightCache.set(key, height);
    return height;
  }

  public getProceduralBlock(wx: number, y: number, wz: number): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR;
    if (y === 0) return BlockType.BEDROCK;

    const height = this.getColumnHeight(wx, wz);

    if (y <= Math.max(height, SEA_LEVEL)) {
      if (y <= 4) {
        const bedrockHash = Math.abs(Math.sin(wx * 12.9898 + y * 78.233 + wz * 37.719 + this.seed * 0.01));
        if (bedrockHash > y * 0.21) {
          return BlockType.BEDROCK;
        }
      }
      if (y < height - 4) {
        const oreRoll = Math.sin(wx * 11 + y * 7 + wz * 13);
        if (y < 16 && oreRoll > 0.88) return BlockType.DIAMOND_ORE;
        if (y < 28 && oreRoll > 0.82) return BlockType.GOLD_ORE;
        if (y < 45 && oreRoll > 0.72) return BlockType.IRON_ORE;
        if (oreRoll > 0.65) return BlockType.COAL_ORE;
        return BlockType.STONE;
      }
      if (y < height) return BlockType.DIRT;
      if (y === height) {
        if (height <= SEA_LEVEL + 1) return BlockType.SAND;
        if (height > 52) return BlockType.SNOW;
        return BlockType.GRASS;
      }
      if (y <= SEA_LEVEL && y > height) return BlockType.WATER;
    }

    if (
      height > SEA_LEVEL + 1 &&
      height < 48 &&
      wx % 7 === 0 &&
      wz % 7 === 0 &&
      Math.abs(this.noise.noise2D(wx, wz)) > 0.35 &&
      y > height &&
      y <= height + 5
    ) {
      return BlockType.OAK_WOOD;
    }

    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const tx = wx + dx;
        const tz = wz + dz;
        if (tx % 7 !== 0 || tz % 7 !== 0) continue;
        const tHeight = this.getColumnHeight(tx, tz);
        if (tHeight <= SEA_LEVEL + 1 || tHeight >= 48) continue;
        if (Math.abs(this.noise.noise2D(tx, tz)) <= 0.35) continue;
        const treeH = 5;
        if (y >= tHeight + treeH - 1 && y <= tHeight + treeH + 1) {
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && y === tHeight + treeH + 1) continue;
          if (dx === 0 && dz === 0 && y <= tHeight + treeH) continue;
          return BlockType.OAK_LEAVES;
        }
      }
    }

    return BlockType.AIR;
  }

  public getBlock(
    wx: number,
    y: number,
    wz: number,
    getModified?: (x: number, y: number, z: number) => BlockType | undefined
  ): BlockType {
    const ix = Math.floor(wx);
    const iy = Math.floor(y);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_HEIGHT) return BlockType.AIR;
    if (getModified) {
      const mod = getModified(ix, iy, iz);
      if (mod !== undefined) return mod;
    }
    return this.getProceduralBlock(ix, iy, iz);
  }

  public isSolid(blockId: BlockType | number): boolean {
    return !NON_SOLID_BLOCKS.has(blockId);
  }

  public isLiquid(blockId: BlockType | number): boolean {
    return blockId === BlockType.WATER || blockId === BlockType.LAVA;
  }

  public findSafeSurfaceY(
    wx: number,
    wz: number,
    preferredY?: number,
    getModified?: (x: number, y: number, z: number) => BlockType | undefined
  ): number {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    if (typeof preferredY === 'number' && Number.isFinite(preferredY)) {
      const py = Math.max(2, Math.min(CHUNK_HEIGHT - 3, Math.floor(preferredY)));
      const feet = this.getBlock(ix, py, iz, getModified);
      const head = this.getBlock(ix, py + 1, iz, getModified);
      const below = this.getBlock(ix, py - 1, iz, getModified);
      if (!this.isSolid(feet) && !this.isSolid(head) && below !== BlockType.LAVA) {
        return preferredY;
      }
      for (let dy = 1; dy <= 16 && py + dy < CHUNK_HEIGHT - 2; dy++) {
        const checkFeet = this.getBlock(ix, py + dy, iz, getModified);
        const checkHead = this.getBlock(ix, py + dy + 1, iz, getModified);
        const checkBelow = this.getBlock(ix, py + dy - 1, iz, getModified);
        if (!this.isSolid(checkFeet) && !this.isSolid(checkHead) && this.isSolid(checkBelow)) {
          return py + dy + 0.1;
        }
      }
    }

    for (let y = CHUNK_HEIGHT - 3; y >= 1; y--) {
      const b = this.getBlock(ix, y, iz, getModified);
      if (this.isSolid(b)) {
        return y + 1.1;
      }
    }
    return Math.max(SEA_LEVEL + 2, this.getColumnHeight(ix, iz) + 1.1);
  }
}
