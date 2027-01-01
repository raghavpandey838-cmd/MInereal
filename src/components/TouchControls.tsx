/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Hammer, Layers, Footprints, Zap } from 'lucide-react';

interface TouchControlsProps {
  visible: boolean;
  isFlying: boolean;
  isUnderwater: boolean;
  isSprinting: boolean;
  dashReady?: boolean;
  onToggleSprint: () => void;
  onDashAction?: () => void;
  onMoveInput: (forward: number, right: number) => void;
  onSetVirtualKey: (code: string, pressed: boolean) => void;
  onMineAction: () => void;
  onPlaceAction: () => void;
}

export const TouchControls: React.FC<TouchControlsProps> = React.memo(({
  visible,
  isFlying,
  isUnderwater,
  isSprinting,
  dashReady = true,
  onToggleSprint,
  onDashAction,
  onMoveInput,
  onSetVirtualKey,
  onMineAction,
  onPlaceAction,
}) => {
  const padRef = useRef<HTMLDivElement>(null);
  const padTouchIdRef = useRef<number | null>(null);
  const [knobPos, setKnobPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [padActive, setPadActive] = useState(false);

  const [miningHeld, setMiningHeld] = useState(false);
  const [jumpHeld, setJumpHeld] = useState(false);
  const [upHeld, setUpHeld] = useState(false);
  const [downHeld, setDownHeld] = useState(false);
  const [sneakHeld, setSneakHeld] = useState(false);

  const mineIntervalRef = useRef<number | null>(null);
  const onMineRef = useRef(onMineAction);
  onMineRef.current = onMineAction;

  // Release virtual inputs when hidden or unmounted
  useEffect(() => {
    if (!visible) {
      padTouchIdRef.current = null;
      setPadActive(false);
      setKnobPos({ x: 0, y: 0 });
      onMoveInput(0, 0);
      setMiningHeld(false);
      setJumpHeld(false);
      setUpHeld(false);
      setDownHeld(false);
      setSneakHeld(false);
      onSetVirtualKey('Space', false);
      onSetVirtualKey('ShiftLeft', false);
    }
  }, [visible, onMoveInput, onSetVirtualKey]);

  useEffect(() => {
    if (miningHeld) {
      onMineRef.current();
      mineIntervalRef.current = window.setInterval(() => {
        onMineRef.current();
      }, 240);
    } else if (mineIntervalRef.current !== null) {
      window.clearInterval(mineIntervalRef.current);
      mineIntervalRef.current = null;
    }
    return () => {
      if (mineIntervalRef.current !== null) {
        window.clearInterval(mineIntervalRef.current);
        mineIntervalRef.current = null;
      }
    };
  }, [miningHeld]);

  if (!visible) return null;

  const updateStickFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxRadius = rect.width * 0.38;

    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius && dist > 0) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }

    setKnobPos({ x: dx, y: dy });

    const normX = dx / maxRadius;
    const normY = -dy / maxRadius; // Up on screen = +forward
    const deadzone = 0.14;
    const outRight = Math.abs(normX) < deadzone ? 0 : normX;
    const outFwd = Math.abs(normY) < deadzone ? 0 : normY;
    onMoveInput(outFwd, outRight);
  };

  const handlePadTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (padTouchIdRef.current !== null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    padTouchIdRef.current = touch.identifier;
    setPadActive(true);
    updateStickFromClient(touch.clientX, touch.clientY);
  };

  const handlePadTouchMove = (e: React.TouchEvent) => {
    e.stopPropagation();
    const id = padTouchIdRef.current;
    if (id === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === id) {
        updateStickFromClient(t.clientX, t.clientY);
        break;
      }
    }
  };

  const handlePadTouchEnd = (e: React.TouchEvent) => {
    e.stopPropagation();
    const id = padTouchIdRef.current;
    if (id === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === id) {
        padTouchIdRef.current = null;
        setPadActive(false);
        setKnobPos({ x: 0, y: 0 });
        onMoveInput(0, 0);
        break;
      }
    }
  };

  // Mouse fallback inside joystick so desktop users testing touch mode can also drag it
  const handlePadMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    setPadActive(true);
    updateStickFromClient(e.clientX, e.clientY);
    const onMove = (ev: MouseEvent) => updateStickFromClient(ev.clientX, ev.clientY);
    const onUp = () => {
      setPadActive(false);
      setKnobPos({ x: 0, y: 0 });
      onMoveInput(0, 0);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const setJump = (pressed: boolean) => {
    setJumpHeld(pressed);
    onSetVirtualKey('Space', pressed);
  };

  const setFlyUp = (pressed: boolean) => {
    setUpHeld(pressed);
    onSetVirtualKey('Space', pressed);
  };

  const setFlyDown = (pressed: boolean) => {
    setDownHeld(pressed);
    onSetVirtualKey('ShiftLeft', pressed);
  };

  const setSneak = (pressed: boolean) => {
    setSneakHeld(pressed);
    onSetVirtualKey('ShiftLeft', pressed);
  };

  return (
    <div
      className="absolute inset-0 pointer-events-none z-25 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* LEFT CLUSTER: Navigation Joystick + Sprint / Sneak */}
      <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+10.5rem)] [@media(max-width:639px)_and_(min-height:740px)]:bottom-[calc(env(safe-area-inset-bottom)+12.5rem)] left-[calc(env(safe-area-inset-left)+0.5rem)] sm:bottom-24 sm:left-5 [@media(max-height:480px)]:bottom-[calc(env(safe-area-inset-bottom)+7.75rem)] [@media(max-height:480px)]:left-[max(1.25rem,calc(env(safe-area-inset-left)+0.5rem))] flex flex-col items-start gap-1 sm:gap-2 pointer-events-none">
        {/* Sprint & Sneak/Dive Row */}
        <div className="flex gap-1 sm:gap-2 pointer-events-auto">
          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              onToggleSprint();
            }}
            onMouseDown={(e) => {
              e.stopPropagation();
              onToggleSprint();
            }}
            className={`min-h-[32px] px-2 py-1 sm:min-h-0 sm:px-3 sm:py-1.5 rounded-lg border text-[10px] sm:text-[11px] font-bold tracking-wide flex items-center gap-1 shadow-lg touch-none active:scale-95 transition-transform ${
              isSprinting
                ? 'bg-amber-600/90 border-amber-300 text-white'
                : 'bg-black/55 border-white/25 text-stone-200'
            }`}
          >
            <Footprints className="w-3.5 h-3.5" />
            {isSprinting ? 'SPRINT ON' : 'SPRINT'}
          </button>

          {!isFlying && (
            <button
              type="button"
              onTouchStart={(e) => {
                e.stopPropagation();
                setSneak(true);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                setSneak(false);
              }}
              onTouchCancel={(e) => {
                e.stopPropagation();
                setSneak(false);
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                setSneak(true);
              }}
              onMouseUp={(e) => {
                e.stopPropagation();
                setSneak(false);
              }}
              onMouseLeave={() => sneakHeld && setSneak(false)}
              className={`min-h-[32px] px-2 py-1 sm:min-h-0 sm:px-3 sm:py-1.5 rounded-lg border text-[10px] sm:text-[11px] font-bold tracking-wide shadow-lg touch-none active:scale-95 transition-transform ${
                sneakHeld
                  ? 'bg-sky-600/90 border-sky-300 text-white'
                  : 'bg-black/55 border-white/25 text-stone-200'
              }`}
            >
              {isUnderwater ? 'DIVE' : 'SNEAK'}
            </button>
          )}
        </div>

        {/* 360° Smooth Analog D-Pad / Joystick */}
        <div
          ref={padRef}
          onTouchStart={handlePadTouchStart}
          onTouchMove={handlePadTouchMove}
          onTouchEnd={handlePadTouchEnd}
          onTouchCancel={handlePadTouchEnd}
          onMouseDown={handlePadMouseDown}
          className={`pointer-events-auto relative w-[104px] h-[104px] min-[390px]:w-28 min-[390px]:h-28 [@media(max-height:480px)]:w-24 [@media(max-height:480px)]:h-24 sm:w-36 sm:h-36 rounded-full border-2 touch-none flex items-center justify-center shadow-2xl ${
            padActive ? 'bg-black/70 border-emerald-400/75' : 'bg-black/55 border-white/25'
          }`}
        >
          {/* Cardinal Guides */}
          <span className="absolute top-1.5 sm:top-2 text-[9px] sm:text-[11px] font-bold text-white/55 pointer-events-none">▲</span>
          <span className="absolute bottom-1.5 sm:bottom-2 text-[9px] sm:text-[11px] font-bold text-white/55 pointer-events-none">▼</span>
          <span className="absolute left-1.5 sm:left-2.5 text-[9px] sm:text-[11px] font-bold text-white/55 pointer-events-none">◀</span>
          <span className="absolute right-1.5 sm:right-2.5 text-[9px] sm:text-[11px] font-bold text-white/55 pointer-events-none">▶</span>

          {/* Inner Ring */}
          <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-full border border-white/10 pointer-events-none" />

          {/* Movable Thumb Puck */}
          <div
            className={`absolute w-9 h-9 [@media(max-height:480px)]:w-8 [@media(max-height:480px)]:h-8 sm:w-12 sm:h-12 rounded-full border-2 shadow-lg pointer-events-none transition-colors ${
              padActive ? 'bg-emerald-500/85 border-emerald-200' : 'bg-stone-700/85 border-white/40'
            }`}
            style={{
              transform: `translate(${knobPos.x}px, ${knobPos.y}px)`,
            }}
          />
        </div>
      </div>

      {/* RIGHT CLUSTER: Dash, Mine, Place, Jump (Walking) / Fly Up & Fly Down (Flying) */}
      <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+10.5rem)] [@media(max-width:639px)_and_(min-height:740px)]:bottom-[calc(env(safe-area-inset-bottom)+12.5rem)] right-[calc(env(safe-area-inset-right)+0.5rem)] sm:bottom-24 sm:right-5 [@media(max-height:480px)]:bottom-[calc(env(safe-area-inset-bottom)+7.75rem)] [@media(max-height:480px)]:right-[max(1.25rem,calc(env(safe-area-inset-right)+0.5rem))] flex flex-col items-end gap-1 sm:gap-2 pointer-events-none">
        {onDashAction && (
          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              onDashAction();
            }}
            onMouseDown={(e) => {
              e.stopPropagation();
              onDashAction();
            }}
            className={`pointer-events-auto min-h-[32px] px-2.5 py-1 sm:min-h-0 sm:px-3.5 sm:py-1.5 rounded-lg border text-[10px] sm:text-[11px] font-bold tracking-wider flex items-center gap-1 shadow-lg touch-none active:scale-95 transition-transform ${
              dashReady
                ? 'bg-sky-600/85 border-sky-300 text-white'
                : 'bg-black/45 border-white/15 text-stone-400'
            }`}
          >
            <Zap className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            DASH
          </button>
        )}
        {/* Action Row: MINE & PLACE */}
        <div className="flex gap-1.5 sm:gap-2.5 pointer-events-auto">
          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              setMiningHeld(true);
            }}
            onTouchEnd={(e) => {
              e.stopPropagation();
              setMiningHeld(false);
            }}
            onTouchCancel={(e) => {
              e.stopPropagation();
              setMiningHeld(false);
            }}
            onMouseDown={(e) => {
              e.stopPropagation();
              setMiningHeld(true);
            }}
            onMouseUp={(e) => {
              e.stopPropagation();
              setMiningHeld(false);
            }}
            onMouseLeave={() => miningHeld && setMiningHeld(false)}
            className={`w-[52px] h-[52px] min-[390px]:w-14 min-[390px]:h-14 [@media(max-height:480px)]:w-12 [@media(max-height:480px)]:h-12 sm:w-[70px] sm:h-[70px] rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 font-bold shadow-xl touch-none active:scale-95 transition-transform ${
              miningHeld
                ? 'bg-red-600/90 border-red-200 text-white'
                : 'bg-black/65 border-red-400/60 text-red-100'
            }`}
          >
            <Hammer className="w-4 h-4 sm:w-5 sm:h-5" />
            <span className="text-[9px] sm:text-[11px] tracking-wider">MINE</span>
          </button>

          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              onPlaceAction();
            }}
            onMouseDown={(e) => {
              e.stopPropagation();
              onPlaceAction();
            }}
            className="w-[52px] h-[52px] min-[390px]:w-14 min-[390px]:h-14 [@media(max-height:480px)]:w-12 [@media(max-height:480px)]:h-12 sm:w-[70px] sm:h-[70px] rounded-xl border-2 bg-black/65 active:bg-emerald-600/90 border-emerald-400/65 active:border-emerald-200 text-emerald-100 flex flex-col items-center justify-center gap-0.5 font-bold shadow-xl touch-none active:scale-95 transition-transform"
          >
            <Layers className="w-4 h-4 sm:w-5 sm:h-5" />
            <span className="text-[9px] sm:text-[11px] tracking-wider">PLACE</span>
          </button>
        </div>

        {/* Vertical Control Row: Walking Jump OR Flying Up/Down */}
        {isFlying ? (
          <div className="flex gap-1.5 sm:gap-2.5 pointer-events-auto">
            <button
              type="button"
              onTouchStart={(e) => {
                e.stopPropagation();
                setFlyUp(true);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                setFlyUp(false);
              }}
              onTouchCancel={(e) => {
                e.stopPropagation();
                setFlyUp(false);
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                setFlyUp(true);
              }}
              onMouseUp={(e) => {
                e.stopPropagation();
                setFlyUp(false);
              }}
              onMouseLeave={() => upHeld && setFlyUp(false)}
              className={`w-[52px] h-11 min-[390px]:w-14 min-[390px]:h-12 [@media(max-height:480px)]:w-12 [@media(max-height:480px)]:h-10 sm:w-[70px] sm:h-16 rounded-xl border-2 flex flex-col items-center justify-center font-bold shadow-xl touch-none active:scale-95 transition-transform ${
                upHeld
                  ? 'bg-cyan-600/90 border-cyan-200 text-white'
                  : 'bg-black/65 border-cyan-400/65 text-cyan-100'
              }`}
            >
              <ArrowUp className="w-4 h-4 sm:w-5 sm:h-5" />
              <span className="text-[8px] sm:text-[10px] tracking-wider">FLY UP</span>
            </button>

            <button
              type="button"
              onTouchStart={(e) => {
                e.stopPropagation();
                setFlyDown(true);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                setFlyDown(false);
              }}
              onTouchCancel={(e) => {
                e.stopPropagation();
                setFlyDown(false);
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                setFlyDown(true);
              }}
              onMouseUp={(e) => {
                e.stopPropagation();
                setFlyDown(false);
              }}
              onMouseLeave={() => downHeld && setFlyDown(false)}
              className={`w-[52px] h-11 min-[390px]:w-14 min-[390px]:h-12 [@media(max-height:480px)]:w-12 [@media(max-height:480px)]:h-10 sm:w-[70px] sm:h-16 rounded-xl border-2 flex flex-col items-center justify-center font-bold shadow-xl touch-none active:scale-95 transition-transform ${
                downHeld
                  ? 'bg-indigo-600/90 border-indigo-200 text-white'
                  : 'bg-black/65 border-indigo-400/65 text-indigo-100'
              }`}
            >
              <ArrowDown className="w-4 h-4 sm:w-5 sm:h-5" />
              <span className="text-[8px] sm:text-[10px] tracking-wider">FLY DN</span>
            </button>
          </div>
        ) : (
          <div className="pointer-events-auto">
            <button
              type="button"
              onTouchStart={(e) => {
                e.stopPropagation();
                setJump(true);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                setJump(false);
              }}
              onTouchCancel={(e) => {
                e.stopPropagation();
                setJump(false);
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                setJump(true);
              }}
              onMouseUp={(e) => {
                e.stopPropagation();
                setJump(false);
              }}
              onMouseLeave={() => jumpHeld && setJump(false)}
              className={`w-[110px] min-[390px]:w-[120px] [@media(max-height:480px)]:w-[102px] h-11 min-[390px]:h-12 [@media(max-height:480px)]:h-10 sm:w-[150px] sm:h-16 rounded-xl border-2 flex items-center justify-center gap-1 sm:gap-1.5 font-bold shadow-xl touch-none active:scale-95 transition-transform ${
                jumpHeld
                  ? 'bg-amber-500/90 border-amber-200 text-white'
                  : 'bg-black/65 border-white/35 text-white'
              }`}
            >
              <ArrowUp className="w-4 h-4 sm:w-5 sm:h-5" />
              <span className="text-[10px] sm:text-xs tracking-widest">{isUnderwater ? 'SWIM UP' : 'JUMP'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
