/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  X,
  Undo2,
  Redo2,
  Wind,
  Hammer,
  Building2,
  Box,
  Sparkles,
  Copy,
  ClipboardPaste,
  Trash2,
  Maximize2,
  Search,
  Swords,
  MapPin,
} from 'lucide-react';
import { BuildBrushMode, BuildConfig, FlightConfig, ItemId, MobType, SymmetryMode, WorldWaypoint } from '../game/types';
import { getItemIcon } from '../game/textures';
import { CREATIVE_CATALOG_ITEMS, getItemDisplayName } from '../game/constants';
import { STRUCTURES, StructureTemplate } from '../game/blueprints';
import { sounds } from '../game/audio';

interface BuildMenuModalProps {
  isOpen: boolean;
  onClose: () => void;
  isFlying: boolean;
  onToggleFly: () => void;
  flightConfig: FlightConfig;
  onUpdateFlightConfig: (patch: Partial<FlightConfig>) => void;
  buildConfig: BuildConfig;
  onUpdateBuildConfig: (patch: Partial<BuildConfig>) => void;
  onSetSymmetryAnchorHere: () => void;
  onSetWandCorner: (corner: 'pos1' | 'pos2') => void;
  onRegionAction: (op: 'fill' | 'hollow' | 'walls' | 'clear' | 'copy' | 'paste') => void;
  clipboardCount: number;
  onSelectStructure: (template: StructureTemplate) => void;
  onSelectCreativeItem: (itemId: ItemId) => void;
  onSpawnDriveableVehicle: (type: 'car' | 'bike' | 'boat') => void;
  onSpawnMob: (type: MobType) => void;
  onLaunchBossChallenge: (boss: 'ender_dragon' | 'wither' | 'warden') => void;
  onEquipMythicKit: () => void;
  waypoints: WorldWaypoint[];
  onSaveWaypoint: (name: string) => void;
  onTeleportWaypoint: (wp: WorldWaypoint) => void;
  onDeleteWaypoint: (id: string) => void;
  undoCount: number;
  redoCount: number;
  onUndo: () => void;
  onRedo: () => void;
}

const BRUSHES: { id: BuildBrushMode; name: string; desc: string; icon: string }[] = [
  { id: 'single', name: 'Single Block', desc: 'Precision 1x1 placement & mining', icon: '🧱' },
  { id: 'cube3', name: '3x3x3 Cube', desc: '27-block solid cubic brush', icon: '🧊' },
  { id: 'sphere3', name: 'Sphere R2', desc: 'Compact organic stone/terrain sphere', icon: '⚪' },
  { id: 'sphere5', name: 'Mega Sphere R3', desc: 'Large 7-wide voxel sphere terraforming', icon: '🌐' },
  { id: 'wall3x3', name: '3x3 Wall', desc: 'Auto-oriented upright wall segment', icon: '🧱' },
  { id: 'floor5x5', name: '5x5 Platform', desc: 'Flat 25-block floor deck', icon: '⬜' },
  { id: 'column4', name: '5-High Pillar', desc: 'Instant vertical architectural column', icon: '🏛️' },
  { id: 'cylinder5', name: 'Tower Cylinder', desc: '5x4 solid cylindrical bastion', icon: '🗼' },
  { id: 'dome7', name: 'Hollow Biodome', desc: 'Radius-4 architectural glass/stone dome', icon: '🔮' },
  { id: 'highway', name: '12m Roadway', desc: '3-wide paved road with center dashes', icon: '🛣️' },
  { id: 'demolish', name: '5x5x5 Demolish', desc: 'Instant terrain & structure clearer', icon: '🧹' },
  { id: 'tntCluster', name: 'TNT Array', desc: '3x3 explosive block array', icon: '💥' },
];

const SYMMETRIES: { id: SymmetryMode; label: string; desc: string }[] = [
  { id: 'none', label: 'Off', desc: 'Standard single placement' },
  { id: 'x', label: 'Mirror X', desc: 'Mirrors east-west across anchor' },
  { id: 'z', label: 'Mirror Z', desc: 'Mirrors north-south across anchor' },
  { id: 'xz', label: '4-Way XZ', desc: 'Four-quadrant radial symmetry' },
];

const MOBS_DATA: {
  type: MobType;
  name: string;
  desc: string;
  icon: string;
}[] = [
  { type: 'pig', name: 'Pig', desc: 'Passive farm animal', icon: '🐷' },
  { type: 'cow', name: 'Cow', desc: 'Drops leather and beef', icon: '🐮' },
  { type: 'sheep', name: 'Sheep', desc: 'Fluffy wool grazer', icon: '🐑' },
  { type: 'chicken', name: 'Chicken', desc: 'Feathered bird', icon: '🐔' },
  { type: 'iron_golem', name: 'Iron Golem', desc: '120 HP guardian ally', icon: '🤖' },
  { type: 'zombie', name: 'Zombie', desc: 'Hostile melee undead', icon: '🧟' },
  { type: 'skeleton', name: 'Skeleton', desc: 'Ranged bone archer', icon: '💀' },
  { type: 'creeper', name: 'Creeper', desc: 'Explosive ambusher', icon: '💥' },
  { type: 'spider', name: 'Spider', desc: 'Fast nocturnal climber', icon: '🕷️' },
  { type: 'enderman', name: 'Enderman', desc: 'Teleporting void walker', icon: '👾' },
  { type: 'ender_dragon', name: 'Ender Dragon', desc: '200 HP fireball boss', icon: '🐉' },
  { type: 'wither', name: 'Wither Boss', desc: '300 HP 3-headed titan', icon: '☠️' },
  { type: 'warden', name: 'Warden', desc: '260 HP sonic boom boss', icon: '🔱' },
];

export const BuildMenuModal: React.FC<BuildMenuModalProps> = ({
  isOpen,
  onClose,
  isFlying,
  onToggleFly,
  flightConfig,
  onUpdateFlightConfig,
  buildConfig,
  onUpdateBuildConfig,
  onSetSymmetryAnchorHere,
  onSetWandCorner,
  onRegionAction,
  clipboardCount,
  onSelectStructure,
  onSelectCreativeItem,
  onSpawnDriveableVehicle,
  onSpawnMob,
  onLaunchBossChallenge,
  onEquipMythicKit,
  waypoints,
  onSaveWaypoint,
  onTeleportWaypoint,
  onDeleteWaypoint,
  undoCount,
  redoCount,
  onUndo,
  onRedo,
}) => {
  const [activeTab, setActiveTab] = useState<'worldedit' | 'flight' | 'blueprints' | 'entities' | 'boss_warps' | 'palette'>('worldedit');
  const [searchQuery, setSearchQuery] = useState('');
  const [waypointName, setWaypointName] = useState('');

  const filteredStructures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return STRUCTURES;
    return STRUCTURES.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
  }, [searchQuery]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return CREATIVE_CATALOG_ITEMS;
    return CREATIVE_CATALOG_ITEMS.filter((item) => getItemDisplayName(item.id).toLowerCase().includes(q));
  }, [searchQuery]);

  if (!isOpen) return null;

  const regionVolume =
    buildConfig.pos1 && buildConfig.pos2
      ? (Math.abs(buildConfig.pos1.x - buildConfig.pos2.x) + 1) *
        (Math.abs(buildConfig.pos1.y - buildConfig.pos2.y) + 1) *
        (Math.abs(buildConfig.pos1.z - buildConfig.pos2.z) + 1)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:p-3 pointer-events-auto select-none"
      onClick={onClose}
    >
      <div
        className="w-[760px] max-w-full sm:max-w-[97vw] max-h-[92dvh] sm:max-h-[90vh] bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl text-stone-100 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3 bg-stone-950/90 border-b border-stone-800 shrink-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <Hammer className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white truncate">Architect & Flight Studio</h2>
              <p className="hidden sm:block text-[11px] text-stone-400">
                WorldEdit brushes, 4-way mirror symmetry, flight dynamics & instant blueprints
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={() => {
                sounds.playPop();
                onUndo();
              }}
              disabled={undoCount === 0}
              className="px-2 py-1.5 sm:px-2.5 rounded bg-stone-800 hover:bg-stone-700 border border-stone-700 text-[11px] sm:text-xs font-bold flex items-center gap-1 disabled:opacity-35 cursor-pointer"
              title="Undo [Z]"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo ({undoCount})
            </button>
            <button
              onClick={() => {
                sounds.playPop();
                onRedo();
              }}
              disabled={redoCount === 0}
              className="px-2 py-1.5 sm:px-2.5 rounded bg-stone-800 hover:bg-stone-700 border border-stone-700 text-[11px] sm:text-xs font-bold flex items-center gap-1 disabled:opacity-35 cursor-pointer"
              title="Redo [Y]"
            >
              <Redo2 className="w-3.5 h-3.5" /> Redo ({redoCount})
            </button>
            <button
              onClick={onClose}
              className="p-2 sm:p-1.5 hover:bg-stone-800 rounded text-stone-400 hover:text-white cursor-pointer"
              aria-label="Close studio"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-2.5 sm:px-4 pt-1.5 sm:pt-2.5 bg-stone-900 border-b border-stone-800 overflow-x-auto shrink-0">
          {[
            { id: 'worldedit', label: 'Brushes & WorldEdit', icon: Hammer },
            { id: 'flight', label: 'Flight Lab', icon: Wind },
            { id: 'blueprints', label: 'Blueprints', icon: Building2 },
            { id: 'entities', label: 'Vehicles & Mobs', icon: Sparkles },
            { id: 'boss_warps', label: 'Bosses & Warps', icon: Swords },
            { id: 'palette', label: 'Block Palette', icon: Box },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  sounds.playPop();
                  setActiveTab(tab.id as typeof activeTab);
                }}
                className={`px-2.5 py-1.5 sm:px-3 sm:py-2 text-[11px] sm:text-xs font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  active
                    ? 'border-emerald-400 text-emerald-300 bg-stone-800/50'
                    : 'border-transparent text-stone-400 hover:text-stone-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-2.5 sm:p-4 space-y-3 sm:space-y-4 min-h-0">
          {activeTab === 'worldedit' && (
            <>
              {/* Reach + Symmetry + Replace Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-stone-950/70 border border-stone-800 rounded p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-stone-300 uppercase">Build Reach Distance</span>
                    <span className="text-emerald-400 font-mono">{buildConfig.reachDistance}m</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={24}
                    step={1}
                    value={buildConfig.reachDistance}
                    onChange={(e) => onUpdateBuildConfig({ reachDistance: Number(e.target.value) })}
                    className="w-full accent-emerald-500"
                  />

                  <div className="flex items-center justify-between pt-1 border-t border-stone-800">
                    <div>
                      <div className="text-xs font-bold text-stone-200">Replace Mode</div>
                      <div className="text-[10px] text-stone-400">Replaces targeted blocks directly instead of stacking</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={buildConfig.replaceMode}
                      onChange={(e) => onUpdateBuildConfig({ replaceMode: e.target.checked })}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </div>
                </div>

                {/* Symmetry Engine */}
                <div className="bg-stone-950/70 border border-stone-800 rounded p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase text-stone-300">Mirror Symmetry [M]</span>
                    <button
                      onClick={onSetSymmetryAnchorHere}
                      className="px-2 py-1 rounded bg-sky-900/60 hover:bg-sky-800/70 border border-sky-600/50 text-[10px] font-bold text-sky-200 cursor-pointer"
                    >
                      Set Anchor Here
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {SYMMETRIES.map((sym) => (
                      <button
                        key={sym.id}
                        onClick={() => {
                          sounds.playPop();
                          onUpdateBuildConfig({ symmetry: sym.id });
                        }}
                        className={`p-1.5 rounded border text-[11px] font-bold cursor-pointer ${
                          buildConfig.symmetry === sym.id
                            ? 'bg-sky-950/80 border-sky-400 text-sky-200'
                            : 'bg-stone-900 border-stone-700 text-stone-400 hover:border-stone-500'
                        }`}
                        title={sym.desc}
                      >
                        {sym.label}
                      </button>
                    ))}
                  </div>
                  <div className="text-[10px] text-stone-400 font-mono">
                    Anchor:{' '}
                    {buildConfig.symmetryAnchor
                      ? `X=${buildConfig.symmetryAnchor.x}, Z=${buildConfig.symmetryAnchor.z}`
                      : 'Not set (auto-sets on anchor click)'}
                  </div>
                </div>
              </div>

              {/* 2-Point WorldEdit Selection Wand */}
              <div className="bg-stone-950/70 border border-stone-800 rounded p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold uppercase text-emerald-300 flex items-center gap-1.5">
                      <Maximize2 className="w-3.5 h-3.5" /> Region Selection & Clipboard
                    </div>
                    <div className="text-[10px] text-stone-400 font-mono">
                      Pos1: {buildConfig.pos1 ? `${buildConfig.pos1.x},${buildConfig.pos1.y},${buildConfig.pos1.z}` : 'None'} · Pos2:{' '}
                      {buildConfig.pos2 ? `${buildConfig.pos2.x},${buildConfig.pos2.y},${buildConfig.pos2.z}` : 'None'}
                      {regionVolume > 0 ? ` · Volume: ${regionVolume} blocks` : ''}
                    </div>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={buildConfig.wandMode}
                      onChange={(e) => onUpdateBuildConfig({ wandMode: e.target.checked })}
                      className="w-4 h-4 accent-emerald-500"
                    />
                    Wand Click Selection
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => onSetWandCorner('pos1')}
                    className="px-2.5 py-1.5 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded text-[11px] font-bold cursor-pointer"
                  >
                    Set Pos1 Here
                  </button>
                  <button
                    onClick={() => onSetWandCorner('pos2')}
                    className="px-2.5 py-1.5 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded text-[11px] font-bold cursor-pointer"
                  >
                    Set Pos2 Here
                  </button>
                  <button
                    onClick={() => onRegionAction('fill')}
                    disabled={!regionVolume}
                    className="px-2.5 py-1.5 bg-emerald-800/80 hover:bg-emerald-700 border border-emerald-500/60 rounded text-[11px] font-bold disabled:opacity-35 cursor-pointer"
                  >
                    Fill Held Block
                  </button>
                  <button
                    onClick={() => onRegionAction('hollow')}
                    disabled={!regionVolume}
                    className="px-2.5 py-1.5 bg-emerald-900/60 hover:bg-emerald-800 border border-emerald-600/50 rounded text-[11px] font-bold disabled:opacity-35 cursor-pointer"
                  >
                    Hollow Box
                  </button>
                  <button
                    onClick={() => onRegionAction('walls')}
                    disabled={!regionVolume}
                    className="px-2.5 py-1.5 bg-amber-900/60 hover:bg-amber-800 border border-amber-600/50 rounded text-[11px] font-bold disabled:opacity-35 cursor-pointer"
                  >
                    Walls
                  </button>
                  <button
                    onClick={() => onRegionAction('clear')}
                    disabled={!regionVolume}
                    className="px-2.5 py-1.5 bg-red-950/70 hover:bg-red-900 border border-red-600/50 rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Clear
                  </button>
                  <button
                    onClick={() => onRegionAction('copy')}
                    disabled={!regionVolume}
                    className="px-2.5 py-1.5 bg-sky-900/70 hover:bg-sky-800 border border-sky-600/50 rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                  <button
                    onClick={() => onRegionAction('paste')}
                    disabled={clipboardCount === 0}
                    className="px-2.5 py-1.5 bg-sky-800/80 hover:bg-sky-700 border border-sky-500/60 rounded text-[11px] font-bold flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                  >
                    <ClipboardPaste className="w-3 h-3" /> Paste ({clipboardCount})
                  </button>
                </div>
              </div>

              {/* Multi-Block Brushes */}
              <div>
                <div className="text-xs font-bold uppercase text-stone-300 mb-2">
                  Active Terrain & Structure Brush
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {BRUSHES.map((brush) => {
                    const active = buildConfig.brushMode === brush.id;
                    return (
                      <button
                        key={brush.id}
                        onClick={() => {
                          sounds.playPop();
                          onUpdateBuildConfig({ brushMode: brush.id });
                        }}
                        className={`p-2.5 rounded border text-left transition-all cursor-pointer ${
                          active
                            ? 'bg-emerald-950/70 border-emerald-400 text-white shadow'
                            : 'bg-stone-800/80 border-stone-700 text-stone-300 hover:border-stone-500'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-bold text-xs">
                          <span>{brush.icon}</span>
                          <span className="truncate">{brush.name}</span>
                        </div>
                        <p className="text-[10px] text-stone-400 mt-1 line-clamp-2">{brush.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {activeTab === 'flight' && (
            <div className="space-y-4">
              <div className="bg-stone-950/70 border border-stone-800 rounded p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-bold text-white">Flight Mode [F / Double-Tap Space]</h3>
                  <p className="text-[11px] sm:text-xs text-stone-400 mt-0.5">
                    3D aerial navigation with instant hover lock and smooth dynamic FOV boost
                  </p>
                </div>
                <button
                  onClick={() => {
                    sounds.playPop();
                    onToggleFly();
                  }}
                  className={`px-3.5 py-2 rounded font-bold text-xs uppercase border cursor-pointer shrink-0 ${
                    isFlying
                      ? 'bg-cyan-700 border-cyan-400 text-white'
                      : 'bg-stone-800 border-stone-600 text-stone-300 hover:border-stone-400'
                  }`}
                >
                  {isFlying ? 'Flight Active' : 'Enable Flight'}
                </button>
              </div>

              <div className="bg-stone-950/70 border border-stone-800 rounded p-3 sm:p-4 space-y-2">
                <div className="flex justify-between items-center gap-2 text-xs font-bold uppercase text-stone-300">
                  <span>Flight Speed Multiplier ([ / ])</span>
                  <span className="text-cyan-400 shrink-0">{flightConfig.speedMultiplier}x</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {([0.5, 1, 2, 4] as const).map((mult) => (
                    <button
                      key={mult}
                      onClick={() => {
                        sounds.playPop();
                        onUpdateFlightConfig({ speedMultiplier: mult });
                      }}
                      className={`py-2 rounded border font-bold text-xs cursor-pointer ${
                        flightConfig.speedMultiplier === mult
                          ? 'bg-cyan-900/70 border-cyan-400 text-white'
                          : 'bg-stone-900 border-stone-700 text-stone-400 hover:border-stone-500'
                      }`}
                    >
                      {mult}x {mult === 0.5 ? 'Precision' : mult === 1 ? 'Standard' : mult === 2 ? 'Turbo' : 'Hyper'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    key: 'hoverLock' as const,
                    title: 'Hover Lock [H]',
                    desc: 'Locks altitude immediately when releasing Space/Shift',
                  },
                  {
                    key: 'dynamicFov' as const,
                    title: 'Dynamic Flight FOV',
                    desc: 'Widens camera FOV smoothly at high airspeed',
                  },
                  {
                    key: 'bankRoll' as const,
                    title: 'Aerodynamic Strafe Tilt',
                    desc: 'Subtle wing roll when strafing mid-air (zero on stop)',
                  },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="bg-stone-950/70 border border-stone-800 rounded p-3 flex items-start justify-between gap-2 cursor-pointer hover:border-stone-600"
                  >
                    <div>
                      <div className="text-xs font-bold text-white">{opt.title}</div>
                      <div className="text-[10px] text-stone-400 mt-1">{opt.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={flightConfig[opt.key]}
                      onChange={(e) => onUpdateFlightConfig({ [opt.key]: e.target.checked })}
                      className="w-4 h-4 accent-cyan-400 mt-0.5"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'blueprints' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search megacity, castle, villa, treehouse..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full min-w-0 bg-stone-950 border border-stone-700 rounded pl-9 pr-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-emerald-500 select-text"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {filteredStructures.map((struct) => (
                  <div
                    key={struct.id}
                    className="bg-stone-950/75 border border-stone-800 hover:border-emerald-500/70 rounded p-3 flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="w-10 h-10 rounded bg-stone-800 border border-stone-700 flex items-center justify-center text-2xl shrink-0">
                        {struct.icon}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold text-white truncate">{struct.name}</h3>
                        <p className="text-[10px] text-stone-400 mt-0.5 line-clamp-2">{struct.description}</p>
                        <div className="text-[10px] font-mono text-stone-500 mt-1">
                          {struct.width}W x {struct.height}H x {struct.depth}D
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        onSelectStructure(struct);
                        onClose();
                      }}
                      className="w-full py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-xs font-bold text-white cursor-pointer"
                    >
                      Build Structure Ahead
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'entities' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-bold uppercase text-amber-300 mb-2">
                  Driveable Vehicles (Press [E] near vehicle to Mount / WASD to Drive)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[
                    { type: 'boat' as const, icon: '🚣', name: 'Water Rowboat', desc: 'Glides smoothly across rivers & oceans' },
                    { type: 'car' as const, icon: '🏎️', name: 'Offroader Car', desc: '4-wheel land cruiser with 1-block climb' },
                    { type: 'bike' as const, icon: '🏍️', name: 'Dirt Motorcycle', desc: 'High-speed agile bike with lean steering' },
                  ].map((v) => (
                    <div key={v.type} className="bg-stone-950/75 border border-stone-800 rounded p-3 flex flex-col justify-between">
                      <div>
                        <div className="text-2xl mb-1">{v.icon}</div>
                        <div className="text-xs font-bold text-white">{v.name}</div>
                        <p className="text-[10px] text-stone-400 mt-0.5">{v.desc}</p>
                      </div>
                      <button
                        onClick={() => {
                          onSpawnDriveableVehicle(v.type);
                          onClose();
                        }}
                        className="mt-2.5 w-full py-1.5 rounded bg-amber-700 hover:bg-amber-600 text-xs font-bold text-white cursor-pointer"
                      >
                        Spawn {v.name}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase text-emerald-300 mb-2">Mob, Guardian & Boss Spawner</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {MOBS_DATA.map((mob) => (
                    <button
                      key={mob.type}
                      onClick={() => {
                        onSpawnMob(mob.type);
                        onClose();
                      }}
                      className="bg-stone-950/75 hover:bg-stone-800 border border-stone-800 hover:border-emerald-500 rounded p-2.5 flex flex-col items-center text-center cursor-pointer"
                    >
                      <span className="text-2xl mb-1">{mob.icon}</span>
                      <span className="text-xs font-bold text-white">{mob.name}</span>
                      <span className="text-[9px] text-stone-400 mt-0.5 line-clamp-2">{mob.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'boss_warps' && (
            <div className="space-y-4">
              {/* Mythic Loadout + Boss Rush Arena */}
              <div className="bg-stone-950/85 border border-purple-500/40 rounded-lg p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase text-purple-300 flex items-center gap-1.5">
                      <Swords className="w-4 h-4" /> Ultra Boss Rush & Mythic Arsenal
                    </h3>
                    <p className="text-[11px] text-stone-400 mt-0.5">
                      Equip Storm Trident, Hellfire Staff, Grapple Hook & Totem, or summon an Obsidian Colosseum + Boss
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      sounds.playLevelUp();
                      onEquipMythicKit();
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white cursor-pointer"
                  >
                    ⚡ Equip Mythic Hunter Kit
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[
                    {
                      id: 'ender_dragon' as const,
                      title: 'Dragon Colosseum',
                      sub: '200 HP Aerial Fireball Boss',
                      icon: '🐉',
                      cls: 'bg-purple-800/80 hover:bg-purple-700 border-purple-400/50',
                    },
                    {
                      id: 'wither' as const,
                      title: 'Wither Citadel',
                      sub: '300 HP 3-Headed Skull Titan',
                      icon: '☠️',
                      cls: 'bg-rose-800/80 hover:bg-rose-700 border-rose-400/50',
                    },
                    {
                      id: 'warden' as const,
                      title: 'Warden Sanctum',
                      sub: '260 HP Sonic Boom Boss',
                      icon: '🔱',
                      cls: 'bg-cyan-800/80 hover:bg-cyan-700 border-cyan-400/50',
                    },
                  ].map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        onLaunchBossChallenge(b.id);
                        onClose();
                      }}
                      className={`p-3 rounded border text-left transition-colors cursor-pointer ${b.cls}`}
                    >
                      <div className="text-xl mb-1">{b.icon}</div>
                      <div className="text-xs font-bold text-white">Arena + {b.title}</div>
                      <div className="text-[10px] text-white/75 mt-0.5">{b.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* World Waypoints Teleport System */}
              <div className="bg-stone-950/85 border border-sky-500/35 rounded-lg p-3.5 space-y-3">
                <div>
                  <h3 className="text-xs font-bold uppercase text-sky-300 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4" /> World Waypoints & Instant Warp ({waypoints.length}/6)
                  </h3>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    Save your current coordinates to teleport back anytime
                  </p>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    type="text"
                    maxLength={24}
                    placeholder="Waypoint name (e.g. Base, Arena, Mine)..."
                    value={waypointName}
                    onChange={(e) => setWaypointName(e.target.value)}
                    className="flex-1 min-w-0 bg-stone-900 border border-stone-700 rounded px-3 py-1.5 text-base sm:text-xs text-white focus:outline-none focus:border-sky-400 select-text"
                  />
                  <button
                    onClick={() => {
                      onSaveWaypoint(waypointName.trim() || `Waypoint #${waypoints.length + 1}`);
                      setWaypointName('');
                    }}
                    disabled={waypoints.length >= 6}
                    className="px-3 py-2 sm:py-1.5 rounded bg-sky-700 hover:bg-sky-600 disabled:opacity-40 text-xs font-bold text-white cursor-pointer shrink-0"
                  >
                    + Save Here
                  </button>
                </div>

                {waypoints.length === 0 ? (
                  <div className="text-[11px] text-stone-500 italic py-2">
                    No saved waypoints yet. Stand somewhere memorable and click Save Here.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {waypoints.map((wp) => (
                      <div
                        key={wp.id}
                        className="bg-stone-900 border border-stone-800 rounded p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{wp.name}</div>
                          <div className="text-[10px] font-mono text-stone-400">
                            {Math.round(wp.x)}, {Math.round(wp.y)}, {Math.round(wp.z)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => {
                              onTeleportWaypoint(wp);
                              onClose();
                            }}
                            className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-[11px] font-bold text-white cursor-pointer"
                          >
                            Warp
                          </button>
                          <button
                            onClick={() => onDeleteWaypoint(wp.id)}
                            className="p-1 rounded bg-stone-800 hover:bg-red-800 text-stone-400 hover:text-white cursor-pointer"
                            title="Delete waypoint"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'palette' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search blocks, lighting, tools..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full min-w-0 bg-stone-950 border border-stone-700 rounded pl-9 pr-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-emerald-500 select-text"
                />
              </div>
              <div className="grid grid-cols-4 min-[380px]:grid-cols-5 sm:grid-cols-8 gap-1.5 max-h-[380px] overflow-y-auto pr-1">
                {filteredCatalog.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      sounds.playPop();
                      onSelectCreativeItem(item.id);
                    }}
                    className="p-1.5 rounded bg-stone-800/80 hover:bg-emerald-950/60 border border-stone-700 hover:border-emerald-400 flex flex-col items-center justify-center gap-1 cursor-pointer"
                    title={`Equip 64x ${getItemDisplayName(item.id)}`}
                  >
                    <img src={getItemIcon(item.id)} alt={item.id} className="w-8 h-8 object-contain pixelated" />
                    <span className="text-[9px] text-stone-300 truncate w-full text-center">
                      {getItemDisplayName(item.id)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="hidden sm:flex px-4 py-2 bg-stone-950 border-t border-stone-800 flex-wrap justify-between items-center text-[10px] text-stone-400 font-mono shrink-0">
          <span>[B] Studio · [F] Fly · [H] Hover Lock · [M] Symmetry</span>
          <span>[Z]/[Y] Undo/Redo · [G] or Middle-Click: Pick Block</span>
        </div>
      </div>
    </div>
  );
};
