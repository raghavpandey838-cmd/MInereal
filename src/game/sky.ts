/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { WeatherType } from './types';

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
  private cloudMaterial: THREE.MeshLambertMaterial;
  private cloudPositions: { x: number; y: number; z: number; sx: number; sz: number; speed: number }[] = [];
  private dummyObj = new THREE.Object3D();
  public sunDir = new THREE.Vector3(0, 1, 0);
  private targetColorA = new THREE.Color();
  private targetColorB = new THREE.Color();
  public horizonColor = new THREE.Color(0x7fb4f2);
  private underwaterFogColor = new THREE.Color(0x031830);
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
      grad.addColorStop(0.28, 'rgba(255, 244, 185, 0.95)');
      grad.addColorStop(0.55, 'rgba(255, 198, 92, 0.42)');
      grad.addColorStop(1.0, 'rgba(255, 160, 40, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
      // Crisp bright solar disc core
      ctx.fillStyle = '#fffef0';
      ctx.beginPath();
      ctx.arc(cx, cy, 22, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 62);
      grad.addColorStop(0.0, 'rgba(240, 248, 255, 1.0)');
      grad.addColorStop(0.38, 'rgba(203, 213, 225, 0.55)');
      grad.addColorStop(1.0, 'rgba(148, 163, 184, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);

      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cx, cy, 24, 0, Math.PI * 2);
      ctx.fill();

      // Lunar craters for realistic moon disc
      ctx.fillStyle = 'rgba(100, 116, 139, 0.35)';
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
    this.fog = new THREE.FogExp2(0x9ec5ff, 0.0082);
    this.scene.fog = this.fog;

    // Procedural Atmospheric Scattering Sky Dome (Rayleigh + Mie Corona + Milky Way + Stars)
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
          vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.48));

          // Subtle Rayleigh horizon warm scatter & Mie solar corona
          vec3 sDir = normalize(uSunDir);
          float sunDot = max(dot(dir, sDir), 0.0);
          float mieWide = pow(sunDot, 5.0) * 0.24 * (1.0 - h * 0.55);
          float halo = pow(sunDot, 16.0) * 0.45 + pow(sunDot, 110.0) * 0.85;
          sky += uSunGlowColor * (mieWide + halo) * (1.0 - uNightFactor * 0.88);

          // Milky Way galactic nebula band & dual-scale twinkling starfield at night
          if (uNightFactor > 0.05 && dir.y > 0.02) {
            float fade = smoothstep(0.02, 0.28, dir.y);
            float mwAxis = abs(dir.x * 0.62 + dir.z * 0.54 - dir.y * 0.56);
            float milkyWay = exp(-mwAxis * mwAxis * 16.0);
            float dust = sin(dir.x * 14.0 + dir.z * 11.0) * cos(dir.y * 16.0 - dir.x * 9.0) * 0.5 + 0.5;
            sky += vec3(0.09, 0.13, 0.26) * milkyWay * (0.45 + dust * 0.55) * uNightFactor * fade;

            vec3 cell = floor(dir * 230.0);
            float n = starHash(cell);
            if (n > 0.991) {
              float twinkle = 0.60 + 0.40 * sin(uTime * 2.8 + n * 140.0);
              vec3 starTint = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.92, 0.78), fract(n * 37.0));
              sky += starTint * uNightFactor * twinkle * fade * 1.25;
            }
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
    this.dirLight.shadow.camera.far = 130;
    this.dirLight.shadow.camera.left = -32;
    this.dirLight.shadow.camera.right = 32;
    this.dirLight.shadow.camera.top = 32;
    this.dirLight.shadow.camera.bottom = -32;
    this.dirLight.shadow.bias = -0.00045;
    this.dirLight.shadow.normalBias = 0.022;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // Balanced sky/ground hemisphere fill light for readable shadows without washout
    this.hemiLight = new THREE.HemisphereLight(0x9bbef2, 0x252f20, 0.30);
    this.scene.add(this.hemiLight);

    // 3D Celestial Sun & Moon Corona Discs
    const sunTex = this.makeCelestialTexture(true);
    this.sunMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.MeshBasicMaterial({
        map: sunTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.sunMesh.renderOrder = -1;
    this.scene.add(this.sunMesh);

    const moonTex = this.makeCelestialTexture(false);
    this.moonMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshBasicMaterial({
        map: moonTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.moonMesh.renderOrder = -1;
    this.scene.add(this.moonMesh);

    // Instanced High-Altitude Volumetric Voxel Cloud Layer (single draw call)
    const cloudGeom = new THREE.BoxGeometry(1, 2.2, 1);
    this.cloudMaterial = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.80,
    });
    const cloudCount = 44;
    this.clouds = new THREE.InstancedMesh(cloudGeom, this.cloudMaterial, cloudCount);
    this.clouds.frustumCulled = false;

    for (let i = 0; i < cloudCount; i++) {
      this.cloudPositions.push({
        x: (Math.random() - 0.5) * 260,
        y: 78 + (i % 3) * 2.5,
        z: (Math.random() - 0.5) * 260,
        sx: 10 + Math.random() * 18,
        sz: 8 + Math.random() * 14,
        speed: 1.2 + Math.random() * 0.8,
      });
    }
    this.scene.add(this.clouds);

    this.setTimeOfDay(0.5);
  }

  public setShadowQuality(enabled: boolean, mapSize: 512 | 1024 | 2048) {
    this.dirLight.castShadow = enabled;
    if (this.dirLight.shadow.mapSize.width !== mapSize) {
      this.dirLight.shadow.mapSize.width = mapSize;
      this.dirLight.shadow.mapSize.height = mapSize;
      if (this.dirLight.shadow.map) {
        this.dirLight.shadow.map.dispose();
        this.dirLight.shadow.map = null;
      }
    }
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
    const sunMat = this.sunMesh.material as THREE.MeshBasicMaterial;
    sunMat.map?.dispose();
    sunMat.dispose();

    this.scene.remove(this.moonMesh);
    this.moonMesh.geometry.dispose();
    const moonMat = this.moonMesh.material as THREE.MeshBasicMaterial;
    moonMat.map?.dispose();
    moonMat.dispose();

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
    _windAngle: number = 0,
    isUnderwater: boolean = false
  ) {
    this.elapsed += dt;
    if (this.isAutoCycle) {
      this.timeOfDay = (this.timeOfDay + dt / this.dayDurationSec) % 1.0;
    }

    this.skyDome.position.copy(centerPos);
    this.skyMaterial.uniforms.uTime.value = this.elapsed;

    // Update drifting cloud layer in 1 draw call
    for (let i = 0; i < this.cloudPositions.length; i++) {
      const c = this.cloudPositions[i];
      c.x += (windSpeed + c.speed) * dt;
      if (c.x > 130) c.x = -130;
      this.dummyObj.position.set(centerPos.x + c.x, c.y, centerPos.z + c.z);
      this.dummyObj.scale.set(c.sx, 1, c.sz);
      this.dummyObj.updateMatrix();
      this.clouds.setMatrixAt(i, this.dummyObj.matrix);
    }
    this.clouds.instanceMatrix.needsUpdate = true;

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

    const sunAltitude = this.sunDir.y;

    if (isLightning) {
      this.skyMaterial.uniforms.uZenithColor.value.setHex(0x94a3b8);
      this.skyMaterial.uniforms.uHorizonColor.value.setHex(0xcbd5e1);
      this.skyMaterial.uniforms.uNightFactor.value = 0.0;
      this.dirLight.intensity = 1.72;
      this.dirLight.color.setHex(0xbae6fd);
      this.hemiLight.intensity = 0.62;
      this.fog.color.setHex(0x94a3b8);
      this.fog.density = isUnderwater ? 0.075 : 0.014;
      if (isUnderwater) this.fog.color.copy(this.underwaterFogColor);
      return;
    }

    if (sunAltitude > 0.12) {
      const t = Math.min(1.0, (sunAltitude - 0.12) / 0.45);
      // Zenith: dusk slate -> balanced azure blue
      this.targetColorA.setHex(0x415285);
      this.targetColorB.setHex(0x1644a6);
      this.skyMaterial.uniforms.uZenithColor.value.copy(this.targetColorA).lerp(this.targetColorB, t);

      // Horizon: warm apricot -> clear sky blue
      this.targetColorA.setHex(0xdf8f4f);
      this.targetColorB.setHex(0x67a1e0);
      this.horizonColor.copy(this.targetColorA).lerp(this.targetColorB, t);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.skyMaterial.uniforms.uSunGlowColor.value.setHex(t < 0.4 ? 0xfb8634 : 0xffe6ad);
      this.skyMaterial.uniforms.uNightFactor.value = 0.0;

      // Shadow-casting Sun close enough to player so shadows stay razor-sharp
      this.dirLight.position.set(
        centerPos.x + this.sunDir.x * 55,
        centerPos.y + this.sunDir.y * 55,
        centerPos.z + this.sunDir.z * 55
      );
      this.dirLight.target.position.copy(centerPos);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.intensity = 0.98 * Math.max(0.45, sunAltitude);
      this.dirLight.color.setHex(t < 0.35 ? 0xffb36e : 0xfff1d6);
      this.hemiLight.intensity = 0.30;
      this.hemiLight.color.setHex(0x9bbef2);
      this.hemiLight.groundColor.setHex(0x252f20);
      this.cloudMaterial.color.setHex(t < 0.3 ? 0xebbd94 : 0xe3ebf4);
    } else if (sunAltitude > -0.12) {
      const t = (sunAltitude + 0.12) / 0.24;
      this.targetColorA.setHex(0x0a0f22);
      this.targetColorB.setHex(0x423668);
      this.skyMaterial.uniforms.uZenithColor.value.copy(this.targetColorA).lerp(this.targetColorB, t);

      this.targetColorA.setHex(0x1b1636);
      this.targetColorB.setHex(0xe86b25);
      this.horizonColor.copy(this.targetColorA).lerp(this.targetColorB, t);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.skyMaterial.uniforms.uSunGlowColor.value.setHex(0xf97316);
      this.skyMaterial.uniforms.uNightFactor.value = (1.0 - t) * 0.7;

      this.dirLight.position.set(
        centerPos.x + this.sunDir.x * 55,
        centerPos.y + Math.max(8, this.sunDir.y * 55),
        centerPos.z + this.sunDir.z * 55
      );
      this.dirLight.target.position.copy(centerPos);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.intensity = 0.50;
      this.dirLight.color.setHex(0xff8c42);
      this.hemiLight.intensity = 0.26;
      this.hemiLight.color.setHex(0x7c90bf);
      this.hemiLight.groundColor.setHex(0x1a1526);
      this.cloudMaterial.color.setHex(0xeb956a);
    } else {
      // Starry Night with crisp moonlight
      this.skyMaterial.uniforms.uZenithColor.value.setHex(0x040714);
      this.horizonColor.setHex(0x0d1526);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.skyMaterial.uniforms.uNightFactor.value = 1.0;

      this.dirLight.position.set(
        centerPos.x - this.sunDir.x * 55,
        centerPos.y + Math.max(12, -this.sunDir.y * 55),
        centerPos.z - this.sunDir.z * 55
      );
      this.dirLight.target.position.copy(centerPos);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.intensity = 0.32;
      this.dirLight.color.setHex(0x88abef);
      this.hemiLight.intensity = 0.18;
      this.hemiLight.color.setHex(0x303e52);
      this.hemiLight.groundColor.setHex(0x101722);
      this.cloudMaterial.color.setHex(0x2d3b4f);
    }

    // Weather atmospheric attenuation & horizon fog
    let fogDensity = 0.008;
    if (weather === 'thunder') {
      this.dirLight.intensity *= 0.32;
      this.skyMaterial.uniforms.uZenithColor.value.multiplyScalar(0.45);
      this.horizonColor.multiplyScalar(0.48);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.cloudMaterial.color.multiplyScalar(0.55);
      fogDensity = 0.017;
    } else if (weather === 'rain' || weather === 'snow') {
      this.dirLight.intensity *= 0.62;
      this.skyMaterial.uniforms.uZenithColor.value.multiplyScalar(0.72);
      this.horizonColor.multiplyScalar(0.76);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.cloudMaterial.color.multiplyScalar(0.75);
      fogDensity = 0.013;
    } else if (weather === 'fog') {
      fogDensity = 0.036;
    }

    // Underwater deep-ocean optical fog vs surface horizon fog
    if (isUnderwater) {
      this.fog.color.copy(this.underwaterFogColor);
      this.fog.density = 0.115;
    } else {
      this.fog.color.copy(this.horizonColor);
      this.fog.density = fogDensity;
    }
  }
}
