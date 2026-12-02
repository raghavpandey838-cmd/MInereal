/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Crown, Feather, Shield, Users, X } from 'lucide-react';
import { ConnectionStatus, OnlinePlayerEntry } from '../game/types';

interface OnlinePlayersPanelProps {
  isOpen: boolean;
  onClose: () => void;
  players: OnlinePlayerEntry[];
  onlineCount: number;
  networkStatus: ConnectionStatus;
}

export const OnlinePlayersPanel: React.FC<OnlinePlayersPanelProps> = React.memo(({
  isOpen,
  onClose,
  players,
  onlineCount,
  networkStatus,
}) => {
  if (!isOpen) return null;

  const displayCount = Math.max(onlineCount, players.length);

  return (
    <div
      className="pointer-events-auto fixed top-14 left-1/2 -translate-x-1/2 z-40 w-[calc(100vw-1rem)] max-w-md rounded-lg border-2 border-stone-600/85 bg-stone-950/92 shadow-2xl backdrop-blur-md"
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-stone-700/80 bg-stone-900/90 rounded-t-lg">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-emerald-400" />
          <span className="text-xs sm:text-sm font-bold tracking-wide text-white">
            ONLINE PLAYERS
          </span>
          <span className="px-2 py-0.5 rounded bg-emerald-900/70 border border-emerald-500/50 text-emerald-200 text-[11px] font-bold tabular-nums">
            {displayCount}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`text-[10px] font-bold uppercase ${
              networkStatus === 'connected'
                ? 'text-emerald-400'
                : networkStatus === 'reconnecting' || networkStatus === 'connecting'
                ? 'text-amber-300'
                : 'text-red-400'
            }`}
          >
            {networkStatus === 'connected' ? 'LIVE' : networkStatus.toUpperCase()}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer"
            aria-label="Close online players panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Player List */}
      <div className="max-h-[58vh] overflow-y-auto p-2.5 space-y-1.5">
        {players.length === 0 ? (
          <div className="text-center text-xs text-stone-400 py-6">
            Syncing global world roster...
          </div>
        ) : (
          players.map((p) => {
            const isAdmin = p.role === 'admin';
            return (
              <div
                key={p.sessionId}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded border ${
                  isAdmin
                    ? 'bg-amber-950/45 border-amber-500/50 text-amber-50'
                    : p.isLocal
                    ? 'bg-emerald-950/35 border-emerald-500/40 text-stone-100'
                    : 'bg-stone-900/80 border-stone-800 text-stone-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isAdmin ? (
                    <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : (
                    <Shield className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-xs font-bold truncate ${
                          isAdmin ? 'text-amber-300' : 'text-white'
                        }`}
                      >
                        {p.nickname}
                      </span>
                      {p.isLocal && (
                        <span className="text-[10px] text-emerald-300 font-bold">(You)</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {p.isFlying && (
                    <span
                      title="Flying"
                      className="px-1.5 py-0.5 rounded bg-cyan-900/70 border border-cyan-500/50 text-cyan-200 text-[9px] font-bold uppercase inline-flex items-center gap-0.5"
                    >
                      <Feather className="w-2.5 h-2.5" />
                      FLY
                    </span>
                  )}
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${
                      p.gameMode === 'creative'
                        ? 'bg-sky-900/65 border-sky-400/50 text-sky-200'
                        : p.gameMode === 'hardcore'
                        ? 'bg-red-900/65 border-red-400/50 text-red-200'
                        : 'bg-stone-800 border-stone-600 text-stone-200'
                    }`}
                  >
                    {p.gameMode}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${
                      isAdmin
                        ? 'bg-amber-500/25 border-amber-400/70 text-amber-300'
                        : 'bg-stone-800/90 border-stone-700 text-stone-400'
                    }`}
                  >
                    {isAdmin ? 'ADMIN' : 'PLAYER'}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Hint */}
      <div className="px-3.5 py-1.5 border-t border-stone-800 bg-stone-900/60 rounded-b-lg flex items-center justify-between text-[10px] text-stone-400">
        <span>Global Shared World · Survival Default</span>
        <span className="hidden sm:inline">Press [Tab] or [Esc] to close</span>
      </div>
    </div>
  );
});
