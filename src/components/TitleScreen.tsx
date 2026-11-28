/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Play, FolderOpen } from 'lucide-react';
import { GameMode } from '../game/types';

interface TitleScreenProps {
  onStartGame: (mode: GameMode, seed: number) => void;
  hasSavedWorld?: boolean;
  onLoadSavedWorld?: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({
  onStartGame,
  hasSavedWorld = false,
  onLoadSavedWorld,
}) => {
  const [selectedMode, setSelectedMode] = React.useState<GameMode>('survival');
  const [seed, setSeed] = React.useState<number>(42817);

  const modes: { id: GameMode; title: string; desc: string }[] = [
    { id: 'survival', title: 'Survival', desc: 'Manage health & hunger, gather resources, fight hostile mobs.' },
    { id: 'creative', title: 'Creative', desc: 'Unlimited flight, WorldEdit brushes, instant blueprints.' },
    { id: 'hardcore', title: 'Hardcore', desc: 'Locked at hardest difficulty with single-life permadeath.' },
    { id: 'adventure', title: 'Adventure', desc: 'Survival mechanics with tailored exploration rules.' },
  ];

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="max-w-md w-full bg-stone-900/95 border-4 border-stone-700 shadow-2xl p-6 text-white text-center rounded-lg">
        <h1 className="text-4xl font-extrabold tracking-widest text-emerald-400 mb-1 drop-shadow-md">
          MINECRAFT 3D
        </h1>
        <p className="text-xs uppercase tracking-widest text-stone-400 mb-6 font-semibold">
          Voxel Sandbox · Flight & Architect Studio
        </p>

        <div className="space-y-2 mb-5 text-left">
          <label className="text-xs uppercase text-stone-300 font-bold block mb-1">Select Game Mode</label>
          <div className="grid grid-cols-2 gap-2">
            {modes.map((m) => (
              <button
                key={m.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedMode(m.id);
                }}
                className={`p-2.5 border-2 rounded text-left transition-all cursor-pointer ${
                  selectedMode === m.id
                    ? 'border-emerald-400 bg-emerald-950/60 text-white font-bold'
                    : 'border-stone-700 bg-stone-800/80 text-stone-300 hover:border-stone-500'
                }`}
              >
                <div className="text-sm capitalize">{m.title}</div>
                <div className="text-[10px] text-stone-400 line-clamp-1">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-5 text-left">
          <label className="text-xs uppercase text-stone-300 font-bold block mb-1">World Seed</label>
          <input
            type="number"
            value={seed}
            onChange={(e) => setSeed(parseInt(e.target.value, 10) || 0)}
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-stone-800 border-2 border-stone-700 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500 font-mono"
          />
        </div>

        <div className="space-y-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onStartGame(selectedMode, seed);
            }}
            className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 border-2 border-emerald-400 rounded text-white font-bold tracking-wider text-base uppercase shadow-lg transition-transform hover:scale-[1.01] cursor-pointer"
          >
            <Play className="inline-block w-5 h-5 mr-2 -mt-0.5" />
            Enter World
          </button>

          {hasSavedWorld && onLoadSavedWorld && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onLoadSavedWorld();
              }}
              className="w-full py-2.5 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded text-sky-300 font-bold tracking-wider text-xs uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              Continue Saved World
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
