/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { X, Archive } from 'lucide-react';
import { ContainerKind, ItemStack } from '../game/types';
import { getItemIcon } from '../game/textures';
import { ITEM_MAX_DURABILITY, getItemDisplayName } from '../game/constants';
import { sounds } from '../game/audio';

interface ChestModalProps {
  isOpen: boolean;
  onClose: () => void;
  kind?: ContainerKind;
  inventory: (ItemStack | null)[];
  onUpdateInventory: (newInv: (ItemStack | null)[]) => void;
  chestSlots: (ItemStack | null)[];
  onUpdateChestSlots: (newSlots: (ItemStack | null)[]) => void;
  isMultiplayer?: boolean;
  onServerChestQuickTake?: (slotIdx: number) => void;
  onServerChestMove?: (fromIdx: number, toIdx: number) => void;
  onServerChestSwapWithInv?: (invIdx: number, chestIdx: number, target: 'chest' | 'inv') => void;
  onServerChestDeposit?: (invIdx: number) => void;
}

export const ChestModal: React.FC<ChestModalProps> = ({
  isOpen,
  onClose,
  kind = 'chest',
  inventory,
  onUpdateInventory,
  chestSlots,
  onUpdateChestSlots,
  isMultiplayer = false,
  onServerChestQuickTake,
  onServerChestMove,
  onServerChestSwapWithInv,
  onServerChestDeposit,
}) => {
  const [selectedSource, setSelectedSource] = useState<{ type: 'inv' | 'chest'; index: number } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedSource(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (selectedSource?.type === 'chest' && !chestSlots[selectedSource.index]) {
      setSelectedSource(null);
    }
  }, [chestSlots, selectedSource]);

  if (!isOpen) return null;

  const canStackTogether = (a: ItemStack | null, b: ItemStack | null): boolean => {
    if (!a || !b || a.id !== b.id) return false;
    return !a.maxDurability && !b.maxDurability && !ITEM_MAX_DURABILITY[a.id];
  };

  const handleInvSlotClick = (idx: number, shiftKey: boolean = false) => {
    if (shiftKey && isMultiplayer && onServerChestDeposit && inventory[idx]) {
      onServerChestDeposit(idx);
      setSelectedSource(null);
      sounds.playPop();
      return;
    }

    if (!selectedSource) {
      if (inventory[idx]) {
        setSelectedSource({ type: 'inv', index: idx });
        sounds.playPop();
      }
    } else if (selectedSource.type === 'inv') {
      if (selectedSource.index === idx) {
        setSelectedSource(null);
        return;
      }
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const src = newInv[selectedSource.index];
      const dst = newInv[idx];
      if (canStackTogether(src, dst) && dst!.count < 64) {
        const add = Math.min(64 - dst!.count, src!.count);
        dst!.count += add;
        src!.count -= add;
        if (src!.count <= 0) newInv[selectedSource.index] = null;
      } else {
        newInv[idx] = src;
        newInv[selectedSource.index] = dst;
      }
      onUpdateInventory(newInv);
      setSelectedSource(null);
      sounds.playPop();
    } else {
      if (isMultiplayer && onServerChestSwapWithInv) {
        onServerChestSwapWithInv(idx, selectedSource.index, 'inv');
        setSelectedSource(null);
        sounds.playPop();
        return;
      }
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const newChest = chestSlots.map((s) => (s ? { ...s } : null));
      const chestItem = newChest[selectedSource.index];
      const invItem = newInv[idx];

      if (canStackTogether(chestItem, invItem) && invItem!.count < 64) {
        const add = Math.min(64 - invItem!.count, chestItem!.count);
        invItem!.count += add;
        chestItem!.count -= add;
        if (chestItem!.count <= 0) newChest[selectedSource.index] = null;
      } else {
        newInv[idx] = chestItem;
        newChest[selectedSource.index] = invItem;
      }
      onUpdateInventory(newInv);
      onUpdateChestSlots(newChest);
      setSelectedSource(null);
      sounds.playPop();
    }
  };

  const handleChestSlotClick = (idx: number, shiftKey: boolean = false) => {
    if (shiftKey && isMultiplayer && onServerChestQuickTake && chestSlots[idx]) {
      onServerChestQuickTake(idx);
      setSelectedSource(null);
      sounds.playPop();
      return;
    }

    if (!selectedSource) {
      if (chestSlots[idx]) {
        setSelectedSource({ type: 'chest', index: idx });
        sounds.playPop();
      }
    } else if (selectedSource.type === 'chest') {
      if (selectedSource.index === idx) {
        setSelectedSource(null);
        return;
      }
      if (isMultiplayer && onServerChestMove) {
        onServerChestMove(selectedSource.index, idx);
        setSelectedSource(null);
        sounds.playPop();
        return;
      }
      const newChest = chestSlots.map((s) => (s ? { ...s } : null));
      const src = newChest[selectedSource.index];
      const dst = newChest[idx];
      if (canStackTogether(src, dst) && dst!.count < 64) {
        const add = Math.min(64 - dst!.count, src!.count);
        dst!.count += add;
        src!.count -= add;
        if (src!.count <= 0) newChest[selectedSource.index] = null;
      } else {
        newChest[idx] = src;
        newChest[selectedSource.index] = dst;
      }
      onUpdateChestSlots(newChest);
      setSelectedSource(null);
      sounds.playPop();
    } else {
      if (isMultiplayer && onServerChestSwapWithInv) {
        onServerChestSwapWithInv(selectedSource.index, idx, 'chest');
        setSelectedSource(null);
        sounds.playPop();
        return;
      }
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const newChest = chestSlots.map((s) => (s ? { ...s } : null));
      const invItem = newInv[selectedSource.index];
      const chestItem = newChest[idx];

      if (canStackTogether(invItem, chestItem) && chestItem!.count < 64) {
        const add = Math.min(64 - chestItem!.count, invItem!.count);
        chestItem!.count += add;
        invItem!.count -= add;
        if (invItem!.count <= 0) newInv[selectedSource.index] = null;
      } else {
        newChest[idx] = invItem;
        newInv[selectedSource.index] = chestItem;
      }
      onUpdateInventory(newInv);
      onUpdateChestSlots(newChest);
      setSelectedSource(null);
      sounds.playPop();
    }
  };

  const containerTitle =
    kind === 'cabinet' ? 'Storage Cabinet' : kind === 'shelf' ? 'Decorative Shelf' : 'Chest Storage';

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-auto p-3 select-none"
      onClick={onClose}
    >
      <div
        className="w-[480px] max-w-[96vw] bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl text-stone-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center px-4 py-3 bg-stone-950 border-b border-stone-800">
          <div className="flex items-center gap-2">
            <Archive className="w-5 h-5 text-amber-400" />
            <h2 className="font-bold text-sm uppercase tracking-wider text-white">
              {containerTitle} ({chestSlots.length} Slots){isMultiplayer ? ' · Shared Live' : ''}
            </h2>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-stone-800 rounded text-stone-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <span className="text-xs font-bold text-amber-300 uppercase mb-1 block">
              {containerTitle} Container{isMultiplayer ? ' (Shift+Click to quick-transfer)' : ''}
            </span>
            <div className="grid grid-cols-9 gap-1 bg-stone-950 p-2 border border-amber-900/50 rounded">
              {chestSlots.map((slot, idx) => {
                const isSelected = selectedSource?.type === 'chest' && selectedSource.index === idx;
                return (
                  <button
                    key={`chest-slot-${idx}`}
                    onClick={(e) => handleChestSlotClick(idx, e.shiftKey)}
                    className={`h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-amber-400 bg-amber-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                    title={slot ? `${getItemDisplayName(slot.id)} (${slot.count})` : 'Empty Storage Slot'}
                  >
                    {slot && <img src={getItemIcon(slot.id)} alt="" className="w-7 h-7 pixelated pointer-events-none" />}
                    {slot && slot.count > 1 && (
                      <span className="absolute bottom-0 right-1 text-[10px] font-bold text-white drop-shadow">{slot.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="text-xs font-bold text-stone-300 uppercase mb-1 block">Player Inventory</span>
            <div className="grid grid-cols-9 gap-1 bg-stone-950 p-2 border border-stone-800 rounded">
              {inventory.slice(9, 36).map((slot, i) => {
                const actualIdx = i + 9;
                const isSelected = selectedSource?.type === 'inv' && selectedSource.index === actualIdx;
                return (
                  <button
                    key={`chest-inv-${actualIdx}`}
                    onClick={(e) => handleInvSlotClick(actualIdx, e.shiftKey)}
                    className={`h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-emerald-400 bg-emerald-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                  >
                    {slot && <img src={getItemIcon(slot.id)} alt="" className="w-7 h-7 pixelated pointer-events-none" />}
                    {slot && slot.count > 1 && (
                      <span className="absolute bottom-0 right-1 text-[10px] font-bold text-white drop-shadow">{slot.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="text-xs font-bold text-stone-300 uppercase mb-1 block">Hotbar</span>
            <div className="grid grid-cols-9 gap-1 bg-stone-950 p-2 border border-stone-800 rounded">
              {inventory.slice(0, 9).map((slot, i) => {
                const isSelected = selectedSource?.type === 'inv' && selectedSource.index === i;
                return (
                  <button
                    key={`chest-hotbar-${i}`}
                    onClick={(e) => handleInvSlotClick(i, e.shiftKey)}
                    className={`h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-emerald-400 bg-emerald-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                  >
                    {slot && <img src={getItemIcon(slot.id)} alt="" className="w-7 h-7 pixelated pointer-events-none" />}
                    {slot && slot.count > 1 && (
                      <span className="absolute bottom-0 right-1 text-[10px] font-bold text-white drop-shadow">{slot.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
