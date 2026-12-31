/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Crown, Feather, Shield, Skull, Swords, Trophy, Users, X } from 'lucide-react';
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
  const leaderboard = [...players].sort((a, b) => {
    if (b.kills !== a.kills) return b.kills - a.kills;
    if (a.deaths !== b.deaths) return a.deaths - b.deaths;
    if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
    return a.nickname.localeCompare(b.nickname);
  });

  return (
    <div
      className="pointer-events-auto fixed top-[calc(env(safe-area-inset-top)+3.25rem)] sm:top-14 left-1/2 -translate-x-1/2 z-40 w-[min(calc(100vw-env(safe-area-inset-left)-env(safe-area-inset-right)-1rem),32rem)] max-h-[68dvh] sm:max-h-none flex flex-col rounded-lg border-2 border-stone-600/85 bg-stone-950/92 shadow-2xl backdrop-blur-md"
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2 sm:px-3.5 sm:py-2.5 border-b border-stone-700/80 bg-stone-900/90 rounded-t-lg shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <Users className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-[11px] sm:text-sm font-bold tracking-wide text-white truncate">
            PLAYERS &amp; PVP LEADERBOARD
          </span>
          <span className="px-1.5 sm:px-2 py-0.5 rounded bg-emerald-900/70 border border-emerald-500/50 text-emerald-200 text-[10px] sm:text-[11px] font-bold tabular-nums shrink-0">
            {displayCount}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <span
            className={`text-[9px] sm:text-[10px] font-bold uppercase ${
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
            className="p-2 sm:p-1 rounded text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer shrink-0"
            aria-label="Close online players panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Column Subheader */}
      {leaderboard.length > 0 && (
        <div className="px-2.5 sm:px-4 py-1.5 border-b border-stone-800/80 bg-stone-900/50 flex items-center justify-between gap-2 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-stone-400 shrink-0">
          <span>Player</span>
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <span className="inline-flex items-center justify-center gap-0.5 sm:gap-1 w-6 sm:w-auto text-emerald-300" title="Kills">
              <Swords className="w-3 h-3" /> <span className="hidden sm:inline">Kills</span>
            </span>
            <span className="inline-flex items-center justify-center gap-0.5 sm:gap-1 w-6 sm:w-auto text-rose-300" title="Deaths">
              <Skull className="w-3 h-3" /> <span className="hidden sm:inline">Deaths</span>
            </span>
            <span className="w-11 sm:w-14 text-right">HP</span>
          </div>
        </div>
      )}

      {/* Player List */}
      <div className="flex-1 min-h-0 max-h-[58dvh] sm:max-h-[58vh] overflow-y-auto p-2 sm:p-2.5 space-y-1.5">
        {leaderboard.length === 0 ? (
          <div className="text-center text-xs text-stone-400 py-6">
            Syncing global world roster...
          </div>
        ) : (
          leaderboard.map((p, index) => {
            const isAdmin = p.role === 'admin';
            const hpPct = Math.max(0, Math.min(100, (p.health / 20) * 100));
            return (
              <div
                key={p.sessionId}
                className={`flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 rounded border ${
                  isAdmin
                    ? 'bg-amber-950/45 border-amber-500/50 text-amber-50'
                    : p.isLocal
                    ? 'bg-emerald-950/35 border-emerald-500/40 text-stone-100'
                    : 'bg-stone-900/80 border-stone-800 text-stone-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-4 text-[10px] font-bold tabular-nums text-stone-400 shrink-0">
                    {index === 0 && p.kills > 0 ? (
                      <Trophy className="w-3.5 h-3.5 text-amber-400" />
                    ) : (
                      `#${index + 1}`
                    )}
                  </span>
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
                      {p.isDead && (
                        <span className="px-1 py-0.2 rounded bg-red-900/75 border border-red-500/50 text-red-200 text-[9px] font-bold uppercase">
                          DEAD
                        </span>
                      )}
                      {!p.isDead && p.isSpawnProtected && (
                        <span className="px-1 py-0.2 rounded bg-sky-900/75 border border-sky-400/50 text-sky-200 text-[9px] font-bold uppercase">
                          SHIELD
                        </span>
                      )}
                      {p.isFlying && (
                        <span
                          title="Flying"
                          className="px-1 py-0.2 rounded bg-cyan-900/70 border border-cyan-500/50 text-cyan-200 text-[9px] font-bold uppercase inline-flex items-center gap-0.5"
                        >
                          <Feather className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 font-mono text-[11px] sm:text-xs tabular-nums">
                  <span className="w-6 sm:w-8 text-center font-bold text-emerald-300">{p.kills}</span>
                  <span className="w-6 sm:w-8 text-center font-bold text-rose-300">{p.deaths}</span>
                  <div className="w-11 sm:w-14 flex flex-col items-end gap-0.5">
                    <span className="text-[9px] sm:text-[10px] font-bold text-stone-200">
                      {p.isDead ? '0/20' : `${Math.ceil(p.health)}/20`}
                    </span>
                    <div className="w-full h-1 bg-stone-800 rounded overflow-hidden">
                      <div
                        className={`h-full ${
                          p.isDead
                            ? 'bg-red-700'
                            : hpPct > 60
                            ? 'bg-emerald-400'
                            : hpPct > 30
                            ? 'bg-amber-400'
                            : 'bg-red-500'
                        }`}
                        style={{ width: `${p.isDead ? 0 : hpPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Hint */}
      <div className="px-2.5 sm:px-3.5 py-1.5 border-t border-stone-800 bg-stone-900/60 rounded-b-lg flex items-center justify-between text-[10px] text-stone-400 shrink-0">
        <span>Global Shared World · PvP Enabled</span>
        <span className="hidden sm:inline">Press [Tab] or [Esc] to close</span>
      </div>
    </div>
  );
});
