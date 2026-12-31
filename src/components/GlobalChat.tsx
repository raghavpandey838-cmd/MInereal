/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Crown, MessageSquare, Send, X } from 'lucide-react';
import { GlobalChatMessage } from '../game/types';

const MAX_CHAT_LENGTH = 200;
const PASSIVE_FADE_MS = 9000;

interface GlobalChatProps {
  messages: GlobalChatMessage[];
  isOpen: boolean;
  onClose: (restorePointerLock?: boolean) => void;
  onSendMessage: (text: string) => boolean;
  touchEnabled?: boolean;
}

function formatChatTime(timestamp: number): string {
  try {
    const d = new Date(timestamp);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return '--:--';
  }
}

export const GlobalChat: React.FC<GlobalChatProps> = React.memo(({
  messages,
  isOpen,
  onClose,
  onSendMessage,
  touchEnabled = false,
}) => {
  const [draft, setDraft] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [viewportStyle, setViewportStyle] = useState<{ maxHeight?: string; top?: string } | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Refresh clock periodically while closed so passive feed fades old messages cleanly
  useEffect(() => {
    if (isOpen) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isOpen, messages.length]);

  // Auto-focus chat input when opened and scroll to latest message
  useEffect(() => {
    if (!isOpen) return;
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 15);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
    return () => window.clearTimeout(focusTimer);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [isOpen, messages.length]);

  // Keep open touch chat above mobile soft keyboards using visualViewport
  useEffect(() => {
    if (!isOpen || !touchEnabled) {
      setViewportStyle(undefined);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = () => {
      const topOffset = Math.max(8, vv.offsetTop + 44);
      const avail = Math.max(150, vv.height - 52);
      setViewportStyle({
        top: `${topOffset}px`,
        maxHeight: `${avail}px`,
      });
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [isOpen, touchEnabled]);

  const handleSubmit = (closeAfterSend: boolean) => {
    const cleaned = draft.trim().slice(0, MAX_CHAT_LENGTH);
    if (!cleaned) {
      if (closeAfterSend) onClose(!touchEnabled);
      return;
    }
    const sent = onSendMessage(cleaned);
    if (sent) {
      setDraft('');
      if (closeAfterSend) {
        onClose(!touchEnabled);
      } else {
        inputRef.current?.focus();
      }
    }
  };

  if (!isOpen) {
    const recentVisible = messages
      .filter((m) => nowTick - m.createdAt <= PASSIVE_FADE_MS)
      .slice(-5);

    if (recentVisible.length === 0) return null;

    return (
      <div
        className={`pointer-events-none select-none fixed z-30 flex flex-col gap-1 ${
          touchEnabled
            ? 'top-[calc(env(safe-area-inset-top)+4.5rem)] [@media(max-height:480px)]:top-[calc(env(safe-area-inset-top)+3.25rem)] left-[max(0.5rem,env(safe-area-inset-left))] w-[min(70vw,280px)]'
            : 'bottom-24 left-3 w-96 max-w-[calc(100vw-1.5rem)]'
        }`}
      >
        {recentVisible.map((msg) => {
          const isAdmin = msg.role === 'admin';
          const isSystem = Boolean(msg.isSystem || msg.role === 'system');
          return (
            <div
              key={msg.id}
              className={`px-2 py-1 rounded text-[11px] sm:text-xs font-mono leading-snug shadow-md backdrop-blur-[2px] break-words ${
                isSystem
                  ? 'bg-emerald-950/75 border-l-2 border-emerald-400 text-emerald-200 italic'
                  : isAdmin
                  ? 'bg-amber-950/80 border-l-2 border-amber-400 text-amber-50'
                  : 'bg-black/65 border-l-2 border-white/25 text-stone-100'
              }`}
            >
              <span className="text-[10px] text-stone-400 mr-1.5 tabular-nums">
                {formatChatTime(msg.createdAt)}
              </span>
              {isAdmin && (
                <span className="inline-flex items-center gap-0.5 px-1 py-0.2 mr-1.5 rounded bg-amber-500/25 border border-amber-400/60 text-amber-300 text-[9px] font-bold uppercase align-middle">
                  <Crown className="w-2.5 h-2.5" />
                  ADMIN
                </span>
              )}
              {!isSystem && (
                <span className={`font-bold mr-1.5 ${isAdmin ? 'text-amber-300' : 'text-sky-300'}`}>
                  {msg.senderName}:
                </span>
              )}
              <span>{msg.message}</span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      style={touchEnabled ? viewportStyle : undefined}
      className={`pointer-events-auto fixed z-40 flex flex-col rounded-lg border border-stone-600/80 bg-stone-950/92 shadow-2xl backdrop-blur-md ${
        touchEnabled
          ? 'left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] top-[calc(env(safe-area-inset-top)+2.75rem)] max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-3.25rem)]'
          : 'bottom-20 left-3 w-[440px] max-w-[calc(100vw-1.5rem)] max-h-[60vh]'
      }`}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 sm:py-2 border-b border-stone-700/80 bg-stone-900/90 rounded-t-lg shrink-0">
        <div className="flex items-center gap-2 text-xs font-bold text-stone-100 min-w-0">
          <MessageSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">GLOBAL CHAT</span>
          <span className="text-[10px] font-normal text-stone-400 hidden sm:inline">
            [Enter] Send · [Esc] Close
          </span>
        </div>
        <button
          type="button"
          onClick={() => onClose(!touchEnabled)}
          className="p-2 sm:p-1 rounded text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer shrink-0"
          aria-label="Close chat"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Message History */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5 min-h-0 sm:min-h-[140px] sm:max-h-64"
      >
        {messages.length === 0 ? (
          <div className="text-center text-xs text-stone-500 py-8">
            No messages yet. Say hello to the global world!
          </div>
        ) : (
          messages.map((msg) => {
            const isAdmin = msg.role === 'admin';
            const isSystem = Boolean(msg.isSystem || msg.role === 'system');
            return (
              <div
                key={msg.id}
                className={`px-2 py-1.5 rounded text-xs font-mono leading-snug break-words ${
                  isSystem
                    ? 'bg-emerald-950/60 border border-emerald-500/35 text-emerald-200 italic'
                    : isAdmin
                    ? 'bg-amber-950/55 border border-amber-400/45 text-amber-50'
                    : 'bg-stone-900/80 border border-stone-800 text-stone-100'
                }`}
              >
                <span className="text-[10px] text-stone-400 mr-1.5 tabular-nums">
                  [{formatChatTime(msg.createdAt)}]
                </span>
                {isAdmin && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mr-1.5 rounded bg-amber-500/25 border border-amber-400/60 text-amber-300 text-[9px] font-bold uppercase align-middle">
                    <Crown className="w-2.5 h-2.5" />
                    ADMIN
                  </span>
                )}
                {!isSystem && (
                  <span className={`font-bold mr-1.5 ${isAdmin ? 'text-amber-300' : 'text-sky-300'}`}>
                    {msg.senderName}:
                  </span>
                )}
                <span>{msg.message}</span>
              </div>
            );
          })
        )}
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit(!touchEnabled);
        }}
        className="p-2 border-t border-stone-700/80 bg-stone-900/80 rounded-b-lg flex items-center gap-1.5 shrink-0"
      >
        <div className="relative flex-1 min-w-0">
          <input
            ref={inputRef}
            type="text"
            value={draft}
            maxLength={MAX_CHAT_LENGTH}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_CHAT_LENGTH))}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose(!touchEnabled);
              }
            }}
            onKeyUp={(e) => e.stopPropagation()}
            placeholder="Message everyone (max 200 chars)..."
            className="w-full min-w-0 bg-stone-950 border border-stone-600 focus:border-emerald-400 rounded px-2.5 py-1.5 pr-14 sm:pr-12 text-base sm:text-xs text-white placeholder-stone-500 outline-none select-text"
          />
          <span
            className={`absolute right-2 top-1/2 -translate-y-1/2 text-[10px] tabular-nums pointer-events-none ${
              draft.length >= 180 ? 'text-amber-400 font-bold' : 'text-stone-500'
            }`}
          >
            {draft.length}/{MAX_CHAT_LENGTH}
          </span>
        </div>

        <button
          type="submit"
          disabled={!draft.trim()}
          className="px-3 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 rounded bg-emerald-700 hover:bg-emerald-600 disabled:bg-stone-800 disabled:text-stone-500 border border-emerald-400/50 disabled:border-stone-700 text-xs font-bold text-white flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed transition-colors shrink-0"
          aria-label="Send message"
        >
          <Send className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
});
