/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { WeatherType } from './types';
import type { BiomeId } from './worldGen';

interface BiomeAtmosphereTint {
  horizonHex: number;
  zenithHex: number;
  tintWeight: number;
  fogScale: number;
}

const BIOME_ATMOSPHERE_TINTS: Record<BiomeId, BiomeAtmosphereTint> = {
  plains: { horizonHex: 0x7fb4f2, zenithHex: 0x1644a6, tintWeight: 0.0, fogScale: 1.0 },
  forest: { horizonHex: 0x76abc9, zenithHex: 0x15408e, tintWeight: 0.14, fogScale: 1.08 },
  desert: { horizonHex: 0xe6c38c, zenithHex: 0x2b6cb0, tintWeight: 0.28, fogScale: 1.12 },
  mountains: { horizonHex: 0xa4c2e5, zenithHex: 0x12347c, tintWeight: 0.20, fogScale: 0.92 },
  jungle: { horizonHex: 0x7eb8b2, zenithHex: 0x17527e, tintWeight: 0.22, fogScale: 1.18 },
  snow: { horizonHex: 0xc2d8ee, zenithHex: 0x264b8a, tintWeight: 0.30, fogScale: 1.10 },
  savanna: { horizonHex: 0xdfb27c, zenithHex: 0x215aa1, tintWeight: 0.24, fogScale: 1.04 },
  swamp: { horizonHex: 0x7c967e, zenithHex: 0x263f4a, tintWeight: 0.34, fogScale: 1.32 },
  beach: { horizonHex: 0x8cc9f5, zenithHex: 0x1a56b8, tintWeight: 0.12, fogScale: 0.96 },
  ocean: { horizonHex: 0x76b7eb, zenithHex: 0x134a9e, tintWeight: 0.16, fogScale: 0.95 },
  river: { horizonHex: 0x82bded, zenithHex: 0x164ba3, tintWeight: 0.10, fogScale: 1.02 },
};

const MAX_CLOUD_COUNT = 44;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface SkyGraphicsOptions {
  cloudsEnabled: boolean;
  cloudCount: number;
  fogEnabled: boolean;
  fogDistanceScale: number;
  shadowFrustumSize: number;
  shadowRadius: number;
  shadowsEnabled: boolean;
  shadowMapSize: 512 | 1024 | 2048;
  weatherEffects: boolean;
  ambientEffects: boolean;
}

export class SkyManager {
  public scene: THREE.Scene;
  public timeOfDay: number = 0.5; // 0.0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset
  public isAutoCycle: boolean = true;
  public dayDurationSec: number = 600;

  public dirLight: THREE.DirectionalLight;
  public hemiLight: THREE.HemisphereLight;
  public sunMesh: THREE.Mesh;
  public moonMesh: THREE.Mesh;
  public skyDome: THREE.Mesh;
  public clouds: THREE.InstancedMesh;
  public fog: THREE.FogExp2;

  private skyMaterial: THREE.ShaderMaterial;
  private sunMaterial: THREE.MeshBasicMaterial;
  private moonMaterial: THREE.MeshBasicMaterial;
  private cloudMaterial: THREE.MeshLambertMaterial;
  private cloudPositions: { x: number; y: number; z: number; sx: number; sz: number; speed: number }[] = [];
  private dummyObj = new THREE.Object3D();
  public sunDir = new THREE.Vector3(0, 1, 0);
  public horizonColor = new THREE.Color(0x7fb4f2);
  public nightFactor: number = 0;
  public suggestedEnvIntensity: number = 0.36;

  // Pre-allocated scratch colors (zero GC per frame)
  private targetZenith = new THREE.Color(0x1644a6);
  private targetHorizon = new THREE.Color(0x67a1e0);
  private targetSunGlow = new THREE.Color(0xffe6ad);
  private targetDirColor = new THREE.Color(0xfff1d6);
  private targetHemiSky = new THREE.Color(0x9bbef2);
  private targetHemiGround = new THREE.Color(0x252f20);
  private targetCloudColor = new THREE.Color(0xe3ebf4);
  private targetFogColor = new THREE.Color(0x7fb4f2);
  private scratchColorA = new THREE.Color();
  private scratchColorB = new THREE.Color();
  private scratchColorC = new THREE.Color();
  private underwaterFogColor = new THREE.Color(0x031830);
  private underwaterZenithColor = new THREE.Color(0x021226);
  private lightningColor = new THREE.Color(0xbae6fd);

  // Graphics settings state (real controls)
  private cloudsEnabled: boolean = true;
  private activeCloudCount: number = MAX_CLOUD_COUNT;
  private fogEnabled: boolean = true;
  private fogDistanceScale: number = 1.0;
  private weatherAtmosphereEnabled: boolean = true;
  private ambientAtmosphereEnabled: boolean = true;

  // Smooth atmosphere tracking
  private currentFogDensity: number = 0.008;
  private currentDirIntensity: number = 1.0;
  private currentHemiIntensity: number = 0.32;
  private currentCloudOpacity: number = 0.80;
  private hasInitializedColors: boolean = false;
  private elapsed = 0;
  private disposed = false;

  private makeCelestialTexture(isSun: boolean): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const cx = 64;
    const cy = 64;

    if (isSun) {
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 64);
      grad.addColorStop(0.0, 'rgba(255, 255, 240, 1.0)');
      grad.addColorStop(0.26, 'rgba(255, 242, 180, 0.96)');
      grad.addColorStop(0.54, 'rgba(255, 194, 88, 0.44)');
      grad.addColorStop(0.82, 'rgba(255, 155, 42, 0.12)');
      grad.addColorStop(1.0, 'rgba(255, 140, 32, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
      // Crisp bright solar disc core
      ctx.fillStyle = '#fffef4';
      ctx.beginPath();
      ctx.arc(cx, cy, 22, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 62);
      grad.addColorStop(0.0, 'rgba(240, 248, 255, 1.0)');
      grad.addColorStop(0.38, 'rgba(203, 213, 225, 0.56)');
      grad.addColorStop(0.75, 'rgba(148, 163, 184, 0.16)');
      grad.addColorStop(1.0, 'rgba(148, 163, 184, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);

      ctx.fillStyle = '#e5edf5';
      ctx.beginPath();
      ctx.arc(cx, cy, 24, 0, Math.PI * 2);
      ctx.fill();

      // Lunar craters for subtle moon disc detail
      ctx.fillStyle = 'rgba(100, 116, 139, 0.34)';
      ctx.beginPath();
      ctx.arc(54, 56, 6, 0, Math.PI * 2);
      ctx.arc(72, 68, 8, 0, Math.PI * 2);
      ctx.arc(62, 76, 4, 0, Math.PI * 2);
      ctx.arc(74, 52, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  constructor(
    scene: THREE.Scene,
    shadowsEnabled: boolean = true,
    shadowMapSize: 512 | 1024 | 2048 = shadowsEnabled ? 2048 : 1024
  ) {
    this.scene = scene;

    // Atmospheric Horizon Fog
    this.fog = new THREE.FogExp2(0x9ec5ff, 0.008);
    this.scene.fog = this.fog;

    // Procedural Atmospheric Scattering Sky Dome (Rayleigh + Horizon Glow + Mie Corona + Milky Way + Stars)
    const domeGeom = new THREE.SphereGeometry(420, 32, 20);
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0x1644a6) },
        uHorizonColor: { value: new THREE.Color(0x67a1e0) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunGlowColor: { value: new THREE.Color(0xffe6ad) },
        uNightFactor: { value: 0.0 },
        uStarVisibility: { value: 1.0 },
        uTwilightFactor: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlowColor;
        uniform float uNightFactor;
        uniform float uStarVisibility;
        uniform float uTwilightFactor;
        uniform float uTime;
        varying vec3 vLocalPos;

        float starHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          vec3 dir = normalize(vLocalPos);
          float h = clamp(dir.y, 0.0, 1.0);
          float horizonBand = pow(1.0 - h, 3.2);
          vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.50));

          // Soft horizon aerial haze & directional sunrise/sunset belt
          vec3 sDir = normalize(uSunDir);
          float sunDot = max(dot(dir, sDir), 0.0);
          float antiSun = max(dot(dir, -sDir), 0.0);
          float mieWide = pow(sunDot, 4.5) * (0.20 + uTwilightFactor * 0.28) * (1.0 - h * 0.52);
          float halo = pow(sunDot, 16.0) * 0.42 + pow(sunDot, 110.0) * 0.80;
          sky += uSunGlowColor * (mieWide + halo) * (1.0 - uNightFactor * 0.86);

          // Warm horizon wrap during golden hour without blowing out daylight
          sky += uSunGlowColor * horizonBand * uTwilightFactor * (0.14 + 0.10 * sunDot - 0.04 * antiSun);

          // Milky Way galactic band & dual-scale twinkling starfield at night (damped by overcast/underwater)
          float starsStrength = uNightFactor * uStarVisibility;
          if (starsStrength > 0.04 && dir.y > 0.02) {
            float fade = smoothstep(0.02, 0.28, dir.y);
            float mwAxis = abs(dir.x * 0.62 + dir.z * 0.54 - dir.y * 0.56);
            float milkyWay = exp(-mwAxis * mwAxis * 16.0);
            float dust = sin(dir.x * 14.0 + dir.z * 11.0) * cos(dir.y * 16.0 - dir.x * 9.0) * 0.5 + 0.5;
            sky += vec3(0.08, 0.12, 0.25) * milkyWay * (0.45 + dust * 0.55) * starsStrength * fade;

            vec3 cell = floor(dir * 230.0);
            float n = starHash(cell);
            if (n > 0.9905) {
              float twinkle = 0.62 + 0.38 * sin(uTime * 2.6 + n * 140.0);
              vec3 starTint = mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.92, 0.78), fract(n * 37.0));
              float bright = n > 0.9975 ? 1.45 : 1.0;
              sky += starTint * starsStrength * twinkle * fade * bright;
            }
          }

          // Smooth lower hemisphere nadir darkening so horizon feels grounded
          if (dir.y < 0.0) {
            float below = clamp(-dir.y * 3.0, 0.0, 1.0);
            sky = mix(uHorizonColor, uZenithColor * 0.42, below);
          }

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(domeGeom, this.skyMaterial);
    this.skyDome.renderOrder = -2;
    this.scene.add(this.skyDome);

    // Directional Sun / Moon Light with tight tracking orthographic shadow frustum
    this.dirLight = new THREE.DirectionalLight(0xfff1d6, 1.0);
    this.dirLight.castShadow = shadowsEnabled;
    this.dirLight.shadow.mapSize.width = shadowMapSize;
    this.dirLight.shadow.mapSize.height = shadowMapSize;
    this.dirLight.shadow.camera.near = 1;
    this.dirLight.shadow.camera.far = 140;
    this.dirLight.shadow.camera.left = -32;
    this.dirLight.shadow.camera.right = 32;
    this.dirLight.shadow.camera.top = 32;
    this.dirLight.shadow.camera.bottom = -32;
    this.dirLight.shadow.bias = -0.00042;
    this.dirLight.shadow.normalBias = 0.022;
    this.dirLight.shadow.radius = 2;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // Balanced sky/ground hemisphere fill light for readable shadows without washout
    this.hemiLight = new THREE.HemisphereLight(0x9bbef2, 0x252f20, 0.34);
    this.scene.add(this.hemiLight);

    // 3D Celestial Sun & Moon Corona Discs
    const sunTex = this.makeCelestialTexture(true);
    this.sunMaterial = new THREE.MeshBasicMaterial({
      map: sunTex,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.sunMesh = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), this.sunMaterial);
    this.sunMesh.renderOrder = -1;
    this.scene.add(this.sunMesh);

    const moonTex = this.makeCelestialTexture(false);
    this.moonMaterial = new THREE.MeshBasicMaterial({
      map: moonTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.moonMesh = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), this.moonMaterial);
    this.moonMesh.renderOrder = -1;
    this.scene.add(this.moonMesh);

    // Instanced High-Altitude Volumetric Voxel Cloud Layer (single draw call)
    const cloudGeom = new THREE.BoxGeometry(1, 2.2, 1);
    this.cloudMaterial = new THREE.MeshLambertMaterial({
      color: 0xeaf0f7,
      transparent: true,
      opacity: 0.80,
    });
    this.clouds = new THREE.InstancedMesh(cloudGeom, this.cloudMaterial, MAX_CLOUD_COUNT);
    this.clouds.frustumCulled = false;

    for (let i = 0; i < MAX_CLOUD_COUNT; i++) {
      // Deterministic pseudo-random cloud spacing for pleasing composition
      const seed = (i * 2654435761) >>> 0;
      const r1 = ((seed & 0xffff) / 0xffff) - 0.5;
      const r2 = (((seed >>> 16) & 0xffff) / 0xffff) - 0.5;
      const r3 = (((i * 1597334677) >>> 0) % 1000) / 1000;
      const r4 = (((i * 3812015801) >>> 0) % 1000) / 1000;
      this.cloudPositions.push({
        x: r1 * 260,
        y: 78 + (i % 3) * 2.6,
        z: r2 * 260,
        sx: 11 + r3 * 19,
        sz: 8 + r4 * 15,
        speed: 1.15 + r3 * 0.85,
      });
    }
    this.scene.add(this.clouds);

    this.setTimeOfDay(0.5);
  }

  public setShadowQuality(
    enabled: boolean,
    mapSize: 512 | 1024 | 2048,
    frustumSize?: number,
    radius?: number
  ) {
    this.dirLight.castShadow = enabled;
    let camDirty = false;
    if (frustumSize !== undefined && this.dirLight.shadow.camera.right !== frustumSize) {
      const f = Math.max(16, Math.min(56, frustumSize));
      this.dirLight.shadow.camera.left = -f;
      this.dirLight.shadow.camera.right = f;
      this.dirLight.shadow.camera.top = f;
      this.dirLight.shadow.camera.bottom = -f;
      this.dirLight.shadow.camera.far = Math.max(120, f * 3.8);
      camDirty = true;
    }
    if (camDirty) {
      this.dirLight.shadow.camera.updateProjectionMatrix();
    }
    if (radius !== undefined) {
      this.dirLight.shadow.radius = radius;
    }
    if (this.dirLight.shadow.mapSize.width !== mapSize) {
      this.dirLight.shadow.mapSize.width = mapSize;
      this.dirLight.shadow.mapSize.height = mapSize;
      if (this.dirLight.shadow.map) {
        this.dirLight.shadow.map.dispose();
        this.dirLight.shadow.map = null;
      }
    }
  }

  public applyGraphicsOptions(opts: SkyGraphicsOptions) {
    this.cloudsEnabled = opts.cloudsEnabled;
    this.activeCloudCount = opts.cloudsEnabled
      ? Math.max(0, Math.min(MAX_CLOUD_COUNT, opts.cloudCount))
      : 0;
    this.clouds.visible = this.cloudsEnabled && this.activeCloudCount > 0;
    this.clouds.count = this.activeCloudCount;

    this.fogEnabled = opts.fogEnabled;
    this.fogDistanceScale = Math.max(0.5, Math.min(1.6, opts.fogDistanceScale));
    this.weatherAtmosphereEnabled = opts.weatherEffects;
    this.ambientAtmosphereEnabled = opts.ambientEffects;

    if (!this.fogEnabled) {
      if (this.scene.fog === this.fog) {
        this.scene.fog = null;
      }
    } else if (this.scene.fog !== this.fog) {
      this.scene.fog = this.fog;
    }

    this.setShadowQuality(
      opts.shadowsEnabled,
      opts.shadowMapSize,
      opts.shadowFrustumSize,
      opts.shadowRadius
    );
  }

  public setTimeOfDay(time: number) {
    this.timeOfDay = ((time % 1.0) + 1.0) % 1.0;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;

    this.scene.remove(this.skyDome);
    this.skyDome.geometry.dispose();
    this.skyMaterial.dispose();

    this.scene.remove(this.sunMesh);
    this.sunMesh.geometry.dispose();
    this.sunMaterial.map?.dispose();
    this.sunMaterial.dispose();

    this.scene.remove(this.moonMesh);
    this.moonMesh.geometry.dispose();
    this.moonMaterial.map?.dispose();
    this.moonMaterial.dispose();

    this.scene.remove(this.clouds);
    this.clouds.geometry.dispose();
    this.cloudMaterial.dispose();

    if (this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }
    this.scene.remove(this.dirLight);
    this.scene.remove(this.dirLight.target);
    this.scene.remove(this.hemiLight);

    if (this.scene.fog === this.fog) {
      this.scene.fog = null;
    }
  }

  public update(
    dt: number,
    centerPos: THREE.Vector3,
    weather: WeatherType = 'clear',
    isLightning: boolean = false,
    windSpeed: number = 1.6,
    windAngle: number = 0,
    isUnderwater: boolean = false,
    biome: BiomeId = 'plains'
  ) {
    const safeDt = Math.min(dt, 0.1);
    this.elapsed += safeDt;
    if (this.isAutoCycle) {
      this.timeOfDay = (this.timeOfDay + safeDt / this.dayDurationSec) % 1.0;
    }

    this.skyDome.position.copy(centerPos);
    this.skyMaterial.uniforms.uTime.value = this.elapsed;

    // Update drifting cloud layer in 1 draw call (respecting preset cloud count)
    if (this.cloudsEnabled && this.activeCloudCount > 0) {
      this.clouds.visible = !isUnderwater;
      const vx = Math.cos(windAngle) * windSpeed;
      const vz = Math.sin(windAngle) * windSpeed * 0.25;
      for (let i = 0; i < this.activeCloudCount; i++) {
        const c = this.cloudPositions[i];
        c.x += (vx + c.speed) * safeDt;
        c.z += vz * safeDt;
        if (c.x > 130) c.x -= 260;
        else if (c.x < -130) c.x += 260;
        if (c.z > 130) c.z -= 260;
        else if (c.z < -130) c.z += 260;
        this.dummyObj.position.set(centerPos.x + c.x, c.y, centerPos.z + c.z);
        this.dummyObj.scale.set(c.sx, 1, c.sz);
        this.dummyObj.updateMatrix();
        this.clouds.setMatrixAt(i, this.dummyObj.matrix);
      }
      this.clouds.count = this.activeCloudCount;
      this.clouds.instanceMatrix.needsUpdate = true;
    } else {
      this.clouds.visible = false;
    }

    // Continuous smooth solar & lunar orbit
    const angle = this.timeOfDay * Math.PI * 2 - Math.PI / 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    this.sunDir.set(cosA, sinA, 0.22).normalize();
    this.skyMaterial.uniforms.uSunDir.value.copy(this.sunDir);

    const orbitRadius = 260;
    this.sunMesh.position.set(
      centerPos.x + this.sunDir.x * orbitRadius,
      centerPos.y + this.sunDir.y * orbitRadius,
      centerPos.z + this.sunDir.z * orbitRadius
    );
    this.sunMesh.lookAt(centerPos);

    this.moonMesh.position.set(
      centerPos.x - this.sunDir.x * orbitRadius,
      centerPos.y - this.sunDir.y * orbitRadius,
      centerPos.z - this.sunDir.z * orbitRadius
    );
    this.moonMesh.lookAt(centerPos);

    const sunAlt = this.sunDir.y;

    // Smooth continuous blend factors (zero abrupt lighting jumps)
    const dayFactor = smoothstep(-0.08, 0.34, sunAlt);
    const noonFactor = smoothstep(0.08, 0.65, sunAlt);
    const nightFactor = 1.0 - smoothstep(-0.22, 0.08, sunAlt);
    const twilightFactor = Math.max(0, 1.0 - Math.abs(sunAlt - 0.02) / 0.26);
    const twilightSmooth = twilightFactor * twilightFactor * (3 - 2 * twilightFactor);

    this.nightFactor = nightFactor;
    this.skyMaterial.uniforms.uNightFactor.value = nightFactor;
    this.skyMaterial.uniforms.uTwilightFactor.value = twilightSmooth;

    // Zenith color: Deep Night -> Twilight Indigo -> Clear Azure
    this.scratchColorA.setHex(0x050918); // Night zenith
    this.scratchColorB.setHex(0x3a3d72); // Twilight zenith
    this.scratchColorC.setHex(0x1646a8); // Day zenith
    this.targetZenith
      .copy(this.scratchColorA)
      .lerp(this.scratchColorB, smoothstep(-0.26, 0.02, sunAlt))
      .lerp(this.scratchColorC, noonFactor);

    // Horizon color: Night Slate -> Golden Apricot -> Sky Blue
    this.scratchColorA.setHex(0x0d172a); // Night horizon
    this.scratchColorB.setHex(0xea7e38); // Golden hour horizon
    this.scratchColorC.setHex(0x74b0ea); // Clear day horizon
    this.targetHorizon
      .copy(this.scratchColorA)
      .lerp(this.scratchColorB, smoothstep(-0.22, 0.04, sunAlt))
      .lerp(this.scratchColorC, smoothstep(0.06, 0.42, sunAlt));

    // Biome-aware subtle atmosphere blending (when ambient effects enabled)
    const biomeTint = BIOME_ATMOSPHERE_TINTS[biome] || BIOME_ATMOSPHERE_TINTS.plains;
    if (this.ambientAtmosphereEnabled && biomeTint.tintWeight > 0) {
      const biomeMix = biomeTint.tintWeight * (0.35 + dayFactor * 0.65);
      this.scratchColorA.setHex(biomeTint.horizonHex);
      if (nightFactor > 0.1) {
        this.scratchColorA.multiplyScalar(1.0 - nightFactor * 0.72);
      }
      this.targetHorizon.lerp(this.scratchColorA, biomeMix);

      this.scratchColorA.setHex(biomeTint.zenithHex);
      if (nightFactor > 0.1) {
        this.scratchColorA.multiplyScalar(1.0 - nightFactor * 0.75);
      }
      this.targetZenith.lerp(this.scratchColorA, biomeMix * 0.6);
    }

    // Sun Mie corona glow color
    this.scratchColorA.setHex(0xf97316);
    this.scratchColorB.setHex(0xffe8b8);
    this.targetSunGlow.copy(this.scratchColorA).lerp(this.scratchColorB, noonFactor);

    // Smooth directional light position (sun during day/twilight, moon during night)
    const useMoonKey = sunAlt < -0.05;
    const keyX = useMoonKey ? -this.sunDir.x : this.sunDir.x;
    const keyY = useMoonKey ? Math.max(0.24, -this.sunDir.y) : Math.max(0.18, this.sunDir.y);
    const keyZ = useMoonKey ? -this.sunDir.z : this.sunDir.z;
    this.dirLight.position.set(
      centerPos.x + keyX * 56,
      centerPos.y + keyY * 56,
      centerPos.z + keyZ * 56
    );
    this.dirLight.target.position.copy(centerPos);
    this.dirLight.target.updateMatrixWorld();

    // Smooth directional sunlight / moonlight color & intensity
    this.scratchColorA.setHex(0x88aff0); // Crisp cool moonlight
    this.scratchColorB.setHex(0xff9b4f); // Warm sunrise/sunset sunlight
    this.scratchColorC.setHex(0xfff3dc); // Natural warm-white noon sun
    this.targetDirColor
      .copy(this.scratchColorA)
      .lerp(this.scratchColorB, smoothstep(-0.14, 0.04, sunAlt))
      .lerp(this.scratchColorC, smoothstep(0.08, 0.45, sunAlt));

    const sunIntensity = 0.56 + noonFactor * 0.54;
    const moonIntensity = 0.34;
    let targetDirIntensity =
      moonIntensity * nightFactor +
      (0.50 * (1.0 - noonFactor) + sunIntensity * noonFactor) * (1.0 - nightFactor);

    // Smooth hemisphere fill (cool sky / earthy bounce)
    this.scratchColorA.setHex(0x2e3f5c); // Night sky bounce
    this.scratchColorB.setHex(0x8ea0c9); // Twilight sky bounce
    this.scratchColorC.setHex(0xa2c6f5); // Day sky bounce
    this.targetHemiSky
      .copy(this.scratchColorA)
      .lerp(this.scratchColorB, smoothstep(-0.20, 0.04, sunAlt))
      .lerp(this.scratchColorC, noonFactor);

    this.scratchColorA.setHex(0x101722);
    this.scratchColorB.setHex(0x293221);
    this.targetHemiGround.copy(this.scratchColorA).lerp(this.scratchColorB, dayFactor);

    let targetHemiIntensity = 0.22 + dayFactor * 0.16;

    // Cloud color & opacity
    this.scratchColorA.setHex(0x2b3950);
    this.scratchColorB.setHex(0xeb9e70);
    this.scratchColorC.setHex(0xeaf1f8);
    this.targetCloudColor
      .copy(this.scratchColorA)
      .lerp(this.scratchColorB, smoothstep(-0.18, 0.04, sunAlt))
      .lerp(this.scratchColorC, smoothstep(0.08, 0.42, sunAlt));
    let targetCloudOpacity = 0.62 + dayFactor * 0.20;

    // Weather atmosphere modulation
    let fogDensity = 0.0078 * (this.ambientAtmosphereEnabled ? biomeTint.fogScale : 1.0);
    let starVisibility = 1.0;
    let sunDiscFade = smoothstep(-0.08, 0.06, sunAlt);
    let moonDiscFade = smoothstep(-0.02, 0.18, -sunAlt);

    if (this.weatherAtmosphereEnabled) {
      if (weather === 'thunder') {
        targetDirIntensity *= 0.36;
        targetHemiIntensity *= 0.88;
        this.targetZenith.multiplyScalar(0.42);
        this.targetHorizon.multiplyScalar(0.50);
        this.targetCloudColor.multiplyScalar(0.52);
        targetCloudOpacity = Math.min(0.92, targetCloudOpacity + 0.12);
        fogDensity = 0.0165;
        starVisibility = 0.12;
        sunDiscFade *= 0.20;
        moonDiscFade *= 0.25;
      } else if (weather === 'rain' || weather === 'snow') {
        targetDirIntensity *= 0.64;
        this.targetZenith.multiplyScalar(0.72);
        this.targetHorizon.multiplyScalar(0.78);
        this.targetCloudColor.multiplyScalar(0.76);
        targetCloudOpacity = Math.min(0.88, targetCloudOpacity + 0.08);
        fogDensity = weather === 'snow' ? 0.0145 : 0.0128;
        starVisibility = 0.22;
        sunDiscFade *= 0.38;
        moonDiscFade *= 0.42;
      } else if (weather === 'fog') {
        targetDirIntensity *= 0.78;
        fogDensity = 0.032;
        starVisibility = 0.18;
        sunDiscFade *= 0.45;
        moonDiscFade *= 0.40;
      }
    }

    // Apply distance fog preset scaling
    fogDensity *= this.fogDistanceScale;

    // Lightning flash pulse (keeps shadows & sky properly oriented)
    if (isLightning) {
      this.targetZenith.lerp(this.lightningColor, 0.62);
      this.targetHorizon.lerp(this.lightningColor, 0.58);
      this.targetDirColor.copy(this.lightningColor);
      targetDirIntensity = 1.82;
      targetHemiIntensity = 0.64;
      fogDensity = Math.min(fogDensity, 0.013);
    }

    // Underwater optical atmosphere override
    if (isUnderwater) {
      this.targetFogColor.copy(this.underwaterFogColor);
      this.targetZenith.lerp(this.underwaterZenithColor, 0.7);
      fogDensity = 0.112;
      starVisibility = 0.0;
      sunDiscFade *= 0.25;
      moonDiscFade *= 0.18;
      targetDirIntensity *= 0.68;
    } else {
      this.targetFogColor.copy(this.targetHorizon);
    }

    // Smooth exponential damping for seamless transitions across time, biomes, weather, and water
    const dampFast = isLightning || !this.hasInitializedColors ? 1.0 : 1.0 - Math.exp(-6.5 * safeDt);
    const dampAtmosphere = isLightning || !this.hasInitializedColors ? 1.0 : 1.0 - Math.exp(-3.2 * safeDt);
    this.hasInitializedColors = true;

    this.skyMaterial.uniforms.uZenithColor.value.lerp(this.targetZenith, dampAtmosphere);
    this.horizonColor.lerp(this.targetHorizon, dampAtmosphere);
    this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
    this.skyMaterial.uniforms.uSunGlowColor.value.lerp(this.targetSunGlow, dampAtmosphere);
    this.skyMaterial.uniforms.uStarVisibility.value = THREE.MathUtils.lerp(
      this.skyMaterial.uniforms.uStarVisibility.value,
      starVisibility,
      dampFast
    );

    this.dirLight.color.lerp(this.targetDirColor, dampFast);
    this.currentDirIntensity = THREE.MathUtils.lerp(this.currentDirIntensity, targetDirIntensity, dampFast);
    this.dirLight.intensity = this.currentDirIntensity;

    this.hemiLight.color.lerp(this.targetHemiSky, dampAtmosphere);
    this.hemiLight.groundColor.lerp(this.targetHemiGround, dampAtmosphere);
    this.currentHemiIntensity = THREE.MathUtils.lerp(this.currentHemiIntensity, targetHemiIntensity, dampAtmosphere);
    this.hemiLight.intensity = this.currentHemiIntensity;

    this.cloudMaterial.color.lerp(this.targetCloudColor, dampAtmosphere);
    this.currentCloudOpacity = THREE.MathUtils.lerp(this.currentCloudOpacity, targetCloudOpacity, dampAtmosphere);
    this.cloudMaterial.opacity = this.currentCloudOpacity;

    this.sunMaterial.opacity = sunDiscFade;
    this.sunMesh.visible = sunDiscFade > 0.02;
    this.moonMaterial.opacity = moonDiscFade * 0.96;
    this.moonMesh.visible = moonDiscFade > 0.02;

    this.fog.color.lerp(this.targetFogColor, isUnderwater ? dampFast : dampAtmosphere);
    this.currentFogDensity = THREE.MathUtils.lerp(this.currentFogDensity, fogDensity, isUnderwater ? dampFast : dampAtmosphere);
    this.fog.density = this.fogEnabled ? this.currentFogDensity : 0.0;

    // Suggested environment reflection intensity: richer in daylight, subdued at night/storm
    const weatherEnvScale =
      this.weatherAtmosphereEnabled && weather === 'thunder'
        ? 0.55
        : this.weatherAtmosphereEnabled && (weather === 'rain' || weather === 'snow' || weather === 'fog')
        ? 0.78
        : 1.0;
    this.suggestedEnvIntensity = (0.14 + dayFactor * 0.24) * weatherEnvScale;
  }
}
