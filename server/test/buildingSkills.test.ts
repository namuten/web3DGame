import { test, expect, vi } from 'vitest';
import { resolveTarget, applyBuildingEffect, rangeDistanceFor } from '../src/skills/socketHandlers.js';
import type { SkillContext } from '../src/skills/socketHandlers.js';
import { crushBoss } from '../src/game/buildingState.js';

const ref = { id: 'houseA', hp: 150, maxHp: 150, state: 'standing' } as any;
const ctx = (extra: any = {}) => ({
  players: {}, monsters: {}, dummies: {},
  buildingTarget: (room: string, id: string) => (room === 'r1' && id === 'houseA' ? { ref, pos: { x: 1, y: 2, z: 3 }, radius: 11 } : null),
  damageBuilding: vi.fn(),
  ...extra,
}) as unknown as SkillContext;

test('resolveTarget finds a building by id', () => {
  const t = resolveTarget(ctx(), 'r1', 'building_houseA');
  expect(t).toMatchObject({ kind: 'building', pos: { x: 1, y: 2, z: 3 } });
  expect(t && t.ref).toBe(ref);
});
test('resolveTarget returns null for unknown building or other room', () => {
  expect(resolveTarget(ctx(), 'r1', 'building_nope')).toBeNull();
  expect(resolveTarget(ctx(), 'r2', 'building_houseA')).toBeNull();
});
test('only damage skills hurt buildings', () => {
  const c = ctx();
  for (const eff of ['heal', 'slow', 'knockback'] as const) applyBuildingEffect(c, 'r1', ref, eff, 30, 'p');
  expect(c.damageBuilding).not.toHaveBeenCalled();
  applyBuildingEffect(c, 'r1', ref, 'damage', 30, 'p');
  expect(c.damageBuilding).toHaveBeenCalledWith('r1', ref, 30, 'p');
});
test('boss crush: 25% damage, defeat callback exactly once', () => {
  const cb = { defeated: vi.fn(), damaged: vi.fn() };
  const m = { hp: 100, maxHp: 100, alive: true };
  crushBoss(m, cb);
  expect(m.hp).toBe(75); expect(cb.damaged).toHaveBeenCalledTimes(1); expect(cb.defeated).not.toHaveBeenCalled();
  const low = { hp: 20, maxHp: 100, alive: true };
  crushBoss(low, cb);
  expect(low.hp).toBe(0); expect(cb.defeated).toHaveBeenCalledTimes(1);
  low.alive = false;                                        // 이미 처치된 보스는 다시 처치되지 않는다
  crushBoss(low, cb);
  expect(cb.defeated).toHaveBeenCalledTimes(1);
});

import { createPlanetSurface, vec } from '../src/surface/index.js';
import { CastRegistry } from '../src/skills/castRegistry.js';

test('스킬 사거리는 건물 중심이 아니라 가장자리 기준', () => {
  const lay: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
    spawns: { players: [[0, 0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
  const surf = createPlanetSurface(400, lay);
  const center = surf.snapToGround({ x: 0, y: 0, z: 1 }, 0);
  const east = surf.tangentBasis(center).right;
  const at = (m: number) => surf.snapToGround(vec.add(center, vec.scale(east, m)), 0);
  const fb: any = { name: 'fb', shape: 'ball', motion: 'burst', effect: 'damage', color: '#f00', size: 'normal',
    stats: { power: 40, speed: 0, range: 0, cooldown: 0 } };
  const tower = { kind: 'building', radius: 11.3 };
  const hit = (originM: number) => {
    const reg = new CastRegistry();
    const c = reg.tryCast('p1', 'k', fb, at(originM), 0);
    if (!c.ok) throw new Error('cast');
    return reg.registerHit(c.castId, 'p1', 'building_t', center, 100, rangeDistanceFor(surf, tower));
  };
  expect(hit(14).ok).toBe(true);                       // 중심 14, 가장자리 약 2.7
  const far = hit(40);                                 // 가장자리까지 약 29
  expect(far).toEqual({ ok: false, reason: 'out_of_range' });
  // 같은 거리를 중심 기준으로 재면 거절된다 (기존 문제)
  const reg = new CastRegistry();
  const c = reg.tryCast('p1', 'k', fb, at(14), 0); if (!c.ok) throw new Error('cast');
  expect(reg.registerHit(c.castId, 'p1', 'x', center, 100, surf.distance).ok).toBe(false);
});
