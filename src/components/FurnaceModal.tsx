/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { X, Flame } from 'lucide-react';
import { ContainerStateInbound, ItemStack } from '../game/types';
import { getItemIcon } from '../game/textures';
import { ITEM_MAX_DURABILITY, getItemDisplayName } from '../game/constants';
import { SMELTING_RECIPES, FUEL_VALUES } from '../game/recipes';
import { sounds } from '../game/audio';

interface FurnaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  inventory: (ItemStack | null)[];
  onUpdateInventory: (newInv: (ItemStack | null)[]) => void;
  isMultiplayer?: boolean;
  serverContainer?: ContainerStateInbound | null;
  onServerFurnaceInsert?: (invSlotIdx: number, targetSlot: 'input' | 'fuel') => void;
  onServerFurnaceTake?: (targetSlot: 'input' | 'fuel') => void;
  onServerFurnaceCollect?: () => void;
}

const FurnaceModalInner: React.FC<FurnaceModalProps> = ({
  isOpen,
  onClose,
  inventory,
  onUpdateInventory,
  isMultiplayer = false,
  serverContainer = null,
  onServerFurnaceInsert,
  onServerFurnaceTake,
  onServerFurnaceCollect,
}) => {
  const [localInputSlot, setLocalInputSlot] = useState<ItemStack | null>(null);
  const [localFuelSlot, setLocalFuelSlot] = useState<ItemStack | null>(null);
  const [localOutputSlot, setLocalOutputSlot] = useState<ItemStack | null>(null);
  const [localBurnProgress, setLocalBurnProgress] = useState<number>(0);
  const [localCookProgress, setLocalCookProgress] = useState<number>(0);
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedSlotIndex(null);
      return;
    }
    if (isMultiplayer) return;

    const interval = setInterval(() => {
      const recipe = localInputSlot ? SMELTING_RECIPES.find((r) => r.input === localInputSlot.id) : null;

      if (recipe && (localFuelSlot || localBurnProgress > 0)) {
        if (localBurnProgress <= 0 && localFuelSlot) {
          setLocalFuelSlot((f) => (!f || f.count <= 1 ? null : { ...f, count: f.count - 1 }));
          setLocalBurnProgress(100);
        }

        if (localBurnProgress > 0) {
          setLocalBurnProgress((b) => Math.max(0, b - 5));
          setLocalCookProgress((c) => {
            if (c >= 100) {
              setLocalOutputSlot((out) => {
                if (!out) return { id: recipe.output, count: 1 };
                if (out.id === recipe.output) return { ...out, count: out.count + 1 };
                return out;
              });
              setLocalInputSlot((inp) => (!inp || inp.count <= 1 ? null : { ...inp, count: inp.count - 1 }));
              sounds.playPop();
              return 0;
            }
            return c + 15;
          });
        }
      } else {
        setLocalCookProgress((c) => Math.max(0, c - 10));
      }
    }, 400);

    return () => clearInterval(interval);
  }, [isOpen, isMultiplayer, localInputSlot, localFuelSlot, localBurnProgress]);

  if (!isOpen) return null;

  const inputSlot = isMultiplayer ? serverContainer?.slots?.[0] ?? null : localInputSlot;
  const fuelSlot = isMultiplayer ? serverContainer?.slots?.[1] ?? null : localFuelSlot;
  const outputSlot = isMultiplayer ? serverContainer?.slots?.[2] ?? null : localOutputSlot;
  const burnProgress = isMultiplayer
    ? serverContainer?.maxBurnTime
      ? Math.round(((serverContainer.burnTime ?? 0) / serverContainer.maxBurnTime) * 100)
      : (serverContainer?.burnTime ?? 0) > 0
      ? 100
      : 0
    : localBurnProgress;
  const cookProgress = isMultiplayer
    ? serverContainer?.maxCookTime
      ? Math.min(100, Math.round(((serverContainer.cookTime ?? 0) / serverContainer.maxCookTime) * 100))
      : 0
    : localCookProgress;

  const handleInvSlotClick = (slotIdx: number) => {
    const item = inventory[slotIdx];
    if (selectedSlotIndex === null) {
      if (item) {
        setSelectedSlotIndex(slotIdx);
        sounds.playPop();
      }
    } else {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const source = newInv[selectedSlotIndex];
      const target = newInv[slotIdx];
      if (
        source &&
        target &&
        source.id === target.id &&
        selectedSlotIndex !== slotIdx &&
        !source.maxDurability &&
        !target.maxDurability &&
        !ITEM_MAX_DURABILITY[source.id]
      ) {
        const add = Math.min(64 - target.count, source.count);
        target.count += add;
        source.count -= add;
        if (source.count <= 0) newInv[selectedSlotIndex] = null;
      } else {
        newInv[slotIdx] = source;
        newInv[selectedSlotIndex] = target;
      }
      onUpdateInventory(newInv);
      setSelectedSlotIndex(null);
      sounds.playPop();
    }
  };

  const handlePlaceInInput = () => {
    if (isMultiplayer) {
      if (selectedSlotIndex !== null && inventory[selectedSlotIndex]) {
        onServerFurnaceInsert?.(selectedSlotIndex, 'input');
        setSelectedSlotIndex(null);
        sounds.playPop();
      } else if (inputSlot && onServerFurnaceTake) {
        onServerFurnaceTake('input');
        sounds.playPop();
      }
      return;
    }

    if (selectedSlotIndex !== null) {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const source = newInv[selectedSlotIndex];
      if (source) {
        newInv[selectedSlotIndex] = localInputSlot;
        setLocalInputSlot(source);
        setSelectedSlotIndex(null);
        onUpdateInventory(newInv);
        sounds.playPop();
      }
    } else if (localInputSlot) {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const emptyIdx = newInv.findIndex((s) => s === null);
      if (emptyIdx !== -1) {
        newInv[emptyIdx] = localInputSlot;
        setLocalInputSlot(null);
        onUpdateInventory(newInv);
        sounds.playPop();
      }
    }
  };

  const handlePlaceInFuel = () => {
    if (isMultiplayer) {
      if (selectedSlotIndex !== null && inventory[selectedSlotIndex]) {
        const src = inventory[selectedSlotIndex]!;
        if (FUEL_VALUES[src.id]) {
          onServerFurnaceInsert?.(selectedSlotIndex, 'fuel');
          setSelectedSlotIndex(null);
          sounds.playPop();
        }
      } else if (fuelSlot && onServerFurnaceTake) {
        onServerFurnaceTake('fuel');
        sounds.playPop();
      }
      return;
    }

    if (selectedSlotIndex !== null) {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const source = newInv[selectedSlotIndex];
      if (source && FUEL_VALUES[source.id]) {
        newInv[selectedSlotIndex] = localFuelSlot;
        setLocalFuelSlot(source);
        setSelectedSlotIndex(null);
        onUpdateInventory(newInv);
        sounds.playPop();
      }
    } else if (localFuelSlot) {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const emptyIdx = newInv.findIndex((s) => s === null);
      if (emptyIdx !== -1) {
        newInv[emptyIdx] = localFuelSlot;
        setLocalFuelSlot(null);
        onUpdateInventory(newInv);
        sounds.playPop();
      }
    }
  };

  const handleCollectOutput = () => {
    if (!outputSlot) return;
    if (isMultiplayer) {
      onServerFurnaceCollect?.();
      sounds.playCraft();
      return;
    }

    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const stackIdx = newInv.findIndex((s) => s && s.id === outputSlot.id && s.count + outputSlot.count <= 64);
    if (stackIdx !== -1) {
      newInv[stackIdx]!.count += outputSlot.count;
      setLocalOutputSlot(null);
      onUpdateInventory(newInv);
      sounds.playCraft();
      return;
    }
    const emptyIdx = newInv.findIndex((s) => s === null);
    if (emptyIdx !== -1) {
      newInv[emptyIdx] = outputSlot;
      setLocalOutputSlot(null);
      onUpdateInventory(newInv);
      sounds.playCraft();
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-auto p-2 sm:p-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] select-none"
      onClick={onClose}
    >
      <div
        className="w-[480px] max-w-full sm:max-w-[96vw] max-h-[92dvh] flex flex-col bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl text-stone-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center px-3 sm:px-4 py-2 sm:py-3 bg-stone-950 border-b border-stone-800 gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Flame className="w-4 h-4 sm:w-5 sm:h-5 text-orange-400 shrink-0" />
            <h2 className="font-bold text-xs sm:text-sm uppercase tracking-wider text-white truncate">
              Smelting Furnace{isMultiplayer ? ' · Shared Live' : ''}
            </h2>
          </div>
          <button onClick={onClose} className="p-2 sm:p-1 hover:bg-stone-800 rounded text-stone-400 hover:text-white cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-2.5 sm:p-4 space-y-2.5 sm:space-y-3 min-h-0">
          {/* Smelting Area */}
          <div className="flex items-center justify-center gap-4 sm:gap-6 bg-stone-950/70 p-3 sm:p-4 rounded border border-stone-800">
            <div className="flex flex-col items-center gap-2">
              <button
                onClick={handlePlaceInInput}
                className="w-12 h-12 rounded border border-stone-600 bg-stone-800 hover:border-amber-400 flex items-center justify-center relative cursor-pointer"
                title={inputSlot ? getItemDisplayName(inputSlot.id) : 'Place Ore, Sand, or Raw Food'}
              >
                {inputSlot && <img src={getItemIcon(inputSlot.id)} alt="" className="w-8 h-8 pixelated pointer-events-none" />}
                {inputSlot && inputSlot.count > 1 && (
                  <span className="absolute bottom-0 right-1 text-xs font-bold text-white drop-shadow">{inputSlot.count}</span>
                )}
              </button>

              <Flame className={`w-5 h-5 ${burnProgress > 0 ? 'text-orange-400 animate-pulse' : 'text-stone-600'}`} />

              <button
                onClick={handlePlaceInFuel}
                className="w-12 h-12 rounded border border-stone-600 bg-stone-800 hover:border-orange-400 flex items-center justify-center relative cursor-pointer"
                title={fuelSlot ? getItemDisplayName(fuelSlot.id) : 'Place Fuel (Coal / Wood / Planks)'}
              >
                {fuelSlot && <img src={getItemIcon(fuelSlot.id)} alt="" className="w-8 h-8 pixelated pointer-events-none" />}
                {fuelSlot && fuelSlot.count > 1 && (
                  <span className="absolute bottom-0 right-1 text-xs font-bold text-white drop-shadow">{fuelSlot.count}</span>
                )}
              </button>
            </div>

            <div className="flex flex-col items-center gap-1">
              <div className="w-20 h-2.5 bg-stone-800 rounded overflow-hidden border border-stone-700">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${cookProgress}%` }} />
              </div>
              <span className="text-xs font-mono text-stone-400">➔</span>
            </div>

            <button
              onClick={handleCollectOutput}
              className={`w-14 h-14 rounded border-2 flex items-center justify-center relative ${
                outputSlot
                  ? 'cursor-pointer bg-emerald-950/80 border-emerald-400 hover:scale-105'
                  : 'bg-stone-900 border-stone-700 opacity-50'
              }`}
              title={outputSlot ? `Collect ${getItemDisplayName(outputSlot.id)}` : 'Smelted Output'}
            >
              {outputSlot && <img src={getItemIcon(outputSlot.id)} alt="" className="w-9 h-9 pixelated pointer-events-none" />}
              {outputSlot && outputSlot.count > 1 && (
                <span className="absolute bottom-0.5 right-1 text-xs font-bold text-white drop-shadow">{outputSlot.count}</span>
              )}
            </button>
          </div>

          <div>
            <span className="text-[11px] sm:text-xs font-bold text-stone-300 uppercase mb-1 block">Inventory (Select item then tap Input/Fuel)</span>
            <div className="grid grid-cols-9 gap-0.5 sm:gap-1 bg-stone-950 p-1 sm:p-2 border border-stone-800 rounded">
              {inventory.slice(9, 36).map((slot, i) => {
                const actualIdx = i + 9;
                const isSelected = selectedSlotIndex === actualIdx;
                return (
                  <button
                    key={`furn-inv-${actualIdx}`}
                    onClick={() => handleInvSlotClick(actualIdx)}
                    className={`aspect-square sm:aspect-auto sm:h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-amber-400 bg-amber-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                  >
                    {slot && <img src={getItemIcon(slot.id)} alt="" className="w-5 h-5 sm:w-7 sm:h-7 pixelated pointer-events-none object-contain" />}
                    {slot && slot.count > 1 && (
                      <span className="absolute bottom-0 right-0.5 sm:right-1 text-[9px] sm:text-[10px] font-bold text-white drop-shadow">{slot.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="text-[11px] sm:text-xs font-bold text-stone-300 uppercase mb-1 block">Hotbar</span>
            <div className="grid grid-cols-9 gap-0.5 sm:gap-1 bg-stone-950 p-1 sm:p-2 border border-stone-800 rounded">
              {inventory.slice(0, 9).map((slot, i) => {
                const isSelected = selectedSlotIndex === i;
                return (
                  <button
                    key={`furn-hotbar-${i}`}
                    onClick={() => handleInvSlotClick(i)}
                    className={`aspect-square sm:aspect-auto sm:h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-amber-400 bg-amber-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                  >
                    {slot && <img src={getItemIcon(slot.id)} alt="" className="w-5 h-5 sm:w-7 sm:h-7 pixelated pointer-events-none object-contain" />}
                    {slot && slot.count > 1 && (
                      <span className="absolute bottom-0 right-0.5 sm:right-1 text-[9px] sm:text-[10px] font-bold text-white drop-shadow">{slot.count}</span>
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

export const FurnaceModal = React.memo(FurnaceModalInner);
