/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ArraySchema, MapSchema, Schema, type } from '@colyseus/schema';

export class PlayerSchema extends Schema {
  @type('string') sessionId: string = '';
  @type('string') playerKey: string = '';
  @type('string') nickname: string = 'Player';
  @type('string') role: string = 'player';
  @type('string') gameMode: string = 'survival';

  @type('float32') x: number = 0;
  @type('float32') y: number = 42;
  @type('float32') z: number = 0;
  @type('float32') yaw: number = 0;
  @type('float32') pitch: number = 0;

  @type('boolean') isMoving: boolean = false;
  @type('boolean') isSneaking: boolean = false;
  @type('boolean') isMining: boolean = false;
  @type('boolean') isFlying: boolean = false;
  @type('boolean') isSprinting: boolean = false;
  @type('boolean') isDashing: boolean = false;
  @type('boolean') isSwimming: boolean = false;
  @type('boolean') isBlocking: boolean = false;
  @type('boolean') isOverdrive: boolean = false;
  @type('boolean') hasArmor: boolean = false;
  @type('boolean') hasHelmet: boolean = false;
  @type('boolean') isSitting: boolean = false;
  @type('boolean') isSleeping: boolean = false;

  @type('string') heldItem: string = '';
  @type('float32') health: number = 20;
  @type('float32') hunger: number = 20;
  @type('uint8') oxygen: number = 20;
  @type('uint8') armor: number = 0;
  @type('uint16') level: number = 1;
  @type('uint32') experience: number = 0;
  @type('uint32') kills: number = 0;
  @type('uint32') deaths: number = 0;
  @type('boolean') isDead: boolean = false;
  @type('boolean') isSpawnProtected: boolean = false;
  @type('string') appearanceJson: string = '';
  @type('boolean') profileCompleted: boolean = false;
  @type('uint32') appearanceSeq: number = 0;
  @type('string') activeEmote: string = '';
  @type('uint32') emoteSeq: number = 0;
}

export class MobSchema extends Schema {
  @type('string') id: string = '';
  @type('string') type: string = 'pig';
  @type('float32') x: number = 0;
  @type('float32') y: number = 35;
  @type('float32') z: number = 0;
  @type('float32') vx: number = 0;
  @type('float32') vy: number = 0;
  @type('float32') vz: number = 0;
  @type('float32') yaw: number = 0;
  @type('float32') health: number = 10;
  @type('float32') maxHealth: number = 10;
  @type('boolean') isHostile: boolean = false;
  @type('uint32') hurtSeq: number = 0;
}

export class ProjectileSchema extends Schema {
  @type('string') id: string = '';
  @type('string') kind: string = 'arrow';
  @type('string') ownerSessionId: string = '';
  @type('boolean') fromPlayer: boolean = true;
  @type('float32') x: number = 0;
  @type('float32') y: number = 35;
  @type('float32') z: number = 0;
  @type('float32') vx: number = 0;
  @type('float32') vy: number = 0;
  @type('float32') vz: number = 0;
}

export class ItemDropSchema extends Schema {
  @type('string') id: string = '';
  @type('string') itemId: string = 'dirt';
  @type('uint16') count: number = 1;
  @type('uint16') durability: number = 0;
  @type('uint16') maxDurability: number = 0;
  @type('float32') x: number = 0;
  @type('float32') y: number = 35;
  @type('float32') z: number = 0;
  @type('float32') vx: number = 0;
  @type('float32') vy: number = 0;
  @type('float32') vz: number = 0;
  @type('number') createdAt: number = 0;
}

export class VehicleSchema extends Schema {
  @type('string') id: string = '';
  @type('string') type: string = 'car';
  @type('float32') x: number = 0;
  @type('float32') y: number = 35;
  @type('float32') z: number = 0;
  @type('float32') yaw: number = 0;
  @type('float32') speed: number = 0;
  @type('string') driverSessionId: string = '';
}

export class ChatMessageSchema extends Schema {
  @type('number') id: number = 0;
  @type('string') senderName: string = '';
  @type('string') role: string = 'player';
  @type('string') message: string = '';
  @type('number') createdAt: number = 0;
}

export class GlobalWorldState extends Schema {
  @type('int32') worldSeed: number = 7391542;
  @type('float32') timeOfDay: number = 0.28;
  @type('string') weather: string = 'clear';
  @type('uint16') onlineCount: number = 0;
  @type({ map: PlayerSchema }) players = new MapSchema<PlayerSchema>();
  @type({ map: MobSchema }) mobs = new MapSchema<MobSchema>();
  @type({ map: ProjectileSchema }) projectiles = new MapSchema<ProjectileSchema>();
  @type({ map: ItemDropSchema }) itemDrops = new MapSchema<ItemDropSchema>();
  @type({ map: VehicleSchema }) vehicles = new MapSchema<VehicleSchema>();
  @type([ChatMessageSchema]) chatMessages = new ArraySchema<ChatMessageSchema>();
}
