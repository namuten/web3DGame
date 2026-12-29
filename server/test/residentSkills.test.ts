import { test, expect } from 'vitest';
import { resolveTarget } from '../src/skills/socketHandlers.js';
import type { SkillContext } from '../src/skills/socketHandlers.js';
import { CastRegistry } from '../src/skills/castRegistry.js';
import { deriveStats } from '../src/skills/rules.js';
import type { SkillDef } from '../src/skills/rules.js';

const mkResident = (i: number, state = 'walk') => ({ id: `resident_${i}`, pos: { x: i, y: 0, z: 0 }, state }) as any;
const list = [0, 1, 2, 3, 4].map(i => mkResident(i));
const ctx = {
  players: {}, monsters: {}, dummies: {},
  residentsOf: (room: string) => (room === 'r1' ? list : undefined),
} as unknown as SkillContext;

test('resolveTarget finds a resident by id', () => {
  const t = resolveTarget(ctx, 'r1', 'resident_3');
  expect(t).toMatchObject({ kind: 'resident', pos: { x: 3, y: 0, z: 0 } });
  expect(t && t.ref).toBe(list[3]);
});
test('resolveTarget returns null for unknown, other room, and downed residents', () => {
  expect(resolveTarget(ctx, 'r1', 'resident_99')).toBeNull();
  expect(resolveTarget(ctx, 'r2', 'resident_3')).toBeNull();
  const downed = [mkResident(0, 'down')];
  const c2 = { ...ctx, residentsOf: () => downed } as unknown as SkillContext;
  expect(resolveTarget(c2, 'r1', 'resident_0')).toBeNull();
});

const fireball: SkillDef = { name: 'fb', shape: 'ball', motion: 'straight', effect: 'damage',
  color: '#ff0000', size: 'normal', stats: { power: 40, speed: 0, range: 0, cooldown: 0 } };
test('같은 cast로 주민 여럿을 맞혀도 maxTargets까지만 피해', () => {
  const reg = new CastRegistry();
  const c = reg.tryCast('p1', 'k', fireball, { x: 0, y: 0, z: 0 }, 0);
  if (!c.ok) throw new Error('cast failed');
  const max = deriveStats(fireball).maxTargets;
  let ok = 0;
  for (const r of list) if (reg.registerHit(c.castId, 'p1', r.id, r.pos, 100).ok) ok++;
  expect(ok).toBe(Math.min(max, list.length));
});
