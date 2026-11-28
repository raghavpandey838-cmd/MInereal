/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BlockType,
  ItemId,
  ItemStack,
  GameMode,
  PlayerStats,
  GameSettings,
  FlightConfig,
  BuildConfig,
  BlockChange,
} from './game/types';
import { VoxelWorld } from './game/world';
import { PhysicsEngine } from './game/physics';
import { SkyManager } from './game/sky';
import { WeatherSystem } from './game/weather';
import { SoundManager } from './game/audio';
import { HandRenderer, BlockHighlightManager } from './game/handRenderer';
import { PlayerModel } from './game/playerModel';
import { EntityManager } from './game/mobs';
import { VehicleManager } from './game/vehicles';
import { WorldBuilder, ClipboardBlock } from './game/builder';
import { placeStructure, StructureTemplate } from './game/blueprints';
import { ADVANCEMENTS, Advancement } from './game/advancements';
import {
  BLOCK_DEFS,
  FOOD_RESTORE,
  ITEM_TO_BLOCK,
  ITEM_MAX_DURABILITY,
  getItemDisplayName,
} from './game/constants';
import { TitleScreen } from './components/TitleScreen';
import { GameHUD } from './components/GameHUD';
import { InventoryModal } from './components/InventoryModal';
import { SettingsModal } from './components/SettingsModal';
import { BuildMenuModal } from './components/BuildMenuModal';
import { CraftingTableModal } from './components/CraftingTableModal';
import { FurnaceModal } from './components/FurnaceModal';
import { ChestModal } from './components/ChestModal';
import { PauseMenu } from './components/PauseMenu';
import { AdvancementsModal } from './components/AdvancementsModal';
import { F3DebugScreen } from './components/F3DebugScreen';
import { TouchControls } from './components/TouchControls';

type ModalType =
  | 'none'
  | 'inventory'
  | 'settings'
  | 'build'
  | 'crafting_table'
  | 'furnace'
  | 'chest'
  | 'pause'
  | 'advancements';

const SAVE_KEY = 'mc_save_world_v2';

function addItemToInventoryList(
  inv: (ItemStack | null)[],
  id: ItemId,
  count: number
): (ItemStack | null)[] {
  const next = inv.map((s) => (s ? { ...s } : null));
  let remaining = count;
  const maxDur = ITEM_MAX_DURABILITY[id];
  const stackLimit = maxDur ? 1 : 64;

  if (stackLimit > 1) {
    for (let i = 0; i < next.length && remaining > 0; i++) {
      if (next[i] && next[i]!.id === id && next[i]!.count < stackLimit) {
        const add = Math.min(stackLimit - next[i]!.count, remaining);
        next[i]!.count += add;
        remaining -= add;
      }
    }
  }

  for (let i = 0; i < next.length && remaining > 0; i++) {
    if (!next[i]) {
      const add = Math.min(stackLimit, remaining);
      next[i] = maxDur ? { id, count: add, durability: maxDur, maxDurability: maxDur } : { id, count: add };
      remaining -= add;
    }
  }
  return next;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement>(null);

  const [gameState, setGameState] = useState<'title' | 'playing' | 'paused' | 'dead'>('title');
  const [gameMode, setGameMode] = useState<GameMode>('survival');
  const [isFlying, setIsFlying] = useState<boolean>(false);
  const [activeModal, setActiveModal] = useState<ModalType>('none');
  const [showF3, setShowF3] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [hasSavedWorld, setHasSavedWorld] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(SAVE_KEY);
    } catch {
      return false;
    }
  });

  const [flightConfig, setFlightConfig] = useState<FlightConfig>({
    speedMultiplier: 1,
    hoverLock: true,
    bankRoll: true,
    dynamicFov: true,
  });

  const [buildConfig, setBuildConfig] = useState<BuildConfig>({
    brushMode: 'single',
    symmetry: 'none',
    symmetryAnchor: null,
    replaceMode: false,
    reachDistance: 6,
    wandMode: false,
    pos1: null,
    pos2: null,
  });

  const [undoStack, setUndoStack] = useState<BlockChange[][]>([]);
  const [redoStack, setRedoStack] = useState<BlockChange[][]>([]);
  const [clipboard, setClipboard] = useState<ClipboardBlock[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [playerStats, setPlayerStats] = useState<PlayerStats>({
    health: 20,
    maxHealth: 20,
    hunger: 20,
    maxHunger: 20,
    saturation: 20,
    oxygen: 20,
    maxOxygen: 20,
    experience: 0,
    level: 1,
    armor: 0,
  });

  const [inventory, setInventory] = useState<(ItemStack | null)[]>(new Array(36).fill(null));
  const [selectedHotbarIndex, setSelectedHotbarIndex] = useState<number>(0);

  const [chestMap, setChestMap] = useState<Record<string, (ItemStack | null)[]>>({});
  const [activeChestKey, setActiveChestKey] = useState<string>('default');

  const [advancements, setAdvancements] = useState<Advancement[]>(() =>
    ADVANCEMENTS.map((a) => ({ ...a, unlocked: false }))
  );

  const [playerCoords, setPlayerCoords] = useState<{ x: number; y: number; z: number }>({ x: 0, y: 35, z: 0 });
  const [playerHeading, setPlayerHeading] = useState<string>('N');
  const [fpsDisplay, setFpsDisplay] = useState<number>(60);
  const [dragonHealth, setDragonHealth] = useState<{ current: number; max: number } | null>(null);
  const [mountedVehicleType, setMountedVehicleType] = useState<string | null>(null);
  const [isUnderwater, setIsUnderwater] = useState<boolean>(false);
  const [touchControlsEnabled, setTouchControlsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      'ontouchstart' in window ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
      Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
    );
  });
  const [touchSprint, setTouchSprint] = useState<boolean>(false);

  const [gameSettings, setGameSettings] = useState<GameSettings>({
    fov: 75,
    renderDistance: 3,
    graphicsPreset: 'ultra',
    soundVolume: 0.8,
    musicVolume: 0.5,
    weatherVolume: 0.6,
    weather: 'clear',
    season: 'summer',
    isAutoDayNight: true,
    windSway: false,
    cameraMode: 'first-person',
    mouseSensitivity: 0.0022,
  });

  const soundsRef = useRef<SoundManager>(new SoundManager());
  const lastSpaceDownRef = useRef<number>(0);
  const touchMoveRef = useRef<{ forward: number; right: number }>({ forward: 0, right: 0 });
  const lookTouchRef = useRef<{ id: number | null; lastX: number; lastY: number }>({
    id: null,
    lastX: 0,
    lastY: 0,
  });
  const vehicleKeysRef = useRef<Record<string, boolean>>({});
  const handleMineRef = useRef<() => void>(() => {});
  const handleInteractRef = useRef<() => void>(() => {});

  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    world: VoxelWorld;
    sky: SkyManager;
    weather: WeatherSystem;
    entities: EntityManager;
    vehicles: VehicleManager;
    hand: HandRenderer;
    highlighter: BlockHighlightManager;
    playerModel: PlayerModel;
    playerLight: THREE.PointLight;
    playerPos: THREE.Vector3;
    playerVel: THREE.Vector3;
    cameraYaw: number;
    cameraPitch: number;
    keys: Record<string, boolean>;
    isMining: boolean;
    miningTimer: number;
    headBobPhase: number;
    titlePanAngle: number;
    lastChunkCheck: number;
    lastUiUpdate: number;
    frameCount: number;
    lastFpsUpdate: number;
  } | null>(null);

  // Pre-allocated scratch vectors for zero-GC 60fps loop
  const scratchRef = useRef({
    horizForward: new THREE.Vector3(),
    horizRight: new THREE.Vector3(),
    moveVec: new THREE.Vector3(),
    eyePos: new THREE.Vector3(),
    lookEuler: new THREE.Euler(0, 0, 0, 'YXZ'),
    lookDir: new THREE.Vector3(),
    rayPos: new THREE.Vector3(),
    forwardDir: new THREE.Vector3(),
    titleTarget: new THREE.Vector3(0, 26, 0),
    fallPeakY: 36,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    lastSpaceHeld: false,
    lavaTimer: 0,
    drownTimer: 0,
    hungerDrainAccum: 0,
    regenTimer: 0,
    lastDragonKey: '',
    wasInWater: false,
    wasHeadInWater: false,
    wasGrounded: true,
    stepDistAccum: 0,
    swimTimer: 0,
    bubbleTimer: 0,
    sprintDustTimer: 0,
    landingDip: 0,
    cameraShake: 0,
  });

  // Refs synced to latest React state for global listeners & zero-teardown gameLoop
  const stateRefs = useRef({
    gameState,
    activeModal,
    gameMode,
    isFlying,
    flightConfig,
    buildConfig,
    inventory,
    selectedHotbarIndex,
    gameSettings,
    playerStats,
    touchControlsEnabled,
    touchSprint,
  });
  stateRefs.current = {
    gameState,
    activeModal,
    gameMode,
    isFlying,
    flightConfig,
    buildConfig,
    inventory,
    selectedHotbarIndex,
    gameSettings,
    playerStats,
    touchControlsEnabled,
    touchSprint,
  };

  const tryLockPointer = useCallback(() => {
    if (stateRefs.current.touchControlsEnabled) return;
    try {
      const canvas = mountRef.current?.querySelector('canvas');
      if (canvas && typeof canvas.requestPointerLock === 'function') {
        const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch {
      // Ignore pointer lock rejection on mobile/sandbox browsers
    }
  }, []);

  const handleTouchMoveInput = useCallback((forward: number, right: number) => {
    touchMoveRef.current.forward = forward;
    touchMoveRef.current.right = right;
  }, []);

  const handleTouchVirtualKey = useCallback((code: string, pressed: boolean) => {
    if (engineRef.current) {
      engineRef.current.keys[code] = pressed;
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2400);
  }, []);

  const unlockAdvancement = useCallback(
    (id: string) => {
      setAdvancements((prev) => {
        const target = prev.find((a) => a.id === id);
        if (!target || target.unlocked) return prev;
        soundsRef.current.playLevelUp();
        showToast(`Advancement Unlocked: ${target.title}`);
        return prev.map((a) => (a.id === id ? { ...a, unlocked: true, unlockedAt: Date.now() } : a));
      });
    },
    [showToast]
  );

  const pushUndo = useCallback((changes: BlockChange[]) => {
    if (!changes || changes.length === 0) return;
    setUndoStack((prev) => [...prev.slice(-39), changes]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setUndoStack((prev) => {
      if (prev.length === 0) {
        showToast('Nothing to undo');
        return prev;
      }
      const last = prev[prev.length - 1];
      WorldBuilder.undo(engine.world, last);
      setRedoStack((r) => [...r.slice(-39), last]);
      showToast(`Undid ${last.length} block${last.length === 1 ? '' : 's'}`);
      return prev.slice(0, -1);
    });
  }, [showToast]);

  const handleRedo = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setRedoStack((prev) => {
      if (prev.length === 0) {
        showToast('Nothing to redo');
        return prev;
      }
      const last = prev[prev.length - 1];
      WorldBuilder.redo(engine.world, last);
      setUndoStack((u) => [...u.slice(-39), last]);
      showToast(`Redid ${last.length} block${last.length === 1 ? '' : 's'}`);
      return prev.slice(0, -1);
    });
  }, [showToast]);

  const handlePickBlock = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const { buildConfig: cfg, gameMode: mode, selectedHotbarIndex: slotIdx } = stateRefs.current;
    const forwardDir = new THREE.Vector3(0, 0, -1).applyQuaternion(engine.camera.quaternion);
    const hit = engine.world.raycast(engine.camera.position, forwardDir, cfg.reachDistance);
    if (!hit.hit) return;

    const def = BLOCK_DEFS[hit.block];
    if (!def) return;
    const targetItem = def.itemId;

    setInventory((prev) => {
      const next = prev.map((s) => (s ? { ...s } : null));
      const existingIdx = next.findIndex((s) => s && s.id === targetItem);
      if (existingIdx !== -1) {
        const tmp = next[slotIdx];
        next[slotIdx] = next[existingIdx];
        next[existingIdx] = tmp;
        showToast(`Picked ${getItemDisplayName(targetItem)}`);
        return next;
      }
      if (mode === 'creative') {
        next[slotIdx] = { id: targetItem, count: 64 };
        showToast(`Equipped 64x ${getItemDisplayName(targetItem)}`);
        return next;
      }
      showToast(`No ${getItemDisplayName(targetItem)} in inventory`);
      return prev;
    });
    soundsRef.current.playPop();
  }, [showToast]);

  const applyPlayerDamage = useCallback((dmg: number, knockback?: THREE.Vector3) => {
    const { gameMode: mode, inventory: inv, selectedHotbarIndex: slotIdx } = stateRefs.current;
    if (mode === 'creative' || mode === 'spectator') return;

    if (knockback && engineRef.current) {
      engineRef.current.playerVel.x += knockback.x;
      engineRef.current.playerVel.y = Math.max(engineRef.current.playerVel.y, 4.4);
      engineRef.current.playerVel.z += knockback.z;
    }

    const held = inv[slotIdx];
    const hasShield = !!(held && held.id === 'shield');
    if (hasShield) soundsRef.current.playShieldBlock();
    else soundsRef.current.playHurt();

    scratchRef.current.cameraShake = Math.max(scratchRef.current.cameraShake, hasShield ? 0.14 : 0.34);

    setPlayerStats((prev) => {
      const actualDmg = hasShield ? Math.max(1, Math.floor(dmg * 0.35)) : dmg;
      const newHp = Math.max(0, prev.health - actualDmg);
      if (newHp <= 0) {
        setGameState('dead');
        document.exitPointerLock?.();
      }
      return { ...prev, health: newHp };
    });
  }, []);

  const applyDamageRef = useRef(applyPlayerDamage);
  applyDamageRef.current = applyPlayerDamage;

  // Save World to localStorage
  const handleSaveWorld = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const payload = {
        seed: engine.world.seed,
        gameMode: stateRefs.current.gameMode,
        isFlying: stateRefs.current.isFlying,
        playerPos: { x: engine.playerPos.x, y: engine.playerPos.y, z: engine.playerPos.z },
        timeOfDay: engine.sky.timeOfDay,
        inventory,
        gameSettings,
        modifiedBlocks: Array.from(engine.world.modifiedBlocks.entries()),
        advancements,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
      setHasSavedWorld(true);
      showToast('World saved to local storage');
    } catch {
      showToast('Could not save world (storage limit reached)');
    }
  }, [inventory, gameSettings, advancements, showToast]);

  // Load World from localStorage
  const handleLoadWorld = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);

      engine.world.setSeed(data.seed || 42817);
      engine.world.resetFluidSimulation();
      engine.world.modifiedBlocks.clear();
      if (Array.isArray(data.modifiedBlocks)) {
        for (const [k, v] of data.modifiedBlocks) {
          engine.world.modifiedBlocks.set(k, v as BlockType);
        }
      }
      engine.world.chunks.forEach((c) => c.dispose());
      engine.world.chunks.clear();

      const px = data.playerPos?.x ?? 0;
      const py = data.playerPos?.y ?? 36;
      const pz = data.playerPos?.z ?? 0;
      engine.world.generateInitialWorld(px, pz, data.gameSettings?.renderDistance || 3);
      engine.world.rebuildDirtyChunks();

      engine.playerPos.set(px, py, pz);
      engine.playerVel.set(0, 0, 0);
      engine.cameraYaw = 0;
      engine.cameraPitch = 0;
      engine.camera.rotation.set(0, 0, 0, 'YXZ');
      scratchRef.current.fallPeakY = py;
      scratchRef.current.coyoteTimer = 0;
      scratchRef.current.jumpBufferTimer = 0;
      scratchRef.current.lavaTimer = 0;
      scratchRef.current.drownTimer = 0;
      scratchRef.current.hungerDrainAccum = 0;
      scratchRef.current.regenTimer = 0;
      scratchRef.current.lastDragonKey = '';
      scratchRef.current.wasInWater = false;
      scratchRef.current.wasHeadInWater = false;
      scratchRef.current.wasGrounded = true;
      scratchRef.current.stepDistAccum = 0;
      scratchRef.current.landingDip = 0;
      scratchRef.current.cameraShake = 0;
      setIsUnderwater(false);

      setGameMode(data.gameMode || 'survival');
      setIsFlying(!!data.isFlying);
      if (Array.isArray(data.inventory)) setInventory(data.inventory);
      if (data.gameSettings) setGameSettings((prev) => ({ ...prev, ...data.gameSettings }));
      if (Array.isArray(data.advancements)) setAdvancements(data.advancements);
      engine.sky.setTimeOfDay(typeof data.timeOfDay === 'number' ? data.timeOfDay : 0.5);

      setActiveModal('none');
      setGameState('playing');
      showToast('Loaded saved world');
      tryLockPointer();
    } catch {
      showToast('Failed to load saved world');
    }
  }, [showToast, tryLockPointer]);

  // Mount Three.js Engine
  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;
    mountEl.replaceChildren();

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 600);
    camera.rotation.order = 'YXZ';
    scene.add(camera);

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      stencil: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));

    mountEl.appendChild(renderer.domElement);

    // Procedural Studio/Sky Environment IBL for realistic PBR water, ice, glass, armor & ore reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const onContextLost = (e: Event) => e.preventDefault();
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const world = new VoxelWorld(scene, 42817);
    world.atlasTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    world.generateInitialWorld(0, 0);

    const sky = new SkyManager(scene, !isSoftwareGl);
    const weather = new WeatherSystem(scene);
    weather.onThunder = () => soundsRef.current.playThunder();

    const entities = new EntityManager(scene);
    entities.onDragonDefeated = () => unlockAdvancement('free_end');
    entities.onExplosion = () => {
      soundsRef.current.playExplosion();
      scratchRef.current.cameraShake = 0.6;
    };
    entities.onSplash = (_x, _y, _z, inten) => soundsRef.current.playSplash(inten);
    entities.onMobSound = (t) => soundsRef.current.playMobSound(t);

    const vehicles = new VehicleManager(scene);
    const hand = new HandRenderer(camera);
    const highlighter = new BlockHighlightManager(scene);
    const playerModel = new PlayerModel(scene);
    const playerLight = new THREE.PointLight(0xffb454, 0, 15, 1.7);
    scene.add(playerLight);

    const playerPos = new THREE.Vector3(0, 36, 0);
    const playerVel = new THREE.Vector3(0, 0, 0);

    engineRef.current = {
      scene,
      camera,
      renderer,
      world,
      sky,
      weather,
      entities,
      vehicles,
      hand,
      highlighter,
      playerModel,
      playerLight,
      playerPos,
      playerVel,
      cameraYaw: 0,
      cameraPitch: 0,
      keys: {},
      isMining: false,
      miningTimer: 0,
      headBobPhase: 0,
      titlePanAngle: 0,
      lastChunkCheck: 0,
      lastUiUpdate: 0,
      frameCount: 0,
      lastFpsUpdate: performance.now(),
    };

    const handleResize = () => {
      if (!engineRef.current) return;
      const { camera: cam, renderer: rend } = engineRef.current;
      cam.aspect = window.innerWidth / window.innerHeight;
      cam.updateProjectionMatrix();
      rend.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    const handleKeyDown = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;
      const { gameState: curState, activeModal: curModal } = stateRefs.current;

      engine.keys[e.code] = true;

      if (curState !== 'playing') return;

      // Escape: close open modal or toggle pause menu
      if (e.code === 'Escape') {
        e.preventDefault();
        document.exitPointerLock?.();
        setActiveModal((prev) => (prev === 'none' ? 'pause' : 'none'));
        return;
      }

      // Close active modals with E or B
      if (curModal !== 'none') {
        if (e.code === 'KeyE' && curModal === 'inventory') {
          setActiveModal('none');
          tryLockPointer();
        } else if (e.code === 'KeyB' && curModal === 'build') {
          setActiveModal('none');
          tryLockPointer();
        }
        return;
      }

      // Digits 1..9: Hotbar
      if (e.code.startsWith('Digit')) {
        const num = parseInt(e.code.replace('Digit', ''), 10);
        if (num >= 1 && num <= 9) setSelectedHotbarIndex(num - 1);
      }

      // Double-tap Spacebar toggles flight cleanly
      if (e.code === 'Space' && !e.repeat) {
        const now = performance.now();
        if (now - lastSpaceDownRef.current < 280) {
          lastSpaceDownRef.current = 0;
          setIsFlying((prev) => {
            const next = !prev;
            showToast(next ? 'Flight Enabled (Double-Space)' : 'Flight Disabled');
            return next;
          });
        } else {
          lastSpaceDownRef.current = now;
        }
      }

      // E: Mount/dismount nearby vehicle OR toggle Inventory
      if (e.code === 'KeyE' && !e.repeat) {
        const mountRes = engine.vehicles.toggleMountNearest(engine.playerPos);
        if (mountRes.action === 'mounted' && mountRes.mounted) {
          setMountedVehicleType(mountRes.mounted.type);
          showToast(`Mounted ${mountRes.mounted.type} — WASD to drive, [E] to exit`);
          return;
        }
        if (mountRes.action === 'dismounted') {
          setMountedVehicleType(null);
          showToast('Dismounted vehicle');
          return;
        }
        document.exitPointerLock?.();
        setActiveModal('inventory');
      }

      // B: Architect & Flight Studio
      if (e.code === 'KeyB' && !e.repeat) {
        document.exitPointerLock?.();
        setActiveModal('build');
      }

      // F: Toggle Flight
      if (e.code === 'KeyF' && !e.repeat) {
        setIsFlying((prev) => {
          const next = !prev;
          showToast(next ? 'Flight Mode ON' : 'Flight Mode OFF');
          return next;
        });
      }

      // H: Toggle Hover Lock
      if (e.code === 'KeyH' && !e.repeat) {
        setFlightConfig((prev) => {
          const next = !prev.hoverLock;
          showToast(next ? 'Hover Lock ON' : 'Hover Lock OFF');
          return { ...prev, hoverLock: next };
        });
      }

      // [ and ] adjust flight speed multiplier
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        const speeds: (0.5 | 1 | 2 | 4)[] = [0.5, 1, 2, 4];
        setFlightConfig((prev) => {
          const idx = speeds.indexOf(prev.speedMultiplier);
          const nextIdx =
            e.code === 'BracketRight' ? Math.min(speeds.length - 1, idx + 1) : Math.max(0, idx - 1);
          const nextSpeed = speeds[nextIdx];
          showToast(`Flight Speed: ${nextSpeed}x`);
          return { ...prev, speedMultiplier: nextSpeed };
        });
      }

      // M: Cycle Symmetry
      if (e.code === 'KeyM' && !e.repeat) {
        const order: ('none' | 'x' | 'z' | 'xz')[] = ['none', 'x', 'z', 'xz'];
        setBuildConfig((prev) => {
          const next = order[(order.indexOf(prev.symmetry) + 1) % order.length];
          const anchor =
            prev.symmetryAnchor || {
              x: Math.floor(engine.playerPos.x),
              z: Math.floor(engine.playerPos.z),
            };
          showToast(`Symmetry: ${next.toUpperCase()}`);
          return { ...prev, symmetry: next, symmetryAnchor: anchor };
        });
      }

      // Z / Y: Undo / Redo
      if (e.code === 'KeyZ' && !e.repeat) handleUndo();
      if (e.code === 'KeyY' && !e.repeat) handleRedo();

      // G: Pick Block
      if (e.code === 'KeyG' && !e.repeat) handlePickBlock();

      // F3: Debug Screen
      if (e.code === 'F3') {
        e.preventDefault();
        setShowF3((prev) => !prev);
      }

      // F5: Camera Perspective
      if (e.code === 'F5') {
        e.preventDefault();
        setGameSettings((prev) => ({
          ...prev,
          cameraMode:
            prev.cameraMode === 'first-person'
              ? 'third-person-back'
              : prev.cameraMode === 'third-person-back'
              ? 'third-person-front'
              : 'first-person',
        }));
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (engineRef.current) engineRef.current.keys[e.code] = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      envTarget.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      engineRef.current = null;
    };
  }, [handleUndo, handleRedo, handlePickBlock, showToast, unlockAdvancement, tryLockPointer]);

  useEffect(() => {
    if (gameState !== 'playing' || activeModal !== 'none') {
      lookTouchRef.current.id = null;
      touchMoveRef.current.forward = 0;
      touchMoveRef.current.right = 0;
    }
  }, [gameState, activeModal]);

  // Live Settings Synchronization
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sky.isAutoCycle = gameSettings.isAutoDayNight;
    const muted = isMuted || gameSettings.soundVolume <= 0.01;
    soundsRef.current.setMuted(muted);
    soundsRef.current.masterVolume = gameSettings.soundVolume;
    soundsRef.current.weatherVolume = gameSettings.weatherVolume;

    const preset = gameSettings.graphicsPreset;
    if (preset === 'low') {
      engine.renderer.setPixelRatio(1);
      engine.renderer.shadowMap.enabled = false;
      engine.renderer.toneMappingExposure = 0.90;
    } else if (preset === 'medium') {
      engine.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      engine.renderer.shadowMap.enabled = true;
      engine.renderer.toneMappingExposure = 0.92;
    } else if (preset === 'cinematic') {
      engine.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      engine.renderer.shadowMap.enabled = true;
      engine.renderer.toneMappingExposure = 1.00;
    } else {
      engine.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      engine.renderer.shadowMap.enabled = true;
      engine.renderer.toneMappingExposure = 0.92;
    }
  }, [gameSettings, isMuted]);

  // Update held item mesh on hand
  useEffect(() => {
    if (!engineRef.current) return;
    const held = inventory[selectedHotbarIndex];
    engineRef.current.hand.updateHeldItem(held ? held.id : null);
  }, [inventory, selectedHotbarIndex]);

  // Sync camera FOV immediately when user adjusts FOV slider
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (Math.abs(engine.camera.fov - gameSettings.fov) > 0.1) {
      engine.camera.fov = gameSettings.fov;
      engine.camera.updateProjectionMatrix();
    }
  }, [gameSettings.fov]);

  // Update WorldEdit Selection Box & Symmetry Marker only when buildConfig changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.highlighter.updateSelectionBox(buildConfig.pos1, buildConfig.pos2);
    engine.highlighter.updateSymmetryMarker(
      buildConfig.symmetry !== 'none' ? buildConfig.symmetryAnchor : null,
      engine.playerPos.y
    );
  }, [buildConfig]);

  // Main Render & Physics Game Loop (mounts once — reads stateRefs to prevent React re-render stalls)
  useEffect(() => {
    let animId: number;
    let lastTime = performance.now();

    const gameLoop = (time: number) => {
      animId = requestAnimationFrame(gameLoop);
      const engine = engineRef.current;
      if (!engine) return;

      const dt = Math.min((time - lastTime) * 0.001, 0.05);
      lastTime = time;

      const s = stateRefs.current;
      const sc = scratchRef.current;

      engine.frameCount++;
      if (time - engine.lastFpsUpdate > 1000) {
        setFpsDisplay(engine.frameCount);
        engine.frameCount = 0;
        engine.lastFpsUpdate = time;
      }

      if (s.gameState === 'title') {
        engine.titlePanAngle += dt * 0.15;
        const radius = 25;
        engine.camera.position.set(
          Math.sin(engine.titlePanAngle) * radius,
          35,
          Math.cos(engine.titlePanAngle) * radius
        );
        engine.camera.lookAt(0, 26, 0);
        engine.camera.rotation.z = 0;
        engine.sky.update(dt, sc.titleTarget);
        engine.renderer.render(engine.scene, engine.camera);
        return;
      }

      if (s.gameState === 'paused' || s.gameState === 'dead' || s.activeModal !== 'none') {
        engine.sky.update(dt * 0.2, engine.playerPos, s.gameSettings.weather);
        engine.renderer.render(engine.scene, engine.camera);
        return;
      }

      const {
        world,
        sky,
        weather,
        entities,
        vehicles,
        hand,
        highlighter,
        playerModel,
        playerPos,
        playerVel,
        camera,
        keys,
      } = engine;

      world.updateShaders(time * 0.001);
      world.stepFluids(dt, playerPos, (rx, ry, rz) => {
        entities.spawnParticleBurst(rx + 0.5, ry + 0.85, rz + 0.5, '#e2e8f0', 7);
        soundsRef.current.playFizz();
      });
      weather.setWeather(s.gameSettings.weather);
      weather.update(dt, playerPos, sky.timeOfDay, true);
      sky.update(
        dt,
        playerPos,
        s.gameSettings.weather,
        weather.isLightningFlashing,
        weather.windSpeed,
        weather.windAngle,
        sc.wasHeadInWater
      );

      // Handheld dynamic torch / lantern / lava-bucket illumination
      const heldIdNow = s.inventory[s.selectedHotbarIndex]?.id;
      const isWarmHeld =
        heldIdNow === 'torch' ||
        heldIdNow === 'lantern' ||
        heldIdNow === 'glowstone' ||
        heldIdNow === 'lava_bucket';
      const isSoulHeld = heldIdNow === 'soul_lantern' || heldIdNow === 'sea_lantern';
      if (isWarmHeld || isSoulHeld) {
        engine.playerLight.position.set(playerPos.x, playerPos.y + 1.35, playerPos.z);
        engine.playerLight.color.setHex(isSoulHeld ? 0x38bdf8 : 0xffaa44);
        const flicker = isWarmHeld ? 1.85 + Math.sin(time * 0.011) * 0.16 : 1.75;
        engine.playerLight.intensity = flicker;
      } else {
        engine.playerLight.intensity = 0;
      }

      if (time - engine.lastChunkCheck > 160) {
        engine.lastChunkCheck = time;
        world.updateChunksAroundPlayer(playerPos.x, playerPos.z, s.gameSettings.renderDistance);
      }

      if (keys['ArrowLeft']) engine.cameraYaw += 2.4 * dt;
      if (keys['ArrowRight']) engine.cameraYaw -= 2.4 * dt;

      const vk = vehicleKeysRef.current;
      vk['KeyW'] = !!(keys['KeyW'] || touchMoveRef.current.forward > 0.25);
      vk['KeyS'] = !!(keys['KeyS'] || touchMoveRef.current.forward < -0.25);
      vk['KeyA'] = !!(keys['KeyA'] || touchMoveRef.current.right < -0.25);
      vk['KeyD'] = !!(keys['KeyD'] || touchMoveRef.current.right > 0.25);
      vehicles.updateVehicles(world, dt, vk, (sx, sy, sz) => {
        entities.spawnParticleBurst(sx, sy, sz, '#7dd3fc', 3);
        soundsRef.current.playSplash(0.35);
      });

      const isSprinting = !!(keys['ControlLeft'] || keys['ControlRight'] || keys['KeyR'] || s.touchSprint);
      const isSneaking = !!(keys['ShiftLeft'] || keys['ShiftRight']);
      let moveForward = touchMoveRef.current.forward;
      let moveRight = touchMoveRef.current.right;
      if (keys['KeyW']) moveForward += 1;
      if (keys['KeyS']) moveForward -= 1;
      if (keys['KeyA']) moveRight -= 1;
      if (keys['KeyD']) moveRight += 1;

      const spaceDown = !!keys['Space'];
      const spaceJustPressed = spaceDown && !sc.lastSpaceHeld;
      sc.lastSpaceHeld = spaceDown;

      if (spaceJustPressed) sc.jumpBufferTimer = 0.13;
      else if (sc.jumpBufferTimer > 0) sc.jumpBufferTimer = Math.max(0, sc.jumpBufferTimer - dt);

      // Decay landing camera dip & explosion shockwave shake
      sc.landingDip = THREE.MathUtils.damp(sc.landingDip, 0, 14, dt);
      sc.cameraShake = THREE.MathUtils.damp(sc.cameraShake, 0, 9, dt);

      if (vehicles.mountedVehicle) {
        const v = vehicles.mountedVehicle;
        playerPos.set(v.x, v.y + 0.5, v.z);
        playerVel.set(0, 0, 0);
        sc.fallPeakY = playerPos.y;
      } else {
        const flySpeedBoost = s.isFlying ? s.flightConfig.speedMultiplier : 1;
        let baseSpeed = s.isFlying
          ? (isSprinting ? 18.0 : 10.0) * flySpeedBoost
          : isSprinting
          ? PhysicsEngine.SPRINT_SPEED
          : isSneaking
          ? PhysicsEngine.SNEAK_SPEED
          : PhysicsEngine.WALK_SPEED;

        if (!s.isFlying && sc.wasInWater) {
          baseSpeed *= isSprinting ? 0.85 : 0.78;
        }

        sc.horizForward.set(-Math.sin(engine.cameraYaw), 0, -Math.cos(engine.cameraYaw)).normalize();
        sc.horizRight.set(Math.cos(engine.cameraYaw), 0, -Math.sin(engine.cameraYaw)).normalize();

        const rawInputMag = Math.hypot(moveForward, moveRight);
        const inputMag = Math.min(1, rawInputMag);
        sc.moveVec.set(0, 0, 0);
        if (rawInputMag > 0.001) {
          sc.moveVec
            .addScaledVector(sc.horizForward, moveForward)
            .addScaledVector(sc.horizRight, moveRight)
            .normalize()
            .multiplyScalar(inputMag);
        }

        // True surface & mid-air momentum acceleration (ice slip vs crisp ground vs mid-air inertia)
        const hasInput = rawInputMag > 0.02;
        const accel = s.isFlying
          ? 20.0
          : sc.wasInWater
          ? 7.5
          : sc.wasGrounded
          ? 18.0
          : 6.2;

        if (hasInput || s.isFlying) {
          playerVel.x += (sc.moveVec.x * baseSpeed - playerVel.x) * Math.min(1.0, accel * dt);
          playerVel.z += (sc.moveVec.z * baseSpeed - playerVel.z) * Math.min(1.0, accel * dt);
        } else {
          // Ground friction vs air drag
          const dragRate = sc.wasGrounded ? 14.0 : 1.8;
          playerVel.x *= Math.exp(-dragRate * dt);
          playerVel.z *= Math.exp(-dragRate * dt);
        }

        if (s.isFlying) {
          let flyVy = 0;
          if (spaceDown) flyVy += baseSpeed * 0.85;
          if (keys['ShiftLeft'] || keys['KeyC']) flyVy -= baseSpeed * 0.85;
          if (flyVy === 0 && s.flightConfig.hoverLock) {
            playerVel.y *= Math.exp(-16.0 * dt);
            if (Math.abs(playerVel.y) < 0.02) playerVel.y = 0;
          } else {
            playerVel.y += (flyVy - playerVel.y) * Math.min(1.0, 12.0 * dt);
          }
          sc.fallPeakY = playerPos.y;
          if (Math.hypot(playerVel.x, playerVel.y, playerVel.z) > 13) {
            soundsRef.current.playFlightWhoosh(Math.hypot(playerVel.x, playerVel.z) / 16);
          }
        } else {
          playerVel.y = Math.max(-PhysicsEngine.TERMINAL_VELOCITY, playerVel.y - PhysicsEngine.GRAVITY * dt);
        }

        // Strict Minecraft collision + sneak cliff edge guard
        const moveRes = PhysicsEngine.moveEntity(
          world,
          playerPos,
          playerVel,
          0.3,
          1.8,
          dt,
          false,
          s.gameMode === 'spectator',
          isSneaking && !s.isFlying && s.gameMode !== 'spectator'
        );

        // Ice low-friction slide & Sand/Honey footing adjustments
        if (!s.isFlying) {
          if (moveRes.onIce) {
            if (hasInput) {
              playerVel.x += sc.moveVec.x * 5.2 * dt;
              playerVel.z += sc.moveVec.z * 5.2 * dt;
            } else {
              // Cancel strong ground friction on ice for authentic glide
              playerVel.x *= Math.exp(10.0 * dt);
              playerVel.z *= Math.exp(10.0 * dt);
              const maxIce = 8.2;
              const spd = Math.hypot(playerVel.x, playerVel.z);
              if (spd > maxIce) {
                playerVel.x = (playerVel.x / spd) * maxIce;
                playerVel.z = (playerVel.z / spd) * maxIce;
              }
            }
          } else if (moveRes.onHoney) {
            playerVel.x *= Math.exp(-9.0 * dt);
            playerVel.z *= Math.exp(-9.0 * dt);
          }
          if (moveRes.touchingHoneyWall && playerVel.y < -2.4) {
            playerVel.y = -2.4;
          }
        }

        // Update underwater HUD tint state only when eye submersion crosses water surface
        if (moveRes.headInWater !== sc.wasHeadInWater) {
          sc.wasHeadInWater = moveRes.headInWater;
          setIsUnderwater(moveRes.headInWater);
        }

        // Water splash on entry/exit + true Archimedes buoyancy + currents + diving + swim sounds
        if (!s.isFlying) {
          if (!sc.wasInWater && moveRes.inWater) {
            const impactSpd = Math.abs(playerVel.y);
            soundsRef.current.playSplash(Math.max(0.45, Math.min(1.6, impactSpd / 10 + 0.35)));
            entities.spawnParticleBurst(playerPos.x, playerPos.y + 0.7, playerPos.z, '#7dd3fc', 12);
          } else if (sc.wasInWater && !moveRes.inWater && playerVel.y > 1.5) {
            soundsRef.current.playSplash(0.42);
          }

          if (moveRes.inWater) {
            sc.fallPeakY = playerPos.y;
            sc.coyoteTimer = 0.08;

            // Archimedes upward buoyant force proportional to submerged body fraction
            const buoyancyAccel = PhysicsEngine.GRAVITY * 1.24 * moveRes.waterSubmersion;
            playerVel.y += buoyancyAccel * dt;

            // Fluid viscosity damping + water stream current drift
            playerVel.x = playerVel.x * Math.exp(-3.1 * dt) + moveRes.waterFlowX * 3.2 * dt;
            playerVel.z = playerVel.z * Math.exp(-3.1 * dt) + moveRes.waterFlowZ * 3.2 * dt;
            playerVel.y *= Math.exp(-3.6 * dt);

            if (spaceDown) {
              const blockAboveFeet = world.getBlock(
                Math.floor(playerPos.x),
                Math.floor(playerPos.y + 1.15),
                Math.floor(playerPos.z)
              );
              if (blockAboveFeet === BlockType.AIR && moveRes.hitWall) {
                playerVel.y = 6.4;
                soundsRef.current.playSplash(0.5);
              } else {
                playerVel.y = Math.min(playerVel.y + 19.0 * dt, PhysicsEngine.SWIM_SPEED + 1.3);
                sc.swimTimer += dt;
                if (sc.swimTimer >= 0.42) {
                  sc.swimTimer = 0;
                  soundsRef.current.playSwimStroke();
                }
              }
            } else if (keys['ShiftLeft'] || keys['KeyC']) {
              // Dive downward underwater
              playerVel.y = Math.max(playerVel.y - 16.0 * dt, -5.8);
            }

            if (moveRes.headInWater) {
              sc.bubbleTimer += dt;
              if (sc.bubbleTimer >= 0.72) {
                sc.bubbleTimer = 0;
                soundsRef.current.playUnderwaterBubble();
                entities.spawnParticleBurst(
                  playerPos.x + (Math.random() - 0.5) * 0.4,
                  playerPos.y + 1.35,
                  playerPos.z + (Math.random() - 0.5) * 0.4,
                  '#93c5fd',
                  2
                );
              }
            } else {
              sc.bubbleTimer = 0;
            }

            // Underwater oxygen & drowning
            if (moveRes.headInWater && (s.gameMode === 'survival' || s.gameMode === 'hardcore')) {
              sc.drownTimer += dt;
              if (sc.drownTimer >= 1.2) {
                sc.drownTimer = 0;
                if (s.playerStats.oxygen > 0) {
                  setPlayerStats((p) => ({ ...p, oxygen: Math.max(0, p.oxygen - 2) }));
                } else {
                  applyDamageRef.current(2);
                }
              }
            } else if (s.playerStats.oxygen < s.playerStats.maxOxygen) {
              sc.drownTimer = 0;
              setPlayerStats((p) => ({ ...p, oxygen: p.maxOxygen }));
            }
          } else {
            if (s.playerStats.oxygen < s.playerStats.maxOxygen) {
              setPlayerStats((p) => ({ ...p, oxygen: p.maxOxygen }));
            }

            if (moveRes.isGrounded) {
              sc.coyoteTimer = 0.11;

              // Landing thud & physical camera dip scaled by impact velocity
              if (!sc.wasGrounded && moveRes.impactVy > 2.2) {
                if (moveRes.onSlime && !isSneaking) {
                  soundsRef.current.playSlimeBounce();
                } else {
                  soundsRef.current.playLand(moveRes.groundMaterial, moveRes.impactVy);
                  sc.landingDip = Math.min(0.28, moveRes.impactVy * 0.017);
                }
              }

              if (moveRes.onSlime && moveRes.impactVy > 3.2 && !isSneaking) {
                playerVel.y = Math.max(9.0, moveRes.impactVy * 0.86);
              } else if (
                (s.gameMode === 'survival' || s.gameMode === 'hardcore') &&
                sc.fallPeakY - playerPos.y > 3.5 &&
                !moveRes.onSlime
              ) {
                const fallDmg = Math.floor(sc.fallPeakY - playerPos.y - 3.0);
                if (fallDmg > 0) applyDamageRef.current(fallDmg);
              }
              sc.fallPeakY = playerPos.y;
            } else {
              sc.coyoteTimer = Math.max(0, sc.coyoteTimer - dt);
              if (playerPos.y > sc.fallPeakY) sc.fallPeakY = playerPos.y;
            }

            // Responsive Jump (Jump Buffer + Coyote Time, or holding Space on ground)
            if ((sc.jumpBufferTimer > 0 || spaceDown) && sc.coyoteTimer > 0) {
              playerVel.y = moveRes.onHoney ? PhysicsEngine.JUMP_SPEED * 0.56 : PhysicsEngine.JUMP_SPEED;
              sc.coyoteTimer = 0;
              sc.jumpBufferTimer = 0;
              soundsRef.current.playJump(moveRes.groundMaterial);
            }
          }

          // Lava burn damage
          if (moveRes.inLava && (s.gameMode === 'survival' || s.gameMode === 'hardcore')) {
            sc.lavaTimer += dt;
            if (sc.lavaTimer >= 0.55) {
              sc.lavaTimer = 0;
              applyDamageRef.current(4);
            }
          } else {
            sc.lavaTimer = 0;
          }

          // Survival Hunger & Health Regen
          if (s.gameMode === 'survival' || s.gameMode === 'hardcore') {
            const moving = Math.hypot(playerVel.x, playerVel.z) > 1.0;
            if (moving) {
              sc.hungerDrainAccum += dt * (isSprinting ? 0.14 : 0.03);
              if (sc.hungerDrainAccum >= 1.0) {
                sc.hungerDrainAccum = 0;
                setPlayerStats((p) => ({ ...p, hunger: Math.max(0, p.hunger - 1) }));
              }
            }
            if (s.playerStats.hunger >= 18 && s.playerStats.health < s.playerStats.maxHealth) {
              sc.regenTimer += dt;
              if (sc.regenTimer >= 3.5) {
                sc.regenTimer = 0;
                setPlayerStats((p) => ({
                  ...p,
                  health: Math.min(p.maxHealth, p.health + 1),
                }));
              }
            } else {
              sc.regenTimer = 0;
            }
          }
        }

        sc.wasInWater = moveRes.inWater;
        sc.wasGrounded = moveRes.isGrounded;

        // Stride-distance footsteps across every block material & shallow water wading
        const horizSpdNow = Math.hypot(playerVel.x, playerVel.z);
        if ((moveRes.isGrounded || (moveRes.inWater && moveRes.waterSubmersion < 0.5)) && horizSpdNow > 0.7 && !s.isFlying) {
          engine.headBobPhase += dt * (isSprinting ? 14 : 9);
          sc.stepDistAccum += horizSpdNow * dt;
          const stepLen = isSprinting ? 1.55 : 1.75;
          if (sc.stepDistAccum >= stepLen) {
            sc.stepDistAccum = 0;
            soundsRef.current.playFootstep(moveRes.groundMaterial, isSprinting, isSneaking);
          }
          if (isSprinting && moveRes.isGrounded && !moveRes.inWater) {
            sc.sprintDustTimer += dt;
            if (sc.sprintDustTimer >= 0.2) {
              sc.sprintDustTimer = 0;
              entities.spawnParticleBurst(playerPos.x, playerPos.y + 0.08, playerPos.z, '#9ca3af', 2);
            }
          }
        } else {
          sc.stepDistAccum = Math.min(sc.stepDistAccum, 1.2);
          sc.sprintDustTimer = 0;
        }
      }

      const horizSpeed = Math.hypot(playerVel.x, playerVel.z);
      const isMovingHoriz = horizSpeed > 0.8;

      const targetFov =
        s.gameSettings.fov +
        (s.isFlying && s.flightConfig.dynamicFov && isMovingHoriz
          ? Math.min(14, (horizSpeed / 14) * 5)
          : !s.isFlying && isSprinting && isMovingHoriz
          ? 4
          : 0);
      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, 10 * dt);
        camera.updateProjectionMatrix();
      }

      let targetRoll = 0;
      if (s.isFlying && s.flightConfig.bankRoll && moveRight !== 0 && isMovingHoriz) {
        targetRoll = -moveRight * 0.035;
      }
      const nextRoll =
        targetRoll === 0
          ? Math.abs(camera.rotation.z) < 0.002
            ? 0
            : camera.rotation.z * Math.max(0, 1 - 16 * dt)
          : camera.rotation.z + (targetRoll - camera.rotation.z) * Math.min(1, 10 * dt);

      const headBob =
        !s.isFlying && !vehicles.mountedVehicle
          ? Math.sin(engine.headBobPhase || 0) * (isSprinting ? 0.05 : 0.03)
          : 0;
      const shakeX = sc.cameraShake > 0.01 ? (Math.random() - 0.5) * sc.cameraShake * 0.25 : 0;
      const shakeY = sc.cameraShake > 0.01 ? (Math.random() - 0.5) * sc.cameraShake * 0.25 : 0;

      if (s.gameSettings.cameraMode === 'first-person') {
        camera.position.set(
          playerPos.x + shakeX,
          playerPos.y + 1.62 + headBob - sc.landingDip + shakeY,
          playerPos.z
        );
        camera.rotation.order = 'YXZ';
        camera.rotation.y = engine.cameraYaw;
        camera.rotation.x = engine.cameraPitch;
        camera.rotation.z = nextRoll;
        hand.setVisible(true);
      } else if (s.gameSettings.cameraMode === 'third-person-back') {
        hand.setVisible(false);
        sc.eyePos.set(playerPos.x, playerPos.y + 1.62, playerPos.z);
        sc.lookEuler.set(engine.cameraPitch, engine.cameraYaw, 0, 'YXZ');
        sc.lookDir.set(0, 0, -1).applyEuler(sc.lookEuler);
        const maxDist = 3.5;
        sc.rayPos.copy(sc.lookDir).negate();
        const backRay = world.raycast(sc.eyePos, sc.rayPos, maxDist);
        const actualDist = backRay.hit ? Math.max(0.6, backRay.distance - 0.25) : maxDist;
        camera.position.copy(sc.eyePos).addScaledVector(sc.rayPos, actualDist);
        camera.rotation.order = 'YXZ';
        camera.rotation.y = engine.cameraYaw;
        camera.rotation.x = engine.cameraPitch;
        camera.rotation.z = 0;
      } else {
        hand.setVisible(false);
        sc.eyePos.set(playerPos.x, playerPos.y + 1.62, playerPos.z);
        sc.lookEuler.set(engine.cameraPitch, engine.cameraYaw, 0, 'YXZ');
        sc.lookDir.set(0, 0, -1).applyEuler(sc.lookEuler);
        const maxDist = 3.0;
        const frontRay = world.raycast(sc.eyePos, sc.lookDir, maxDist);
        const actualDist = frontRay.hit ? Math.max(0.6, frontRay.distance - 0.25) : maxDist;
        camera.position.copy(sc.eyePos).addScaledVector(sc.lookDir, actualDist);
        camera.rotation.order = 'YXZ';
        camera.rotation.y = engine.cameraYaw + Math.PI;
        camera.rotation.x = -engine.cameraPitch;
        camera.rotation.z = 0;
      }

      // Raycast highlight with brush footprint preview
      sc.forwardDir.set(0, 0, -1).applyQuaternion(camera.quaternion);
      const hit = world.raycast(camera.position, sc.forwardDir, s.buildConfig.reachDistance);
      if (hit.hit) {
        const brushScale =
          s.buildConfig.brushMode === 'cube3' ||
          s.buildConfig.brushMode === 'wall3x3' ||
          s.buildConfig.brushMode === 'tntCluster'
            ? 3
            : s.buildConfig.brushMode === 'sphere3'
            ? 4
            : s.buildConfig.brushMode === 'sphere5' ||
              s.buildConfig.brushMode === 'floor5x5' ||
              s.buildConfig.brushMode === 'demolish' ||
              s.buildConfig.brushMode === 'cylinder5'
            ? 5
            : s.buildConfig.brushMode === 'dome7'
            ? 7
            : 1;
        highlighter.show(
          hit.x,
          hit.y,
          hit.z,
          brushScale,
          s.buildConfig.brushMode !== 'single' || s.buildConfig.wandMode
        );
      } else {
        highlighter.hide();
      }

      const hostilesAllowed = s.gameMode !== 'creative' && s.gameMode !== 'spectator';
      entities.updateMobs(
        world,
        dt,
        playerPos,
        (dmg, kb) => applyDamageRef.current(dmg, kb),
        hostilesAllowed
      );

      hand.update(dt, isMovingHoriz);
      playerModel.update(
        playerPos,
        engine.cameraYaw,
        engine.cameraPitch,
        isMovingHoriz,
        isSneaking,
        engine.isMining,
        s.inventory[s.selectedHotbarIndex]?.id || null,
        s.playerStats.armor >= 6,
        s.playerStats.armor >= 10,
        s.gameSettings.cameraMode !== 'first-person'
      );

      // Throttled HUD updates (8Hz) + Dragon HP change-check (no needless React diffs)
      if (time - engine.lastUiUpdate > 120) {
        engine.lastUiUpdate = time;

        let dragonFound: { current: number; max: number } | null = null;
        for (const { entity } of entities.mobs.values()) {
          if (entity.type === 'ender_dragon') {
            dragonFound = { current: entity.health, max: entity.maxHealth };
            break;
          }
        }
        const dragonKey = dragonFound ? `${dragonFound.current}/${dragonFound.max}` : '';
        if (dragonKey !== sc.lastDragonKey) {
          sc.lastDragonKey = dragonKey;
          setDragonHealth(dragonFound);
        }

        if (s.buildConfig.symmetry !== 'none' && s.buildConfig.symmetryAnchor) {
          highlighter.updateSymmetryMarker(s.buildConfig.symmetryAnchor, playerPos.y);
        }

        setPlayerCoords({ x: playerPos.x, y: playerPos.y, z: playerPos.z });
        const deg = ((-engine.cameraYaw * 180) / Math.PI + 360) % 360;
        let heading = 'N';
        if (deg >= 337.5 || deg < 22.5) heading = 'N';
        else if (deg >= 22.5 && deg < 67.5) heading = 'NE';
        else if (deg >= 67.5 && deg < 112.5) heading = 'E';
        else if (deg >= 112.5 && deg < 157.5) heading = 'SE';
        else if (deg >= 157.5 && deg < 202.5) heading = 'S';
        else if (deg >= 202.5 && deg < 247.5) heading = 'SW';
        else if (deg >= 247.5 && deg < 292.5) heading = 'W';
        else heading = 'NW';
        setPlayerHeading(heading);
      }

      engine.renderer.render(engine.scene, engine.camera);
    };

    animId = requestAnimationFrame(gameLoop);
    return () => cancelAnimationFrame(animId);
  }, []);

  const handleMouseMove = (e: React.MouseEvent) => {
    if (
      document.pointerLockElement !== mountRef.current?.querySelector('canvas') &&
      document.pointerLockElement !== mountRef.current
    ) {
      return;
    }
    const engine = engineRef.current;
    if (!engine) return;

    const sensitivity = gameSettings.mouseSensitivity;
    engine.cameraYaw -= e.movementX * sensitivity;
    engine.cameraPitch -= e.movementY * sensitivity;
    const maxPitch = Math.PI / 2 - 0.05;
    engine.cameraPitch = Math.max(-maxPitch, Math.min(maxPitch, engine.cameraPitch));
  };

  // Mining / Breaking / Wand Pos1 (Left Click)
  const handleMine = () => {
    const engine = engineRef.current;
    if (!engine) return;

    engine.hand.swing();
    soundsRef.current.playSwing();

    const forwardDir = new THREE.Vector3(0, 0, -1).applyQuaternion(engine.camera.quaternion);
    const held = inventory[selectedHotbarIndex];

    // Melee mob combat first
    let hitMob = false;
    const meleeDmg = held?.id.includes('diamond_sword')
      ? 10
      : held?.id.includes('iron_sword')
      ? 8
      : held?.id.includes('stone_sword')
      ? 6
      : held?.id.includes('axe')
      ? 7
      : 5;

    engine.entities.mobs.forEach(({ entity }, id) => {
      if (hitMob) return;
      const mobPos = new THREE.Vector3(entity.x, entity.y + 0.8, entity.z);
      const toMob = mobPos.clone().sub(engine.camera.position);
      const dist = toMob.length();
      if (dist < 4.5 && forwardDir.dot(toMob.normalize()) > 0.85) {
        const died = engine.entities.damageMob(id, meleeDmg, forwardDir);
        soundsRef.current.playArrowHit();
        if (died) {
          if (entity.type === 'ender_dragon') unlockAdvancement('free_end');
          else if (entity.isHostile) unlockAdvancement('monster_hunter');
        }
        hitMob = true;
      }
    });
    if (hitMob) return;

    const hit = engine.world.raycast(engine.camera.position, forwardDir, buildConfig.reachDistance);
    if (!hit.hit) return;

    // Wand Pos1 Selection
    if (buildConfig.wandMode) {
      setBuildConfig((prev) => ({ ...prev, pos1: { x: hit.x, y: hit.y, z: hit.z } }));
      showToast(`Pos1 set at ${hit.x}, ${hit.y}, ${hit.z}`);
      soundsRef.current.playPop();
      return;
    }

    if (hit.block === BlockType.BEDROCK && (gameMode !== 'creative' || hit.y <= 4)) {
      soundsRef.current.playShieldBlock();
      showToast('Unbreakable Bedrock floor reached!');
      return;
    }

    // Multi-block or Symmetry breaking
    if (buildConfig.brushMode !== 'single' || buildConfig.symmetry !== 'none') {
      const changes = WorldBuilder.applyBrush(
        engine.world,
        hit.x,
        hit.y,
        hit.z,
        hit.normal,
        BlockType.AIR,
        buildConfig.brushMode,
        buildConfig,
        engine.cameraYaw,
        true,
        gameMode === 'creative'
      );
      pushUndo(changes);
      soundsRef.current.playDig('stone');
      engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, '#9ca3af', 8);
      return;
    }

    // Standard single block break with drop + undo + falling sand/gravel trigger
    const oldType = hit.block;
    const def = BLOCK_DEFS[oldType];
    engine.world.setBlock(hit.x, hit.y, hit.z, BlockType.AIR);
    engine.world.rebuildDirtyChunks();
    pushUndo([{ x: hit.x, y: hit.y, z: hit.z, oldType, newType: BlockType.AIR }]);
    soundsRef.current.playDig(def?.soundType || 'stone');
    engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, '#a8a29e', 6);

    // Trigger gravity fall on Sand/Gravel column directly above mined block
    for (let fy = hit.y + 1; fy < hit.y + 16; fy++) {
      const above = engine.world.getBlock(hit.x, fy, hit.z);
      if (above === BlockType.SAND || above === BlockType.GRAVEL) {
        engine.entities.spawnFallingBlock(engine.world, hit.x, fy, hit.z, above);
      } else {
        break;
      }
    }

    if (oldType === BlockType.STONE || oldType === BlockType.COBBLESTONE) {
      unlockAdvancement('stone_age');
    }

    if (gameMode !== 'creative' && def) {
      const dropId = def.dropItem || (def.dropsSelf ? def.itemId : undefined);
      setInventory((prev) => {
        let updated = dropId ? addItemToInventoryList(prev, dropId, 1) : prev.map((s) => (s ? { ...s } : null));
        const curSlot = updated[selectedHotbarIndex];
        if (curSlot && curSlot.durability !== undefined) {
          curSlot.durability -= 1;
          if (curSlot.durability <= 0) updated[selectedHotbarIndex] = null;
        }
        return updated;
      });
    }
  };

  // Interact / Workstations / Bow / Pearl / Food / Multi-Brush Place (Right Click)
  const handleInteract = () => {
    const engine = engineRef.current;
    if (!engine) return;

    const forwardDir = new THREE.Vector3(0, 0, -1).applyQuaternion(engine.camera.quaternion);
    const held = inventory[selectedHotbarIndex];

    const hit = engine.world.raycast(engine.camera.position, forwardDir, buildConfig.reachDistance);

    // Wand Pos2 Selection
    if (buildConfig.wandMode && hit.hit) {
      setBuildConfig((prev) => ({ ...prev, pos2: { x: hit.x, y: hit.y, z: hit.z } }));
      showToast(`Pos2 set at ${hit.x}, ${hit.y}, ${hit.z}`);
      soundsRef.current.playPop();
      return;
    }

    // Workstation & TNT Interaction
    if (hit.hit) {
      if (hit.block === BlockType.TNT && !engine.keys['ShiftLeft']) {
        engine.entities.igniteTNT(engine.world, hit.x, hit.y, hit.z);
        soundsRef.current.playCreeperHiss();
        showToast('TNT Ignited!');
        return;
      }
      if (hit.block === BlockType.CRAFTING_TABLE) {
        document.exitPointerLock?.();
        setActiveModal('crafting_table');
        return;
      }
      if (hit.block === BlockType.FURNACE) {
        document.exitPointerLock?.();
        setActiveModal('furnace');
        return;
      }
      if (hit.block === BlockType.CHEST) {
        const key = `${hit.x},${hit.y},${hit.z}`;
        setChestMap((prev) => (prev[key] ? prev : { ...prev, [key]: new Array(27).fill(null) }));
        setActiveChestKey(key);
        document.exitPointerLock?.();
        setActiveModal('chest');
        return;
      }
    }

    // Bow & Arrow
    if (held && held.id === 'bow') {
      const arrowSlotIdx = inventory.findIndex((s) => s && s.id === 'arrow' && s.count > 0);
      if (gameMode === 'creative' || arrowSlotIdx !== -1) {
        soundsRef.current.playArrowShoot();
        const shootOrigin = engine.camera.position.clone().addScaledVector(forwardDir, 0.5);
        engine.entities.spawnPlayerArrow(shootOrigin, forwardDir);
        if (gameMode !== 'creative' && arrowSlotIdx !== -1) {
          setInventory((prev) => {
            const next = [...prev];
            const slot = next[arrowSlotIdx];
            if (slot) next[arrowSlotIdx] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
            return next;
          });
        }
        return;
      }
    }

    // Ender Pearl Teleport
    if (held && held.id === 'ender_pearl') {
      soundsRef.current.playSwing();
      const throwOrigin = engine.camera.position.clone().addScaledVector(forwardDir, 0.5);
      engine.entities.throwEnderPearl(throwOrigin, forwardDir, (landPos) => {
        engine.playerPos.copy(landPos);
        engine.playerVel.set(0, 0, 0);
        if (gameMode === 'survival' || gameMode === 'hardcore') applyPlayerDamage(4);
      });
      if (gameMode !== 'creative') {
        setInventory((prev) => {
          const next = [...prev];
          const slot = next[selectedHotbarIndex];
          if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
          return next;
        });
      }
      return;
    }

    // Food Consumption
    if (held && FOOD_RESTORE[held.id] && (playerStats.hunger < 20 || held.id === 'golden_apple')) {
      soundsRef.current.playEat();
      const food = FOOD_RESTORE[held.id]!;
      setPlayerStats((prev) => ({
        ...prev,
        health: held.id === 'golden_apple' ? Math.min(prev.maxHealth, prev.health + 16) : prev.health,
        hunger: Math.min(prev.maxHunger, prev.hunger + food.hunger),
      }));
      if (gameMode !== 'creative') {
        setInventory((prev) => {
          const next = [...prev];
          const slot = next[selectedHotbarIndex];
          if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
          return next;
        });
      }
      return;
    }

    // Empty Bucket scoops Water or Lava source block
    if (held && held.id === 'bucket') {
      const liqHit = engine.world.raycast(engine.camera.position, forwardDir, buildConfig.reachDistance, true);
      if (liqHit.hit && (liqHit.block === BlockType.WATER || liqHit.block === BlockType.LAVA)) {
        const isLava = liqHit.block === BlockType.LAVA;
        engine.world.setBlock(liqHit.x, liqHit.y, liqHit.z, BlockType.AIR);
        engine.world.rebuildDirtyChunks(2);
        pushUndo([{ x: liqHit.x, y: liqHit.y, z: liqHit.z, oldType: liqHit.block, newType: BlockType.AIR }]);
        engine.hand.swing();
        soundsRef.current.playBucketFill(isLava);
        const filledId: ItemId = isLava ? 'lava_bucket' : 'water_bucket';
        setInventory((prev) => {
          const next = [...prev];
          if (gameMode === 'creative') {
            next[selectedHotbarIndex] = { id: filledId, count: 1 };
          } else {
            const slot = next[selectedHotbarIndex];
            if (slot && slot.count > 1) {
              next[selectedHotbarIndex] = { ...slot, count: slot.count - 1 };
              return addItemToInventoryList(next, filledId, 1);
            }
            next[selectedHotbarIndex] = { id: filledId, count: 1 };
          }
          return next;
        });
        return;
      }
    }

    // Water Bucket / Lava Bucket pours flowing liquid
    if (held && (held.id === 'water_bucket' || held.id === 'lava_bucket') && hit.hit) {
      const isLava = held.id === 'lava_bucket';
      const liquidBlock = isLava ? BlockType.LAVA : BlockType.WATER;
      const placeX = hit.x + hit.normal[0];
      const placeY = hit.y + hit.normal[1];
      const placeZ = hit.z + hit.normal[2];
      const existing = engine.world.getBlock(placeX, placeY, placeZ);
      if (placeY > 0 && (existing === BlockType.AIR || existing === BlockType.WATER || existing === BlockType.LAVA)) {
        engine.world.setBlock(placeX, placeY, placeZ, liquidBlock);
        engine.world.rebuildDirtyChunks(2);
        pushUndo([{ x: placeX, y: placeY, z: placeZ, oldType: existing, newType: liquidBlock }]);
        engine.hand.swing();
        soundsRef.current.playBucketEmpty(isLava);
        if (gameMode !== 'creative') {
          setInventory((prev) => {
            const next = [...prev];
            next[selectedHotbarIndex] = { id: 'bucket', count: 1 };
            return next;
          });
        }
        return;
      }
    }

    // Block / Multi-Brush Placement
    if (hit.hit && held) {
      const blockType = ITEM_TO_BLOCK[held.id];
      if (!blockType) return;

      const placeX = hit.x + hit.normal[0];
      const placeY = hit.y + hit.normal[1];
      const placeZ = hit.z + hit.normal[2];

      if (buildConfig.brushMode === 'single' && !buildConfig.replaceMode) {
        const px = engine.playerPos.x;
        const py = engine.playerPos.y;
        const pz = engine.playerPos.z;
        const intersectsPlayer =
          placeX + 1 > px - 0.3 &&
          placeX < px + 0.3 &&
          placeZ + 1 > pz - 0.3 &&
          placeZ < pz + 0.3 &&
          placeY + 1 > py &&
          placeY < py + 1.8;
        if (intersectsPlayer) return;
      }

      const changes = WorldBuilder.applyBrush(
        engine.world,
        hit.x,
        hit.y,
        hit.z,
        hit.normal,
        blockType,
        buildConfig.brushMode,
        buildConfig,
        engine.cameraYaw,
        false
      );
      if (changes.length > 0) {
        pushUndo(changes);
        engine.hand.swing();
        const placedDef = BLOCK_DEFS[blockType];
        soundsRef.current.playBlockPlace(placedDef?.soundType || 'wood');
        if (blockType === BlockType.SAND || blockType === BlockType.GRAVEL) {
          engine.entities.spawnFallingBlock(engine.world, placeX, placeY, placeZ, blockType);
        }
        if (blockType === BlockType.CRAFTING_TABLE) unlockAdvancement('benchmarking');

        if (gameMode !== 'creative') {
          setInventory((prev) => {
            const next = [...prev];
            const slot = next[selectedHotbarIndex];
            if (slot) {
              const rem = slot.count - 1;
              next[selectedHotbarIndex] = rem > 0 ? { ...slot, count: rem } : null;
            }
            return next;
          });
        }
      }
    }
  };

  handleMineRef.current = handleMine;
  handleInteractRef.current = handleInteract;

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.target !== mountRef.current?.querySelector('canvas') && e.target !== mountRef.current) return;
    if (activeModal !== 'none' || gameState !== 'playing') return;

    if (!touchControlsEnabled && document.pointerLockElement !== mountRef.current?.querySelector('canvas')) {
      tryLockPointer();
      return;
    }

    if (e.button === 0) handleMine();
    else if (e.button === 1) {
      e.preventDefault();
      handlePickBlock();
    } else if (e.button === 2) handleInteract();
  };

  // Multi-touch screen swipe for smooth camera look on phones/tablets
  const handleTouchStart = (e: React.TouchEvent) => {
    if (gameState !== 'playing' || activeModal !== 'none') return;
    const canvas = mountRef.current?.querySelector('canvas');
    if (e.target !== canvas && e.target !== mountRef.current) return;
    if (lookTouchRef.current.id !== null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    lookTouchRef.current = { id: touch.identifier, lastX: touch.clientX, lastY: touch.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const id = lookTouchRef.current.id;
    if (id === null) return;
    const engine = engineRef.current;
    if (!engine) return;

    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (touch.identifier === id) {
        const dx = touch.clientX - lookTouchRef.current.lastX;
        const dy = touch.clientY - lookTouchRef.current.lastY;
        lookTouchRef.current.lastX = touch.clientX;
        lookTouchRef.current.lastY = touch.clientY;

        const touchSens = Math.max(0.0038, gameSettings.mouseSensitivity * 2.1);
        engine.cameraYaw -= dx * touchSens;
        engine.cameraPitch -= dy * touchSens;
        const maxPitch = Math.PI / 2 - 0.05;
        engine.cameraPitch = Math.max(-maxPitch, Math.min(maxPitch, engine.cameraPitch));
        break;
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const id = lookTouchRef.current.id;
    if (id === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === id) {
        lookTouchRef.current.id = null;
        break;
      }
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (gameState !== 'playing' || activeModal !== 'none') return;
    setSelectedHotbarIndex((prev) => (e.deltaY > 0 ? (prev + 1) % 9 : (prev + 8) % 9));
  };

  // Start / Respawn World
  const handleStartGame = (mode: GameMode, seed: number) => {
    const engine = engineRef.current;
    if (!engine) return;

    setGameMode(mode);
    setIsFlying(mode === 'creative' || mode === 'spectator');
    setActiveModal('none');
    setUndoStack([]);
    setRedoStack([]);
    setMountedVehicleType(null);
    engine.vehicles.clearAll();

    const newInv: (ItemStack | null)[] = new Array(36).fill(null);
    if (mode === 'creative') {
      newInv[0] = { id: 'diamond_sword', count: 1 };
      newInv[1] = { id: 'diamond_pickaxe', count: 1 };
      newInv[2] = { id: 'stone_bricks', count: 64 };
      newInv[3] = { id: 'quartz_block', count: 64 };
      newInv[4] = { id: 'glass', count: 64 };
      newInv[5] = { id: 'oak_planks', count: 64 };
      newInv[6] = { id: 'sea_lantern', count: 64 };
      newInv[7] = { id: 'tnt', count: 64 };
      newInv[8] = { id: 'bow', count: 1 };
      newInv[9] = { id: 'arrow', count: 64 };
    } else {
      newInv[0] = {
        id: 'wooden_sword',
        count: 1,
        durability: ITEM_MAX_DURABILITY.wooden_sword,
        maxDurability: ITEM_MAX_DURABILITY.wooden_sword,
      };
      newInv[1] = {
        id: 'wooden_pickaxe',
        count: 1,
        durability: ITEM_MAX_DURABILITY.wooden_pickaxe,
        maxDurability: ITEM_MAX_DURABILITY.wooden_pickaxe,
      };
      newInv[2] = {
        id: 'shield',
        count: 1,
        durability: ITEM_MAX_DURABILITY.shield,
        maxDurability: ITEM_MAX_DURABILITY.shield,
      };
      newInv[3] = { id: 'torch', count: 16 };
      newInv[4] = { id: 'bread', count: 6 };
      newInv[5] = { id: 'golden_apple', count: 2 };
      newInv[6] = {
        id: 'bow',
        count: 1,
        durability: ITEM_MAX_DURABILITY.bow,
        maxDurability: ITEM_MAX_DURABILITY.bow,
      };
      newInv[7] = { id: 'arrow', count: 24 };
      newInv[8] = { id: 'oak_planks', count: 32 };
      newInv[9] = { id: 'crafting_table', count: 1 };
      newInv[10] = { id: 'furnace', count: 1 };
      newInv[11] = { id: 'chest', count: 1 };
      newInv[12] = { id: 'bucket', count: 1 };
    }
    setInventory(newInv);

    setPlayerStats({
      health: 20,
      maxHealth: 20,
      hunger: 20,
      maxHunger: 20,
      saturation: 20,
      oxygen: 20,
      maxOxygen: 20,
      experience: 0,
      level: 1,
      armor: 0,
    });

    engine.world.setSeed(seed);
    engine.world.resetFluidSimulation();
    engine.world.modifiedBlocks.clear();
    engine.world.chunks.forEach((c) => c.dispose());
    engine.world.chunks.clear();
    engine.world.generateInitialWorld(0, 0, gameSettings.renderDistance);

    const safeSpawn = engine.world.findSafeDryLandSpawn(0, 0);
    engine.playerPos.set(safeSpawn.x + 0.5, safeSpawn.y + 1.6, safeSpawn.z + 0.5);
    engine.playerVel.set(0, 0, 0);
    scratchRef.current.fallPeakY = safeSpawn.y + 1.6;
    scratchRef.current.coyoteTimer = 0;
    scratchRef.current.jumpBufferTimer = 0;
    scratchRef.current.lavaTimer = 0;
    scratchRef.current.drownTimer = 0;
    scratchRef.current.hungerDrainAccum = 0;
    scratchRef.current.regenTimer = 0;
    scratchRef.current.lastDragonKey = '';
    scratchRef.current.wasInWater = false;
    scratchRef.current.wasHeadInWater = false;
    scratchRef.current.wasGrounded = true;
    scratchRef.current.stepDistAccum = 0;
    scratchRef.current.landingDip = 0;
    scratchRef.current.cameraShake = 0;
    setIsUnderwater(false);

    engine.cameraYaw = 0;
    engine.cameraPitch = 0;
    engine.camera.rotation.set(0, 0, 0, 'YXZ');

    engine.entities.spawnInitialPack(engine.world, safeSpawn.x, safeSpawn.z, mode);
    engine.sky.isAutoCycle = gameSettings.isAutoDayNight;
    engine.sky.setTimeOfDay(mode === 'creative' ? 0.5 : 0.68);

    setTouchSprint(false);
    touchMoveRef.current = { forward: 0, right: 0 };
    lookTouchRef.current.id = null;
    setGameState('playing');
    tryLockPointer();
  };

  // WorldEdit Region Action
  const handleRegionAction = (op: 'fill' | 'hollow' | 'walls' | 'clear' | 'copy' | 'paste') => {
    const engine = engineRef.current;
    if (!engine) return;
    const { pos1, pos2 } = buildConfig;

    try {
      if (op === 'copy') {
        if (!pos1 || !pos2) return;
        const origin = {
          x: Math.floor(engine.playerPos.x),
          y: Math.floor(engine.playerPos.y),
          z: Math.floor(engine.playerPos.z),
        };
        const copied = WorldBuilder.copyRegion(engine.world, pos1, pos2, origin);
        setClipboard(copied);
        showToast(`Copied ${copied.length} blocks to clipboard`);
        return;
      }

      if (op === 'paste') {
        if (clipboard.length === 0) return;
        const origin = {
          x: Math.floor(engine.playerPos.x),
          y: Math.floor(engine.playerPos.y),
          z: Math.floor(engine.playerPos.z),
        };
        const changes = WorldBuilder.pasteClipboard(engine.world, clipboard, origin);
        pushUndo(changes);
        soundsRef.current.playBlockPlace();
        showToast(`Pasted ${changes.length} blocks`);
        return;
      }

      if (!pos1 || !pos2) return;
      const heldId = inventory[selectedHotbarIndex]?.id;
      const fillBlock = (heldId && ITEM_TO_BLOCK[heldId]) || BlockType.STONE_BRICKS;
      const changes = WorldBuilder.applyRegionOperation(engine.world, pos1, pos2, op, fillBlock);
      pushUndo(changes);
      soundsRef.current.playBlockPlace();
      showToast(`Applied ${op.toUpperCase()} (${changes.length} blocks)`);
    } catch (err: any) {
      showToast(err?.message || 'Selection operation failed');
    }
  };

  const handlePlaceBlueprint = (template: StructureTemplate) => {
    const engine = engineRef.current;
    if (!engine) return;
    const fx = Math.round(-Math.sin(engine.cameraYaw) * 6);
    const fz = Math.round(-Math.cos(engine.cameraYaw) * 6);
    const ox = Math.floor(engine.playerPos.x) + fx;
    const oz = Math.floor(engine.playerPos.z) + fz;
    const oy = Math.max(2, Math.floor(engine.playerPos.y) - 1);

    placeStructure(engine.world, ox, oy, oz, template, (history) => {
      pushUndo(history);
      showToast(`Built ${template.name} (${history.length} blocks)`);
    });
  };

  const closeModalToGame = () => {
    setActiveModal('none');
    tryLockPointer();
  };

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-black select-none font-mono touch-none"
      onMouseDown={handleMouseDown}
      onWheel={handleWheel}
      onMouseMove={handleMouseMove}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 3D WebGL Canvas Mount */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Atmospheric Vignette & Underwater Optical Tint */}
      <div className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(circle_at_center,transparent_60%,rgba(0,0,0,0.4)_100%)]" />
      {isUnderwater && (
        <div className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(circle_at_center,rgba(8,68,112,0.38)_0%,rgba(3,22,48,0.74)_100%)] transition-opacity duration-200" />
      )}

      {/* Title Screen */}
      {gameState === 'title' && (
        <TitleScreen
          onStartGame={handleStartGame}
          hasSavedWorld={hasSavedWorld}
          onLoadSavedWorld={handleLoadWorld}
        />
      )}

      {/* Game HUD */}
      {gameState === 'playing' && (
        <>
          <GameHUD
            stats={playerStats}
            inventory={inventory}
            selectedSlot={selectedHotbarIndex}
            onSelectSlot={setSelectedHotbarIndex}
            coords={playerCoords}
            heading={playerHeading}
            fps={fpsDisplay}
            gameMode={gameMode}
            isFlying={isFlying}
            flightConfig={flightConfig}
            buildConfig={buildConfig}
            undoCount={undoStack.length}
            mountedVehicleType={mountedVehicleType}
            toastMessage={toastMessage}
            dragonHealth={dragonHealth}
            cameraMode={gameSettings.cameraMode}
            touchEnabled={touchControlsEnabled}
            onToggleTouch={() => {
              setTouchControlsEnabled((prev) => {
                const next = !prev;
                if (next) document.exitPointerLock?.();
                showToast(next ? 'Touch Controls ON' : 'Touch Controls OFF');
                return next;
              });
            }}
            onToggleCamera={() =>
              setGameSettings((prev) => ({
                ...prev,
                cameraMode:
                  prev.cameraMode === 'first-person'
                    ? 'third-person-back'
                    : prev.cameraMode === 'third-person-back'
                    ? 'third-person-front'
                    : 'first-person',
              }))
            }
            onOpenSettings={() => {
              document.exitPointerLock?.();
              setActiveModal('settings');
            }}
            onOpenInventory={() => {
              document.exitPointerLock?.();
              setActiveModal('inventory');
            }}
            onOpenBuildStudio={() => {
              document.exitPointerLock?.();
              setActiveModal('build');
            }}
            onOpenPause={() => {
              document.exitPointerLock?.();
              setActiveModal('pause');
            }}
            onToggleFly={() => setIsFlying((prev) => !prev)}
            onToggleHoverLock={() =>
              setFlightConfig((prev) => ({ ...prev, hoverLock: !prev.hoverLock }))
            }
          />

          <TouchControls
            visible={touchControlsEnabled && activeModal === 'none'}
            isFlying={isFlying}
            isUnderwater={isUnderwater}
            isSprinting={touchSprint}
            onToggleSprint={() => setTouchSprint((prev) => !prev)}
            onMoveInput={handleTouchMoveInput}
            onSetVirtualKey={handleTouchVirtualKey}
            onMineAction={() => handleMineRef.current()}
            onPlaceAction={() => handleInteractRef.current()}
          />

          <F3DebugScreen
            visible={showF3}
            playerPos={engineRef.current?.playerPos || new THREE.Vector3(playerCoords.x, playerCoords.y, playerCoords.z)}
            yaw={engineRef.current?.cameraYaw || 0}
            pitch={engineRef.current?.cameraPitch || 0}
            fps={fpsDisplay}
            entitiesCount={engineRef.current?.entities.mobs.size || 0}
            timeOfDay={engineRef.current?.sky.timeOfDay || 0.5}
            biome={playerCoords.y > 50 ? 'Snowy Peaks' : playerCoords.y <= 26 ? 'Ocean / Coast' : 'Temperate Plains'}
          />
        </>
      )}

      {/* Inventory & Workbench Modal */}
      {activeModal === 'inventory' && (
        <InventoryModal
          inventory={inventory}
          selectedSlot={selectedHotbarIndex}
          gameMode={gameMode}
          stats={playerStats}
          onClose={closeModalToGame}
          onUpdateInventory={setInventory}
          onSelectSlot={setSelectedHotbarIndex}
        />
      )}

      {/* Ultra-Advanced Build & Flight Studio Modal */}
      <BuildMenuModal
        isOpen={activeModal === 'build'}
        onClose={closeModalToGame}
        isFlying={isFlying}
        onToggleFly={() => setIsFlying((prev) => !prev)}
        flightConfig={flightConfig}
        onUpdateFlightConfig={(patch) => setFlightConfig((prev) => ({ ...prev, ...patch }))}
        buildConfig={buildConfig}
        onUpdateBuildConfig={(patch) => setBuildConfig((prev) => ({ ...prev, ...patch }))}
        onSetSymmetryAnchorHere={() => {
          const eng = engineRef.current;
          if (!eng) return;
          const ax = Math.floor(eng.playerPos.x);
          const az = Math.floor(eng.playerPos.z);
          setBuildConfig((prev) => ({
            ...prev,
            symmetryAnchor: { x: ax, z: az },
            symmetry: prev.symmetry === 'none' ? 'x' : prev.symmetry,
          }));
          showToast(`Symmetry Anchor set at X=${ax}, Z=${az}`);
        }}
        onSetWandCorner={(corner) => {
          const eng = engineRef.current;
          if (!eng) return;
          const pt = {
            x: Math.floor(eng.playerPos.x),
            y: Math.floor(eng.playerPos.y),
            z: Math.floor(eng.playerPos.z),
          };
          setBuildConfig((prev) => ({ ...prev, [corner]: pt }));
          showToast(`${corner.toUpperCase()} set at ${pt.x}, ${pt.y}, ${pt.z}`);
        }}
        onRegionAction={handleRegionAction}
        clipboardCount={clipboard.length}
        onSelectStructure={handlePlaceBlueprint}
        onSelectCreativeItem={(itemId) => {
          setInventory((prev) => {
            const next = [...prev];
            next[selectedHotbarIndex] = { id: itemId, count: ITEM_MAX_DURABILITY[itemId] ? 1 : 64 };
            return next;
          });
          showToast(`Equipped ${getItemDisplayName(itemId)}`);
        }}
        onSpawnDriveableVehicle={(type) => {
          const eng = engineRef.current;
          if (!eng) return;
          const sx = eng.playerPos.x - Math.sin(eng.cameraYaw) * 3;
          const sz = eng.playerPos.z - Math.cos(eng.cameraYaw) * 3;
          const sy = Math.floor(eng.playerPos.y);
          eng.vehicles.spawnVehicle(type, sx, sy, sz, eng.cameraYaw);
          showToast(`Spawned ${type} ahead — Press [E] near it to drive`);
        }}
        onSpawnMob={(type) => {
          const eng = engineRef.current;
          if (!eng) return;
          const sx = eng.playerPos.x - Math.sin(eng.cameraYaw) * 4;
          const sz = eng.playerPos.z - Math.cos(eng.cameraYaw) * 4;
          const sy = Math.max(eng.playerPos.y, eng.world.findHighestSolidY(Math.floor(sx), Math.floor(sz)) + 1);
          eng.entities.spawnMob(type, sx, sy, sz);
          unlockAdvancement('life_creator');
          showToast(`Spawned ${type}`);
        }}
        undoCount={undoStack.length}
        redoCount={redoStack.length}
        onUndo={handleUndo}
        onRedo={handleRedo}
      />

      {/* 3x3 Crafting Table Modal */}
      <CraftingTableModal
        isOpen={activeModal === 'crafting_table'}
        onClose={closeModalToGame}
        inventory={inventory}
        onUpdateInventory={setInventory}
      />

      {/* Furnace Modal */}
      <FurnaceModal
        isOpen={activeModal === 'furnace'}
        onClose={closeModalToGame}
        inventory={inventory}
        onUpdateInventory={setInventory}
      />

      {/* Chest Modal */}
      <ChestModal
        isOpen={activeModal === 'chest'}
        onClose={closeModalToGame}
        inventory={inventory}
        onUpdateInventory={setInventory}
        chestSlots={chestMap[activeChestKey] || new Array(27).fill(null)}
        onUpdateChestSlots={(slots) => setChestMap((prev) => ({ ...prev, [activeChestKey]: slots }))}
      />

      {/* Pause Menu */}
      <PauseMenu
        isOpen={activeModal === 'pause'}
        onResume={closeModalToGame}
        isMuted={isMuted}
        onToggleMute={() => setIsMuted((m) => !m)}
        onSaveWorld={handleSaveWorld}
        onLoadWorld={handleLoadWorld}
        hasSavedWorld={hasSavedWorld}
        onOpenAdvancements={() => setActiveModal('advancements')}
        onOpenSettings={() => setActiveModal('settings')}
        onQuitToTitle={() => {
          handleSaveWorld();
          setActiveModal('none');
          setGameState('title');
        }}
        gameMode={gameMode}
        onChangeGameMode={(m) => {
          setGameMode(m);
          setIsFlying(m === 'creative' || m === 'spectator');
          showToast(`Switched to ${m.toUpperCase()} mode`);
        }}
      />

      {/* Advancements Modal */}
      <AdvancementsModal
        isOpen={activeModal === 'advancements'}
        onClose={() => setActiveModal('pause')}
        advancements={advancements}
      />

      {/* Settings Modal */}
      {activeModal === 'settings' && (
        <SettingsModal
          settings={gameSettings}
          onUpdateSettings={(newSettings) => setGameSettings((prev) => ({ ...prev, ...newSettings }))}
          flightConfig={flightConfig}
          onUpdateFlightConfig={(patch) => setFlightConfig((prev) => ({ ...prev, ...patch }))}
          buildConfig={buildConfig}
          onUpdateBuildConfig={(patch) => setBuildConfig((prev) => ({ ...prev, ...patch }))}
          onClose={closeModalToGame}
          onSetTime={(t) => {
            engineRef.current?.sky.setTimeOfDay(t);
            unlockAdvancement('time_lord');
          }}
        />
      )}

      {/* Death Screen */}
      {gameState === 'dead' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-red-950/80 backdrop-blur-md p-4 text-white text-center">
          <div className="max-w-md w-full bg-stone-900 border-4 border-red-600 rounded-lg p-6 shadow-2xl">
            <h1 className="text-4xl font-extrabold text-red-500 mb-2 tracking-widest">YOU DIED!</h1>
            <p className="text-stone-400 text-sm mb-6">Score: {playerStats.level * 100}</p>
            <button
              onClick={() => handleStartGame(gameMode, engineRef.current?.world.seed || 42817)}
              className="w-full py-3 bg-red-700 hover:bg-red-600 border-2 border-red-400 rounded font-bold uppercase tracking-wider text-sm cursor-pointer"
            >
              Respawn
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
