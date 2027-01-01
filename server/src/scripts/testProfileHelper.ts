/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Room } from '@colyseus/sdk';

let helperNameCounter = 1;

export async function completeTestProfile(
  room: Room<any>,
  displayName?: string,
  allowAdminName = false
): Promise<void> {
  const baseName = (displayName || `Tester_${helperNameCounter++}`)
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim();
  const safeName = (
    allowAdminName ? baseName : baseName.replace(/admin|staff|owner|moderator|system|server/gi, 'Hero')
  ).slice(0, 18);
  const finalName = safeName.length >= 2 ? safeName : `Hero_${helperNameCounter++}`;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 1800);
    room.onMessage('customization_saved', () => finish());
    room.onMessage('customization_error', () => finish());
    room.send('save_customization', {
      profile: {
        version: 1,
        displayName: finalName,
        modelPreset: 'classic',
        skinId: 'stone_mason',
        faceId: 'friendly',
        eyeStyle: 'classic',
        hairStyle: 'short_crop',
        colors: {
          skinTone: '#c88f68',
          hairColor: '#3b2414',
          eyeColor: '#1d4ed8',
          primaryColor: '#0891b2',
          secondaryColor: '#1e3a5f',
          accentColor: '#f59e0b',
        },
        outfit: {
          top: 'tunic',
          bottom: 'trousers',
          footwear: 'boots',
          gloves: 'none',
          headwear: 'none',
          facewear: 'none',
          neckwear: 'none',
          waist: 'utility_belt',
          costume: 'none',
        },
        accessories: {
          back: 'none',
          shoulder: 'none',
          companion: 'none',
          aura: 'none',
          trail: 'none',
        },
        idleStyle: 'standard',
        defaultEmote: 'wave',
        updatedAt: Date.now(),
      },
    });
  });
}
