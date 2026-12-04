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
  @type('boolean') hasArmor: boolean = false;
  @type('boolean') hasHelmet: boolean = false;

  @type('string') heldItem: string = '';
  @type('float32') health: number = 20;
  @type('float32') hunger: number = 20;
  @type('uint32') kills: number = 0;
  @type('uint32') deaths: number = 0;
  @type('boolean') isDead: boolean = false;
  @type('boolean') isSpawnProtected: boolean = false;
}

export class ChatMessageSchema extends Schema {
  @type('number') id: number = 0;
  @type('string') senderName: string = '';
  @type('string') role: string = 'player';
  @type('string') message: string = '';
  @type('number') createdAt: number = 0;
}

export class GlobalWorldState extends Schema {
  @type('int32') worldSeed: number = 42817;
  @type('float32') timeOfDay: number = 0.28;
  @type('uint16') onlineCount: number = 0;
  @type({ map: PlayerSchema }) players = new MapSchema<PlayerSchema>();
  @type([ChatMessageSchema]) chatMessages = new ArraySchema<ChatMessageSchema>();
}
