/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BlockType, CHUNK_HEIGHT, SEA_LEVEL } from '../types/world.js';

export const DEFAULT_WORLD_SEED = 7391542;

export type BiomeId =
  | 'plains'
  | 'forest'
  | 'desert'
  | 'mountains'
  | 'jungle'
  | 'snow'
  | 'savanna'
  | 'swamp'
  | 'beach'
  | 'ocean'
  | 'river';

export interface ColumnInfo {
  height: number;
  biome: BiomeId;
  temp: number;
  moisture: number;
  continent: number;
  mountainMask: number;
  riverVal: number;
  isRiver: boolean;
  isLake: boolean;
  isOasis: boolean;
  isFrozenWater: boolean;
}

interface TreeCandidate {
  tx: number;
  tz: number;
  baseY: number;
  biome: BiomeId;
  kind: 'oak' | 'birch' | 'spruce' | 'jungle' | 'acacia' | 'dark_oak' | 'mangrove' | 'cherry' | 'cactus';
  trunkHeight: number;
  canopyRadius: number;
  logBlock: BlockType;
  snowCap: boolean;
}

const TREE_CELL_SIZE = 6;
const MAX_TREE_CACHE_SIZE = 16384;
const MAX_COLUMN_CACHE_SIZE = 32768;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(x: number, z: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 1000000) / 1000000;
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h =
    (Math.imul(x, 374761393) +
      Math.imul(y, 1274126177) +
      Math.imul(z, 668265263) +
      Math.imul(seed, 1442695041)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 1000000) / 1000000;
}

function floorDiv(n: number, d: number): number {
  return Math.floor(n / d);
}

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

/**
 * Server-side deterministic terrain generator mirrored identically with src/game/worldGen.ts.
 * Kept self-contained inside /server so standalone Ezonic builds compile cleanly.
 */
export class TerrainHelper {
  private seed: number;
  private continentNoise: ServerSimplexNoise;
  private detailNoise: ServerSimplexNoise;
  private mountainNoise: ServerSimplexNoise;
  private tempNoise: ServerSimplexNoise;
  private moistureNoise: ServerSimplexNoise;
  private riverNoise: ServerSimplexNoise;
  private caveNoiseA: ServerSimplexNoise;
  private caveNoiseB: ServerSimplexNoise;
  private featureNoise: ServerSimplexNoise;
  private columnCache = new Map<string, ColumnInfo>();
  private treeCache = new Map<string, TreeCandidate | null>();

  constructor(seed: number = DEFAULT_WORLD_SEED) {
    this.seed = seed | 0;
    this.continentNoise = new ServerSimplexNoise(this.seed + 101);
    this.detailNoise = new ServerSimplexNoise(this.seed + 211);
    this.mountainNoise = new ServerSimplexNoise(this.seed + 307);
    this.tempNoise = new ServerSimplexNoise(this.seed + 409);
    this.moistureNoise = new ServerSimplexNoise(this.seed + 521);
    this.riverNoise = new ServerSimplexNoise(this.seed + 613);
    this.caveNoiseA = new ServerSimplexNoise(this.seed + 719);
    this.caveNoiseB = new ServerSimplexNoise(this.seed + 827);
    this.featureNoise = new ServerSimplexNoise(this.seed + 937);
  }

  public setSeed(seed: number): void {
    const next = seed | 0;
    if (next === this.seed) return;
    this.seed = next;
    this.continentNoise = new ServerSimplexNoise(next + 101);
    this.detailNoise = new ServerSimplexNoise(next + 211);
    this.mountainNoise = new ServerSimplexNoise(next + 307);
    this.tempNoise = new ServerSimplexNoise(next + 409);
    this.moistureNoise = new ServerSimplexNoise(next + 521);
    this.riverNoise = new ServerSimplexNoise(next + 613);
    this.caveNoiseA = new ServerSimplexNoise(next + 719);
    this.caveNoiseB = new ServerSimplexNoise(next + 827);
    this.featureNoise = new ServerSimplexNoise(next + 937);
    this.columnCache.clear();
    this.treeCache.clear();
  }

  public getColumnInfo(wx: number, wz: number): ColumnInfo {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const key = `${ix},${iz}`;
    const cached = this.columnCache.get(key);
    if (cached) return cached;

    const warpX = this.featureNoise.noise2D(ix * 0.004, iz * 0.004) * 18;
    const warpZ = this.featureNoise.noise2D(ix * 0.004 + 57.3, iz * 0.004 - 41.7) * 18;
    const sx = ix + warpX;
    const sz = iz + warpZ;

    let continent = this.continentNoise.fbm2D(sx * 0.0038, sz * 0.0038, 4, 2.0, 0.5);
    const temp = clamp(this.tempNoise.fbm2D(sx * 0.0031, sz * 0.0031, 3, 2.0, 0.5), -1, 1);
    const moisture = clamp(this.moistureNoise.fbm2D(sx * 0.0034, sz * 0.0034, 3, 2.0, 0.5), -1, 1);
    const detail = this.detailNoise.fbm2D(ix * 0.016, iz * 0.016, 3, 2.0, 0.5);
    const ridgeRaw = 1.0 - Math.abs(this.mountainNoise.fbm2D(sx * 0.0072, sz * 0.0072, 3, 2.0, 0.5));
    const ridgeSharp = ridgeRaw * ridgeRaw * ridgeRaw;

    const spawnDist = Math.hypot(ix, iz);
    const spawnFlatten = 1.0 - smoothstep(28, 76, spawnDist);
    if (spawnFlatten > 0) {
      continent = continent * (1 - spawnFlatten) + 0.14 * spawnFlatten;
    }

    const inland = smoothstep(-0.22, 0.14, continent);

    const mRegion = smoothstep(0.08, 0.52, this.mountainNoise.noise2D(sx * 0.0028 + 19.1, sz * 0.0028 - 33.4));
    const mountainMask = clamp(inland * mRegion * ridgeSharp * (1.0 - spawnFlatten * 0.92), 0, 1);

    const riverRaw = Math.abs(this.riverNoise.fbm2D(sx * 0.0054, sz * 0.0054, 2, 2.0, 0.5));
    const riverVal = riverRaw;

    let h = SEA_LEVEL - 1.5;
    if (continent < -0.18) {
      const oceanDepth = smoothstep(-0.18, -0.68, continent);
      h = SEA_LEVEL - 2.5 - oceanDepth * 13 + detail * 2.2;
    } else if (continent < -0.02) {
      const shelfT = smoothstep(-0.18, -0.02, continent);
      h = SEA_LEVEL - 2.5 + shelfT * 4.2 + detail * 1.4;
    } else {
      const landT = smoothstep(-0.02, 0.65, continent);
      h = SEA_LEVEL + 1.8 + landT * 9.5 + detail * 3.8;
    }

    let biome: BiomeId = 'plains';
    let isRiver = false;
    let isLake = false;
    let isOasis = false;

    const isSwampZone =
      inland > 0.25 &&
      moisture > 0.28 &&
      temp >= -0.22 &&
      temp <= 0.26 &&
      continent > -0.05 &&
      continent < 0.24 &&
      mountainMask < 0.22;

    if (continent < -0.16) {
      biome = 'ocean';
    } else if (temp < -0.28) {
      biome = 'snow';
    } else if (mountainMask > 0.24 && inland > 0.45) {
      biome = 'mountains';
    } else if (isSwampZone) {
      biome = 'swamp';
    } else if (temp > 0.20 && moisture < -0.12) {
      biome = 'desert';
    } else if (temp > 0.18 && moisture >= -0.12 && moisture < 0.20) {
      biome = 'savanna';
    } else if (temp > 0.15 && moisture >= 0.20) {
      biome = 'jungle';
    } else if (moisture >= 0.02) {
      biome = 'forest';
    } else {
      biome = 'plains';
    }

    if (biome === 'plains' || biome === 'savanna') {
      h = SEA_LEVEL + (h - SEA_LEVEL) * 0.62 + 1.6;
    } else if (biome === 'desert') {
      const dune = Math.sin(sx * 0.07 + this.detailNoise.noise2D(ix * 0.02, iz * 0.02) * 2.5);
      h = SEA_LEVEL + (h - SEA_LEVEL) * 0.68 + 1.9 + dune * 1.4;
      const oasisNoise = this.featureNoise.noise2D(ix * 0.022 - 81.2, iz * 0.022 + 27.6);
      if (oasisNoise > 0.72 && spawnDist > 36) {
        const oasisT = smoothstep(0.72, 0.84, oasisNoise);
        h = h * (1 - oasisT) + (SEA_LEVEL - 2.2) * oasisT;
        isOasis = true;
      }
    } else if (biome === 'swamp') {
      const poolNoise = this.detailNoise.noise2D(ix * 0.045 + 11.4, iz * 0.045 - 63.1);
      h = SEA_LEVEL + 0.6 + poolNoise * 2.4;
    } else if (biome === 'mountains') {
      const peakLift = smoothstep(0.18, 0.72, mountainMask) * 26;
      const crag = detail * 3.5;
      h = h + peakLift + crag;
    } else if (biome === 'snow') {
      h = h + mountainMask * 18;
    } else if (biome === 'jungle') {
      h = h + Math.max(0, detail) * 3.0;
    }

    const riverWidth = 0.036;
    if (biome !== 'ocean' && mountainMask < 0.42 && spawnDist > 22 && riverVal < riverWidth) {
      const riverT = 1.0 - smoothstep(0.0, riverWidth, riverVal);
      const riverBed = SEA_LEVEL - 3.2 + detail * 0.8;
      h = h * (1 - riverT * riverT) + riverBed * (riverT * riverT);
      if (riverVal < riverWidth * 0.62 && h <= SEA_LEVEL) {
        isRiver = true;
      }
    }

    if (!isRiver && !isOasis && biome !== 'ocean' && biome !== 'desert' && biome !== 'mountains' && spawnDist > 28) {
      const lakeNoise = this.featureNoise.noise2D(ix * 0.015 + 143.2, iz * 0.015 - 97.4);
      if (lakeNoise > 0.66 && continent < 0.30) {
        const lakeT = smoothstep(0.66, 0.78, lakeNoise);
        const lakeBed = SEA_LEVEL - 3.0;
        h = h * (1 - lakeT) + lakeBed * lakeT;
        if (h < SEA_LEVEL) isLake = true;
      }
    }

    if (spawnDist < 24) {
      const centerT = 1.0 - smoothstep(10, 24, spawnDist);
      h = h * (1 - centerT) + (SEA_LEVEL + 4 + detail * 1.1) * centerT;
    }

    const height = Math.floor(clamp(h, 6, CHUNK_HEIGHT - 16));

    if (isRiver) {
      biome = 'river';
    } else if (biome !== 'ocean' && biome !== 'swamp' && biome !== 'snow') {
      if (continent >= -0.18 && continent <= 0.04 && height >= SEA_LEVEL - 2 && height <= SEA_LEVEL + 2) {
        biome = 'beach';
      } else if (height < SEA_LEVEL - 1 && !isOasis && !isLake) {
        biome = 'ocean';
      }
    }
    if (biome === 'mountains' && height < SEA_LEVEL + 10) {
      biome = moisture > 0.05 ? 'forest' : 'plains';
    }

    const isFrozenWater = temp < -0.26 || (biome === 'snow' && (isRiver || isLake || height < SEA_LEVEL));

    const info: ColumnInfo = {
      height,
      biome,
      temp,
      moisture,
      continent,
      mountainMask,
      riverVal,
      isRiver,
      isLake,
      isOasis,
      isFrozenWater,
    };

    if (this.columnCache.size >= MAX_COLUMN_CACHE_SIZE) {
      this.columnCache.clear();
    }
    this.columnCache.set(key, info);
    return info;
  }

  private getOreAt(wx: number, y: number, wz: number): BlockType {
    const r = hash3(wx, y, wz, this.seed + 55);
    const vein = Math.sin(wx * 0.42 + y * 0.37 + wz * 0.45 + this.seed * 0.001);
    if (y < 15 && r > 0.968 && vein > 0.25) return BlockType.DIAMOND_ORE;
    if (y < 22 && r > 0.945 && vein > 0.15) return BlockType.REDSTONE_ORE;
    if (y < 30 && r > 0.95 && vein > 0.1) return BlockType.GOLD_ORE;
    if (y < 48 && r > 0.915 && vein > 0.05) return BlockType.IRON_ORE;
    if (y < 68 && r > 0.88 && vein > 0.0) return BlockType.COAL_ORE;
    return BlockType.STONE;
  }

  private isCaveAir(wx: number, y: number, wz: number, col: ColumnInfo): boolean {
    if (y <= 4 || y >= col.height - 2) return false;
    if ((col.biome === 'ocean' || col.biome === 'river' || col.isLake || col.isOasis) && y >= col.height - 5) {
      return false;
    }
    const depth = col.height - y;
    if (depth < 4 && (col.height <= SEA_LEVEL + 4 || col.biome === 'desert' || col.biome === 'beach')) {
      return false;
    }

    const n1 = this.caveNoiseA.noise2D(wx * 0.036 + y * 0.022, wz * 0.036 - y * 0.018);
    const n2 = this.caveNoiseB.noise2D(wx * 0.036 - y * 0.025, wz * 0.036 + y * 0.031);
    const tunnelVal = n1 * n1 + n2 * n2;
    if (tunnelVal < 0.0145 && depth >= 3) {
      return true;
    }

    if (y >= 6 && y <= 24) {
      const c1 = this.caveNoiseA.noise2D(wx * 0.024 - y * 0.04, wz * 0.024 + y * 0.02);
      const c2 = this.caveNoiseB.noise2D(wx * 0.026 + 33.1, wz * 0.026 + y * 0.048);
      if (c1 * c1 + c2 * c2 < 0.026) {
        return true;
      }
    }

    return false;
  }

  private getCellTree(cellX: number, cellZ: number): TreeCandidate | null {
    const key = `${cellX},${cellZ}`;
    if (this.treeCache.has(key)) {
      return this.treeCache.get(key) ?? null;
    }

    const rProb = hash2(cellX, cellZ, this.seed + 11);
    const rOx = Math.floor(hash2(cellX, cellZ, this.seed + 23) * (TREE_CELL_SIZE - 2)) + 1;
    const rOz = Math.floor(hash2(cellX, cellZ, this.seed + 37) * (TREE_CELL_SIZE - 2)) + 1;
    const tx = cellX * TREE_CELL_SIZE + rOx;
    const tz = cellZ * TREE_CELL_SIZE + rOz;
    const col = this.getColumnInfo(tx, tz);

    let result: TreeCandidate | null = null;
    const isDryLand = col.height > SEA_LEVEL + 1 && !col.isRiver && !col.isLake && col.biome !== 'ocean';

    if (Math.hypot(tx, tz) < 6) {
      result = null;
    } else if (col.biome === 'forest' && isDryLand && col.height < 52) {
      if (rProb < 0.62) {
        const typeRoll = hash2(cellX, cellZ, this.seed + 71);
        const isCherryPocket = this.featureNoise.noise2D(tx * 0.015 - 22.0, tz * 0.015 + 41.0) > 0.58;
        if (isCherryPocket && typeRoll < 0.55) {
          result = {
            tx,
            tz,
            baseY: col.height,
            biome: col.biome,
            kind: 'cherry',
            trunkHeight: 5 + (rProb > 0.3 ? 1 : 0),
            canopyRadius: 2,
            logBlock: BlockType.CHERRY_LOG,
            snowCap: false,
          };
        } else if (typeRoll < 0.38) {
          result = {
            tx,
            tz,
            baseY: col.height,
            biome: col.biome,
            kind: 'birch',
            trunkHeight: 5 + Math.floor(hash2(cellX, cellZ, this.seed + 83) * 2),
            canopyRadius: 2,
            logBlock: BlockType.BIRCH_LOG,
            snowCap: false,
          };
        } else {
          result = {
            tx,
            tz,
            baseY: col.height,
            biome: col.biome,
            kind: 'oak',
            trunkHeight: 4 + Math.floor(hash2(cellX, cellZ, this.seed + 89) * 2),
            canopyRadius: 2,
            logBlock: BlockType.OAK_LOG,
            snowCap: false,
          };
        }
      }
    } else if (col.biome === 'plains' && isDryLand && col.height < 48) {
      if (rProb < 0.14) {
        const isBirch = hash2(cellX, cellZ, this.seed + 97) > 0.65;
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: isBirch ? 'birch' : 'oak',
          trunkHeight: 5,
          canopyRadius: 2,
          logBlock: isBirch ? BlockType.BIRCH_LOG : BlockType.OAK_LOG,
          snowCap: false,
        };
      }
    } else if (col.biome === 'jungle' && isDryLand && col.height < 52) {
      if (rProb < 0.78) {
        const tall = 7 + Math.floor(hash2(cellX, cellZ, this.seed + 109) * 5);
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: 'jungle',
          trunkHeight: tall,
          canopyRadius: 3,
          logBlock: BlockType.JUNGLE_LOG,
          snowCap: false,
        };
      }
    } else if (col.biome === 'snow' && isDryLand && col.height < 56) {
      if (rProb < 0.44) {
        const tall = 6 + Math.floor(hash2(cellX, cellZ, this.seed + 131) * 3);
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: 'spruce',
          trunkHeight: tall,
          canopyRadius: 2,
          logBlock: BlockType.SPRUCE_LOG,
          snowCap: true,
        };
      }
    } else if (col.biome === 'savanna' && isDryLand && col.height < 48) {
      if (rProb < 0.24) {
        const tall = 5 + Math.floor(hash2(cellX, cellZ, this.seed + 149) * 2);
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: 'acacia',
          trunkHeight: tall,
          canopyRadius: 3,
          logBlock: BlockType.ACACIA_LOG,
          snowCap: false,
        };
      }
    } else if (col.biome === 'swamp' && col.height >= SEA_LEVEL && !col.isRiver && !col.isLake) {
      if (rProb < 0.42) {
        const isMangrove = hash2(cellX, cellZ, this.seed + 163) > 0.45;
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: isMangrove ? 'mangrove' : 'dark_oak',
          trunkHeight: 4 + Math.floor(hash2(cellX, cellZ, this.seed + 173) * 2),
          canopyRadius: 2,
          logBlock: isMangrove ? BlockType.MANGROVE_LOG : BlockType.DARK_OAK_LOG,
          snowCap: false,
        };
      }
    } else if (col.biome === 'desert' && isDryLand) {
      if (col.isOasis) {
        if (rProb < 0.35 && col.height >= SEA_LEVEL + 1) {
          result = {
            tx,
            tz,
            baseY: col.height,
            biome: col.biome,
            kind: 'jungle',
            trunkHeight: 6,
            canopyRadius: 2,
            logBlock: BlockType.JUNGLE_LOG,
            snowCap: false,
          };
        }
      } else if (rProb < 0.14) {
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: 'cactus',
          trunkHeight: 2 + Math.floor(hash2(cellX, cellZ, this.seed + 191) * 3),
          canopyRadius: 0,
          logBlock: BlockType.CACTUS,
          snowCap: false,
        };
      }
    } else if (col.biome === 'mountains' && isDryLand && col.height <= 46) {
      if (rProb < 0.18) {
        result = {
          tx,
          tz,
          baseY: col.height,
          biome: col.biome,
          kind: 'spruce',
          trunkHeight: 6,
          canopyRadius: 2,
          logBlock: BlockType.SPRUCE_LOG,
          snowCap: col.height >= 40,
        };
      }
    }

    if (this.treeCache.size >= MAX_TREE_CACHE_SIZE) {
      this.treeCache.clear();
    }
    this.treeCache.set(key, result);
    return result;
  }

  private getTreeBlockAt(wx: number, y: number, wz: number): BlockType {
    const cellX = floorDiv(wx, TREE_CELL_SIZE);
    const cellZ = floorDiv(wz, TREE_CELL_SIZE);

    for (let cx = cellX - 1; cx <= cellX + 1; cx++) {
      for (let cz = cellZ - 1; cz <= cellZ + 1; cz++) {
        const tree = this.getCellTree(cx, cz);
        if (!tree) continue;

        const dx = wx - tree.tx;
        const dz = wz - tree.tz;
        const adx = Math.abs(dx);
        const adz = Math.abs(dz);
        if (adx > tree.canopyRadius || adz > tree.canopyRadius) continue;

        const dy = y - tree.baseY;
        if (dy <= 0) continue;

        if (tree.kind === 'cactus') {
          if (dx === 0 && dz === 0 && dy <= tree.trunkHeight) return BlockType.CACTUS;
          continue;
        }

        if (dx === 0 && dz === 0 && dy <= tree.trunkHeight) {
          return tree.logBlock;
        }

        if (tree.kind === 'spruce') {
          const top = tree.trunkHeight + 1;
          if (dy === top && dx === 0 && dz === 0) {
            return tree.snowCap ? BlockType.SNOW : BlockType.OAK_LEAVES;
          }
          if (dy === tree.trunkHeight && adx <= 1 && adz <= 1 && !(adx === 1 && adz === 1)) {
            return BlockType.OAK_LEAVES;
          }
          if (dy === tree.trunkHeight - 1 && adx <= 1 && adz <= 1) {
            return BlockType.OAK_LEAVES;
          }
          if (dy === tree.trunkHeight - 2 && adx <= 2 && adz <= 2 && !(adx === 2 && adz === 2)) {
            return BlockType.OAK_LEAVES;
          }
          if (dy === tree.trunkHeight - 3 && adx <= 2 && adz <= 2 && !(adx === 2 && adz === 2)) {
            return BlockType.OAK_LEAVES;
          }
          if (dy === tree.trunkHeight - 4 && adx <= 1 && adz <= 1 && !(adx === 1 && adz === 1)) {
            return BlockType.OAK_LEAVES;
          }
          continue;
        }

        if (tree.kind === 'acacia') {
          const top = tree.trunkHeight + 1;
          if (dy === tree.trunkHeight && adx <= tree.canopyRadius && adz <= tree.canopyRadius) {
            if (adx === 3 && adz === 3) continue;
            return BlockType.OAK_LEAVES;
          }
          if (dy === top && adx <= 2 && adz <= 2 && !(adx === 2 && adz === 2)) {
            return BlockType.OAK_LEAVES;
          }
          continue;
        }

        if (tree.kind === 'jungle') {
          const r = tree.canopyRadius;
          if (dy >= tree.trunkHeight - 1 && dy <= tree.trunkHeight + 1) {
            if (dy === tree.trunkHeight + 1) {
              if (adx <= r - 1 && adz <= r - 1 && !(adx === r - 1 && adz === r - 1)) {
                return BlockType.OAK_LEAVES;
              }
            } else {
              if (adx === r && adz === r) continue;
              return BlockType.OAK_LEAVES;
            }
          }
          continue;
        }

        if (dy >= tree.trunkHeight - 1 && dy <= tree.trunkHeight + 1) {
          if (dy === tree.trunkHeight + 1 && adx === 2 && adz === 2) continue;
          if (dy === tree.trunkHeight + 1 && (adx > 1 || adz > 1)) continue;
          return BlockType.OAK_LEAVES;
        }
      }
    }

    return BlockType.AIR;
  }

  private getSurfacePlantAt(wx: number, wz: number, col: ColumnInfo): BlockType {
    if (col.height <= SEA_LEVEL || col.isRiver || col.isLake) return BlockType.AIR;
    const r = hash2(wx, wz, this.seed + 251);
    if (col.biome === 'plains') {
      if (r < 0.025) return BlockType.POPPY;
      if (r < 0.05) return BlockType.DANDELION;
      if (r < 0.064) return BlockType.LAVENDER;
      if (r < 0.09) return BlockType.FERN;
    } else if (col.biome === 'forest') {
      if (r < 0.024) return BlockType.POPPY;
      if (r < 0.044) return BlockType.DANDELION;
      if (r < 0.06) return BlockType.LAVENDER;
      if (r < 0.088) return BlockType.FERN;
    } else if (col.biome === 'jungle') {
      if (r < 0.09) return BlockType.FERN;
      if (r < 0.115) return BlockType.BLUE_ORCHID;
    } else if (col.biome === 'swamp') {
      if (r < 0.055) return BlockType.BLUE_ORCHID;
      if (r < 0.095) return BlockType.FERN;
    } else if (col.biome === 'savanna') {
      if (r < 0.028) return BlockType.FERN;
      if (r < 0.036) return BlockType.DANDELION;
    } else if (col.biome === 'desert' && col.isOasis) {
      if (r < 0.05) return BlockType.FERN;
    }
    return BlockType.AIR;
  }

  public getColumnHeight(wx: number, wz: number): number {
    return this.getColumnInfo(wx, wz).height;
  }

  public getProceduralBlock(wx: number, y: number, wz: number): BlockType {
    const ix = Math.floor(wx);
    const iy = Math.floor(y);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_HEIGHT) return BlockType.AIR;
    if (iy === 0) return BlockType.BEDROCK;

    const col = this.getColumnInfo(ix, iz);
    const h = col.height;

    if (iy <= h) {
      if (iy <= 4) {
        const bedrockHash = Math.abs(Math.sin(ix * 12.9898 + iy * 78.233 + iz * 37.719 + this.seed * 0.01));
        if (bedrockHash > iy * 0.21) {
          return BlockType.BEDROCK;
        }
      }

      if (this.isCaveAir(ix, iy, iz, col)) {
        return BlockType.AIR;
      }

      const depth = h - iy;
      if (iy < h - 4) {
        return this.getOreAt(ix, iy, iz);
      }

      if (col.biome === 'desert') {
        if (col.isOasis && iy >= SEA_LEVEL - 1 && depth <= 1) {
          return depth === 0 ? BlockType.GRASS : BlockType.DIRT;
        }
        if (depth <= 2) return BlockType.SAND;
        return this.mountainNoise.noise2D(ix * 0.04, iz * 0.04) > 0.45 ? BlockType.RED_SANDSTONE : BlockType.SANDSTONE;
      }

      if (col.biome === 'beach') {
        if (depth <= 2) return BlockType.SAND;
        return BlockType.SANDSTONE;
      }

      if (col.biome === 'ocean' || col.biome === 'river' || col.isLake) {
        const bedRoll = hash2(ix, iz, this.seed + 313);
        if (depth === 0) {
          if (bedRoll < 0.18) return BlockType.CLAY;
          if (bedRoll < 0.56) return BlockType.SAND;
          return BlockType.GRAVEL;
        }
        if (depth <= 2) return BlockType.SAND;
        return BlockType.STONE;
      }

      if (col.biome === 'mountains') {
        if (iy >= 49) return BlockType.SNOW;
        if (iy >= 42) return depth === 0 && hash2(ix, iz, this.seed + 331) < 0.28 ? BlockType.COBBLESTONE : BlockType.STONE;
        if (depth === 0) return BlockType.GRASS;
        return BlockType.DIRT;
      }

      if (col.biome === 'snow') {
        if (depth === 0) return BlockType.SNOW;
        return BlockType.DIRT;
      }

      if (col.biome === 'swamp') {
        if (depth === 0) {
          const patch = hash2(ix, iz, this.seed + 353);
          if (h <= SEA_LEVEL) return patch < 0.45 ? BlockType.CLAY : BlockType.DIRT;
          if (patch < 0.14) return BlockType.MOSSY_COBBLESTONE;
          return BlockType.GRASS;
        }
        return BlockType.DIRT;
      }

      if (col.biome === 'savanna') {
        if (depth === 0) {
          return hash2(ix, iz, this.seed + 373) < 0.09 ? BlockType.DIRT : BlockType.GRASS;
        }
        return BlockType.DIRT;
      }

      if (depth === 0) {
        return h <= SEA_LEVEL ? BlockType.SAND : BlockType.GRASS;
      }
      return BlockType.DIRT;
    }

    if (iy <= SEA_LEVEL) {
      if (iy === SEA_LEVEL && col.isFrozenWater) {
        return BlockType.ICE;
      }
      return BlockType.WATER;
    }

    if (iy <= h + 15) {
      const treeBlock = this.getTreeBlockAt(ix, iy, iz);
      if (treeBlock !== BlockType.AIR) return treeBlock;
    }

    if (iy === h + 1 && h > SEA_LEVEL) {
      const plant = this.getSurfacePlantAt(ix, iz, col);
      if (plant !== BlockType.AIR) return plant;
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
