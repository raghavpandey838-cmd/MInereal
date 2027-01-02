/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';

/** Deterministic hash returning [0, 1). Identical across browser and Node. */
function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 10000) / 10000;
}

function hexToRgb(hex: string | number): [number, number, number] {
  if (typeof hex === 'number') {
    return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  }
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const v = parseInt(clean, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export type ProceduralPattern =
  | 'wood'
  | 'metal'
  | 'stone'
  | 'fabric'
  | 'quilt'
  | 'terracotta'
  | 'soil'
  | 'leather'
  | 'wax'
  | 'foliage'
  | 'tire'
  | 'paint'
  | 'bone'
  | 'scales'
  | 'sculk'
  | 'fur'
  | 'wool'
  | 'feathers'
  | 'hide_spotted'
  | 'creeper_skin'
  | 'zombie_skin'
  | 'tunic'
  | 'denim'
  | 'chitin'
  | 'brass';

function makeDataTexture(data: Uint8Array, size: number, isSrgb: boolean, repeat = true): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generate a crisp 16x16 pixel-art albedo DataTexture + matching bump/height DataTexture.
 * Pure typed-array synthesis works identically in WebGL2 browsers and headless Node tests.
 */
export function buildProceduralTexturePair(
  pattern: ProceduralPattern,
  baseHex: string | number,
  seed: number = 1
): { map: THREE.DataTexture; bumpMap: THREE.DataTexture } {
  const S = 16;
  const rgba = new Uint8Array(S * S * 4);
  const bump = new Uint8Array(S * S * 4);
  const [br, bg, bb] = hexToRgb(baseHex);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const n = hash2(x, y, seed);
      let shade = 1.0;
      let h = 128;
      let r = br;
      let g = bg;
      let b = bb;

      switch (pattern) {
        case 'wood': {
          const plankEdge = y === 0 || y === 8;
          const fiber = Math.sin(x * 0.65 + Math.cos(y * 1.4 + seed) * 1.2) * 0.08;
          const knot = (x === 5 && y === 4) || (x === 12 && y === 12);
          shade = plankEdge ? 0.66 : knot ? 0.72 : 0.94 + fiber + (n - 0.5) * 0.14;
          h = plankEdge ? 40 : knot ? 70 : 145 + (fiber * 140) + (n - 0.5) * 30;
          break;
        }
        case 'metal': {
          const border = x === 0 || y === 0 || x === 15 || y === 15;
          const rivet = (x === 2 && y === 2) || (x === 13 && y === 2) || (x === 2 && y === 13) || (x === 13 && y === 13);
          const brush = ((y % 3 === 0) ? 0.05 : -0.02);
          shade = border ? 0.74 : rivet ? 1.18 : 0.96 + brush + (n - 0.5) * 0.08;
          h = border ? 60 : rivet ? 235 : 140 + (n - 0.5) * 20;
          break;
        }
        case 'brass': {
          const hammer = ((x * 3 + y * 5) % 7 === 0) ? -0.08 : 0.03;
          const hi = (x === 1 || y === 1) ? 0.14 : 0;
          shade = 0.96 + hammer + hi + (n - 0.5) * 0.12;
          h = 135 + hammer * 250 + (n - 0.5) * 35;
          break;
        }
        case 'stone': {
          const seam = y === 0 || y === 8 || (y < 8 && x === 0) || (y >= 8 && x === 8);
          shade = seam ? 0.68 : 0.92 + (n - 0.5) * 0.22;
          h = seam ? 45 : 145 + (n - 0.5) * 75;
          break;
        }
        case 'fabric': {
          const weave = ((x + y) & 1) === 0 ? 0.05 : -0.05;
          shade = 0.96 + weave + (n - 0.5) * 0.08;
          h = 128 + weave * 380 + (n - 0.5) * 24;
          break;
        }
        case 'quilt': {
          const stitch = ((x % 4 === 0) || (y % 4 === 0)) && ((x + y) & 1) === 0;
          const fold = y < 2 ? 1.12 : 1.0;
          shade = stitch ? 0.80 : fold * (0.96 + (n - 0.5) * 0.10);
          h = stitch ? 65 : 165 + (n - 0.5) * 26;
          break;
        }
        case 'terracotta': {
          const band = y % 5 === 0 ? -0.06 : 0.02;
          shade = 0.95 + band + (n - 0.5) * 0.16;
          h = 135 + band * 240 + (n - 0.5) * 45;
          break;
        }
        case 'soil': {
          const clod = n > 0.82 ? 1.18 : n < 0.16 ? 0.68 : 0.92;
          shade = clod + (n - 0.5) * 0.16;
          h = n > 0.82 ? 210 : n < 0.16 ? 45 : 120 + (n - 0.5) * 60;
          break;
        }
        case 'leather': {
          const stitch = (x === 1 || x === 14 || y === 1 || y === 14) && ((x + y) % 2 === 0);
          shade = stitch ? 0.66 : 0.94 + (n - 0.5) * 0.18;
          h = stitch ? 70 : 132 + (n - 0.5) * 48;
          break;
        }
        case 'wax': {
          const drip = y < 3 && (x % 4 === 1 || x % 4 === 2);
          shade = drip ? 1.10 : 0.96 + (n - 0.5) * 0.08;
          h = drip ? 205 : 135 + (n - 0.5) * 18;
          break;
        }
        case 'foliage': {
          const vein = (x + y) % 5 === 0;
          shade = vein ? 0.76 : 0.96 + (n - 0.5) * 0.24;
          h = vein ? 85 : 155 + (n - 0.5) * 60;
          break;
        }
        case 'tire': {
          const tread = (y % 4 === 0) || ((x + (y >> 2)) % 4 === 0);
          shade = tread ? 0.68 : 1.05 + (n - 0.5) * 0.08;
          h = tread ? 50 : 190 + (n - 0.5) * 20;
          break;
        }
        case 'paint': {
          const flake = n > 0.90 ? 1.12 : n < 0.08 ? 0.92 : 1.0;
          shade = flake;
          h = 128 + (n - 0.5) * 10;
          break;
        }
        case 'bone': {
          const seam = (x === 0 || y === 7) && n > 0.45;
          shade = seam ? 0.78 : 0.98 + (n - 0.5) * 0.14;
          h = seam ? 80 : 150 + (n - 0.5) * 30;
          break;
        }
        case 'scales': {
          const edge = (x % 4 === 0) || ((y + ((x >> 2) & 1) * 2) % 4 === 0);
          shade = edge ? 0.66 : 1.04 + (n - 0.5) * 0.18;
          h = edge ? 60 : 185 + (n - 0.5) * 35;
          break;
        }
        case 'sculk': {
          const spot = hash2(x >> 1, y >> 1, seed + 17) > 0.76;
          if (spot) { r = 14; g = 145; b = 178; shade = 0.85 + n * 0.35; h = 190; }
          else { shade = 0.86 + (n - 0.5) * 0.28; h = 110 + (n - 0.5) * 60; }
          break;
        }
        case 'fur': {
          const streak = Math.sin(x * 1.9 + y * 0.35) * 0.08;
          shade = 0.92 + streak + (n - 0.5) * 0.22;
          h = 128 + streak * 260 + (n - 0.5) * 50;
          break;
        }
        case 'wool': {
          const puff = hash2(x >> 1, y >> 1, seed + 31);
          shade = 0.88 + puff * 0.20 + (n - 0.5) * 0.08;
          h = 95 + puff * 120 + (n - 0.5) * 20;
          break;
        }
        case 'feathers': {
          const tip = (y % 4 === 3) && (((x + (y >> 2) * 2) % 4) < 2);
          shade = tip ? 0.82 : 0.98 + (n - 0.5) * 0.08;
          h = tip ? 88 : 152 + (n - 0.5) * 22;
          break;
        }
        case 'hide_spotted': {
          const blotch = hash2(x >> 2, y >> 2, seed + 53);
          if (blotch > 0.62) { r = 232; g = 224; b = 212; shade = 0.95 + (n - 0.5) * 0.08; }
          else { shade = 0.90 + (n - 0.5) * 0.20; }
          h = 132 + (n - 0.5) * 32;
          break;
        }
        case 'creeper_skin': {
          const block = hash2(x >> 1, y >> 1, seed + 9);
          shade = block > 0.78 ? 1.24 : block < 0.22 ? 0.68 : 0.92 + (n - 0.5) * 0.28;
          h = 115 + (block - 0.5) * 90 + (n - 0.5) * 40;
          break;
        }
        case 'zombie_skin': {
          const blotch = hash2(x >> 1, y >> 1, seed + 41);
          shade = blotch > 0.75 ? 1.12 : blotch < 0.22 ? 0.76 : 0.94 + (n - 0.5) * 0.16;
          h = 128 + (blotch - 0.5) * 55 + (n - 0.5) * 30;
          break;
        }
        case 'tunic': {
          const tear = y >= 13 && (x % 3 === 0);
          shade = tear ? 0.68 : 0.94 + (n - 0.5) * 0.14;
          h = tear ? 60 : 140 + (n - 0.5) * 28;
          break;
        }
        case 'denim': {
          const twill = ((x + y * 2) % 3 === 0) ? 0.06 : -0.04;
          shade = 0.94 + twill + (n - 0.5) * 0.12;
          h = 130 + twill * 200 + (n - 0.5) * 24;
          break;
        }
        case 'chitin': {
          const band = y % 5 === 0;
          shade = band ? 0.72 : 1.0 + (n - 0.5) * 0.18;
          h = band ? 70 : 170 + (n - 0.5) * 34;
          break;
        }
      }

      rgba[idx] = clampByte(r * shade);
      rgba[idx + 1] = clampByte(g * shade);
      rgba[idx + 2] = clampByte(b * shade);
      rgba[idx + 3] = 255;

      const hb = clampByte(h);
      bump[idx] = hb;
      bump[idx + 1] = hb;
      bump[idx + 2] = hb;
      bump[idx + 3] = 255;
    }
  }

  return {
    map: makeDataTexture(rgba, S, true, true),
    bumpMap: makeDataTexture(bump, S, false, true),
  };
}

/**
 * Generates a crisp 16x16 front face texture for voxel mobs (eyes, brow, mouth/nose/snout)
 * so faces stay sharp without extra Z-offset geometry boxes.
 */
export function buildMobFaceTexture(kind: string, baseHex: string | number): THREE.DataTexture {
  const S = 16;
  const rgba = new Uint8Array(S * S * 4);
  const [br, bg, bb] = hexToRgb(baseHex);

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || x >= S || y < 0 || y >= S) return;
    // Flip Y once on CPU for flipY=false DataTexture (y=0 top of face)
    const fy = S - 1 - y;
    const i = (fy * S + x) * 4;
    rgba[i] = clampByte(r);
    rgba[i + 1] = clampByte(g);
    rgba[i + 2] = clampByte(b);
    rgba[i + 3] = 255;
  };
  const fillRect = (x0: number, y0: number, w: number, h: number, hex: string | number) => {
    const [r, g, b] = hexToRgb(hex);
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) setPx(x, y, r, g, b);
    }
  };

  // Textured base fill
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = hash2(x, y, 77);
      const s = 0.90 + n * 0.20;
      setPx(x, y, br * s, bg * s, bb * s);
    }
  }

  if (kind === 'creeper') {
    fillRect(2, 3, 4, 4, '#0b0b0b');
    fillRect(10, 3, 4, 4, '#0b0b0b');
    fillRect(6, 7, 4, 3, '#0b0b0b');
    fillRect(4, 9, 8, 4, '#0b0b0b');
    fillRect(4, 13, 2, 2, '#0b0b0b');
    fillRect(10, 13, 2, 2, '#0b0b0b');
  } else if (kind === 'zombie') {
    fillRect(0, 0, 16, 3, '#2d5721'); // mossy hair brow
    fillRect(2, 7, 4, 2, '#111827');
    fillRect(10, 7, 4, 2, '#111827');
    fillRect(6, 9, 4, 2, '#365a28'); // nose
    fillRect(5, 12, 6, 1, '#1e3218'); // mouth
  } else if (kind === 'skeleton') {
    fillRect(2, 6, 4, 3, '#18181b');
    fillRect(10, 6, 4, 3, '#18181b');
    fillRect(6, 9, 4, 2, '#3f3f46'); // nasal cavity
    fillRect(3, 12, 10, 2, '#27272a'); // grimace
    fillRect(5, 12, 1, 2, '#d4d4d8'); // teeth
    fillRect(8, 12, 1, 2, '#d4d4d8');
    fillRect(11, 12, 1, 2, '#d4d4d8');
  } else if (kind === 'pig') {
    fillRect(1, 6, 2, 2, '#ffffff');
    fillRect(3, 6, 2, 2, '#111827');
    fillRect(13, 6, 2, 2, '#ffffff');
    fillRect(11, 6, 2, 2, '#111827');
  } else if (kind === 'cow') {
    fillRect(0, 0, 6, 4, '#d6cfc4');
    fillRect(1, 6, 2, 2, '#f8fafc');
    fillRect(3, 6, 2, 2, '#111111');
    fillRect(13, 6, 2, 2, '#f8fafc');
    fillRect(11, 6, 2, 2, '#111111');
  } else if (kind === 'sheep') {
    fillRect(0, 0, 16, 3, '#f1f5f9'); // wool forehead
    fillRect(2, 6, 2, 2, '#ffffff');
    fillRect(4, 6, 2, 2, '#18181b');
    fillRect(12, 6, 2, 2, '#ffffff');
    fillRect(10, 6, 2, 2, '#18181b');
    fillRect(6, 10, 4, 3, '#e5a3a3'); // pink nose
  } else if (kind === 'chicken') {
    fillRect(3, 5, 2, 2, '#111827');
    fillRect(11, 5, 2, 2, '#111827');
  }

  return makeDataTexture(rgba, S, true, false);
}

/**
 * Generates a BoxGeometry with box-projected UVs scaled proportionally to world dimensions
 * so wood grain, brick, fabric, and stone never stretch across thin rails or wide planks.
 */
export function createProportionalBoxGeometry(
  w: number,
  h: number,
  d: number,
  uvScale: number = 1.0
): THREE.BoxGeometry {
  const geom = new THREE.BoxGeometry(w, h, d);
  const uv = geom.attributes.uv as THREE.BufferAttribute;
  // Face order in BoxGeometry: +X (d,h), -X (d,h), +Y (w,d), -Y (w,d), +Z (w,h), -Z (w,h)
  const faceDims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faceDims[f];
    const uMax = Math.max(0.05, su * uvScale);
    const vMax = Math.max(0.05, sv * uvScale);
    const base = f * 4;
    uv.setXY(base + 0, 0, vMax);
    uv.setXY(base + 1, uMax, vMax);
    uv.setXY(base + 2, 0, 0);
    uv.setXY(base + 3, uMax, 0);
  }
  uv.needsUpdate = true;
  return geom;
}

const sharedBoxCache = new Map<string, THREE.BoxGeometry>();

export function getCachedBoxGeometry(w: number, h: number, d: number, uvScale: number = 1.0): THREE.BoxGeometry {
  const key = `${w.toFixed(4)}_${h.toFixed(4)}_${d.toFixed(4)}_${uvScale.toFixed(2)}`;
  let g = sharedBoxCache.get(key);
  if (!g) {
    g = createProportionalBoxGeometry(w, h, d, uvScale);
    sharedBoxCache.set(key, g);
  }
  return g;
}

export function isCachedSharedGeometry(g: THREE.BufferGeometry): boolean {
  for (const cached of sharedBoxCache.values()) {
    if (cached === g) return true;
  }
  return false;
}
