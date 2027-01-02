/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { VoxelWorld } from './world';
import { BlockType, RemoteVehicleState } from './types';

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

function disposeVehicleGroup(root: THREE.Object3D) {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposedGeoms.add(mesh.geometry);
      }
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (!disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      } else if (mat && !disposedMats.has(mat)) {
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
      const woodMat = new THREE.MeshStandardMaterial({ color: 0x9c6b3b, roughness: 0.72, metalness: 0.04 });
      const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x5c3a1e, roughness: 0.85, metalness: 0.02 });
      const brassMat = new THREE.MeshStandardMaterial({ color: 0xd4a843, roughness: 0.25, metalness: 0.85 });

      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.34, 2.3), woodMat);
      hull.position.y = 0.2;
      const bow = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.36, 0.55), darkWoodMat);
      bow.position.set(0, 0.24, -1.25);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.12, 0.42), darkWoodMat);
      seat.position.set(0, 0.38, 0.15);
      const gunwaleL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 2.2), darkWoodMat);
      gunwaleL.position.set(-0.62, 0.42, 0);
      const gunwaleR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 2.2), darkWoodMat);
      gunwaleR.position.set(0.62, 0.42, 0);
      const oarL = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.35, 6), brassMat);
      oarL.rotation.z = Math.PI / 2;
      oarL.position.set(-0.85, 0.44, 0.1);
      const oarR = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.35, 6), brassMat);
      oarR.rotation.z = Math.PI / 2;
      oarR.position.set(0.85, 0.44, 0.1);

      group.add(hull, bow, seat, gunwaleL, gunwaleR, oarL, oarR);
    } else if (type === 'bike') {
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.65, roughness: 0.26 });
      const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.18 });
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.05 });
      const lightMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfef08a, emissiveIntensity: 0.9 });

      const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 1.65), frameMat);
      body.position.y = 0.56;
      const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.72, 6), chromeMat);
      fork.position.set(0, 0.62, -0.56);
      fork.rotation.x = 0.25;
      const handlebars = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.07, 0.07), chromeMat);
      handlebars.position.set(0, 0.92, -0.48);
      const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.12), lightMat);
      headlight.position.set(0, 0.78, -0.68);
      const wheelF = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.22, 12), tireMat);
      wheelF.rotation.z = Math.PI / 2;
      wheelF.position.set(0, 0.28, -0.68);
      const wheelB = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.24, 12), tireMat);
      wheelB.rotation.z = Math.PI / 2;
      wheelB.position.set(0, 0.28, 0.68);
      wheels.push(wheelF, wheelB);
      group.add(body, fork, handlebars, headlight, wheelF, wheelB);
    } else {
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.45, roughness: 0.3 });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.28 });
      const cabinMat = new THREE.MeshPhysicalMaterial({
        color: 0xbae6fd,
        metalness: 0.1,
        roughness: 0.1,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.78,
      });
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.05 });
      const lightMat = new THREE.MeshStandardMaterial({ color: 0xfef9c3, emissive: 0xfef08a, emissiveIntensity: 1.0 });

      const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.52, 2.95), bodyMat);
      chassis.position.y = 0.52;
      const bumperF = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.22, 0.22), trimMat);
      bumperF.position.set(0, 0.36, -1.48);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.52, 1.48), cabinMat);
      cabin.position.set(0, 1.02, 0.12);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.08, 1.38), bodyMat);
      roof.position.set(0, 1.3, 0.12);
      const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.08), lightMat);
      hlL.position.set(-0.62, 0.58, -1.48);
      const hlR = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.08), lightMat);
      hlR.position.set(0.62, 0.58, -1.48);

      group.add(chassis, bumperF, cabin, roof, hlL, hlR);

      const wheelOffsets: [number, number][] = [
        [-0.86, -0.96],
        [0.86, -0.96],
        [-0.86, 0.96],
        [0.86, 0.96],
      ];
      for (const [wx, wz] of wheelOffsets) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.26, 12), tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, 0.29, wz);
        wheels.push(w);
        group.add(w);
      }
    }

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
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
