/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { X, Zap, Layers, RotateCcw } from 'lucide-react';
import { ItemStack } from '../game/types';
import { getItemIcon } from '../game/textures';
import { getItemDisplayName, ITEM_MAX_DURABILITY } from '../game/constants';
import { findMatchingRecipe, CRAFTING_RECIPES } from '../game/recipes';
import { sounds } from '../game/audio';

interface CraftingTableModalProps {
  isOpen: boolean;
  onClose: () => void;
  inventory: (ItemStack | null)[];
  onUpdateInventory: (newInv: (ItemStack | null)[]) => void;
}

export const CraftingTableModal: React.FC<CraftingTableModalProps> = ({
  isOpen,
  onClose,
  inventory,
  onUpdateInventory,
}) => {
  const [grid, setGrid] = useState<(ItemStack | null)[]>(new Array(9).fill(null));
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null);
  const [quickMoveActive, setQuickMoveActive] = useState<boolean>(false);

  if (!isOpen) return null;

  const craftResult = findMatchingRecipe(grid, 3);

  const handleQuickMove = (slotIdx: number) => {
    const item = inventory[slotIdx];
    if (!item) return;

    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const moving = newInv[slotIdx]!;
    const isHotbar = slotIdx < 9;
    const targetStart = isHotbar ? 9 : 0;
    const targetEnd = isHotbar ? 36 : 9;

    for (let i = targetStart; i < targetEnd; i++) {
      if (newInv[i] && newInv[i]!.id === moving.id && newInv[i]!.count < 64) {
        const space = 64 - newInv[i]!.count;
        const add = Math.min(space, moving.count);
        newInv[i]!.count += add;
        moving.count -= add;
        if (moving.count <= 0) {
          newInv[slotIdx] = null;
          onUpdateInventory(newInv);
          sounds.playPop();
          return;
        }
      }
    }

    for (let i = targetStart; i < targetEnd; i++) {
      if (!newInv[i]) {
        newInv[i] = { ...moving };
        newInv[slotIdx] = null;
        onUpdateInventory(newInv);
        sounds.playPop();
        return;
      }
    }
  };

  const handleAutoStack = () => {
    const newInv = inventory.map((s) => (s ? { ...s } : null));
    for (let i = 0; i < newInv.length; i++) {
      if (!newInv[i]) continue;
      for (let j = i + 1; j < newInv.length; j++) {
        if (newInv[j] && newInv[j]!.id === newInv[i]!.id) {
          const space = 64 - newInv[i]!.count;
          if (space > 0) {
            const transfer = Math.min(space, newInv[j]!.count);
            newInv[i]!.count += transfer;
            newInv[j]!.count -= transfer;
            if (newInv[j]!.count <= 0) newInv[j] = null;
          }
        }
      }
    }
    onUpdateInventory(newInv);
    sounds.playCraft();
  };

  const handleSplitStack = (slotIdx: number) => {
    const item = inventory[slotIdx];
    if (!item || item.count <= 1) return;
    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const half = Math.floor(newInv[slotIdx]!.count / 2);
    newInv[slotIdx]!.count -= half;
    const emptyIdx = newInv.findIndex((s, i) => s === null && i !== slotIdx);
    if (emptyIdx !== -1) {
      newInv[emptyIdx] = { ...item, count: half };
      onUpdateInventory(newInv);
      sounds.playPop();
    }
  };

  const handleClearGrid = () => {
    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const newGrid = [...grid];
    for (let i = 0; i < 9; i++) {
      const item = newGrid[i];
      if (!item) continue;
      let rem = item.count;
      for (let j = 0; j < newInv.length && rem > 0; j++) {
        if (newInv[j] && newInv[j]!.id === item.id && newInv[j]!.count < 64) {
          const add = Math.min(64 - newInv[j]!.count, rem);
          newInv[j]!.count += add;
          rem -= add;
        }
      }
      if (rem > 0) {
        const emptyIdx = newInv.findIndex((s) => s === null);
        if (emptyIdx !== -1) newInv[emptyIdx] = { ...item, count: rem };
      }
      newGrid[i] = null;
    }
    setGrid(newGrid);
    onUpdateInventory(newInv);
    sounds.playPop();
  };

  const handleSlotClick = (slotIdx: number, e?: React.MouseEvent) => {
    if (e?.shiftKey || quickMoveActive) {
      handleQuickMove(slotIdx);
      return;
    }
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
      if (source && target && source.id === target.id && selectedSlotIndex !== slotIdx) {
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

  const handleGridSlotClick = (gridIdx: number) => {
    if (selectedSlotIndex !== null) {
      const newInv = inventory.map((s) => (s ? { ...s } : null));
      const source = newInv[selectedSlotIndex];
      if (source) {
        const newGrid = grid.map((g) => (g ? { ...g } : null));
        const existing = newGrid[gridIdx];
        if (existing && existing.id === source.id) {
          existing.count += 1;
        } else if (!existing) {
          newGrid[gridIdx] = { ...source, count: 1 };
        } else {
          return;
        }
        source.count -= 1;
        if (source.count <= 0) {
          newInv[selectedSlotIndex] = null;
          setSelectedSlotIndex(null);
        }
        setGrid(newGrid);
        onUpdateInventory(newInv);
        sounds.playPop();
      }
    } else {
      const existing = grid[gridIdx];
      if (existing) {
        const newInv = inventory.map((s) => (s ? { ...s } : null));
        const emptyIdx = newInv.findIndex((s) => s === null);
        if (emptyIdx !== -1) {
          newInv[emptyIdx] = existing;
          const newGrid = [...grid];
          newGrid[gridIdx] = null;
          setGrid(newGrid);
          onUpdateInventory(newInv);
          sounds.playPop();
        }
      }
    }
  };

  const createCraftedStack = (base: ItemStack): ItemStack => {
    const maxDur = ITEM_MAX_DURABILITY[base.id];
    return maxDur ? { ...base, durability: maxDur, maxDurability: maxDur } : { ...base };
  };

  const handleCollectResult = () => {
    if (!craftResult) return;
    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const stackIdx = !ITEM_MAX_DURABILITY[craftResult.id]
      ? newInv.findIndex((s) => s && s.id === craftResult.id && s.count + craftResult.count <= 64)
      : -1;
    if (stackIdx !== -1) {
      newInv[stackIdx]!.count += craftResult.count;
    } else {
      const emptyIdx = newInv.findIndex((s) => s === null);
      if (emptyIdx === -1) return;
      newInv[emptyIdx] = createCraftedStack(craftResult);
    }
    const newGrid = grid.map((slot) => (slot && slot.count > 1 ? { ...slot, count: slot.count - 1 } : null));
    setGrid(newGrid);
    onUpdateInventory(newInv);
    sounds.playCraft();
  };

  const handleCraftMax = () => {
    let result = findMatchingRecipe(grid, 3);
    if (!result) return;
    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const newGrid = grid.map((g) => (g ? { ...g } : null));
    while (result) {
      let placed = false;
      if (!ITEM_MAX_DURABILITY[result.id]) {
        for (let i = 0; i < newInv.length; i++) {
          if (newInv[i] && newInv[i]!.id === result.id && newInv[i]!.count + result.count <= 64) {
            newInv[i]!.count += result.count;
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        const emptyIdx = newInv.findIndex((s) => s === null);
        if (emptyIdx !== -1) {
          newInv[emptyIdx] = createCraftedStack(result);
          placed = true;
        }
      }
      if (!placed) break;
      for (let g = 0; g < 9; g++) {
        if (newGrid[g]) {
          newGrid[g]!.count -= 1;
          if (newGrid[g]!.count <= 0) newGrid[g] = null;
        }
      }
      result = findMatchingRecipe(newGrid, 3);
    }
    setGrid(newGrid);
    onUpdateInventory(newInv);
    sounds.playCraft();
  };

  const tryAutoCraft = (recipeName: string) => {
    const recipe = CRAFTING_RECIPES.find((r) => r.name === recipeName);
    if (!recipe) return;
    const newInv = inventory.map((s) => (s ? { ...s } : null));
    const stackIdx = !ITEM_MAX_DURABILITY[recipe.result.id]
      ? newInv.findIndex((s) => s && s.id === recipe.result.id && s.count + recipe.result.count <= 64)
      : -1;
    if (stackIdx !== -1) {
      newInv[stackIdx]!.count += recipe.result.count;
    } else {
      const emptyIdx = newInv.findIndex((s) => s === null);
      if (emptyIdx !== -1) newInv[emptyIdx] = createCraftedStack(recipe.result);
    }
    onUpdateInventory(newInv);
    sounds.playCraft();
  };

  const quickRecipes = [
    'Oak Planks',
    'Sticks',
    'Crafting Table',
    'Torches',
    'Wooden Hoe',
    'Stone Hoe',
    'Iron Hoe',
    'Diamond Hoe',
    'Bread',
    'Wooden Pickaxe',
    'Stone Pickaxe',
    'Iron Pickaxe',
    'Diamond Pickaxe',
    'Diamond Sword',
    'Iron Sword',
    'Furnace',
    'Chest',
    'TNT',
    'Bookshelf',
  ];

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-auto p-2 sm:p-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] select-none"
      onClick={onClose}
    >
      <div
        className="w-[580px] max-w-full sm:max-w-[96vw] max-h-[92dvh] sm:max-h-[92vh] bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl text-stone-100 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center px-3 sm:px-4 py-2 sm:py-3 bg-stone-950 border-b border-stone-800 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base sm:text-lg shrink-0">🪓</span>
            <h2 className="font-bold text-xs sm:text-sm uppercase tracking-wider text-white truncate">Crafting Table (3×3)</h2>
          </div>
          <button onClick={onClose} className="p-2 sm:p-1 hover:bg-stone-800 rounded text-stone-400 hover:text-white cursor-pointer shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-2.5 sm:p-4 space-y-2.5 sm:space-y-3 min-h-0">
          {/* Quick Recipes */}
          <div className="bg-stone-950/70 p-2.5 rounded border border-stone-800">
            <div className="flex justify-between items-center mb-1.5">
              <span className="text-[11px] font-bold text-stone-300 uppercase">Quick Recipes</span>
              <button
                onClick={handleClearGrid}
                className="text-[10px] bg-stone-800 hover:bg-stone-700 border border-stone-600 text-amber-300 font-bold px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Clear Grid
              </button>
            </div>
            <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
              {quickRecipes.map((name) => (
                <button
                  key={name}
                  onClick={() => tryAutoCraft(name)}
                  className="px-2 py-1 text-[10px] font-bold bg-stone-800 hover:bg-emerald-900/70 border border-stone-700 hover:border-emerald-500 rounded text-stone-200 cursor-pointer"
                >
                  {name}
                </button>
              ))}
            </div>
          </div>

          {/* 3x3 Grid + Result */}
          <div className="flex items-center justify-center gap-6 bg-stone-950/70 p-3 rounded border border-stone-800">
            <div className="grid grid-cols-3 gap-1.5 bg-stone-900 p-2 rounded border border-stone-700">
              {grid.map((slot, idx) => (
                <button
                  key={`craft3x3-${idx}`}
                  onClick={() => handleGridSlotClick(idx)}
                  className="w-11 h-11 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded flex items-center justify-center relative cursor-pointer"
                  title={slot ? `${getItemDisplayName(slot.id)} (${slot.count})` : 'Empty Craft Slot'}
                >
                  {slot && <img src={getItemIcon(slot.id)} alt="" className="w-7 h-7 pixelated pointer-events-none" />}
                  {slot && slot.count > 1 && (
                    <span className="absolute bottom-0 right-1 text-[10px] font-bold text-white drop-shadow">{slot.count}</span>
                  )}
                </button>
              ))}
            </div>

            <div className="text-xl font-bold text-stone-400">➔</div>

            <div className="flex flex-col items-center gap-1.5">
              <button
                onClick={handleCollectResult}
                className={`w-14 h-14 rounded border-2 flex items-center justify-center relative ${
                  craftResult
                    ? 'cursor-pointer bg-emerald-950/80 border-emerald-400 hover:scale-105'
                    : 'bg-stone-900 border-stone-700 opacity-50'
                }`}
                title={craftResult ? `Craft ${getItemDisplayName(craftResult.id)} x${craftResult.count}` : 'Result Slot'}
              >
                {craftResult && <img src={getItemIcon(craftResult.id)} alt="" className="w-9 h-9 pixelated pointer-events-none" />}
                {craftResult && craftResult.count > 1 && (
                  <span className="absolute bottom-0.5 right-1 text-xs font-bold text-white drop-shadow">{craftResult.count}</span>
                )}
              </button>
              {craftResult && (
                <button
                  onClick={handleCraftMax}
                  className="text-[10px] bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-2 py-0.5 rounded cursor-pointer uppercase"
                >
                  Craft Max
                </button>
              )}
            </div>
          </div>

          {/* Inventory & Toolbar */}
          <div>
            <div className="flex justify-between items-center mb-1.5">
              <span className="text-xs font-bold text-stone-300 uppercase">Inventory</span>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setQuickMoveActive(!quickMoveActive)}
                  className={`text-[10px] font-bold px-2 py-0.5 rounded border flex items-center gap-1 cursor-pointer ${
                    quickMoveActive
                      ? 'bg-emerald-700 border-emerald-400 text-white'
                      : 'bg-stone-800 border-stone-600 text-stone-300'
                  }`}
                >
                  <Zap className="w-3 h-3" /> Quick Move {quickMoveActive ? 'ON' : 'OFF'}
                </button>
                <button
                  onClick={handleAutoStack}
                  className="text-[10px] bg-stone-800 hover:bg-stone-700 border border-stone-600 text-stone-200 font-bold px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer"
                >
                  <Layers className="w-3 h-3" /> Auto-Stack
                </button>
              </div>
            </div>

            <div className="grid grid-cols-9 gap-0.5 sm:gap-1 bg-stone-950 p-1 sm:p-2 border border-stone-800 rounded">
              {inventory.slice(9, 36).map((slot, i) => {
                const actualIdx = i + 9;
                const isSelected = selectedSlotIndex === actualIdx;
                return (
                  <button
                    key={`craft-inv-${actualIdx}`}
                    onClick={(e) => handleSlotClick(actualIdx, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      handleSplitStack(actualIdx);
                    }}
                    className={`aspect-square sm:aspect-auto sm:h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-amber-400 bg-amber-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                    title={slot ? `${getItemDisplayName(slot.id)} (${slot.count})` : 'Empty Slot'}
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
                    key={`craft-hotbar-${i}`}
                    onClick={(e) => handleSlotClick(i, e)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      handleSplitStack(i);
                    }}
                    className={`aspect-square sm:aspect-auto sm:h-10 rounded border flex items-center justify-center relative cursor-pointer ${
                      isSelected ? 'border-amber-400 bg-amber-950/60' : 'border-stone-700 bg-stone-800 hover:border-stone-500'
                    }`}
                  >
                    <span className="hidden sm:block absolute top-0 left-0.5 text-[8px] text-stone-500">{i + 1}</span>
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

        <div className="px-3 sm:px-4 py-1.5 sm:py-2 bg-stone-950 border-t border-stone-800 flex flex-wrap justify-between gap-1 text-[9px] sm:text-[10px] text-stone-400 font-mono">
          <span className="hidden sm:inline">Shift-Click: Quick Move · Right-Click: Split Stack</span>
          <span className="sm:hidden">Tap slot to select · Toggle Quick Move above</span>
          <span className="hidden sm:inline">ESC / E: Close</span>
        </div>
      </div>
    </div>
  );
};
