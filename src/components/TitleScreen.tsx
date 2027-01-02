/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Play, FolderOpen, Globe, Loader2, Shield, Sparkles, Sliders } from 'lucide-react';
import { GameMode } from '../game/types';

interface TitleScreenProps {
  onStartGame: (mode: GameMode, seed: number) => void;
  hasSavedWorld?: boolean;
  onLoadSavedWorld?: () => void;
  onJoinGlobalWorld?: (nickname: string, adminPasscode?: string) => Promise<void> | void;
  onOpenCustomization?: () => void;
  onOpenGraphicsSelector?: () => void;
  graphicsPresetLabel?: string;
  recommendedPresetLabel?: string;
  isConnectingMp?: boolean;
  mpError?: string | null;
}

const NICKNAME_STORAGE_KEY = 'minereal_mp_nickname_v1';

export const TitleScreen: React.FC<TitleScreenProps> = ({
  onStartGame,
  hasSavedWorld = false,
  onLoadSavedWorld,
  onJoinGlobalWorld,
  onOpenCustomization,
  onOpenGraphicsSelector,
  graphicsPresetLabel,
  recommendedPresetLabel,
  isConnectingMp = false,
  mpError = null,
}) => {
  const [selectedMode, setSelectedMode] = React.useState<GameMode>('survival');
  const [seed, setSeed] = React.useState<number>(7391542);
  const [nickname, setNickname] = React.useState<string>(() => {
    try {
      return localStorage.getItem(NICKNAME_STORAGE_KEY) || 'Explorer';
    } catch {
      return 'Explorer';
    }
  });
  const [showAdminInput, setShowAdminInput] = React.useState<boolean>(false);
  const [adminPasscode, setAdminPasscode] = React.useState<string>('');

  const modes: { id: GameMode; title: string; desc: string }[] = [
    { id: 'survival', title: 'Survival', desc: 'Manage health & hunger, gather resources, fight hostile mobs.' },
    { id: 'creative', title: 'Creative', desc: 'Unlimited flight, WorldEdit brushes, instant blueprints.' },
    { id: 'hardcore', title: 'Hardcore', desc: 'Locked at hardest difficulty with single-life permadeath.' },
    { id: 'adventure', title: 'Adventure', desc: 'Survival mechanics with tailored exploration rules.' },
  ];

  const handleGlobalJoin = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onJoinGlobalWorld || isConnectingMp) return;
    const cleanName = nickname.trim() || 'Explorer';
    try {
      localStorage.setItem(NICKNAME_STORAGE_KEY, cleanName);
    } catch {
      // Ignore storage errors
    }
    const code = adminPasscode.trim() || undefined;
    setAdminPasscode('');
    onJoinGlobalWorld(cleanName, code);
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:p-4 overflow-y-auto">
      <div className="max-w-md w-full max-h-[96dvh] overflow-y-auto bg-stone-900/95 border-4 border-stone-700 shadow-2xl p-4 sm:p-6 text-white text-center rounded-lg my-auto">
        <h1 className="text-2xl sm:text-4xl font-extrabold tracking-widest text-emerald-400 mb-1 drop-shadow-md">
          MINECRAFT 3D
        </h1>
        <p className="text-[10px] sm:text-[11px] uppercase tracking-widest text-stone-400 mb-3 sm:mb-4 font-semibold">
          Voxel Sandbox · Global Public World &amp; Offline Studio
        </p>

        {/* Global Shared Public Multiplayer */}
        {onJoinGlobalWorld && (
          <div className="mb-4 sm:mb-5 p-3 sm:p-3.5 rounded-md bg-sky-950/40 border-2 border-sky-500/50 text-left space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs uppercase font-extrabold tracking-wider text-sky-300 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-sky-400 shrink-0" />
                Global Public World
              </span>
              <span className="text-[10px] font-bold uppercase text-emerald-300 bg-emerald-950/80 border border-emerald-500/40 px-2 py-0.5 rounded">
                Survival · 1 Shared World
              </span>
            </div>

            <div>
              <label className="text-[10px] uppercase text-stone-300 font-bold block mb-1">
                Player Nickname
              </label>
              <input
                type="text"
                maxLength={18}
                value={nickname}
                placeholder="Enter nickname..."
                onChange={(e) => setNickname(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                className="w-full bg-stone-900 border-2 border-stone-700 rounded px-3 py-1.5 text-base sm:text-sm text-white focus:outline-none focus:border-sky-400 font-mono select-text"
              />
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowAdminInput((prev) => !prev);
                }}
                className="text-[10px] text-stone-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
              >
                <Shield className="w-3 h-3" />
                {showAdminInput ? 'Hide Admin Passcode' : 'Admin Passcode (Optional)'}
              </button>
            </div>

            {showAdminInput && (
              <input
                type="password"
                value={adminPasscode}
                placeholder="Server ADMIN_PASSCODE..."
                onChange={(e) => setAdminPasscode(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                className="w-full bg-stone-900 border border-amber-500/50 rounded px-3 py-1.5 text-base sm:text-xs text-amber-100 focus:outline-none focus:border-amber-400 font-mono select-text"
              />
            )}

            {mpError && (
              <div className="text-[11px] text-red-200 bg-red-950/80 border border-red-500/60 rounded px-2.5 py-1.5">
                {mpError}
              </div>
            )}

            <button
              type="button"
              disabled={isConnectingMp}
              onClick={handleGlobalJoin}
              className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 active:bg-sky-700 disabled:opacity-60 border-2 border-sky-400 rounded text-white font-bold tracking-wider text-sm uppercase shadow-lg transition-transform hover:scale-[1.01] flex items-center justify-center gap-2 cursor-pointer"
            >
              {isConnectingMp ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Connecting / Waking Server...
                </>
              ) : (
                <>
                  <Globe className="w-4 h-4" />
                  Join Global Multiplayer
                </>
              )}
            </button>
            {isConnectingMp && (
              <p className="text-[10px] text-sky-200/80 text-center">
                If the server was asleep, initial wake-up may take 30–50 seconds.
              </p>
            )}
          </div>
        )}

        {(onOpenCustomization || onOpenGraphicsSelector) && (
          <div className={`grid gap-2 mb-4 ${onOpenCustomization && onOpenGraphicsSelector ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {onOpenCustomization && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenCustomization();
                }}
                className="w-full py-2 px-3 bg-stone-800/90 hover:bg-stone-700 border border-emerald-500/50 rounded text-emerald-300 font-bold tracking-wider text-xs uppercase flex items-center justify-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                Customize Character
              </button>
            )}
            {onOpenGraphicsSelector && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenGraphicsSelector();
                }}
                className="w-full py-2 px-3 bg-stone-800/90 hover:bg-stone-700 border border-sky-500/50 rounded text-sky-200 font-bold tracking-wider text-xs uppercase flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sliders className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                <span>Graphics: {graphicsPresetLabel || 'HIGH'}</span>
                {recommendedPresetLabel && graphicsPresetLabel !== recommendedPresetLabel && (
                  <span className="text-[9px] text-amber-300 font-semibold">(Rec: {recommendedPresetLabel})</span>
                )}
              </button>
            )}
          </div>
        )}

        {/* Singleplayer Offline Mode */}
        <div className="border-t border-stone-700/80 pt-4">
          <div className="space-y-2 mb-4 text-left">
            <label className="text-xs uppercase text-stone-300 font-bold block mb-1">
              Singleplayer Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              {modes.map((m) => (
                <button
                  key={m.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedMode(m.id);
                  }}
                  className={`p-2 border-2 rounded text-left transition-all cursor-pointer ${
                    selectedMode === m.id
                      ? 'border-emerald-400 bg-emerald-950/60 text-white font-bold'
                      : 'border-stone-700 bg-stone-800/80 text-stone-300 hover:border-stone-500'
                  }`}
                >
                  <div className="text-xs sm:text-sm capitalize">{m.title}</div>
                  <div className="text-[10px] text-stone-400 line-clamp-1">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="mb-4 text-left">
            <label className="text-xs uppercase text-stone-300 font-bold block mb-1">
              Singleplayer Seed
            </label>
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(parseInt(e.target.value, 10) || 0)}
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-stone-800 border-2 border-stone-700 rounded px-3 py-1.5 text-base sm:text-sm text-white focus:outline-none focus:border-emerald-500 font-mono select-text"
            />
          </div>

          <div className="space-y-2">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onStartGame(selectedMode, seed);
              }}
              className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 border-2 border-emerald-400 rounded text-white font-bold tracking-wider text-sm uppercase shadow-lg transition-transform hover:scale-[1.01] cursor-pointer"
            >
              <Play className="inline-block w-4 h-4 mr-2 -mt-0.5" />
              Play Singleplayer
            </button>

            {hasSavedWorld && onLoadSavedWorld && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onLoadSavedWorld();
                }}
                className="w-full py-2 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded text-sky-300 font-bold tracking-wider text-xs uppercase flex items-center justify-center gap-2 cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
                Continue Saved World
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
