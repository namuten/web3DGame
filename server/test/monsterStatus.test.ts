import { test, expect } from 'vitest';
import { applyMonsterStatus, effectiveSpeed } from '../src/skills/monsterStatus.js';
import type { MonsterLike } from '../src/skills/monsterStatus.js';
import { createSurface } from '../src/surface/index.js';

const surface = createSurface({ floorSize: 400, playZone: 100, seed: 42 });

const mk = (): MonsterLike => ({ position: { x: 0, y: 0, z: 0 }, speed: 4, baseSpeed: 4 });
const dir = { x: 1, y: 0, z: 0 };

test('immunity lasts 3s per kind', () => {
  const m = mk();
  expect(applyMonsterStatus(m, 'slow', dir, 0, surface, 0)).toBe(true);
  expect(applyMonsterStatus(m, 'slow', dir, 0, surface, 2000)).toBe(false);
  expect(applyMonsterStatus(m, 'slow', dir, 0, surface, 3000)).toBe(true);
  expect(applyMonsterStatus(m, 'knockback', dir, 1, surface, 100)).toBe(true);
});
test('slow halves effective speed for 2s', () => {
  const m = mk();
  applyMonsterStatus(m, 'slow', dir, 0, surface, 1000);
  expect(effectiveSpeed(m, 1500)).toBe(2);
  expect(effectiveSpeed(m, 3000)).toBe(4);
  expect(effectiveSpeed(mk(), 0)).toBe(4);
});
test('knockback moves horizontally and stays inside playZone', () => {
  const m = mk(); m.position.y = 3;
  applyMonsterStatus(m, 'knockback', { x: 3, y: 9, z: 4 }, 5, surface, 0);
  expect(m.position.x).toBeCloseTo(3); expect(m.position.z).toBeCloseTo(4); expect(m.position.y).toBe(3);
  const e = mk(); e.position.x = 49;
  applyMonsterStatus(e, 'knockback', dir, 20, surface, 0);
  expect(e.position.x).toBe(50);
  const z = mk();
  applyMonsterStatus(z, 'knockback', { x: 0, y: 0, z: -1 }, 500, surface, 0);
  expect(z.position.z).toBe(-50);
});
test('knockback with zero dir does not move', () => {
  const m = mk();
  expect(applyMonsterStatus(m, 'knockback', { x: 0, y: 5, z: 0 }, 5, surface, 0)).toBe(true);
  expect(m.position).toEqual({ x: 0, y: 0, z: 0 });
});
