/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Copy, Check, RefreshCw, Skull, Trash2, X, ChevronRight, AlertTriangle } from 'lucide-react';
import { AdminWardenEntry } from '../game/types';

interface WardenTrackerPanelProps {
  visible: boolean;
  isAdmin?: boolean;
  wardenCount?: number;
  wardens: AdminWardenEntry[];
  playerCoords: { x: number; y: number; z: number };
  onRefresh: () => void;
  onRemoveWarden: (mobId: string) => void;
  onCopyNotice?: (msg: string) => void;
}

export const WardenTrackerPanel: React.FC<WardenTrackerPanelProps> = React.memo(({
  visible,
  isAdmin = true,
  wardenCount,
  wardens,
  playerCoords,
  onRefresh,
  onRemoveWarden,
  onCopyNotice,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const activeCount = isAdmin ? wardens.length : Math.max(0, wardenCount ?? wardens.length);

  useEffect(() => {
    if (!visible || activeCount === 0) {
      setPendingDeleteId(null);
      setExpanded(false);
      return;
    }
    if (visible && expanded && isAdmin) {
      onRefresh();
    }
  }, [visible, activeCount, expanded, isAdmin, onRefresh]);

  if (!visible || activeCount === 0) return null;

  const handleCopyCoords = async (w: AdminWardenEntry) => {
    const text = `${w.x.toFixed(1)} ${w.y.toFixed(1)} ${w.z.toFixed(1)}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedId(w.id);
      onCopyNotice?.(`Copied Warden coords: ${text}`);
      window.setTimeout(() => setCopiedId((prev) => (prev === w.id ? null : prev)), 1500);
    } catch {
      onCopyNotice?.(`Warden coords: ${text}`);
    }
  };

  if (!expanded) {
    return (
      <div
        className="absolute right-[calc(env(safe-area-inset-right)+0.5rem)] sm:right-2 top-[calc(env(safe-area-inset-top)+4.5rem)] [@media(max-height:480px)]:top-[calc(env(safe-area-inset-top)+3rem)] sm:top-20 z-30 pointer-events-auto"
        onTouchStart={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded border text-[9px] sm:text-xs font-bold shadow-lg cursor-pointer transition-colors bg-cyan-950/90 border-cyan-400/70 text-cyan-100 hover:bg-cyan-900/90"
          title={isAdmin ? 'Open Admin Warden Tracker' : 'View Active Warden Alert'}
        >
          <Skull className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-300" />
          <span>WARDENS</span>
          <span className="px-1 rounded bg-black/50 border border-white/15 tabular-nums text-[9px] sm:text-[10px]">
            {activeCount}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="absolute right-[calc(env(safe-area-inset-right)+0.5rem)] sm:right-2 top-[calc(env(safe-area-inset-top)+4.5rem)] [@media(max-height:480px)]:top-[calc(env(safe-area-inset-top)+2.75rem)] sm:top-20 z-30 w-[min(256px,calc(100vw-env(safe-area-inset-left)-env(safe-area-inset-right)-1rem))] sm:w-[296px] max-h-[42dvh] [@media(max-height:480px)]:max-h-[48dvh] sm:max-h-[60vh] flex flex-col bg-stone-950/92 border border-cyan-500/60 rounded-lg shadow-2xl pointer-events-auto text-white"
      onTouchStart={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-2 sm:px-2.5 py-1.5 sm:py-2 border-b border-white/10 bg-cyan-950/50 rounded-t-lg">
        <div className="flex items-center gap-1.5 min-w-0">
          <Skull className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-300 shrink-0" />
          <span className="text-[11px] sm:text-xs font-bold tracking-wide text-cyan-100 truncate">
            WARDEN TRACKER
          </span>
          <span className="text-[9px] sm:text-[10px] font-mono px-1.5 py-0.2 rounded bg-black/50 border border-cyan-400/40 text-cyan-200 tabular-nums shrink-0">
            {activeCount}
          </span>
        </div>
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={onRefresh}
              className="p-1.5 sm:p-1 rounded hover:bg-white/10 text-cyan-200 cursor-pointer"
              title="Refresh live & persisted Wardens"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPendingDeleteId(null);
              setExpanded(false);
            }}
            className="p-1.5 sm:p-1 rounded hover:bg-white/10 text-stone-300 cursor-pointer"
            title="Collapse Warden Tracker"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="overflow-y-auto p-1.5 sm:p-2 space-y-1.5 sm:space-y-2 text-[10px] sm:text-[11px]">
        {!isAdmin ? (
          <div className="p-2 rounded border border-cyan-500/30 bg-black/60 text-center space-y-1">
            <div className="font-bold text-cyan-200">
              {activeCount === 1 ? '1 Warden is active in the world.' : `${activeCount} Wardens are active in the world.`}
            </div>
            <div className="text-[9px] sm:text-[10px] text-stone-400">
              Coordinates &amp; removal controls are Admin-only.
            </div>
          </div>
        ) : (
          wardens.map((w) => {
            const dist = Math.hypot(
              w.x - playerCoords.x,
              w.y - playerCoords.y,
              w.z - playerCoords.z
            );
            const hpPct =
              w.maxHealth > 0 ? Math.max(0, Math.min(100, (w.health / w.maxHealth) * 100)) : 0;
            const isConfirming = pendingDeleteId === w.id;

            return (
              <div
                key={w.id}
                className="p-2 rounded border border-white/15 bg-black/60 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono font-bold text-cyan-200 truncate text-[10px]" title={w.id}>
                    {w.id}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`px-1 py-0.2 rounded text-[9px] font-bold uppercase ${
                        w.isAlive
                          ? 'bg-emerald-900/75 text-emerald-200 border border-emerald-500/40'
                          : 'bg-red-900/75 text-red-200 border border-red-500/40'
                      }`}
                    >
                      {w.isAlive ? 'Alive' : 'Dead'}
                    </span>
                    <span className="px-1 py-0.2 rounded text-[9px] font-mono bg-stone-800 text-stone-300 border border-white/10">
                      {w.source === 'both' ? 'LIVE+DB' : w.source === 'persisted' ? 'DB' : 'LIVE'}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between font-mono text-[10px] text-stone-300">
                  <span>
                    {w.x.toFixed(1)}, {w.y.toFixed(1)}, {w.z.toFixed(1)}
                  </span>
                  <span className="text-amber-300 tabular-nums">{dist.toFixed(1)}m</span>
                </div>

                <div className="space-y-0.5">
                  <div className="flex justify-between text-[10px] font-mono text-cyan-100 tabular-nums">
                    <span>HP</span>
                    <span>
                      {Math.max(0, Math.round(w.health * 10) / 10)} / {w.maxHealth}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-stone-900 rounded overflow-hidden border border-white/10">
                    <div
                      className="h-full bg-gradient-to-r from-teal-600 via-cyan-400 to-sky-300"
                      style={{ width: `${hpPct}%` }}
                    />
                  </div>
                </div>

                {isConfirming ? (
                  <div className="pt-1 border-t border-red-500/30 space-y-1.5">
                    <div className="flex items-start gap-1 text-[10px] text-red-200 leading-tight">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                      <span>
                        Permanently remove ONLY <span className="font-mono font-bold break-all">{w.id}</span>?
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onRemoveWarden(w.id);
                          setPendingDeleteId(null);
                        }}
                        className="flex-1 py-1.5 sm:py-1 px-2 rounded bg-red-600 hover:bg-red-500 text-white font-bold text-[10px] cursor-pointer"
                      >
                        Confirm Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(null)}
                        className="py-1.5 sm:py-1 px-2 rounded bg-stone-700 hover:bg-stone-600 text-stone-100 font-bold text-[10px] cursor-pointer inline-flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" />
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyCoords(w)}
                      className="flex-1 py-1.5 sm:py-1 px-2 rounded bg-stone-800 hover:bg-stone-700 border border-white/15 text-stone-200 font-bold text-[10px] inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      {copiedId === w.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy XYZ
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(w.id)}
                      className="py-1.5 sm:py-1 px-2 rounded bg-red-950/80 hover:bg-red-900/90 border border-red-500/50 text-red-200 font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer"
                      title="Remove this exact Warden"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="px-2.5 py-1.5 border-t border-white/10 text-[9px] text-stone-400 font-mono text-center">
        {isAdmin ? 'Admin only · Removes 1 exact ID at a time' : 'Global Warden alert · Admin controls hidden'}
      </div>
    </div>
  );
});
