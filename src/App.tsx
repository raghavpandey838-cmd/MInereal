/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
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
  MobType,
  WorldWaypoint,
  SessionMode,
  ConnectionStatus,
  PlayerRole,
  RemotePlayerState,
  GlobalChatMessage,
  OnlinePlayerEntry,
  KillFeedEntry,
  ContainerKind,
  ContainerStateInbound,
  DecorRecord,
  DecorStateData,
  CardinalFacing,
  RespawnPointData,
  SleepVoteState,
  RemoteVehicleState,
  AdminWardenEntry,
} from './game/types';
import { MultiplayerClient } from './game/network';
import {
  addItemToInventoryList,
  cloneInventoryStacks,
  resolveIncomingInventorySync,
} from './game/inventorySync';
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
import { placeStructure, STRUCTURES, StructureTemplate } from './game/blueprints';
import { ADVANCEMENTS, Advancement } from './game/advancements';
import {
  BLOCK_DEFS,
  FOOD_RESTORE,
  ITEM_TO_BLOCK,
  ITEM_MAX_DURABILITY,
  SEED_TO_CROP,
  isHoeItem,
  isFarmlandBlock,
  isCropBlock,
  isDoorBlock,
  isTrapdoorBlock,
  isFenceGateBlock,
  isBedBlock,
  isChairBlock,
  isCabinetBlock,
  isBannerBlock,
  isCandleBlock,
  isLanternBlock,
  isSlabBlock,
  isStairBlock,
  isPottableFlowerItem,
  isCustomDecorRendered,
  isChunkShapedBlock,
  computeCropDrops,
  getItemDisplayName,
} from './game/constants';
import { WaterParticleSystem } from './game/waterParticles';
import { TitleScreen } from './components/TitleScreen';
import { GameHUD, ActiveBossHUD } from './components/GameHUD';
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
import { WardenTrackerPanel } from './components/WardenTrackerPanel';
import { CharacterCreatorModal } from './components/CharacterCreatorModal';
import { GraphicsSelectModal } from './components/GraphicsSelectModal';
import {
  type EmoteId,
  isWinterSeasonActive,
  loadLocalCustomization,
  parseCustomizationJson,
  type PlayerCustomizationProfile,
  saveLocalCustomization,
} from './game/customization';
import {
  type DeviceCapabilities,
  GRAPHICS_PRESET_META,
  type GraphicsAdvancedOverrides,
  type GraphicsConfig,
  type GraphicsPresetId,
  type GraphicsRecommendation,
  type SavedGraphicsPreferences,
  computeEffectivePixelRatio,
  createRecommendedPreferences,
  detectDeviceCapabilities,
  loadGraphicsPreferences,
  normalizePresetId,
  recommendGraphicsPreset,
  resolveGraphicsConfig,
  saveGraphicsPreferences,
} from './game/graphicsManager';
import type { BiomeId } from './game/worldGen';

function makeInitialCapabilities(): DeviceCapabilities {
  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  return {
    webglVersion: 0,
    isSoftwareGl: false,
    maxTextureSize: 4096,
    maxCubeMapTextureSize: 1024,
    maxAnisotropy: 4,
    deviceMemoryGb: nav && typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    hardwareConcurrency: nav && typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    screenWidth: isBrowser ? Math.max(0, window.screen?.width || window.innerWidth || 0) : 0,
    screenHeight: isBrowser ? Math.max(0, window.screen?.height || window.innerHeight || 0) : 0,
    devicePixelRatio: isBrowser ? Math.max(0.5, Math.min(4, window.devicePixelRatio || 1)) : 1,
    isTouchDevice: isBrowser
      ? 'ontouchstart' in window ||
        (nav?.maxTouchPoints ?? 0) > 0 ||
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
      : false,
    detectionSucceeded: false,
  };
}

const BIOME_DISPLAY_NAMES: Record<BiomeId, string> = {
  plains: 'Plains',
  forest: 'Forest',
  desert: 'Desert',
  mountains: 'Mountains',
  jungle: 'Jungle',
  snow: 'Snowy Peaks',
  savanna: 'Savanna',
  swamp: 'Swamp',
  beach: 'Beach',
  ocean: 'Ocean',
  river: 'River',
};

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

function yawToCardinalFacing(yaw: number): CardinalFacing {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  if (Math.abs(fx) > Math.abs(fz)) {
    return fx > 0 ? 1 : 3;
  }
  return fz < 0 ? 0 : 2;
}

function wallNormalToFacing(normal: [number, number, number], fallbackYaw: number): CardinalFacing {
  const [nx, , nz] = normal;
  if (nz === 1) return 0; // Wall is at -Z
  if (nx === -1) return 1; // Wall is at +X
  if (nz === -1) return 2; // Wall is at +Z
  if (nx === 1) return 3; // Wall is at -X
  return yawToCardinalFacing(fallbackYaw);
}

function facingToDelta(facing: CardinalFacing): { dx: number; dz: number } {
  if (facing === 0) return { dx: 0, dz: -1 };
  if (facing === 1) return { dx: 1, dz: 0 };
  if (facing === 2) return { dx: 0, dz: 1 };
  return { dx: -1, dz: 0 };
}

function getLeftNeighborDelta(facing: CardinalFacing): { dx: number; dz: number } {
  if (facing === 0) return { dx: -1, dz: 0 };
  if (facing === 1) return { dx: 0, dz: -1 };
  if (facing === 2) return { dx: 1, dz: 0 };
  return { dx: 0, dz: 1 };
}

function getArmorStandSlot(itemId: string): number {
  const low = itemId.toLowerCase();
  if (low.includes('helmet') || low.includes('cap') || low.includes('crown')) return 0;
  if (low.includes('chestplate') || low.includes('tunic')) return 1;
  if (low.includes('leggings') || low.includes('pants')) return 2;
  if (low.includes('boots')) return 3;
  return -1;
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
  const [activeBoss, setActiveBoss] = useState<ActiveBossHUD | null>(null);
  const [adminWardens, setAdminWardens] = useState<AdminWardenEntry[]>([]);
  const [wardenPresenceCount, setWardenPresenceCount] = useState<number>(0);
  const [veinMiner, setVeinMiner] = useState<boolean>(false);
  const [dashReady, setDashReady] = useState<boolean>(true);
  const [overdriveActive, setOverdriveActive] = useState<boolean>(false);
  const [waypoints, setWaypoints] = useState<WorldWaypoint[]>([]);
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

  const [deviceCaps, setDeviceCaps] = useState<DeviceCapabilities>(() => makeInitialCapabilities());
  const [graphicsPrefs, setGraphicsPrefs] = useState<SavedGraphicsPreferences>(() => {
    const saved = loadGraphicsPreferences();
    if (saved) return saved;
    const isTouch =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window ||
        (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches));
    return {
      version: 1,
      selectedPreset: isTouch ? 'medium' : 'high',
      overrides: {},
      hasConfirmedPreJoin: false,
    };
  });
  const [showGraphicsModal, setShowGraphicsModal] = useState<'none' | 'prejoin' | 'edit'>('none');
  const pendingJoinRef = useRef<{ nickname: string; adminPasscode?: string } | null>(null);

  const graphicsRecommendation = React.useMemo<GraphicsRecommendation>(
    () => recommendGraphicsPreset(deviceCaps),
    [deviceCaps]
  );

  const [gameSettings, setGameSettings] = useState<GameSettings>(() => {
    const saved = loadGraphicsPreferences();
    const isTouch =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window ||
        (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches));
    const initPreset: GraphicsPresetId = saved
      ? saved.selectedPreset
      : isTouch
      ? 'medium'
      : 'high';
    const initCfg = resolveGraphicsConfig(initPreset, saved?.overrides, null);
    return {
      fov: 75,
      renderDistance: initCfg.renderDistance,
      graphicsPreset: initPreset,
      soundVolume: 0.8,
      musicVolume: 0.5,
      weatherVolume: 0.6,
      weather: 'clear',
      season: 'summer',
      isAutoDayNight: true,
      windSway: initCfg.windSwayDefault,
      cameraMode: 'first-person',
      mouseSensitivity: 0.0022,
    };
  });

  const isSoftwareGlRef = useRef<boolean>(false);
  const deviceCapsRef = useRef<DeviceCapabilities>(deviceCaps);
  const graphicsPrefsRef = useRef<SavedGraphicsPreferences>(graphicsPrefs);
  const resolvedGraphicsRef = useRef<GraphicsConfig>(
    resolveGraphicsConfig(graphicsPrefs.selectedPreset, graphicsPrefs.overrides, deviceCaps)
  );
  const currentBiomeRef = useRef<{ cx: number; cz: number; biome: BiomeId }>({
    cx: 999999,
    cz: 999999,
    biome: 'plains',
  });
  const shadowConfigRef = useRef<{ enabled: boolean; type: THREE.ShadowMapType }>({
    enabled: false,
    type: THREE.PCFShadowMap,
  });
  const hudSnapshotRef = useRef<{ x: number; y: number; z: number; heading: string }>({
    x: 99999,
    y: 99999,
    z: 99999,
    heading: '',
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

  // Multiplayer session, remote players, chat & roster
  const [sessionMode, setSessionMode] = useState<SessionMode>('singleplayer');
  const [networkStatus, setNetworkStatus] = useState<ConnectionStatus>('disconnected');
  const [onlineCount, setOnlineCount] = useState<number>(1);
  const [playerRole, setPlayerRole] = useState<PlayerRole>('player');
  const [isConnectingMp, setIsConnectingMp] = useState<boolean>(false);
  const [mpError, setMpError] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<GlobalChatMessage[]>([]);
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayerEntry[]>([]);
  const [isPlayersOpen, setIsPlayersOpen] = useState<boolean>(false);
  const [pvpKills, setPvpKills] = useState<number>(0);
  const [pvpDeaths, setPvpDeaths] = useState<number>(0);
  const [killFeed, setKillFeed] = useState<KillFeedEntry[]>([]);
  const [damageFlash, setDamageFlash] = useState<number>(0);
  const [spawnProtectionSec, setSpawnProtectionSec] = useState<number>(0);
  const [pvpDeathInfo, setPvpDeathInfo] = useState<{ killerName: string; weaponName: string } | null>(null);
  const [isRespawningMp, setIsRespawningMp] = useState<boolean>(false);
  const [playerCustomization, setPlayerCustomization] = useState<PlayerCustomizationProfile>(() =>
    loadLocalCustomization('Explorer')
  );
  const [customizationModalOpen, setCustomizationModalOpen] = useState<boolean>(false);
  const [requiresCustomization, setRequiresCustomization] = useState<boolean>(false);
  const [customizationSaving, setCustomizationSaving] = useState<boolean>(false);
  const [customizationError, setCustomizationError] = useState<string | null>(null);
  const [playerAccountKey, setPlayerAccountKey] = useState<string | null>(null);
  const [mpSeasonActive, setMpSeasonActive] = useState<boolean>(() => isWinterSeasonActive());
  const triggerEmoteRef = useRef<(emote?: EmoteId) => void>(() => {});
  const requiresCustomizationRef = useRef<boolean>(false);
  requiresCustomizationRef.current = requiresCustomization;
  const customizationModalOpenRef = useRef<boolean>(false);
  customizationModalOpenRef.current = customizationModalOpen;
  const localAppearanceSeqRef = useRef<number>(-1);
  const pendingAppearanceBySessionRef = useRef<
    Map<
      string,
      {
        nickname: string;
        appearanceJson: string;
        appearanceSeq: number;
        profileCompleted: boolean;
      }
    >
  >(new Map());
  const remoteEmoteSeqRef = useRef<Map<string, number>>(new Map());
  triggerEmoteRef.current = (overrideEmote?: EmoteId) => {
    const emote = overrideEmote || playerCustomization.defaultEmote;
    if (sessionMode === 'multiplayer' && requiresCustomizationRef.current) return;
    engineRef.current?.playerModel.triggerEmote(emote);
    if (sessionMode === 'multiplayer' && networkClientRef.current) {
      networkClientRef.current.sendEmote(emote);
    }
    showToast(`Emote: ${emote}`);
  };
  const networkClientRef = useRef<MultiplayerClient | null>(null);
  const remotePlayersRef = useRef<Map<string, PlayerModel>>(new Map());
  const remotePlayerStatesRef = useRef<Map<string, RemotePlayerState>>(new Map());
  const mpStateReadyRef = useRef<boolean>(false);
  const localInvSeqRef = useRef<number>(0);
  const lastSentInvJsonRef = useRef<string>('');
  const lastSentWaypointsJsonRef = useRef<string>('');
  const lastSentAdvancementsJsonRef = useRef<string>('');
  const skipNextInvPersistRef = useRef<boolean>(false);
  const localInvDirtyRef = useRef<boolean>(false);
  const pickupSyncOutcomeQueueRef = useRef<Array<'applied' | 'deferred'>>([]);
  const invSnapshotsBySeqRef = useRef<Map<number, (ItemStack | null)[]>>(new Map());
  const lastServerInvRef = useRef<(ItemStack | null)[] | null>(null);
  const spawnProtectedUntilRef = useRef<number>(0);
  const lastSpawnProtSecRef = useRef<number>(0);
  const lastPvpAttackAtRef = useRef<number>(0);
  const lastPvpDamagedAtRef = useRef<number>(0);
  const damageFlashTimerRef = useRef<number | null>(null);
  const [activeContainerCoord, setActiveContainerCoord] = useState<{ x: number; y: number; z: number } | null>(null);
  const [activeContainerKind, setActiveContainerKind] = useState<ContainerKind>('chest');
  const [serverFurnaceContainer, setServerFurnaceContainer] = useState<ContainerStateInbound | null>(null);
  const activeContainerCoordRef = useRef<{ x: number; y: number; z: number } | null>(null);
  activeContainerCoordRef.current = activeContainerCoord;
  const [isSitting, setIsSitting] = useState<boolean>(false);
  const [isSleeping, setIsSleeping] = useState<boolean>(false);
  const [sleepVoteState, setSleepVoteState] = useState<SleepVoteState | null>(null);
  const [respawnPoint, setRespawnPoint] = useState<RespawnPointData | null>(null);
  const spSleepTimerRef = useRef<number | null>(null);
  const activeSeatCoordRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const activeBedCoordRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const isBlockingMouseRef = useRef<boolean>(false);
  const lastVehicleSentAtRef = useRef<number>(0);

  const updateInventorySync = useCallback(
    (
      updater: React.SetStateAction<(ItemStack | null)[]>,
      options?: { markDirty?: boolean; skipPersist?: boolean }
    ) => {
      const prev = stateRefs.current.inventory;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return;
      stateRefs.current.inventory = next;
      if (options?.markDirty !== false) {
        localInvDirtyRef.current = true;
      }
      if (options?.skipPersist) {
        skipNextInvPersistRef.current = true;
      }
      setInventory(next);
    },
    []
  );

  const flushPlayerStateImmediate = useCallback(() => {
    const s = stateRefs.current;
    if (s.sessionMode !== 'multiplayer' || !mpStateReadyRef.current) return;
    const invJson = JSON.stringify(s.inventory);
    const wpJson = JSON.stringify(s.waypoints);
    const advJson = JSON.stringify(s.advancements);
    const invChanged = invJson !== lastSentInvJsonRef.current;
    const seq = invChanged ? ++localInvSeqRef.current : localInvSeqRef.current;
    if (invChanged) {
      invSnapshotsBySeqRef.current.set(seq, cloneInventoryStacks(s.inventory));
      if (invSnapshotsBySeqRef.current.size > 24) {
        for (const k of invSnapshotsBySeqRef.current.keys()) {
          if (k < seq - 16) invSnapshotsBySeqRef.current.delete(k);
        }
      }
    }
    const net = networkClientRef.current;
    if (net?.isConnected()) {
      lastSentInvJsonRef.current = invJson;
      lastSentWaypointsJsonRef.current = wpJson;
      lastSentAdvancementsJsonRef.current = advJson;
      localInvDirtyRef.current = false;
    }
    net?.sendPlayerState(
      {
        health: s.playerStats.health,
        hunger: s.playerStats.hunger,
        oxygen: s.playerStats.oxygen,
        armor: s.playerStats.armor,
        clientInvSeq: seq,
        inventoryJson: invJson,
        waypointsJson: wpJson,
        advancementsJson: advJson,
      },
      true
    );
  }, []);

  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    composer: EffectComposer | null;
    bloomPass: UnrealBloomPass | null;
    useComposer: boolean;
    world: VoxelWorld;
    sky: SkyManager;
    weather: WeatherSystem;
    waterParticles: WaterParticleSystem;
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
    actionForward: new THREE.Vector3(),
    actionOrigin: new THREE.Vector3(),
    mobPos: new THREE.Vector3(),
    toMob: new THREE.Vector3(),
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
    dashCooldown: 0,
    overdriveTimer: 0,
    overdriveHealAccum: 0,
    grappleGraceTimer: 0,
    lightningFlashTimer: 0,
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
    veinMiner,
    sessionMode,
    playerRole,
    undoStack,
    redoStack,
    isChatOpen,
    isPlayersOpen,
    waypoints,
    advancements,
    isSitting,
    isSleeping,
    respawnPoint,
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
    veinMiner,
    sessionMode,
    playerRole,
    undoStack,
    redoStack,
    isChatOpen,
    isPlayersOpen,
    waypoints,
    advancements,
    isSitting,
    isSleeping,
    respawnPoint,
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

  const triggerDamageFlash = useCallback(() => {
    setDamageFlash(1);
    if (damageFlashTimerRef.current) window.clearTimeout(damageFlashTimerRef.current);
    damageFlashTimerRef.current = window.setTimeout(() => {
      setDamageFlash(0);
      damageFlashTimerRef.current = null;
    }, 260);
  }, []);

  const pushKillFeedEntry = useCallback((entry: KillFeedEntry) => {
    setKillFeed((prev) => [...prev.slice(-4), entry]);
    window.setTimeout(() => {
      setKillFeed((prev) => prev.filter((item) => item.id !== entry.id));
    }, 8500);
  }, []);

  const clearRemotePlayers = useCallback(() => {
    remotePlayersRef.current.forEach((model) => model.dispose());
    remotePlayersRef.current.clear();
    remotePlayerStatesRef.current.clear();
    pendingAppearanceBySessionRef.current.clear();
    remoteEmoteSeqRef.current.clear();
  }, []);

  const toggleFlightSafe = useCallback(() => {
    const s = stateRefs.current;
    if (s.sessionMode === 'multiplayer' && s.playerRole !== 'admin') {
      setIsFlying(false);
      showToast('Creative flight is Admin-only in Global World');
      return;
    }
    setIsFlying((prev) => {
      const next = !prev;
      showToast(next ? 'Flight Mode ON' : 'Flight Mode OFF');
      if (s.sessionMode === 'multiplayer') {
        networkClientRef.current?.sendAdminMode(undefined, next);
      }
      return next;
    });
  }, [showToast]);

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
    const { undoStack: stack, sessionMode: sMode, playerRole: pRole, gameMode: gMode, inventory: curInv } = stateRefs.current;
    if (stack.length === 0) {
      showToast('Nothing to undo');
      return;
    }
    const last = stack[stack.length - 1];
    if (sMode === 'multiplayer' && pRole !== 'admin' && last.length > 32) {
      showToast('Undoing large edits is Admin-only in Global World');
      return;
    }
    let survivalInvNext: (ItemStack | null)[] | null = null;
    if (sMode === 'multiplayer' && gMode !== 'creative' && pRole !== 'admin') {
      survivalInvNext = cloneInventoryStacks(curInv);
      for (let i = last.length - 1; i >= 0; i--) {
        const c = last[i];
        const fromType = c.newType;
        const toType = c.oldType;
        if (fromType === toType) continue;
        if (toType !== BlockType.AIR && toType !== BlockType.WATER && toType !== BlockType.LAVA) {
          const reqId = (BLOCK_DEFS[toType]?.dropItem || BLOCK_DEFS[toType]?.itemId) as ItemId | undefined;
          if (!reqId) {
            showToast('Cannot undo this block in Survival');
            return;
          }
          const idx = survivalInvNext.findIndex((s) => s && s.id === reqId && s.count > 0);
          if (idx === -1) {
            showToast(`Need ${getItemDisplayName(reqId)} in inventory to undo`);
            return;
          }
          const slot = survivalInvNext[idx]!;
          survivalInvNext[idx] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
        }
        if (fromType !== BlockType.AIR && fromType !== BlockType.WATER && fromType !== BlockType.LAVA) {
          const retId = (BLOCK_DEFS[fromType]?.dropItem || BLOCK_DEFS[fromType]?.itemId) as ItemId | undefined;
          if (retId) {
            survivalInvNext = addItemToInventoryList(survivalInvNext, retId, 1);
          }
        }
      }
    }
    WorldBuilder.undo(engine.world, last);
    if (survivalInvNext) {
      updateInventorySync(survivalInvNext);
    }
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((r) => [...r.slice(-39), last]);
    if (sMode === 'multiplayer') {
      const reversed = last
        .slice()
        .reverse()
        .map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.oldType, oldType: c.newType }));
      networkClientRef.current?.sendBlockBatch(reversed, pRole === 'admin' ? 'worldedit' : 'build');
    }
    showToast(`Undid ${last.length} block${last.length === 1 ? '' : 's'}`);
  }, [showToast, updateInventorySync]);

  const handleRedo = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const { redoStack: stack, sessionMode: sMode, playerRole: pRole, gameMode: gMode, inventory: curInv } = stateRefs.current;
    if (stack.length === 0) {
      showToast('Nothing to redo');
      return;
    }
    const last = stack[stack.length - 1];
    if (sMode === 'multiplayer' && pRole !== 'admin' && last.length > 32) {
      showToast('Redoing large edits is Admin-only in Global World');
      return;
    }
    let survivalInvNext: (ItemStack | null)[] | null = null;
    if (sMode === 'multiplayer' && gMode !== 'creative' && pRole !== 'admin') {
      survivalInvNext = cloneInventoryStacks(curInv);
      for (let i = 0; i < last.length; i++) {
        const c = last[i];
        const fromType = c.oldType;
        const toType = c.newType;
        if (fromType === toType) continue;
        if (toType !== BlockType.AIR && toType !== BlockType.WATER && toType !== BlockType.LAVA) {
          const reqId = (BLOCK_DEFS[toType]?.dropItem || BLOCK_DEFS[toType]?.itemId) as ItemId | undefined;
          if (!reqId) {
            showToast('Cannot redo this block in Survival');
            return;
          }
          const idx = survivalInvNext.findIndex((s) => s && s.id === reqId && s.count > 0);
          if (idx === -1) {
            showToast(`Need ${getItemDisplayName(reqId)} in inventory to redo`);
            return;
          }
          const slot = survivalInvNext[idx]!;
          survivalInvNext[idx] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
        }
        if (fromType !== BlockType.AIR && fromType !== BlockType.WATER && fromType !== BlockType.LAVA) {
          const retId = (BLOCK_DEFS[fromType]?.dropItem || BLOCK_DEFS[fromType]?.itemId) as ItemId | undefined;
          if (retId) {
            survivalInvNext = addItemToInventoryList(survivalInvNext, retId, 1);
          }
        }
      }
    }
    WorldBuilder.redo(engine.world, last);
    if (survivalInvNext) {
      updateInventorySync(survivalInvNext);
    }
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((u) => [...u.slice(-39), last]);
    if (sMode === 'multiplayer') {
      const forward = last.map((c) => ({
        x: c.x,
        y: c.y,
        z: c.z,
        type: c.newType,
        oldType: c.oldType,
      }));
      networkClientRef.current?.sendBlockBatch(forward, pRole === 'admin' ? 'worldedit' : 'build');
    }
    showToast(`Redid ${last.length} block${last.length === 1 ? '' : 's'}`);
  }, [showToast, updateInventorySync]);

  const handlePickBlock = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const { buildConfig: cfg, gameMode: mode, selectedHotbarIndex: slotIdx } = stateRefs.current;
    const forwardDir = scratchRef.current.actionForward
      .set(0, 0, -1)
      .applyQuaternion(engine.camera.quaternion);
    const hit = engine.world.raycast(engine.camera.position, forwardDir, cfg.reachDistance);
    if (!hit.hit) return;

    const def = BLOCK_DEFS[hit.block];
    if (!def) return;
    const targetItem = def.itemId;

    updateInventorySync((prev) => {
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
  }, [showToast, updateInventorySync]);

  const triggerDash = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const sc = scratchRef.current;
    if (sc.dashCooldown > 0) return;

    const forward = sc.actionForward.set(0, 0, -1).applyQuaternion(engine.camera.quaternion).normalize();
    engine.playerVel.x = forward.x * 21;
    engine.playerVel.z = forward.z * 21;
    engine.playerVel.y = Math.max(engine.playerVel.y, forward.y * 12 + 3.2);
    sc.grappleGraceTimer = Math.max(sc.grappleGraceTimer, 1.4);
    sc.dashCooldown = 2.0;
    setDashReady(false);
    soundsRef.current.playDash();
    engine.entities.spawnParticleBurst(engine.playerPos.x, engine.playerPos.y + 0.9, engine.playerPos.z, '#38bdf8', 12);
    if (stateRefs.current.sessionMode === 'multiplayer') {
      networkClientRef.current?.sendAbilityUse('dash');
    }
  }, []);

  const triggerDashRef = useRef(triggerDash);
  triggerDashRef.current = triggerDash;

  const applyPlayerDamage = useCallback((dmg: number, knockback?: THREE.Vector3) => {
    const { gameMode: mode, inventory: inv, selectedHotbarIndex: slotIdx, sessionMode: curSession } = stateRefs.current;
    if (mode === 'creative' || mode === 'spectator') return;
    if (curSession === 'multiplayer' && Date.now() < spawnProtectedUntilRef.current) return;

    if (knockback && engineRef.current) {
      engineRef.current.playerVel.x += knockback.x;
      engineRef.current.playerVel.y = Math.max(engineRef.current.playerVel.y, 4.4);
      engineRef.current.playerVel.z += knockback.z;
    }

    const held = inv[slotIdx];
    const hasShield = !!(held && held.id === 'shield' && isBlockingMouseRef.current);
    if (hasShield) {
      soundsRef.current.playShieldBlock();
      if (held.durability !== undefined) {
        updateInventorySync((cur) => {
          const next = cloneInventoryStacks(cur);
          const s = next[slotIdx];
          if (s && s.id === 'shield' && s.durability !== undefined) {
            s.durability -= 1;
            if (s.durability <= 0) next[slotIdx] = null;
          }
          return next;
        });
      }
    } else {
      soundsRef.current.playHurt();
      triggerDamageFlash();
    }

    scratchRef.current.cameraShake = Math.max(scratchRef.current.cameraShake, hasShield ? 0.14 : 0.34);

    const actualDmg = hasShield ? Math.max(1, Math.floor(dmg * 0.35)) : dmg;

    setPlayerStats((prev) => {
      const newHp = Math.max(0, prev.health - actualDmg);
      if (newHp <= 0) {
        const latestInv = stateRefs.current.inventory;
        const totemIdx = latestInv.findIndex((s, i) => i < 9 && s && s.id === 'totem_of_undying' && s.count > 0);
        if (totemIdx !== -1) {
          if (curSession === 'multiplayer') {
            // Server authoritatively validates and consumes totem_of_undying, heals to 12 HP, and broadcasts player_fx('totem')
            networkClientRef.current?.sendPveHealth('damage', actualDmg, 'Environment');
            return {
              ...prev,
              health: Math.max(1, prev.health),
            };
          }
          updateInventorySync((cur) => {
            const next = [...cur];
            const slot = next[totemIdx];
            if (slot) next[totemIdx] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
            return next;
          });
          soundsRef.current.playTotemSave();
          showToast('🏆 Totem of Undying saved your life!');
          unlockAdvancement('postmortal');
          if (engineRef.current) {
            const p = engineRef.current.playerPos;
            engineRef.current.entities.spawnParticleBurst(p.x, p.y + 1.0, p.z, '#facc15', 24);
            engineRef.current.playerVel.y = Math.max(engineRef.current.playerVel.y, 6);
            scratchRef.current.fallPeakY = p.y;
          }
          return {
            ...prev,
            health: Math.min(prev.maxHealth, 12),
            hunger: Math.min(prev.maxHunger, prev.hunger + 6),
          };
        }
        if (curSession === 'multiplayer') {
          setPvpDeathInfo({ killerName: 'Environment', weaponName: 'Hazards / Fall' });
          networkClientRef.current?.sendPveHealth('damage', actualDmg, 'Environment');
        }
        setGameState('dead');
        document.exitPointerLock?.();
      } else if (curSession === 'multiplayer') {
        networkClientRef.current?.sendPveHealth('damage', actualDmg, 'Environment');
      }
      return { ...prev, health: newHp };
    });
  }, [showToast, triggerDamageFlash, unlockAdvancement, updateInventorySync]);

  const applyDamageRef = useRef(applyPlayerDamage);
  applyDamageRef.current = applyPlayerDamage;

  const standUpFromSeatOrBed = useCallback(() => {
    if (spSleepTimerRef.current !== null) {
      window.clearTimeout(spSleepTimerRef.current);
      spSleepTimerRef.current = null;
    }
    const { isSleeping: sleepingNow, isSitting: sittingNow, sessionMode: sMode } = stateRefs.current;
    if (sleepingNow) {
      activeBedCoordRef.current = null;
      setIsSleeping(false);
      if (sMode === 'multiplayer') {
        networkClientRef.current?.sendBedLeave();
      }
    }
    if (sittingNow) {
      activeSeatCoordRef.current = null;
      setIsSitting(false);
      if (sMode === 'multiplayer') {
        networkClientRef.current?.sendSeatLeave();
      }
    }
  }, []);
  const standUpRef = useRef(standUpFromSeatOrBed);
  standUpRef.current = standUpFromSeatOrBed;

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
        decorMeta: Array.from(engine.world.decorMeta.values()),
        chestMap,
        respawnPoint,
        advancements,
        waypoints,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
      setHasSavedWorld(true);
      showToast('World saved to local storage');
    } catch {
      showToast('Could not save world (storage limit reached)');
    }
  }, [inventory, gameSettings, chestMap, respawnPoint, advancements, waypoints, showToast]);

  // Load World from localStorage (Singleplayer)
  const handleLoadWorld = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    flushPlayerStateImmediate();
    mpStateReadyRef.current = false;
    void networkClientRef.current?.disconnect();
    networkClientRef.current = null;
    clearRemotePlayers();
    setSessionMode('singleplayer');
    setPlayerRole('player');
    setNetworkStatus('disconnected');
    setChatMessages([]);
    setOnlinePlayers([]);
    setIsChatOpen(false);
    setIsPlayersOpen(false);
    setUnreadChatCount(0);
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);

      engine.world.setSeed(data.seed || 7391542);
      engine.world.resetFluidSimulation();
      engine.world.clearWorldData();
      if (Array.isArray(data.modifiedBlocks)) {
        engine.world.importModifiedBlocks(data.modifiedBlocks);
      }
      if (Array.isArray(data.decorMeta)) {
        engine.world.importDecorRecords(data.decorMeta);
      }
      if (data.chestMap && typeof data.chestMap === 'object') {
        setChestMap(data.chestMap);
      }
      setRespawnPoint(data.respawnPoint ?? null);
      standUpRef.current();
      engine.world.setUnderwaterCulling(false);
      engine.waterParticles.clear();

      const px = data.playerPos?.x ?? 0;
      const py = data.playerPos?.y ?? 36;
      const pz = data.playerPos?.z ?? 0;
      engine.world.generateInitialWorld(
        px,
        pz,
        data.gameSettings?.renderDistance || stateRefs.current.gameSettings.renderDistance
      );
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
      scratchRef.current.dashCooldown = 0;
      scratchRef.current.overdriveTimer = 0;
      scratchRef.current.grappleGraceTimer = 0;
      scratchRef.current.lightningFlashTimer = 0;
      setDashReady(true);
      setOverdriveActive(false);
      setIsUnderwater(false);

      setGameMode(data.gameMode || 'survival');
      setIsFlying(!!data.isFlying);
      engine.weather.disableLocalThunder = false;
      if (Array.isArray(data.inventory)) {
        updateInventorySync(data.inventory, { markDirty: false });
      }
      if (data.gameSettings) setGameSettings((prev) => ({ ...prev, ...data.gameSettings }));
      if (Array.isArray(data.advancements)) setAdvancements(data.advancements);
      if (Array.isArray(data.waypoints)) setWaypoints(data.waypoints);
      engine.sky.setTimeOfDay(typeof data.timeOfDay === 'number' ? data.timeOfDay : 0.5);

      setActiveModal('none');
      setGameState('playing');
      showToast('Loaded saved world');
      tryLockPointer();
    } catch {
      showToast('Failed to load saved world');
    }
  }, [flushPlayerStateImmediate, clearRemotePlayers, showToast, tryLockPointer, updateInventorySync]);

  // Mount Three.js Engine
  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;
    mountEl.replaceChildren();

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 600);
    camera.rotation.order = 'YXZ';
    scene.add(camera);

    // Probe WebGL safely without creating a throwaway second context
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    const detectedCaps = detectDeviceCapabilities(renderer);
    const isSoftwareGl = detectedCaps.isSoftwareGl;
    isSoftwareGlRef.current = isSoftwareGl;
    deviceCapsRef.current = detectedCaps;
    setDeviceCaps(detectedCaps);

    const savedPrefs = loadGraphicsPreferences();
    const initialPrefs = savedPrefs ?? createRecommendedPreferences(detectedCaps, false);
    graphicsPrefsRef.current = initialPrefs;
    setGraphicsPrefs(initialPrefs);

    const initCfg = resolveGraphicsConfig(initialPrefs.selectedPreset, initialPrefs.overrides, detectedCaps);
    resolvedGraphicsRef.current = initCfg;
    const initPixelRatio = computeEffectivePixelRatio(initCfg, detectedCaps.devicePixelRatio, isSoftwareGl);
    const initShadows = initCfg.shadowsEnabled;
    const initShadowType = initCfg.shadowSoft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    const initShadowSize: 512 | 1024 | 2048 = initCfg.shadowMapSize;
    shadowConfigRef.current = { enabled: initShadows, type: initShadowType };

    // Sync React gameSettings to resolved preset (render distance & wind default) on first mount
    setGameSettings((prev) => ({
      ...prev,
      graphicsPreset: initCfg.preset,
      renderDistance: initCfg.renderDistance,
      windSway: initCfg.windSwayDefault,
    }));

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = initCfg.exposure;
    renderer.shadowMap.enabled = initShadows;
    renderer.shadowMap.type = initShadowType;
    renderer.shadowMap.autoUpdate = initShadows;
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(initPixelRatio);

    mountEl.appendChild(renderer.domElement);

    // Balanced Sky/Studio Environment IBL for natural PBR shading without glare
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.36 * initCfg.envIntensityScale;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const onContextLost = (e: Event) => e.preventDefault();
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const world = new VoxelWorld(scene, 7391542);
    const isMobileDevice = detectedCaps.isTouchDevice;
    const waterParticles = new WaterParticleSystem(
      scene,
      initCfg.preset,
      isMobileDevice,
      isSoftwareGl,
      initPixelRatio
    );
    waterParticles.setAmbientEnabled(initCfg.ambientEffects);
    waterParticles.setDensityScale(initCfg.particleDensity);
    world.onChunksGenerated = (chunks) => {
      if (stateRefs.current.sessionMode === 'multiplayer') {
        networkClientRef.current?.requestChunkMods(chunks);
      }
    };
    world.onChunkUnloaded = (cx, cz) => {
      waterParticles.removeChunk(cx, cz);
    };
    world.applyGraphicsFiltering(initCfg.textureFiltering, initCfg.anisotropy);
    world.generateInitialWorld(0, 0, initCfg.renderDistance);

    const sky = new SkyManager(scene, initShadows, initShadowSize);
    sky.applyGraphicsOptions({
      cloudsEnabled: initCfg.cloudsEnabled,
      cloudCount: initCfg.cloudCount,
      fogEnabled: initCfg.fogEnabled,
      fogDistanceScale: initCfg.fogDistanceScale,
      shadowFrustumSize: initCfg.shadowFrustumSize,
      shadowRadius: initCfg.shadowRadius,
      shadowsEnabled: initCfg.shadowsEnabled,
      shadowMapSize: initCfg.shadowMapSize,
      weatherEffects: initCfg.weatherEffects,
      ambientEffects: initCfg.ambientEffects,
    });
    const weather = new WeatherSystem(scene);
    weather.setQuality(initCfg.weatherEffects, initCfg.particleDensity);
    weather.onThunder = () => soundsRef.current.playThunder();

    const entities = new EntityManager(scene);
    entities.onBlocksChanged = (changes, source) => {
      if (stateRefs.current.sessionMode === 'multiplayer') {
        networkClientRef.current?.sendBlockBatch(changes, source);
      }
    };
    entities.onTntIgniteRequested = (tx, ty, tz) => {
      if (stateRefs.current.sessionMode === 'multiplayer') {
        networkClientRef.current?.sendTntIgnite(tx, ty, tz);
      }
    };
    entities.onDragonDefeated = () => unlockAdvancement('free_end');
    entities.onBossDefeated = (bossType) => {
      // In multiplayer, boss drops are spawned authoritatively by the server as shared ItemDrops
      const isSp = stateRefs.current.sessionMode !== 'multiplayer';
      if (bossType === 'wither') {
        unlockAdvancement('wither_slayer');
        if (isSp) {
          updateInventorySync((inv) => addItemToInventoryList(inv, 'nether_star', 1));
          showToast('☠️ Wither Defeated! Obtained Nether Star!');
        }
      } else if (bossType === 'warden') {
        unlockAdvancement('deep_dark_conqueror');
        if (isSp) {
          updateInventorySync((inv) => addItemToInventoryList(inv, 'totem_of_undying', 1));
          showToast('🔱 Warden Defeated! Obtained Totem of Undying!');
        }
      } else if (bossType === 'ender_dragon') {
        if (isSp) {
          updateInventorySync((inv) => addItemToInventoryList(inv, 'dragon_egg', 1));
          showToast('🐉 Ender Dragon Slain! Obtained Dragon Egg!');
        }
      }
      soundsRef.current.playLevelUp();
    };
    entities.onExplosion = () => {
      soundsRef.current.playExplosion();
      scratchRef.current.cameraShake = 0.6;
    };
    entities.onSplash = (x, y, z, inten, isExit) => {
      soundsRef.current.playSplash(inten);
      waterParticles.spawnSplash(world, x, y, z, inten, Boolean(isExit), camera.position);
    };
    entities.onMobSound = (t) => soundsRef.current.playMobSound(t);
    entities.onSonicBoom = () => soundsRef.current.playSonicBoom();
    entities.onFireballShoot = () => soundsRef.current.playFireballCast();

    const vehicles = new VehicleManager(scene);
    const hand = new HandRenderer(camera);
    const highlighter = new BlockHighlightManager(scene);
    const playerModel = new PlayerModel(scene, {
      customization: loadLocalCustomization('Explorer'),
    });
    const playerLight = new THREE.PointLight(0xffb454, 0, 14, 1.75);
    scene.add(playerLight);

    // Pre-compile all world/mob/sky shaders once on hardware GPU to avoid first-frame stutter
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // HDR Bloom Post-Processing Pipeline (strict HDR threshold so normal blocks never glare)
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    if (!isSoftwareGl) {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(initPixelRatio);
      composer.setSize(window.innerWidth, window.innerHeight);
      composer.addPass(new RenderPass(scene, camera));
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5)),
        initCfg.bloomStrength || 0.18,
        0.32,
        1.02
      );
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
    }
    const useComposer = !isSoftwareGl && !!composer && initCfg.bloomEnabled;

    const playerPos = new THREE.Vector3(0, 36, 0);
    const playerVel = new THREE.Vector3(0, 0, 0);

    engineRef.current = {
      scene,
      camera,
      renderer,
      composer,
      bloomPass,
      useComposer,
      world,
      sky,
      weather,
      waterParticles,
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
      const { camera: cam, renderer: rend, composer: comp, bloomPass: bp } = engineRef.current;
      const w = window.innerWidth;
      const h = window.innerHeight;
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      rend.setSize(w, h);
      if (comp) comp.setSize(w, h);
      if (bp) bp.resolution.set(Math.floor(w * 0.5), Math.floor(h * 0.5));
    };
    window.addEventListener('resize', handleResize);

    const handleKeyDown = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;
      const {
        gameState: curState,
        activeModal: curModal,
        sessionMode: curSession,
        isChatOpen: chatOpen,
        isPlayersOpen: playersOpen,
      } = stateRefs.current;

      const targetTag = (e.target as HTMLElement | null)?.tagName;
      const isTextInputFocused = targetTag === 'INPUT' || targetTag === 'TEXTAREA';

      if (customizationModalOpenRef.current) {
        if (e.code === 'Escape' && !requiresCustomizationRef.current) {
          e.preventDefault();
          setCustomizationError(null);
          setCustomizationModalOpen(false);
          if (curState === 'playing') tryLockPointer();
        }
        return;
      }

      if (curState === 'playing' && (chatOpen || isTextInputFocused)) {
        if (e.code === 'Escape' && chatOpen) {
          e.preventDefault();
          setIsChatOpen(false);
          tryLockPointer();
        }
        return;
      }

      engine.keys[e.code] = true;

      if (curState !== 'playing') return;

      // Escape: close chat / players panel / modal, exit bed/seat, or toggle pause menu
      if (e.code === 'Escape') {
        e.preventDefault();
        if (playersOpen) {
          setIsPlayersOpen(false);
          tryLockPointer();
          return;
        }
        if (curModal === 'none' && (stateRefs.current.isSleeping || stateRefs.current.isSitting)) {
          standUpRef.current();
          tryLockPointer();
          return;
        }
        document.exitPointerLock?.();
        if (curModal !== 'none') {
          const coord = activeContainerCoordRef.current;
          if (coord && curSession === 'multiplayer') {
            networkClientRef.current?.sendContainerClose(coord.x, coord.y, coord.z);
          }
          setActiveContainerCoord(null);
          setServerFurnaceContainer(null);
          setActiveModal('none');
          tryLockPointer();
        } else {
          setActiveModal('pause');
        }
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

      // Multiplayer shortcuts: T or Enter opens Global Chat; Tab toggles Online Players Panel
      if (curSession === 'multiplayer') {
        if ((e.code === 'KeyT' || e.code === 'Enter') && !e.repeat) {
          e.preventDefault();
          engine.keys = {};
          touchMoveRef.current.forward = 0;
          touchMoveRef.current.right = 0;
          document.exitPointerLock?.();
          setIsPlayersOpen(false);
          setUnreadChatCount(0);
          setIsChatOpen(true);
          return;
        }
        if (e.code === 'Tab' && !e.repeat) {
          e.preventDefault();
          setIsPlayersOpen((prev) => !prev);
          return;
        }
      }

      // Digits 1..9: Hotbar
      if (e.code.startsWith('Digit')) {
        const num = parseInt(e.code.replace('Digit', ''), 10);
        if (num >= 1 && num <= 9) setSelectedHotbarIndex(num - 1);
      }

      // X: Drop held item into Global Multiplayer world
      if (e.code === 'KeyX' && !e.repeat && curSession === 'multiplayer') {
        const curSlotIdx = stateRefs.current.selectedHotbarIndex;
        if (stateRefs.current.inventory[curSlotIdx]) {
          flushPlayerStateImmediate();
          const dir = scratchRef.current.actionForward.set(0, 0, -1).applyQuaternion(engine.camera.quaternion).normalize();
          networkClientRef.current?.sendItemDrop(curSlotIdx, 1, { dx: dir.x, dy: dir.y, dz: dir.z });
          engine.hand.swing();
          soundsRef.current.playPop();
        }
        return;
      }

      // Double-tap Spacebar toggles flight cleanly
      if (e.code === 'Space' && !e.repeat) {
        const now = performance.now();
        if (now - lastSpaceDownRef.current < 280) {
          lastSpaceDownRef.current = 0;
          if (stateRefs.current.sessionMode === 'multiplayer' && stateRefs.current.playerRole !== 'admin') {
            showToast('Creative flight is Admin-only in Global World');
          } else {
            setIsFlying((prev) => {
              const next = !prev;
              showToast(next ? 'Flight Enabled (Double-Space)' : 'Flight Disabled');
              if (stateRefs.current.sessionMode === 'multiplayer') {
                networkClientRef.current?.sendAdminMode(undefined, next);
              }
              return next;
            });
          }
        } else {
          lastSpaceDownRef.current = now;
        }
      }

      // E: Mount/dismount nearby vehicle OR toggle Inventory
      if (e.code === 'KeyE' && !e.repeat) {
        if (curSession === 'multiplayer') {
          if (engine.vehicles.mountedVehicle) {
            networkClientRef.current?.sendVehicleMount();
            return;
          }
          let nearestVehId: string | null = null;
          let bestDist = 4.5;
          engine.vehicles.vehicles.forEach((v) => {
            if (v.driverSessionId) return;
            const d = Math.hypot(v.x - engine.playerPos.x, v.y - engine.playerPos.y, v.z - engine.playerPos.z);
            if (d < bestDist) {
              bestDist = d;
              nearestVehId = v.id;
            }
          });
          if (nearestVehId) {
            networkClientRef.current?.sendVehicleMount(nearestVehId);
            return;
          }
          document.exitPointerLock?.();
          setActiveModal('inventory');
          return;
        }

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

      // B: Architect & Flight Studio (Admin-only in Global Multiplayer)
      if (e.code === 'KeyB' && !e.repeat) {
        if (stateRefs.current.sessionMode === 'multiplayer' && stateRefs.current.playerRole !== 'admin') {
          showToast('WorldEdit & Architect Studio are Admin-only in Global World');
        } else {
          document.exitPointerLock?.();
          setActiveModal('build');
        }
      }

      // F: Toggle Flight
      if (e.code === 'KeyF' && !e.repeat) {
        if (stateRefs.current.sessionMode === 'multiplayer' && stateRefs.current.playerRole !== 'admin') {
          setIsFlying(false);
          showToast('Creative flight is Admin-only in Global World');
        } else {
          setIsFlying((prev) => {
            const next = !prev;
            showToast(next ? 'Flight Mode ON' : 'Flight Mode OFF');
            if (stateRefs.current.sessionMode === 'multiplayer') {
              networkClientRef.current?.sendAdminMode(undefined, next);
            }
            return next;
          });
        }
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

      // M: Cycle Symmetry (Admin-only in Global Multiplayer)
      if (e.code === 'KeyM' && !e.repeat) {
        if (stateRefs.current.sessionMode === 'multiplayer' && stateRefs.current.playerRole !== 'admin') {
          showToast('Symmetry & WorldEdit tools are Admin-only in Global World');
        } else {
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
      }

      // Z / Y: Undo / Redo
      if (e.code === 'KeyZ' && !e.repeat) handleUndo();
      if (e.code === 'KeyY' && !e.repeat) handleRedo();

      // G: Pick Block
      if (e.code === 'KeyG' && !e.repeat) handlePickBlock();

      // K: Trigger default Emote
      if (e.code === 'KeyK' && !e.repeat) triggerEmoteRef.current();

      // V: Toggle Vein Miner
      if (e.code === 'KeyV' && !e.repeat) {
        setVeinMiner((prev) => {
          const next = !prev;
          showToast(next ? '⛏️ Vein Miner ON (Cluster Harvest)' : 'Vein Miner OFF');
          soundsRef.current.playPop();
          return next;
        });
      }

      // Q: Kinetic Dash Boost
      if (e.code === 'KeyQ' && !e.repeat) {
        triggerDashRef.current();
      }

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

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 2) {
        isBlockingMouseRef.current = false;
      }
    };
    const handleWindowBlur = () => {
      isBlockingMouseRef.current = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleWindowBlur);
      flushPlayerStateImmediate();
      mpStateReadyRef.current = false;
      void networkClientRef.current?.disconnect();
      clearRemotePlayers();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      hand.dispose();
      entities.dispose();
      vehicles.dispose();
      highlighter.dispose();
      playerModel.dispose();
      scene.remove(playerLight);
      playerLight.dispose();
      waterParticles.dispose();
      weather.dispose();
      sky.dispose();
      world.dispose();
      bloomPass?.dispose();
      composer?.dispose();
      scene.environment = null;
      envTarget.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      engineRef.current = null;
    };
  }, [flushPlayerStateImmediate, handleUndo, handleRedo, handlePickBlock, showToast, unlockAdvancement, tryLockPointer]);

  useEffect(() => {
    if (gameState !== 'playing' || activeModal !== 'none' || isChatOpen || isPlayersOpen) {
      lookTouchRef.current.id = null;
      touchMoveRef.current.forward = 0;
      touchMoveRef.current.right = 0;
      if (engineRef.current && (isChatOpen || activeModal !== 'none' || gameState !== 'playing')) {
        engineRef.current.keys = {};
      }
    }
  }, [gameState, activeModal, isChatOpen, isPlayersOpen]);

  // Persist multiplayer vitals, waypoints, advancements, and survival inventory safely (server owns XP/level)
  useEffect(() => {
    if (sessionMode !== 'multiplayer' || gameState !== 'playing' || !mpStateReadyRef.current) return;
    if (skipNextInvPersistRef.current) {
      skipNextInvPersistRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const invJson = JSON.stringify(inventory);
      const wpJson = JSON.stringify(waypoints);
      const advJson = JSON.stringify(advancements);
      const invChanged = invJson !== lastSentInvJsonRef.current;
      const seq = invChanged ? ++localInvSeqRef.current : localInvSeqRef.current;
      if (invChanged) {
        invSnapshotsBySeqRef.current.set(seq, cloneInventoryStacks(inventory));
        if (invSnapshotsBySeqRef.current.size > 24) {
          for (const k of invSnapshotsBySeqRef.current.keys()) {
            if (k < seq - 16) invSnapshotsBySeqRef.current.delete(k);
          }
        }
      }
      const net = networkClientRef.current;
      if (net?.isConnected()) {
        lastSentInvJsonRef.current = invJson;
        lastSentWaypointsJsonRef.current = wpJson;
        lastSentAdvancementsJsonRef.current = advJson;
        localInvDirtyRef.current = false;
      }
      net?.sendPlayerState({
        health: playerStats.health,
        hunger: playerStats.hunger,
        oxygen: playerStats.oxygen,
        armor: playerStats.armor,
        clientInvSeq: seq,
        inventoryJson: invJson,
        waypointsJson: wpJson,
        advancementsJson: advJson,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    sessionMode,
    gameState,
    inventory,
    playerStats.health,
    playerStats.hunger,
    playerStats.oxygen,
    playerStats.armor,
    waypoints,
    advancements,
  ]);

  useEffect(() => {
    const flushOnHide = () => {
      flushPlayerStateImmediate();
    };
    window.addEventListener('beforeunload', flushOnHide);
    window.addEventListener('pagehide', flushOnHide);
    return () => {
      window.removeEventListener('beforeunload', flushOnHide);
      window.removeEventListener('pagehide', flushOnHide);
    };
  }, [flushPlayerStateImmediate]);

  // Live Settings Synchronization (Smart Graphics Manager — zero renderer restart, zero GPU leaks)
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sky.isAutoCycle = gameSettings.isAutoDayNight;
    const muted = isMuted || gameSettings.soundVolume <= 0.01;
    soundsRef.current.setMuted(muted);
    soundsRef.current.masterVolume = gameSettings.soundVolume;
    soundsRef.current.weatherVolume = gameSettings.weatherVolume;

    graphicsPrefsRef.current = graphicsPrefs;
    deviceCapsRef.current = deviceCaps;

    const isSwGl = isSoftwareGlRef.current || deviceCaps.isSoftwareGl;
    const cfg = resolveGraphicsConfig(graphicsPrefs.selectedPreset, graphicsPrefs.overrides, deviceCaps);
    resolvedGraphicsRef.current = cfg;

    const targetPixelRatio = computeEffectivePixelRatio(cfg, window.devicePixelRatio || 1, isSwGl);
    if (Math.abs(engine.renderer.getPixelRatio() - targetPixelRatio) > 0.01) {
      engine.renderer.setPixelRatio(targetPixelRatio);
      if (engine.composer) engine.composer.setPixelRatio(targetPixelRatio);
    }

    engine.renderer.toneMappingExposure = cfg.exposure;
    engine.useComposer = !isSwGl && !!engine.composer && cfg.bloomEnabled;
    if (engine.bloomPass) {
      engine.bloomPass.strength = cfg.bloomEnabled ? cfg.bloomStrength : 0;
    }

    engine.world.applyGraphicsFiltering(cfg.textureFiltering, cfg.anisotropy);
    engine.sky.applyGraphicsOptions({
      cloudsEnabled: cfg.cloudsEnabled,
      cloudCount: cfg.cloudCount,
      fogEnabled: cfg.fogEnabled,
      fogDistanceScale: cfg.fogDistanceScale,
      shadowFrustumSize: cfg.shadowFrustumSize,
      shadowRadius: cfg.shadowRadius,
      shadowsEnabled: cfg.shadowsEnabled,
      shadowMapSize: cfg.shadowMapSize,
      weatherEffects: cfg.weatherEffects,
      ambientEffects: cfg.ambientEffects,
    });
    engine.weather.setQuality(cfg.weatherEffects, cfg.particleDensity);
    engine.waterParticles.setQuality(cfg.preset, targetPixelRatio, touchControlsEnabled);
    engine.waterParticles.setAmbientEnabled(cfg.ambientEffects);
    engine.waterParticles.setDensityScale(cfg.particleDensity);

    const nextShadows = cfg.shadowsEnabled;
    const nextShadowType: THREE.ShadowMapType = cfg.shadowSoft
      ? THREE.PCFSoftShadowMap
      : THREE.PCFShadowMap;
    const prevShadow = shadowConfigRef.current;
    if (prevShadow.enabled !== nextShadows || prevShadow.type !== nextShadowType) {
      engine.renderer.shadowMap.enabled = nextShadows;
      engine.renderer.shadowMap.type = nextShadowType;
      engine.renderer.shadowMap.autoUpdate = nextShadows;
      shadowConfigRef.current = { enabled: nextShadows, type: nextShadowType };
      engine.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mat = (obj as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => (m.needsUpdate = true));
          else if (mat) mat.needsUpdate = true;
        }
      });
    }
  }, [gameSettings, graphicsPrefs, deviceCaps, isMuted, touchControlsEnabled]);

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
    let active = true;
    let animId = 0;
    let timerId = 0;
    let lastTime = performance.now();

    const waitForDraw = (gl: WebGLRenderingContext): Promise<void> => {
      if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          gl.flush();
          return new Promise<void>((resolve) => {
            const check = () => {
              if (!active) {
                gl.deleteSync(sync);
                resolve();
                return;
              }
              const res = gl.clientWaitSync(sync, 0, 0);
              if (res === gl.CONDITION_SATISFIED || res === gl.ALREADY_SIGNALED || res === gl.WAIT_FAILED) {
                gl.deleteSync(sync);
                resolve();
              } else {
                timerId = window.setTimeout(check, 2);
              }
            };
            timerId = window.setTimeout(check, 2);
          });
        }
      }
      return new Promise<void>((resolve) => {
        timerId = window.setTimeout(resolve, 4);
      });
    };

    const scheduleNext = () => {
      if (!active) return;
      if (isSoftwareGlRef.current && engineRef.current) {
        const gl = engineRef.current.renderer.getContext();
        waitForDraw(gl).then(() => {
          if (active) animId = requestAnimationFrame(gameLoop);
        });
      } else {
        animId = requestAnimationFrame(gameLoop);
      }
    };

    const gameLoop = (time: number) => {
      if (!active) return;
      const engine = engineRef.current;
      if (!engine) {
        scheduleNext();
        return;
      }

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

      const activeCfg = resolvedGraphicsRef.current;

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
        engine.sky.update(dt, sc.titleTarget, 'clear', false, 1.8, 0.3, false, 'plains');
        engine.scene.environmentIntensity = engine.sky.suggestedEnvIntensity * activeCfg.envIntensityScale;
        engine.world.updateAtmosphereEmissive(engine.sky.nightFactor, activeCfg.emissiveScale);
        engine.world.updateShaders(time * 0.001, engine.sky.sunDir, engine.sky.horizonColor, false);
        engine.waterParticles.update(dt, engine.world, engine.camera.position, false, engine.sky.sunDir, 'clear');
        if (engine.useComposer && engine.composer) engine.composer.render();
        else engine.renderer.render(engine.scene, engine.camera);
        scheduleNext();
        return;
      }

      if (s.gameState === 'paused' || s.gameState === 'dead' || s.activeModal !== 'none') {
        if (s.sessionMode === 'multiplayer') {
          const serverTime = networkClientRef.current?.getServerTimeOfDay();
          if (serverTime !== null && serverTime !== undefined) {
            engine.sky.setTimeOfDay(serverTime);
          }
        }
        engine.sky.update(
          dt * 0.2,
          engine.playerPos,
          s.gameSettings.weather,
          false,
          engine.weather.windSpeed,
          engine.weather.windAngle,
          sc.wasHeadInWater,
          currentBiomeRef.current.biome
        );
        engine.scene.environmentIntensity = engine.sky.suggestedEnvIntensity * activeCfg.envIntensityScale;
        engine.world.updateAtmosphereEmissive(engine.sky.nightFactor, activeCfg.emissiveScale);
        if (engine.useComposer && engine.composer) engine.composer.render();
        else engine.renderer.render(engine.scene, engine.camera);
        scheduleNext();
        return;
      }

      const {
        world,
        sky,
        weather,
        waterParticles,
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

      world.updateShaders(time * 0.001, sky.sunDir, sky.horizonColor, s.gameSettings.windSway);
      world.updateDecor(dt, camera.position, time * 0.001);
      if (s.sessionMode !== 'multiplayer') {
        world.stepFluids(
          dt,
          playerPos,
          (rx, ry, rz) => {
            waterParticles.spawnBlockInteraction(world, rx, ry, rz, 'lava_react');
            soundsRef.current.playFizz();
          },
          (fluidChanges) => {
            if (stateRefs.current.gameMode === 'creative') return;
            const washedDrops: { itemId: ItemId; count: number }[] = [];
            for (const ch of fluidChanges) {
              if (isCropBlock(ch.oldType)) {
                washedDrops.push(...computeCropDrops(ch.oldType));
              }
            }
            if (washedDrops.length > 0) {
              updateInventorySync((prev) => {
                let next = prev.map((st) => (st ? { ...st } : null));
                for (const d of washedDrops) {
                  next = addItemToInventoryList(next, d.itemId, d.count);
                }
                return next;
              });
            }
          }
        );

        const farmRes = world.stepFarming(dt, s.gameSettings.weather);
        if (farmRes.cropPops.length > 0 && s.gameMode !== 'creative') {
          updateInventorySync((prev) => {
            let next = prev.map((st) => (st ? { ...st } : null));
            for (const pop of farmRes.cropPops) {
              for (const d of computeCropDrops(pop.cropType)) {
                next = addItemToInventoryList(next, d.itemId, d.count);
              }
            }
            return next;
          });
        }
      }
      weather.setWeather(s.gameSettings.weather);
      weather.update(dt, playerPos, sky.timeOfDay, true);

      if (sc.lightningFlashTimer > 0) sc.lightningFlashTimer = Math.max(0, sc.lightningFlashTimer - dt);
      if (sc.grappleGraceTimer > 0) {
        sc.grappleGraceTimer = Math.max(0, sc.grappleGraceTimer - dt);
        sc.fallPeakY = playerPos.y;
      }
      if (sc.dashCooldown > 0) {
        sc.dashCooldown = Math.max(0, sc.dashCooldown - dt);
        if (sc.dashCooldown === 0) setDashReady(true);
      }
      if (sc.overdriveTimer > 0) {
        sc.overdriveTimer = Math.max(0, sc.overdriveTimer - dt);
        sc.overdriveHealAccum += dt;
        const inCombatLock =
          s.sessionMode === 'multiplayer' && Date.now() - lastPvpDamagedAtRef.current < 4000;
        if (sc.overdriveHealAccum >= 2.0) {
          sc.overdriveHealAccum = 0;
          if (!inCombatLock) {
            setPlayerStats((p) => ({ ...p, health: Math.min(p.maxHealth, p.health + 1) }));
            entities.spawnParticleBurst(playerPos.x, playerPos.y + 1.1, playerPos.z, '#facc15', 3);
          }
        }
        if (sc.overdriveTimer === 0) setOverdriveActive(false);
      }

      // Cached 4-block cell biome lookup for smooth biome-aware atmosphere & F3 display
      const bCellX = Math.floor(playerPos.x / 4);
      const bCellZ = Math.floor(playerPos.z / 4);
      if (bCellX !== currentBiomeRef.current.cx || bCellZ !== currentBiomeRef.current.cz) {
        currentBiomeRef.current.cx = bCellX;
        currentBiomeRef.current.cz = bCellZ;
        currentBiomeRef.current.biome = world.generator.getColumnInfo(
          Math.floor(playerPos.x),
          Math.floor(playerPos.z)
        ).biome;
      }

      sky.update(
        dt,
        playerPos,
        s.gameSettings.weather,
        weather.isLightningFlashing || sc.lightningFlashTimer > 0,
        weather.windSpeed,
        weather.windAngle,
        sc.wasHeadInWater,
        currentBiomeRef.current.biome
      );
      engine.scene.environmentIntensity = sky.suggestedEnvIntensity * activeCfg.envIntensityScale;
      world.updateAtmosphereEmissive(sky.nightFactor, activeCfg.emissiveScale);

      // Handheld dynamic torch / lantern / lava-bucket illumination (gently richer at night)
      const heldIdNow = s.inventory[s.selectedHotbarIndex]?.id;
      const isWarmHeld =
        heldIdNow === 'torch' ||
        heldIdNow === 'lantern' ||
        heldIdNow === 'glowstone' ||
        heldIdNow === 'lava_bucket' ||
        heldIdNow === 'fire_staff';
      const isSoulHeld =
        heldIdNow === 'soul_lantern' || heldIdNow === 'sea_lantern' || heldIdNow === 'lightning_trident';
      if (isWarmHeld || isSoulHeld) {
        engine.playerLight.position.set(playerPos.x, playerPos.y + 1.35, playerPos.z);
        engine.playerLight.color.setHex(isSoulHeld ? 0x38bdf8 : 0xffaa44);
        const nightBoost = activeCfg.ambientEffects ? 1 + sky.nightFactor * 0.25 : 1.0;
        const flicker = isWarmHeld ? 1.48 + Math.sin(time * 0.011) * 0.13 : 1.38;
        engine.playerLight.intensity = flicker * nightBoost;
      } else {
        engine.playerLight.intensity = 0;
      }

      if (time - engine.lastChunkCheck > 100) {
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
      vehicles.updateVehicles(
        world,
        dt,
        vk,
        (sx, sy, sz) => {
          waterParticles.spawnWake(world, sx, sy, sz, Math.abs(vehicles.mountedVehicle?.speed || 1.6));
          soundsRef.current.playSplash(0.35);
        },
        s.sessionMode === 'multiplayer'
      );
      if (s.sessionMode === 'multiplayer' && vehicles.mountedVehicle && time - lastVehicleSentAtRef.current >= 55) {
        lastVehicleSentAtRef.current = time;
        const mv = vehicles.mountedVehicle;
        networkClientRef.current?.sendVehicleUpdate(mv.id, mv.x, mv.y, mv.z, mv.yaw, mv.speed);
      }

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
      } else if (s.isSleeping || s.isSitting) {
        playerVel.set(0, 0, 0);
        sc.fallPeakY = playerPos.y;
        const wantsExitPosture =
          spaceJustPressed ||
          Boolean(keys['ShiftLeft'] || keys['ShiftRight']) ||
          Math.abs(moveForward) > 0.1 ||
          Math.abs(moveRight) > 0.1;
        if (wantsExitPosture) {
          standUpRef.current();
        } else if (s.sessionMode !== 'multiplayer') {
          if (s.isSitting && activeSeatCoordRef.current) {
            const scd = activeSeatCoordRef.current;
            if (!isChairBlock(world.getBlock(scd.x, scd.y, scd.z))) {
              standUpRef.current();
            }
          } else if (s.isSleeping && activeBedCoordRef.current) {
            const bcd = activeBedCoordRef.current;
            if (!isBedBlock(world.getBlock(bcd.x, bcd.y, bcd.z))) {
              standUpRef.current();
            }
          }
        }
      } else {
        const flySpeedBoost = s.isFlying ? s.flightConfig.speedMultiplier : 1;
        let baseSpeed = s.isFlying
          ? (isSprinting ? 18.0 : 10.0) * flySpeedBoost
          : isSprinting
          ? PhysicsEngine.SPRINT_SPEED
          : isSneaking
          ? PhysicsEngine.SNEAK_SPEED
          : PhysicsEngine.WALK_SPEED;

        if (sc.overdriveTimer > 0) {
          baseSpeed *= 1.38;
        }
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

        // Update underwater HUD tint & face culling only when eye submersion crosses water surface
        if (moveRes.headInWater !== sc.wasHeadInWater) {
          sc.wasHeadInWater = moveRes.headInWater;
          world.setUnderwaterCulling(moveRes.headInWater);
          setIsUnderwater(moveRes.headInWater);
        }

        // Water splash on entry/exit + true Archimedes buoyancy + currents + diving + swim sounds
        if (!s.isFlying) {
          if (!sc.wasInWater && moveRes.inWater) {
            const impactSpd = Math.abs(playerVel.y);
            const splashInten = Math.max(0.45, Math.min(1.6, impactSpd / 10 + 0.35));
            soundsRef.current.playSplash(splashInten);
            waterParticles.spawnSplash(world, playerPos.x, playerPos.y + 0.7, playerPos.z, splashInten, false);
          } else if (sc.wasInWater && !moveRes.inWater && playerVel.y > 1.5) {
            soundsRef.current.playSplash(0.42);
            waterParticles.spawnSplash(world, playerPos.x, playerPos.y + 0.4, playerPos.z, 0.52, true);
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
                waterParticles.spawnBubbles(
                  world,
                  playerPos.x,
                  playerPos.y + 1.35,
                  playerPos.z,
                  3,
                  moveRes.waterFlowX,
                  moveRes.waterFlowZ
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

              // Farmland trampling when jumping/falling hard onto tilled soil while not sneaking
              if (
                !sc.wasGrounded &&
                moveRes.impactVy > 2.8 &&
                !isSneaking &&
                !s.isFlying &&
                s.gameMode !== 'spectator' &&
                isFarmlandBlock(moveRes.underBlock)
              ) {
                if (s.sessionMode === 'multiplayer') {
                  networkClientRef.current?.sendFarmTrample(moveRes.underX, moveRes.underY, moveRes.underZ);
                } else {
                  world.setBlock(moveRes.underX, moveRes.underY, moveRes.underZ, BlockType.DIRT);
                  const cascade = world.onBlocksChangedForFarming([
                    { x: moveRes.underX, y: moveRes.underY, z: moveRes.underZ, type: BlockType.DIRT },
                  ]);
                  world.rebuildDirtyChunks(6, 5.0);
                  if (cascade.cropPops.length > 0 && s.gameMode !== 'creative') {
                    updateInventorySync((prev) => {
                      let next = prev.map((st) => (st ? { ...st } : null));
                      for (const pop of cascade.cropPops) {
                        for (const d of computeCropDrops(pop.cropType)) {
                          next = addItemToInventoryList(next, d.itemId, d.count);
                        }
                      }
                      return next;
                    });
                  }
                }
                soundsRef.current.playDig('grass');
                entities.spawnParticleBurst(
                  moveRes.underX + 0.5,
                  moveRes.underY + 1.0,
                  moveRes.underZ + 0.5,
                  '#78350f',
                  8
                );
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
            const inCombatLock =
              s.sessionMode === 'multiplayer' && Date.now() - lastPvpDamagedAtRef.current < 4000;
            if (!inCombatLock && s.playerStats.hunger >= 18 && s.playerStats.health < s.playerStats.maxHealth) {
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
            if (moveRes.inWater) {
              waterParticles.spawnWake(world, playerPos.x, playerPos.y + 0.08, playerPos.z, horizSpdNow);
            }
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
        !s.isFlying && !vehicles.mountedVehicle && !s.isSitting && !s.isSleeping
          ? Math.sin(engine.headBobPhase || 0) * (isSprinting ? 0.05 : 0.03)
          : 0;
      const postureEyeOffset = s.isSleeping ? -1.02 : s.isSitting ? -0.36 : 0;
      const shakeX = sc.cameraShake > 0.01 ? (Math.random() - 0.5) * sc.cameraShake * 0.25 : 0;
      const shakeY = sc.cameraShake > 0.01 ? (Math.random() - 0.5) * sc.cameraShake * 0.25 : 0;

      if (s.gameSettings.cameraMode === 'first-person') {
        camera.position.set(
          playerPos.x + shakeX,
          playerPos.y + 1.62 + postureEyeOffset + headBob - sc.landingDip + shakeY,
          playerPos.z
        );
        camera.rotation.order = 'YXZ';
        camera.rotation.y = engine.cameraYaw;
        camera.rotation.x = engine.cameraPitch;
        camera.rotation.z = nextRoll;
        hand.setVisible(!s.isSleeping);
      } else if (s.gameSettings.cameraMode === 'third-person-back') {
        hand.setVisible(false);
        sc.eyePos.set(playerPos.x, playerPos.y + 1.62 + postureEyeOffset, playerPos.z);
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
        sc.eyePos.set(playerPos.x, playerPos.y + 1.62 + postureEyeOffset, playerPos.z);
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

      const heldItemId = s.inventory[s.selectedHotbarIndex]?.id || null;
      const isBlockingNow = isBlockingMouseRef.current && heldItemId === 'shield';
      hand.update(dt, isMovingHoriz, time);
      playerModel.update(
        playerPos,
        engine.cameraYaw,
        engine.cameraPitch,
        isMovingHoriz,
        isSneaking,
        engine.isMining,
        heldItemId,
        s.playerStats.armor >= 6,
        s.playerStats.armor >= 10,
        s.gameSettings.cameraMode !== 'first-person',
        isBlockingNow,
        isSprinting,
        sc.wasInWater,
        s.isSitting,
        s.isSleeping
      );

      // Multiplayer sync: send local movement/animation & smoothly interpolate remote avatars
      if (s.sessionMode === 'multiplayer') {
        const net = networkClientRef.current;
        if (net) {
          const serverTime = net.getServerTimeOfDay();
          if (serverTime !== null) {
            sky.setTimeOfDay(serverTime);
          }
          net.sendMove({
            x: playerPos.x,
            y: playerPos.y,
            z: playerPos.z,
            yaw: engine.cameraYaw,
            pitch: engine.cameraPitch,
            isMoving: isMovingHoriz,
            isSneaking,
            isMining: engine.isMining,
            isFlying: s.playerRole === 'admin' ? s.isFlying : false,
            isSprinting,
            isDashing: sc.dashCooldown > 1.65,
            isSwimming: sc.wasInWater,
            isBlocking: isBlockingNow,
            isSitting: s.isSitting,
            isSleeping: s.isSleeping,
            oxygen: s.playerStats.oxygen,
            armor: s.playerStats.armor,
            heldItem: heldItemId || '',
            hasArmor: s.playerStats.armor >= 6,
            hasHelmet: s.playerStats.armor >= 10,
          });
        }
        remotePlayersRef.current.forEach((remoteModel, sid) => {
          remoteModel.interpolateRemote(dt, time);
          waterParticles.trackRemotePlayer(
            world,
            sid,
            remoteModel.currentPos.x,
            remoteModel.currentPos.y,
            remoteModel.currentPos.z,
            camera.position
          );
        });
      }

      waterParticles.update(
        dt,
        world,
        playerPos,
        sc.wasHeadInWater,
        sky.sunDir,
        s.gameSettings.weather
      );

      // Throttled HUD updates (6Hz) + change-checks so standing still causes zero React re-renders
      if (time - engine.lastUiUpdate > 160) {
        engine.lastUiUpdate = time;

        let bossFound: ActiveBossHUD | null = null;
        for (const { entity } of entities.mobs.values()) {
          if (entity.type === 'wither') {
            bossFound = {
              name: 'Wither Boss',
              current: entity.health,
              max: entity.maxHealth,
              theme: 'rose',
              phase: entity.health < entity.maxHealth * 0.5 ? 'ENRAGED P2' : undefined,
            };
            break;
          }
          if (entity.type === 'warden') {
            bossFound = {
              name: 'Deep-Dark Warden',
              current: entity.health,
              max: entity.maxHealth,
              theme: 'cyan',
            };
            break;
          }
          if (entity.type === 'ender_dragon') {
            bossFound = {
              name: 'Ender Dragon',
              current: entity.health,
              max: entity.maxHealth,
              theme: 'purple',
            };
            break;
          }
        }
        const bossKey = bossFound ? `${bossFound.name}:${bossFound.current}/${bossFound.max}` : '';
        if (bossKey !== sc.lastDragonKey) {
          sc.lastDragonKey = bossKey;
          setActiveBoss(bossFound);
        }

        if (s.buildConfig.symmetry !== 'none' && s.buildConfig.symmetryAnchor) {
          highlighter.updateSymmetryMarker(s.buildConfig.symmetryAnchor, playerPos.y);
        }

        const snap = hudSnapshotRef.current;
        if (
          Math.abs(playerPos.x - snap.x) >= 0.08 ||
          Math.abs(playerPos.y - snap.y) >= 0.08 ||
          Math.abs(playerPos.z - snap.z) >= 0.08
        ) {
          snap.x = playerPos.x;
          snap.y = playerPos.y;
          snap.z = playerPos.z;
          setPlayerCoords({ x: playerPos.x, y: playerPos.y, z: playerPos.z });
        }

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
        if (heading !== snap.heading) {
          snap.heading = heading;
          setPlayerHeading(heading);
        }

        const remainProtSec =
          s.sessionMode === 'multiplayer' && s.playerRole !== 'admin'
            ? Math.max(0, Math.ceil((spawnProtectedUntilRef.current - Date.now()) / 1000))
            : 0;
        if (remainProtSec !== lastSpawnProtSecRef.current) {
          lastSpawnProtSecRef.current = remainProtSec;
          setSpawnProtectionSec(remainProtSec);
        }
      }

      if (engine.useComposer && engine.composer) {
        engine.composer.render();
      } else {
        engine.renderer.render(engine.scene, engine.camera);
      }
      scheduleNext();
    };

    animId = requestAnimationFrame(gameLoop);
    return () => {
      active = false;
      window.clearTimeout(timerId);
      cancelAnimationFrame(animId);
    };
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

    const sc = scratchRef.current;
    const forwardDir = sc.actionForward.set(0, 0, -1).applyQuaternion(engine.camera.quaternion);
    const held = inventory[selectedHotbarIndex];

    const isAirCrit = !isFlying && engine.playerVel.y < -1.1;

    // Raycast once to verify line-of-sight against solid blocks before PvP melee
    const blockRayHit = engine.world.raycast(engine.camera.position, forwardDir, buildConfig.reachDistance);

    // Multiplayer PvP melee hit detection (uses same left-click / touch MINE attack)
    if (sessionMode === 'multiplayer' && gameMode !== 'spectator') {
      const localSid = networkClientRef.current?.getSessionId() || '';
      const camPos = engine.camera.position;
      let bestTargetId: string | null = null;
      let bestTargetState: RemotePlayerState | null = null;
      let bestDist = 4.9;

      remotePlayersRef.current.forEach((remoteModel, sid) => {
        if (!sid || sid === localSid) return;
        const rState = remotePlayerStatesRef.current.get(sid);
        if (!rState || rState.isDead) return;

        // Check capsule points (chest, head, hips) against aim ray
        const rx = remoteModel.currentPos.x;
        const ry = remoteModel.currentPos.y;
        const rz = remoteModel.currentPos.z;
        const sampleHeights = [0.45, 0.95, 1.48];
        for (let i = 0; i < sampleHeights.length; i++) {
          sc.mobPos.set(rx, ry + sampleHeights[i], rz);
          sc.toMob.copy(sc.mobPos).sub(camPos);
          const along = sc.toMob.dot(forwardDir);
          if (along <= 0.1 || along > bestDist) continue;
          const distSq = sc.toMob.lengthSq();
          const perpSq = Math.max(0, distSq - along * along);
          if (perpSq <= 0.68 * 0.68) {
            if (!blockRayHit.hit || blockRayHit.distance + 0.35 >= along) {
              bestDist = along;
              bestTargetId = sid;
              bestTargetState = rState;
            }
          }
        }
      });

      if (bestTargetId && bestTargetState) {
        const targetInfo = bestTargetState as RemotePlayerState;
        if (targetInfo.gameMode === 'creative' || targetInfo.gameMode === 'spectator') {
          showToast(`${targetInfo.nickname} is in ${targetInfo.gameMode} mode`);
          return;
        }
        if (targetInfo.isSpawnProtected) {
          showToast(`🛡️ ${targetInfo.nickname} has spawn protection!`);
          return;
        }
        const nowMs = Date.now();
        if (nowMs - lastPvpAttackAtRef.current < 480) {
          return;
        }
        lastPvpAttackAtRef.current = nowMs;
        // Attacking ends own spawn protection immediately
        if (spawnProtectedUntilRef.current > nowMs) {
          spawnProtectedUntilRef.current = 0;
          lastSpawnProtSecRef.current = 0;
          setSpawnProtectionSec(0);
        }
        networkClientRef.current?.sendPvpAttack(bestTargetId, isAirCrit);
        return;
      }
    }

    // Melee mob combat first (server-authoritative in multiplayer, local in singleplayer)
    if (sessionMode === 'multiplayer') {
      let bestMobId: string | null = null;
      let bestMobDist = 4.9;
      engine.entities.mobs.forEach(({ entity }, id) => {
        const mobH =
          entity.type === 'ender_dragon'
            ? 4.0
            : entity.type === 'warden' || entity.type === 'wither'
            ? 2.8
            : entity.type === 'iron_golem'
            ? 2.6
            : 1.8;
        const aimY = Math.max(entity.y + 0.4, Math.min(entity.y + mobH - 0.2, engine.camera.position.y + forwardDir.y * 2.5));
        sc.mobPos.set(entity.x, aimY, entity.z);
        sc.toMob.copy(sc.mobPos).sub(engine.camera.position);
        const dist = sc.toMob.length();
        const dotMin = entity.type === 'warden' || entity.type === 'wither' || entity.type === 'ender_dragon' ? 0.74 : 0.82;
        if (dist < bestMobDist && forwardDir.dot(sc.toMob.normalize()) > dotMin) {
          if (!blockRayHit.hit || blockRayHit.distance + 0.45 >= dist) {
            bestMobDist = dist;
            bestMobId = id;
          }
        }
      });
      if (bestMobId) {
        const nowMs = Date.now();
        if (nowMs - lastPvpAttackAtRef.current < 480) {
          return;
        }
        lastPvpAttackAtRef.current = nowMs;
        networkClientRef.current?.sendMobAttack(bestMobId, isAirCrit);
        if (gameMode !== 'creative' && held && held.durability !== undefined) {
          updateInventorySync((prev) => {
            const next = cloneInventoryStacks(prev);
            const curSlot = next[selectedHotbarIndex];
            if (curSlot && curSlot.durability !== undefined) {
              curSlot.durability -= 1;
              if (curSlot.durability <= 0) next[selectedHotbarIndex] = null;
            }
            return next;
          });
        }
        return;
      }
    } else {
      let hitMob = false;
      const baseMeleeDmg =
        held?.id === 'lightning_trident'
          ? 12
          : held?.id.includes('diamond_sword')
          ? 10
          : held?.id.includes('iron_sword')
          ? 8
          : held?.id.includes('stone_sword')
          ? 6
          : held?.id.includes('axe')
          ? 7
          : 5;
      const meleeDmg = isAirCrit ? Math.round(baseMeleeDmg * 1.6) : baseMeleeDmg;

      engine.entities.mobs.forEach(({ entity }, id) => {
        if (hitMob) return;
        const mobH =
          entity.type === 'ender_dragon'
            ? 4.0
            : entity.type === 'warden' || entity.type === 'wither'
            ? 2.8
            : entity.type === 'iron_golem'
            ? 2.6
            : 1.8;
        const aimY = Math.max(entity.y + 0.4, Math.min(entity.y + mobH - 0.2, engine.camera.position.y + forwardDir.y * 2.5));
        sc.mobPos.set(entity.x, aimY, entity.z);
        sc.toMob.copy(sc.mobPos).sub(engine.camera.position);
        const dist = sc.toMob.length();
        const dotMin = entity.type === 'warden' || entity.type === 'wither' || entity.type === 'ender_dragon' ? 0.76 : 0.84;
        if (dist < 4.9 && forwardDir.dot(sc.toMob.normalize()) > dotMin) {
          const died = engine.entities.damageMob(id, meleeDmg, forwardDir);
          if (isAirCrit) {
            soundsRef.current.playCritHit();
            engine.entities.spawnParticleBurst(entity.x, entity.y + 1.4, entity.z, '#facc15', 14);
            showToast(`⚡ CRIT HIT! (${meleeDmg} DMG)`);
          } else {
            soundsRef.current.playArrowHit();
          }
          if (died) {
            if (entity.type === 'ender_dragon') unlockAdvancement('free_end');
            else if (entity.type === 'wither') unlockAdvancement('wither_slayer');
            else if (entity.type === 'warden') unlockAdvancement('deep_dark_conqueror');
            else if (entity.isHostile) unlockAdvancement('monster_hunter');
          }
          if (gameMode !== 'creative' && held && held.durability !== undefined) {
            updateInventorySync((prev) => {
              const next = cloneInventoryStacks(prev);
              const curSlot = next[selectedHotbarIndex];
              if (curSlot && curSlot.durability !== undefined) {
                curSlot.durability -= 1;
                if (curSlot.durability <= 0) next[selectedHotbarIndex] = null;
              }
              return next;
            });
          }
          hitMob = true;
        }
      });
      if (hitMob) return;
    }

    const hit = blockRayHit;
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
      if (sessionMode === 'multiplayer' && playerRole !== 'admin') {
        showToast('WorldEdit brushes & symmetry are Admin-only in Global World');
        return;
      }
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
      if (sessionMode === 'multiplayer' && changes.length > 0) {
        networkClientRef.current?.sendBlockBatch(
          changes.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
          playerRole === 'admin' ? 'worldedit' : 'build'
        );
      }
      soundsRef.current.playDig('stone');
      engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, '#9ca3af', 8);
      return;
    }

    // Vein Miner Cluster Harvest for Ores and Wood Logs
    const oldType = hit.block;
    const def = BLOCK_DEFS[oldType];
    const isVeinTarget =
      oldType === BlockType.COAL_ORE ||
      oldType === BlockType.IRON_ORE ||
      oldType === BlockType.GOLD_ORE ||
      oldType === BlockType.DIAMOND_ORE ||
      oldType === BlockType.REDSTONE_ORE ||
      oldType === BlockType.OAK_WOOD ||
      oldType === BlockType.OAK_LOG;

    if (veinMiner && isVeinTarget) {
      const queue: [number, number, number][] = [[hit.x, hit.y, hit.z]];
      const visited = new Set<string>([`${hit.x},${hit.y},${hit.z}`]);
      const changes: BlockChange[] = [];
      const maxVein = 18;
      while (queue.length > 0 && changes.length < maxVein) {
        const [bx, by, bz] = queue.shift()!;
        engine.world.setBlock(bx, by, bz, BlockType.AIR);
        changes.push({ x: bx, y: by, z: bz, oldType, newType: BlockType.AIR });
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dz = -1; dz <= 1; dz++) {
              if (dx === 0 && dy === 0 && dz === 0) continue;
              const nx = bx + dx;
              const ny = by + dy;
              const nz = bz + dz;
              const k = `${nx},${ny},${nz}`;
              if (!visited.has(k) && engine.world.getBlock(nx, ny, nz) === oldType) {
                visited.add(k);
                queue.push([nx, ny, nz]);
              }
            }
          }
        }
      }
      engine.world.rebuildDirtyChunks();
      pushUndo(changes);
      if (sessionMode === 'multiplayer' && changes.length > 0) {
        networkClientRef.current?.sendBlockBatch(
          changes.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
          'vein'
        );
      }
      soundsRef.current.playDig(def?.soundType || 'stone');
      soundsRef.current.playCritHit();
      engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, '#facc15', 14);
      showToast(`⛏️ Vein Mined ${changes.length}x ${def?.name || 'Blocks'}`);
      if (gameMode !== 'creative' && def) {
        const dropId = def.dropItem || (def.dropsSelf ? def.itemId : undefined);
        updateInventorySync((prev) => {
          let updated = dropId
            ? addItemToInventoryList(prev, dropId, changes.length)
            : prev.map((s) => (s ? { ...s } : null));
          const curSlot = updated[selectedHotbarIndex];
          if (curSlot && curSlot.durability !== undefined) {
            curSlot.durability -= changes.length;
            if (curSlot.durability <= 0) updated[selectedHotbarIndex] = null;
          }
          return updated;
        });
      }
      return;
    }

    // Crop harvesting (authoritative drops in multiplayer, local drops in singleplayer)
    if (isCropBlock(oldType)) {
      soundsRef.current.playDig('grass');
      engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 0.4, hit.z + 0.5, '#65a30d', 8);
      if (sessionMode === 'multiplayer') {
        networkClientRef.current?.sendFarmHarvest(hit.x, hit.y, hit.z);
        return;
      }
      engine.world.setBlock(hit.x, hit.y, hit.z, BlockType.AIR);
      engine.world.rebuildDirtyChunks();
      pushUndo([{ x: hit.x, y: hit.y, z: hit.z, oldType, newType: BlockType.AIR }]);
      if (gameMode !== 'creative') {
        const drops = computeCropDrops(oldType);
        updateInventorySync((prev) => {
          let updated = prev.map((s) => (s ? { ...s } : null));
          for (const d of drops) {
            updated = addItemToInventoryList(updated, d.itemId, d.count);
          }
          return updated;
        });
      }
      return;
    }

    // Standard single block break with drop + undo + decor cascades + falling sand/gravel trigger
    const brokenMeta = engine.world.getDecorMeta(hit.x, hit.y, hit.z);
    const spExtraDrops: { itemId: ItemId; count: number }[] = [];
    const spExtraAirCoords: { x: number; y: number; z: number; oldType: BlockType }[] = [];

    if (sessionMode !== 'multiplayer') {
      if (isDoorBlock(oldType)) {
        const py = brokenMeta?.part === 'upper' ? hit.y - 1 : hit.y + 1;
        if (py > 0 && py < 127 && engine.world.getBlock(hit.x, py, hit.z) === oldType) {
          spExtraAirCoords.push({ x: hit.x, y: py, z: hit.z, oldType });
        }
      } else if (isBedBlock(oldType)) {
        const f = (brokenMeta?.facing ?? 0) as CardinalFacing;
        const d = facingToDelta(f);
        const px = brokenMeta?.part === 'head' ? hit.x - d.dx : hit.x + d.dx;
        const pz = brokenMeta?.part === 'head' ? hit.z - d.dz : hit.z + d.dz;
        if (engine.world.getBlock(px, hit.y, pz) === oldType) {
          spExtraAirCoords.push({ x: px, y: hit.y, z: pz, oldType });
        }
      } else if (oldType === BlockType.ARMOR_STAND) {
        const py = brokenMeta?.part === 'upper' ? hit.y - 1 : hit.y + 1;
        if (py > 0 && py < 127 && engine.world.getBlock(hit.x, py, hit.z) === BlockType.ARMOR_STAND) {
          const otherMeta = engine.world.getDecorMeta(hit.x, py, hit.z);
          if (otherMeta?.armor) {
            for (const ai of otherMeta.armor) {
              if (ai) spExtraDrops.push({ itemId: ai as ItemId, count: 1 });
            }
          }
          spExtraAirCoords.push({ x: hit.x, y: py, z: hit.z, oldType: BlockType.ARMOR_STAND });
        }
        if (brokenMeta?.armor) {
          for (const ai of brokenMeta.armor) {
            if (ai) spExtraDrops.push({ itemId: ai as ItemId, count: 1 });
          }
        }
      } else if (oldType === BlockType.FLOWER_POT && brokenMeta?.pottedItem) {
        spExtraDrops.push({ itemId: brokenMeta.pottedItem as ItemId, count: 1 });
      } else if (oldType === BlockType.ITEM_FRAME && brokenMeta?.itemId) {
        spExtraDrops.push({ itemId: brokenMeta.itemId as ItemId, count: 1 });
      } else if (isCandleBlock(oldType) && (brokenMeta?.candles ?? 1) > 1 && def) {
        spExtraDrops.push({ itemId: def.itemId, count: (brokenMeta!.candles ?? 1) - 1 });
      }

      if (isCabinetBlock(oldType) || oldType === BlockType.CHEST) {
        const ck = `${hit.x},${hit.y},${hit.z}`;
        const slots = chestMap[ck];
        if (slots) {
          for (const sl of slots) {
            if (sl && sl.count > 0) spExtraDrops.push({ itemId: sl.id, count: sl.count });
          }
          setChestMap((prev) => {
            if (!prev[ck]) return prev;
            const nxt = { ...prev };
            delete nxt[ck];
            return nxt;
          });
        }
      }

      // Detach wall-mounted Paintings, Item Frames, or Wall Banners if backing wall broken
      const attachNeighbors: [number, number, number, CardinalFacing][] = [
        [hit.x, hit.y, hit.z + 1, 0],
        [hit.x - 1, hit.y, hit.z, 1],
        [hit.x, hit.y, hit.z - 1, 2],
        [hit.x + 1, hit.y, hit.z, 3],
      ];
      for (const [nx, ny, nz, reqF] of attachNeighbors) {
        const nb = engine.world.getBlock(nx, ny, nz);
        if (nb === BlockType.PAINTING || nb === BlockType.ITEM_FRAME || isBannerBlock(nb)) {
          const nm = engine.world.getDecorMeta(nx, ny, nz);
          if ((nb === BlockType.PAINTING || nb === BlockType.ITEM_FRAME || nm?.wallMounted) && (nm?.facing ?? 0) === reqF) {
            spExtraAirCoords.push({ x: nx, y: ny, z: nz, oldType: nb });
            const nbDef = BLOCK_DEFS[nb];
            if (nbDef) spExtraDrops.push({ itemId: nbDef.itemId, count: 1 });
            if (nb === BlockType.ITEM_FRAME && nm?.itemId) {
              spExtraDrops.push({ itemId: nm.itemId as ItemId, count: 1 });
            }
          }
        }
      }
    }

    engine.world.setBlock(hit.x, hit.y, hit.z, BlockType.AIR);
    for (const ec of spExtraAirCoords) {
      engine.world.setBlock(ec.x, ec.y, ec.z, BlockType.AIR);
    }
    const spCascade =
      sessionMode !== 'multiplayer'
        ? engine.world.onBlocksChangedForFarming([
            { x: hit.x, y: hit.y, z: hit.z, type: BlockType.AIR },
            ...spExtraAirCoords.map((ec) => ({ x: ec.x, y: ec.y, z: ec.z, type: BlockType.AIR })),
          ])
        : { cropPops: [] };
    engine.world.rebuildDirtyChunks();
    pushUndo([{ x: hit.x, y: hit.y, z: hit.z, oldType, newType: BlockType.AIR }]);
    if (sessionMode === 'multiplayer') {
      networkClientRef.current?.sendBlockUpdate(hit.x, hit.y, hit.z, BlockType.AIR, oldType);
    }
    soundsRef.current.playDig(def?.soundType || 'stone');
    engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, '#a8a29e', 6);
    if (engine.waterParticles.isAdjacentToWater(engine.world, hit.x, hit.y, hit.z)) {
      engine.waterParticles.spawnBlockInteraction(engine.world, hit.x, hit.y, hit.z, 'break');
    }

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
      const dropCount = isSlabBlock(oldType) && brokenMeta?.half === 'double' ? 2 : 1;
      const bonusSeeds = oldType === BlockType.GRASS && Math.random() < 0.15;
      updateInventorySync((prev) => {
        let updated = dropId ? addItemToInventoryList(prev, dropId, dropCount) : prev.map((s) => (s ? { ...s } : null));
        if (bonusSeeds) {
          updated = addItemToInventoryList(updated, 'wheat_seeds', 1);
        }
        for (const extra of spExtraDrops) {
          updated = addItemToInventoryList(updated, extra.itemId, extra.count);
        }
        for (const pop of spCascade.cropPops) {
          for (const d of computeCropDrops(pop.cropType)) {
            updated = addItemToInventoryList(updated, d.itemId, d.count);
          }
        }
        const curSlot = updated[selectedHotbarIndex];
        if (curSlot && curSlot.durability !== undefined) {
          curSlot.durability -= 1;
          if (curSlot.durability <= 0) updated[selectedHotbarIndex] = null;
        }
        return updated;
      });
    }
  };

  // Interact / Workstations / Decor / Beds / Chairs / Bow / Pearl / Food / Multi-Brush Place (Right Click)
  const handleInteract = () => {
    const engine = engineRef.current;
    if (!engine) return;

    const sc = scratchRef.current;
    const forwardDir = sc.actionForward.set(0, 0, -1).applyQuaternion(engine.camera.quaternion);
    const held = inventory[selectedHotbarIndex];
    const isSneaking = Boolean(engine.keys['ShiftLeft'] || engine.keys['ShiftRight']);

    const hit = engine.world.raycast(engine.camera.position, forwardDir, buildConfig.reachDistance);

    // Wand Pos2 Selection
    if (buildConfig.wandMode && hit.hit) {
      setBuildConfig((prev) => ({ ...prev, pos2: { x: hit.x, y: hit.y, z: hit.z } }));
      showToast(`Pos2 set at ${hit.x}, ${hit.y}, ${hit.z}`);
      soundsRef.current.playPop();
      return;
    }

    // Workstation, TNT, Storage Furniture, Beds, Chairs & Interactive Decor
    if (hit.hit && !isSneaking) {
      if (hit.block === BlockType.TNT) {
        if (sessionMode === 'multiplayer') {
          networkClientRef.current?.sendTntIgnite(hit.x, hit.y, hit.z);
        } else {
          engine.entities.igniteTNT(engine.world, hit.x, hit.y, hit.z);
          soundsRef.current.playCreeperHiss();
          showToast('TNT Ignited!');
        }
        return;
      }
      if (hit.block === BlockType.CRAFTING_TABLE) {
        document.exitPointerLock?.();
        setActiveModal('crafting_table');
        return;
      }
      if (hit.block === BlockType.FURNACE) {
        if (sessionMode === 'multiplayer') {
          setActiveContainerCoord({ x: hit.x, y: hit.y, z: hit.z });
          setServerFurnaceContainer(null);
          networkClientRef.current?.sendContainerOpen(hit.x, hit.y, hit.z, 'furnace');
        }
        document.exitPointerLock?.();
        setActiveModal('furnace');
        return;
      }
      if (hit.block === BlockType.CHEST || isCabinetBlock(hit.block)) {
        const key = `${hit.x},${hit.y},${hit.z}`;
        const cKind: ContainerKind =
          hit.block === BlockType.CHEST
            ? 'chest'
            : hit.block === BlockType.DECORATIVE_SHELF
            ? 'shelf'
            : 'cabinet';
        const slotCount = cKind === 'shelf' ? 9 : 27;
        setActiveContainerKind(cKind);
        setChestMap((prev) => (prev[key] ? prev : { ...prev, [key]: new Array(slotCount).fill(null) }));
        setActiveChestKey(key);
        if (sessionMode === 'multiplayer') {
          setActiveContainerCoord({ x: hit.x, y: hit.y, z: hit.z });
          networkClientRef.current?.sendContainerOpen(hit.x, hit.y, hit.z, cKind);
        }
        document.exitPointerLock?.();
        setActiveModal('chest');
        return;
      }

      // Chairs & Stools: Sit down
      if (isChairBlock(hit.block)) {
        soundsRef.current.playPop();
        if (sessionMode === 'multiplayer') {
          activeSeatCoordRef.current = { x: hit.x, y: hit.y, z: hit.z };
          networkClientRef.current?.sendSeatSit(hit.x, hit.y, hit.z);
        } else {
          if (spSleepTimerRef.current !== null) {
            window.clearTimeout(spSleepTimerRef.current);
            spSleepTimerRef.current = null;
          }
          setIsSleeping(false);
          activeBedCoordRef.current = null;
          activeSeatCoordRef.current = { x: hit.x, y: hit.y, z: hit.z };
          engine.playerPos.set(hit.x + 0.5, hit.y + 0.52, hit.z + 0.5);
          engine.playerVel.set(0, 0, 0);
          setIsSitting(true);
          showToast('Sitting — Press Space or Shift to stand up');
        }
        return;
      }

      // Beds: Set Respawn Point + Sleep through Night / Thunderstorm
      if (isBedBlock(hit.block)) {
        soundsRef.current.playPop();
        if (sessionMode === 'multiplayer') {
          activeBedCoordRef.current = { x: hit.x, y: hit.y, z: hit.z };
          networkClientRef.current?.sendBedSleep(hit.x, hit.y, hit.z);
          return;
        }
        const meta = engine.world.getDecorMeta(hit.x, hit.y, hit.z);
        const f = (meta?.facing ?? 0) as CardinalFacing;
        const d = facingToDelta(f);
        const isHead = meta?.part === 'head';
        const headX = isHead ? hit.x : hit.x + d.dx;
        const headZ = isHead ? hit.z : hit.z + d.dz;
        const footX = isHead ? hit.x - d.dx : hit.x;
        const footZ = isHead ? hit.z - d.dz : hit.z;
        const nextRp: RespawnPointData = {
          x: hit.x + 0.5,
          y: hit.y + 0.6,
          z: hit.z + 0.5,
          bedX: hit.x,
          bedY: hit.y,
          bedZ: hit.z,
        };
        setRespawnPoint(nextRp);
        const tod = engine.sky.timeOfDay;
        const canSleepNow = tod >= 0.78 || tod <= 0.22 || gameSettings.weather === 'thunder';
        if (!canSleepNow) {
          showToast('Respawn point set! You can only sleep at night or during a thunderstorm.');
          return;
        }
        setIsSitting(false);
        activeSeatCoordRef.current = null;
        activeBedCoordRef.current = { x: hit.x, y: hit.y, z: hit.z };
        engine.playerPos.set((headX + footX) * 0.5 + 0.5, hit.y + 0.56, (headZ + footZ) * 0.5 + 0.5);
        engine.playerVel.set(0, 0, 0);
        setIsSleeping(true);
        if (spSleepTimerRef.current !== null) window.clearTimeout(spSleepTimerRef.current);
        spSleepTimerRef.current = window.setTimeout(() => {
          spSleepTimerRef.current = null;
          if (!engineRef.current) return;
          engineRef.current.sky.setTimeOfDay(0.25);
          setGameSettings((prev) =>
            prev.weather === 'thunder' || prev.weather === 'rain' ? { ...prev, weather: 'clear' } : prev
          );
          setIsSleeping(false);
          activeBedCoordRef.current = null;
          showToast('Good morning! Slept through the night.');
        }, 1600);
        return;
      }

      // Interactive Decor: Doors, Trapdoors, Fence Gates, Bell, Candles, Flower Pot, Item Frame, Armor Stand
      if (
        isDoorBlock(hit.block) ||
        isTrapdoorBlock(hit.block) ||
        isFenceGateBlock(hit.block) ||
        hit.block === BlockType.BELL ||
        isCandleBlock(hit.block) ||
        hit.block === BlockType.FLOWER_POT ||
        hit.block === BlockType.ITEM_FRAME ||
        hit.block === BlockType.ARMOR_STAND
      ) {
        engine.hand.swing();
        const curMeta: DecorStateData = engine.world.getDecorMeta(hit.x, hit.y, hit.z) ?? {};
        if (sessionMode === 'multiplayer') {
          if (isDoorBlock(hit.block)) {
            soundsRef.current.playDoor(!curMeta.open, hit.block === BlockType.IRON_DOOR);
          } else if (isTrapdoorBlock(hit.block)) {
            soundsRef.current.playTrapdoor(!curMeta.open, hit.block === BlockType.IRON_TRAPDOOR);
          } else if (isFenceGateBlock(hit.block)) {
            soundsRef.current.playFenceGate(!curMeta.open);
          } else if (hit.block !== BlockType.BELL) {
            soundsRef.current.playPop();
          }
          if (
            localInvDirtyRef.current ||
            JSON.stringify(stateRefs.current.inventory) !== lastSentInvJsonRef.current
          ) {
            flushPlayerStateImmediate();
          }
          networkClientRef.current?.sendDecorInteract(
            hit.x,
            hit.y,
            hit.z,
            selectedHotbarIndex,
            localInvSeqRef.current
          );
          return;
        }

        // Singleplayer interactive decor
        if (isDoorBlock(hit.block)) {
          const nextOpen = !curMeta.open;
          const lowerY = curMeta.part === 'upper' ? hit.y - 1 : hit.y;
          const upperY = lowerY + 1;
          const toggleSingleDoor = (dx: number, dz: number, req?: { facing: CardinalFacing; hinge: 'left' | 'right' }) => {
            if (engine.world.getBlock(dx, lowerY, dz) !== hit.block) return;
            const lm: DecorStateData = engine.world.getDecorMeta(dx, lowerY, dz) ?? {};
            const df = (lm.facing ?? 0) as CardinalFacing;
            const dh = lm.hinge === 'right' ? 'right' : 'left';
            if (req && (df !== req.facing || dh !== req.hinge)) return;
            engine.world.setDecorMeta(dx, lowerY, dz, { ...lm, facing: df, hinge: dh, part: 'lower', open: nextOpen }, true);
            if (upperY < 127 && engine.world.getBlock(dx, upperY, dz) === hit.block) {
              const um: DecorStateData = engine.world.getDecorMeta(dx, upperY, dz) ?? {};
              engine.world.setDecorMeta(dx, upperY, dz, { ...um, facing: df, hinge: dh, part: 'upper', open: nextOpen }, true);
            }
          };
          toggleSingleDoor(hit.x, hit.z);
          const df = (curMeta.facing ?? 0) as CardinalFacing;
          const dh = curMeta.hinge === 'right' ? 'right' : 'left';
          const leftDir = getLeftNeighborDelta(df);
          if (dh === 'right') {
            toggleSingleDoor(hit.x + leftDir.dx, hit.z + leftDir.dz, { facing: df, hinge: 'left' });
          } else {
            toggleSingleDoor(hit.x - leftDir.dx, hit.z - leftDir.dz, { facing: df, hinge: 'right' });
          }
          soundsRef.current.playDoor(nextOpen, hit.block === BlockType.IRON_DOOR);
          return;
        }

        if (isTrapdoorBlock(hit.block)) {
          const nextOpen = !curMeta.open;
          engine.world.setDecorMeta(hit.x, hit.y, hit.z, { ...curMeta, open: nextOpen }, true);
          soundsRef.current.playTrapdoor(nextOpen, hit.block === BlockType.IRON_TRAPDOOR);
          return;
        }

        if (isFenceGateBlock(hit.block)) {
          const nextOpen = !curMeta.open;
          engine.world.setDecorMeta(hit.x, hit.y, hit.z, { ...curMeta, open: nextOpen }, true);
          soundsRef.current.playFenceGate(nextOpen);
          return;
        }

        if (hit.block === BlockType.BELL) {
          engine.world.decorRenderer.triggerBellRing(hit.x, hit.y, hit.z);
          soundsRef.current.playBell();
          return;
        }

        if (isCandleBlock(hit.block)) {
          const matchingBlock = held ? ITEM_TO_BLOCK[held.id] : undefined;
          if (matchingBlock === hit.block && (curMeta.candles ?? 1) < 4) {
            engine.world.setDecorMeta(
              hit.x,
              hit.y,
              hit.z,
              { ...curMeta, candles: (curMeta.candles ?? 1) + 1, lit: curMeta.lit !== false },
              true
            );
            if (gameMode !== 'creative') {
              updateInventorySync((prev) => {
                const next = [...prev];
                const slot = next[selectedHotbarIndex];
                if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
                return next;
              });
            }
          } else {
            engine.world.setDecorMeta(
              hit.x,
              hit.y,
              hit.z,
              { ...curMeta, candles: curMeta.candles ?? 1, lit: !(curMeta.lit !== false) },
              true
            );
          }
          soundsRef.current.playPop();
          return;
        }

        if (hit.block === BlockType.FLOWER_POT) {
          if (curMeta.pottedItem) {
            const popped = curMeta.pottedItem as ItemId;
            engine.world.setDecorMeta(hit.x, hit.y, hit.z, { ...curMeta, pottedItem: null }, true);
            if (gameMode !== 'creative') {
              updateInventorySync((prev) => addItemToInventoryList(prev, popped, 1));
            }
            soundsRef.current.playPop();
            return;
          }
          if (held && isPottableFlowerItem(held.id)) {
            engine.world.setDecorMeta(hit.x, hit.y, hit.z, { ...curMeta, pottedItem: held.id }, true);
            if (gameMode !== 'creative') {
              updateInventorySync((prev) => {
                const next = [...prev];
                const slot = next[selectedHotbarIndex];
                if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
                return next;
              });
            }
            soundsRef.current.playBlockPlace('grass');
          }
          return;
        }

        if (hit.block === BlockType.ITEM_FRAME) {
          if (curMeta.itemId) {
            const nextRot = ((curMeta.rotation ?? 0) + 1) % 8;
            engine.world.setDecorMeta(hit.x, hit.y, hit.z, { ...curMeta, rotation: nextRot }, true);
            soundsRef.current.playPop();
            return;
          }
          if (held) {
            engine.world.setDecorMeta(hit.x, hit.y, hit.z, { ...curMeta, itemId: held.id, rotation: 0 }, true);
            if (gameMode !== 'creative') {
              updateInventorySync((prev) => {
                const next = [...prev];
                const slot = next[selectedHotbarIndex];
                if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
                return next;
              });
            }
            soundsRef.current.playPop();
          }
          return;
        }

        if (hit.block === BlockType.ARMOR_STAND) {
          const anchorY = curMeta.part === 'upper' ? hit.y - 1 : hit.y;
          if (engine.world.getBlock(hit.x, anchorY, hit.z) !== BlockType.ARMOR_STAND) return;
          const anchorMeta: DecorStateData = engine.world.getDecorMeta(hit.x, anchorY, hit.z) ?? {
            part: 'lower',
            facing: curMeta.facing ?? 0,
          };
          const armorArr: (string | null)[] = Array.isArray(anchorMeta.armor)
            ? [...anchorMeta.armor.slice(0, 4)]
            : [null, null, null, null];
          while (armorArr.length < 4) armorArr.push(null);

          const equipIdx = held ? getArmorStandSlot(held.id) : -1;
          if (held && equipIdx >= 0) {
            const prevEquipped = armorArr[equipIdx];
            armorArr[equipIdx] = held.id;
            engine.world.setDecorMeta(hit.x, anchorY, hit.z, { ...anchorMeta, part: 'lower', armor: armorArr }, true);
            if (gameMode !== 'creative') {
              updateInventorySync((prev) => {
                let next = [...prev];
                const slot = next[selectedHotbarIndex];
                if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
                if (prevEquipped) next = addItemToInventoryList(next, prevEquipped as ItemId, 1);
                return next;
              });
            }
            soundsRef.current.playPop();
            return;
          }
          const popIdx = armorArr.findIndex((a) => Boolean(a));
          if (popIdx >= 0) {
            const popped = armorArr[popIdx]!;
            armorArr[popIdx] = null;
            engine.world.setDecorMeta(hit.x, anchorY, hit.z, { ...anchorMeta, part: 'lower', armor: armorArr }, true);
            if (gameMode !== 'creative') {
              updateInventorySync((prev) => addItemToInventoryList(prev, popped as ItemId, 1));
            }
            soundsRef.current.playPop();
          }
          return;
        }
      }
    }

    // Storm Trident: Summon real 3D Sky Lightning Bolt at aimed point
    if (held && held.id === 'lightning_trident') {
      const farHit = engine.world.raycast(engine.camera.position, forwardDir, 42);
      const tx = farHit.hit ? farHit.x + 0.5 : engine.camera.position.x + forwardDir.x * 16;
      const tz = farHit.hit ? farHit.z + 0.5 : engine.camera.position.z + forwardDir.z * 16;
      const ty = farHit.hit
        ? farHit.y + 1
        : engine.world.findHighestSolidY(Math.floor(tx), Math.floor(tz)) + 1;
      engine.hand.swing();
      if (sessionMode === 'multiplayer') {
        networkClientRef.current?.sendTridentStrike(tx, ty, tz, selectedHotbarIndex);
      } else {
        engine.entities.spawnLightningBolt(engine.world, tx, ty, tz, engine.playerPos, (dmg, kb) =>
          applyDamageRef.current(dmg, kb)
        );
        soundsRef.current.playLightningStrike();
        sc.lightningFlashTimer = 0.25;
        sc.cameraShake = Math.max(sc.cameraShake, 0.42);
      }
      unlockAdvancement('storm_bringer');
      return;
    }

    // Hellfire Staff: Shoot explosive blazing fireball
    if (held && held.id === 'fire_staff') {
      engine.hand.swing();
      soundsRef.current.playFireballCast();
      const shootOrigin = sc.actionOrigin.copy(engine.camera.position).addScaledVector(forwardDir, 0.7);
      if (sessionMode === 'multiplayer') {
        networkClientRef.current?.sendProjectileFire(
          'player_fireball',
          shootOrigin.x,
          shootOrigin.y,
          shootOrigin.z,
          forwardDir.x,
          forwardDir.y,
          forwardDir.z,
          selectedHotbarIndex
        );
      } else {
        engine.entities.spawnFireball('player_fireball', shootOrigin, forwardDir, true);
      }
      return;
    }

    // Kinetic Grappling Hook: Pull player smoothly up to 38m with zero fall damage grace
    if (held && held.id === 'grappling_hook') {
      const gHit = engine.world.raycast(engine.camera.position, forwardDir, 38);
      if (gHit.hit) {
        engine.hand.swing();
        const startPt = sc.actionOrigin.copy(engine.camera.position).addScaledVector(forwardDir, 0.5);
        const tx = gHit.x + 0.5;
        const ty = gHit.y + 0.8;
        const tz = gHit.z + 0.5;
        const targetPt = new THREE.Vector3(tx, ty, tz);
        engine.entities.spawnGrappleBeam(startPt, targetPt);
        const pullDir = targetPt.sub(engine.playerPos).normalize();
        engine.playerVel.set(pullDir.x * 23, Math.max(8.5, pullDir.y * 22 + 5.5), pullDir.z * 23);
        sc.grappleGraceTimer = 3.2;
        soundsRef.current.playGrapple();
        if (sessionMode === 'multiplayer') {
          networkClientRef.current?.sendAbilityUse('grapple', { tx, ty, tz, slotIndex: selectedHotbarIndex });
        }
        return;
      }
    }

    // Nether Star: Activate 15s Nether Overdrive Aura
    if (held && held.id === 'nether_star') {
      if (sessionMode === 'multiplayer') {
        // Wait for authoritative server confirmation via player_fx('overdrive') before applying timer/heal/FX
        networkClientRef.current?.sendAbilityUse('overdrive', { slotIndex: selectedHotbarIndex });
        return;
      }
      soundsRef.current.playTotemSave();
      sc.overdriveTimer = 15.0;
      setOverdriveActive(true);
      setPlayerStats((prev) => ({
        ...prev,
        health: Math.min(prev.maxHealth, prev.health + 10),
        hunger: prev.maxHunger,
      }));
      engine.entities.spawnParticleBurst(engine.playerPos.x, engine.playerPos.y + 1.1, engine.playerPos.z, '#facc15', 22);
      showToast('✦ NETHER OVERDRIVE ACTIVATED (15s Speed + Regen)');
      if (gameMode !== 'creative') {
        updateInventorySync((prev) => {
          const next = [...prev];
          const slot = next[selectedHotbarIndex];
          if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
          return next;
        });
      }
      return;
    }

    // Bow & Arrow
    if (held && held.id === 'bow') {
      const arrowSlotIdx = inventory.findIndex((s) => s && s.id === 'arrow' && s.count > 0);
      if (gameMode === 'creative' || arrowSlotIdx !== -1) {
        soundsRef.current.playArrowShoot();
        const shootOrigin = sc.actionOrigin.copy(engine.camera.position).addScaledVector(forwardDir, 0.5);
        if (sessionMode === 'multiplayer') {
          networkClientRef.current?.sendProjectileFire(
            'arrow',
            shootOrigin.x,
            shootOrigin.y,
            shootOrigin.z,
            forwardDir.x,
            forwardDir.y,
            forwardDir.z,
            selectedHotbarIndex
          );
        } else {
          engine.entities.spawnPlayerArrow(shootOrigin, forwardDir);
        }
        if (sessionMode !== 'multiplayer' && gameMode !== 'creative' && arrowSlotIdx !== -1) {
          updateInventorySync((prev) => {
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
      const throwOrigin = sc.actionOrigin.copy(engine.camera.position).addScaledVector(forwardDir, 0.5);
      if (sessionMode === 'multiplayer') {
        networkClientRef.current?.sendProjectileFire(
          'ender_pearl',
          throwOrigin.x,
          throwOrigin.y,
          throwOrigin.z,
          forwardDir.x,
          forwardDir.y,
          forwardDir.z,
          selectedHotbarIndex
        );
      } else {
        engine.entities.throwEnderPearl(throwOrigin, forwardDir, (landPos) => {
          engine.playerPos.copy(landPos);
          engine.playerVel.set(0, 0, 0);
          if (gameMode === 'survival' || gameMode === 'hardcore') applyPlayerDamage(4);
        });
      }
      if (sessionMode !== 'multiplayer' && gameMode !== 'creative') {
        updateInventorySync((prev) => {
          const next = [...prev];
          const slot = next[selectedHotbarIndex];
          if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
          return next;
        });
      }
      return;
    }

    // Hoe Tilling: Grass or Dirt with Air above -> Farmland
    if (held && isHoeItem(held.id) && hit.hit) {
      if ((hit.block === BlockType.GRASS || hit.block === BlockType.DIRT) && hit.y > 0 && hit.y < 126) {
        const above = engine.world.getBlock(hit.x, hit.y + 1, hit.z);
        if (above === BlockType.AIR) {
          engine.hand.swing();
          soundsRef.current.playDig('grass');
          engine.entities.spawnParticleBurst(hit.x + 0.5, hit.y + 1.0, hit.z + 0.5, '#78350f', 7);
          if (sessionMode === 'multiplayer') {
            if (
              localInvDirtyRef.current ||
              JSON.stringify(stateRefs.current.inventory) !== lastSentInvJsonRef.current
            ) {
              flushPlayerStateImmediate();
            }
            networkClientRef.current?.sendFarmTill(
              hit.x,
              hit.y,
              hit.z,
              selectedHotbarIndex,
              localInvSeqRef.current
            );
            return;
          }
          const hydrated = engine.world.isFarmlandHydrated(hit.x, hit.y, hit.z, gameSettings.weather);
          const farmType = hydrated ? BlockType.FARMLAND_WET : BlockType.FARMLAND;
          engine.world.setBlock(hit.x, hit.y, hit.z, farmType);
          engine.world.rebuildDirtyChunks(4, 5.0);
          pushUndo([{ x: hit.x, y: hit.y, z: hit.z, oldType: hit.block, newType: farmType }]);
          if (gameMode !== 'creative') {
            updateInventorySync((prev) => {
              const next = cloneInventoryStacks(prev);
              const cur = next[selectedHotbarIndex];
              if (cur && cur.id === held.id) {
                const maxDur = cur.maxDurability ?? ITEM_MAX_DURABILITY[held.id] ?? 60;
                const nextDur = (cur.durability ?? maxDur) - 1;
                if (nextDur <= 0) next[selectedHotbarIndex] = null;
                else cur.durability = nextDur;
              }
              return next;
            });
          }
          return;
        }
      }
    }

    // Crop Planting: Wheat Seeds, Carrot, Potato onto Farmland (checked before eating so aiming at farmland plants!)
    const cropToPlant = held ? SEED_TO_CROP[held.id] : undefined;
    if (held && cropToPlant !== undefined && hit.hit) {
      const targetingTopOfFarmland = isFarmlandBlock(hit.block) && hit.normal[1] === 1;
      const plantX = targetingTopOfFarmland ? hit.x : hit.x + hit.normal[0];
      const plantY = targetingTopOfFarmland ? hit.y + 1 : hit.y + hit.normal[1];
      const plantZ = targetingTopOfFarmland ? hit.z : hit.z + hit.normal[2];
      if (plantY > 1 && plantY < 127) {
        const atPos = engine.world.getBlock(plantX, plantY, plantZ);
        const belowPos = engine.world.getBlock(plantX, plantY - 1, plantZ);
        if (atPos === BlockType.AIR && isFarmlandBlock(belowPos)) {
          engine.hand.swing();
          soundsRef.current.playBlockPlace('grass');
          engine.entities.spawnParticleBurst(plantX + 0.5, plantY + 0.25, plantZ + 0.5, '#84cc16', 6);
          if (sessionMode === 'multiplayer') {
            if (
              localInvDirtyRef.current ||
              JSON.stringify(stateRefs.current.inventory) !== lastSentInvJsonRef.current
            ) {
              flushPlayerStateImmediate();
            }
            networkClientRef.current?.sendFarmPlant(
              plantX,
              plantY,
              plantZ,
              selectedHotbarIndex,
              held.id,
              localInvSeqRef.current
            );
            return;
          }
          engine.world.setBlock(plantX, plantY, plantZ, cropToPlant);
          engine.world.rebuildDirtyChunks(4, 5.0);
          pushUndo([{ x: plantX, y: plantY, z: plantZ, oldType: BlockType.AIR, newType: cropToPlant }]);
          if (gameMode !== 'creative') {
            updateInventorySync((prev) => {
              const next = [...prev];
              const slot = next[selectedHotbarIndex];
              if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
              return next;
            });
          }
          return;
        }
      }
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
      if (sessionMode === 'multiplayer') {
        networkClientRef.current?.sendAbilityUse('eat', { itemId: held.id, slotIndex: selectedHotbarIndex });
        if (held.id === 'golden_apple') {
          networkClientRef.current?.sendPveHealth('heal', 16, 'golden_apple');
        }
      }
      if (gameMode !== 'creative') {
        updateInventorySync((prev) => {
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
        if (sessionMode === 'multiplayer') {
          networkClientRef.current?.sendBlockUpdate(liqHit.x, liqHit.y, liqHit.z, BlockType.AIR, liqHit.block);
        }
        engine.hand.swing();
        soundsRef.current.playBucketFill(isLava);
        if (!isLava) {
          engine.waterParticles.spawnBlockInteraction(engine.world, liqHit.x, liqHit.y, liqHit.z, 'scoop');
        }
        const filledId: ItemId = isLava ? 'lava_bucket' : 'water_bucket';
        updateInventorySync((prev) => {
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
        engine.world.setBlock(
          placeX,
          placeY,
          placeZ,
          liquidBlock,
          !isLava ? { waterKind: 'bucket' } : undefined
        );
        engine.world.rebuildDirtyChunks(2);
        pushUndo([{ x: placeX, y: placeY, z: placeZ, oldType: existing, newType: liquidBlock }]);
        if (sessionMode === 'multiplayer') {
          networkClientRef.current?.sendBlockUpdate(
            placeX,
            placeY,
            placeZ,
            liquidBlock,
            existing,
            !isLava ? { waterSource: 'bucket', slotIndex: selectedHotbarIndex } : undefined
          );
        }
        engine.hand.swing();
        soundsRef.current.playBucketEmpty(isLava);
        if (!isLava) {
          engine.waterParticles.spawnBlockInteraction(engine.world, placeX, placeY, placeZ, 'pour');
        }
        // In multiplayer non-creative water_bucket pour, server authoritatively validates and swaps to empty bucket.
        if (gameMode !== 'creative' && !(sessionMode === 'multiplayer' && !isLava)) {
          updateInventorySync((prev) => {
            const next = [...prev];
            next[selectedHotbarIndex] = { id: 'bucket', count: 1 };
            return next;
          });
        }
        return;
      }
    }

    // Block / Decor / Shaped / Multi-Brush Placement
    if (hit.hit && held) {
      const blockType = ITEM_TO_BLOCK[held.id];
      if (!blockType) return;

      if (sessionMode === 'multiplayer' && playerRole !== 'admin' && (buildConfig.brushMode !== 'single' || buildConfig.symmetry !== 'none')) {
        showToast('WorldEdit brushes & symmetry are Admin-only in Global World');
        return;
      }

      // Double-slab stacking on clicked matching half-slab
      if (buildConfig.brushMode === 'single' && buildConfig.symmetry === 'none' && isSlabBlock(blockType) && hit.block === blockType) {
        const hitMeta = engine.world.getDecorMeta(hit.x, hit.y, hit.z);
        if (hitMeta?.half !== 'double') {
          engine.hand.swing();
          soundsRef.current.playDecorPlace();
          if (sessionMode === 'multiplayer') {
            if (
              localInvDirtyRef.current ||
              JSON.stringify(stateRefs.current.inventory) !== lastSentInvJsonRef.current
            ) {
              flushPlayerStateImmediate();
            }
            networkClientRef.current?.sendDecorPlace({
              x: hit.x,
              y: hit.y,
              z: hit.z,
              type: blockType,
              half: 'double',
              slotIndex: selectedHotbarIndex,
              clientInvSeq: localInvSeqRef.current,
            });
            return;
          }
          engine.world.setDecorMeta(hit.x, hit.y, hit.z, { half: 'double' }, true);
          engine.world.rebuildDirtyChunks(4, 5.0);
          if (gameMode !== 'creative') {
            updateInventorySync((prev) => {
              const next = [...prev];
              const slot = next[selectedHotbarIndex];
              if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
              return next;
            });
          }
          return;
        }
      }

      const placeX = hit.x + hit.normal[0];
      const placeY = hit.y + hit.normal[1];
      const placeZ = hit.z + hit.normal[2];

      if (buildConfig.brushMode === 'single' && !buildConfig.replaceMode) {
        const px = engine.playerPos.x;
        const py = engine.playerPos.y;
        const pz = engine.playerPos.z;
        const intersectsPlayer =
          BLOCK_DEFS[blockType]?.isSolid &&
          placeX + 1 > px - 0.3 &&
          placeX < px + 0.3 &&
          placeZ + 1 > pz - 0.3 &&
          placeZ < pz + 0.3 &&
          placeY + 1 > py &&
          placeY < py + 1.8;
        if (intersectsPlayer) return;
      }

      // Oriented Decor & Shaped Block placement
      if (
        buildConfig.brushMode === 'single' &&
        buildConfig.symmetry === 'none' &&
        (isCustomDecorRendered(blockType) || isChunkShapedBlock(blockType))
      ) {
        if (placeY <= 0 || placeY >= 127) return;
        const playerFacing = yawToCardinalFacing(engine.cameraYaw);
        const isWallMountBlock = blockType === BlockType.PAINTING || blockType === BlockType.ITEM_FRAME;
        const isWallBanner =
          isBannerBlock(blockType) && hit.normal[1] === 0 && (hit.normal[0] !== 0 || hit.normal[2] !== 0);
        const facing =
          isWallMountBlock || isWallBanner
            ? wallNormalToFacing(hit.normal, engine.cameraYaw)
            : playerFacing;
        const isTopHalf = hit.normal[1] === -1 || (hit.normal[1] !== 1 && hit.point[1] - hit.y >= 0.5);
        const half: 'bottom' | 'top' = isTopHalf ? 'top' : 'bottom';
        const aboveBlock = placeY + 1 < 128 ? engine.world.getBlock(placeX, placeY + 1, placeZ) : BlockType.AIR;
        const belowBlock = placeY > 0 ? engine.world.getBlock(placeX, placeY - 1, placeZ) : BlockType.STONE;
        const canHang = Boolean(BLOCK_DEFS[aboveBlock]?.isSolid) || aboveBlock === BlockType.CHAIN;
        const hanging =
          isLanternBlock(blockType) &&
          canHang &&
          (hit.normal[1] === -1 || !BLOCK_DEFS[belowBlock]?.isSolid);

        if (sessionMode === 'multiplayer') {
          if (
            localInvDirtyRef.current ||
            JSON.stringify(stateRefs.current.inventory) !== lastSentInvJsonRef.current
          ) {
            flushPlayerStateImmediate();
          }
          networkClientRef.current?.sendDecorPlace({
            x: placeX,
            y: placeY,
            z: placeZ,
            type: blockType,
            facing,
            half,
            hanging,
            wallMounted: isWallMountBlock || isWallBanner,
            slotIndex: selectedHotbarIndex,
            clientInvSeq: localInvSeqRef.current,
          });
          engine.hand.swing();
          soundsRef.current.playDecorPlace();
          return;
        }

        // Singleplayer oriented decor placement
        const curAt = engine.world.getBlock(placeX, placeY, placeZ);
        if (curAt !== BlockType.AIR && curAt !== BlockType.WATER) return;
        const dVec = facingToDelta(facing);
        const toPlace: { x: number; y: number; z: number; type: BlockType; meta: DecorStateData }[] = [];

        if (isDoorBlock(blockType)) {
          if (placeY + 1 >= 128 || engine.world.getBlock(placeX, placeY + 1, placeZ) !== BlockType.AIR) return;
          const lDir = getLeftNeighborDelta(facing);
          const lb = engine.world.getBlock(placeX + lDir.dx, placeY, placeZ + lDir.dz);
          const lm = engine.world.getDecorMeta(placeX + lDir.dx, placeY, placeZ + lDir.dz);
          const rb = engine.world.getBlock(placeX - lDir.dx, placeY, placeZ - lDir.dz);
          const rm = engine.world.getDecorMeta(placeX - lDir.dx, placeY, placeZ - lDir.dz);
          let hinge: 'left' | 'right' = 'left';
          if (lb === blockType && lm?.facing === facing && lm?.hinge !== 'right') hinge = 'right';
          else if (rb === blockType && rm?.facing === facing && rm?.hinge === 'right') hinge = 'left';
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, open: false, part: 'lower', hinge } });
          toPlace.push({ x: placeX, y: placeY + 1, z: placeZ, type: blockType, meta: { facing, open: false, part: 'upper', hinge } });
        } else if (isBedBlock(blockType)) {
          const hx = placeX + dVec.dx;
          const hz = placeZ + dVec.dz;
          const hCur = engine.world.getBlock(hx, placeY, hz);
          if (hCur !== BlockType.AIR && hCur !== BlockType.WATER) {
            showToast('Not enough space for bed (requires 2 blocks)');
            return;
          }
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, part: 'foot' } });
          toPlace.push({ x: hx, y: placeY, z: hz, type: blockType, meta: { facing, part: 'head' } });
        } else if (blockType === BlockType.ARMOR_STAND) {
          if (placeY + 1 >= 128 || engine.world.getBlock(placeX, placeY + 1, placeZ) !== BlockType.AIR) {
            showToast('Armor stand requires 2 blocks of vertical space');
            return;
          }
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, part: 'lower', armor: [null, null, null, null] } });
          toPlace.push({ x: placeX, y: placeY + 1, z: placeZ, type: blockType, meta: { facing, part: 'upper' } });
        } else if (blockType === BlockType.PAINTING) {
          const wb = engine.world.getBlock(placeX + dVec.dx, placeY, placeZ + dVec.dz);
          if (!BLOCK_DEFS[wb]?.isSolid) {
            showToast('Paintings must be placed on a solid wall');
            return;
          }
          const artSpecs = [
            { artId: 0, w: 1, h: 1 },
            { artId: 1, w: 1, h: 1 },
            { artId: 2, w: 2, h: 1 },
            { artId: 3, w: 2, h: 1 },
            { artId: 4, w: 2, h: 2 },
            { artId: 5, w: 2, h: 2 },
            { artId: 6, w: 4, h: 2 },
            { artId: 7, w: 2, h: 2 },
          ];
          const chosen = artSpecs[Math.floor(Math.random() * artSpecs.length)];
          toPlace.push({
            x: placeX,
            y: placeY,
            z: placeZ,
            type: blockType,
            meta: { facing, wallMounted: true, artId: chosen.artId, artW: chosen.w, artH: chosen.h },
          });
        } else if (blockType === BlockType.ITEM_FRAME) {
          const wb = engine.world.getBlock(placeX + dVec.dx, placeY, placeZ + dVec.dz);
          if (!BLOCK_DEFS[wb]?.isSolid) {
            showToast('Item Frames must be placed against a solid wall');
            return;
          }
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, wallMounted: true, itemId: null, rotation: 0 } });
        } else if (isBannerBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, wallMounted: isWallBanner } });
        } else if (isTrapdoorBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, half, open: false } });
        } else if (isFenceGateBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, open: false } });
        } else if (isSlabBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { half } });
        } else if (isStairBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing, half } });
        } else if (isLanternBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { hanging } });
        } else if (isCandleBlock(blockType)) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { candles: 1, lit: true } });
        } else if (blockType === BlockType.FLOWER_POT) {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { pottedItem: null } });
        } else {
          toPlace.push({ x: placeX, y: placeY, z: placeZ, type: blockType, meta: { facing } });
        }

        const spChanges: BlockChange[] = [];
        for (const p of toPlace) {
          const prevT = engine.world.getBlock(p.x, p.y, p.z);
          engine.world.setBlock(p.x, p.y, p.z, p.type);
          engine.world.setDecorMeta(p.x, p.y, p.z, p.meta, true);
          spChanges.push({ x: p.x, y: p.y, z: p.z, oldType: prevT, newType: p.type });
        }
        engine.world.rebuildDirtyChunks(4, 5.0);
        pushUndo(spChanges);
        engine.hand.swing();
        soundsRef.current.playDecorPlace();
        if (gameMode !== 'creative') {
          updateInventorySync((prev) => {
            const next = [...prev];
            const slot = next[selectedHotbarIndex];
            if (slot) next[selectedHotbarIndex] = slot.count > 1 ? { ...slot, count: slot.count - 1 } : null;
            return next;
          });
        }
        return;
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
        false,
        gameMode === 'creative'
      );
      if (changes.length > 0) {
        if (sessionMode !== 'multiplayer') {
          engine.world.onBlocksChangedForFarming(
            changes.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType }))
          );
          engine.world.rebuildDirtyChunks(4, 5.0);
        }
        pushUndo(changes);
        if (sessionMode === 'multiplayer') {
          if (changes.length === 1 && buildConfig.brushMode === 'single' && buildConfig.symmetry === 'none') {
            networkClientRef.current?.sendBlockUpdate(
              changes[0].x,
              changes[0].y,
              changes[0].z,
              changes[0].newType,
              changes[0].oldType
            );
          } else {
            networkClientRef.current?.sendBlockBatch(
              changes.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
              playerRole === 'admin' ? 'worldedit' : 'build'
            );
          }
        }
        engine.hand.swing();
        const placedDef = BLOCK_DEFS[blockType];
        soundsRef.current.playBlockPlace(placedDef?.soundType || 'wood');
        if (engine.waterParticles.isAdjacentToWater(engine.world, placeX, placeY, placeZ)) {
          engine.waterParticles.spawnBlockInteraction(engine.world, placeX, placeY, placeZ, 'place');
        }
        if (blockType === BlockType.SAND || blockType === BlockType.GRAVEL) {
          engine.entities.spawnFallingBlock(engine.world, placeX, placeY, placeZ, blockType);
        }
        if (blockType === BlockType.CRAFTING_TABLE) unlockAdvancement('benchmarking');

        if (gameMode !== 'creative') {
          updateInventorySync((prev) => {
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

    if (isChatOpen) {
      setIsChatOpen(false);
      if (!touchControlsEnabled) tryLockPointer();
      return;
    }

    if (!touchControlsEnabled && document.pointerLockElement !== mountRef.current?.querySelector('canvas')) {
      tryLockPointer();
      return;
    }

    if (e.button === 0) handleMine();
    else if (e.button === 1) {
      e.preventDefault();
      handlePickBlock();
    } else if (e.button === 2) {
      if (inventory[selectedHotbarIndex]?.id === 'shield') {
        isBlockingMouseRef.current = true;
      }
      handleInteract();
    }
  };

  // Multi-touch screen swipe for smooth camera look on phones/tablets
  const handleTouchStart = (e: React.TouchEvent) => {
    if (gameState !== 'playing' || activeModal !== 'none' || isChatOpen || isPlayersOpen || isSleeping) return;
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

  // Client-only Smart Graphics Manager handlers (persisted locally, never sent over multiplayer)
  const applyGraphicsPrefsUpdate = useCallback(
    (nextPrefs: SavedGraphicsPreferences, syncPresetDefaults: boolean = false) => {
      saveGraphicsPreferences(nextPrefs);
      graphicsPrefsRef.current = nextPrefs;
      setGraphicsPrefs(nextPrefs);
      const nextCfg = resolveGraphicsConfig(nextPrefs.selectedPreset, nextPrefs.overrides, deviceCapsRef.current);
      setGameSettings((prev) => ({
        ...prev,
        graphicsPreset: nextCfg.preset,
        renderDistance: nextCfg.renderDistance,
        ...(syncPresetDefaults ? { windSway: nextCfg.windSwayDefault } : {}),
      }));
    },
    []
  );

  const handleSelectGraphicsPreset = useCallback(
    (preset: GraphicsPresetId) => {
      const normalized = normalizePresetId(preset, 'medium');
      const nextPrefs: SavedGraphicsPreferences = {
        version: 1,
        selectedPreset: normalized,
        overrides: {},
        hasConfirmedPreJoin: graphicsPrefsRef.current.hasConfirmedPreJoin,
      };
      applyGraphicsPrefsUpdate(nextPrefs, true);
    },
    [applyGraphicsPrefsUpdate]
  );

  const handleUpdateGraphicsOverrides = useCallback(
    (patch: Partial<GraphicsAdvancedOverrides>) => {
      const cur = graphicsPrefsRef.current;
      const nextPrefs: SavedGraphicsPreferences = {
        ...cur,
        overrides: { ...cur.overrides, ...patch },
      };
      applyGraphicsPrefsUpdate(nextPrefs, false);
    },
    [applyGraphicsPrefsUpdate]
  );

  const handleResetGraphicsToRecommended = useCallback(() => {
    const nextPrefs = createRecommendedPreferences(
      deviceCapsRef.current,
      graphicsPrefsRef.current.hasConfirmedPreJoin
    );
    applyGraphicsPrefsUpdate(nextPrefs, true);
  }, [applyGraphicsPrefsUpdate]);

  // Execute joining the single shared Global Public World (Colyseus)
  const executeJoinGlobalWorld = async (nickname: string, adminPasscode?: string) => {
    const engine = engineRef.current;
    if (!engine || isConnectingMp) return;

    setIsConnectingMp(true);
    setMpError(null);
    mpStateReadyRef.current = false;
    setChatMessages([]);
    setOnlinePlayers([]);
    setKillFeed([]);
    setPvpDeathInfo(null);
    setIsRespawningMp(false);
    setIsChatOpen(false);
    setIsPlayersOpen(false);
    setUnreadChatCount(0);

    try {
      await networkClientRef.current?.disconnect();
      clearRemotePlayers();
      localAppearanceSeqRef.current = -1;
      engine.vehicles.clearAll();
      engine.entities.clearAll();
      engine.entities.isMultiplayer = true;

      const handleRemoteVehicleSync = (veh: RemoteVehicleState) => {
        const eng = engineRef.current;
        if (!eng) return;
        const wasMountedId = eng.vehicles.mountedVehicle?.id || null;
        const localSid = networkClientRef.current?.getSessionId() || '';
        eng.vehicles.upsertRemoteVehicle(veh, localSid);
        const nowMounted = eng.vehicles.mountedVehicle;
        const nowMountedId = nowMounted?.id || null;
        if (nowMountedId !== wasMountedId) {
          setMountedVehicleType(nowMounted ? nowMounted.type : null);
          if (nowMounted) {
            showToast(`Mounted ${nowMounted.type} — WASD to drive, [E] to exit`);
          } else if (wasMountedId) {
            showToast('Dismounted vehicle');
          }
        }
      };

      const client = new MultiplayerClient({
        onStatusChange: (status, errMsg) => {
          setNetworkStatus(status);
          if (status === 'reconnecting') {
            showToast(errMsg || 'Reconnecting to Global World...');
          } else if (status === 'error' && errMsg) {
            setMpError(errMsg);
          }
        },
        onOnlineCountChange: (count) => setOnlineCount(count),
        onPlayersRosterChange: (roster) => {
          setOnlinePlayers(roster);
          setOnlineCount(roster.length);
        },
        onChatHistory: (history) => {
          if (history.length === 0) return;
          setChatMessages((prev) => {
            const byId = new Map<string, GlobalChatMessage>();
            for (const m of history) byId.set(m.id, m);
            for (const m of prev) byId.set(m.id, m);
            return Array.from(byId.values())
              .sort((a, b) => a.createdAt - b.createdAt)
              .slice(-80);
          });
        },
        onChatMessage: (msg) => {
          setChatMessages((prev) => {
            if (prev.some((existing) => existing.id === msg.id)) return prev;
            return [...prev.slice(-79), msg];
          });
          if (!stateRefs.current.isChatOpen && !msg.isSystem) {
            setUnreadChatCount((c) => Math.min(99, c + 1));
          }
        },
        onPlayerJoin: (remote: RemotePlayerState) => {
          if (remote.sessionId === client.getSessionId()) return;
          const pendingApp = pendingAppearanceBySessionRef.current.get(remote.sessionId);
          const incomingSeq = typeof remote.appearanceSeq === 'number' ? remote.appearanceSeq : 0;
          const mergedRemote: RemotePlayerState =
            pendingApp && pendingApp.appearanceSeq >= incomingSeq
              ? {
                  ...remote,
                  nickname: pendingApp.nickname,
                  appearanceJson: pendingApp.appearanceJson,
                  appearanceSeq: pendingApp.appearanceSeq,
                  profileCompleted: pendingApp.profileCompleted,
                }
              : remote;
          if (!pendingApp || incomingSeq >= pendingApp.appearanceSeq) {
            pendingAppearanceBySessionRef.current.set(remote.sessionId, {
              nickname: mergedRemote.nickname,
              appearanceJson: mergedRemote.appearanceJson || '',
              appearanceSeq: typeof mergedRemote.appearanceSeq === 'number' ? mergedRemote.appearanceSeq : 0,
              profileCompleted: Boolean(mergedRemote.profileCompleted),
            });
          }
          remotePlayerStatesRef.current.set(remote.sessionId, mergedRemote);
          const eng = engineRef.current;
          if (!eng) return;
          let model = remotePlayersRef.current.get(remote.sessionId);
          if (!model) {
            model = new PlayerModel(eng.scene, {
              nickname: mergedRemote.nickname,
              role: mergedRemote.role,
              isRemote: true,
            });
            remotePlayersRef.current.set(remote.sessionId, model);
          }
          model.setRemoteTarget(mergedRemote);
        },
        onPlayerUpdate: (remote: RemotePlayerState) => {
          if (remote.sessionId === client.getSessionId()) return;
          const pendingApp = pendingAppearanceBySessionRef.current.get(remote.sessionId);
          const incomingSeq = typeof remote.appearanceSeq === 'number' ? remote.appearanceSeq : 0;
          const mergedRemote: RemotePlayerState =
            pendingApp && pendingApp.appearanceSeq > incomingSeq
              ? {
                  ...remote,
                  nickname: pendingApp.nickname,
                  appearanceJson: pendingApp.appearanceJson,
                  appearanceSeq: pendingApp.appearanceSeq,
                  profileCompleted: pendingApp.profileCompleted,
                }
              : remote;
          if (!pendingApp || incomingSeq >= pendingApp.appearanceSeq) {
            pendingAppearanceBySessionRef.current.set(remote.sessionId, {
              nickname: mergedRemote.nickname,
              appearanceJson: mergedRemote.appearanceJson || '',
              appearanceSeq: typeof mergedRemote.appearanceSeq === 'number' ? mergedRemote.appearanceSeq : 0,
              profileCompleted: Boolean(mergedRemote.profileCompleted),
            });
          }
          remotePlayerStatesRef.current.set(remote.sessionId, mergedRemote);
          const eng = engineRef.current;
          if (!eng) return;
          let model = remotePlayersRef.current.get(remote.sessionId);
          if (!model) {
            model = new PlayerModel(eng.scene, {
              nickname: mergedRemote.nickname,
              role: mergedRemote.role,
              isRemote: true,
            });
            remotePlayersRef.current.set(remote.sessionId, model);
          }
          model.setRemoteTarget(mergedRemote);
        },
        onPlayerLeave: (sessionId: string) => {
          remotePlayerStatesRef.current.delete(sessionId);
          pendingAppearanceBySessionRef.current.delete(sessionId);
          remoteEmoteSeqRef.current.delete(sessionId);
          const model = remotePlayersRef.current.get(sessionId);
          if (model) {
            model.dispose();
            remotePlayersRef.current.delete(sessionId);
          }
          engineRef.current?.waterParticles.pruneRemotePlayer(sessionId);
        },
        onRoleUpdate: (role, mode, fly) => {
          setPlayerRole(role);
          setGameMode(mode);
          setIsFlying(fly);
          if (role === 'admin') {
            networkClientRef.current?.sendAdminListWardens();
          } else {
            setAdminWardens([]);
          }
        },
        onAdminWardensSync: (wardens) => {
          setAdminWardens(wardens);
          setWardenPresenceCount(wardens.length);
        },
        onWardenPresenceSync: (presence) => {
          setWardenPresenceCount(presence.active ? presence.count : 0);
          if (!presence.active || presence.count === 0) {
            setAdminWardens([]);
          }
        },
        onNotice: (msg) => showToast(msg),
        onCustomizationSaved: (saved) => {
          setCustomizationSaving(false);
          setCustomizationError(null);
          const savedSeq =
            typeof saved.appearanceSeq === 'number' && Number.isFinite(saved.appearanceSeq)
              ? saved.appearanceSeq
              : localAppearanceSeqRef.current + 1;
          if (savedSeq < localAppearanceSeqRef.current) {
            return;
          }
          localAppearanceSeqRef.current = savedSeq;
          const nextProfile = parseCustomizationJson(saved.appearanceJson, saved.displayName || 'Explorer', stateRefs.current.playerRole);
          if (saved.displayName) nextProfile.displayName = saved.displayName;
          setPlayerCustomization(nextProfile);
          saveLocalCustomization(nextProfile);
          engineRef.current?.playerModel.applyCustomization(nextProfile);
          const wasMandatory = requiresCustomizationRef.current;
          setRequiresCustomization(false);
          setCustomizationModalOpen(false);
          showToast(`Saved appearance as ${saved.displayName}`);
          if (wasMandatory && stateRefs.current.gameState === 'playing') {
            tryLockPointer();
          }
        },
        onCustomizationError: (reason) => {
          setCustomizationSaving(false);
          setCustomizationError(reason);
        },
        onCustomizationUpdated: (payload) => {
          if (payload.sessionId === client.getSessionId()) return;
          const existing = pendingAppearanceBySessionRef.current.get(payload.sessionId);
          const incomingSeq =
            typeof payload.appearanceSeq === 'number' && Number.isFinite(payload.appearanceSeq)
              ? payload.appearanceSeq
              : (existing?.appearanceSeq ?? 0) + 1;
          if (existing && incomingSeq < existing.appearanceSeq) {
            return;
          }
          pendingAppearanceBySessionRef.current.set(payload.sessionId, {
            nickname: payload.nickname,
            appearanceJson: payload.appearanceJson,
            appearanceSeq: incomingSeq,
            profileCompleted: payload.profileCompleted,
          });
          const prev = remotePlayerStatesRef.current.get(payload.sessionId);
          if (prev) {
            const updated: RemotePlayerState = {
              ...prev,
              nickname: payload.nickname,
              appearanceJson: payload.appearanceJson,
              appearanceSeq: incomingSeq,
              profileCompleted: payload.profileCompleted,
            };
            remotePlayerStatesRef.current.set(payload.sessionId, updated);
            remotePlayersRef.current.get(payload.sessionId)?.setRemoteTarget(updated);
          }
        },
        onPlayerEmote: (payload) => {
          const prevSeq = remoteEmoteSeqRef.current.get(payload.sessionId) ?? 0;
          if (typeof payload.emoteSeq === 'number' && payload.emoteSeq < prevSeq) {
            return;
          }
          if (typeof payload.emoteSeq === 'number') {
            remoteEmoteSeqRef.current.set(payload.sessionId, payload.emoteSeq);
          }
          if (payload.sessionId === client.getSessionId()) {
            engineRef.current?.playerModel.triggerEmote(
              payload.emote as EmoteId | '',
              payload.durationMs
            );
            return;
          }
          remotePlayersRef.current.get(payload.sessionId)?.triggerEmote(
            payload.emote as EmoteId | '',
            payload.durationMs
          );
        },
        onBlockBatch: (changes) => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.world.applyNetworkBlocks(changes, true);
          let waterFxCount = 0;
          for (let i = 0; i < changes.length && waterFxCount < 3; i++) {
            const c = changes[i];
            if (c.type === BlockType.WATER || eng.waterParticles.isAdjacentToWater(eng.world, c.x, c.y, c.z)) {
              const dSq =
                (c.x - eng.playerPos.x) ** 2 +
                (c.y - eng.playerPos.y) ** 2 +
                (c.z - eng.playerPos.z) ** 2;
              if (dSq <= 256) {
                eng.waterParticles.spawnBlockInteraction(
                  eng.world,
                  c.x,
                  c.y,
                  c.z,
                  c.type === BlockType.WATER ? 'pour' : c.type === BlockType.AIR ? 'break' : 'place'
                );
                waterFxCount++;
              }
            }
          }
        },
        onBlockRollback: (rollbacks, reason) => {
          if (rollbacks.length > 0) {
            engineRef.current?.world.applyNetworkBlocks(rollbacks, true);
          }
          if (reason) showToast(reason);
        },
        onChunkMods: (blocks, decor) => {
          const eng = engineRef.current;
          if (!eng) return;
          if (decor && decor.length > 0) {
            eng.world.importDecorRecords(decor);
          }
          if (blocks.length > 0) {
            eng.world.applyNetworkBlocks(blocks, true);
          } else if (decor && decor.length > 0) {
            eng.world.rebuildDirtyChunks(12, 12);
          }
        },
        onDecorSync: (payload) => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.world.setDecorMeta(payload.x, payload.y, payload.z, payload.meta, true);
          if (isChunkShapedBlock(payload.type)) {
            eng.world.rebuildDirtyChunks(4, 5.0);
          }
        },
        onSleepVote: (state) => {
          setSleepVoteState(state);
        },
        onRespawnPointUpdated: (rp) => {
          setRespawnPoint(rp);
        },
        onBellRing: (x, y, z) => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.world.decorRenderer.triggerBellRing(x, y, z);
          const dist = Math.hypot(x + 0.5 - eng.playerPos.x, y + 0.5 - eng.playerPos.y, z + 0.5 - eng.playerPos.z);
          if (dist <= 32) {
            soundsRef.current.playBell();
          }
        },
        onLocalPostureSync: (sitting, sleeping, px, py, pz) => {
          const prevSitting = stateRefs.current.isSitting;
          const prevSleeping = stateRefs.current.isSleeping;
          if (sitting !== prevSitting) {
            setIsSitting(sitting);
            if (!sitting) activeSeatCoordRef.current = null;
          }
          if (sleeping !== prevSleeping) {
            setIsSleeping(sleeping);
            if (!sleeping) activeBedCoordRef.current = null;
          }
          const eng = engineRef.current;
          if (eng && ((sitting && !prevSitting) || (sleeping && !prevSleeping))) {
            eng.playerPos.set(px, py, pz);
            eng.playerVel.set(0, 0, 0);
            scratchRef.current.fallPeakY = py;
          }
        },
        onTntPrimed: (p) => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.entities.spawnVisualPrimedTNT(eng.world, p.x, p.y, p.z, (p.fuseMs || 2500) / 1000);
          soundsRef.current.playCreeperHiss();
        },
        onTntExplode: (p) => {
          const eng = engineRef.current;
          if (!eng) return;
          // Server is sole authority for multiplayer explosion damage; client plays visual/audio FX only
          eng.entities.triggerRemoteExplosionFX(p.x, p.y, p.z, p.radius || 2);
        },
        onPvpHit: (p) => {
          const eng = engineRef.current;
          const localSid = client.getSessionId();
          const attackerModel = remotePlayersRef.current.get(p.attackerSessionId);
          if (attackerModel) attackerModel.triggerAttackSwing();

          if (p.targetSessionId === localSid) {
            lastPvpDamagedAtRef.current = Date.now();
            if (eng) {
              eng.playerVel.x += p.knockbackX;
              eng.playerVel.y = Math.max(eng.playerVel.y, 4.2);
              eng.playerVel.z += p.knockbackZ;
              eng.entities.spawnParticleBurst(
                eng.playerPos.x,
                eng.playerPos.y + 1.0,
                eng.playerPos.z,
                p.isCrit ? '#facc15' : '#ef4444',
                10
              );
            }
            scratchRef.current.cameraShake = Math.max(scratchRef.current.cameraShake, p.isCrit ? 0.45 : 0.32);
            triggerDamageFlash();
            if (p.blocked) soundsRef.current.playShieldBlock();
            else if (p.isCrit) soundsRef.current.playCritHit();
            else soundsRef.current.playHurt();
            setPlayerStats((prev) => ({ ...prev, health: p.newHealth }));
          } else {
            const targetModel = remotePlayersRef.current.get(p.targetSessionId);
            const targetState = remotePlayerStatesRef.current.get(p.targetSessionId);
            if (targetState) {
              targetState.health = p.newHealth;
              targetState.isDead = p.newHealth <= 0;
            }
            if (targetModel) {
              targetModel.triggerHurtFlash();
              targetModel.updateHealthBar(
                p.newHealth,
                p.newHealth <= 0,
                targetState?.role === 'admin' ? false : Boolean(targetState?.isSpawnProtected)
              );
              if (eng) {
                eng.entities.spawnParticleBurst(
                  targetModel.currentPos.x,
                  targetModel.currentPos.y + 1.1,
                  targetModel.currentPos.z,
                  p.isCrit ? '#facc15' : '#ef4444',
                  p.isCrit ? 14 : 9
                );
              }
            }
            if (p.attackerSessionId === localSid) {
              const blockTag = p.blocked ? '🛡️ Blocked · ' : '';
              if (p.isCrit) {
                soundsRef.current.playCritHit();
                showToast(`⚡ ${blockTag}CRIT! -${p.damage} HP → ${p.targetName}`);
              } else {
                soundsRef.current.playArrowHit();
                showToast(`⚔️ ${blockTag}-${p.damage} HP → ${p.targetName}`);
              }
            }
          }
        },
        onPvpDeath: (p) => {
          const localSid = client.getSessionId();
          const isLocalKiller = p.killerSessionId === localSid;
          const isLocalVictim = p.victimSessionId === localSid;

          pushKillFeedEntry({
            id: `kf_${p.timestamp}_${Math.random().toString(36).slice(2, 7)}`,
            killerName: p.killerName,
            victimName: p.victimName,
            weaponName: p.weaponName,
            isLocalKiller,
            isLocalVictim,
            timestamp: p.timestamp,
          });

          const victimModel = remotePlayersRef.current.get(p.victimSessionId);
          const victimState = remotePlayerStatesRef.current.get(p.victimSessionId);
          if (victimState) {
            victimState.health = 0;
            victimState.isDead = true;
            victimState.deaths = p.victimDeaths;
          }
          if (victimModel) {
            victimModel.triggerDeath();
          }

          if (p.killerSessionId) {
            const killerState = remotePlayerStatesRef.current.get(p.killerSessionId);
            if (killerState) killerState.kills = p.killerKills;
          }

          if (isLocalVictim) {
            scratchRef.current.overdriveTimer = 0;
            scratchRef.current.overdriveHealAccum = 0;
            setOverdriveActive(false);
          }

          if (isLocalKiller) {
            setPvpKills(p.killerKills);
            soundsRef.current.playLevelUp();
            showToast(`🏆 Eliminated ${p.victimName} with ${p.weaponName}!`);
          }
          if (isLocalVictim) {
            spawnProtectedUntilRef.current = 0;
            lastSpawnProtSecRef.current = 0;
            setSpawnProtectionSec(0);
            setIsSitting(false);
            setIsSleeping(false);
            activeSeatCoordRef.current = null;
            activeBedCoordRef.current = null;
            setPvpDeaths(p.victimDeaths);
            setPvpDeathInfo({ killerName: p.killerName, weaponName: p.weaponName });
            setPlayerStats((prev) => ({ ...prev, health: 0 }));
            if (engineRef.current) engineRef.current.keys = {};
            setGameState('dead');
            document.exitPointerLock?.();
          }
        },
        onPvpRespawn: (p) => {
          const localSid = client.getSessionId();
          const eng = engineRef.current;
          if (p.sessionId === localSid) {
            setIsRespawningMp(false);
            setPvpDeathInfo(null);
            if (eng) {
              let ry = p.y;
              const rx = Math.floor(p.x);
              const rz = Math.floor(p.z);
              while (
                ry < 92 &&
                (BLOCK_DEFS[eng.world.getBlock(rx, Math.floor(ry), rz)]?.isSolid ||
                  BLOCK_DEFS[eng.world.getBlock(rx, Math.floor(ry + 1), rz)]?.isSolid)
              ) {
                ry += 1;
              }
              eng.playerPos.set(p.x, ry, p.z);
              eng.playerVel.set(0, 0, 0);
              scratchRef.current.fallPeakY = ry;
            }
            const protMs = stateRefs.current.playerRole === 'admin' ? 0 : (p.spawnProtectionMs ?? 0);
            spawnProtectedUntilRef.current = protMs > 0 ? Date.now() + protMs : 0;
            const protSec = Math.max(0, Math.ceil(protMs / 1000));
            lastSpawnProtSecRef.current = protSec;
            lastPvpDamagedAtRef.current = 0;
            setSpawnProtectionSec(protSec);
            setPlayerStats((prev) => ({
              ...prev,
              health: p.health,
              hunger: p.hunger,
              oxygen: prev.maxOxygen,
            }));
            setGameState('playing');
            showToast(protSec > 0 ? `🛡️ Respawned (${protSec}s spawn protection)` : 'Respawned in Global World');
            tryLockPointer();
          } else {
            const rState = remotePlayerStatesRef.current.get(p.sessionId);
            const protActive = (p.spawnProtectionMs ?? 0) > 0 && rState?.role !== 'admin';
            if (rState) {
              rState.isDead = false;
              rState.health = p.health;
              rState.isSpawnProtected = protActive;
              rState.x = p.x;
              rState.y = p.y;
              rState.z = p.z;
            }
            const rModel = remotePlayersRef.current.get(p.sessionId);
            if (rModel) {
              rModel.triggerRespawn(p.x, p.y, p.z, p.health, protActive);
            }
          }
        },
        onWeatherSync: (w) => {
          setGameSettings((prev) => (prev.weather === w ? prev : { ...prev, weather: w }));
        },
        onMobAdd: (mob) => {
          engineRef.current?.entities.upsertRemoteMob(mob);
        },
        onMobUpdate: (mob) => {
          engineRef.current?.entities.upsertRemoteMob(mob);
        },
        onMobRemove: (id) => {
          engineRef.current?.entities.removeRemoteMob(id);
        },
        onProjectileAdd: (proj) => {
          engineRef.current?.entities.upsertRemoteProjectile(proj);
        },
        onProjectileUpdate: (proj) => {
          engineRef.current?.entities.upsertRemoteProjectile(proj);
        },
        onProjectileRemove: (id) => {
          engineRef.current?.entities.removeRemoteProjectile(id);
        },
        onItemDropAdd: (drop) => {
          engineRef.current?.entities.upsertRemoteItemDrop(drop);
        },
        onItemDropUpdate: (drop) => {
          engineRef.current?.entities.upsertRemoteItemDrop(drop);
        },
        onItemDropRemove: (id) => {
          engineRef.current?.entities.removeRemoteItemDrop(id);
        },
        onVehicleAdd: handleRemoteVehicleSync,
        onVehicleUpdate: handleRemoteVehicleSync,
        onVehicleRemove: (id) => {
          const eng = engineRef.current;
          if (!eng) return;
          const wasMounted = eng.vehicles.mountedVehicle?.id === id;
          eng.vehicles.removeVehicle(id);
          if (wasMounted) setMountedVehicleType(null);
        },
        onContainerState: (container) => {
          const key = `${container.x},${container.y},${container.z}`;
          if (container.kind === 'chest' || container.kind === 'cabinet' || container.kind === 'shelf') {
            const slotCount = container.kind === 'shelf' ? 9 : 27;
            const slots: (ItemStack | null)[] = new Array(slotCount).fill(null);
            for (let i = 0; i < slotCount; i++) {
              slots[i] = container.slots[i] ?? null;
            }
            setActiveContainerKind(container.kind);
            setChestMap((prev) => ({ ...prev, [key]: slots }));
          } else if (container.kind === 'furnace') {
            setServerFurnaceContainer(container);
          }
        },
        onContainerClosed: (p) => {
          const key = `${p.x},${p.y},${p.z}`;
          setChestMap((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
          const coord = activeContainerCoordRef.current;
          if (coord && coord.x === p.x && coord.y === p.y && coord.z === p.z) {
            setActiveContainerCoord(null);
            setServerFurnaceContainer(null);
            setActiveModal('none');
            tryLockPointer();
            showToast(p.reason === 'destroyed' ? 'Container was destroyed' : 'Container closed');
          }
        },
        onInventorySync: (inventoryJson, ackedClientInvSeq, reason) => {
          const result = resolveIncomingInventorySync(
            {
              currentInventory: stateRefs.current.inventory,
              lastSentInvJson: lastSentInvJsonRef.current,
              localInvDirty: localInvDirtyRef.current,
              localInvSeq: localInvSeqRef.current,
              lastServerInv: lastServerInvRef.current,
              invSnapshotsBySeq: invSnapshotsBySeqRef.current,
            },
            inventoryJson,
            ackedClientInvSeq,
            reason
          );
          if (result.ignored) return;
          if (result.pickupOutcome) {
            pickupSyncOutcomeQueueRef.current.push(result.pickupOutcome);
            if (pickupSyncOutcomeQueueRef.current.length > 32) pickupSyncOutcomeQueueRef.current.shift();
          }
          if (result.nextLastSentInvJson !== undefined) {
            lastSentInvJsonRef.current = result.nextLastSentInvJson;
          }
          if (result.nextLastServerInv && result.ackKey !== undefined) {
            invSnapshotsBySeqRef.current.set(result.ackKey, cloneInventoryStacks(result.nextLastServerInv));
            lastServerInvRef.current = cloneInventoryStacks(result.nextLastServerInv);
          }
          if (result.nextLocalInvDirty !== undefined) {
            localInvDirtyRef.current = result.nextLocalInvDirty;
          }
          if (result.nextInventory) {
            updateInventorySync(result.nextInventory, {
              markDirty: result.markDirty,
              skipPersist: result.skipPersist,
            });
          }
        },
        onLocalProgressionSync: (level, experience) => {
          setPlayerStats((prev) =>
            prev.level === level && prev.experience === experience
              ? prev
              : { ...prev, level, experience }
          );
        },
        onPlayerTeleport: (x, y, z) => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.playerPos.set(x, y, z);
          eng.playerVel.set(0, 0, 0);
          scratchRef.current.fallPeakY = y;
          eng.entities.spawnParticleBurst(x, y + 0.5, z, '#a855f7', 16);
          soundsRef.current.playWarp();
        },
        onLightningFx: (p) => {
          const eng = engineRef.current;
          if (!eng) return;
          eng.entities.spawnLightningBolt(eng.world, p.tx, p.ty, p.tz, eng.playerPos, () => {});
          soundsRef.current.playLightningStrike();
          scratchRef.current.lightningFlashTimer = 0.25;
          scratchRef.current.cameraShake = Math.max(scratchRef.current.cameraShake, 0.36);
        },
        onPlayerFx: (p) => {
          const eng = engineRef.current;
          if (!eng) return;
          if (p.kind === 'dash') {
            eng.entities.spawnParticleBurst(p.x, p.y + 0.9, p.z, '#38bdf8', 12);
          } else if (
            p.kind === 'grapple' &&
            typeof p.tx === 'number' &&
            typeof p.ty === 'number' &&
            typeof p.tz === 'number'
          ) {
            eng.entities.spawnGrappleBeam(
              new THREE.Vector3(p.x, p.y + 1.4, p.z),
              new THREE.Vector3(p.tx, p.ty, p.tz)
            );
          } else if (p.kind === 'overdrive') {
            eng.entities.spawnParticleBurst(p.x, p.y + 1.1, p.z, '#facc15', p.sessionId === client.getSessionId() ? 22 : 18);
            if (p.sessionId === client.getSessionId()) {
              const durationSec = Math.max(1, (p.durationMs ?? 15000) / 1000);
              scratchRef.current.overdriveTimer = durationSec;
              scratchRef.current.overdriveHealAccum = 0;
              setOverdriveActive(true);
              soundsRef.current.playTotemSave();
              showToast('✦ NETHER OVERDRIVE ACTIVATED (15s Speed + Regen)');
              setPlayerStats((prev) => ({
                ...prev,
                health: typeof p.health === 'number' ? Math.min(prev.maxHealth, p.health) : prev.health,
                hunger: typeof p.hunger === 'number' ? Math.min(prev.maxHunger, p.hunger) : prev.hunger,
              }));
            }
          } else if (p.kind === 'totem') {
            eng.entities.spawnParticleBurst(p.x, p.y + 1.0, p.z, '#facc15', 24);
            const restoredHp = typeof p.health === 'number' ? p.health : 12;
            if (p.sessionId === client.getSessionId()) {
              soundsRef.current.playTotemSave();
              showToast('🏆 Totem of Undying saved your life!');
              unlockAdvancement('postmortal');
              eng.playerVel.y = Math.max(eng.playerVel.y, 6);
              scratchRef.current.fallPeakY = eng.playerPos.y;
              setPlayerStats((prev) => ({
                ...prev,
                health: Math.min(prev.maxHealth, restoredHp),
                hunger:
                  typeof p.hunger === 'number'
                    ? Math.min(prev.maxHunger, p.hunger)
                    : Math.min(prev.maxHunger, prev.hunger + 6),
              }));
            } else {
              const targetState = remotePlayerStatesRef.current.get(p.sessionId);
              const targetModel = remotePlayersRef.current.get(p.sessionId);
              if (targetState) {
                targetState.health = restoredHp;
                targetState.isDead = false;
              }
              if (targetModel) {
                targetModel.updateHealthBar(
                  restoredHp,
                  false,
                  targetState?.role === 'admin' ? false : Boolean(targetState?.isSpawnProtected)
                );
              }
            }
          } else if (p.kind === 'eat') {
            eng.entities.spawnParticleBurst(p.x, p.y + 1.4, p.z, '#d97706', 6);
          }
        },
        onMobHit: (p) => {
          const eng = engineRef.current;
          if (p.attackerSessionId === client.getSessionId()) {
            soundsRef.current.playArrowHit();
          } else if (eng) {
            const mobEntry = eng.entities.mobs.get(p.mobId);
            if (mobEntry) {
              const d = Math.hypot(
                mobEntry.entity.x - eng.playerPos.x,
                mobEntry.entity.y - eng.playerPos.y,
                mobEntry.entity.z - eng.playerPos.z
              );
              if (d <= 24) {
                soundsRef.current.playArrowHit();
              }
            }
          }
        },
        onBossDefeated: (p) => {
          if (p.bossType === 'ender_dragon') unlockAdvancement('free_end');
          else if (p.bossType === 'wither') unlockAdvancement('wither_slayer');
          else if (p.bossType === 'warden') unlockAdvancement('deep_dark_conqueror');
          soundsRef.current.playLevelUp();
          showToast(`🏆 ${p.killerName} defeated ${String(p.bossType).replace('_', ' ').toUpperCase()}!`);
        },
        onItemPickup: (p) => {
          const outcome = pickupSyncOutcomeQueueRef.current.shift();
          if (outcome !== 'applied') {
            updateInventorySync((prev) =>
              addItemToInventoryList(
                prev,
                p.itemId as ItemId,
                p.count,
                p.durability,
                p.maxDurability
              )
            );
          }
          soundsRef.current.playPop();
          if (p.itemId === 'nether_star' || p.itemId === 'totem_of_undying' || p.itemId === 'dragon_egg') {
            showToast(`✨ Picked up ${p.count}x ${getItemDisplayName(p.itemId)}`);
          }
        },
        onReconnected: async (welcome) => {
          clearRemotePlayers();
          engineRef.current?.entities.clearAll();
          engineRef.current?.vehicles.clearAll();
          setMountedVehicleType(null);
          setIsRespawningMp(false);
          setActiveContainerCoord(null);
          setServerFurnaceContainer(null);
          setIsSitting(false);
          setIsSleeping(false);
          activeSeatCoordRef.current = null;
          activeBedCoordRef.current = null;
          if (welcome.sleepVote) setSleepVoteState(welcome.sleepVote);
          if (welcome.respawnPoint !== undefined) setRespawnPoint(welcome.respawnPoint ?? null);
          pickupSyncOutcomeQueueRef.current = [];
          lastPvpDamagedAtRef.current = 0;
          if (stateRefs.current.activeModal === 'chest' || stateRefs.current.activeModal === 'furnace') {
            setActiveModal('none');
          }
          setPlayerRole(welcome.role);
          setGameMode(welcome.gameMode);
          setIsFlying(welcome.role === 'admin' ? welcome.isFlying : false);
          setWardenPresenceCount(welcome.wardenCount ?? 0);
          if (welcome.role === 'admin') {
            client.sendAdminListWardens();
          } else {
            setAdminWardens([]);
          }
          if (welcome.playerKey) setPlayerAccountKey(welcome.playerKey);
          if (typeof welcome.seasonActive === 'boolean') setMpSeasonActive(welcome.seasonActive);
          if (welcome.appearanceJson) {
            localAppearanceSeqRef.current =
              typeof welcome.appearanceSeq === 'number' && Number.isFinite(welcome.appearanceSeq)
                ? welcome.appearanceSeq
                : 1;
            const parsedLook = parseCustomizationJson(
              welcome.appearanceJson,
              welcome.nickname || 'Explorer',
              welcome.role
            );
            if (welcome.nickname) parsedLook.displayName = welcome.nickname;
            setPlayerCustomization(parsedLook);
            engineRef.current?.playerModel.applyCustomization(parsedLook);
          }
          if (welcome.requiresCustomization) {
            setRequiresCustomization(true);
            setCustomizationModalOpen(true);
            setCustomizationError(null);
            if (document.pointerLockElement) document.exitPointerLock();
          } else {
            setRequiresCustomization(false);
          }
          setPvpKills(welcome.kills ?? 0);
          setPvpDeaths(welcome.deaths ?? 0);
          if (welcome.weather) {
            setGameSettings((prev) => (prev.weather === welcome.weather ? prev : { ...prev, weather: welcome.weather! }));
          }

          const hasPendingNetSave = client.hasPendingPlayerState();
          const curInvJson = JSON.stringify(stateRefs.current.inventory);
          const hasUnsentLocalInv = curInvJson !== lastSentInvJsonRef.current;
          const serverAckSeq = typeof welcome.ackedClientInvSeq === 'number' ? welcome.ackedClientInvSeq : 0;
          const hasUnackedClientSeq =
            localInvSeqRef.current > serverAckSeq && curInvJson !== (welcome.inventoryJson ?? '');
          const keepLocalInv =
            hasPendingNetSave || hasUnsentLocalInv || localInvDirtyRef.current || hasUnackedClientSeq;

          if (!keepLocalInv && welcome.inventoryJson) {
            try {
              const parsed = JSON.parse(welcome.inventoryJson);
              if (Array.isArray(parsed) && parsed.length === 36) {
                lastSentInvJsonRef.current = welcome.inventoryJson;
                lastServerInvRef.current = cloneInventoryStacks(parsed);
                invSnapshotsBySeqRef.current.clear();
                invSnapshotsBySeqRef.current.set(localInvSeqRef.current, cloneInventoryStacks(parsed));
                localInvDirtyRef.current = false;
                updateInventorySync(parsed, { markDirty: false, skipPersist: true });
              }
            } catch {
              // Keep existing inventory if payload malformed
            }
          }

          const curWpJson = JSON.stringify(stateRefs.current.waypoints);
          const keepLocalWp = hasPendingNetSave || curWpJson !== lastSentWaypointsJsonRef.current;
          if (!keepLocalWp && welcome.waypointsJson) {
            try {
              const parsedWp = JSON.parse(welcome.waypointsJson);
              if (Array.isArray(parsedWp)) {
                lastSentWaypointsJsonRef.current = welcome.waypointsJson;
                setWaypoints(parsedWp);
              }
            } catch {
              // Keep existing waypoints
            }
          }

          const curAdvJson = JSON.stringify(stateRefs.current.advancements);
          const keepLocalAdv = hasPendingNetSave || curAdvJson !== lastSentAdvancementsJsonRef.current;
          if (!keepLocalAdv && welcome.advancementsJson) {
            try {
              const parsedAdv = JSON.parse(welcome.advancementsJson);
              if (Array.isArray(parsedAdv)) {
                lastSentAdvancementsJsonRef.current = welcome.advancementsJson;
                setAdvancements(parsedAdv);
              }
            } catch {
              // Keep existing advancements
            }
          }

          setPlayerStats((prev) => ({
            ...prev,
            health: welcome.health ?? prev.health,
            hunger: welcome.hunger ?? prev.hunger,
            oxygen: welcome.oxygen ?? prev.oxygen,
            armor: welcome.armor ?? prev.armor,
            level: welcome.level ?? prev.level,
            experience: welcome.experience ?? prev.experience,
          }));
          if (welcome.isDead) {
            scratchRef.current.overdriveTimer = 0;
            scratchRef.current.overdriveHealAccum = 0;
            setOverdriveActive(false);
            setGameState('dead');
          } else {
            const remOdMs = typeof welcome.overdriveRemainingMs === 'number' ? welcome.overdriveRemainingMs : 0;
            if (welcome.isOverdrive && remOdMs > 0) {
              scratchRef.current.overdriveTimer = remOdMs / 1000;
              setOverdriveActive(true);
            } else {
              scratchRef.current.overdriveTimer = 0;
              scratchRef.current.overdriveHealAccum = 0;
              setOverdriveActive(false);
            }
            setPvpDeathInfo(null);
            if (stateRefs.current.gameState === 'dead') {
              setGameState('playing');
            }
          }
          const reconnectProtMs =
            welcome.role === 'admin'
              ? 0
              : typeof welcome.spawnProtectionMs === 'number' && welcome.spawnProtectionMs > 0
              ? welcome.spawnProtectionMs
              : 0;
          spawnProtectedUntilRef.current = reconnectProtMs > 0 ? Date.now() + reconnectProtMs : 0;
          const reconnectProtSec = Math.max(0, Math.ceil(reconnectProtMs / 1000));
          lastSpawnProtSecRef.current = reconnectProtSec;
          setSpawnProtectionSec(reconnectProtSec);

          const eng = engineRef.current;
          if (eng) {
            eng.sky.setTimeOfDay(welcome.timeOfDay);
            eng.playerPos.set(welcome.spawn.x, welcome.spawn.y, welcome.spawn.z);
            eng.playerVel.set(0, 0, 0);
            scratchRef.current.fallPeakY = welcome.spawn.y;
            await client.requestChunkModsAndWait(eng.world.getLoadedChunkCoords(), 800);
            let ry = welcome.spawn.y;
            const rx = Math.floor(welcome.spawn.x);
            const rz = Math.floor(welcome.spawn.z);
            while (
              ry < 92 &&
              (BLOCK_DEFS[eng.world.getBlock(rx, Math.floor(ry), rz)]?.isSolid ||
                BLOCK_DEFS[eng.world.getBlock(rx, Math.floor(ry + 1), rz)]?.isSolid)
            ) {
              ry += 1;
            }
            eng.playerPos.set(welcome.spawn.x, ry, welcome.spawn.z);
            eng.playerVel.set(0, 0, 0);
            scratchRef.current.fallPeakY = ry;
          }
          if (keepLocalInv || keepLocalWp || keepLocalAdv) {
            flushPlayerStateImmediate();
          }
          showToast('Reconnected to Global World!');
        },
      });

      networkClientRef.current = client;
      const welcome = await client.connect(nickname, adminPasscode);

      setSessionMode('multiplayer');
      setPlayerRole(welcome.role);
      setGameMode(welcome.gameMode);
      setIsFlying(welcome.role === 'admin' ? welcome.isFlying : false);
      setWardenPresenceCount(welcome.wardenCount ?? 0);
      setPlayerAccountKey(welcome.playerKey || null);
      if (typeof welcome.seasonActive === 'boolean') setMpSeasonActive(welcome.seasonActive);
      localAppearanceSeqRef.current =
        typeof welcome.appearanceSeq === 'number' && Number.isFinite(welcome.appearanceSeq)
          ? welcome.appearanceSeq
          : 1;
      const serverLook = parseCustomizationJson(
        welcome.appearanceJson,
        welcome.nickname || nickname || 'Explorer',
        welcome.role
      );
      if (welcome.nickname) serverLook.displayName = welcome.nickname;
      setPlayerCustomization(serverLook);
      engine.playerModel.applyCustomization(serverLook);
      const mustCreate = Boolean(welcome.requiresCustomization);
      setRequiresCustomization(mustCreate);
      setCustomizationError(null);
      if (welcome.role === 'admin') {
        client.sendAdminListWardens();
      } else {
        setAdminWardens([]);
        setBuildConfig((prev) => ({
          ...prev,
          brushMode: 'single',
          symmetry: 'none',
          wandMode: false,
          replaceMode: false,
          pos1: null,
          pos2: null,
        }));
      }
      setActiveModal('none');
      setUndoStack([]);
      setRedoStack([]);
      setActiveContainerCoord(null);
      setServerFurnaceContainer(null);
      setIsSitting(false);
      setIsSleeping(false);
      activeSeatCoordRef.current = null;
      activeBedCoordRef.current = null;
      setSleepVoteState(welcome.sleepVote ?? null);
      setRespawnPoint(welcome.respawnPoint ?? null);

      // Starter survival kit (or restored server inventory)
      let nextInv: (ItemStack | null)[] | null = null;
      let hadServerInv = false;
      if (welcome.inventoryJson) {
        try {
          const parsed = JSON.parse(welcome.inventoryJson);
          if (Array.isArray(parsed) && parsed.length === 36) {
            nextInv = parsed;
            hadServerInv = true;
          }
        } catch {
          nextInv = null;
        }
      }
      if (!nextInv) {
        nextInv = new Array(36).fill(null);
        nextInv[0] = {
          id: 'wooden_sword',
          count: 1,
          durability: ITEM_MAX_DURABILITY.wooden_sword,
          maxDurability: ITEM_MAX_DURABILITY.wooden_sword,
        };
        nextInv[1] = {
          id: 'wooden_pickaxe',
          count: 1,
          durability: ITEM_MAX_DURABILITY.wooden_pickaxe,
          maxDurability: ITEM_MAX_DURABILITY.wooden_pickaxe,
        };
        nextInv[2] = { id: 'torch', count: 16 };
        nextInv[3] = { id: 'bread', count: 6 };
        nextInv[4] = { id: 'oak_planks', count: 32 };
      }
      localInvSeqRef.current = 0;
      pickupSyncOutcomeQueueRef.current = [];
      lastPvpDamagedAtRef.current = 0;
      invSnapshotsBySeqRef.current.clear();
      if (hadServerInv && welcome.inventoryJson) {
        lastSentInvJsonRef.current = welcome.inventoryJson;
        lastServerInvRef.current = cloneInventoryStacks(nextInv);
        invSnapshotsBySeqRef.current.set(0, cloneInventoryStacks(nextInv));
        localInvDirtyRef.current = false;
        updateInventorySync(nextInv, { markDirty: false, skipPersist: true });
      } else {
        const emptyInv = new Array(36).fill(null);
        lastSentInvJsonRef.current = '';
        lastServerInvRef.current = emptyInv;
        invSnapshotsBySeqRef.current.set(0, cloneInventoryStacks(emptyInv));
        localInvDirtyRef.current = true;
        updateInventorySync(nextInv, { markDirty: true });
      }

      // Hydrate persisted waypoints & advancements
      if (welcome.waypointsJson) {
        try {
          const parsedWp = JSON.parse(welcome.waypointsJson);
          if (Array.isArray(parsedWp)) {
            lastSentWaypointsJsonRef.current = welcome.waypointsJson;
            setWaypoints(parsedWp);
          }
        } catch {
          lastSentWaypointsJsonRef.current = '[]';
          setWaypoints([]);
        }
      } else {
        lastSentWaypointsJsonRef.current = '[]';
        setWaypoints([]);
      }
      if (welcome.advancementsJson) {
        try {
          const parsedAdv = JSON.parse(welcome.advancementsJson);
          if (Array.isArray(parsedAdv)) {
            lastSentAdvancementsJsonRef.current = welcome.advancementsJson;
            setAdvancements(parsedAdv);
          }
        } catch {
          const resetAdv = ADVANCEMENTS.map((a) => ({ ...a, unlocked: false }));
          lastSentAdvancementsJsonRef.current = JSON.stringify(resetAdv);
          setAdvancements(resetAdv);
        }
      } else {
        const resetAdv = ADVANCEMENTS.map((a) => ({ ...a, unlocked: false }));
        lastSentAdvancementsJsonRef.current = JSON.stringify(resetAdv);
        setAdvancements(resetAdv);
      }
      if (welcome.weather) {
        setGameSettings((prev) => (prev.weather === welcome.weather ? prev : { ...prev, weather: welcome.weather! }));
      }
      engine.weather.disableLocalThunder = true;

      setPvpKills(welcome.kills ?? 0);
      setPvpDeaths(welcome.deaths ?? 0);
      const joinProtMs = welcome.role === 'admin' ? 0 : (welcome.spawnProtectionMs ?? 5000);
      spawnProtectedUntilRef.current = joinProtMs > 0 ? Date.now() + joinProtMs : 0;
      const joinProtSec = Math.max(0, Math.ceil(joinProtMs / 1000));
      lastSpawnProtSecRef.current = joinProtSec;
      setSpawnProtectionSec(joinProtSec);

      setPlayerStats({
        health: welcome.health ?? 20,
        maxHealth: 20,
        hunger: welcome.hunger ?? 20,
        maxHunger: 20,
        saturation: 20,
        oxygen: welcome.oxygen ?? 20,
        maxOxygen: 20,
        experience: welcome.experience ?? 0,
        level: welcome.level ?? 1,
        armor: welcome.armor ?? 0,
      });
      const joinOdMs = typeof welcome.overdriveRemainingMs === 'number' ? welcome.overdriveRemainingMs : 0;
      if (welcome.isOverdrive && joinOdMs > 0) {
        scratchRef.current.overdriveTimer = joinOdMs / 1000;
        setOverdriveActive(true);
      } else {
        scratchRef.current.overdriveTimer = 0;
        scratchRef.current.overdriveHealAccum = 0;
        setOverdriveActive(false);
      }

      engine.world.setSeed(welcome.worldSeed || 7391542);
      engine.world.resetFluidSimulation();
      engine.world.clearWorldData();
      engine.world.setUnderwaterCulling(false);
      engine.world.generateInitialWorld(
        welcome.spawn.x,
        welcome.spawn.z,
        gameSettings.renderDistance
      );
      await client.requestChunkModsAndWait(engine.world.getLoadedChunkCoords(), 800);

      let spawnY = welcome.spawn.y;
      const sx = Math.floor(welcome.spawn.x);
      const sz = Math.floor(welcome.spawn.z);
      while (
        spawnY < 92 &&
        (BLOCK_DEFS[engine.world.getBlock(sx, Math.floor(spawnY), sz)]?.isSolid ||
          BLOCK_DEFS[engine.world.getBlock(sx, Math.floor(spawnY + 1), sz)]?.isSolid)
      ) {
        spawnY += 1;
      }
      engine.playerPos.set(welcome.spawn.x, spawnY, welcome.spawn.z);
      engine.playerVel.set(0, 0, 0);
      engine.cameraYaw = welcome.spawn.yaw || 0;
      engine.cameraPitch = welcome.spawn.pitch || 0;
      engine.camera.rotation.set(engine.cameraPitch, engine.cameraYaw, 0, 'YXZ');

      scratchRef.current.fallPeakY = spawnY;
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

      engine.sky.isAutoCycle = false;
      engine.sky.setTimeOfDay(welcome.timeOfDay);

      setTouchSprint(false);
      touchMoveRef.current = { forward: 0, right: 0 };
      lookTouchRef.current.id = null;
      mpStateReadyRef.current = true;
      setGameState('playing');
      if (mustCreate) {
        if (document.pointerLockElement) document.exitPointerLock();
        setCustomizationModalOpen(true);
        showToast('Create your character to enter the Global World!');
      } else {
        showToast(
          welcome.role === 'admin'
            ? 'Connected to Global World as ADMIN'
            : 'Joined Global Public World (Survival)'
        );
        tryLockPointer();
      }
    } catch (err: any) {
      mpStateReadyRef.current = false;
      setMpError(err?.message || 'Failed to connect to Global World server.');
      await networkClientRef.current?.disconnect();
      networkClientRef.current = null;
      clearRemotePlayers();
    } finally {
      setIsConnectingMp(false);
    }
  };

  // Start / Respawn Singleplayer World
  const handleStartGame = (mode: GameMode, seed: number) => {
    const engine = engineRef.current;
    if (!engine) return;

    flushPlayerStateImmediate();
    mpStateReadyRef.current = false;
    void networkClientRef.current?.disconnect();
    networkClientRef.current = null;
    clearRemotePlayers();
    engine.entities.isMultiplayer = false;
    engine.weather.disableLocalThunder = false;
    setSessionMode('singleplayer');
    setPlayerRole('player');
    setNetworkStatus('disconnected');
    setChatMessages([]);
    setOnlinePlayers([]);
    setKillFeed([]);
    setPvpKills(0);
    setPvpDeaths(0);
    setPvpDeathInfo(null);
    setSpawnProtectionSec(0);
    spawnProtectedUntilRef.current = 0;
    lastSpawnProtSecRef.current = 0;
    setIsChatOpen(false);
    setIsPlayersOpen(false);
    setUnreadChatCount(0);
    standUpRef.current();
    setSleepVoteState(null);
    setRespawnPoint(null);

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
    updateInventorySync(newInv, { markDirty: false });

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
    engine.world.clearWorldData();
    engine.waterParticles.clear();
    engine.world.setUnderwaterCulling(false);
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
    if (sessionMode === 'multiplayer' && playerRole !== 'admin') {
      showToast('WorldEdit tools are Admin-only in Global World');
      return;
    }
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
        if (sessionMode === 'multiplayer' && changes.length > 0) {
          networkClientRef.current?.sendBlockBatch(
            changes.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
            'worldedit'
          );
        }
        soundsRef.current.playBlockPlace();
        showToast(`Pasted ${changes.length} blocks`);
        return;
      }

      if (!pos1 || !pos2) return;
      const heldId = inventory[selectedHotbarIndex]?.id;
      const fillBlock = (heldId && ITEM_TO_BLOCK[heldId]) || BlockType.STONE_BRICKS;
      const changes = WorldBuilder.applyRegionOperation(engine.world, pos1, pos2, op, fillBlock);
      pushUndo(changes);
      if (sessionMode === 'multiplayer' && changes.length > 0) {
        networkClientRef.current?.sendBlockBatch(
          changes.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
          'worldedit'
        );
      }
      soundsRef.current.playBlockPlace();
      showToast(`Applied ${op.toUpperCase()} (${changes.length} blocks)`);
    } catch (err: any) {
      showToast(err?.message || 'Selection operation failed');
    }
  };

  const handlePlaceBlueprint = (template: StructureTemplate) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (sessionMode === 'multiplayer' && playerRole !== 'admin') {
      showToast('Blueprints are Admin-only in Global World');
      return;
    }
    const fx = Math.round(-Math.sin(engine.cameraYaw) * 6);
    const fz = Math.round(-Math.cos(engine.cameraYaw) * 6);
    const ox = Math.floor(engine.playerPos.x) + fx;
    const oz = Math.floor(engine.playerPos.z) + fz;
    const oy = Math.max(2, Math.floor(engine.playerPos.y) - 1);

    placeStructure(engine.world, ox, oy, oz, template, (history) => {
      pushUndo(history);
      if (sessionMode === 'multiplayer' && history.length > 0) {
        networkClientRef.current?.sendBlockBatch(
          history.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
          'worldedit'
        );
      }
      showToast(`Built ${template.name} (${history.length} blocks)`);
    });
  };

  const closeModalToGame = () => {
    const coord = activeContainerCoordRef.current;
    if (coord && stateRefs.current.sessionMode === 'multiplayer') {
      networkClientRef.current?.sendContainerClose(coord.x, coord.y, coord.z);
    }
    setActiveContainerCoord(null);
    setServerFurnaceContainer(null);
    setActiveModal('none');
    tryLockPointer();
  };

  return (
    <div
      className="relative w-full h-screen h-dvh overflow-hidden bg-black select-none font-mono touch-none"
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
          onJoinGlobalWorld={(nickname, adminPasscode) => {
            if (!graphicsPrefsRef.current.hasConfirmedPreJoin) {
              pendingJoinRef.current = { nickname, adminPasscode };
              setShowGraphicsModal('prejoin');
              return;
            }
            return executeJoinGlobalWorld(nickname, adminPasscode);
          }}
          onOpenCustomization={() => {
            setCustomizationError(null);
            setCustomizationModalOpen(true);
          }}
          onOpenGraphicsSelector={() => setShowGraphicsModal('edit')}
          graphicsPresetLabel={GRAPHICS_PRESET_META[graphicsPrefs.selectedPreset].label}
          recommendedPresetLabel={GRAPHICS_PRESET_META[graphicsRecommendation.preset].label}
          isConnectingMp={isConnectingMp}
          mpError={mpError}
        />
      )}

      {/* Pre-Join / Title Smart Graphics Selection Modal */}
      {showGraphicsModal !== 'none' && (
        <GraphicsSelectModal
          mode={showGraphicsModal}
          prefs={graphicsPrefs}
          recommendation={graphicsRecommendation}
          capabilities={deviceCaps}
          onSelectPreset={handleSelectGraphicsPreset}
          onUpdateOverrides={handleUpdateGraphicsOverrides}
          onResetToRecommended={handleResetGraphicsToRecommended}
          onConfirm={() => {
            const nextPrefs: SavedGraphicsPreferences = {
              ...graphicsPrefsRef.current,
              hasConfirmedPreJoin: true,
            };
            applyGraphicsPrefsUpdate(nextPrefs, false);
            const pending = pendingJoinRef.current;
            const wasPreJoin = showGraphicsModal === 'prejoin';
            pendingJoinRef.current = null;
            setShowGraphicsModal('none');
            if (wasPreJoin && pending) {
              void executeJoinGlobalWorld(pending.nickname, pending.adminPasscode);
            }
          }}
          onCancel={() => {
            pendingJoinRef.current = null;
            setShowGraphicsModal('none');
          }}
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
            activeBoss={activeBoss}
            veinMiner={veinMiner}
            onToggleVeinMiner={() => {
              setVeinMiner((prev) => {
                const next = !prev;
                showToast(next ? '⛏️ Vein Miner ON' : 'Vein Miner OFF');
                return next;
              });
            }}
            dashReady={dashReady}
            onTriggerDash={triggerDash}
            overdriveActive={overdriveActive}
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
              setIsChatOpen(false);
              setIsPlayersOpen(false);
              document.exitPointerLock?.();
              setActiveModal('settings');
            }}
            onOpenInventory={() => {
              setIsChatOpen(false);
              setIsPlayersOpen(false);
              document.exitPointerLock?.();
              setActiveModal('inventory');
            }}
            onOpenBuildStudio={() => {
              if (sessionMode === 'multiplayer' && playerRole !== 'admin') {
                showToast('WorldEdit & Architect Studio are Admin-only in Global World');
                return;
              }
              setIsChatOpen(false);
              setIsPlayersOpen(false);
              document.exitPointerLock?.();
              setActiveModal('build');
            }}
            onOpenPause={() => {
              setIsChatOpen(false);
              setIsPlayersOpen(false);
              document.exitPointerLock?.();
              setActiveModal('pause');
            }}
            onToggleFly={toggleFlightSafe}
            onToggleHoverLock={() =>
              setFlightConfig((prev) => ({ ...prev, hoverLock: !prev.hoverLock }))
            }
            sessionMode={sessionMode}
            networkStatus={networkStatus}
            onlineCount={onlineCount}
            playerRole={playerRole}
            chatMessages={chatMessages}
            isChatOpen={isChatOpen}
            onToggleChat={() => {
              setIsPlayersOpen(false);
              setIsChatOpen((prev) => {
                const next = !prev;
                if (next) {
                  if (engineRef.current) engineRef.current.keys = {};
                  document.exitPointerLock?.();
                  setUnreadChatCount(0);
                } else if (!touchControlsEnabled) {
                  tryLockPointer();
                }
                return next;
              });
            }}
            onCloseChat={(restorePointer) => {
              setIsChatOpen(false);
              if (restorePointer && !touchControlsEnabled) {
                tryLockPointer();
              }
            }}
            onSendChat={(text) => {
              const ok = networkClientRef.current?.sendChat(text) ?? false;
              if (!ok) {
                showToast('Cannot send empty message or server disconnected');
              }
              return ok;
            }}
            unreadChatCount={unreadChatCount}
            onlinePlayers={onlinePlayers}
            isPlayersOpen={isPlayersOpen}
            onTogglePlayers={() => {
              setIsChatOpen(false);
              setIsPlayersOpen((prev) => !prev);
            }}
            onClosePlayers={() => {
              setIsPlayersOpen(false);
              if (!touchControlsEnabled) tryLockPointer();
            }}
            onRetryMultiplayer={() => {
              void networkClientRef.current?.retryConnection().catch((err: any) => {
                showToast(err?.message || 'Retry failed — still attempting recovery...');
              });
            }}
            localPvpKills={pvpKills}
            localPvpDeaths={pvpDeaths}
            spawnProtectionSec={spawnProtectionSec}
            damageFlash={damageFlash}
            killFeed={killFeed}
          />

          <TouchControls
            visible={touchControlsEnabled && activeModal === 'none' && !isChatOpen && !isPlayersOpen}
            isFlying={isFlying}
            isUnderwater={isUnderwater}
            isSprinting={touchSprint}
            dashReady={dashReady}
            onToggleSprint={() => setTouchSprint((prev) => !prev)}
            onDashAction={triggerDash}
            onMoveInput={handleTouchMoveInput}
            onSetVirtualKey={handleTouchVirtualKey}
            onMineAction={() => handleMineRef.current()}
            onPlaceAction={() => handleInteractRef.current()}
          />

          <WardenTrackerPanel
            visible={
              sessionMode === 'multiplayer' &&
              activeModal === 'none' &&
              !isChatOpen &&
              !isPlayersOpen
            }
            isAdmin={playerRole === 'admin'}
            wardenCount={wardenPresenceCount}
            wardens={adminWardens}
            playerCoords={playerCoords}
            onRefresh={() => networkClientRef.current?.sendAdminListWardens()}
            onRemoveWarden={(mobId) => networkClientRef.current?.sendAdminRemoveMob(mobId)}
            onCopyNotice={(msg) => showToast(msg)}
          />

          {showF3 && (
            <F3DebugScreen
              visible={showF3}
              playerPos={engineRef.current?.playerPos || scratchRef.current.titleTarget}
              yaw={engineRef.current?.cameraYaw || 0}
              pitch={engineRef.current?.cameraPitch || 0}
              fps={fpsDisplay}
              entitiesCount={engineRef.current?.entities.mobs.size || 0}
              timeOfDay={engineRef.current?.sky.timeOfDay || 0.5}
              biome={BIOME_DISPLAY_NAMES[currentBiomeRef.current.biome] || 'Plains'}
            />
          )}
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
          onUpdateInventory={updateInventorySync}
          onSelectSlot={setSelectedHotbarIndex}
        />
      )}

      {/* Ultra-Advanced Build & Flight Studio Modal */}
      {activeModal === 'build' && (
        <BuildMenuModal
          isOpen={true}
          onClose={closeModalToGame}
          isFlying={isFlying}
          onToggleFly={toggleFlightSafe}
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
            updateInventorySync((prev) => {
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
            if (sessionMode === 'multiplayer') {
              if (playerRole !== 'admin') {
                showToast('Spawning vehicles is Admin-only in Global World');
                return;
              }
              networkClientRef.current?.sendVehicleSpawn(type, { x: sx, y: sy, z: sz });
            } else {
              eng.vehicles.spawnVehicle(type, sx, sy, sz, eng.cameraYaw);
            }
            showToast(`Spawned ${type} ahead — Press [E] near it to drive`);
          }}
          onSpawnMob={(type) => {
            const eng = engineRef.current;
            if (!eng) return;
            const sx = eng.playerPos.x - Math.sin(eng.cameraYaw) * 4;
            const sz = eng.playerPos.z - Math.cos(eng.cameraYaw) * 4;
            const sy = Math.max(eng.playerPos.y, eng.world.findHighestSolidY(Math.floor(sx), Math.floor(sz)) + 1);
            if (sessionMode === 'multiplayer') {
              if (playerRole !== 'admin') {
                showToast('Spawning entities is Admin-only in Global World');
                return;
              }
              networkClientRef.current?.sendSpawnMob(type, { x: sx, y: sy, z: sz });
            } else {
              eng.entities.spawnMob(type, sx, sy, sz);
            }
            unlockAdvancement('life_creator');
            showToast(`Spawned ${type.replace('_', ' ')}`);
          }}
          onLaunchBossChallenge={(boss) => {
            const eng = engineRef.current;
            if (!eng) return;
            if (sessionMode === 'multiplayer' && playerRole !== 'admin') {
              showToast('Boss Arena is Admin-only in Global World');
              return;
            }
            const arena = STRUCTURES.find((s) => s.id === 'boss_arena');
            const ox = Math.floor(eng.playerPos.x) - 8;
            const oz = Math.floor(eng.playerPos.z) - 8;
            const oy = Math.max(20, Math.floor(eng.playerPos.y) - 1);
            if (arena) {
              placeStructure(eng.world, ox, oy, oz, arena, (history) => {
                pushUndo(history);
                if (sessionMode === 'multiplayer' && history.length > 0) {
                  networkClientRef.current?.sendBlockBatch(
                    history.map((c) => ({ x: c.x, y: c.y, z: c.z, type: c.newType, oldType: c.oldType })),
                    'worldedit'
                  );
                }
              });
            }
            eng.playerPos.set(ox + 8.5, oy + 1.2, oz + 2.5);
            eng.playerVel.set(0, 0, 0);
            scratchRef.current.fallPeakY = oy + 1.2;
            const bossY = boss === 'ender_dragon' ? oy + 12 : boss === 'wither' ? oy + 7 : oy + 1.5;
            if (sessionMode === 'multiplayer') {
              networkClientRef.current?.sendSpawnMob(boss, { x: ox + 8.5, y: bossY, z: oz + 12.5 });
            } else {
              eng.entities.spawnMob(boss, ox + 8.5, bossY, oz + 12.5);
            }
            soundsRef.current.playMobSound(boss);
            showToast(`⚔️ ${boss.replace('_', ' ').toUpperCase()} ARENA ENGAGED!`);
          }}
          onEquipMythicKit={() => {
            if (sessionMode === 'multiplayer') {
              networkClientRef.current?.sendEquipMythicKit();
            }
            updateInventorySync((prev) => {
              const next = [...prev];
              next[0] = { id: 'lightning_trident', count: 1, durability: ITEM_MAX_DURABILITY.lightning_trident, maxDurability: ITEM_MAX_DURABILITY.lightning_trident };
              next[1] = { id: 'fire_staff', count: 1, durability: ITEM_MAX_DURABILITY.fire_staff, maxDurability: ITEM_MAX_DURABILITY.fire_staff };
              next[2] = { id: 'grappling_hook', count: 1, durability: ITEM_MAX_DURABILITY.grappling_hook, maxDurability: ITEM_MAX_DURABILITY.grappling_hook };
              next[3] = { id: 'diamond_sword', count: 1, durability: ITEM_MAX_DURABILITY.diamond_sword, maxDurability: ITEM_MAX_DURABILITY.diamond_sword };
              next[4] = { id: 'diamond_pickaxe', count: 1, durability: ITEM_MAX_DURABILITY.diamond_pickaxe, maxDurability: ITEM_MAX_DURABILITY.diamond_pickaxe };
              next[5] = { id: 'bow', count: 1, durability: ITEM_MAX_DURABILITY.bow, maxDurability: ITEM_MAX_DURABILITY.bow };
              next[6] = { id: 'arrow', count: 64 };
              next[7] = { id: 'golden_apple', count: 8 };
              next[8] = { id: 'totem_of_undying', count: 1 };
              return next;
            }, { markDirty: sessionMode !== 'multiplayer' });
            showToast('⚡ Equipped Mythic Boss Hunter Kit!');
          }}
          waypoints={waypoints}
          onSaveWaypoint={(name) => {
            const eng = engineRef.current;
            if (!eng) return;
            const wp: WorldWaypoint = {
              id: Math.random().toString(36).slice(2, 9),
              name,
              x: eng.playerPos.x,
              y: eng.playerPos.y,
              z: eng.playerPos.z,
            };
            setWaypoints((prev) => [...prev.slice(0, 5), wp]);
            soundsRef.current.playPop();
            showToast(`Saved Waypoint "${name}"`);
          }}
          onTeleportWaypoint={(wp) => {
            const eng = engineRef.current;
            if (!eng) return;
            eng.world.updateChunksAroundPlayer(wp.x, wp.z, gameSettings.renderDistance);
            eng.playerPos.set(wp.x, wp.y + 0.2, wp.z);
            eng.playerVel.set(0, 0, 0);
            scratchRef.current.fallPeakY = wp.y + 0.2;
            soundsRef.current.playWarp();
            eng.entities.spawnParticleBurst(wp.x, wp.y + 1, wp.z, '#a855f7', 18);
            showToast(`✨ Warped to "${wp.name}"`);
          }}
          onDeleteWaypoint={(id) => {
            setWaypoints((prev) => prev.filter((w) => w.id !== id));
          }}
          undoCount={undoStack.length}
          redoCount={redoStack.length}
          onUndo={handleUndo}
          onRedo={handleRedo}
        />
      )}

      {/* 3x3 Crafting Table Modal */}
      {activeModal === 'crafting_table' && (
        <CraftingTableModal
          isOpen={true}
          onClose={closeModalToGame}
          inventory={inventory}
          onUpdateInventory={updateInventorySync}
        />
      )}

      {/* Furnace Modal (kept mounted with React.memo to preserve smelting state at zero closed-state cost) */}
      <FurnaceModal
        isOpen={activeModal === 'furnace'}
        onClose={closeModalToGame}
        inventory={inventory}
        onUpdateInventory={updateInventorySync}
        isMultiplayer={sessionMode === 'multiplayer'}
        serverContainer={serverFurnaceContainer}
        onServerFurnaceInsert={(slotIndex, targetSlot) => {
          const coord = activeContainerCoord;
          if (!coord) return;
          flushPlayerStateImmediate();
          networkClientRef.current?.sendContainerAction({
            x: coord.x,
            y: coord.y,
            z: coord.z,
            action: 'furnace_insert',
            slotIndex,
            targetSlot,
          });
        }}
        onServerFurnaceTake={(targetSlot) => {
          const coord = activeContainerCoord;
          if (!coord) return;
          flushPlayerStateImmediate();
          networkClientRef.current?.sendContainerAction({
            x: coord.x,
            y: coord.y,
            z: coord.z,
            action: 'furnace_take',
            targetSlot,
          });
        }}
        onServerFurnaceCollect={() => {
          const coord = activeContainerCoord;
          if (!coord) return;
          flushPlayerStateImmediate();
          networkClientRef.current?.sendContainerAction({
            x: coord.x,
            y: coord.y,
            z: coord.z,
            action: 'furnace_collect',
          });
        }}
      />

      {/* Chest / Cabinet / Shelf Modal */}
      {activeModal === 'chest' && (
        <ChestModal
          isOpen={true}
          kind={activeContainerKind}
          onClose={closeModalToGame}
          inventory={inventory}
          onUpdateInventory={updateInventorySync}
          chestSlots={
            chestMap[activeChestKey] ||
            new Array(activeContainerKind === 'shelf' ? 9 : 27).fill(null)
          }
          onUpdateChestSlots={(slots) => {
            if (sessionMode === 'singleplayer') {
              setChestMap((prev) => ({ ...prev, [activeChestKey]: slots }));
            }
          }}
          isMultiplayer={sessionMode === 'multiplayer'}
          onServerChestQuickTake={(slotIndex) => {
            if (!activeContainerCoord) return;
            flushPlayerStateImmediate();
            networkClientRef.current?.sendContainerAction({
              x: activeContainerCoord.x,
              y: activeContainerCoord.y,
              z: activeContainerCoord.z,
              action: 'chest_click',
              slotIndex,
            });
          }}
          onServerChestMove={(fromIndex, slotIndex) => {
            if (!activeContainerCoord) return;
            networkClientRef.current?.sendContainerAction({
              x: activeContainerCoord.x,
              y: activeContainerCoord.y,
              z: activeContainerCoord.z,
              action: 'chest_move',
              fromIndex,
              slotIndex,
            });
          }}
          onServerChestSwapWithInv={(slotIndex, chestSlotIndex, target) => {
            if (!activeContainerCoord) return;
            flushPlayerStateImmediate();
            networkClientRef.current?.sendContainerAction({
              x: activeContainerCoord.x,
              y: activeContainerCoord.y,
              z: activeContainerCoord.z,
              action: 'chest_swap_with_inv',
              slotIndex,
              chestSlotIndex,
              targetSlot: target,
            });
          }}
          onServerChestDeposit={(slotIndex) => {
            if (!activeContainerCoord) return;
            flushPlayerStateImmediate();
            networkClientRef.current?.sendContainerAction({
              x: activeContainerCoord.x,
              y: activeContainerCoord.y,
              z: activeContainerCoord.z,
              action: 'chest_deposit',
              slotIndex,
            });
          }}
        />
      )}

      {/* Pause Menu */}
      {activeModal === 'pause' && (
        <PauseMenu
          isOpen={true}
          onResume={closeModalToGame}
          isMuted={isMuted}
          onToggleMute={() => setIsMuted((m) => !m)}
          onSaveWorld={handleSaveWorld}
          onLoadWorld={handleLoadWorld}
          hasSavedWorld={hasSavedWorld}
          onOpenAdvancements={() => setActiveModal('advancements')}
          onOpenSettings={() => setActiveModal('settings')}
          onOpenCustomization={() => {
            setActiveModal('none');
            setCustomizationError(null);
            setCustomizationModalOpen(true);
          }}
          onTriggerEmote={(em) => triggerEmoteRef.current(em)}
          onQuitToTitle={() => {
            setActiveContainerCoord(null);
            setServerFurnaceContainer(null);
            if (sessionMode === 'multiplayer') {
              flushPlayerStateImmediate();
              mpStateReadyRef.current = false;
              void networkClientRef.current?.disconnect();
              networkClientRef.current = null;
              clearRemotePlayers();
              if (engineRef.current) {
                engineRef.current.entities.clearAll();
                engineRef.current.entities.isMultiplayer = false;
                engineRef.current.vehicles.clearAll();
                engineRef.current.weather.disableLocalThunder = false;
              }
              setSessionMode('singleplayer');
              setPlayerRole('player');
              setNetworkStatus('disconnected');
              setChatMessages([]);
              setOnlinePlayers([]);
              setKillFeed([]);
              setPvpKills(0);
              setPvpDeaths(0);
              setPvpDeathInfo(null);
              setIsRespawningMp(false);
              setSpawnProtectionSec(0);
              spawnProtectedUntilRef.current = 0;
              lastSpawnProtSecRef.current = 0;
              setIsChatOpen(false);
              setIsPlayersOpen(false);
              setUnreadChatCount(0);
              setRequiresCustomization(false);
              setCustomizationModalOpen(false);
              setCustomizationError(null);
              setCustomizationSaving(false);
              setPlayerAccountKey(null);
            } else {
              handleSaveWorld();
            }
            setActiveModal('none');
            setGameState('title');
          }}
          gameMode={gameMode}
          onChangeGameMode={(m) => {
            if (sessionMode === 'multiplayer' && playerRole !== 'admin') {
              showToast('Only Admins can change game mode in Global World');
              return;
            }
            setGameMode(m);
            const fly = m === 'creative' || m === 'spectator';
            setIsFlying(fly);
            if (sessionMode === 'multiplayer') {
              networkClientRef.current?.sendAdminMode(m, fly);
            }
            showToast(`Switched to ${m.toUpperCase()} mode`);
          }}
          sessionMode={sessionMode}
          playerRole={playerRole}
        />
      )}

      {/* Advancements Modal */}
      {activeModal === 'advancements' && (
        <AdvancementsModal
          isOpen={true}
          onClose={() => setActiveModal('pause')}
          advancements={advancements}
        />
      )}

      {/* Settings Modal */}
      {activeModal === 'settings' && (
        <SettingsModal
          settings={gameSettings}
          graphicsPrefs={graphicsPrefs}
          graphicsRecommendation={graphicsRecommendation}
          deviceCapabilities={deviceCaps}
          onSelectGraphicsPreset={handleSelectGraphicsPreset}
          onUpdateGraphicsOverrides={handleUpdateGraphicsOverrides}
          onResetGraphics={handleResetGraphicsToRecommended}
          onUpdateSettings={(newSettings) => {
            if (newSettings.weather !== undefined && sessionMode === 'multiplayer') {
              if (playerRole !== 'admin') {
                showToast('Changing global weather is Admin-only in Global World');
                const { weather: _ignored, ...rest } = newSettings;
                if (Object.keys(rest).length > 0) {
                  setGameSettings((prev) => ({ ...prev, ...rest }));
                }
                return;
              }
              networkClientRef.current?.sendAdminWeather(newSettings.weather);
            }
            if (newSettings.renderDistance !== undefined) {
              handleUpdateGraphicsOverrides({ renderDistance: newSettings.renderDistance });
            }
            if (newSettings.graphicsPreset !== undefined) {
              handleSelectGraphicsPreset(normalizePresetId(newSettings.graphicsPreset, 'medium'));
            }
            setGameSettings((prev) => ({ ...prev, ...newSettings }));
          }}
          flightConfig={flightConfig}
          onUpdateFlightConfig={(patch) => setFlightConfig((prev) => ({ ...prev, ...patch }))}
          buildConfig={buildConfig}
          onUpdateBuildConfig={(patch) => setBuildConfig((prev) => ({ ...prev, ...patch }))}
          onClose={closeModalToGame}
          onSetTime={(t) => {
            if (sessionMode === 'multiplayer') {
              if (playerRole !== 'admin') {
                showToast('Changing world time is Admin-only in Global World');
                return;
              }
              networkClientRef.current?.sendAdminTime(t);
            } else {
              engineRef.current?.sky.setTimeOfDay(t);
            }
            unlockAdvancement('time_lord');
          }}
        />
      )}

      {/* Sleeping Bed Overlay */}
      {gameState === 'playing' && isSleeping && (
        <div className="fixed inset-0 z-40 bg-indigo-950/55 backdrop-blur-[2px] flex flex-col items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] text-white pointer-events-auto overflow-y-auto">
          <div className="bg-stone-950/90 border border-indigo-400/50 rounded-lg px-4 py-4 sm:px-6 sm:py-5 max-w-sm w-full max-h-[92dvh] overflow-y-auto text-center shadow-2xl space-y-2.5 sm:space-y-3 my-auto">
            <h2 className="text-base sm:text-lg font-bold tracking-wider uppercase text-indigo-200">
              Sleeping in Bed
            </h2>
            {sessionMode === 'multiplayer' && sleepVoteState ? (
              <div className="space-y-1">
                <p className="text-xs text-stone-300">
                  {sleepVoteState.sleepingCount} / {sleepVoteState.requiredCount} players sleeping ({sleepVoteState.percentage}% required to skip night)
                </p>
                {sleepVoteState.sleepers.length > 0 && (
                  <p className="text-[11px] text-indigo-300">
                    Sleepers: {sleepVoteState.sleepers.join(', ')}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-stone-300">Passing the night until dawn...</p>
            )}
            <button
              type="button"
              onClick={() => {
                standUpFromSeatOrBed();
                tryLockPointer();
              }}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 border border-indigo-300/60 rounded text-xs font-bold uppercase tracking-wider cursor-pointer"
            >
              Leave Bed
            </button>
          </div>
        </div>
      )}

      {/* Death Screen */}
      {gameState === 'dead' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-red-950/80 backdrop-blur-md p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] text-white text-center overflow-y-auto">
          <div className="max-w-md w-full max-h-[92dvh] overflow-y-auto bg-stone-900 border-4 border-red-600 rounded-lg p-4 sm:p-6 shadow-2xl my-auto">
            <h1 className="text-2xl sm:text-4xl font-extrabold text-red-500 mb-2 tracking-widest">YOU DIED!</h1>
            {sessionMode === 'multiplayer' && pvpDeathInfo ? (
              <div className="mb-5 space-y-1">
                <p className="text-sm text-rose-200 font-semibold">
                  Eliminated by <span className="text-amber-300 font-bold">{pvpDeathInfo.killerName}</span>
                  {pvpDeathInfo.weaponName ? ` using ${pvpDeathInfo.weaponName}` : ''}
                </p>
                <p className="text-xs text-stone-400 font-mono">
                  PvP Record: {pvpKills} Kills · {pvpDeaths} Deaths
                </p>
              </div>
            ) : (
              <p className="text-stone-400 text-sm mb-6">Score: {playerStats.level * 100}</p>
            )}
            <button
              disabled={sessionMode === 'multiplayer' && isRespawningMp}
              onClick={() => {
                if (sessionMode === 'multiplayer') {
                  if (networkClientRef.current?.isConnected()) {
                    setIsRespawningMp(true);
                    networkClientRef.current.sendPvpRespawn();
                  } else {
                    const eng = engineRef.current;
                    if (eng) {
                      const safe = eng.world.findSafeDryLandSpawn(0, 0);
                      eng.playerPos.set(safe.x + 0.5, safe.y + 1.6, safe.z + 0.5);
                      eng.playerVel.set(0, 0, 0);
                      scratchRef.current.fallPeakY = safe.y + 1.6;
                    }
                    setPvpDeathInfo(null);
                    setPlayerStats((p) => ({ ...p, health: p.maxHealth, hunger: p.maxHunger, oxygen: p.maxOxygen }));
                    setGameState('playing');
                    tryLockPointer();
                  }
                } else {
                  const eng = engineRef.current;
                  if (eng && respawnPoint) {
                    let spawnedAtBed = false;
                    if (isBedBlock(eng.world.getBlock(respawnPoint.bedX, respawnPoint.bedY, respawnPoint.bedZ))) {
                      const offsets: [number, number, number][] = [
                        [0, 1, 0],
                        [1, 0, 0],
                        [-1, 0, 0],
                        [0, 0, 1],
                        [0, 0, -1],
                        [1, 0, 1],
                        [-1, 0, -1],
                      ];
                      for (const [ox, oy, oz] of offsets) {
                        const cx = respawnPoint.bedX + ox;
                        const cy = respawnPoint.bedY + oy;
                        const cz = respawnPoint.bedZ + oz;
                        const feet = eng.world.getBlock(cx, cy, cz);
                        const head = eng.world.getBlock(cx, cy + 1, cz);
                        const below = eng.world.getBlock(cx, cy - 1, cz);
                        if (!BLOCK_DEFS[feet]?.isSolid && !BLOCK_DEFS[head]?.isSolid && below !== BlockType.LAVA && (BLOCK_DEFS[below]?.isSolid || oy === 1)) {
                          eng.playerPos.set(cx + 0.5, cy + 0.1, cz + 0.5);
                          eng.playerVel.set(0, 0, 0);
                          scratchRef.current.fallPeakY = cy + 0.1;
                          spawnedAtBed = true;
                          break;
                        }
                      }
                    }
                    if (!spawnedAtBed) {
                      setRespawnPoint(null);
                      const safe = eng.world.findSafeDryLandSpawn(0, 0);
                      eng.playerPos.set(safe.x + 0.5, safe.y + 1.6, safe.z + 0.5);
                      eng.playerVel.set(0, 0, 0);
                      scratchRef.current.fallPeakY = safe.y + 1.6;
                      showToast('Your home bed was missing or obstructed; respawning at world spawn.');
                    }
                    setPlayerStats((p) => ({ ...p, health: p.maxHealth, hunger: p.maxHunger, oxygen: p.maxOxygen }));
                    setGameState('playing');
                    tryLockPointer();
                  } else {
                    handleStartGame(gameMode, eng?.world.seed || 7391542);
                  }
                }
              }}
              className="w-full py-3 bg-red-700 hover:bg-red-600 disabled:opacity-60 border-2 border-red-400 rounded font-bold uppercase tracking-wider text-sm cursor-pointer"
            >
              {sessionMode === 'multiplayer'
                ? isRespawningMp
                  ? 'Respawning...'
                  : 'Respawn in Global World'
                : 'Respawn'}
            </button>
          </div>
        </div>
      )}

      {/* Character Creator / Customization Studio */}
      <CharacterCreatorModal
        open={customizationModalOpen}
        mandatory={sessionMode === 'multiplayer' && requiresCustomization}
        initialProfile={playerCustomization}
        unlockContext={{
          level: playerStats.level,
          kills: pvpKills,
          role: playerRole,
          seasonActive: mpSeasonActive,
        }}
        accountKey={playerAccountKey}
        saving={customizationSaving}
        serverError={customizationError}
        onSave={(profile) => {
          if (sessionMode === 'multiplayer' && networkClientRef.current) {
            setCustomizationSaving(true);
            setCustomizationError(null);
            const sent = networkClientRef.current.sendSaveCustomization(profile);
            if (!sent) {
              setCustomizationSaving(false);
              setCustomizationError('Not connected to server. Please try again.');
            }
          } else {
            setPlayerCustomization(profile);
            saveLocalCustomization(profile);
            engineRef.current?.playerModel.applyCustomization(profile);
            setCustomizationError(null);
            setCustomizationModalOpen(false);
            showToast(`Saved look for ${profile.displayName}`);
            if (gameState === 'playing') {
              tryLockPointer();
            }
          }
        }}
        onClose={
          sessionMode === 'multiplayer' && requiresCustomization
            ? undefined
            : () => {
                setCustomizationError(null);
                setCustomizationModalOpen(false);
              }
        }
      />
    </div>
  );
}
