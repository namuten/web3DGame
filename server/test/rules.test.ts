import { test, expect } from 'vitest';
import { validateSkillDef, deriveStats, containsBannedWord, BANNED_WORDS } from '../src/skills/rules.js';
import type { SkillDef } from '../src/skills/rules.js';

const base = { name: '번개 추적탄', shape: 'ball', motion: 'homing', effect: 'damage',
  color: '#ff3300', size: 'normal', stats: { power: 40, speed: 20, range: 12, cooldown: 0 } };

test('valid def passes and trims name', () => {
  const r = validateSkillDef({ ...base, name: '  번개  ' });
  expect(r.ok && r.def.name).toBe('번개');
});
test('budget over 100 rejected', () =>
  expect(validateSkillDef({ ...base, stats: { power: 60, speed: 30, range: 11, cooldown: 0 } }).ok).toBe(false));
test('exactly 100 accepted', () =>
  expect(validateSkillDef({ ...base, stats: { power: 50, speed: 30, range: 20, cooldown: 0 } }).ok).toBe(true));
test('negative / non-integer stat rejected', () => {
  expect(validateSkillDef({ ...base, stats: { ...base.stats, power: -1 } }).ok).toBe(false);
  expect(validateSkillDef({ ...base, stats: { ...base.stats, power: 1.5 } }).ok).toBe(false);
});
test('zone + homing rejected, zone + burst accepted', () => {
  expect(validateSkillDef({ ...base, shape: 'zone', motion: 'homing' }).ok).toBe(false);
  expect(validateSkillDef({ ...base, shape: 'zone', motion: 'burst' }).ok).toBe(true);
});
test('v2 shapes rejected', () => expect(validateSkillDef({ ...base, shape: 'laser' }).ok).toBe(false));
test('name length counts emoji as one char', () => {
  expect(validateSkillDef({ ...base, name: '🔥'.repeat(12) }).ok).toBe(true);
  expect(validateSkillDef({ ...base, name: 'a'.repeat(13) }).ok).toBe(false);
  expect(validateSkillDef({ ...base, name: '   ' }).ok).toBe(false);
});
test('bad color rejected', () => expect(validateSkillDef({ ...base, color: 'red' }).ok).toBe(false));
test('deriveStats amount and cooldown', () => {
  const d = deriveStats({ ...base, stats: { power: 100, speed: 0, range: 0, cooldown: 0 } } as SkillDef);
  expect(d.amount).toBe(55); expect(d.cooldownMs).toBe(8000);
  const c = deriveStats({ ...base, stats: { power: 0, speed: 0, range: 0, cooldown: 100 } } as SkillDef);
  expect(c.amount).toBe(5); expect(c.cooldownMs).toBe(2000);
});
test('maxTargets 1 for single ball, 5 for burst/zone', () => {
  expect(deriveStats(base as SkillDef).maxTargets).toBe(1);
  expect(deriveStats({ ...base, motion: 'burst' } as SkillDef).maxTargets).toBe(5);
  expect(deriveStats({ ...base, shape: 'zone', motion: 'straight' } as SkillDef).maxTargets).toBe(5);
});
test('banned word detection is case-insensitive substring', () => {
  expect(containsBannedWord(`xx${BANNED_WORDS[0]!.toUpperCase()}xx`)).toBe(true);
});
