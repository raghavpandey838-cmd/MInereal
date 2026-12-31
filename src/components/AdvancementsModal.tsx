/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { X, Trophy, CheckCircle2 } from 'lucide-react';
import { Advancement } from '../game/advancements';
import { sounds } from '../game/audio';

interface AdvancementsModalProps {
  isOpen: boolean;
  onClose: () => void;
  advancements: Advancement[];
}

export const AdvancementsModal: React.FC<AdvancementsModalProps> = ({
  isOpen,
  onClose,
  advancements,
}) => {
  if (!isOpen) return null;

  const unlockedCount = advancements.filter((a) => a.unlocked).length;
  const progressPercent = advancements.length > 0 ? Math.round((unlockedCount / advancements.length) * 100) : 0;

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-auto select-none pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-[580px] max-w-full bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl text-stone-100 flex flex-col max-h-[88dvh] sm:max-h-[85vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center gap-2 px-3 py-2.5 sm:px-4 sm:py-3 bg-stone-950 border-b border-stone-800 shrink-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <Trophy className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-bold text-xs sm:text-sm uppercase tracking-wider text-white">Advancements</h2>
              <p className="text-[10px] sm:text-[11px] text-stone-400 font-mono">
                Unlocked: {unlockedCount} / {advancements.length} ({progressPercent}%)
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              sounds.playPop();
              onClose();
            }}
            className="p-2 sm:p-1 hover:bg-stone-800 rounded text-stone-400 hover:text-white cursor-pointer shrink-0"
            aria-label="Close advancements"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3 sm:p-4 flex-1 overflow-y-auto space-y-2.5 sm:space-y-3 min-h-0">
          <div className="w-full bg-stone-950 h-2.5 rounded overflow-hidden border border-stone-800">
            <div
              className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="space-y-2">
            {advancements.map((adv) => (
              <div
                key={adv.id}
                className={`p-3 rounded border flex items-start gap-3 ${
                  adv.unlocked
                    ? 'bg-emerald-950/35 border-emerald-600/70'
                    : 'bg-stone-950/60 border-stone-800 opacity-75'
                }`}
              >
                <div
                  className={`w-10 h-10 rounded flex items-center justify-center text-xl shrink-0 border ${
                    adv.unlocked ? 'bg-amber-950/60 border-amber-500/60' : 'bg-stone-900 border-stone-700'
                  }`}
                >
                  {adv.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                    <h3 className="font-bold text-xs text-white flex items-center gap-1.5">
                      {adv.title}
                      {adv.unlocked && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                    </h3>
                    {adv.unlocked && adv.unlockedAt && (
                      <span className="text-[10px] text-emerald-400 font-mono">
                        {new Date(adv.unlockedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-stone-400 mt-0.5">{adv.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
