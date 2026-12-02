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

function chunkHash(cx: number, cz: number): number {
  return (cx + 524288) * 1048576 + (cz + 524288);
}

function blockHash(x: number, y: number, z: number): number {
  return ((x + 524288) * 1048576 + (z + 524288)) * 128 + y;
}

export class VoxelWorld {
  public scene: THREE.Scene;
  public seed: number;
  public chunks: Map<string, Chunk> = new Map();
  public modifiedBlocks: Map<string, BlockType> = new Map();
  private chunkHashMap: Map<number, Chunk> = new Map();
  private modHashMap: Map<number, BlockType> = new Map();
  private modEntriesByChunk: Map<number, Map<number, BlockType>> = new Map();
  public onChunksGenerated?: (chunks: { cx: number; cz: number }[]) => void;

  public noise: SimplexNoise;
  public atlasTexture: THREE.CanvasTexture;
  public normalTexture: THREE.CanvasTexture;
  public roughnessTexture: THREE.CanvasTexture;
  public emissiveTexture: THREE.CanvasTexture;
  public solidMaterial: THREE.MeshStandardMaterial;
  public waterMaterial: THREE.MeshStandardMaterial;
  public timeUniform = { value: 0 };
  public windUniform = { value: 0 };
  public sunDirUniform = { value: new THREE.Vector3(0.35, 0.85, 0.25) };
  public skyReflectUniform = { value: new THREE.Color(0x6ba6eb) };
  private rayDir = new THREE.Vector3();
  private rayCur = new THREE.Vector3();
  private fluidQueue: { x: number; y: number; z: number; type: BlockType.WATER | BlockType.LAVA; spread: number }[] = [];
  private fluidHead = 0;
  private fluidQueuedKeys: Set<number> = new Set();
  private fluidAccum = 0;
  private fluidTickCount = 0;
  private lastStreamCx = 999999;
  private lastStreamCz = 999999;
  private lastStreamRadius = -1;
  private missingChunksCache: { cx: number; cz: number; distSq: number }[] = [];
  private hasPendingMissing = true;

  constructor(scene: THREE.Scene, seed: number = 42817) {
    this.scene = scene;
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.atlasTexture = TextureManager.getAtlasTexture();
    this.normalTexture = TextureManager.getNormalTexture();
    this.roughnessTexture = TextureManager.getRoughnessTexture();
    this.emissiveTexture = TextureManager.getEmissiveTexture();

    this.solidMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      normalMap: this.normalTexture,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.roughnessTexture,
      roughness: 1.0,
      metalness: 0.03,
      emissive: 0xffffff,
      emissiveMap: this.emissiveTexture,
      emissiveIntensity: 1.05,
      vertexColors: true,
      envMapIntensity: 0.18,
    });

    this.solidMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.uniforms.uWind = this.windUniform;
      shader.vertexShader =
        `uniform float uTime;\nuniform float uWind;\nvarying vec3 vWorldPos;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 solidWp = modelMatrix * vec4(position, 1.0);
          vWorldPos = solidWp.xyz;
          if (uWind > 0.5 && normal.y > 0.2 && solidWp.y > 26.0) {
            float sway = sin(uTime * 2.1 + solidWp.x * 0.65 + solidWp.z * 0.55) * 0.032;
            transformed.x += sway;
          }`
        );

      shader.fragmentShader =
        `uniform float uTime;\nvarying vec3 vWorldPos;\n` +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float pulse = 0.88 + 0.16 * sin(uTime * 2.6 + vWorldPos.x * 1.1 + vWorldPos.z * 1.1);
          totalEmissiveRadiance *= pulse;`
        );
    };

    this.waterMaterial = new THREE.MeshStandardMaterial({
      color: 0x051a3d,
      roughness: 0.14,
      metalness: 0.10,
      envMapIntensity: 0.42,
      transparent: true,
      opacity: 0.88,
      side: THREE.FrontSide,
      depthWrite: false,
    });

    this.waterMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.uniforms.uSunDir = this.sunDirUniform;
      shader.uniforms.uSkyReflect = this.skyReflectUniform;

      shader.vertexShader =
        `uniform float uTime;\nvarying vec3 vWaterWorldPos;\nvarying vec3 vWaterBaseNormal;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 wpTmp = modelMatrix * vec4(position, 1.0);
          vWaterBaseNormal = normalize(mat3(modelMatrix) * normal);
          float w1 = sin(wpTmp.x * 1.35 + uTime * 2.15) * cos(wpTmp.z * 1.15 + uTime * 1.75);
          float w2 = sin((wpTmp.x - wpTmp.z) * 2.25 - uTime * 2.65);
          if (normal.y > 0.5) {
            transformed.y += w1 * 0.045 + w2 * 0.022;
          }
          vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader =
        `uniform float uTime;\nuniform vec3 uSunDir;\nuniform vec3 uSkyReflect;\nvarying vec3 vWaterWorldPos;\nvarying vec3 vWaterBaseNormal;\n` +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float c1 = sin(vWaterWorldPos.x * 2.6 + uTime * 2.3 + cos(vWaterWorldPos.z * 2.3 - uTime * 1.8));
            float c2 = cos(vWaterWorldPos.z * 3.1 - uTime * 2.1 + sin(vWaterWorldPos.x * 2.0 + uTime * 1.5));
            float caustic = smoothstep(0.52, 1.0, (c1 + c2) * 0.5 + 0.36);
            vec3 deepOcean = vec3(0.012, 0.075, 0.24);
            vec3 sunlitShallow = vec3(0.035, 0.22, 0.48);
            diffuseColor.rgb = mix(deepOcean, sunlitShallow, caustic * 0.46);`
          )
          .replace(
            '#include <dithering_fragment>',
            `vec3 viewDirW = normalize(cameraPosition - vWaterWorldPos);
            // Analytical multi-wave ripple normal for realistic shader-pack water sparkles
            float rx = cos(vWaterWorldPos.x * 3.4 + uTime * 2.7) * 0.09 + sin(vWaterWorldPos.z * 5.1 - uTime * 3.2) * 0.06;
            float rz = sin(vWaterWorldPos.z * 3.8 + uTime * 2.4) * 0.09 + cos(vWaterWorldPos.x * 4.7 + uTime * 2.9) * 0.06;
            vec3 waveNormal = normalize(vWaterBaseNormal + vec3(rx, 0.0, rz));
            float ndv = max(dot(viewDirW, waveNormal), 0.0);
            float fresnel = pow(1.0 - ndv, 3.5);
            vec3 reflDir = reflect(-viewDirW, waveNormal);
            float sunSpec = pow(max(dot(reflDir, normalize(uSunDir)), 0.0), 90.0) * max(uSunDir.y * 1.25, 0.14);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyReflect, fresnel * 0.48);
            gl_FragColor.rgb += vec3(1.0, 0.93, 0.78) * sunSpec * 0.75;
            gl_FragColor.a = clamp(0.78 + fresnel * 0.18 + sunSpec * 0.14, 0.78, 0.98);
            #include <dithering_fragment>`
          );
    };
  }

  public setUnderwaterCulling(isUnderwater: boolean) {
    const targetSide = isUnderwater ? THREE.DoubleSide : THREE.FrontSide;
    if (this.waterMaterial.side !== targetSide) {
      this.waterMaterial.side = targetSide;
    }
  }

  public updateShaders(
    elapsedSec: number,
    sunDir?: THREE.Vector3,
    skyHorizonColor?: THREE.Color,
    windSway: boolean = false
  ) {
    this.timeUniform.value = elapsedSec;
    this.windUniform.value = windSway ? 1.0 : 0.0;
    if (sunDir) this.sunDirUniform.value.copy(sunDir);
    if (skyHorizonColor) this.skyReflectUniform.value.copy(skyHorizonColor);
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

  public clearWorldData() {
    this.chunks.forEach((c) => c.dispose());
    this.chunks.clear();
    this.chunkHashMap.clear();
    this.modifiedBlocks.clear();
    this.modHashMap.clear();
    this.modEntriesByChunk.clear();
    this.resetFluidSimulation();
    this.lastStreamCx = 999999;
    this.lastStreamCz = 999999;
    this.lastStreamRadius = -1;
    this.missingChunksCache.length = 0;
    this.hasPendingMissing = true;
  }

  public importModifiedBlocks(entries: [string, BlockType][]) {
    this.modifiedBlocks.clear();
    this.modHashMap.clear();
    this.modEntriesByChunk.clear();
    for (let i = 0; i < entries.length; i++) {
      const [k, v] = entries[i];
      this.modifiedBlocks.set(k, v);
      const parts = k.split(',');
      if (parts.length === 3) {
        const bx = Number(parts[0]);
        const by = Number(parts[1]);
        const bz = Number(parts[2]);
        if (by >= 0 && by < CHUNK_HEIGHT) {
          this.modHashMap.set(blockHash(bx, by, bz), v);
          this.addChunkModEntry(bx, by, bz, v);
        }
      }
    }
  }

  private addChunkModEntry(x: number, y: number, z: number, type: BlockType) {
    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const cHash = chunkHash(cx, cz);
    const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
    const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
    let map = this.modEntriesByChunk.get(cHash);
    if (!map) {
      map = new Map<number, BlockType>();
      this.modEntriesByChunk.set(cHash, map);
    }
    const packed = lx | (lz << 4) | (y << 8);
    map.set(packed, type);
  }

  public getBlock(x: number, y: number, z: number): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR;

    if (this.modHashMap.size > 0) {
      const mod = this.modHashMap.get(blockHash(x, y, z));
      if (mod !== undefined) return mod;
    }

    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const chunk = this.chunkHashMap.get(chunkHash(cx, cz));
    if (!chunk) return BlockType.AIR;

    const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
    const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
    return chunk.blocks[lx + lz * 16 + y * 256] as BlockType;
  }

  public resetFluidSimulation() {
    this.fluidQueue.length = 0;
    this.fluidHead = 0;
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
    const key = blockHash(x, y, z);
    if (this.fluidQueuedKeys.has(key)) return;
    if (this.fluidQueue.length - this.fluidHead >= 1600) return;
    this.fluidQueuedKeys.add(key);
    this.fluidQueue.push({ x, y, z, type, spread });
  }

  private writeBlockOnly(x: number, y: number, z: number, type: BlockType) {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    if (y === 0 && type !== BlockType.BEDROCK) return;

    this.modifiedBlocks.set(`${x},${y},${z}`, type);
    this.modHashMap.set(blockHash(x, y, z), type);
    this.addChunkModEntry(x, y, z, type);

    const cx = Math.floor(x / CHUNK_SIZE_X);
    const cz = Math.floor(z / CHUNK_SIZE_Z);
    const chunk = this.chunkHashMap.get(chunkHash(cx, cz));
    if (chunk) {
      const lx = ((x % CHUNK_SIZE_X) + CHUNK_SIZE_X) % CHUNK_SIZE_X;
      const lz = ((z % CHUNK_SIZE_Z) + CHUNK_SIZE_Z) % CHUNK_SIZE_Z;
      chunk.setBlock(lx, y, lz, type);

      if (lx === 0) {
        const n = this.chunkHashMap.get(chunkHash(cx - 1, cz));
        if (n) n.isDirty = true;
      } else if (lx === CHUNK_SIZE_X - 1) {
        const n = this.chunkHashMap.get(chunkHash(cx + 1, cz));
        if (n) n.isDirty = true;
      }
      if (lz === 0) {
        const n = this.chunkHashMap.get(chunkHash(cx, cz - 1));
        if (n) n.isDirty = true;
      } else if (lz === CHUNK_SIZE_Z - 1) {
        const n = this.chunkHashMap.get(chunkHash(cx, cz + 1));
        if (n) n.isDirty = true;
      }
    }
  }

  public setBlock(x: number, y: number, z: number, type: BlockType) {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    this.writeBlockOnly(x, y, z, type);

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
   * Applies authoritative server block deltas locally without triggering fluid simulation or outbound network echoes.
   */
  public applyNetworkBlocks(
    changes: { x: number; y: number; z: number; type: BlockType }[],
    rebuildNow: boolean = true
  ) {
    if (!changes || changes.length === 0) return;
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i];
      this.writeBlockOnly(c.x, c.y, c.z, c.type);
    }
    if (rebuildNow) {
      this.rebuildDirtyChunks(18, 12);
    }
  }

  public getLoadedChunkCoords(): { cx: number; cz: number }[] {
    const out: { cx: number; cz: number }[] = [];
    this.chunks.forEach((chunk) => {
      out.push({ cx: chunk.cx, cz: chunk.cz });
    });
    return out;
  }

  /**
   * Cellular-automata fluid flow with O(1) ring-head dequeuing and bounded budget.
   */
  public stepFluids(
    dt: number,
    playerPos: THREE.Vector3,
    onLiquidReaction?: (x: number, y: number, z: number, resultBlock: BlockType) => void,
    onFluidBatch?: (changes: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[]) => void
  ): boolean {
    const pending = this.fluidQueue.length - this.fluidHead;
    if (pending <= 0) return false;
    this.fluidAccum += dt;
    if (this.fluidAccum < 0.14) return false;
    this.fluidAccum = 0;
    this.fluidTickCount++;

    const budget = Math.min(24, pending);
    let anyChanged = false;
    const fluidChanges: { x: number; y: number; z: number; type: BlockType; oldType: BlockType }[] = [];
    const horizDirs: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (let i = 0; i < budget; i++) {
      const cell = this.fluidQueue[this.fluidHead++];
      const key = blockHash(cell.x, cell.y, cell.z);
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

      if (cell.y > 1) {
        const belowBlock = this.getBlock(cell.x, cell.y - 1, cell.z);
        if (belowBlock === BlockType.AIR) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, cell.type);
          fluidChanges.push({ x: cell.x, y: cell.y - 1, z: cell.z, type: cell.type, oldType: belowBlock });
          this.enqueueFluidCell(cell.x, cell.y - 1, cell.z, cell.type, 0);
          anyChanged = true;
          continue;
        } else if (cell.type === BlockType.WATER && belowBlock === BlockType.LAVA) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, BlockType.OBSIDIAN);
          fluidChanges.push({ x: cell.x, y: cell.y - 1, z: cell.z, type: BlockType.OBSIDIAN, oldType: belowBlock });
          onLiquidReaction?.(cell.x, cell.y - 1, cell.z, BlockType.OBSIDIAN);
          anyChanged = true;
        } else if (cell.type === BlockType.LAVA && belowBlock === BlockType.WATER) {
          this.writeBlockOnly(cell.x, cell.y - 1, cell.z, BlockType.STONE);
          fluidChanges.push({ x: cell.x, y: cell.y - 1, z: cell.z, type: BlockType.STONE, oldType: belowBlock });
          onLiquidReaction?.(cell.x, cell.y - 1, cell.z, BlockType.STONE);
          anyChanged = true;
        }
      }

      const maxSpread = cell.type === BlockType.LAVA ? 3 : cell.y <= SEA_LEVEL ? 12 : 7;
      if (cell.spread < maxSpread) {
        for (let d = 0; d < 4; d++) {
          const nx = cell.x + horizDirs[d][0];
          const nz = cell.z + horizDirs[d][1];
          const nb = this.getBlock(nx, cell.y, nz);
          if (nb === BlockType.AIR) {
            this.writeBlockOnly(nx, cell.y, nz, cell.type);
            fluidChanges.push({ x: nx, y: cell.y, z: nz, type: cell.type, oldType: nb });
            this.enqueueFluidCell(nx, cell.y, nz, cell.type, cell.spread + 1);
            anyChanged = true;
          } else if (
            (cell.type === BlockType.WATER && nb === BlockType.LAVA) ||
            (cell.type === BlockType.LAVA && nb === BlockType.WATER)
          ) {
            this.writeBlockOnly(nx, cell.y, nz, BlockType.COBBLESTONE);
            fluidChanges.push({ x: nx, y: cell.y, z: nz, type: BlockType.COBBLESTONE, oldType: nb });
            onLiquidReaction?.(nx, cell.y, nz, BlockType.COBBLESTONE);
            anyChanged = true;
          }
        }
      }
    }

    // Compact processed prefix cleanly without O(n) Array.shift per item
    if (this.fluidHead >= this.fluidQueue.length) {
      this.fluidQueue.length = 0;
      this.fluidHead = 0;
    } else if (this.fluidHead > 256) {
      this.fluidQueue.splice(0, this.fluidHead);
      this.fluidHead = 0;
    }

    if (anyChanged) {
      this.rebuildDirtyChunks(3, 5.0);
      if (fluidChanges.length > 0 && onFluidBatch) {
        onFluidBatch(fluidChanges);
      }
    }
    return anyChanged;
  }

  public rebuildDirtyChunks(maxChunks: number = Infinity, timeBudgetMs: number = Infinity) {
    let built = 0;
    const startMs = timeBudgetMs < Infinity ? performance.now() : 0;
    const getBlockBound = (nx: number, ny: number, nz: number) => this.getBlock(nx, ny, nz);

    for (const chunk of this.chunkHashMap.values()) {
      if (chunk.isDirty) {
        const nxChunk = this.chunkHashMap.get(chunkHash(chunk.cx - 1, chunk.cz));
        const pxChunk = this.chunkHashMap.get(chunkHash(chunk.cx + 1, chunk.cz));
        const nzChunk = this.chunkHashMap.get(chunkHash(chunk.cx, chunk.cz - 1));
        const pzChunk = this.chunkHashMap.get(chunkHash(chunk.cx, chunk.cz + 1));

        chunk.buildMesh(
          getBlockBound,
          this.solidMaterial,
          this.waterMaterial,
          nxChunk,
          pxChunk,
          nzChunk,
          pzChunk
        );
        built++;
        if (built >= maxChunks) break;
        if (timeBudgetMs < Infinity && performance.now() - startMs >= timeBudgetMs) break;
      }
    }
  }

  public generateChunkData(cx: number, cz: number): Chunk {
    const chunk = new Chunk(this.scene, cx, cz);
    const wx0 = cx * CHUNK_SIZE_X;
    const wz0 = cz * CHUNK_SIZE_Z;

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
          if (y <= 4) {
            const bedrockHash = Math.abs(Math.sin(wx * 12.9898 + y * 78.233 + wz * 37.719 + this.seed * 0.01));
            if (bedrockHash > y * 0.21) {
              chunk.setBlock(lx, y, lz, BlockType.BEDROCK);
              continue;
            }
          }
          if (y < height - 4) {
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
      }
    }

    // Re-apply persisted modifications inside this chunk in O(mods in chunk) instead of 32k lookups
    const chunkMods = this.modEntriesByChunk.get(chunkHash(cx, cz));
    if (chunkMods) {
      chunkMods.forEach((type, packed) => {
        const lx = packed & 15;
        const lz = (packed >> 4) & 15;
        const y = packed >> 8;
        chunk.setBlock(lx, y, lz, type);
      });
    }

    return chunk;
  }

  public generateInitialWorld(centerX: number, centerZ: number, radius: number = 3) {
    const centerCx = Math.floor(centerX / CHUNK_SIZE_X);
    const centerCz = Math.floor(centerZ / CHUNK_SIZE_Z);
    const created: { cx: number; cz: number }[] = [];

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const cHash = chunkHash(cx, cz);
        if (!this.chunkHashMap.has(cHash)) {
          const chunk = this.generateChunkData(cx, cz);
          this.chunkHashMap.set(cHash, chunk);
          this.chunks.set(`${cx},${cz}`, chunk);
          created.push({ cx, cz });
        }
      }
    }

    this.rebuildDirtyChunks();
    if (created.length > 0 && this.onChunksGenerated) {
      this.onChunksGenerated(created);
    }
  }

  /**
   * Streams missing chunks within strict per-frame time budgets and unloads far chunks
   * so exploration stays hitch-free on both desktop and mobile devices.
   */
  public updateChunksAroundPlayer(playerX: number, playerZ: number, radius: number = 3) {
    const centerCx = Math.floor(playerX / CHUNK_SIZE_X);
    const centerCz = Math.floor(playerZ / CHUNK_SIZE_Z);
    const created: { cx: number; cz: number }[] = [];

    const movedChunk =
      centerCx !== this.lastStreamCx || centerCz !== this.lastStreamCz || radius !== this.lastStreamRadius;

    if (movedChunk || this.hasPendingMissing) {
      this.lastStreamCx = centerCx;
      this.lastStreamCz = centerCz;
      this.lastStreamRadius = radius;

      const missing = this.missingChunksCache;
      missing.length = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const cx = centerCx + dx;
          const cz = centerCz + dz;
          if (!this.chunkHashMap.has(chunkHash(cx, cz))) {
            missing.push({ cx, cz, distSq: dx * dx + dz * dz });
          }
        }
      }

      if (missing.length > 0) {
        missing.sort((a, b) => a.distSq - b.distSq);
        const startMs = performance.now();
        const batch = Math.min(2, missing.length);
        for (let i = 0; i < batch; i++) {
          if (i > 0 && performance.now() - startMs > 4.5) break;
          const { cx, cz } = missing[i];
          const chunk = this.generateChunkData(cx, cz);
          this.chunkHashMap.set(chunkHash(cx, cz), chunk);
          this.chunks.set(`${cx},${cz}`, chunk);
          created.push({ cx, cz });
        }
        this.hasPendingMissing = true;
      } else {
        this.hasPendingMissing = false;
      }

      if (movedChunk) {
        const unloadDist = radius + 3;
        for (const [key, chunk] of this.chunks.entries()) {
          if (Math.abs(chunk.cx - centerCx) > unloadDist || Math.abs(chunk.cz - centerCz) > unloadDist) {
            chunk.dispose();
            this.chunks.delete(key);
            this.chunkHashMap.delete(chunkHash(chunk.cx, chunk.cz));
          }
        }
      }
    }

    this.rebuildDirtyChunks(2, 5.5);
    if (created.length > 0 && this.onChunksGenerated) {
      this.onChunksGenerated(created);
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
