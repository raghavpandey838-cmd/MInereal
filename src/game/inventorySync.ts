/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ITEM_MAX_DURABILITY } from './constants';
import { ItemId, ItemStack } from './types';

export function cloneInventoryStacks(inv: (ItemStack | null)[]): (ItemStack | null)[] {
  return inv.map((s) => (s ? { ...s } : null));
}

export function addItemToInventoryList(
  inv: (ItemStack | null)[],
  id: ItemId,
  count: number,
  durability?: number,
  maxDurability?: number
): (ItemStack | null)[] {
  const next = inv.map((s) => (s ? { ...s } : null));
  let remaining = count;
  const maxDur = maxDurability ?? ITEM_MAX_DURABILITY[id];
  const stackLimit = maxDur ? 1 : 64;

  if (stackLimit > 1) {
    for (let i = 0; i < next.length && remaining > 0; i++) {
      if (next[i] && next[i]!.id === id && next[i]!.count < stackLimit) {
        const add = Math.min(stackLimit - next[i]!.count, remaining);
        next[i]!.count += add;
        remaining -= add;
      }
    }
  }

  for (let i = 0; i < next.length && remaining > 0; i++) {
    if (!next[i]) {
      const add = Math.min(stackLimit, remaining);
      next[i] = maxDur
        ? { id, count: add, durability: durability ?? maxDur, maxDurability: maxDur }
        : { id, count: add };
      remaining -= add;
    }
  }
  return next;
}

export function itemStackSig(s: ItemStack): string {
  return `${s.id}|${s.durability ?? ''}|${s.maxDurability ?? ''}`;
}

interface DurabilityTransition {
  slot: number;
  id: ItemId;
  fromDur: number;
  toDur: number;
  maxDur: number;
}

function getMaxDurability(s: ItemStack): number | undefined {
  return s.maxDurability ?? ITEM_MAX_DURABILITY[s.id];
}

function applyDurabilityTransitions(
  next: (ItemStack | null)[],
  transitions: DurabilityTransition[],
  usedSlots: Set<number>
): void {
  for (const t of transitions) {
    let targetIdx = -1;

    // 1) Exact match in the original slot
    if (t.slot >= 0 && t.slot < next.length && !usedSlots.has(t.slot)) {
      const cur = next[t.slot];
      if (cur && cur.id === t.id && (cur.durability ?? t.maxDur) === t.fromDur) {
        targetIdx = t.slot;
      }
    }

    // 2) Same item ID in the original slot (even if local durability also drifted)
    if (targetIdx < 0 && t.slot >= 0 && t.slot < next.length && !usedSlots.has(t.slot)) {
      const cur = next[t.slot];
      if (cur && cur.id === t.id) {
        targetIdx = t.slot;
      }
    }

    // 3) Exact durability match elsewhere (e.g., player moved tool to another slot)
    if (targetIdx < 0) {
      for (let i = 0; i < next.length; i++) {
        if (usedSlots.has(i)) continue;
        const cur = next[i];
        if (cur && cur.id === t.id && (cur.durability ?? t.maxDur) === t.fromDur) {
          targetIdx = i;
          break;
        }
      }
    }

    // 4) Same item ID elsewhere, picking durability closest to fromDur
    if (targetIdx < 0) {
      let bestDiff = Infinity;
      for (let i = 0; i < next.length; i++) {
        if (usedSlots.has(i)) continue;
        const cur = next[i];
        if (cur && cur.id === t.id) {
          const curDur = cur.durability ?? t.maxDur;
          const diff = Math.abs(curDur - t.fromDur);
          if (diff < bestDiff) {
            bestDiff = diff;
            targetIdx = i;
          }
        }
      }
    }

    // If the durable item no longer exists locally (e.g., dropped/destroyed), never duplicate it.
    if (targetIdx < 0) continue;

    usedSlots.add(targetIdx);
    const target = next[targetIdx]!;
    const curDur = target.durability ?? t.maxDur;
    const resolvedDur = Math.min(curDur, t.toDur);
    if (resolvedDur <= 0) {
      next[targetIdx] = null;
    } else {
      next[targetIdx] = {
        ...target,
        durability: resolvedDur,
        maxDurability: target.maxDurability ?? t.maxDur,
      };
    }
  }
}

export function reconcileServerInventoryWithLocal(
  localInv: (ItemStack | null)[],
  baseServerInv: (ItemStack | null)[],
  nextServerInv: (ItemStack | null)[]
): (ItemStack | null)[] {
  const next = cloneInventoryStacks(localInv);
  const deltaMap = new Map<
    string,
    { sample: ItemStack; delta: number; removedSlots: number[]; addedSlots: number[] }
  >();
  const durabilityTransitions: DurabilityTransition[] = [];
  const handledSlots = new Set<number>();

  const len = Math.max(baseServerInv.length, nextServerInv.length);

  // Pair same-slot durability mutations first so they update in-place and never duplicate a dropped tool.
  for (let i = 0; i < len; i++) {
    const b = baseServerInv[i] ?? null;
    const n = nextServerInv[i] ?? null;
    if (!b || !n || b.id !== n.id || b.count !== 1 || n.count !== 1) continue;
    const maxDur = getMaxDurability(b) ?? getMaxDurability(n);
    if (!maxDur) continue;
    const bDur = b.durability ?? maxDur;
    const nDur = n.durability ?? maxDur;
    if (bDur !== nDur) {
      durabilityTransitions.push({
        slot: i,
        id: b.id,
        fromDur: bDur,
        toDur: nDur,
        maxDur,
      });
      handledSlots.add(i);
    }
  }

  for (let i = 0; i < len; i++) {
    if (handledSlots.has(i)) continue;
    const b = baseServerInv[i] ?? null;
    const n = nextServerInv[i] ?? null;
    if (b && b.count > 0) {
      const sig = itemStackSig(b);
      let entry = deltaMap.get(sig);
      if (!entry) {
        entry = { sample: b, delta: 0, removedSlots: [], addedSlots: [] };
        deltaMap.set(sig, entry);
      }
      entry.delta -= b.count;
      if (!n || itemStackSig(n) !== sig || n.count < b.count) {
        entry.removedSlots.push(i);
      }
    }
    if (n && n.count > 0) {
      const sig = itemStackSig(n);
      let entry = deltaMap.get(sig);
      if (!entry) {
        entry = { sample: n, delta: 0, removedSlots: [], addedSlots: [] };
        deltaMap.set(sig, entry);
      }
      entry.delta += n.count;
      if (!b || itemStackSig(b) !== sig || n.count > b.count) {
        entry.addedSlots.push(i);
      }
    }
  }

  // Also pair cross-slot durability mutations (same durable item ID removed from one slot and added in another).
  const remByDurableId = new Map<string, string[]>();
  const addByDurableId = new Map<string, string[]>();
  deltaMap.forEach((entry, sig) => {
    const maxDur = getMaxDurability(entry.sample);
    if (!maxDur) return;
    if (entry.delta < 0) {
      const list = remByDurableId.get(entry.sample.id) ?? [];
      list.push(sig);
      remByDurableId.set(entry.sample.id, list);
    } else if (entry.delta > 0) {
      const list = addByDurableId.get(entry.sample.id) ?? [];
      list.push(sig);
      addByDurableId.set(entry.sample.id, list);
    }
  });

  remByDurableId.forEach((remSigs, id) => {
    const addSigs = addByDurableId.get(id);
    if (!addSigs) return;
    for (const rSig of remSigs) {
      const rEntry = deltaMap.get(rSig)!;
      for (const aSig of addSigs) {
        if (rEntry.delta >= 0) break;
        const aEntry = deltaMap.get(aSig)!;
        while (rEntry.delta < 0 && aEntry.delta > 0) {
          const maxDur = getMaxDurability(rEntry.sample) ?? getMaxDurability(aEntry.sample)!;
          const slot = rEntry.removedSlots.shift() ?? -1;
          aEntry.addedSlots.shift();
          durabilityTransitions.push({
            slot,
            id: rEntry.sample.id,
            fromDur: rEntry.sample.durability ?? maxDur,
            toDur: aEntry.sample.durability ?? maxDur,
            maxDur,
          });
          rEntry.delta += 1;
          aEntry.delta -= 1;
        }
      }
    }
  });

  const usedDurSlots = new Set<number>();
  applyDurabilityTransitions(next, durabilityTransitions, usedDurSlots);

  deltaMap.forEach((entry, sig) => {
    if (entry.delta >= 0) return;
    let toRemove = -entry.delta;
    const trySlot = (idx: number, matchByIdOnly = false) => {
      const cur = next[idx];
      if (!cur || toRemove <= 0) return;
      if (matchByIdOnly) {
        if (cur.id !== entry.sample.id) return;
      } else if (itemStackSig(cur) !== sig) {
        return;
      }
      const take = Math.min(cur.count, toRemove);
      cur.count -= take;
      toRemove -= take;
      if (cur.count <= 0) next[idx] = null;
    };
    for (const idx of entry.removedSlots) trySlot(idx);
    for (let i = 0; i < next.length && toRemove > 0; i++) trySlot(i);
    // Fallback for durable tools whose local durability drifted slightly before server ack
    if (toRemove > 0 && getMaxDurability(entry.sample)) {
      for (const idx of entry.removedSlots) trySlot(idx, true);
      for (let i = 0; i < next.length && toRemove > 0; i++) trySlot(i, true);
    }
  });

  deltaMap.forEach((entry) => {
    if (entry.delta <= 0) return;
    let remaining = entry.delta;
    const s = entry.sample;
    const maxDur = getMaxDurability(s);
    const stackLimit = maxDur ? 1 : 64;

    for (const idx of entry.addedSlots) {
      if (remaining <= 0) break;
      const cur = next[idx];
      if (!cur) {
        const add = Math.min(stackLimit, remaining);
        next[idx] = maxDur
          ? { id: s.id, count: add, durability: s.durability ?? maxDur, maxDurability: maxDur }
          : { id: s.id, count: add };
        remaining -= add;
      } else if (!maxDur && cur.id === s.id && cur.count < 64) {
        const add = Math.min(64 - cur.count, remaining);
        cur.count += add;
        remaining -= add;
      }
    }

    if (remaining > 0) {
      const added = addItemToInventoryList(
        next,
        s.id,
        remaining,
        s.durability,
        s.maxDurability
      );
      for (let i = 0; i < next.length; i++) next[i] = added[i];
    }
  });

  return next;
}

export interface IncomingInventorySyncState {
  currentInventory: (ItemStack | null)[];
  lastSentInvJson: string;
  localInvDirty: boolean;
  localInvSeq: number;
  lastServerInv: (ItemStack | null)[] | null;
  invSnapshotsBySeq: Map<number, (ItemStack | null)[]>;
}

export interface IncomingInventorySyncResult {
  ignored: boolean;
  nextInventory?: (ItemStack | null)[];
  markDirty?: boolean;
  skipPersist?: boolean;
  nextLastSentInvJson?: string;
  nextLocalInvDirty?: boolean;
  nextLastServerInv?: (ItemStack | null)[];
  ackKey?: number;
  pickupOutcome?: 'applied' | 'deferred';
}

export function resolveIncomingInventorySync(
  state: IncomingInventorySyncState,
  inventoryJson: string,
  ackedClientInvSeq?: number,
  reason?: string
): IncomingInventorySyncResult {
  let parsed: (ItemStack | null)[];
  try {
    const rawParsed = JSON.parse(inventoryJson) as unknown;
    if (!Array.isArray(rawParsed) || rawParsed.length !== 36) {
      return { ignored: true };
    }
    parsed = rawParsed as (ItemStack | null)[];
  } catch {
    return { ignored: true };
  }

  const ackKey = typeof ackedClientInvSeq === 'number' ? ackedClientInvSeq : 0;
  const currentJson = JSON.stringify(state.currentInventory);
  const hasUnflushedLocalChange = currentJson !== state.lastSentInvJson || state.localInvDirty;
  const isStaleAck = typeof ackedClientInvSeq === 'number' && ackedClientInvSeq < state.localInvSeq;

  if (!hasUnflushedLocalChange && !isStaleAck) {
    return {
      ignored: false,
      nextInventory: parsed,
      markDirty: false,
      skipPersist: true,
      nextLastSentInvJson: inventoryJson,
      nextLocalInvDirty: false,
      nextLastServerInv: cloneInventoryStacks(parsed),
      ackKey,
      ...(reason === 'item_pickup' ? { pickupOutcome: 'applied' as const } : {}),
    };
  }

  if (reason === 'item_pickup') {
    return {
      ignored: false,
      nextLastServerInv: cloneInventoryStacks(parsed),
      ackKey,
      pickupOutcome: 'deferred',
    };
  }

  if (reason === 'mythic_kit') {
    const merged = cloneInventoryStacks(state.currentInventory);
    for (let i = 0; i < 9; i++) {
      merged[i] = parsed[i] ? { ...parsed[i]! } : null;
    }
    return {
      ignored: false,
      nextInventory: merged,
      markDirty: true,
      skipPersist: false,
      nextLastServerInv: cloneInventoryStacks(parsed),
      ackKey,
    };
  }

  const baseServerInv =
    state.invSnapshotsBySeq.get(ackKey) ??
    state.lastServerInv ??
    cloneInventoryStacks(state.currentInventory);
  const reconciled = reconcileServerInventoryWithLocal(
    state.currentInventory,
    baseServerInv,
    parsed
  );
  return {
    ignored: false,
    nextInventory: reconciled,
    markDirty: true,
    skipPersist: false,
    nextLastServerInv: cloneInventoryStacks(parsed),
    ackKey,
  };
}
