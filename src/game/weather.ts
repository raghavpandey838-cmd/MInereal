/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { WeatherType } from './types';

const MAX_WEATHER_PARTICLES = 1100;
const WEATHER_BOX_HALF = 28;
const WEATHER_BOX_HEIGHT = 38;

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

  private rainTexture: THREE.CanvasTexture | null = null;
  private snowTexture: THREE.CanvasTexture | null = null;
  private effectsEnabled: boolean = true;
  private activeParticleCount: number = MAX_WEATHER_PARTICLES;
  private particlePhases = new Float32Array(MAX_WEATHER_PARTICLES);
  private elapsed = 0;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.initParticles();
  }

  private createRainStreakTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(8, 0, 8, 64);
    grad.addColorStop(0.0, 'rgba(186, 230, 253, 0.0)');
    grad.addColorStop(0.25, 'rgba(186, 230, 253, 0.72)');
    grad.addColorStop(0.85, 'rgba(147, 197, 253, 0.95)');
    grad.addColorStop(1.0, 'rgba(224, 242, 254, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(6, 0, 4, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSnowflakeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(16, 16, 2, 16, 16, 15);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.45, 'rgba(241, 245, 249, 0.85)');
    grad.addColorStop(1.0, 'rgba(226, 232, 240, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private initParticles() {
    const positions = new Float32Array(MAX_WEATHER_PARTICLES * 3);
    for (let i = 0; i < MAX_WEATHER_PARTICLES; i++) {
      positions[i * 3] = (Math.random() - 0.5) * WEATHER_BOX_HALF * 2;
      positions[i * 3 + 1] = Math.random() * WEATHER_BOX_HEIGHT;
      positions[i * 3 + 2] = (Math.random() - 0.5) * WEATHER_BOX_HALF * 2;
      this.particlePhases[i] = Math.random() * Math.PI * 2;
    }

    this.rainTexture = this.createRainStreakTexture();
    this.snowTexture = this.createSnowflakeTexture();

    this.particleGeometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.particleGeometry.setAttribute('position', posAttr);
    this.particleGeometry.setDrawRange(0, this.activeParticleCount);

    this.particleMaterial = new THREE.PointsMaterial({
      color: 0xbae6fd,
      map: this.rainTexture,
      size: 0.72,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      alphaTest: 0.02,
      sizeAttenuation: true,
    });

    this.particles = new THREE.Points(this.particleGeometry, this.particleMaterial);
    this.particles.visible = false;
    this.particles.frustumCulled = false;
    this.particles.renderOrder = 5;
    this.scene.add(this.particles);
  }

  public setQuality(enabled: boolean, density: number) {
    this.effectsEnabled = enabled;
    const clamped = Math.max(0.1, Math.min(1.0, density));
    this.activeParticleCount = enabled
      ? Math.max(120, Math.round(MAX_WEATHER_PARTICLES * clamped))
      : 0;
    if (this.particleGeometry) {
      this.particleGeometry.setDrawRange(0, this.activeParticleCount);
    }
    if (this.particles && (!enabled || this.currentWeather === 'clear' || this.currentWeather === 'fog')) {
      this.particles.visible = false;
    }
  }

  public setWeather(weather: WeatherType) {
    if (this.currentWeather === weather) return;
    this.currentWeather = weather;
    if (!this.particles || !this.particleMaterial) return;

    if (!this.effectsEnabled || weather === 'clear' || weather === 'fog') {
      this.particles.visible = false;
    } else if (weather === 'rain' || weather === 'thunder') {
      this.particles.visible = true;
      this.particleMaterial.map = this.rainTexture;
      this.particleMaterial.color.setHex(weather === 'thunder' ? 0xcbe8ff : 0xbae6fd);
      this.particleMaterial.size = weather === 'thunder' ? 0.92 : 0.76;
      this.particleMaterial.opacity = weather === 'thunder' ? 0.76 : 0.64;
      this.particleMaterial.needsUpdate = true;
    } else if (weather === 'snow') {
      this.particles.visible = true;
      this.particleMaterial.map = this.snowTexture;
      this.particleMaterial.color.setHex(0xf8fafc);
      this.particleMaterial.size = 0.56;
      this.particleMaterial.opacity = 0.86;
      this.particleMaterial.needsUpdate = true;
    }
  }

  public update(dt: number, playerPos: THREE.Vector3, _timeOfDay: number, isAboveGround: boolean) {
    const safeDt = Math.min(dt, 0.1);
    this.elapsed += safeDt;

    if (this.currentWeather === 'thunder' && !this.disableLocalThunder) {
      if (this.flashTimer > 0) {
        this.flashTimer -= safeDt;
        if (this.flashTimer <= 0) this.isLightningFlashing = false;
      }
      this.nextLightningTimer -= safeDt;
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
    if (
      !this.effectsEnabled ||
      this.activeParticleCount <= 0 ||
      this.currentWeather === 'clear' ||
      this.currentWeather === 'fog' ||
      !isAboveGround
    ) {
      this.particles.visible = false;
      return;
    }
    this.particles.visible = true;

    this.particles.position.x = playerPos.x;
    this.particles.position.y = Math.max(10, playerPos.y - 12);
    this.particles.position.z = playerPos.z;

    const positions = this.particleGeometry.attributes.position.array as Float32Array;
    const isSnow = this.currentWeather === 'snow';
    const isThunder = this.currentWeather === 'thunder';
    const gust = isThunder ? 1.45 + Math.sin(this.elapsed * 0.85) * 0.45 : 1.0;
    const dy = (isSnow ? 4.6 : isThunder ? 38.0 : 32.0) * safeDt;
    const dx = Math.cos(this.windAngle) * (isSnow ? 2.1 : 4.2) * gust * safeDt;
    const dz = Math.sin(this.windAngle) * (isSnow ? 1.7 : 2.6) * gust * safeDt;
    const span = WEATHER_BOX_HALF * 2;
    const count = this.activeParticleCount;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      let px = positions[idx] + dx;
      let py = positions[idx + 1] - dy;
      let pz = positions[idx + 2] + dz;

      if (isSnow) {
        const phase = this.particlePhases[i];
        px += Math.sin(this.elapsed * 1.4 + phase) * 0.65 * safeDt;
        pz += Math.cos(this.elapsed * 1.15 + phase) * 0.55 * safeDt;
      }

      if (px > WEATHER_BOX_HALF) px -= span;
      else if (px < -WEATHER_BOX_HALF) px += span;
      if (pz > WEATHER_BOX_HALF) pz -= span;
      else if (pz < -WEATHER_BOX_HALF) pz += span;

      if (py < 0) {
        py = WEATHER_BOX_HEIGHT;
        px = (Math.random() - 0.5) * span;
        pz = (Math.random() - 0.5) * span;
      }

      positions[idx] = px;
      positions[idx + 1] = py;
      positions[idx + 2] = pz;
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
    if (this.rainTexture) {
      this.rainTexture.dispose();
      this.rainTexture = null;
    }
    if (this.snowTexture) {
      this.snowTexture.dispose();
      this.snowTexture = null;
    }
    this.onThunder = undefined;
  }
}
