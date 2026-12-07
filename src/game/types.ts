/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';

export enum BlockType {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  COBBLESTONE = 4,
  OAK_WOOD = 5,
  OAK_LEAVES = 6,
  SAND = 7,
  GRAVEL = 8,
  WATER = 9,
  GLASS = 10,
  BEDROCK = 11,
  OAK_PLANKS = 12,
  BRICKS = 13,
  COAL_ORE = 14,
  IRON_ORE = 15,
  GOLD_ORE = 16,
  DIAMOND_ORE = 17,
  CRAFTING_TABLE = 18,
  FURNACE = 19,
  CHEST = 20,
  BOOKSHELF = 21,
  TNT = 22,
  OBSIDIAN = 23,
  SNOW = 24,
  ICE = 25,
  CACTUS = 26,
  CLAY = 27,
  MOSSY_COBBLESTONE = 28,
  TORCH = 29,
  LAVA = 30,
  WHITE_CONCRETE = 31,
  BLACK_CONCRETE = 32,
  YELLOW_CONCRETE = 33,
  RED_CONCRETE = 34,
  STONE_BRICKS = 35,
  CRACKED_STONE_BRICKS = 36,
  SMOOTH_STONE = 37,
  IRON_BLOCK = 38,
  GOLD_BLOCK = 39,
  DIAMOND_BLOCK = 40,
  EMERALD_BLOCK = 41,
  LAPIS_BLOCK = 42,
  REDSTONE_BLOCK = 43,
  COAL_BLOCK = 44,
  SLIME_BLOCK = 45,
  HONEY_BLOCK = 46,
  REDSTONE_ORE = 47,
  LANTERN = 48,
  SOUL_LANTERN = 49,
  CANDLE = 50,
  SOUL_CANDLE = 51,
  REDSTONE_LAMP = 52,
  SEA_LANTERN = 53,
  GLOWSTONE = 54,
  QUARTZ_BLOCK = 55,
  SANDSTONE = 56,
  RED_SANDSTONE = 57,
  STAINED_GLASS_CYAN = 58,
  STAINED_GLASS_RED = 59,
  STAINED_GLASS_WHITE = 60,
  OAK_LOG = 61,
  POPPY = 62,
  DANDELION = 63,
  BLUE_ORCHID = 64,
  NETHERRACK = 65,
}

export type ItemId =
  | 'wooden_sword'
  | 'wooden_pickaxe'
  | 'wooden_axe'
  | 'wooden_shovel'
  | 'stone_sword'
  | 'stone_pickaxe'
  | 'stone_axe'
  | 'stone_shovel'
  | 'iron_sword'
  | 'iron_pickaxe'
  | 'iron_axe'
  | 'iron_shovel'
  | 'diamond_sword'
  | 'diamond_pickaxe'
  | 'diamond_axe'
  | 'diamond_shovel'
  | 'stick'
  | 'coal'
  | 'iron_ingot'
  | 'gold_ingot'
  | 'diamond'
  | 'apple'
  | 'bread'
  | 'cooked_beef'
  | 'raw_beef'
  | 'string'
  | 'feather'
  | 'gunpowder'
  | 'leather'
  | 'torch'
  | 'shield'
  | 'bow'
  | 'arrow'
  | 'ender_pearl'
  | 'eye_of_ender'
  | 'dragon_egg'
  | 'nether_star'
  | 'totem_of_undying'
  | 'lightning_trident'
  | 'fire_staff'
  | 'grappling_hook'
  | 'golden_apple'
  | 'bucket'
  | 'water_bucket'
  | 'lava_bucket'
  | 'grass'
  | 'dirt'
  | 'stone'
  | 'cobblestone'
  | 'oak_wood'
  | 'oak_leaves'
  | 'sand'
  | 'gravel'
  | 'glass'
  | 'bedrock'
  | 'oak_planks'
  | 'bricks'
  | 'crafting_table'
  | 'furnace'
  | 'chest'
  | 'bookshelf'
  | 'tnt'
  | 'obsidian'
  | 'snow'
  | 'ice'
  | 'cactus'
  | 'clay'
  | 'mossy_cobblestone'
  | (string & {});

export interface ItemStack {
  id: ItemId;
  count: number;
  durability?: number;
  maxDurability?: number;
}

export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator' | 'hardcore';

export type CameraMode = 'first-person' | 'third-person-back' | 'third-person-front';

export type WeatherType = 'clear' | 'rain' | 'thunder' | 'snow' | 'fog';

export type SeasonType = 'spring' | 'summer' | 'autumn' | 'winter';

export type VehicleType = 'car' | 'bike' | 'boat';

export type ProjectileKind =
  | 'arrow'
  | 'mob_arrow'
  | 'player_fireball'
  | 'dragon_fireball'
  | 'wither_skull'
  | 'sonic_boom'
  | 'ender_pearl';

export interface PlayerStats {
  health: number;
  maxHealth: number;
  hunger: number;
  maxHunger: number;
  saturation: number;
  oxygen: number;
  maxOxygen: number;
  experience: number;
  level: number;
  armor: number;
}

export type MobType =
  | 'pig'
  | 'cow'
  | 'sheep'
  | 'chicken'
  | 'zombie'
  | 'skeleton'
  | 'creeper'
  | 'spider'
  | 'enderman'
  | 'ender_dragon'
  | 'wither'
  | 'warden'
  | 'iron_golem';

export interface MobEntity {
  id: string;
  type: MobType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  isHostile: boolean;
  attackCooldown: number;
  stateTimer: number;
  targetX?: number;
  targetZ?: number;
  targetPlayer?: boolean;
  provoked?: boolean;
}

export interface ArrowEntity {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fromPlayer: boolean;
  lifetime: number;
}

export interface EnderPearlEntity {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  lifetime: number;
  onLand: (pos: THREE.Vector3) => void;
}

export interface DragonFireballEntity {
  id: string;
  kind: 'dragon_fireball' | 'wither_skull' | 'player_fireball' | 'sonic_boom';
  fromPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  damage: number;
  lifetime: number;
}

export interface WorldWaypoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface BlockDef {
  id: BlockType;
  name: string;
  itemId: ItemId;
  isSolid: boolean;
  isTransparent: boolean;
  hardness: number;
  topTile: number;
  sideTile: number;
  bottomTile: number;
  soundType: 'stone' | 'wood' | 'grass' | 'gravel' | 'glass' | 'sand' | 'wool';
  requiredTool?: 'pickaxe' | 'axe' | 'shovel';
  dropsSelf?: boolean;
  dropItem?: ItemId;
}

export type BuildBrushMode =
  | 'single'
  | 'cube3'
  | 'sphere3'
  | 'sphere5'
  | 'wall3x3'
  | 'floor5x5'
  | 'column4'
  | 'cylinder5'
  | 'dome7'
  | 'highway'
  | 'demolish'
  | 'tntCluster';

export type SymmetryMode = 'none' | 'x' | 'z' | 'xz';

export interface FlightConfig {
  speedMultiplier: 0.5 | 1 | 2 | 4;
  hoverLock: boolean;
  bankRoll: boolean;
  dynamicFov: boolean;
}

export interface BuildConfig {
  brushMode: BuildBrushMode;
  symmetry: SymmetryMode;
  symmetryAnchor: { x: number; z: number } | null;
  replaceMode: boolean;
  reachDistance: number;
  wandMode: boolean;
  pos1: { x: number; y: number; z: number } | null;
  pos2: { x: number; y: number; z: number } | null;
}

export interface BlockChange {
  x: number;
  y: number;
  z: number;
  oldType: BlockType;
  newType: BlockType;
}

export interface GameSettings {
  fov: number;
  renderDistance: number;
  graphicsPreset: 'low' | 'medium' | 'high' | 'ultra' | 'cinematic';
  soundVolume: number;
  musicVolume: number;
  weatherVolume: number;
  weather: WeatherType;
  season: SeasonType;
  isAutoDayNight: boolean;
  windSway: boolean;
  cameraMode: CameraMode;
  mouseSensitivity: number;
}

export type SessionMode = 'singleplayer' | 'multiplayer';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type PlayerRole = 'player' | 'admin';

export interface RemotePlayerState {
  sessionId: string;
  nickname: string;
  role: PlayerRole;
  gameMode: GameMode;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSneaking: boolean;
  isMining: boolean;
  isFlying: boolean;
  isSprinting?: boolean;
  isDashing?: boolean;
  isSwimming?: boolean;
  isBlocking?: boolean;
  isOverdrive?: boolean;
  hasArmor: boolean;
  hasHelmet: boolean;
  heldItem: string;
  health: number;
  kills: number;
  deaths: number;
  isDead: boolean;
  isSpawnProtected: boolean;
}

export interface RemoteMobState {
  id: string;
  type: MobType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  health: number;
  maxHealth: number;
  isHostile: boolean;
  hurtSeq: number;
}

export interface RemoteProjectileState {
  id: string;
  kind: ProjectileKind;
  ownerSessionId: string;
  fromPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface RemoteItemDropState {
  id: string;
  itemId: string;
  count: number;
  durability: number;
  maxDurability: number;
  x: number;
  y: number;
  z: number;
}

export interface RemoteVehicleState {
  id: string;
  type: VehicleType;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  driverSessionId: string;
}

export interface ContainerStateInbound {
  x: number;
  y: number;
  z: number;
  kind: 'chest' | 'furnace';
  slots: (ItemStack | null)[];
  burnTime?: number;
  maxBurnTime?: number;
  cookTime?: number;
  maxCookTime?: number;
}

export interface MoveOutboundPayload {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isMoving: boolean;
  isSneaking: boolean;
  isMining: boolean;
  isFlying: boolean;
  isSprinting?: boolean;
  isDashing?: boolean;
  isSwimming?: boolean;
  isBlocking?: boolean;
  oxygen?: number;
  armor?: number;
  heldItem: string;
  hasArmor: boolean;
  hasHelmet: boolean;
}

export interface WelcomeSnapshot {
  sessionId: string;
  roomId: string;
  worldSeed: number;
  timeOfDay: number;
  weather?: WeatherType;
  role: PlayerRole;
  gameMode: GameMode;
  isFlying: boolean;
  spawn: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
  };
  health: number;
  hunger: number;
  oxygen?: number;
  armor?: number;
  level?: number;
  experience?: number;
  kills?: number;
  deaths?: number;
  isDead?: boolean;
  spawnProtectionMs?: number;
  ackedClientInvSeq?: number;
  inventoryJson: string | null;
  waypointsJson?: string | null;
  advancementsJson?: string | null;
  modifiedBlockCount?: number;
}

export type BlockNetworkSource = 'build' | 'vein' | 'gravity' | 'fluid' | 'worldedit' | 'tnt';

export interface NetworkBlockDelta {
  x: number;
  y: number;
  z: number;
  type: BlockType;
}

export interface BlockBatchInboundPayload {
  changes: NetworkBlockDelta[];
  source?: BlockNetworkSource;
  actorSessionId?: string;
  seq?: number;
}

export interface BlockAckInboundPayload {
  seq: number;
  changes: NetworkBlockDelta[];
}

export interface BlockRejectInboundPayload {
  reason?: string;
  changes: { x: number; y: number; z: number }[];
}

export interface ChunkModsInboundPayload {
  blocks: NetworkBlockDelta[];
}

export interface TntPrimedInboundPayload {
  x: number;
  y: number;
  z: number;
  fuseMs: number;
  actorSessionId?: string;
}

export interface TntExplodeInboundPayload {
  x: number;
  y: number;
  z: number;
  radius: number;
  explosionId: number;
}

export interface PvpHitInboundPayload {
  attackerSessionId: string;
  attackerName: string;
  targetSessionId: string;
  targetName: string;
  weaponId: string;
  weaponName: string;
  damage: number;
  newHealth: number;
  maxHealth: number;
  isCrit: boolean;
  blocked?: boolean;
  knockbackX: number;
  knockbackZ: number;
  timestamp: number;
}

export interface PvpDeathInboundPayload {
  victimSessionId: string;
  victimName: string;
  killerSessionId: string | null;
  killerName: string;
  killerKills: number;
  victimDeaths: number;
  weaponId: string;
  weaponName: string;
  timestamp: number;
}

export interface PvpRespawnInboundPayload {
  sessionId: string;
  nickname: string;
  health: number;
  maxHealth: number;
  hunger: number;
  x: number;
  y: number;
  z: number;
  spawnProtectionMs: number;
  timestamp: number;
}

export interface LightningFxInboundPayload {
  tx: number;
  ty: number;
  tz: number;
  actorSessionId?: string;
}

export interface PlayerFxInboundPayload {
  sessionId: string;
  kind: 'dash' | 'grapple' | 'overdrive' | 'eat';
  x: number;
  y: number;
  z: number;
  tx?: number;
  ty?: number;
  tz?: number;
}

export interface MobHitInboundPayload {
  mobId: string;
  mobType?: MobType;
  attackerSessionId: string;
  damage: number;
  killed: boolean;
  newHealth: number;
}

export interface BossDefeatedInboundPayload {
  bossType: MobType;
  killerName: string;
  dropItem?: string;
}

export interface ItemPickupInboundPayload {
  itemId: string;
  count: number;
  durability?: number;
  maxDurability?: number;
}

export interface ContainerClosedInboundPayload {
  x: number;
  y: number;
  z: number;
  reason?: string;
}

export interface KillFeedEntry {
  id: string;
  killerName: string;
  victimName: string;
  weaponName: string;
  isLocalKiller: boolean;
  isLocalVictim: boolean;
  timestamp: number;
}

export interface GlobalChatMessage {
  id: string;
  serverId?: number;
  senderName: string;
  role: PlayerRole | 'system';
  message: string;
  createdAt: number;
  isSystem?: boolean;
}

export interface OnlinePlayerEntry {
  sessionId: string;
  nickname: string;
  role: PlayerRole;
  gameMode: GameMode;
  isFlying: boolean;
  isLocal: boolean;
  health: number;
  kills: number;
  deaths: number;
  isDead: boolean;
  isSpawnProtected: boolean;
}
