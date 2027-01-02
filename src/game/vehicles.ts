/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { VoxelWorld } from './world';
import { BlockType, RemoteVehicleState } from './types';
import {
  buildProceduralTexturePair,
  getCachedBoxGeometry,
  isCachedSharedGeometry,
  ProceduralPattern,
} from './proceduralMaterials';

export interface VehicleInstance {
  id: string;
  type: 'car' | 'bike' | 'boat';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  speed: number;
  driverSessionId: string;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  targetYaw?: number;
  mesh: THREE.Group;
  wheels?: THREE.Mesh[];
  phase: number;
}

const VEH_GEOM_CACHE = new Map<string, THREE.BufferGeometry>();
const VEH_SHARED_GEOMS = new Set<THREE.BufferGeometry>();
const VEH_MAT_CACHE = new Map<string, THREE.Material>();
const VEH_SHARED_MATS = new Set<THREE.Material>();
const VEH_TEX_CACHE = new Map<string, THREE.DataTexture>();

function getVehCylGeom(rt: number, rb: number, h: number, segs: number): THREE.CylinderGeometry {
  const key = `cyl_${rt.toFixed(3)}_${rb.toFixed(3)}_${h.toFixed(3)}_${segs}`;
  let g = VEH_GEOM_CACHE.get(key) as THREE.CylinderGeometry | undefined;
  if (!g) {
    g = new THREE.CylinderGeometry(rt, rb, h, segs);
    VEH_GEOM_CACHE.set(key, g);
    VEH_SHARED_GEOMS.add(g);
  }
  return g;
}

function getVehPbrMat(
  pattern: ProceduralPattern,
  hex: number,
  seed: number,
  roughness: number,
  metalness: number,
  bumpScale = 0.035
): THREE.MeshStandardMaterial {
  const key = `pbr_${pattern}_${hex.toString(16)}_${seed}_${roughness}_${metalness}_${bumpScale}`;
  let m = VEH_MAT_CACHE.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    const pair = buildProceduralTexturePair(pattern, hex, seed);
    VEH_TEX_CACHE.set(`${key}_m`, pair.map);
    VEH_TEX_CACHE.set(`${key}_b`, pair.bumpMap);
    m = new THREE.MeshStandardMaterial({
      map: pair.map,
      bumpMap: pair.bumpMap,
      bumpScale,
      roughness,
      metalness,
    });
    VEH_MAT_CACHE.set(key, m);
    VEH_SHARED_MATS.add(m);
  }
  return m;
}

function getVehGlowMat(color: number, emissive: number, intensity: number): THREE.MeshStandardMaterial {
  const key = `glow_${color.toString(16)}_${emissive.toString(16)}_${intensity}`;
  let m = VEH_MAT_CACHE.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness: 0.25 });
    VEH_MAT_CACHE.set(key, m);
    VEH_SHARED_MATS.add(m);
  }
  return m;
}

function getVehGlassMat(): THREE.MeshPhysicalMaterial {
  const key = 'car_cabin_glass';
  let m = VEH_MAT_CACHE.get(key) as THREE.MeshPhysicalMaterial | undefined;
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      metalness: 0.1,
      roughness: 0.08,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    VEH_MAT_CACHE.set(key, m);
    VEH_SHARED_MATS.add(m);
  }
  return m;
}

function vehBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  noShadow = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(getCachedBoxGeometry(w, h, d, 1.0), mat);
  mesh.position.set(x, y, z);
  if (noShadow) mesh.userData.noShadow = true;
  return mesh;
}

function disposeVehicleGroup(root: THREE.Object3D) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (
        mesh.geometry &&
        !VEH_SHARED_GEOMS.has(mesh.geometry) &&
        !isCachedSharedGeometry(mesh.geometry) &&
        !disposedGeoms.has(mesh.geometry)
      ) {
        mesh.geometry.dispose();
        disposedGeoms.add(mesh.geometry);
      }
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (!VEH_SHARED_MATS.has(m) && !disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      } else if (mat && !VEH_SHARED_MATS.has(mat) && !disposedMats.has(mat)) {
        mat.dispose();
        disposedMats.add(mat);
      }
    }
  });
}

export class VehicleManager {
  public scene: THREE.Scene;
  public vehicles: Map<string, VehicleInstance> = new Map();
  public mountedVehicle: VehicleInstance | null = null;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnVehicle(
    type: 'car' | 'bike' | 'boat',
    x: number,
    y: number,
    z: number,
    yaw: number,
    overrideId?: string
  ): VehicleInstance {
    const id = overrideId || Math.random().toString(36).substring(2, 9);
    const existing = this.vehicles.get(id);
    if (existing) {
      return existing;
    }

    const group = new THREE.Group();
    const wheels: THREE.Mesh[] = [];

    if (type === 'boat') {
      const woodMat = getVehPbrMat('wood', 0x9c6b3b, 301, 0.74, 0.04, 0.045);
      const darkWoodMat = getVehPbrMat('wood', 0x5c3a1e, 302, 0.84, 0.02, 0.045);
      const brassMat = getVehPbrMat('brass', 0xd4a843, 303, 0.28, 0.86, 0.025);

      const hull = vehBox(1.36, 0.28, 2.3, woodMat, 0, 0.16, 0);
      const keel = vehBox(0.18, 0.1, 2.55, darkWoodMat, 0, 0.06, -0.05);
      const bow = vehBox(0.92, 0.34, 0.56, darkWoodMat, 0, 0.24, -1.26);
      const bowTip = vehBox(0.46, 0.32, 0.24, darkWoodMat, 0, 0.26, -1.58);
      const stern = vehBox(1.32, 0.34, 0.16, darkWoodMat, 0, 0.32, 1.12);
      const seat = vehBox(1.12, 0.1, 0.42, darkWoodMat, 0, 0.36, 0.15);
      const seatRear = vehBox(1.12, 0.1, 0.34, darkWoodMat, 0, 0.36, 0.82);
      const gunwaleL = vehBox(0.12, 0.24, 2.26, darkWoodMat, -0.62, 0.4, 0);
      const gunwaleR = vehBox(0.12, 0.24, 2.26, darkWoodMat, 0.62, 0.4, 0);
      const oarLockL = vehBox(0.1, 0.12, 0.12, brassMat, -0.66, 0.52, 0.1);
      const oarLockR = vehBox(0.1, 0.12, 0.12, brassMat, 0.66, 0.52, 0.1);

      const oarL = new THREE.Mesh(getVehCylGeom(0.028, 0.036, 1.35, 6), woodMat);
      oarL.rotation.z = Math.PI / 2;
      oarL.position.set(-0.88, 0.48, 0.1);
      const bladeL = vehBox(0.32, 0.04, 0.18, brassMat, -1.48, 0.48, 0.1);

      const oarR = new THREE.Mesh(getVehCylGeom(0.028, 0.036, 1.35, 6), woodMat);
      oarR.rotation.z = Math.PI / 2;
      oarR.position.set(0.88, 0.48, 0.1);
      const bladeR = vehBox(0.32, 0.04, 0.18, brassMat, 1.48, 0.48, 0.1);

      group.add(hull, keel, bow, bowTip, stern, seat, seatRear, gunwaleL, gunwaleR, oarLockL, oarLockR, oarL, bladeL, oarR, bladeR);
    } else if (type === 'bike') {
      const frameMat = getVehPbrMat('paint', 0x2563eb, 311, 0.24, 0.68, 0.012);
      const chromeMat = getVehPbrMat('metal', 0xe2e8f0, 312, 0.2, 0.88, 0.018);
      const tireMat = getVehPbrMat('tire', 0x1b1c20, 313, 0.92, 0.04, 0.055);
      const seatMat = getVehPbrMat('leather', 0x3b2f2f, 314, 0.84, 0.04, 0.03);
      const lightMat = getVehGlowMat(0xfef08a, 0xfef08a, 1.0);
      const tailMat = getVehGlowMat(0xf87171, 0xdc2626, 0.95);

      const body = vehBox(0.38, 0.36, 1.56, frameMat, 0, 0.56, 0);
      const tank = vehBox(0.42, 0.22, 0.62, frameMat, 0, 0.78, -0.18);
      const saddle = vehBox(0.34, 0.1, 0.64, seatMat, 0, 0.76, 0.36);
      const tailCowl = vehBox(0.32, 0.14, 0.28, frameMat, 0, 0.72, 0.74);
      const tailLight = vehBox(0.2, 0.08, 0.06, tailMat, 0, 0.7, 0.89, true);
      const fenderF = vehBox(0.26, 0.06, 0.42, frameMat, 0, 0.58, -0.68);
      const fork = new THREE.Mesh(getVehCylGeom(0.045, 0.045, 0.72, 6), chromeMat);
      fork.position.set(0, 0.62, -0.56);
      fork.rotation.x = 0.25;
      const exhaust = new THREE.Mesh(getVehCylGeom(0.045, 0.055, 0.92, 6), chromeMat);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.set(0.24, 0.36, 0.36);
      const handlebars = vehBox(0.76, 0.06, 0.06, chromeMat, 0, 0.94, -0.48);
      const gripL = vehBox(0.14, 0.075, 0.075, tireMat, -0.36, 0.94, -0.48);
      const gripR = vehBox(0.14, 0.075, 0.075, tireMat, 0.36, 0.94, -0.48);
      const headlight = vehBox(0.18, 0.14, 0.12, lightMat, 0, 0.78, -0.68, true);

      const tireGeom = getVehCylGeom(0.28, 0.28, 0.22, 12);
      const rimGeom = getVehCylGeom(0.16, 0.16, 0.235, 8);
      const wheelF = new THREE.Mesh(tireGeom, tireMat);
      wheelF.rotation.z = Math.PI / 2;
      wheelF.position.set(0, 0.28, -0.68);
      wheelF.add(new THREE.Mesh(rimGeom, chromeMat));
      const wheelB = new THREE.Mesh(tireGeom, tireMat);
      wheelB.rotation.z = Math.PI / 2;
      wheelB.position.set(0, 0.28, 0.68);
      wheelB.add(new THREE.Mesh(rimGeom, chromeMat));
      wheels.push(wheelF, wheelB);
      group.add(body, tank, saddle, tailCowl, tailLight, fenderF, fork, exhaust, handlebars, gripL, gripR, headlight, wheelF, wheelB);
    } else {
      const bodyMat = getVehPbrMat('paint', 0xdc2626, 321, 0.26, 0.48, 0.014);
      const trimMat = getVehPbrMat('metal', 0x334155, 322, 0.34, 0.72, 0.024);
      const chromeMat = getVehPbrMat('metal', 0xcbd5e1, 323, 0.22, 0.88, 0.018);
      const cabinMat = getVehGlassMat();
      const tireMat = getVehPbrMat('tire', 0x1a1b1f, 324, 0.92, 0.04, 0.055);
      const lightMat = getVehGlowMat(0xfef9c3, 0xfef08a, 1.05);
      const tailMat = getVehGlowMat(0xf87171, 0xdc2626, 0.95);

      const chassis = vehBox(1.78, 0.5, 2.95, bodyMat, 0, 0.52, 0);
      const hood = vehBox(1.66, 0.08, 0.76, bodyMat, 0, 0.8, -0.96);
      const trunk = vehBox(1.66, 0.08, 0.52, bodyMat, 0, 0.8, 1.12);
      const bumperF = vehBox(1.86, 0.22, 0.22, trimMat, 0, 0.36, -1.48);
      const bumperR = vehBox(1.86, 0.22, 0.2, trimMat, 0, 0.36, 1.48);
      const grille = vehBox(0.92, 0.22, 0.06, trimMat, 0, 0.54, -1.49);
      const grilleBar = vehBox(0.88, 0.05, 0.07, chromeMat, 0, 0.54, -1.5);
      const cabin = vehBox(1.46, 0.52, 1.48, cabinMat, 0, 1.02, 0.12, true);
      cabin.renderOrder = 2;
      const roof = vehBox(1.46, 0.09, 1.42, bodyMat, 0, 1.31, 0.12);

      // Corner cabin pillars so transparent glass feels structurally framed
      const pillarOffsets: [number, number][] = [
        [-0.7, -0.58], [0.7, -0.58], [-0.7, 0.82], [0.7, 0.82],
      ];
      for (const [px, pz] of pillarOffsets) {
        group.add(vehBox(0.09, 0.54, 0.09, trimMat, px, 1.02, pz));
      }
      const mirrorL = vehBox(0.18, 0.1, 0.12, trimMat, -0.94, 0.84, -0.44);
      const mirrorR = vehBox(0.18, 0.1, 0.12, trimMat, 0.94, 0.84, -0.44);

      const hlL = vehBox(0.28, 0.14, 0.08, lightMat, -0.62, 0.58, -1.49, true);
      const hlR = vehBox(0.28, 0.14, 0.08, lightMat, 0.62, 0.58, -1.49, true);
      const tlL = vehBox(0.3, 0.13, 0.08, tailMat, -0.62, 0.58, 1.49, true);
      const tlR = vehBox(0.3, 0.13, 0.08, tailMat, 0.62, 0.58, 1.49, true);

      group.add(chassis, hood, trunk, bumperF, bumperR, grille, grilleBar, cabin, roof, mirrorL, mirrorR, hlL, hlR, tlL, tlR);

      const tireGeom = getVehCylGeom(0.29, 0.29, 0.26, 12);
      const rimGeom = getVehCylGeom(0.17, 0.17, 0.275, 8);
      const wheelOffsets: [number, number][] = [
        [-0.86, -0.96],
        [0.86, -0.96],
        [-0.86, 0.96],
        [0.86, 0.96],
      ];
      for (const [wx, wz] of wheelOffsets) {
        const w = new THREE.Mesh(tireGeom, tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, 0.29, wz);
        w.add(new THREE.Mesh(rimGeom, chromeMat));
        wheels.push(w);
        group.add(w);
      }
    }

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const noShadow = Boolean(obj.userData?.noShadow);
        obj.castShadow = !noShadow;
        obj.receiveShadow = !noShadow;
      }
    });

    group.position.set(x, y, z);
    group.rotation.y = yaw;
    this.scene.add(group);

    const vehicle: VehicleInstance = {
      id,
      type,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw,
      speed: 0,
      driverSessionId: '',
      mesh: group,
      wheels,
      phase: Math.random() * Math.PI * 2,
    };
    this.vehicles.set(id, vehicle);
    return vehicle;
  }

  public upsertRemoteVehicle(rv: RemoteVehicleState, localSessionId: string): void {
    let v = this.vehicles.get(rv.id);
    if (!v) {
      v = this.spawnVehicle(rv.type, rv.x, rv.y, rv.z, rv.yaw, rv.id);
    }
    v.driverSessionId = rv.driverSessionId;
    if (rv.driverSessionId === localSessionId) {
      this.mountedVehicle = v;
      return;
    }
    if (this.mountedVehicle?.id === v.id && rv.driverSessionId !== localSessionId) {
      this.mountedVehicle = null;
    }
    v.targetX = rv.x;
    v.targetY = rv.y;
    v.targetZ = rv.z;
    v.targetYaw = rv.yaw;
    v.speed = rv.speed;
  }

  public removeVehicle(id: string): void {
    const v = this.vehicles.get(id);
    if (!v) return;
    this.scene.remove(v.mesh);
    disposeVehicleGroup(v.mesh);
    this.vehicles.delete(id);
    if (this.mountedVehicle?.id === id) {
      this.mountedVehicle = null;
    }
  }

  public toggleMountNearest(playerPos: THREE.Vector3): {
    mounted: VehicleInstance | null;
    action: 'mounted' | 'dismounted' | 'none';
  } {
    if (this.mountedVehicle) {
      this.mountedVehicle = null;
      return { mounted: null, action: 'dismounted' };
    }

    let closest: VehicleInstance | null = null;
    let bestDist = 4.2;
    this.vehicles.forEach((v) => {
      if (v.driverSessionId) return;
      const d = Math.hypot(v.x - playerPos.x, v.y - playerPos.y, v.z - playerPos.z);
      if (d < bestDist) {
        bestDist = d;
        closest = v;
      }
    });

    if (closest) {
      this.mountedVehicle = closest;
      return { mounted: closest, action: 'mounted' };
    }
    return { mounted: null, action: 'none' };
  }

  public updateVehicles(
    world: VoxelWorld,
    dt: number,
    keys: Record<string, boolean>,
    onSplash?: (x: number, y: number, z: number) => void,
    isMultiplayer = false
  ) {
    this.vehicles.forEach((v) => {
      v.phase += dt * 3.0;
      const isMounted = this.mountedVehicle?.id === v.id;

      // Remote-driven or remote parked vehicle in multiplayer -> smooth interpolation
      if (isMultiplayer && !isMounted && v.targetX !== undefined && v.targetY !== undefined && v.targetZ !== undefined) {
        const alpha = 1 - Math.exp(-12 * dt);
        v.x = THREE.MathUtils.lerp(v.x, v.targetX, alpha);
        v.y = THREE.MathUtils.lerp(v.y, v.targetY, alpha);
        v.z = THREE.MathUtils.lerp(v.z, v.targetZ, alpha);
        if (v.targetYaw !== undefined) {
          v.yaw = THREE.MathUtils.lerp(v.yaw, v.targetYaw, alpha);
        }
        if (v.wheels) {
          for (const w of v.wheels) {
            w.rotation.x -= (v.speed * dt) / 0.29;
          }
        }
        v.mesh.position.set(v.x, v.y, v.z);
        v.mesh.rotation.y = v.yaw;
        return;
      }

      const maxSpeed = v.type === 'bike' ? 19 : v.type === 'car' ? 16 : 13;

      let steer = 0;
      if (isMounted) {
        if (keys['KeyW']) v.speed = Math.min(maxSpeed, v.speed + 18 * dt);
        else if (keys['KeyS']) v.speed = Math.max(-maxSpeed * 0.45, v.speed - 18 * dt);
        else v.speed *= Math.exp(-3.5 * dt);

        const turnRate = v.type === 'bike' ? 2.4 : 1.9;
        if (keys['KeyA']) {
          steer = 1;
          v.yaw += turnRate * dt * (v.speed >= -0.1 ? 1 : -1);
        }
        if (keys['KeyD']) {
          steer = -1;
          v.yaw -= turnRate * dt * (v.speed >= -0.1 ? 1 : -1);
        }
      } else {
        v.speed *= Math.exp(-4.5 * dt);
      }

      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      const nextX = v.x + fx * v.speed * dt;
      const nextZ = v.z + fz * v.speed * dt;

      const footBlock = world.getBlock(Math.floor(nextX), Math.floor(v.y), Math.floor(nextZ));
      const chestBlock = world.getBlock(Math.floor(nextX), Math.floor(v.y + 1), Math.floor(nextZ));
      const curBlock = world.getBlock(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z));
      const belowBlock = world.getBlock(Math.floor(v.x), Math.floor(v.y - 0.15), Math.floor(v.z));
      const inWater = curBlock === BlockType.WATER || belowBlock === BlockType.WATER;

      if (v.type === 'boat') {
        if (inWater && Math.abs(v.speed) > 1.8 && onSplash && Math.random() < 0.35) {
          onSplash(v.x, v.y + 0.15, v.z);
        }
        if (chestBlock === BlockType.AIR || chestBlock === BlockType.WATER) {
          v.x = nextX;
          v.z = nextZ;
        } else {
          v.speed *= -0.25;
        }

        if (inWater) {
          const waterBlockY = curBlock === BlockType.WATER ? Math.floor(v.y) : Math.floor(v.y - 0.15);
          const waveY = Math.sin(v.x * 1.4 + v.phase) * 0.04;
          const targetY = waterBlockY + 0.62 + waveY;
          const sub = Math.max(0, Math.min(1.5, targetY - v.y + 0.35));
          v.vy += (28 * 1.6 * sub - 28) * dt;
          v.vy *= Math.exp(-6.5 * dt);
          v.y += v.vy * dt;
          v.mesh.rotation.x = THREE.MathUtils.damp(
            v.mesh.rotation.x,
            (v.speed / maxSpeed) * 0.06 + waveY * 0.6,
            8,
            dt
          );
          v.mesh.rotation.z = THREE.MathUtils.damp(
            v.mesh.rotation.z,
            steer * 0.12 * Math.min(1, Math.abs(v.speed) / 6),
            8,
            dt
          );
        } else {
          v.speed *= Math.exp(-8 * dt);
          if (belowBlock === BlockType.AIR) {
            v.vy = Math.max(-28, v.vy - 28 * dt);
            v.y += v.vy * dt;
          } else {
            v.vy = 0;
            v.y = Math.floor(v.y - 0.15) + 1;
          }
        }
      } else {
        if (footBlock !== BlockType.AIR && footBlock !== BlockType.WATER && chestBlock === BlockType.AIR) {
          v.y += 1.02;
          v.x = nextX;
          v.z = nextZ;
        } else if (chestBlock === BlockType.AIR || chestBlock === BlockType.WATER) {
          v.x = nextX;
          v.z = nextZ;
        } else {
          v.speed *= -0.2;
        }

        if (belowBlock === BlockType.AIR || belowBlock === BlockType.WATER) {
          v.vy = Math.max(-28, v.vy - 28 * dt);
          v.y += v.vy * dt;
        } else {
          v.vy = 0;
          v.y = Math.floor(v.y - 0.15) + 1;
        }

        if (v.wheels) {
          for (const w of v.wheels) {
            w.rotation.x -= (v.speed * dt) / 0.29;
          }
        }
        const targetLean = v.type === 'bike' ? steer * 0.22 * Math.min(1, Math.abs(v.speed) / 8) : steer * 0.05;
        v.mesh.rotation.z = THREE.MathUtils.damp(v.mesh.rotation.z, targetLean, 10, dt);
      }

      v.mesh.position.set(v.x, v.y, v.z);
      v.mesh.rotation.y = v.yaw;
    });
  }

  public clearAll() {
    this.vehicles.forEach((v) => {
      this.scene.remove(v.mesh);
      disposeVehicleGroup(v.mesh);
    });
    this.vehicles.clear();
    this.mountedVehicle = null;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearAll();
  }
}
