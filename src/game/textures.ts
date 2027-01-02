/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 32;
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

// High-fidelity procedural PBR texture generator (Albedo + Normal + Roughness + Metalness + Emissive atlases)
export class TextureManager {
  private static canvas: HTMLCanvasElement;
  private static ctx: CanvasRenderingContext2D;
  private static atlasTexture: THREE.DataTexture | null = null;
  private static normalTexture: THREE.DataTexture | null = null;
  private static roughnessTexture: THREE.DataTexture | null = null;
  private static metalnessTexture: THREE.DataTexture | null = null;
  private static emissiveTexture: THREE.DataTexture | null = null;
  private static iconCache: Map<string, string> = new Map();
  private static paintingCache: Map<string, THREE.CanvasTexture> = new Map();

  // Height, roughness (0..255), metalness (0..255), and emissive RGB buffers across the full 256x1024 atlas
  private static atlasW = ATLAS_COLS * TILE_SIZE;
  private static atlasH = ATLAS_ROWS * TILE_SIZE;
  private static heightMap: Float32Array;
  private static roughMap: Uint8Array;
  private static metalMap: Uint8Array;
  private static tileNormStrength: Float32Array;
  private static tileSmoothMask: Uint8Array;
  private static tileCutoutMask: Uint8Array;
  private static emissiveCanvas: HTMLCanvasElement;
  private static emissiveCtx: CanvasRenderingContext2D;
  private static refCount = 0;

  public static retain(): void {
    this.refCount++;
  }

  public static release(): void {
    if (this.refCount > 0) this.refCount--;
    if (this.refCount === 0) {
      this.disposeSharedTextures();
    }
  }

  public static disposeSharedTextures(): void {
    if (this.atlasTexture) {
      this.atlasTexture.dispose();
      this.atlasTexture = null;
    }
    if (this.normalTexture) {
      this.normalTexture.dispose();
      this.normalTexture = null;
    }
    if (this.roughnessTexture) {
      this.roughnessTexture.dispose();
      this.roughnessTexture = null;
    }
    if (this.metalnessTexture) {
      this.metalnessTexture.dispose();
      this.metalnessTexture = null;
    }
    if (this.emissiveTexture) {
      this.emissiveTexture.dispose();
      this.emissiveTexture = null;
    }
    if (this.paintingCache.size > 0) {
      this.paintingCache.forEach((tex) => tex.dispose());
      this.paintingCache.clear();
    }
  }

  private static configureTileMetadata() {
    this.tileNormStrength = new Float32Array(ATLAS_COLS * ATLAS_ROWS);
    this.tileNormStrength.fill(2.0);
    this.tileSmoothMask = new Uint8Array(ATLAS_COLS * ATLAS_ROWS);
    this.tileCutoutMask = new Uint8Array(ATLAS_COLS * ATLAS_ROWS);

    const setTile = (tx: number, ty: number, strength: number, smooth: boolean = false, cutout: boolean = false) => {
      const idx = ty * ATLAS_COLS + tx;
      this.tileNormStrength[idx] = strength;
      this.tileSmoothMask[idx] = smooth ? 1 : 0;
      this.tileCutoutMask[idx] = cutout ? 1 : 0;
    };

    // Terrain & foliage
    setTile(0, 0, 1.55); // grass top
    setTile(1, 0, 1.75); // grass side
    setTile(2, 0, 1.60); // dirt
    setTile(3, 0, 2.35); // stone
    setTile(4, 0, 3.05); // cobblestone
    setTile(5, 0, 2.25); // oak log top
    setTile(6, 0, 2.75); // oak log side
    setTile(7, 0, 1.25, false, true); // oak leaves (cutout alpha preservation)

    // Row 1
    setTile(0, 1, 1.20); // sand
    setTile(1, 1, 2.20); // gravel
    setTile(2, 1, 0.45, true); // water
    setTile(3, 1, 0.55, true); // glass
    setTile(4, 1, 3.15); // bedrock
    setTile(5, 1, 2.30); // oak planks
    setTile(6, 1, 2.95); // bricks
    setTile(7, 1, 2.55); // coal ore

    // Row 2
    setTile(0, 2, 2.60); // iron ore
    setTile(1, 2, 2.60); // gold ore
    setTile(2, 2, 2.55); // diamond ore
    setTile(3, 2, 2.20); // crafting top
    setTile(4, 2, 2.25); // crafting side
    setTile(5, 2, 2.85); // furnace front
    setTile(6, 2, 2.20); // chest top
    setTile(7, 2, 2.25); // chest side

    // Row 3
    setTile(0, 3, 2.35); // bookshelf
    setTile(1, 3, 1.90); // tnt top
    setTile(2, 3, 1.95); // tnt side
    setTile(3, 3, 1.85); // tnt bottom
    setTile(4, 3, 2.15, true); // obsidian (volcanic glass)
    setTile(5, 3, 1.05, true); // snow
    setTile(6, 3, 0.65, true); // ice
    setTile(7, 3, 1.65); // cactus top

    // Row 4
    setTile(0, 4, 2.10); // cactus side
    setTile(1, 4, 1.15); // clay
    setTile(2, 4, 2.95); // mossy cobble
    setTile(3, 4, 1.00, false, true); // torch
    setTile(4, 4, 1.45, true); // lava
    setTile(5, 4, 1.45); // white wool
    setTile(6, 4, 1.45); // black wool
    setTile(7, 4, 1.45); // yellow wool

    // Row 5
    setTile(0, 5, 1.45); // red wool
    setTile(1, 5, 2.90); // stone bricks
    setTile(2, 5, 3.05); // cracked stone bricks
    setTile(3, 5, 1.60, true); // smooth stone / iron-gray
    setTile(4, 5, 1.45, true); // iron block
    setTile(5, 5, 1.45, true); // gold block
    setTile(6, 5, 1.35, true); // diamond block
    setTile(7, 5, 1.35, true); // emerald block

    // Row 6
    setTile(0, 6, 1.65); // lapis block
    setTile(1, 6, 1.75); // redstone block
    setTile(2, 6, 1.60); // coal block
    setTile(3, 6, 0.60, true); // slime block
    setTile(4, 6, 0.65, true); // honey block
    setTile(5, 6, 2.55); // ruby ore
    setTile(6, 6, 1.40, true); // sea lantern
    setTile(7, 6, 2.35); // glowstone

    // Row 7
    setTile(0, 7, 1.30, true); // quartz block
    setTile(1, 7, 2.15); // sandstone
    setTile(2, 7, 2.15); // red sandstone
    setTile(3, 7, 0.55, true); // cyan stained glass
    setTile(4, 7, 0.55, true); // red stained glass
    setTile(5, 7, 2.40); // netherrack
    setTile(6, 7, 1.15, false, true); // poppy
    setTile(7, 7, 1.15, false, true); // dandelion

    // Farmland & crops (rows 8..10)
    setTile(0, 8, 2.35); // farmland dry
    setTile(1, 8, 2.25); // farmland wet
    setTile(2, 8, 1.75); // farmland side
    for (let s = 0; s < 5; s++) setTile(3 + s, 8, 1.10, false, true);
    for (let s = 0; s < 8; s++) setTile(s, 9, 1.10, false, true);
    for (let s = 0; s < 3; s++) setTile(s, 10, 1.10, false, true);

    // Colored planks (row 10: 3..7, row 11: 0..1)
    for (let tx = 3; tx <= 7; tx++) setTile(tx, 10, 2.30);
    setTile(0, 11, 2.30);
    setTile(1, 11, 2.30);

    // Colored log tops & sides
    for (let tx = 2; tx <= 7; tx++) setTile(tx, 11, 2.25);
    setTile(0, 12, 2.25);
    for (let tx = 1; tx <= 7; tx++) setTile(tx, 12, 2.75);

    // Row 13: architecture, roofs & metal
    setTile(0, 13, 2.05, true); // quartz pillar
    setTile(1, 13, 2.40); // stone pillar
    setTile(2, 13, 2.45); // wooden beam
    setTile(3, 13, 2.85); // terracotta roof
    setTile(4, 13, 2.75); // slate roof
    setTile(5, 13, 1.35, true); // polished andesite
    setTile(6, 13, 1.25, true); // checkered tile
    setTile(7, 13, 1.85, true, true); // iron chain

    // Row 14: fabric
    for (let tx = 0; tx < 8; tx++) setTile(tx, 14, 1.35);

    // Row 15: plants, pot, white glass, doors
    setTile(0, 15, 1.15, false, true); // blue orchid
    setTile(1, 15, 1.15, false, true); // fern
    setTile(2, 15, 1.15, false, true); // lavender
    setTile(3, 15, 1.15, false, true); // sapling
    setTile(4, 15, 1.75); // flower pot
    setTile(5, 15, 0.55, true); // stained glass white
    setTile(6, 15, 2.30); // oak door
    setTile(7, 15, 2.30); // spruce door

    // Row 16: doors
    for (let tx = 0; tx <= 5; tx++) setTile(tx, 16, 2.30);
    setTile(6, 16, 1.85, true); // iron door
  }

  private static srgbToLinear(c: number): number {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  private static linearToSrgb(v: number): number {
    const c = Math.max(0, Math.min(1, v));
    return clampByte((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
  }

  // Builds a WebGL-complete DataTexture whose mipmap pyramid averages strictly inside each tile (zero cross-tile bleed!)
  private static buildDataTextureWithTileMipmaps(
    srcRGBA: Uint8ClampedArray | Uint8Array,
    w: number,
    h: number,
    mode: 'albedo' | 'normal' | 'linear' | 'emissive'
  ): THREE.DataTexture {
    const level0 = new Uint8Array(w * h * 4);
    // Flip vertically once on CPU so flipY=false works identically across all WebGL2 drivers & mip levels
    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w * 4;
      const dstRow = y * w * 4;
      level0.set(srcRGBA.subarray(srcRow, srcRow + w * 4), dstRow);
    }

    const mipmaps: { data: Uint8Array; width: number; height: number }[] = [
      { data: level0, width: w, height: h },
    ];

    let curW = w;
    let curH = h;
    let curData = level0;
    let tileSize = TILE_SIZE;

    while (curW > 1 || curH > 1) {
      const nextW = Math.max(1, curW >> 1);
      const nextH = Math.max(1, curH >> 1);
      const nextTile = Math.max(1, tileSize >> 1);
      const nextData = new Uint8Array(nextW * nextH * 4);

      for (let dy = 0; dy < nextH; dy++) {
        // Flip tile row index consistently with flipped level 0
        const flippedTileY = tileSize > 1 ? Math.floor((nextH - 1 - dy) / nextTile) : 0;
        const sy0 = dy * 2;
        const sy1 = Math.min(curH - 1, sy0 + 1);
        for (let dx = 0; dx < nextW; dx++) {
          const tileX = tileSize > 1 ? Math.floor(dx / nextTile) : 0;
          const isCutout =
            tileSize > 1 &&
            flippedTileY >= 0 &&
            flippedTileY < ATLAS_ROWS &&
            tileX >= 0 &&
            tileX < ATLAS_COLS &&
            this.tileCutoutMask[flippedTileY * ATLAS_COLS + tileX] === 1;

          const sx0 = dx * 2;
          const sx1 = Math.min(curW - 1, sx0 + 1);
          const i00 = (sy0 * curW + sx0) * 4;
          const i10 = (sy0 * curW + sx1) * 4;
          const i01 = (sy1 * curW + sx0) * 4;
          const i11 = (sy1 * curW + sx1) * 4;
          const outIdx = (dy * nextW + dx) * 4;

          if (mode === 'albedo') {
            const a0 = curData[i00 + 3];
            const a1 = curData[i10 + 3];
            const a2 = curData[i01 + 3];
            const a3 = curData[i11 + 3];
            const aSum = a0 + a1 + a2 + a3;
            if (aSum === 0) {
              nextData[outIdx] = 0;
              nextData[outIdx + 1] = 0;
              nextData[outIdx + 2] = 0;
              nextData[outIdx + 3] = 0;
            } else {
              // Alpha-weighted linear-light average prevents dark fringes on cutouts & preserves foliage brightness
              const lr =
                (this.srgbToLinear(curData[i00]) * a0 +
                  this.srgbToLinear(curData[i10]) * a1 +
                  this.srgbToLinear(curData[i01]) * a2 +
                  this.srgbToLinear(curData[i11]) * a3) /
                aSum;
              const lg =
                (this.srgbToLinear(curData[i00 + 1]) * a0 +
                  this.srgbToLinear(curData[i10 + 1]) * a1 +
                  this.srgbToLinear(curData[i01 + 1]) * a2 +
                  this.srgbToLinear(curData[i11 + 1]) * a3) /
                aSum;
              const lb =
                (this.srgbToLinear(curData[i00 + 2]) * a0 +
                  this.srgbToLinear(curData[i10 + 2]) * a1 +
                  this.srgbToLinear(curData[i01 + 2]) * a2 +
                  this.srgbToLinear(curData[i11 + 2]) * a3) /
                aSum;
              const avgA = aSum * 0.25;
              // Preserve alphaTest coverage on distant oak leaves/flowers/crops so they don't vanish
              const outA = isCutout && avgA >= 68 ? Math.max(avgA, 158) : avgA;
              nextData[outIdx] = this.linearToSrgb(lr);
              nextData[outIdx + 1] = this.linearToSrgb(lg);
              nextData[outIdx + 2] = this.linearToSrgb(lb);
              nextData[outIdx + 3] = clampByte(outA);
            }
          } else if (mode === 'normal') {
            let nx =
              (curData[i00] + curData[i10] + curData[i01] + curData[i11]) * 0.25 / 127.5 - 1.0;
            let ny =
              (curData[i00 + 1] + curData[i10 + 1] + curData[i01 + 1] + curData[i11 + 1]) * 0.25 / 127.5 - 1.0;
            let nz =
              (curData[i00 + 2] + curData[i10 + 2] + curData[i01 + 2] + curData[i11 + 2]) * 0.25 / 127.5 - 1.0;
            const len = Math.hypot(nx, ny, nz) || 1.0;
            nx /= len;
            ny /= len;
            nz /= len;
            nextData[outIdx] = clampByte((nx * 0.5 + 0.5) * 255);
            nextData[outIdx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
            nextData[outIdx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
            nextData[outIdx + 3] = 255;
          } else if (mode === 'emissive') {
            const lr =
              (this.srgbToLinear(curData[i00]) +
                this.srgbToLinear(curData[i10]) +
                this.srgbToLinear(curData[i01]) +
                this.srgbToLinear(curData[i11])) * 0.25;
            const lg =
              (this.srgbToLinear(curData[i00 + 1]) +
                this.srgbToLinear(curData[i10 + 1]) +
                this.srgbToLinear(curData[i01 + 1]) +
                this.srgbToLinear(curData[i11 + 1])) * 0.25;
            const lb =
              (this.srgbToLinear(curData[i00 + 2]) +
                this.srgbToLinear(curData[i10 + 2]) +
                this.srgbToLinear(curData[i01 + 2]) +
                this.srgbToLinear(curData[i11 + 2])) * 0.25;
            nextData[outIdx] = this.linearToSrgb(lr);
            nextData[outIdx + 1] = this.linearToSrgb(lg);
            nextData[outIdx + 2] = this.linearToSrgb(lb);
            nextData[outIdx + 3] = 255;
          } else {
            nextData[outIdx] = (curData[i00] + curData[i10] + curData[i01] + curData[i11]) >> 2;
            nextData[outIdx + 1] = (curData[i00 + 1] + curData[i10 + 1] + curData[i01 + 1] + curData[i11 + 1]) >> 2;
            nextData[outIdx + 2] = (curData[i00 + 2] + curData[i10 + 2] + curData[i01 + 2] + curData[i11 + 2]) >> 2;
            nextData[outIdx + 3] = 255;
          }
        }
      }

      mipmaps.push({ data: nextData, width: nextW, height: nextH });
      curW = nextW;
      curH = nextH;
      curData = nextData;
      tileSize = nextTile;
    }

    const tex = new THREE.DataTexture(level0, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.mipmaps = mipmaps;
    tex.flipY = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    // Crisp voxel pixel-art magnification + smooth anti-shimmering mipmap transitions at distance (activates anisotropy!)
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestMipmapLinearFilter;
    tex.generateMipmaps = false;
    if (mode === 'albedo' || mode === 'emissive') {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  }

  public static getAtlasTexture(): THREE.DataTexture {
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
    this.metalMap = new Uint8Array(this.atlasW * this.atlasH);
    this.metalMap.fill(0); // non-metallic dielectric default

    this.configureTileMetadata();
    this.generateAllTiles();
    this.buildDerivedPBRTextures();

    const albedoImg = this.ctx.getImageData(0, 0, this.atlasW, this.atlasH);
    this.atlasTexture = this.buildDataTextureWithTileMipmaps(
      albedoImg.data,
      this.atlasW,
      this.atlasH,
      'albedo'
    );
    return this.atlasTexture;
  }

  public static getNormalTexture(): THREE.DataTexture {
    if (!this.normalTexture) this.getAtlasTexture();
    return this.normalTexture!;
  }

  public static getRoughnessTexture(): THREE.DataTexture {
    if (!this.roughnessTexture) this.getAtlasTexture();
    return this.roughnessTexture!;
  }

  public static getMetalnessTexture(): THREE.DataTexture {
    if (!this.metalnessTexture) this.getAtlasTexture();
    return this.metalnessTexture!;
  }

  public static getEmissiveTexture(): THREE.DataTexture {
    if (!this.emissiveTexture) this.getAtlasTexture();
    return this.emissiveTexture!;
  }

  private static buildDerivedPBRTextures() {
    const w = this.atlasW;
    const h = this.atlasH;

    // 1. Tangent-space Normal Map via within-tile Sobel filter with per-tile material relief strength (zero seam bleed)
    const normData = new Uint8Array(w * h * 4);
    for (let ty = 0; ty < ATLAS_ROWS; ty++) {
      const y0 = ty * TILE_SIZE;
      for (let tx = 0; tx < ATLAS_COLS; tx++) {
        const x0 = tx * TILE_SIZE;
        const strength = this.tileNormStrength[ty * ATLAS_COLS + tx] || 2.0;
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
            normData[idx] = clampByte((dx * invLen * 0.5 + 0.5) * 255);
            normData[idx + 1] = clampByte((dy * invLen * 0.5 + 0.5) * 255);
            normData[idx + 2] = clampByte((dz * invLen * 0.5 + 0.5) * 255);
            normData[idx + 3] = 255;
          }
        }
      }
    }
    this.normalTexture = this.buildDataTextureWithTileMipmaps(normData, w, h, 'normal');

    // 2. Roughness Map (linear NoColorSpace)
    const roughData = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const r = this.roughMap[i];
      const o = i * 4;
      roughData[o] = r;
      roughData[o + 1] = r;
      roughData[o + 2] = r;
      roughData[o + 3] = 255;
    }
    this.roughnessTexture = this.buildDataTextureWithTileMipmaps(roughData, w, h, 'linear');

    // 3. Metalness Map (linear NoColorSpace — 0 for all natural blocks, physical metalness only on true metals)
    const metalData = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const m = this.metalMap[i];
      const o = i * 4;
      metalData[o] = m;
      metalData[o + 1] = m;
      metalData[o + 2] = m;
      metalData[o + 3] = 255;
    }
    this.metalnessTexture = this.buildDataTextureWithTileMipmaps(metalData, w, h, 'linear');

    // 4. Emissive Map (SRGBColorSpace)
    const emImg = this.emissiveCtx.getImageData(0, 0, w, h);
    this.emissiveTexture = this.buildDataTextureWithTileMipmaps(emImg.data, w, h, 'emissive');
  }

  // Draws a 16x16 logical texel (2x2 native px) with height, roughness, optional glow & optional metalness
  private static setTexel(
    tx: number,
    ty: number,
    gx: number,
    gy: number,
    color: string,
    height: number = 0.5,
    roughness: number = 0.88,
    emissiveColor: string | null = null,
    metalness: number = 0.0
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
    const mByte = clampByte(metalness * 255);
    const isSmooth = this.tileSmoothMask[ty * ATLAS_COLS + tx] === 1;
    const microAmp = isSmooth ? 0.0 : 0.045;
    for (let dy = 0; dy < scale; dy++) {
      const rowOff = (sy + dy) * this.atlasW + sx;
      for (let dx = 0; dx < scale; dx++) {
        // Suppress random micro-relief on smooth/glass/ice/metal tiles so they never look artificially bumpy
        const micro = microAmp > 0 ? (hash2(tx, ty, sx + dx, sy + dy, 91) - 0.5) * microAmp : 0;
        this.heightMap[rowOff + dx] = Math.max(0, Math.min(1, height + micro));
        this.roughMap[rowOff + dx] = rByte;
        this.metalMap[rowOff + dx] = mByte;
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
    emissiveColor: string | null = null,
    metalness: number = 0.0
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
    this.metalMap[idx] = clampByte(metalness * 255);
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
    this.paintOre(7, 1, '#1e2024', '#0f1012', null, 0.72, 0.0);

    // Row 2
    this.paintOre(0, 2, '#dfb597', '#b58465', null, 0.38, 0.42);
    this.paintOre(1, 2, '#fde047', '#ca8a04', '#b8860b', 0.22, 0.70);
    this.paintOre(2, 2, '#4ef5df', '#14b8a6', '#2dd4bf', 0.16, 0.12);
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
    this.paintSmoothBlock(3, 5, '#a1a4a8', '#c2c5ca', '#797d82', 0.42, null, 0.0);
    this.paintSmoothBlock(4, 5, '#dce0e6', '#f8fafc', '#8f9fb2', 0.24, null, 0.86);
    this.paintSmoothBlock(5, 5, '#f4c630', '#fef08a', '#a15c0b', 0.18, null, 0.94);
    this.paintSmoothBlock(6, 5, '#4ee7dc', '#b6fafc', '#0d9488', 0.14, null, 0.16);
    this.paintSmoothBlock(7, 5, '#2ed866', '#9af5b7', '#15803d', 0.16, null, 0.14);

    // Row 6
    this.paintSmoothBlock(0, 6, '#1e429f', '#3b82f6', '#172554', 0.36, null, 0.0);
    this.paintSmoothBlock(1, 6, '#b91c1c', '#ef4444', '#6d1616', 0.34, '#991b1b', 0.0);
    this.paintSolidNoise(2, 6, ['#141414', '#1d1d1d', '#0d0d0d'], 0.88);
    this.paintTranslucentGel(3, 6, '#74c257', '92,196,68', '#a3e635', 0.18);
    this.paintTranslucentGel(4, 6, '#f59e0b', '245,158,11', '#fde68a', 0.20);
    this.paintOre(5, 6, '#f43f5e', '#9f1239', '#be123c', 0.22, 0.08);
    this.paintSeaLantern(6, 6);
    this.paintGlowstone(7, 6);

    // Row 7
    this.paintSmoothBlock(0, 7, '#ede7df', '#faf8f5', '#c8beb2', 0.36, null, 0.0);
    this.paintSandstone(1, 7, ['#e3d5a3', '#d4c48d', '#efe5bd']);
    this.paintSandstone(2, 7, ['#bc6429', '#a65018', '#ce7538']);
    this.paintStainedGlass(3, 7, '#38bdf8');
    this.paintStainedGlass(4, 7, '#ef4444');
    this.paintNetherrack(5, 7);
    this.paintFlower(6, 7, '#ef4444');
    this.paintFlower(7, 7, '#facc15');

    // Row 8 (Farmland & Wheat stages 0..4)
    this.paintFarmlandTop(0, 8, false);
    this.paintFarmlandTop(1, 8, true);
    this.paintFarmlandWetSide(2, 8);
    for (let s = 0; s < 5; s++) {
      this.paintWheatStage(3 + s, 8, s);
    }

    // Row 9 (Wheat stages 5..7, Carrots 0..3, Potatoes 0)
    this.paintWheatStage(0, 9, 5);
    this.paintWheatStage(1, 9, 6);
    this.paintWheatStage(2, 9, 7);
    for (let s = 0; s < 4; s++) {
      this.paintCarrotStage(3 + s, 9, s);
    }
    this.paintPotatoStage(7, 9, 0);

    // Row 10 (Potatoes 1..3 + Wood Planks 83..87)
    this.paintPotatoStage(0, 10, 1);
    this.paintPotatoStage(1, 10, 2);
    this.paintPotatoStage(2, 10, 3);
    this.paintColoredPlanks(3, 10, ['#5e4023', '#6b4929', '#4d331b', '#75512e'], '#352210'); // 83 spruce
    this.paintColoredPlanks(4, 10, ['#cbb584', '#d8c393', '#baa270', '#e1cd9f'], '#8d764d'); // 84 birch
    this.paintColoredPlanks(5, 10, ['#9f6c4a', '#ad7956', '#8d5d3d', '#b88561'], '#5c3a23'); // 85 jungle
    this.paintColoredPlanks(6, 10, ['#a85932', '#b8653b', '#934c29', '#c47147'], '#612f17'); // 86 acacia
    this.paintColoredPlanks(7, 10, ['#3d2817', '#49311d', '#311f11', '#543922'], '#1e1209'); // 87 dark oak

    // Row 11 (88..95)
    this.paintColoredPlanks(0, 11, ['#723131', '#823939', '#5f2626', '#904242'], '#3e1616'); // 88 mangrove
    this.paintColoredPlanks(1, 11, ['#d89da6', '#e3aeb6', '#c58993', '#ecc0c7'], '#995c66'); // 89 cherry
    this.paintColoredLogTop(2, 11, '#2b1c10', '#5e4023'); // 90 spruce log top
    this.paintColoredLogTop(3, 11, '#d8d5cc', '#cbb584'); // 91 birch log top
    this.paintColoredLogTop(4, 11, '#544028', '#9f6c4a'); // 92 jungle log top
    this.paintColoredLogTop(5, 11, '#5b564f', '#a85932'); // 93 acacia log top
    this.paintColoredLogTop(6, 11, '#23170d', '#3d2817'); // 94 dark oak log top
    this.paintColoredLogTop(7, 11, '#4f2c27', '#723131'); // 95 mangrove log top

    // Row 12 (96..103)
    this.paintColoredLogTop(0, 12, '#472830', '#d89da6'); // 96 cherry log top
    this.paintColoredLogSide(1, 12, ['#2c1c0f', '#382414', '#442d1a', '#1e1209']); // 97 spruce
    this.paintBirchLogSide(2, 12); // 98 birch
    this.paintColoredLogSide(3, 12, ['#4b3c21', '#5a4929', '#3d3018', '#685531']); // 99 jungle
    this.paintColoredLogSide(4, 12, ['#5b564f', '#6b655e', '#4c4741', '#787169']); // 100 acacia
    this.paintColoredLogSide(5, 12, ['#26190f', '#312114', '#1d120a', '#3b2819']); // 101 dark oak
    this.paintColoredLogSide(6, 12, ['#4a2824', '#59322d', '#3a1d1a', '#683d37']); // 102 mangrove
    this.paintColoredLogSide(7, 12, ['#3d232b', '#4e2e38', '#2f1a21', '#d18a98']); // 103 cherry

    // Row 13 (104..111: Architecture, Roofs & Metal)
    this.paintFlutedPillar(0, 13, '#ede7df', '#d7cfc4', '#ffffff'); // 104 quartz pillar
    this.paintFlutedPillar(1, 13, '#888d94', '#686c73', '#a6abb3'); // 105 stone pillar
    this.paintWoodenBeam(2, 13); // 106 wooden beam
    this.paintRoofTiles(3, 13, '#b84a27', '#96381a', '#cf5c36'); // 107 terracotta roof
    this.paintRoofTiles(4, 13, '#334155', '#1e293b', '#475569'); // 108 slate roof
    this.paintSmoothBlock(5, 13, '#868b92', '#a3a8b0', '#63676e', 0.42); // 109 polished andesite
    this.paintCheckeredTile(6, 13); // 110 checkered tile
    this.paintChainTile(7, 13); // 111 chain / iron grille

    // Row 14 (112..119: Fabric / Carpet / Bed Swatches)
    this.paintFabric(0, 14, ['#c82d2d', '#b42323', '#da3b3b']); // 112 red
    this.paintFabric(1, 14, ['#f1f5f9', '#e2e8f0', '#ffffff']); // 113 white
    this.paintFabric(2, 14, ['#2563eb', '#1d4ed8', '#3b82f6']); // 114 blue
    this.paintFabric(3, 14, ['#228b3b', '#19732e', '#2ea34a']); // 115 green
    this.paintFabric(4, 14, ['#eab308', '#ca8a04', '#facc15']); // 116 yellow
    this.paintFabric(5, 14, ['#8b35d6', '#7424ba', '#a24ce9']); // 117 purple
    this.paintFabric(6, 14, ['#20242c', '#15181e', '#2c313b']); // 118 black
    this.paintFabric(7, 14, ['#0ea5b7', '#088898', '#22bed1']); // 119 cyan

    // Row 15 (120..127: Plants, Terracotta Pot, White Glass, Doors)
    this.paintFlower(0, 15, '#38bdf8'); // 120 blue orchid
    this.paintFernTile(1, 15); // 121 fern
    this.paintLavenderTile(2, 15); // 122 lavender
    this.paintSaplingTile(3, 15); // 123 oak sapling
    this.paintSolidNoise(4, 15, ['#9b5239', '#8a462f', '#ac5e43'], 0.85); // 124 flower pot clay
    this.paintStainedGlass(5, 15, '#f8fafc'); // 125 stained glass white
    this.paintDoorPanelTile(6, 15, '#8e6739', '#583d1d', false); // 126 oak door
    this.paintDoorPanelTile(7, 15, '#5e4023', '#3f2814', false); // 127 spruce door

    // Row 16 (128..134: Door / Trapdoor variants)
    this.paintDoorPanelTile(0, 16, '#cbb584', '#9c8353', false); // 128 birch
    this.paintDoorPanelTile(1, 16, '#9f6c4a', '#6b442b', false); // 129 jungle
    this.paintDoorPanelTile(2, 16, '#a85932', '#70371c', false); // 130 acacia
    this.paintDoorPanelTile(3, 16, '#3d2817', '#26170b', false); // 131 dark oak
    this.paintDoorPanelTile(4, 16, '#723131', '#4b1c1c', false); // 132 mangrove
    this.paintDoorPanelTile(5, 16, '#d89da6', '#a66570', false); // 133 cherry
    this.paintDoorPanelTile(6, 16, '#cbd5e1', '#64748b', true);  // 134 iron door
  }

  private static paintColoredPlanks(tx: number, ty: number, woods: string[], seam: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder =
          y % 4 === 0 ||
          ((y < 4 || (y >= 8 && y < 12)) && x === 7) ||
          (((y >= 4 && y < 8) || y >= 12) && x === 11);
        const isTopBevel = y % 4 === 1 && !isBorder;
        const isNail =
          (y % 4 === 2 && ((y < 4 || (y >= 8 && y < 12)) ? x === 6 || x === 8 : x === 10 || x === 12));
        const n = hash2(tx, ty, x, y, 134);
        const grain = Math.sin(x * 0.55 + Math.floor(y / 4) * 2.1 + n * 0.5);
        const idx = grain > 0.35 ? Math.min(woods.length - 1, 3) : grain < -0.35 ? Math.min(woods.length - 1, 2) : Math.floor(n * 2);
        const c = isBorder ? seam : isNail ? seam : woods[idx];
        const h = isBorder ? 0.18 : isNail ? 0.38 : isTopBevel ? 0.72 : 0.56 + (grain * 0.08) + n * 0.06;
        this.setTexel(tx, ty, x, y, c, h, isBorder ? 0.94 : 0.80 + n * 0.08, null, isNail ? 0.35 : 0.0);
      }
    }
  }

  private static paintColoredLogTop(tx: number, ty: number, bark: string, core: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dist = Math.hypot(x - 7.5, y - 7.5);
        const n = hash2(tx, ty, x, y, 131);
        let c = core;
        let h = 0.54 + n * 0.08;
        let r = 0.82;
        if (dist > 6.6) {
          c = bark;
          h = 0.76 + n * 0.08;
          r = 0.92;
        } else if ((dist > 4.2 && dist < 5.3) || (dist > 1.8 && dist < 2.8)) {
          c = bark;
          h = 0.40;
          r = 0.87;
        }
        this.setTexel(tx, ty, x, y, c, h, r, null);
      }
    }
  }

  private static paintColoredLogSide(tx: number, ty: number, barks: string[]) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 128);
        const fiber = Math.sin(x * 1.3 + Math.cos(y * 0.4) * 0.7);
        const groove = x % 3 === 0 || (x + y) % 11 === 0 || fiber < -0.78;
        const ridge = !groove && fiber > 0.45;
        const c = groove ? barks[barks.length - 1] : ridge ? barks[Math.min(barks.length - 2, 2)] : barks[Math.floor(n * Math.max(1, barks.length - 1))];
        this.setTexel(tx, ty, x, y, c, groove ? 0.18 : ridge ? 0.78 : 0.58 + n * 0.12, groove ? 0.96 : 0.89, null);
      }
    }
  }

  private static paintBirchLogSide(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 129);
        const streak = (y === 3 && x >= 2 && x <= 7) || (y === 8 && x >= 9 && x <= 14) || (y === 13 && x >= 4 && x <= 10);
        const c = streak ? '#2a2926' : n > 0.6 ? '#ecebe4' : n < 0.25 ? '#cfcdc4' : '#e0ded5';
        this.setTexel(tx, ty, x, y, c, streak ? 0.30 : 0.62 + n * 0.12, 0.85, null);
      }
    }
  }

  private static paintFlutedPillar(tx: number, ty: number, base: string, groove: string, highlight: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const cap = y === 0 || y === 1 || y === 14 || y === 15;
        const flute = !cap && x % 4 === 0;
        const hi = !cap && x % 4 === 2;
        const col = cap ? highlight : flute ? groove : hi ? highlight : base;
        this.setTexel(tx, ty, x, y, col, flute ? 0.25 : cap ? 0.8 : 0.65, 0.42, null);
      }
    }
  }

  private static paintWoodenBeam(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const ironBand = y === 3 || y === 12;
        const rivet = ironBand && (x === 2 || x === 13);
        const n = hash2(tx, ty, x, y, 140);
        const col = rivet ? '#94a3b8' : ironBand ? '#475569' : x % 4 === 0 ? '#493017' : n > 0.5 ? '#6b4724' : '#593a1c';
        this.setTexel(
          tx, ty, x, y, col,
          rivet ? 0.94 : ironBand ? 0.84 : x % 4 === 0 ? 0.40 : 0.62,
          ironBand ? 0.30 : 0.86,
          null,
          ironBand ? 0.78 : 0.0
        );
      }
    }
  }

  private static paintRoofTiles(tx: number, ty: number, base: string, shadow: string, hi: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const rowEdge = y % 4 === 0;
        const colEdge = ((Math.floor(y / 4) % 2 === 0 ? x : x + 2) % 4) === 0;
        const lipHi = y % 4 === 1 && !colEdge;
        const n = hash2(tx, ty, x, y, 142);
        const c = rowEdge ? shadow : colEdge ? shadow : lipHi ? hi : base;
        this.setTexel(tx, ty, x, y, c, rowEdge ? 0.16 : colEdge ? 0.34 : lipHi ? 0.82 : 0.62 + n * 0.08, rowEdge ? 0.90 : 0.70 + n * 0.08, null);
      }
    }
  }

  private static paintCheckeredTile(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dark = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
        const seam = x === 0 || x === 8 || y === 0 || y === 8;
        const col = seam ? '#64748b' : dark ? '#1e293b' : '#f1f5f9';
        this.setTexel(tx, ty, x, y, col, seam ? 0.24 : 0.68, seam ? 0.82 : 0.22, null);
      }
    }
  }

  private static paintChainTile(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isLink = (x >= 6 && x <= 9 && y % 4 !== 0) || (x === 7 || x === 8);
        if (isLink) {
          this.setTexel(tx, ty, x, y, x === 7 ? '#8b99ab' : '#3d4a5c', x === 7 ? 0.86 : 0.66, 0.26, null, 0.88);
        }
      }
    }
  }

  private static paintFabric(tx: number, ty: number, pal: string[]) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const weave = (x + y) % 2 === 0;
        const n = hash2(tx, ty, x, y, 150);
        const col = weave ? pal[0] : pal[n > 0.5 ? 1 : 2];
        this.setTexel(tx, ty, x, y, col, weave ? 0.56 : 0.48, 0.94, null);
      }
    }
  }

  private static paintFernTile(tx: number, ty: number) {
    for (let y = 2; y < 16; y++) {
      for (let x = 2; x < 14; x++) {
        const frond = Math.abs(x - 7.5) <= (16 - y) * 0.55 && ((x + y) % 2 === 0 || x === 7 || x === 8);
        if (frond) {
          this.setTexel(tx, ty, x, y, y < 7 ? '#4ade80' : '#15803d', 0.62, 0.85, null);
        }
      }
    }
  }

  private static paintLavenderTile(tx: number, ty: number) {
    for (let y = 2; y < 16; y++) {
      for (let x = 4; x < 12; x++) {
        const isStem = (x === 6 || x === 9) && y >= 7;
        const isBloom = y >= 2 && y <= 8 && (x === 5 || x === 6 || x === 9 || x === 10) && (x + y) % 2 === 0;
        if (isBloom) this.setTexel(tx, ty, x, y, y < 5 ? '#c084fc' : '#9333ea', 0.72, 0.75, null);
        else if (isStem) this.setTexel(tx, ty, x, y, '#3f7a24', 0.54, 0.86, null);
      }
    }
  }

  private static paintSaplingTile(tx: number, ty: number) {
    for (let y = 2; y < 16; y++) {
      for (let x = 3; x < 13; x++) {
        const isTrunk = (x === 7 || x === 8) && y >= 9;
        const isCrown = y >= 2 && y <= 9 && Math.hypot(x - 7.5, y - 5.5) <= 4.2 && (x + y * 2) % 3 !== 0;
        if (isCrown) this.setTexel(tx, ty, x, y, y < 5 ? '#4ade80' : '#228b22', 0.66, 0.86, null);
        else if (isTrunk) this.setTexel(tx, ty, x, y, '#6b4724', 0.55, 0.9, null);
      }
    }
  }

  private static paintDoorPanelTile(tx: number, ty: number, primary: string, trim: string, isMetal: boolean) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame = x <= 1 || x >= 14 || y <= 1 || y >= 14 || y === 7 || y === 8;
        const rivet = isMetal && ((x === 1 && (y === 2 || y === 13)) || (x === 14 && (y === 2 || y === 13)));
        const windowCut = !isMetal && x >= 4 && x <= 11 && y >= 3 && y <= 5 && x % 3 !== 0;
        if (windowCut) {
          this.setTexel(tx, ty, x, y, 'rgba(147,197,253,0.45)', 0.30, 0.12, null, 0.0);
        } else {
          const handle = x === 12 && y === 9;
          const col = rivet ? '#94a3b8' : handle ? (isMetal ? '#475569' : '#facc15') : frame ? trim : primary;
          this.setTexel(
            tx, ty, x, y, col,
            rivet ? 0.88 : handle ? 0.92 : frame ? 0.72 : 0.48,
            isMetal ? 0.28 : handle ? 0.25 : 0.82,
            null,
            isMetal ? 0.82 : handle ? 0.86 : 0.0
          );
        }
      }
    }
  }

  // Original procedural artworks for Paintings (100% original MInereal voxel art)
  public static getPaintingTexture(artId: number, wBlocks: number, hBlocks: number): THREE.CanvasTexture {
    const key = `${artId}_${wBlocks}x${hBlocks}`;
    const cached = this.paintingCache.get(key);
    if (cached) return cached;

    const pw = Math.max(32, wBlocks * 32);
    const ph = Math.max(32, hBlocks * 32);
    const c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    const g = c.getContext('2d')!;
    const id = ((artId % 8) + 8) % 8;

    if (id === 0) {
      // Sunset Alpine Valley
      const sky = g.createLinearGradient(0, 0, 0, ph);
      sky.addColorStop(0, '#1e1b4b');
      sky.addColorStop(0.45, '#be185d');
      sky.addColorStop(0.75, '#f97316');
      sky.addColorStop(1, '#fde047');
      g.fillStyle = sky;
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#fef08a';
      g.beginPath();
      g.arc(pw * 0.65, ph * 0.42, Math.min(pw, ph) * 0.16, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#312e81';
      g.beginPath();
      g.moveTo(0, ph);
      g.lineTo(pw * 0.28, ph * 0.48);
      g.lineTo(pw * 0.55, ph * 0.76);
      g.lineTo(pw * 0.85, ph * 0.42);
      g.lineTo(pw, ph * 0.68);
      g.lineTo(pw, ph);
      g.closePath();
      g.fill();
    } else if (id === 1) {
      // Starry Celestial Night
      g.fillStyle = '#090d24';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#fef08a';
      g.beginPath();
      g.arc(pw * 0.74, ph * 0.28, Math.min(pw, ph) * 0.14, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#090d24';
      g.beginPath();
      g.arc(pw * 0.79, ph * 0.25, Math.min(pw, ph) * 0.12, 0, Math.PI * 2);
      g.fill();
      for (let i = 0; i < 24; i++) {
        g.fillStyle = i % 3 === 0 ? '#93c5fd' : '#ffffff';
        g.fillRect(((i * 37) % pw), ((i * 53) % Math.floor(ph * 0.72)), 2, 2);
      }
      g.fillStyle = '#0f766e';
      g.fillRect(0, ph * 0.75, pw, ph * 0.25);
    } else if (id === 2) {
      // Botanical Vase Still Life
      g.fillStyle = '#f5e8d0';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#78350f';
      g.fillRect(0, ph * 0.74, pw, ph * 0.26);
      g.fillStyle = '#0284c7';
      g.fillRect(pw * 0.36, ph * 0.52, pw * 0.28, ph * 0.24);
      g.fillStyle = '#15803d';
      g.fillRect(pw * 0.47, ph * 0.28, pw * 0.06, ph * 0.25);
      const petals = ['#ef4444', '#facc15', '#a855f7'];
      petals.forEach((p, idx) => {
        g.fillStyle = p;
        g.beginPath();
        g.arc(pw * (0.34 + idx * 0.16), ph * (0.28 + (idx % 2) * 0.08), Math.min(pw, ph) * 0.1, 0, Math.PI * 2);
        g.fill();
      });
    } else if (id === 3) {
      // Golden Geometric Bauhaus
      g.fillStyle = '#18181b';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#eab308';
      g.fillRect(pw * 0.12, ph * 0.12, pw * 0.38, ph * 0.38);
      g.fillStyle = '#dc2626';
      g.beginPath();
      g.arc(pw * 0.66, ph * 0.48, Math.min(pw, ph) * 0.22, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#2563eb';
      g.fillRect(pw * 0.2, ph * 0.64, pw * 0.6, ph * 0.2);
    } else if (id === 4) {
      // Ocean Sailboat Horizon
      g.fillStyle = '#7dd3fc';
      g.fillRect(0, 0, pw, ph * 0.58);
      g.fillStyle = '#0369a1';
      g.fillRect(0, ph * 0.58, pw, ph * 0.42);
      g.fillStyle = '#78350f';
      g.fillRect(pw * 0.28, ph * 0.56, pw * 0.44, ph * 0.12);
      g.fillStyle = '#f8fafc';
      g.beginPath();
      g.moveTo(pw * 0.48, ph * 0.16);
      g.lineTo(pw * 0.72, ph * 0.52);
      g.lineTo(pw * 0.48, ph * 0.52);
      g.closePath();
      g.fill();
    } else if (id === 5) {
      // Autumn Birch Grove
      g.fillStyle = '#fef3c7';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#d97706';
      g.fillRect(0, ph * 0.72, pw, ph * 0.28);
      for (const tx of [0.22, 0.52, 0.78]) {
        g.fillStyle = '#f8fafc';
        g.fillRect(pw * tx - 3, ph * 0.12, 6, ph * 0.68);
        g.fillStyle = '#ea580c';
        g.beginPath();
        g.arc(pw * tx, ph * 0.22, Math.min(pw, ph) * 0.15, 0, Math.PI * 2);
        g.fill();
      }
    } else if (id === 6) {
      // Crystal Amethyst Cavern
      g.fillStyle = '#1e1b4b';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#7e22ce';
      g.beginPath();
      g.moveTo(pw * 0.2, ph);
      g.lineTo(pw * 0.34, ph * 0.32);
      g.lineTo(pw * 0.48, ph);
      g.fill();
      g.fillStyle = '#c084fc';
      g.beginPath();
      g.moveTo(pw * 0.45, ph);
      g.lineTo(pw * 0.62, ph * 0.22);
      g.lineTo(pw * 0.78, ph);
      g.fill();
      g.fillStyle = '#38bdf8';
      g.fillRect(pw * 0.58, ph * 0.4, 4, 4);
    } else {
      // Emerald Aurora Peaks
      g.fillStyle = '#020617';
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = '#10b981';
      g.fillRect(0, ph * 0.16, pw, ph * 0.18);
      g.fillStyle = '#22d3ee';
      g.fillRect(0, ph * 0.26, pw, ph * 0.1);
      g.fillStyle = '#334155';
      g.beginPath();
      g.moveTo(0, ph);
      g.lineTo(pw * 0.4, ph * 0.42);
      g.lineTo(pw * 0.75, ph * 0.7);
      g.lineTo(pw, ph * 0.46);
      g.lineTo(pw, ph);
      g.closePath();
      g.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.paintingCache.set(key, tex);
    return tex;
  }

  private static paintFarmlandTop(tx: number, ty: number, wet: boolean) {
    const base = wet
      ? ['#3b2412', '#331e0e', '#452b16', '#2b190b']
      : ['#7c5838', '#6e4d30', '#87613f', '#644429'];
    const furrow = wet ? '#241408' : '#533720';
    for (let y = 0; y < 16; y++) {
      const isFurrow = y % 4 === 1;
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, wet ? 102 : 101);
        const col = isFurrow && n > 0.15 ? furrow : base[Math.floor(n * base.length)];
        const h = isFurrow ? 0.25 : 0.62 + n * 0.12;
        this.setTexel(tx, ty, x, y, col, h, wet ? 0.52 : 0.92, null);
      }
    }
  }

  private static paintFarmlandWetSide(tx: number, ty: number) {
    const dirts = ['#4a2e18', '#3e2512', '#56361d', '#341f0e'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 103);
        this.setTexel(tx, ty, x, y, dirts[Math.floor(n * dirts.length)], 0.44 + n * 0.14, 0.7, null);
      }
    }
  }

  private static paintWheatStage(tx: number, ty: number, stage: number) {
    // 8 distinct stages: 0..7 growing from short bright green sprouts to tall golden wheat ears
    const stalkCols = [2, 5, 7, 10, 13];
    const heightPx = 2 + Math.round((stage / 7) * 12); // 2px up to 14px (bottom = y=15)
    const isGolden = stage >= 6;
    const isRipening = stage >= 4 && stage < 6;
    const stemBase = isGolden ? '#b59436' : isRipening ? '#7ea332' : '#438a27';
    const stemLight = isGolden ? '#d9b84a' : isRipening ? '#a7c43f' : '#64b838';
    const headCol = stage === 7 ? '#eab308' : '#d4a72c';

    for (const cx of stalkCols) {
      const hOff = Math.floor(hash2(tx, ty, cx, stage, 110) * 2);
      const topY = Math.max(1, 16 - heightPx + hOff);
      for (let y = 15; y >= topY; y--) {
        const isHead = (isGolden || stage === 5) && y <= topY + (stage === 7 ? 3 : 2);
        const col = isHead ? (y === topY ? '#fde047' : headCol) : (cx + y) % 2 === 0 ? stemBase : stemLight;
        this.setTexel(tx, ty, cx, y, col, isHead ? 0.72 : 0.6, isGolden ? 0.85 : 0.88, null);
        if (stage >= 3 && y >= topY + 2 && y <= 14) {
          const leafSide = (cx + y) % 3 === 0 ? -1 : 1;
          if (cx + leafSide >= 0 && cx + leafSide < 16 && (y % 4 === 0)) {
            this.setTexel(tx, ty, cx + leafSide, y, stemLight, 0.56, 0.88, null);
          }
        }
      }
    }
  }

  private static paintCarrotStage(tx: number, ty: number, stage: number) {
    // 4 stages: 0..3 — lush feathery green carrot tops + visible orange carrot crowns at mature stage 3
    const tufts = stage === 0 ? [4, 11] : [2, 6, 10, 13];
    const leafHeight = stage === 0 ? 3 : stage === 1 ? 6 : stage === 2 ? 9 : 11;
    const topY = 16 - leafHeight;

    for (const cx of tufts) {
      for (let y = 15; y >= topY; y--) {
        const green = y % 2 === 0 ? '#2f8f24' : '#4cc337';
        this.setTexel(tx, ty, cx, y, green, 0.62, 0.86, null);
        if (stage >= 1 && y < 14 && cx + 1 < 16) {
          this.setTexel(tx, ty, cx + 1, y + 1, '#3ba62b', 0.58, 0.86, null);
        }
        if (stage >= 2 && y < 13 && cx - 1 >= 0 && y % 2 === 1) {
          this.setTexel(tx, ty, cx - 1, y, '#62d948', 0.58, 0.86, null);
        }
      }
      if (stage === 3) {
        // Vibrant orange carrot roots peeking right above soil level
        this.setTexel(tx, ty, cx, 14, '#ea580c', 0.76, 0.75, null);
        this.setTexel(tx, ty, cx, 15, '#c2410c', 0.72, 0.78, null);
        if (cx + 1 < 16) {
          this.setTexel(tx, ty, cx + 1, 15, '#f97316', 0.74, 0.76, null);
        }
      }
    }
  }

  private static paintPotatoStage(tx: number, ty: number, stage: number) {
    // 4 stages: 0..3 — bushy green potato leaves + golden tubers & pale blossoms at stage 3
    const centers = stage === 0 ? [5, 10] : [3, 7, 11, 14];
    const h = stage === 0 ? 4 : stage === 1 ? 7 : stage === 2 ? 10 : 11;
    const topY = 16 - h;

    for (const cx of centers) {
      for (let y = 15; y >= topY; y--) {
        const col = y % 2 === 0 ? '#277a28' : '#3ea33a';
        this.setTexel(tx, ty, cx, y, col, 0.62, 0.87, null);
        if (stage >= 1 && cx + 1 < 16 && y >= topY + 1) {
          this.setTexel(tx, ty, cx + 1, y, '#4fbf45', 0.58, 0.87, null);
        }
        if (stage >= 2 && cx - 1 >= 0 && y >= topY + 2 && y <= 14) {
          this.setTexel(tx, ty, cx - 1, y, '#2e8c2f', 0.58, 0.87, null);
        }
      }
      if (stage === 3) {
        // Pale blossom near top and golden potato tubers near base
        this.setTexel(tx, ty, cx, topY, '#f8fafc', 0.72, 0.8, null);
        this.setTexel(tx, ty, cx, 15, '#ca8a04', 0.74, 0.82, null);
        if (cx + 1 < 16) {
          this.setTexel(tx, ty, cx + 1, 15, '#eab308', 0.72, 0.82, null);
        }
      }
    }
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
    emissive: string | null = null,
    metalness: number = 0.0
  ) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || y === 0 || x === 15 || y === 15;
        const isInnerHi = !isBorder && (x === 1 || y === 1);
        const isInnerSh = !isBorder && !isInnerHi && (x === 14 || y === 14);
        const isDiag = !isBorder && (x === y || x + y === 15) && x >= 3 && x <= 6;
        const isCornerRivet =
          metalness >= 0.5 &&
          ((x === 2 && y === 2) || (x === 13 && y === 2) || (x === 2 && y === 13) || (x === 13 && y === 13));
        const n = hash2(tx, ty, x, y, 83);
        const brush = metalness >= 0.5 && (y % 4 === 0) && !isBorder;
        const col = isBorder || isInnerSh ? border : isCornerRivet ? highlight : isInnerHi || isDiag ? highlight : base;
        const h = isBorder ? 0.22 : isCornerRivet ? 0.88 : isInnerHi ? 0.80 : isInnerSh ? 0.38 : 0.62 + (brush ? 0.02 : 0);
        // Only emit on inner panel pixels so block borders stay crisp without glowing halos
        const em = emissive && !isBorder ? (isInnerHi || isDiag ? emissive : emissive) : null;
        this.setTexel(
          tx, ty, x, y, col, h,
          isBorder ? Math.min(0.88, rough + 0.18) : Math.max(0.08, rough + (n - 0.5) * 0.04),
          em,
          isBorder && metalness > 0 ? metalness * 0.82 : metalness
        );
      }
    }
  }

  private static paintSeaLantern(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const edge = x === 0 || y === 0 || x === 15 || y === 15;
        const innerFrame = !edge && (x === 1 || y === 1 || x === 14 || y === 14);
        const core = x >= 4 && x <= 11 && y >= 4 && y <= 11;
        const hotCenter = x >= 6 && x <= 9 && y >= 6 && y <= 9;
        const col = edge ? '#417f7a' : innerFrame ? '#60b0a8' : hotCenter ? '#f0fdfa' : core ? '#ccfbf1' : '#99f6e4';
        const em = edge || innerFrame ? null : hotCenter ? '#ccfbf1' : core ? '#99f6e4' : '#2dd4bf';
        this.setTexel(tx, ty, x, y, col, edge ? 0.32 : innerFrame ? 0.46 : 0.72, edge ? 0.65 : 0.22, em);
      }
    }
  }

  private static paintGlowstone(tx: number, ty: number) {
    const pal = ['#e3a038', '#ffe078', '#b86814', '#fff0b3'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 7);
        const vein = (x + y * 2) % 7 === 0 || (x * 3 - y) % 11 === 0;
        const bright = !vein && n > 0.42;
        const c = vein ? pal[2] : bright && n > 0.80 ? pal[3] : pal[bright ? 1 : 0];
        this.setTexel(tx, ty, x, y, c, vein ? 0.30 : 0.48 + n * 0.40, vein ? 0.86 : 0.42, vein ? '#4a2305' : bright ? c : '#7c3f08');
      }
    }
  }

  private static paintSandstone(tx: number, ty: number, pal: string[]) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const band = y === 3 || y === 11;
        const hiBand = y === 2 || y === 10;
        const n = hash2(tx, ty, x, y, 12);
        const col = band ? pal[1] : hiBand ? pal[2] : pal[Math.floor(n * pal.length)];
        this.setTexel(tx, ty, x, y, col, band ? 0.30 : hiBand ? 0.72 : 0.54 + n * 0.14, 0.87 + n * 0.06, null);
      }
    }
  }

  private static paintNetherrack(tx: number, ty: number) {
    const pal = ['#6e2b2b', '#561c1c', '#843636', '#461414', '#943f34'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 19);
        const crack = Math.abs(Math.sin(x * 0.7 + y * 0.9) * Math.cos(y * 0.5 - x * 0.4)) < 0.16;
        const col = crack ? pal[3] : pal[Math.floor(n * pal.length)];
        this.setTexel(tx, ty, x, y, col, crack ? 0.18 : 0.46 + n * 0.34, crack ? 0.96 : 0.88 + n * 0.06, null);
      }
    }
  }

  private static paintStainedGlass(tx: number, ty: number, tint: string) {
    const r = parseInt(tint.slice(1, 3), 16);
    const g = parseInt(tint.slice(3, 5), 16);
    const b = parseInt(tint.slice(5, 7), 16);
    const borderCol = `rgba(${r},${g},${b},0.88)`;
    const innerRimCol = `rgba(${Math.min(255, r + 35)},${Math.min(255, g + 35)},${Math.min(255, b + 35)},0.48)`;
    const bodyCol = `${tint}5c`;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || y === 0 || x === 15 || y === 15;
        const isInnerRim = !isBorder && (x === 1 || y === 1);
        const isGlint = (x === 3 && y === 3) || (x === 4 && y === 4) || (x === 3 && y === 4) || (x === 11 && y === 11);
        if (isBorder) {
          this.setTexel(tx, ty, x, y, borderCol, 0.72, 0.12, null);
        } else if (isGlint) {
          this.setTexel(tx, ty, x, y, 'rgba(255,255,255,0.72)', 0.85, 0.08, null);
        } else if (isInnerRim) {
          this.setTexel(tx, ty, x, y, innerRimCol, 0.52, 0.10, null);
        } else {
          this.setTexel(tx, ty, x, y, bodyCol, 0.40, 0.08, null);
        }
      }
    }
  }

  private static paintTranslucentGel(
    tx: number,
    ty: number,
    innerHex: string,
    outerRgb: string,
    rimHex: string,
    rough: number
  ) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isOuter = x < 3 || y < 3 || x > 12 || y > 12;
        const isEdge = x === 0 || y === 0 || x === 15 || y === 15;
        const isSpec = (x === 4 && y === 4) || (x === 5 && y === 4) || (x === 4 && y === 5);
        if (isSpec) {
          this.setTexel(tx, ty, x, y, rimHex, 0.82, Math.max(0.08, rough - 0.1), null);
        } else if (isEdge) {
          this.setTexel(tx, ty, x, y, `rgba(${outerRgb},0.74)`, 0.42, rough, null);
        } else if (isOuter) {
          this.setTexel(tx, ty, x, y, `rgba(${outerRgb},0.56)`, 0.48, Math.max(0.1, rough - 0.04), null);
        } else {
          const n = hash2(tx, ty, x, y, 51);
          const coreCol = n > 0.78 ? rimHex : innerHex;
          const r = parseInt(coreCol.slice(1, 3), 16);
          const g = parseInt(coreCol.slice(3, 5), 16);
          const b = parseInt(coreCol.slice(5, 7), 16);
          this.setTexel(tx, ty, x, y, `rgba(${r},${g},${b},0.92)`, 0.62 + n * 0.12, rough, null);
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
        const tuft = hash2(tx, ty, x >> 1, y >> 1, 22);
        const idx = Math.min(greens.length - 1, Math.floor((n * 0.65 + tuft * 0.35) * greens.length));
        const c = greens[idx];
        this.setTexel(tx, ty, x, y, c, 0.36 + tuft * 0.28 + n * 0.22, 0.89 + n * 0.06, null);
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
          this.setTexel(tx, ty, x, y, greens[Math.floor(n * greens.length)], 0.72 + n * 0.10, 0.89, null);
        } else if (y === grassH) {
          this.setTexel(tx, ty, x, y, '#3d2816', 0.26, 0.95, null);
        } else {
          this.setTexel(tx, ty, x, y, dirts[Math.floor(n * dirts.length)], 0.38 + n * 0.24, 0.93 + n * 0.04, null);
        }
      }
    }
  }

  private static paintDirt(tx: number, ty: number) {
    const dirts = ['#68462c', '#5b3c25', '#4e331e', '#745034', '#432b18'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 24);
        const pebble = n > 0.90;
        const c = pebble ? '#85776c' : dirts[Math.floor(n * dirts.length)];
        this.setTexel(tx, ty, x, y, c, pebble ? 0.76 : 0.32 + n * 0.32, pebble ? 0.84 : 0.93 + n * 0.04, null);
      }
    }
  }

  private static paintStone(tx: number, ty: number) {
    const stones = ['#60646b', '#6c7078', '#54585f', '#777b84', '#4a4e54', '#666a72'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 25);
        const vein = Math.sin(y * 0.82 + Math.cos(x * 0.45) * 0.9);
        const strata = vein > 0.52 ? 0.14 : vein < -0.68 ? -0.10 : 0;
        const idx =
          vein > 0.65 ? 3 : vein < -0.72 ? 4 : Math.floor(n * stones.length);
        this.setTexel(
          tx, ty, x, y, stones[idx],
          0.38 + n * 0.28 + strata,
          0.86 + n * 0.09,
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
        this.setTexel(tx, ty, x, y, c, isBorder ? 0.10 : 0.56 + n * 0.30, isBorder ? 0.96 : 0.84 + n * 0.08, null);
      }
    }
  }

  private static paintWoodTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = x - 7.5;
        const dy = y - 7.5;
        const dist = Math.hypot(dx, dy);
        const n = hash2(tx, ty, x, y, 27);
        let c = '#886336';
        let h = 0.54 + n * 0.08;
        let r = 0.82;
        if (dist > 6.8) {
          c = '#3a2915';
          h = 0.78;
          r = 0.93;
        } else if (dist > 4.5 && dist < 5.8) {
          c = '#6b4d27';
          h = 0.40;
          r = 0.87;
        } else if (dist > 2.0 && dist < 3.2) {
          c = '#75552c';
          h = 0.44;
          r = 0.86;
        }
        this.setTexel(tx, ty, x, y, c, h, r, null);
      }
    }
  }

  private static paintWoodSide(tx: number, ty: number) {
    const barks = ['#3a2815', '#4c361e', '#5d4327', '#2c1e0f'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 28);
        const fiber = Math.sin(x * 1.4 + Math.cos(y * 0.4) * 0.6);
        const groove = x % 3 === 0 || (x + y) % 11 === 0 || fiber < -0.78;
        const c = groove ? barks[3] : barks[Math.floor(n * 3)];
        this.setTexel(tx, ty, x, y, c, groove ? 0.18 : 0.66 + n * 0.18, groove ? 0.96 : 0.89, null);
      }
    }
  }

  private static paintLeaves(tx: number, ty: number) {
    const greens = ['#1f4b12', '#2c6619', '#377a21', '#16380b', '#448f2a'];
    // Deterministic organic leaf-cluster mask (~24% transparent cutout holes) so canopies have layered depth
    const isHole = (x: number, y: number): boolean => {
      const n1 = hash2(tx, ty, x, y, 29);
      const n2 = hash2(tx, ty, (x + 1) & 15, (y + 3) & 15, 71);
      const cluster =
        ((x >= 2 && x <= 4 && y >= 2 && y <= 3) ||
          (x >= 10 && x <= 12 && y >= 1 && y <= 2) ||
          (x >= 6 && x <= 8 && y >= 6 && y <= 8) ||
          (x >= 1 && x <= 2 && y >= 10 && y <= 12) ||
          (x >= 12 && x <= 14 && y >= 9 && y <= 11) ||
          (x >= 5 && x <= 7 && y >= 13 && y <= 14)) &&
        n1 > 0.34;
      // Scatter a few small pinholes away from corners while keeping strong leafy framing
      const pinhole = x > 0 && x < 15 && y > 0 && y < 15 && n1 < 0.14 && n2 > 0.42;
      return cluster || pinhole;
    };
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (isHole(x, y)) continue;
        const nearHole =
          (x > 0 && isHole(x - 1, y)) ||
          (x < 15 && isHole(x + 1, y)) ||
          (y > 0 && isHole(x, y - 1)) ||
          (y < 15 && isHole(x, y + 1));
        const n = hash2(tx, ty, x, y, 63);
        const c = nearHole && n < 0.65 ? greens[3] : greens[Math.floor(n * greens.length)];
        this.setTexel(tx, ty, x, y, c, nearHole ? 0.22 : 0.36 + n * 0.56, 0.86, null);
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
        const isInnerBevel = !isBorder && (x === 1 || y === 1);
        const isGlintMain = (x + y === 6 || x + y === 7) && x >= 2 && x <= 5;
        const isGlintSub = (x + y === 22) && x >= 10 && x <= 13;
        if (isBorder) {
          this.setTexel(tx, ty, x, y, 'rgba(158,206,226,0.92)', 0.72, 0.14, null);
        } else if (isGlintMain || isGlintSub) {
          this.setTexel(tx, ty, x, y, 'rgba(232,247,255,0.72)', 0.82, 0.08, null);
        } else if (isInnerBevel) {
          this.setTexel(tx, ty, x, y, 'rgba(214,240,250,0.34)', 0.56, 0.10, null);
        } else {
          this.setTexel(tx, ty, x, y, 'rgba(195,235,248,0.16)', 0.45, 0.08, null);
        }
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
        const isTopBevel = y % 4 === 1 && !isBorder;
        const n = hash2(tx, ty, x, y, 34);
        const grain = Math.sin(x * 0.55 + Math.floor(y / 4) * 1.9 + n * 0.45);
        const idx = grain > 0.35 ? 3 : grain < -0.35 ? 2 : Math.floor(n * 2);
        const c = isBorder ? '#442e14' : woods[idx];
        this.setTexel(tx, ty, x, y, c, isBorder ? 0.18 : isTopBevel ? 0.72 : 0.58 + grain * 0.08 + n * 0.06, isBorder ? 0.94 : 0.80 + n * 0.08, null);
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
        const isBevel = !isMortar && y % 4 === 1;
        const brickId = Math.floor(y / 4) * 3 + Math.floor((x + (Math.floor(y / 4) % 2) * 4) / 8);
        const tint = hash2(tx, ty, brickId, 0, 36);
        const n = hash2(tx, ty, x, y, 35);
        const c = isMortar ? '#8f8479' : isBevel ? '#a33a2c' : tint > 0.65 ? '#963326' : tint < 0.3 ? '#722319' : n > 0.5 ? '#8c2f23' : '#7a261b';
        this.setTexel(tx, ty, x, y, c, isMortar ? 0.16 : isBevel ? 0.80 : 0.64 + n * 0.10, isMortar ? 0.96 : 0.83 + n * 0.06, null);
      }
    }
  }

  private static paintOre(
    tx: number,
    ty: number,
    oreColor: string,
    oreDark: string,
    emissiveGlow: string | null,
    gemRoughness: number,
    metalness: number = 0.0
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
      // Subtle recessed stone socket around ore nugget for true 3D mineral relief
      if (y - 1 >= 0) this.setTexel(tx, ty, x, y - 1, '#44484f', 0.24, 0.94, null, 0.0);
      this.setTexel(tx, ty, x, y, oreColor, 0.92, gemRoughness, emissiveGlow, metalness);
      if (i % 2 === 0 && x + 1 < 16) {
        this.setTexel(tx, ty, x + 1, y, oreDark, 0.74, Math.min(0.9, gemRoughness + 0.1), null, metalness * 0.75);
      }
    }
  }

  private static paintCraftingTop(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 3; y < 13; y++) {
      for (let x = 3; x < 13; x++) {
        const isGrid = x === 6 || x === 9 || y === 6 || y === 9;
        if (isGrid) this.setTexel(tx, ty, x, y, '#4a331a', 0.24, 0.86, null);
      }
    }
  }

  private static paintCraftingSide(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        if (x === 4 || x === 11 || y === 4 || y === 11) {
          this.setTexel(tx, ty, x, y, '#2e1c0d', 0.24, 0.85, null);
        }
      }
    }
    // Iron saw / hammer detail (metallic steel only)
    for (let y = 6; y < 10; y++) {
      this.setTexel(tx, ty, 6, y, '#cbd5e1', 0.84, 0.24, null, 0.76);
      this.setTexel(tx, ty, 9, y, '#94a3b8', 0.80, 0.28, null, 0.72);
    }
  }

  private static paintFurnaceFront(tx: number, ty: number) {
    this.paintCobblestone(tx, ty);
    for (let y = 8; y < 13; y++) {
      for (let x = 4; x < 12; x++) {
        const rim = x === 4 || x === 11 || y === 8;
        const ember = y >= 11 && x >= 6 && x <= 9;
        this.setTexel(
          tx, ty, x, y,
          rim ? '#3f434a' : ember ? '#f97316' : '#18181b',
          rim ? 0.74 : 0.14,
          rim ? 0.68 : 0.90,
          ember ? '#ea580c' : null,
          rim ? 0.22 : 0.0
        );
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
        this.setTexel(tx, ty, x, y, y === 6 ? '#f8fafc' : '#cbd5e1', 0.92, 0.20, null, 0.86);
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
        const glint = n > 0.84;
        this.setTexel(tx, ty, x, y, glint ? '#543982' : ob[Math.floor(n * ob.length)], 0.42 + n * 0.34, glint ? 0.16 : 0.24, null);
      }
    }
  }

  private static paintSnow(tx: number, ty: number) {
    const sn = ['#d6e4f2', '#cddded', '#e6eff9', '#c2d4e6'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 41);
        this.setTexel(tx, ty, x, y, sn[Math.floor(n * sn.length)], 0.44 + n * 0.16, n > 0.82 ? 0.56 : 0.82, null);
      }
    }
  }

  private static paintIce(tx: number, ty: number) {
    const ic = [
      'rgba(85,148,206,0.70)',
      'rgba(108,168,224,0.72)',
      'rgba(76,134,192,0.72)',
      'rgba(132,190,238,0.74)',
    ];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 42);
        const isEdge = x === 0 || y === 0 || x === 15 || y === 15;
        const streak =
          (x + y === 10 || x + y === 11 || x + y === 19 || (x + y === 6 && x < 5)) &&
          n > 0.2;
        const col = streak
          ? 'rgba(196,232,252,0.88)'
          : isEdge
          ? 'rgba(156,208,242,0.84)'
          : ic[Math.floor(n * ic.length)];
        this.setTexel(tx, ty, x, y, col, isEdge ? 0.62 : 0.50, 0.14, null);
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
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = hash2(tx, ty, x, y, 45);
        const cell =
          Math.sin(x * 0.85 + Math.cos(y * 0.7) * 1.6) *
          Math.cos(y * 0.82 - Math.sin(x * 0.65) * 1.5);
        const ridge = Math.abs(cell) + (n - 0.5) * 0.22;
        let col: string;
        let em: string | null;
        let h: number;
        let r: number;
        if (ridge < 0.16) {
          col = '#fff0a8';
          em = '#ffd166';
          h = 0.26;
          r = 0.22;
        } else if (ridge < 0.34) {
          col = '#ff8c1a';
          em = '#ff7b00';
          h = 0.36;
          r = 0.36;
        } else if (ridge < 0.56) {
          col = '#d9480f';
          em = '#b83206';
          h = 0.52;
          r = 0.54;
        } else {
          col = n > 0.5 ? '#591406' : '#330d06';
          em = '#450f05';
          h = 0.76;
          r = 0.84;
        }
        this.setTexel(tx, ty, x, y, col, h, r, em);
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
      spruce_log: 97,
      birch_log: 98,
      jungle_log: 99,
      acacia_log: 100,
      dark_oak_log: 101,
      mangrove_log: 102,
      cherry_log: 103,
      oak_leaves: 7,
      birch_leaves: 7,
      spruce_leaves: 7,
      jungle_leaves: 7,
      sand: 8,
      red_sand: 8,
      gravel: 9,
      water: 10,
      glass: 11,
      stained_glass_white: 125,
      bedrock: 12,
      oak_planks: 13,
      spruce_planks: 83,
      birch_planks: 84,
      jungle_planks: 85,
      acacia_planks: 86,
      dark_oak_planks: 87,
      mangrove_planks: 88,
      cherry_planks: 89,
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
      blue_orchid: 120,
      fern: 121,
      lavender: 122,
      oak_sapling: 123,
      quartz_pillar: 104,
      stone_pillar: 105,
      wooden_beam: 106,
      terracotta_roof: 107,
      slate_roof: 108,
      polished_andesite: 109,
      checkered_tile: 110,
      oak_cabinet: 23,
      spruce_cabinet: 83,
      decorative_shelf: 84,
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

    // Specialized 32x32 icons for Decoration, Furniture & Building items
    const woodHex = (id: string) =>
      id.includes('spruce') ? '#5e4023'
      : id.includes('birch') ? '#cbb584'
      : id.includes('jungle') ? '#9f6c4a'
      : id.includes('acacia') ? '#a85932'
      : id.includes('dark_oak') ? '#3d2817'
      : id.includes('mangrove') ? '#723131'
      : id.includes('cherry') ? '#d89da6'
      : id.includes('iron') ? '#cbd5e1'
      : id.includes('stone_brick') ? '#767a80'
      : id.includes('cobble') ? '#60646c'
      : id.includes('mossy') ? '#49633c'
      : id.includes('brick') ? '#8c2f23'
      : id.includes('sandstone') ? '#d7c287'
      : id.includes('quartz') ? '#ede7df'
      : id.includes('slate') ? '#334155'
      : id.includes('roof') ? '#b84a27'
      : id.includes('smooth_stone') ? '#a1a4a8'
      : id.includes('stone') ? '#70747c'
      : '#8e6739';

    const swatchHex = (id: string) =>
      id.includes('red') ? '#c82d2d'
      : id.includes('white') ? '#f1f5f9'
      : id.includes('blue') ? '#2563eb'
      : id.includes('green') ? '#228b3b'
      : id.includes('yellow') || id.includes('gold') ? '#eab308'
      : id.includes('purple') ? '#8b35d6'
      : id.includes('black') ? '#20242c'
      : id.includes('cyan') ? '#0ea5b7'
      : '#f1f5f9';

    if (itemId.endsWith('_door')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(9, 3, 14, 26);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.strokeRect(9, 3, 14, 26);
      ctx.fillStyle = itemId === 'iron_door' ? '#475569' : '#93c5fd';
      ctx.fillRect(12, 6, 8, 6);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(19, 16, 2, 3);
      return finish();
    }
    if (itemId.endsWith('_trapdoor')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(4, 10, 24, 12);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(8, 13, 6, 6);
      ctx.fillRect(18, 13, 6, 6);
      return finish();
    }
    if (itemId.endsWith('_fence_gate')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(3, 8, 4, 18);
      ctx.fillRect(25, 8, 4, 18);
      ctx.fillRect(7, 11, 18, 4);
      ctx.fillRect(7, 18, 18, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(15, 10, 2, 13);
      return finish();
    }
    if (itemId.endsWith('_fence')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(6, 5, 5, 22);
      ctx.fillRect(21, 5, 5, 22);
      ctx.fillRect(4, 10, 24, 4);
      ctx.fillRect(4, 19, 24, 4);
      return finish();
    }
    if (itemId.endsWith('_wall')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(4, 11, 24, 16);
      ctx.fillRect(10, 6, 12, 6);
      ctx.strokeStyle = 'rgba(0,0,0,0.38)';
      ctx.strokeRect(4, 11, 24, 16);
      return finish();
    }
    if (itemId.endsWith('_bed')) {
      const col = swatchHex(itemId);
      ctx.fillStyle = '#78350f';
      ctx.fillRect(3, 18, 26, 6);
      ctx.fillRect(3, 22, 4, 5);
      ctx.fillRect(25, 22, 4, 5);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(4, 11, 8, 7);
      ctx.fillStyle = col;
      ctx.fillRect(12, 12, 16, 7);
      return finish();
    }
    if (itemId.endsWith('_table')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(3, 8, 26, 5);
      ctx.fillRect(5, 13, 4, 15);
      ctx.fillRect(23, 13, 4, 15);
      return finish();
    }
    if (itemId.endsWith('_chair')) {
      const col = woodHex(itemId);
      ctx.fillStyle = col;
      ctx.fillRect(8, 4, 4, 16);
      ctx.fillRect(8, 16, 16, 4);
      ctx.fillRect(8, 20, 4, 8);
      ctx.fillRect(20, 20, 4, 8);
      return finish();
    }
    if (itemId === 'wooden_stool') {
      ctx.fillStyle = '#8e6739';
      ctx.fillRect(7, 13, 18, 4);
      ctx.fillRect(9, 17, 3, 10);
      ctx.fillRect(20, 17, 3, 10);
      return finish();
    }
    if (itemId === 'flower_pot' || itemId === 'potted_shrub') {
      if (itemId === 'potted_shrub') {
        ctx.fillStyle = '#228b22';
        ctx.fillRect(9, 5, 14, 11);
      }
      ctx.fillStyle = '#9b5239';
      ctx.fillRect(9, 15, 14, 12);
      ctx.fillStyle = '#5c3317';
      ctx.fillRect(11, 14, 10, 3);
      return finish();
    }
    if (itemId === 'armor_stand') {
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(7, 25, 18, 4);
      ctx.fillStyle = '#a16207';
      ctx.fillRect(14, 8, 4, 17);
      ctx.fillRect(8, 11, 16, 4);
      ctx.fillRect(12, 4, 8, 5);
      return finish();
    }
    if (itemId === 'painting') {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(4, 6, 24, 20);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(7, 9, 18, 14);
      ctx.fillStyle = '#312e81';
      ctx.fillRect(7, 16, 18, 7);
      return finish();
    }
    if (itemId === 'item_frame') {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(4, 4, 24, 24);
      ctx.fillStyle = '#a16207';
      ctx.fillRect(8, 8, 16, 16);
      return finish();
    }
    if (itemId === 'chain') {
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 3;
      ctx.strokeRect(12, 4, 8, 10);
      ctx.strokeRect(12, 12, 8, 10);
      ctx.strokeRect(12, 20, 8, 8);
      return finish();
    }
    if (itemId === 'bell') {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(5, 4, 22, 4);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(10, 8, 12, 14);
      ctx.fillRect(8, 19, 16, 4);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(14, 23, 4, 4);
      return finish();
    }
    if (itemId === 'lantern' || itemId === 'soul_lantern') {
      ctx.fillStyle = '#334155';
      ctx.fillRect(11, 5, 10, 4);
      ctx.fillRect(9, 9, 14, 17);
      ctx.fillStyle = itemId === 'soul_lantern' ? '#38bdf8' : '#fbbf24';
      ctx.fillRect(12, 11, 8, 12);
      return finish();
    }
    if (itemId.includes('candle')) {
      ctx.fillStyle = itemId === 'soul_candle' ? '#22d3ee' : itemId === 'candle' ? '#fde68a' : swatchHex(itemId);
      ctx.fillRect(13, 12, 6, 15);
      ctx.fillStyle = itemId === 'soul_candle' ? '#67e8f9' : '#f97316';
      ctx.fillRect(15, 6, 2, 5);
      return finish();
    }
    if (itemId.endsWith('_carpet')) {
      ctx.fillStyle = swatchHex(itemId);
      ctx.fillRect(4, 18, 24, 7);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.strokeRect(4, 18, 24, 7);
      return finish();
    }
    if (itemId.endsWith('_banner')) {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(8, 3, 16, 3);
      ctx.fillStyle = swatchHex(itemId);
      ctx.fillRect(10, 6, 12, 21);
      return finish();
    }
    if (itemId.endsWith('_slab')) {
      ctx.fillStyle = woodHex(itemId);
      ctx.fillRect(3, 16, 26, 12);
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.strokeRect(3, 16, 26, 12);
      return finish();
    }
    if (itemId.endsWith('_stairs')) {
      ctx.fillStyle = woodHex(itemId);
      ctx.fillRect(4, 16, 24, 12);
      ctx.fillRect(16, 5, 12, 12);
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.strokeRect(4, 16, 24, 12);
      return finish();
    }
    if (itemId.includes('glass_pane')) {
      ctx.fillStyle = itemId.includes('cyan') ? '#38bdf899' : itemId.includes('red') ? '#ef444499' : itemId.includes('white') ? '#f8fafc99' : '#7dd3fc88';
      ctx.fillRect(12, 3, 8, 26);
      ctx.strokeStyle = '#9ec6d4';
      ctx.strokeRect(12, 3, 8, 26);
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
    if (itemId.includes('hoe')) {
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
      ctx.fillRect(12, 4, 14, 4);
      ctx.fillRect(10, 7, 5, 4);
      return finish();
    }
    if (itemId === 'wheat_seeds') {
      ctx.fillStyle = '#65a30d';
      ctx.fillRect(7, 15, 5, 6);
      ctx.fillRect(15, 19, 5, 6);
      ctx.fillRect(19, 9, 5, 6);
      ctx.fillStyle = '#bef264';
      ctx.fillRect(8, 16, 3, 3);
      ctx.fillRect(16, 20, 3, 3);
      ctx.fillRect(20, 10, 3, 3);
      return finish();
    }
    if (itemId === 'wheat') {
      ctx.fillStyle = '#ca8a04';
      for (let i = 0; i < 5; i++) ctx.fillRect(6 + i * 4, 22 - i * 4, 4, 4);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(16, 4, 10, 8);
      ctx.fillRect(12, 8, 8, 8);
      return finish();
    }
    if (itemId === 'carrot') {
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(19, 4, 7, 5);
      ctx.fillRect(22, 8, 5, 4);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(14, 10, 8, 7);
      ctx.fillRect(10, 15, 7, 6);
      ctx.fillRect(6, 20, 5, 5);
      ctx.fillStyle = '#ea580c';
      ctx.fillRect(11, 18, 4, 4);
      return finish();
    }
    if (itemId === 'potato' || itemId === 'baked_potato') {
      ctx.fillStyle = itemId === 'baked_potato' ? '#9a5b13' : '#ca9a42';
      ctx.beginPath();
      ctx.ellipse(16, 16, 9, 7, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = itemId === 'baked_potato' ? '#eab308' : '#e4bf6a';
      ctx.beginPath();
      ctx.ellipse(15, 14, 5, 3, -0.35, 0, Math.PI * 2);
      ctx.fill();
      if (itemId === 'baked_potato') {
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(12, 13, 7, 3);
      }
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
