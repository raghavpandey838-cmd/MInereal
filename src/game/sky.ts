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
  private sunDir = new THREE.Vector3(0, 1, 0);
  private targetColorA = new THREE.Color();
  private targetColorB = new THREE.Color();
  private horizonColor = new THREE.Color(0x7fb4f2);
  private underwaterFogColor = new THREE.Color(0x031830);
  private elapsed = 0;

  constructor(scene: THREE.Scene, highQualityShadows: boolean = true) {
    this.scene = scene;

    // Atmospheric Horizon Fog
    this.fog = new THREE.FogExp2(0x9ec5ff, 0.009);
    this.scene.fog = this.fog;

    // Procedural Atmospheric Scattering Sky Dome (Zenith + Horizon + Sun Corona + Twinkling Stars)
    const domeGeom = new THREE.SphereGeometry(420, 32, 20);
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0x2563eb) },
        uHorizonColor: { value: new THREE.Color(0x93c5fd) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunGlowColor: { value: new THREE.Color(0xfff0c2) },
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
          vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.52));

          // Solar atmospheric scattering & warm aureole
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 12.0) * 0.42 + pow(sunDot, 96.0) * 0.75;
          sky += uSunGlowColor * halo * (1.0 - uNightFactor * 0.85);

          // Procedural twinkling starfield at night
          if (uNightFactor > 0.05 && dir.y > 0.04) {
            vec3 cell = floor(dir * 220.0);
            float n = starHash(cell);
            if (n > 0.992) {
              float twinkle = 0.65 + 0.35 * sin(uTime * 2.6 + n * 120.0);
              float fade = smoothstep(0.04, 0.25, dir.y);
              sky += vec3(0.85, 0.92, 1.0) * uNightFactor * twinkle * fade * 1.1;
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
    this.dirLight = new THREE.DirectionalLight(0xfff4e0, 1.12);
    this.dirLight.castShadow = true;
    const shadowRes = highQualityShadows ? 2048 : 1024;
    this.dirLight.shadow.mapSize.width = shadowRes;
    this.dirLight.shadow.mapSize.height = shadowRes;
    this.dirLight.shadow.camera.near = 1;
    this.dirLight.shadow.camera.far = 130;
    this.dirLight.shadow.camera.left = -32;
    this.dirLight.shadow.camera.right = 32;
    this.dirLight.shadow.camera.top = 32;
    this.dirLight.shadow.camera.bottom = -32;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.025;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // Warm/cool hemisphere fill light
    this.hemiLight = new THREE.HemisphereLight(0xbcd6fa, 0x2f3b26, 0.40);
    this.scene.add(this.hemiLight);

    // 3D Celestial Sun & Moon Discs
    this.sunMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshBasicMaterial({ color: 0xfff8d6, side: THREE.DoubleSide, fog: false })
    );
    this.scene.add(this.sunMesh);

    this.moonMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(17, 17),
      new THREE.MeshBasicMaterial({ color: 0xe2e8f0, side: THREE.DoubleSide, fog: false })
    );
    this.scene.add(this.moonMesh);

    // Instanced High-Altitude Volumetric Voxel Cloud Layer (single draw call)
    const cloudGeom = new THREE.BoxGeometry(1, 2.2, 1);
    this.cloudMaterial = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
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

  public setTimeOfDay(time: number) {
    this.timeOfDay = ((time % 1.0) + 1.0) % 1.0;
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
      this.skyMaterial.uniforms.uZenithColor.value.setHex(0xcbd5e1);
      this.skyMaterial.uniforms.uHorizonColor.value.setHex(0xf8fafc);
      this.skyMaterial.uniforms.uNightFactor.value = 0.0;
      this.dirLight.intensity = 2.8;
      this.dirLight.color.setHex(0xe0f2fe);
      this.hemiLight.intensity = 1.6;
      this.fog.color.setHex(0xe2e8f0);
      this.fog.density = isUnderwater ? 0.075 : 0.014;
      if (isUnderwater) this.fog.color.copy(this.underwaterFogColor);
      return;
    }

    if (sunAltitude > 0.12) {
      const t = Math.min(1.0, (sunAltitude - 0.12) / 0.45);
      // Zenith: dusk slate -> rich azure blue
      this.targetColorA.setHex(0x4b5c96);
      this.targetColorB.setHex(0x1b4eb8);
      this.skyMaterial.uniforms.uZenithColor.value.copy(this.targetColorA).lerp(this.targetColorB, t);

      // Horizon: golden apricot -> crisp atmospheric sky blue
      this.targetColorA.setHex(0xe89c58);
      this.targetColorB.setHex(0x78b2ed);
      this.horizonColor.copy(this.targetColorA).lerp(this.targetColorB, t);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.skyMaterial.uniforms.uSunGlowColor.value.setHex(t < 0.4 ? 0xff8f3a : 0xffe8b8);
      this.skyMaterial.uniforms.uNightFactor.value = 0.0;

      // Shadow-casting Sun close enough to player so shadows stay razor-sharp
      this.dirLight.position.set(
        centerPos.x + this.sunDir.x * 55,
        centerPos.y + this.sunDir.y * 55,
        centerPos.z + this.sunDir.z * 55
      );
      this.dirLight.target.position.copy(centerPos);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.intensity = 1.12 * Math.max(0.45, sunAltitude);
      this.dirLight.color.setHex(t < 0.35 ? 0xffb878 : 0xfff3d9);
      this.hemiLight.intensity = 0.40;
      this.hemiLight.color.setHex(0xbcd6fa);
      this.hemiLight.groundColor.setHex(0x2f3b26);
      this.cloudMaterial.color.setHex(t < 0.3 ? 0xf5cca8 : 0xeff4fa);
    } else if (sunAltitude > -0.12) {
      const t = (sunAltitude + 0.12) / 0.24;
      this.targetColorA.setHex(0x0b1026);
      this.targetColorB.setHex(0x4b3f72);
      this.skyMaterial.uniforms.uZenithColor.value.copy(this.targetColorA).lerp(this.targetColorB, t);

      this.targetColorA.setHex(0x1f193d);
      this.targetColorB.setHex(0xf97316);
      this.horizonColor.copy(this.targetColorA).lerp(this.targetColorB, t);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.skyMaterial.uniforms.uSunGlowColor.value.setHex(0xff7733);
      this.skyMaterial.uniforms.uNightFactor.value = (1.0 - t) * 0.7;

      this.dirLight.position.set(
        centerPos.x + this.sunDir.x * 55,
        centerPos.y + Math.max(8, this.sunDir.y * 55),
        centerPos.z + this.sunDir.z * 55
      );
      this.dirLight.target.position.copy(centerPos);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.intensity = 0.55;
      this.dirLight.color.setHex(0xff8c42);
      this.hemiLight.intensity = 0.36;
      this.hemiLight.color.setHex(0x93a8d4);
      this.cloudMaterial.color.setHex(0xfca572);
    } else {
      // Starry Night with crisp moonlight
      this.skyMaterial.uniforms.uZenithColor.value.setHex(0x040714);
      this.horizonColor.setHex(0x0f172a);
      this.skyMaterial.uniforms.uHorizonColor.value.copy(this.horizonColor);
      this.skyMaterial.uniforms.uNightFactor.value = 1.0;

      this.dirLight.position.set(
        centerPos.x - this.sunDir.x * 55,
        centerPos.y + Math.max(12, -this.sunDir.y * 55),
        centerPos.z - this.sunDir.z * 55
      );
      this.dirLight.target.position.copy(centerPos);
      this.dirLight.target.updateMatrixWorld();
      this.dirLight.intensity = 0.35;
      this.dirLight.color.setHex(0x93b4f5);
      this.hemiLight.intensity = 0.22;
      this.hemiLight.color.setHex(0x334155);
      this.hemiLight.groundColor.setHex(0x111827);
      this.cloudMaterial.color.setHex(0x334155);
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
