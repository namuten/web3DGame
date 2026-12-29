import { test, expect } from 'vitest';
import { CastRegistry, RANGE_TOLERANCE, ZONE_TICK_MS } from '../src/skills/castRegistry.js';
import { deriveStats } from '../src/skills/rules.js';
import type { SkillDef } from '../src/skills/rules.js';

const fireball: SkillDef = { name: 'fb', shape: 'ball', motion: 'straight', effect: 'damage',
  color: '#ff0000', size: 'normal', stats: { power: 40, speed: 0, range: 0, cooldown: 0 } };
const zoneHeal: SkillDef = { name: 'zh', shape: 'zone', motion: 'burst', effect: 'heal',
  color: '#00ff00', size: 'normal', stats: { power: 100, speed: 0, range: 0, cooldown: 0 } };
const burst: SkillDef = { ...fireball, motion: 'burst' };
const o = { x: 0, y: 0, z: 0 };

function cast(r: CastRegistry, def: SkillDef, now = 0, caster = 'p1', key = 's1') {
  const c = r.tryCast(caster, key, def, o, now);
  if (!c.ok) throw new Error('cast failed: ' + c.reason);
  return c.castId;
}

test('cooldown blocks second cast until cooldownMs passes', () => {
  const r = new CastRegistry();
  expect(r.tryCast('p1', 's1', fireball, o, 0).ok).toBe(true);
  expect(r.tryCast('p1', 's1', fireball, o, 100)).toEqual({ ok: false, reason: 'cooldown' });
  expect(r.tryCast('p1', 's1', fireball, o, deriveStats(fireball).cooldownMs).ok).toBe(true);
});
test('cooldown is per player and per key; draft uses its own key', () => {
  const r = new CastRegistry();
  r.tryCast('p1', 's1', fireball, o, 0);
  expect(r.tryCast('p2', 's1', fireball, o, 0).ok).toBe(true);
  expect(r.tryCast('p1', 'draft', fireball, o, 0).ok).toBe(true);
});
test('more than 5 active casts rejected', () => {
  const r = new CastRegistry();
  for (let i = 0; i < 5; i++) expect(r.tryCast('p1', `k${i}`, fireball, o, 0).ok).toBe(true);
  expect(r.tryCast('p1', 'k5', fireball, o, 0)).toEqual({ ok: false, reason: 'too_many_active' });
});
test('single-target ball: second target rejected with target_limit', () => {
  const r = new CastRegistry(); const id = cast(r, fireball);
  const a = r.registerHit(id, 'p1', 'm1', { x: 5, y: 0, z: 0 }, 100);
  expect(a.ok && a.amount).toBe(deriveStats(fireball).amount);
  expect(r.registerHit(id, 'p1', 'm2', { x: 5, y: 0, z: 0 }, 150)).toEqual({ ok: false, reason: 'target_limit' });
});
test('same target twice rejected with already_hit (non-zone)', () => {
  const r = new CastRegistry(); const id = cast(r, burst);
  expect(r.registerHit(id, 'p1', 'm1', { x: 1, y: 0, z: 0 }, 100).ok).toBe(true);
  expect(r.registerHit(id, 'p1', 'm1', { x: 1, y: 0, z: 0 }, 200)).toEqual({ ok: false, reason: 'already_hit' });
});
test('target beyond reach + RANGE_TOLERANCE rejected', () => {
  const r = new CastRegistry(); const id = cast(r, fireball);
  const reach = deriveStats(fireball).reach;
  expect(r.registerHit(id, 'p1', 'm1', { x: reach + RANGE_TOLERANCE + 0.5, y: 0, z: 0 }, 100))
    .toEqual({ ok: false, reason: 'out_of_range' });
  expect(r.registerHit(id, 'p1', 'm1', { x: reach + RANGE_TOLERANCE, y: 0, z: 0 }, 100).ok).toBe(true);
});
test('hit after lifetimeMs rejected as expired', () => {
  const r = new CastRegistry(); const id = cast(r, fireball);
  const life = deriveStats(fireball).lifetimeMs;
  expect(r.registerHit(id, 'p1', 'm1', o, life + 1)).toEqual({ ok: false, reason: 'expired' });
});
test('hit from non-caster rejected as not_owner', () => {
  const r = new CastRegistry(); const id = cast(r, fireball);
  expect(r.registerHit(id, 'p2', 'm1', o, 100)).toEqual({ ok: false, reason: 'not_owner' });
  expect(r.registerHit('nope', 'p1', 'm1', o, 100)).toEqual({ ok: false, reason: 'unknown_cast' });
});
test('self hit allowed only for heal', () => {
  const r = new CastRegistry();
  const a = cast(r, fireball);
  expect(r.registerHit(a, 'p1', 'p1', o, 100)).toEqual({ ok: false, reason: 'self_not_allowed' });
  const b = cast(r, zoneHeal, 0, 'p1', 'heal');
  expect(r.registerHit(b, 'p1', 'p1', o, 100).ok).toBe(true);
});
test('zone re-hits same target only after ZONE_TICK_MS', () => {
  const r = new CastRegistry(); const id = cast(r, { ...zoneHeal, effect: 'damage' });
  expect(r.registerHit(id, 'p1', 'm1', o, 0).ok).toBe(true);
  expect(r.registerHit(id, 'p1', 'm1', o, 350)).toEqual({ ok: false, reason: 'too_soon' });
  expect(r.registerHit(id, 'p1', 'm1', o, 400).ok).toBe(true);
  expect(r.registerHit(id, 'p1', 'm1', o, 400 + ZONE_TICK_MS).ok).toBe(true);
});
test('heal amount capped at 60 total per cast', () => {
  const r = new CastRegistry(); const id = cast(r, zoneHeal);
  expect(deriveStats(zoneHeal).amount).toBe(55);
  const h1 = r.registerHit(id, 'p1', 'p2', o, 0);
  expect(h1.ok && h1.amount).toBe(55);
  const h2 = r.registerHit(id, 'p1', 'p2', o, 500);
  expect(h2.ok && h2.amount).toBe(5);
  expect(r.registerHit(id, 'p1', 'p2', o, 1000)).toEqual({ ok: false, reason: 'heal_cap' });
});
test('dropCaster invalidates pending casts and cooldowns', () => {
  const r = new CastRegistry(); const id = cast(r, fireball);
  r.dropCaster('p1');
  expect(r.registerHit(id, 'p1', 'm1', o, 100)).toEqual({ ok: false, reason: 'unknown_cast' });
  expect(r.tryCast('p1', 's1', fireball, o, 100).ok).toBe(true);
});
test('expired casts do not count as active', () => {
  const r = new CastRegistry();
  for (let i = 0; i < 5; i++) r.tryCast('p1', `k${i}`, fireball, o, 0);
  expect(r.tryCast('p1', 'k5', fireball, o, 10000).ok).toBe(true);
});
test('dropCasts invalidates pending casts but keeps cooldowns', () => {
  const r = new CastRegistry();
  const id = cast(r, fireball, 0);
  r.dropCasts('p1');
  expect(r.registerHit(id, 'p1', 'p2', o, 10)).toEqual({ ok: false, reason: 'unknown_cast' });
  expect(r.tryCast('p1', 's1', fireball, o, 20)).toEqual({ ok: false, reason: 'cooldown' });
});
test('distance 인자를 주면 그것으로 사거리를 판정한다', () => {
  const far = { x: 0, y: 100, z: 0 };
  const r1 = new CastRegistry();
  expect(r1.registerHit(cast(r1, fireball), 'p1', 'm1', far, 100))
    .toEqual({ ok: false, reason: 'out_of_range' });
  const r2 = new CastRegistry();
  const flat = (a: typeof o, b: typeof o) => Math.hypot(a.x - b.x, a.z - b.z);
  expect(r2.registerHit(cast(r2, fireball), 'p1', 'm1', far, 100, flat).ok).toBe(true);
});
