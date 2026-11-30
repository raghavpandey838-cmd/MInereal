/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 8;
export const TILE_SIZE = 32;

// Deterministic fast spatial hash for repeatable crisp voxel art
function hash2(tx: number, ty: number, x: number, y: number, salt: number = 0): number {
  let n =
    (tx * 374761393 +
      ty * 668265263 +
      x * 2147483647 +
      y * 1274126177 +
      salt * 1597334677) |
    0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

// High-fidelity procedural PBR texture generator (Albedo + Normal + Roughness + Emissive atlases)
export class TextureManager {
  private static canvas: HTMLCanvasElement;
  private static ctx: CanvasRenderingContext2D;
  private static atlasTexture: THREE.CanvasTexture | null = null;
  private static normalTexture: THREE.CanvasTexture | null = null;
  private static roughnessTexture: THREE.CanvasTexture | null = null;
  private static emissiveTexture: THREE.CanvasTexture | null = null;
  private static iconCache: Map<string, string> = new Map();

  // Height, roughness (0..255), and emissive RGB buffers across the full 256x256 atlas
  private static atlasW = ATLAS_COLS * TILE_SIZE;
  private static atlasH = ATLAS_ROWS * TILE_SIZE;
  private static heightMap: Float32Array;
  private static roughMap: Uint8Array;
  private static emissiveCanvas: HTMLCanvasElement;
  private static emissiveCtx: CanvasRenderingContext2D;

  public static getAtlasTexture(): THREE.CanvasTexture {
    if (this.atlasTexture) return this.atlasTexture;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.atlasW;
    this.canvas.height = this.atlasH;
    this.ctx = this.canvas.getContext('2d')!;

    this.emissiveCanvas = document.createElement('canvas');
    this.emissiveCanvas.width = this.atlasW;
    this.emissiveCanvas.height = this.atlasH;
    this.emissiveCtx = this.emissiveCanvas.getContext('2d')!;
    this.emissiveCtx.fillStyle = '#000000';
    this.emissiveCtx.fillRect(0, 0, this.atlasW, this.atlasH);

    this.heightMap = new Float32Array(this.atlasW * this.atlasH);
    this.heightMap.fill(0.5);
    this.roughMap = new Uint8Array(this.atlasW * this.atlasH);
    this.roughMap.fill(235); // balanced matte ~0.92

    this.generateAllTiles();
    this.buildDerivedPBRTextures();

    this.atlasTexture = new THREE.CanvasTexture(this.canvas);
    this.atlasTexture.magFilter = THREE.NearestFilter;
    this.atlasTexture.minFilter = THREE.NearestFilter;
    this.atlasTexture.generateMipmaps = false;
    this.atlasTexture.colorSpace = THREE.SRGBColorSpace;
    return this.atlasTexture;
  }

  public static getNormalTexture(): THREE.CanvasTexture {
    if (!this.normalTexture) this.getAtlasTexture();
    return this.normalTexture!;
  }

  public static getRoughnessTexture(): THREE.CanvasTexture {
    if (!this.roughnessTexture) this.getAtlasTexture();
    return this.roughnessTexture!;
  }

  public static getEmissiveTexture(): THREE.CanvasTexture {
    if (!this.emissiveTexture) this.getAtlasTexture();
    return this.emissiveTexture!;
  }

  private static buildDerivedPBRTextures() {
    const w = this.atlasW;
    const h = this.atlasH;

    // 1. Tangent-space Normal Map via within-tile Sobel filter (prevents bleeding across tile seams)
    const normCanvas = document.createElement('canvas');
    normCanvas.width = w;
    normCanvas.height = h;
    const normCtx = normCanvas.getContext('2d')!;
    const normImg = normCtx.createImageData(w, h);
    const strength = 2.6;

    for (let ty = 0; ty < ATLAS_ROWS; ty++) {
      const y0 = ty * TILE_SIZE;
      for (let tx = 0; tx < ATLAS_COLS; tx++) {
        const x0 = tx * TILE_SIZE;
        for (let py = 0; py < TILE_SIZE; py++) {
          const ym = y0 + ((py - 1 + TILE_SIZE) % TILE_SIZE);
          const yc = y0 + py;
          const yp = y0 + ((py + 1) % TILE_SIZE);
          for (let px = 0; px < TILE_SIZE; px++) {
            const xm = x0 + ((px - 1 + TILE_SIZE) % TILE_SIZE);
            const xc = x0 + px;
            const xp = x0 + ((px + 1) % TILE_SIZE);

            const hL = this.heightMap[yc * w + xm];
            const hR = this.heightMap[yc * w + xp];
            const hD = this.heightMap[yp * w + xc];
            const hU = this.heightMap[ym * w + xc];

            const dx = (hL - hR) * strength;
            const dy = (hU - hD) * strength;
            const dz = 1.0;
            const invLen = 1.0 / Math.hypot(dx, dy, dz);

            const idx = (yc * w + xc) * 4;
            normImg.data[idx] = clampByte((dx * invLen * 0.5 + 0.5) * 255);
            normImg.data[idx + 1] = clampByte((dy * invLen * 0.5 + 0.5) * 255);
            normImg.data[idx + 2] = clampByte((dz * invLen * 0.5 + 0.5) * 255);
            normImg.data[idx + 3] = 255;
          }
        }
      }
    }
    normCtx.putImageData(normImg, 0, 0);
    this.normalTexture = new THREE.CanvasTexture(normCanvas);
    this.normalTexture.magFilter = THREE.NearestFilter;
    this.normalTexture.minFilter = THREE.NearestFilter;
    this.normalTexture.generateMipmaps = false;

    // 2. Roughness Map (linear NoColorSpace)
    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = w;
    roughCanvas.height = h;
    const roughCtx = roughCanvas.getContext('2d')!;
    const roughImg = roughCtx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const r = this.roughMap[i];
      const o = i * 4;
      roughImg.data[o] = r;
      roughImg.data[o + 1] = r;
      roughImg.data[o + 2] = r;
      roughImg.data[o + 3] = 255;
    }
    roughCtx.putImageData(roughImg, 0, 0);
    this.roughnessTexture = new THREE.CanvasTexture(roughCanvas);
    this.roughnessTexture.magFilter = THREE.NearestFilter;
    this.roughnessTexture.minFilter = THREE.NearestFilter;
    this.roughnessTexture.generateMipmaps = false;

    // 3. Emissive Map
    this.emissiveTexture = new THREE.CanvasTexture(this.emissiveCanvas);
    this.emissiveTexture.magFilter = THREE.NearestFilter;
    this.emissiveTexture.minFilter = THREE.NearestFilter;
    this.emissiveTexture.generateMipmaps = false;
    this.emissiveTexture.colorSpace = THREE.SRGBColorSpace;
  }

  // Draws a 16x16 logical texel (2x2 native px) OR fine sub-pixel (32x32) with height, roughness & optional glow
  private static setTexel(
    tx: number,
    ty: number,
    gx: number,
    gy: number,
    color: string,
    height: number = 0.5,
    roughness: number = 0.88,
    emissiveColor: string | null = null
  ) {
    const scale = TILE_SIZE / 16;
    const sx = tx * TILE_SIZE + gx * scale;
    const sy = ty * TILE_SIZE + gy * scale;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(sx, sy, scale, scale);

    if (emissiveColor) {
      this.emissiveCtx.fillStyle = emissiveColor;
      this.emissiveCtx.fillRect(sx, sy, scale, scale);
    }

    const rByte = clampByte(roughness * 255);
    for (let dy = 0; dy < scale; dy++) {
      const rowOff = (sy + dy) * this.atlasW + sx;
      for (let dx = 0; dx < scale; dx++) {
        // Slight sub-pixel bevel micro-relief inside each voxel texel for crisp HD stone/wood feel
        const micro = (hash2(tx, ty, sx + dx, sy + dy, 91) - 0.5) * 0.06;
        this.heightMap[rowOff + dx] = Math.max(0, Math.min(1, height + micro));
        this.roughMap[rowOff + dx] = rByte;
      }
    }
  }

  private static setSubPixel(
    tx: number,
    ty: number,
    px: number,
    py: number,
    color: string,
    height: number = 0.5,
    roughness: number = 0.88,
    emissiveColor: string | null = null
  ) {
    const ax = tx * TILE_SIZE + px;
    const ay = ty * TILE_SIZE + py;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(ax, ay, 1, 1);
    if (emissiveColor) {
      this.emissiveCtx.fillStyle = emissiveColor;
      this.emissiveCtx.fillRect(ax, ay, 1, 1);
    }
    const idx = ay * this.atlasW + ax;
    this.heightMap[idx] = height;
    this.roughMap[idx] = clampByte(roughness * 255);
  }

  private static drawPixel(tx: number, ty: number, x: number, y: number, color: string) {
    this.setTexel(tx, ty, x, y, color, 0.5, 0.88, null);
  }

  private static generateAllTiles() {
    // Row 0
    this.paintGrassTop(0, 0);
    this.paintGrassSide(1, 0);
    this.paintDirt(2, 0);
    this.paintStone(3, 0);
    this.paintCobblestone(4, 0);
    this.paintWoodTop(5, 0);
    this.paintWoodSide(6, 0);
    this.paintLeaves(7, 0);

    // Row 1
    this.paintSand(0, 1);
    this.paintGravel(1, 1);
    this.paintWater(2, 1);
    this.paintGlass(3, 1);
    this.paintBedrock(4, 1);
    this.paintPlanks(5, 1);
    this.paintBricks(6, 1);
    this.paintOre(7, 1, '#1e2024', '#0f1012', null, 0.65);

    // Row 2
    this.paintOre(0, 2, '#dfb597', '#b58465', null, 0.42);
    this.paintOre(1, 2, '#fde047', '#ca8a04', '#fef08a', 0.24);
    this.paintOre(2, 2, '#4ef5df', '#14b8a6', '#2dd4bf', 0.16);
    this.paintCraftingTop(3, 2);
    this.paintCraftingSide(4, 2);
    this.paintFurnaceFront(5, 2);
    this.paintChestTop(6, 2);
    this.paintChestSide(7, 2);

    // Row 3
    this.paintBookshelf(0, 3);
    this.paintTNTTop(1, 3);
    this.paintTNTSide(2, 3);
    this.paintTNTBottom(3, 3);
    this.paintObsidian(4, 3);
    this.paintSnow(5, 3);
    this.paintIce(6, 3);
    this.paintCactusTop(7, 3);

    // Row 4
    this.paintCactusSide(0, 4);
    this.paintClay(1, 4);
    this.paintMossy(2, 4);
    this.paintTorch(3, 4);
    this.paintLava(4, 4);
    this.paintSolidNoise(5, 4, ['#e2e6e8', '#d7dcde', '#cdd3d5'], 0.72);
    this.paintSolidNoise(6, 4, ['#131519', '#191c22', '#20232a'], 0.78);
    this.paintSolidNoise(7, 4, ['#f5b81d', '#e5a410', '#ffc72c'], 0.72);

    // Row 5
    this.paintSolidNoise(0, 5, ['#9b2424', '#891f1f', '#ab2a2a'], 0.75);
    this.paintStoneBricks(1, 5, false);
    this.paintStoneBricks(2, 5, true);
    this.paintSmoothBlock(3, 5, '#a1a4a8', '#c2c5ca', '#797d82', 0.42);
    this.paintSmoothBlock(4, 5, '#dce0e6', '#f8fafc', '#94a3b8', 0.22);
    this.paintSmoothBlock(5, 5, '#f6cc36', '#fef08a', '#b45309', 0.18);
    this.paintSmoothBlock(6, 5, '#4ee7dc', '#a5f3fc', '#0d9488', 0.14);
    this.paintSmoothBlock(7, 5, '#2ed866', '#86efac', '#15803d', 0.16);

    // Row 6
    this.paintSmoothBlock(0, 6, '#1e429f', '#3b82f6', '#172554', 0.35);
    this.paintSmoothBlock(1, 6, '#b91c1c', '#ef4444', '#7f1d1d', 0.32, '#991b1b');
    this.paintSolidNoise(2, 6, ['#141414', '#1d1d1d', '#0d0d0d'], 0.85);
    this.paintSmoothBlock(3, 6, '#74c257', '#a3e635', '#3f6212', 0.22);
    this.paintSmoothBlock(4, 6, '#f59e0b', '#fcd34d', '#b45309', 0.25);
    this.paintOre(5, 6, '#f43f5e', '#9f1239', '#e11d48', 0.25);
    this.paintSeaLantern(6, 6);
    this.paintGlowstone(7, 6);

    // Row 7
    this.paintSmoothBlock(0, 7, '#ede7df', '#faf8f5', '#c8beb2', 0.38);
    this.paintSandstone(1, 7, ['#e3d5a3', '#d4c48d', '#efe5bd']);
    this.paintSandstone(2, 7, ['#bc6429', '#a65018', '#ce7538']);
    this.paintStainedGlass(3, 7, '#38bdf8');
    this.paintStainedGlass(4, 7, '#ef4444');
    this.paintSolidNoise(5, 7, ['#6e2b2b', '#5b2020', '#823838', '#4f1818'], 0.90);
    this.paintFlower(6, 7, '#ef4444');
    this.paintFlower(7, 7, '#facc15');
  }

  private static paintSolidNoise(tx: number, ty: number, palette: string[], rough: number = 0.84) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 1);
        const c = palette[Math.floor(n * palette.length)];
        this.setTexel(tx, ty, x, y, c, 0.44 + n * 0.14, rough, null);
      }
    }
  }

  private static paintStoneBricks(tx: number, ty: number, cracked: boolean) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isMortar =
          y === 0 ||
          y === 8 ||
          (y < 8 && (x === 0 || x === 8)) ||
          (y >= 8 && (x === 4 || x === 12));
        const isBevelTop =
          y === 1 || y === 9 || (y < 8 && (x === 1 || x === 9)) || (y >= 8 && (x === 5 || x === 13));
        const isCrack = cracked && ((x + y === 10 && x > 3 && x < 9) || (x === 11 && y > 9 && y < 14));
        const n = hash2(tx, ty, x, y, 2);
        let color = '#767a80';
        let height = 0.62 + n * 0.10;
        if (isMortar) {
          color = '#484b50';
          height = 0.14;
        } else if (isCrack) {
          color = '#383a3f';
          height = 0.10;
        } else if (isBevelTop) {
          color = '#8e9399';
          height = 0.78;
        } else if (n > 0.65) {
          color = '#81858c';
        } else if (n < 0.25) {
          color = '#686c72';
        }
        this.setTexel(tx, ty, x, y, color, height, isMortar ? 0.96 : 0.80, null);
      }
    }
  }

  private static paintSmoothBlock(
    tx: number,
    ty: number,
    base: string,
    highlight: string,
    border: string,
    rough: number = 0.32,
    emissive: string | null = null
  ) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || y === 0 || x === 15 || y === 15;
        const isInner = x === 1 || y === 1;
        const isDiag = !isBorder && (x === y || x + y === 15) && x >= 3 && x <= 6;
        const col = isBorder ? border : isInner || isDiag ? highlight : base;
        const h = isBorder ? 0.26 : isInner ? 0.84 : 0.64;
        this.setTexel(tx, ty, x, y, col, h, isBorder ? Math.min(0.85, rough + 0.2) : rough, emissive);
      }
    }
  }

  private static paintSeaLantern(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const edge = x === 0 || y === 0 || x === 15 || y === 15;
        const core = x >= 4 && x <= 11 && y >= 4 && y <= 11;
        const col = edge ? '#4b928b' : core ? '#ecfeff' : '#99f6e4';
        const em = edge ? null : core ? '#ccfbf1' : '#5eead4';
        this.setTexel(tx, ty, x, y, col, edge ? 0.35 : 0.72, 0.25, em);
      }
    }
  }

  private static paintGlowstone(tx: number, ty: number) {
    const pal = ['#f5b851', '#ffe484', '#c9781c', '#fff4cc'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 7);
        const bright = n > 0.48;
        const c = pal[Math.floor(n * pal.length)];
        this.setTexel(tx, ty, x, y, c, 0.35 + n * 0.55, bright ? 0.45 : 0.82, bright ? c : '#7c3f08');
      }
    }
  }

  private static paintSandstone(tx: number, ty: number, pal: string[]) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const band = y === 3 || y === 11;
        const n = hash2(tx, ty, x, y, 12);
        const col = band ? pal[1] : pal[Math.floor(n * pal.length)];
        this.setTexel(tx, ty, x, y, col, band ? 0.35 : 0.56 + n * 0.14, 0.86, null);
      }
    }
  }

  private static paintStainedGlass(tx: number, ty: number, tint: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || y === 0 || x === 15 || y === 15;
        const isGlint = (x === 3 && y === 3) || (x === 4 && y === 4) || (x === 11 && y === 11);
        if (isBorder || isGlint) {
          this.setTexel(tx, ty, x, y, isGlint ? '#ffffff' : tint, isBorder ? 0.75 : 0.85, 0.12, null);
        } else {
          this.setTexel(tx, ty, x, y, tint + '66', 0.4, 0.08, null);
        }
      }
    }
  }

  private static paintFlower(tx: number, ty: number, petal: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isStem = x >= 7 && x <= 8 && y >= 7 && y <= 15;
        const isLeaf = (x === 6 && y === 12) || (x === 9 && y === 11);
        const isPetal = x >= 5 && x <= 10 && y >= 2 && y <= 7;
        const isCenter = x >= 7 && x <= 8 && y >= 4 && y <= 5;
        if (isCenter) this.setTexel(tx, ty, x, y, '#fef08a', 0.75, 0.75, null);
        else if (isPetal) this.setTexel(tx, ty, x, y, petal, 0.65, 0.72, null);
        else if (isStem || isLeaf) this.setTexel(tx, ty, x, y, '#3f7a24', 0.52, 0.85, null);
      }
    }
  }

  private static paintGrassTop(tx: number, ty: number) {
    const greens = ['#346e1f', '#3f7e26', '#4a8d2e', '#2b5e18', '#569b36'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 21);
        const blade = hash2(tx, ty, x, y, 22);
        const c = greens[Math.floor(n * greens.length)];
        this.setTexel(tx, ty, x, y, c, 0.35 + blade * 0.50, 0.91, null);
      }
    }
  }

  private static paintGrassSide(tx: number, ty: number) {
    const dirts = ['#68462c', '#593b24', '#4b311c', '#745034'];
    const greens = ['#367221', '#428329', '#4f9432'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const grassH = 3 + (Math.sin(x * 1.5) > 0 ? 1 : 0) + (x % 3 === 0 ? 1 : 0);
        const n = hash2(tx, ty, x, y, 23);
        if (y < grassH) {
          this.setTexel(tx, ty, x, y, greens[Math.floor(n * greens.length)], 0.68, 0.90, null);
        } else if (y === grassH) {
          this.setTexel(tx, ty, x, y, '#3d2816', 0.30, 0.94, null);
        } else {
          this.setTexel(tx, ty, x, y, dirts[Math.floor(n * dirts.length)], 0.40 + n * 0.25, 0.94, null);
        }
      }
    }
  }

  private static paintDirt(tx: number, ty: number) {
    const dirts = ['#68462c', '#5b3c25', '#4e331e', '#745034', '#432b18'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 24);
        this.setTexel(tx, ty, x, y, dirts[Math.floor(n * dirts.length)], 0.32 + n * 0.36, 0.94, null);
      }
    }
  }

  private static paintStone(tx: number, ty: number) {
    const stones = ['#60646b', '#6c7078', '#54585f', '#777b84', '#4a4e54', '#666a72'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 25);
        const strata = Math.sin(y * 0.8 + x * 0.25) > 0.45 ? 0.14 : 0;
        this.setTexel(
          tx,
          ty,
          x,
          y,
          stones[Math.floor(n * stones.length)],
          0.35 + n * 0.32 + strata,
          0.90,
          null
        );
      }
    }
  }

  private static paintCobblestone(tx: number, ty: number) {
    const base = ['#50535a', '#60646c', '#70747c', '#42454b', '#7c8089', '#34373c'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = (x % 4 === 0 && y % 3 !== 0) || (y % 4 === 0 && x % 3 !== 0);
        const n = hash2(tx, ty, x, y, 26);
        const c = isBorder ? '#27292e' : base[Math.floor(n * base.length)];
        this.setTexel(tx, ty, x, y, c, isBorder ? 0.12 : 0.56 + n * 0.28, isBorder ? 0.95 : 0.87, null);
      }
    }
  }

  private static paintWoodTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = x - 7.5;
        const dy = y - 7.5;
        const dist = Math.hypot(dx, dy);
        let c = '#886336';
        let h = 0.55;
        if (dist > 6.8) {
          c = '#3a2915';
          h = 0.72;
        } else if (dist > 4.5 && dist < 5.8) {
          c = '#6b4d27';
          h = 0.42;
        } else if (dist > 2.0 && dist < 3.2) {
          c = '#75552c';
          h = 0.46;
        }
        this.setTexel(tx, ty, x, y, c, h, 0.89, null);
      }
    }
  }

  private static paintWoodSide(tx: number, ty: number) {
    const barks = ['#3a2815', '#4c361e', '#5d4327', '#2c1e0f'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 28);
        const groove = x % 3 === 0 || (x + y) % 11 === 0;
        const c = groove ? barks[3] : barks[Math.floor(n * 3)];
        this.setTexel(tx, ty, x, y, c, groove ? 0.22 : 0.68 + n * 0.18, 0.93, null);
      }
    }
  }

  private static paintLeaves(tx: number, ty: number) {
    const greens = ['#225213', '#2c6619', '#377a21', '#183d0d', '#428a29'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 29);
        const c = greens[Math.floor(n * greens.length)];
        this.setTexel(tx, ty, x, y, c, 0.25 + n * 0.65, 0.89, null);
      }
    }
  }

  private static paintSand(tx: number, ty: number) {
    const sands = ['#ccb67a', '#d7c287', '#bfa86d', '#e0cc92', '#b39d62'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 30);
        const ripple = Math.sin(x * 0.6 + y * 0.4) * 0.12;
        this.setTexel(tx, ty, x, y, sands[Math.floor(n * sands.length)], 0.45 + ripple + n * 0.12, 0.92, null);
      }
    }
  }

  private static paintGravel(tx: number, ty: number) {
    const gravels = ['#5e5a59', '#6e6968', '#4e4a49', '#7a7573', '#403d3c'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 31);
        this.setTexel(tx, ty, x, y, gravels[Math.floor(n * gravels.length)], 0.25 + n * 0.55, 0.93, null);
      }
    }
  }

  private static paintWater(tx: number, ty: number) {
    const blues = ['#082c66', '#0b3880', '#062252', '#0f4496', '#1450ab'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 32);
        this.setTexel(tx, ty, x, y, blues[Math.floor(n * blues.length)], 0.5 + n * 0.1, 0.15, null);
      }
    }
  }

  private static paintGlass(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || x === 15 || y === 0 || y === 15;
        const isReflection = (x + y === 8 || x + y === 9) && x > 2 && x < 12;
        const c = isBorder ? '#9ec6d4' : isReflection ? '#e2f3fa' : '#356378';
        this.setTexel(tx, ty, x, y, c, isBorder ? 0.72 : 0.45, 0.14, null);
      }
    }
  }

  private static paintBedrock(tx: number, ty: number) {
    const bed = ['#080808', '#1a1a1a', '#2c2c2c', '#454545', '#585858', '#121212'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 33);
        const idx = ((x * 7 + y * 13 + ((x * y) % 5)) + Math.floor(n * 3)) % bed.length;
        this.setTexel(tx, ty, x, y, bed[idx], 0.2 + (idx / bed.length) * 0.65, 0.90, null);
      }
    }
  }

  private static paintPlanks(tx: number, ty: number) {
    const woods = ['#825e33', '#906b3c', '#72512b', '#9a7343'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder =
          y % 4 === 0 ||
          ((y < 4 || (y >= 8 && y < 12)) && x === 7) ||
          (((y >= 4 && y < 8) || y >= 12) && x === 11);
        const n = hash2(tx, ty, x, y, 34);
        const c = isBorder ? '#442e14' : woods[Math.floor(n * woods.length)];
        this.setTexel(tx, ty, x, y, c, isBorder ? 0.22 : 0.62 + n * 0.14, 0.87, null);
      }
    }
  }

  private static paintBricks(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isMortar =
          y % 4 === 0 ||
          ((y < 4 || (y >= 8 && y < 12)) && x % 8 === 0) ||
          (((y >= 4 && y < 8) || y >= 12) && (x + 4) % 8 === 0);
        const n = hash2(tx, ty, x, y, 35);
        const c = isMortar ? '#8f8479' : n > 0.5 ? '#8c2f23' : '#7a261b';
        this.setTexel(tx, ty, x, y, c, isMortar ? 0.20 : 0.68 + n * 0.12, isMortar ? 0.95 : 0.85, null);
      }
    }
  }

  private static paintOre(
    tx: number,
    ty: number,
    oreColor: string,
    oreDark: string,
    emissiveGlow: string | null,
    gemRoughness: number
  ) {
    this.paintStone(tx, ty);
    const spots = [
      [3, 4], [4, 4], [3, 5],
      [11, 3], [12, 3],
      [7, 8], [8, 8], [8, 9],
      [4, 11], [5, 12],
      [11, 12], [12, 11],
    ];
    for (let i = 0; i < spots.length; i++) {
      const [x, y] = spots[i];
      this.setTexel(tx, ty, x, y, oreColor, 0.88, gemRoughness, emissiveGlow);
      if (i % 2 === 0 && x + 1 < 16) {
        this.setTexel(tx, ty, x + 1, y, oreDark, 0.72, gemRoughness + 0.1, null);
      }
    }
  }

  private static paintCraftingTop(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 3; y < 13; y++) {
      for (let x = 3; x < 13; x++) {
        const isGrid = x === 6 || x === 9 || y === 6 || y === 9;
        if (isGrid) this.setTexel(tx, ty, x, y, '#4a331a', 0.25, 0.86, null);
      }
    }
  }

  private static paintCraftingSide(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        if (x === 4 || x === 11 || y === 4 || y === 11) {
          this.setTexel(tx, ty, x, y, '#2e1c0d', 0.25, 0.85, null);
        }
      }
    }
    // Iron saw / hammer detail
    for (let y = 6; y < 10; y++) {
      this.setTexel(tx, ty, 6, y, '#cbd5e1', 0.82, 0.28, null);
      this.setTexel(tx, ty, 9, y, '#94a3b8', 0.78, 0.30, null);
    }
  }

  private static paintFurnaceFront(tx: number, ty: number) {
    this.paintCobblestone(tx, ty);
    for (let y = 8; y < 13; y++) {
      for (let x = 4; x < 12; x++) {
        const ember = y >= 11 && x >= 6 && x <= 9;
        this.setTexel(tx, ty, x, y, ember ? '#f97316' : '#18181b', 0.15, 0.90, ember ? '#ea580c' : null);
      }
    }
  }

  private static paintChestTop(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 1; y < 15; y++) {
      for (let x = 1; x < 15; x++) {
        if (x === 1 || x === 14 || y === 1 || y === 14) {
          this.setTexel(tx, ty, x, y, '#332111', 0.74, 0.82, null);
        }
      }
    }
  }

  private static paintChestSide(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 6; y < 9; y++) {
      for (let x = 7; x < 9; x++) {
        this.setTexel(tx, ty, x, y, y === 6 ? '#f8fafc' : '#cbd5e1', 0.92, 0.20, null);
      }
    }
  }

  private static paintBookshelf(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    const bookColors = ['#9e2a2b', '#335c67', '#e09f3e', '#540b0e', '#3f7d20'];
    for (let row = 0; row < 2; row++) {
      const sy = row === 0 ? 2 : 9;
      for (let x = 2; x < 14; x++) {
        const c = bookColors[(x + row * 3) % bookColors.length];
        for (let y = sy; y < sy + 5; y++) {
          this.setTexel(tx, ty, x, y, c, 0.34, 0.75, null);
        }
      }
    }
  }

  private static paintTNTTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isCenter = Math.abs(x - 7.5) < 3 && Math.abs(y - 7.5) < 3;
        const c = isCenter ? '#4a4a4a' : x % 4 === 0 ? '#a8271c' : '#c73024';
        this.setTexel(tx, ty, x, y, c, isCenter ? 0.35 : 0.62, 0.80, null);
      }
    }
  }

  private static paintTNTSide(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBand = y >= 5 && y <= 10;
        const c = isBand ? '#f8fafc' : x % 3 === 0 ? '#b2281e' : '#cc3226';
        this.setTexel(tx, ty, x, y, c, isBand ? 0.66 : 0.52, 0.78, null);
      }
    }
    // Crisp TNT lettering in band
    const label = [
      [3, 7], [4, 7], [5, 7], [4, 8], [4, 9],
      [7, 7], [7, 8], [7, 9], [8, 8], [9, 7], [9, 8], [9, 9],
      [11, 7], [12, 7], [13, 7], [12, 8], [12, 9],
    ];
    for (const [lx, ly] of label) {
      this.setTexel(tx, ty, lx, ly, '#111827', 0.70, 0.70, null);
    }
  }

  private static paintTNTBottom(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.setTexel(tx, ty, x, y, '#b02a20', 0.50, 0.82, null);
      }
    }
  }

  private static paintObsidian(tx: number, ty: number) {
    const ob = ['#151021', '#1f1633', '#100c19', '#2b1e47', '#3b2861'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 40);
        this.setTexel(tx, ty, x, y, ob[Math.floor(n * ob.length)], 0.35 + n * 0.45, 0.28, null);
      }
    }
  }

  private static paintSnow(tx: number, ty: number) {
    const sn = ['#d6e4f2', '#cddded', '#e6eff9', '#c2d4e6'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 41);
        this.setTexel(tx, ty, x, y, sn[Math.floor(n * sn.length)], 0.42 + n * 0.22, 0.78, null);
      }
    }
  }

  private static paintIce(tx: number, ty: number) {
    const ic = ['#558cc4', '#689fd6', '#497eb5', '#82b6eb'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 42);
        const streak = x + y === 12 || x + y === 19;
        this.setTexel(tx, ty, x, y, streak ? '#b2def7' : ic[Math.floor(n * ic.length)], 0.52, 0.18, null);
      }
    }
  }

  private static paintCactusTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isEdge = x === 0 || y === 0 || x === 15 || y === 15;
        this.setTexel(tx, ty, x, y, isEdge ? '#284511' : '#3d661b', isEdge ? 0.35 : 0.60, 0.85, null);
      }
    }
  }

  private static paintCactusSide(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isThorn = x % 4 === 0 && y % 4 === 0;
        const ridge = x % 2 === 0;
        this.setTexel(tx, ty, x, y, isThorn ? '#162b06' : ridge ? '#395e18' : '#4a7522', isThorn ? 0.85 : ridge ? 0.45 : 0.62, 0.85, null);
      }
    }
  }

  private static paintClay(tx: number, ty: number) {
    const cl = ['#848a94', '#767b85', '#9096a1', '#6d727c'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 43);
        this.setTexel(tx, ty, x, y, cl[Math.floor(n * cl.length)], 0.44 + n * 0.18, 0.72, null);
      }
    }
  }

  private static paintMossy(tx: number, ty: number) {
    this.paintCobblestone(tx, ty);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 44);
        if (n > 0.64) this.setTexel(tx, ty, x, y, '#38611b', 0.65, 0.90, null);
      }
    }
  }

  private static paintTorch(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isStick = x >= 7 && x <= 8 && y >= 6 && y <= 15;
        const isHead = x >= 6 && x <= 9 && y >= 3 && y <= 5;
        if (isHead) {
          const core = x >= 7 && x <= 8 && y === 4;
          this.setTexel(tx, ty, x, y, core ? '#fef08a' : '#ff9900', 0.78, 0.6, core ? '#fef08a' : '#ff7b00');
        } else if (isStick) {
          this.setTexel(tx, ty, x, y, '#593f22', 0.55, 0.88, null);
        }
      }
    }
  }

  private static paintLava(tx: number, ty: number) {
    const lavas = ['#b82b04', '#d1430a', '#ea580c', '#f59e0b', '#961e00'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 45);
        const c = lavas[Math.floor(n * lavas.length)];
        const hot = n > 0.4;
        this.setTexel(tx, ty, x, y, c, 0.4 + n * 0.3, 0.5, hot ? c : '#7c2d12');
      }
    }
  }

  public static getTileUV(tileIndex: number) {
    const col = tileIndex % ATLAS_COLS;
    const row = Math.floor(tileIndex / ATLAS_COLS);
    const uMin = col / ATLAS_COLS;
    const uMax = (col + 1) / ATLAS_COLS;
    const vMax = 1 - row / ATLAS_ROWS;
    const vMin = 1 - (row + 1) / ATLAS_ROWS;
    return { uMin, uMax, vMin, vMax };
  }

  public static getItemIcon(itemId: ItemId): string {
    const cached = this.iconCache.get(itemId);
    if (cached) return cached;

    if (!this.atlasTexture) {
      this.getAtlasTexture();
    }

    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;

    const finish = () => {
      const url = canvas.toDataURL();
      this.iconCache.set(itemId, url);
      return url;
    };

    const itemTileMap: Record<string, number> = {
      grass: 1,
      dirt: 2,
      stone: 3,
      cobblestone: 4,
      oak_wood: 6,
      oak_log: 6,
      birch_log: 6,
      spruce_log: 6,
      jungle_log: 6,
      oak_leaves: 7,
      birch_leaves: 7,
      spruce_leaves: 7,
      jungle_leaves: 7,
      sand: 8,
      red_sand: 8,
      gravel: 9,
      water: 10,
      glass: 11,
      stained_glass_white: 11,
      bedrock: 12,
      oak_planks: 13,
      birch_planks: 13,
      spruce_planks: 13,
      jungle_planks: 13,
      acacia_planks: 13,
      dark_oak_planks: 13,
      bricks: 14,
      coal_ore: 15,
      iron_ore: 16,
      gold_ore: 17,
      diamond_ore: 18,
      crafting_table: 20,
      furnace: 21,
      chest: 23,
      bookshelf: 24,
      tnt: 26,
      obsidian: 28,
      crying_obsidian: 28,
      snow: 29,
      ice: 30,
      cactus: 32,
      clay: 33,
      mossy_cobblestone: 34,
      torch: 35,
      lava: 36,
      white_concrete: 37,
      black_concrete: 38,
      yellow_concrete: 39,
      red_concrete: 40,
      stone_bricks: 41,
      cracked_stone_bricks: 42,
      smooth_stone: 43,
      iron_block: 44,
      gold_block: 45,
      diamond_block: 46,
      emerald_block: 47,
      lapis_block: 48,
      redstone_block: 49,
      coal_block: 50,
      slime_block: 51,
      honey_block: 52,
      redstone_ore: 53,
      sea_lantern: 54,
      lantern: 54,
      soul_lantern: 54,
      glowstone: 55,
      quartz_block: 56,
      sandstone: 57,
      red_sandstone: 58,
      stained_glass_cyan: 59,
      stained_glass_red: 60,
      netherrack: 61,
      nether_bricks: 61,
      poppy: 62,
      dandelion: 63,
    };

    if (itemTileMap[itemId] !== undefined && this.canvas) {
      const tile = itemTileMap[itemId];
      const col = tile % ATLAS_COLS;
      const row = Math.floor(tile / ATLAS_COLS);
      ctx.drawImage(
        this.canvas,
        col * TILE_SIZE,
        row * TILE_SIZE,
        TILE_SIZE,
        TILE_SIZE,
        3,
        3,
        26,
        26
      );
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(3, 3, 26, 26);
      return finish();
    }

    if (itemId.includes('sword')) {
      const blade = itemId.includes('diamond')
        ? '#38bdf8'
        : itemId.includes('iron')
        ? '#e5e7eb'
        : itemId.includes('stone')
        ? '#9ca3af'
        : '#a16207';
      ctx.fillStyle = '#78350f';
      ctx.fillRect(5, 23, 4, 4);
      ctx.fillRect(9, 19, 4, 4);
      ctx.fillStyle = '#451a03';
      ctx.fillRect(7, 15, 10, 4);
      ctx.fillStyle = blade;
      ctx.fillRect(13, 13, 5, 5);
      ctx.fillRect(17, 9, 5, 5);
      ctx.fillRect(21, 5, 6, 6);
      return finish();
    }
    if (itemId.includes('pickaxe')) {
      const head = itemId.includes('diamond')
        ? '#38bdf8'
        : itemId.includes('iron')
        ? '#e5e7eb'
        : itemId.includes('stone')
        ? '#9ca3af'
        : '#a16207';
      ctx.fillStyle = '#78350f';
      for (let i = 0; i < 4; i++) ctx.fillRect(6 + i * 4, 22 - i * 4, 4, 4);
      ctx.fillStyle = head;
      ctx.fillRect(10, 4, 14, 4);
      ctx.fillRect(22, 8, 4, 10);
      ctx.fillRect(18, 8, 4, 4);
      return finish();
    }
    if (itemId.includes('axe')) {
      const head = itemId.includes('diamond')
        ? '#38bdf8'
        : itemId.includes('iron')
        ? '#e5e7eb'
        : itemId.includes('stone')
        ? '#9ca3af'
        : '#a16207';
      ctx.fillStyle = '#78350f';
      for (let i = 0; i < 4; i++) ctx.fillRect(6 + i * 4, 22 - i * 4, 4, 4);
      ctx.fillStyle = head;
      ctx.fillRect(14, 5, 10, 9);
      ctx.fillRect(18, 12, 6, 5);
      return finish();
    }
    if (itemId.includes('shovel')) {
      const head = itemId.includes('diamond')
        ? '#38bdf8'
        : itemId.includes('iron')
        ? '#e5e7eb'
        : itemId.includes('stone')
        ? '#9ca3af'
        : '#a16207';
      ctx.fillStyle = '#78350f';
      for (let i = 0; i < 3; i++) ctx.fillRect(6 + i * 4, 22 - i * 4, 4, 4);
      ctx.fillStyle = head;
      ctx.fillRect(18, 5, 8, 8);
      return finish();
    }

    if (itemId === 'bow') {
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(8, 4, 4, 8);
      ctx.fillRect(4, 12, 4, 8);
      ctx.fillRect(8, 20, 4, 8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(16, 6, 2, 20);
      return finish();
    }
    if (itemId === 'arrow') {
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(20, 4, 6, 6);
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(12, 12, 8, 8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(6, 20, 6, 6);
      return finish();
    }
    if (itemId === 'ender_pearl') {
      ctx.fillStyle = '#064e3b';
      ctx.beginPath();
      ctx.arc(16, 16, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(14, 14, 4, 0, Math.PI * 2);
      ctx.fill();
      return finish();
    }
    if (itemId === 'eye_of_ender') {
      ctx.fillStyle = '#065f46';
      ctx.beginPath();
      ctx.arc(16, 16, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a7f3d0';
      ctx.beginPath();
      ctx.arc(16, 16, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(14, 12, 4, 8);
      return finish();
    }
    if (itemId === 'golden_apple' || itemId === 'apple') {
      ctx.fillStyle = itemId === 'golden_apple' ? '#facc15' : '#ef4444';
      ctx.beginPath();
      ctx.arc(16, 18, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#78350f';
      ctx.fillRect(15, 4, 3, 6);
      ctx.fillStyle = itemId === 'golden_apple' ? '#fef08a' : '#fca5a5';
      ctx.beginPath();
      ctx.arc(13, 14, 3, 0, Math.PI * 2);
      ctx.fill();
      return finish();
    }
    if (itemId === 'bread') {
      ctx.fillStyle = '#d97706';
      ctx.fillRect(5, 11, 22, 11);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(7, 9, 18, 6);
      return finish();
    }
    if (itemId === 'cooked_beef' || itemId === 'raw_beef' || itemId === 'cooked_porkchop') {
      ctx.fillStyle = itemId === 'raw_beef' ? '#dc2626' : '#7c2d12';
      ctx.fillRect(6, 9, 20, 14);
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(8, 12, 5, 4);
      return finish();
    }
    if (itemId === 'shield') {
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(6, 5, 20, 22);
      ctx.fillStyle = '#78350f';
      ctx.fillRect(8, 7, 16, 18);
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(14, 7, 4, 18);
      return finish();
    }
    if (itemId === 'diamond') {
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.moveTo(16, 4);
      ctx.lineTo(27, 15);
      ctx.lineTo(16, 28);
      ctx.lineTo(5, 15);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#a5f3fc';
      ctx.fillRect(13, 10, 5, 6);
      return finish();
    }
    if (itemId === 'iron_ingot' || itemId === 'gold_ingot') {
      ctx.fillStyle = itemId === 'gold_ingot' ? '#facc15' : '#e5e7eb';
      ctx.fillRect(6, 11, 20, 10);
      ctx.fillStyle = itemId === 'gold_ingot' ? '#fef08a' : '#ffffff';
      ctx.fillRect(8, 12, 14, 3);
      return finish();
    }
    if (itemId === 'coal') {
      ctx.fillStyle = '#1f2937';
      ctx.beginPath();
      ctx.arc(16, 16, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4b5563';
      ctx.fillRect(11, 11, 4, 4);
      return finish();
    }
    if (itemId === 'stick') {
      ctx.fillStyle = '#78350f';
      for (let i = 0; i < 5; i++) ctx.fillRect(6 + i * 4, 22 - i * 4, 4, 4);
      return finish();
    }
    if (itemId === 'bucket' || itemId === 'water_bucket' || itemId === 'lava_bucket') {
      ctx.fillStyle = '#64748b';
      ctx.fillRect(7, 10, 18, 16);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(8, 11, 16, 13);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(10, 13, 12, 11);
      ctx.fillStyle = '#475569';
      ctx.fillRect(6, 9, 20, 3);
      ctx.fillRect(10, 5, 12, 2);
      ctx.fillRect(9, 7, 2, 3);
      ctx.fillRect(21, 7, 2, 3);
      if (itemId === 'water_bucket') {
        ctx.fillStyle = '#082c66';
        ctx.fillRect(8, 10, 16, 6);
        ctx.fillStyle = '#1450ab';
        ctx.fillRect(10, 11, 10, 3);
      } else if (itemId === 'lava_bucket') {
        ctx.fillStyle = '#c2410c';
        ctx.fillRect(8, 10, 16, 6);
        ctx.fillStyle = '#f97316';
        ctx.fillRect(10, 11, 10, 3);
      }
      return finish();
    }
    if (itemId === 'lightning_trident') {
      ctx.fillStyle = '#0f766e';
      for (let i = 0; i < 4; i++) ctx.fillRect(5 + i * 4, 23 - i * 4, 4, 4);
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(16, 6, 4, 10);
      ctx.fillRect(10, 4, 3, 10);
      ctx.fillRect(23, 6, 3, 10);
      ctx.fillRect(12, 12, 12, 3);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(17, 4, 2, 4);
      return finish();
    }
    if (itemId === 'fire_staff') {
      ctx.fillStyle = '#5c2d12';
      for (let i = 0; i < 4; i++) ctx.fillRect(6 + i * 4, 23 - i * 4, 4, 4);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(18, 5, 9, 9);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(19, 6, 7, 7);
      ctx.fillStyle = '#fde047';
      ctx.fillRect(21, 8, 3, 3);
      return finish();
    }
    if (itemId === 'grappling_hook') {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(5, 22, 5, 5);
      ctx.fillStyle = '#cbd5e1';
      for (let i = 0; i < 4; i++) ctx.fillRect(9 + i * 3, 19 - i * 3, 3, 3);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(19, 5, 8, 4);
      ctx.fillRect(23, 5, 4, 10);
      ctx.fillRect(17, 7, 3, 4);
      return finish();
    }
    if (itemId === 'totem_of_undying') {
      ctx.fillStyle = '#eab308';
      ctx.fillRect(11, 5, 10, 10);
      ctx.fillRect(6, 13, 20, 5);
      ctx.fillRect(11, 17, 10, 10);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(13, 7, 6, 6);
      ctx.fillStyle = '#10b981';
      ctx.fillRect(12, 9, 3, 3);
      ctx.fillRect(17, 9, 3, 3);
      return finish();
    }
    if (itemId === 'nether_star') {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(14, 4, 4, 24);
      ctx.fillRect(4, 14, 24, 4);
      ctx.fillRect(8, 8, 16, 16);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(12, 12, 8, 8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(14, 14, 4, 4);
      return finish();
    }

    ctx.fillStyle = itemId.includes('red')
      ? '#dc2626'
      : itemId.includes('blue')
      ? '#2563eb'
      : itemId.includes('yellow')
      ? '#eab308'
      : itemId.includes('green')
      ? '#16a34a'
      : itemId.includes('white')
      ? '#e5e7eb'
      : itemId.includes('black')
      ? '#1f2937'
      : itemId.includes('purple') || itemId.includes('amethyst') || itemId.includes('purpur')
      ? '#9333ea'
      : itemId.includes('pink')
      ? '#ec4899'
      : itemId.includes('orange') || itemId.includes('copper')
      ? '#ea580c'
      : '#10b981';
    ctx.fillRect(5, 5, 22, 22);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(5, 5, 22, 22);
    return finish();
  }
}

export function getItemIcon(itemId: ItemId): string {
  return TextureManager.getItemIcon(itemId);
}
