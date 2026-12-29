import { it, expect } from 'vitest';
import { buildStateUpdate } from '../src/game/moveRelay.js';

it('gliding true만 true로 전달', () => {
  expect(buildStateUpdate('a', { position: {x:1,y:2,z:3}, gliding: true }).gliding).toBe(true);
  expect(buildStateUpdate('a', { position: {x:1,y:2,z:3}, gliding: 'yes' }).gliding).toBe(false);
  expect(buildStateUpdate('a', { position: {x:1,y:2,z:3} }).gliding).toBe(false);
});
it('기존 필드는 그대로', () => {
  const u = buildStateUpdate('a', { position: {x:1,y:2,z:3}, quaternion: {_x:0,_y:0,_z:0,_w:1}, upperYaw: 0.5, upperPitch: 0.1 });
  expect(u).toMatchObject({ id: 'a', position: {x:1,y:2,z:3}, upperYaw: 0.5, upperPitch: 0.1 });
});
it('data가 객체가 아니어도 죽지 않는다', () => {
  expect(buildStateUpdate('a', null).gliding).toBe(false);
});
