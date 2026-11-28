/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { BlockType } from './types';
import { Chunk } from './chunk';
import { SimplexNoise } from './noise';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, CHUNK_HEIGHT, SEA_LEVEL } from './constants';
import { TextureManager } from './textures';

export class VoxelWorld {
  public scene: THREE.Scene;
  public seed: number;
  public chunks: Map<string, Chunk> = new Map();
  public modifiedBlocks: Map<string, BlockType> = new Map();
  public noise: SimplexNoise;
  public atlasTexture: THREE.CanvasTexture;
  public solidMaterial: THREE.MeshStandardMaterial;
  public waterMaterial: THREE.MeshStandardMaterial;
  public timeUniform = { value: 0 };
  public windUniform = { value: 0 };
  private rayDir = new THREE.Vector3();
  private rayCur = new THREE.Vector3();
  private fluidQueue: { x: number; y: number; z: number; type: BlockType.WATER | BlockType.LAVA; spread: number }[] = [];
  private fluidQueuedKeys: Set<string> = new Set();
  private fluidAccum = 0;
  private fluidTickCount = 0;

  constructor(scene: THREE.Scene, seed: number = 42817) {
    this.scene = scene;
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.atlasTexture = TextureManager.getAtlasTexture();

    this.solidMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.03,
      envMapIntensity: 0.18,
    });

    this.waterMaterial = new THREE.MeshStandardMaterial({
      color: 0x072352,
      roughness: 0.12,
      metalness: 0.14,
      envMapIntensity: 0.78,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.waterMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.vertexShader =
        `uniform float uTime;\nvarying vec3 vWaterWorldPos;\n` +
        shader.vertexShader
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vec4 wpTmp = modelMatrix * vec4(position, 1.0);
            float waveA = sin(wpTmp.x * 1.4 + uTime * 2.1) * cos(wpTmp.z * 1.2 + uTime * 1.7);
            float waveB = sin((wpTmp.x + wpTmp.z) * 2.3 - uTime * 2.8);
            if (normal.y > 0.5) {
              transformed.y += waveA * 0.045 + waveB * 0.02;
            }
            vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
          );

      shader.fragmentShader =
        `uniform float uTime;\nvarying vec3 vWaterWorldPos;\n` +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float c1 = sin(vWaterWorldPos.x * 2.8 + uTime * 2.4 + cos(vWaterWorldPos.z * 2.4 - uTime * 1.9));
          float c2 = cos(vWaterWorldPos.z * 3.1 - uTime * 2.1 + sin(vWaterWorldPos.x * 2.1 + uTime * 1.5));
          float caustic = smoothstep(0.55, 1.0, (c1 + c2) * 0.5 + 0.35);
          vec3 deepBlue = vec3(0.012, 0.075, 0.25);
          vec3 crestCyan = vec3(0.045, 0.22, 0.48);
          diffuseColor.rgb = mix(deepBlue, crestCyan, caustic * 0.42);`
        ).replace(
          '#include <dithering_fragment>',
          `vec3 viewVec = normalize(cameraPosition - vWaterWorldPos);
          float fresnel = pow(1.0 - max(abs(viewVec.y), 0.0), 3.0);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.22, 0.42, 0.68), fresnel * 0.26);
          gl_FragColor.a = clamp(0.80 + fresnel * 0.15, 0.78, 0.96);
          #include <dithering_fragment>`
        );
    };
  }

  public updateShaders(elapsedSec: number) {
    this.timeUniform.value = elapsedSec;
  }

  public setSeed(seed: number) {
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
  }

  public chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public blockKey(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  public getBlock(x: number, y: number, z: number): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR;

    if (this.modifiedBlocks.size > 0) {
      const mod = this.modifiedBlocks.get(`${x},${y},${z}`);
      if (mod !== undefined) return mod;
    }

    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const chunk = this.chunks.get(`${cx},${cz}`);
    if (!chunk) return BlockType.AIR;

    const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
    const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
    return chunk.getBlock(lx, y, lz);
  }

  public resetFluidSimulation() {
    this.fluidQueue.length = 0;
    this.fluidQueuedKeys.clear();
    this.fluidAccum = 0;
  }

  private enqueueFluidCell(
    x: number,
    y: number,
    z: number,
    type: BlockType.WATER | BlockType.LAVA,
    spread: number
  ) {
    if (y <= 0 || y >= CHUNK_HEIGHT) return;
    const key = `${x},${y},${z}`;
    if (this.fluidQueuedKeys.has(key)) return;
    if (this.fluidQueue.length >= 1600) return;
    this.fluidQueuedKeys.add(key);
    this.fluidQueue.push({ x, y, z, type, spread });
  }

  private writeBlockOnly(x: number, y: number, z: number, type: BlockType) {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    if (y === 0 && type !== BlockType.BEDROCK) return;

    this.modifiedBlocks.set(`${x},${y},${z}`, type);

    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const chunk = this.chunks.get(`${cx},${cz}`);
    if (chunk) {
      const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
      const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
      chunk.setBlock(lx, y, lz, type);

      // Mark adjacent chunk dirty when modifying boundary faces
      if (lx === 0) {
        const n = this.chunks.get(`${cx - 1},${cz}`);
        if (n) n.isDirty = true;
      } else if (lx === CHUNK_SIZE_X - 1) {
        const n = this.chunks.get(`${cx + 1},${cz}`);
        if (n) n.isDirty = true;
      }
      if (lz === 0) {
        const n = this.chunks.get(`${cx},${cz - 1}`);
        if (n) n.isDirty = true;
      } else if (lz === CHUNK_SIZE_Z - 1) {
        const n = this.chunks.get(`${cx},${cz + 1}`);
        if (n) n.isDirty = true;
      }
    }
  }

  public setBlock(x: number, y: number, z: number, type: BlockType) {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    this.writeBlockOnly(x, y, z, type);

    // Wake up fluid simulation on placed liquid OR any adjacent water/lava when a block is mined/modified
    if (type === BlockType.WATER || type === BlockType.LAVA) {
      this.enqueueFluidCell(x, y, z, type, 0);
    }

    const dirs: readonly [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (let i = 0; i < 6; i++) {
      const nx = x + dirs[i][0];
      const ny = y + dirs[i][1];
      const nz = z + dirs[i][2];
      const nb = this.getBlock(nx, ny, nz);
      if (nb === BlockType.WATER || nb === BlockType.LAVA) {
        this.enqueueFluidCell(nx, ny, nz, nb, 0);
      }
    }
  }

  /**
   * Cellular-automata fluid flow: processes a bounded budget per tick so mined blocks
   * adjacent to rivers/oceans or beneath waterfalls automatically fill smoothly at 60 FPS.
   */
  public stepFluids(
    dt: number,
    playerPos: THREE.Vector3,
    onLiquidReaction?: (x: number, y: number, z: number, resultBlock: BlockType) => void
  ): boolean {
    if (this.fluidQueue.length === 0) return false;
    this.fluidAccum += dt;
    if (this.fluidAccum < 0.14) return false;
    this.fluidAccum = 0;
    this.fluidTickCount++;

    const budget = Math.min(48, this.fluidQueue.length);
    let anyChanged = false;
    const horizDirs: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (let i = 0; i < budget; i++) {
      const cell = this.fluidQueue.shift()!;
      const key = `${cell.x},${cell.y},${cell.z}`;
      this.fluidQueuedKeys.delete(key);

      if (Math.abs(cell.x - playerPos.x) > 40 || Math.abs(cell.z - playerPos.z) > 40) {
        continue;
      }

      const cur = this.getBlock(cell.x, cell.y, cell.z);
      if (cur !== cell.type) continue;

      if (cell.type === BlockType.LAVA && this.fluidTickCount % 3 !== 0) {
        this.enqueueFluidCell(cell.x, cell.y, cell.z, cell.type, cell.spread);
        continue;
      }

      // 1. Flow straight downward into air (or react with opposite fluid below)
      let belowBlock: BlockType = BlockType.BEDROCK;
      if (cell.y > 1) {
        belowBlock = this.getBlock(cell.x, cell.y - 1, cell.z);
        if (belowBlock === BlockType.AIR) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, cell.type);
          this.enqueueFluidCell(cell.x, cell.y - 1, cell.z, cell.type, 0);
          anyChanged = true;
          continue; // Falls vertically first before fanning out over empty air
        } else if (cell.type === BlockType.WATER && belowBlock === BlockType.LAVA) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, BlockType.OBSIDIAN);
          onLiquidReaction?.(cell.x, cell.y - 1, cell.z, BlockType.OBSIDIAN);
          anyChanged = true;
        } else if (cell.type === BlockType.LAVA && belowBlock === BlockType.WATER) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, BlockType.STONE);
          onLiquidReaction?.(cell.x, cell.y - 1, cell.z, BlockType.STONE);
          anyChanged = true;
        }
      }

      // 2. Spread horizontally onto supported blocks or across ocean/lake surfaces
      const maxSpread = cell.type === BlockType.LAVA ? 3 : cell.y <= SEA_LEVEL ? 12 : 7;
      if (cell.spread < maxSpread) {
        for (let d = 0; d < 4; d++) {
          const nx = cell.x + horizDirs[d][0];
          const nz = cell.z + horizDirs[d][1];
          const nb = this.getBlock(nx, cell.y, nz);
          if (nb === BlockType.AIR) {
            this.writeBlockOnly(nx, cell.y, nz, cell.type);
            this.enqueueFluidCell(nx, cell.y, nz, cell.type, cell.spread + 1);
            anyChanged = true;
          } else if (
            (cell.type === BlockType.WATER && nb === BlockType.LAVA) ||
            (cell.type === BlockType.LAVA && nb === BlockType.WATER)
          ) {
            this.writeBlockOnly(nx, cell.y, nz, BlockType.COBBLESTONE);
            onLiquidReaction?.(nx, cell.y, nz, BlockType.COBBLESTONE);
            anyChanged = true;
          }
        }
      }
    }

    if (anyChanged) {
      this.rebuildDirtyChunks(4);
    }
    return anyChanged;
  }

  public rebuildDirtyChunks(maxChunks: number = Infinity) {
    let built = 0;
    for (const chunk of this.chunks.values()) {
      if (chunk.isDirty) {
        chunk.buildMesh(
          (nx, ny, nz) => this.getBlock(nx, ny, nz),
          this.solidMaterial,
          this.waterMaterial
        );
        built++;
        if (built >= maxChunks) break;
      }
    }
  }

  public generateChunkData(cx: number, cz: number): Chunk {
    const chunk = new Chunk(this.scene, cx, cz);
    const wx0 = cx * CHUNK_SIZE_X;
    const wz0 = cz * CHUNK_SIZE_Z;
    const hasMods = this.modifiedBlocks.size > 0;

    for (let lz = 0; lz < CHUNK_SIZE_Z; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE_X; lx++) {
        const wx = wx0 + lx;
        const wz = wz0 + lz;

        const nBase = this.noise.fbm2D(wx * 0.008, wz * 0.008, 4);
        const nMountain = Math.max(0, this.noise.noise2D(wx * 0.02, wz * 0.02)) * 14;
        const height = Math.floor(SEA_LEVEL + 4 + nBase * 18 + nMountain);

        chunk.setBlock(lx, 0, lz, BlockType.BEDROCK);

        const maxColumnY = Math.max(height, SEA_LEVEL);
        for (let y = 1; y <= maxColumnY && y < CHUNK_HEIGHT; y++) {
          const bedrockHash = Math.abs(Math.sin(wx * 12.9898 + y * 78.233 + wz * 37.719 + this.seed * 0.01));
          if (y <= 4 && bedrockHash > y * 0.21) {
            chunk.setBlock(lx, y, lz, BlockType.BEDROCK);
          } else if (y < height - 4) {
            const oreRoll = Math.sin(wx * 11 + y * 7 + wz * 13);
            if (y < 16 && oreRoll > 0.88) {
              chunk.setBlock(lx, y, lz, BlockType.DIAMOND_ORE);
            } else if (y < 28 && oreRoll > 0.82) {
              chunk.setBlock(lx, y, lz, BlockType.GOLD_ORE);
            } else if (y < 45 && oreRoll > 0.72) {
              chunk.setBlock(lx, y, lz, BlockType.IRON_ORE);
            } else if (oreRoll > 0.65) {
              chunk.setBlock(lx, y, lz, BlockType.COAL_ORE);
            } else {
              chunk.setBlock(lx, y, lz, BlockType.STONE);
            }
          } else if (y < height) {
            chunk.setBlock(lx, y, lz, BlockType.DIRT);
          } else if (y === height) {
            if (height <= SEA_LEVEL + 1) {
              chunk.setBlock(lx, y, lz, BlockType.SAND);
            } else if (height > 52) {
              chunk.setBlock(lx, y, lz, BlockType.SNOW);
            } else {
              chunk.setBlock(lx, y, lz, BlockType.GRASS);
            }
          } else if (y <= SEA_LEVEL && y > height) {
            chunk.setBlock(lx, y, lz, BlockType.WATER);
          }
        }

        // Procedural Trees on grass
        if (
          height > SEA_LEVEL + 1 &&
          height < 48 &&
          wx % 7 === 0 &&
          wz % 7 === 0 &&
          Math.abs(this.noise.noise2D(wx, wz)) > 0.35
        ) {
          const treeH = 5;
          for (let th = 1; th <= treeH; th++) {
            chunk.setBlock(lx, height + th, lz, BlockType.OAK_WOOD);
          }
          for (let ox = -2; ox <= 2; ox++) {
            for (let oz = -2; oz <= 2; oz++) {
              for (let oy = treeH - 1; oy <= treeH + 1; oy++) {
                if (Math.abs(ox) === 2 && Math.abs(oz) === 2 && oy === treeH + 1) continue;
                const leafX = lx + ox;
                const leafZ = lz + oz;
                if (leafX >= 0 && leafX < CHUNK_SIZE_X && leafZ >= 0 && leafZ < CHUNK_SIZE_Z) {
                  if (chunk.getBlock(leafX, height + oy, leafZ) === BlockType.AIR) {
                    chunk.setBlock(leafX, height + oy, leafZ, BlockType.OAK_LEAVES);
                  }
                }
              }
            }
          }
        }

        // Re-apply persisted modifications inside newly generated chunk
        if (hasMods) {
          for (let y = 1; y < CHUNK_HEIGHT; y++) {
            const mod = this.modifiedBlocks.get(`${wx},${y},${wz}`);
            if (mod !== undefined) {
              chunk.setBlock(lx, y, lz, mod);
            }
          }
        }
      }
    }

    return chunk;
  }

  public generateInitialWorld(centerX: number, centerZ: number, radius: number = 3) {
    const centerCx = Math.floor(centerX / CHUNK_SIZE_X);
    const centerCz = Math.floor(centerZ / CHUNK_SIZE_Z);

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx},${cz}`;
        if (!this.chunks.has(key)) {
          const chunk = this.generateChunkData(cx, cz);
          this.chunks.set(key, chunk);
        }
      }
    }

    this.rebuildDirtyChunks();
  }

  /**
   * Streams up to 2 nearest missing chunks per frame and disposes far chunks
   * so movement across terrain stays smooth without main-thread frame hitches.
   */
  public updateChunksAroundPlayer(playerX: number, playerZ: number, radius: number = 3) {
    const centerCx = Math.floor(playerX / CHUNK_SIZE_X);
    const centerCz = Math.floor(playerZ / CHUNK_SIZE_Z);

    // Collect missing chunks within radius sorted nearest-first
    const missing: { cx: number; cz: number; distSq: number }[] = [];
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx},${cz}`;
        if (!this.chunks.has(key)) {
          missing.push({ cx, cz, distSq: dx * dx + dz * dz });
        }
      }
    }

    if (missing.length > 0) {
      missing.sort((a, b) => a.distSq - b.distSq);
      const batch = Math.min(2, missing.length);
      for (let i = 0; i < batch; i++) {
        const { cx, cz } = missing[i];
        const chunk = this.generateChunkData(cx, cz);
        this.chunks.set(`${cx},${cz}`, chunk);
      }
      this.rebuildDirtyChunks(3);
    }

    // Unload distant chunks beyond radius + 3
    const unloadDist = radius + 3;
    for (const [key, chunk] of this.chunks.entries()) {
      if (Math.abs(chunk.cx - centerCx) > unloadDist || Math.abs(chunk.cz - centerCz) > unloadDist) {
        chunk.dispose();
        this.chunks.delete(key);
      }
    }
  }

  public findHighestSolidY(x: number, z: number): number {
    for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
      const b = this.getBlock(x, y, z);
      if (b !== BlockType.AIR && b !== BlockType.WATER) {
        return y;
      }
    }
    return 30;
  }

  public findSafeDryLandSpawn(targetX: number, targetZ: number): { x: number; y: number; z: number } {
    const tx = Math.floor(targetX);
    const tz = Math.floor(targetZ);
    for (let r = 0; r <= 32; r += 2) {
      for (let dx = -r; dx <= r; dx += 2) {
        for (let dz = -r; dz <= r; dz += 2) {
          const x = tx + dx;
          const z = tz + dz;
          const y = this.findHighestSolidY(x, z);
          if (y > SEA_LEVEL && this.getBlock(x, y, z) !== BlockType.WATER) {
            return { x, y: y + 1, z };
          }
        }
      }
    }
    return { x: tx, y: 35, z: tz };
  }

  public raycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number = 6.0,
    includeLiquids: boolean = false
  ): {
    hit: boolean;
    x: number;
    y: number;
    z: number;
    block: BlockType;
    normal: [number, number, number];
    distance: number;
  } {
    this.rayDir.copy(direction).normalize();
    const step = 0.08;
    let dist = 0;
    this.rayCur.copy(origin);
    let lastX = Math.floor(this.rayCur.x);
    let lastY = Math.floor(this.rayCur.y);
    let lastZ = Math.floor(this.rayCur.z);

    while (dist <= maxDistance) {
      this.rayCur.addScaledVector(this.rayDir, step);
      dist += step;

      const bx = Math.floor(this.rayCur.x);
      const by = Math.floor(this.rayCur.y);
      const bz = Math.floor(this.rayCur.z);

      if (bx !== lastX || by !== lastY || bz !== lastZ) {
        const block = this.getBlock(bx, by, bz);
        const isHit = includeLiquids
          ? block !== BlockType.AIR
          : block !== BlockType.AIR && block !== BlockType.WATER;
        if (isHit) {
          return {
            hit: true,
            x: bx,
            y: by,
            z: bz,
            block,
            normal: [lastX - bx, lastY - by, lastZ - bz],
            distance: dist,
          };
        }
        lastX = bx;
        lastY = by;
        lastZ = bz;
      }
    }

    return { hit: false, x: 0, y: 0, z: 0, block: BlockType.AIR, normal: [0, 1, 0], distance: maxDistance };
  }
}
