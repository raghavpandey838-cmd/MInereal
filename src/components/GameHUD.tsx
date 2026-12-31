/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Heart, MessageSquare, Shield, Swords, Users } from 'lucide-react';
import {
  PlayerStats,
  ItemStack,
  CameraMode,
  FlightConfig,
  BuildConfig,
  SessionMode,
  ConnectionStatus,
  PlayerRole,
  GlobalChatMessage,
  OnlinePlayerEntry,
  KillFeedEntry,
} from '../game/types';
import { TextureManager } from '../game/textures';
import { getItemDisplayName } from '../game/constants';
import { GlobalChat } from './GlobalChat';
import { OnlinePlayersPanel } from './OnlinePlayersPanel';

export interface ActiveBossHUD {
  name: string;
  current: number;
  max: number;
  theme: 'purple' | 'rose' | 'cyan';
  phase?: string;
}

interface GameHUDProps {
  stats: PlayerStats;
  inventory: (ItemStack | null)[];
  selectedSlot: number;
  onSelectSlot: (idx: number) => void;
  coords: { x: number; y: number; z: number };
  heading: string;
  fps: number;
  gameMode: string;
  isFlying: boolean;
  flightConfig: FlightConfig;
  buildConfig: BuildConfig;
  undoCount: number;
  mountedVehicleType?: string | null;
  toastMessage?: string | null;
  activeBoss?: ActiveBossHUD | null;
  veinMiner: boolean;
  onToggleVeinMiner: () => void;
  dashReady: boolean;
  onTriggerDash: () => void;
  overdriveActive?: boolean;
  cameraMode: CameraMode;
  touchEnabled?: boolean;
  onToggleTouch?: () => void;
  onToggleCamera: () => void;
  onOpenSettings: () => void;
  onOpenInventory: () => void;
  onOpenBuildStudio: () => void;
  onOpenPause: () => void;
  onToggleFly: () => void;
  onToggleHoverLock: () => void;
  sessionMode?: SessionMode;
  networkStatus?: ConnectionStatus;
  onlineCount?: number;
  playerRole?: PlayerRole;
  chatMessages?: GlobalChatMessage[];
  isChatOpen?: boolean;
  onToggleChat?: () => void;
  onCloseChat?: (restorePointerLock?: boolean) => void;
  onSendChat?: (text: string) => boolean;
  unreadChatCount?: number;
  onlinePlayers?: OnlinePlayerEntry[];
  isPlayersOpen?: boolean;
  onTogglePlayers?: () => void;
  onClosePlayers?: () => void;
  onRetryMultiplayer?: () => void;
  localPvpKills?: number;
  localPvpDeaths?: number;
  spawnProtectionSec?: number;
  damageFlash?: number;
  killFeed?: KillFeedEntry[];
}

export const GameHUD: React.FC<GameHUDProps> = React.memo(({
  stats,
  inventory,
  selectedSlot,
  onSelectSlot,
  coords,
  heading,
  fps,
  gameMode,
  isFlying,
  flightConfig,
  buildConfig,
  undoCount,
  mountedVehicleType,
  toastMessage,
  activeBoss,
  veinMiner,
  onToggleVeinMiner,
  dashReady,
  onTriggerDash,
  overdriveActive = false,
  cameraMode,
  touchEnabled = false,
  onToggleTouch,
  onToggleCamera,
  onOpenInventory,
  onOpenBuildStudio,
  onOpenPause,
  onToggleFly,
  onToggleHoverLock,
  sessionMode = 'singleplayer',
  networkStatus = 'disconnected',
  onlineCount = 1,
  playerRole = 'player',
  chatMessages = [],
  isChatOpen = false,
  onToggleChat,
  onCloseChat,
  onSendChat,
  unreadChatCount = 0,
  onlinePlayers = [],
  isPlayersOpen = false,
  onTogglePlayers,
  onClosePlayers,
  onRetryMultiplayer,
  localPvpKills = 0,
  localPvpDeaths = 0,
  spawnProtectionSec = 0,
  damageFlash = 0,
  killFeed = [],
}) => {
  const heldItem = inventory[selectedSlot];
  const hasBuildOverlay =
    buildConfig.brushMode !== 'single' ||
    buildConfig.symmetry !== 'none' ||
    buildConfig.wandMode ||
    buildConfig.replaceMode ||
    undoCount > 0;

  return (
    <div className="absolute inset-0 pointer-events-none select-none flex flex-col justify-between pt-[max(0.375rem,env(safe-area-inset-top))] pb-[max(0.25rem,env(safe-area-inset-bottom))] pl-[max(0.25rem,env(safe-area-inset-left))] pr-[max(0.25rem,env(safe-area-inset-right))] sm:p-3 z-20">
      {/* Red PvP / Damage Vignette Flash */}
      {damageFlash > 0.01 && (
        <div
          className="fixed inset-0 pointer-events-none z-10 transition-opacity duration-150"
          style={{
            opacity: Math.min(0.65, damageFlash * 0.65),
            background: 'radial-gradient(circle at center, transparent 42%, rgba(220, 38, 38, 0.85) 100%)',
          }}
        />
      )}

      {/* Top Header: Clean Telemetry & Quick Actions */}
      <div className="flex flex-col items-center w-full relative z-20">
        <div className="flex justify-between items-start w-full text-[9px] sm:text-xs font-mono text-white/95 drop-shadow-md gap-1 sm:gap-2">
          <div className="bg-black/65 px-1.5 sm:px-3 py-1 sm:py-1.5 rounded border border-white/15 space-y-0.5 max-w-[44vw] sm:max-w-none min-w-0 shrink-0 sm:shrink">
            <div className="truncate">
              <span className="hidden sm:inline">XYZ: </span>
              {coords.x.toFixed(1)} / {coords.y.toFixed(1)} / {coords.z.toFixed(1)}
            </div>
            <div className="text-stone-300 hidden sm:block">
              Facing: {heading} · FPS: {fps} · Mode: {gameMode.toUpperCase()}
            </div>
            <div className="text-stone-300 sm:hidden truncate">
              {heading} · {fps}fps · {gameMode.slice(0, 4).toUpperCase()}
            </div>
            {isFlying && (
              <div className="text-cyan-300 truncate">
                <span className="hidden sm:inline">
                  Flight {flightConfig.speedMultiplier}x · {flightConfig.hoverLock ? 'Hover Lock' : 'Free Drift'} · Alt {Math.max(0, Math.round(coords.y - 26))}m
                </span>
                <span className="sm:hidden">
                  Fly {flightConfig.speedMultiplier}x · Alt {Math.max(0, Math.round(coords.y - 26))}m
                </span>
              </div>
            )}
            {hasBuildOverlay && (
              <div className="text-emerald-300 truncate">
                Brush: {buildConfig.brushMode.toUpperCase()}
                {buildConfig.symmetry !== 'none' ? ` · Sym: ${buildConfig.symmetry.toUpperCase()}` : ''}
                {buildConfig.replaceMode ? ' · Replace' : ''}
                {buildConfig.wandMode ? ' · Wand Active' : ''}
                {undoCount > 0 ? ` · Undo (${undoCount})` : ''}
              </div>
            )}
            {overdriveActive && (
              <div className="text-amber-300 font-bold truncate">✦ OVERDRIVE<span className="hidden sm:inline"> ACTIVE</span></div>
            )}
            {mountedVehicleType && (
              <div className="text-amber-300 truncate">
                Driving {mountedVehicleType.toUpperCase()}
                <span className="hidden sm:inline"> · Press [E] to Dismount</span>
              </div>
            )}
            {sessionMode === 'multiplayer' && (
              <>
                <div
                  className={`flex items-center gap-1 min-w-0 ${
                    networkStatus === 'connected'
                      ? 'text-emerald-300'
                      : networkStatus === 'reconnecting' || networkStatus === 'connecting'
                      ? 'text-amber-300'
                      : 'text-red-300'
                  }`}
                >
                  <span className="truncate">
                    {networkStatus === 'connected'
                      ? `LIVE · ${onlineCount}${playerRole === 'admin' ? ' · ADM' : ''}`
                      : networkStatus === 'reconnecting'
                      ? 'Reconnecting...'
                      : networkStatus === 'connecting'
                      ? 'Connecting...'
                      : networkStatus === 'error'
                      ? 'Conn. Error'
                      : 'Disconnected'}
                  </span>
                  {(networkStatus === 'reconnecting' || networkStatus === 'error') && onRetryMultiplayer && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRetryMultiplayer();
                      }}
                      className="pointer-events-auto shrink-0 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide rounded bg-amber-600/80 hover:bg-amber-500 text-white border border-amber-300/60 cursor-pointer"
                      title="Retry multiplayer connection now"
                    >
                      Retry
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 text-stone-200 flex-wrap">
                  <span className="inline-flex items-center gap-0.5 sm:gap-1 text-amber-300 font-bold">
                    <Swords className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                    {localPvpKills}K/{localPvpDeaths}D
                  </span>
                  {spawnProtectionSec > 0 && playerRole !== 'admin' && (
                    <span className="inline-flex items-center gap-0.5 sm:gap-1 px-1 py-0.2 rounded bg-sky-900/75 border border-sky-400/60 text-sky-200 text-[8px] sm:text-[9px] font-bold shrink-0">
                      <Shield className="w-2.5 h-2.5" />
                      {spawnProtectionSec}s
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          <div
            className="flex flex-nowrap overflow-x-auto justify-start sm:flex-wrap sm:overflow-visible sm:justify-end gap-1 sm:gap-1.5 pointer-events-auto min-w-0 pb-0.5 sm:pb-0"
            onTouchStart={(e) => e.stopPropagation()}
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                onTriggerDash();
              }}
              className={`shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer ${
                dashReady
                  ? 'bg-sky-700/90 border-sky-400 text-white hover:bg-sky-600'
                  : 'bg-black/45 border-white/15 text-stone-400'
              }`}
            >
              DASH<span className="hidden sm:inline"> [Q]</span>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleVeinMiner();
              }}
              className={`shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer ${
                veinMiner
                  ? 'bg-amber-600/90 border-amber-300 text-white'
                  : 'bg-black/55 border-white/20 text-stone-200 hover:bg-black/75'
              }`}
            >
              VEIN<span className="hidden sm:inline"> [V]</span>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleFly();
              }}
              className={`shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer ${
                isFlying
                  ? 'bg-cyan-700/90 border-cyan-400 text-white'
                  : 'bg-black/55 border-white/20 text-stone-200 hover:bg-black/75'
              }`}
            >
              FLY<span className="hidden sm:inline"> [F]</span>
            </button>

            {isFlying && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleHoverLock();
                }}
                className={`shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer ${
                  flightConfig.hoverLock
                    ? 'bg-sky-700/90 border-sky-400 text-white'
                    : 'bg-black/55 border-white/20 text-stone-300 hover:bg-black/75'
                }`}
              >
                HOVER<span className="hidden sm:inline"> [H]</span>
              </button>
            )}

            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenBuildStudio();
              }}
              className="shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold bg-emerald-900/75 border border-emerald-500/60 text-emerald-100 rounded hover:bg-emerald-800/85 cursor-pointer"
            >
              STUDIO<span className="hidden sm:inline"> [B]</span>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenInventory();
              }}
              className="shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold bg-black/55 border border-white/20 text-stone-200 rounded hover:bg-black/75 cursor-pointer"
            >
              INV<span className="hidden sm:inline"> [E]</span>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                onToggleCamera();
              }}
              className="shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold bg-black/55 border border-white/20 text-stone-200 rounded hover:bg-black/75 cursor-pointer"
            >
              {cameraMode === 'first-person' ? '1st' : cameraMode === 'third-person-back' ? '3rd-B' : '3rd-F'}
            </button>

            {onToggleTouch && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleTouch();
                }}
                className={`shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer ${
                  touchEnabled
                    ? 'bg-amber-700/90 border-amber-400 text-white'
                    : 'bg-black/55 border-white/20 text-stone-200 hover:bg-black/75'
                }`}
              >
                TOUCH
              </button>
            )}

            {sessionMode === 'multiplayer' && onToggleChat && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleChat();
                }}
                className={`shrink-0 whitespace-nowrap relative px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  isChatOpen
                    ? 'bg-emerald-700/90 border-emerald-400 text-white'
                    : 'bg-black/55 border-white/20 text-stone-200 hover:bg-black/75'
                }`}
              >
                <MessageSquare className="w-3 h-3" />
                <span>CHAT</span>
                <span className="hidden sm:inline">[T]</span>
                {!isChatOpen && unreadChatCount > 0 && (
                  <span className="px-1 rounded bg-emerald-500 text-stone-950 text-[9px] font-extrabold leading-tight tabular-nums">
                    {unreadChatCount > 9 ? '9+' : unreadChatCount}
                  </span>
                )}
              </button>
            )}

            {sessionMode === 'multiplayer' && onTogglePlayers && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePlayers();
                }}
                className={`shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold border rounded transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  isPlayersOpen
                    ? 'bg-sky-700/90 border-sky-400 text-white'
                    : 'bg-black/55 border-white/20 text-stone-200 hover:bg-black/75'
                }`}
              >
                <Users className="w-3 h-3" />
                <span className="tabular-nums">{onlineCount}</span>
                <span className="hidden sm:inline">[TAB]</span>
              </button>
            )}

            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenPause();
              }}
              className="shrink-0 whitespace-nowrap px-1.5 sm:px-2.5 py-1 text-[10px] sm:text-xs font-bold bg-black/55 border border-white/20 text-stone-200 rounded hover:bg-black/75 cursor-pointer"
            >
              MENU
            </button>
          </div>
        </div>

        {/* Live PvP Kill Feed (Multiplayer) — anchored right so it never pushes the boss bar down */}
        {sessionMode === 'multiplayer' && killFeed.length > 0 && (
          <div className="absolute right-0 top-full mt-1.5 flex flex-col items-end gap-1 max-w-[72vw] sm:max-w-xs pointer-events-none">
            {killFeed.slice(-4).map((entry) => (
              <div
                key={entry.id}
                className={`px-2 py-0.5 rounded border text-[10px] sm:text-[11px] font-mono shadow-md ${
                  entry.isLocalKiller
                    ? 'bg-emerald-950/85 border-emerald-400/60 text-emerald-100'
                    : entry.isLocalVictim
                    ? 'bg-red-950/85 border-red-400/60 text-red-100'
                    : 'bg-black/75 border-stone-600/60 text-stone-200'
                }`}
              >
                <span className="font-bold text-amber-300">{entry.killerName}</span>
                <span className="text-stone-400 mx-1">[{entry.weaponName}]</span>
                <span className="text-rose-300 font-bold">{entry.victimName}</span>
              </div>
            ))}
          </div>
        )}
        {/* Dedicated Boss Health Bar & Action Toast — flows below header on mobile so it never overlaps buttons, top-pinned centered on desktop */}
        {(activeBoss && activeBoss.current > 0) || toastMessage ? (
          <div className="pointer-events-none mt-1.5 sm:mt-0 sm:absolute sm:left-1/2 sm:-translate-x-1/2 sm:top-2 z-25 flex flex-col items-center gap-1 w-[216px] max-w-[74vw] sm:w-88 sm:max-w-none">
            {activeBoss && activeBoss.current > 0 && (
              <div
                className={`w-full bg-black/85 border-2 rounded p-1 sm:p-1.5 shadow-lg ${
                  activeBoss.theme === 'rose'
                    ? 'border-rose-500'
                    : activeBoss.theme === 'cyan'
                    ? 'border-cyan-400'
                    : 'border-purple-500'
                }`}
              >
                <div
                  className={`flex justify-between text-[10px] sm:text-[11px] font-bold mb-0.5 sm:mb-1 px-0.5 sm:px-1 gap-2 ${
                    activeBoss.theme === 'rose'
                      ? 'text-rose-200'
                      : activeBoss.theme === 'cyan'
                      ? 'text-cyan-200'
                      : 'text-purple-200'
                  }`}
                >
                  <span className="truncate">
                    {activeBoss.name}
                    {activeBoss.phase ? ` · ${activeBoss.phase}` : ''}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {Math.max(0, Math.ceil(activeBoss.current))} / {activeBoss.max}
                  </span>
                </div>
                <div className="w-full bg-stone-900 h-2 sm:h-3 rounded overflow-hidden border border-white/10">
                  <div
                    className={`h-full transition-all duration-150 ${
                      activeBoss.theme === 'rose'
                        ? 'bg-gradient-to-r from-rose-700 via-red-500 to-amber-400'
                        : activeBoss.theme === 'cyan'
                        ? 'bg-gradient-to-r from-teal-700 via-cyan-500 to-sky-300'
                        : 'bg-gradient-to-r from-purple-600 via-fuchsia-500 to-purple-400'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, (activeBoss.current / activeBoss.max) * 100))}%` }}
                  />
                </div>
              </div>
            )}

            {toastMessage && (
              <div className="bg-black/80 border border-emerald-500/50 px-2 sm:px-3 py-0.5 sm:py-1 rounded text-[10px] sm:text-xs font-bold text-emerald-200 shadow-lg text-center max-w-[85vw] sm:max-w-md">
                {toastMessage}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Crosshair (First person) */}
      {cameraMode === 'first-person' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-4 h-4 relative flex items-center justify-center">
            <div className="w-3 h-0.5 bg-white/85 absolute shadow-[0_0_2px_#000]" />
            <div className="h-3 w-0.5 bg-white/85 absolute shadow-[0_0_2px_#000]" />
          </div>
        </div>
      )}

      {/* Bottom Area: Held Item Label, Hearts, Hunger & Hotbar */}
      <div
        className={`flex flex-col items-center w-full ${
          touchEnabled ? 'mb-1 sm:mb-7' : 'mb-0.5 sm:mb-1'
        }`}
      >
        {heldItem && (
          <div className="mb-0.5 sm:mb-1.5 text-[10px] sm:text-xs font-bold text-white/90 drop-shadow-[0_1px_2px_#000] max-w-[90vw] truncate">
            {getItemDisplayName(heldItem.id)}
          </div>
        )}

        {gameMode !== 'creative' && gameMode !== 'spectator' && (
          <div className="flex justify-between w-[294px] min-[360px]:w-[312px] max-w-[96vw] sm:w-80 mb-0.5 sm:mb-1.5 px-0.5 sm:px-1 drop-shadow-md">
            {/* Hearts (20 HP = 10 Hearts) */}
            <div className="flex gap-0.5">
              {Array.from({ length: 10 }).map((_, i) => {
                const filled = stats.health >= (i + 1) * 2;
                const half = !filled && stats.health >= i * 2 + 1;
                return (
                  <Heart
                    key={i}
                    className={`w-3 h-3 sm:w-4 sm:h-4 ${
                      filled
                        ? 'fill-red-500 text-red-600'
                        : half
                        ? 'fill-red-400 text-red-500 opacity-80'
                        : 'fill-stone-800 text-stone-600'
                    }`}
                  />
                );
              })}
            </div>

            {/* Hunger (20 = 10 Bars) */}
            <div className="flex gap-0.5">
              {Array.from({ length: 10 }).map((_, i) => {
                const filled = stats.hunger >= (i + 1) * 2;
                return (
                  <div
                    key={i}
                    className={`w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 rounded-xs border ${
                      filled ? 'bg-amber-600 border-amber-800' : 'bg-stone-800 border-stone-600'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Hotbar Slots (9 items) */}
        <div
          className="flex bg-stone-900/90 border-2 border-stone-600 rounded p-0.5 sm:p-1 gap-0.5 sm:gap-1 shadow-2xl pointer-events-auto"
          onTouchStart={(e) => e.stopPropagation()}
        >
          {inventory.slice(0, 9).map((slot, idx) => {
            const durRatio =
              slot && slot.durability !== undefined && slot.maxDurability
                ? Math.max(0, Math.min(1, slot.durability / slot.maxDurability))
                : null;
            return (
              <button
                key={idx}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectSlot(idx);
                }}
                className={`w-[30px] h-[30px] min-[360px]:w-8 min-[360px]:h-8 sm:w-11 sm:h-11 relative flex items-center justify-center border-2 rounded transition-transform cursor-pointer ${
                  selectedSlot === idx
                    ? 'border-white bg-stone-700 scale-105 shadow-[0_0_8px_rgba(255,255,255,0.4)]'
                    : 'border-stone-700 bg-stone-800/90 hover:border-stone-500'
                }`}
              >
                <span className="absolute top-0 left-0.5 text-[7px] sm:text-[8px] text-white/40">{idx + 1}</span>
                {slot && (
                  <>
                    <img
                      src={TextureManager.getItemIcon(slot.id)}
                      alt={slot.id}
                      className="w-5 h-5 sm:w-8 sm:h-8 object-contain pixelated drop-shadow"
                    />
                    {slot.count > 1 && (
                      <span className="absolute bottom-0 right-0.5 sm:bottom-0.5 sm:right-1 text-[10px] sm:text-[11px] font-bold text-white drop-shadow-[0_1px_2px_#000]">
                        {slot.count}
                      </span>
                    )}
                    {durRatio !== null && durRatio < 1 && (
                      <div className="absolute bottom-0.5 left-0.5 right-0.5 sm:left-1 sm:right-1 h-1 bg-stone-950 rounded-xs overflow-hidden">
                        <div
                          className={`h-full ${
                            durRatio > 0.5 ? 'bg-emerald-400' : durRatio > 0.25 ? 'bg-amber-400' : 'bg-red-500'
                          }`}
                          style={{ width: `${durRatio * 100}%` }}
                        />
                      </div>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Multiplayer Global Chat & Online Players Overlay */}
      {sessionMode === 'multiplayer' && onCloseChat && onSendChat && (
        <GlobalChat
          messages={chatMessages}
          isOpen={isChatOpen}
          onClose={onCloseChat}
          onSendMessage={onSendChat}
          touchEnabled={touchEnabled}
        />
      )}

      {sessionMode === 'multiplayer' && onClosePlayers && (
        <OnlinePlayersPanel
          isOpen={isPlayersOpen}
          onClose={onClosePlayers}
          players={onlinePlayers}
          onlineCount={onlineCount}
          networkStatus={networkStatus}
        />
      )}
    </div>
  );
});
