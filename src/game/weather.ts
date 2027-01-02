/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { WeatherType } from './types';

export class WeatherSystem {
  public scene: THREE.Scene;
  public currentWeather: WeatherType = 'clear';
  public particles: THREE.Points | null = null;
  public particleGeometry: THREE.BufferGeometry | null = null;
  public particleMaterial: THREE.PointsMaterial | null = null;
  public isLightningFlashing: boolean = false;
  public flashTimer: number = 0;
  public nextLightningTimer: number = 5.0;
  public windSpeed: number = 2.4;
  public windAngle: number = 0.4;
  public disableLocalThunder: boolean = false;
  public onThunder?: () => void;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.initParticles();
  }

  private initParticles() {
    const count = 900;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 56;
      positions[i * 3 + 1] = Math.random() * 38;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 56;
    }

    this.particleGeometry = new THREE.BufferGeometry();
    this.particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    this.particleMaterial = new THREE.PointsMaterial({
      color: 0x88ccff,
      size: 0.28,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });

    this.particles = new THREE.Points(this.particleGeometry, this.particleMaterial);
    this.particles.visible = false;
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);
  }

  public setWeather(weather: WeatherType) {
    if (this.currentWeather === weather) return;
    this.currentWeather = weather;
    if (!this.particles || !this.particleMaterial) return;

    if (weather === 'clear' || weather === 'fog') {
      this.particles.visible = false;
    } else if (weather === 'rain' || weather === 'thunder') {
      this.particles.visible = true;
      this.particleMaterial.color.setHex(0x93c5fd);
      this.particleMaterial.size = 0.25;
      this.particleMaterial.opacity = 0.72;
    } else if (weather === 'snow') {
      this.particles.visible = true;
      this.particleMaterial.color.setHex(0xf8fafc);
      this.particleMaterial.size = 0.36;
      this.particleMaterial.opacity = 0.88;
    }
  }

  public update(dt: number, playerPos: THREE.Vector3, _timeOfDay: number, isAboveGround: boolean) {
    if (this.currentWeather === 'thunder' && !this.disableLocalThunder) {
      if (this.flashTimer > 0) {
        this.flashTimer -= dt;
        if (this.flashTimer <= 0) this.isLightningFlashing = false;
      }
      this.nextLightningTimer -= dt;
      if (this.nextLightningTimer <= 0) {
        this.isLightningFlashing = true;
        this.flashTimer = 0.14;
        this.nextLightningTimer = 6.0 + Math.random() * 11.0;
        if (this.onThunder) this.onThunder();
      }
    } else {
      this.isLightningFlashing = false;
      this.flashTimer = 0;
    }

    if (!this.particles || !this.particleGeometry) return;
    if (this.currentWeather === 'clear' || this.currentWeather === 'fog' || !isAboveGround) {
      this.particles.visible = false;
      return;
    }
    this.particles.visible = true;

    this.particles.position.x = playerPos.x;
    this.particles.position.y = Math.max(10, playerPos.y - 12);
    this.particles.position.z = playerPos.z;

    const positions = this.particleGeometry.attributes.position.array as Float32Array;
    const isSnow = this.currentWeather === 'snow';
    const dy = (isSnow ? 5.2 : 34.0) * dt;
    const dx = Math.cos(this.windAngle) * (isSnow ? 2.2 : 4.2) * dt;
    const dz = Math.sin(this.windAngle) * (isSnow ? 1.8 : 2.6) * dt;

    for (let idx = 0; idx < positions.length; idx += 3) {
      positions[idx] += dx;
      positions[idx + 1] -= dy;
      positions[idx + 2] += dz;

      if (positions[idx + 1] < 0) {
        positions[idx + 1] = 38;
        positions[idx] = (Math.random() - 0.5) * 56;
        positions[idx + 2] = (Math.random() - 0.5) * 56;
      }
    }

    this.particleGeometry.attributes.position.needsUpdate = true;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.particles) {
      this.scene.remove(this.particles);
      this.particles = null;
    }
    if (this.particleGeometry) {
      this.particleGeometry.dispose();
      this.particleGeometry = null;
    }
    if (this.particleMaterial) {
      this.particleMaterial.dispose();
      this.particleMaterial = null;
    }
    this.onThunder = undefined;
  }
}
