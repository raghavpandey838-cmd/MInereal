import React, { useMemo, useState } from 'react';
import { X, Search, Layers, ArrowUpDown, Trash2, Sparkles, Hammer, Package, BookOpen } from 'lucide-react';
import { GameMode, ItemId, ItemStack, PlayerStats } from '../game/types';
import { TextureManager } from '../game/textures';
import { CRAFTING_RECIPES, SMELTING_RECIPES, findMatchingRecipe } from '../game/recipes';
import { CREATIVE_CATALOG_ITEMS, ITEM_MAX_DURABILITY, ITEM_TO_BLOCK, getItemDisplayName } from '../game/constants';
import { sounds } from '../game/audio';

interface InventoryModalProps {
  inventory: (ItemStack | null)[];
  selectedSlot: number;
  gameMode: GameMode;
  stats: PlayerStats;
  onClose: () => void;
  onUpdateInventory: (newInv: (ItemStack | null)[]) => void;
  onSelectSlot?: (idx: number) => void;
}

const LOADOUT_KITS: { name: string; desc: string; items: ItemStack[] }[] = [
  {
    name: 'Architect Builder Kit',
    desc: 'Quartz, stone bricks, glass, lanterns, planks, and diamond pickaxe.',
    items: [
      { id: 'diamond_pickaxe', count: 1 },
      { id: 'quartz_block', count: 64 },
      { id: 'stone_bricks', count: 64 },
      { id: 'stained_glass_cyan', count: 64 },
      { id: 'oak_planks', count: 64 },
      { id: 'smooth_stone', count: 64 },
      { id: 'sea_lantern', count: 64 },
      { id: 'glowstone', count: 64 },
      { id: 'black_concrete', count: 64 },
    ],
  },
  {
    name: 'Combat & Boss Kit',
    desc: 'Diamond sword, bow, 64 arrows, shield, golden apples, and ender pearls.',
    items: [
      { id: 'diamond_sword', count: 1 },
      { id: 'bow', count: 1 },
      { id: 'shield', count: 1 },
      { id: 'arrow', count: 64 },
      { id: 'golden_apple', count: 16 },
      { id: 'cooked_beef', count: 32 },
      { id: 'ender_pearl', count: 16 },
      { id: 'tnt', count: 32 },
      { id: 'torch', count: 64 },
    ],
  },
  {
    name: 'Redstone & Lighting Kit',
    desc: 'Lanterns, glowstone, sea lanterns, slime blocks, TNT, and obsidian.',
    items: [
      { id: 'torch', count: 64 },
      { id: 'lantern', count: 64 },
      { id: 'sea_lantern', count: 64 },
      { id: 'glowstone', count: 64 },
      { id: 'redstone_lamp', count: 64 },
      { id: 'redstone_block', count: 64 },
      { id: 'slime_block', count: 64 },
      { id: 'obsidian', count: 64 },
      { id: 'tnt', count: 64 },
    ],
  },
];

export const InventoryModal: React.FC<InventoryModalProps> = ({
  inventory,
  selectedSlot,
  gameMode,
  stats,
  onClose,
  onUpdateInventory,
  onSelectSlot,
}) => {
  const [activeTab, setActiveTab] = useState<'workbench' | 'catalog' | 'recipes'>('workbench');
  const [craftGrid, setCraftGrid] = useState<(ItemStack | null)[]>([null, null, null, null]);
  const [selectedSlotRef, setSelectedSlotRef] = useState<{ area: 'inv' | 'craft'; index: number } | null>(null);
  const [quickMove, setQuickMove] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [catalogCategory, setCatalogCategory] = useState<'all' | 'blocks' | 'decor' | 'furniture' | 'nature' | 'lighting' | 'tools' | 'food'>('all');
  const [hoveredItem, setHoveredItem] = useState<ItemStack | null>(null);

  const craftOutput = useMemo(() => findMatchingRecipe(craftGrid, 2), [craftGrid]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CREATIVE_CATALOG_ITEMS.filter((entry) => {
      if (catalogCategory !== 'all' && entry.category !== catalogCategory) return false;
      if (!q) return true;
      return getItemDisplayName(entry.id).toLowerCase().includes(q) || entry.id.includes(q);
    });
  }, [searchQuery, catalogCategory]);

  const addItemToInventory = (stack: ItemStack, targetInv?: (ItemStack | null)[]): (ItemStack | null)[] => {
    const next = [...(targetInv || inventory)];
    let remaining = stack.count;
    const isTool = !!ITEM_MAX_DURABILITY[stack.id];
    const maxStack = isTool ? 1 : 64;

    if (!isTool) {
      for (let i = 0; i < next.length && remaining > 0; i++) {
        const cur = next[i];
        if (cur && cur.id === stack.id && cur.count < maxStack) {
          const add = Math.min(maxStack - cur.count, remaining);
          next[i] = { ...cur, count: cur.count + add };
          remaining -= add;
        }
      }
    }

    while (remaining > 0) {
      const emptyIdx = next.findIndex((s) => s === null);
      if (emptyIdx === -1) break;
      const take = Math.min(maxStack, remaining);
      const maxDur = ITEM_MAX_DURABILITY[stack.id];
      next[emptyIdx] = maxDur
        ? { ...stack, count: take, durability: stack.durability ?? maxDur, maxDurability: stack.maxDurability ?? maxDur }
        : { ...stack, count: take };
      remaining -= take;
    }

    return next;
  };

  const handleQuickMoveInv = (idx: number) => {
    const item = inventory[idx];
    if (!item) return;

    const next = [...inventory];
    const isHotbar = idx < 9;
    const start = isHotbar ? 9 : 0;
    const end = isHotbar ? 36 : 9;
    let remaining = item.count;
    const maxStack = ITEM_MAX_DURABILITY[item.id] ? 1 : 64;

    if (maxStack > 1) {
      for (let i = start; i < end && remaining > 0; i++) {
        const cur = next[i];
        if (cur && cur.id === item.id && cur.count < maxStack) {
          const add = Math.min(maxStack - cur.count, remaining);
          next[i] = { ...cur, count: cur.count + add };
          remaining -= add;
        }
      }
    }
    for (let i = start; i < end && remaining > 0; i++) {
      if (!next[i]) {
        next[i] = { ...item, count: remaining };
        remaining = 0;
      }
    }

    if (remaining === 0) {
      next[idx] = null;
    } else {
      next[idx] = { ...item, count: remaining };
    }
    onUpdateInventory(next);
    sounds.playPop();
  };

  const handleSlotLeftClick = (area: 'inv' | 'craft', idx: number, e: React.MouseEvent) => {
    e.stopPropagation();

    if (area === 'inv' && (e.shiftKey || quickMove)) {
      handleQuickMoveInv(idx);
      return;
    }

    if (!selectedSlotRef) {
      const item = area === 'inv' ? inventory[idx] : craftGrid[idx];
      if (item) {
        setSelectedSlotRef({ area, index: idx });
        sounds.playPop();
      }
      return;
    }

    if (selectedSlotRef.area === area && selectedSlotRef.index === idx) {
      setSelectedSlotRef(null);
      return;
    }

    const nextInv = [...inventory];
    const nextCraft = [...craftGrid];

    const getSlot = (ref: { area: 'inv' | 'craft'; index: number }) =>
      ref.area === 'inv' ? nextInv[ref.index] : nextCraft[ref.index];
    const setSlot = (ref: { area: 'inv' | 'craft'; index: number }, val: ItemStack | null) => {
      if (ref.area === 'inv') nextInv[ref.index] = val;
      else nextCraft[ref.index] = val;
    };

    const src = getSlot(selectedSlotRef);
    const dst = getSlot({ area, index: idx });

    if (src && dst && src.id === dst.id && !ITEM_MAX_DURABILITY[src.id]) {
      const space = 64 - dst.count;
      const move = Math.min(space, src.count);
      setSlot({ area, index: idx }, { ...dst, count: dst.count + move });
      const left = src.count - move;
      setSlot(selectedSlotRef, left > 0 ? { ...src, count: left } : null);
    } else {
      setSlot({ area, index: idx }, src);
      setSlot(selectedSlotRef, dst);
    }

    onUpdateInventory(nextInv);
    setCraftGrid(nextCraft);
    setSelectedSlotRef(null);
    sounds.playPop();
  };

  const handleSlotRightClick = (area: 'inv' | 'craft', idx: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    // If a source is selected and target is empty or same item, drop 1 item!
    if (selectedSlotRef && (selectedSlotRef.area !== area || selectedSlotRef.index !== idx)) {
      const nextInv = [...inventory];
      const nextCraft = [...craftGrid];
      const getSlot = (ref: { area: 'inv' | 'craft'; index: number }) =>
        ref.area === 'inv' ? nextInv[ref.index] : nextCraft[ref.index];
      const setSlot = (ref: { area: 'inv' | 'craft'; index: number }, val: ItemStack | null) => {
        if (ref.area === 'inv') nextInv[ref.index] = val;
        else nextCraft[ref.index] = val;
      };

      const src = getSlot(selectedSlotRef);
      const dst = getSlot({ area, index: idx });
      if (src && (!dst || (dst.id === src.id && dst.count < 64 && !ITEM_MAX_DURABILITY[src.id]))) {
        setSlot({ area, index: idx }, dst ? { ...dst, count: dst.count + 1 } : { ...src, count: 1 });
        setSlot(selectedSlotRef, src.count > 1 ? { ...src, count: src.count - 1 } : null);
        if (src.count <= 1) setSelectedSlotRef(null);
        onUpdateInventory(nextInv);
        setCraftGrid(nextCraft);
        sounds.playPop();
        return;
      }
    }

    // Otherwise split stack in half into an empty slot
    const list = area === 'inv' ? [...inventory] : [...craftGrid];
    const item = list[idx];
    if (!item || item.count <= 1) return;

    const half = Math.floor(item.count / 2);
    list[idx] = { ...item, count: item.count - half };
    const nextInv = area === 'inv' ? list : addItemToInventory({ ...item, count: half });

    if (area === 'inv') {
      const emptyIdx = nextInv.findIndex((s, i) => s === null && i !== idx);
      if (emptyIdx === -1) return;
      nextInv[emptyIdx] = { ...item, count: half };
      onUpdateInventory(nextInv);
    } else {
      setCraftGrid(list);
      onUpdateInventory(nextInv);
    }
    sounds.playPop();
  };

  const handleCraft = (craftAll: boolean = false) => {
    let result = findMatchingRecipe(craftGrid, 2);
    if (!result) return;

    let nextInv = [...inventory];
    let nextCraft = [...craftGrid];
    const loops = craftAll ? 64 : 1;

    for (let step = 0; step < loops && result; step++) {
      const beforeFree = JSON.stringify(nextInv);
      const updated = addItemToInventory({ ...result }, nextInv);
      if (JSON.stringify(updated) === beforeFree) break;
      nextInv = updated;
      nextCraft = nextCraft.map((slot) =>
        slot ? (slot.count > 1 ? { ...slot, count: slot.count - 1 } : null) : null
      );
      result = findMatchingRecipe(nextCraft, 2);
    }

    onUpdateInventory(nextInv);
    setCraftGrid(nextCraft);
    sounds.playCraft();
  };

  const handleClearCraftGrid = () => {
    let nextInv = [...inventory];
    for (const slot of craftGrid) {
      if (slot) nextInv = addItemToInventory(slot, nextInv);
    }
    setCraftGrid([null, null, null, null]);
    onUpdateInventory(nextInv);
    sounds.playPop();
  };

  const handleAutoStackAndSort = () => {
    const nextInv = [...inventory];
    // Keep hotbar 0..8 order, consolidate & sort storage 9..35
    const consolidated: ItemStack[] = [];
    for (let i = 9; i < 36; i++) {
      const item = nextInv[i];
      if (!item) continue;
      if (ITEM_MAX_DURABILITY[item.id]) {
        consolidated.push({ ...item });
        continue;
      }
      let rem = item.count;
      for (const existing of consolidated) {
        if (existing.id === item.id && existing.count < 64) {
          const add = Math.min(64 - existing.count, rem);
          existing.count += add;
          rem -= add;
        }
      }
      while (rem > 0) {
        const take = Math.min(64, rem);
        consolidated.push({ id: item.id, count: take });
        rem -= take;
      }
    }
    consolidated.sort((a, b) => a.id.localeCompare(b.id));
    for (let i = 9; i < 36; i++) {
      nextInv[i] = consolidated[i - 9] || null;
    }
    onUpdateInventory(nextInv);
    sounds.playCraft();
  };

  const handleDeleteSelected = () => {
    if (!selectedSlotRef) return;
    if (selectedSlotRef.area === 'inv') {
      const next = [...inventory];
      next[selectedSlotRef.index] = null;
      onUpdateInventory(next);
    } else {
      const next = [...craftGrid];
      next[selectedSlotRef.index] = null;
      setCraftGrid(next);
    }
    setSelectedSlotRef(null);
    sounds.playPop();
  };

  const handleGiveCatalogItem = (id: ItemId) => {
    const maxDur = ITEM_MAX_DURABILITY[id];
    const count = maxDur ? 1 : 64;
    const next = [...inventory];
    // Prefer placing into active hotbar slot if empty or matching, otherwise add to inventory
    const cur = next[selectedSlot];
    if (!cur || (cur.id === id && !maxDur && cur.count < 64)) {
      next[selectedSlot] = maxDur ? { id, count, durability: maxDur, maxDurability: maxDur } : { id, count };
      onUpdateInventory(next);
    } else {
      onUpdateInventory(
        addItemToInventory(
          maxDur ? { id, count, durability: maxDur, maxDurability: maxDur } : { id, count },
          next
        )
      );
    }
    sounds.playPop();
  };

  const handleApplyLoadout = (items: ItemStack[]) => {
    const next = [...inventory];
    for (let i = 0; i < 9; i++) {
      next[i] = items[i] ? { ...items[i] } : null;
    }
    onUpdateInventory(next);
    sounds.playLevelUp();
  };

  const canAffordRecipe = (recipeIdx: number) => {
    const r = CRAFTING_RECIPES[recipeIdx];
    const pat = r.grid || r.pattern;
    if (!pat) return false;
    const needed = new Map<string, number>();
    for (const row of pat) {
      for (const cell of row) {
        if (cell) needed.set(cell, (needed.get(cell) || 0) + 1);
      }
    }
    for (const [id, reqCount] of needed.entries()) {
      const owned = inventory.reduce((sum, s) => (s && s.id === id ? sum + s.count : sum), 0);
      if (owned < reqCount) return false;
    }
    return true;
  };

  const handleOneClickRecipe = (recipeIdx: number) => {
    const r = CRAFTING_RECIPES[recipeIdx];
    const pat = r.grid || r.pattern;
    if (!pat) return;

    if (gameMode !== 'creative' && !canAffordRecipe(recipeIdx)) return;

    let nextInv = [...inventory];
    if (gameMode !== 'creative') {
      for (const row of pat) {
        for (const cell of row) {
          if (!cell) continue;
          for (let i = 0; i < nextInv.length; i++) {
            const s = nextInv[i];
            if (s && s.id === cell) {
              nextInv[i] = s.count > 1 ? { ...s, count: s.count - 1 } : null;
              break;
            }
          }
        }
      }
    }
    nextInv = addItemToInventory({ id: r.result.id, count: r.result.count }, nextInv);
    onUpdateInventory(nextInv);
    sounds.playCraft();
  };

  const renderSlot = (slot: ItemStack | null, area: 'inv' | 'craft', idx: number, hotkeyLabel?: string) => {
    const isSelected = selectedSlotRef?.area === area && selectedSlotRef.index === idx;
    const isHotbarActive = area === 'inv' && idx === selectedSlot;
    return (
      <button
        key={`${area}-${idx}`}
        type="button"
        onClick={(e) => handleSlotLeftClick(area, idx, e)}
        onContextMenu={(e) => handleSlotRightClick(area, idx, e)}
        onMouseEnter={() => setHoveredItem(slot)}
        onMouseLeave={() => setHoveredItem(null)}
        className={`w-full aspect-square max-w-[40px] sm:w-10 sm:h-10 relative flex items-center justify-center border rounded transition-all cursor-pointer select-none ${
          isSelected
            ? 'bg-emerald-950/70 border-emerald-400 ring-2 ring-emerald-400/50 scale-105'
            : isHotbarActive
            ? 'bg-stone-800 border-amber-400/80'
            : 'bg-stone-950/90 border-stone-700 hover:border-stone-400'
        }`}
        title={slot ? `${getItemDisplayName(slot.id)} (${slot.count})` : 'Empty Slot'}
      >
        {hotkeyLabel && (
          <span className="hidden sm:block absolute top-0.5 left-1 text-[9px] text-stone-500 font-mono leading-none pointer-events-none">
            {hotkeyLabel}
          </span>
        )}
        {slot && (
          <>
            <img
              src={TextureManager.getItemIcon(slot.id)}
              alt={getItemDisplayName(slot.id)}
              className="w-5 h-5 sm:w-7 sm:h-7 object-contain pointer-events-none"
            />
            {slot.count > 1 && (
              <span className="absolute bottom-0 right-0.5 sm:bottom-0.5 sm:right-1 text-[9px] sm:text-[11px] font-bold text-white tabular-nums drop-shadow-[0_1px_2px_#000] pointer-events-none">
                {slot.count}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))]"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-stone-900 border border-stone-700 rounded-lg shadow-2xl p-2.5 sm:p-5 text-stone-100 flex flex-col max-h-[92dvh] sm:max-h-[90vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-800 pb-2 sm:pb-3 mb-2 sm:mb-3 gap-2">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold tracking-wide text-white truncate">Inventory &amp; Crafting Workbench</h2>
            <p className="text-[10px] sm:text-xs text-stone-400 mt-0.5 truncate">
              HP {stats.health}/{stats.maxHealth} · Hunger {stats.hunger}/{stats.maxHunger} · Lv {stats.level} · {gameMode.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 sm:p-1.5 rounded hover:bg-stone-800 text-stone-400 hover:text-white transition-colors shrink-0 cursor-pointer"
            title="Close Inventory (E or Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 mb-2 sm:mb-3">
          <div className="flex items-center gap-1 bg-stone-950 p-1 rounded border border-stone-800 overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setActiveTab('workbench')}
              className={`shrink-0 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap ${
                activeTab === 'workbench' ? 'bg-emerald-600 text-white' : 'text-stone-400 hover:text-white'
              }`}
            >
              <Hammer className="w-3.5 h-3.5" />
              Workbench
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('catalog')}
              className={`shrink-0 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap ${
                activeTab === 'catalog' ? 'bg-emerald-600 text-white' : 'text-stone-400 hover:text-white'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Item Catalog
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('recipes')}
              className={`shrink-0 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap ${
                activeTab === 'recipes' ? 'bg-emerald-600 text-white' : 'text-stone-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Recipe Book
            </button>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setQuickMove((v) => !v)}
              className={`px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded border transition-colors whitespace-nowrap ${
                quickMove
                  ? 'bg-emerald-950/70 border-emerald-400 text-emerald-300'
                  : 'bg-stone-800 border-stone-700 text-stone-300 hover:border-stone-500'
              }`}
              title="Toggle Quick-Move (or hold Shift + Click)"
            >
              Quick-Move: {quickMove ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={handleAutoStackAndSort}
              className="px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded bg-stone-800 border border-stone-700 text-stone-200 hover:border-stone-500 flex items-center gap-1 whitespace-nowrap"
              title="Merge identical stacks and sort storage alphabetically"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              Sort
            </button>
            <button
              type="button"
              onClick={handleDeleteSelected}
              disabled={!selectedSlotRef}
              className="px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded bg-stone-800 border border-stone-700 text-red-300 hover:border-red-500 disabled:opacity-40 flex items-center gap-1 whitespace-nowrap"
              title="Delete selected item stack"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Trash
            </button>
          </div>
        </div>

        {/* Main Tab Content */}
        <div className="flex-1 overflow-y-auto pr-0.5 sm:pr-1 space-y-2.5 sm:space-y-4 min-h-0">
          {activeTab === 'workbench' && (
            <>
              {/* 2x2 Crafting Section */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4 bg-stone-950/70 border border-stone-800 rounded p-2.5 sm:p-3">
                <div className="flex items-center justify-center sm:justify-start gap-3 sm:gap-4">
                  <div className="w-[86px] sm:w-auto shrink-0">
                    <div className="text-[11px] sm:text-xs font-semibold text-stone-300 mb-1 sm:mb-1.5">2×2 Crafting</div>
                    <div className="grid grid-cols-2 gap-1 sm:gap-1.5">
                      {craftGrid.map((slot, i) => renderSlot(slot, 'craft', i))}
                    </div>
                  </div>
                  <span className="text-stone-500 text-lg font-bold">→</span>
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleCraft(false)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        handleCraft(true);
                      }}
                      disabled={!craftOutput}
                      className={`w-12 h-12 rounded border-2 flex items-center justify-center relative transition-all ${
                        craftOutput
                          ? 'bg-emerald-950/60 border-emerald-400 hover:bg-emerald-900/60 cursor-pointer'
                          : 'bg-stone-950 border-stone-800 opacity-50'
                      }`}
                      title={
                        craftOutput
                          ? `Left-click to craft ${craftOutput.count}× ${getItemDisplayName(craftOutput.id)} · Right-click to craft max`
                          : 'Crafting output'
                      }
                    >
                      {craftOutput && (
                        <>
                          <img
                            src={TextureManager.getItemIcon(craftOutput.id)}
                            alt={craftOutput.id}
                            className="w-8 h-8 object-contain"
                          />
                          {craftOutput.count > 1 && (
                            <span className="absolute bottom-0.5 right-1 text-xs font-bold text-emerald-300 tabular-nums">
                              {craftOutput.count}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                    {craftOutput && (
                      <button
                        type="button"
                        onClick={() => handleCraft(true)}
                        className="text-[10px] font-semibold text-emerald-400 hover:text-emerald-300"
                      >
                        Craft All
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick Controls & Tooltip Inspector */}
                <div className="flex-1 flex flex-col items-center sm:items-end justify-between text-center sm:text-right gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={handleClearCraftGrid}
                    className="px-2.5 py-1 text-[11px] sm:text-xs bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded text-stone-300"
                  >
                    Return Craft Items
                  </button>
                  <div className="text-[11px] sm:text-xs text-stone-300 min-h-[1.75rem] sm:min-h-[2.25rem]">
                    {hoveredItem ? (
                      <div>
                        <div className="font-semibold text-white">
                          {getItemDisplayName(hoveredItem.id)} × {hoveredItem.count}
                        </div>
                        <div className="text-stone-400">
                          {ITEM_TO_BLOCK[hoveredItem.id] !== undefined
                            ? 'Placeable Block'
                            : ITEM_MAX_DURABILITY[hoveredItem.id]
                            ? `Tool / Gear · Max Durability ${ITEM_MAX_DURABILITY[hoveredItem.id]}`
                            : 'Crafting / Utility Item'}
                        </div>
                      </div>
                    ) : (
                      <div className="text-stone-500">
                        <span className="hidden sm:inline">Click to select/swap · Right-click to split · Shift+Click to quick-move</span>
                        <span className="sm:hidden">Tap to select/swap · Toggle Quick-Move above</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'catalog' && (
            <div className="space-y-2.5 sm:space-y-3 bg-stone-950/70 border border-stone-800 rounded p-2 sm:p-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[160px] w-full sm:w-auto">
                  <Search className="w-4 h-4 text-stone-500 absolute left-2.5 top-2.5 sm:top-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search blocks, tools, lighting..."
                    className="w-full bg-stone-900 border border-stone-700 rounded pl-8 pr-3 py-1.5 text-base sm:text-xs text-white focus:outline-none focus:border-emerald-500 select-text"
                  />
                </div>
                <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5 sm:flex-wrap sm:overflow-visible">
                  {(['all', 'blocks', 'decor', 'furniture', 'nature', 'lighting', 'tools', 'food'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCatalogCategory(cat)}
                      className={`shrink-0 px-2.5 py-1 text-[11px] sm:text-xs rounded capitalize transition-colors ${
                        catalogCategory === cat
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'bg-stone-900 text-stone-400 hover:text-white border border-stone-800'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-5 min-[380px]:grid-cols-6 sm:grid-cols-9 gap-1 sm:gap-1.5 max-h-44 sm:max-h-48 overflow-y-auto p-0.5 sm:p-1">
                {filteredCatalog.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleGiveCatalogItem(item.id)}
                    onMouseEnter={() => setHoveredItem({ id: item.id, count: ITEM_MAX_DURABILITY[item.id] ? 1 : 64 })}
                    onMouseLeave={() => setHoveredItem(null)}
                    className="h-12 bg-stone-900 hover:bg-stone-800 border border-stone-700 hover:border-emerald-400 rounded flex flex-col items-center justify-center p-1 transition-all"
                    title={`Add ${getItemDisplayName(item.id)} to Hotbar / Inventory`}
                  >
                    <img
                      src={TextureManager.getItemIcon(item.id)}
                      alt={getItemDisplayName(item.id)}
                      className="w-7 h-7 object-contain"
                    />
                  </button>
                ))}
              </div>

              {/* Quick Loadout Kits */}
              <div className="border-t border-stone-800 pt-2.5">
                <div className="text-xs font-semibold text-stone-300 mb-2 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  1-Click Hotbar Loadout Kits
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {LOADOUT_KITS.map((kit) => (
                    <button
                      key={kit.name}
                      type="button"
                      onClick={() => handleApplyLoadout(kit.items)}
                      className="p-2 text-left bg-stone-900 hover:bg-stone-800 border border-stone-700 hover:border-emerald-400 rounded transition-colors"
                    >
                      <div className="text-xs font-semibold text-white">{kit.name}</div>
                      <div className="text-[11px] text-stone-400 line-clamp-2 mt-0.5">{kit.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'recipes' && (
            <div className="space-y-3 bg-stone-950/70 border border-stone-800 rounded p-3">
              <div className="text-xs text-stone-400">
                Click any available recipe to craft immediately into your inventory.
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                {CRAFTING_RECIPES.map((r, idx) => {
                  const affordable = gameMode === 'creative' || canAffordRecipe(idx);
                  return (
                    <button
                      key={r.name || idx}
                      type="button"
                      onClick={() => handleOneClickRecipe(idx)}
                      disabled={!affordable}
                      className={`p-2 rounded border flex items-center justify-between text-left transition-colors ${
                        affordable
                          ? 'bg-stone-900 border-stone-700 hover:border-emerald-400 cursor-pointer'
                          : 'bg-stone-950 border-stone-800 opacity-50 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <img
                          src={TextureManager.getItemIcon(r.result.id)}
                          alt={r.name || r.result.id}
                          className="w-7 h-7 object-contain"
                        />
                        <div>
                          <div className="text-xs font-semibold text-white">
                            {r.name || getItemDisplayName(r.result.id)}
                          </div>
                          <div className="text-[11px] text-stone-400">Yields {r.result.count}</div>
                        </div>
                      </div>
                      <span className={`text-xs font-semibold ${affordable ? 'text-emerald-400' : 'text-stone-500'}`}>
                        {affordable ? 'Craft' : 'Missing'}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-stone-800 pt-2">
                <div className="text-xs font-semibold text-stone-300 mb-1">Furnace Smelting Reference</div>
                <div className="flex flex-wrap gap-3 text-xs text-stone-400">
                  {SMELTING_RECIPES.map((sr) => (
                    <span key={sr.input}>
                      {getItemDisplayName(sr.input)} → {getItemDisplayName(sr.output)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Persistent 27-Slot Storage Grid */}
          <div>
            <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-stone-400 mb-1 sm:mb-1.5 flex-wrap">
              <span className="font-semibold text-stone-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                Storage (27 Slots)
              </span>
              {selectedSlotRef && (
                <span className="text-emerald-400 text-[10px] sm:text-xs">
                  Selected · Tap target slot
                </span>
              )}
            </div>
            <div className="grid grid-cols-9 gap-0.5 sm:gap-1.5 bg-stone-950/70 p-1 sm:p-2 border border-stone-800 rounded justify-items-center">
              {inventory.slice(9, 36).map((slot, i) => renderSlot(slot, 'inv', i + 9))}
            </div>
          </div>

          {/* Persistent 9-Slot Hotbar */}
          <div>
            <div className="flex items-center justify-between text-[11px] sm:text-xs text-stone-400 mb-1 sm:mb-1.5">
              <span className="font-semibold text-stone-300">
                Hotbar<span className="hidden sm:inline"> (Keys 1–9)</span>
              </span>
              {onSelectSlot && <span>Active: {selectedSlot + 1}</span>}
            </div>
            <div className="grid grid-cols-9 gap-0.5 sm:gap-1.5 bg-stone-950/70 p-1 sm:p-2 border border-stone-800 rounded justify-items-center">
              {inventory.slice(0, 9).map((slot, i) => renderSlot(slot, 'inv', i, String(i + 1)))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
