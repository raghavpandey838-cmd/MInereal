/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Play, Trophy, Settings, Volume2, VolumeX, Save, FolderOpen, LogOut, ChevronDown, Sparkles } from 'lucide-react';
import { GameMode, PlayerRole, SessionMode } from '../game/types';
import { EMOTE_CATALOG, type EmoteId } from '../game/customization';
import { sounds } from '../game/audio';

interface PauseMenuProps {
  isOpen: boolean;
  onResume: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  onSaveWorld: () => void;
  onLoadWorld?: () => void;
  hasSavedWorld?: boolean;
  onOpenAdvancements: () => void;
  onOpenSettings?: () => void;
  onOpenCustomization?: () => void;
  onTriggerEmote?: (emote: EmoteId) => void;
  onQuitToTitle: () => void;
  gameMode?: GameMode;
  onChangeGameMode?: (mode: GameMode) => void;
  sessionMode?: SessionMode;
  playerRole?: PlayerRole;
}

const ALL_MODES: { id: GameMode; name: string; color: string }[] = [
  { id: 'survival', name: 'Survival', color: 'text-emerald-400' },
  { id: 'creative', name: 'Creative', color: 'text-cyan-400' },
  { id: 'adventure', name: 'Adventure', color: 'text-amber-400' },
  { id: 'spectator', name: 'Spectator', color: 'text-purple-400' },
  { id: 'hardcore', name: 'Hardcore', color: 'text-red-400' },
];

export const PauseMenu: React.FC<PauseMenuProps> = ({
  isOpen,
  onResume,
  isMuted,
  onToggleMute,
  onSaveWorld,
  onLoadWorld,
  hasSavedWorld = false,
  onOpenAdvancements,
  onOpenSettings,
  onOpenCustomization,
  onTriggerEmote,
  onQuitToTitle,
  gameMode = 'survival',
  onChangeGameMode,
  sessionMode = 'singleplayer',
  playerRole = 'player',
}) => {
  const [showModeSwitch, setShowModeSwitch] = useState(false);

  if (!isOpen) return null;

  const currentModeObj = ALL_MODES.find((m) => m.id === gameMode) || ALL_MODES[0];

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-auto select-none pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:p-4"
    >
      <div className="w-80 max-w-full max-h-[92dvh] overflow-y-auto bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl p-4 sm:p-5 text-stone-100 flex flex-col gap-2 sm:gap-2.5">
        <h2 className="text-base sm:text-lg font-extrabold uppercase tracking-wider text-center text-white border-b border-stone-800 pb-2">
          Game Paused
        </h2>

        <button
          onClick={onResume}
          className="w-full py-2.5 px-3 bg-emerald-700 hover:bg-emerald-600 border border-emerald-500 rounded font-bold text-xs uppercase tracking-wider text-white flex items-center justify-center gap-2 cursor-pointer"
        >
          <Play className="w-4 h-4" /> Back to Game
        </button>

        {/* Mode Switcher (always available in singleplayer; Admin-only in Global Multiplayer) */}
        {(sessionMode === 'singleplayer' || playerRole === 'admin') && (
          <div className="w-full flex flex-col gap-1">
            <button
              onClick={() => {
                sounds.playPop();
                setShowModeSwitch(!showModeSwitch);
              }}
              className="w-full py-2 px-3 bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span className="text-stone-300">Mode:</span>
              <span className={`flex items-center gap-1 uppercase ${currentModeObj.color}`}>
                {currentModeObj.name}
                <ChevronDown className="w-3.5 h-3.5 text-stone-400" />
              </span>
            </button>

            {showModeSwitch && onChangeGameMode && (
              <div className="grid grid-cols-1 gap-1 p-1.5 bg-stone-950 rounded border border-stone-700 text-xs">
                {ALL_MODES.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      sounds.playLevelUp();
                      onChangeGameMode(m.id);
                      setShowModeSwitch(false);
                    }}
                    className={`py-1.5 px-2.5 rounded text-left font-bold flex items-center justify-between cursor-pointer ${
                      gameMode === m.id
                        ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-600'
                        : 'hover:bg-stone-800 text-stone-300'
                    }`}
                  >
                    <span>{m.name}</span>
                    {gameMode === m.id && <span className="text-[10px]">Active</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {onOpenSettings && (
          <button
            onClick={() => {
              sounds.playPop();
              onOpenSettings();
            }}
            className="w-full py-2 px-3 bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-xs font-bold flex items-center justify-center gap-2 text-cyan-300 cursor-pointer"
          >
            <Settings className="w-4 h-4" /> Options & Graphics
          </button>
        )}

        <button
          onClick={() => {
            sounds.playPop();
            onOpenAdvancements();
          }}
          className="w-full py-2 px-3 bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-xs font-bold flex items-center justify-center gap-2 text-amber-300 cursor-pointer"
        >
          <Trophy className="w-4 h-4" /> Advancements
        </button>

        {onOpenCustomization && (
          <button
            onClick={() => {
              sounds.playPop();
              onOpenCustomization();
            }}
            className="w-full py-2 px-3 bg-stone-800 hover:bg-stone-700 border border-emerald-600/60 rounded text-xs font-bold flex items-center justify-center gap-2 text-emerald-300 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" /> Customize Character
          </button>
        )}

        {onTriggerEmote && (
          <div className="bg-stone-950/70 border border-stone-800 rounded p-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1 text-center">
              Quick Emotes [K]
            </div>
            <div className="grid grid-cols-3 gap-1">
              {EMOTE_CATALOG.map((em) => (
                <button
                  key={em.id}
                  onClick={() => {
                    sounds.playPop();
                    onTriggerEmote(em.id);
                    onResume();
                  }}
                  className="py-1 px-1 rounded bg-stone-800 hover:bg-emerald-800/70 text-[10px] font-semibold text-stone-200 cursor-pointer truncate"
                >
                  {em.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          onClick={onToggleMute}
          className="w-full py-2 px-3 bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
          <span>Audio: {isMuted ? 'Muted' : 'Enabled'}</span>
        </button>

        {sessionMode === 'singleplayer' && (
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => {
                onSaveWorld();
                sounds.playLevelUp();
              }}
              className="py-2 px-2 bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-xs font-bold flex items-center justify-center gap-1.5 text-sky-300 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save
            </button>

            {onLoadWorld && (
              <button
                onClick={() => {
                  onLoadWorld();
                  sounds.playLevelUp();
                }}
                disabled={!hasSavedWorld}
                className="py-2 px-2 bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-xs font-bold flex items-center justify-center gap-1.5 text-emerald-300 disabled:opacity-35 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Load
              </button>
            )}
          </div>
        )}

        <button
          onClick={onQuitToTitle}
          className="w-full py-2.5 px-3 bg-red-950/70 hover:bg-red-900/80 border border-red-700 rounded text-xs font-bold flex items-center justify-center gap-2 text-red-200 mt-1 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          {sessionMode === 'multiplayer' ? 'Disconnect to Title' : 'Save & Quit to Title'}
        </button>
      </div>
    </div>
  );
};
