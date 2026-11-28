/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { ItemId } from './types';

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 8;
export const TILE_SIZE = 32;

// High-fidelity procedural Minecraft texture generator for ultra-realistic aesthetics
export class TextureManager {
  private static canvas: HTMLCanvasElement;
  private static ctx: CanvasRenderingContext2D;
  private static atlasTexture: THREE.CanvasTexture | null = null;
  private static iconCache: Map<string, string> = new Map();

  public static getAtlasTexture(): THREE.CanvasTexture {
    if (this.atlasTexture) return this.atlasTexture;

    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_COLS * TILE_SIZE;
    this.canvas.height = ATLAS_ROWS * TILE_SIZE;
    this.ctx = this.canvas.getContext('2d')!;

    this.generateAllTiles();

    this.atlasTexture = new THREE.CanvasTexture(this.canvas);
    this.atlasTexture.magFilter = THREE.NearestFilter;
    this.atlasTexture.minFilter = THREE.NearestFilter;
    this.atlasTexture.colorSpace = THREE.SRGBColorSpace;
    return this.atlasTexture;
  }

  private static drawPixel(tx: number, ty: number, x: number, y: number, color: string) {
    this.ctx.fillStyle = color;
    const px = Math.floor(x * (TILE_SIZE / 16));
    const py = Math.floor(y * (TILE_SIZE / 16));
    const sz = Math.ceil(TILE_SIZE / 16);
    this.ctx.fillRect(tx * TILE_SIZE + px, ty * TILE_SIZE + py, sz, sz);
  }

  private static generateAllTiles() {
    // 0: Grass Top
    this.paintGrassTop(0, 0);
    // 1: Grass Side
    this.paintGrassSide(1, 0);
    // 2: Dirt
    this.paintDirt(2, 0);
    // 3: Stone
    this.paintStone(3, 0);
    // 4: Cobblestone
    this.paintCobblestone(4, 0);
    // 5: Oak Wood Top
    this.paintWoodTop(5, 0);
    // 6: Oak Wood Side
    this.paintWoodSide(6, 0);
    // 7: Oak Leaves
    this.paintLeaves(7, 0);

    // Row 1
    // 8: Sand
    this.paintSand(0, 1);
    // 9: Gravel
    this.paintGravel(1, 1);
    // 10: Water
    this.paintWater(2, 1);
    // 11: Glass
    this.paintGlass(3, 1);
    // 12: Bedrock
    this.paintBedrock(4, 1);
    // 13: Oak Planks
    this.paintPlanks(5, 1);
    // 14: Bricks
    this.paintBricks(6, 1);
    // 15: Coal Ore
    this.paintOre(7, 1, '#222222', '#111111');

    // Row 2
    // 16: Iron Ore
    this.paintOre(0, 2, '#d8af93', '#b8896a');
    // 17: Gold Ore
    this.paintOre(1, 2, '#fcee4b', '#d4c424');
    // 18: Diamond Ore
    this.paintOre(2, 2, '#5df9e2', '#2cd1ba');
    // 19: Crafting Table Top
    this.paintCraftingTop(3, 2);
    // 20: Crafting Table Side
    this.paintCraftingSide(4, 2);
    // 21: Furnace Front
    this.paintFurnaceFront(5, 2);
    // 22: Chest Top
    this.paintChestTop(6, 2);
    // 23: Chest Side
    this.paintChestSide(7, 2);

    // Row 3
    // 24: Bookshelf Side
    this.paintBookshelf(0, 3);
    // 25: TNT Top
    this.paintTNTTop(1, 3);
    // 26: TNT Side
    this.paintTNTSide(2, 3);
    // 27: TNT Bottom
    this.paintTNTBottom(3, 3);
    // 28: Obsidian
    this.paintObsidian(4, 3);
    // 29: Snow Block
    this.paintSnow(5, 3);
    // 30: Ice
    this.paintIce(6, 3);
    // 31: Cactus Top
    this.paintCactusTop(7, 3);

    // Row 4
    // 32: Cactus Side
    this.paintCactusSide(0, 4);
    // 33: Clay
    this.paintClay(1, 4);
    // 34: Mossy Cobblestone
    this.paintMossy(2, 4);
    // 35: Torch
    this.paintTorch(3, 4);
    // 36: Lava
    this.paintLava(4, 4);
    // 37: White Concrete
    this.paintSolidNoise(5, 4, ['#d4d9db', '#cfd5d6', '#c8cecf']);
    // 38: Black Concrete
    this.paintSolidNoise(6, 4, ['#15161a', '#1b1d22', '#202228']);
    // 39: Yellow Concrete
    this.paintSolidNoise(7, 4, ['#f0af15', '#e4a412', '#f7b924']);

    // Row 5 (40..47)
    // 40: Red Concrete
    this.paintSolidNoise(0, 5, ['#912323', '#841f1f', '#9e2828']);
    // 41: Stone Bricks
    this.paintStoneBricks(1, 5, false);
    // 42: Cracked Stone Bricks
    this.paintStoneBricks(2, 5, true);
    // 43: Smooth Stone
    this.paintSmoothBlock(3, 5, '#9d9d9d', '#b8b8b8', '#7e7e7e');
    // 44: Iron Block
    this.paintSmoothBlock(4, 5, '#dcdcdc', '#f2f2f2', '#a8a8a8');
    // 45: Gold Block
    this.paintSmoothBlock(5, 5, '#f4cc3b', '#fff078', '#c69318');
    // 46: Diamond Block
    this.paintSmoothBlock(6, 5, '#59e8de', '#9ef9f3', '#27b0a6');
    // 47: Emerald Block
    this.paintSmoothBlock(7, 5, '#2ed662', '#7ef29d', '#138a36');

    // Row 6 (48..55)
    // 48: Lapis Block
    this.paintSolidNoise(0, 6, ['#1e429f', '#2751b8', '#173582']);
    // 49: Redstone Block
    this.paintSmoothBlock(1, 6, '#aa1919', '#dd3333', '#6b0a0a');
    // 50: Coal Block
    this.paintSolidNoise(2, 6, ['#151515', '#1f1f1f', '#101010']);
    // 51: Slime Block
    this.paintSmoothBlock(3, 6, '#74c257', '#9ae07d', '#498b34');
    // 52: Honey Block
    this.paintSmoothBlock(4, 6, '#f0a629', '#ffd166', '#b87210');
    // 53: Redstone Ore
    this.paintOre(5, 6, '#ef2323', '#a60f0f');
    // 54: Sea Lantern / Lantern
    this.paintSmoothBlock(6, 6, '#a4e3da', '#e6fffb', '#529c91');
    // 55: Glowstone
    this.paintSolidNoise(7, 6, ['#f5b851', '#ffe082', '#d18224', '#fff3c4']);

    // Row 7 (56..63)
    // 56: Quartz Block
    this.paintSmoothBlock(0, 7, '#ece6de', '#f7f4ef', '#d1c8bc');
    // 57: Sandstone
    this.paintSolidNoise(1, 7, ['#e0d3a1', '#d6c791', '#eae0b8']);
    // 58: Red Sandstone
    this.paintSolidNoise(2, 7, ['#ba6227', '#ab541b', '#c97035']);
    // 59: Stained Glass Cyan
    this.paintStainedGlass(3, 7, '#4fd1e8');
    // 60: Stained Glass Red
    this.paintStainedGlass(4, 7, '#e04f4f');
    // 61: Netherrack
    this.paintSolidNoise(5, 7, ['#6e2b2b', '#5b2020', '#823838', '#4f1818']);
    // 62: Poppy Flower
    this.paintFlower(6, 7, '#ef4444');
    // 63: Dandelion / Orchid
    this.paintFlower(7, 7, '#facc15');
  }

  private static paintSolidNoise(tx: number, ty: number, palette: string[]) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, palette[Math.floor(Math.random() * palette.length)]);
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
        const isCrack = cracked && ((x + y === 10 && x > 3 && x < 9) || (x === 11 && y > 9 && y < 14));
        const color = isMortar ? '#555555' : isCrack ? '#404040' : (x + y) % 5 === 0 ? '#858585' : '#767676';
        this.drawPixel(tx, ty, x, y, color);
      }
    }
  }

  private static paintSmoothBlock(tx: number, ty: number, base: string, highlight: string, border: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || y === 0 || x === 15 || y === 15;
        const isInner = x === 1 || y === 1;
        this.drawPixel(tx, ty, x, y, isBorder ? border : isInner ? highlight : base);
      }
    }
  }

  private static paintStainedGlass(tx: number, ty: number, tint: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || y === 0 || x === 15 || y === 15;
        const isGlint = (x === 3 && y === 3) || (x === 4 && y === 4) || (x === 11 && y === 11);
        if (isBorder || isGlint) {
          this.drawPixel(tx, ty, x, y, isGlint ? '#ffffff' : tint);
        } else {
          this.ctx.fillStyle = tint + '55';
          const px = Math.floor(x * (TILE_SIZE / 16));
          const py = Math.floor(y * (TILE_SIZE / 16));
          const sz = Math.ceil(TILE_SIZE / 16);
          this.ctx.fillRect(tx * TILE_SIZE + px, ty * TILE_SIZE + py, sz, sz);
        }
      }
    }
  }

  private static paintFlower(tx: number, ty: number, petal: string) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isStem = x >= 7 && x <= 8 && y >= 7 && y <= 15;
        const isPetal = x >= 5 && x <= 10 && y >= 2 && y <= 7;
        const isCenter = x >= 7 && x <= 8 && y >= 4 && y <= 5;
        if (isCenter) this.drawPixel(tx, ty, x, y, '#fef08a');
        else if (isPetal) this.drawPixel(tx, ty, x, y, petal);
        else if (isStem) this.drawPixel(tx, ty, x, y, '#3f7a24');
      }
    }
  }

  private static paintGrassTop(tx: number, ty: number) {
    const greens = ['#33631d', '#3b7022', '#447e28', '#2a5217', '#4d8c2e'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const c = greens[Math.floor(Math.random() * greens.length)];
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintGrassSide(tx: number, ty: number) {
    const dirts = ['#69482e', '#573a23', '#472f1b', '#735035'];
    const greens = ['#33631d', '#3c7123', '#49852b'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const grassH = 3 + (Math.sin(x * 1.5) > 0 ? 1 : 0) + (x % 3 === 0 ? 1 : 0);
        if (y < grassH) {
          this.drawPixel(tx, ty, x, y, greens[Math.floor(Math.random() * greens.length)]);
        } else {
          this.drawPixel(tx, ty, x, y, dirts[Math.floor(Math.random() * dirts.length)]);
        }
      }
    }
  }

  private static paintDirt(tx: number, ty: number) {
    const dirts = ['#68472e', '#5b3d26', '#4d331f', '#735035', '#422a18'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, dirts[Math.floor(Math.random() * dirts.length)]);
      }
    }
  }

  private static paintStone(tx: number, ty: number) {
    const stones = ['#5e6065', '#686a70', '#53555a', '#707278', '#484a4f', '#62646a'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, stones[Math.floor(Math.random() * stones.length)]);
      }
    }
  }

  private static paintCobblestone(tx: number, ty: number) {
    const base = ['#4c4e52', '#595b60', '#67696e', '#3e4044', '#707278', '#333539'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = (x % 4 === 0 && y % 3 !== 0) || (y % 4 === 0 && x % 3 !== 0);
        const c = isBorder ? '#252629' : base[Math.floor(Math.random() * base.length)];
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintWoodTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = x - 7.5;
        const dy = y - 7.5;
        const dist = Math.sqrt(dx * dx + dy * dy);
        let c = '#87663a';
        if (dist > 6.8) c = '#382916';
        else if (dist > 4.5 && dist < 5.8) c = '#6e522b';
        else if (dist > 2.0 && dist < 3.2) c = '#785a31';
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintWoodSide(tx: number, ty: number) {
    const barks = ['#332413', '#45331d', '#543e24', '#291c0e'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const streak = Math.sin(x * 1.8 + y * 0.1) > 0 ? 1 : 0;
        const c = streak ? barks[Math.floor(Math.random() * 2)] : barks[2 + Math.floor(Math.random() * 2)];
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintLeaves(tx: number, ty: number) {
    const greens = ['#1c4510', '#255716', '#2e691c', '#13300a', '#377823'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const c = greens[Math.floor(Math.random() * greens.length)];
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintSand(tx: number, ty: number) {
    const sands = ['#c4b078', '#ceb980', '#b8a36b', '#d6c38c', '#ac975f'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, sands[Math.floor(Math.random() * sands.length)]);
      }
    }
  }

  private static paintGravel(tx: number, ty: number) {
    const gravels = ['#5e5a59', '#6b6665', '#4f4b4a', '#75706e', '#403d3c'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, gravels[Math.floor(Math.random() * gravels.length)]);
      }
    }
  }

  private static paintWater(tx: number, ty: number) {
    const blues = ['#082c66', '#0b3880', '#062252', '#0f4496', '#1450ab'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, blues[Math.floor(Math.random() * blues.length)]);
      }
    }
  }

  private static paintGlass(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = x === 0 || x === 15 || y === 0 || y === 15;
        const isReflection = (x + y === 8 || x + y === 9) && x > 2 && x < 12;
        const c = isBorder ? '#9ec6d4' : isReflection ? '#e2f3fa' : '#356378';
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintBedrock(tx: number, ty: number) {
    const bed = ['#070707', '#181818', '#2c2c2c', '#454545', '#5a5a5a', '#111111'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const idx = ((x * 7 + y * 13 + ((x * y) % 5)) + Math.floor(Math.random() * 3)) % bed.length;
        this.drawPixel(tx, ty, x, y, bed[idx]);
      }
    }
  }

  private static paintPlanks(tx: number, ty: number) {
    const woods = ['#805e34', '#8c693c', '#70512b', '#967142'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBorder = y % 4 === 0 || ((y < 4 || (y >= 8 && y < 12)) && x === 7) || ((y >= 4 && y < 8) || y >= 12) && x === 11;
        const c = isBorder ? '#452f15' : woods[Math.floor(Math.random() * woods.length)];
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintBricks(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isMortar = y % 4 === 0 || ((y < 4 || (y >= 8 && y < 12)) && x % 8 === 0) || (((y >= 4 && y < 8) || y >= 12) && (x + 4) % 8 === 0);
        const c = isMortar ? '#96877a' : '#802b20';
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintOre(tx: number, ty: number, oreColor: string, oreDark: string) {
    this.paintStone(tx, ty);
    const spots = [[3, 4], [4, 4], [3, 5], [11, 3], [12, 3], [7, 8], [8, 8], [8, 9], [4, 11], [5, 12], [11, 12], [12, 11]];
    spots.forEach(([x, y]) => {
      this.drawPixel(tx, ty, x, y, oreColor);
      if (Math.random() > 0.4) this.drawPixel(tx, ty, x + 1, y, oreDark);
    });
  }

  private static paintCraftingTop(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 3; y < 13; y++) {
      for (let x = 3; x < 13; x++) {
        const isGrid = x === 6 || x === 9 || y === 6 || y === 9;
        if (isGrid) this.drawPixel(tx, ty, x, y, '#4a331a');
      }
    }
  }

  private static paintCraftingSide(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        if (x === 4 || x === 11 || y === 4 || y === 11) this.drawPixel(tx, ty, x, y, '#2e1c0d');
      }
    }
  }

  private static paintFurnaceFront(tx: number, ty: number) {
    this.paintCobblestone(tx, ty);
    // Opening
    for (let y = 8; y < 13; y++) {
      for (let x = 4; x < 12; x++) {
        this.drawPixel(tx, ty, x, y, '#1c1b1a');
      }
    }
  }

  private static paintChestTop(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 1; y < 15; y++) {
      for (let x = 1; x < 15; x++) {
        if (x === 1 || x === 14 || y === 1 || y === 14) this.drawPixel(tx, ty, x, y, '#332111');
      }
    }
  }

  private static paintChestSide(tx: number, ty: number) {
    this.paintPlanks(tx, ty);
    for (let y = 6; y < 8; y++) {
      for (let x = 7; x < 9; x++) {
        this.drawPixel(tx, ty, x, y, '#dedede'); // Latch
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
          this.drawPixel(tx, ty, x, y, c);
        }
      }
    }
  }

  private static paintTNTTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isCenter = Math.abs(x - 7.5) < 3 && Math.abs(y - 7.5) < 3;
        const c = isCenter ? '#4a4a4a' : '#c73024';
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintTNTSide(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isBand = y >= 5 && y <= 9;
        const c = isBand ? '#f7f7f7' : '#c73024';
        this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintTNTBottom(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, '#b02a20');
      }
    }
  }

  private static paintObsidian(tx: number, ty: number) {
    const ob = ['#151021', '#1f1633', '#100c19', '#2a1f42', '#362457'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, ob[Math.floor(Math.random() * ob.length)]);
      }
    }
  }

  private static paintSnow(tx: number, ty: number) {
    const sn = ['#dbe8f4', '#cfe0f0', '#e8f2fb', '#c3d6e8'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, sn[Math.floor(Math.random() * sn.length)]);
      }
    }
  }

  private static paintIce(tx: number, ty: number) {
    const ic = ['#5a93cc', '#6da7de', '#4d84bd', '#7eb6eb'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, ic[Math.floor(Math.random() * ic.length)]);
      }
    }
  }

  private static paintCactusTop(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, '#385c19');
      }
    }
  }

  private static paintCactusSide(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isThorn = (x % 4 === 0 && y % 4 === 0);
        this.drawPixel(tx, ty, x, y, isThorn ? '#162b06' : '#426b1d');
      }
    }
  }

  private static paintClay(tx: number, ty: number) {
    const cl = ['#848a94', '#767b85', '#9096a1', '#6d727c'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, cl[Math.floor(Math.random() * cl.length)]);
      }
    }
  }

  private static paintMossy(tx: number, ty: number) {
    this.paintCobblestone(tx, ty);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (Math.random() > 0.65) this.drawPixel(tx, ty, x, y, '#385c1b');
      }
    }
  }

  private static paintTorch(tx: number, ty: number) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const isStick = x >= 7 && x <= 8 && y >= 6 && y <= 15;
        const isHead = x >= 6 && x <= 9 && y >= 3 && y <= 5;
        const c = isHead ? '#ffaa00' : isStick ? '#593f22' : '#00000000';
        if (c !== '#00000000') this.drawPixel(tx, ty, x, y, c);
      }
    }
  }

  private static paintLava(tx: number, ty: number) {
    const lavas = ['#b82b04', '#d1430a', '#e36414', '#f0871d', '#961e00'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        this.drawPixel(tx, ty, x, y, lavas[Math.floor(Math.random() * lavas.length)]);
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

    // Ensure atlas exists so we can sample block tiles cleanly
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

    // Map block-like items directly to atlas tiles for authentic 3D-block thumbnails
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

    // Tools & Weapons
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
      // Metal bucket body
      ctx.fillStyle = '#64748b';
      ctx.fillRect(7, 10, 18, 16);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(8, 11, 16, 13);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(10, 13, 12, 11);
      // Rim & handle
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

    // Fallback colored swatch with subtle border for any custom/wool/terracotta id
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

