/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BlockType } from './types';
import { CHUNK_HEIGHT, SEA_LEVEL } from './constants';
import { SimplexNoise } from './noise';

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

/** Deterministic integer hash returning [0, 1). Works identically in browser and Node. */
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

export class WorldGenerator {
  public seed: number;
  private continentNoise: SimplexNoise;
  private detailNoise: SimplexNoise;
  private mountainNoise: SimplexNoise;
  private tempNoise: SimplexNoise;
  private moistureNoise: SimplexNoise;
  private riverNoise: SimplexNoise;
  private caveNoiseA: SimplexNoise;
  private caveNoiseB: SimplexNoise;
  private featureNoise: SimplexNoise;
  private columnCache = new Map<string, ColumnInfo>();
  private treeCache = new Map<string, TreeCandidate | null>();

  constructor(seed: number = DEFAULT_WORLD_SEED) {
    this.seed = seed | 0;
    this.continentNoise = new SimplexNoise(this.seed + 101);
    this.detailNoise = new SimplexNoise(this.seed + 211);
    this.mountainNoise = new SimplexNoise(this.seed + 307);
    this.tempNoise = new SimplexNoise(this.seed + 409);
    this.moistureNoise = new SimplexNoise(this.seed + 521);
    this.riverNoise = new SimplexNoise(this.seed + 613);
    this.caveNoiseA = new SimplexNoise(this.seed + 719);
    this.caveNoiseB = new SimplexNoise(this.seed + 827);
    this.featureNoise = new SimplexNoise(this.seed + 937);
  }

  public setSeed(seed: number): void {
    const next = seed | 0;
    if (next === this.seed) return;
    this.seed = next;
    this.continentNoise = new SimplexNoise(next + 101);
    this.detailNoise = new SimplexNoise(next + 211);
    this.mountainNoise = new SimplexNoise(next + 307);
    this.tempNoise = new SimplexNoise(next + 409);
    this.moistureNoise = new SimplexNoise(next + 521);
    this.riverNoise = new SimplexNoise(next + 613);
    this.caveNoiseA = new SimplexNoise(next + 719);
    this.caveNoiseB = new SimplexNoise(next + 827);
    this.featureNoise = new SimplexNoise(next + 937);
    this.columnCache.clear();
    this.treeCache.clear();
  }

  public getColumnInfo(wx: number, wz: number): ColumnInfo {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const key = `${ix},${iz}`;
    const cached = this.columnCache.get(key);
    if (cached) return cached;

    // Warp coordinates gently so biomes and rivers meander naturally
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

    // Gentle habitable spawn basin near (0, 0) without constraining outer world
    const spawnDist = Math.hypot(ix, iz);
    const spawnFlatten = 1.0 - smoothstep(28, 76, spawnDist);
    if (spawnFlatten > 0) {
      continent = continent * (1 - spawnFlatten) + 0.14 * spawnFlatten;
    }

    // Smooth inland factor (0 in ocean, 1 inland)
    const inland = smoothstep(-0.22, 0.14, continent);

    // Mountain mask: distinct mountain ranges inland, suppressed near spawn
    const mRegion = smoothstep(0.08, 0.52, this.mountainNoise.noise2D(sx * 0.0028 + 19.1, sz * 0.0028 - 33.4));
    const mountainMask = clamp(inland * mRegion * ridgeSharp * (1.0 - spawnFlatten * 0.92), 0, 1);

    // River channels via abs noise ridge (winding connected channels)
    const riverRaw = Math.abs(this.riverNoise.fbm2D(sx * 0.0054, sz * 0.0054, 2, 2.0, 0.5));
    const riverVal = riverRaw;

    // Base elevation curve: rich oceans, broad gentle plains/forest, selective dramatic mountains
    let h = SEA_LEVEL - 1.5;
    if (continent < -0.18) {
      // Deep & mid ocean basins
      const oceanDepth = smoothstep(-0.18, -0.68, continent);
      h = SEA_LEVEL - 2.5 - oceanDepth * 13 + detail * 2.2;
    } else if (continent < -0.02) {
      // Gentle coastal shelf / beach ramp
      const shelfT = smoothstep(-0.18, -0.02, continent);
      h = SEA_LEVEL - 2.5 + shelfT * 4.2 + detail * 1.4;
    } else {
      // Inland base terrain (plains, forests, deserts, savannas, jungles, swamps)
      const landT = smoothstep(-0.02, 0.65, continent);
      h = SEA_LEVEL + 1.8 + landT * 9.5 + detail * 3.8;
    }

    // Determine primary land biome prior to final micro-height adjustments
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

    // Apply biome-specific shaping
    if (biome === 'plains' || biome === 'savanna') {
      // Keep plains & savanna pleasantly buildable and open
      h = SEA_LEVEL + (h - SEA_LEVEL) * 0.62 + 1.6;
    } else if (biome === 'desert') {
      const dune = Math.sin(sx * 0.07 + this.detailNoise.noise2D(ix * 0.02, iz * 0.02) * 2.5);
      h = SEA_LEVEL + (h - SEA_LEVEL) * 0.68 + 1.9 + dune * 1.4;
      // Occasional oasis pond in desert basins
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
      // Snow rolling highlands + occasional snowy ridges
      h = h + mountainMask * 18;
    } else if (biome === 'jungle') {
      h = h + Math.max(0, detail) * 3.0;
    }

    // River carving across inland terrain (avoid cutting through spawn center or extreme high peaks)
    const riverWidth = 0.036;
    if (biome !== 'ocean' && mountainMask < 0.42 && spawnDist > 22 && riverVal < riverWidth) {
      const riverT = 1.0 - smoothstep(0.0, riverWidth, riverVal);
      const riverBed = SEA_LEVEL - 3.2 + detail * 0.8;
      h = h * (1 - riverT * riverT) + riverBed * (riverT * riverT);
      if (riverVal < riverWidth * 0.62 && h <= SEA_LEVEL) {
        isRiver = true;
      }
    }

    // Inland lakes/ponds in low temperate/forest/plains basins
    if (!isRiver && !isOasis && biome !== 'ocean' && biome !== 'desert' && biome !== 'mountains' && spawnDist > 28) {
      const lakeNoise = this.featureNoise.noise2D(ix * 0.015 + 143.2, iz * 0.015 - 97.4);
      if (lakeNoise > 0.66 && continent < 0.30) {
        const lakeT = smoothstep(0.66, 0.78, lakeNoise);
        const lakeBed = SEA_LEVEL - 3.0;
        h = h * (1 - lakeT) + lakeBed * lakeT;
        if (h < SEA_LEVEL) isLake = true;
      }
    }

    // Keep gentle dry land near spawn (0, 0)
    if (spawnDist < 24) {
      const centerT = 1.0 - smoothstep(10, 24, spawnDist);
      h = h * (1 - centerT) + (SEA_LEVEL + 4 + detail * 1.1) * centerT;
    }

    const height = Math.floor(clamp(h, 6, CHUNK_HEIGHT - 16));

    // Final biome label refinement for shorelines, rivers, snow peaks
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
      // Smooth foothills blend nicely with forest/plains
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
    // Never carve caves directly beneath ocean/river/lake beds so water doesn't fall into holes
    if ((col.biome === 'ocean' || col.biome === 'river' || col.isLake || col.isOasis) && y >= col.height - 5) {
      return false;
    }
    // Preserve solid roof near surface except rare dry hillside cave entrances
    const depth = col.height - y;
    if (depth < 4 && (col.height <= SEA_LEVEL + 4 || col.biome === 'desert' || col.biome === 'beach')) {
      return false;
    }

    // Winding spaghetti tunnels using two orthogonal 2D-sliced simplex fields with y-skew
    const n1 = this.caveNoiseA.noise2D(wx * 0.036 + y * 0.022, wz * 0.036 - y * 0.018);
    const n2 = this.caveNoiseB.noise2D(wx * 0.036 - y * 0.025, wz * 0.036 + y * 0.031);
    const tunnelVal = n1 * n1 + n2 * n2;
    if (tunnelVal < 0.0145 && depth >= 3) {
      return true;
    }

    // Deeper vaulted caverns below y = 24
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

    // Keep exact spawn pad (radius 6 around 0,0) clear of trunks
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

        // Trunk
        if (dx === 0 && dz === 0 && dy <= tree.trunkHeight) {
          return tree.logBlock;
        }

        if (tree.kind === 'spruce') {
          // Layered conical spruce needle silhouette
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
          // Wide flat-topped savanna acacia canopy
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

        // Standard oak / birch / cherry / dark_oak / mangrove rounded canopy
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

  public getBlockAt(wx: number, y: number, wz: number): BlockType {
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

      // Caves carved beneath ground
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

      // Plains, Forest, Jungle
      if (depth === 0) {
        return h <= SEA_LEVEL ? BlockType.SAND : BlockType.GRASS;
      }
      return BlockType.DIRT;
    }

    // Water / Frozen ice layer
    if (iy <= SEA_LEVEL) {
      if (iy === SEA_LEVEL && col.isFrozenWater) {
        return BlockType.ICE;
      }
      return BlockType.WATER;
    }

    // Trees & cacti (cross-chunk deterministic, zero border clipping!)
    if (iy <= h + 15) {
      const treeBlock = this.getTreeBlockAt(ix, iy, iz);
      if (treeBlock !== BlockType.AIR) return treeBlock;
    }

    // Surface flora (flowers, ferns, blue orchids, lavender)
    if (iy === h + 1 && h > SEA_LEVEL) {
      const plant = this.getSurfacePlantAt(ix, iz, col);
      if (plant !== BlockType.AIR) return plant;
    }

    return BlockType.AIR;
  }
}
