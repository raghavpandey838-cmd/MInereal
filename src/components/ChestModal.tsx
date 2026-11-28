/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { X, Archive } from 'lucide-react';
import { ItemStack } from '../game/types';
import { getItemIcon } from '../game/textures';
import { getItemDisplayName } from '../game/constants';
import { sounds } from '../game/audio';

interface ChestModalProps {
  isOpen: boolean;
  onClose: () => void;
  inventory: (ItemStack | null)[];
  onUpdateInventory: (newInv: (ItemStack | null)[]) => void;
  chestSlots: (ItemStack | null)[];
  onUpdateChestSlots: (newSlots: (ItemStack | null)[]) => void;
}

export const ChestModal: React.FC<ChestModalProps> = ({
  isOpen,
  onClose,
  inventory,
  onUpdateInventory,
  chestSlots,
  onUpdateChestSlots,
}) => {
  const [selectedSource, setSelectedSource] = useState<{ type: 'inv' | 'chest'; index: number } | null>(null);

  if (!isOpen) return null;

  const handleInvSlotClick = (idx: number) => {
    if (!selectedSource) {
      if (inventory[idx]) {
        setSelectedSource({ type: 'inv', index: idx });
        sounds.playPop();
      }
    } else if (selectedSource.type === 'inv') {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const tmp = newInv[idx];
      newInv[idx] = newInv[selectedSource.index];
      newInv[selectedSource.index] = tmp;
      onUpdateInventory(newInv);
      setSelectedSource(null);
      sounds.playPop();
    } else {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const newChest = chestSlots.map((s) => (s ? { ...s } : null));
      const chestItem = newChest[selectedSource.index];
      const invItem = newInv[idx];

      if (chestItem && invItem && chestItem.id === invItem.id && invItem.count < 64) {
        const add = Math.min(64 - invItem.count, chestItem.count);
        invItem.count += add;
        chestItem.count -= add;
        if (chestItem.count <= 0) newChest[selectedSource.index] = null;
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

  const handleChestSlotClick = (idx: number) => {
    if (!selectedSource) {
      if (chestSlots[idx]) {
        setSelectedSource({ type: 'chest', index: idx });
        sounds.playPop();
      }
    } else if (selectedSource.type === 'chest') {
      const newChest = chestSlots.map((s) => (s ? { ...s } : null));
      const tmp = newChest[idx];
      newChest[idx] = newChest[selectedSource.index];
      newChest[selectedSource.index] = tmp;
      onUpdateChestSlots(newChest);
      setSelectedSource(null);
      sounds.playPop();
    } else {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const newChest = chestSlots.map((s) => (s ? { ...s } : null));
      const invItem = newInv[selectedSource.index];
      const chestItem = newChest[idx];

      if (invItem && chestItem && invItem.id === chestItem.id && chestItem.count < 64) {
        const add = Math.min(64 - chestItem.count, invItem.count);
        chestItem.count += add;
        invItem.count -= add;
        if (invItem.count <= 0) newInv[selectedSource.index] = null;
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
            <h2 className="font-bold text-sm uppercase tracking-wider text-white">Chest Storage (27 Slots)</h2>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-stone-800 rounded text-stone-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <span className="text-xs font-bold text-amber-300 uppercase mb-1 block">Chest Container</span>
            <div className="grid grid-cols-9 gap-1 bg-stone-950 p-2 border border-amber-900/50 rounded">
              {chestSlots.map((slot, idx) => {
                const isSelected = selectedSource?.type === 'chest' && selectedSource.index === idx;
                return (
                  <button
                    key={`chest-slot-${idx}`}
                    onClick={() => handleChestSlotClick(idx)}
                    className={`h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-amber-400 bg-amber-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                    title={slot ? `${getItemDisplayName(slot.id)} (${slot.count})` : 'Empty Chest Slot'}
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
                    onClick={() => handleInvSlotClick(actualIdx)}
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
                    onClick={() => handleInvSlotClick(i)}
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
